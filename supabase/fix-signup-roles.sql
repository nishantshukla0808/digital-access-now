-- ============================================================
-- SIGNUP ROLE HARDENING
-- Run once in the Supabase SQL Editor. Safe to run more than once.
--
-- 1. handle_new_user(): a new portal account can only start as
--    CHAPTER or VOLUNTEER. Any other requested role becomes VOLUNTEER.
--    ADMIN is granted later by an existing admin, never at signup.
--    Everything else matches supabase/add-website-users.sql (the gated
--    version): same website gate, same DAN-{ROLE}-{YEAR}-{SERIAL} IDs,
--    same roles[] handling, same ON CONFLICT guard.
-- 2. Drops add_role_to_user / remove_role_from_user. Nothing in the app
--    calls them (no .rpc() anywhere), and they had no caller check.
--
-- Existing users are NOT touched.
-- ============================================================

create or replace function public.handle_new_user()
returns trigger as $$
declare
  new_custom_id text;
  user_role text;
  current_year text;
  serial_num text;
begin
  -- WEBSITE GATE: website visitors are not portal users (their profile
  -- lives in public.website_users, created by the app).
  if coalesce(new.raw_user_meta_data->>'account_type', '') = 'website' then
    return new;
  end if;

  -- Only the two self-service roles are accepted from signup metadata.
  user_role := upper(coalesce(new.raw_user_meta_data->>'role', 'VOLUNTEER'));
  if user_role not in ('CHAPTER', 'VOLUNTEER') then
    user_role := 'VOLUNTEER';
  end if;

  current_year := extract(year from now())::text;
  serial_num := nextval('custom_id_seq')::text;

  if user_role = 'CHAPTER' then
    new_custom_id := 'DAN-CH-' || current_year || '-' || serial_num;
  else
    new_custom_id := 'DAN-VOL-' || current_year || '-' || serial_num;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'users'
      and column_name = 'roles'
  ) then
    insert into public.users (id, custom_id, email, role, roles, full_name)
    values (new.id, new_custom_id, new.email, user_role, ARRAY[user_role],
            new.raw_user_meta_data->>'full_name')
    on conflict (id) do nothing;
  else
    insert into public.users (id, custom_id, email, role, full_name)
    values (new.id, new_custom_id, new.email, user_role,
            new.raw_user_meta_data->>'full_name')
    on conflict (id) do nothing;
  end if;

  return new;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

drop function if exists public.add_role_to_user(uuid, text);
drop function if exists public.remove_role_from_user(uuid, text);

-- Check: should return 0 rows.
select proname from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('add_role_to_user', 'remove_role_from_user');
