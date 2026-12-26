// Typed wrapper over the Zbook Supabase schema (see supabase/ZBOOK_DB.md).
// Every method throws a CloudError (typed, user-readable) on failure.
// The client is injected, so tests run against a fake without any network.

import type { BankAccount, OpeningBalances, Transaction } from "@/lib/ledger";
import {
  CloudError,
  bankAccountsFromRows,
  customIncomeSourcesFromRows,
  entryToTransaction,
  openingFromRpc,
  toCloudError,
  type AccountRow,
  type EntryPayload,
  type EntryRow,
  type OpeningRpc,
} from "@/lib/cloud-codec";

interface PgResult {
  data: unknown;
  error: unknown;
}
/** The slice of supabase-js the app uses; the real client satisfies it structurally. */
export interface QueryBuilder extends PromiseLike<PgResult> {
  select(columns?: string): QueryBuilder;
  eq(column: string, value: unknown): QueryBuilder;
  order(column: string, options?: { ascending?: boolean }): QueryBuilder;
  limit(count: number): QueryBuilder;
  maybeSingle(): QueryBuilder;
  single(): QueryBuilder;
  insert(values: object): QueryBuilder;
}
export interface CloudClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<PgResult>;
  from(table: string): QueryBuilder;
}

export interface Entitlement {
  plan: "free" | "pro";
  trialEndsAt: string | null;
  proUntil: string | null;
  /** Client-side mirror of has_cloud_sync(); the database is the real gate. */
  canSync: boolean;
  trialDaysLeft: number;
}

export interface BookSnapshot {
  transactions: Transaction[];
  bankAccounts: BankAccount[];
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  customIncomeSources: string[];
}

export interface ServerSummary {
  total_assets_paise: number;
  total_liabilities_paise: number;
  net_worth_paise: number;
  total_income_paise: number;
  total_expense_paise: number;
  net_pl_paise: number;
  month_net_pl_paise: number | null;
  discrepancy_paise: number;
  balanced: boolean;
}

export interface IntegrityRow {
  check_name: string;
  ok: boolean;
  detail: string;
}

export interface AccountBalance {
  account_id: string;
  code: string;
  name: string;
  kind: string;
  role: string | null;
  archived: boolean;
  balance_paise: number;
}

export type ResetMode = "samples" | "transactions" | "factory";

const PAGE = 1000;
const DAY_MS = 86_400_000;

export function computeEntitlement(
  row: { plan?: string; trial_ends_at?: string | null; pro_until?: string | null } | null,
  now = Date.now(),
): Entitlement {
  const plan = row?.plan === "pro" ? "pro" : "free";
  const trialEnds = row?.trial_ends_at ? Date.parse(row.trial_ends_at) : NaN;
  const proUntil = row?.pro_until ? Date.parse(row.pro_until) : NaN;
  const proActive = plan === "pro" && (Number.isNaN(proUntil) || proUntil > now);
  const trialActive = !Number.isNaN(trialEnds) && trialEnds > now;
  return {
    plan,
    trialEndsAt: row?.trial_ends_at ?? null,
    proUntil: row?.pro_until ?? null,
    canSync: proActive || trialActive,
    trialDaysLeft:
      trialActive && !proActive ? Math.max(0, Math.ceil((trialEnds - now) / DAY_MS)) : 0,
  };
}

export class CloudApi {
  constructor(private readonly client: CloudClient) {}

  private async unwrap<T>(pending: PromiseLike<PgResult>): Promise<T> {
    let res: PgResult;
    try {
      res = await pending;
    } catch (err) {
      throw toCloudError(err);
    }
    if (res.error) throw toCloudError(res.error);
    return res.data as T;
  }

  private rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    return this.unwrap<T>(this.client.rpc(fn, args));
  }

  /* --------------------------------------------------------------- account */

  async getEntitlement(userId: string): Promise<Entitlement> {
    const row = await this.unwrap<{
      plan: string;
      trial_ends_at: string | null;
      pro_until: string | null;
    } | null>(
      this.client
        .from("entitlements")
        .select("plan, trial_ends_at, pro_until")
        .eq("user_id", userId)
        .maybeSingle(),
    );
    return computeEntitlement(row);
  }

  async findPersonalBook(): Promise<{ id: string; name: string } | null> {
    const rows = await this.unwrap<{ id: string; name: string }[]>(
      this.client
        .from("books")
        .select("id, name")
        .eq("mode", "personal")
        .order("created_at", { ascending: true })
        .limit(1),
    );
    return rows?.[0] ?? null;
  }

  async createPersonalBook(name = "My Books"): Promise<string> {
    try {
      const row = await this.unwrap<{ id: string }>(
        this.client.from("books").insert({ name, mode: "personal" }).select("id").single(),
      );
      return row.id;
    } catch (err) {
      const e = toCloudError(err);
      // The books INSERT policy requires an active plan.
      if (e.kind === "forbidden") throw toCloudError({ code: "ZB002" });
      throw e;
    }
  }

  /* ------------------------------------------------------------------ reads */

  async listEntries(bookId: string, ids?: readonly string[]): Promise<Transaction[]> {
    const out: Transaction[] = [];
    if (ids) {
      for (let i = 0; i < ids.length; i += PAGE) {
        const rows = await this.rpc<EntryRow[]>("list_entries", {
          p_book_id: bookId,
          p_ids: ids.slice(i, i + PAGE),
          p_limit: PAGE,
        });
        out.push(...rows.map(entryToTransaction));
      }
      return out;
    }
    for (let offset = 0; ; offset += PAGE) {
      const rows = await this.rpc<EntryRow[]>("list_entries", {
        p_book_id: bookId,
        p_limit: PAGE,
        p_offset: offset,
      });
      out.push(...rows.map(entryToTransaction));
      if (rows.length < PAGE) return out;
    }
  }

  async loadBook(bookId: string): Promise<BookSnapshot> {
    const [accounts, openingRpc, transactions] = await Promise.all([
      this.unwrap<AccountRow[]>(
        this.client
          .from("accounts")
          .select("id, code, name, kind, role, bank_name, last4, archived")
          .eq("book_id", bookId),
      ),
      this.rpc<OpeningRpc>("get_opening_balances", { p_book_id: bookId }),
      this.listEntries(bookId),
    ]);
    return {
      transactions,
      bankAccounts: bankAccountsFromRows(accounts ?? [], openingRpc),
      opening: openingFromRpc(openingRpc),
      needsOpeningSetup: !openingRpc.setup_done,
      customIncomeSources: customIncomeSourcesFromRows(accounts ?? []),
    };
  }

  /* ----------------------------------------------------------------- writes */

  postEntry(bookId: string, payload: EntryPayload): Promise<string> {
    return this.rpc<string>("post_entry", { p_book_id: bookId, p: payload });
  }

  postEntries(bookId: string, payloads: readonly EntryPayload[]): Promise<string[]> {
    return this.rpc<string[]>("post_entries", { p_book_id: bookId, p: payloads });
  }

  editEntry(
    entryId: string,
    payload: EntryPayload,
    invalidateReconciliations = false,
  ): Promise<string> {
    return this.rpc<string>("edit_entry", {
      p_entry_id: entryId,
      p: payload,
      p_invalidate_reconciliations: invalidateReconciliations,
    });
  }

  async voidEntry(
    entryId: string,
    reason = "deleted",
    invalidateReconciliations = false,
  ): Promise<void> {
    await this.rpc<null>("void_entry", {
      p_entry_id: entryId,
      p_reason: reason,
      p_invalidate_reconciliations: invalidateReconciliations,
    });
  }

  async setOpeningBalances(
    bookId: string,
    asOf: string,
    balances: Record<string, number>,
  ): Promise<void> {
    await this.rpc<string | null>("set_opening_balances", {
      p_book_id: bookId,
      p_as_of: asOf,
      p_balances: balances,
    });
  }

  addBankAccount(
    bookId: string,
    input: { name: string; bankName?: string; last4?: string; openingPaise: number },
  ): Promise<{ id: string; code: string; name: string }> {
    return this.rpc("add_bank_account", {
      p_book_id: bookId,
      p_name: input.name,
      p_bank_name: input.bankName ?? null,
      p_last4: input.last4 ?? null,
      p_opening_paise: input.openingPaise,
    });
  }

  addAccount(
    bookId: string,
    kind: "income" | "expense",
    name: string,
  ): Promise<{ id: string; code: string; name: string }> {
    return this.rpc("add_account", { p_book_id: bookId, p_kind: kind, p_name: name });
  }

  async renameAccount(
    accountId: string,
    name: string,
    bankName?: string,
    last4?: string,
  ): Promise<void> {
    await this.rpc<null>("rename_account", {
      p_account_id: accountId,
      p_name: name,
      p_bank_name: bankName ?? null,
      p_last4: last4 ?? null,
    });
  }

  resetBook(bookId: string, mode: ResetMode): Promise<{ entries_deleted: number }> {
    return this.rpc("reset_book", { p_book_id: bookId, p_mode: mode });
  }

  /**
   * Permanently deletes the signed-in account and ALL its cloud data (Play "account deletion").
   * Never plan-gated. The device's local copy is not touched.
   */
  async deleteMyAccount(): Promise<void> {
    await this.rpc("delete_my_account", { p_confirm: "DELETE" });
  }

  /* ---------------------------------------------------------------- reports */

  async bookSummary(bookId: string, month?: string): Promise<ServerSummary> {
    const rows = await this.rpc<ServerSummary[]>("book_summary", {
      p_book_id: bookId,
      p_month: month ?? null,
    });
    const row = rows?.[0];
    if (!row) throw new CloudError("unknown", "The server returned no summary.");
    return row;
  }

  accountBalances(bookId: string, from?: string, to?: string): Promise<AccountBalance[]> {
    return this.rpc<AccountBalance[]>("account_balances", {
      p_book_id: bookId,
      p_from: from ?? null,
      p_to: to ?? null,
    });
  }

  integrityCheck(bookId: string): Promise<IntegrityRow[]> {
    return this.rpc<IntegrityRow[]>("integrity_check", { p_book_id: bookId });
  }
}
