# Zbook database contract

Apply `migrations/20261220000000_zbook_core.sql`, then (on a throw-away DB only) run
`tests/zbook_core.test.sql`. 

## Rules
- Money = integer **paise** (₹1 = 100). Never send floats.
- Clients **read** tables (RLS: members only) and **write only through the RPCs** below.
- Journal lines are immutable. Edit = void + re-post. Delete = void. Voided entries are ignored by every balance.
- Opening balances are a real entry against *Opening Equity*, so day-1 P&L is 0 and
  `Assets = Liabilities + Equity + (Income − Expense)` is a real check (`integrity_check`).
- Accounts are addressed by `code`, identical to the app's current ids:
  `bank`, `bank:<slug>`, `cash`, `loan_receivable`, `cc_payable`, `loan_payable`,
  `income` (Salary), `income:<Name>`, `food|fuel|groceries|bills|misc`, `expense:<Name>`, `opening_equity`.

## Entry payload (same postings as `getPosting()` in `src/lib/ledger.ts`)
```json
{ "type": "expense", "date": "2026-12-05", "channel": "GPay", "note": "Swiggy",
  "client_ref": "<your transaction id, makes retries idempotent>",
  "origin": null,
  "lines": [ {"account":"food","debit_paise":50000}, {"account":"bank","credit_paise":50000} ] }
```
| type | debit | credit |
|---|---|---|
| income | cash/bank | income account |
| expense | expense account | cash/bank |
| loan_given | loan_receivable | cash/bank |
| loan_received | cash/bank | loan_receivable |
| loan_taken | cash/bank | loan_payable |
| loan_repayment | loan_payable | cash/bank |
| cc_settlement | cc_payable | bank account |
| cash_withdrawal | cash/bank (default cash) | bank account |
| internal_transfer | cash/bank | cash/bank (different) |

The database rejects any other combination (loans, card bills and transfers can never touch P&L).

## RPCs (`supabase.rpc(name, args)`)
| function | purpose |
|---|---|
| `post_entry(p_book_id, p)` → uuid | add one transaction |
| `post_entries(p_book_id, p)` → uuid[] | atomic batch (CSV import, local→cloud migration; add `created_at_ms` to keep order) |
| `edit_entry(p_entry_id, p, p_invalidate_reconciliations=false)` → uuid | void + repost |
| `void_entry(p_entry_id, p_reason, p_invalidate_reconciliations=false)` | delete |
| `set_opening_balances(p_book_id, p_as_of, p_balances)` | `{ "bank": 10000000, "cash": 1000000, "cc_payable": 1500000 }`; replaces **all** openings, so start from `get_opening_balances` |
| `get_opening_balances(p_book_id)` | `{as_of, setup_done, balances}` |
| `add_bank_account(p_book_id, p_name, p_bank_name, p_last4, p_opening_paise)` | returns `{id, code, name}` synchronously |
| `add_account(p_book_id, 'income'｜'expense', p_name)` | custom income source / category |
| `rename_account`, `set_account_archived` | housekeeping |
| `record_reconciliation(...)` | saves a finished reconciliation, posts "post" lines atomically; matching stays in `lib/reconciliation.ts` |
| `reset_book(p_book_id, 'samples'｜'transactions'｜'factory')` | owner only; hard delete |
| `book_summary(p_book_id, 'YYYY-MM')` | assets, liabilities, net worth, P&L, month P&L, `balanced` |
| `account_balances(p_book_id, p_from, p_to)` | per-account balances (balance sheet / bank balances) |
| `channel_outflow(p_book_id, 'YYYY-MM')` | Channel Summary |
| `integrity_check(p_book_id)` | independent verification rows |

## Errors worth handling in the UI
- `ZB001` — entry is part of a completed reconciliation. Show the warning, and if the user confirms call again with `p_invalidate_reconciliations = true`.
- `23514` — validation (unbalanced, wrong accounts, archived account, bad amount). `sqlerrm` is user-readable.
- `23505` duplicate name, `23P01` overlapping reconciliation period, `42501` no access.

## Reading data
`journal_entries` (+ `journal_lines`) filtered by `status = 'posted'`, ordered by `entry_date desc, created_at desc`.
`audit_log` holds before/after snapshots. Deleting a book (or the auth user) removes everything.

---

## Addendum (Step 2): entitlements, ZB002, `list_entries`

Migration `20261220000100_zbook_entitlements.sql`.

- **`entitlements`** (one row per user; read-only to the user via RLS; written only by the service role / your payment webhook). Columns: `plan` (`free`|`pro`), `pro_until`, `trial_ends_at`. A trigger on `auth.users` gives every new user a 30-day trial; existing users are back-filled.
- **`has_cloud_sync()`** → true while trial is running or Pro is active. Cloud writes at editor level need it; otherwise the RPC raises **`ZB002`** ("Cloud Sync plan inactive"). Reads, export, reset and delete are never locked, so a lapsed user always keeps access to their data (read-only).
- Creating a cloud book (`books` insert) also needs `has_cloud_sync()`.
- **Grant Pro** (SQL editor / webhook, service role only):
  `update public.entitlements set plan='pro', pro_until = now() + interval '1 year' where user_id = '<uuid>';`
- **`list_entries(p_book_id, p_ids, p_include_void, p_limit, p_offset)`** → entries with embedded `lines` jsonb (opening entry excluded; use `get_opening_balances`). Used by the app's paged loader.

Error codes the UI handles: `ZB001` (reconciled entry → confirm → retry with `p_invalidate_reconciliations=true`), `ZB002` (plan), `23514` (validation), `23505` (duplicate), `23P01` (reconciliation overlap), `42501` (no access), `28000`/`PGRST301` (sign-in).

### Account deletion (Step 4) — migration `20261221000000_zbook_account_deletion.sql`
`delete_my_account(p_confirm text)` (authenticated only). Requires `p_confirm = 'DELETE'` (`22023` otherwise), deletes the caller's
`auth.users` row; everything they own cascades (books, entries, lines, accounts, reconciliations, audit log, memberships, entitlement).
Never plan-gated, idempotent, other users' data untouched. Required for Google Play's account-deletion policy; the app calls it from
Tools ▸ Cloud Sync ▸ *Delete account & cloud data*.
