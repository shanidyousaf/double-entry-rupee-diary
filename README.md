# Zbook

Build a clean, modern Personal Finance & Double-Entry Accounting Web App (Mobile-first responsive design) in English with INR (₹) currency. 

Core Concept:

An app that tracks personal finances using true Double-Entry Accounting (Daily Ledger, Monthly P&L, Balance Sheet) while allowing users to tag payment channels (GPay, PhonePe, CRED, Bank, Cash) and easily manage Loans Given (Receivables), Loans Taken (Payables), and Credit Card bills.

1. CHART OF ACCOUNTS (Pre-seeded):

- Assets: Bank Account (Opening Balance: ₹1,00,000), Cash in Hand (Opening Balance: ₹10,000), Loan Receivable (₹0)

- Liabilities: Credit Card / CRED Payable (Opening Balance: ₹15,000), Loan Payable (₹0)

- Income: Salary / Income

- Expenses: Food, Fuel, Groceries, Bills & Utilities, Misc

*Opening Net Worth = ₹1,00,000 + ₹10,000 - ₹15,000 = ₹95,000.

2. TRANSACTION TYPES & STRICT DOUBLE-ENTRY RULES:

- Income: Debits Asset (Bank/Cash), Credits Income.

- Expense: Debits Expense category, Credits Asset (Bank/Cash).

- Loan Given (IOU): Debits Loan Receivable (Asset), Credits Asset (Bank/Cash). MUST NOT count as an Expense in P&L.

- Loan Repaid (Received Back): Debits Asset (Bank/Cash), Credits Loan Receivable (Asset). MUST NOT count as Income in P&L.

- Loan Taken (Borrowed): Debits Asset (Bank/Cash), Credits Loan Payable (Liability). MUST NOT count as Income in P&L.

- Loan Repayment (Partial/Full): Debits Loan Payable (Liability), Credits Asset (Bank/Cash). MUST NOT count as Expense in P&L.

- Credit Card / CRED Bill Settlement: Debits Credit Card Payable (Liability), Credits Bank. MUST NOT count as Expense in P&L.

- Cash Withdrawal (Transfer): Debits Cash in Hand, Credits Bank.

3. EDIT & DELETE REVERSAL LOGIC (CRITICAL):

- When a user edits a transaction, the system must mathematically reverse the original transaction's accounting impact first, then apply the updated values so totals never drift.

- When a user deletes a transaction, the system must reverse its exact impact across Assets, Liabilities, Income, and Expenses and recalculate all reports dynamically from the active ledger (single source of truth).

4. PAYMENT CHANNELS:

- Every transaction must store a `payment_channel` tag: `GPay`, `PhonePe`, `CRED`, `Bank`, or `Cash`.

- Include a "Channel Summary" widget showing total outflow per payment app.

5. REQUIRED SCREENS / TABS:

- Dashboard: Shows Net Worth, Total Assets, Total Liabilities, Monthly P&L Surplus, and a "Balance Sheet Check" badge (shows Green "Balanced" if Total Assets === Total Liabilities + Opening Net Worth + Net P&L, otherwise Red with discrepancy).

- Daily Ledger: Full transaction list with search, filter by channel/type, plus Edit and Delete buttons.

- Add Transaction Modal: Fast 5-second entry form with Type, Amount, Category/Account, Payment Channel selector, Date, and Note.

- Reports (P&L & Balance Sheet): Clean side-by-side P&L report (Income - Expense = Net Surplus) and Balance Sheet (Assets vs Liabilities + Net Worth).

- CSV Import (Mock/Basic): A button to upload a bank statement CSV and map rows to transactions.

6. BUILT-IN SELF-TEST BUTTON ("Load 12 Self-Test Cases"):

Add a button in Settings or Dashboard labeled "Load 12 Self-Test Cases" that clears transactions (keeping opening balances) and executes these exact 12 steps automatically to verify the engine:

1. Income: ₹60,000 to Bank

2. Expense: ₹500 Food via GPay (from Bank)

3. Expense: ₹1,200 Fuel via PhonePe (from Bank)

4. Loan Given: ₹10,000 via GPay (from Bank to Loan Receivable)

5. Loan Repaid (Received): ₹4,000 to Bank (from Loan Receivable)

6. Credit Card / CRED Bill: ₹15,000 paid via CRED (from Bank)

7. Cash Withdrawal: ₹5,000 from Bank to Cash in Hand

8. Expense: ₹800 Groceries via Cash

9. Loan Taken: ₹20,000 into Bank (Loan Payable)

10. Partial Loan Repayment: ₹7,000 paid via PhonePe (from Bank to Loan Payable)

11. Edit Case: Modify transaction #2 (Food ₹500) to ₹800

12. Delete Case: Delete transaction #8 (Groceries ₹800 cash)

EXPECTED FINAL TOTALS AFTER STEP 12 (Must match exactly):

- Total Income: ₹60,000

- Total Expense: ₹2,000

- Net P&L Surplus: ₹58,000

- Bank Balance: ₹1,45,000

- Cash in Hand: ₹15,000

- Loan Receivable: ₹6,000

- Total Assets: ₹1,66,000

- Credit Card Payable: ₹0

- Loan Payable: ₹13,000

- Total Liabilities: ₹13,000

- Closing Net Worth: ₹1,53,000 (Opening ₹95,000 + Net P&L ₹58,000)

- Balance Sheet Check: ₹1,66,000 === ₹13,000 + ₹1,53,000 (Balanced)

Use React, TypeScript, Tailwind CSS, and Lucide icons. Persist data in localStorage for instant self-testing without requiring external login setup initially.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://double-entry-rupee-diary.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/d65a3041-a13e-45af-b991-0d3fa4bcab00).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
