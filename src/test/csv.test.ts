import { describe, expect, it } from "vitest";
import {
  parseCsv,
  parseDate,
  parseAmount,
  guessMapping,
  guessRow,
  reviewCsv,
  SAMPLE_CSV,
  mappingError,
} from "@/lib/csv";
import {
  addTransaction,
  deleteTransaction,
  editTransaction,
  summarize,
  type Transaction,
} from "@/lib/ledger";
const sample = parseCsv(SAMPLE_CSV);
const mapping = guessMapping(sample[0] ?? []);
const review = () => reviewCsv(sample.slice(1), mapping, {}, []);
const post = () =>
  review().reduce<Transaction[]>((list, d, i) => addTransaction(list, d.input, String(i), i), []);
describe("CSV bank import", () => {
  it("parses BOM, quoted commas, escaped quotes, multiline fields and semicolon files", () => {
    expect(
      parseCsv(
        '\uFEFFDate,Description,Amount\r\n2026-12-01,"Food, \\"x\\"",-500'.replace(/\\"/g, '""'),
      )[0],
    ).toEqual(["Date", "Description", "Amount"]);
    expect(parseCsv("Date;Description;Amount\n2026-12-01;Food;-500")[1]).toEqual([
      "2026-12-01",
      "Food",
      "-500",
    ]);
    expect(parseCsv('A,B\n"line\nnext","a""b"')[1]).toEqual(["line\nnext", 'a"b']);
    expect(() => parseCsv('A,B\n"bad')).toThrow();
  });
  it("rejects impossible dates and malformed money", () => {
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("29/02/2024")).toBe("2024-02-29");
    expect(parseAmount("₹1,000.50")).toBe(1000.5);
    expect(parseAmount("(500.00)")).toBe(-500);
    expect(parseAmount("bad500")).toBeNaN();
  });
  it("suggests every loan direction, cash and card without P&L misclassification", () => {
    expect(guessRow("Loan given", false).type).toBe("loan_given");
    expect(guessRow("Loan repaid by friend", true).type).toBe("loan_received");
    expect(guessRow("Loan taken", true).type).toBe("loan_taken");
    expect(guessRow("Loan repayment EMI", false).type).toBe("loan_repayment");
    expect(guessRow("CRED card bill", false).type).toBe("cc_settlement");
    expect(guessRow("ATM CASH WDL", false)).toMatchObject({
      type: "cash_withdrawal",
      channel: "Cash",
    });
  });
  it("imports sample through the engine with balanced reports and correct loan accounts", () => {
    expect(review().every((d) => d.selected)).toBe(true);
    expect(review().find((d) => d.type === "loan_received")?.account).toBe("loan_receivable");
    const s = summarize(post());
    expect(s.totalIncome).toBe(60000);
    expect(s.totalExpense).toBe(5149);
    expect(s.balances["loan_receivable"]).toBe(6000);
    expect(s.balances["cc_payable"]).toBe(7000);
    expect(s.balances["cash"]).toBe(13000);
    expect(s.balances["bank"]).toBe(137851);
    expect(s.balanced).toBe(true);
  });
  it("skips existing duplicates by default but allows explicit force", () => {
    const existing = post();
    const rows = reviewCsv(sample.slice(1), mapping, {}, existing);
    expect(rows.every((d) => d.duplicate && !d.selected)).toBe(true);
    expect(
      reviewCsv(sample.slice(1), mapping, { 0: { force: true } }, existing).filter(
        (d) => d.selected,
      ),
    ).toHaveLength(1);
  });
  it("guards duplicates in the same upload and honors amount edits and skips", () => {
    const data = [sample[1] ?? [], sample[1] ?? []];
    expect(reviewCsv(data, mapping, {}, []).map((d) => d.selected)).toEqual([true, false]);
    expect(
      reviewCsv(
        data,
        mapping,
        { 0: { skip: true }, 1: { amount: "123.45", channel: "PhonePe" } },
        [],
      )[1]?.input,
    ).toMatchObject({ amount: 123.45, channel: "PhonePe" });
  });
  it("shows invalid rows and blocks ambiguous debit/credit and wrong directions", () => {
    const rows = reviewCsv(
      [
        ["31/02/2026", "bad", "100", ""],
        ["01/12/2026", "both", "100", "200"],
      ],
      mapping,
      {},
      [],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((d) => d.error && !d.selected)).toBe(true);
    expect(reviewCsv(sample.slice(1), mapping, { 0: { type: "expense" } }, [])[0]?.selected).toBe(
      false,
    );
    expect(mappingError({ ...mapping, description: mapping.date })).not.toBe("");
  });
  it("supports signed amounts and keeps edit/delete reversal intact", () => {
    const rows = parseCsv(
      "Date,Description,Amount\n01/12/2026,GPAY FOOD,-500\n02/12/2026,LOAN TAKEN,20000",
    );
    const drafts = reviewCsv(rows.slice(1), guessMapping(rows[0] ?? []), {}, []);
    expect(drafts.map((d) => d.type)).toEqual(["expense", "loan_taken"]);
    const list = drafts.reduce<Transaction[]>(
      (l, d, i) => addTransaction(l, d.input, String(i), i),
      [],
    );
    const first = drafts[0];
    if (!first) throw new Error("Missing first row");
    const edited = editTransaction(list, "0", { ...first.input, amount: 800 });
    expect(summarize(edited).totalExpense).toBe(800);
    const deleted = deleteTransaction(edited, "0");
    expect(summarize(deleted).netPL).toBe(0);
    expect(summarize(deleted).balances["loan_payable"]).toBe(20000);
    expect(summarize(deleted).balanced).toBe(true);
  });
});
