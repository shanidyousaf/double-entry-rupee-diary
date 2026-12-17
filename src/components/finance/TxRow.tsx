import { Pencil, Trash2 } from "lucide-react";
import { ACCOUNT_BY_ID, TYPE_META, getPosting, getAccount, type Transaction } from "@/lib/ledger";
import { formatDay, formatINR } from "@/lib/format";
import { TYPE_ICON } from "./meta";

interface Props {
  tx: Transaction;
  showDate?: boolean;
  onEdit?: (tx: Transaction) => void;
  onDelete?: (tx: Transaction) => void;
}

export function TxRow({ tx, showDate, onEdit, onDelete }: Props) {
  const meta = TYPE_META[tx.type];
  const Icon = TYPE_ICON[tx.type];
  const posting = getPosting(tx);
  const title =
    tx.type === "income"
      ? (tx.incomeSource ?? "Salary")
      : tx.type === "expense" && tx.category
        ? ACCOUNT_BY_ID[tx.category].name
        : meta.label;
  const sign = meta.direction === "in" ? "+" : meta.direction === "out" ? "−" : "";
  const amountClass =
    meta.direction === "in"
      ? "num font-semibold text-success"
      : meta.direction === "out"
        ? "num font-semibold"
        : "num font-semibold text-muted-foreground";

  return (
    <li
      data-testid="tx-row"
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{title}</span>
          <span className="shrink-0 rounded-md bg-accent px-1.5 py-0.5 text-[11px] font-semibold text-accent-foreground">
            {tx.channel}
          </span>
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {showDate ? `${formatDay(tx.date)} · ` : ""}
          {tx.note ? `${tx.note} · ` : ""}Dr {getAccount(posting.debit).name} / Cr{" "}
          {getAccount(posting.credit).name}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end sm:flex-row sm:items-center sm:gap-1">
        <span className={`${amountClass} text-sm sm:text-base`}>
          {sign}
          {formatINR(tx.amount)}
        </span>
        <div className="flex items-center">
          {onEdit ? (
            <button
              type="button"
              aria-label="Edit transaction"
              onClick={() => onEdit(tx)}
              className="rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <Pencil className="size-4" />
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              aria-label="Delete transaction"
              onClick={() => onDelete(tx)}
              className="rounded-md p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-4" />
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
