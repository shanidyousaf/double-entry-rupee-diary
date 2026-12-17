import { useState, type FormEvent } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ACCOUNT_BY_ID,
  CASH_ACCOUNTS,
  CHANNELS,
  EXPENSE_CATEGORIES,
  TX_TYPES,
  TYPE_META,
  getPosting,
  getAccount,
  type CashAccountId,
  type Channel,
  type ExpenseCategoryId,
  type Transaction,
  type TxInput,
  type TxType,
} from "@/lib/ledger";
import { todayISO } from "@/lib/format";
import { cn } from "@/lib/utils";
import { IncomeSourceSelect } from "./IncomeSourceSelect";
import { TYPE_ICON } from "./meta";

interface Props {
  open: boolean;
  editing: Transaction | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: TxInput) => void;
  sources: string[];
  onCreateIncomeSource: (name: string) => string;
}

export function Chip({
  active,
  onClick,
  children,
  className,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-foreground hover:bg-secondary",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Form({
  editing,
  onSave,
  sources,
  onCreateIncomeSource,
}: Pick<Props, "editing" | "onSave" | "sources" | "onCreateIncomeSource">) {
  const [incomeSource, setIncomeSource] = useState(editing?.incomeSource ?? "Salary");
  const [type, setType] = useState<TxType>(editing?.type ?? "expense");
  const [amount, setAmount] = useState(editing ? String(editing.amount) : "");
  const [account, setAccount] = useState<CashAccountId>(editing?.account ?? "bank");
  const [category, setCategory] = useState<ExpenseCategoryId>(editing?.category ?? "food");
  const [channel, setChannel] = useState<Channel>(editing?.channel ?? "GPay");
  const [date, setDate] = useState(editing?.date ?? todayISO());
  const [note, setNote] = useState(editing?.note ?? "");
  const [error, setError] = useState("");

  const meta = TYPE_META[type];
  const effectiveAccount: CashAccountId = meta.fixedBank ? "bank" : account;
  const posting = getPosting({ type, account: effectiveAccount, category, incomeSource });

  const pickType = (t: TxType) => {
    setType(t);
    if (t === "cc_settlement") setChannel("CRED");
    if (t === "cash_withdrawal") setChannel("Bank");
    if (TYPE_META[t].fixedBank) setAccount("bank");
  };
  const pickChannel = (c: Channel) => {
    setChannel(c);
    if (meta.fixedBank) return;
    if (c === "Cash") setAccount("cash");
    else if (account === "cash") setAccount("bank");
  };
  const pickAccount = (a: CashAccountId) => {
    setAccount(a);
    if (a === "cash") setChannel("Cash");
    else if (channel === "Cash") setChannel("Bank");
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter an amount greater than zero");
      return;
    }
    if (!date) {
      setError("Pick a date");
      return;
    }
    onSave({
      type,
      amount: value,
      date,
      channel,
      account: effectiveAccount,
      category: type === "expense" ? category : null,
      ...(type === "income" ? { incomeSource } : {}),
      note,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <Label className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground">
          Type
        </Label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TX_TYPES.map((t) => {
            const Icon = TYPE_ICON[t];
            return (
              <Chip
                key={t}
                active={type === t}
                onClick={() => pickType(t)}
                className="flex items-center gap-2 px-2.5 text-left text-xs leading-tight sm:flex-col sm:items-start"
              >
                <Icon className="size-4 shrink-0" />
                {TYPE_META[t].label}
              </Chip>
            );
          })}
        </div>
      </div>

      <div>
        <Label
          htmlFor="tx-amount"
          className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground"
        >
          Amount
        </Label>
        <div className="relative">
          <span className="num pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl text-muted-foreground">
            ₹
          </span>
          <Input
            id="tx-amount"
            autoFocus
            inputMode="decimal"
            type="number"
            min="0"
            step="0.01"
            placeholder="0"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setError("");
            }}
            className="num h-14 pl-10 text-2xl font-semibold md:text-2xl"
          />
        </div>
        {error ? (
          <p role="alert" className="mt-1.5 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>

      {type === "income" && (
        <IncomeSourceSelect
          value={incomeSource}
          sources={sources}
          onChange={setIncomeSource}
          onCreate={onCreateIncomeSource}
        />
      )}

      {type === "expense" ? (
        <div>
          <Label className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground">
            Category
          </Label>
          <div className="flex flex-wrap gap-2">
            {EXPENSE_CATEGORIES.map((c) => (
              <Chip key={c} active={category === c} onClick={() => setCategory(c)}>
                {ACCOUNT_BY_ID[c].name}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <Label className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground">
          Payment channel
        </Label>
        <div className="flex flex-wrap gap-2">
          {CHANNELS.map((c) => (
            <Chip key={c} active={channel === c} onClick={() => pickChannel(c)}>
              {c}
            </Chip>
          ))}
        </div>
      </div>

      {!meta.fixedBank ? (
        <div>
          <Label className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground">
            {meta.direction === "in" ? "Received in" : "Paid from"}
          </Label>
          <div className="flex gap-2">
            {CASH_ACCOUNTS.map((a) => (
              <Chip
                key={a}
                active={account === a}
                onClick={() => pickAccount(a)}
                className="flex-1"
              >
                {ACCOUNT_BY_ID[a].name}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label
            htmlFor="tx-date"
            className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground"
          >
            Date
          </Label>
          <Input id="tx-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <Label
            htmlFor="tx-note"
            className="mb-2 block text-xs uppercase tracking-wider text-muted-foreground"
          >
            Note
          </Label>
          <Input
            id="tx-note"
            placeholder="Optional"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>

      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Dr</span> {getAccount(posting.debit).name}
        <span className="mx-2">·</span>
        <span className="font-semibold text-foreground">Cr</span> {getAccount(posting.credit).name}
      </p>

      <Button type="submit" size="lg" className="h-12 w-full text-base">
        {editing ? "Save changes" : "Add transaction"}
      </Button>
    </form>
  );
}

export function TransactionDialog({
  open,
  editing,
  onOpenChange,
  onSave,
  sources,
  onCreateIncomeSource,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">
            {editing ? "Edit transaction" : "Add transaction"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "The original entry is reversed, then your changes are posted."
              : "Every entry posts one debit and one credit."}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <Form
            key={editing?.id ?? "new"}
            editing={editing}
            onSave={onSave}
            sources={sources}
            onCreateIncomeSource={onCreateIncomeSource}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
