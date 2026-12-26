// One-time, re-runnable import of this device's local books into the cloud book.
//
// Safe to retry: transactions use their local id as client_ref, so the database
// returns the already-posted entry instead of creating a duplicate. The local copy
// is never modified or deleted by the import.

import { todayISO } from "@/lib/format";
import {
  INCOME_SOURCES,
  getPosting,
  summarize,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
} from "@/lib/ledger";
import type { CloudApi } from "@/lib/cloud-api";
import {
  isCloudError,
  openingToRpc,
  toCloudError,
  toPaise,
  txToPayload,
  type EntryPayload,
} from "@/lib/cloud-codec";

export interface LocalSnapshot {
  transactions: readonly Transaction[];
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  bankAccounts: readonly BankAccount[];
  customIncomeSources: readonly string[];
}

export interface ImportReport {
  imported: number;
  skipped: { id: string; reason: string }[];
  verified: boolean;
  localNetWorth: number;
  cloudNetWorth: number;
  notes: string[];
}

export interface ImportProgress {
  step: "accounts" | "opening" | "transactions" | "verify";
  done: number;
  total: number;
}

const CHUNK = 500; // post_entries accepts up to 5000; smaller chunks keep requests light.

/** Builds payloads for every valid transaction; collects the ones that cannot be imported. */
export function buildImportPayloads(
  transactions: readonly Transaction[],
  codeMap: Readonly<Record<string, string>>,
): { payloads: EntryPayload[]; skipped: ImportReport["skipped"] } {
  const payloads: EntryPayload[] = [];
  const skipped: ImportReport["skipped"] = [];
  const seen = new Set<string>();
  // Original order = createdAt, then list position (stable for equal timestamps).
  const ordered = transactions
    .map((tx, index) => ({ tx, index }))
    .sort((a, b) => a.tx.createdAt - b.tx.createdAt || a.index - b.index);
  for (const { tx } of ordered) {
    if (seen.has(tx.id)) {
      skipped.push({ id: tx.id, reason: "Duplicate transaction id" });
      continue;
    }
    seen.add(tx.id);
    try {
      getPosting(tx);
      payloads.push(
        txToPayload(tx, {
          clientRef: tx.id,
          createdAtMs: Number.isFinite(tx.createdAt) ? tx.createdAt : Date.now(),
          codeMap,
        }),
      );
    } catch (err) {
      skipped.push({
        id: tx.id,
        reason: err instanceof Error ? err.message : "Invalid transaction",
      });
    }
  }
  return { payloads, skipped };
}

async function addBankWithUniqueName(
  api: CloudApi,
  bookId: string,
  bank: BankAccount,
): Promise<string> {
  const base = bank.name.trim() || "Bank Account";
  for (let attempt = 1; attempt <= 20; attempt++) {
    const name = attempt === 1 ? base : `${base} (${attempt})`;
    try {
      const created = await api.addBankAccount(bookId, {
        name,
        ...(bank.bankName ? { bankName: bank.bankName } : {}),
        ...(bank.last4 ? { last4: bank.last4 } : {}),
        openingPaise: 0,
      });
      return created.code;
    } catch (err) {
      if (!isCloudError(err, "duplicate")) throw err;
    }
  }
  throw toCloudError({ code: "23505", message: `Could not create bank account "${base}".` });
}

export async function importLocalToCloud(
  api: CloudApi,
  bookId: string,
  snap: LocalSnapshot,
  onProgress?: (p: ImportProgress) => void,
): Promise<ImportReport> {
  const notes: string[] = [];

  // 1) Bank accounts: map local ids to the codes the database assigns.
  const existing = await api.loadBook(bookId);
  const remoteCodes = new Set<string>(existing.bankAccounts.map((b) => b.id));
  const codeMap: Record<string, string> = {};
  const extras = snap.bankAccounts.filter((b) => b.id !== "bank");
  let done = 0;
  for (const bank of extras) {
    if (remoteCodes.has(bank.id)) {
      codeMap[bank.id] = bank.id;
    } else {
      const code = await addBankWithUniqueName(api, bookId, bank);
      codeMap[bank.id] = code;
      remoteCodes.add(code);
      if (code !== bank.id) notes.push(`Bank account "${bank.name}" is now ${code}.`);
    }
    onProgress?.({ step: "accounts", done: ++done, total: extras.length });
  }

  // 2) Custom income sources (seeded ones already exist).
  const used = snap.transactions
    .filter((t) => t.type === "income")
    .map((t) => t.incomeSource ?? "Salary");
  const seeded = new Set<string>(INCOME_SOURCES);
  const remoteSources = new Set(existing.customIncomeSources.map((s) => s.toLowerCase()));
  for (const name of new Set([...snap.customIncomeSources, ...used])) {
    if (seeded.has(name) || remoteSources.has(name.toLowerCase())) continue;
    try {
      await api.addAccount(bookId, "income", name);
    } catch (err) {
      if (!isCloudError(err, "duplicate")) throw err;
    }
  }

  // 3) Opening balances (skipped if the user never finished the setup).
  const opening: OpeningBalances = { ...snap.opening, balances: { ...snap.opening.balances } };
  const bankView = snap.bankAccounts.map((b) => ({
    ...b,
    id: (codeMap[b.id] ?? b.id) as BankAccount["id"],
  }));
  if (snap.needsOpeningSetup) {
    notes.push(
      "Opening balances were not set up yet; you will be asked for them in the cloud book.",
    );
  } else {
    const earliest = snap.transactions.map((t) => t.date).sort()[0];
    const asOf = snap.opening.asOf || earliest || todayISO();
    onProgress?.({ step: "opening", done: 0, total: 1 });
    await api.setOpeningBalances(bookId, asOf, openingToRpc(opening, bankView));
    onProgress?.({ step: "opening", done: 1, total: 1 });
  }

  // 4) Transactions in their original order, in atomic chunks.
  const { payloads, skipped } = buildImportPayloads(snap.transactions, codeMap);
  let imported = 0;
  for (let i = 0; i < payloads.length; i += CHUNK) {
    const chunk = payloads.slice(i, i + CHUNK);
    await api.postEntries(bookId, chunk);
    imported += chunk.length;
    onProgress?.({ step: "transactions", done: imported, total: payloads.length });
  }

  // 5) Verify against the server's independent checks and the local engine.
  onProgress?.({ step: "verify", done: 0, total: 1 });
  const [summary, checks] = await Promise.all([
    api.bookSummary(bookId),
    api.integrityCheck(bookId),
  ]);
  const importedTxs = snap.transactions.filter((t) => !skipped.some((s) => s.id === t.id));
  const local = summarize(importedTxs, opening, snap.bankAccounts);
  const cloudNetWorth = summary.net_worth_paise / 100;
  const matches =
    snap.needsOpeningSetup ||
    Math.abs(toPaise(local.closingNetWorth) - summary.net_worth_paise) <= 1;
  const verified = summary.balanced && checks.every((c) => c.ok) && matches;
  if (!matches)
    notes.push("Cloud net worth differs from this device. Review before relying on Cloud Sync.");
  onProgress?.({ step: "verify", done: 1, total: 1 });

  return {
    imported,
    skipped,
    verified,
    localNetWorth: local.closingNetWorth,
    cloudNetWorth,
    notes,
  };
}
