import {
  getPosting,
  TYPE_META,
  type Channel,
  type ExpenseCategoryId,
  type TxType,
  type TxInput,
  type Transaction,
} from "./ledger";

/** Minimal CSV parser: handles quoted fields, escaped quotes and CRLF. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";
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
    else if (ch === delimiter) {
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
  if (quoted)
    throw new Error("The CSV contains an unclosed quoted field. Check the file and try again.");
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

export function parseAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const value = raw.trim().replace(/[₹,\s]/g, "");
  if (!/^(?:[+-]?\d+(?:\.\d{1,2})?|\(\d+(?:\.\d{1,2})?\))$/.test(value)) return Number.NaN;
  const n = Number(value.replace(/[()]/g, ""));
  return value.startsWith("(") ? -n : n;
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
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d)
    return null;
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
        : /atm|\bcash\b/.test(d)
          ? "Cash"
          : "Bank";
  if (inflow) {
    if (/loan.*(repaid|repay|return|recover)|(?:repaid|returned).*loan/.test(d))
      return { type: "loan_received", category: null, channel };
    if (/loan|borrow/.test(d)) return { type: "loan_taken", category: null, channel };
    return { type: "income", category: null, channel };
  }
  if (/loan.*(repay|repaid|emi)|emi|repay.*loan/.test(d))
    return { type: "loan_repayment", category: null, channel };
  if (/loan|lend|lent/.test(d)) return { type: "loan_given", category: null, channel };
  if (/atm|cash w/.test(d)) return { type: "cash_withdrawal", category: null, channel: "Cash" };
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

export function guessIncomeSource(description: string): string {
  if (/salary|payroll/i.test(description)) return "Salary";
  if (/wage/i.test(description)) return "Wages";
  if (/business|profit/i.test(description)) return "Business Profit";
  if (/freelance|consult/i.test(description)) return "Freelance / Consulting";
  return "Other Income";
}

export const SAMPLE_CSV = `Date,Narration,Debit,Credit
01/12/2026,SALARY CREDIT ACME PVT LTD,,60000
03/12/2026,UPI-GPAY-SWIGGY ORDER,450,
05/12/2026,UPI-PHONEPE-HPCL PETROL PUMP,1500,
07/12/2026,UPI-GPAY-LOAN GIVEN TO FRIEND,10000,
08/12/2026,LOAN REPAID BY FRIEND,,4000
09/12/2026,ATM CASH WDL ANDHERI,3000,
09/12/2026,UPI-GPAY-BIGBASKET,2200,
12/12/2026,CRED CREDIT CARD BILL PAYMENT,8000,
14/12/2026,AIRTEL BROADBAND BILL,999,
`;

export interface CsvOverride {
  skip?: boolean;
  force?: boolean;
  type?: TxType;
  category?: ExpenseCategoryId;
  channel?: Channel;
  incomeSource?: string;
  amount?: string;
}

export function mappingError(mapping: ColumnMapping): string {
  if (mapping.date < 0 || mapping.description < 0)
    return "Map a Date and Description column first.";
  const indices =
    mapping.amount >= 0
      ? [mapping.date, mapping.description, mapping.amount]
      : [mapping.date, mapping.description, mapping.debit, mapping.credit].filter((i) => i >= 0);
  if (mapping.amount < 0 && mapping.debit < 0 && mapping.credit < 0)
    return "Map a signed Amount column or Debit / Credit columns.";
  if (new Set(indices).size !== indices.length)
    return "Use a different column for each mapped field.";
  return "";
}

export function duplicateKey(date: string, amount: number, description: string): string {
  return JSON.stringify([
    date,
    Math.round(amount * 100),
    description.trim().replace(/\s+/g, " ").toLowerCase(),
  ]);
}

export function reviewCsv(
  rows: readonly string[][],
  mapping: ColumnMapping,
  overrides: Record<number, CsvOverride>,
  existing: readonly Transaction[],
) {
  const seen = new Set(existing.map((t) => duplicateKey(t.date, t.amount, t.note)));
  return rows.map((r, index) => {
    const date = parseDate(r[mapping.date]);
    const description = r[mapping.description] ?? "";
    const debit = Math.abs(parseAmount(r[mapping.debit]));
    const credit = Math.abs(parseAmount(r[mapping.credit]));
    const signed =
      mapping.amount >= 0 ? parseAmount(r[mapping.amount]) : credit > 0 ? credit : -debit;
    const inflow = signed > 0;
    const guess = guessRow(description, inflow);
    const override = overrides[index] ?? {};
    const type = override.type ?? guess.type;
    const amount = override.amount !== undefined ? parseAmount(override.amount) : Math.abs(signed);
    const category = type === "expense" ? (override.category ?? guess.category ?? "misc") : null;
    let error = mappingError(mapping);
    if (!error && !date) error = "Invalid date — correct the file or mapping.";
    if (!error && !description.trim()) error = "Missing description.";
    if (
      !error &&
      mapping.amount < 0 &&
      (Number.isNaN(debit) || Number.isNaN(credit) || (debit > 0 && credit > 0))
    )
      error = "Use either a valid debit or credit, not both.";
    if (!error && (!Number.isFinite(amount) || amount < 0.01))
      error = "Enter a positive amount with up to two decimal places.";
    if (!error && (!Number.isFinite(signed) || signed === 0))
      error = "Missing or invalid statement amount.";
    if (!error && (TYPE_META[type].direction === "in") !== inflow)
      error = "Type does not match the statement’s money-in / money-out direction.";
    const key = duplicateKey(date ?? "", amount, description);
    const duplicate = !error && seen.has(key);
    const selected = !error && !override.skip && (!duplicate || !!override.force);
    if (selected) seen.add(key);
    const input: TxInput = {
      date: date ?? "",
      note: description,
      amount,
      type,
      category,
      channel: override.channel ?? guess.channel,
      account: "bank",
      ...(type === "income"
        ? { incomeSource: override.incomeSource ?? guessIncomeSource(description) }
        : {}),
    };
    const posting = getPosting(input);
    const account =
      type === "income" || type === "loan_received" || type === "loan_taken"
        ? posting.credit
        : posting.debit;
    return {
      index,
      date,
      description,
      inflow,
      amount,
      type,
      category,
      channel: input.channel,
      account,
      error,
      duplicate,
      selected,
      input,
    };
  });
}
