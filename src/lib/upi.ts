// UPI payment links (upi://pay) and reading the same format back from a scanned QR code.

export interface UpiPayee {
  upiId: string;
  payeeName: string;
  /** Rupees; absent when the QR carries no amount. */
  amount?: number;
}

const UPI_ID = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z][a-zA-Z0-9.-]+$/;

export const isValidUpiId = (id: string) => UPI_ID.test(id.trim());

/**
 * Standard UPI deep link carrying exactly four parameters — pa, pn, am and cu=INR —
 * all URL-encoded. Nothing else is appended: extra parameters make UPI apps flag the
 * link as suspicious.
 */
export function buildUpiUri(payee: { upiId: string; payeeName: string; amount: number }): string {
  if (!isValidUpiId(payee.upiId)) throw new Error("Invalid UPI ID");
  if (!Number.isFinite(payee.amount) || payee.amount <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  const pa = encodeURIComponent(payee.upiId.trim()).replace(/%40/g, "@");
  const pn = encodeURIComponent(payee.payeeName.trim());
  return `upi://pay?pa=${pa}&pn=${pn}&am=${payee.amount.toFixed(2)}&cu=INR`;
}

/** Reads a scanned QR: a upi://pay link, or a bare UPI ID. Returns null for anything else. */
export function parseUpiQr(text: string): UpiPayee | null {
  const raw = text.trim();
  if (isValidUpiId(raw)) return { upiId: raw, payeeName: "" };
  const match = /^upi:\/\/pay\/?\?(.*)$/i.exec(raw);
  if (!match) return null;
  const params = new URLSearchParams(match[1] ?? "");
  const upiId = (params.get("pa") ?? "").trim();
  if (!isValidUpiId(upiId)) return null;
  const amount = Number(params.get("am"));
  const payee: UpiPayee = { upiId, payeeName: (params.get("pn") ?? "").trim() };
  if (Number.isFinite(amount) && amount > 0) payee.amount = amount;
  return payee;
}

export const SAMPLE_QR = "upi://pay?pa=metrofuel@okaxis&pn=Metro%20Fuel%20Station&am=500.00&cu=INR";

export type UpiApp = "GPay" | "PhonePe" | "CRED" | "Other UPI";

/** Android package names published in the supported UPI app lists. */
const ANDROID_PACKAGES = {
  GPay: "com.google.android.apps.nbu.paisa.user",
  PhonePe: "com.phonepe.app",
  CRED: "com.dreamplug.androidapp",
} as const;

export function upiLaunchLink(uri: string, app: UpiApp, userAgent: string): string {
  if (/Android/i.test(userAgent) && app !== "Other UPI") {
    return `intent://${uri.slice("upi://".length)}#Intent;scheme=upi;package=${ANDROID_PACKAGES[app]};end`;
  }
  // Generic UPI lets the device choose a supported app on other platforms.
  return uri;
}

export function shouldAutoLaunchUpi(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod/i.test(userAgent);
}
