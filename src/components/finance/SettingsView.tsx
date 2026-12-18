import {
  chartOfAccounts,
  type OpeningBalances,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";
import { useState } from "react";
import { IncomeSourceSelect } from "./IncomeSourceSelect";
import { formatINR } from "@/lib/format";
import { CsvImport } from "./CsvImport";
import { SelfTestButton } from "./SelfTestButton";
import { DataManagement } from "./DataManagement";

interface Props {
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  onSaveOpening: (input: OpeningBalances) => void;
  onRemoveSamples: () => void;
  onClearTransactions: () => void;
  onFactoryReset: () => void;
  transactions: Transaction[];
  onImport: (inputs: TxInput[]) => void;
  onLoadSelfTest: (t: Transaction[]) => void;
  sources: string[];
  onCreateIncomeSource: (name: string) => string;
}

export function SettingsView({
  transactions,
  onImport,
  onLoadSelfTest,
  sources,
  onCreateIncomeSource,
  opening,
  needsOpeningSetup,
  onSaveOpening,
  onRemoveSamples,
  onClearTransactions,
  onFactoryReset,
}: Props) {
  const [source, setSource] = useState("Salary");
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold">Tools</h1>

      <DataManagement
        transactions={transactions}
        opening={opening}
        needsOpeningSetup={needsOpeningSetup}
        onSaveOpening={onSaveOpening}
        onRemoveSamples={onRemoveSamples}
        onClearTransactions={onClearTransactions}
        onFactoryReset={onFactoryReset}
      />

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">CSV import</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">
          Upload a bank statement, match its columns and choose how each row is posted.
        </p>
        <CsvImport
          transactions={transactions}
          onImport={onImport}
          sources={sources}
          onCreateIncomeSource={onCreateIncomeSource}
        />
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Engine self-test</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">
          Clears your transactions, restores the original sample opening balances and runs the 12
          scripted cases.
        </p>
        <SelfTestButton hasTransactions={transactions.length > 0} onLoad={onLoadSelfTest} />
      </section>

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Chart of accounts</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Opening balances your books start from.
        </p>
        <div className="mt-4 rounded-lg bg-secondary/50 p-3">
          <h3 className="mb-2 text-sm font-semibold">Income accounts</h3>
          <IncomeSourceSelect
            value={source}
            sources={sources}
            onChange={setSource}
            onCreate={onCreateIncomeSource}
          />
        </div>
        <ul className="mt-3 divide-y text-sm">
          {chartOfAccounts(sources, transactions, opening).map((a) => (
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
