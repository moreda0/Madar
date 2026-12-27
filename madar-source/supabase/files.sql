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

-- "needs a photo" (needsPhoto): someone doing the work put a photo on the task. With nobody on it, any photo counts
create or replace function private.has_proof(t jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from task_files f where f.task_id = t ->> 'id' and f.mime like 'image/%'
    and (t ->> 'assigneeId' is null or f.uploaded_by = t ->> 'assigneeId' or (t ->> 'companyId') || ':' || f.uploaded_by = any (private.step_people(t))))
$$;

-- such a task can't be handed in or closed without it, whichever way the change comes. A company with no Odoo
-- linked has nowhere to put a photo, so nothing is asked there
create or replace function private.need_photo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from file_stores where company_id = new.data ->> 'companyId') and not private.has_proof(new.data) then perform private.no('needs-photo'); end if;
  return new;
end $$;
drop trigger if exists need_photo on public.records;
create trigger need_photo before update on public.records for each row
  when (new.kind = 'tasks' and not new.deleted and new.data -> 'needsPhoto' = 'true' and new.data ->> 'status' in ('review', 'done') and new.data ->> 'status' is distinct from old.data ->> 'status')
  execute function private.need_photo();

-- companies of mine whose Odoo is linked: the new-task form offers "needs a photo" only there
create or replace function public.file_companies() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(company_id), '{}') from file_stores where is_owner() or company_id = any (private.my_companies())
$$;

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
    'canAdd', may, 'me', me, 'proof', private.has_proof(t),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'userId', f.uploaded_by, 'at', f.at,
      'canDelete', admin or (role is not null and f.uploaded_by = me
        -- the photo a task was handed in with stays
        and not coalesce(t -> 'needsPhoto' = 'true' and t ->> 'status' in ('review', 'done') and f.mime like 'image/%', false))) order by f.at, f.id), '[]') from task_files f where f.task_id = p_task));
end $$;

-- what the app and the function call, as the person asking: the select below goes through records_read,
-- so a file is seen by exactly the people who see its task
create or replace function public.task_files_of(p_task text) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
begin
  if not exists (select 1 from records where kind = 'tasks' and id = p_task and not deleted) then raise exception 'forbidden' using errcode = '42501'; end if;
  return private.files_of(p_task);
end $$;

revoke all on function private.files_of(text), private.has_proof(jsonb), private.need_photo(), public.file_companies(), public.task_files_of(text) from public, anon, authenticated;
grant execute on function private.files_of(text), public.file_companies(), public.task_files_of(text) to authenticated;
