import { useMemo, useRef, useState } from "react";
import { Upload, CheckCircle2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ACCOUNT_BY_ID,
  CHANNELS,
  EXPENSE_CATEGORIES,
  TX_TYPES,
  TYPE_META,
  getAccount,
  type Channel,
  type ExpenseCategoryId,
  type Transaction,
  type TxInput,
  type TxType,
} from "@/lib/ledger";
import {
  SAMPLE_CSV,
  guessMapping,
  parseCsv,
  reviewCsv,
  mappingError,
  type ColumnMapping,
  type CsvOverride,
} from "@/lib/csv";
import { IncomeSourceSelect } from "./IncomeSourceSelect";
import { formatINR } from "@/lib/format";

const selectClass =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const FIELDS: { key: keyof ColumnMapping; label: string }[] = [
  { key: "date", label: "Date column" },
  { key: "description", label: "Description column" },
  { key: "debit", label: "Debit (Money Out)" },
  { key: "credit", label: "Credit (Money In)" },
  { key: "amount", label: "Signed Amount column" },
];

export function CsvImport({
  transactions,
  onImport,
  compact = false,
  sources,
  onCreateIncomeSource,
}: {
  transactions: Transaction[];
  onImport: (inputs: TxInput[]) => void | Promise<void>;
  compact?: boolean;
  sources: string[];
  onCreateIncomeSource: (name: string) => string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({
    date: -1,
    description: -1,
    amount: -1,
    debit: -1,
    credit: -1,
  });
  const [overrides, setOverrides] = useState<Record<number, CsvOverride>>({});
  const [error, setError] = useState("");
  const [filename, setFilename] = useState("");
  const [sample, setSample] = useState(false);
  const [summary, setSummary] = useState<{ count: number; skipped: number; total: number } | null>(
    null,
  );
  const headers = rows?.[0] ?? [];
  const open = (text: string, name: string, isSample = false) => {
    try {
      const parsed = parseCsv(text);
      const first = parsed[0];
      if (!first || parsed.length < 2) throw new Error("That file has no rows to import.");
      setError("");
      setSummary(null);
      setFilename(name);
      setSample(isSample);
      setRows(parsed);
      setMapping(guessMapping(first));
      setOverrides({});
      submitting.current = false;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to read that CSV.");
    }
  };
  const drafts = useMemo(
    () => reviewCsv(rows?.slice(1) ?? [], mapping, overrides, transactions),
    [rows, mapping, overrides, transactions],
  );
  const patch = (index: number, value: CsvOverride) =>
    setOverrides((prev) => ({ ...prev, [index]: { ...prev[index], ...value } }));
  const selected = drafts.filter((d) => d.selected);
  const confirm = async () => {
    if (submitting.current || !selected.length) return;
    submitting.current = true;
    try {
      await onImport(
        selected.map((d) => ({ ...d.input, ...(sample ? { origin: "sample" as const } : {}) })),
      );
      setSummary({
        count: selected.length,
        skipped: drafts.length - selected.length,
        total: selected.reduce((sum, d) => sum + d.amount, 0),
      });
      setRows(null);
    } catch (err) {
      submitting.current = false;
      setError(
        err instanceof Error && err.name === "CloudError"
          ? err.message
          : "Nothing was imported. Check your rows and try again.",
      );
    }
  };
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="Bank statement CSV file"
        className="sr-only"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (!/\.csv$/i.test(file.name)) {
            setError("Please choose a .csv bank statement file.");
            return;
          }
          try {
            open(await file.text(), file.name);
          } catch {
            setError("Unable to read that file. Try uploading it again.");
          }
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant={compact ? "outline" : "default"} onClick={() => fileRef.current?.click()}>
          <Upload className="size-4" />
          {compact ? "CSV Import" : "Upload bank statement CSV"}
        </Button>
        {!compact && (
          <Button
            variant="outline"
            onClick={() => open(SAMPLE_CSV, "Sample bank statement.csv", true)}
          >
            Load Sample Bank CSV
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {summary && (
        <div role="status" className="mt-3 rounded-lg border bg-secondary p-3 text-sm">
          <CheckCircle2 className="mr-2 inline size-4 text-success" />
          Imported {summary.count} entries · {formatINR(summary.total)} total movement ·{" "}
          {summary.skipped} skipped. Your ledger and reports are updated.
        </div>
      )}
      <Dialog open={rows !== null} onOpenChange={(o) => !o && setRows(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="font-display text-xl">Review bank statement</DialogTitle>
            <DialogDescription>
              {filename} · Match columns, review suggestions, then post only approved rows. Nothing
              is saved until you import.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-secondary/50 p-3">
            <h3 className="mb-3 text-sm font-semibold">1. Column mapping</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {FIELDS.map((f) => (
                <label key={f.key} className="text-xs text-muted-foreground">
                  {f.label}
                  <select
                    className={`${selectClass} mt-1 text-foreground`}
                    value={mapping[f.key]}
                    onChange={(e) => {
                      setMapping((m) => ({ ...m, [f.key]: Number(e.target.value) }));
                      setOverrides({});
                    }}
                  >
                    <option value={-1}>Not used</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label className="text-xs text-muted-foreground">
                Source Bank Asset Account
                <select className={`${selectClass} mt-1 text-foreground`} defaultValue="bank">
                  <option value="bank">Bank Account</option>
                </select>
              </label>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Use debit / credit columns OR a signed amount (negative = money out, positive = money
              in). A mapped signed amount takes priority. Bank Account is your existing bank asset.
            </p>
          </div>
          {mappingError(mapping) && (
            <p role="alert" className="text-sm text-destructive">
              {mappingError(mapping)}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">2. Review &amp; categorize</h3>
            <span className="text-xs text-muted-foreground">
              {selected.length} selected · {drafts.filter((d) => d.duplicate).length} potential
              duplicates · {drafts.filter((d) => d.error).length} invalid
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Suggestions are editable. Duplicates match date, amount and description, and are skipped
            unless you choose Force import. Invalid rows stay visible but cannot be posted.
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <table
              className="w-full min-w-[850px] text-left text-sm"
              aria-label="Statement review table"
            >
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  {[
                    "Import",
                    "Date / Description",
                    "Amount (₹)",
                    "Type",
                    "Category / Account",
                    "Channel",
                  ].map((h) => (
                    <th key={h} className="p-3 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {drafts.map((d) => (
                  <tr
                    key={d.index}
                    data-testid="csv-row"
                    className={d.selected ? "" : "bg-muted/30"}
                  >
                    <td className="p-3 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Import row ${d.index + 1}`}
                        checked={d.selected}
                        disabled={!!d.error}
                        onChange={(e) =>
                          patch(d.index, {
                            skip: !e.target.checked,
                            ...(d.duplicate && e.target.checked ? { force: true } : {}),
                          })
                        }
                        className="size-4 accent-primary"
                      />
                    </td>
                    <td className="max-w-60 p-3 align-top">
                      <span className="text-xs text-muted-foreground">
                        {d.date ?? "Invalid date"}
                      </span>
                      <p className="mt-1 break-words font-medium">
                        {d.description || "No description"}
                      </p>
                      {d.error && <p className="mt-1 text-xs text-destructive">{d.error}</p>}
                      {d.duplicate && (
                        <div className="mt-2 text-xs">
                          <p className="text-warning-foreground">
                            <AlertTriangle className="mr-1 inline size-3" />
                            Potential duplicate
                          </p>
                          <label className="mt-1 flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={!!overrides[d.index]?.force}
                              onChange={(e) =>
                                patch(d.index, { force: e.target.checked, skip: false })
                              }
                            />
                            Force import row {d.index + 1}
                          </label>
                        </div>
                      )}
                    </td>
                    <td className="w-32 p-3 align-top">
                      <input
                        aria-label="Amount"
                        type="number"
                        min="0.01"
                        step="0.01"
                        className={`${selectClass} num`}
                        value={
                          overrides[d.index]?.amount ?? (Number.isFinite(d.amount) ? d.amount : "")
                        }
                        onChange={(e) => patch(d.index, { amount: e.target.value })}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        {d.inflow ? "Money in" : "Money out"}
                      </p>
                    </td>
                    <td className="w-44 p-3 align-top">
                      <select
                        aria-label="Type"
                        className={selectClass}
                        value={d.type}
                        onChange={(e) => patch(d.index, { type: e.target.value as TxType })}
                      >
                        {TX_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {TYPE_META[t].label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="w-44 p-3 align-top">
                      {d.type === "income" ? (
                        <IncomeSourceSelect
                          sources={sources}
                          value={d.input.incomeSource ?? "Salary"}
                          onChange={(incomeSource) => patch(d.index, { incomeSource })}
                          onCreate={onCreateIncomeSource}
                        />
                      ) : (
                        <select
                          aria-label="Category / Account"
                          className={selectClass}
                          value={d.category ?? d.account}
                          onChange={(e) =>
                            patch(d.index, { category: e.target.value as ExpenseCategoryId })
                          }
                        >
                          {d.type === "expense" ? (
                            EXPENSE_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {ACCOUNT_BY_ID[c].name}
                              </option>
                            ))
                          ) : (
                            <option value={d.account}>{getAccount(d.account).name}</option>
                          )}
                        </select>
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {d.type !== "expense" &&
                          d.type !== "income" &&
                          "Account follows selected type"}
                      </p>
                    </td>
                    <td className="w-32 p-3 align-top">
                      <select
                        aria-label="Channel"
                        className={selectClass}
                        value={d.channel}
                        onChange={(e) => patch(d.index, { channel: e.target.value as Channel })}
                      >
                        {CHANNELS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-secondary p-3">
            <p className="text-sm">
              {selected.length} approved ·{" "}
              {formatINR(selected.reduce((sum, d) => sum + d.amount, 0))} total movement
            </p>
            <Button disabled={!selected.length} onClick={confirm}>
              Import Selected to Ledger
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Loans, card settlements and cash withdrawals do not affect P&amp;L. Every approved row
            uses Zbook’s double-entry rules.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
