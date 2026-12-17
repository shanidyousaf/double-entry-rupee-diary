import { useMemo, useRef, useState } from "react";
import { Upload } from "lucide-react";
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
  type Channel,
  type ExpenseCategoryId,
  type TxInput,
  type TxType,
} from "@/lib/ledger";
import {
  SAMPLE_CSV,
  guessMapping,
  guessRow,
  parseAmount,
  parseCsv,
  parseDate,
  type ColumnMapping,
} from "@/lib/csv";
import { formatINR } from "@/lib/format";

interface Override {
  skip?: boolean;
  type?: TxType;
  category?: ExpenseCategoryId;
  channel?: Channel;
}

const selectClass =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

const FIELDS: { key: keyof ColumnMapping; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "description", label: "Description" },
  { key: "debit", label: "Money out (debit)" },
  { key: "credit", label: "Money in (credit)" },
  { key: "amount", label: "Single amount (+/−)" },
];

export function CsvImport({ onImport }: { onImport: (inputs: TxInput[]) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({
    date: -1,
    description: -1,
    amount: -1,
    debit: -1,
    credit: -1,
  });
  const [overrides, setOverrides] = useState<Record<number, Override>>({});
  const [error, setError] = useState("");

  const headers = rows?.[0] ?? [];

  const open = (text: string) => {
    const parsed = parseCsv(text);
    const first = parsed[0];
    if (!first || parsed.length < 2) {
      setError("That file has no rows to import.");
      return;
    }
    setError("");
    setRows(parsed);
    setMapping(guessMapping(first));
    setOverrides({});
  };

  const drafts = useMemo(() => {
    if (!rows) return [];
    return rows.slice(1).flatMap((r, i) => {
      const date = parseDate(r[mapping.date]);
      const description = r[mapping.description] ?? "";
      let signed = 0;
      const debit = Math.abs(parseAmount(r[mapping.debit]));
      const credit = Math.abs(parseAmount(r[mapping.credit]));
      if (debit > 0) signed = -debit;
      else if (credit > 0) signed = credit;
      else signed = parseAmount(r[mapping.amount]);
      if (!date || signed === 0) return [];
      const inflow = signed > 0;
      const guess = guessRow(description, inflow);
      const o = overrides[i] ?? {};
      const type = o.type ?? guess.type;
      return [
        {
          index: i,
          date,
          description,
          amount: Math.abs(signed),
          inflow,
          skip: o.skip ?? false,
          type,
          category: type === "expense" ? (o.category ?? guess.category ?? "misc") : null,
          channel: o.channel ?? guess.channel,
        },
      ];
    });
  }, [rows, mapping, overrides]);

  const patch = (i: number, o: Override) =>
    setOverrides((prev) => ({ ...prev, [i]: { ...prev[i], ...o } }));
  const selected = drafts.filter((d) => !d.skip);

  const confirm = () => {
    onImport(
      selected.map((d) => ({
        type: d.type,
        amount: d.amount,
        date: d.date,
        channel: d.channel,
        account: "bank" as const,
        category: d.category,
        note: d.description,
      })),
    );
    setRows(null);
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
          if (file) open(await file.text());
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => fileRef.current?.click()}>
          <Upload className="size-4" />
          Upload bank statement CSV
        </Button>
        <Button variant="outline" onClick={() => open(SAMPLE_CSV)}>
          Try a sample statement
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Dialog open={rows !== null} onOpenChange={(o) => !o && setRows(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="font-display text-xl">Map statement rows</DialogTitle>
            <DialogDescription>
              Match the columns, then check how each row will be posted. All rows are treated as
              Bank Account movements.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {FIELDS.map((f) => (
              <label key={f.key} className="text-xs text-muted-foreground">
                {f.label}
                <select
                  className={`${selectClass} mt-1 text-foreground`}
                  value={mapping[f.key]}
                  onChange={(e) => setMapping((m) => ({ ...m, [f.key]: Number(e.target.value) }))}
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
          </div>

          {drafts.length === 0 ? (
            <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
              No rows with a readable date and amount yet. Adjust the column mapping above.
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {drafts.map((d) => (
                <li
                  key={d.index}
                  data-testid="csv-row"
                  className={d.skip ? "p-3 opacity-50" : "p-3"}
                >
                  <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Import ${d.description || "row"}`}
                      checked={!d.skip}
                      onChange={(e) => patch(d.index, { skip: !e.target.checked })}
                      className="size-4 accent-primary"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {d.description || "No description"}
                      </p>
                      <p className="text-xs text-muted-foreground">{d.date}</p>
                    </div>
                    <span
                      className={
                        d.inflow
                          ? "num text-sm font-semibold text-success"
                          : "num text-sm font-semibold"
                      }
                    >
                      {d.inflow ? "+" : "−"}
                      {formatINR(d.amount)}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 pl-7 sm:grid-cols-3">
                    <select
                      aria-label="Type"
                      className={selectClass}
                      value={d.type}
                      onChange={(e) => patch(d.index, { type: e.target.value as TxType })}
                    >
                      {TX_TYPES.filter((t) => (TYPE_META[t].direction === "in") === d.inflow).map(
                        (t) => (
                          <option key={t} value={t}>
                            {TYPE_META[t].label}
                          </option>
                        ),
                      )}
                    </select>
                    <select
                      aria-label="Channel"
                      className={selectClass}
                      value={d.channel}
                      onChange={(e) => patch(d.index, { channel: e.target.value as Channel })}
                    >
                      {CHANNELS.filter((c) => c !== "Cash").map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    {d.type === "expense" ? (
                      <select
                        aria-label="Category"
                        className={`${selectClass} col-span-2 sm:col-span-1`}
                        value={d.category ?? "misc"}
                        onChange={(e) =>
                          patch(d.index, { category: e.target.value as ExpenseCategoryId })
                        }
                      >
                        {EXPENSE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {ACCOUNT_BY_ID[c].name}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <Button
            size="lg"
            disabled={selected.length === 0}
            onClick={confirm}
            className="h-12 w-full text-base"
          >
            Import {selected.length} {selected.length === 1 ? "transaction" : "transactions"}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
