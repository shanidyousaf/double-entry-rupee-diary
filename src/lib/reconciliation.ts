import { addTransaction, getPosting, type Transaction, type TxInput, type OpeningBalances } from "./ledger";
import { parseDate, reviewCsv, type ColumnMapping, type CsvOverride } from "./csv";

export interface StatementHeader { bank: "bank"; start: string; end: string; opening: number; closing: number }
export interface StatementLine { index: number; date: string; description: string; reference: string; signedAmount: number; input: TxInput; error: string }
export type LineAction = "cleared" | "skip" | "post";
export interface LineChoice { action?: LineAction; transactionId?: string }
export interface Reconciliation {
  id: string; header: StatementHeader; completedAt: number; status: "completed" | "invalidated";
  clearedBalance: number; difference: number; cleared: Transaction[];
  lines: { key: string; reference: string; transactionId: string; action: LineAction }[];
  invalidReason?: string;
}
export interface AuditEvent { id: string; at: number; action: string; detail: string; transactionIds: string[]; before?: Transaction; after?: Transaction }
export interface ReconciliationRequest { header: StatementHeader; lines: StatementLine[]; choices: Record<number, LineChoice> }
const paise = (n: number) => Math.round(n * 100);
const text = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export const statementKey = (line: StatementLine) => JSON.stringify([line.date, paise(line.signedAmount), text(line.description)]);

export function bankMovement(tx: Pick<Transaction, "type" | "account" | "category" | "incomeSource" | "amount">): number {
  const p = getPosting(tx);
  return ((p.debit === "bank" ? 1 : 0) - (p.credit === "bank" ? 1 : 0)) * paise(tx.amount) / 100;
}

export function statementLines(rows: string[][], mapping: ColumnMapping, overrides: Record<number, CsvOverride>, referenceColumn: number): StatementLine[] {
  return reviewCsv(rows, mapping, overrides, []).map((row) => {
    const reference = (rows[row.index]?.[referenceColumn] ?? "").trim();
    const input = { ...row.input, note: reference ? `${row.description} · Ref ${reference}` : row.description };
    return { index: row.index, date: row.date ?? "", description: row.description, reference,
      signedAmount: (row.inflow ? 1 : -1) * row.amount, input, error: row.error };
  });
}

function headerError(header: StatementHeader, opening: OpeningBalances): string {
  if (header.bank !== "bank") return "Choose Bank Account.";
  if (parseDate(header.start) !== header.start || parseDate(header.end) !== header.end || header.start > header.end) return "Choose a valid statement start and end date.";
  if (![header.opening, header.closing].every((n) => Number.isFinite(n) && Number.isSafeInteger(paise(n)))) return "Enter valid opening and closing balances.";
  if (opening.asOf && header.start < opening.asOf) return "The statement starts before your opening balances as-of date.";
  return "";
}

export function isLocked(id: string, records: readonly Reconciliation[]): boolean {
  return records.some((r) => r.status === "completed" && r.cleared.some((t) => t.id === id));
}

export function invalidateRecords(records: readonly Reconciliation[], ids: readonly string[], reason: string, all = false): Reconciliation[] {
  const affected = new Set(ids);
  const first = records.filter((r) => r.status === "completed" && (all || r.cleared.some((t) => affected.has(t.id)))).map((r) => r.header.start).sort()[0];
  return records.map((r) => r.status === "completed" && first && r.header.end >= first ? { ...r, status: "invalidated", invalidReason: reason } : r);
}

/** Conservative one-to-one matching. Hints never authorize duplicate posting. */
export function analyzeReconciliation(txs: readonly Transaction[], opening: OpeningBalances, records: readonly Reconciliation[], request: ReconciliationRequest) {
  const { header, lines, choices } = request;
  const active = records.filter((r) => r.status === "completed");
  const locked = new Set(active.flatMap((r) => r.cleared.map((t) => t.id)));
  const prior = active.filter((r) => r.header.end < header.start);
  const priorIds = new Set(prior.flatMap((r) => r.cleared.map((t) => t.id)));
  const knownKeys = new Set(active.flatMap((r) => r.lines.filter((l) => l.action !== "skip").map((l) => l.key)));
  const knownRefs = new Set(active.flatMap((r) => r.lines.filter((l) => l.action !== "skip" && l.reference).map((l) => text(l.reference))));
  const used = new Set<string>();
  const seen = new Set<string>();
  const seenRefs = new Set<string>();
  let clearedPaise = paise(opening.balances.bank) + txs.filter((t) => priorIds.has(t.id)).reduce((sum, t) => sum + paise(bankMovement(t)), 0);
  const baseline = clearedPaise / 100;
  const rows = lines.map((line) => {
    const key = statementKey(line);
    const ref = text(line.reference);
    const repeat = seen.has(key) || (!!ref && seenRefs.has(ref));
    seen.add(key); if (ref) seenRefs.add(ref);
    const sameAmount = txs.filter((t) => paise(bankMovement(t)) === paise(line.signedAmount) && bankMovement(t) !== 0);
    const exact = sameAmount.filter((t) => t.date === line.date && (text(t.note) === text(line.description) || text(t.note) === text(line.input.note) || (!!ref && text(t.note).includes(ref))));
    const hints = sameAmount.filter((t) => {
      const days = Math.abs(Date.parse(t.date) - Date.parse(line.date)) / 86400000;
      const tokens = line.description.toLowerCase().split(/[^a-z0-9]+/).filter((s) => s.length >= 4 && !["payment", "transfer", "bank", "credit", "debit"].includes(s));
      return (!!ref && text(t.note).includes(ref)) || (days <= 3 && (t.date === line.date || tokens.some((s) => t.note.toLowerCase().includes(s))));
    });
    const already = knownKeys.has(key) || (!!ref && knownRefs.has(ref)) || exact.some((t) => locked.has(t.id));
    const unique = exact.length === 1 ? exact[0] : undefined;
    const status = repeat || already || exact.length > 1 || (unique && used.has(unique.id)) || (!unique && hints.length > 0) ? "Possible Duplicate / Overlap" : unique ? "Matched" : "Unmatched in Ledger";
    const choice = choices[line.index];
    const action: LineAction = choice?.action ?? (status === "Matched" ? "cleared" : "skip");
    const selectedId = choice?.transactionId ?? (status === "Matched" ? unique?.id : undefined);
    const selected = sameAmount.find((t) => t.id === selectedId);
    let error = line.error;
    if (!error && (line.date < header.start || line.date > header.end)) error = "Outside statement period — exclude this line.";
    if (!error && action !== "skip" && repeat) error = "Repeated statement line — exclude this duplicate.";
    if (!error && action !== "skip" && already) error = "Already reconciled — exclude the overlapping line.";
    if (!error && action === "post" && status !== "Unmatched in Ledger") error = "Possible overlap cannot be posted. Match an existing entry or exclude it.";
    if (!error && action === "cleared" && (!selected || locked.has(selected.id) || used.has(selected.id))) error = "Select a distinct, unreconciled ledger entry with the same signed amount.";
    if (!error && action === "post" && paise(bankMovement(line.input)) !== paise(line.signedAmount)) error = "Classification must match the statement’s bank movement.";
    if (!error && action === "cleared" && selected) { used.add(selected.id); clearedPaise += paise(bankMovement(selected)); }
    if (!error && action === "post") clearedPaise += paise(bankMovement(line.input));
    return { ...line, key, status, action, selectedId: selectedId ?? "", selected, candidates: sameAmount.filter((t) => !locked.has(t.id)), error,
      timing: selected ? selected.date !== line.date : false, already, repeat };
  });
  const difference = (paise(header.closing) - clearedPaise) / 100;
  const movementDifference = (paise(header.closing) - paise(header.opening) - lines.filter((l) => !l.error && l.date >= header.start && l.date <= header.end).reduce((sum, l) => sum + paise(l.signedAmount), 0)) / 100;
  const overlap = active.some((r) => r.header.start <= header.end && r.header.end >= header.start);
  const error = headerError(header, opening) || (overlap ? "This period overlaps a completed reconciliation. Reopen that summary before completing an overlapping period." : "");
  const blocking = rows.some((r) => r.action !== "skip" && r.error);
  const selectedCount = rows.filter((r) => r.action !== "skip" && !r.error).length;
  const outstanding = txs.filter((t) => t.date <= header.end && bankMovement(t) !== 0 && !priorIds.has(t.id) && !used.has(t.id));
  return { rows, baseline, clearedBalance: clearedPaise / 100, difference, movementDifference, openingDifference: (paise(header.opening) - paise(baseline)) / 100,
    error, outstanding, canComplete: !error && !blocking && lines.length > 0 && selectedCount > 0 && difference === 0,
    reconciled: !error && !blocking && Number.isFinite(difference) && difference === 0 };
}

export function completeReconciliation(txs: readonly Transaction[], opening: OpeningBalances, records: readonly Reconciliation[], request: ReconciliationRequest, id: string, now: number) {
  if (records.some((r) => r.id === id)) throw new Error("This reconciliation was already saved.");
  const review = analyzeReconciliation(txs, opening, records, request);
  if (!review.canComplete) throw new Error(review.error || "Resolve selected lines and the unreconciled difference before completing.");
  let next = [...txs];
  const cleared: Transaction[] = [];
  const savedLines: Reconciliation["lines"] = [];
  for (const row of review.rows) {
    let tx = row.selected;
    if (row.action === "post") { next = addTransaction(next, row.input, `${id}-tx-${row.index}`, now + row.index); tx = next[next.length - 1]; }
    if (row.action !== "skip" && tx) cleared.push({ ...tx });
    savedLines.push({ key: row.key, reference: row.reference, transactionId: row.action === "skip" ? "" : tx?.id ?? "", action: row.action });
  }
  const record: Reconciliation = { id, header: { ...request.header }, completedAt: now, status: "completed", clearedBalance: review.clearedBalance, difference: review.difference, cleared, lines: savedLines };
  return { transactions: next, record };
}

export const RECONCILIATION_SAMPLE = `Date,Description,Debit,Credit,Reference
03/12/2026,Swiggy order,500,,FOOD1001
05/12/2026,Salary credit,,60000,SALARY1002
05/12/2026,Salary credit,,60000,SALARY1002
07/12/2026,Loan given to friend,10000,,LOAN1003
`;