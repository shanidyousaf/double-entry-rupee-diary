// Device-local books (Free tier). The storage keys and loading rules are unchanged
// from the original hook; they live here so restore and the one-time cloud import
// can read the same data without mounting the ledger hook.

import {
  DEFAULT_BANK_ACCOUNTS,
  DEFAULT_OPENING,
  normalizeBankAccounts,
  validateOpening,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
} from "@/lib/ledger";

export const LEGACY_TX_KEY = "ledgerlite:v1";
export const BOOK_KEY = "zbook:books:v2";
export const BANKS_KEY = "zbook:bank-accounts:v1";
export const SOURCES_KEY = "zbook:income-sources:v1";
/** 'cloud' | 'local'. Local is the default; Cloud Sync is opt-in. */
export const SYNC_MODE_KEY = "zbook:sync-mode:v1";

export interface LocalBook {
  transactions: Transaction[];
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  bankAccounts: BankAccount[];
  customIncomeSources: string[];
}

function loadLegacyTransactions(storage: Storage): Transaction[] {
  try {
    const raw = storage.getItem(LEGACY_TX_KEY);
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

export function loadLocalBook(storage: Storage = window.localStorage): LocalBook {
  let transactions = loadLegacyTransactions(storage);
  let opening = DEFAULT_OPENING;
  let needsOpeningSetup = false;
  try {
    const saved = storage.getItem(BOOK_KEY);
    if (saved) {
      const book = JSON.parse(saved);
      if (Array.isArray(book.transactions)) transactions = book.transactions;
      if (book.opening) {
        opening = book.opening.asOf
          ? validateOpening(book.opening)
          : { ...validateOpening({ ...book.opening, asOf: "2026-01-01" }), asOf: "" };
      }
      needsOpeningSetup = book.needsOpeningSetup === true;
    }
  } catch {
    /* Retain legacy entries and default openings if a saved book is invalid. */
  }

  let bankAccounts: BankAccount[];
  try {
    const raw = storage.getItem(BANKS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    bankAccounts = normalizeBankAccounts(
      Array.isArray(parsed) ? (parsed as BankAccount[]) : [],
      opening.balances.bank,
    );
  } catch {
    bankAccounts = normalizeBankAccounts([], opening.balances.bank);
  }

  let customIncomeSources: string[] = [];
  try {
    const saved: unknown = JSON.parse(storage.getItem(SOURCES_KEY) ?? "[]");
    if (Array.isArray(saved))
      customIncomeSources = saved.filter((s): s is string => typeof s === "string" && !!s.trim());
  } catch {
    /* Keep the seeded sources when storage is unavailable. */
  }

  return {
    transactions,
    opening,
    needsOpeningSetup,
    bankAccounts: bankAccounts.length ? bankAccounts : [...DEFAULT_BANK_ACCOUNTS],
    customIncomeSources,
  };
}

export function readSyncPreference(storage: Storage = window.localStorage): "cloud" | "local" {
  try {
    return storage.getItem(SYNC_MODE_KEY) === "cloud" ? "cloud" : "local";
  } catch {
    return "local";
  }
}

export function writeSyncPreference(
  mode: "cloud" | "local",
  storage: Storage = window.localStorage,
) {
  try {
    storage.setItem(SYNC_MODE_KEY, mode);
  } catch {
    /* Preference is kept in memory only. */
  }
}
