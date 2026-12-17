import { ACCOUNTS, type Transaction, type TxInput } from "@/lib/ledger";
import { formatINR } from "@/lib/format";
import { CsvImport } from "./CsvImport";
import { SelfTestButton } from "./SelfTestButton";

interface Props {
  transactions: Transaction[];
  onImport: (inputs: TxInput[]) => void;
  onLoadSelfTest: (t: Transaction[]) => void;
}

export function SettingsView({ transactions, onImport, onLoadSelfTest }: Props) {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold">Tools</h1>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">CSV import</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">
          Upload a bank statement, match its columns and choose how each row is posted.
        </p>
        <CsvImport transactions={transactions} onImport={onImport} />
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Engine self-test</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">
          Clears your transactions, keeps opening balances and runs the 12 scripted cases.
        </p>
        <SelfTestButton hasTransactions={transactions.length > 0} onLoad={onLoadSelfTest} />
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Chart of accounts</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Opening balances your books start from.
        </p>
        <ul className="mt-3 divide-y text-sm">
          {ACCOUNTS.map((a) => (
            <li
              key={a.id}
              className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-2.5"
            >
              <span className="min-w-0 truncate">{a.name}</span>
              <span className="rounded-md bg-secondary px-2 py-0.5 text-xs capitalize text-secondary-foreground">
                {a.kind}
              </span>
              <span className="num w-24 text-right">
                {a.kind === "asset" || a.kind === "liability" ? formatINR(a.opening) : "—"}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          Your data is saved in this browser only. Clearing browser data removes it.
        </p>
      </section>
    </div>
  );
}
