-- =============================================================================
-- Zbook core schema: executable tests.
--
-- Run against a DISPOSABLE database that already has the migration applied
-- (Supabase local: `supabase db reset` then
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/zbook_core.test.sql).
-- It creates two throw-away users, exercises every invariant and RPC, prints
-- "ALL TESTS PASSED" or stops at the first failure. Do NOT run it on production.
-- =============================================================================

create schema zt;
grant usage on schema zt to public;

create function zt.eq(a anyelement, b anyelement, msg text) returns void
language plpgsql as $$
begin
  if a is distinct from b then
    raise exception 'TEST FAIL (%): expected %, got %', msg, b, a;
  end if;
end $$;

create function zt.ok(c boolean, msg text) returns void
language plpgsql as $$
begin
  if not coalesce(c, false) then
    raise exception 'TEST FAIL (%)', msg;
  end if;
end $$;

-- Statement must fail with the given SQLSTATE.
create function zt.err(q text, expect text, msg text) returns void
language plpgsql as $$
declare s text;
begin
  begin
    execute q;
  exception when others then
    get stacked diagnostics s = returned_sqlstate;
    if s = expect then return; end if;
    raise exception 'TEST FAIL (%): expected SQLSTATE %, got % (%)', msg, expect, s, sqlerrm;
  end;
  raise exception 'TEST FAIL (%): expected SQLSTATE %, but it succeeded', msg, expect;
end $$;

create function zt.login(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  execute 'set local role authenticated';
end $$;
create function zt.logout() returns void language plpgsql as $$
begin
  execute 'reset role';
end $$;

create function zt.p(t text, d text, ch text, ref text, dr text, cr text, amt bigint,
                     extra jsonb default '{}') returns jsonb
language sql immutable as $$
  select jsonb_build_object('type', t, 'date', d, 'channel', ch, 'client_ref', ref, 'note', 'test ' || t,
    'lines', jsonb_build_array(
      jsonb_build_object('account', dr, 'debit_paise', amt),
      jsonb_build_object('account', cr, 'credit_paise', amt))) || extra
$$;

-- Raw, privileged attempts to break the invariant (as the table owner).
create function zt.raw_one_line(b uuid) returns void language plpgsql as $$
declare e uuid; a uuid;
begin
  select id into a from public.accounts where book_id = b and code = 'food';
  insert into public.journal_entries (book_id, entry_type, entry_date, amount_paise)
    values (b, 'expense', '2026-12-01', 100) returning id into e;
  insert into public.journal_lines (entry_id, book_id, account_id, debit_paise) values (e, b, a, 100);
  set constraints all immediate;
end $$;
create function zt.raw_unbalanced(b uuid) returns void language plpgsql as $$
declare e uuid; a uuid; c uuid;
begin
  select id into a from public.accounts where book_id = b and code = 'food';
  select id into c from public.accounts where book_id = b and code = 'bank';
  insert into public.journal_entries (book_id, entry_type, entry_date, amount_paise)
    values (b, 'expense', '2026-12-01', 100) returning id into e;
  insert into public.journal_lines (entry_id, book_id, account_id, debit_paise) values (e, b, a, 100);
  insert into public.journal_lines (entry_id, book_id, account_id, credit_paise) values (e, b, c, 90);
  set constraints all immediate;
end $$;
create function zt.raw_wrong_shape(b uuid) returns void language plpgsql as $$
declare e uuid; a uuid; c uuid;
begin
  select id into a from public.accounts where book_id = b and code = 'loan_receivable';
  select id into c from public.accounts where book_id = b and code = 'income';
  insert into public.journal_entries (book_id, entry_type, entry_date, amount_paise)
    values (b, 'loan_given', '2026-12-01', 100) returning id into e;
  insert into public.journal_lines (entry_id, book_id, account_id, debit_paise) values (e, b, a, 100);
  insert into public.journal_lines (entry_id, book_id, account_id, credit_paise) values (e, b, c, 100);
  set constraints all immediate;
end $$;

-- Committed fixture for the "cannot add lines to an old entry" check, which only
-- makes sense across transactions (lines may only be added while an entry is created).
create table zt.state (k text primary key, v text);
do $pre$
declare uc uuid := gen_random_uuid(); b uuid; e uuid;
begin
  insert into auth.users (id, email) values (uc, 'c@test');
  perform zt.login(uc);
  insert into public.books (name) values ('Fixture') returning id into b;
  perform public.set_opening_balances(b, date '2026-01-01', '{"bank":1000}');
  e := public.post_entry(b, zt.p('expense', '2026-12-02', 'Bank', 'old-1', 'food', 'bank', 100));
  perform zt.logout();
  insert into zt.state values ('user', uc::text), ('book', b::text), ('entry', e::text);
end $pre$;

do $test$
declare
  ua uuid := gen_random_uuid();
  ub uuid := gen_random_uuid();
  bk uuid;
  bk_b uuid;
  s record;
  n bigint;
  e1 uuid; e2 uuid; e3 uuid; e4 uuid; e5 uuid; e6 uuid; e7 uuid; e8 uuid; e9 uuid; e_new uuid;
  rec1 uuid; rec2 uuid;
  v jsonb;
  v2 jsonb;
  hdfc text;
  acc_id uuid;
  nw_before bigint;
  pl_before bigint;
  items jsonb;
begin
  insert into auth.users (id, email) values (ua, 'a@test'), (ub, 'b@test');

  -- ------------------------------------------------------------------ setup
  perform zt.login(ua);
  insert into public.books (name) values ('Shanid personal') returning id into bk;
  perform zt.logout();
  perform zt.eq((select count(*) from public.accounts where book_id = bk), 16::bigint, 'seeded chart of accounts');
  perform zt.eq((select role from public.book_members where book_id = bk and user_id = ua), 'owner', 'owner membership');

  -- --------------------------------------------------------- opening balances
  perform zt.login(ua);
  perform public.set_opening_balances(bk, date '2026-01-01',
    '{"bank":10000000,"cash":1000000,"cc_payable":1500000}'::jsonb);
  select * into s from public.book_summary(bk);
  perform zt.logout();
  perform zt.eq(s.total_assets_paise, 11000000::bigint, 'opening assets');
  perform zt.eq(s.total_liabilities_paise, 1500000::bigint, 'opening liabilities');
  perform zt.eq(s.net_worth_paise, 9500000::bigint, 'opening net worth');
  perform zt.eq(s.net_pl_paise, 0::bigint, 'day-1 P&L is zero');
  perform zt.ok(s.balanced, 'day-1 balanced');

  -- --------------------------------------------------------------- postings
  perform zt.login(ua);
  e1 := public.post_entry(bk, zt.p('income',        '2026-12-02', 'Bank',   'tx-1', 'bank',            'income',          6000000));
  e2 := public.post_entry(bk, zt.p('expense',       '2026-12-03', 'GPay',   'tx-2', 'food',            'bank',              50000));
  e3 := public.post_entry(bk, zt.p('loan_given',    '2026-12-04', 'PhonePe','tx-3', 'loan_receivable', 'bank',            1000000));
  e4 := public.post_entry(bk, zt.p('loan_received', '2026-12-05', 'Bank',   'tx-4', 'bank',            'loan_receivable',  400000));
  e5 := public.post_entry(bk, zt.p('loan_taken',    '2026-12-06', 'Cash',   'tx-5', 'cash',            'loan_payable',    2000000));
  e6 := public.post_entry(bk, zt.p('loan_repayment','2026-12-07', 'Cash',   'tx-6', 'loan_payable',    'cash',             500000));
  e7 := public.post_entry(bk, zt.p('cc_settlement', '2026-12-08', 'CRED',   'tx-7', 'cc_payable',      'bank',             500000));
  e8 := public.post_entry(bk, zt.p('cash_withdrawal','2026-12-09','Bank',   'tx-8', 'cash',            'bank',             200000));
  e9 := public.post_entry(bk, zt.p('internal_transfer','2026-12-10','Bank', 'tx-9', 'bank',            'cash',             300000));
  select * into s from public.book_summary(bk, '2026-12');
  perform zt.logout();
  perform zt.eq(s.total_assets_paise,      17950000::bigint, 'assets after postings');
  perform zt.eq(s.total_liabilities_paise,  2500000::bigint, 'liabilities after postings');
  perform zt.eq(s.net_worth_paise,         15450000::bigint, 'net worth = opening NW + P&L');
  perform zt.eq(s.total_income_paise,       6000000::bigint, 'income excludes loans/transfers');
  perform zt.eq(s.total_expense_paise,        50000::bigint, 'expense excludes loan repayment and card bill');
  perform zt.eq(s.month_net_pl_paise,       5950000::bigint, 'monthly P&L');
  perform zt.ok(s.balanced and s.discrepancy_paise = 0, 'balanced after postings');

  perform zt.login(ua);
  select balance_paise into n from public.account_balances(bk) where code = 'bank';
  perform zt.logout();
  perform zt.eq(n, 14950000::bigint, 'bank balance');

  perform zt.login(ua);
  perform zt.eq((select outflow_paise from public.channel_outflow(bk) where channel = 'GPay'),    50000::bigint,   'GPay outflow');
  perform zt.eq((select outflow_paise from public.channel_outflow(bk) where channel = 'PhonePe'), 1000000::bigint, 'PhonePe outflow');
  perform zt.eq((select outflow_paise from public.channel_outflow(bk) where channel = 'CRED'),    500000::bigint,  'CRED outflow');
  perform zt.eq((select outflow_paise from public.channel_outflow(bk) where channel = 'Cash'),    500000::bigint,  'Cash outflow');
  perform zt.eq((select outflow_paise from public.channel_outflow(bk) where channel = 'Bank'),    0::bigint,       'transfers are not outflow');
  perform zt.logout();

  -- ------------------------------------------------------------ bad postings
  perform zt.login(ua);
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('loan_given', '2026-12-11', 'Bank', null, 'income', 'bank', 100)), '23514', 'loan cannot hit income');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('expense', '2026-12-11', 'Bank', null, 'food', 'cc_payable', 100)), '23514', 'expense must credit cash/bank');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('internal_transfer', '2026-12-11', 'Bank', null, 'bank', 'bank', 100)), '23514', 'self transfer rejected');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('internal_transfer', '2026-12-11', 'Bank', null, 'food', 'bank', 100)), '23514', 'transfer cannot hit P&L');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('expense', '2026-12-11', 'Bank', null, 'food', 'bank', 0)), '23514', 'zero amount');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('expense', '2026-12-11', 'Venmo', null, 'food', 'bank', 100)), '23514', 'bad channel');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('expense', '2026-12-11', 'Bank', null, 'nope', 'bank', 100)), '23503', 'unknown account');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('opening', '2026-12-11', 'Bank', null, 'bank', 'opening_equity', 100)), '42501', 'opening only via RPC');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    jsonb_build_object('type','expense','date','2026-12-11','lines',
      jsonb_build_array(jsonb_build_object('account','food','debit_paise',100),
                        jsonb_build_object('account','bank','credit_paise',90)))), '23514', 'unbalanced via RPC');
  perform zt.logout();

  -- raw attacks as the table owner: the database itself refuses
  perform zt.err(format('select zt.raw_one_line(%L)', bk), '23514', 'one-line entry rejected at commit');
  perform zt.err(format('select zt.raw_unbalanced(%L)', bk), '23514', 'raw unbalanced entry rejected');
  perform zt.err(format('select zt.raw_wrong_shape(%L)', bk), '23514', 'raw loan->income rejected');
  perform zt.err(format($q$update public.journal_lines set debit_paise = 1 where entry_id = %L$q$, e2), '42501', 'lines immutable');
  perform zt.err(format($q$delete from public.journal_lines where entry_id = %L$q$, e2), '42501', 'lines undeletable');
  perform zt.err(format($q$delete from public.journal_entries where id = %L$q$, e2), '42501', 'entries undeletable');
  perform zt.err(format($q$update public.journal_entries set amount_paise = 1 where id = %L$q$, e2), '42501', 'entries immutable');

  -- ---------------------------------------------------------- idempotency
  perform zt.login(ua);
  perform zt.eq(public.post_entry(bk, zt.p('expense','2026-12-03','GPay','tx-2','food','bank',50000)), e2, 'same client_ref returns same entry');
  perform zt.logout();
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk and client_ref = 'tx-2'), 1::bigint, 'no duplicate');

  -- -------------------------------------------------------------- edit/void
  perform zt.login(ua);
  e_new := public.edit_entry(e2, zt.p('expense','2026-12-03','GPay',null,'food','bank',70000));
  select * into s from public.book_summary(bk);
  perform zt.logout();
  perform zt.eq(s.total_expense_paise, 70000::bigint, 'edit replaces the impact');
  perform zt.ok(s.balanced, 'balanced after edit');
  perform zt.eq((select status from public.journal_entries where id = e2), 'void', 'old version voided');
  perform zt.eq((select supersedes_id from public.journal_entries where id = e_new), e2, 'supersedes chain');
  perform zt.eq((select client_ref from public.journal_entries where id = e_new), 'tx-2', 'client_ref carried over');
  perform zt.err(format($q$update public.journal_entries set status = 'posted', voided_at = null where id = %L$q$, e2), '42501', 'void is permanent');

  perform zt.login(ua);
  perform public.void_entry(e_new, 'wrong entry');
  select * into s from public.book_summary(bk);
  perform zt.logout();
  perform zt.eq(s.total_expense_paise, 0::bigint, 'void removes the impact');
  perform zt.ok(s.balanced, 'balanced after void');
  perform zt.login(ua);
  perform zt.err(format($q$select public.void_entry(%L)$q$, e_new), '23514', 'cannot void twice');
  perform zt.err(format($q$select public.edit_entry(%L, %L)$q$, e_new, zt.p('expense','2026-12-03','GPay',null,'food','bank',1)), '23514', 'cannot edit a void entry');
  perform zt.logout();
  perform zt.ok(
    (select count(*) from public.audit_log where book_id = bk and action in ('post','edit','void')) >= 11,
    'audit trail recorded');

  -- ---------------------------------------------------------- RLS isolation
  perform zt.login(ub);
  insert into public.books (name) values ('B personal') returning id into bk_b;
  perform zt.eq((select count(*) from public.books), 1::bigint, 'B sees only own book');
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk), 0::bigint, 'B cannot read A entries');
  perform zt.eq((select count(*) from public.journal_lines where book_id = bk), 0::bigint, 'B cannot read A lines');
  perform zt.eq((select count(*) from public.accounts where book_id = bk), 0::bigint, 'B cannot read A accounts');
  perform zt.eq((select count(*) from public.account_balances(bk)), 0::bigint, 'B cannot read A balances');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('expense','2026-12-11','Bank',null,'food','bank',100)), '42501', 'B cannot post into A book');
  perform zt.err(format($q$select public.void_entry(%L)$q$, e1), '42501', 'B cannot void A entry');
  perform zt.err(format($q$select public.reset_book(%L, 'factory')$q$, bk), '42501', 'B cannot reset A book');
  perform zt.err(format($q$insert into public.books (owner_id, name) values (%L, 'stolen')$q$, ua), '42501', 'cannot create a book for someone else');
  delete from public.books where id = bk;
  get diagnostics n = row_count;
  perform zt.eq(n, 0::bigint, 'B cannot delete A book');
  perform zt.logout();

  -- anonymous users get nothing
  execute 'set local role anon';
  perform zt.err('select count(*) from public.books', '42501', 'anon has no table access');
  perform zt.err(format($q$select public.post_entry(%L, '{}')$q$, bk), '42501', 'anon cannot call RPCs');
  perform zt.logout();

  -- signed-in users cannot write tables directly
  perform zt.login(ua);
  perform zt.err(format($q$insert into public.journal_entries (book_id, entry_type, entry_date, amount_paise)
      values (%L, 'expense', '2026-12-01', 1)$q$, bk), '42501', 'no direct entry inserts');
  perform zt.err(format($q$insert into public.accounts (book_id, code, name, kind) values (%L, 'x', 'x', 'expense')$q$, bk),
      '42501', 'no direct account inserts');
  perform zt.err(format($q$update public.books set mode = 'business' where id = %L$q$, bk), '42501', 'mode is fixed');
  update public.books set name = 'Renamed' where id = bk;
  perform zt.logout();

  -- ------------------------------------------------------ viewer / editor roles
  insert into public.book_members (book_id, user_id, role) values (bk, ub, 'viewer');
  perform zt.login(ub);
  perform zt.ok((select count(*) from public.journal_entries where book_id = bk) > 0, 'viewer can read');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('expense','2026-12-11','Bank',null,'food','bank',100)), '42501', 'viewer cannot post');
  perform zt.logout();
  update public.book_members set role = 'editor' where book_id = bk and user_id = ub;
  perform zt.login(ub);
  perform public.post_entry(bk, zt.p('expense','2026-12-11','Bank','tx-editor','food','bank',100));
  perform zt.err(format($q$select public.reset_book(%L, 'transactions')$q$, bk), '42501', 'editor cannot reset');
  perform zt.logout();
  delete from public.book_members where book_id = bk and user_id = ub;
  perform zt.login(ub);
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk), 0::bigint, 'removed member sees nothing');
  perform zt.logout();

  -- ------------------------------------------------- bank accounts + archiving
  perform zt.login(ua);
  select * into s from public.book_summary(bk);
  nw_before := s.net_worth_paise;
  pl_before := s.net_pl_paise;
  v := public.add_bank_account(bk, 'HDFC Savings', 'HDFC', '1234', 500000);
  hdfc := v ->> 'code';
  perform zt.eq(hdfc, 'bank:hdfc-savings', 'bank code slug');
  perform zt.eq(public.add_bank_account(bk, 'HDFC Savings!') ->> 'code', 'bank:hdfc-savings-2', 'slug collision gets a suffix');
  perform zt.err(format($q$select public.add_bank_account(%L, 'hdfc  savings')$q$, bk), '23505', 'duplicate bank name');
  perform zt.err(format($q$select public.add_bank_account(%L, '   ')$q$, bk), '23514', 'blank bank name');
  perform zt.err(format($q$select public.add_bank_account(%L, 'Neg', null, null, -5)$q$, bk), '23514', 'negative opening');
  select * into s from public.book_summary(bk);
  perform zt.eq(s.net_worth_paise, nw_before + 500000, 'new bank opening raises net worth via equity');
  perform zt.eq(s.net_pl_paise, pl_before, 'new bank opening does not touch P&L');
  perform zt.ok(s.balanced, 'balanced after adding a bank');
  perform zt.eq((public.get_opening_balances(bk) -> 'balances' ->> hdfc)::bigint, 500000::bigint, 'opening balance readable');

  perform public.post_entry(bk, zt.p('internal_transfer','2026-12-11','Bank','tx-10', hdfc, 'bank', 100000));
  select balance_paise into n from public.account_balances(bk) where code = hdfc;
  perform zt.eq(n, 600000::bigint, 'transfer into second bank');

  select id into acc_id from public.accounts where book_id = bk and code = hdfc;
  perform zt.err(format($q$select public.set_account_archived(%L, true)$q$, acc_id), '23514', 'cannot archive non-zero account');
  select id into acc_id from public.accounts where book_id = bk and code = 'bank';
  perform zt.err(format($q$select public.set_account_archived(%L, true)$q$, acc_id), '42501', 'primary bank cannot be archived');

  v2 := public.add_bank_account(bk, 'Temp Wallet');
  perform public.set_account_archived((v2 ->> 'id')::uuid, true);
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, bk,
    zt.p('internal_transfer','2026-12-12','Bank',null,'bank:temp-wallet','bank',100)), '23514', 'archived account rejects postings');
  perform public.set_account_archived((v2 ->> 'id')::uuid, false);

  v := public.add_account(bk, 'income', 'Rental');
  perform zt.eq(v ->> 'code', 'income:Rental', 'custom income source');
  perform public.post_entry(bk, zt.p('income','2026-12-12','Bank','tx-rent','bank','income:Rental',250000));
  perform zt.err(format($q$select public.add_account(%L, 'income', ' rental ')$q$, bk), '23505', 'duplicate income source');
  perform zt.err(format($q$select public.add_account(%L, 'asset', 'Gold')$q$, bk), '23514', 'only income/expense can be added');
  perform public.add_account(bk, 'expense', 'Pets');
  select id into acc_id from public.accounts where book_id = bk and code = 'income';
  perform public.rename_account(acc_id, 'Salary & Bonus');
  perform zt.eq((select name from public.accounts where id = acc_id), 'Salary & Bonus', 'rename works');
  perform zt.logout();
  perform zt.err(format($q$update public.accounts set code = 'hacked' where id = %L$q$, acc_id), '42501', 'account code immutable');

  -- ------------------------------------------------------------ reconciliation
  perform zt.login(ua);
  items := jsonb_build_array(
    jsonb_build_object('key','k1','reference','R1','action','cleared','entry_id', e1),
    jsonb_build_object('key','k2','reference','R2','action','cleared','entry_id', e3),
    jsonb_build_object('key','k3','reference','','action','skip'));
  rec1 := public.record_reconciliation(bk, 'bank', date '2026-12-01', date '2026-12-31',
            10000000, 15000000, 15000000, 0, items);
  perform zt.err(format($q$select public.record_reconciliation(%L,'bank',date '2026-12-15',date '2027-01-15',0,0,0,0,'[]')$q$, bk),
    '23P01', 'overlapping period rejected');
  perform zt.err(format($q$select public.record_reconciliation(%L,'bank',date '2027-03-01',date '2027-03-31',0,0,0,5,%L)$q$,
    bk, items), '23514', 'non-zero difference rejected');
  perform zt.err(format($q$select public.record_reconciliation(%L,'bank',date '2027-03-01',date '2027-03-31',0,0,0,0,%L)$q$,
    bk, items), '23505', 'already-reconciled entry cannot be cleared twice');
  perform zt.err(format($q$select public.record_reconciliation(%L,'bank',date '2025-12-01',date '2025-12-31',0,0,0,0,%L)$q$,
    bk, jsonb_build_array(jsonb_build_object('key','x','action','skip'))), '23514', 'before opening as-of rejected');
  perform zt.err(format($q$select public.record_reconciliation(%L,'cash',date '2027-03-01',date '2027-03-31',0,0,0,0,'[]')$q$, bk),
    '23514', 'only bank accounts reconcile');
  perform zt.err(format($q$select public.record_reconciliation(%L,'bank',date '2027-03-01',date '2027-03-31',0,0,0,0,%L)$q$,
    bk, jsonb_build_array(jsonb_build_object('key','x','action','post','entry',
      zt.p('expense','2027-03-02','Cash',null,'food','cash',100)))), '23514', 'posted line must use the bank');
  rec2 := public.record_reconciliation(bk, 'bank', date '2027-01-01', date '2027-01-31', 15000000, 14999900, 14999900, 0,
    jsonb_build_array(jsonb_build_object('key','k9','reference','R9','action','post','entry',
      zt.p('expense','2027-01-05','Bank','rec-post-1','food','bank',100))));
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk and client_ref = 'rec-post-1' and status = 'posted'),
    1::bigint, 'reconciliation posted the missing entry');
  -- deleting a reconciled entry needs explicit confirmation
  perform zt.err(format($q$select public.void_entry(%L)$q$, e3), 'ZB001', 'reconciled entry is protected');
  perform zt.err(format($q$select public.edit_entry(%L, %L)$q$, e3,
    zt.p('loan_given','2026-12-04','PhonePe',null,'loan_receivable','bank',900000)), 'ZB001', 'reconciled entry edit is protected');
  perform public.void_entry(e3, 'confirmed', true);
  perform zt.eq((select count(*) from public.reconciliations where book_id = bk and status = 'invalidated'),
    2::bigint, 'later reconciliations are invalidated too');
  perform zt.eq((select count(*) from public.reconciliations where book_id = bk and status = 'completed'),
    0::bigint, 'none left completed');
  perform public.record_reconciliation(bk, 'bank', date '2026-12-01', date '2026-12-31', 10000000, 14000000, 14000000, 0,
    jsonb_build_array(jsonb_build_object('key','k1','reference','R1','action','cleared','entry_id', e1)));
  perform zt.logout();
  perform zt.err(format($q$update public.reconciliations set difference_paise = 0, stmt_end = date '2030-01-01' where id = %L$q$, rec1),
    '42501', 'reconciliation cannot be rewritten');

  -- ----------------------------------------- replacing opening balances
  perform zt.login(ua);
  select * into s from public.book_summary(bk);
  nw_before := s.net_worth_paise;
  pl_before := s.net_pl_paise;
  perform zt.err(format($q$select public.set_opening_balances(%L, date '2026-01-01', '{"nope":5}')$q$, bk), '23503', 'unknown account');
  perform zt.err(format($q$select public.set_opening_balances(%L, date '2026-01-01', '{"bank":-5}')$q$, bk), '23514', 'negative opening');
  perform zt.err(format($q$select public.set_opening_balances(%L, date '2026-01-01', '{"food":5}')$q$, bk), '23514', 'expense cannot have an opening');
  perform public.set_opening_balances(bk, date '2026-01-01',
    jsonb_build_object('bank', 12000000, 'cash', 1000000, 'cc_payable', 1500000, hdfc, 500000));
  select * into s from public.book_summary(bk);
  perform zt.eq(s.net_worth_paise, nw_before + 2000000, 'new opening moves net worth');
  perform zt.eq(s.net_pl_paise, pl_before, 'opening change never touches P&L');
  perform zt.ok(s.balanced, 'balanced after replacing openings');
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk and entry_type = 'opening' and status = 'posted'),
    1::bigint, 'exactly one live opening entry');
  perform zt.eq((select count(*) from public.reconciliations where book_id = bk and status = 'completed'),
    0::bigint, 'reconciliations invalidated by an opening change');

  -- ------------------------------------------------------------- integrity
  perform zt.ok((select bool_and(ok) from public.integrity_check(bk)), 'integrity_check passes');
  perform zt.logout();

  -- --------------------------------------------------------- data management
  perform zt.login(ua);
  perform public.post_entry(bk, zt.p('expense','2026-12-20','Bank','s1','food','bank',1000, '{"origin":"sample"}'::jsonb));
  perform public.post_entry(bk, zt.p('expense','2026-12-20','Bank','s2','fuel','bank',2000, '{"origin":"self-test"}'::jsonb));
  select count(*) into n from public.journal_entries where book_id = bk and origin is null and entry_type <> 'opening';
  v := public.reset_book(bk, 'samples');
  perform zt.eq((v ->> 'entries_deleted')::bigint, 2::bigint, 'samples removed');
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk and origin is null and entry_type <> 'opening'),
    n, 'real entries untouched by samples reset');

  v := public.reset_book(bk, 'transactions');
  select * into s from public.book_summary(bk);
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk and entry_type <> 'opening'), 0::bigint, 'transactions cleared');
  perform zt.eq(s.net_pl_paise, 0::bigint, 'P&L zero after clearing');
  perform zt.eq(s.net_worth_paise, 12000000::bigint, 'opening balances kept');
  perform zt.ok(s.balanced, 'balanced after clearing');
  perform zt.eq((select count(*) from public.reconciliations where book_id = bk), 0::bigint, 'reconciliations cleared');

  v := public.reset_book(bk, 'factory');
  perform zt.eq((select count(*) from public.accounts where book_id = bk), 16::bigint, 'custom accounts removed');
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk), 0::bigint, 'everything removed');
  perform zt.eq((select opening_setup_done from public.books where id = bk), false, 'needs opening setup again');
  perform zt.logout();

  -- ------------------------------------------ whole-book and whole-account delete
  perform zt.login(ua);
  perform public.set_opening_balances(bk, date '2026-01-01', '{"bank":100}');
  e_new := public.post_entry(bk, zt.p('expense','2026-12-20','Bank','z1','food','bank',10));
  e_new := public.edit_entry(e_new, zt.p('expense','2026-12-20','Bank',null,'food','bank',20));
  delete from public.books where id = bk;
  perform zt.logout();
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk), 0::bigint, 'book delete cascades entries');
  perform zt.eq((select count(*) from public.journal_lines where book_id = bk), 0::bigint, 'book delete cascades lines');
  perform zt.eq((select count(*) from public.accounts where book_id = bk), 0::bigint, 'book delete cascades accounts');

  perform zt.login(ub);
  perform public.set_opening_balances(bk_b, date '2026-01-01', '{"bank":100}');
  perform public.post_entry(bk_b, zt.p('expense','2026-12-20','Bank','z2','food','bank',10));
  perform zt.logout();
  delete from auth.users where id = ub;
  perform zt.eq((select count(*) from public.books where id = bk_b), 0::bigint, 'deleting a user deletes all their data');
  perform zt.eq((select count(*) from public.journal_entries where book_id = bk_b), 0::bigint, 'and their entries');

end
$test$;

do $post$
declare uc uuid := (select v::uuid from zt.state where k = 'user');
        b  uuid := (select v::uuid from zt.state where k = 'book');
        e  uuid := (select v::uuid from zt.state where k = 'entry');
begin
  perform zt.err(format($q$insert into public.journal_lines (entry_id, book_id, account_id, debit_paise)
      select %L, %L, id, 5 from public.accounts where book_id = %L and code = 'food'$q$, e, b, b),
    '42501', 'cannot add lines to an old entry (later transaction)');
  delete from auth.users where id = uc;
  perform zt.eq((select count(*) from public.books where id = b), 0::bigint, 'fixture cleaned up');
end $post$;


-- ----------------------------------------------------------------------------
-- Entitlements (20261220000100): trial / Pro gate, list_entries
-- ----------------------------------------------------------------------------
do $ent$
declare
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  b1 uuid;
  e1 uuid; e2 uuid;
begin
  insert into auth.users (id, email) values (u1, 'p1@test'), (u2, 'p2@test');
  perform zt.ok((select trial_ends_at > now() + interval '29 days' from public.entitlements where user_id = u1),
    'new accounts get a 30-day trial');

  perform zt.login(u1);
  perform zt.ok(public.has_cloud_sync(), 'trial is active');
  insert into public.books (name) values ('Ent book') returning id into b1;
  perform public.set_opening_balances(b1, date '2026-01-01', '{"bank":100000}');
  e1 := public.post_entry(b1, zt.p('expense','2026-12-02','GPay','l-1','food','bank',1000));
  e2 := public.post_entry(b1, zt.p('income','2026-12-03','Bank','l-2','bank','income',5000));
  perform public.void_entry(e1, 'x');
  perform zt.err(format($q$update public.entitlements set plan = 'pro', pro_until = null where user_id = %L$q$, u1),
    '42501', 'users cannot grant themselves Pro');
  perform zt.logout();

  -- list_entries: posted only, openings excluded, lines included, paged
  perform zt.login(u1);
  perform zt.eq((select count(*) from public.list_entries(b1)), 1::bigint, 'void + opening excluded');
  perform zt.eq((select count(*) from public.list_entries(b1, null, true)), 2::bigint, 'include_void shows voided');
  perform zt.eq((select jsonb_array_length(lines) from public.list_entries(b1)), 2, 'lines embedded');
  perform zt.eq((select lines -> 0 ->> 'account' from public.list_entries(b1)), 'bank', 'line account codes');
  perform zt.eq((select count(*) from public.list_entries(b1, array[e2])), 1::bigint, 'filter by id');
  perform zt.eq((select count(*) from public.list_entries(b1, null, false, 1, 5)), 0::bigint, 'offset past the end');
  perform zt.logout();
  perform zt.login(u2);
  perform zt.eq((select count(*) from public.list_entries(b1)), 0::bigint, 'other users cannot list entries');
  perform zt.logout();

  -- trial lapses: writes blocked (ZB002), reads/exports/deletes still work
  update public.entitlements set trial_ends_at = now() - interval '1 day' where user_id = u1;
  perform zt.login(u1);
  perform zt.ok(not public.has_cloud_sync(), 'lapsed trial is inactive');
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, b1,
    zt.p('expense','2026-12-04','GPay',null,'food','bank',100)), 'ZB002', 'post blocked after trial');
  perform zt.err(format($q$select public.void_entry(%L)$q$, e2), 'ZB002', 'void blocked after trial');
  perform zt.err(format($q$select public.add_bank_account(%L, 'New Bank')$q$, b1), 'ZB002', 'accounts blocked after trial');
  perform zt.err(format($q$select public.set_opening_balances(%L, date '2026-01-01', '{"bank":5}')$q$, b1), 'ZB002', 'openings blocked after trial');
  perform zt.err($q$insert into public.books (name) values ('Another')$q$, '42501', 'new books blocked after trial');
  perform zt.eq((select count(*) from public.list_entries(b1)), 1::bigint, 'reads still work');
  perform zt.ok((select balanced from public.book_summary(b1)), 'reports still work');
  perform zt.ok((select bool_and(ok) from public.integrity_check(b1)), 'integrity check still works');
  perform public.reset_book(b1, 'transactions');
  perform zt.eq((select count(*) from public.list_entries(b1)), 0::bigint, 'owner can still erase data');
  perform zt.logout();

  -- Pro (set by the service role / webhook)
  update public.entitlements set plan = 'pro', pro_until = now() + interval '30 days' where user_id = u1;
  perform zt.login(u1);
  perform zt.ok(public.has_cloud_sync(), 'Pro is active');
  perform public.post_entry(b1, zt.p('expense','2026-12-05','GPay',null,'food','bank',100));
  perform zt.logout();
  update public.entitlements set pro_until = now() - interval '1 second' where user_id = u1;
  perform zt.login(u1);
  perform zt.err(format($q$select public.post_entry(%L, %L)$q$, b1,
    zt.p('expense','2026-12-06','GPay',null,'food','bank',100)), 'ZB002', 'expired Pro blocks writes');
  perform zt.logout();
  update public.entitlements set pro_until = null where user_id = u1;
  perform zt.login(u1);
  perform public.post_entry(b1, zt.p('expense','2026-12-06','GPay',null,'food','bank',100));
  delete from public.books where id = b1;
  perform zt.logout();

  delete from auth.users where id in (u1, u2);
  perform zt.eq((select count(*) from public.entitlements where user_id in (u1, u2)), 0::bigint, 'entitlements deleted with the user');
end $ent$;

-- -----------------------------------------------------------------------------
-- Account deletion
-- -----------------------------------------------------------------------------
do $del$
declare
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); b1 uuid; b2 uuid; e1 uuid;
begin
  insert into auth.users (id, email) values (u1, 'd1@test'), (u2, 'd2@test');
  perform zt.login(u1);
  insert into public.books (name) values ('Del book') returning id into b1;
  perform public.set_opening_balances(b1, date '2026-01-01', '{"bank":100000}');
  e1 := public.post_entry(b1, zt.p('expense','2026-12-02','GPay','d-1','food','bank',1000));
  perform public.post_entry(b1, zt.p('income','2026-12-03','Bank','d-2','bank','income',5000));
  perform public.void_entry(e1, 'x');
  perform zt.logout();
  perform zt.login(u2);
  insert into public.books (name) values ('Other user book') returning id into b2;
  perform public.post_entry(b2, zt.p('expense','2026-12-02','GPay','o-1','food','bank',700));
  perform zt.logout();

  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role authenticated';
  perform zt.err($q$select public.delete_my_account('DELETE')$q$, '28000', 'must be signed in');
  execute 'set local role anon';
  perform zt.err($q$select public.delete_my_account('DELETE')$q$, '42501', 'anon role cannot call it');
  perform zt.logout();
  perform zt.login(u1);
  perform zt.err($q$select public.delete_my_account('yes')$q$, '22023', 'needs the DELETE confirmation');
  perform zt.eq((select count(*) from public.books where id = b1), 1::bigint, 'nothing deleted without confirmation');
  perform zt.logout();

  -- lapsed plan must not block deleting
  update public.entitlements set plan = 'free', trial_ends_at = now() - interval '1 day' where user_id = u1;
  perform zt.login(u1);
  perform public.delete_my_account('DELETE');
  perform zt.logout();

  perform zt.eq((select count(*) from auth.users where id = u1), 0::bigint, 'login removed');
  perform zt.eq((select count(*) from public.books where id = b1), 0::bigint, 'book removed');
  perform zt.eq((select count(*) from public.journal_entries where book_id = b1), 0::bigint, 'entries removed');
  perform zt.eq((select count(*) from public.journal_lines where book_id = b1), 0::bigint, 'lines removed');
  perform zt.eq((select count(*) from public.accounts where book_id = b1), 0::bigint, 'accounts removed');
  perform zt.eq((select count(*) from public.audit_log where book_id = b1), 0::bigint, 'audit log removed');
  perform zt.eq((select count(*) from public.entitlements where user_id = u1), 0::bigint, 'entitlement removed');
  perform zt.eq((select count(*) from public.book_members where user_id = u1), 0::bigint, 'memberships removed');
  perform zt.eq((select count(*) from public.journal_entries where book_id = b2), 1::bigint, 'other users are untouched');
  perform zt.eq(coalesce(current_setting('zbook.hard_delete', true), ''), 'off', 'hard-delete flag is switched off again');

  delete from auth.users where id = u2;
end $del$;

do $done$ begin raise notice 'ALL TESTS PASSED'; end $done$;

drop schema zt cascade;
