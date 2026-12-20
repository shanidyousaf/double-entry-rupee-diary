import { describe, expect, it } from "vitest";
import { addTransaction, channelOutflow, summarize } from "@/lib/ledger";
import { SAMPLE_QR, buildUpiUri, parseUpiQr } from "@/lib/upi";

describe("Scan & Pay", () => {
  it("builds a upi://pay link with pa, pn, am and cu=INR", () => {
    expect(
      buildUpiUri({ upiId: "metrofuel@okaxis", payeeName: "Metro Fuel Station", amount: 500 }),
    ).toBe("upi://pay?pa=metrofuel@okaxis&pn=Metro%20Fuel%20Station&am=500.00&cu=INR");
  });

  it("keeps the payment link to exactly pa, pn, am and cu=INR", () => {
    const uri = buildUpiUri({
      upiId: "rahul.store@okhdfcbank",
      payeeName: "Amit & Sons",
      amount: 1250.5,
    });
    expect(uri).toBe("upi://pay?pa=rahul.store@okhdfcbank&pn=Amit%20%26%20Sons&am=1250.50&cu=INR");
    const query = new URLSearchParams(uri.slice("upi://pay?".length));
    expect([...query.keys()].sort()).toEqual(["am", "cu", "pa", "pn"]);
    expect(query.get("cu")).toBe("INR");
    expect(query.get("pn")).toBe("Amit & Sons");
    expect(query.get("am")).toBe("1250.50");
  });

  it("rejects a bad UPI ID or a zero amount", () => {
    expect(() => buildUpiUri({ upiId: "not-a-upi-id", payeeName: "X", amount: 10 })).toThrow();
    expect(() => buildUpiUri({ upiId: "a.b@okaxis", payeeName: "X", amount: 0 })).toThrow();
  });

  it("reads the sample merchant QR", () => {
    expect(parseUpiQr(SAMPLE_QR)).toEqual({
      upiId: "metrofuel@okaxis",
      payeeName: "Metro Fuel Station",
      amount: 500,
    });
    expect(parseUpiQr("https://example.com")).toBeNull();
  });

  it("a paid scan posts Dr category / Cr Bank and counts under its payment app", () => {
    const list = addTransaction(
      [],
      {
        type: "expense",
        amount: 500,
        date: "2026-12-17",
        channel: "Other UPI",
        account: "bank",
        category: "fuel",
        note: "",
      },
      "p1",
      0,
    );
    const s = summarize(list);
    expect(s.balances["bank"]).toBe(99500);
    expect(s.balances["fuel"]).toBe(500);
    expect(s.closingNetWorth).toBe(94500);
    expect(s.balanced).toBe(true);
    expect(channelOutflow(list)["Other UPI"]).toBe(500);
  });
});
