-- =============================================================================
-- Zbook core schema  (Personal now, Business-ready)
--
-- Design rules
--   * Money is stored as integer paise (bigint). Never floats.
--   * True double-entry: every journal entry has balanced lines, enforced by the
--     database itself (deferred constraint triggers), not by the UI.
--   * Journal lines are immutable. "Edit" = void the old entry + post a new one
--     (supersedes_id keeps the chain). "Delete" = void. Voided entries are
--     excluded from every balance, which is mathematically identical to posting
--     a reversal, but keeps a full audit trail.
--   * Clients can only READ tables. All writes go through the RPC functions
--     below (SECURITY DEFINER, role-checked), so invariants cannot be bypassed.
--   * Opening balances are a real journal entry against "Opening Equity", so
--     Monthly P&L is 0 on day 1 and the accounting equation is a REAL check:
--         Assets = Liabilities + Equity + (Income - Expense)
--   * Row Level Security: a user only ever sees books they are a member of.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table public.books (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name                text not null default 'My Books'
                        check (char_length(btrim(name)) between 1 and 80),
  mode                text not null default 'personal' check (mode in ('personal', 'business')),
  currency            char(3) not null default 'INR',
  opening_as_of       date,
  opening_setup_done  boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (owner_id, name)
);

create table public.book_members (
  book_id     uuid not null references public.books (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('owner', 'editor', 'viewer')),
  created_at  timestamptz not null default now(),
  primary key (book_id, user_id)
);
create unique index book_members_one_owner on public.book_members (book_id) where role = 'owner';
create index book_members_user_idx on public.book_members (user_id);

create table public.accounts (
  id          uuid primary key default gen_random_uuid(),
  book_id     uuid not null references public.books (id) on delete cascade,
  code        text not null check (char_length(code) between 1 and 120),
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  kind        text not null check (kind in ('asset', 'liability', 'equity', 'income', 'expense')),
  role        text check (role in ('cash', 'bank', 'loan_receivable', 'loan_payable', 'cc_payable', 'opening_equity')),
  bank_name   text check (char_length(bank_name) <= 80),
  last4       text check (last4 ~ '^[0-9]{4}$'),
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (book_id, code),
  unique (book_id, id),
  check (
    role is null
    or (role in ('cash', 'bank', 'loan_receivable') and kind = 'asset')
    or (role in ('loan_payable', 'cc_payable') and kind = 'liability')
    or (role = 'opening_equity' and kind = 'equity')
  ),
  check (coalesce(role = 'bank', false) = (code = 'bank' or code like 'bank:%')),
  check ((kind = 'income') = (code = 'income' or code like 'income:%')),
  check (last4 is null or role = 'bank')
);
create unique index accounts_one_system_role
  on public.accounts (book_id, role)
  where role in ('cash', 'loan_receivable', 'loan_payable', 'cc_payable', 'opening_equity');
create unique index accounts_unique_name
  on public.accounts (book_id, kind, lower(btrim(name)));

create table public.journal_entries (
  id            uuid primary key default gen_random_uuid(),
  seq           bigint generated always as identity,
  book_id       uuid not null references public.books (id) on delete cascade,
  entry_type    text not null check (entry_type in (
                  'expense', 'income', 'loan_given', 'loan_received', 'loan_taken',
                  'loan_repayment', 'cc_settlement', 'cash_withdrawal', 'internal_transfer',
                  'opening')),
  entry_date    date not null check (entry_date between date '2000-01-01' and date '2100-12-31'),
  channel       text not null default 'Bank'
                  check (channel in ('GPay', 'PhonePe', 'CRED', 'Other UPI', 'Bank', 'Cash')),
  amount_paise  bigint not null check (amount_paise > 0),
  note          text not null default '' check (char_length(note) <= 500),
  origin        text check (origin in ('self-test', 'sample')),
  client_ref    text check (char_length(client_ref) between 1 and 200),
  status        text not null default 'posted' check (status in ('posted', 'void')),
  supersedes_id uuid references public.journal_entries (id) on delete set null,
  voided_at     timestamptz,
  voided_by     uuid,
  void_reason   text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default clock_timestamp(),
  created_txid  bigint not null default txid_current(),
  unique (book_id, id),
  check ((status = 'void') = (voided_at is not null))
);
create unique index journal_entries_client_ref_uq
  on public.journal_entries (book_id, client_ref)
  where client_ref is not null and status = 'posted';
create index journal_entries_book_date_idx on public.journal_entries (book_id, entry_date desc, created_at desc);
create index journal_entries_book_status_idx on public.journal_entries (book_id, status);

create table public.journal_lines (
  id            bigint generated always as identity primary key,
  entry_id      uuid not null,
  book_id       uuid not null,
  account_id    uuid not null,
  debit_paise   bigint not null default 0 check (debit_paise >= 0),
  credit_paise  bigint not null default 0 check (credit_paise >= 0),
  check ((debit_paise > 0) <> (credit_paise > 0)),
  foreign key (book_id, entry_id)   references public.journal_entries (book_id, id) on delete cascade,
  foreign key (book_id, account_id) references public.accounts (book_id, id) deferrable initially deferred
);
create index journal_lines_entry_idx on public.journal_lines (entry_id);
create index journal_lines_account_idx on public.journal_lines (book_id, account_id);

create table public.reconciliations (
  id                  uuid primary key default gen_random_uuid(),
  book_id             uuid not null references public.books (id) on delete cascade,
  account_id          uuid not null,
  stmt_start          date not null,
  stmt_end            date not null,
  stmt_opening_paise  bigint not null,
  stmt_closing_paise  bigint not null,
  cleared_balance_paise bigint not null,
  difference_paise    bigint not null check (difference_paise = 0),
  status              text not null default 'completed' check (status in ('completed', 'invalidated')),
  invalid_reason      text,
  completed_at        timestamptz not null default now(),
  completed_by        uuid default auth.uid(),
  unique (book_id, id),
  foreign key (book_id, account_id) references public.accounts (book_id, id) deferrable initially deferred,
  check (stmt_end >= stmt_start),
  check ((status = 'invalidated') = (invalid_reason is not null))
);
create index reconciliations_book_idx on public.reconciliations (book_id, stmt_start);

create table public.reconciliation_items (
  id                 bigint generated always as identity primary key,
  reconciliation_id  uuid not null,
  book_id            uuid not null,
  entry_id           uuid,
  line_key           text not null,
  reference          text not null default '',
  action             text not null check (action in ('cleared', 'post', 'skip')),
  foreign key (book_id, reconciliation_id) references public.reconciliations (book_id, id) on delete cascade,
  foreign key (book_id, entry_id) references public.journal_entries (book_id, id) deferrable initially deferred,
  check ((action = 'skip') = (entry_id is null))
);
create index reconciliation_items_rec_idx on public.reconciliation_items (reconciliation_id);
create index reconciliation_items_entry_idx on public.reconciliation_items (entry_id);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  book_id    uuid not null references public.books (id) on delete cascade,
  at         timestamptz not null default now(),
  actor      uuid default auth.uid(),
  action     text not null,
  detail     text not null default '',
  entry_ids  uuid[] not null default '{}',
  before     jsonb,
  after      jsonb
);
create index audit_log_book_idx on public.audit_log (book_id, at desc);

-- ---------------------------------------------------------------------------
-- 2. Access helpers (used by RLS and by every RPC)
-- ---------------------------------------------------------------------------

create function public.book_role(p_book uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select role from public.book_members where book_id = p_book and user_id = auth.uid()
$$;

create function public.is_book_member(p_book uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.book_members where book_id = p_book and user_id = auth.uid())
$$;

create function public._require_role(p_book uuid, p_min text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r text;
  have int;
  need int;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  select role into r from public.book_members where book_id = p_book and user_id = auth.uid();
  have := case r when 'owner' then 3 when 'editor' then 2 when 'viewer' then 1 else 0 end;
  need := case p_min when 'owner' then 3 when 'editor' then 2 else 1 end;
  if have < need then
    raise exception 'You do not have access to this book' using errcode = '42501';
  end if;
end $$;

-- True only inside reset_book(), or while a whole book is being deleted.
create function public._hard_delete_allowed(p_book uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(current_setting('zbook.hard_delete', true), '') = 'on'
         or not exists (select 1 from public.books where id = p_book)
$$;

-- ---------------------------------------------------------------------------
-- 3. Immutability guards
-- ---------------------------------------------------------------------------

create function public._guard_no_delete() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public._hard_delete_allowed(old.book_id) then
    return old;
  end if;
  raise exception '% rows cannot be deleted. Void the entry instead.', tg_table_name
    using errcode = '42501';
end $$;

create function public._guard_no_update() returns trigger
language plpgsql as $$
begin
  raise exception '% rows are immutable', tg_table_name using errcode = '42501';
end $$;

create function public._guard_entry_update() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public._hard_delete_allowed(old.book_id) then
    return new;   -- FK housekeeping while a book is deleted or reset
  end if;
  if old.status = 'void' then
    raise exception 'A voided entry cannot be changed' using errcode = '42501';
  end if;
  if (new.id, new.seq, new.book_id, new.entry_type, new.entry_date, new.channel, new.amount_paise,
      new.note, new.origin, new.client_ref, new.supersedes_id, new.created_by, new.created_at, new.created_txid)
     is distinct from
     (old.id, old.seq, old.book_id, old.entry_type, old.entry_date, old.channel, old.amount_paise,
      old.note, old.origin, old.client_ref, old.supersedes_id, old.created_by, old.created_at, old.created_txid)
  then
    raise exception 'Journal entries are immutable. Void and re-post instead.' using errcode = '42501';
  end if;
  return new;
end $$;

create function public._guard_line_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (
    select 1 from public.journal_entries
    where id = new.entry_id and created_txid = txid_current() and status = 'posted'
  ) then
    raise exception 'Lines can only be added while the entry is being created' using errcode = '42501';
  end if;
  return new;
end $$;

create function public._guard_account_update() returns trigger
language plpgsql as $$
begin
  if (new.id, new.book_id, new.code, new.kind, new.role, new.created_at)
     is distinct from (old.id, old.book_id, old.code, old.kind, old.role, old.created_at) then
    raise exception 'Account code, kind and role cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;

create function public._guard_reconciliation_update() returns trigger
language plpgsql as $$
begin
  if old.status = 'completed' and new.status = 'invalidated'
     and (new.id, new.book_id, new.account_id, new.stmt_start, new.stmt_end, new.stmt_opening_paise,
          new.stmt_closing_paise, new.cleared_balance_paise, new.difference_paise, new.completed_at)
         is not distinct from
         (old.id, old.book_id, old.account_id, old.stmt_start, old.stmt_end, old.stmt_opening_paise,
          old.stmt_closing_paise, old.cleared_balance_paise, old.difference_paise, old.completed_at)
  then
    return new;
  end if;
  raise exception 'Reconciliations can only be invalidated, not edited' using errcode = '42501';
end $$;

create trigger journal_entries_no_delete  before delete on public.journal_entries
  for each row execute function public._guard_no_delete();
create trigger journal_entries_guard_update before update on public.journal_entries
  for each row execute function public._guard_entry_update();
create trigger journal_lines_no_delete before delete on public.journal_lines
  for each row execute function public._guard_no_delete();
create trigger journal_lines_no_update before update on public.journal_lines
  for each row execute function public._guard_no_update();
create trigger journal_lines_guard_insert before insert on public.journal_lines
  for each row execute function public._guard_line_insert();
create trigger accounts_no_delete before delete on public.accounts
  for each row execute function public._guard_no_delete();
create trigger accounts_guard_update before update on public.accounts
  for each row execute function public._guard_account_update();
create trigger audit_log_no_delete before delete on public.audit_log
  for each row execute function public._guard_no_delete();
create trigger audit_log_no_update before update on public.audit_log
  for each row execute function public._guard_no_update();
create trigger reconciliations_no_delete before delete on public.reconciliations
  for each row execute function public._guard_no_delete();
create trigger reconciliations_guard_update before update on public.reconciliations
  for each row execute function public._guard_reconciliation_update();
create trigger reconciliation_items_no_delete before delete on public.reconciliation_items
  for each row execute function public._guard_no_delete();
create trigger reconciliation_items_no_update before update on public.reconciliation_items
  for each row execute function public._guard_no_update();

create function public._touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger books_touch before update on public.books
  for each row execute function public._touch_updated_at();

-- ---------------------------------------------------------------------------
-- 4. The double-entry invariant (immediate + deferred)
-- ---------------------------------------------------------------------------

create function public._entry_validate(p_entry uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e   public.journal_entries%rowtype;
  n   int;
  d   bigint;
  c   bigint;
  da  public.accounts%rowtype;
  ca  public.accounts%rowtype;
  d_cb boolean;
  c_cb boolean;
  ok  boolean;
begin
  select * into e from public.journal_entries where id = p_entry;
  if not found then
    return;
  end if;

  select count(*), coalesce(sum(debit_paise), 0), coalesce(sum(credit_paise), 0)
    into n, d, c
    from public.journal_lines where entry_id = p_entry;

  if n < 2 then
    raise exception 'An entry needs at least two lines' using errcode = '23514';
  end if;
  if d <> c then
    raise exception 'Entry is not balanced: debits % paise vs credits % paise', d, c using errcode = '23514';
  end if;
  if d <> e.amount_paise then
    raise exception 'Entry amount does not match its lines' using errcode = '23514';
  end if;

  if e.entry_type = 'opening' then
    if exists (
      select 1 from public.journal_lines l join public.accounts a on a.id = l.account_id
      where l.entry_id = p_entry and a.kind in ('income', 'expense')
    ) then
      raise exception 'Opening entries cannot touch income or expense accounts' using errcode = '23514';
    end if;
    return;
  end if;

  if n <> 2 then
    raise exception 'A % entry must have exactly one debit line and one credit line', e.entry_type
      using errcode = '23514';
  end if;

  select a.* into da from public.journal_lines l join public.accounts a on a.id = l.account_id
    where l.entry_id = p_entry and l.debit_paise > 0;
  select a.* into ca from public.journal_lines l join public.accounts a on a.id = l.account_id
    where l.entry_id = p_entry and l.credit_paise > 0;

  if da.id = ca.id then
    raise exception 'Debit and credit accounts must be different' using errcode = '23514';
  end if;

  d_cb := coalesce(da.role in ('cash', 'bank'), false);
  c_cb := coalesce(ca.role in ('cash', 'bank'), false);

  ok := case e.entry_type
    when 'income'            then d_cb and ca.kind = 'income'
    when 'expense'           then da.kind = 'expense' and c_cb
    when 'loan_given'        then da.role = 'loan_receivable' and c_cb
    when 'loan_received'     then d_cb and ca.role = 'loan_receivable'
    when 'loan_taken'        then d_cb and ca.role = 'loan_payable'
    when 'loan_repayment'    then da.role = 'loan_payable' and c_cb
    when 'cc_settlement'     then da.role = 'cc_payable' and ca.role = 'bank'
    when 'cash_withdrawal'   then d_cb and ca.role = 'bank'
    when 'internal_transfer' then d_cb and c_cb
    else false
  end;

  if not coalesce(ok, false) then
    raise exception 'Invalid accounts for a % entry (loans, card bills and transfers can never touch income or expense)', e.entry_type
      using errcode = '23514';
  end if;
end $$;

create function public._trg_validate_entry() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._entry_validate(new.id);
  return null;
end $$;

create function public._trg_validate_line() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._entry_validate(new.entry_id);
  return null;
end $$;

create constraint trigger journal_entries_balanced
  after insert on public.journal_entries
  deferrable initially deferred
  for each row execute function public._trg_validate_entry();

create constraint trigger journal_lines_balanced
  after insert on public.journal_lines
  deferrable initially deferred
  for each row execute function public._trg_validate_line();

-- ---------------------------------------------------------------------------
-- 5. New book: owner membership + chart of accounts
-- ---------------------------------------------------------------------------

create function public._seed_book() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.book_members (book_id, user_id, role) values (new.id, new.owner_id, 'owner');

  insert into public.accounts (book_id, code, name, kind, role) values
    (new.id, 'bank',            'Primary Bank Account',                         'asset',     'bank'),
    (new.id, 'cash',            'Cash in Hand',                                 'asset',     'cash'),
    (new.id, 'loan_receivable', 'Loan Receivable',                              'asset',     'loan_receivable'),
    (new.id, 'cc_payable',      'Credit Card / CRED Payable',                   'liability', 'cc_payable'),
    (new.id, 'loan_payable',    'Loan Payable',                                 'liability', 'loan_payable'),
    (new.id, 'opening_equity',  'Opening Equity / Opening Balance Adjustment',  'equity',    'opening_equity');

  insert into public.accounts (book_id, code, name, kind) values
    (new.id, 'income',                         'Salary',                'income'),
    (new.id, 'income:Wages',                   'Wages',                 'income'),
    (new.id, 'income:Business Profit',         'Business Profit',       'income'),
    (new.id, 'income:Freelance / Consulting',  'Freelance / Consulting','income'),
    (new.id, 'income:Other Income',            'Other Income',          'income'),
    (new.id, 'food',      'Food',              'expense'),
    (new.id, 'fuel',      'Fuel',              'expense'),
    (new.id, 'groceries', 'Groceries',         'expense'),
    (new.id, 'bills',     'Bills & Utilities', 'expense'),
    (new.id, 'misc',      'Misc',              'expense');
  return new;
end $$;

create trigger books_seed after insert on public.books
  for each row execute function public._seed_book();

-- ---------------------------------------------------------------------------
-- 6. Internal helpers
-- ---------------------------------------------------------------------------

create function public._audit(
  p_book uuid, p_action text, p_detail text,
  p_entries uuid[] default '{}', p_before jsonb default null, p_after jsonb default null
) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.audit_log (book_id, action, detail, entry_ids, before, after)
  values (p_book, p_action, coalesce(p_detail, ''), coalesce(p_entries, '{}'), p_before, p_after)
$$;

create function public._entry_json(p_entry uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', e.id, 'type', e.entry_type, 'date', e.entry_date, 'channel', e.channel,
    'amount_paise', e.amount_paise, 'note', e.note, 'status', e.status, 'client_ref', e.client_ref,
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'account', a.code, 'debit_paise', l.debit_paise, 'credit_paise', l.credit_paise) order by l.id), '[]'::jsonb)
      from public.journal_lines l join public.accounts a on a.id = l.account_id
      where l.entry_id = e.id))
  from public.journal_entries e where e.id = p_entry
$$;

create function public._account_balance(p_account uuid) returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(
    case when a.kind in ('asset', 'expense') then l.debit_paise - l.credit_paise
         else l.credit_paise - l.debit_paise end), 0)::bigint
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id and e.status = 'posted'
  join public.accounts a on a.id = l.account_id
  where l.account_id = p_account
$$;

create function public._entry_reconciled(p_entry uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.reconciliation_items i
    join public.reconciliations r on r.id = i.reconciliation_id
    where i.entry_id = p_entry and r.status = 'completed')
$$;

-- Mirrors the app's invalidateRecords(): everything completed from the earliest
-- affected statement start onward is invalidated.
create function public._invalidate_reconciliations(
  p_book uuid, p_entries uuid[], p_reason text, p_all boolean
) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_first date;
  v_n int;
begin
  select min(r.stmt_start) into v_first
  from public.reconciliations r
  where r.book_id = p_book and r.status = 'completed'
    and (p_all or exists (
      select 1 from public.reconciliation_items i
      where i.reconciliation_id = r.id and i.entry_id = any (p_entries)));
  if v_first is null then
    return 0;
  end if;
  update public.reconciliations
     set status = 'invalidated', invalid_reason = p_reason
   where book_id = p_book and status = 'completed' and stmt_end >= v_first;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public._void_entry(p_entry uuid, p_reason text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.journal_entries
     set status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = p_reason
   where id = p_entry and status = 'posted'
$$;

-- Core poster. Payload shape (jsonb):
--   { "type": "expense", "date": "2026-12-05", "channel": "GPay", "note": "...",
--     "client_ref": "<your transaction id>", "origin": null,
--     "lines": [ {"account":"food","debit_paise":50000}, {"account":"bank","credit_paise":50000} ] }
create function public._post_entry(
  p_book uuid, p jsonb, p_supersedes uuid default null, p_allow_opening boolean default false
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_type    text;
  v_date    date;
  v_channel text;
  v_note    text;
  v_origin  text;
  v_ref     text;
  v_created timestamptz;
  v_id      uuid;
  v_amount  bigint := 0;
  ln        jsonb;
  acc       public.accounts%rowtype;
  v_deb     bigint;
  v_cred    bigint;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'Entry payload must be a JSON object' using errcode = '22023';
  end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array' then
    raise exception 'Entry payload needs a "lines" array' using errcode = '22023';
  end if;

  v_type := p ->> 'type';
  if v_type is null then
    raise exception 'Entry type is required' using errcode = '22023';
  end if;
  if v_type = 'opening' and not p_allow_opening then
    raise exception 'Opening balances are managed with set_opening_balances()' using errcode = '42501';
  end if;

  v_date    := (p ->> 'date')::date;
  v_channel := coalesce(nullif(p ->> 'channel', ''), 'Bank');
  v_note    := btrim(coalesce(p ->> 'note', ''));
  v_origin  := nullif(p ->> 'origin', '');
  v_ref     := nullif(btrim(coalesce(p ->> 'client_ref', '')), '');
  v_created := coalesce(to_timestamp((p ->> 'created_at_ms')::double precision / 1000.0), clock_timestamp());

  if v_date is null then
    raise exception 'Entry date is required' using errcode = '22023';
  end if;

  -- Idempotent retry: same client_ref already posted -> return it.
  if v_ref is not null and p_supersedes is null then
    select id into v_id from public.journal_entries
     where book_id = p_book and client_ref = v_ref and status = 'posted';
    if found then
      return v_id;
    end if;
  end if;

  for ln in select value from jsonb_array_elements(p -> 'lines') loop
    v_amount := v_amount + coalesce((ln ->> 'debit_paise')::bigint, 0);
  end loop;
  if v_amount <= 0 then
    raise exception 'Amount must be greater than zero' using errcode = '23514';
  end if;

  insert into public.journal_entries
    (book_id, entry_type, entry_date, channel, amount_paise, note, origin, client_ref, supersedes_id, created_at)
  values
    (p_book, v_type, v_date, v_channel, v_amount, v_note, v_origin, v_ref, p_supersedes, v_created)
  returning id into v_id;

  for ln in select value from jsonb_array_elements(p -> 'lines') loop
    select * into acc from public.accounts where book_id = p_book and code = (ln ->> 'account');
    if not found then
      raise exception 'Unknown account "%"', ln ->> 'account' using errcode = '23503';
    end if;
    if acc.archived then
      raise exception 'Account "%" is archived', acc.name using errcode = '23514';
    end if;
    v_deb  := coalesce((ln ->> 'debit_paise')::bigint, 0);
    v_cred := coalesce((ln ->> 'credit_paise')::bigint, 0);
    insert into public.journal_lines (entry_id, book_id, account_id, debit_paise, credit_paise)
    values (v_id, p_book, acc.id, v_deb, v_cred);
  end loop;

  perform public._entry_validate(v_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Public RPCs: entries
-- ---------------------------------------------------------------------------

create function public.post_entry(p_book_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
begin
  perform public._require_role(p_book_id, 'editor');
  v_id := public._post_entry(p_book_id, p);
  perform public._audit(p_book_id, 'post', coalesce(p ->> 'type', ''), array[v_id], null, public._entry_json(v_id));
  return v_id;
end $$;

-- Atomic batch (CSV import, local-to-cloud migration). All or nothing.
create function public.post_entries(p_book_id uuid, p jsonb) returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  item jsonb;
  ids  uuid[] := '{}';
  v_id uuid;
begin
  perform public._require_role(p_book_id, 'editor');
  if jsonb_typeof(p) is distinct from 'array' then
    raise exception 'post_entries expects a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p) > 5000 then
    raise exception 'Too many entries in one call (max 5000)' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p) loop
    v_id := public._post_entry(p_book_id, item);
    ids := ids || v_id;
  end loop;
  perform public._audit(p_book_id, 'import', jsonb_array_length(p) || ' entries', ids);
  return ids;
end $$;

-- "Delete". Raises SQLSTATE ZB001 if the entry is reconciled and the caller has
-- not confirmed (p_invalidate_reconciliations = true).
create function public.void_entry(
  p_entry_id uuid, p_reason text default 'deleted', p_invalidate_reconciliations boolean default false
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e public.journal_entries%rowtype;
  v_reason text := left(coalesce(nullif(btrim(p_reason), ''), 'deleted'), 200);
  v_before jsonb;
begin
  select * into e from public.journal_entries where id = p_entry_id for update;
  if not found then
    raise exception 'Entry not found' using errcode = 'P0002';
  end if;
  perform public._require_role(e.book_id, 'editor');
  if e.status <> 'posted' then
    raise exception 'Entry is already void' using errcode = '23514';
  end if;
  if e.entry_type = 'opening' then
    raise exception 'Opening entries are managed with set_opening_balances()' using errcode = '42501';
  end if;
  if public._entry_reconciled(e.id) then
    if not p_invalidate_reconciliations then
      raise exception 'This entry is part of a completed bank reconciliation'
        using errcode = 'ZB001', hint = 'Confirm, then call again with p_invalidate_reconciliations = true';
    end if;
    perform public._invalidate_reconciliations(e.book_id, array[e.id], 'A reconciled entry was deleted', false);
  end if;
  v_before := public._entry_json(e.id);
  perform public._void_entry(e.id, v_reason);
  perform public._audit(e.book_id, 'void', v_reason, array[e.id], v_before, null);
end $$;

-- "Edit": void the original, post the replacement, atomically.
create function public.edit_entry(
  p_entry_id uuid, p jsonb, p_invalidate_reconciliations boolean default false
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e public.journal_entries%rowtype;
  v_before jsonb;
  v_new uuid;
  v_payload jsonb := p;
begin
  select * into e from public.journal_entries where id = p_entry_id for update;
  if not found then
    raise exception 'Entry not found' using errcode = 'P0002';
  end if;
  perform public._require_role(e.book_id, 'editor');
  if e.status <> 'posted' then
    raise exception 'Only a posted entry can be edited' using errcode = '23514';
  end if;
  if e.entry_type = 'opening' then
    raise exception 'Opening entries are managed with set_opening_balances()' using errcode = '42501';
  end if;
  if public._entry_reconciled(e.id) then
    if not p_invalidate_reconciliations then
      raise exception 'This entry is part of a completed bank reconciliation'
        using errcode = 'ZB001', hint = 'Confirm, then call again with p_invalidate_reconciliations = true';
    end if;
    perform public._invalidate_reconciliations(e.book_id, array[e.id], 'A reconciled entry was edited', false);
  end if;

  v_before := public._entry_json(e.id);
  if e.client_ref is not null and coalesce(v_payload ->> 'client_ref', '') = '' then
    v_payload := v_payload || jsonb_build_object('client_ref', e.client_ref);
  end if;
  if e.origin is not null and coalesce(v_payload ->> 'origin', '') = '' then
    v_payload := v_payload || jsonb_build_object('origin', e.origin);
  end if;
  v_payload := v_payload || jsonb_build_object(
    'created_at_ms', extract(epoch from e.created_at) * 1000.0);

  perform public._void_entry(e.id, 'edited');
  v_new := public._post_entry(e.book_id, v_payload, e.id);
  perform public._audit(e.book_id, 'edit', 'edited', array[e.id, v_new], v_before, public._entry_json(v_new));
  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Public RPCs: opening balances and accounts
-- ---------------------------------------------------------------------------

-- Replaces ALL opening balances with exactly p_balances ({account_code: paise}).
-- Only bank / cash / loan_receivable / loan_payable / cc_payable accounts are allowed.
-- The equity line is derived so P&L is 0 on day 1.
create function public.set_opening_balances(p_book_id uuid, p_as_of date, p_balances jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  k text;
  val jsonb;
  acc public.accounts%rowtype;
  v bigint;
  v_assets bigint := 0;
  v_liabs bigint := 0;
  v_lines jsonb := '[]'::jsonb;
  v_net bigint;
  v_id uuid;
  r record;
begin
  perform public._require_role(p_book_id, 'editor');
  perform 1 from public.books where id = p_book_id for update;
  if p_as_of is null then
    raise exception 'Choose a valid as-of date' using errcode = '22023';
  end if;
  if jsonb_typeof(p_balances) is distinct from 'object' then
    raise exception 'Balances must be a JSON object of account code to paise' using errcode = '22023';
  end if;

  for k, val in select key, value from jsonb_each(p_balances) loop
    select * into acc from public.accounts where book_id = p_book_id and code = k;
    if not found then
      raise exception 'Unknown account "%"', k using errcode = '23503';
    end if;
    if acc.role is null or acc.role not in ('bank', 'cash', 'loan_receivable', 'loan_payable', 'cc_payable') then
      raise exception 'Account "%" cannot have an opening balance', acc.name using errcode = '23514';
    end if;
    v := (val #>> '{}')::bigint;
    if v < 0 then
      raise exception 'Opening balances must be non-negative' using errcode = '23514';
    end if;
    if v = 0 then
      continue;
    end if;
    if acc.kind = 'asset' then
      v_assets := v_assets + v;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', k, 'debit_paise', v));
    else
      v_liabs := v_liabs + v;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', k, 'credit_paise', v));
    end if;
  end loop;

  v_net := v_assets - v_liabs;
  if v_net > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', 'opening_equity', 'credit_paise', v_net));
  elsif v_net < 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', 'opening_equity', 'debit_paise', -v_net));
  end if;

  perform public._invalidate_reconciliations(p_book_id, '{}', 'Opening balances changed', true);

  for r in select id from public.journal_entries
            where book_id = p_book_id and entry_type = 'opening' and status = 'posted' loop
    perform public._void_entry(r.id, 'opening balances replaced');
  end loop;

  if jsonb_array_length(v_lines) > 0 then
    v_id := public._post_entry(
      p_book_id,
      jsonb_build_object('type', 'opening', 'date', p_as_of, 'channel', 'Bank',
                         'note', 'Opening balances', 'lines', v_lines),
      null, true);
  end if;

  update public.books set opening_as_of = p_as_of, opening_setup_done = true where id = p_book_id;
  perform public._audit(p_book_id, 'opening', 'Opening balances saved', coalesce(array[v_id], '{}'), null, p_balances);
  return v_id;
end $$;

create function public.get_opening_balances(p_book_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  b public.books%rowtype;
  v_bal jsonb;
begin
  perform public._require_role(p_book_id, 'viewer');
  select * into b from public.books where id = p_book_id;
  select coalesce(jsonb_object_agg(code, amt), '{}'::jsonb) into v_bal
  from (
    select a.code,
           sum(case when a.kind = 'asset' then l.debit_paise - l.credit_paise
                    else l.credit_paise - l.debit_paise end)::bigint as amt
    from public.journal_lines l
    join public.journal_entries e on e.id = l.entry_id and e.status = 'posted' and e.entry_type = 'opening'
    join public.accounts a on a.id = l.account_id
    where e.book_id = p_book_id
      and a.role in ('bank', 'cash', 'loan_receivable', 'loan_payable', 'cc_payable')
    group by a.code
  ) s
  where amt <> 0;
  return jsonb_build_object('as_of', b.opening_as_of, 'setup_done', b.opening_setup_done, 'balances', v_bal);
end $$;

create function public.add_bank_account(
  p_book_id uuid, p_name text, p_bank_name text default null,
  p_last4 text default null, p_opening_paise bigint default 0
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_slug text;
  v_code text;
  v_i int := 2;
  v_last4 text := nullif(right(regexp_replace(coalesce(p_last4, ''), '\D', '', 'g'), 4), '');
  v_id uuid;
  v_as_of date;
begin
  perform public._require_role(p_book_id, 'editor');
  if v_name = '' or char_length(v_name) > 80 then
    raise exception 'Enter a bank account name (1-80 characters)' using errcode = '23514';
  end if;
  if coalesce(p_opening_paise, 0) < 0 then
    raise exception 'Opening balance cannot be negative' using errcode = '23514';
  end if;
  if v_last4 is not null and char_length(v_last4) <> 4 then
    v_last4 := null;
  end if;

  v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  if v_slug = '' then
    v_slug := 'account';
  end if;
  v_code := 'bank:' || v_slug;
  while exists (select 1 from public.accounts where book_id = p_book_id and code = v_code) loop
    v_code := 'bank:' || v_slug || '-' || v_i;
    v_i := v_i + 1;
  end loop;

  insert into public.accounts (book_id, code, name, kind, role, bank_name, last4)
  values (p_book_id, v_code, v_name, 'asset', 'bank', nullif(btrim(coalesce(p_bank_name, '')), ''), v_last4)
  returning id into v_id;

  if coalesce(p_opening_paise, 0) > 0 then
    select coalesce(opening_as_of, current_date) into v_as_of from public.books where id = p_book_id;
    perform public._post_entry(
      p_book_id,
      jsonb_build_object('type', 'opening', 'date', v_as_of, 'channel', 'Bank', 'note', 'Opening balance: ' || v_name,
        'lines', jsonb_build_array(
          jsonb_build_object('account', v_code, 'debit_paise', p_opening_paise),
          jsonb_build_object('account', 'opening_equity', 'credit_paise', p_opening_paise))),
      null, true);
  end if;

  perform public._audit(p_book_id, 'account', 'Added bank account ' || v_name);
  return jsonb_build_object('id', v_id, 'code', v_code, 'name', v_name);
end $$;

-- Custom income source or expense category.
create function public.add_account(p_book_id uuid, p_kind text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_code text;
  v_id uuid;
begin
  perform public._require_role(p_book_id, 'editor');
  if p_kind not in ('income', 'expense') then
    raise exception 'Only income sources and expense categories can be added' using errcode = '23514';
  end if;
  if v_name = '' or char_length(v_name) > 80 then
    raise exception 'Enter a name between 1 and 80 characters' using errcode = '23514';
  end if;
  if exists (select 1 from public.accounts
             where book_id = p_book_id and kind = p_kind and lower(btrim(name)) = lower(v_name)) then
    raise exception 'That % already exists', case p_kind when 'income' then 'income source' else 'category' end
      using errcode = '23505';
  end if;
  v_code := p_kind || ':' || v_name;
  insert into public.accounts (book_id, code, name, kind) values (p_book_id, v_code, v_name, p_kind)
  returning id into v_id;
  perform public._audit(p_book_id, 'account', 'Added ' || p_kind || ' ' || v_name);
  return jsonb_build_object('id', v_id, 'code', v_code, 'name', v_name);
end $$;

create function public.rename_account(
  p_account_id uuid, p_name text, p_bank_name text default null, p_last4 text default null
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a public.accounts%rowtype;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_last4 text := nullif(right(regexp_replace(coalesce(p_last4, ''), '\D', '', 'g'), 4), '');
begin
  select * into a from public.accounts where id = p_account_id;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  perform public._require_role(a.book_id, 'editor');
  if v_name = '' or char_length(v_name) > 80 then
    raise exception 'Enter a name between 1 and 80 characters' using errcode = '23514';
  end if;
  if v_last4 is not null and char_length(v_last4) <> 4 then
    v_last4 := null;
  end if;
  update public.accounts
     set name = v_name,
         bank_name = case when a.role = 'bank' then nullif(btrim(coalesce(p_bank_name, '')), '') else null end,
         last4 = case when a.role = 'bank' then v_last4 else null end
   where id = p_account_id;
end $$;

create function public.set_account_archived(p_account_id uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a public.accounts%rowtype;
begin
  select * into a from public.accounts where id = p_account_id;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  perform public._require_role(a.book_id, 'editor');
  if p_archived then
    if a.code = 'bank' or (a.role is not null and a.role <> 'bank') or a.kind = 'equity' then
      raise exception 'System accounts cannot be archived' using errcode = '42501';
    end if;
    if public._account_balance(a.id) <> 0 then
      raise exception 'Only accounts with a zero balance can be archived' using errcode = '23514';
    end if;
  end if;
  update public.accounts set archived = p_archived where id = p_account_id;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Data management (Settings -> Data Management)
--    mode: 'samples'      remove demo / self-test entries only
--          'transactions' remove every transaction + reconciliations + audit, keep openings
--          'factory'      remove everything, custom accounts, openings (owner only)
-- ---------------------------------------------------------------------------

create function public.reset_book(p_book_id uuid, p_mode text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n_entries int := 0;
  n_recs int := 0;
  n_accounts int := 0;
begin
  perform public._require_role(p_book_id, 'owner');
  if p_mode not in ('samples', 'transactions', 'factory') then
    raise exception 'Unknown reset mode "%"', p_mode using errcode = '22023';
  end if;
  perform 1 from public.books where id = p_book_id for update;
  perform set_config('zbook.hard_delete', 'on', true);

  if p_mode = 'samples' then
    delete from public.reconciliation_items
     where entry_id in (select id from public.journal_entries
                         where book_id = p_book_id and origin in ('self-test', 'sample'));
    delete from public.journal_entries
     where book_id = p_book_id and origin in ('self-test', 'sample');
    get diagnostics n_entries = row_count;
  else
    delete from public.reconciliations where book_id = p_book_id;
    get diagnostics n_recs = row_count;
    delete from public.journal_entries
     where book_id = p_book_id and (p_mode = 'factory' or entry_type <> 'opening');
    get diagnostics n_entries = row_count;
    delete from public.audit_log where book_id = p_book_id;
  end if;

  if p_mode = 'factory' then
    delete from public.accounts
     where book_id = p_book_id
       and code not in ('bank', 'cash', 'loan_receivable', 'cc_payable', 'loan_payable', 'opening_equity',
                        'income', 'income:Wages', 'income:Business Profit',
                        'income:Freelance / Consulting', 'income:Other Income',
                        'food', 'fuel', 'groceries', 'bills', 'misc');
    get diagnostics n_accounts = row_count;
    update public.accounts set archived = false, bank_name = null, last4 = null
     where book_id = p_book_id and code = 'bank';
    update public.books set opening_as_of = null, opening_setup_done = false where id = p_book_id;
  end if;

  perform set_config('zbook.hard_delete', 'off', true);
  if p_mode = 'samples' then
    perform public._audit(p_book_id, 'reset', 'Removed sample entries');
  end if;
  return jsonb_build_object('mode', p_mode, 'entries_deleted', n_entries,
                            'reconciliations_deleted', n_recs, 'accounts_deleted', n_accounts);
exception when others then
  perform set_config('zbook.hard_delete', 'off', true);
  raise;
end $$;

-- ---------------------------------------------------------------------------
-- 10. Bank reconciliation persistence
--     Matching logic stays in the app (lib/reconciliation.ts). The database
--     enforces the hard rules: no overlapping periods, no re-clearing an
--     already-reconciled entry, difference must be exactly zero, new "post"
--     lines are posted atomically with the reconciliation.
--
--   p_items: [ {"key":"...","reference":"...","action":"cleared","entry_id":"<uuid>"},
--              {"key":"...","reference":"...","action":"post","entry":{<post_entry payload>}},
--              {"key":"...","reference":"...","action":"skip"} ]
-- ---------------------------------------------------------------------------

create function public.record_reconciliation(
  p_book_id uuid, p_account_code text, p_start date, p_end date,
  p_stmt_opening_paise bigint, p_stmt_closing_paise bigint,
  p_cleared_balance_paise bigint, p_difference_paise bigint, p_items jsonb
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.books%rowtype;
  acc public.accounts%rowtype;
  v_id uuid := gen_random_uuid();
  item jsonb;
  v_action text;
  v_entry uuid;
  v_cleared int := 0;
begin
  perform public._require_role(p_book_id, 'editor');
  select * into b from public.books where id = p_book_id for update;

  select * into acc from public.accounts where book_id = p_book_id and code = coalesce(p_account_code, 'bank');
  if not found or acc.role <> 'bank' then
    raise exception 'Choose a bank account to reconcile' using errcode = '23514';
  end if;
  if p_start is null or p_end is null or p_start > p_end then
    raise exception 'Choose a valid statement start and end date' using errcode = '23514';
  end if;
  if b.opening_as_of is not null and p_start < b.opening_as_of then
    raise exception 'The statement starts before your opening balances as-of date' using errcode = '23514';
  end if;
  if coalesce(p_difference_paise, -1) <> 0 then
    raise exception 'The unreconciled difference must be exactly zero' using errcode = '23514';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Items must be a JSON array' using errcode = '22023';
  end if;
  if exists (select 1 from public.reconciliations r
             where r.book_id = p_book_id and r.account_id = acc.id and r.status = 'completed'
               and r.stmt_start <= p_end and r.stmt_end >= p_start) then
    raise exception 'This period overlaps a completed reconciliation. Reopen that summary first.'
      using errcode = '23P01';
  end if;

  insert into public.reconciliations
    (id, book_id, account_id, stmt_start, stmt_end, stmt_opening_paise, stmt_closing_paise,
     cleared_balance_paise, difference_paise)
  values (v_id, p_book_id, acc.id, p_start, p_end, p_stmt_opening_paise, p_stmt_closing_paise,
          p_cleared_balance_paise, 0);

  for item in select value from jsonb_array_elements(p_items) loop
    v_action := item ->> 'action';
    v_entry := null;
    if v_action = 'cleared' then
      v_entry := (item ->> 'entry_id')::uuid;
      if not exists (
        select 1 from public.journal_entries e
        join public.journal_lines l on l.entry_id = e.id and l.account_id = acc.id
        where e.id = v_entry and e.book_id = p_book_id and e.status = 'posted') then
        raise exception 'Cleared entry % is not a posted entry of this bank account', v_entry using errcode = '23514';
      end if;
      if public._entry_reconciled(v_entry) then
        raise exception 'Entry % is already reconciled', v_entry using errcode = '23505';
      end if;
    elsif v_action = 'post' then
      if jsonb_typeof(item -> 'entry') is distinct from 'object' then
        raise exception 'A "post" item needs an "entry" payload' using errcode = '22023';
      end if;
      v_entry := public._post_entry(p_book_id, item -> 'entry');
      if not exists (select 1 from public.journal_lines where entry_id = v_entry and account_id = acc.id) then
        raise exception 'Posted entry must use the reconciled bank account' using errcode = '23514';
      end if;
    elsif v_action <> 'skip' or v_action is null then
      raise exception 'Unknown item action "%"', v_action using errcode = '22023';
    end if;

    if v_action <> 'skip' then
      v_cleared := v_cleared + 1;
    end if;
    insert into public.reconciliation_items (reconciliation_id, book_id, entry_id, line_key, reference, action)
    values (v_id, p_book_id, v_entry, coalesce(item ->> 'key', ''), coalesce(item ->> 'reference', ''), v_action);
  end loop;

  if v_cleared = 0 then
    raise exception 'Select at least one statement line to complete a reconciliation' using errcode = '23514';
  end if;

  perform public._audit(p_book_id, 'reconcile',
    format('Reconciled %s to %s (%s lines)', p_start, p_end, v_cleared));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Reports (SECURITY INVOKER: RLS applies, no explicit role check needed)
-- ---------------------------------------------------------------------------

create function public.account_balances(p_book_id uuid, p_from date default null, p_to date default null)
returns table (account_id uuid, code text, name text, kind text, role text, archived boolean, balance_paise bigint)
language sql stable set search_path = public, pg_temp as $$
  select a.id, a.code, a.name, a.kind, a.role, a.archived,
         coalesce(sum(case when a.kind in ('asset', 'expense') then l.debit_paise - l.credit_paise
                           else l.credit_paise - l.debit_paise end), 0)::bigint
  from public.accounts a
  left join (public.journal_lines l
             join public.journal_entries e
               on e.id = l.entry_id and e.status = 'posted'
              and (p_from is null or e.entry_date >= p_from)
              and (p_to is null or e.entry_date <= p_to))
         on l.account_id = a.id
  where a.book_id = p_book_id
  group by a.id
  order by case a.kind when 'asset' then 1 when 'liability' then 2 when 'equity' then 3
                       when 'income' then 4 else 5 end, a.name
$$;

create function public.book_summary(p_book_id uuid, p_month text default null)
returns table (
  total_assets_paise bigint, total_liabilities_paise bigint, net_worth_paise bigint,
  opening_equity_paise bigint, total_income_paise bigint, total_expense_paise bigint,
  net_pl_paise bigint, month_income_paise bigint, month_expense_paise bigint,
  month_net_pl_paise bigint, discrepancy_paise bigint, balanced boolean)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_from date;
  v_to date;
  v_a bigint; v_l bigint; v_eq bigint; v_inc bigint; v_exp bigint;
  m_inc bigint; m_exp bigint;
begin
  select coalesce(sum(balance_paise) filter (where kind = 'asset'), 0),
         coalesce(sum(balance_paise) filter (where kind = 'liability'), 0),
         coalesce(sum(balance_paise) filter (where kind = 'equity'), 0),
         coalesce(sum(balance_paise) filter (where kind = 'income'), 0),
         coalesce(sum(balance_paise) filter (where kind = 'expense'), 0)
    into v_a, v_l, v_eq, v_inc, v_exp
    from public.account_balances(p_book_id);

  if p_month is not null then
    if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'Month must look like 2026-12' using errcode = '22023';
    end if;
    v_from := (p_month || '-01')::date;
    v_to := (v_from + interval '1 month - 1 day')::date;
    select coalesce(sum(balance_paise) filter (where kind = 'income'), 0),
           coalesce(sum(balance_paise) filter (where kind = 'expense'), 0)
      into m_inc, m_exp
      from public.account_balances(p_book_id, v_from, v_to);
  end if;

  return query select v_a, v_l, v_a - v_l, v_eq, v_inc, v_exp, v_inc - v_exp,
                      m_inc, m_exp, case when p_month is null then null else m_inc - m_exp end,
                      v_a - (v_l + v_eq + v_inc - v_exp),
                      (v_a - (v_l + v_eq + v_inc - v_exp)) = 0;
end $$;

-- Money that left bank/cash per payment channel (transfers are not outflow).
create function public.channel_outflow(p_book_id uuid, p_month text default null)
returns table (channel text, outflow_paise bigint)
language sql stable set search_path = public, pg_temp as $$
  select c.channel, coalesce(sum(e.amount_paise), 0)::bigint
  from (values ('GPay'), ('PhonePe'), ('CRED'), ('Other UPI'), ('Bank'), ('Cash')) c (channel)
  left join public.journal_entries e
    on e.book_id = p_book_id and e.channel = c.channel and e.status = 'posted'
   and e.entry_type in ('expense', 'loan_given', 'loan_repayment', 'cc_settlement')
   and (p_month is null or to_char(e.entry_date, 'YYYY-MM') = p_month)
  group by c.channel
$$;

-- Independent verification, safe to run any time (e.g. a "Check books" button).
create function public.integrity_check(p_book_id uuid)
returns table (check_name text, ok boolean, detail text)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  n bigint;
  s record;
begin
  select count(*) into n from (
    select e.id from public.journal_entries e
    left join public.journal_lines l on l.entry_id = e.id
    where e.book_id = p_book_id
    group by e.id, e.amount_paise
    having coalesce(sum(l.debit_paise), 0) <> coalesce(sum(l.credit_paise), 0)
        or coalesce(sum(l.debit_paise), 0) <> e.amount_paise
  ) x;
  return query select 'Every entry is balanced', n = 0, n || ' unbalanced entries';

  select count(*) into n from (
    select e.id from public.journal_entries e
    join public.journal_lines l on l.entry_id = e.id
    where e.book_id = p_book_id and e.entry_type <> 'opening'
    group by e.id having count(*) <> 2
  ) x;
  return query select 'Every transaction has one debit and one credit', n = 0, n || ' malformed entries';

  select count(*) into n
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  join public.accounts a on a.id = l.account_id
  where e.book_id = p_book_id and a.kind in ('income', 'expense')
    and e.entry_type not in ('income', 'expense');
  return query select 'Loans, card bills, transfers and openings never touch P&L', n = 0, n || ' offending lines';

  select * into s from public.book_summary(p_book_id);
  return query select 'Assets = Liabilities + Equity + (Income - Expense)', s.balanced,
    'discrepancy ' || s.discrepancy_paise || ' paise';
end $$;

-- ---------------------------------------------------------------------------
-- 12. Row Level Security
-- ---------------------------------------------------------------------------

alter table public.books                enable row level security;
alter table public.book_members         enable row level security;
alter table public.accounts             enable row level security;
alter table public.journal_entries      enable row level security;
alter table public.journal_lines        enable row level security;
alter table public.reconciliations      enable row level security;
alter table public.reconciliation_items enable row level security;
alter table public.audit_log            enable row level security;

create policy books_select on public.books for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_book_member(id));
create policy books_insert on public.books for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy books_update on public.books for update to authenticated
  using (public.book_role(id) = 'owner') with check (public.book_role(id) = 'owner');
create policy books_delete on public.books for delete to authenticated
  using (public.book_role(id) = 'owner');

create policy members_select on public.book_members for select to authenticated
  using (public.is_book_member(book_id));
create policy accounts_select on public.accounts for select to authenticated
  using (public.is_book_member(book_id));
create policy entries_select on public.journal_entries for select to authenticated
  using (public.is_book_member(book_id));
create policy lines_select on public.journal_lines for select to authenticated
  using (public.is_book_member(book_id));
create policy recs_select on public.reconciliations for select to authenticated
  using (public.is_book_member(book_id));
create policy rec_items_select on public.reconciliation_items for select to authenticated
  using (public.is_book_member(book_id));
create policy audit_select on public.audit_log for select to authenticated
  using (public.is_book_member(book_id));

-- ---------------------------------------------------------------------------
-- 13. Privileges: read-only tables, RPC-only writes
-- ---------------------------------------------------------------------------

revoke all on all tables    in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on public.books, public.book_members, public.accounts, public.journal_entries,
                public.journal_lines, public.reconciliations, public.reconciliation_items,
                public.audit_log to authenticated;
grant insert (name, mode, currency), update (name), delete on public.books to authenticated;

grant execute on function
  public.book_role(uuid), public.is_book_member(uuid),
  public.post_entry(uuid, jsonb), public.post_entries(uuid, jsonb),
  public.void_entry(uuid, text, boolean), public.edit_entry(uuid, jsonb, boolean),
  public.set_opening_balances(uuid, date, jsonb), public.get_opening_balances(uuid),
  public.add_bank_account(uuid, text, text, text, bigint), public.add_account(uuid, text, text),
  public.rename_account(uuid, text, text, text), public.set_account_archived(uuid, boolean),
  public.reset_book(uuid, text),
  public.record_reconciliation(uuid, text, date, date, bigint, bigint, bigint, bigint, jsonb),
  public.account_balances(uuid, date, date), public.book_summary(uuid, text),
  public.channel_outflow(uuid, text), public.integrity_check(uuid)
to authenticated;
