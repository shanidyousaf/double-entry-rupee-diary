import { Link } from "@tanstack/react-router";
import { ArrowRight, ScanLine } from "lucide-react";
import {
  ACCOUNTS,
  CHANNELS,
  DEFAULT_BANK_ACCOUNTS,
  channelOutflow,
  profitAndLoss,
  sortNewestFirst,
  summarize,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
} from "@/lib/ledger";
import { formatINR, formatMonth, todayISO } from "@/lib/format";
import { BalanceBadge } from "./meta";
import { TxRow } from "./TxRow";
import { SelfTestButton } from "./SelfTestButton";

interface Props {
  transactions: Transaction[];
  opening: OpeningBalances;
  bankAccounts?: readonly BankAccount[];
  onLoadSelfTest: (t: Transaction[]) => void;
  /** Hidden while Cloud Sync is on: the self-test replaces local books. */
  selfTestEnabled?: boolean;
  onScanPay: () => void;
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "good" | "bad";
}) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-card">
      <p className="text-xs uppercase tracking-wider text-muted-foreground">{label}</p>
      <p
        className={
          tone === "good"
            ? "num mt-1.5 text-xl font-semibold text-success sm:text-2xl"
            : tone === "bad"
              ? "num mt-1.5 text-xl font-semibold text-destructive sm:text-2xl"
              : "num mt-1.5 text-xl font-semibold sm:text-2xl"
        }
      >
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Dashboard({
  transactions,
  opening,
  bankAccounts,
  onLoadSelfTest,
  selfTestEnabled = true,
  onScanPay,
}: Props) {
  const banks = bankAccounts && bankAccounts.length > 0 ? bankAccounts : [...DEFAULT_BANK_ACCOUNTS];
  const s = summarize(transactions, opening, banks);
  const month = todayISO().slice(0, 7);
  const monthly = profitAndLoss(transactions, month);
  const outflow = channelOutflow(transactions);
  const maxOut = Math.max(1, ...CHANNELS.map((c) => outflow[c]));
  const totalOut = CHANNELS.reduce((sum, c) => sum + outflow[c], 0);
  const recent = sortNewestFirst(transactions).slice(0, 5);

  const assetRows = [
    ...banks
      .filter((b) => !b.archived)
      .map((b) => ({
        id: b.id,
        name: b.last4 ? `${b.name} ••${b.last4}` : b.name,
      })),
    ...ACCOUNTS.filter((a) => a.kind === "asset" && a.id !== "bank").map((a) => ({
      id: a.id,
      name: a.name,
    })),
  ];

  const liabilityRows = ACCOUNTS.filter((a) => a.kind === "liability").map((a) => ({
    id: a.id,
    name: a.name,
  }));

  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-ink p-5 text-ink-foreground shadow-card sm:p-7">
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs uppercase tracking-[0.18em] text-ink-muted">
            Net worth (own minus owe)
          </p>
          <BalanceBadge balanced={s.balanced} discrepancy={formatINR(Math.abs(s.discrepancy))} />
        </div>
        <p data-testid="net-worth" className="num mt-3 text-4xl font-semibold sm:text-5xl">
          {formatINR(s.closingNetWorth)}
        </p>
        <p className="mt-3 text-sm text-ink-muted">
          Does it add up? You own <span className="num">{formatINR(s.totalAssets)}</span> = you owe{" "}
          <span className="num">{formatINR(s.totalLiabilities)}</span> + starting money{" "}
          <span className="num">{formatINR(s.openingNetWorth)}</span> + earned minus spent so far{" "}
          <span className="num">{formatINR(s.netPL)}</span>
        </p>
        <button
          type="button"
          onClick={onScanPay}
          className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-warning px-6 text-base font-semibold text-ink transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-warning sm:w-auto"
        >
          <ScanLine className="size-5" />
          Scan &amp; Pay
        </button>
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="What you own" value={formatINR(s.totalAssets)} />
        <Stat label="What you owe" value={formatINR(s.totalLiabilities)} />
        <div className="col-span-2 lg:col-span-1">
          <Stat
            label="This month: income minus spending"
            value={formatINR(monthly.net)}
            hint={`${formatMonth(month)} · ${formatINR(monthly.income)} in, ${formatINR(monthly.expense)} spent`}
            tone={monthly.net < 0 ? "bad" : "good"}
          />
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="font-display text-lg font-semibold">Accounts</h2>
          <div className="mt-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">What you own</p>
            <ul className="mt-1 divide-y">
              {assetRows.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0 truncate">{a.name}</span>
                  <span className="num shrink-0 font-medium">
                    {formatINR(s.balances[a.id] ?? 0)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">What you owe</p>
            <ul className="mt-1 divide-y">
              {liabilityRows.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0 truncate">{a.name}</span>
                  <span className="num shrink-0 font-medium">
                    {formatINR(s.balances[a.id] ?? 0)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="rounded-xl border bg-card p-5 shadow-card">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-lg font-semibold">Channel summary</h2>
            <span className="num text-sm text-muted-foreground">{formatINR(totalOut)} out</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Total money paid out through each payment app.
          </p>
          <ul className="mt-4 space-y-3.5">
            {CHANNELS.map((c) => (
              <li key={c} data-testid={`channel-${c}`}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">{c}</span>
                  <span className="num">{formatINR(outflow[c])}</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-500"
                    style={{ width: `${(outflow[c] / maxOut) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Recent entries</h2>
          <Link
            to="/"
            search={{ tab: "ledger" }}
            className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
          >
            Daily ledger <ArrowRight className="size-4" />
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            No transactions yet. Add your first one, or load the test cases to see the books in
            action.
          </p>
        ) : (
          <ul className="mt-2 divide-y">
            {recent.map((t) => (
              <TxRow key={t.id} tx={t} showDate />
            ))}
          </ul>
        )}
      </section>

      {selfTestEnabled && (
        <section className="grid grid-cols-1 items-center gap-3 rounded-xl border border-dashed bg-card/60 p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold">Verify the engine</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Restores sample opening balances and runs 12 scripted steps, including an edit and a
              delete, to check the final totals.
            </p>
          </div>
          <SelfTestButton hasTransactions={transactions.length > 0} onLoad={onLoadSelfTest} />
        </section>
      )}
    </div>
  );
}
