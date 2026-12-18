import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLedger } from "@/hooks/use-ledger";
import {
  DEFAULT_OPENING,
  ZERO_OPENING,
  addTransaction,
  editTransaction,
  deleteTransaction,
  summarize,
  profitAndLoss,
  openingJournal,
  removeSampleTransactions,
  validateOpening,
  type TxInput,
} from "@/lib/ledger";
import { runSelfTest } from "@/lib/self-test";
import { MERCHANTS, merchantPayment } from "@/lib/merchants";
import { MerchantQuickLaunch } from "@/components/finance/MerchantQuickLaunch";
import { ScanPayDialog } from "@/components/finance/ScanPayDialog";
import { DataManagement } from "@/components/finance/DataManagement";
import { CsvImport } from "@/components/finance/CsvImport";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const real: TxInput = {
  type: "income",
  amount: 1000,
  date: "2026-12-18",
  channel: "Bank",
  account: "bank",
  category: null,
  note: "Real salary",
};
const opening = {
  balances: { bank: 1000, cash: 200, loan_receivable: 300, cc_payable: 100, loan_payable: 50 },
  asOf: "2026-12-01",
};

describe("Personal opening balances and resets", () => {
  it("posts balanced opening equity, including negative net worth", () => {
    for (const config of [
      opening,
      ZERO_OPENING,
      { ...opening, balances: { ...opening.balances, cc_payable: 5000 } },
    ]) {
      const journal = openingJournal(config);
      expect(journal.reduce((sum, line) => sum + line.debit - line.credit, 0)).toBe(0);
    }
    expect(openingJournal(opening).at(-1)).toMatchObject({ debit: 0, credit: 1350 });
  });
  it("balances starting assets/liabilities through equity without P&L", () => {
    expect(summarize([], opening)).toMatchObject({
      totalAssets: 1500,
      totalLiabilities: 150,
      openingNetWorth: 1350,
      netPL: 0,
      balanced: true,
    });
    expect(profitAndLoss([], null).net).toBe(0);
  });
  it("recalculates edits and deletes against custom openings", () => {
    const list = addTransaction([], real, "real", 0);
    const edited = editTransaction(list, "real", { ...real, amount: 500 });
    expect(summarize(edited, opening)).toMatchObject({
      totalAssets: 2000,
      closingNetWorth: 1850,
      balanced: true,
    });
    expect(summarize(deleteTransaction(edited, "real"), opening)).toEqual(summarize([], opening));
  });
  it("rejects invalid dates and negative or non-finite starting amounts", () => {
    expect(() => validateOpening({ ...opening, asOf: "2026-02-31" })).toThrow();
    for (const bank of [-1, NaN, Infinity])
      expect(() =>
        validateOpening({ ...opening, balances: { ...opening.balances, bank } }),
      ).toThrow();
  });
  it("removes only demo entries, preserves provenance through edits and keeps real rows", () => {
    const list = addTransaction(runSelfTest("2026-12-18", 0).transactions, real, "real", 11);
    const sample = addTransaction(list, { ...real, origin: "sample" }, "sample", 12);
    const edited = editTransaction(sample, "sample", { ...real, note: "edited sample" });
    expect(removeSampleTransactions(edited).map((t) => t.id)).toEqual(["real"]);
    const legacy = runSelfTest("2026-12-18", 0).transactions.map(({ origin: _origin, ...t }) => t);
    expect(removeSampleTransactions(legacy)).toHaveLength(0);
    expect(
      removeSampleTransactions(
        addTransaction([], { ...real, note: "Self-test discussion with client" }, "real", 0),
      ),
    ).toHaveLength(1);
  });
  it("clear keeps opening balances and custom sources; factory reset zeroes books and persists", () => {
    const { result, unmount } = renderHook(useLedger);
    act(() => {
      result.current.saveOpening(opening);
      result.current.createIncomeSource("Rental Income");
      result.current.add(real);
    });
    act(() => result.current.clearTransactions());
    expect(result.current.opening).toEqual(opening);
    expect(result.current.customIncomeSources).toEqual(["Rental Income"]);
    expect(summarize(result.current.transactions, result.current.opening).netPL).toBe(0);
    act(() => {
      result.current.add(real);
      result.current.factoryReset();
    });
    expect(result.current.opening).toEqual(ZERO_OPENING);
    expect(result.current.transactions).toHaveLength(0);
    expect(result.current.needsOpeningSetup).toBe(true);
    unmount();
    const restored = renderHook(useLedger);
    expect(restored.result.current.opening).toEqual(ZERO_OPENING);
    expect(restored.result.current.needsOpeningSetup).toBe(true);
    expect(restored.result.current.customIncomeSources).toEqual(["Rental Income"]);
  });
  it("self-test restores its opening fixture and preserves exact scripted totals", () => {
    const { result } = renderHook(useLedger);
    act(() => result.current.factoryReset());
    act(() => result.current.loadSelfTest(runSelfTest("2026-12-18", 0).transactions));
    expect(result.current.opening).toEqual(DEFAULT_OPENING);
    expect(summarize(result.current.transactions, result.current.opening)).toMatchObject({
      totalIncome: 60000,
      closingNetWorth: 153000,
      balanced: true,
    });
  });
  it("factory reset needs both confirmations and exact RESET text", () => {
    const reset = vi.fn();
    render(
      <DataManagement
        transactions={[]}
        opening={opening}
        needsOpeningSetup={false}
        onSaveOpening={vi.fn()}
        onRemoveSamples={vi.fn()}
        onClearTransactions={vi.fn()}
        onFactoryReset={reset}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Factory Reset App" }));
    expect(reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue to final confirmation" }));
    const button = screen.getByRole("button", { name: "Reset App Permanently" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type RESET"), { target: { value: "reset" } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type RESET"), { target: { value: "RESET" } });
    fireEvent.click(button);
    expect(reset).toHaveBeenCalledTimes(1);
  });
  it("tags sample CSV rows without treating uploaded files as demo data", () => {
    const onImport = vi.fn();
    render(
      <CsvImport
        transactions={[]}
        sources={["Salary"]}
        onCreateIncomeSource={vi.fn()}
        onImport={onImport}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Sample Bank CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "Import Selected to Ledger" }));
    expect(onImport.mock.calls[0]?.[0]).toHaveLength(9);
    expect(onImport.mock.calls[0]?.[0].every((t: TxInput) => t.origin === "sample")).toBe(true);
  });
});

describe("merchant quick launch", () => {
  it.each(MERCHANTS)("$name defaults to $category and produces a balanced expense", (merchant) => {
    const input = merchantPayment(merchant, 500, "PhonePe", merchant.category, "", "2026-12-18");
    expect(input).toMatchObject({
      category: merchant.category,
      note: `${merchant.name} Order`,
      channel: "PhonePe",
      amount: 500,
    });
    expect(summarize(addTransaction([], input, "1", 0))).toMatchObject({
      totalExpense: 500,
      netPL: -500,
      balanced: true,
    });
  });
  it("logs cash against Cash in Hand and rejects missing/invalid amounts", () => {
    const merchant = MERCHANTS[0]!;
    expect(merchantPayment(merchant, 500, "Cash", "food", "", "2026-12-18").account).toBe("cash");
    for (const amount of [0, -1, NaN, Infinity])
      expect(() => merchantPayment(merchant, amount, "GPay", "food", "", "2026-12-18")).toThrow();
  });
  it("opens the merchant and shows a logging card immediately without posting", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const paid = vi.fn();
    render(<ScanPayDialog open onOpenChange={vi.fn()} onPaid={paid} />);
    fireEvent.click(screen.getByRole("button", { name: /^Swiggy$/ }));
    expect(open).toHaveBeenCalledWith("https://www.swiggy.com/", "_blank", "noopener,noreferrer");
    expect(screen.getByRole("group", { name: "Log This Payment" })).toBeTruthy();
    expect(screen.getByLabelText("Note / Merchant name")).toHaveValue("Swiggy Order");
    expect(screen.getByRole("combobox", { name: "Merchant expense category" })).toHaveValue("food");
    expect(paid).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(paid).not.toHaveBeenCalled();
  });
  it("requires the amount and logs exactly once with the chosen channel", () => {
    const paid = vi.fn();
    render(
      <MerchantQuickLaunch
        merchant={MERCHANTS[0]!}
        initialAmount=""
        initialChannel="GPay"
        onPaid={paid}
        onCancel={vi.fn()}
      />,
    );
    const mark = screen.getByRole("button", { name: "Mark as Paid (Log to Ledger)" });
    fireEvent.click(mark);
    expect(paid).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Amount actually paid (₹)"), {
      target: { value: "750" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Merchant payment channel" }), {
      target: { value: "PhonePe" },
    });
    fireEvent.click(mark);
    fireEvent.click(mark);
    expect(paid).toHaveBeenCalledTimes(1);
    expect(paid.mock.calls[0]?.[0]).toMatchObject({
      amount: 750,
      category: "food",
      channel: "PhonePe",
      note: "Swiggy Order",
    });
  });
});
