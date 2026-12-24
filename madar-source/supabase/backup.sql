-- مدار: a copy of the data every night, kept inside the database. Run after sync.sql. Safe to run again.
-- It undoes mistakes (something deleted or overwritten). It is gone if the whole project is, so the owner also
-- downloads a file once a week (BackupCard in the app).
-- To take it out: select cron.unschedule('madar-backup');
--   drop function public.list_backups(), public.get_backup(bigint), public.backup_now(), private.backup();
--   drop table private.backups; -- deletes the copies

create table if not exists private.backups (
  id    bigint generated always as identity primary key,
  at    timestamptz not null default now(),
  count int not null,
  data  jsonb not null
);
alter table private.backups enable row level security; -- no policies: only the functions below read it
revoke all on private.backups from public, anon, authenticated;

-- every copy of the last 14 days, then the last one of each week up to 60 days. Alerts are left out: they come and go
create or replace function private.backup() returns bigint
language plpgsql security definer set search_path = public as $$
declare made bigint;
begin
  -- emptied on purpose or by mistake: an empty copy is no use, and it must not push the good ones out
  if not exists (select 1 from records where kind = 'users' and not deleted) then return null; end if;
  insert into private.backups (count, data)
    select sum(n), jsonb_object_agg(kind, items)
    from (select kind, count(*) n, jsonb_agg(data order by id) items from records where not deleted and kind <> 'notifications' group by kind) k
    returning id into made;
  delete from private.backups b where b.at < now() - interval '60 days'
    or (b.at < now() - interval '14 days' and exists (
      select 1 from private.backups later where date_trunc('week', later.at) = date_trunc('week', b.at) and (later.at, later.id) > (b.at, b.id)));
  return made;
end $$;
revoke all on function private.backup() from public, anon, authenticated;

create or replace function public.list_backups() returns table (id bigint, at timestamptz, count int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'owner-only' using errcode = '42501'; end if;
  return query select b.id, b.at, b.count from private.backups b order by b.at desc, b.id desc;
end $$;

-- the same shape as the file the app downloads (parseBackup in src/lib/sync.ts)
create or replace function public.get_backup(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'owner-only' using errcode = '42501'; end if;
  return (select jsonb_build_object('app', 'madar', 'version', 2, 'exportedAt', b.at,
    'data', '{"users": [], "companies": []}'::jsonb || b.data) from private.backups b where b.id = p_id);
end $$;

create or replace function public.backup_now() returns bigint
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'owner-only' using errcode = '42501'; end if;
  return private.backup();
end $$;
revoke all on function public.list_backups(), public.get_backup(bigint), public.backup_now() from public, anon, authenticated;
grant execute on function public.list_backups(), public.get_backup(bigint), public.backup_now() to authenticated;

-- 00:30 in Cairo in winter, 01:30 in summer
create extension if not exists pg_cron;
select cron.unschedule('madar-backup') where exists (select 1 from cron.job where jobname = 'madar-backup');
select cron.schedule('madar-backup', '30 22 * * *', $$ select private.backup() $$);

-- the first copy, now
select private.backup() where not exists (select 1 from private.backups);
