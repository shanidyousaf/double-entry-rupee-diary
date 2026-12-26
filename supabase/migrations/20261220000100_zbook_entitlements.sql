-- =============================================================================
-- Zbook: Cloud Sync entitlements + entry listing
--
--   * Free plan  = local-first (browser storage + JSON backup). No cloud writes.
--   * Cloud Sync = 30-day trial for every new account, then an active Pro plan.
--   * Enforced in the database (not just the UI):
--       - creating a cloud book needs an active entitlement (RLS)
--       - every write RPC (post/edit/void/opening/accounts/reconcile) needs the
--         BOOK OWNER's entitlement to be active  -> SQLSTATE ZB002
--       - reads, exports, reset_book() and deleting the book/account always work,
--         so a lapsed plan never holds anyone's data hostage.
--   * Users can read their own entitlement but never write it. Only the service
--     role (e.g. a payment webhook) can set plan = 'pro'.
-- =============================================================================

create table public.entitlements (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  plan           text not null default 'free' check (plan in ('free', 'pro')),
  trial_ends_at  timestamptz,
  pro_until      timestamptz,        -- null with plan = 'pro' means no expiry
  updated_at     timestamptz not null default now()
);
alter table public.entitlements enable row level security;
create policy entitlements_select_own on public.entitlements for select to authenticated
  using (user_id = (select auth.uid()));

create function public._touch_entitlement() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger entitlements_touch before update on public.entitlements
  for each row execute function public._touch_entitlement();

-- Internal: is the given user entitled right now?
create function public._has_sync(p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select (e.plan = 'pro' and (e.pro_until is null or e.pro_until > now()))
           or coalesce(e.trial_ends_at > now(), false)
    from public.entitlements e
    where e.user_id = p_user
  ), false)
$$;

-- Public: the signed-in user's own status (used by RLS and by the app).
create function public.has_cloud_sync() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public._has_sync(auth.uid())
$$;

-- Every new account starts with a 30-day Cloud Sync trial. Never blocks sign-up.
create function public._new_user_entitlement() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.entitlements (user_id, plan, trial_ends_at)
  values (new.id, 'free', now() + interval '30 days')
  on conflict (user_id) do nothing;
  return new;
exception when others then
  return new;
end $$;

create trigger zbook_new_user_entitlement after insert on auth.users
  for each row execute function public._new_user_entitlement();

-- Existing accounts get the same 30 days from today.
insert into public.entitlements (user_id, plan, trial_ends_at)
select id, 'free', now() + interval '30 days' from auth.users
on conflict (user_id) do nothing;

-- Write RPCs ask for 'editor'; reads ask for 'viewer'; reset/delete ask for 'owner'.
-- Only the 'editor' (write) level is gated, so reads/exports/deletes never lock.
create or replace function public._require_role(p_book uuid, p_min text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r text;
  have int;
  need int;
  v_owner uuid;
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
  if p_min = 'editor' then
    select owner_id into v_owner from public.books where id = p_book;
    if not public._has_sync(v_owner) then
      raise exception 'Cloud Sync needs an active Zbook Pro plan'
        using errcode = 'ZB002', hint = 'Your data stays readable and can be exported';
    end if;
  end if;
end $$;

drop policy books_insert on public.books;
create policy books_insert on public.books for insert to authenticated
  with check (owner_id = (select auth.uid()) and public.has_cloud_sync());

-- All posted entries with their lines in ONE call (paged), openings excluded.
create function public.list_entries(
  p_book_id uuid,
  p_ids uuid[] default null,
  p_include_void boolean default false,
  p_limit integer default 1000,
  p_offset integer default 0
) returns table (
  id uuid, entry_type text, entry_date date, channel text, amount_paise bigint,
  note text, origin text, client_ref text, status text, supersedes_id uuid,
  created_at timestamptz, lines jsonb)
language sql stable set search_path = public, pg_temp as $$
  select e.id, e.entry_type, e.entry_date, e.channel, e.amount_paise, e.note, e.origin,
         e.client_ref, e.status, e.supersedes_id, e.created_at,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'account', a.code, 'debit_paise', l.debit_paise, 'credit_paise', l.credit_paise)
                 order by l.id), '[]'::jsonb)
            from public.journal_lines l
            join public.accounts a on a.id = l.account_id
           where l.entry_id = e.id)
  from public.journal_entries e
  where e.book_id = p_book_id
    and (p_ids is null or e.id = any (p_ids))
    and (p_include_void or e.status = 'posted')
    and e.entry_type <> 'opening'
  order by e.entry_date, e.created_at, e.seq
  limit least(greatest(p_limit, 1), 1000)
  offset greatest(p_offset, 0)
$$;

-- Privileges for the new objects (the platform grants new functions to everyone by default).
revoke all on public.entitlements from public, anon, authenticated;
grant select on public.entitlements to authenticated;
revoke all on function
  public._has_sync(uuid), public.has_cloud_sync(), public._new_user_entitlement(),
  public._touch_entitlement(), public.list_entries(uuid, uuid[], boolean, integer, integer)
from public, anon, authenticated;
grant execute on function
  public.has_cloud_sync(), public.list_entries(uuid, uuid[], boolean, integer, integer)
to authenticated;
