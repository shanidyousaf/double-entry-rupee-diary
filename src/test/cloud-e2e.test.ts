// End-to-end check of the TypeScript cloud layer against the REAL Postgres schema.
//
// Skipped unless ZBOOK_E2E_DB_URL points at a throw-away database that already has
// supabase/migrations applied (and an `auth` schema with users + uid(), as Supabase has):
//
//   npm i --no-save pg
//   ZBOOK_E2E_DB_URL=postgresql://postgres:pw@127.0.0.1:5432/zb npx vitest run src/test/cloud-e2e.test.ts
//
// Every call runs in its own transaction as the `authenticated` role with the user's
// JWT subject set, exactly like PostgREST, so RLS and the RPC guards are exercised.

import { renderHook, act, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CloudApi, type CloudClient, type QueryBuilder } from "@/lib/cloud-api";
import { importLocalToCloud, type LocalSnapshot } from "@/lib/cloud-import";
import { toCloudError, txToPayload, type EntryPayload } from "@/lib/cloud-codec";
import { useLedger, type CloudController } from "@/hooks/use-ledger";
import {
  DEFAULT_OPENING,
  addTransaction,
  summarize,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";

const URL = process.env["ZBOOK_E2E_DB_URL"];

/* eslint-disable @typescript-eslint/no-explicit-any */
type Pool = { connect(): Promise<any>; end(): Promise<void> };

const ARG_TYPES: Record<string, string> = {
  p_book_id: "uuid",
  p_entry_id: "uuid",
  p_account_id: "uuid",
  p: "jsonb",
  p_balances: "jsonb",
  p_items: "jsonb",
  p_ids: "uuid[]",
  p_as_of: "date",
  p_from: "date",
  p_to: "date",
  p_start: "date",
  p_end: "date",
  p_opening_paise: "bigint",
  p_limit: "int",
  p_offset: "int",
  p_invalidate_reconciliations: "boolean",
  p_include_void: "boolean",
};
const TABLE_FUNCTIONS = new Set([
  "list_entries",
  "book_summary",
  "account_balances",
  "integrity_check",
  "channel_outflow",
]);

function makeClient(pool: Pool, userId: string): CloudClient {
  const run = async (sql: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
      const res = await c.query(sql, params);
      await c.query("commit");
      return res;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };
  const settle = (fn: () => Promise<unknown>): Promise<{ data: unknown; error: unknown }> =>
    fn().then(
      (data) => ({ data, error: null }),
      (error) => ({ data: null, error }),
    );

  return {
    rpc(fn, args = {}) {
      const keys = Object.keys(args);
      const params = keys.map((k) => {
        const v = args[k];
        return ARG_TYPES[k] === "jsonb" ? JSON.stringify(v) : v;
      });
      const named = keys.map((k, i) => `${k} => $${i + 1}::${ARG_TYPES[k] ?? "text"}`).join(", ");
      const table = TABLE_FUNCTIONS.has(fn);
      const sql = table
        ? `select * from public.${fn}(${named})`
        : `select public.${fn}(${named}) as r`;
      return settle(async () => {
        const res = await run(sql, params);
        return table ? res.rows : res.rows[0]?.r;
      }) as PromiseLike<{ data: unknown; error: unknown }>;
    },
    from(table) {
      const st = {
        cols: "*",
        filters: [] as [string, unknown][],
        order: "" as string,
        limit: 0,
        single: false,
        maybe: false,
        insert: null as null | Record<string, unknown>,
      };
      const exec = () =>
        settle(async () => {
          const params: unknown[] = [];
          let sql: string;
          if (st.insert) {
            const cols = Object.keys(st.insert);
            cols.forEach((c) => params.push(st.insert![c]));
            sql = `insert into public.${table} (${cols.join(", ")}) values (${cols
              .map((_, i) => `$${i + 1}`)
              .join(", ")}) returning ${st.cols}`;
          } else {
            const where = st.filters.map(([c, v]) => {
              params.push(v);
              return `${c} = $${params.length}`;
            });
            sql = `select ${st.cols} from public.${table}${where.length ? ` where ${where.join(" and ")}` : ""}${st.order}${st.limit ? ` limit ${st.limit}` : ""}`;
          }
          const res = await run(sql, params);
          if (st.single) {
            if (res.rows.length !== 1) throw { code: "PGRST116", message: "expected one row" };
            return res.rows[0];
          }
          return st.maybe ? (res.rows[0] ?? null) : res.rows;
        });
      const qb: QueryBuilder = {
        select(columns) {
          if (columns) st.cols = columns;
          return qb;
        },
        eq(column, value) {
          st.filters.push([column, value]);
          return qb;
        },
        order(column, o) {
          st.order = ` order by ${column} ${o?.ascending === false ? "desc" : "asc"}`;
          return qb;
        },
        limit(n) {
          st.limit = n;
          return qb;
        },
        maybeSingle() {
          st.maybe = true;
          return qb;
        },
        single() {
          st.single = true;
          return qb;
        },
        insert(values) {
          st.insert = values as Record<string, unknown>;
          return qb;
        },
        then(onFulfilled, onRejected) {
          return exec().then(onFulfilled, onRejected);
        },
      };
      return qb;
    },
  };
}

const base: TxInput = {
  type: "expense",
  amount: 500,
  date: "2026-12-05",
  channel: "GPay",
  account: "bank",
  category: "food",
  note: "Swiggy",
};

describe.skipIf(!URL)("cloud layer against the real database", () => {
  let pool: Pool;
  let admin: any;
  const users: string[] = [];

  const newUser = async () => {
    const id = crypto.randomUUID();
    await admin.query("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@t.test`]);
    users.push(id);
    return id;
  };
  const apiFor = (userId: string) => new CloudApi(makeClient(pool, userId));

  beforeAll(async () => {
    const pg: any = await import("pg");
    const P = pg.default?.Pool ?? pg.Pool;
    // Return values the way PostgREST does: dates and timestamps as text, bigint as a JSON number.
    const types = pg.default?.types ?? pg.types;
    types.setTypeParser(1082, (v: string) => v);
    types.setTypeParser(1184, (v: string) => new Date(v).toISOString());
    types.setTypeParser(20, (v: string) => Number(v));
    pool = new P({ connectionString: URL, max: 4 });
    admin = await pool.connect();
  });
  afterAll(async () => {
    for (const id of users) await admin.query("delete from auth.users where id = $1", [id]);
    admin.release();
    await pool.end();
  });

  const opening: OpeningBalances = {
    balances: { bank: 100000, cash: 10000, loan_receivable: 0, cc_payable: 15000, loan_payable: 0 },
    asOf: "2026-01-01",
  };
  const hdfc: BankAccount = {
    id: "bank:hdfc-savings",
    name: "HDFC Savings",
    bankName: "HDFC",
    last4: "1234",
    opening: 25000,
  };

  function localBook(): LocalSnapshot {
    let txs: Transaction[] = [];
    let t = 1_700_000_000_000;
    const add = (input: TxInput) => {
      txs = addTransaction(txs, input, `local-${txs.length + 1}`, (t += 1));
    };
    add({ ...base, amount: 1234.56, date: "2026-12-03", note: "odd paise" });
    add({
      ...base,
      type: "income",
      category: null,
      incomeSource: "Salary",
      amount: 60000,
      channel: "Bank",
      note: "pay",
    });
    add({
      ...base,
      type: "income",
      category: null,
      incomeSource: "Rental",
      amount: 8000,
      channel: "Bank",
      note: "rent",
    });
    add({ ...base, type: "loan_given", category: null, amount: 10000, channel: "PhonePe" });
    add({ ...base, type: "loan_received", category: null, amount: 4000, channel: "Bank" });
    add({
      ...base,
      type: "loan_taken",
      category: null,
      account: "cash",
      amount: 20000,
      channel: "Cash",
    });
    add({
      ...base,
      type: "loan_repayment",
      category: null,
      account: "cash",
      amount: 5000,
      channel: "Cash",
    });
    add({ ...base, type: "cc_settlement", category: null, amount: 5000, channel: "CRED" });
    add({ ...base, type: "cash_withdrawal", category: null, amount: 2000, channel: "Bank" });
    add({
      ...base,
      type: "internal_transfer",
      category: null,
      transferToAccount: "bank:hdfc-savings",
      amount: 3000,
      channel: "Bank",
    });
    add({ ...base, account: "bank:hdfc-savings", amount: 750.5, note: "from hdfc" });
    // Same createdAt for two rows: import must keep list order.
    add({ ...base, amount: 11, note: "tie-a" });
    txs[txs.length - 1] = { ...txs[txs.length - 1]!, createdAt: 1_700_000_999_999 };
    add({ ...base, amount: 12, note: "tie-b" });
    txs[txs.length - 1] = { ...txs[txs.length - 1]!, createdAt: 1_700_000_999_999 };
    return {
      transactions: txs,
      opening,
      needsOpeningSetup: false,
      bankAccounts: [{ id: "bank", name: "Primary Bank Account", opening: 100000 }, hdfc],
      customIncomeSources: ["Rental"],
    };
  }

  const comparable = (t: Transaction) => ({
    type: t.type,
    amount: t.amount,
    date: t.date,
    channel: t.channel,
    account: t.account,
    transferToAccount: t.transferToAccount,
    category: t.category,
    incomeSource: t.type === "income" ? t.incomeSource : undefined,
    note: t.note,
  });

  it("imports a full local book, verifies totals and is safe to run twice", async () => {
    const user = await newUser();
    const api = apiFor(user);
    const ent = await api.getEntitlement(user);
    expect(ent.canSync).toBe(true);
    expect(ent.trialDaysLeft).toBeGreaterThan(28);

    const bookId = await api.createPersonalBook();
    const snap = localBook();
    const progress: string[] = [];
    const report = await importLocalToCloud(api, bookId, snap, (p) => progress.push(p.step));

    expect(report.skipped).toEqual([]);
    expect(report.imported).toBe(snap.transactions.length);
    expect(report.verified).toBe(true);
    const expected = summarize(snap.transactions, snap.opening, snap.bankAccounts);
    expect(report.cloudNetWorth).toBeCloseTo(expected.closingNetWorth, 2);
    expect(progress).toEqual(
      expect.arrayContaining(["accounts", "opening", "transactions", "verify"]),
    );

    const loaded = await api.loadBook(bookId);
    expect(loaded.transactions.map(comparable)).toEqual(snap.transactions.map(comparable));
    expect(loaded.needsOpeningSetup).toBe(false);
    expect(loaded.opening.balances).toEqual(opening.balances);
    expect(loaded.opening.asOf).toBe("2026-01-01");
    expect(loaded.bankAccounts.map((b) => [b.id, b.opening, b.last4])).toEqual([
      ["bank", 100000, undefined],
      ["bank:hdfc-savings", 25000, "1234"],
    ]);
    expect(loaded.customIncomeSources).toEqual(["Rental"]);

    // The browser summary and the server summary agree to the paisa.
    const server = await api.bookSummary(bookId);
    expect(server.balanced).toBe(true);
    expect(server.net_pl_paise / 100).toBeCloseTo(expected.netPL, 2);
    expect(server.total_assets_paise / 100).toBeCloseTo(expected.totalAssets, 2);
    expect(server.total_liabilities_paise / 100).toBeCloseTo(expected.totalLiabilities, 2);
    expect((await api.integrityCheck(bookId)).every((r) => r.ok)).toBe(true);

    // Running it again changes nothing (client_ref makes every post idempotent).
    const again = await importLocalToCloud(api, bookId, snap);
    expect(again.verified).toBe(true);
    const reloaded = await api.loadBook(bookId);
    expect(reloaded.transactions).toHaveLength(snap.transactions.length);
    expect(reloaded.transactions.map((t) => t.id)).toEqual(loaded.transactions.map((t) => t.id));
  });

  it("posts, edits and voids through the RPCs with paise-exact amounts", async () => {
    const user = await newUser();
    const api = apiFor(user);
    const bookId = await api.createPersonalBook();
    await api.setOpeningBalances(bookId, "2026-01-01", { bank: 10_000_00 });

    const id = await api.postEntry(
      bookId,
      txToPayload({ ...base, amount: 0.1 + 0.2 }, { clientRef: "r1" }),
    );
    expect((await api.listEntries(bookId, [id]))[0]?.amount).toBe(0.3);
    expect(
      await api.postEntry(bookId, txToPayload({ ...base, amount: 99 }, { clientRef: "r1" })),
    ).toBe(id);

    const edited = await api.editEntry(
      id,
      txToPayload({ ...base, amount: 700 }, { clientRef: "r2" }),
    );
    expect(edited).not.toBe(id);
    const list = await api.listEntries(bookId);
    expect(list.map((t) => t.amount)).toEqual([700]);
    expect((await api.bookSummary(bookId)).total_expense_paise).toBe(70_000);

    await api.voidEntry(edited, "test");
    expect(await api.listEntries(bookId)).toEqual([]);
    const sum = await api.bookSummary(bookId);
    expect(sum.total_expense_paise).toBe(0);
    expect(sum.balanced).toBe(true);
    const balances = await api.accountBalances(bookId);
    expect(balances.find((b) => b.code === "bank")?.balance_paise).toBe(10_000_00);
  });

  it("maps every database failure to the right typed error", async () => {
    const user = await newUser();
    const other = await newUser();
    const api = apiFor(user);
    const bookId = await api.createPersonalBook();
    await api.setOpeningBalances(bookId, "2026-01-01", { bank: 1_000_000 });
    const posted = await api.postEntry(bookId, txToPayload(base, { clientRef: "z1" }));

    // 23514: a loan cannot post to income.
    const bad: EntryPayload = {
      type: "loan_given",
      date: "2026-12-05",
      channel: "Bank",
      note: "",
      client_ref: "bad",
      lines: [
        { account: "income", debit_paise: 100 },
        { account: "bank", credit_paise: 100 },
      ],
    };
    await expect(api.postEntry(bookId, bad)).rejects.toMatchObject({
      kind: "validation",
      code: "23514",
    });

    // 23505: duplicate bank account name.
    await api.addBankAccount(bookId, { name: "SBI", openingPaise: 0 });
    await expect(
      api.addBankAccount(bookId, { name: "sbi", openingPaise: 0 }),
    ).rejects.toMatchObject({
      kind: "duplicate",
    });

    // 42501: someone else's book.
    await expect(
      apiFor(other).postEntry(bookId, txToPayload(base, { clientRef: "x" })),
    ).rejects.toMatchObject({
      kind: "forbidden",
    });
    await expect(apiFor(other).voidEntry(posted)).rejects.toMatchObject({ kind: "forbidden" });
    expect(await apiFor(other).listEntries(bookId)).toEqual([]);

    // 23P01 + ZB001: reconcile, then touch a reconciled entry.
    const client = makeClient(pool, user);
    const items = [{ key: "k", reference: "R", action: "cleared", entry_id: posted }];
    const recArgs = {
      p_book_id: bookId,
      p_account_code: "bank",
      p_start: "2026-12-01",
      p_end: "2026-12-31",
      p_stmt_opening_paise: 1_000_000,
      p_stmt_closing_paise: 950_000,
      p_cleared_balance_paise: 950_000,
      p_difference_paise: 0,
      p_items: items,
    };
    const ARGS = {
      ...ARG_TYPES,
      p_account_code: "text",
      p_stmt_opening_paise: "bigint",
      p_stmt_closing_paise: "bigint",
      p_cleared_balance_paise: "bigint",
      p_difference_paise: "bigint",
    };
    Object.assign(ARG_TYPES, ARGS);
    const rec = await client.rpc("record_reconciliation", recArgs);
    expect(rec.error).toBeNull();
    const overlap = await client.rpc("record_reconciliation", {
      ...recArgs,
      p_start: "2026-12-15",
      p_items: [],
    });
    expect(toCloudError(overlap.error)).toMatchObject({ kind: "overlap", code: "23P01" });

    await expect(api.voidEntry(posted)).rejects.toMatchObject({
      kind: "reconciled",
      code: "ZB001",
    });
    await expect(
      api.editEntry(posted, txToPayload({ ...base, amount: 9 }, { clientRef: "e" })),
    ).rejects.toMatchObject({
      kind: "reconciled",
    });
    // Confirmed: succeeds and invalidates the reconciliation.
    await api.voidEntry(posted, "deleted", true);
    const states = await admin.query(
      "select status from public.reconciliations where book_id = $1",
      [bookId],
    );
    expect(states.rows.map((r: { status: string }) => r.status)).toEqual(["invalidated"]);
  });

  it("blocks writes with ZB002 when the plan lapses but keeps data readable", async () => {
    const user = await newUser();
    const api = apiFor(user);
    const bookId = await api.createPersonalBook();
    await api.setOpeningBalances(bookId, "2026-01-01", { bank: 100_000 });
    await api.postEntry(bookId, txToPayload(base, { clientRef: "p1" }));

    await admin.query(
      "update public.entitlements set trial_ends_at = now() - interval '1 day' where user_id = $1",
      [user],
    );
    const ent = await api.getEntitlement(user);
    expect(ent.canSync).toBe(false);
    await expect(
      api.postEntry(bookId, txToPayload(base, { clientRef: "p2" })),
    ).rejects.toMatchObject({
      kind: "plan",
      code: "ZB002",
    });
    expect(await api.listEntries(bookId)).toHaveLength(1);
    expect((await api.bookSummary(bookId)).balanced).toBe(true);

    // A brand-new book needs an active plan too, and says so plainly.
    await admin.query("delete from public.books where id = $1", [bookId]);
    await expect(api.createPersonalBook()).rejects.toMatchObject({ kind: "plan" });

    // Pro restores writes.
    await admin.query(
      "update public.entitlements set plan = 'pro', pro_until = null where user_id = $1",
      [user],
    );
    expect((await api.getEntitlement(user)).canSync).toBe(true);
    await expect(api.createPersonalBook()).resolves.toBeTruthy();
  });

  it("deletes the account and every cloud row, even after the plan has lapsed", async () => {
    const user = await newUser();
    const other = await newUser();
    const api = apiFor(user);
    const bookId = await api.createPersonalBook();
    await api.setOpeningBalances(bookId, "2026-01-01", { bank: 100_000 });
    await api.postEntry(bookId, txToPayload(base, { clientRef: "x1" }));
    const otherApi = apiFor(other);
    const otherBook = await otherApi.createPersonalBook();
    await otherApi.postEntry(otherBook, txToPayload(base, { clientRef: "y1" }));

    await admin.query(
      "update public.entitlements set trial_ends_at = now() - interval '1 day' where user_id = $1",
      [user],
    );
    await api.deleteMyAccount();

    const count = async (sql: string, id: string) =>
      Number((await admin.query(sql, [id])).rows[0].n);
    expect(await count("select count(*) n from auth.users where id = $1", user)).toBe(0);
    expect(await count("select count(*) n from public.books where id = $1", bookId)).toBe(0);
    expect(
      await count("select count(*) n from public.journal_entries where book_id = $1", bookId),
    ).toBe(0);
    expect(await count("select count(*) n from public.entitlements where user_id = $1", user)).toBe(
      0,
    );
    expect(
      await count("select count(*) n from public.journal_entries where book_id = $1", otherBook),
    ).toBe(1);
    // deleting twice is harmless (idempotent)
    await expect(apiFor(user).deleteMyAccount()).resolves.toBeUndefined();
  });

  describe("useLedger in cloud mode", () => {
    let controller: CloudController;
    let api: CloudApi;
    let bookId: string;

    beforeEach(async () => {
      window.localStorage.clear();
      const user = await newUser();
      api = apiFor(user);
      bookId = await api.createPersonalBook();
      await api.setOpeningBalances(bookId, "2026-01-01", {
        bank: 100_000_00,
        cash: 10_000_00,
        cc_payable: 15_000_00,
      });
      controller = { active: true, readOnly: false, api, bookId };
    });

    it("loads the cloud book and never writes cloud data to localStorage", async () => {
      window.localStorage.setItem(
        "zbook:books:v2",
        JSON.stringify({ transactions: [], opening: DEFAULT_OPENING, needsOpeningSetup: false }),
      );
      const before = window.localStorage.getItem("zbook:books:v2");
      const { result } = renderHook(() => useLedger(controller));
      await waitFor(() =>
        expect(result.current.ready && result.current.mode === "cloud").toBe(true),
      );
      expect(result.current.opening.balances.bank).toBe(100000);

      await act(async () => {
        await result.current.add({ ...base, amount: 321.45 });
      });
      expect(result.current.transactions.map((t) => t.amount)).toEqual([321.45]);
      expect(window.localStorage.getItem("zbook:books:v2")).toBe(before);
    });

    it("adds, edits, deletes, imports and manages banks and income sources", async () => {
      const { result } = renderHook(() => useLedger(controller));
      await waitFor(() => expect(result.current.mode).toBe("cloud"));

      await act(async () => {
        await result.current.add({
          ...base,
          type: "income",
          category: null,
          incomeSource: "Consulting Gig",
          amount: 5000,
        });
      });
      const income = result.current.transactions[0]!;
      expect(income.incomeSource).toBe("Consulting Gig");

      await act(async () => {
        await result.current.edit(income.id, {
          ...base,
          type: "income",
          category: null,
          incomeSource: "Consulting Gig",
          amount: 5500,
        });
      });
      expect(result.current.transactions).toHaveLength(1);
      expect(result.current.transactions[0]?.amount).toBe(5500);

      await act(async () => {
        await result.current.addMany([
          { ...base, amount: 10, note: "a" },
          { ...base, amount: 20, note: "b" },
          { ...base, amount: 30, note: "c" },
        ]);
      });
      expect(result.current.transactions).toHaveLength(4);

      let created: BankAccount | null = null;
      await act(async () => {
        created = (await result.current.addBankAccount({
          name: "ICICI",
          last4: "9876",
          opening: 5000,
        })) as BankAccount | null;
      });
      expect(created).toMatchObject({ id: "bank:icici", opening: 5000, last4: "9876" });
      expect(result.current.bankAccounts.map((b) => b.id)).toEqual(["bank", "bank:icici"]);
      await act(async () => {
        await result.current.add({
          ...base,
          account: "bank:icici",
          amount: 100,
          note: "from icici",
        });
      });

      const target = result.current.transactions.find((t) => t.note === "b")!;
      await act(async () => {
        await result.current.remove(target.id);
      });
      expect(result.current.transactions.some((t) => t.note === "b")).toBe(false);

      // The browser engine and the server agree after every kind of change.
      const local = summarize(
        result.current.transactions,
        result.current.opening,
        result.current.bankAccounts,
      );
      const server = await api.bookSummary(bookId);
      expect(server.balanced).toBe(true);
      expect(server.net_worth_paise / 100).toBeCloseTo(local.closingNetWorth, 2);

      await act(async () => {
        await result.current.saveOpening({
          ...result.current.opening,
          balances: { ...result.current.opening.balances, bank: 90000 },
        });
      });
      const afterOpening = await api.bookSummary(bookId);
      expect(afterOpening.balanced).toBe(true);
    });

    it("rejects writes cleanly in read-only mode and runs resets on the server", async () => {
      const { result, rerender } = renderHook(() => useLedger(controller));
      await waitFor(() => expect(result.current.mode).toBe("cloud"));
      await act(async () => {
        await result.current.add({ ...base, amount: 40, origin: "sample" });
        await result.current.add({ ...base, amount: 50 });
      });
      expect(result.current.transactions).toHaveLength(2);

      await act(async () => {
        await result.current.removeSamples();
      });
      expect(result.current.transactions.map((t) => t.amount)).toEqual([50]);

      await act(async () => {
        await result.current.clearTransactions();
      });
      expect(result.current.transactions).toEqual([]);
      expect(result.current.opening.balances.bank).toBe(100000);

      await act(async () => {
        await result.current.factoryReset();
      });
      expect(result.current.needsOpeningSetup).toBe(true);
      expect(result.current.opening.balances.bank).toBe(0);

      controller = { ...controller, readOnly: true };
      rerender();
      await expect(Promise.resolve(result.current.add(base))).rejects.toMatchObject({
        kind: "plan",
      });
      expect(() => result.current.loadSelfTest([])).toThrow(/local books/);
    });
  });
});
