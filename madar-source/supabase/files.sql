-- مدار: files on tasks, kept in the company's own Odoo. Run after sync.sql. The madar-files function does the work.
-- Only the list of files is here. The files themselves are in Odoo (ir.attachment).

-- where each company's files go. Apart from odoo_connections on purpose: linking files must not start pulling attendance.
-- Only the server (service role) can read it: no policies, so the keys never reach a browser.
create table if not exists public.file_stores (
  company_id text primary key,   -- Madar company id
  url        text not null,
  db         text not null default '',
  login      text not null,
  api_key    text not null,
  key_at     timestamptz not null default now(), -- when the key was typed (Odoo 19 keys expire)
  last_error jsonb,              -- {at, error, detail}, gone after the next success
  updated_at timestamptz not null default now()
);
create table if not exists public.task_files (
  id          uuid primary key default gen_random_uuid(),
  task_id     text not null,
  company_id  text not null,     -- whose Odoo it is in, even if the task moves to another company later
  name        text not null,
  mime        text not null,
  size        bigint not null,
  uploaded_by text not null,     -- Madar person
  odoo_id     bigint not null,   -- ir.attachment
  at          timestamptz not null default now()
);
create index if not exists task_files_task_idx on public.task_files (task_id, at);
alter table public.file_stores enable row level security;
alter table public.task_files enable row level security;
revoke all on public.file_stores, public.task_files from public, anon, authenticated;
grant all on public.file_stores, public.task_files to service_role;

-- a task's files and what the person asking may do with them. Adding follows commenting: whoever may edit the task,
-- the person doing it, and owners of its steps. Removing: whoever put the file there, and the company's admin
create or replace function private.files_of(p_task text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t jsonb; me text := private.me(); c text; role text; admin boolean; may boolean;
begin
  select data into t from records where kind = 'tasks' and id = p_task and not deleted;
  c := t ->> 'companyId'; role := private.role_of(me, c);
  admin := is_owner() or coalesce(role = 'admin', false);
  may := admin or (role is not null and coalesce(
    t ->> 'creatorId' = me or t ->> 'assigneeId' = me or c || ':' || me = any (private.step_people(t))
    or (role = 'manager' and (coalesce(t ->> 'unitId' = any (private.my_units()), false) or coalesce(c || ':' || (t ->> 'assigneeId') = any (private.my_people()), false))), false));
  return jsonb_build_object(
    'on', exists (select 1 from file_stores where company_id = c),
    'canAdd', may, 'me', me,
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'userId', f.uploaded_by, 'at', f.at,
      'canDelete', admin or (role is not null and f.uploaded_by = me)) order by f.at, f.id), '[]') from task_files f where f.task_id = p_task));
end $$;

-- what the app and the function call, as the person asking: the select below goes through records_read,
-- so a file is seen by exactly the people who see its task
create or replace function public.task_files_of(p_task text) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
begin
  if not exists (select 1 from records where kind = 'tasks' and id = p_task and not deleted) then raise exception 'forbidden' using errcode = '42501'; end if;
  return private.files_of(p_task);
end $$;

revoke all on function private.files_of(text), public.task_files_of(text) from public, anon, authenticated;
grant execute on function private.files_of(text), public.task_files_of(text) to authenticated;
