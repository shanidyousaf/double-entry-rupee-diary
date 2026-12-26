-- =============================================================================
-- Zbook: delete my account (Google Play "account deletion" requirement).
--
-- A signed-in user can erase their login and ALL their cloud data in one call:
-- books they own (entries, lines, reconciliations, accounts, audit log), their
-- memberships and their entitlement row all go with the auth user (cascade).
-- Never plan-gated: deleting data must always be possible, even after a trial ends.
-- The caller must pass the literal confirmation 'DELETE' so it can't fire by accident.
-- Local data on the device is separate and is cleared by the app / uninstall.
-- =============================================================================

create function public.delete_my_account(p_confirm text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if p_confirm is distinct from 'DELETE' then
    raise exception 'Type DELETE to confirm' using errcode = '22023';
  end if;
  -- immutable ledger tables allow removal only while this flag is on (transaction-local)
  perform set_config('zbook.hard_delete', 'on', true);
  delete from auth.users where id = uid;
  perform set_config('zbook.hard_delete', 'off', true);
exception when others then
  perform set_config('zbook.hard_delete', 'off', true);
  raise;
end $$;

revoke all on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
