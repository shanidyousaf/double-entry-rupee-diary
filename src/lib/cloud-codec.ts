// Pure helpers that translate between the app's Transaction model (rupees) and the
// Supabase schema (integer paise, account codes). No network access in this file.
//
// Postings come from getPosting() in ledger.ts, so Cloud Sync can never disagree
// with the local double-entry engine about which accounts a transaction touches.

import {
  CHANNELS,
  INCOME_SOURCES,
  OPENING_ACCOUNTS,
  TX_TYPES,
  ZERO_OPENING,
  getPosting,
  normalizeInput,
  type BankAccount,
  type BankAccountId,
  type CashAccountId,
  type Channel,
  type ExpenseCategoryId,
  type OpeningBalances,
  type Transaction,
  type TxInput,
  type TxType,
} from "@/lib/ledger";

/** Compile-time: true only in the Play Store build, letting the bundler drop web-only copy. */
const STORE_BUILD = typeof __STORE_BUILD__ !== "undefined" && __STORE_BUILD__ === true;

export const toPaise = (rupees: number) => Math.round(rupees * 100);
export const fromPaise = (paise: number) => paise / 100;

/* ------------------------------------------------------------------ payloads */

export interface EntryLine {
  account: string;
  debit_paise?: number;
  credit_paise?: number;
}

/** The jsonb accepted by post_entry / post_entries / edit_entry. */
export interface EntryPayload {
  type: TxType;
  date: string;
  channel: Channel;
  note: string;
  client_ref: string;
  origin?: "self-test" | "sample";
  created_at_ms?: number;
  lines: EntryLine[];
}

/** One row of list_entries(). */
export interface EntryRow {
  id: string;
  entry_type: string;
  entry_date: string;
  channel: string;
  amount_paise: number;
  note: string;
  origin: string | null;
  client_ref: string | null;
  created_at: string;
  lines: { account: string; debit_paise: number; credit_paise: number }[];
}

export function assertIsoDate(date: string): void {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  ) {
    throw new Error("Choose a valid date.");
  }
}

export interface PayloadOptions {
  clientRef: string;
  createdAtMs?: number;
  /** Rewrites bank account codes (used when importing into a book whose slugs differ). */
  codeMap?: Readonly<Record<string, string>>;
}

/** Validates like the local engine, then builds the exact RPC payload. */
export function txToPayload(input: TxInput, opts: PayloadOptions): EntryPayload {
  const tx = normalizeInput(input);
  if (!CHANNELS.includes(tx.channel)) throw new Error("Choose a valid payment channel.");
  assertIsoDate(tx.date);
  const posting = getPosting(tx);
  const paise = toPaise(tx.amount);
  if (!Number.isSafeInteger(paise) || paise <= 0)
    throw new Error("Amount must be greater than zero");
  const map = (code: string) => opts.codeMap?.[code] ?? code;
  return {
    type: tx.type,
    date: tx.date,
    channel: tx.channel,
    note: tx.note.slice(0, 500),
    client_ref: opts.clientRef,
    ...(tx.origin ? { origin: tx.origin } : {}),
    ...(opts.createdAtMs !== undefined ? { created_at_ms: opts.createdAtMs } : {}),
    lines: [
      { account: map(posting.debit), debit_paise: paise },
      { account: map(posting.credit), credit_paise: paise },
    ],
  };
}

const incomeNameFromCode = (code: string) =>
  code === "income" ? "Salary" : code.startsWith("income:") ? code.slice(7) : code;

/** Inverse of txToPayload for rows coming back from list_entries(). */
export function entryToTransaction(row: EntryRow): Transaction {
  const type = row.entry_type as TxType;
  if (!TX_TYPES.includes(type)) throw new Error(`Unsupported entry type "${row.entry_type}"`);
  const debit = row.lines.find((l) => l.debit_paise > 0)?.account;
  const credit = row.lines.find((l) => l.credit_paise > 0)?.account;
  if (!debit || !credit) throw new Error(`Entry ${row.id} is missing its debit or credit line`);

  const origin: Transaction["origin"] =
    row.origin === "self-test" ? "self-test" : row.origin === "sample" ? "sample" : undefined;
  const base = {
    id: row.id,
    type,
    amount: fromPaise(row.amount_paise),
    date: row.entry_date,
    channel: row.channel as Channel,
    note: row.note,
    createdAt: Date.parse(row.created_at),
    ...(origin ? { origin } : {}),
  };
  const cash = (code: string) => code as CashAccountId;

  switch (type) {
    case "income":
      return {
        ...base,
        account: cash(debit),
        category: null,
        incomeSource: incomeNameFromCode(credit),
      };
    case "expense":
      return { ...base, account: cash(credit), category: debit as ExpenseCategoryId };
    case "loan_given":
    case "loan_repayment":
    case "cc_settlement":
      return { ...base, account: cash(credit), category: null };
    case "loan_received":
    case "loan_taken":
      return { ...base, account: cash(debit), category: null };
    case "cash_withdrawal":
    case "internal_transfer":
      return { ...base, account: cash(credit), transferToAccount: cash(debit), category: null };
  }
}

/* ------------------------------------------------------------ account books */

export interface AccountRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  role: string | null;
  bank_name: string | null;
  last4: string | null;
  archived: boolean;
}

export interface OpeningRpc {
  as_of: string | null;
  setup_done: boolean;
  balances: Record<string, number>;
}

export function openingFromRpc(rpc: OpeningRpc): OpeningBalances {
  if (!rpc.setup_done) return { ...ZERO_OPENING, balances: { ...ZERO_OPENING.balances } };
  const balances = {} as OpeningBalances["balances"];
  for (const id of OPENING_ACCOUNTS) balances[id] = fromPaise(rpc.balances[id] ?? 0);
  return { balances, asOf: rpc.as_of ?? "" };
}

export function bankAccountsFromRows(rows: readonly AccountRow[], rpc: OpeningRpc): BankAccount[] {
  const banks = rows
    .filter((r) => r.role === "bank")
    .map((r): BankAccount => ({
      id: r.code as BankAccountId,
      name: r.name,
      ...(r.bank_name ? { bankName: r.bank_name } : {}),
      ...(r.last4 ? { last4: r.last4 } : {}),
      opening: fromPaise(rpc.balances[r.code] ?? 0),
      ...(r.archived ? { archived: true } : {}),
    }));
  return banks.sort((a, b) => (a.id === "bank" ? -1 : b.id === "bank" ? 1 : 0));
}

export function customIncomeSourcesFromRows(rows: readonly AccountRow[]): string[] {
  const seeded = new Set<string>(INCOME_SOURCES);
  return rows
    .filter((r) => r.kind === "income" && r.code.startsWith("income:") && !seeded.has(r.name))
    .map((r) => r.name);
}

/** {code: paise} for set_opening_balances; every bank (primary + extra) included. */
export function openingToRpc(
  opening: OpeningBalances,
  banks: readonly BankAccount[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const put = (code: string, rupees: number) => {
    const paise = toPaise(rupees);
    if (paise > 0) out[code] = paise;
  };
  for (const id of OPENING_ACCOUNTS) put(id, opening.balances[id]);
  for (const b of banks) if (b.id !== "bank") put(b.id, b.opening);
  return out;
}

/* ------------------------------------------------------------------- errors */

export type CloudErrorKind =
  | "reconciled" // ZB001: entry is in a completed bank reconciliation
  | "plan" // ZB002: Cloud Sync needs an active plan
  | "validation" // 23514
  | "duplicate" // 23505
  | "overlap" // 23P01
  | "forbidden" // 42501
  | "auth"
  | "network"
  | "unknown";

export class CloudError extends Error {
  constructor(
    readonly kind: CloudErrorKind,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "CloudError";
  }
}

export const isCloudError = (err: unknown, kind?: CloudErrorKind): err is CloudError =>
  err instanceof CloudError && (kind === undefined || err.kind === kind);

interface PostgrestLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

const GENERIC_CHECK =
  "Something in this entry isn't valid. Please check the amount, the date and the accounts.";

/** Maps a Postgres / PostgREST / network failure to a typed, user-readable error. */
export function toCloudError(err: unknown): CloudError {
  if (err instanceof CloudError) return err;
  if (
    err instanceof TypeError ||
    (err instanceof Error && /fetch|network|offline/i.test(err.message))
  ) {
    return new CloudError(
      "network",
      "You appear to be offline. Your change was not saved. Check your connection and try again.",
    );
  }
  const e = (err && typeof err === "object" ? err : {}) as PostgrestLike;
  const code = e.code;
  const message = (e.message ?? (err instanceof Error ? err.message : "")).trim();

  switch (code) {
    case "ZB001":
      return new CloudError(
        "reconciled",
        "This entry is already matched with a bank statement. Changing it will undo that match.",
        code,
      );
    case "ZB002":
      return new CloudError(
        "plan",
        STORE_BUILD
          ? "Cloud Sync is not active for this account. Your data is safe: you can still see it and save a backup."
          : "Cloud Sync needs an active Zbook Pro plan. Your data is safe: you can still see it and save a backup.",
        code,
      );
    case "23514":
      return new CloudError(
        "validation",
        message && !/violates check constraint/i.test(message) ? message : GENERIC_CHECK,
        code,
      );
    case "23505": {
      let text = "That already exists.";
      if (message && !/^duplicate key/i.test(message)) text = message;
      else if (/accounts_unique_name/.test(message))
        text = "You already have an account with that name.";
      else if (/client_ref/.test(message)) text = "This entry was already saved.";
      return new CloudError("duplicate", text, code);
    }
    case "23P01":
      return new CloudError(
        "overlap",
        "These dates overlap a bank statement you have already matched. Undo that match first.",
        code,
      );
    case "28000":
      return new CloudError("auth", "Please sign in again to continue.", code);
    case "42501":
      return /permission denied|row-level security|policy/i.test(message)
        ? new CloudError(
            "forbidden",
            "You don't have permission to change this book. Sign in again, or check your plan.",
            code,
          )
        : new CloudError("forbidden", message || "You don't have access to this book.", code);
    case "PGRST301":
    case "PGRST303":
      return new CloudError("auth", "Your session has expired. Please sign in again.", code);
    default:
      if (e.status === 401 || /jwt expired/i.test(message)) {
        return new CloudError("auth", "Your session has expired. Please sign in again.", code);
      }
      return new CloudError("unknown", message || "Something went wrong. Please try again.", code);
  }
}

export const describeCloudError = (err: unknown) => toCloudError(err).message;
