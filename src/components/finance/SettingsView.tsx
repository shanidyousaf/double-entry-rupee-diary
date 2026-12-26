import {
  chartOfAccounts,
  DEFAULT_BANK_ACCOUNTS,
  type BankAccount,
  type OpeningBalances,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { IncomeSourceSelect } from "./IncomeSourceSelect";
import { formatINR } from "@/lib/format";
import { CsvImport } from "./CsvImport";
import { SelfTestButton } from "./SelfTestButton";
import { DataManagement } from "./DataManagement";

interface Props {
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  onSaveOpening: (input: OpeningBalances) => void | Promise<void>;
  onRemoveSamples: () => void | Promise<void>;
  onClearTransactions: () => void | Promise<void>;
  onFactoryReset: () => void | Promise<void>;
  /** Rendered under the page title (Cloud Sync & Backup). */
  topSlot?: ReactNode;
  /** The engine self-test replaces local books, so it is hidden while Cloud Sync is on. */
  selfTestEnabled?: boolean;
  transactions: Transaction[];
  bankAccounts?: readonly BankAccount[];
  onAddBankAccount?: (input: {
    name: string;
    bankName?: string;
    last4?: string;
    opening: number;
  }) => BankAccount | null | Promise<BankAccount | null>;
  onImport: (inputs: TxInput[]) => void | Promise<void>;
  onLoadSelfTest: (t: Transaction[]) => void;
  sources: string[];
  onCreateIncomeSource: (name: string) => string;
}

export function SettingsView({
  transactions,
  bankAccounts,
  onAddBankAccount,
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
  topSlot,
  selfTestEnabled = true,
}: Props) {
  const [source, setSource] = useState("Salary");
  const [bankName, setBankName] = useState("");
  const [last4, setLast4] = useState("");
  const [bankOpening, setBankOpening] = useState("0");
  const [bankError, setBankError] = useState("");

  const banks = bankAccounts && bankAccounts.length > 0 ? bankAccounts : [...DEFAULT_BANK_ACCOUNTS];

  const handleAddBank = async (e: FormEvent) => {
    e.preventDefault();
    setBankError("");
    const trimmed = bankName.trim();
    if (!trimmed) {
      setBankError("Enter a bank name (e.g., HDFC, SBI, ICICI).");
      return;
    }
    const openingVal = Number(bankOpening);
    if (!Number.isFinite(openingVal) || openingVal < 0) {
      setBankError("Opening balance must be 0 or greater.");
      return;
    }
    if (!onAddBankAccount) {
      setBankError("Bank account handler is not wired.");
      return;
    }
    try {
      const created = await onAddBankAccount({
        name: trimmed,
        bankName: trimmed,
        last4,
        opening: openingVal,
      });
      setBankName("");
      setLast4("");
      setBankOpening("0");
      toast.success(`Added ${created?.name ?? trimmed}`);
    } catch (err) {
      setBankError(err instanceof Error ? err.message : "Could not add bank account.");
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold">Tools</h1>

      {topSlot}

      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Bank accounts</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Add multiple bank accounts (for example HDFC, SBI, ICICI) so you can select them in Add
          transaction and Internal Transfer.
        </p>

        <form onSubmit={handleAddBank} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <Label htmlFor="bank-name" className="mb-1.5 block text-xs">
              Bank / Account name
            </Label>
            <Input
              id="bank-name"
              placeholder="e.g. HDFC Savings"
              value={bankName}
              onChange={(e) => {
                setBankName(e.target.value);
                setBankError("");
              }}
            />
          </div>
          <div>
            <Label htmlFor="bank-last4" className="mb-1.5 block text-xs">
              Last 4 digits
            </Label>
            <Input
              id="bank-last4"
              inputMode="numeric"
              maxLength={4}
              placeholder="1234"
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
            />
          </div>
          <div>
            <Label htmlFor="bank-opening" className="mb-1.5 block text-xs">
              Opening (₹)
            </Label>
            <Input
              id="bank-opening"
              type="number"
              min="0"
              step="0.01"
              value={bankOpening}
              onChange={(e) => setBankOpening(e.target.value)}
            />
          </div>
          <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2">
            {bankError ? (
              <p role="alert" className="text-sm text-destructive">
                {bankError}
              </p>
            ) : (
              <span className="text-xs text-muted-foreground">
                Saved with your books and synced with your Chart of accounts.
              </span>
            )}
            <Button type="submit">+ Add bank</Button>
          </div>
        </form>

        <ul className="mt-4 divide-y border-t text-sm">
          {banks.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="truncate font-medium">
                {b.last4 ? `${b.name} ••${b.last4}` : b.name}
              </span>
              <span className="num text-muted-foreground">{formatINR(b.opening)}</span>
            </li>
          ))}
        </ul>
      </section>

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

      {selfTestEnabled && (
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="font-display text-lg font-semibold">Engine self-test</h2>
          <p className="mb-4 mt-1 text-sm text-muted-foreground">
            Clears your transactions, restores the original sample opening balances and runs the 12
            scripted cases.
          </p>
          <SelfTestButton hasTransactions={transactions.length > 0} onLoad={onLoadSelfTest} />
        </section>
      )}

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
          {chartOfAccounts(sources, transactions, opening, banks).map((a) => (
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
