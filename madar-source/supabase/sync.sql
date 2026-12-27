-- مدار: online sync + permissions (Supabase → SQL Editor → New query → Run)
-- One Supabase project = one Madar workspace (all of your companies).
--
-- Safe to run on a new project and on one that already has data: running it again upgrades the
-- rules and keeps every record. Put the new version of the site online first, then run this.
--
--  * The app reads `records` directly, and row level security decides which rows each person gets.
--  * The app never writes to `records` directly. It calls push_records(), which checks every row
--    against the person's role and merges it with what other people changed meanwhile.
--  * The server functions (service role) are not limited by any of this.

create schema if not exists private; -- helpers live here, out of reach of the public API

-- ---------- tables ----------

-- people allowed into this workspace, by email. An account is tied to its row once (user_id), with an invite code.
create table if not exists public.workspace_members (
  email      text primary key check (email = lower(email)),
  user_id    uuid,
  role       text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now()
);
alter table public.workspace_members add column if not exists invite_code text;
alter table public.workspace_members add column if not exists code_tries int not null default 0;

-- every synced record: kind = 'tasks' | 'companies' | 'users' | …
create table if not exists public.records (
  kind       text not null,
  id         text not null,
  data       jsonb not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (kind, id)
);
alter table public.records add column if not exists created_by uuid;
alter table public.records add column if not exists deleted_with text; -- the company whose removal took this row with it
create index if not exists records_updated_idx on public.records (updated_at);
create index if not exists records_company_idx on public.records ((data ->> 'companyId'), kind);
create index if not exists records_user_idx    on public.records ((data ->> 'userId'), kind);
create index if not exists records_task_idx    on public.records ((data ->> 'taskId')) where kind = 'notifications';
create index if not exists records_receipt_idx on public.records ((coalesce(data ->> 'taskId', data ->> 'postId'))) where kind = 'receipts';
create index if not exists records_meeting_idx on public.records ((data ->> 'meetingId')) where kind = 'tasks';
create index if not exists records_email_idx   on public.records (lower(data ->> 'email')) where kind = 'users';

-- the attendance code of each company. Never sent to devices, except to that company's admins
create table if not exists private.company_secrets (company_id text primary key, qr_secret text not null);
create table if not exists private.qr_tries (uid uuid not null, company_id text not null, ok boolean not null, at timestamptz not null default now());
create index if not exists qr_tries_idx on private.qr_tries (uid, at);
revoke all on all tables in schema private from public, anon, authenticated;

-- ---------- who is asking ----------

create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from workspace_members where user_id = auth.uid())
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from workspace_members where user_id = auth.uid() and role = 'owner')
$$;

-- the Madar person behind this account
create or replace function private.me() returns text
language sql stable security definer set search_path = public as $$
  select r.id from workspace_members m join records r on r.kind = 'users' and not r.deleted and lower(r.data ->> 'email') = m.email
  where m.user_id = auth.uid() order by r.id limit 1
$$;

create or replace function private.role_of(p_user text, p_company text) returns text
language sql stable security definer set search_path = public as $$
  select data ->> 'role' from records where kind = 'memberships' and id = p_user || ':' || p_company and not deleted
$$;

create or replace function private.my_companies() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(data ->> 'companyId'), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'userId' = private.me()
$$;

create or replace function private.my_admin_companies() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(data ->> 'companyId'), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'userId' = private.me() and data ->> 'role' = 'admin'
$$;

-- units I manage: the ones with my name on them plus my own unit, with everything below. Only counts for the role "manager"
create or replace function private.my_units() returns text[]
language sql stable security definer set search_path = public as $$
  with recursive mine as (
    select data ->> 'companyId' as c, data ->> 'unitId' as u from records
    where kind = 'memberships' and not deleted and data ->> 'userId' = private.me() and data ->> 'role' = 'manager'
  ), tree as (
    select r.id from records r join mine on r.data ->> 'companyId' = mine.c
    where r.kind = 'units' and not r.deleted and (r.id = mine.u or r.data ->> 'managerId' = private.me())
    union
    select r.id from records r join tree on r.data ->> 'parentId' = tree.id where r.kind = 'units' and not r.deleted
  )
  select coalesce(array_agg(id), '{}') from tree
$$;

-- "company:person" for everyone I lead: the whole company for an admin, my units for a manager. Never myself
create or replace function private.my_people() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg((data ->> 'companyId') || ':' || (data ->> 'userId')), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'userId' <> private.me()
    and (data ->> 'companyId' = any (private.my_admin_companies()) or data ->> 'unitId' = any (private.my_units()))
$$;

-- companies I see all of: the ones I run, and the ones I only watch (role "viewer")
create or replace function private.my_seen_companies() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(data ->> 'companyId'), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'userId' = private.me() and data ->> 'role' in ('admin', 'viewer')
$$;

-- "company:person" for everyone whose records I may read. my_people() decides what I may change, so a viewer is not in it
create or replace function private.my_seen_people() returns text[]
language sql stable security definer set search_path = public as $$
  select private.my_people() || coalesce(array_agg((data ->> 'companyId') || ':' || (data ->> 'userId')), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'userId' <> private.me() and data ->> 'companyId' = any (private.my_seen_companies())
$$;

-- "company:person" for the colleagues I may ask for work without leading them: everyone else in the
-- company, whatever their role. A viewer can be asked but asks nobody. It gives no sight of their other work
create or replace function private.my_peers() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg((p.data ->> 'companyId') || ':' || (p.data ->> 'userId')), '{}') from records me join records p on p.data ->> 'companyId' = me.data ->> 'companyId'
  where me.kind = 'memberships' and not me.deleted and me.data ->> 'userId' = private.me() and me.data ->> 'role' in ('employee', 'manager')
    and p.kind = 'memberships' and not p.deleted and p.data ->> 'userId' <> private.me()
$$;

create or replace function private.my_coworkers() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct data ->> 'userId'), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'companyId' = any (private.my_companies())
$$;

-- meetings I got work from
create or replace function private.my_meetings() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct data ->> 'meetingId'), '{}') from records
  where kind = 'tasks' and not deleted and data ? 'meetingId' and data ->> 'assigneeId' = private.me()
$$;

-- "company:person" for whoever owns a step of this task
create or replace function private.step_people(p_task jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg((p_task ->> 'companyId') || ':' || (x #>> '{}')), '{}') from jsonb_path_query(p_task, '$.subtasks[*].assigneeId') x where jsonb_typeof(x) = 'string'
$$;

-- "company:person" for everyone whose finished work I review (their membership names me), while I'm in that company
create or replace function private.my_reviewed() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg((data ->> 'companyId') || ':' || (data ->> 'userId')), '{}') from records
  where kind = 'memberships' and not deleted and data ->> 'reviewerId' = private.me() and data ->> 'userId' <> private.me()
    and data ->> 'companyId' = any (private.my_companies())
$$;

-- work given to someone by whoever leads them: it is done only when Madar's owner receives it
create or replace function private.needs_receipt(p_task jsonb) returns boolean
language sql immutable as $$
  select coalesce(p_task ->> 'assigneeId' <> p_task ->> 'creatorId', false) and p_task -> 'peer' is distinct from 'true'
$$;

-- ---------- reading ----------

alter table public.records enable row level security;
alter table public.workspace_members enable row level security;

drop policy if exists records_read on public.records;
drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
drop policy if exists members_read on public.workspace_members;
drop policy if exists members_invite on public.workspace_members;
drop policy if exists members_remove on public.workspace_members;

-- each (select …) runs once per query, not once per row
create policy records_read on public.records for select to authenticated using (
  (select public.is_member()) and case kind
    when 'notifications' then data ->> 'userId' = (select private.me())
    else (select public.is_owner()) or case kind
      when 'users' then id = (select private.me()) or id = any ((select private.my_coworkers())::text[]) or created_by = (select auth.uid())
      when 'companies' then id = any ((select private.my_companies())::text[])
      when 'units' then data ->> 'companyId' = any ((select private.my_companies())::text[])
      when 'memberships' then data ->> 'companyId' = any ((select private.my_companies())::text[])
      when 'kpis' then data ->> 'companyId' = any ((select private.my_companies())::text[])
      when 'tasks' then data ->> 'companyId' = any ((select private.my_seen_companies())::text[])
        or (data ->> 'companyId' = any ((select private.my_companies())::text[]) and (
          data ->> 'assigneeId' = (select private.me()) or data ->> 'creatorId' = (select private.me())
          or data ->> 'unitId' = any ((select private.my_units())::text[])
          or (data ->> 'companyId') || ':' || (select private.me()) = any (private.step_people(data))
          or private.step_people(data) && (select private.my_seen_people())::text[]
          or (data ->> 'companyId') || ':' || (data ->> 'assigneeId') = any ((select private.my_seen_people())::text[])
          or (private.needs_receipt(data) and (data ->> 'companyId') || ':' || (data ->> 'assigneeId') = any ((select private.my_reviewed())::text[]))))
      when 'attendance' then data ->> 'userId' = (select private.me()) or (data ->> 'companyId') || ':' || (data ->> 'userId') = any ((select private.my_seen_people())::text[])
      when 'ratings' then data ->> 'userId' = (select private.me()) or (data ->> 'companyId') || ':' || (data ->> 'userId') = any ((select private.my_seen_people())::text[])
      when 'reviews' then data ->> 'userId' = (select private.me()) or (data ->> 'companyId') || ':' || (data ->> 'userId') = any ((select private.my_seen_people())::text[])
      when 'promotions' then (data ->> 'userId' = (select private.me()) and data ->> 'status' = 'approved')
        or (data ->> 'companyId') || ':' || (data ->> 'userId') = any ((select private.my_seen_people())::text[])
      when 'leaves' then case when data ? 'userId'
        then data ->> 'userId' = (select private.me()) or (data ->> 'companyId') || ':' || (data ->> 'userId') = any ((select private.my_seen_people())::text[])
        else not data ? 'companyId' or data ->> 'companyId' = any ((select private.my_companies())::text[]) end
      when 'meetings' then data ->> 'companyId' = any ((select private.my_seen_companies())::text[])
        or (data ->> 'companyId' = any ((select private.my_companies())::text[]) and (
          data ->> 'createdBy' = (select private.me()) or data -> 'attendeeIds' ? (select private.me()) or id = any ((select private.my_meetings())::text[])))
      when 'posts' then data ->> 'companyId' = any ((select private.my_seen_companies())::text[])
        or (data ->> 'companyId' = any ((select private.my_companies())::text[]) and data -> 'toIds' ? (select private.me()))
      -- who opened a task or confirmed an announcement: themselves, whoever asked them, and whoever sees their work
      when 'receipts' then data ->> 'userId' = (select private.me()) or data ->> 'byId' = (select private.me())
        or data ->> 'companyId' = any ((select private.my_seen_companies())::text[])
        or (data ->> 'companyId') || ':' || (data ->> 'userId') = any ((select private.my_seen_people())::text[])
      else false end
  end
);

-- ---------- merging ----------

create or replace function private.all_have_ids(a jsonb) returns boolean
language sql immutable as $$
  select not exists (select 1 from jsonb_array_elements(a) x where jsonb_typeof(x) <> 'object' or not x ? 'id')
$$;

-- three-way merge: apply what changed between `base` and `mine` on top of `cur`.
-- Objects merge key by key, and lists of {id} (comments, subtasks) item by item. src/lib/merge.ts does the same.
create or replace function private.merge3(cur jsonb, base jsonb, mine jsonb) returns jsonb
language plpgsql immutable as $$
declare
  out jsonb; k text; x jsonb; b jsonb; m jsonb;
begin
  if base is null or cur is null or cur = base then return mine; end if;
  if mine = base or mine = cur then return cur; end if;
  if jsonb_typeof(cur) = 'object' and jsonb_typeof(base) = 'object' and jsonb_typeof(mine) = 'object' then
    out := cur;
    for k in select jsonb_object_keys(base || mine) loop
      if (base -> k) is not distinct from (mine -> k) then continue; end if;
      if not mine ? k then out := out - k;
      elsif not cur ? k or not base ? k then out := out || jsonb_build_object(k, mine -> k);
      else out := out || jsonb_build_object(k, private.merge3(cur -> k, base -> k, mine -> k));
      end if;
    end loop;
    return out;
  end if;
  if jsonb_typeof(cur) = 'array' and jsonb_typeof(base) = 'array' and jsonb_typeof(mine) = 'array'
     and private.all_have_ids(cur) and private.all_have_ids(base) and private.all_have_ids(mine) then
    out := '[]';
    for x in select value from jsonb_array_elements(cur) loop
      select value into b from jsonb_array_elements(base) where value ->> 'id' = x ->> 'id' limit 1;
      select value into m from jsonb_array_elements(mine) where value ->> 'id' = x ->> 'id' limit 1;
      if m is null and b is not null then continue; end if; -- I removed it
      out := out || jsonb_build_array(case when m is null then x else private.merge3(x, b, m) end);
    end loop;
    for x in select value from jsonb_array_elements(mine) loop
      if not exists (select 1 from jsonb_array_elements(cur) c where c ->> 'id' = x ->> 'id')
         and not exists (select 1 from jsonb_array_elements(base) c where c ->> 'id' = x ->> 'id') then
        out := out || jsonb_build_array(x);
      end if;
    end loop;
    return out;
  end if;
  return mine;
end $$;

-- keys whose value differs between two versions of a record
create or replace function private.changed(a jsonb, b jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(k), '{}') from jsonb_object_keys(a || b) k where (a -> k) is distinct from (b -> k)
$$;

-- ---------- working hours (same rules as src/lib/shift.ts) ----------

create or replace function private.iso(t timestamptz) returns text
language sql immutable as $$ select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

-- start and end of the shift a check-in belongs to. An end before the start means it finishes the next day
create or replace function private.shift_of(p_company jsonb, p_in timestamptz, out starts timestamptz, out ends timestamptz)
language plpgsql stable as $$
declare
  tz text := coalesce(nullif(p_company ->> 'tz', ''), 'Africa/Cairo');
  s time := coalesce(nullif(p_company ->> 'workStart', ''), '09:00')::time;
  e time := coalesce(nullif(p_company ->> 'workEnd', ''), '17:00')::time;
  l timestamp := p_in at time zone tz;
  d date := l::date;
begin
  if e <= s and l::time < e then d := d - 1; end if;
  starts := (d + s) at time zone tz;
  ends := (case when e <= s then d + 1 else d end + e) at time zone tz;
end $$;

create or replace function private.grace(p_company jsonb) returns interval
language sql immutable as $$ select make_interval(mins => coalesce((p_company ->> 'graceMinutes')::numeric, 0)::int) $$;

-- ---------- writing: what each role may change ----------

create or replace function private.no(reason text) returns void
language plpgsql as $$ begin raise exception '%', reason using errcode = 'P0001'; end $$;

create or replace function private.only(p_old jsonb, p_new jsonb, p_keys text[]) returns void
language plpgsql as $$
begin
  if not private.changed(p_old, p_new) <@ p_keys then perform private.no('forbidden'); end if;
end $$;

-- a time the device sent, never in the future and never before `p_floor`
create or replace function private.sane(p_at text, p_floor timestamptz) returns text
language sql stable as $$ select private.iso(least(now(), greatest(p_at::timestamptz, p_floor))) $$;

/*
 The steps of a task: who may change what, and the three things the app may not decide alone: when a step was
 done, whether the person doing the task added it (own), and whether its owner is led by whoever gave it (peer).
 They feed the delivery score. src/lib/steps.ts shows people the same rules.
*/
create or replace function private.guard_steps(cur jsonb, nw jsonb, p_full boolean, p_me text, p_owner boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  olds jsonb := case when jsonb_typeof(cur -> 'subtasks') = 'array' then cur -> 'subtasks' else '[]' end;
  news jsonb := case when jsonb_typeof(nw -> 'subtasks') = 'array' then nw -> 'subtasks' else '[]' end;
  c text := nw ->> 'companyId'; moved boolean := cur ->> 'companyId' is distinct from nw ->> 'companyId';
  mine boolean := coalesce(nw ->> 'assigneeId' = p_me, false);
  people text[]; peers text[]; out jsonb := '[]'; o jsonb; n jsonb; a text; leads boolean; free boolean;
begin
  if not nw ? 'subtasks' and not coalesce(cur ? 'subtasks', false) then return null; end if;
  if olds = news and not moved then return olds; end if;
  if not private.all_have_ids(news) or (select count(*) <> count(distinct x ->> 'id') from jsonb_array_elements(news) x) then perform private.no('bad-steps'); end if;
  people := private.my_people(); peers := private.my_peers();
  for o in select value from jsonb_array_elements(olds) loop
    a := o ->> 'assigneeId';
    leads := p_owner or coalesce((cur ->> 'companyId') || ':' || a = any (people), false);
    free := (p_full and (a is null or o -> 'peer' = 'true' or leads)) or (mine and a is null and coalesce(o -> 'own' = 'true', false));
    if coalesce(free, false) then continue; end if;
    select value into n from jsonb_array_elements(news) where value ->> 'id' = o ->> 'id';
    if n is null or n - 'done' - 'doneAt' - 'own' - 'peer' <> o - 'done' - 'doneAt' - 'own' - 'peer' then perform private.no('forbidden'); end if;
    if coalesce(n -> 'done', 'false') <> coalesce(o -> 'done', 'false') and not coalesce(a = p_me, mine) then perform private.no('forbidden'); end if;
  end loop;
  for n in select value from jsonb_array_elements(news) loop
    select value into o from jsonb_array_elements(olds) where value ->> 'id' = n ->> 'id';
    a := n ->> 'assigneeId';
    if o is null and not p_full and (not mine or a is not null or n ? 'dueAt') then perform private.no('forbidden'); end if;
    if a is not null and (moved or a is distinct from o ->> 'assigneeId') then
      -- only whoever may edit the task hands out its steps, to the same people they may give a task to
      if not p_full then perform private.no('forbidden'); end if;
      if private.role_of(a, c) is null then perform private.no('not-in-company'); end if;
      leads := a <> p_me and (p_owner or c || ':' || a = any (people));
      if a <> p_me and not leads and not c || ':' || a = any (peers) then perform private.no('forbidden'); end if;
      n := n - 'peer' || case when leads then '{}' else '{"peer": true}'::jsonb end;
    else
      n := n - 'peer' || case when a is not null and o ? 'peer' then jsonb_build_object('peer', o -> 'peer') else '{}' end;
    end if;
    n := n - 'own' || case when o -> 'own' = 'true' or (o is null and cur is not null and mine and nw ->> 'creatorId' <> p_me) then '{"own": true}'::jsonb else '{}' end;
    -- never in the future, and at most a day back (ticked with no network). Once ticked, the time stays
    n := n || case
      when n -> 'done' is distinct from 'true' then '{}'
      when o -> 'done' = 'true' then case when o ? 'doneAt' then jsonb_build_object('doneAt', o -> 'doneAt') else '{}' end
      else jsonb_build_object('doneAt', private.sane(coalesce(n ->> 'doneAt', private.iso(now())), now() - interval '1 day')) end;
    if n -> 'done' is distinct from 'true' or (o -> 'done' = 'true' and not o ? 'doneAt') then n := n - 'doneAt'; end if;
    out := out || jsonb_build_array(n);
  end loop;
  return out;
end $$;

/*
 Finished work is confirmed twice: the person's reviewer checks it, then Madar's owner receives it, and only then is it
 done. Anyone else who marks it done only hands it in, so an old version of the app or a change made with no network
 isn't lost. No reviewer = straight to the owner. src/lib/review.ts shows people the same rules.
*/
create or replace function private.settle_review(cur jsonb, nw jsonb, p_me text, p_owner boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  was  boolean := cur is not null and private.needs_receipt(cur);
  same boolean := was and cur ->> 'assigneeId' = nw ->> 'assigneeId' and cur ->> 'companyId' = nw ->> 'companyId';
  said boolean := nw ? 'reviewedAt'; -- the reviewer pressed "it's good"
  old  jsonb := '{}';
begin
  nw := nw - 'reviewedAt' - 'reviewedBy' - 'receivedBy';
  if not private.needs_receipt(nw) then return nw; end if;
  if was then select coalesce(jsonb_object_agg(key, value), '{}') into old from jsonb_each(cur) where key in ('reviewedAt', 'reviewedBy', 'receivedBy'); end if;
  if was and cur ->> 'status' = 'done' then
    if nw ->> 'status' = 'done' then return nw || old; end if;
    if cur ? 'receivedBy' and not p_owner then perform private.no('forbidden'); end if;
  end if;
  if not same or cur ->> 'status' is distinct from 'review' then old := '{}'; end if;
  if nw ->> 'status' = 'done' then
    if p_owner then return nw || old || jsonb_build_object('receivedBy', p_me); end if;
    said := true;
    nw := nw - 'completedAt' || jsonb_build_object('status', 'review', 'submittedAt', coalesce(
      case when cur ->> 'status' = 'review' then cur ->> 'submittedAt' end, private.sane(coalesce(nw ->> 'completedAt', private.iso(now())), now() - interval '1 day')));
  end if;
  nw := nw - 'completedAt';
  if nw ->> 'status' is distinct from 'review' then return nw - 'submittedAt'; end if;
  if cur ->> 'status' = 'review' then
    -- already handed in: the time it was delivered stays
    if cur ? 'submittedAt' then nw := nw || jsonb_build_object('submittedAt', cur -> 'submittedAt'); end if;
  elsif not nw ? 'submittedAt' then nw := nw || jsonb_build_object('submittedAt', private.iso(now()));
  end if;
  if same and cur ->> 'status' = 'review' and not old ? 'reviewedAt' and said
     and (p_owner or (nw ->> 'companyId') || ':' || (nw ->> 'assigneeId') = any (private.my_reviewed())) then
    old := jsonb_build_object('reviewedAt', private.iso(now()), 'reviewedBy', p_me);
  end if;
  return nw || old;
end $$;

/*
 A task's deadline. Whoever may edit the task sets it freely. The person doing it can only put it off: before it passes,
 with a reason, twice in one task and a week further at most each time. `agreedDue` keeps the deadline they were given,
 and the delivery score goes by it until someone who may edit the task accepts the reason or sets a date themselves.
 The history can't be rewritten. src/lib/postpone.ts shows people the same rules.
*/
create or replace function private.guard_due(cur jsonb, nw jsonb, p_full boolean, p_me text) returns jsonb
language plpgsql stable as $$
declare
  olds jsonb := case when jsonb_typeof(cur -> 'postpones') = 'array' then cur -> 'postpones' else '[]' end;
  news jsonb := case when jsonb_typeof(nw -> 'postpones') = 'array' then nw -> 'postpones' else '[]' end;
  agreed text := cur ->> 'agreedDue'; mine boolean := coalesce(cur ->> 'assigneeId' = p_me, false);
  due timestamptz := (cur ->> 'dueAt')::timestamptz; upto timestamptz; n jsonb; used int; added int := 0;
begin
  if cur is null then return nw - 'postpones' - 'agreedDue'; end if;
  if coalesce(p_full, false) then
    if nw ->> 'dueAt' is distinct from cur ->> 'dueAt' or nw ->> 'assigneeId' is distinct from cur ->> 'assigneeId' then
      agreed := null;
    elsif agreed is not null and not nw ? 'agreedDue' and not mine then
      -- accepting: every reason of this person, and only ones that were seen
      if exists (select 1 from jsonb_array_elements(olds) o where o ->> 'by' = cur ->> 'assigneeId' and not o ? 'okBy'
        and not exists (select 1 from jsonb_array_elements(news) x where x ->> 'id' = o ->> 'id' and x ? 'okBy')) then perform private.no('postpone-changed'); end if;
      select jsonb_agg(case when o ->> 'by' = cur ->> 'assigneeId' and not o ? 'okBy' then o || jsonb_build_object('okBy', p_me) else o end order by i) into olds
        from jsonb_array_elements(olds) with ordinality x(o, i);
      agreed := null;
    end if;
  elsif mine then
    select count(*) into used from jsonb_array_elements(olds) o where o ->> 'by' = p_me;
    for n in select x from jsonb_array_elements(news) x where not exists (select 1 from jsonb_array_elements(olds) o where o ->> 'id' = x ->> 'id') loop
      if due is null or n ->> 'id' is null or (cur ->> 'status' in ('review', 'done') and nw ->> 'status' in ('review', 'done')) then perform private.no('forbidden'); end if;
      if char_length(trim(coalesce(n ->> 'reason', ''))) not between 5 and 500 then perform private.no('postpone-reason'); end if;
      if (n ->> 'from')::timestamptz is distinct from due then perform private.no('postpone-changed'); end if;
      -- a few minutes for the change to get here
      if now() > (cur ->> 'dueAt')::timestamptz + interval '5 minutes' then perform private.no('postpone-late'); end if;
      if used + added >= 2 then perform private.no('postpone-limit'); end if;
      upto := (n ->> 'to')::timestamptz;
      if upto is null or upto <= due or upto > due + interval '7 days' then perform private.no('forbidden'); end if;
      olds := olds || jsonb_build_array(jsonb_build_object('id', n ->> 'id', 'by', p_me, 'at', private.iso(now()), 'from', private.iso(due), 'to', private.iso(upto), 'reason', trim(n ->> 'reason')));
      agreed := coalesce(agreed, cur ->> 'dueAt'); due := upto; added := added + 1;
    end loop;
    if added > 0 then nw := nw || jsonb_build_object('dueAt', private.iso(due));
    elsif nw ->> 'dueAt' is distinct from cur ->> 'dueAt' then perform private.no('forbidden'); end if;
  end if;
  return nw - 'postpones' - 'agreedDue' || case when olds = '[]' then '{}' else jsonb_build_object('postpones', olds) end
    || case when agreed is null then '{}' else jsonb_build_object('agreedDue', agreed) end;
end $$;

/*
 Checks one change and returns the data to store. Raises when it isn't allowed.
 cur = stored version (null when new), nw = the wanted version, del = removing it.
*/
create or replace function private.guard(k text, rid text, cur jsonb, nw jsonb, del boolean, p_created_by uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     text := private.me();
  owner  boolean := public.is_owner();
  c      text := coalesce(cur ->> 'companyId', nw ->> 'companyId');
  who    text := coalesce(cur ->> 'userId', nw ->> 'userId');
  role   text;
  admin  boolean;
  leads  boolean;
  lead   boolean; -- does the caller lead the person a task goes to
  full_  boolean;
  old_e  text; new_e text; ph text;
  comp   jsonb;
  t      timestamptz;
  sh     record;
begin
  if me is null and not owner then perform private.no('no-person'); end if;
  role := private.role_of(me, c);
  admin := owner or coalesce(role = 'admin', false);
  leads := who is not null and who is distinct from me and (owner or (c || ':' || who) = any (private.my_people()));

  if k = 'users' then
    if cur is null then
      if not owner and cardinality(private.my_admin_companies()) = 0 then perform private.no('forbidden'); end if;
      if del then return nw; end if;
      full_ := true;
    else
      -- an admin edits people only when every company they are in is theirs, so nobody can take over an account from another company
      full_ := owner or (cardinality(private.my_admin_companies()) > 0 and not exists (
          select 1 from records m where m.kind = 'memberships' and not m.deleted and m.data ->> 'userId' = rid and not (m.data ->> 'companyId') = any (private.my_admin_companies()))
        and (p_created_by = auth.uid() or exists (select 1 from records m where m.kind = 'memberships' and not m.deleted and m.data ->> 'userId' = rid)));
    end if;
    old_e := lower(nullif(trim(cur ->> 'email'), '')); new_e := lower(nullif(trim(nw ->> 'email'), ''));
    if old_e is not null and (del or new_e is distinct from old_e) and exists (select 1 from workspace_members where email = old_e and workspace_members.role = 'owner') then
      perform private.no('owner-email');
    end if;
    if del then
      if not full_ or rid = me then perform private.no('forbidden'); end if;
      return cur;
    end if;
    if not full_ then
      if rid is distinct from me then perform private.no('forbidden'); end if;
      -- their own WhatsApp number, and nothing else
      perform private.only(cur, nw, '{phone}');
      if (cur ->> 'phone') is distinct from (nw ->> 'phone') and coalesce(nw ->> 'phone', '') !~ '^\+[1-9][0-9]{9,14}$' then perform private.no('bad-phone'); end if;
    end if;
    if new_e is distinct from old_e and new_e is not null and exists (
      select 1 from records r where r.kind = 'users' and not r.deleted and r.id <> rid and lower(r.data ->> 'email') = new_e) then
      perform private.no('email-taken');
    end if;
    -- WhatsApp knows people by their number, so two people can't share one
    ph := right(regexp_replace(coalesce(nw ->> 'phone', ''), '\D', '', 'g'), 10);
    if length(ph) = 10 and (cur ->> 'phone') is distinct from (nw ->> 'phone') and exists (
      select 1 from records r where r.kind = 'users' and not r.deleted and r.id <> rid and right(regexp_replace(coalesce(r.data ->> 'phone', ''), '\D', '', 'g'), 10) = ph) then
      perform private.no('phone-taken');
    end if;
    return case when new_e is null then nw - 'email' else nw || jsonb_build_object('email', new_e) end;
  end if;

  if k = 'companies' then
    if cur is null then
      if not owner and cardinality(private.my_admin_companies()) = 0 then perform private.no('forbidden'); end if;
    elsif not owner and not rid = any (private.my_admin_companies()) then perform private.no('forbidden');
    end if;
    return nw;
  end if;

  if k in ('units', 'memberships') then
    if k = 'memberships' and rid <> (nw ->> 'userId') || ':' || (nw ->> 'companyId') then perform private.no('bad-id'); end if;
    if cur is not null and cur ->> 'companyId' is distinct from nw ->> 'companyId' then perform private.no('forbidden'); end if;
    if not owner and k = 'memberships' and exists (
      select 1 from records r join workspace_members w on w.email = lower(r.data ->> 'email') and w.role = 'owner' where r.kind = 'users' and not r.deleted and r.id = who)
      and cur is not null and (del or cur ->> 'role' is distinct from nw ->> 'role') then perform private.no('forbidden'); end if;
    -- who reviews whose work is the owner's choice, and nobody reviews their own
    if k = 'memberships' and not del and nw ->> 'reviewerId' is distinct from cur ->> 'reviewerId' and (not owner or nw ->> 'reviewerId' = who) then perform private.no('forbidden'); end if;
    if admin then return nw; end if;
    -- whoever just made a company becomes its first admin
    if k = 'memberships' and cur is null and who = me and not del
       and exists (select 1 from records r where r.kind = 'companies' and r.id = c and not r.deleted and r.created_by = auth.uid())
       and not exists (select 1 from records r where r.kind = 'memberships' and r.data ->> 'companyId' = c) then return nw; end if;
    perform private.no('forbidden');
  end if;

  if k = 'tasks' then
    if cur is null then
      if not owner and role is null then perform private.no('forbidden'); end if;
      if nw ->> 'creatorId' is distinct from me then perform private.no('forbidden'); end if;
      full_ := true;
      nw := private.guard_due(null, nw, true, me);
    else
      full_ := admin or cur ->> 'creatorId' = me or (role = 'manager' and cur ->> 'assigneeId' is distinct from me and (cur ->> 'unitId' = any (private.my_units()) or (c || ':' || (cur ->> 'assigneeId')) = any (private.my_people())));
      if del then
        if not admin and cur ->> 'creatorId' is distinct from me then perform private.no('forbidden'); end if;
        return cur;
      end if;
      nw := private.guard_due(cur, nw, full_, me);
      if not full_ then
        if role is null then perform private.no('forbidden'); end if;
        if cur ->> 'assigneeId' = me then perform private.only(cur, nw, '{dueAt,agreedDue,postpones,status,completedAt,submittedAt,reviewedAt,reviewedBy,subtasks,comments}');
        elsif private.needs_receipt(cur) and c || ':' || (cur ->> 'assigneeId') = any (private.my_reviewed()) then
          -- its reviewer: says it's good or sends it back, once it is handed in. Their own step in it too
          perform private.only(cur, nw, case when cur ->> 'status' = 'review' and nw ->> 'status' <> 'todo' then '{status,completedAt,submittedAt,reviewedAt,reviewedBy,comments}'::text[] else '{comments}' end
            || case when c || ':' || me = any (private.step_people(cur)) then '{subtasks}'::text[] else '{}' end);
        elsif c || ':' || me = any (private.step_people(cur)) then perform private.only(cur, nw, '{subtasks,comments}'); -- their own step
        else perform private.no('forbidden'); end if;
      end if;
      if nw ->> 'creatorId' is distinct from cur ->> 'creatorId' or nw ->> 'createdAt' is distinct from cur ->> 'createdAt' then perform private.no('forbidden'); end if;
      if nw ->> 'companyId' is distinct from c and not owner and private.role_of(me, nw ->> 'companyId') is null then perform private.no('forbidden'); end if;
      -- comments can't be rewritten
      if not admin and exists (select 1 from jsonb_array_elements(coalesce(cur -> 'comments', '[]')) o
        where o ->> 'userId' is distinct from me and not coalesce(nw -> 'comments', '[]') @> jsonb_build_array(o)) then perform private.no('forbidden'); end if;
    end if;
    if exists (select 1 from jsonb_array_elements(coalesce(nw -> 'comments', '[]')) n
      where n ->> 'userId' is distinct from me and not coalesce(cur -> 'comments', '[]') @> jsonb_build_array(n)) then perform private.no('forbidden'); end if;
    lead := owner or coalesce(((nw ->> 'companyId') || ':' || (nw ->> 'assigneeId')) = any (private.my_people()), false);
    if nw ->> 'assigneeId' is not null and (nw ->> 'assigneeId' is distinct from cur ->> 'assigneeId' or nw ->> 'companyId' is distinct from cur ->> 'companyId') then
      if private.role_of(nw ->> 'assigneeId', nw ->> 'companyId') is null and not owner then perform private.no('not-in-company'); end if;
      if not owner and nw ->> 'assigneeId' <> me and not lead then
        if not ((nw ->> 'companyId') || ':' || (nw ->> 'assigneeId')) = any (private.my_peers()) then perform private.no('forbidden'); end if;
      end if;
      -- a rating someone earned can't be passed on to another person
      if cur ? 'rating' and not (admin or lead) then perform private.no('forbidden'); end if;
      -- asked for by a colleague: stays out of the score
      nw := nw - 'peer' || case when lead or nw ->> 'assigneeId' = nw ->> 'creatorId' then '{}' else '{"peer": true}'::jsonb end;
    elsif cur is not null and nw ->> 'assigneeId' is not null then
      nw := nw - 'peer' || case when cur ? 'peer' then jsonb_build_object('peer', cur -> 'peer') else '{}' end;
    else
      nw := nw - 'peer';
    end if;
    if cur ? 'subtasks' or nw ? 'subtasks' then nw := nw || jsonb_build_object('subtasks', private.guard_steps(cur, nw, full_, me, owner)); end if;
    -- the stars feed the score: they come from whoever leads this person, never from the person or a colleague
    if ((nw -> 'rating') is distinct from (cur -> 'rating') or (nw -> 'ratedBy') is distinct from (cur -> 'ratedBy'))
      and (nw ->> 'assigneeId' = me or not (admin or lead) or (nw ? 'rating' and nw ->> 'ratedBy' is distinct from me)) then perform private.no('forbidden'); end if;
    -- finishing times feed the score: never in the future, and at most a day back (work finished with no network)
    if nw ->> 'completedAt' is distinct from cur ->> 'completedAt' and nw ->> 'completedAt' is not null then
      nw := nw || jsonb_build_object('completedAt', private.sane(nw ->> 'completedAt', now() - interval '1 day'));
    end if;
    if nw ->> 'submittedAt' is distinct from cur ->> 'submittedAt' and nw ->> 'submittedAt' is not null then
      nw := nw || jsonb_build_object('submittedAt', private.sane(nw ->> 'submittedAt', now() - interval '1 day'));
    end if;
    return private.settle_review(cur, nw, me, owner);
  end if;

  if k = 'notifications' then
    if cur is null then
      if del then return nw; end if;
      if not owner and who is distinct from me and not who = any (private.my_coworkers()) then perform private.no('forbidden'); end if;
      return nw || jsonb_build_object('at', private.sane(nw ->> 'at', now() - interval '3 days'));
    end if;
    if cur ->> 'userId' is distinct from me then return cur; end if; -- someone else's alert, already there: leave it alone
    if del then return cur; end if;
    return cur || jsonb_build_object('read', coalesce(nw -> 'read', 'true'));
  end if;

  if k = 'attendance' then
    if del then
      if not owner then perform private.no('forbidden'); end if;
      return cur;
    end if;
    select data into comp from records where kind = 'companies' and id = c and not deleted;
    if cur is null then
      if who is distinct from me or role is null or nw ->> 'method' = 'odoo' then perform private.no('forbidden'); end if;
      -- the server's clock decides. A check-in made with no network keeps its time, marked for the manager
      t := (nw ->> 'checkInAt')::timestamptz;
      nw := nw - 'unverified' - 'earlyLeave' - 'odooId';
      if t > now() - interval '3 minutes' then t := now();
      else nw := nw || '{"unverified": "offline"}'; end if;
      if nw ->> 'method' = 'qr' and not exists (select 1 from private.qr_tries q where q.uid = auth.uid() and q.company_id = c and q.ok and q.at > now() - interval '10 minutes') then
        nw := nw || '{"unverified": "code"}';
      end if;
      select * into sh from private.shift_of(comp, t);
      nw := nw || jsonb_build_object('checkInAt', private.iso(t), 'late', t > sh.starts + private.grace(comp) + interval '59 seconds'
        -- back from a break: only the first check-in of the day can be late
        and not exists (select 1 from records a where a.kind = 'attendance' and not a.deleted and a.data ->> 'userId' = who and a.data ->> 'companyId' = c
          and (a.data ->> 'checkInAt')::timestamptz between sh.starts - interval '6 hours' and t));
      cur := nw - 'checkOutAt';
    else
      if cur ->> 'method' = 'odoo' then perform private.no('forbidden'); end if;
      if who = me then
        if cur ? 'checkOutAt' then perform private.only(cur, nw, '{note}'); end if;
      elsif not leads then perform private.no('forbidden');
      end if;
      nw := nw - 'earlyLeave' || case when cur ? 'earlyLeave' then jsonb_build_object('earlyLeave', cur -> 'earlyLeave') else '{}' end;
      perform private.only(cur, nw, '{checkOutAt,checkOutFixed,note}');
    end if;
    if nw ->> 'checkOutAt' is not null and nw ->> 'checkOutAt' is distinct from cur ->> 'checkOutAt' then
      t := least(now(), (nw ->> 'checkOutAt')::timestamptz);
      if who = me and t > now() - interval '3 minutes' then t := now(); nw := nw - 'checkOutFixed';
      else nw := nw || '{"checkOutFixed": true}'; end if;
      if t < (nw ->> 'checkInAt')::timestamptz then perform private.no('bad-time'); end if;
      select * into sh from private.shift_of(comp, (nw ->> 'checkInAt')::timestamptz);
      nw := nw || jsonb_build_object('checkOutAt', private.iso(t), 'earlyLeave', t < sh.ends - private.grace(comp));
    end if;
    return nw;
  end if;

  if k = 'leaves' then
    if coalesce(cur, nw) ->> 'source' is distinct from 'madar' then perform private.no('forbidden'); end if;
    if del then
      if leads or (who = me and cur ->> 'status' = 'pending') then return coalesce(cur, nw); end if;
      perform private.no('forbidden');
    end if;
    if (nw ->> 'to')::timestamptz <= (nw ->> 'from')::timestamptz then perform private.no('bad-time'); end if;
    if cur is null then
      if who = me and role is not null then
        -- an admin has nobody above them to ask
        return case when admin then nw else nw - 'decidedBy' || '{"status": "pending"}' end;
      end if;
      if not leads then perform private.no('forbidden'); end if;
      return nw;
    end if;
    if not leads then perform private.no('forbidden'); end if;
    perform private.only(cur, nw, '{status,decidedBy,decidedAt}');
    return nw;
  end if;

  if k = 'kpis' then
    if cur is not null and cur ->> 'companyId' is distinct from nw ->> 'companyId' then perform private.no('forbidden'); end if;
    if admin then return nw; end if;
    -- your own number waits for whoever is above you
    if cur is not null and not del and cur ->> 'ownerUserId' = me then
      perform private.only(cur, nw, '{proposed,proposedAt}');
      return nw;
    end if;
    if role = 'manager' then return nw; end if;
    perform private.no('forbidden');
  end if;

  if k in ('ratings', 'reviews') then
    if not leads then perform private.no('forbidden'); end if;
    if cur is not null and (cur ->> 'userId', cur ->> 'companyId') is distinct from (nw ->> 'userId', nw ->> 'companyId') then perform private.no('forbidden'); end if;
    if not del and nw ->> (case k when 'ratings' then 'raterId' else 'reviewerId' end) is distinct from me then perform private.no('forbidden'); end if;
    return nw;
  end if;

  if k = 'promotions' then
    if not leads then perform private.no('forbidden'); end if;
    if admin then return nw; end if;
    if cur is null and nw ->> 'proposedBy' = me then return nw - 'pendingApply' || '{"status": "proposed"}'; end if;
    perform private.no('forbidden');
  end if;

  if k = 'meetings' then
    if not owner and role is null then perform private.no('forbidden'); end if;
    if cur is null then
      if nw ->> 'createdBy' is distinct from me then perform private.no('forbidden'); end if;
    elsif not admin and cur ->> 'createdBy' is distinct from me then perform private.no('forbidden');
    elsif cur ->> 'companyId' is distinct from nw ->> 'companyId' or cur ->> 'createdBy' is distinct from nw ->> 'createdBy' then perform private.no('forbidden');
    end if;
    return nw;
  end if;

  -- announcements: from the company's general managers to people in it. Once sent, the words don't change
  if k = 'posts' then
    if not admin then perform private.no('forbidden'); end if;
    if del then return cur; end if;
    if cur is not null then
      perform private.only(cur, nw, '{remindedAt}');
      return nw || jsonb_build_object('remindedAt', private.sane(coalesce(nw ->> 'remindedAt', private.iso(now())), (cur ->> 'at')::timestamptz));
    end if;
    if nw ->> 'authorId' is distinct from me then perform private.no('forbidden'); end if;
    if not exists (select 1 from records r where r.kind = 'companies' and r.id = c and not r.deleted) then perform private.no('forbidden'); end if;
    if coalesce(trim(nw ->> 'title'), '') = '' or length(nw ->> 'title') > 200 or length(nw ->> 'body') > 5000 then perform private.no('bad-post'); end if;
    if jsonb_typeof(nw -> 'toIds') is distinct from 'array' or nw -> 'toIds' = '[]' then perform private.no('bad-post'); end if;
    if exists (select 1 from jsonb_array_elements(nw -> 'toIds') x where jsonb_typeof(x) <> 'string' or private.role_of(x #>> '{}', c) is null) then perform private.no('not-in-company'); end if;
    return nw - 'remindedAt' || jsonb_build_object('at', private.sane(coalesce(nw ->> 'at', private.iso(now())), now() - interval '1 day'));
  end if;

  -- "I opened this task" / "I read this": each person for themselves, once, and only for what was sent to them.
  -- Everything but the time comes from the task or the announcement itself
  if k = 'receipts' then
    if del then perform private.no('forbidden'); end if;
    if cur is not null then return cur; end if;
    if nw ? 'postId' then
      select data into comp from records where kind = 'posts' and id = nw ->> 'postId' and not deleted;
      if comp is null or not coalesce(comp -> 'toIds' ? me, false) then perform private.no('forbidden'); end if;
      nw := jsonb_build_object('postId', comp ->> 'id', 'byId', comp ->> 'authorId', 'at', private.sane(coalesce(nw ->> 'at', private.iso(now())), (comp ->> 'at')::timestamptz));
    else
      select data into comp from records where kind = 'tasks' and id = nw ->> 'taskId' and not deleted;
      if comp is null or comp ->> 'creatorId' = me or not coalesce(comp ->> 'assigneeId' = me or (comp ->> 'companyId') || ':' || me = any (private.step_people(comp)), false) then perform private.no('forbidden'); end if;
      nw := jsonb_build_object('taskId', comp ->> 'id', 'byId', comp ->> 'creatorId', 'at', private.sane(coalesce(nw ->> 'at', private.iso(now())), (comp ->> 'createdAt')::timestamptz));
    end if;
    if private.role_of(me, comp ->> 'companyId') is null then perform private.no('forbidden'); end if;
    if rid <> (comp ->> 'id') || ':' || me then perform private.no('bad-id'); end if;
    return nw || jsonb_build_object('id', rid, 'userId', me, 'companyId', comp ->> 'companyId');
  end if;

  perform private.no('bad-kind');
  return null;
end $$;

-- the writes themselves. Each row stands alone: one refused row never blocks the others
create or replace function private.apply_records(p_rows jsonb, p_restore boolean) returns table (kind text, id text, ok boolean, reason text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  r jsonb; k text; rid text; nw jsonb; base jsonb; del boolean; cur records%rowtype; restore boolean; live jsonb;
begin
  if not is_member() then raise exception 'not-member' using errcode = '42501'; end if;
  restore := p_restore and is_owner();
  if p_restore and not restore then raise exception 'owner-only' using errcode = '42501'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    k := r ->> 'kind'; rid := r ->> 'id'; nw := jsonb_strip_nulls(r -> 'data'); base := jsonb_strip_nulls(r -> 'base'); del := coalesce((r ->> 'deleted')::boolean, false);
    kind := k; id := rid; ok := true; reason := null;
    begin
      if rid is null or k is null or jsonb_typeof(nw) is distinct from 'object' then perform private.no('bad-row'); end if;
      if k not in ('users','companies','units','memberships','tasks','notifications','attendance','kpis','ratings','reviews','promotions','meetings','leaves','posts','receipts') then perform private.no('bad-kind'); end if;
      if k <> 'memberships' and nw ->> 'id' is distinct from rid then perform private.no('bad-id'); end if;
      select * into cur from records x where x.kind = k and x.id = rid for update;
      if restore then
        null;
      elsif cur.id is not null and cur.deleted then
        if del then return next; continue; end if;
        if k <> 'memberships' then perform private.no('deleted'); end if;
        -- a person coming back: judged as new, except that the owner stays protected
        nw := private.guard(k, rid, null, nw, false, cur.created_by);
      elsif del then
        if cur.id is null then return next; continue; end if;
        perform private.guard(k, rid, cur.data, cur.data, true, cur.created_by);
        if k = 'notifications' and cur.data ->> 'userId' is distinct from private.me() then return next; continue; end if;
        nw := cur.data;
      else
        live := case when cur.id is null then nw else private.merge3(cur.data, base, nw) end;
        nw := private.guard(k, rid, cur.data, live, false, cur.created_by);
        if cur.id is not null and nw = cur.data then return next; continue; end if;
      end if;
      insert into records as x (kind, id, data, deleted, created_by) values (k, rid, nw, del, auth.uid())
      on conflict on constraint records_pkey do update set data = excluded.data, deleted = excluded.deleted, deleted_with = null;
    exception
      when raise_exception then ok := false; reason := sqlerrm;
      when others then ok := false; reason := 'error'; raise warning 'push_records %/%: % %', k, rid, sqlstate, sqlerrm;
    end;
    return next;
  end loop;
end $$;

-- what the app calls. Answers, for every row, whether it was stored and why not
create or replace function public.push_records(p_rows jsonb, p_restore boolean default false) returns jsonb
language sql security invoker set search_path = public as $$
  with done as materialized (select * from private.apply_records(p_rows, p_restore))
  select coalesce(jsonb_agg(jsonb_build_object('kind', d.kind, 'id', d.id, 'ok', d.ok, 'reason', d.reason)), '[]') from done d
$$;

-- same merge for the server functions, so WhatsApp and the app never overwrite each other
create or replace function public.merge_record(p_kind text, p_id text, p_base jsonb, p_data jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cur jsonb;
begin
  select data into cur from records where kind = p_kind and id = p_id and not deleted for update;
  if cur is null then return; end if;
  update records set data = private.merge3(cur, jsonb_strip_nulls(p_base), jsonb_strip_nulls(p_data)) where kind = p_kind and id = p_id;
end $$;

-- ---------- what follows a change ----------

create or replace function private.new_code() returns text
language sql volatile as $$ select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)) $$;

-- the list of people who may sign in follows the team: in a company = in, removed from the last one = out
-- someone who already proved who they are gets back in without a new code (a company restored, a person added again)
create table if not exists private.former_members (email text primary key, user_id uuid not null);

create or replace function private.ensure_member(p_user text) returns void
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  select lower(nullif(trim(data ->> 'email'), '')) into e from records where kind = 'users' and id = p_user;
  if e is null or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  if exists (
    select 1 from records u join records m on m.kind = 'memberships' and not m.deleted and m.data ->> 'userId' = u.id
    where u.kind = 'users' and not u.deleted and lower(u.data ->> 'email') = e) then
    insert into workspace_members (email, user_id, invite_code)
    select e, f.user_id, case when f.user_id is null then private.new_code() end
    from (select 1) x left join private.former_members f on f.email = e
    on conflict (email) do nothing;
  else
    insert into private.former_members (email, user_id) select w.email, w.user_id from workspace_members w where w.email = e and w.user_id is not null and w.role <> 'owner'
    on conflict (email) do update set user_id = excluded.user_id;
    delete from workspace_members where email = e and role <> 'owner';
  end if;
end $$;

create or replace function public.records_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  if new.kind = 'companies' then
    -- the attendance code stays on the server
    insert into private.company_secrets (company_id, qr_secret)
    values (new.id, coalesce(nullif(new.data ->> 'qrSecret', ''), lower(private.new_code() || private.new_code()))) on conflict (company_id) do nothing;
    new.data := new.data - 'qrSecret';
  end if;
  return new;
end $$;
drop trigger if exists records_stamp on public.records;
create trigger records_stamp before insert or update on public.records for each row execute function public.records_stamp();

create or replace function private.records_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare old_e text; gone boolean := tg_op = 'UPDATE' and new.deleted and not old.deleted;
begin
  if new.kind = 'companies' and gone then
    update records set deleted = true, deleted_with = new.id where data ->> 'companyId' = new.id and kind <> 'companies' and not deleted;
  elsif new.kind = 'tasks' and gone then
    update records set deleted = true, deleted_with = new.deleted_with where kind = 'notifications' and data ->> 'taskId' = new.id and not deleted;
    update records set deleted = true, deleted_with = new.deleted_with where kind = 'receipts' and coalesce(data ->> 'taskId', data ->> 'postId') = new.id and not deleted;
  elsif new.kind = 'posts' and gone then
    update records set deleted = true, deleted_with = new.deleted_with where not deleted and ((kind = 'notifications' and data ->> 'postId' = new.id)
      or (kind = 'receipts' and coalesce(data ->> 'taskId', data ->> 'postId') = new.id));
  elsif new.kind = 'users' then
    if tg_op = 'UPDATE' then
      old_e := lower(nullif(trim(old.data ->> 'email'), ''));
      if old_e is distinct from lower(nullif(trim(new.data ->> 'email'), '')) then
        delete from workspace_members w where w.email = old_e and w.role <> 'owner'
          and not exists (select 1 from records r where r.kind = 'users' and not r.deleted and lower(r.data ->> 'email') = old_e);
      end if;
    end if;
    perform private.ensure_member(new.id);
  elsif new.kind = 'memberships' then
    perform private.ensure_member(new.data ->> 'userId');
  end if;
  return null;
end $$;
drop trigger if exists records_after on public.records;
create trigger records_after after insert or update on public.records
  for each row when (new.kind in ('companies', 'tasks', 'posts', 'users', 'memberships')) execute function private.records_after();

-- ---------- getting in ----------

-- First person to connect becomes the owner. Everyone else is added by an admin and gets an invite code,
-- typed once with their first sign-in (so knowing someone's email is not enough to take their place).
-- Returns: 'owner-new', 'owner', 'member', 'not-invited', 'needs-code', 'bad-code' or 'locked'
drop function if exists public.claim_workspace();
create or replace function public.claim_workspace(p_code text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  e text := my_email();
  m workspace_members%rowtype;
begin
  if auth.uid() is null then return 'not-invited'; end if;
  select * into m from workspace_members where user_id = auth.uid();
  if found then perform private.apply_promotions(); return m.role; end if;
  if e = '' then return 'not-invited'; end if;
  lock table workspace_members in share row exclusive mode;
  if not exists (select 1 from workspace_members) then
    insert into workspace_members (email, user_id, role) values (e, auth.uid(), 'owner');
    return 'owner-new';
  end if;
  select * into m from workspace_members where email = e;
  if not found then return 'not-invited'; end if;
  if m.code_tries >= 10 then return 'locked'; end if;
  if coalesce(trim(p_code), '') = '' or m.invite_code is null then return 'needs-code'; end if;
  if upper(regexp_replace(p_code, '[^0-9A-Za-z]', '', 'g')) <> m.invite_code then
    update workspace_members set code_tries = code_tries + 1 where email = e;
    return 'bad-code';
  end if;
  update workspace_members set user_id = auth.uid(), invite_code = null, code_tries = 0 where email = e;
  return m.role;
end $$;

-- admins: who joined, and the code for those who haven't
create or replace function public.team_access() returns table (email text, joined boolean, invite_code text)
language sql stable security definer set search_path = public as $$
  select m.email, m.user_id is not null, m.invite_code from workspace_members m
  where is_owner() or (cardinality(private.my_admin_companies()) > 0 and exists (
    select 1 from records u where u.kind = 'users' and not u.deleted and lower(u.data ->> 'email') = m.email
      and exists (select 1 from records x where x.kind = 'memberships' and not x.deleted and x.data ->> 'userId' = u.id)
      and not exists (select 1 from records x where x.kind = 'memberships' and not x.deleted and x.data ->> 'userId' = u.id and not (x.data ->> 'companyId') = any (private.my_admin_companies()))))
$$;

-- companies I run (all of them for the owner). The server functions ask this about the person calling them
create or replace function public.admin_companies() returns text[]
language sql stable security definer set search_path = public as $$
  select case when is_owner() then (select coalesce(array_agg(id), '{}') from records where kind = 'companies' and not deleted) else private.my_admin_companies() end
$$;

-- a new code. Also cuts off the account that used the old one (lost password, stolen account)
create or replace function public.new_invite(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare code text := private.new_code();
begin
  if not exists (select 1 from team_access() t where t.email = lower(p_email)) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from private.former_members where email = lower(p_email);
  update workspace_members m set invite_code = code, code_tries = 0, user_id = null where m.email = lower(p_email) and m.role <> 'owner';
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  return code;
end $$;

-- changes whenever my place in the companies does, so the app knows to load everything again. null = no longer a member
create or replace function public.access_stamp() returns text
language sql stable security definer set search_path = public as $$
  select case when is_member() then md5(concat_ws('|', is_owner(), private.me(),
    (select string_agg(id || (data ->> 'role') || coalesce(data ->> 'unitId', ''), ',' order by id) from records where kind = 'memberships' and not deleted and data ->> 'userId' = private.me()),
    (select string_agg(x, ',' order by x) from unnest(private.my_people()) x),
    (select string_agg(x, ',' order by x) from unnest(private.my_reviewed()) x),
    (select string_agg(x, ',' order by x) from unnest(private.my_units()) x))) end
$$;

-- ---------- attendance code ----------

create or replace function public.company_qr(p_company text, p_rotate boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  if not is_owner() and not p_company = any (private.my_admin_companies()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_rotate then update private.company_secrets set qr_secret = lower(private.new_code() || private.new_code()) where company_id = p_company; end if;
  select qr_secret into s from private.company_secrets where company_id = p_company;
  return s;
end $$;

-- true when the code is right. Ten tries in ten minutes
create or replace function public.verify_qr(p_company text, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare s text; good boolean;
begin
  if not is_member() or not p_company = any (private.my_companies()) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from private.qr_tries where at < now() - interval '1 day';
  if (select count(*) from private.qr_tries where uid = auth.uid() and not ok and at > now() - interval '10 minutes') >= 10 then return 'locked'; end if;
  select qr_secret into s from private.company_secrets where company_id = p_company;
  good := s is not null and (p_code = 'MADAR:' || p_company || ':' || s or upper(trim(p_code)) = upper(left(s, 6)));
  insert into private.qr_tries (uid, company_id, ok) values (auth.uid(), p_company, good);
  return case when good then 'ok' else 'bad' end;
end $$;

-- ---------- bringing back a removed company (owner) ----------

create or replace function public.deleted_companies() returns table (id text, name text, deleted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select id, data ->> 'name', updated_at from records where kind = 'companies' and deleted and is_owner() order by updated_at desc
$$;
create or replace function public.restore_company(p_company text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'owner-only' using errcode = '42501'; end if;
  update records set deleted = false where kind = 'companies' and id = p_company and deleted;
  update records set deleted = false, deleted_with = null where deleted_with = p_company;
end $$;

-- ---------- daily work ----------

-- approved promotions start on their date
create or replace function private.apply_promotions() returns void
language plpgsql security definer set search_path = public as $$
declare p records%rowtype;
begin
  for p in select * from records where kind = 'promotions' and not deleted and data ->> 'status' = 'approved' and data -> 'pendingApply' = 'true'
    and (data ->> 'effectiveDate')::date <= (now() at time zone 'Africa/Cairo')::date for update skip locked loop
    update records set data = data || jsonb_strip_nulls(jsonb_build_object('title', p.data ->> 'toTitle', 'role', p.data ->> 'toRole'))
      where kind = 'memberships' and id = (p.data ->> 'userId') || ':' || (p.data ->> 'companyId') and not deleted;
    update records set data = data - 'pendingApply' || jsonb_build_object('appliedAt', private.iso(now())) where kind = 'promotions' and id = p.id;
  end loop;
end $$;

create or replace function private.daily() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.apply_promotions();
  -- old alerts: removed ones after a month, read ones after three
  delete from records where kind = 'notifications' and ((deleted and updated_at < now() - interval '30 days') or (data -> 'read' = 'true' and updated_at < now() - interval '90 days'));
end $$;

-- ---------- access to all of the above ----------

revoke all on public.records, public.workspace_members from public, anon, authenticated;
grant select on public.records to authenticated;
grant usage on schema public to anon, authenticated;
grant usage on schema private to authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.me(), private.my_companies(), private.my_admin_companies(), private.my_units(), private.my_people(), private.my_seen_companies(), private.my_seen_people(), private.my_coworkers(), private.my_meetings(), private.step_people(jsonb), private.my_reviewed(), private.needs_receipt(jsonb) to authenticated;
grant execute on function private.apply_records(jsonb, boolean) to authenticated;
revoke all on function public.my_email(), public.is_member(), public.is_owner(), public.claim_workspace(text), public.push_records(jsonb, boolean), public.merge_record(text, text, jsonb, jsonb),
  public.team_access(), public.admin_companies(), public.new_invite(text), public.access_stamp(), public.company_qr(text, boolean), public.verify_qr(text, text), public.deleted_companies(), public.restore_company(text), public.records_stamp()
  from public, anon, authenticated;
grant execute on function public.my_email(), public.is_member(), public.is_owner(), public.claim_workspace(text), public.push_records(jsonb, boolean),
  public.team_access(), public.admin_companies(), public.new_invite(text), public.access_stamp(), public.company_qr(text, boolean), public.verify_qr(text, text), public.deleted_companies(), public.restore_company(text) to authenticated;
grant execute on function public.merge_record(text, text, jsonb, jsonb) to service_role;

-- ---------- existing data ----------

-- attendance codes move off the devices
update public.records set data = data where kind = 'companies' and data ? 'qrSecret';
-- the sign-in list matches the teams: people already removed lose access, and whoever never signed in gets a code
delete from public.workspace_members w where w.role <> 'owner' and not exists (
  select 1 from public.records u join public.records m on m.kind = 'memberships' and not m.deleted and m.data ->> 'userId' = u.id
  where u.kind = 'users' and not u.deleted and lower(trim(u.data ->> 'email')) = w.email);
do $$ declare u record; begin
  for u in select id from public.records where kind = 'users' and not deleted loop perform private.ensure_member(u.id); end loop;
end $$;
update public.workspace_members set invite_code = private.new_code() where user_id is null and invite_code is null;

-- live updates to every open device
do $$ begin
  alter publication supabase_realtime add table public.records;
exception when duplicate_object then null; when undefined_object then null;
end $$;
