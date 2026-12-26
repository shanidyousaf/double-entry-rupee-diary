import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  OPENING_ACCOUNTS,
  getAccount,
  isSampleTransaction,
  openingJournal,
  summarize,
  validateOpening,
  type OpeningBalances,
  type Transaction,
} from "@/lib/ledger";
import { formatINR, todayISO } from "@/lib/format";

interface Props {
  transactions: Transaction[];
  opening: OpeningBalances;
  needsOpeningSetup: boolean;
  onSaveOpening: (input: OpeningBalances) => void | Promise<void>;
  onRemoveSamples: () => void | Promise<void>;
  onClearTransactions: () => void | Promise<void>;
  onFactoryReset: () => void | Promise<void>;
}

export function DataManagement({
  transactions,
  opening,
  needsOpeningSetup,
  onSaveOpening,
  onRemoveSamples,
  onClearTransactions,
  onFactoryReset,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(opening);
  const [error, setError] = useState("");
  const [action, setAction] = useState<"samples" | "clear" | "factory" | "save" | null>(null);
  const [factoryConfirm, setFactoryConfirm] = useState(false);
  const [resetText, setResetText] = useState("");
  useEffect(() => {
    if (needsOpeningSetup) {
      setDraft({ ...opening, asOf: opening.asOf || todayISO() });
      setEditing(true);
    }
  }, [needsOpeningSetup, opening]);
  const samples = transactions.filter(isSampleTransaction).length;
  const s = summarize([], opening);
  const startEditing = () => {
    setDraft({ ...opening, asOf: opening.asOf || todayISO() });
    setError("");
    setEditing(true);
  };
  const descriptions = {
    samples: `Remove ${samples} tagged self-test/sample entries? Real transactions, custom categories and opening balances will be kept. Older untagged CSV entries are not removed automatically.`,
    clear: `Delete all ${transactions.length} transactions from your Personal books? P&L and channel totals will return to zero. Opening balances and custom categories stay intact. This cannot be undone.`,
    factory:
      "Delete all transactions and set every opening balance to zero? Custom categories will be kept. This cannot be undone. A second confirmation requires typing RESET.",
    save: "Changing opening balances recalculates all historical assets, liabilities and net worth. Existing transactions are kept and P&L is unchanged. Confirm the starting figures and as-of date are correct.",
  };
  const execute = async () => {
    const current = action;
    setAction(null);
    try {
      if (current === "samples") {
        await onRemoveSamples();
        toast.success(`Removed ${samples} sample entries`);
      }
      if (current === "clear") {
        await onClearTransactions();
        toast.success("All transactions cleared; opening balances kept");
      }
      if (current === "factory") {
        setResetText("");
        setFactoryConfirm(true);
      }
      if (current === "save") {
        await onSaveOpening(draft);
        setEditing(false);
        toast.success("Opening balances saved; books recalculated");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That did not work. Please try again.");
    }
  };
  return (
    <>
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Opening Balances Setup</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Starting assets and liabilities are balanced by Opening Equity, never income or expense.
        </p>
        <div className="my-4 rounded-lg bg-secondary p-3 text-sm">
          <p>
            Opening equity / net worth:{" "}
            <strong className="num">{formatINR(s.openingNetWorth)}</strong>
          </p>
          <p className="mt-1 text-muted-foreground">
            As-of date: {opening.asOf || "Original sample balances — no date set"}
          </p>
        </div>
        <details className="mb-4 rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Opening Balance Adjustment entry</summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs" aria-label="Opening balance journal">
              <thead>
                <tr>
                  <th className="py-2 font-medium">Account</th>
                  <th className="px-2 text-right font-medium">Debit</th>
                  <th className="text-right font-medium">Credit</th>
                </tr>
              </thead>
              <tbody>
                {openingJournal(opening).map((line) => (
                  <tr key={line.name} className="border-t">
                    <td className="py-2">{line.name}</td>
                    <td className="num px-2 text-right">{formatINR(line.debit)}</td>
                    <td className="num text-right">{formatINR(line.credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Balanced opening entry only. Not included in P&amp;L, payment channels or operating
            transactions.
          </p>
        </details>
        {needsOpeningSetup && (
          <p role="status" className="mb-3 text-sm font-medium text-primary">
            Factory reset complete. Set your starting balances before adding real entries.
          </p>
        )}
        <Button variant="outline" onClick={startEditing}>
          Set / Edit Opening Balances
        </Button>
      </section>
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-display text-lg font-semibold">Data Management &amp; Reset</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Personal books · {transactions.length} transactions · {samples} tagged self-test/sample
          entries. Deletions cannot be undone.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Button
            variant="outline"
            className="h-auto min-h-11 whitespace-normal"
            disabled={!samples}
            onClick={() => setAction("samples")}
          >
            Remove Self-Test Entries Only
          </Button>
          <Button
            variant="outline"
            className="h-auto min-h-11 whitespace-normal"
            disabled={!transactions.length}
            onClick={() => setAction("clear")}
          >
            Clear All Transactions
          </Button>
          <Button
            variant="destructive"
            className="h-auto min-h-11"
            onClick={() => setAction("factory")}
          >
            Factory Reset App
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Sample cleanup includes tagged sample CSV entries. It never guesses from a real merchant’s
          name.
        </p>
      </section>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Opening Balances Setup</DialogTitle>
            <DialogDescription>
              Personal books. Enter starting balances in ₹ as of the chosen date. These are not
              monthly income or expenses.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              try {
                setDraft(validateOpening(draft));
                setError("");
                setAction("save");
              } catch (err) {
                setError(err instanceof Error ? err.message : "Check the balances and date.");
              }
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {OPENING_ACCOUNTS.map((id) => (
                <div key={id}>
                  <Label htmlFor={`opening-${id}`}>{getAccount(id).name}</Label>
                  <Input
                    id={`opening-${id}`}
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    className="num mt-1"
                    value={Number.isNaN(draft.balances[id]) ? "" : draft.balances[id]}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        balances: {
                          ...prev.balances,
                          [id]: e.target.value === "" ? NaN : Number(e.target.value),
                        },
                      }))
                    }
                  />
                </div>
              ))}
              <div>
                <Label htmlFor="opening-date">As-of Date</Label>
                <Input
                  id="opening-date"
                  type="date"
                  required
                  className="mt-1"
                  value={draft.asOf}
                  onChange={(e) => setDraft((prev) => ({ ...prev, asOf: e.target.value }))}
                />
              </div>
            </div>
            <p className="rounded-lg bg-muted p-3 text-sm">
              Opening Equity = starting assets − starting liabilities. Monthly P&amp;L stays
              unchanged. The date records your starting point; it does not hide existing entries.
            </p>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full">
              Review &amp; Save Opening Balances
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={action !== null} onOpenChange={(open) => !open && setAction(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {action === "save"
                ? "Confirm opening balance changes?"
                : action === "factory"
                  ? "Factory reset your Personal books?"
                  : "Confirm transaction removal?"}
            </AlertDialogTitle>
            <AlertDialogDescription>{action && descriptions[action]}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={execute}>
              {action === "factory"
                ? "Continue to final confirmation"
                : action === "save"
                  ? "Confirm opening balances"
                  : "Confirm removal"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={factoryConfirm} onOpenChange={setFactoryConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Final Factory Reset Confirmation</DialogTitle>
            <DialogDescription>
              All transactions will be deleted and opening balances set to ₹0. Custom categories
              stay. Type RESET to confirm.
            </DialogDescription>
          </DialogHeader>
          <Label htmlFor="reset-confirm">Type RESET</Label>
          <Input
            id="reset-confirm"
            value={resetText}
            onChange={(e) => setResetText(e.target.value)}
            autoComplete="off"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFactoryConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={resetText !== "RESET"}
              onClick={async () => {
                try {
                  await onFactoryReset();
                  setFactoryConfirm(false);
                  toast.success("Factory reset complete; set your opening balances");
                } catch (err) {
                  toast.error(
                    err instanceof Error ? err.message : "Reset failed. Please try again.",
                  );
                }
              }}
            >
              Reset App Permanently
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
