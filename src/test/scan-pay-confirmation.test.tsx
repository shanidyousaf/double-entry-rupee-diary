import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScanPayDialog } from "@/components/finance/ScanPayDialog";
import { upiLaunchLink, shouldAutoLaunchUpi, SAMPLE_QR } from "@/lib/upi";
afterEach(cleanup);
describe("Payment confirmation", () => {
  it.each([
    ["GPay", "com.google.android.apps.nbu.paisa.user"],
    ["PhonePe", "com.phonepe.app"],
    ["CRED", "com.dreamplug.androidapp"],
  ] as const)("targets %s on Android", (app, pkg) => {
    expect(upiLaunchLink(SAMPLE_QR, app, "Android")).toBe(
      `intent://pay?pa=metrofuel@okaxis&pn=Metro%20Fuel%20Station&am=500.00&cu=INR#Intent;scheme=upi;package=${pkg};end`,
    );
  });
  it("keeps generic UPI and avoids automatic desktop launch", () => {
    expect(upiLaunchLink(SAMPLE_QR, "Other UPI", "Android")).toBe(SAMPLE_QR);
    expect(upiLaunchLink(SAMPLE_QR, "PhonePe", "iPhone")).toBe(SAMPLE_QR);
    expect(shouldAutoLaunchUpi("Windows NT")).toBe(false);
    expect(shouldAutoLaunchUpi("Android")).toBe(true);
    expect(shouldAutoLaunchUpi("iPhone")).toBe(true);
  });
  it("shows confirmation immediately and logs the chosen channel once on repeated clicks", () => {
    const onPaid = vi.fn();
    render(<ScanPayDialog open onOpenChange={() => undefined} onPaid={onPaid} />);
    fireEvent.click(screen.getByRole("button", { name: "Simulate QR Scan" }));
    fireEvent.click(screen.getByRole("button", { name: /^PhonePe$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Proceed to Pay" }));
    expect(screen.getByRole("group", { name: "Confirm Payment Status" })).toBeTruthy();
    expect(onPaid).not.toHaveBeenCalled();
    const paid = screen.getByRole("button", { name: "Mark as Paid (Log to Ledger)" });
    fireEvent.click(paid);
    fireEvent.click(paid);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onPaid.mock.calls[0]?.[0]).toMatchObject({
      amount: 500,
      channel: "PhonePe",
      type: "expense",
      category: "fuel",
      account: "bank",
    });
  });
  it("reminds the user to confirm only after the UPI app completed the payment", () => {
    const onPaid = vi.fn();
    render(<ScanPayDialog open onOpenChange={() => undefined} onPaid={onPaid} />);
    fireEvent.click(screen.getByRole("button", { name: "Simulate QR Scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Proceed to Pay" }));
    const card = screen.getByRole("group", { name: "Confirm Payment Status" });
    expect(card.textContent).toContain("only if your UPI app actually completed the payment");
    expect(card.textContent).toContain("not bank-verified payment status");
    expect(card.textContent).toContain("tap Cancel instead");
    expect(onPaid).not.toHaveBeenCalled();
  });

  it("cancel posts nothing and allows a fresh confirmation", () => {
    const onPaid = vi.fn();
    render(<ScanPayDialog open onOpenChange={() => undefined} onPaid={onPaid} />);
    fireEvent.click(screen.getByRole("button", { name: "Simulate QR Scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Proceed to Pay" }));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(onPaid).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Proceed to Pay" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as Paid (Log to Ledger)" }));
    expect(onPaid).toHaveBeenCalledTimes(1);
  });
});
