import { useCallback, useEffect, useState } from "react";
import {
  addTransaction,
  addIncomeSource,
  deleteTransaction,
  editTransaction,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";

const STORAGE_KEY = "ledgerlite:v1";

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
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setTransactions(load());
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
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch {
      // storage full or blocked: keep working in memory
    }
  }, [transactions, ready]);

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

  return {
    transactions,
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
