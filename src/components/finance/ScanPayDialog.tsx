import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Camera, CheckCircle2, ExternalLink, QrCode, X } from "lucide-react";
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
  EXPENSE_CATEGORIES,
  TYPE_META,
  getPosting,
  getAccount,
  type Channel,
  type ExpenseCategoryId,
  type TxInput,
  type TxType,
} from "@/lib/ledger";
import {
  SAMPLE_QR,
  buildUpiUri,
  isValidUpiId,
  parseUpiQr,
  upiLaunchLink,
  shouldAutoLaunchUpi,
} from "@/lib/upi";
import { formatINR, todayISO } from "@/lib/format";
import { Chip } from "./TransactionDialog";
import { MerchantGrid, MerchantQuickLaunch } from "./MerchantQuickLaunch";
import type { Merchant } from "@/lib/merchants";

const PAY_TYPES = ["expense", "loan_given", "cc_settlement"] as const satisfies readonly TxType[];
type PayType = (typeof PAY_TYPES)[number];
const PAY_APPS = ["GPay", "PhonePe", "CRED", "Other UPI"] as const satisfies readonly Channel[];
type PayApp = (typeof PAY_APPS)[number];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPaid: (input: TxInput, payee: string) => void | Promise<void>;
}

interface NativeDetector {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (options: { formats: string[] }) => NativeDetector;

const labelClass = "mb-2 block text-xs uppercase tracking-wider text-muted-foreground";

function openUpiApp(uri: string) {
  try {
    const a = document.createElement("a");
    a.href = uri;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    // No UPI app on this device: the confirm bar still lets the user log the payment.
  }
}

function Body({ onPaid }: Pick<Props, "onPaid">) {
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [upiId, setUpiId] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [amount, setAmount] = useState("");
  const [type, setType] = useState<PayType>("expense");
  const [category, setCategory] = useState<ExpenseCategoryId>("food");
  const [app, setApp] = useState<PayApp>("GPay");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    uri: string;
    launchLink: string;
    input: TxInput;
    name: string;
    upiId: string;
  } | null>(null);
  const logged = useRef(false);

  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setScanning(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const applyQr = useCallback((text: string): boolean => {
    const payee = parseUpiQr(text);
    if (!payee) return false;
    setUpiId(payee.upiId);
    setPayeeName(payee.payeeName);
    if (payee.amount) setAmount(String(payee.amount));
    setError("");
    setScanNote(`Scanned ${payee.payeeName || payee.upiId}`);
    return true;
  }, []);

  useEffect(() => {
    if (!scanning) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    let cancelled = false;
    let frame = 0;
    video.srcObject = stream;
    video.play().catch(() => undefined);

    const run = async () => {
      let native: NativeDetector | null = null;
      const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      if (Ctor) {
        try {
          native = new Ctor({ formats: ["qr_code"] });
        } catch {
          native = null;
        }
      }
      const { default: jsQR } = await import("jsqr");
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });

      const tick = async () => {
        if (cancelled) return;
        if (video.readyState >= 2 && video.videoWidth > 0) {
          let text: string | null = null;
          if (native) {
            try {
              text = (await native.detect(video))[0]?.rawValue ?? null;
            } catch {
              text = null;
            }
          }
          if (!text && ctx) {
            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
            text = jsQR(image.data, image.width, image.height)?.data ?? null;
          }
          if (cancelled) return;
          if (text) {
            if (applyQr(text)) {
              stopCamera();
              return;
            }
            setScanNote("That QR code is not a UPI payment code. Try another one.");
          }
        }
        frame = requestAnimationFrame(() => void tick());
      };
      void tick();
    };
    void run();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      video.srcObject = null;
    };
  }, [scanning, applyQr, stopCamera]);

  const startCamera = async () => {
    setScanNote("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanNote("This browser has no camera access. Use Simulate QR Scan or type the UPI ID.");
      return;
    }
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      setScanning(true);
    } catch {
      setScanNote("Couldn't open the camera. Allow camera access, or use Simulate QR Scan.");
    }
  };

  const simulate = () => {
    stopCamera();
    applyQr(SAMPLE_QR);
    setType("expense");
    setCategory("fuel");
  };

  const pickType = (t: PayType) => {
    setType(t);
    if (t === "cc_settlement") setApp("CRED");
  };

  const value = Number(amount);
  const name = payeeName.trim();
  const posting = getPosting({ type, account: "bank", category });

  const proceed = (e: FormEvent) => {
    e.preventDefault();
    if (!isValidUpiId(upiId)) return setError("Enter a valid UPI ID, like name@bank");
    if (!name) return setError("Enter the payee name");
    if (!Number.isFinite(value) || value <= 0) return setError("Enter an amount greater than zero");
    stopCamera();
    const uri = buildUpiUri({ upiId, payeeName: name, amount: value });
    setError("");
    const launchLink = upiLaunchLink(uri, app, navigator.userAgent);
    logged.current = false;
    // Render the status card before an external app can take focus.
    flushSync(() =>
      setPending({
        uri,
        launchLink,
        name,
        upiId: upiId.trim(),
        input: {
          type,
          amount: value,
          date: todayISO(),
          channel: app,
          account: "bank",
          category: type === "expense" ? category : null,
          note: `${name} (${upiId.trim()})`,
        },
      }),
    );
    if (shouldAutoLaunchUpi(navigator.userAgent)) openUpiApp(launchLink);
  };

  const logPayment = async () => {
    if (!pending || logged.current) return;
    logged.current = true;
    try {
      await onPaid(pending.input, pending.name);
    } catch (err) {
      logged.current = false;
      setError(
        err instanceof Error && err.name === "CloudError"
          ? err.message
          : "Could not log the payment. Please try again.",
      );
    }
  };

  if (merchant)
    return (
      <MerchantQuickLaunch
        key={merchant.name}
        merchant={merchant}
        initialAmount={amount}
        initialChannel={app}
        onPaid={onPaid}
        onCancel={() => setMerchant(null)}
      />
    );

  if (pending) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-ink p-5 text-ink-foreground">
          <p className="text-xs uppercase tracking-[0.18em] text-ink-muted">
            Paying via {pending.input.channel}
          </p>
          <p className="num mt-2 text-3xl font-semibold">{formatINR(pending.input.amount)}</p>
          <p className="mt-2 text-sm">
            to <span className="font-semibold">{pending.name}</span>
          </p>
          <p className="text-sm text-ink-muted">{pending.upiId}</p>
        </div>

        <div>
          <p className={labelClass}>Payment link</p>
          <p
            data-testid="upi-uri"
            className="break-all rounded-lg bg-muted px-3 py-2 font-mono text-xs"
          >
            {pending.uri}
          </p>
          <a
            href={pending.launchLink}
            className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          >
            <ExternalLink className="size-4" />
            Open {pending.input.channel === "Other UPI" ? "UPI app" : pending.input.channel}
          </a>
          {pending.launchLink !== pending.uri && (
            <a href={pending.uri} className="mt-2 block text-sm text-primary underline">
              Choose another UPI app
            </a>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            On desktop, open your payment app separately or use the confirmation below for testing.
            App selection depends on device support.
          </p>
        </div>

        <div
          role="group"
          aria-label="Confirm Payment Status"
          className="rounded-xl border border-warning bg-accent p-4"
        >
          <p className="text-sm font-semibold text-accent-foreground">Confirm Payment Status</p>
          <p className="mt-1 text-sm font-medium text-accent-foreground">
            Tap &ldquo;Mark as Paid (Log to Ledger)&rdquo; only if your UPI app actually completed
            the payment.
          </p>
          <p className="mt-1 text-xs text-accent-foreground">
            Zbook cannot see your bank account, so this is your confirmation &mdash; not
            bank-verified payment status. If the payment failed, was declined, or you closed the
            app, tap Cancel instead. Nothing is logged until you confirm. If your UPI app shows a
            risk decline, pay directly using the merchant’s QR or mobile number in your UPI app.
            Confirm only after success.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Button
              onClick={logPayment}
              className="h-12 bg-success text-success-foreground hover:bg-success/90"
            >
              <CheckCircle2 className="size-4" />
              Mark as Paid (Log to Ledger)
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setPending(null);
                setError("");
              }}
              className="h-12 bg-card"
            >
              <X className="size-4" />
              Cancel
            </Button>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={proceed} className="space-y-5">
      <MerchantGrid
        onPick={(m) => {
          stopCamera();
          setPayeeName(`${m.name} Order`);
          setType("expense");
          setCategory(m.category);
          flushSync(() => setMerchant(m));
          window.open(m.url, "_blank", "noopener,noreferrer");
        }}
      />
      <section className="rounded-xl border p-4">
        <h2 className="mb-2 text-sm font-semibold">UPI / Payments</h2>
        <div className="grid grid-cols-2 gap-2">
          {PAY_APPS.map((a) => (
            <Chip
              key={a}
              active={app === a}
              onClick={() => {
                setApp(a);
                document.getElementById("pay-upi")?.focus();
              }}
            >
              {a}
            </Chip>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Choose an app, then scan or enter the payee and amount below. The payment link uses only
          pa, pn, am and cu=INR.
        </p>
      </section>
      <div>
        <div className={scanning ? "relative overflow-hidden rounded-xl bg-ink" : "hidden"}>
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label="Camera preview"
            className="aspect-video w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-0 m-auto size-40 rounded-2xl border-2 border-warning" />
          <button
            type="button"
            onClick={stopCamera}
            className="absolute right-2 top-2 rounded-full bg-ink px-3 py-1 text-xs font-medium text-ink-foreground"
          >
            Stop camera
          </button>
        </div>
        <div className={scanning ? "mt-2 grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
          {!scanning ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void startCamera()}
              className="h-11 bg-card"
            >
              <Camera className="size-4" />
              Scan with camera
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={simulate} className="h-11 bg-card">
            <QrCode className="size-4" />
            Simulate QR Scan
          </Button>
        </div>
        {scanNote ? (
          <p role="status" className="mt-2 text-sm text-muted-foreground">
            {scanNote}
          </p>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="pay-upi" className={labelClass}>
            UPI ID
          </Label>
          <Input
            id="pay-upi"
            placeholder="name@bank"
            autoCapitalize="none"
            autoCorrect="off"
            value={upiId}
            onChange={(e) => setUpiId(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="pay-name" className={labelClass}>
            Payee name
          </Label>
          <Input
            id="pay-name"
            placeholder="Who are you paying?"
            value={payeeName}
            onChange={(e) => setPayeeName(e.target.value)}
          />
        </div>
      </div>

      <div>
        <Label htmlFor="pay-amount" className={labelClass}>
          Amount (₹)
        </Label>
        <div className="relative">
          <span className="num pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl text-muted-foreground">
            ₹
          </span>
          <Input
            id="pay-amount"
            inputMode="decimal"
            type="number"
            min="0"
            step="0.01"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="num h-14 pl-10 text-2xl font-semibold md:text-2xl"
          />
        </div>
      </div>

      <div>
        <p className={labelClass}>Type</p>
        <div className="grid grid-cols-3 gap-2">
          {PAY_TYPES.map((t) => (
            <Chip
              key={t}
              active={type === t}
              onClick={() => pickType(t)}
              className="px-2 text-xs sm:text-sm"
            >
              {TYPE_META[t].label}
            </Chip>
          ))}
        </div>
      </div>

      <div>
        <p className={labelClass}>Category / Account</p>
        {type === "expense" ? (
          <div className="flex flex-wrap gap-2">
            {EXPENSE_CATEGORIES.map((c) => (
              <Chip key={c} active={category === c} onClick={() => setCategory(c)}>
                {ACCOUNT_BY_ID[c].name}
              </Chip>
            ))}
          </div>
        ) : (
          <p className="rounded-lg border bg-card px-3 py-2 text-sm font-medium">
            {getAccount(posting.debit).name}
          </p>
        )}
      </div>

      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Dr</span> {getAccount(posting.debit).name}
        <span className="mx-2">·</span>
        <span className="font-semibold text-foreground">Cr</span> {getAccount(posting.credit).name}
      </p>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Button type="submit" size="lg" className="h-12 w-full text-base">
        Proceed to Pay
      </Button>
    </form>
  );
}

export function ScanPayDialog({ open, onOpenChange, onPaid }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">Scan &amp; Pay</DialogTitle>
          <DialogDescription>
            Scan a UPI QR code, pay in your UPI app, and the payment is logged to your books.
          </DialogDescription>
        </DialogHeader>
        {open ? <Body onPaid={onPaid} /> : null}
      </DialogContent>
    </Dialog>
  );
}
