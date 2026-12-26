import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { toCloudError } from "@/lib/cloud-codec";
import type { MutationOptions } from "@/hooks/use-ledger";

export type GuardedAction = "add" | "edit" | "delete";

export interface PendingReconciled {
  action: "edit" | "delete";
  retry: () => Promise<boolean>;
}

/**
 * Runs ledger changes and reports every failure in plain words.
 *
 *  - ZB001 (entry is in a completed bank reconciliation) opens a confirmation. Only
 *    after the user agrees is the change retried with invalidateReconciliations = true.
 *  - ZB002 (plan ended) and sign-in problems refresh the account state.
 *  - 23514 / 23505 / 23P01 / 42501 / offline errors show their readable message.
 */
export function useGuardedMutation(onSessionProblem?: () => void) {
  const [reconciled, setReconciled] = useState<PendingReconciled | null>(null);
  const running = useRef(false);

  const attempt = useCallback(
    async (
      run: (options: MutationOptions) => unknown,
      action: GuardedAction,
      success: string,
      onSuccess?: () => void,
    ): Promise<boolean> => {
      const go = async (invalidate: boolean): Promise<boolean> => {
        try {
          await run(invalidate ? { invalidateReconciliations: true } : {});
          toast.success(success);
          onSuccess?.();
          return true;
        } catch (err) {
          const e = toCloudError(err);
          if (e.kind === "reconciled" && !invalidate && action !== "add") {
            setReconciled({ action, retry: () => go(true) });
            return false;
          }
          toast.error(e.message);
          if (e.kind === "plan" || e.kind === "auth") onSessionProblem?.();
          return false;
        }
      };
      return go(false);
    },
    [onSessionProblem],
  );

  /** Like attempt, but ignores a second call while the first is still running (double taps). */
  const attemptOnce = useCallback(
    async (...args: Parameters<typeof attempt>): Promise<boolean> => {
      if (running.current) return false;
      running.current = true;
      try {
        return await attempt(...args);
      } finally {
        running.current = false;
      }
    },
    [attempt],
  );

  const confirmReconciled = useCallback(async (): Promise<boolean> => {
    const pending = reconciled;
    setReconciled(null);
    return pending ? pending.retry() : false;
  }, [reconciled]);

  const cancelReconciled = useCallback(() => setReconciled(null), []);

  return { attempt, attemptOnce, reconciled, confirmReconciled, cancelReconciled };
}
