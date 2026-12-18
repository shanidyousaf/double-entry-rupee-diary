import { useState } from "react";
import { CheckCircle2, FlaskConical, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { runSelfTest, type SelfTestResult } from "@/lib/self-test";
import { formatINR, todayISO } from "@/lib/format";
import type { Transaction } from "@/lib/ledger";

interface Props {
  hasTransactions: boolean;
  onLoad: (transactions: Transaction[]) => void;
  variant?: "default" | "outline";
}

export function SelfTestButton({ hasTransactions, onLoad, variant = "outline" }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<SelfTestResult | null>(null);
  const [showResult, setShowResult] = useState(false);

  const run = () => {
    const r = runSelfTest(todayISO(), Date.now());
    onLoad(r.transactions);
    setResult(r);
    setShowResult(true);
  };

  return (
    <>
      <Button variant={variant} onClick={() => (hasTransactions ? setConfirming(true) : run())}>
        <FlaskConical className="size-4" />
        Load 12 Self-Test Cases
      </Button>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your transactions?</AlertDialogTitle>
            <AlertDialogDescription>
              This clears every transaction you have entered, restores the original sample opening
              balances, and loads the 12 test cases instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={run}>Clear and run test</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showResult} onOpenChange={setShowResult}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-xl">
              {result?.passed ? "Self-test passed" : "Self-test failed"}
            </DialogTitle>
            <DialogDescription>
              12 steps ran: 10 entries, 1 edit and 1 delete. Final totals compared with the expected
              values.
            </DialogDescription>
          </DialogHeader>
          {result ? (
            <div data-testid="selftest-results" className="text-sm">
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-2">
                <span className="text-xs uppercase tracking-wider text-muted-foreground">
                  Check
                </span>
                <span className="text-right text-xs uppercase tracking-wider text-muted-foreground">
                  Expected
                </span>
                <span className="text-right text-xs uppercase tracking-wider text-muted-foreground">
                  Actual
                </span>
                {result.checks.map((c) => (
                  <div key={c.label} className="contents">
                    <span className="flex min-w-0 items-center gap-2">
                      {c.pass ? (
                        <CheckCircle2 className="size-4 shrink-0 text-success" />
                      ) : (
                        <XCircle className="size-4 shrink-0 text-destructive" />
                      )}
                      <span className="truncate">{c.label}</span>
                    </span>
                    <span className="num text-right text-muted-foreground">
                      {formatINR(c.expected)}
                    </span>
                    <span className={c.pass ? "num text-right" : "num text-right text-destructive"}>
                      {formatINR(c.actual)}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-4 flex items-center gap-2 rounded-lg bg-muted px-3 py-2">
                {result.balanced ? (
                  <CheckCircle2 className="size-4 shrink-0 text-success" />
                ) : (
                  <XCircle className="size-4 shrink-0 text-destructive" />
                )}
                Balance sheet check: {result.balanced ? "Balanced" : "Not balanced"}
              </p>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
