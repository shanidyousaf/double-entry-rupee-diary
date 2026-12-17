import type { Channel, ExpenseCategoryId, TxType } from "./ledger";

/** Minimal CSV parser: handles quoted fields, escaped quotes and CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

export function parseAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const negative = /^\(.*\)$/.test(raw.trim()) || raw.includes("-");
  const n = Number(raw.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return negative ? -n : n;
}

const MONTH_NAMES = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const pad = (n: number) => String(n).padStart(2, "0");

/** Accepts yyyy-mm-dd, dd/mm/yyyy, dd-mm-yy and "12 Jan 2026". Returns yyyy-mm-dd or null. */
export function parseDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  let y: number, mo: number, d: number;
  if (m) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  } else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s))) {
    d = Number(m[1]);
    mo = Number(m[2]);
    y = Number(m[3]);
  } else if ((m = /^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-,]+(\d{2,4})/.exec(s))) {
    d = Number(m[1]);
    mo = MONTH_NAMES.indexOf((m[2] ?? "").toLowerCase()) + 1;
    y = Number(m[3]);
  } else return null;
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

export interface ColumnMapping {
  date: number;
  description: number;
  /** Single signed amount column, or -1 when debit/credit columns are used. */
  amount: number;
  debit: number;
  credit: number;
}

export function guessMapping(headers: readonly string[]): ColumnMapping {
  const find = (re: RegExp) => headers.findIndex((h) => re.test(h.toLowerCase()));
  return {
    date: find(/date/),
    description: find(/desc|narration|particular|remark|detail/),
    debit: find(/debit|withdraw|dr\b/),
    credit: find(/credit|deposit|cr\b/),
    amount: find(/^amount|amt/),
  };
}

export interface Guess {
  type: TxType;
  category: ExpenseCategoryId | null;
  channel: Channel;
}

/** Best guess for a statement row from its description; the user can change it. */
export function guessRow(description: string, inflow: boolean): Guess {
  const d = description.toLowerCase();
  const channel: Channel = /gpay|google ?pay/.test(d)
    ? "GPay"
    : /phonepe|phone pe/.test(d)
      ? "PhonePe"
      : /\bcred\b/.test(d)
        ? "CRED"
        : "Bank";
  if (inflow) return { type: "income", category: null, channel };
  if (/atm|cash w/.test(d)) return { type: "cash_withdrawal", category: null, channel: "Bank" };
  if (/\bcred\b|credit card|card bill/.test(d))
    return { type: "cc_settlement", category: null, channel: "CRED" };
  const category: ExpenseCategoryId = /swiggy|zomato|restaurant|cafe|food|hotel/.test(d)
    ? "food"
    : /petrol|fuel|hpcl|iocl|bpcl|indian oil/.test(d)
      ? "fuel"
      : /bigbasket|blinkit|zepto|grocer|dmart|supermarket|kirana/.test(d)
        ? "groceries"
        : /electric|recharge|airtel|jio|bill|broadband|water|gas/.test(d)
          ? "bills"
          : "misc";
  return { type: "expense", category, channel };
}

export const SAMPLE_CSV = `Date,Narration,Debit,Credit
01/12/2026,SALARY CREDIT ACME PVT LTD,,60000
03/12/2026,UPI-GPAY-SWIGGY ORDER,450,
05/12/2026,UPI-PHONEPE-HPCL PETROL PUMP,1500,
07/12/2026,ATM CASH WDL ANDHERI,3000,
09/12/2026,UPI-GPAY-BIGBASKET,2200,
12/12/2026,CRED CREDIT CARD BILL PAYMENT,8000,
14/12/2026,AIRTEL BROADBAND BILL,999,
`;
