import { describe, expect, it } from "vitest";
import {
  INCOME_SOURCES,
  addIncomeSource,
  incomeAccountId,
  getPosting,
  addTransaction,
  editTransaction,
  deleteTransaction,
  profitAndLoss,
  summarize,
  type Transaction,
  type TxInput,
} from "@/lib/ledger";
import { guessIncomeSource, parseCsv, guessMapping, reviewCsv } from "@/lib/csv";
import { runSelfTest } from "@/lib/self-test";
const income = (source?: string): TxInput => ({
  type: "income",
  amount: 1000,
  date: "2026-12-17",
  channel: "Bank",
  account: "bank",
  category: null,
  note: "",
  ...(source ? { incomeSource: source } : {}),
});
describe("Income sources", () => {
  it.each(INCOME_SOURCES)("credits %s and debits the chosen asset", (source) => {
    const input = { ...income(source), account: "cash" as const, channel: "Cash" as const };
    expect(getPosting(input)).toEqual({ debit: "cash", credit: incomeAccountId(source) });
    const list = addTransaction([], input, "1", 0);
    expect(profitAndLoss(list, null).byAccount[incomeAccountId(source)]).toBe(1000);
    expect(summarize(list)).toMatchObject({
      totalIncome: 1000,
      totalAssets: 111000,
      balanced: true,
    });
  });
  it("sums distinct and custom income sources in total income", () => {
    const list = [...INCOME_SOURCES, "Rental Income"].reduce<Transaction[]>(
      (l, s, i) => addTransaction(l, income(s), String(i), i),
      [],
    );
    expect(profitAndLoss(list, null)["income"]).toBe(6000);
    expect(profitAndLoss(list, "2026-11")["income"]).toBe(0);
    expect(summarize(list).totalIncome).toBe(6000);
    expect(summarize(list).balanced).toBe(true);
  });
  it("preserves legacy income amounts as Salary", () => {
    const legacy = { ...income(), id: "old", createdAt: 0 };
    expect(getPosting(legacy).credit).toBe("income");
    expect(profitAndLoss([legacy], null).byAccount["income"]).toBe(1000);
  });
  it("reverses the previous source on edit and removes its impact on delete", () => {
    const list = addTransaction([], income("Salary"), "1", 0);
    const edited = editTransaction(list, "1", { ...income("Rental Income"), amount: 2500 });
    const pl = profitAndLoss(edited, null);
    expect(pl.byAccount["income"]).toBe(0);
    expect(pl.byAccount[incomeAccountId("Rental Income")]).toBe(2500);
    expect(summarize(edited).balanced).toBe(true);
    expect(summarize(deleteTransaction(edited, "1"))).toEqual(summarize([]));
  });
  it("validates custom names and prevents duplicate sources", () => {
    expect(addIncomeSource([], "  Rental   Income ")).toEqual(["Rental Income"]);
    expect(() => addIncomeSource([], "salary")).toThrow();
    expect(() => addIncomeSource(["Rental Income"], "rental income")).toThrow();
    expect(() => addIncomeSource([], " ")).toThrow();
  });
  it.each([
    ["SALARY CREDIT", "Salary"],
    ["Weekly wages", "Wages"],
    ["Business profit", "Business Profit"],
    ["Consulting invoice", "Freelance / Consulting"],
    ["Refund income", "Other Income"],
  ])("suggests %s as %s in CSV", (description, source) => {
    expect(guessIncomeSource(description)).toBe(source);
  });
  it("posts the selected custom CSV income source", () => {
    const csv = parseCsv("Date,Description,Amount\n17/12/2026,Salary credit,60000");
    const draft = reviewCsv(
      csv.slice(1),
      guessMapping(csv[0] ?? []),
      { 0: { incomeSource: "Rental Income" } },
      [],
    )[0];
    if (!draft) throw new Error("Missing draft");
    expect(draft.account).toBe(incomeAccountId("Rental Income"));
    const list = addTransaction([], draft.input, "csv", 0);
    expect(profitAndLoss(list, null).byAccount[incomeAccountId("Rental Income")]).toBe(60000);
    expect(summarize(list).balanced).toBe(true);
  });
  it("retains the 12 self-test totals", () => {
    const result = runSelfTest("2026-12-17", 0);
    expect(result.passed).toBe(true);
    expect(summarize(result.transactions)).toMatchObject({ totalIncome: 60000, balanced: true });
  });
});
