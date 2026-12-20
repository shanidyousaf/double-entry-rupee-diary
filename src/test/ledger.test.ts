import { describe, expect, it } from "vitest";
import {
  addTransaction,
  channelOutflow,
  deleteTransaction,
  editTransaction,
  profitAndLoss,
  summarize,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";
import { runSelfTest } from "@/lib/self-test";

const tx = (over: Partial<TxInput>): TxInput => ({
  type: "expense",
  amount: 100,
  date: "2026-12-10",
  channel: "Bank",
  account: "bank",
  category: null,
  note: "",
  ...over,
});
const post = (inputs: Partial<TxInput>[]) =>
  inputs.reduce<Transaction[]>((l, i, n) => addTransaction(l, tx(i), `t${n + 1}`, n), []);

describe("double-entry ledger", () => {
  it("opens at ₹95,000 net worth and balanced", () => {
    const s = summarize([]);
    expect(s.openingNetWorth).toBe(95000);
    expect(s.totalAssets).toBe(110000);
    expect(s.totalLiabilities).toBe(15000);
    expect(s.balanced).toBe(true);
  });

  it("income debits the asset and credits income", () => {
    const s = summarize(post([{ type: "income", amount: 60000 }]));
    expect(s.balances["bank"]).toBe(160000);
    expect(s.totalIncome).toBe(60000);
  });

  it("expense debits the category and credits the asset", () => {
    const s = summarize(
      post([{ type: "expense", amount: 800, category: "groceries", account: "cash" }]),
    );
    expect(s.balances["cash"]).toBe(9200);
    expect(s.balances["groceries"]).toBe(800);
    expect(s.totalExpense).toBe(800);
  });

  it("loans, card bill and cash withdrawal never touch P&L", () => {
    const s = summarize(
      post([
        { type: "loan_given", amount: 10000 },
        { type: "loan_received", amount: 4000 },
        { type: "loan_taken", amount: 20000 },
        { type: "loan_repayment", amount: 7000 },
        { type: "cc_settlement", amount: 15000 },
        { type: "cash_withdrawal", amount: 5000 },
      ]),
    );
    expect(s.totalIncome).toBe(0);
    expect(s.totalExpense).toBe(0);
    expect(s.balances["loan_receivable"]).toBe(6000);
    expect(s.balances["loan_payable"]).toBe(13000);
    expect(s.balances["cc_payable"]).toBe(0);
    expect(s.balances["cash"]).toBe(15000);
    expect(s.balances["bank"]).toBe(100000 - 10000 + 4000 + 20000 - 7000 - 15000 - 5000);
    expect(s.balanced).toBe(true);
  });

  it("editing reverses the original entry before applying the new one", () => {
    const list = post([{ type: "expense", amount: 500, category: "food" }]);
    const edited = editTransaction(
      list,
      "t1",
      tx({ amount: 800, category: "fuel", account: "cash" }),
    );
    const s = summarize(edited);
    expect(s.balances["bank"]).toBe(100000);
    expect(s.balances["cash"]).toBe(9200);
    expect(s.balances["food"]).toBe(0);
    expect(s.balances["fuel"]).toBe(800);
    expect(s.balanced).toBe(true);
  });

  it("deleting restores the exact prior totals", () => {
    const list = post([
      { type: "income", amount: 60000 },
      { type: "expense", amount: 123.45, category: "misc" },
    ]);
    expect(summarize(deleteTransaction(deleteTransaction(list, "t2"), "t1"))).toEqual(
      summarize([]),
    );
  });

  it("channel summary counts outflow only, per channel", () => {
    const out = channelOutflow(
      post([
        { type: "expense", amount: 500, channel: "GPay", category: "food" },
        { type: "loan_given", amount: 1000, channel: "GPay" },
        { type: "income", amount: 9000, channel: "PhonePe" },
        { type: "cash_withdrawal", amount: 700, channel: "Bank" },
      ]),
    );
    expect(out).toEqual({ GPay: 1500, PhonePe: 0, CRED: 0, "Other UPI": 0, Bank: 0, Cash: 0 });
  });

  it("monthly P&L only includes that month", () => {
    const list = post([
      { type: "income", amount: 1000, date: "2026-11-30" },
      { type: "expense", amount: 200, category: "food", date: "2026-12-01" },
    ]);
    expect(profitAndLoss(list, "2026-12").net).toBe(-200);
    expect(profitAndLoss(list, null).net).toBe(800);
  });

  it("the 12 self-test cases end on the expected totals", () => {
    const r = runSelfTest("2026-12-17", 0);
    const actual = Object.fromEntries(r.checks.map((c) => [c.label, c.actual]));
    expect(actual).toEqual({
      "Total Income": 60000,
      "Total Expense": 2000,
      "Net P&L Surplus": 58000,
      "Bank Balance": 145000,
      "Cash in Hand": 15000,
      "Loan Receivable": 6000,
      "Total Assets": 166000,
      "Credit Card Payable": 0,
      "Loan Payable": 13000,
      "Total Liabilities": 13000,
      "Closing Net Worth": 153000,
    });
    expect(r.balanced).toBe(true);
    expect(r.passed).toBe(true);
    expect(r.transactions).toHaveLength(9);
  });
});
