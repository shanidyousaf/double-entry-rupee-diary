// JSON backup / restore. This is the Free-tier safety net for local-first books and
// also works as an export from a cloud book. Restore validates every field so a
// damaged or hand-edited file can never corrupt the ledger.

import { isNativeApp } from "@/lib/platform";
import { todayISO } from "@/lib/format";
import {
  CHANNELS,
  EXPENSE_CATEGORIES,
  TX_TYPES,
  getPosting,
  isBankAccountId,
  isCashAccountId,
  normalizeBankAccounts,
  validateOpening,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
} from "@/lib/ledger";
import { assertIsoDate, toPaise } from "@/lib/cloud-codec";

export const BACKUP_VERSION = 1;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_TRANSACTIONS = 100_000;

export interface ZbookBackup {
  app: "zbook";
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  source: "local" | "cloud";
  transactions: Transaction[];
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  bankAccounts: BankAccount[];
  customIncomeSources: string[];
}

export interface BackupState {
  transactions: readonly Transaction[];
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  bankAccounts: readonly BankAccount[];
  customIncomeSources: readonly string[];
}

export function createBackup(
  state: BackupState,
  source: ZbookBackup["source"],
  now: Date = new Date(),
): ZbookBackup {
  return {
    app: "zbook",
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    source,
    transactions: [...state.transactions],
    opening: state.opening,
    needsOpeningSetup: state.needsOpeningSetup,
    bankAccounts: [...state.bankAccounts],
    customIncomeSources: [...state.customIncomeSources],
  };
}

export const backupFilename = (now: Date = new Date()) => `zbook-backup-${todayISO(now)}.json`;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function parseTransaction(raw: unknown, index: number): Transaction {
  const where = `Transaction ${index + 1}`;
  if (!isRecord(raw)) throw new Error(`${where} is not an object.`);
  const { id, type, amount, date, channel, account, transferToAccount, category, note, createdAt } =
    raw;
  if (typeof id !== "string" || !id || id.length > 200)
    throw new Error(`${where} has no valid id.`);
  if (typeof type !== "string" || !(TX_TYPES as readonly string[]).includes(type))
    throw new Error(`${where} has an unknown type.`);
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(toPaise(amount))
  )
    throw new Error(`${where} has an invalid amount.`);
  if (typeof date !== "string") throw new Error(`${where} has no date.`);
  assertIsoDate(date);
  if (typeof channel !== "string" || !(CHANNELS as readonly string[]).includes(channel))
    throw new Error(`${where} has an unknown payment channel.`);
  if (typeof account !== "string" || !isCashAccountId(account))
    throw new Error(`${where} has an invalid account.`);
  if (
    transferToAccount !== undefined &&
    (typeof transferToAccount !== "string" || !isCashAccountId(transferToAccount))
  )
    throw new Error(`${where} has an invalid destination account.`);
  if (
    category !== null &&
    category !== undefined &&
    !(EXPENSE_CATEGORIES as readonly unknown[]).includes(category)
  )
    throw new Error(`${where} has an unknown category.`);
  if (typeof note !== "string") throw new Error(`${where} has no note field.`);
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt))
    throw new Error(`${where} has no creation time.`);
  const origin = raw["origin"];
  if (origin !== undefined && origin !== "self-test" && origin !== "sample")
    throw new Error(`${where} has an unknown origin.`);
  const incomeSource = raw["incomeSource"];
  if (incomeSource !== undefined && (typeof incomeSource !== "string" || incomeSource.length > 80))
    throw new Error(`${where} has an invalid income source.`);

  const tx: Transaction = {
    id,
    type: type as Transaction["type"],
    amount,
    date,
    channel: channel as Transaction["channel"],
    account,
    ...(transferToAccount ? { transferToAccount } : {}),
    category: (category ?? null) as Transaction["category"],
    ...(incomeSource ? { incomeSource } : {}),
    ...(origin ? { origin } : {}),
    note,
    createdAt,
  };
  try {
    getPosting(tx); // rejects e.g. a transfer into the same account
  } catch (err) {
    throw new Error(`${where}: ${err instanceof Error ? err.message : "invalid postings"}`);
  }
  return tx;
}

function parseBank(raw: unknown, index: number): BankAccount {
  if (!isRecord(raw) || typeof raw["id"] !== "string" || !isBankAccountId(raw["id"]))
    throw new Error(`Bank account ${index + 1} has an invalid id.`);
  const name = raw["name"];
  const opening = raw["opening"];
  if (typeof name !== "string" || !name.trim())
    throw new Error(`Bank account ${index + 1} has no name.`);
  if (typeof opening !== "number" || !Number.isFinite(opening) || opening < 0)
    throw new Error(`Bank account ${index + 1} has an invalid opening balance.`);
  const bankName = raw["bankName"];
  const last4 = raw["last4"];
  return {
    id: raw["id"],
    name: name.trim(),
    ...(typeof bankName === "string" && bankName ? { bankName } : {}),
    ...(typeof last4 === "string" && /^\d{4}$/.test(last4) ? { last4 } : {}),
    opening,
    ...(raw["archived"] === true ? { archived: true } : {}),
  };
}

/** Parses and validates a backup file's text. Throws an Error with a readable message. */
export function parseBackup(text: string): ZbookBackup {
  if (text.length > MAX_BYTES) throw new Error("This file is too large to be a Zbook backup.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (!isRecord(raw) || raw["app"] !== "zbook") throw new Error("This is not a Zbook backup file.");
  if (raw["version"] !== BACKUP_VERSION)
    throw new Error("This backup was made by a newer version of Zbook. Please update the app.");
  if (!Array.isArray(raw["transactions"])) throw new Error("The backup has no transactions list.");
  if (raw["transactions"].length > MAX_TRANSACTIONS)
    throw new Error("The backup has too many transactions.");

  const transactions = raw["transactions"].map(parseTransaction);
  const ids = new Set<string>();
  for (const t of transactions) {
    if (ids.has(t.id)) throw new Error("The backup contains duplicate transaction ids.");
    ids.add(t.id);
  }

  const needsOpeningSetup = raw["needsOpeningSetup"] === true;
  if (!isRecord(raw["opening"])) throw new Error("The backup has no opening balances.");
  const rawOpening = raw["opening"] as unknown as OpeningBalances;
  // Legacy sample balances have no as-of date; keep them undated like the app does.
  const opening: OpeningBalances =
    typeof rawOpening.asOf === "string" && rawOpening.asOf === ""
      ? { ...validateOpening({ ...rawOpening, asOf: "2026-01-01" }), asOf: "" }
      : validateOpening(rawOpening);

  const banksRaw = Array.isArray(raw["bankAccounts"]) ? raw["bankAccounts"] : [];
  const bankAccounts = normalizeBankAccounts(banksRaw.map(parseBank), opening.balances.bank);

  const sourcesRaw = Array.isArray(raw["customIncomeSources"]) ? raw["customIncomeSources"] : [];
  const customIncomeSources = sourcesRaw.filter(
    (s): s is string => typeof s === "string" && !!s.trim() && s.length <= 80,
  );

  return {
    app: "zbook",
    version: BACKUP_VERSION,
    exportedAt: typeof raw["exportedAt"] === "string" ? raw["exportedAt"] : "",
    source: raw["source"] === "cloud" ? "cloud" : "local",
    transactions,
    opening,
    needsOpeningSetup,
    bankAccounts,
    customIncomeSources,
  };
}

/**
 * Save a JSON file. In a browser: a normal download. In the Android app: write to the cache
 * folder and open the share sheet (Save to Drive / Files / WhatsApp…), because a WebView
 * cannot download blob URLs.
 */
export async function downloadJson(filename: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data, null, 2);
  if (isNativeApp()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const written = await Filesystem.writeFile({
      path: filename,
      data: text,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({ title: filename, files: [written.uri], dialogTitle: "Save your backup" });
    } catch (err) {
      // Closing the share sheet rejects on some Android versions — that is not an error.
      if (!/cancel|dismiss/i.test(String((err as Error)?.message ?? err))) throw err;
    }
    return;
  }
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
