import { normalizeInput, type Channel, type ExpenseCategoryId, type TxInput } from "./ledger";

export interface Merchant {
  name: string;
  group: "Food Delivery" | "Groceries / Quick Commerce" | "Shopping";
  category: ExpenseCategoryId;
  url: string;
}

export const MERCHANTS: readonly Merchant[] = [
  { name: "Swiggy", group: "Food Delivery", category: "food", url: "https://www.swiggy.com/" },
  { name: "Zomato", group: "Food Delivery", category: "food", url: "https://www.zomato.com/" },
  { name: "Ownly", group: "Food Delivery", category: "food", url: "https://ownly.food/" },
  {
    name: "Zepto",
    group: "Groceries / Quick Commerce",
    category: "groceries",
    url: "https://www.zepto.com/",
  },
  {
    name: "Blinkit",
    group: "Groceries / Quick Commerce",
    category: "groceries",
    url: "https://blinkit.com/",
  },
  {
    name: "Instamart",
    group: "Groceries / Quick Commerce",
    category: "groceries",
    url: "https://www.swiggy.com/instamart",
  },
  { name: "Amazon", group: "Shopping", category: "misc", url: "https://www.amazon.in/" },
  { name: "Flipkart", group: "Shopping", category: "misc", url: "https://www.flipkart.com/" },
];

export function merchantPayment(
  merchant: Merchant,
  amount: number,
  channel: Channel,
  category: ExpenseCategoryId,
  note: string,
  date: string,
): TxInput {
  if (amount < 0.01) throw new Error("Enter the amount actually paid (at least ₹0.01).");
  return normalizeInput({
    type: "expense",
    amount,
    channel,
    category,
    account: channel === "Cash" ? "cash" : "bank",
    note: note.trim() || `${merchant.name} Order`,
    date,
  });
}
