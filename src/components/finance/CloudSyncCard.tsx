import { useRef, useState, type FormEvent } from "react";
import { CheckCircle2, CloudOff, Download, ShieldCheck, Upload, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import type { CloudState } from "@/hooks/use-cloud";
import type { useLedger } from "@/hooks/use-ledger";
import type { IntegrityRow, ServerSummary } from "@/lib/cloud-api";
import { describeCloudError } from "@/lib/cloud-codec";
import { importLocalToCloud, type ImportProgress, type ImportReport } from "@/lib/cloud-import";
import {
  backupFilename,
  createBackup,
  downloadJson,
  parseBackup,
  type ZbookBackup,
} from "@/lib/backup";
import { formatINR } from "@/lib/format";
import { summarize } from "@/lib/ledger";
import { loadLocalBook } from "@/lib/local-store";
import { upgradeUrl } from "@/lib/platform";

/** Compile-time: true only in the Play Store build, letting the bundler drop web-only copy. */
const STORE_BUILD = typeof __STORE_BUILD__ !== "undefined" && __STORE_BUILD__ === true;

type Ledger = ReturnType<typeof useLedger>;

const STEP_LABEL: Record<ImportProgress["step"], string> = {
  accounts: "Setting up bank accounts",
  opening: "Saving starting balances",
  transactions: "Uploading transactions",
  verify: "Checking totals",
};

interface Props {
  cloud: CloudState;
  ledger: Ledger;
}

export function CloudSyncCard({ cloud, ledger }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pendingRestore, setPendingRestore] = useState<ZbookBackup | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [confirmUpload, setConfirmUpload] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [localCount, setLocalCount] = useState(0);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [check, setCheck] = useState<{
    rows: IntegrityRow[];
    summary: ServerSummary;
    matchesDevice: boolean;
  } | null>(null);

  const inCloud = ledger.mode === "cloud";
  const canSync = cloud.entitlement?.canSync === true;

  /* --------------------------------------------------------------- backup */

  const state = {
    transactions: ledger.transactions,
    opening: ledger.opening,
    needsOpeningSetup: ledger.needsOpeningSetup,
    bankAccounts: ledger.bankAccounts,
    customIncomeSources: ledger.customIncomeSources,
  };

  const download = async () => {
    try {
      await downloadJson(backupFilename(), createBackup(state, inCloud ? "cloud" : "local"));
      toast.success(STORE_BUILD ? "Backup ready to save" : "Backup downloaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the backup.");
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setPendingRestore(parseBackup(await file.text()));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read that file.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const restore = () => {
    if (!pendingRestore) return;
    try {
      ledger.restoreLocal(pendingRestore);
      toast.success(`Restored ${pendingRestore.transactions.length} transactions`);
    } catch (err) {
      toast.error(describeCloudError(err));
    }
    setPendingRestore(null);
  };

  /* ------------------------------------------------------------- sign in */

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError("");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setAuthError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    try {
      await cloud.sendCode(email);
      setCodeSent(true);
    } catch (err) {
      setAuthError(describeCloudError(err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError("");
    if (!/^\d{6,8}$/.test(code.trim())) {
      setAuthError("Enter the code from your email.");
      return;
    }
    setBusy(true);
    try {
      await cloud.verifyCode(email, code);
      setCode("");
      setCodeSent(false);
      toast.success("Signed in");
    } catch (err) {
      setAuthError(describeCloudError(err));
    } finally {
      setBusy(false);
    }
  };

  /* ----------------------------------------------------- turn on / upload */

  const hasLocalData = () => {
    const local = loadLocalBook();
    return local.transactions.length > 0 || !local.needsOpeningSetup;
  };
  const openUpload = () => {
    setLocalCount(loadLocalBook().transactions.length);
    setConfirmUpload(true);
  };

  const turnOn = async () => {
    setBusy(true);
    try {
      await cloud.ensureBook();
      cloud.setPreferCloud(true);
      toast.success("Cloud Sync is on");
    } catch (err) {
      toast.error(describeCloudError(err));
    } finally {
      setBusy(false);
    }
  };

  const upload = async () => {
    if (!cloud.api) return;
    setConfirmUpload(false);
    setBusy(true);
    setReport(null);
    setProgress({ step: "accounts", done: 0, total: 1 });
    try {
      const bookId = await cloud.ensureBook();
      // Always the device's own stored books, never what is currently on screen.
      const result = await importLocalToCloud(cloud.api, bookId, loadLocalBook(), setProgress);
      setReport(result);
      if (result.verified) {
        cloud.setPreferCloud(true);
        toast.success(`Uploaded ${result.imported} transactions. Cloud Sync is on.`);
      } else {
        toast.warning("Uploaded, but the totals did not match. Review before switching.");
      }
    } catch (err) {
      toast.error(describeCloudError(err));
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  /* ---------------------------------------------------------- server check */

  const runCheck = async () => {
    if (!cloud.api || !cloud.bookId) return;
    setBusy(true);
    try {
      const [rows, summary] = await Promise.all([
        cloud.api.integrityCheck(cloud.bookId),
        cloud.api.bookSummary(cloud.bookId),
      ]);
      const local = summarize(ledger.transactions, ledger.opening, ledger.bankAccounts);
      setCheck({
        rows,
        summary,
        matchesDevice:
          Math.abs(Math.round(local.closingNetWorth * 100) - summary.net_worth_paise) <= 1,
      });
    } catch (err) {
      toast.error(describeCloudError(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteAccount = async () => {
    if (!cloud.api || deleteText.trim() !== "DELETE") return;
    setBusy(true);
    try {
      await cloud.api.deleteMyAccount();
      setDeleteOpen(false);
      setDeleteText("");
      cloud.setPreferCloud(false);
      try {
        await cloud.signOut();
      } catch {
        /* the account is gone; the local session is cleared either way */
      }
      toast.success("Your account and cloud data were deleted. Data on this device is unchanged.");
    } catch (err) {
      toast.error(describeCloudError(err));
    } finally {
      setBusy(false);
    }
  };

  const planLine = (() => {
    const ent = cloud.entitlement;
    if (!ent) return "";
    if (ent.plan === "pro" && ent.canSync)
      return STORE_BUILD ? "Cloud Sync is active." : "Zbook Pro is active.";
    if (ent.canSync)
      return `Free trial: ${ent.trialDaysLeft} day${ent.trialDaysLeft === 1 ? "" : "s"} left.`;
    return "Your Cloud Sync plan has ended. You can still see your data and save a backup.";
  })();

  /* ---------------------------------------------------------------- render */

  return (
    <section className="rounded-xl border bg-card p-5 shadow-card" aria-labelledby="cloud-heading">
      <h2 id="cloud-heading" className="font-display text-lg font-semibold">
        Cloud Sync &amp; Backup
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {STORE_BUILD
          ? "Your books stay on this device. Back them up any time. Sign in to keep them in the cloud and in sync across your devices, if your account includes Cloud Sync."
          : "Free: your books stay on this device. Back them up any time. Zbook Pro keeps them safe in the cloud and in sync across your devices."}
      </p>

      <div className="mt-4 rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Backup &amp; restore</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          A JSON file with all transactions, openings, banks and income sources.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void download()} disabled={!ledger.ready}>
            <Download className="size-4" /> Download backup
          </Button>
          <Button
            variant="outline"
            onClick={() => fileRef.current?.click()}
            disabled={inCloud || !ledger.ready}
          >
            <Upload className="size-4" /> Restore from file
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="Backup file"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </div>
        {inCloud && (
          <p className="mt-2 text-xs text-muted-foreground">
            Restore applies to this device&apos;s local books. Turn Cloud Sync off to restore.
          </p>
        )}
      </div>

      <div className="mt-4 rounded-lg border p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4" /> Cloud Sync
        </h3>

        {cloud.status === "unavailable" && (
          <p className="mt-2 text-sm text-muted-foreground">
            Cloud Sync is not available in this build. Your books are saved on this device.
          </p>
        )}

        {cloud.status === "loading" && (
          <p className="mt-2 text-sm text-muted-foreground">Checking your account…</p>
        )}

        {cloud.status === "error" && (
          <div className="mt-2 text-sm">
            <p className="text-destructive">{cloud.error}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => void cloud.refresh()}
            >
              Try again
            </Button>
          </div>
        )}

        {cloud.status === "signed-out" && !codeSent && (
          <form onSubmit={sendCode} className="mt-3 space-y-3">
            <div>
              <Label htmlFor="cloud-email" className="mb-1.5 block text-xs">
                Email
              </Label>
              <Input
                id="cloud-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setAuthError("");
                }}
              />
            </div>
            {authError && (
              <p role="alert" className="text-sm text-destructive">
                {authError}
              </p>
            )}
            <Button type="submit" disabled={busy}>
              Email me a sign-in code
            </Button>
          </form>
        )}

        {cloud.status === "signed-out" && codeSent && (
          <form onSubmit={verify} className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              We sent a code to <strong>{email}</strong>.
            </p>
            <div>
              <Label htmlFor="cloud-code" className="mb-1.5 block text-xs">
                Code
              </Label>
              <Input
                id="cloud-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, ""));
                  setAuthError("");
                }}
              />
            </div>
            {authError && (
              <p role="alert" className="text-sm text-destructive">
                {authError}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                Verify
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setCodeSent(false);
                  setCode("");
                  setAuthError("");
                }}
              >
                Use a different email
              </Button>
            </div>
          </form>
        )}

        {cloud.status === "ready" && cloud.user && (
          <div className="mt-3 space-y-3 text-sm">
            <p>
              Signed in as <strong>{cloud.user.email}</strong>. {planLine}
            </p>

            {cloud.readOnly && (
              <div className="rounded-lg bg-secondary p-3">
                {STORE_BUILD ? (
                  <p>
                    Cloud Sync is not active for this account, so your books are read-only. Download
                    a backup any time.
                  </p>
                ) : (
                  <>
                    <p>Cloud Sync is read-only until you renew. Download a backup any time.</p>
                    {upgradeUrl() ? (
                      <Button className="mt-2" size="sm" asChild>
                        <a href={upgradeUrl()} target="_blank" rel="noreferrer">
                          Upgrade to Zbook Pro
                        </a>
                      </Button>
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">Pro plans open soon.</p>
                    )}
                  </>
                )}
              </div>
            )}

            {!cloud.preferCloud && canSync && (
              <div className="flex flex-wrap gap-2">
                {hasLocalData() ? (
                  <Button onClick={openUpload} disabled={busy}>
                    <Upload className="size-4" /> Upload this device&apos;s books &amp; turn on
                  </Button>
                ) : (
                  <Button onClick={() => void turnOn()} disabled={busy}>
                    Turn on Cloud Sync
                  </Button>
                )}
              </div>
            )}

            {cloud.preferCloud && (
              <div className="space-y-2">
                <p className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 text-primary" /> Cloud Sync is on
                  {inCloud ? "" : ". Reconnecting…"}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void runCheck()}
                    disabled={busy || !inCloud}
                  >
                    Check my totals
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void ledger.reload()}
                    disabled={busy || !inCloud}
                  >
                    Refresh
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => cloud.setPreferCloud(false)}>
                    <CloudOff className="size-4" /> Use this device only
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  While Cloud Sync is on, this device&apos;s local copy is not updated.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => void cloud.signOut()}>
                Sign out
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setDeleteText("");
                  setDeleteOpen(true);
                }}
              >
                Delete account &amp; cloud data
              </Button>
            </div>
          </div>
        )}

        {ledger.loadError && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {ledger.loadError}
          </p>
        )}

        {progress && (
          <p role="status" className="mt-3 text-sm">
            {STEP_LABEL[progress.step]}
            {progress.total > 1 ? ` (${progress.done}/${progress.total})` : "…"}
          </p>
        )}

        {report && (
          <div className="mt-3 rounded-lg bg-secondary p-3 text-sm" role="status">
            <p className="flex items-center gap-2 font-medium">
              {report.verified ? (
                <CheckCircle2 className="size-4 text-primary" />
              ) : (
                <XCircle className="size-4 text-destructive" />
              )}
              {report.imported} transactions uploaded
              {report.skipped.length ? `, ${report.skipped.length} skipped` : ""}.
            </p>
            <p className="mt-1">
              Net worth on this device {formatINR(report.localNetWorth)} · in the cloud{" "}
              {formatINR(report.cloudNetWorth)}
            </p>
            {report.notes.map((n) => (
              <p key={n} className="mt-1 text-xs text-muted-foreground">
                {n}
              </p>
            ))}
            {report.skipped.slice(0, 5).map((s) => (
              <p key={s.id} className="mt-1 text-xs text-muted-foreground">
                Skipped {s.id}: {s.reason}
              </p>
            ))}
          </div>
        )}

        {check && (
          <ul className="mt-3 space-y-1 text-sm" aria-label="Server check results">
            {check.rows.map((r) => (
              <li key={r.check_name} className="flex items-start gap-2">
                {r.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                {r.check_name}
              </li>
            ))}
            <li className="flex items-start gap-2">
              {check.matchesDevice ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
              )}
              Server net worth matches this app ({formatINR(check.summary.net_worth_paise / 100)})
            </li>
          </ul>
        )}
      </div>

      <AlertDialog
        open={!!pendingRestore}
        onOpenChange={(open) => !open && setPendingRestore(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore this backup?</AlertDialogTitle>
            <AlertDialogDescription>
              This replaces the {ledger.transactions.length} transactions on this device with{" "}
              {pendingRestore?.transactions.length ?? 0} from the backup
              {pendingRestore?.exportedAt
                ? ` (made ${pendingRestore.exportedAt.slice(0, 10)})`
                : ""}
              . Download a backup of your current books first if you might need them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={restore}>Restore</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteOpen} onOpenChange={(o) => !busy && setDeleteOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account and cloud data?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently erases your sign-in and every book, transaction and reconciliation
              stored in the cloud. It cannot be undone. Data saved on this device is not touched —
              download a backup first if you want a copy of the cloud books.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="delete-confirm">Type DELETE to confirm</Label>
            <Input
              id="delete-confirm"
              value={deleteText}
              onChange={(e) => setDeleteText(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || deleteText.trim() !== "DELETE"}
              onClick={(e) => {
                e.preventDefault();
                void deleteAccount();
              }}
            >
              Delete everything
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmUpload} onOpenChange={setConfirmUpload}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Copy your books to the cloud?</AlertDialogTitle>
            <AlertDialogDescription>
              Your {localCount} transactions, starting balances, bank accounts and income sources
              will be copied to your cloud account. Nothing on this device is deleted. If you do it
              again, nothing is added twice.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void upload()}>Upload</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
