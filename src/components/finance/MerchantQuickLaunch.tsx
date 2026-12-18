import { useRef, useState } from "react";
import { ExternalLink, ShoppingBag, Utensils, ShoppingBasket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CHANNELS,
  EXPENSE_CATEGORIES,
  getAccount,
  type Channel,
  type ExpenseCategoryId,
  type TxInput,
} from "@/lib/ledger";
import { MERCHANTS, merchantPayment, type Merchant } from "@/lib/merchants";
import { todayISO } from "@/lib/format";

const GROUPS = ["Food Delivery", "Groceries / Quick Commerce", "Shopping"] as const;

export function MerchantGrid({ onPick }: { onPick: (merchant: Merchant) => void }) {
  return (
    <section className="space-y-3 rounded-xl border bg-secondary/40 p-4">
      <h2 className="font-display text-base font-semibold">Popular Merchant Apps</h2>
      <p className="text-xs text-muted-foreground">
        Opens the merchant website in a new tab. Return here to enter the actual amount paid. No
        payment details are sent to the merchant.
      </p>
      {GROUPS.map((group) => {
        const Icon =
          group === "Food Delivery"
            ? Utensils
            : group === "Shopping"
              ? ShoppingBag
              : ShoppingBasket;
        return (
          <div key={group}>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">
              {group}
              {group === "Shopping" ? " · posts to Misc" : ""}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {MERCHANTS.filter((m) => m.group === group).map((m) => (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => onPick(m)}
                  className="flex min-h-20 min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border bg-card px-1 py-2 text-xs font-medium transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Icon className="size-5 text-primary" />
                  <span>{m.name}</span>
                  <ExternalLink className="size-3 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function MerchantQuickLaunch({
  merchant,
  initialAmount,
  initialChannel,
  onPaid,
  onCancel,
}: {
  merchant: Merchant;
  initialAmount: string;
  initialChannel: Channel;
  onPaid: (input: TxInput, payee: string) => void;
  onCancel: () => void;
}) {
  const [amount, setAmount] = useState(initialAmount);
  const [channel, setChannel] = useState<Channel>(initialChannel);
  const [category, setCategory] = useState<ExpenseCategoryId>(merchant.category);
  const [note, setNote] = useState(`${merchant.name} Order`);
  const [error, setError] = useState("");
  const logged = useRef(false);
  return (
    <div
      role="group"
      aria-label="Log This Payment"
      className="space-y-4 rounded-xl border border-warning bg-accent p-4"
    >
      <div>
        <h2 className="font-display text-xl font-semibold">Log This Payment</h2>
        <p className="mt-1 text-sm">{merchant.name} · Expense</p>
      </div>
      <a
        href={merchant.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-sm text-primary underline"
      >
        Open {merchant.name} again <ExternalLink className="size-4" />
      </a>
      <p className="text-sm font-medium">
        Only tap “Mark as Paid (Log to Ledger)” if the merchant or UPI app actually completed the
        payment.
      </p>
      <p className="text-xs text-muted-foreground">
        This is your confirmation, not bank-verified payment status. If the UPI app shows a risk
        decline, do not mark it paid. Pay directly using the merchant’s QR or mobile number in your
        UPI app, then confirm only after success.
      </p>
      <div>
        <Label htmlFor="merchant-amount">Amount actually paid (₹)</Label>
        <Input
          id="merchant-amount"
          type="number"
          min="0.01"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="num mt-1 bg-card"
        />
      </div>
      <div>
        <Label htmlFor="merchant-note">Note / Merchant name</Label>
        <Input
          id="merchant-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 bg-card"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">
          Category
          <select
            aria-label="Merchant expense category"
            className="mt-1 h-10 w-full rounded-md border bg-card px-2"
            value={category}
            onChange={(e) => setCategory(e.target.value as ExpenseCategoryId)}
          >
            {EXPENSE_CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {getAccount(id).name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Payment channel
          <select
            aria-label="Merchant payment channel"
            className="mt-1 h-10 w-full rounded-md border bg-card px-2"
            value={channel}
            onChange={(e) => setChannel(e.target.value as Channel)}
          >
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Dr {getAccount(category).name} · Cr {channel === "Cash" ? "Cash in Hand" : "Bank Account"}.
        Choose the channel actually used.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Button
          className="h-12 bg-success text-success-foreground hover:bg-success/90"
          onClick={() => {
            if (logged.current) return;
            try {
              const input = merchantPayment(
                merchant,
                Number(amount),
                channel,
                category,
                note,
                todayISO(),
              );
              logged.current = true;
              onPaid(input, merchant.name);
            } catch (err) {
              logged.current = false;
              setError(err instanceof Error ? err.message : "Could not log the payment.");
            }
          }}
        >
          Mark as Paid (Log to Ledger)
        </Button>
        <Button variant="outline" className="h-12 bg-card" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
