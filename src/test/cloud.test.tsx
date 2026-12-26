import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";

const userEvent = {
  click: async (el: Element) => {
    await act(async () => {
      fireEvent.click(el);
    });
  },
  type: async (el: Element, text: string) => {
    await act(async () => {
      fireEvent.change(el, { target: { value: (el as HTMLInputElement).value + text } });
    });
  },
  clear: async (el: Element) => {
    await act(async () => {
      fireEvent.change(el, { target: { value: "" } });
    });
  },
};
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
import { toast } from "sonner";

import {
  CloudError,
  entryToTransaction,
  openingFromRpc,
  openingToRpc,
  toCloudError,
  txToPayload,
  type EntryRow,
} from "@/lib/cloud-codec";
import { computeEntitlement } from "@/lib/cloud-api";
import { buildImportPayloads } from "@/lib/cloud-import";
import { BACKUP_VERSION, createBackup, parseBackup, backupFilename } from "@/lib/backup";
import {
  SYNC_MODE_KEY,
  loadLocalBook,
  readSyncPreference,
  writeSyncPreference,
} from "@/lib/local-store";
import {
  TX_TYPES,
  addTransaction,
  getPosting,
  normalizeInput,
  type BankAccount,
  type Transaction,
  type TxInput,
  type TxType,
} from "@/lib/ledger";
import { useLedger } from "@/hooks/use-ledger";
import { useGuardedMutation } from "@/hooks/use-guarded-mutation";
import { ReconciledConfirmDialog } from "@/components/finance/ReconciledConfirmDialog";
import { CloudSyncCard } from "@/components/finance/CloudSyncCard";
import type { CloudState } from "@/hooks/use-cloud";

const base: TxInput = {
  type: "expense",
  amount: 500,
  date: "2026-12-05",
  channel: "GPay",
  account: "bank",
  category: "food",
  note: "Swiggy",
};

const inputFor = (type: TxType): TxInput => ({
  ...base,
  type,
  category: type === "expense" ? "food" : null,
  ...(type === "income" ? { incomeSource: "Salary" } : {}),
  ...(type === "internal_transfer" ? { transferToAccount: "cash" as const } : {}),
  ...(type === "cash_withdrawal" ? { transferToAccount: "cash" as const } : {}),
  ...(type === "loan_repayment" || type === "loan_taken" ? { account: "cash" as const } : {}),
});

// jsdom's Blob/File lack text(); browsers have it.
if (!Blob.prototype.text) {
  Blob.prototype.text = function (this: Blob) {
    return new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error);
      r.readAsText(this);
    });
  };
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe("cloud codec", () => {
  it.each(TX_TYPES)("builds a balanced one-debit one-credit payload for %s", (type) => {
    const input = inputFor(type);
    const payload = txToPayload(input, { clientRef: "ref-1", createdAtMs: 42 });
    expect(payload).toMatchObject({
      type,
      client_ref: "ref-1",
      created_at_ms: 42,
      date: "2026-12-05",
    });
    expect(payload.lines).toHaveLength(2);
    const [debit, credit] = payload.lines;
    expect(debit?.debit_paise).toBe(50000);
    expect(credit?.credit_paise).toBe(50000);
    const posting = getPosting(normalizeInput(input));
    expect(debit?.account).toBe(posting.debit);
    expect(credit?.account).toBe(posting.credit);
  });

  it.each(TX_TYPES)("round-trips %s through list_entries rows", (type) => {
    const input = inputFor(type);
    const payload = txToPayload(input, { clientRef: "r" });
    const row: EntryRow = {
      id: "11111111-1111-1111-1111-111111111111",
      entry_type: payload.type,
      entry_date: payload.date,
      channel: payload.channel,
      amount_paise: payload.lines[0]!.debit_paise!,
      note: payload.note,
      origin: null,
      client_ref: "r",
      created_at: "2026-12-05T10:00:00.000Z",
      lines: payload.lines.map((l) => ({
        account: l.account,
        debit_paise: l.debit_paise ?? 0,
        credit_paise: l.credit_paise ?? 0,
      })),
    };
    const tx = entryToTransaction(row);
    const expected = normalizeInput(input);
    expect(tx).toMatchObject({
      type: expected.type,
      amount: expected.amount,
      date: expected.date,
      channel: expected.channel,
      account: expected.account,
      category: expected.category,
      note: expected.note,
      createdAt: Date.parse("2026-12-05T10:00:00.000Z"),
    });
    if (expected.transferToAccount) expect(tx.transferToAccount).toBe(expected.transferToAccount);
  });

  it("uses exact integer paise, never floats", () => {
    expect(
      txToPayload({ ...base, amount: 0.1 + 0.2 }, { clientRef: "a" }).lines[0]?.debit_paise,
    ).toBe(30);
    expect(
      txToPayload({ ...base, amount: 1234.56 }, { clientRef: "a" }).lines[0]?.debit_paise,
    ).toBe(123456);
    expect(txToPayload({ ...base, amount: 19.99 }, { clientRef: "a" }).lines[0]?.debit_paise).toBe(
      1999,
    );
  });

  it("maps income sources and rewrites bank codes", () => {
    const rental = txToPayload(
      { ...inputFor("income"), incomeSource: "Rental" },
      { clientRef: "a" },
    );
    expect(rental.lines[1]?.account).toBe("income:Rental");
    const salary = txToPayload(inputFor("income"), { clientRef: "a" });
    expect(salary.lines[1]?.account).toBe("income");
    const mapped = txToPayload(
      { ...base, account: "bank:hdfc" },
      { clientRef: "a", codeMap: { "bank:hdfc": "bank:hdfc-2" } },
    );
    expect(mapped.lines[1]?.account).toBe("bank:hdfc-2");
  });

  it("rejects what the database would reject, before any request is made", () => {
    expect(() => txToPayload({ ...base, amount: 0 }, { clientRef: "a" })).toThrow(
      /greater than zero/,
    );
    expect(() => txToPayload({ ...base, amount: -5 }, { clientRef: "a" })).toThrow();
    expect(() => txToPayload({ ...base, date: "2026-02-30" }, { clientRef: "a" })).toThrow(
      /valid date/,
    );
    expect(() => txToPayload({ ...base, date: "05/12/2026" }, { clientRef: "a" })).toThrow(
      /valid date/,
    );
    expect(() =>
      txToPayload({ ...base, channel: "Venmo" as TxInput["channel"] }, { clientRef: "a" }),
    ).toThrow(/channel/);
    expect(() =>
      txToPayload(
        { ...inputFor("internal_transfer"), transferToAccount: "bank" },
        { clientRef: "a" },
      ),
    ).toThrow(/different/);
  });

  it("converts opening balances both ways", () => {
    const rpc = openingFromRpc({
      as_of: "2026-01-01",
      setup_done: true,
      balances: { bank: 10000000, cash: 1000000, cc_payable: 1500000 },
    });
    expect(rpc.balances).toEqual({
      bank: 100000,
      cash: 10000,
      loan_receivable: 0,
      cc_payable: 15000,
      loan_payable: 0,
    });
    expect(openingFromRpc({ as_of: null, setup_done: false, balances: {} }).balances.bank).toBe(0);
    const banks: BankAccount[] = [
      { id: "bank", name: "Primary", opening: 100000 },
      { id: "bank:hdfc", name: "HDFC", opening: 250.5 },
    ];
    expect(openingToRpc(rpc, banks)).toEqual({
      bank: 10000000,
      cash: 1000000,
      cc_payable: 1500000,
      "bank:hdfc": 25050,
    });
  });
});

describe("cloud error mapping", () => {
  it.each([
    [{ code: "ZB001", message: "x" }, "reconciled", /matched/i],
    [{ code: "ZB002", message: "x" }, "plan", /Pro plan/],
    [{ code: "23514", message: "Entry is not balanced: debits 1" }, "validation", /not balanced/],
    [
      { code: "23514", message: 'new row violates check constraint "x"' },
      "validation",
      /isn't valid/,
    ],
    [{ code: "23505", message: "That bank already exists" }, "duplicate", /already exists/],
    [
      { code: "23505", message: 'duplicate key value violates "accounts_unique_name"' },
      "duplicate",
      /already have an account/,
    ],
    [{ code: "23P01", message: "overlap" }, "overlap", /overlap a bank statement/],
    [{ code: "42501", message: "permission denied for table x" }, "forbidden", /permission/],
    [
      { code: "42501", message: "You do not have access to this book" },
      "forbidden",
      /do not have access/,
    ],
    [{ code: "28000", message: "Not signed in" }, "auth", /sign in/i],
    [{ code: "PGRST301", message: "JWT expired" }, "auth", /expired/],
    [{ status: 401, message: "nope" }, "auth", /expired/],
    [{ code: "XX000", message: "boom" }, "unknown", /boom/],
  ])("maps %j to %s", (input, kind, text) => {
    const err = toCloudError(input);
    expect(err).toBeInstanceOf(CloudError);
    expect(err.kind).toBe(kind);
    expect(err.message).toMatch(text);
  });

  it("recognises offline failures and keeps CloudErrors unchanged", () => {
    expect(toCloudError(new TypeError("Failed to fetch")).kind).toBe("network");
    const original = new CloudError("plan", "x");
    expect(toCloudError(original)).toBe(original);
    expect(toCloudError(null).kind).toBe("unknown");
  });
});

describe("entitlement", () => {
  const now = Date.parse("2026-12-21T00:00:00Z");
  it("reads trial, Pro and lapsed states", () => {
    expect(
      computeEntitlement({ plan: "free", trial_ends_at: "2027-01-10T00:00:00Z" }, now),
    ).toMatchObject({
      canSync: true,
      trialDaysLeft: 20,
    });
    expect(
      computeEntitlement({ plan: "free", trial_ends_at: "2026-12-01T00:00:00Z" }, now),
    ).toMatchObject({
      canSync: false,
      trialDaysLeft: 0,
    });
    expect(
      computeEntitlement({ plan: "pro", pro_until: null, trial_ends_at: null }, now).canSync,
    ).toBe(true);
    expect(
      computeEntitlement({ plan: "pro", pro_until: "2026-12-20T00:00:00Z" }, now).canSync,
    ).toBe(false);
    expect(computeEntitlement(null, now).canSync).toBe(false);
  });
});

describe("one-time import payloads", () => {
  const make = (id: string, createdAt: number, over: Partial<Transaction> = {}): Transaction => ({
    ...(normalizeInput(base) as TxInput),
    id,
    createdAt,
    ...over,
  });

  it("keeps the original order and uses the local id as client_ref", () => {
    const { payloads, skipped } = buildImportPayloads(
      [make("c", 30), make("a", 10), make("tie-1", 20), make("tie-2", 20)],
      {},
    );
    expect(skipped).toEqual([]);
    expect(payloads.map((p) => p.client_ref)).toEqual(["a", "tie-1", "tie-2", "c"]);
    expect(payloads.map((p) => p.created_at_ms)).toEqual([10, 20, 20, 30]);
  });

  it("skips duplicate ids and invalid rows with a reason, never aborting the rest", () => {
    const { payloads, skipped } = buildImportPayloads(
      [
        make("ok", 1),
        make("ok", 2),
        make("bad-date", 3, { date: "2026-13-45" }),
        make("bad-transfer", 4, {
          type: "internal_transfer",
          category: null,
          account: "bank",
          transferToAccount: "bank",
        }),
      ],
      {},
    );
    expect(payloads.map((p) => p.client_ref)).toEqual(["ok"]);
    expect(skipped.map((s) => s.id).sort()).toEqual(["bad-date", "bad-transfer", "ok"]);
    expect(skipped.find((s) => s.id === "ok")?.reason).toMatch(/Duplicate/);
  });

  it("rewrites renamed bank codes", () => {
    const { payloads } = buildImportPayloads([make("x", 1, { account: "bank:hdfc" })], {
      "bank:hdfc": "bank:hdfc-2",
    });
    expect(payloads[0]?.lines[1]?.account).toBe("bank:hdfc-2");
  });
});

describe("backup & restore", () => {
  const txs = (): Transaction[] => {
    let list: Transaction[] = [];
    list = addTransaction(list, base, "t1", 1);
    list = addTransaction(list, { ...inputFor("income"), amount: 1234.56 }, "t2", 2);
    list = addTransaction(
      list,
      { ...inputFor("internal_transfer"), transferToAccount: "bank:hdfc" },
      "t3",
      3,
    );
    return list;
  };
  const state = () => ({
    transactions: txs(),
    opening: {
      balances: { bank: 1000, cash: 50, loan_receivable: 0, cc_payable: 20, loan_payable: 0 },
      asOf: "2026-01-01",
    },
    needsOpeningSetup: false,
    bankAccounts: [
      { id: "bank" as const, name: "Primary Bank Account", opening: 1000 },
      { id: "bank:hdfc" as const, name: "HDFC", opening: 0, last4: "1234" },
    ],
    customIncomeSources: ["Rental"],
  });

  it("round-trips exactly through JSON text", () => {
    const backup = createBackup(state(), "local", new Date("2026-12-21T05:00:00Z"));
    const parsed = parseBackup(JSON.stringify(backup));
    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(parsed.transactions).toEqual(backup.transactions);
    expect(parsed.opening).toEqual(backup.opening);
    expect(parsed.bankAccounts).toEqual(backup.bankAccounts);
    expect(parsed.customIncomeSources).toEqual(["Rental"]);
    expect(backupFilename(new Date(2026, 11, 21))).toBe("zbook-backup-2026-12-21.json");
  });

  it("keeps legacy undated opening balances undated", () => {
    const backup = createBackup({ ...state(), opening: { ...state().opening, asOf: "" } }, "local");
    expect(parseBackup(JSON.stringify(backup)).opening.asOf).toBe("");
  });

  const corrupt = (mutate: (b: Record<string, unknown>) => void) => {
    const b = JSON.parse(JSON.stringify(createBackup(state(), "local"))) as Record<string, unknown>;
    mutate(b);
    return JSON.stringify(b);
  };
  const firstTx = (b: Record<string, unknown>) =>
    (b["transactions"] as Record<string, unknown>[])[0]!;

  it.each([
    ["not JSON", () => "{nope", /not valid JSON/],
    ["a different app", () => corrupt((b) => void (b["app"] = "other")), /not a Zbook backup/],
    ["a newer version", () => corrupt((b) => void (b["version"] = 99)), /newer version/],
    [
      "no transactions list",
      () => corrupt((b) => void delete b["transactions"]),
      /no transactions list/,
    ],
    ["a zero amount", () => corrupt((b) => void (firstTx(b)["amount"] = 0)), /invalid amount/],
    ["a text amount", () => corrupt((b) => void (firstTx(b)["amount"] = "5")), /invalid amount/],
    [
      "an impossible date",
      () => corrupt((b) => void (firstTx(b)["date"] = "2026-02-30")),
      /valid date/,
    ],
    ["an unknown type", () => corrupt((b) => void (firstTx(b)["type"] = "gift")), /unknown type/],
    ["an unknown channel", () => corrupt((b) => void (firstTx(b)["channel"] = "Venmo")), /channel/],
    [
      "a bad account",
      () => corrupt((b) => void (firstTx(b)["account"] = "savings")),
      /invalid account/,
    ],
    ["a bad category", () => corrupt((b) => void (firstTx(b)["category"] = "gold")), /category/],
    [
      "duplicate ids",
      () =>
        corrupt((b) => void ((b["transactions"] as Record<string, unknown>[])[1]!["id"] = "t1")),
      /duplicate/,
    ],
    [
      "a transfer into the same account",
      () =>
        corrupt((b) => {
          const t = (b["transactions"] as Record<string, unknown>[])[2]!;
          t["transferToAccount"] = t["account"];
        }),
      /different/,
    ],
    [
      "negative opening",
      () =>
        corrupt((b) => void ((b["opening"] as { balances: { bank: number } }).balances.bank = -1)),
      /non-negative/,
    ],
  ])("rejects a backup with %s", (_name, make, message) => {
    expect(() => parseBackup(make())).toThrow(message);
  });
});

describe("local-first storage", () => {
  it("defaults to the local book and remembers the sync choice", () => {
    expect(readSyncPreference()).toBe("local");
    writeSyncPreference("cloud");
    expect(window.localStorage.getItem(SYNC_MODE_KEY)).toBe("cloud");
    expect(readSyncPreference()).toBe("cloud");
    writeSyncPreference("local");
    expect(readSyncPreference()).toBe("local");
  });

  it("works with no cloud controller: add, edit, delete persist to localStorage", () => {
    const { result } = renderHook(() => useLedger());
    act(() => {
      result.current.add(base);
    });
    expect(result.current.mode).toBe("local");
    expect(result.current.transactions).toHaveLength(1);
    const id = result.current.transactions[0]!.id;
    act(() => {
      result.current.edit(id, { ...base, amount: 900 });
    });
    expect(result.current.transactions[0]?.amount).toBe(900);
    expect(loadLocalBook().transactions).toHaveLength(1);
    act(() => {
      result.current.remove(id);
    });
    expect(loadLocalBook().transactions).toHaveLength(0);
  });

  it("addBankAccount returns the created account immediately and de-duplicates ids", () => {
    const { result } = renderHook(() => useLedger());
    let first: BankAccount | null = null;
    let second: BankAccount | null = null;
    act(() => {
      first = result.current.addBankAccount({
        name: "HDFC Savings",
        last4: "12-34",
        opening: 500,
      }) as BankAccount | null;
    });
    expect(first).toMatchObject({ id: "bank:hdfc-savings", last4: "1234", opening: 500 });
    act(() => {
      second = result.current.addBankAccount({
        name: "HDFC Savings",
        opening: 0,
      }) as BankAccount | null;
    });
    expect(second).toMatchObject({ id: "bank:hdfc-savings-2" });
    expect(result.current.bankAccounts.map((b) => b.id)).toEqual([
      "bank",
      "bank:hdfc-savings",
      "bank:hdfc-savings-2",
    ]);
    expect(() => result.current.addBankAccount({ name: "  ", opening: 0 })).toThrow(/name/);
    expect(() => result.current.addBankAccount({ name: "X", opening: -5 })).toThrow(/0 or greater/);
  });

  it("restores a backup into the local book only", () => {
    const { result } = renderHook(() => useLedger());
    const backup = parseBackup(
      JSON.stringify(
        createBackup(
          {
            transactions: addTransaction([], base, "r1", 1),
            opening: result.current.opening,
            needsOpeningSetup: false,
            bankAccounts: result.current.bankAccounts,
            customIncomeSources: [],
          },
          "local",
        ),
      ),
    );
    act(() => result.current.restoreLocal(backup));
    expect(result.current.transactions.map((t) => t.id)).toEqual(["r1"]);
    expect(loadLocalBook().transactions.map((t) => t.id)).toEqual(["r1"]);
  });
});

describe("guarded mutations (ZB001 and friends)", () => {
  const reconciledError = Object.assign(new CloudError("reconciled", "x", "ZB001"));

  it("asks before invalidating a reconciliation, then retries with the flag", async () => {
    const run = vi.fn<(o: { invalidateReconciliations?: boolean }) => Promise<void>>();
    run.mockRejectedValueOnce(reconciledError).mockResolvedValueOnce(undefined);
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useGuardedMutation());

    let ok = true;
    await act(async () => {
      ok = await result.current.attempt(run, "delete", "Deleted", onSuccess);
    });
    expect(ok).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({});
    expect(result.current.reconciled?.action).toBe("delete");
    expect(toast.error).not.toHaveBeenCalled();

    await act(async () => {
      ok = await result.current.confirmReconciled();
    });
    expect(ok).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({ invalidateReconciliations: true });
    expect(result.current.reconciled).toBeNull();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Deleted");
  });

  it("does nothing further when the user keeps the entry", async () => {
    const run = vi.fn().mockRejectedValue(reconciledError);
    const { result } = renderHook(() => useGuardedMutation());
    await act(async () => {
      await result.current.attempt(run, "edit", "Saved");
    });
    expect(result.current.reconciled?.action).toBe("edit");
    act(() => result.current.cancelReconciled());
    expect(result.current.reconciled).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => {
      expect(await result.current.confirmReconciled()).toBe(false);
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does not loop if the confirmed retry fails again", async () => {
    const run = vi.fn().mockRejectedValue(reconciledError);
    const { result } = renderHook(() => useGuardedMutation());
    await act(async () => {
      await result.current.attempt(run, "delete", "Deleted");
    });
    await act(async () => {
      await result.current.confirmReconciled();
    });
    expect(run).toHaveBeenCalledTimes(2);
    expect(result.current.reconciled).toBeNull();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ code: "ZB002" }, true],
    [{ code: "28000" }, true],
    [{ code: "23514", message: "Entry is not balanced" }, false],
    [{ code: "23505", message: "That already exists." }, false],
    [{ code: "23P01" }, false],
    [{ code: "42501", message: "You do not have access to this book" }, false],
  ])("reports %j with a readable message (session refresh: %s)", async (failure, refreshes) => {
    const onSessionProblem = vi.fn();
    const { result } = renderHook(() => useGuardedMutation(onSessionProblem));
    await act(async () => {
      expect(await result.current.attempt(() => Promise.reject(failure), "add", "Added")).toBe(
        false,
      );
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(result.current.reconciled).toBeNull();
    expect(onSessionProblem).toHaveBeenCalledTimes(refreshes ? 1 : 0);
  });

  it("never opens the reconciliation dialog for a new entry", async () => {
    const { result } = renderHook(() => useGuardedMutation());
    await act(async () => {
      await result.current.attempt(() => Promise.reject(reconciledError), "add", "Added");
    });
    expect(result.current.reconciled).toBeNull();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("shows local validation errors too, and ignores double taps in attemptOnce", async () => {
    const { result } = renderHook(() => useGuardedMutation());
    await act(async () => {
      await result.current.attempt(
        () => {
          throw new Error("Amount must be greater than zero");
        },
        "add",
        "Added",
      );
    });
    expect(toast.error).toHaveBeenCalledWith("Amount must be greater than zero");

    let release: () => void = () => undefined;
    const slow = vi.fn(() => new Promise<void>((r) => (release = r)));
    let first!: Promise<boolean>;
    let second!: boolean;
    await act(async () => {
      first = result.current.attemptOnce(slow, "add", "Added");
      second = await result.current.attemptOnce(slow, "add", "Added");
      release();
      await first;
    });
    expect(second).toBe(false);
    expect(slow).toHaveBeenCalledTimes(1);
  });
});

describe("components", () => {
  it("ReconciledConfirmDialog words the delete and edit cases and confirms", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <ReconciledConfirmDialog open action="delete" onConfirm={onConfirm} onCancel={onCancel} />,
    );
    expect(screen.getByText(/matched with your bank statement/i)).toBeInTheDocument();
    expect(screen.getByText(/Deleting it will undo that match/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete anyway" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    rerender(
      <ReconciledConfirmDialog open action="edit" onConfirm={onConfirm} onCancel={onCancel} />,
    );
    expect(screen.getByText(/Changing it will undo that match/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(onCancel).toHaveBeenCalled();
  });

  const cloudState = (over: Partial<CloudState> = {}): CloudState =>
    ({
      status: "signed-out",
      user: null,
      entitlement: null,
      hasCloudBook: false,
      preferCloud: false,
      error: null,
      active: false,
      readOnly: false,
      api: null,
      bookId: null,
      sendCode: vi.fn().mockResolvedValue(undefined),
      verifyCode: vi.fn().mockResolvedValue(undefined),
      signOut: vi.fn().mockResolvedValue(undefined),
      ensureBook: vi.fn(),
      setPreferCloud: vi.fn(),
      refresh: vi.fn().mockResolvedValue(undefined),
      ...over,
    }) as CloudState;

  const renderCard = (cloud: CloudState) => {
    const { result } = renderHook(() => useLedger());
    return render(<CloudSyncCard cloud={cloud} ledger={result.current} />);
  };

  it("keeps backup available and explains when Cloud Sync is unavailable", () => {
    renderCard(cloudState({ status: "unavailable" }));
    expect(screen.getByRole("button", { name: /Download backup/ })).toBeEnabled();
    expect(screen.getByText(/not available in this build/i)).toBeInTheDocument();
  });

  it("signs in with an email code and rejects bad input without calling the server", async () => {
    const cloud = cloudState();
    renderCard(cloud);
    await userEvent.type(screen.getByLabelText("Email"), "not-an-email");
    await act(async () => {
      fireEvent.submit(screen.getByLabelText("Email").closest("form")!);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/valid email/);
    expect(cloud.sendCode).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText("Email"));
    await userEvent.type(screen.getByLabelText("Email"), "me@example.com");
    await userEvent.click(screen.getByRole("button", { name: /Email me a sign-in code/ }));
    expect(cloud.sendCode).toHaveBeenCalledWith("me@example.com");

    await userEvent.type(await screen.findByLabelText("Code"), "12");
    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/code from your email/);
    await userEvent.type(screen.getByLabelText("Code"), "3456");
    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(cloud.verifyCode).toHaveBeenCalledWith("me@example.com", "123456");
  });

  it("offers the one-time upload for a signed-in user on a trial", async () => {
    window.localStorage.setItem(
      "zbook:books:v2",
      JSON.stringify({
        transactions: addTransaction([], base, "u1", 1),
        opening: {
          balances: { bank: 100, cash: 0, loan_receivable: 0, cc_payable: 0, loan_payable: 0 },
          asOf: "2026-01-01",
        },
        needsOpeningSetup: false,
      }),
    );
    renderCard(
      cloudState({
        status: "ready",
        user: { id: "u", email: "me@example.com" },
        entitlement: computeEntitlement({
          plan: "free",
          trial_ends_at: new Date(Date.now() + 10 * 86_400_000).toISOString(),
        }),
      }),
    );
    expect(screen.getByText(/Free trial: \d+ days? left/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Upload this device's books/ }));
    expect(await screen.findByText(/Your 1 transactions/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing on this device is deleted/)).toBeInTheDocument();
  });

  it("delete account: needs the typed word, calls the server, clears the cloud choice and signs out", async () => {
    const deleteMyAccount = vi.fn().mockResolvedValue(undefined);
    const cloud = cloudState({
      status: "ready",
      user: { id: "u", email: "me@example.com" },
      readOnly: true,
      entitlement: computeEntitlement({ plan: "free", trial_ends_at: "2020-01-01T00:00:00Z" }),
      api: { deleteMyAccount } as unknown as CloudState["api"],
    });
    renderCard(cloud);
    await userEvent.click(screen.getByRole("button", { name: /Delete account & cloud data/ }));
    const confirm = screen.getByRole("button", { name: "Delete everything" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Type DELETE/), "delete");
    expect(screen.getByRole("button", { name: "Delete everything" })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText(/Type DELETE/));
    await userEvent.type(screen.getByLabelText(/Type DELETE/), "DELETE");
    await userEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    await waitFor(() => expect(deleteMyAccount).toHaveBeenCalledTimes(1));
    expect(cloud.setPreferCloud).toHaveBeenCalledWith(false);
    expect(cloud.signOut).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/deleted/));
  });

  it("delete account: a server failure keeps the user signed in and shows why", async () => {
    const deleteMyAccount = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const cloud = cloudState({
      status: "ready",
      user: { id: "u", email: "me@example.com" },
      api: { deleteMyAccount } as unknown as CloudState["api"],
    });
    renderCard(cloud);
    await userEvent.click(screen.getByRole("button", { name: /Delete account & cloud data/ }));
    await userEvent.type(screen.getByLabelText(/Type DELETE/), "DELETE");
    await userEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(cloud.signOut).not.toHaveBeenCalled();
    expect(cloud.setPreferCloud).not.toHaveBeenCalled();
  });

  it("shows read-only copy and no upload button once the plan has ended", () => {
    renderCard(
      cloudState({
        status: "ready",
        readOnly: true,
        user: { id: "u", email: "me@example.com" },
        entitlement: computeEntitlement({ plan: "free", trial_ends_at: "2020-01-01T00:00:00Z" }),
      }),
    );
    expect(screen.getByText(/read-only until you renew/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Upload/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Download backup/ })).toBeEnabled();
  });

  it("downloads a backup and restores one from a file after confirmation", async () => {
    const created: Blob[] = [];
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: (b: Blob) => (created.push(b), "blob:x"),
      revokeObjectURL: () => undefined,
    });
    const { container } = renderCard(cloudState({ status: "unavailable" }));
    await userEvent.click(screen.getByRole("button", { name: /Download backup/ }));
    expect(created).toHaveLength(1);
    const text = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(created[0]!);
    });
    expect(JSON.parse(text)).toMatchObject({ app: "zbook", version: BACKUP_VERSION });

    const bad = new File(["{nope"], "bad.json", { type: "application/json" });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [bad] } });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/not valid JSON/)),
    );

    const good = new File([text], "ok.json", { type: "application/json" });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [good] } });
    expect(await screen.findByText(/Restore this backup\?/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Restored/));
    vi.unstubAllGlobals();
  });
});
