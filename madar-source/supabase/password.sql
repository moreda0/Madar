-- مدار: the owner gives someone a new password when they forget theirs. Run after sync.sql. Safe to run again.
-- Emails can't do it: Supabase's own mail only reaches the project's team, and a sign-in email here may not be a real mailbox.
-- To take it out: drop function public.reset_password(text);

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- a temporary password, shown once. It ends every open session of that person, and the app asks them for their own
-- password as soon as they sign in with it (temp_password, cleared by setNewPassword in src/lib/sync.ts)
create or replace function public.reset_password(p_email text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  who uuid;
  pass text;
begin
  if not is_owner() then raise exception 'owner-only' using errcode = '42501'; end if;
  select user_id into who from workspace_members where email = lower(trim(p_email)) and role <> 'owner';
  if who is null then raise exception 'not-joined' using errcode = 'P0001'; end if;
  -- easy to read out and type: no letters or digits that look alike
  select string_agg(substr(case when i <= 6 then 'abcdefghjkmnpqrstuvwxyz' else '23456789' end,
    1 + get_byte(b, i - 1) % (case when i <= 6 then 23 else 8 end), 1) || case when i = 6 then '-' else '' end, '' order by i)
    into pass from (select gen_random_bytes(10) b) r, generate_series(1, 10) i;
  update auth.users set encrypted_password = crypt(pass, gen_salt('bf', 10)), updated_at = now(),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || '{"temp_password": true}' where id = who;
  if not found then raise exception 'not-joined' using errcode = 'P0001'; end if;
  delete from auth.sessions where user_id = who;
  return pass;
end $$;
revoke all on function public.reset_password(text) from public, anon, authenticated;
grant execute on function public.reset_password(text) to authenticated;
