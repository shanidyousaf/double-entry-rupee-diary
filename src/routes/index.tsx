import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  BookOpenText,
  LayoutDashboard,
  PieChart,
  Plus,
  ScanLine,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dashboard } from "@/components/finance/Dashboard";
import { LedgerView } from "@/components/finance/LedgerView";
import { ReportsView } from "@/components/finance/ReportsView";
import { SettingsView } from "@/components/finance/SettingsView";
import { CloudSyncCard } from "@/components/finance/CloudSyncCard";
import { ReconciledConfirmDialog } from "@/components/finance/ReconciledConfirmDialog";
import { TransactionDialog } from "@/components/finance/TransactionDialog";
import { ScanPayDialog } from "@/components/finance/ScanPayDialog";
import { useCloud } from "@/hooks/use-cloud";
import { useLedger } from "@/hooks/use-ledger";
import { useGuardedMutation } from "@/hooks/use-guarded-mutation";
import { toCloudError } from "@/lib/cloud-codec";
import { incomeSources, type Transaction, type TxInput } from "@/lib/ledger";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";

const TABS = ["dashboard", "ledger", "reports", "tools"] as const;
type Tab = (typeof TABS)[number];
const isTab = (v: unknown): v is Tab =>
  typeof v === "string" && (TABS as readonly string[]).includes(v);

const TAB_META: Record<Tab, { label: string; icon: LucideIcon }> = {
  dashboard: { label: "Dashboard", icon: LayoutDashboard },
  ledger: { label: "Ledger", icon: BookOpenText },
  reports: { label: "Reports", icon: PieChart },
  tools: { label: "Tools", icon: Wrench },
};

const TITLE = "Zbook — Personal double-entry accounting in ₹";
const DESCRIPTION =
  "Track income, expenses, loans and card bills with true double-entry books: daily ledger, monthly P&L and a balance sheet that always balances.";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => {
    const tab = search["tab"];
    return isTab(tab) && tab !== "dashboard" ? { tab } : {};
  },
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function TabLink({ tab, active, mobile }: { tab: Tab; active: boolean; mobile?: boolean }) {
  const { label, icon: Icon } = TAB_META[tab];
  return (
    <Link
      to="/"
      search={tab === "dashboard" ? {} : { tab }}
      aria-current={active ? "page" : undefined}
      className={cn(
        mobile
          ? "flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium"
          : "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium",
        active
          ? mobile
            ? "text-primary"
            : "bg-secondary text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className={mobile ? "size-5" : "size-4"} />
      {label}
    </Link>
  );
}

function Index() {
  const { tab = "dashboard" } = Route.useSearch();
  const cloud = useCloud();
  const ledger = useLedger(cloud);
  const navigate = Route.useNavigate();
  const sources = incomeSources(ledger.customIncomeSources, ledger.transactions);
  const [scanOpen, setScanOpen] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; editing: Transaction | null }>({
    open: false,
    editing: null,
  });

  // ZB001 confirmation, plan/sign-in problems and readable error toasts live in one place.
  const guarded = useGuardedMutation(() => void cloud.refresh());
  const { attempt, attemptOnce } = guarded;

  const save = async (input: TxInput) => {
    const editing = dialog.editing;
    const close = () => setDialog({ open: false, editing: null });
    if (editing) {
      await attemptOnce(
        (o) => ledger.edit(editing.id, input, o),
        "edit",
        "Transaction updated",
        close,
      );
    } else {
      await attemptOnce(() => ledger.add(input), "add", "Transaction added", close);
    }
  };

  const importMany = async (inputs: TxInput[]) => {
    await ledger.addMany(inputs);
    toast.success(`Imported ${inputs.length} transactions`);
  };

  return (
    <div className="min-h-dvh pb-24 md:pb-10">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur-md">
        <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)_auto]">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            <img src="/favicon.svg" alt="" className="size-8 shrink-0 rounded-lg" />
            <span className="truncate font-display text-xl font-semibold">Zbook</span>
          </Link>
          <nav aria-label="Sections" className="hidden items-center justify-center gap-1 md:flex">
            {TABS.map((t) => (
              <TabLink key={t} tab={t} active={tab === t} />
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <Button onClick={() => setScanOpen(true)}>
              <ScanLine className="size-4" />
              Scan &amp; Pay
            </Button>
            <Button
              variant="outline"
              aria-label="Add transaction"
              onClick={() => setDialog({ open: true, editing: null })}
              className="bg-card"
            >
              <Plus className="size-4" />
              <span className="hidden lg:inline">Add transaction</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-5 md:py-8">
        {ledger.readOnly && (
          <p role="status" className="mb-4 rounded-lg border bg-secondary p-3 text-sm">
            Cloud Sync is read-only because your plan has ended. You can view and export your books
            in Tools.
          </p>
        )}
        {ledger.loadError && tab !== "tools" && (
          <p
            role="alert"
            className="mb-4 rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
          >
            {ledger.loadError}
          </p>
        )}
        {!ledger.ready ? (
          <div className="space-y-4" aria-busy="true" aria-label="Loading your books">
            <div className="h-40 animate-pulse rounded-2xl bg-muted" />
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
          </div>
        ) : tab === "ledger" ? (
          <LedgerView
            sources={sources}
            onCreateIncomeSource={ledger.createIncomeSource}
            transactions={ledger.transactions}
            onImport={importMany}
            onEdit={(tx) => setDialog({ open: true, editing: tx })}
            onDelete={async (id) => {
              await attempt(
                (o) => ledger.remove(id, o),
                "delete",
                "Transaction deleted and reversed",
              );
            }}
          />
        ) : tab === "reports" ? (
          <ReportsView
            transactions={ledger.transactions}
            sources={sources}
            opening={ledger.opening}
            bankAccounts={ledger.bankAccounts}
          />
        ) : tab === "tools" ? (
          <SettingsView
            opening={ledger.opening}
            bankAccounts={ledger.bankAccounts}
            onAddBankAccount={ledger.addBankAccount}
            needsOpeningSetup={ledger.needsOpeningSetup}
            onSaveOpening={ledger.saveOpening}
            onRemoveSamples={ledger.removeSamples}
            onClearTransactions={ledger.clearTransactions}
            onFactoryReset={ledger.factoryReset}
            sources={sources}
            onCreateIncomeSource={ledger.createIncomeSource}
            transactions={ledger.transactions}
            onImport={importMany}
            onLoadSelfTest={ledger.loadSelfTest}
            selfTestEnabled={ledger.mode === "local"}
            topSlot={<CloudSyncCard cloud={cloud} ledger={ledger} />}
          />
        ) : (
          <Dashboard
            opening={ledger.opening}
            bankAccounts={ledger.bankAccounts}
            transactions={ledger.transactions}
            onLoadSelfTest={ledger.loadSelfTest}
            selfTestEnabled={ledger.mode === "local"}
            onScanPay={() => setScanOpen(true)}
          />
        )}
      </main>

      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {TABS.map((t) => (
          <TabLink key={t} tab={t} active={tab === t} mobile />
        ))}
      </nav>

      <TransactionDialog
        sources={sources}
        bankAccounts={ledger.bankAccounts}
        onCreateIncomeSource={ledger.createIncomeSource}
        open={dialog.open}
        editing={dialog.editing}
        onOpenChange={(open) => setDialog((d) => ({ open, editing: open ? d.editing : null }))}
        onSave={save}
      />

      <ScanPayDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        onPaid={async (input, payee) => {
          try {
            await ledger.add(input);
          } catch (err) {
            const e = toCloudError(err);
            if (e.kind === "plan" || e.kind === "auth") void cloud.refresh();
            throw e;
          }
          setScanOpen(false);
          void navigate({ to: "/", search: {} });
          toast.success(`Paid ${formatINR(input.amount)} to ${payee}`, {
            description: `Logged to your ledger via ${input.channel}`,
          });
        }}
      />

      <ReconciledConfirmDialog
        open={guarded.reconciled !== null}
        action={guarded.reconciled?.action ?? "delete"}
        onCancel={guarded.cancelReconciled}
        onConfirm={() => void guarded.confirmReconciled()}
      />
    </div>
  );
}
