// Double-entry engine. Every figure in the app is derived from the transaction
// list plus the opening balances below; nothing is stored as a running total.

export const CHANNELS = ["GPay", "PhonePe", "CRED", "Other UPI", "Bank", "Cash"] as const;
export type Channel = (typeof CHANNELS)[number];

export const TX_TYPES = [
  "expense",
  "income",
  "loan_given",
  "loan_received",
  "loan_taken",
  "loan_repayment",
  "cc_settlement",
  "cash_withdrawal",
  "internal_transfer",
] as const;
export type TxType = (typeof TX_TYPES)[number];

export type AccountKind = "asset" | "liability" | "income" | "expense";
export type BankAccountId = "bank" | `bank:${string}`;
export type CashAccountId = BankAccountId | "cash";
export type ExpenseCategoryId = "food" | "fuel" | "groceries" | "bills" | "misc";
export const INCOME_SOURCES = [
  "Salary",
  "Wages",
  "Business Profit",
  "Freelance / Consulting",
  "Other Income",
] as const;
export type IncomeAccountId = "income" | `income:${string}`;
export type AccountId =
  | CashAccountId
  | "loan_receivable"
  | "cc_payable"
  | "loan_payable"
  | IncomeAccountId
  | ExpenseCategoryId;

export interface BankAccount {
  id: BankAccountId;
  name: string;
  bankName?: string;
  last4?: string;
  opening: number;
  archived?: boolean;
}

export const DEFAULT_BANK_ACCOUNTS: readonly BankAccount[] = [
  { id: "bank", name: "Primary Bank Account", opening: 100000 },
];

export interface Account {
  id: AccountId;
  name: string;
  kind: AccountKind;
  opening: number;
}

export const ACCOUNTS: readonly Account[] = [
  { id: "bank", name: "Primary Bank Account", kind: "asset", opening: 100000 },
  { id: "cash", name: "Cash in Hand", kind: "asset", opening: 10000 },
  { id: "loan_receivable", name: "Loan Receivable", kind: "asset", opening: 0 },
  { id: "cc_payable", name: "Credit Card / CRED Payable", kind: "liability", opening: 15000 },
  { id: "loan_payable", name: "Loan Payable", kind: "liability", opening: 0 },
  ...INCOME_SOURCES.map((name): Account => ({
    id: incomeAccountId(name),
    name,
    kind: "income",
    opening: 0,
  })),
  { id: "food", name: "Food", kind: "expense", opening: 0 },
  { id: "fuel", name: "Fuel", kind: "expense", opening: 0 },
  { id: "groceries", name: "Groceries", kind: "expense", opening: 0 },
  { id: "bills", name: "Bills & Utilities", kind: "expense", opening: 0 },
  { id: "misc", name: "Misc", kind: "expense", opening: 0 },
];

export const ACCOUNT_BY_ID = Object.fromEntries(ACCOUNTS.map((a) => [a.id, a])) as Record<
  AccountId,
  Account
>;

export const OPENING_ACCOUNTS = [
  "bank",
  "cash",
  "loan_receivable",
  "cc_payable",
  "loan_payable",
] as const;
export type OpeningAccountId = (typeof OPENING_ACCOUNTS)[number];
export interface OpeningBalances {
  balances: Record<OpeningAccountId, number>;
  asOf: string;
}
export const DEFAULT_OPENING: OpeningBalances = {
  balances: { bank: 100000, cash: 10000, loan_receivable: 0, cc_payable: 15000, loan_payable: 0 },
  asOf: "",
};
export const ZERO_OPENING: OpeningBalances = {
  balances: { bank: 0, cash: 0, loan_receivable: 0, cc_payable: 0, loan_payable: 0 },
  asOf: "",
};

export function validateOpening(input: OpeningBalances): OpeningBalances {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.asOf) ||
    new Date(`${input.asOf}T00:00:00Z`).toISOString().slice(0, 10) !== input.asOf
  )
    throw new Error("Choose a valid as-of date.");
  const balances = {} as Record<OpeningAccountId, number>;
  for (const id of OPENING_ACCOUNTS) {
    const amount = input.balances[id];
    if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(Math.round(amount * 100)))
      throw new Error("Opening balances must be non-negative amounts.");
    balances[id] = Math.round(amount * 100) / 100;
  }
  return { balances, asOf: input.asOf };
}

export function isBankAccountId(id: string): id is BankAccountId {
  return id === "bank" || id.startsWith("bank:");
}

export function isCashAccountId(id: string): id is CashAccountId {
  return id === "cash" || isBankAccountId(id);
}

export function makeBankAccountId(label: string, existingIds: readonly string[] = []): BankAccountId {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = `bank:${slug || "account"}` as BankAccountId;
  if (!existingIds.includes(base)) return base;
  let i = 2;
  while (existingIds.includes(`${base}-${i}`)) i += 1;
  return `${base}-${i}` as BankAccountId;
}

export function normalizeBankAccounts(
  banks: readonly BankAccount[] = [],
  legacyBankOpening = 100000,
): BankAccount[] {
  const list = banks.length > 0 ? banks : [...DEFAULT_BANK_ACCOUNTS];
  const hasPrimary = list.some((b) => b.id === "bank");
  const normalized = list.map((b) => ({
    ...b,
    name: b.name.trim() || "Bank Account",
    opening: Number.isFinite(b.opening) ? Math.round(b.opening * 100) / 100 : 0,
  }));
  if (hasPrimary) {
    return normalized.map((b) =>
      b.id === "bank" && banks.length === 0 ? { ...b, opening: legacyBankOpening } : b,
    );
  }
  return [{ id: "bank", name: "Primary Bank Account", opening: legacyBankOpening }, ...normalized];
}

/** Only tagged or explicitly labelled demo rows are removed, never keyword guesses. */
export function isSampleTransaction(tx: Transaction): boolean {
  return (
    tx.origin === "self-test" ||
    tx.origin === "sample" ||
    (/^selftest-\d+$/.test(tx.id) && /^Self-test \d+:/.test(tx.note))
  );
}

export function removeSampleTransactions(txs: readonly Transaction[]): Transaction[] {
  return txs.filter((tx) => !isSampleTransaction(tx));
}

/** Keep the legacy income ID for Salary so old entries retain their meaning. */
export function incomeAccountId(source: string): IncomeAccountId {
  return source === "Salary" ? "income" : `income:${source}`;
}

export function getAccount(id: AccountId, banks: readonly BankAccount[] = []): Account {
  if (id.startsWith("income:")) return { id, name: id.slice(7), kind: "income", opening: 0 };
  if (isBankAccountId(id)) {
    const found = banks.find((b) => b.id === id);
    if (found) {
      return {
        id: found.id,
        name: found.last4 ? `${found.name} ••${found.last4}` : found.name,
        kind: "asset",
        opening: found.opening,
      };
    }
    if (id === "bank") return ACCOUNT_BY_ID.bank;
    return { id, name: id.slice(5) || "Bank Account", kind: "asset", opening: 0 };
  }
  const account = ACCOUNT_BY_ID[id];
  if (!account) throw new Error("Unknown account");
  return account;
}

export function incomeSources(
  custom: readonly string[] = [],
  transactions: readonly Transaction[] = [],
): string[] {
  return [
    ...new Set([
      ...INCOME_SOURCES,
      ...custom,
      ...transactions.filter((t) => t.type === "income").map((t) => t.incomeSource ?? "Salary"),
    ]),
  ];
}

export function addIncomeSource(sources: readonly string[], raw: string): string[] {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name || name.length > 80)
    throw new Error("Enter an income source name between 1 and 80 characters.");
  if ([...INCOME_SOURCES, ...sources].some((s) => s.toLowerCase() === name.toLowerCase()))
    throw new Error("That income source already exists.");
  return [...sources, name];
}

export function chartOfAccounts(
  custom: readonly string[] = [],
  transactions: readonly Transaction[] = [],
  opening: OpeningBalances = DEFAULT_OPENING,
  banks: readonly BankAccount[] = [],
): Account[] {
  const normalizedBanks = normalizeBankAccounts(banks, opening.balances.bank);
  const bankAccountsAsAccounts: Account[] = normalizedBanks.map((b) => ({
    id: b.id,
    name: b.last4 ? `${b.name} ••${b.last4}` : b.name,
    kind: "asset",
    opening: b.opening,
  }));

  const baseNonIncome = ACCOUNTS.filter((a) => a.kind !== "income" && !isBankAccountId(a.id)).map(
    (a) => ({
      ...a,
      opening: OPENING_ACCOUNTS.includes(a.id as OpeningAccountId)
        ? opening.balances[a.id as OpeningAccountId]
        : 0,
    }),
  );

  return [
    ...bankAccountsAsAccounts,
    ...baseNonIncome,
    ...incomeSources(custom, transactions).map((name) => getAccount(incomeAccountId(name))),
  ];
}

export const EXPENSE_CATEGORIES: readonly ExpenseCategoryId[] = [
  "food",
  "fuel",
  "groceries",
  "bills",
  "misc",
];
export const CASH_ACCOUNTS: readonly CashAccountId[] = ["bank", "cash"];

export type Direction = "in" | "out" | "transfer";

export const TYPE_META: Record<
  TxType,
  { label: string; direction: Direction; fixedBank: boolean }
> = {
  expense: { label: "Expense", direction: "out", fixedBank: false },
  income: { label: "Income", direction: "in", fixedBank: false },
  loan_given: { label: "Loan Given", direction: "out", fixedBank: false },
  loan_received: { label: "Loan Repaid to Me", direction: "in", fixedBank: false },
  loan_taken: { label: "Loan Taken", direction: "in", fixedBank: false },
  loan_repayment: { label: "Loan Repayment", direction: "out", fixedBank: false },
  cc_settlement: { label: "Card / CRED Bill", direction: "out", fixedBank: true },
  cash_withdrawal: { label: "Cash Withdrawal", direction: "transfer", fixedBank: true },
  internal_transfer: { label: "Internal Transfer", direction: "transfer", fixedBank: false },
};

export interface Transaction {
  id: string;
  type: TxType;
  /** Rupees, always positive. */
  amount: number;
  /** yyyy-mm-dd */
  date: string;
  channel: Channel;
  /** The Bank/Cash side of the entry (source account for transfers/withdrawals). */
  account: CashAccountId;
  /** Destination cash/bank account for internal_transfer (or optional for cash_withdrawal). */
  transferToAccount?: CashAccountId;
  /** Only set for expenses. */
  category: ExpenseCategoryId | null;
  /** Missing on legacy entries; defaults to Salary. Only used for Income. */
  incomeSource?: string;
  /** Provenance for safe removal of demo rows; absent on real entries. */
  origin?: "self-test" | "sample";
  note: string;
  createdAt: number;
}

export type TxInput = Omit<Transaction, "id" | "createdAt">;

export interface Posting {
  debit: AccountId;
  credit: AccountId;
}

/** Guard against self-transfers and accidental P&L pollution on internal transfers. */
export function assertValidInternalTransfer(
  fromAccount: CashAccountId,
  toAccount: CashAccountId | undefined,
): CashAccountId {
  if (!toAccount) {
    throw new Error("Choose a destination bank or cash account for internal transfer.");
  }
  if (!isCashAccountId(fromAccount) || !isCashAccountId(toAccount)) {
    throw new Error("Internal transfers can only move between Bank and Cash accounts.");
  }
  if (fromAccount === toAccount) {
    throw new Error("Source and destination accounts must be different.");
  }
  return toAccount;
}

/** The one debit and one credit each transaction type produces. */
export function getPosting(
  tx: Pick<Transaction, "type" | "account" | "transferToAccount" | "category" | "incomeSource">,
): Posting {
  switch (tx.type) {
    case "income":
      return { debit: tx.account, credit: incomeAccountId(tx.incomeSource ?? "Salary") };
    case "expense":
      return { debit: tx.category ?? "misc", credit: tx.account };
    case "loan_given":
      return { debit: "loan_receivable", credit: tx.account };
    case "loan_received":
      return { debit: tx.account, credit: "loan_receivable" };
    case "loan_taken":
      return { debit: tx.account, credit: "loan_payable" };
    case "loan_repayment":
      return { debit: "loan_payable", credit: tx.account };
    case "cc_settlement":
      return { debit: "cc_payable", credit: isBankAccountId(tx.account) ? tx.account : "bank" };
    case "cash_withdrawal":
      return {
        debit: tx.transferToAccount ?? "cash",
        credit: isBankAccountId(tx.account) ? tx.account : "bank",
      };
    case "internal_transfer": {
      const toAccount = assertValidInternalTransfer(tx.account, tx.transferToAccount);
      return { debit: toAccount, credit: tx.account };
    }
  }
}

const toPaise = (rupees: number) => Math.round(rupees * 100);
const toRupees = (paise: number) => paise / 100;
const isDebitNormal = (kind: AccountKind) => kind === "asset" || kind === "expense";

export function normalizeInput(input: TxInput): TxInput {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  const meta = TYPE_META[input.type];
  const account: CashAccountId = meta.fixedBank
    ? isBankAccountId(input.account)
      ? input.account
      : "bank"
    : input.account;

  let transferToAccount: CashAccountId | undefined;
  if (input.type === "internal_transfer") {
    transferToAccount = assertValidInternalTransfer(account, input.transferToAccount);
  } else if (input.type === "cash_withdrawal") {
    transferToAccount = input.transferToAccount ?? "cash";
  }

  return {
    type: input.type,
    amount: toRupees(toPaise(input.amount)),
    date: input.date,
    channel: input.channel,
    account,
    ...(transferToAccount ? { transferToAccount } : {}),
    category: input.type === "expense" ? (input.category ?? "misc") : null,
    ...(input.type === "income" ? { incomeSource: input.incomeSource?.trim() || "Salary" } : {}),
    note: input.note.trim(),
    ...(input.origin ? { origin: input.origin } : {}),
  };
}

export function addTransaction(
  list: readonly Transaction[],
  input: TxInput,
  id: string,
  createdAt: number,
): Transaction[] {
  return [...list, { ...normalizeInput(input), id, createdAt }];
}

/** Removes a transaction; its debit and credit disappear from every total. */
export function deleteTransaction(list: readonly Transaction[], id: string): Transaction[] {
  return list.filter((t) => t.id !== id);
}

/** Reverses the original entry in full, then posts the updated one in its place. */
export function editTransaction(
  list: readonly Transaction[],
  id: string,
  input: TxInput,
): Transaction[] {
  const index = list.findIndex((t) => t.id === id);
  const original = list[index];
  if (!original) return [...list];
  const reversed = deleteTransaction(list, id);
  const updated: Transaction = {
    ...normalizeInput(input),
    ...(original.origin ? { origin: original.origin } : {}),
    id,
    createdAt: original.createdAt,
  };
  return [...reversed.slice(0, index), updated, ...reversed.slice(index)];
}

function balancesInPaise(
  txs: readonly Transaction[],
  withOpening: boolean,
  opening: OpeningBalances = DEFAULT_OPENING,
  banks: readonly BankAccount[] = [],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of chartOfAccounts([], [], opening, banks)) {
    out[a.id] = withOpening ? toPaise(a.opening) : 0;
  }
  for (const tx of txs) {
    const { debit, credit } = getPosting(tx);
    const amt = toPaise(tx.amount);
    const debitKind = getAccount(debit, banks).kind;
    const creditKind = getAccount(credit, banks).kind;
    out[debit] = (out[debit] ?? 0) + (isDebitNormal(debitKind) ? amt : -amt);
    out[credit] = (out[credit] ?? 0) + (isDebitNormal(creditKind) ? -amt : amt);
  }
  return out;
}

const sumKind = (b: Record<string, number>, kind: AccountKind, banks: readonly BankAccount[]) =>
  Object.keys(b)
    .filter((id) => getAccount(id as AccountId, banks).kind === kind)
    .reduce((s, id) => s + (b[id] ?? 0), 0);

const mapToRupees = (b: Record<string, number>) => {
  const out: Record<string, number> = {};
  for (const id of Object.keys(b)) out[id] = toRupees(b[id] ?? 0);
  return out;
};

export interface Summary {
  balances: Record<string, number>;
  bankBalances: Record<BankAccountId, number>;
  totalAssets: number;
  totalLiabilities: number;
  totalIncome: number;
  totalExpense: number;
  netPL: number;
  openingNetWorth: number;
  closingNetWorth: number;
  /** Total Assets − (Total Liabilities + Opening Net Worth + Net P&L). */
  discrepancy: number;
  balanced: boolean;
}

export function openingNetWorth(
  config: OpeningBalances = DEFAULT_OPENING,
  banks: readonly BankAccount[] = [],
): number {
  const opening = balancesInPaise([], true, config, banks);
  return toRupees(sumKind(opening, "asset", banks) - sumKind(opening, "liability", banks));
}

/** Derived opening journal, kept separate from operating transactions and P&L. */
export function openingJournal(
  config: OpeningBalances,
  banks: readonly BankAccount[] = [],
): { name: string; debit: number; credit: number }[] {
  const normalizedBanks = normalizeBankAccounts(banks, config.balances.bank);
  const bankLines = normalizedBanks.map((b) => ({
    name: b.last4 ? `${b.name} ••${b.last4}` : b.name,
    debit: b.opening,
    credit: 0,
  }));
  const otherLines = OPENING_ACCOUNTS.filter((id) => id !== "bank").map((id) => ({
    name: getAccount(id, normalizedBanks).name,
    debit: getAccount(id, normalizedBanks).kind === "asset" ? config.balances[id] : 0,
    credit: getAccount(id, normalizedBanks).kind === "liability" ? config.balances[id] : 0,
  }));
  const equity = openingNetWorth(config, normalizedBanks);
  return [
    ...bankLines,
    ...otherLines,
    {
      name: "Opening Equity / Opening Balance Adjustment",
      debit: equity < 0 ? -equity : 0,
      credit: equity > 0 ? equity : 0,
    },
  ];
}

export function summarize(
  txs: readonly Transaction[],
  opening: OpeningBalances = DEFAULT_OPENING,
  banks: readonly BankAccount[] = [],
): Summary {
  const normalizedBanks = normalizeBankAccounts(banks, opening.balances.bank);
  const b = balancesInPaise(txs, true, opening, normalizedBanks);
  const assets = sumKind(b, "asset", normalizedBanks);
  const liabilities = sumKind(b, "liability", normalizedBanks);
  const income = sumKind(b, "income", normalizedBanks);
  const expense = sumKind(b, "expense", normalizedBanks);
  const net = income - expense;
  const openingNW = toPaise(openingNetWorth(opening, normalizedBanks));
  const discrepancy = assets - (liabilities + openingNW + net);

  const bankBalances = {} as Record<BankAccountId, number>;
  for (const bank of normalizedBanks) {
    bankBalances[bank.id] = toRupees(b[bank.id] ?? 0);
  }

  return {
    balances: mapToRupees(b),
    bankBalances,
    totalAssets: toRupees(assets),
    totalLiabilities: toRupees(liabilities),
    totalIncome: toRupees(income),
    totalExpense: toRupees(expense),
    netPL: toRupees(net),
    openingNetWorth: toRupees(openingNW),
    closingNetWorth: toRupees(openingNW + net),
    discrepancy: toRupees(discrepancy),
    balanced: discrepancy === 0,
  };
}

export interface ProfitAndLoss {
  income: number;
  expense: number;
  net: number;
  byAccount: Record<string, number>;
}

/** P&L for one month ("yyyy-mm"), or for all time when month is null. */
export function profitAndLoss(
  txs: readonly Transaction[],
  month: string | null,
  banks: readonly BankAccount[] = [],
): ProfitAndLoss {
  const scoped = month ? txs.filter((t) => t.date.startsWith(month)) : txs;
  const b = balancesInPaise(scoped, false, DEFAULT_OPENING, banks);
  const income = sumKind(b, "income", banks);
  const expense = sumKind(b, "expense", banks);
  return {
    income: toRupees(income),
    expense: toRupees(expense),
    net: toRupees(income - expense),
    byAccount: mapToRupees(b),
  };
}

/** Money that left Bank/Cash, per payment channel. Transfers are not outflow. */
export function channelOutflow(txs: readonly Transaction[]): Record<Channel, number> {
  const paise = {} as Record<Channel, number>;
  for (const c of CHANNELS) paise[c] = 0;
  for (const tx of txs) {
    if (TYPE_META[tx.type].direction === "out") paise[tx.channel] += toPaise(tx.amount);
  }
  const out = {} as Record<Channel, number>;
  for (const c of CHANNELS) out[c] = toRupees(paise[c]);
  return out;
}

export function sortNewestFirst(txs: readonly Transaction[]): Transaction[] {
  return [...txs].sort((a, b) =>
    a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1,
  );
}