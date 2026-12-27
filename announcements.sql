-- "Seen" on tasks and announcements, on top of 0.14.22. Data stays. Refuses if the rules were changed since. Run before the site
begin;
do $chk$ begin
  if md5((select prosrc from pg_proc where oid = 'private.guard(text,text,jsonb,jsonb,boolean,uuid)'::regprocedure)) <> '42ad7787fe880f4f3579bf7b9c4e4d8a' then raise exception 'private.guard is not the expected one: merge sync.sql first'; end if;
  if md5((select prosrc from pg_proc where oid = 'private.apply_records(jsonb,boolean)'::regprocedure)) <> '435ec12742a207789f5958bfacbfeb5d' then raise exception 'private.apply_records is not the expected one: merge sync.sql first'; end if;
  if md5((select prosrc from pg_proc where oid = 'private.records_after()'::regprocedure)) <> '79cbcc897184505f30bdb9d5fccedf7f' then raise exception 'private.records_after is not the expected one: merge sync.sql first'; end if;
end $chk$;
create index if not exists records_receipt_idx on public.records ((coalesce(data ->> 'taskId', data ->> 'postId'))) where kind = 'receipts';
drop policy if exists records_read on public.records;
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
          or (data ->> 'companyId') || ':' || (data ->> 'assigneeId') = any ((select private.my_seen_people())::text[])))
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
        if cur ->> 'assigneeId' = me then perform private.only(cur, nw, '{dueAt,agreedDue,postpones,status,completedAt,submittedAt,subtasks,comments}');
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
    return nw;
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
revoke all on function private.guard(text, text, jsonb, jsonb, boolean, uuid), private.records_after() from public, anon, authenticated;
commit;
select 'done' as result;
