import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ACCOUNT_BY_ID,
  CHANNELS,
  TX_TYPES,
  TYPE_META,
  sortNewestFirst,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";
import { formatDay, formatINR } from "@/lib/format";
import { CsvImport } from "./CsvImport";
import { TxRow } from "./TxRow";

interface Props {
  transactions: Transaction[];
  onEdit: (tx: Transaction) => void;
  onDelete: (id: string) => void | Promise<void>;
  onImport: (inputs: TxInput[]) => void | Promise<void>;
  sources: string[];
  onCreateIncomeSource: (name: string) => string;
}

export function LedgerView({
  transactions,
  onEdit,
  onDelete,
  onImport,
  sources,
  onCreateIncomeSource,
}: Props) {
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState("all");
  const [type, setType] = useState("all");
  const [pending, setPending] = useState<Transaction | null>(null);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = sortNewestFirst(transactions).filter((t) => {
      if (channel !== "all" && t.channel !== channel) return false;
      if (type !== "all" && t.type !== type) return false;
      if (!q) return true;
      const haystack = [
        t.note,
        t.incomeSource ?? (t.type === "income" ? "Salary" : ""),
        TYPE_META[t.type].label,
        t.category ? ACCOUNT_BY_ID[t.category].name : "",
        t.channel,
        String(t.amount),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
    const byDate = new Map<string, Transaction[]>();
    for (const t of filtered) {
      const list = byDate.get(t.date);
      if (list) list.push(t);
      else byDate.set(t.date, [t]);
    }
    return { days: [...byDate.entries()], count: filtered.length };
  }, [transactions, query, channel, type]);

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold">Daily ledger</h1>
        <span className="text-sm text-muted-foreground">
          {groups.count} of {transactions.length} entries
        </span>
      </div>

      <CsvImport
        transactions={transactions}
        onImport={onImport}
        sources={sources}
        onCreateIncomeSource={onCreateIncomeSource}
        compact
      />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_10rem_12rem]">
        <div className="relative col-span-2 sm:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search transactions"
            placeholder="Search notes, categories, amounts"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="bg-card pl-9"
          />
        </div>
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger aria-label="Filter by channel" className="w-full bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All channels</SelectItem>
            {CHANNELS.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger aria-label="Filter by type" className="w-full bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {TX_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {TYPE_META[t].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {groups.days.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card/60 p-10 text-center text-sm text-muted-foreground">
          {transactions.length === 0
            ? "Your ledger is empty. Tap Add to post your first entry."
            : "No entries match these filters."}
        </div>
      ) : (
        groups.days.map(([date, list]) => (
          <section key={date} className="rounded-xl border bg-card px-4 shadow-card sm:px-5">
            <header className="flex items-center justify-between gap-3 border-b py-3">
              <h2 className="text-sm font-semibold">{formatDay(date)}</h2>
              <span className="text-xs text-muted-foreground">
                {list.length} {list.length === 1 ? "entry" : "entries"}
              </span>
            </header>
            <ul className="divide-y">
              {list.map((t) => (
                <TxRow key={t.id} tx={t} onEdit={onEdit} onDelete={setPending} />
              ))}
            </ul>
          </section>
        ))
      )}

      <AlertDialog open={pending !== null} onOpenChange={(o) => !o && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this transaction?</AlertDialogTitle>
            <AlertDialogDescription>
              {pending
                ? `${TYPE_META[pending.type].label} of ${formatINR(pending.amount)} will be reversed out of every account and report.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pending) onDelete(pending.id);
                setPending(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
