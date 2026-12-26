import { useCallback, useEffect, useRef, useState } from "react";
import {
  addTransaction,
  addIncomeSource,
  deleteTransaction,
  editTransaction,
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_OPENING,
  INCOME_SOURCES,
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
import type { BookSnapshot, CloudApi, ResetMode } from "@/lib/cloud-api";
import {
  CloudError,
  describeCloudError,
  openingToRpc,
  toCloudError,
  toPaise,
  txToPayload,
} from "@/lib/cloud-codec";
import {
  BANKS_KEY,
  BOOK_KEY,
  LEGACY_TX_KEY,
  SOURCES_KEY,
  loadLocalBook,
  type LocalBook,
} from "@/lib/local-store";

/** What the ledger needs to know about Cloud Sync. Provided by useCloud(). */
export interface CloudController {
  /** True when the user chose Cloud Sync and the session, plan and book are ready. */
  active: boolean;
  /** Plan lapsed: reads work, writes are blocked (the database enforces this too). */
  readOnly: boolean;
  api: CloudApi | null;
  bookId: string | null;
}

export interface MutationOptions {
  /** Confirms ZB001: the entry belongs to a completed bank reconciliation. */
  invalidateReconciliations?: boolean;
}

/** Local mode runs synchronously (returns void); cloud mode returns a promise. */
type Maybe<T = void> = T | Promise<T>;

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `tx-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const SEEDED_SOURCES = new Set<string>(INCOME_SOURCES);
const CHUNK = 500;

export function useLedger(cloud?: CloudController) {
  const cloudActive = !!(cloud?.active && cloud.api && cloud.bookId);
  // Stable while inactive, so signing in does not re-read local storage over live state.
  const api = cloudActive ? (cloud?.api ?? null) : null;
  const bookId = cloudActive ? (cloud?.bookId ?? null) : null;
  const readOnly = cloud?.readOnly ?? false;

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [customIncomeSources, setCustomIncomeSources] = useState<string[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([...DEFAULT_BANK_ACCOUNTS]);
  const [opening, setOpening] = useState<OpeningBalances>(DEFAULT_OPENING);
  const [needsOpeningSetup, setNeedsOpeningSetup] = useState(false);
  const [ready, setReady] = useState(false);
  // Which store the in-memory data belongs to. Only 'local' data is ever written to localStorage.
  const [dataMode, setDataMode] = useState<"local" | "cloud">("local");
  const [loadError, setLoadError] = useState<string | null>(null);
  const remoteSources = useRef<Set<string>>(new Set());

  const applyLocal = useCallback((book: LocalBook) => {
    setTransactions(book.transactions);
    setOpening(book.opening);
    setNeedsOpeningSetup(book.needsOpeningSetup);
    setBankAccounts(book.bankAccounts);
    setCustomIncomeSources(book.customIncomeSources);
    setDataMode("local");
  }, []);

  const applySnapshot = useCallback((snap: BookSnapshot) => {
    setTransactions(snap.transactions);
    setOpening(snap.opening);
    setNeedsOpeningSetup(snap.needsOpeningSetup);
    setBankAccounts(snap.bankAccounts);
    setCustomIncomeSources(snap.customIncomeSources);
    remoteSources.current = new Set(snap.customIncomeSources.map((s) => s.toLowerCase()));
    setDataMode("cloud");
  }, []);

  /* ------------------------------------------------------------------ loading */

  useEffect(() => {
    if (!api || !bookId) {
      applyLocal(loadLocalBook());
      setLoadError(null);
      setReady(true);
      return;
    }
    let cancelled = false;
    setReady(false);
    api
      .loadBook(bookId)
      .then((snap) => {
        if (cancelled) return;
        applySnapshot(snap);
        setLoadError(null);
        setReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(describeCloudError(err));
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [api, bookId, applyLocal, applySnapshot]);

  const reload = useCallback(async () => {
    if (!api || !bookId) {
      applyLocal(loadLocalBook());
      return;
    }
    applySnapshot(await api.loadBook(bookId));
  }, [api, bookId, applyLocal, applySnapshot]);

  /* -------------------------------------------------- local persistence only */

  useEffect(() => {
    if (!ready || dataMode !== "local") return;
    try {
      window.localStorage.setItem(
        BOOK_KEY,
        JSON.stringify({ transactions, opening, needsOpeningSetup }),
      );
      window.localStorage.setItem(LEGACY_TX_KEY, JSON.stringify(transactions));
    } catch {
      // storage full or blocked: keep working in memory
    }
  }, [transactions, opening, needsOpeningSetup, ready, dataMode]);

  useEffect(() => {
    if (!ready || dataMode !== "local") return;
    try {
      window.localStorage.setItem(BANKS_KEY, JSON.stringify(bankAccounts));
    } catch {
      /* Retain bank accounts in memory. */
    }
  }, [bankAccounts, ready, dataMode]);

  useEffect(() => {
    if (!ready || dataMode !== "local") return;
    try {
      window.localStorage.setItem(SOURCES_KEY, JSON.stringify(customIncomeSources));
    } catch {
      /* Retain sources in memory. */
    }
  }, [customIncomeSources, ready, dataMode]);

  /* ------------------------------------------------------------ cloud helpers */

  const requireCloud = useCallback((): { api: CloudApi; bookId: string } => {
    if (!api || !bookId) throw new CloudError("auth", "Sign in to use Cloud Sync.");
    if (readOnly) throw toCloudError({ code: "ZB002" });
    return { api, bookId };
  }, [api, bookId, readOnly]);

  /** Income sources are accounts in the cloud book; create them before they are first used. */
  const ensureIncomeSources = useCallback(
    async (names: readonly string[]) => {
      const { api: a, bookId: id } = requireCloud();
      for (const name of new Set(names.map((n) => n.trim()).filter(Boolean))) {
        const key = name.toLowerCase();
        if (SEEDED_SOURCES.has(name) || remoteSources.current.has(key)) continue;
        try {
          await a.addAccount(id, "income", name);
        } catch (err) {
          if (toCloudError(err).kind !== "duplicate") throw err;
        }
        remoteSources.current.add(key);
      }
    },
    [requireCloud],
  );

  const mergeFetched = useCallback(
    async (ids: readonly string[], replaceId?: string) => {
      const { api: a, bookId: id } = requireCloud();
      const fetched = await a.listEntries(id, ids);
      setTransactions((prev) => {
        const base = replaceId ? prev.filter((t) => t.id !== replaceId) : prev;
        const known = new Set(base.map((t) => t.id));
        return [...base, ...fetched.filter((t) => !known.has(t.id))];
      });
      return fetched;
    },
    [requireCloud],
  );

  /* --------------------------------------------------------------- mutations */

  const createIncomeSource = (name: string) => {
    const next = addIncomeSource(customIncomeSources, name);
    setCustomIncomeSources(next);
    const created = next[next.length - 1] ?? name.trim();
    if (dataMode === "cloud" && !readOnly)
      void ensureIncomeSources([created]).catch(() => undefined);
    return created;
  };

  const addBankAccount = useCallback(
    (input: {
      name: string;
      bankName?: string;
      last4?: string;
      opening: number;
    }): Maybe<BankAccount | null> => {
      const trimmedName = input.name.trim();
      if (!trimmedName) throw new Error("Enter a bank account name.");
      const openingAmount = Number.isFinite(input.opening)
        ? Math.round(input.opening * 100) / 100
        : 0;
      if (openingAmount < 0) throw new Error("Opening balance must be 0 or greater.");
      const cleanLast4 = input.last4?.replace(/\D/g, "").slice(-4) || undefined;

      if (!api) {
        // The id is computed here, not inside a state updater, so it is returned reliably.
        const id = makeBankAccountId(
          trimmedName,
          bankAccounts.map((b) => b.id),
        );
        const created: BankAccount = {
          id,
          name: trimmedName,
          ...(input.bankName?.trim() ? { bankName: input.bankName.trim() } : {}),
          ...(cleanLast4 ? { last4: cleanLast4 } : {}),
          opening: openingAmount,
        };
        setBankAccounts((prev) => [...prev, created]);
        return created;
      }
      return (async () => {
        const { api: a, bookId: book } = requireCloud();
        const res = await a.addBankAccount(book, {
          name: trimmedName,
          ...(input.bankName?.trim() ? { bankName: input.bankName.trim() } : {}),
          ...(cleanLast4 ? { last4: cleanLast4 } : {}),
          openingPaise: toPaise(openingAmount),
        });
        const created: BankAccount = {
          id: res.code as BankAccount["id"],
          name: res.name,
          ...(input.bankName?.trim() ? { bankName: input.bankName.trim() } : {}),
          ...(cleanLast4 ? { last4: cleanLast4 } : {}),
          opening: openingAmount,
        };
        setBankAccounts((prev) => [...prev, created]);
        return created;
      })();
    },
    [api, bankAccounts, requireCloud],
  );

  const add = useCallback(
    (input: TxInput): Maybe => {
      if (!api) {
        setTransactions((prev) => addTransaction(prev, input, newId(), Date.now()));
        return;
      }
      return (async () => {
        const { api: a, bookId: book } = requireCloud();
        const payload = txToPayload(input, { clientRef: newId(), createdAtMs: Date.now() });
        await ensureIncomeSources(input.type === "income" ? [input.incomeSource ?? "Salary"] : []);
        const id = await a.postEntry(book, payload);
        await mergeFetched([id]);
      })();
    },
    [api, requireCloud, ensureIncomeSources, mergeFetched],
  );

  const addMany = useCallback(
    (inputs: TxInput[]): Maybe => {
      if (!api) {
        setTransactions((prev) => {
          let next = prev;
          const now = Date.now();
          inputs.forEach((input, i) => {
            next = addTransaction(next, input, newId(), now + i);
          });
          return next;
        });
        return;
      }
      return (async () => {
        const { api: a, bookId: book } = requireCloud();
        const now = Date.now();
        const payloads = inputs.map((input, i) =>
          txToPayload(input, { clientRef: newId(), createdAtMs: now + i }),
        );
        await ensureIncomeSources(
          inputs.filter((i) => i.type === "income").map((i) => i.incomeSource ?? "Salary"),
        );
        const posted: string[] = [];
        try {
          for (let i = 0; i < payloads.length; i += CHUNK) {
            posted.push(...(await a.postEntries(book, payloads.slice(i, i + CHUNK))));
          }
        } finally {
          // Show whatever was saved, even if a later chunk failed.
          if (posted.length) await mergeFetched(posted).catch(() => undefined);
        }
      })();
    },
    [api, requireCloud, ensureIncomeSources, mergeFetched],
  );

  const edit = useCallback(
    (id: string, input: TxInput, options?: MutationOptions): Maybe => {
      if (!api) {
        setTransactions((prev) => editTransaction(prev, id, input));
        return;
      }
      return (async () => {
        const { api: a } = requireCloud();
        const payload = txToPayload(input, { clientRef: newId() });
        await ensureIncomeSources(input.type === "income" ? [input.incomeSource ?? "Salary"] : []);
        const replacement = await a.editEntry(
          id,
          payload,
          options?.invalidateReconciliations === true,
        );
        await mergeFetched([replacement], id);
      })();
    },
    [api, requireCloud, ensureIncomeSources, mergeFetched],
  );

  const remove = useCallback(
    (id: string, options?: MutationOptions): Maybe => {
      if (!api) {
        setTransactions((prev) => deleteTransaction(prev, id));
        return;
      }
      return (async () => {
        const { api: a } = requireCloud();
        await a.voidEntry(id, "deleted", options?.invalidateReconciliations === true);
        setTransactions((prev) => prev.filter((t) => t.id !== id));
      })();
    },
    [api, requireCloud],
  );

  const saveOpening = (input: OpeningBalances): Maybe => {
    const validated = validateOpening(input);
    if (!api) {
      setOpening(validated);
      setBankAccounts((prev) =>
        prev.map((b) => (b.id === "bank" ? { ...b, opening: validated.balances.bank } : b)),
      );
      setNeedsOpeningSetup(false);
      return;
    }
    return (async () => {
      const { api: a, bookId: book } = requireCloud();
      const banks = bankAccounts.map((b) =>
        b.id === "bank" ? { ...b, opening: validated.balances.bank } : b,
      );
      await a.setOpeningBalances(book, validated.asOf, openingToRpc(validated, banks));
      setOpening(validated);
      setBankAccounts(banks);
      setNeedsOpeningSetup(false);
    })();
  };

  const resetCloud = (mode: ResetMode): Promise<void> =>
    (async () => {
      const { api: a, bookId: book } = requireCloud();
      await a.resetBook(book, mode);
      await reload();
    })();

  const factoryReset = (): Maybe => {
    if (api) return resetCloud("factory");
    setTransactions([]);
    setOpening(ZERO_OPENING);
    setBankAccounts([...DEFAULT_BANK_ACCOUNTS].map((b) => ({ ...b, opening: 0 })));
    setNeedsOpeningSetup(true);
  };
  const removeSamples = (): Maybe => {
    if (api) return resetCloud("samples");
    setTransactions((prev) => removeSampleTransactions(prev));
  };
  const clearTransactions = (): Maybe => {
    if (api) return resetCloud("transactions");
    setTransactions([]);
  };
  const loadSelfTest = (next: Transaction[]) => {
    if (api) {
      throw new CloudError(
        "validation",
        "The engine self-test only runs on local books. Turn Cloud Sync off to use it.",
      );
    }
    setTransactions(next);
    // Scripted totals require the original fixture, not user-defined openings.
    setOpening(DEFAULT_OPENING);
    setBankAccounts(normalizeBankAccounts([], DEFAULT_OPENING.balances.bank));
    setNeedsOpeningSetup(false);
  };
  const replaceAll = useCallback(
    (next: Transaction[]) => {
      if (api) throw new CloudError("validation", "Replace is only available on local books.");
      setTransactions(next);
    },
    [api],
  );

  /** Replaces the whole local book (used by JSON restore). Local mode only. */
  const restoreLocal = (book: LocalBook) => {
    if (api) {
      throw new CloudError(
        "validation",
        "Restore applies to this device's local books. Turn Cloud Sync off first.",
      );
    }
    setTransactions(book.transactions);
    setOpening(book.opening);
    setNeedsOpeningSetup(book.needsOpeningSetup);
    setBankAccounts(book.bankAccounts);
    setCustomIncomeSources(book.customIncomeSources);
  };

  return {
    mode: dataMode,
    readOnly: dataMode === "cloud" && readOnly,
    loadError,
    reload,
    transactions,
    bankAccounts,
    addBankAccount,
    opening,
    needsOpeningSetup,
    saveOpening,
    factoryReset,
    loadSelfTest,
    removeSamples,
    clearTransactions,
    customIncomeSources,
    createIncomeSource,
    ready,
    add,
    addMany,
    edit,
    remove,
    replaceAll,
    restoreLocal,
  };
}
