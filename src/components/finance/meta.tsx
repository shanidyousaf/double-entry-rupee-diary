import {
  ArrowDownLeft,
  ArrowLeftRight,
  Banknote,
  CreditCard,
  HandCoins,
  Landmark,
  ShoppingBag,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import type { TxType } from "@/lib/ledger";

export const TYPE_ICON: Record<TxType, LucideIcon> = {
  expense: ShoppingBag,
  income: ArrowDownLeft,
  loan_given: HandCoins,
  loan_received: Undo2,
  loan_taken: Landmark,
  loan_repayment: ArrowLeftRight,
  cc_settlement: CreditCard,
  cash_withdrawal: Banknote,
  internal_transfer: ArrowLeftRight,
};

export function BalanceBadge({
  balanced,
  discrepancy,
}: {
  balanced: boolean;
  discrepancy: string;
}) {
  return (
    <span
      data-testid="balance-badge"
      className={
        balanced
          ? "inline-flex items-center gap-1.5 rounded-full bg-success px-3 py-1 text-xs font-semibold text-success-foreground"
          : "inline-flex items-center gap-1.5 rounded-full bg-destructive px-3 py-1 text-xs font-semibold text-destructive-foreground"
      }
    >
      <span className="size-1.5 rounded-full bg-current" />
      {balanced ? "Balanced" : `Off by ${discrepancy}`}
    </span>
  );
}
