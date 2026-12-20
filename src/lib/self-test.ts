import {
  addTransaction,
  deleteTransaction,
  editTransaction,
  summarize,
  type Transaction,
  type TxInput,
} from "./ledger";

export interface SelfTestCheck {
  label: string;
  expected: number;
  actual: number;
  pass: boolean;
}

export interface SelfTestResult {
  transactions: Transaction[];
  checks: SelfTestCheck[];
  balanced: boolean;
  passed: boolean;
}

/** Runs the 12 scripted steps on an empty ledger and compares the final totals. */
export function runSelfTest(date: string, now: number): SelfTestResult {
  let list: Transaction[] = [];
  let n = 0;
  const add = (input: Omit<TxInput, "date">) => {
    n += 1;
    list = addTransaction(list, { ...input, date, origin: "self-test" }, `selftest-${n}`, now + n);
  };

  add({
    type: "income",
    amount: 60000,
    channel: "Bank",
    account: "bank",
    category: null,
    note: "Self-test 1: Salary",
  });
  add({
    type: "expense",
    amount: 500,
    channel: "GPay",
    account: "bank",
    category: "food",
    note: "Self-test 2: Food",
  });
  add({
    type: "expense",
    amount: 1200,
    channel: "PhonePe",
    account: "bank",
    category: "fuel",
    note: "Self-test 3: Fuel",
  });
  add({
    type: "loan_given",
    amount: 10000,
    channel: "GPay",
    account: "bank",
    category: null,
    note: "Self-test 4: Loan given",
  });
  add({
    type: "loan_received",
    amount: 4000,
    channel: "Bank",
    account: "bank",
    category: null,
    note: "Self-test 5: Loan repaid to me",
  });
  add({
    type: "cc_settlement",
    amount: 15000,
    channel: "CRED",
    account: "bank",
    category: null,
    note: "Self-test 6: Card bill",
  });
  add({
    type: "cash_withdrawal",
    amount: 5000,
    channel: "Bank",
    account: "bank",
    category: null,
    note: "Self-test 7: Cash withdrawal",
  });
  add({
    type: "expense",
    amount: 800,
    channel: "Cash",
    account: "cash",
    category: "groceries",
    note: "Self-test 8: Groceries",
  });
  add({
    type: "loan_taken",
    amount: 20000,
    channel: "Bank",
    account: "bank",
    category: null,
    note: "Self-test 9: Loan taken",
  });
  add({
    type: "loan_repayment",
    amount: 7000,
    channel: "PhonePe",
    account: "bank",
    category: null,
    note: "Self-test 10: Part repayment",
  });

  // Step 11: edit #2 (Food ₹500 → ₹800)
  const food = list.find((t) => t.id === "selftest-2");
  if (food) {
    list = editTransaction(list, food.id, {
      type: food.type,
      amount: 800,
      date: food.date,
      channel: food.channel,
      account: food.account,
      category: food.category,
      note: "Self-test 2: Food (edited in step 11)",
    });
  }
  // Step 12: delete #8 (Groceries ₹800 cash)
  list = deleteTransaction(list, "selftest-8");

  const s = summarize(list);
  const expected: [string, number, number][] = [
    ["Total Income", 60000, s.totalIncome],
    ["Total Expense", 2000, s.totalExpense],
    ["Net P&L Surplus", 58000, s.netPL],
    ["Bank Balance", 145000, s.balances["bank"] ?? 0],
    ["Cash in Hand", 15000, s.balances["cash"] ?? 0],
    ["Loan Receivable", 6000, s.balances["loan_receivable"] ?? 0],
    ["Total Assets", 166000, s.totalAssets],
    ["Credit Card Payable", 0, s.balances["cc_payable"] ?? 0],
    ["Loan Payable", 13000, s.balances["loan_payable"] ?? 0],
    ["Total Liabilities", 13000, s.totalLiabilities],
    ["Closing Net Worth", 153000, s.closingNetWorth],
  ];
  const checks = expected.map(([label, exp, actual]) => ({
    label,
    expected: exp,
    actual,
    pass: exp === actual,
  }));
  return {
    transactions: list,
    checks,
    balanced: s.balanced,
    passed: s.balanced && checks.every((c) => c.pass),
  };
}
