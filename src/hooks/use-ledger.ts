import { useCallback, useEffect, useState } from "react";
import {
  addTransaction,
  addIncomeSource,
  deleteTransaction,
  editTransaction,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_OPENING,
  ZERO_OPENING,
  makeBankAccountId,
  normalizeBankAccounts,
  validateOpening,
  removeSampleTransactions,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";

const STORAGE_KEY = "ledgerlite:v1";
const BANKS_STORAGE_KEY = "zbook:bank-accounts:v1";

function load(): Transaction[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is Transaction =>
        typeof t === "object" &&
        t !== null &&
        typeof (t as Transaction).id === "string" &&
        typeof (t as Transaction).amount === "number" &&
        typeof (t as Transaction).date === "string",
    );
  } catch {
    return [];
  }
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `tx-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function useLedger() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [customIncomeSources, setCustomIncomeSources] = useState<string[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([...DEFAULT_BANK_ACCOUNTS]);
  const [opening, setOpening] = useState<OpeningBalances>(DEFAULT_OPENING);
  const [needsOpeningSetup, setNeedsOpeningSetup] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setTransactions(load());
    let loadedOpening = DEFAULT_OPENING;
    try {
      const saved = window.localStorage.getItem("zbook:books:v2");
      if (saved) {
        const book = JSON.parse(saved);
        if (Array.isArray(book.transactions)) setTransactions(book.transactions);
        if (book.opening) {
          loadedOpening = book.opening.asOf
            ? validateOpening(book.opening)
            : { ...validateOpening({ ...book.opening, asOf: "2026-01-01" }), asOf: "" };
          setOpening(loadedOpening);
        }
        setNeedsOpeningSetup(book.needsOpeningSetup === true);
      }
    } catch {
      /* Retain legacy entries and default openings if a saved book is invalid. */
    }
    try {
      const savedBanksRaw = window.localStorage.getItem(BANKS_STORAGE_KEY);
      if (savedBanksRaw) {
        const parsedBanks: unknown = JSON.parse(savedBanksRaw);
        if (Array.isArray(parsedBanks)) {
          setBankAccounts(
            normalizeBankAccounts(parsedBanks as BankAccount[], loadedOpening.balances.bank),
          );
        }
      } else {
        setBankAccounts(normalizeBankAccounts([], loadedOpening.balances.bank));
      }
    } catch {
      setBankAccounts(normalizeBankAccounts([], loadedOpening.balances.bank));
    }
    try {
      const saved: unknown = JSON.parse(
        window.localStorage.getItem("zbook:income-sources:v1") ?? "[]",
      );
      if (Array.isArray(saved))
        setCustomIncomeSources(
          saved.filter((s): s is string => typeof s === "string" && !!s.trim()),
        );
    } catch {
      /* Keep the seeded sources when storage is unavailable. */
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(
        "zbook:books:v2",
        JSON.stringify({ transactions, opening, needsOpeningSetup }),
      );
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch {
      // storage full or blocked: keep working in memory
    }
  }, [transactions, opening, needsOpeningSetup, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(BANKS_STORAGE_KEY, JSON.stringify(bankAccounts));
    } catch {
      /* Retain bank accounts in memory. */
    }
  }, [bankAccounts, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem("zbook:income-sources:v1", JSON.stringify(customIncomeSources));
    } catch {
      /* Retain sources in memory. */
    }
  }, [customIncomeSources, ready]);

  const createIncomeSource = (name: string) => {
    const next = addIncomeSource(customIncomeSources, name);
    setCustomIncomeSources(next);
    return next[next.length - 1] ?? name.trim();
  };

  const addBankAccount = useCallback(
    (input: { name: string; bankName?: string; last4?: string; opening: number }) => {
      const trimmedName = input.name.trim();
      if (!trimmedName) throw new Error("Enter a bank account name.");
      const openingAmount = Number.isFinite(input.opening)
        ? Math.round(input.opening * 100) / 100
        : 0;
      const cleanLast4 = input.last4?.replace(/\D/g, "").slice(-4) || undefined;
      let created: BankAccount | null = null;
      setBankAccounts((prev) => {
        const existingIds = prev.map((b) => b.id);
        const id = makeBankAccountId(trimmedName, existingIds);
        created = {
          id,
          name: trimmedName,
          ...(input.bankName?.trim() ? { bankName: input.bankName.trim() } : {}),
          ...(cleanLast4 ? { last4: cleanLast4 } : {}),
          opening: openingAmount,
        };
        return [...prev, created];
      });
      return created;
    },
    [],
  );

  const add = useCallback((input: TxInput) => {
    setTransactions((prev) => addTransaction(prev, input, newId(), Date.now()));
  }, []);
  const addMany = useCallback((inputs: TxInput[]) => {
    setTransactions((prev) => {
      let next = prev;
      const now = Date.now();
      inputs.forEach((input, i) => {
        next = addTransaction(next, input, newId(), now + i);
      });
      return next;
    });
  }, []);
  const edit = useCallback((id: string, input: TxInput) => {
    setTransactions((prev) => editTransaction(prev, id, input));
  }, []);
  const remove = useCallback((id: string) => {
    setTransactions((prev) => deleteTransaction(prev, id));
  }, []);
  const replaceAll = useCallback((next: Transaction[]) => setTransactions(next), []);

  const saveOpening = (input: OpeningBalances) => {
    const validated = validateOpening(input);
    setOpening(validated);
    setBankAccounts((prev) =>
      prev.map((b) => (b.id === "bank" ? { ...b, opening: validated.balances.bank } : b)),
    );
    setNeedsOpeningSetup(false);
  };
  const factoryReset = () => {
    setTransactions([]);
    setOpening(ZERO_OPENING);
    setBankAccounts([...DEFAULT_BANK_ACCOUNTS].map((b) => ({ ...b, opening: 0 })));
    setNeedsOpeningSetup(true);
  };
  const loadSelfTest = (next: Transaction[]) => {
    setTransactions(next);
    // Scripted totals require the original fixture, not user-defined openings.
    setOpening(DEFAULT_OPENING);
    setBankAccounts(normalizeBankAccounts([], DEFAULT_OPENING.balances.bank));
    setNeedsOpeningSetup(false);
  };

  return {
    transactions,
    bankAccounts,
    addBankAccount,
    opening,
    needsOpeningSetup,
    saveOpening,
    factoryReset,
    loadSelfTest,
    removeSamples: () => setTransactions((prev) => removeSampleTransactions(prev)),
    clearTransactions: () => setTransactions([]),
    customIncomeSources,
    createIncomeSource,
    ready,
    add,
    addMany,
    edit,
    remove,
    replaceAll,
  };
}