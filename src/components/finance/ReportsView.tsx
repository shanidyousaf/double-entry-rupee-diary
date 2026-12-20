import { useMemo, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  chartOfAccounts,
  DEFAULT_BANK_ACCOUNTS,
  profitAndLoss,
  summarize,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
} from "@/lib/ledger";
import { formatINR, formatMonth, todayISO } from "@/lib/format";
import { BalanceBadge } from "./meta";

function Line({
  label,
  value,
  bold,
  testId,
}: {
  label: string;
  value: number;
  bold?: boolean;
  testId?: string;
}) {
  return (
    <div
      className={
        bold
          ? "flex items-center justify-between gap-3 border-t py-2.5 text-sm font-semibold"
          : "flex items-center justify-between gap-3 py-2 text-sm"
      }
    >
      <span className="min-w-0 truncate">{label}</span>
      <span data-testid={testId} className="num shrink-0">
        {formatINR(value)}
      </span>
    </div>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-4 text-xs uppercase tracking-wider text-muted-foreground">{children}</p>
);

export function ReportsView({
  transactions,
  sources,
  opening,
  bankAccounts,
}: {
  transactions: Transaction[];
  opening: OpeningBalances;
  sources: string[];
  bankAccounts?: readonly BankAccount[];
}) {
  const [period, setPeriod] = useState("all");
  const months = useMemo(() => {
    const set = new Set(transactions.map((t) => t.date.slice(0, 7)));
    set.add(todayISO().slice(0, 7));
    return [...set].sort().reverse();
  }, [transactions]);

  const banks = bankAccounts && bankAccounts.length > 0 ? bankAccounts : [...DEFAULT_BANK_ACCOUNTS];
  const pl = profitAndLoss(transactions, period === "all" ? null : period, banks);
  const s = summarize(transactions, opening, banks);
  const of = (kind: string) =>
    chartOfAccounts(sources, transactions, opening, banks).filter((a) => a.kind === kind);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold">Reports</h1>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <h2 className="truncate font-display text-lg font-semibold">Profit &amp; Loss</h2>
            <Select value={period} onValueChange={setPeriod}>
              <SelectTrigger aria-label="P&L period" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All time</SelectItem>
                {months.map((m) => (
                  <SelectItem key={m} value={m}>
                    {formatMonth(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Heading>Income</Heading>
          {of("income").map((a) => (
            <Line key={a.id} label={a.name} value={pl.byAccount[a.id] ?? 0} />
          ))}
          <Line label="Total income" value={pl.income} bold testId="pl-income" />

          <Heading>Expenses</Heading>
          {of("expense").map((a) => (
            <Line key={a.id} label={a.name} value={pl.byAccount[a.id] ?? 0} />
          ))}
          <Line label="Total expense" value={pl.expense} bold testId="pl-expense" />

          <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-ink px-4 py-3 text-ink-foreground">
            <span className="text-sm font-medium">Net surplus</span>
            <span data-testid="pl-net" className="num text-lg font-semibold">
              {formatINR(pl.net)}
            </span>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Loans, card bill payments and cash withdrawals move balances only and never appear here.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-5 shadow-card">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <h2 className="truncate font-display text-lg font-semibold">Balance Sheet</h2>
            <BalanceBadge balanced={s.balanced} discrepancy={formatINR(Math.abs(s.discrepancy))} />
          </div>

          <div className="grid gap-x-6 sm:grid-cols-2">
            <div>
              <Heading>Assets</Heading>
              {of("asset").map((a) => (
                <Line key={a.id} label={a.name} value={s.balances[a.id] ?? 0} />
              ))}
              <Line label="Total assets" value={s.totalAssets} bold testId="bs-assets" />
            </div>
            <div>
              <Heading>Liabilities</Heading>
              {of("liability").map((a) => (
                <Line key={a.id} label={a.name} value={s.balances[a.id] ?? 0} />
              ))}
              <Line
                label="Total liabilities"
                value={s.totalLiabilities}
                bold
                testId="bs-liabilities"
              />

              <Heading>Net worth</Heading>
              <Line label="Opening equity / net worth" value={s.openingNetWorth} />
              <Line label="Net P&L to date" value={s.netPL} />
              <Line label="Closing net worth" value={s.closingNetWorth} bold testId="bs-networth" />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
            <span className="min-w-0">Liabilities + net worth</span>
            <span className="num shrink-0 font-semibold">
              {formatINR(s.totalLiabilities + s.closingNetWorth)}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}