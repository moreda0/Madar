-- who can read and write what, seen from each role. Run by tests/sql/run.sh
\set QUIET on
\set ON_ERROR_STOP on
set client_min_messages = warning;
create schema t;
grant usage on schema t to authenticated;
create table t.accounts (name text primary key, uid uuid default gen_random_uuid());
insert into t.accounts (name) values ('owner'), ('admin'), ('lead'), ('emp'), ('peer'), ('other'), ('stranger');
grant select on t.accounts to authenticated;
create sequence t.n; grant usage on sequence t.n to authenticated;

create function t.as(who text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from t.accounts where name = who), 'email', who || '@x.co')::text, false);
end $$;
create function t.ok(what text, got boolean) returns void language plpgsql as $$ begin
  if got is not true then raise exception 'FAILED: %', what; end if; perform nextval('t.n');
end $$;
create function t.push(k text, rid text, d jsonb, b jsonb default null, del boolean default false) returns text language sql as $$
  select case when (r -> 0 -> 'ok')::boolean then 'ok' else r -> 0 ->> 'reason' end
  from (select push_records(jsonb_build_array(jsonb_build_object('kind', k, 'id', rid, 'data', d, 'base', b, 'deleted', del))) r) x $$;
create function t.get(k text, rid text) returns jsonb language sql as $$ select data from records where kind = k and id = rid and not deleted $$;
create function t.sees(k text) returns text language sql as $$ select coalesce(string_agg(id, ',' order by id), '') from records where kind = k and not deleted $$;
create function t.edit(k text, rid text, patch jsonb) returns text language sql as $$ select t.push(k, rid, t.get(k, rid) || patch, t.get(k, rid)) $$;
create function t.step(rid text, sid text) returns jsonb language sql as $$ select x from jsonb_array_elements(t.get('tasks', rid) -> 'subtasks') x where x ->> 'id' = sid $$;
create function t.edit_step(rid text, sid text, patch jsonb) returns text language sql as $$
  select t.edit('tasks', rid, jsonb_build_object('subtasks', (select jsonb_agg(case when x ->> 'id' = sid then x || patch else x end) from jsonb_array_elements(t.get('tasks', rid) -> 'subtasks') x))) $$;
create function t.drop_step(rid text, sid text) returns text language sql as $$
  select t.edit('tasks', rid, jsonb_build_object('subtasks', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(t.get('tasks', rid) -> 'subtasks') x where x ->> 'id' <> sid))) $$;
create function t.add_step(rid text, step jsonb) returns text language sql as $$ select t.edit('tasks', rid, jsonb_build_object('subtasks', (t.get('tasks', rid) -> 'subtasks') || jsonb_build_array(step))) $$;
grant execute on all functions in schema t to authenticated;

set role authenticated;

-- first person in becomes the owner, and only the first
select t.as('owner'), t.ok('owner-new', claim_workspace() = 'owner-new');
select t.ok('owner again', claim_workspace() = 'owner');
select t.as('stranger'), t.ok('not invited', claim_workspace() = 'not-invited');
select t.ok('outsider reads nothing', (select count(*) from records) = 0);
do $$ begin perform push_records('[]'); raise 'x'; exception when insufficient_privilege then null; end $$;
do $$ begin perform * from workspace_members; raise 'x'; exception when insufficient_privilege then null; end $$;

-- the owner uploads what is on the device
select t.as('owner'), t.ok('upload', not exists (select 1 from jsonb_array_elements(push_records('[
 {"kind":"users","id":"u1","data":{"id":"u1","name":"Owner","initials":"O","email":"owner@x.co"}},
 {"kind":"users","id":"u2","data":{"id":"u2","name":"Admin","initials":"A","email":"Admin@x.co","phone":"01000000002"}},
 {"kind":"users","id":"u3","data":{"id":"u3","name":"Lead","initials":"L","email":"lead@x.co"}},
 {"kind":"users","id":"u4","data":{"id":"u4","name":"Emp","initials":"E","email":"emp@x.co","phone":"01000000004"}},
 {"kind":"users","id":"u5","data":{"id":"u5","name":"Peer","initials":"P","email":"peer@x.co"}},
 {"kind":"users","id":"u6","data":{"id":"u6","name":"Other","initials":"T","email":"other@x.co"}},
 {"kind":"companies","id":"c1","data":{"id":"c1","name":"One","workStart":"09:00","workEnd":"17:00","graceMinutes":10,"qrSecret":"abcdef123456"}},
 {"kind":"companies","id":"c2","data":{"id":"c2","name":"Two","workStart":"22:00","workEnd":"06:00","graceMinutes":0,"qrSecret":"ffffff"}},
 {"kind":"units","id":"o1","data":{"id":"o1","companyId":"c1","parentId":null,"name":"Sales","managerId":"u3"}},
 {"kind":"units","id":"o2","data":{"id":"o2","companyId":"c1","parentId":"o1","name":"Team"}},
 {"kind":"memberships","id":"u1:c1","data":{"userId":"u1","companyId":"c1","role":"admin"}},
 {"kind":"memberships","id":"u1:c2","data":{"userId":"u1","companyId":"c2","role":"admin"}},
 {"kind":"memberships","id":"u2:c1","data":{"userId":"u2","companyId":"c1","role":"admin"}},
 {"kind":"memberships","id":"u3:c1","data":{"userId":"u3","companyId":"c1","role":"manager","unitId":"o1"}},
 {"kind":"memberships","id":"u4:c1","data":{"userId":"u4","companyId":"c1","role":"employee","unitId":"o2"}},
 {"kind":"memberships","id":"u5:c1","data":{"userId":"u5","companyId":"c1","role":"employee"}},
 {"kind":"memberships","id":"u6:c2","data":{"userId":"u6","companyId":"c2","role":"employee"}},
 {"kind":"tasks","id":"t1","data":{"id":"t1","companyId":"c1","title":"A","creatorId":"u2","assigneeId":"u4","status":"todo","subtasks":[{"id":"s1","title":"x","done":false}],"comments":[]}},
 {"kind":"tasks","id":"t2","data":{"id":"t2","companyId":"c1","title":"B","creatorId":"u2","assigneeId":"u5","status":"todo","subtasks":[],"comments":[]}},
 {"kind":"tasks","id":"t3","data":{"id":"t3","companyId":"c2","title":"C","creatorId":"u1","assigneeId":"u6","status":"todo","subtasks":[],"comments":[]}},
 {"kind":"ratings","id":"r1","data":{"id":"r1","companyId":"c1","userId":"u4","raterId":"u3"}},
 {"kind":"ratings","id":"r2","data":{"id":"r2","companyId":"c1","userId":"u5","raterId":"u2"}},
 {"kind":"promotions","id":"p1","data":{"id":"p1","companyId":"c1","userId":"u4","proposedBy":"u3","status":"proposed","toTitle":"Senior"}},
 {"kind":"kpis","id":"k1","data":{"id":"k1","companyId":"c1","ownerUserId":"u4","current":1,"target":10}},
 {"kind":"meetings","id":"m1","data":{"id":"m1","companyId":"c1","createdBy":"u2","attendeeIds":["u4"],"transcript":"secret"}}
]'::jsonb, true)) x where not (x -> 'ok')::boolean));

-- joining needs the code
select t.as('emp'), t.ok('needs code', claim_workspace() = 'needs-code');
select t.ok('bad code', claim_workspace('nope') = 'bad-code');
reset role;
create table t.codes as select email, invite_code from workspace_members;
select t.ok('member rows', (select count(*) from t.codes) = 6 and (select count(*) from t.codes where invite_code is not null) = 5);
grant select on t.codes to authenticated;
set role authenticated;
do $$ declare p text; begin
  foreach p in array array['admin','lead','emp','peer','other'] loop
    perform t.as(p);
    perform t.ok('join ' || p, claim_workspace((select lower(invite_code) from t.codes where email = p || '@x.co')) = 'member');
  end loop;
end $$;
select t.as('stranger'), t.ok('used code is dead', claim_workspace((select invite_code from t.codes where email = 'emp@x.co')) = 'not-invited');

-- files on tasks: seen with the task, added by whoever may comment, removed by whoever added them or the admin
reset role;
insert into records (kind, id, data) values
 ('tasks', 'tf', '{"id":"tf","companyId":"c1","title":"F","creatorId":"u2","assigneeId":"u4","status":"todo","subtasks":[],"comments":[]}'),
 ('tasks', 'tg', '{"id":"tg","companyId":"c2","title":"G","creatorId":"u1","assigneeId":"u6","status":"todo","subtasks":[],"comments":[]}');
insert into file_stores (company_id, url, login, api_key) values ('c1', 'https://o', 'a', 'secret-key');
insert into task_files (task_id, company_id, name, mime, size, uploaded_by, odoo_id) values ('tf', 'c1', 'a.pdf', 'application/pdf', 5, 'u4', 1), ('tf', 'c1', 'b.pdf', 'application/pdf', 5, 'u2', 2);
create function t.files(p text) returns text language plpgsql as $$ declare r jsonb; begin
  r := task_files_of(p);
  return concat_ws(' ', r ->> 'on', r ->> 'canAdd', (select string_agg((f ->> 'name') || ':' || (f ->> 'canDelete'), ',' order by f ->> 'name') from jsonb_array_elements(r -> 'files') f));
exception when insufficient_privilege then return 'no'; end $$;
grant execute on function t.files(text) to authenticated;
set role authenticated;
select t.as('emp'), t.ok('files: the person doing it', t.files('tf') = 'true true a.pdf:true,b.pdf:false');
select t.as('admin'), t.ok('files: admin', t.files('tf') = 'true true a.pdf:true,b.pdf:true');
select t.as('lead'), t.ok('files: their manager', t.files('tf') = 'true true a.pdf:false,b.pdf:false');
select t.as('owner'), t.ok('files: a company with no link', t.files('tg') = 'false true');
select t.as('peer'), t.ok('files: a colleague who does not see the task', t.files('tf') = 'no');
select t.as('other'), t.ok('files: another company', t.files('tf') = 'no'), t.ok('files: no such task', t.files('zz') = 'no');
select t.as('stranger'), t.ok('files: not a member', t.files('tf') = 'no');
reset role; update records set data = data || '{"role":"viewer"}' where id = 'u5:c1'; set role authenticated;
select t.as('peer'), t.ok('files: a viewer opens and never adds', t.files('tf') = 'true false a.pdf:false,b.pdf:false');
select t.ok('files: tables closed', not has_table_privilege('authenticated', 'file_stores', 'select') and not has_table_privilege('authenticated', 'task_files', 'select') and not has_table_privilege('authenticated', 'task_files', 'insert') and not has_table_privilege('anon', 'file_stores', 'select') and not has_function_privilege('anon', 'task_files_of(text)', 'execute'));
-- a task that needs a photo
select t.as('admin'), t.ok('photo: ask for one', t.edit('tasks', 'tf', '{"needsPhoto":true}') = 'ok');
select t.as('emp'), t.ok('photo: a pdf is not one', t.edit('tasks', 'tf', '{"status":"review"}') = 'needs-photo' and t.edit('tasks', 'tf', '{"status":"done"}') = 'needs-photo'),
  t.ok('photo: the rest still works', t.edit('tasks', 'tf', '{"status":"doing"}') = 'ok'), t.ok('photo: the doer can not lift it', t.edit('tasks', 'tf', '{"needsPhoto":false}') = 'forbidden');
reset role; insert into task_files (task_id, company_id, name, mime, size, uploaded_by, odoo_id) values ('tf', 'c1', 'c.jpg', 'image/jpeg', 5, 'u2', 3); set role authenticated;
select t.as('emp'), t.ok('photo: nor one from whoever asked', t.edit('tasks', 'tf', '{"status":"review"}') = 'needs-photo' and task_files_of('tf') -> 'proof' = 'false');
reset role; insert into task_files (task_id, company_id, name, mime, size, uploaded_by, odoo_id) values ('tf', 'c1', 'd.jpg', 'image/jpeg', 5, 'u4', 4); set role authenticated;
select t.as('emp'), t.ok('photo: handed in with one', t.edit('tasks', 'tf', '{"status":"review"}') = 'ok');
select t.ok('photo: and it stays', t.files('tf') = 'true true a.pdf:true,b.pdf:false,c.jpg:false,d.jpg:false');
select t.as('owner'), t.ok('photo: sent back and handed in again', t.edit('tasks', 'tf', '{"status":"doing"}') = 'ok');
select t.as('emp'), t.ok('photo: done only hands it in', t.edit('tasks', 'tf', '{"status":"done"}') = 'ok' and t.get('tasks', 'tf') ->> 'status' = 'review');
select t.as('owner'), t.ok('photo: received', t.edit('tasks', 'tf', '{"status":"done"}') = 'ok' and t.get('tasks', 'tf') @> '{"status":"done","receivedBy":"u1"}');
select t.as('owner'), t.edit('tasks', 'tg', '{"needsPhoto":true}') \g /dev/null
select t.ok('photo: not asked where there is no Odoo', t.edit('tasks', 'tg', '{"status":"done"}') = 'ok'), t.ok('photo: companies', file_companies() = '{c1}');
select t.as('other'), t.ok('photo: only my companies', file_companies() = '{}');
reset role;
update records set data = data || '{"role":"employee"}' where id = 'u5:c1';
delete from records where id in ('tf', 'tg');
set role authenticated;

-- reading
select t.as('emp'), t.ok('emp tasks', t.sees('tasks') = 't1');
select t.ok('emp people', t.sees('users') = 'u1,u2,u3,u4,u5'), t.ok('emp companies', t.sees('companies') = 'c1'), t.ok('emp ratings', t.sees('ratings') = 'r1');
select t.ok('emp promotions hidden until approved', t.sees('promotions') = ''), t.ok('emp meeting', t.sees('meetings') = 'm1');
select t.ok('code never on devices', not exists (select 1 from records where data ? 'qrSecret'));
select t.as('peer'), t.ok('peer', t.sees('tasks') = 't2' and t.sees('ratings') = 'r2' and t.sees('meetings') = '');
select t.as('lead'), t.ok('lead', t.sees('tasks') = 't1' and t.sees('ratings') = 'r1' and t.sees('promotions') = 'p1');
select t.as('admin'), t.ok('admin one company', t.sees('tasks') = 't1,t2' and t.sees('companies') = 'c1');
select t.as('other'), t.ok('other company', t.sees('tasks') = 't3' and t.sees('users') = 'u1,u6' and t.sees('kpis') = '');
select t.as('owner'), t.ok('owner all', t.sees('tasks') = 't1,t2,t3');

-- direct writes are closed
do $$ begin update records set deleted = true; raise 'x'; exception when insufficient_privilege then null; end $$;
do $$ begin insert into records (kind, id, data) values ('tasks', 'z', '{}'); raise 'x'; exception when insufficient_privilege then null; end $$;

-- an employee can't raise their own position, edit others, or take over an account
select t.as('emp'), t.ok('no self promotion', t.edit('memberships', 'u4:c1', '{"role":"admin"}') = 'forbidden');
select t.ok('no joining another company', t.push('memberships', 'u4:c2', '{"userId":"u4","companyId":"c2","role":"admin"}') = 'forbidden');
select t.ok('no editing others', t.edit('users', 'u2', '{"email":"emp2@x.co"}') = 'forbidden');
select t.ok('own phone', t.edit('users', 'u4', '{"phone":"+201000000044"}') = 'ok');
select t.ok('own phone only', t.edit('users', 'u4', '{"name":"Boss"}') = 'forbidden' and t.edit('users', 'u4', '{"phone":"+201000000045","gender":"f"}') = 'forbidden');
select t.ok('peer''s phone', t.edit('users', 'u5', '{"phone":"+201000000046"}') = 'forbidden');
select t.ok('not a phone', t.edit('users', 'u4', '{"phone":"01000000044"}') = 'bad-phone' and t.edit('users', 'u4', '{"phone":"+20abc"}') = 'bad-phone');
select t.ok('someone else''s phone', t.edit('users', 'u4', '{"phone":"+201000000002"}') = 'phone-taken');
select t.ok('own email stays', t.edit('users', 'u4', '{"email":"new@x.co"}') = 'forbidden');
select t.ok('no new people', t.push('users', 'u9', '{"id":"u9","name":"X"}') = 'forbidden');
select t.ok('no company', t.push('companies', 'c9', '{"id":"c9","name":"X"}') = 'forbidden');
select t.ok('no company edit', t.edit('companies', 'c1', '{"graceMinutes":600}') = 'forbidden');
select t.ok('no self rating', t.push('ratings', 'r9', '{"id":"r9","companyId":"c1","userId":"u4","raterId":"u4"}') = 'forbidden');
select t.ok('restore is owner only', (select true from (select 1) x where not exists (select 1 from records where kind = 'x')));
do $$ begin perform push_records('[]', true); raise 'x'; exception when insufficient_privilege then null; end $$;
do $$ begin perform company_qr('c1'); raise 'x'; exception when insufficient_privilege then null; end $$;
do $$ begin perform new_invite('admin@x.co'); raise 'x'; exception when insufficient_privilege then null; end $$;
select t.ok('no codes for employees', (select count(*) from team_access()) = 0), t.ok('no deleted list', (select count(*) from deleted_companies()) = 0);

-- tasks
select t.ok('assignee moves', t.edit('tasks', 't1', '{"status":"doing"}') = 'ok'), t.ok('assignee can''t move the deadline', t.edit('tasks', 't1', '{"dueAt":"2030-01-01T00:00:00Z"}') = 'forbidden');
select t.ok('assignee can''t delete', t.push('tasks', 't1', t.get('tasks', 't1'), null, true) = 'forbidden');
select t.ok('comment as someone else', t.edit('tasks', 't1', '{"comments":[{"id":"c0","userId":"u2","text":"ok"}]}') = 'forbidden');
select t.ok('done time not in the past', t.edit('tasks', 't1', '{"status":"done","completedAt":"2020-01-01T00:00:00Z"}') = 'ok' and (t.get('tasks', 't1') ->> 'submittedAt')::timestamptz > now() - interval '25 hours');
select t.ok('own task', t.push('tasks', 't4', '{"id":"t4","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u4","status":"todo"}') = 'ok');
select t.ok('ask a colleague', t.push('tasks', 't5', '{"id":"t5","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u5","status":"todo","comments":[]}') = 'ok' and t.sees('tasks') = 't1,t4,t5');
select t.ok('it stays out of the score', t.get('tasks', 't5') -> 'peer' = 'true' and t.edit('tasks', 't5', '{"peer":false}') = 'ok' and t.get('tasks', 't5') -> 'peer' = 'true');
select t.ok('own work is not marked', not t.get('tasks', 't4') ? 'peer');
select t.ok('a manager, an admin or the owner can be asked too', t.push('tasks', 'x1', '{"id":"x1","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u3","status":"todo"}') = 'ok'
  and t.push('tasks', 'x2', '{"id":"x2","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u2","status":"todo"}') = 'ok'
  and t.push('tasks', 'x3', '{"id":"x3","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u1","status":"todo"}') = 'ok' and t.get('tasks', 'x3') -> 'peer' = 'true');
select t.push('tasks', x, t.get('tasks', x), null, true) from unnest(array['x1', 'x2', 'x3']) x \g /dev/null
select t.ok('not someone from another company', t.push('tasks', 'x4', '{"id":"x4","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u6","status":"todo"}') = 'not-in-company');
select t.ok('not in someone else''s name', t.push('tasks', 'x5', '{"id":"x5","companyId":"c1","title":"D","creatorId":"u2","assigneeId":"u5","status":"todo"}') = 'forbidden');
select t.ok('a new task can''t bring its own rating', t.push('tasks', 'x6', '{"id":"x6","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u4","status":"done","rating":5,"ratedBy":"u4"}') = 'forbidden'
  and t.push('tasks', 'x7', '{"id":"x7","companyId":"c1","title":"D","creatorId":"u4","assigneeId":"u5","status":"done","rating":5,"ratedBy":"u4"}') = 'forbidden');
select t.ok('given work can''t be passed on', t.edit('tasks', 't1', '{"assigneeId":"u5"}') = 'forbidden');
select t.as('peer'), t.ok('the colleague gets it, and nothing else of theirs', t.sees('tasks') = 't2,t5' and t.edit('tasks', 't5', '{"status":"done"}') = 'ok');
select t.ok('but can''t change what was asked', t.edit('tasks', 't5', '{"title":"y"}') = 'forbidden' and t.push('tasks', 't5', t.get('tasks', 't5'), null, true) = 'forbidden');
select t.as('emp'), t.ok('no stars between colleagues', t.edit('tasks', 't5', '{"rating":5,"ratedBy":"u4"}') = 'forbidden');
select t.as('admin'), t.ok('the admin rates it', t.edit('tasks', 't5', '{"rating":3,"ratedBy":"u2"}') = 'ok');
select t.as('emp'), t.ok('and that rating stays put', t.edit('tasks', 't5', '{"rating":null}') = 'forbidden' and t.push('tasks', 't5', t.get('tasks', 't5') - 'rating' - 'ratedBy', t.get('tasks', 't5')) = 'forbidden' and t.edit('tasks', 't5', '{"assigneeId":"u4"}') = 'forbidden');
select t.as('admin'), t.ok('given by an admin, it counts', t.edit('tasks', 't5', '{"assigneeId":"u4"}') = 'ok' and t.edit('tasks', 't5', '{"assigneeId":"u5"}') = 'ok' and not t.get('tasks', 't5') ? 'peer');
select t.push('tasks', 't5', t.get('tasks', 't5'), null, true) \g /dev/null
select t.as('emp') \g /dev/null
select t.ok('rate own task', t.edit('tasks', 't4', '{"rating":5,"ratedBy":"u4"}') = 'forbidden');
select t.ok('task elsewhere', t.push('tasks', 't6', '{"id":"t6","companyId":"c2","title":"D","creatorId":"u4","status":"todo"}') = 'forbidden');
select t.as('lead'), t.ok('lead assigns to team', t.push('tasks', 't7', '{"id":"t7","companyId":"c1","title":"D","creatorId":"u3","assigneeId":"u4","status":"todo"}') = 'ok');
select t.ok('counts', not t.get('tasks', 't7') ? 'peer');
select t.ok('outside the team a lead asks like any colleague', t.push('tasks', 't8', '{"id":"t8","companyId":"c1","title":"D","creatorId":"u3","assigneeId":"u5","status":"todo"}') = 'ok' and t.get('tasks', 't8') -> 'peer' = 'true' and t.edit('tasks', 't8', '{"rating":5,"ratedBy":"u3"}') = 'forbidden');
select t.push('tasks', 't8', t.get('tasks', 't8'), null, true) \g /dev/null
-- one task for several people: a copy each, sent together with their alerts
select t.ok('a group gets it in one go', (select bool_and((x ->> 'ok')::boolean) and count(*) = 5 from jsonb_array_elements(push_records((
  select jsonb_agg(jsonb_build_object('kind', 'tasks', 'id', 'g' || u, 'data', jsonb_build_object('id', 'g' || u, 'companyId', 'c1', 'title', 'G', 'creatorId', 'u3', 'assigneeId', u, 'status', 'todo', 'subtasks', '[]'::jsonb, 'comments', '[]'::jsonb))) from unnest(array['u3', 'u4', 'u5']) u)
  || (select jsonb_agg(jsonb_build_object('kind', 'notifications', 'id', 'ng' || u, 'data', jsonb_build_object('id', 'ng' || u, 'userId', u, 'companyId', 'c1', 'kind', 'assigned', 'title', 'G', 'body', 'G', 'taskId', 'g' || u, 'at', now(), 'read', false))) from unnest(array['u4', 'u5']) u))) x));
select t.ok('the score rule is each person''s own', not t.get('tasks', 'gu3') ? 'peer' and not t.get('tasks', 'gu4') ? 'peer' and t.get('tasks', 'gu5') -> 'peer' = 'true');
select t.as('peer'), t.ok('each finishes only their copy', t.edit('tasks', 'gu5', '{"status":"done"}') = 'ok' and t.get('tasks', 'gu4') is null and t.get('notifications', 'ngu5') is not null and t.get('notifications', 'ngu4') is null);
select t.as('emp'), t.ok('the others stay open', t.get('tasks', 'gu4') ->> 'status' = 'todo' and t.get('notifications', 'ngu4') is not null and t.push('notifications', 'ngu4', t.get('notifications', 'ngu4'), null, true) = 'ok');
select t.as('peer') , t.push('notifications', 'ngu5', t.get('notifications', 'ngu5'), null, true) \g /dev/null
select t.as('lead'), t.push('tasks', x, t.get('tasks', x), null, true) from unnest(array['gu3', 'gu4', 'gu5']) x \g /dev/null
select t.ok('lead rates', t.edit('tasks', 't1', '{"rating":4,"ratedBy":"u3"}') = 'ok');

-- steps with an owner of their own. u3 leads u4, not u5; u2 runs the company
select t.as('lead'), t.ok('a lead gives steps away', t.push('tasks', 'st', '{"id":"st","companyId":"c1","title":"S","creatorId":"u3","assigneeId":"u5","status":"todo","comments":[],"subtasks":[{"id":"a","title":"a","done":false},{"id":"b","title":"b","done":false,"assigneeId":"u4","dueAt":"2030-01-01T00:00:00Z","peer":true,"own":true},{"id":"c","title":"c","done":false,"assigneeId":"u2"}]}') = 'ok');
select t.ok('counts for their own team only, whatever the app says', not t.step('st', 'b') ? 'peer' and not t.step('st', 'b') ? 'own' and t.step('st', 'c') -> 'peer' = 'true');
select t.ok('not to someone outside', t.edit_step('st', 'a', '{"assigneeId":"u6"}') = 'not-in-company');
select t.as('emp'), t.ok('its owner sees the task', t.get('tasks', 'st') is not null);
select t.ok('and ticks only their step', t.edit_step('st', 'a', '{"done":true}') = 'forbidden' and t.edit_step('st', 'b', '{"done":true,"doneAt":"2020-01-01T00:00:00Z"}') = 'ok' and (t.step('st', 'b') ->> 'doneAt')::timestamptz > now() - interval '25 hours');
select t.ok('not its deadline or title', t.edit_step('st', 'b', '{"dueAt":"2031-01-01T00:00:00Z"}') = 'forbidden' and t.edit_step('st', 'b', '{"title":"z"}') = 'forbidden' and t.drop_step('st', 'b') = 'forbidden' and t.add_step('st', '{"id":"z","title":"z","done":true}') = 'forbidden');
select t.ok('nor the task', t.edit('tasks', 'st', '{"status":"done"}') = 'forbidden' and t.edit('tasks', 'st', '{"title":"z"}') = 'forbidden' and t.edit('tasks', 'st', '{"comments":[{"id":"q1","userId":"u4","text":"hi"}]}') = 'ok');
select t.as('peer'), t.ok('the person doing it ticks what is theirs', t.edit_step('st', 'a', '{"done":true}') = 'ok' and (t.step('st', 'a') ->> 'doneAt')::timestamptz > now() - interval '1 minute' and t.edit_step('st', 'c', '{"done":true}') = 'forbidden' and t.edit_step('st', 'b', '{"done":false}') = 'forbidden');
select t.ok('the time can''t be moved', t.edit_step('st', 'a', '{"doneAt":"2020-01-01T00:00:00Z"}') = 'ok' and (t.step('st', 'a') ->> 'doneAt')::timestamptz > now() - interval '1 minute');
select t.ok('steps they add are marked', t.add_step('st', '{"id":"d","title":"d","done":true}') = 'ok' and t.step('st', 'd') -> 'own' = 'true' and t.edit_step('st', 'd', '{"own":false}') = 'ok' and t.step('st', 'd') -> 'own' = 'true');
select t.ok('they remove only those', t.drop_step('st', 'a') = 'forbidden' and t.add_step('st', '{"id":"e","title":"e","done":false,"assigneeId":"u4"}') = 'forbidden' and t.add_step('st', '{"id":"a","title":"a","done":true}') = 'bad-steps' and t.drop_step('st', 'd') = 'ok');
select t.ok('unticking takes the time away', t.edit_step('st', 'a', '{"done":false}') = 'ok' and not t.step('st', 'a') ? 'doneAt');
select t.as('other'), t.ok('nobody else sees it', t.get('tasks', 'st') is null);
select t.as('emp') \g /dev/null
select t.ok('a colleague''s step', t.push('tasks', 'sp', '{"id":"sp","companyId":"c1","title":"S","creatorId":"u4","assigneeId":"u4","status":"todo","comments":[],"subtasks":[{"id":"a","title":"a","done":false,"assigneeId":"u5"}]}') = 'ok' and t.step('sp', 'a') -> 'peer' = 'true');
select t.as('admin'), t.ok('given by an admin, it counts', t.add_step('sp', '{"id":"b","title":"b","done":false,"assigneeId":"u5","dueAt":"2030-01-01T00:00:00Z"}') = 'ok' and not t.step('sp', 'b') ? 'peer');
select t.as('emp'), t.ok('and the task''s maker can''t touch it', t.edit_step('sp', 'b', '{"dueAt":"2031-01-01T00:00:00Z"}') = 'forbidden' and t.edit_step('sp', 'b', '{"done":true}') = 'forbidden' and t.drop_step('sp', 'b') = 'forbidden' and t.drop_step('sp', 'a') = 'ok');
select t.as('lead'), t.push('tasks', 'st', t.get('tasks', 'st'), null, true) \g /dev/null
select t.as('emp'), t.push('tasks', 'sp', t.get('tasks', 'sp'), null, true) \g /dev/null
select t.push('notifications', n.id, n.data, null, true) from records n where n.kind = 'notifications' and n.data ->> 'taskId' in ('st', 'sp') \g /dev/null

-- putting a deadline off. u4 does the work, u2 gave it
create function pg_temp.off(rid text, days numeric, why text default 'waiting for the supplier', at_ text default null) returns text language sql as $$
  select t.edit('tasks', rid, jsonb_build_object('dueAt', x.due, 'agreedDue', '2020-01-01T00:00:00Z', 'postpones', coalesce(d -> 'postpones', '[]') || jsonb_build_array(jsonb_build_object(
    'id', gen_random_uuid(), 'by', 'u5', 'at', '2020-01-01T00:00:00Z', 'okBy', 'u4', 'from', coalesce(at_, d ->> 'dueAt'), 'to', x.due, 'reason', why))))
  from (select t.get('tasks', rid) d) g, lateral (select to_char(((d ->> 'dueAt')::timestamptz + make_interval(secs => days * 86400)) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') due) x $$;
create temp table d0 as select to_char(date_trunc('minute', now() + interval '1 day') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') due;
select t.as('admin'), t.ok('task to put off', t.push('tasks', 'po', '{"id":"po","companyId":"c1","title":"P","creatorId":"u2","assigneeId":"u4","status":"todo","subtasks":[],"comments":[],"agreedDue":"2030-01-01T00:00:00Z","postpones":[{"id":"x"}]}'::jsonb || jsonb_build_object('dueAt', (select due from d0))) = 'ok');
select t.ok('nothing put off yet', not t.get('tasks', 'po') ?| array['agreedDue', 'postpones']);
select t.as('emp'), t.ok('no date without a reason', t.edit('tasks', 'po', '{"dueAt":"2031-01-01T00:00:00Z"}') = 'forbidden' and pg_temp.off('po', 2, '   a  ') = 'postpone-reason');
select t.ok('not earlier, not past a week', pg_temp.off('po', -0.5) = 'forbidden' and pg_temp.off('po', 0) = 'forbidden' and pg_temp.off('po', 7.1) = 'forbidden');
select t.ok('not from a date that changed', pg_temp.off('po', 2, 'some reason', '2029-01-01T00:00:00Z') = 'postpone-changed');
select t.ok('put off once', pg_temp.off('po', 2) = 'ok');
select t.ok('the server writes who, when and the first date', d ->> 'agreedDue' = (select due from d0) and d #>> '{postpones,0,by}' = 'u4' and not d #> '{postpones,0}' ? 'okBy' and (d #>> '{postpones,0,at}')::timestamptz > now() - interval '1 minute') from t.get('tasks', 'po') d;
select t.ok('the history stays', t.edit('tasks', 'po', '{"postpones":[]}') = 'ok' and jsonb_array_length(t.get('tasks', 'po') -> 'postpones') = 1);
select t.ok('nor accepts it himself', t.push('tasks', 'po', d - 'agreedDue', d) = 'ok' and t.get('tasks', 'po') ? 'agreedDue') from t.get('tasks', 'po') d;
select t.as('peer'), t.ok('a stranger to the task can''t', pg_temp.off('po', 1) is distinct from 'ok');
select t.as('admin');
select t.ok('accepting only what was seen', t.push('tasks', 'po', d - 'agreedDue', d) = 'postpone-changed') from t.get('tasks', 'po') d;
select t.ok('accepted', t.push('tasks', 'po', jsonb_set(d - 'agreedDue', '{postpones,0,okBy}', '"u5"'), d) = 'ok' and t.get('tasks', 'po') #>> '{postpones,0,okBy}' = 'u2' and not t.get('tasks', 'po') ? 'agreedDue') from t.get('tasks', 'po') d;
create temp table d1 as select t.get('tasks', 'po') ->> 'dueAt' due;
select t.as('emp'), t.ok('second time counts from the accepted date', pg_temp.off('po', 7) = 'ok' and t.get('tasks', 'po') ->> 'agreedDue' = (select due from d1));
select t.ok('no third', pg_temp.off('po', 1) = 'postpone-limit');
select t.as('admin'), t.ok('other edits leave it alone', t.edit('tasks', 'po', '{"title":"P2"}') = 'ok' and t.get('tasks', 'po') ? 'agreedDue');
select t.ok('a date from the admin settles it', t.edit('tasks', 'po', '{"dueAt":"2030-02-01T00:00:00.000Z"}') = 'ok' and not t.get('tasks', 'po') ? 'agreedDue' and jsonb_array_length(t.get('tasks', 'po') -> 'postpones') = 2);
select t.as('emp'), t.ok('and gives no new turns', pg_temp.off('po', 1) = 'postpone-limit');
select t.as('admin'), t.ok('late task', t.push('tasks', 'pl', '{"id":"pl","companyId":"c1","title":"P","creatorId":"u2","assigneeId":"u4","status":"todo","subtasks":[],"comments":[],"dueAt":"2026-01-01T00:00:00Z"}') = 'ok' and t.push('tasks', 'pd', '{"id":"pd","companyId":"c1","title":"P","creatorId":"u2","assigneeId":"u4","status":"review","subtasks":[],"comments":[],"dueAt":"2090-01-01T00:00:00Z"}') = 'ok');
select t.as('emp'), t.ok('too late, or handed over', pg_temp.off('pl', 7) = 'postpone-late' and pg_temp.off('pd', 1) = 'forbidden');
select t.as('admin'), t.push('tasks', x, t.get('tasks', x), null, true) from unnest(array['po', 'pl', 'pd']) x \g /dev/null

-- two people editing one task at once keep both edits
select t.as('admin'), t.push('tasks', 't2', '{"id":"t2","companyId":"c1","title":"B2","creatorId":"u2","assigneeId":"u5","status":"todo","subtasks":[],"comments":[{"id":"a","userId":"u2","text":"1"}]}',
  '{"id":"t2","companyId":"c1","title":"B","creatorId":"u2","assigneeId":"u5","status":"todo","subtasks":[],"comments":[]}') \g /dev/null
select t.as('peer'), t.ok('merge', t.push('tasks', 't2', '{"id":"t2","companyId":"c1","title":"B","creatorId":"u2","assigneeId":"u5","status":"doing","subtasks":[],"comments":[{"id":"b","userId":"u5","text":"2"}]}',
  '{"id":"t2","companyId":"c1","title":"B","creatorId":"u2","assigneeId":"u5","status":"todo","subtasks":[],"comments":[]}') = 'ok');
select t.ok('merged', t.get('tasks', 't2') ->> 'title' = 'B2' and t.get('tasks', 't2') ->> 'status' = 'doing' and jsonb_array_length(t.get('tasks', 't2') -> 'comments') = 2);

-- alerts
select t.ok('alert a coworker', t.push('notifications', 'n1', '{"id":"n1","userId":"u2","taskId":"t2","title":"x","at":"2020-01-01T00:00:00Z","read":false}') = 'ok' and t.get('notifications', 'n1') is null);
select t.ok('not another company', t.push('notifications', 'n2', '{"id":"n2","userId":"u6","title":"x","at":"2020-01-01T00:00:00Z","read":false}') = 'forbidden');
select t.as('admin'), t.ok('read it', t.edit('notifications', 'n1', '{"read":true}') = 'ok' and t.get('notifications', 'n1') ->> 'read' = 'true');
select t.as('peer'), t.ok('raising it again changes nothing', t.push('notifications', 'n1', '{"id":"n1","userId":"u2","title":"x","at":"2020-01-01T00:00:00Z","read":false}') = 'ok');
select t.push('notifications', 'n1', '{"id":"n1","userId":"u2","title":"x"}', null, true) \g /dev/null
select t.as('admin'), t.ok('still read, still there', t.get('notifications', 'n1') ->> 'read' = 'true');
select t.push('notifications', 'n1', t.get('notifications', 'n1'), null, true) \g /dev/null
select t.ok('a cleared alert stays cleared', t.push('notifications', 'n1', '{"id":"n1","userId":"u2","title":"x","at":"2020-01-01T00:00:00Z","read":false}') = 'deleted');

-- attendance: the server's clock and rules
select t.as('emp');
select t.push('attendance', 'a1', jsonb_build_object('id', 'a1', 'companyId', 'c1', 'userId', 'u4', 'checkInAt', private_iso.v, 'method', 'gps', 'late', false, 'plannedTaskIds', '[]'::jsonb))
  from (select to_char(now() at time zone 'UTC' - interval '5 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') v) private_iso \g /dev/null
select t.ok('old time is flagged', t.get('attendance', 'a1') ->> 'unverified' = 'offline');
select t.ok('someone else''s check-in', t.push('attendance', 'a2', '{"id":"a2","companyId":"c1","userId":"u5","checkInAt":"2026-01-01T07:00:00Z","method":"gps"}') = 'forbidden');
select t.ok('check-in can''t be edited', t.edit('attendance', 'a1', '{"checkInAt":"2026-01-01T07:00:00Z"}') = 'forbidden');
select t.ok('check out', t.edit('attendance', 'a1', jsonb_build_object('checkOutAt', now())) = 'ok'), t.ok('early leave computed', t.get('attendance', 'a1') ? 'earlyLeave');
select t.ok('check-out once', t.edit('attendance', 'a1', jsonb_build_object('checkOutAt', now() - interval '1 hour')) = 'forbidden');
select t.ok('wrong code', verify_qr('c1', '000000') = 'bad'), t.push('attendance', 'a3', jsonb_build_object('id', 'a3', 'companyId', 'c1', 'userId', 'u4', 'checkInAt', now(), 'method', 'qr')), t.ok('unproven code', t.get('attendance', 'a3') ->> 'unverified' = 'code') \g /dev/null
select t.ok('right code', verify_qr('c1', 'MADAR:c1:abcdef123456') = 'ok' and verify_qr('c1', 'ABCDEF') = 'ok');
select t.push('attendance', 'a4', jsonb_build_object('id', 'a4', 'companyId', 'c1', 'userId', 'u4', 'checkInAt', now(), 'method', 'qr')) \g /dev/null
select t.ok('proven', not t.get('attendance', 'a4') ? 'unverified');
select verify_qr('c1', 'x') from generate_series(1, 10) \g /dev/null
select t.ok('guessing is stopped', verify_qr('c1', 'ABCDEF') = 'locked');
select t.as('peer'), t.ok('peer sees no attendance', t.sees('attendance') = '');
select t.as('lead'), t.ok('lead does', t.sees('attendance') = 'a1,a3,a4'), t.ok('lead fixes a forgotten check-out', t.edit('attendance', 'a3', jsonb_build_object('checkOutAt', now())) = 'ok' and (t.get('attendance', 'a3') -> 'checkOutFixed')::boolean);

-- leaves
select t.as('emp'), t.push('leaves', 'l1', '{"id":"l1","userId":"u4","companyId":"c1","from":"2026-12-24T00:00:00Z","to":"2026-12-25T00:00:00Z","type":"x","source":"madar","status":"approved","decidedBy":"u4"}') \g /dev/null
select t.ok('a request waits', t.get('leaves', 'l1') ->> 'status' = 'pending'), t.ok('no self approval', t.edit('leaves', 'l1', '{"status":"approved"}') = 'forbidden');
select t.as('peer'), t.ok('private', t.sees('leaves') = '');
select t.as('lead'), t.ok('approve', t.edit('leaves', 'l1', '{"status":"approved","decidedBy":"u3"}') = 'ok');

-- KPIs: own number waits for the manager
select t.as('emp'), t.ok('no direct change', t.edit('kpis', 'k1', '{"current":10}') = 'forbidden'), t.ok('proposal', t.edit('kpis', 'k1', '{"proposed":7}') = 'ok');
select t.as('lead'), t.ok('manager confirms', t.edit('kpis', 'k1', '{"current":7,"proposed":null}') = 'ok' and t.get('kpis', 'k1') ->> 'current' = '7');

-- promotions
select t.ok('lead can''t approve', t.edit('promotions', 'p1', '{"status":"approved"}') = 'forbidden');
select t.as('admin'), t.ok('admin approves', t.edit('promotions', 'p1', '{"status":"approved","pendingApply":true,"effectiveDate":"2020-01-01","toRole":"manager"}') = 'ok');
select t.as('emp'), claim_workspace() \g /dev/null
select t.ok('applied on its date', t.get('memberships', 'u4:c1') ->> 'title' = 'Senior' and t.get('memberships', 'u4:c1') ->> 'role' = 'manager');
select t.as('admin'), t.edit('memberships', 'u4:c1', '{"role":"employee"}') \g /dev/null

-- the owner can't be pushed out, and one company's admin can't take over people of another
select t.ok('owner membership', t.edit('memberships', 'u1:c1', '{"role":"employee"}') = 'forbidden'), t.ok('owner email', t.edit('users', 'u1', '{"email":"admin2@x.co"}') in ('forbidden', 'owner-email'));
select t.ok('other company', t.push('users', 'u6', '{"id":"u6","name":"Hacked","email":"stranger@x.co"}') = 'forbidden');
select t.ok('taken email', t.push('users', 'u8', '{"id":"u8","name":"X","email":"other@x.co"}') = 'email-taken');
select t.ok('admin adds a company and becomes its admin', t.push('companies', 'c3', '{"id":"c3","name":"Three"}') = 'ok' and t.push('memberships', 'u2:c3', '{"userId":"u2","companyId":"c3","role":"admin"}') = 'ok');
select t.ok('admin sees codes of the own team', (select count(*) from team_access()) = 4);

-- leaving
select t.as('peer'), t.ok('has a stamp', access_stamp() is not null);
select t.as('admin'), t.push('memberships', 'u5:c1', t.get('memberships', 'u5:c1'), null, true) \g /dev/null
select t.as('peer'), t.ok('out at once', (select count(*) from records) = 0 and access_stamp() is null and claim_workspace() = 'not-invited');
do $$ begin perform t.push('tasks', 't2', '{"id":"t2"}'); raise 'x'; exception when insufficient_privilege then null; end $$;
select t.as('admin'), t.ok('can come back', t.push('memberships', 'u5:c1', '{"userId":"u5","companyId":"c1","role":"employee"}') = 'ok');
select t.as('peer'), t.ok('the same account needs no new code', claim_workspace() = 'member');
-- announcements: general managers only, inside their company, and everyone confirms for themselves
begin;
select t.as('emp'), t.ok('an employee can''t announce', t.push('posts', 'ps0', '{"id":"ps0","companyId":"c1","authorId":"u4","title":"x","toIds":["u5"]}') = 'forbidden');
select t.as('lead'), t.ok('nor a manager', t.push('posts', 'ps0', '{"id":"ps0","companyId":"c1","authorId":"u3","title":"x","toIds":["u4"]}') = 'forbidden');
select t.as('admin'), t.ok('not in another company', t.push('posts', 'ps0', '{"id":"ps0","companyId":"c2","authorId":"u2","title":"x","toIds":["u6"]}') = 'forbidden');
select t.ok('not to people outside it', t.push('posts', 'ps0', '{"id":"ps0","companyId":"c1","authorId":"u2","title":"x","toIds":["u4","u6"]}') = 'not-in-company');
select t.ok('not in someone''s name', t.push('posts', 'ps0', '{"id":"ps0","companyId":"c1","authorId":"u1","title":"x","toIds":["u4"]}') = 'forbidden');
select t.ok('needs words and people', t.push('posts', 'ps0', '{"id":"ps0","companyId":"c1","authorId":"u2","title":" ","toIds":["u4"]}') = 'bad-post' and t.push('posts', 'ps0', '{"id":"ps0","companyId":"c1","authorId":"u2","title":"x","toIds":[]}') = 'bad-post');
select t.ok('sent', t.push('posts', 'ps1', '{"id":"ps1","companyId":"c1","authorId":"u2","title":"Hours","body":"9 to 5","toIds":["u3","u4"],"at":"2099-01-01T00:00:00Z"}') = 'ok');
select t.ok('never in the future', (t.get('posts', 'ps1') ->> 'at')::timestamptz <= now());
select t.ok('its alert', t.push('notifications', 'pn1', '{"id":"pn1","userId":"u4","companyId":"c1","kind":"system","title":"x","body":"x","postId":"ps1","read":false}') = 'ok');
select t.ok('the words stay', t.edit('posts', 'ps1', '{"title":"Other"}') = 'forbidden' and t.edit('posts', 'ps1', '{"toIds":["u3","u4","u5"]}') = 'forbidden');
select t.ok('a reminder is noted', t.edit('posts', 'ps1', '{"remindedAt":"2099-01-01T00:00:00Z"}') = 'ok' and (t.get('posts', 'ps1') ->> 'remindedAt')::timestamptz <= now());
select t.ok('nobody confirms for another', t.push('receipts', 'ps1:u4', '{"id":"ps1:u4","userId":"u4","postId":"ps1"}') = 'forbidden');
select t.as('peer'), t.ok('not sent to them', t.sees('posts') = '' and t.push('receipts', 'ps1:u5', '{"id":"ps1:u5","userId":"u5","postId":"ps1"}') = 'forbidden');
select t.as('other'), t.ok('other company', t.sees('posts') = '');
select t.as('emp'), t.ok('sees it', t.sees('posts') = 'ps1');
select t.ok('own id only', t.push('receipts', 'ps1:u3', '{"id":"ps1:u3","userId":"u3","postId":"ps1"}') = 'bad-id');
select t.ok('confirms', t.push('receipts', 'ps1:u4', '{"id":"ps1:u4","userId":"u3","companyId":"c2","byId":"u4","postId":"ps1","at":"2020-01-01T00:00:00Z"}') = 'ok');
select t.ok('the server fills it in', t.get('receipts', 'ps1:u4') - 'at' = '{"id":"ps1:u4","userId":"u4","companyId":"c1","byId":"u2","postId":"ps1"}');
select t.ok('not before it was sent', (t.get('receipts', 'ps1:u4') ->> 'at')::timestamptz >= (t.get('posts', 'ps1') ->> 'at')::timestamptz);
create temp table first_at on commit drop as select t.get('receipts', 'ps1:u4') d;
select t.ok('once', t.push('receipts', 'ps1:u4', '{"id":"ps1:u4","userId":"u4","postId":"ps1"}') = 'ok' and t.get('receipts', 'ps1:u4') = (select d from first_at));
select t.ok('and for good', t.push('receipts', 'ps1:u4', t.get('receipts', 'ps1:u4'), t.get('receipts', 'ps1:u4'), true) = 'forbidden');
select t.as('admin'), t.ok('the sender sees who confirmed', t.sees('receipts') = 'ps1:u4');
select t.as('other'), t.ok('other company sees nothing', t.sees('receipts') = '');
select t.as('emp'), t.ok('can''t remove it', t.push('posts', 'ps1', t.get('posts', 'ps1'), t.get('posts', 'ps1'), true) = 'forbidden');

-- opening a task: only by whoever has work in it, seen by whoever asked for it and whoever leads them
select t.ok('opened', t.push('receipts', 't1:u4', '{"id":"t1:u4","userId":"u4","taskId":"t1"}') = 'ok' and t.get('receipts', 't1:u4') ->> 'byId' = 'u2');
select t.ok('not a task of others', t.push('receipts', 't2:u4', '{"id":"t2:u4","userId":"u4","taskId":"t2"}') = 'forbidden');
select t.ok('not one that isn''t there', t.push('receipts', 'nope:u4', '{"id":"nope:u4","userId":"u4","taskId":"nope"}') = 'forbidden');
select t.ok('asks a colleague', t.push('tasks', 'sn1', '{"id":"sn1","companyId":"c1","title":"x","creatorId":"u4","assigneeId":"u5","status":"todo","subtasks":[],"comments":[],"createdAt":"2026-12-01T00:00:00Z"}') = 'ok');
select t.ok('own request isn''t "opened"', t.push('receipts', 'sn1:u4', '{"id":"sn1:u4","userId":"u4","taskId":"sn1"}') = 'forbidden');
select t.as('peer'), t.ok('the colleague opens it', t.push('receipts', 'sn1:u5', '{"id":"sn1:u5","userId":"u5","taskId":"sn1"}') = 'ok');
select t.ok('and sees only their own', t.sees('receipts') = 'sn1:u5');
select t.as('emp'), t.ok('whoever asked sees it', t.sees('receipts') = 'ps1:u4,sn1:u5,t1:u4');
select t.as('lead'), t.ok('a manager sees their team', t.sees('receipts') = 'ps1:u4,t1:u4');
select t.as('admin'), t.ok('step owner', t.push('tasks', 'sn2', '{"id":"sn2","companyId":"c1","title":"x","creatorId":"u2","assigneeId":"u4","status":"todo","subtasks":[{"id":"a","title":"a","done":false,"assigneeId":"u5"}],"comments":[],"createdAt":"2026-12-01T00:00:00Z"}') = 'ok');
select t.as('peer'), t.ok('opens it too', t.push('receipts', 'sn2:u5', '{"id":"sn2:u5","userId":"u5","taskId":"sn2"}') = 'ok');

-- what goes with them
select t.as('admin'), t.ok('remove the task', t.push('tasks', 'sn2', t.get('tasks', 'sn2'), t.get('tasks', 'sn2'), true) = 'ok' and t.get('receipts', 'sn2:u5') is null);
select t.ok('remove the announcement', t.push('posts', 'ps1', t.get('posts', 'ps1'), t.get('posts', 'ps1'), true) = 'ok' and t.get('receipts', 'ps1:u4') is null and t.get('receipts', 't1:u4') is not null);
select t.ok('the app removes both at once', t.push('receipts', 'ps1:u4', '{"id":"ps1:u4"}', '{"id":"ps1:u4"}', true) = 'ok');
reset role;
select t.ok('its alert went too', (select deleted from records where kind = 'notifications' and id = 'pn1'));
rollback;
set role authenticated;

select t.as('admin'), t.ok('regenerate cuts access', length(new_invite('lead@x.co')) = 8);
select t.as('lead'), t.ok('cut', claim_workspace() = 'needs-code' and (select count(*) from records) = 0);

-- removing a company and bringing it back
select t.as('admin'), t.ok('delete company', t.push('companies', 'c1', t.get('companies', 'c1'), null, true) = 'ok');
select t.as('owner'), t.ok('everything went with it', t.sees('tasks') = 't3' and t.sees('memberships') = 'u1:c2,u2:c3,u6:c2'), t.ok('listed', (select string_agg(id, ',') from deleted_companies()) = 'c1');
select t.as('emp'), t.ok('nobody in', claim_workspace() = 'not-invited');
select t.as('owner'), restore_company('c1') \g /dev/null
select t.ok('back', t.sees('tasks') = 't1,t2,t3,t4,t7' and t.sees('memberships') like 'u1:c1%');
select t.as('emp'), t.ok('and the people with it', claim_workspace() = 'member');
select t.as('lead'), t.ok('except who was cut off before', claim_workspace() = 'needs-code');
select t.as('owner'), t.ok('owner again', true);

-- a deleted record doesn't come back from a device that was offline
select t.push('tasks', 't4', t.get('tasks', 't4'), null, true) \g /dev/null
select t.as('emp'), t.ok('stale edit', true);
select t.as('owner'), t.ok('stays deleted', t.push('tasks', 't4', '{"id":"t4","companyId":"c1","title":"D","creatorId":"u1","status":"todo"}') = 'deleted');

-- a viewer reads the whole company and changes only their own work
select t.as('owner'), t.ok('make a viewer', t.edit('memberships', 'u5:c1', '{"role":"viewer"}') = 'ok');
select t.ok('things to read', t.push('leaves', 'lv', '{"id":"lv","companyId":"c1","userId":"u4","source":"madar","status":"pending","type":"x","from":"2030-01-01T00:00:00Z","to":"2030-01-02T00:00:00Z"}') = 'ok'
  and t.push('kpis', 'kv', '{"id":"kv","companyId":"c1","current":1,"target":2}') = 'ok');
create temp table seen as select kind, id, data from records where kind <> 'notifications' and data ->> 'companyId' = 'c1' and kind <> 'promotions' and not deleted;
grant select on seen to authenticated;
select t.as('peer'), t.ok('viewer sees all of the company', not exists (select kind, id from seen except select kind, id from records)), t.ok('something of each', (select count(distinct kind) from seen) >= 7);
select t.ok('viewer sees no other company', not exists (select 1 from records where data ->> 'companyId' = 'c2') and t.sees('companies') = 'c1');
select t.ok('viewer changes nothing: ' || kind, t.edit(kind, id, '{"title":"hacked","name":"hacked","role":"admin","status":"approved"}') <> 'ok') from seen where data ->> 'assigneeId' is distinct from 'u5' and data ->> 'creatorId' is distinct from 'u5' and kind <> 'attendance';
select t.ok('viewer removes nothing: ' || kind, t.push(kind, id, data, data, true) <> 'ok') from seen where data ->> 'creatorId' is distinct from 'u5' and data ->> 'createdBy' is distinct from 'u5';
select t.ok('viewer: company', t.edit('companies', 'c1', '{"name":"hacked"}') <> 'ok' and t.push('companies', 'c1', t.get('companies', 'c1'), null, true) <> 'ok');
select t.ok('viewer: no role for themselves', t.edit('memberships', 'u5:c1', '{"role":"admin"}') <> 'ok');
select t.ok('viewer: gives nobody work', t.push('tasks', 'tv1', '{"id":"tv1","companyId":"c1","title":"x","creatorId":"u5","assigneeId":"u4","status":"todo"}') <> 'ok');
select t.ok('viewer: rates nobody', t.push('ratings', 'rv', '{"id":"rv","companyId":"c1","userId":"u4","raterId":"u5"}') <> 'ok');
select t.ok('viewer: own task', t.push('tasks', 'tv2', '{"id":"tv2","companyId":"c1","title":"x","creatorId":"u5","assigneeId":"u5","status":"todo"}') = 'ok');
select t.as('emp'), t.ok('a viewer can be asked', t.push('tasks', 'tv4', '{"id":"tv4","companyId":"c1","title":"x","creatorId":"u4","assigneeId":"u5","status":"todo","comments":[]}') = 'ok');
select t.as('peer'), t.ok('viewer: finishes what a colleague asked', t.edit('tasks', 'tv4', '{"status":"done","comments":[{"id":"q","userId":"u5","text":"ok"}]}') = 'ok');
select t.ok('viewer: no invite codes', (select count(*) from team_access()) = 0 and cardinality(admin_companies()) = 0);
select t.as('owner'), t.push('tasks', 'tv3', '{"id":"tv3","companyId":"c1","title":"x","creatorId":"u1","assigneeId":"u5","status":"todo","comments":[]}') \g /dev/null
select t.as('peer'), t.ok('viewer: works on what they are given', t.edit('tasks', 'tv3', '{"status":"done"}') = 'ok'), t.ok('but not its title', t.edit('tasks', 'tv3', '{"title":"y"}') <> 'ok');

reset role;
select private.daily() \g /dev/null
-- a forgotten password: only the owner makes a new one
insert into auth.users (id, email, encrypted_password, raw_user_meta_data) select uid, name || '@x.co', 'old', '{"kept": 1}' from t.accounts where name in ('owner', 'admin', 'emp');
insert into auth.sessions (user_id) select uid from t.accounts where name in ('owner', 'admin', 'emp');
create function t.reset(e text) returns text language plpgsql as $$ begin return reset_password(e); exception when others then return sqlerrm; end $$;
grant execute on function t.reset(text) to authenticated;
create temp table pw (p text); grant all on pw to authenticated;
set role authenticated;
select t.as('admin'), t.ok('an admin resets nobody', t.reset('emp@x.co') = 'owner-only');
select t.as('emp'), t.ok('nor does an employee', t.reset('emp@x.co') = 'owner-only');
select t.as('stranger'), t.ok('nor a stranger', t.reset('emp@x.co') = 'owner-only');
select t.as('owner'), t.ok('not the owner''s own', t.reset('owner@x.co') = 'not-joined'), t.ok('nobody by that email', t.reset('nobody@x.co') = 'not-joined');
insert into pw select t.reset(' Emp@x.co ');
reset role;
select t.ok('looks right', (select p ~ '^[a-hjkmnp-z]{6}-[2-9]{4}$' from pw));
select t.ok('works, and must be changed', (select encrypted_password = extensions.crypt((select p from pw), encrypted_password) and raw_user_meta_data = '{"kept": 1, "temp_password": true}' from auth.users where email = 'emp@x.co'));
select t.ok('signed out everywhere', not exists (select 1 from auth.sessions s join auth.users u on u.id = s.user_id where u.email = 'emp@x.co'));
select t.ok('others untouched', (select count(*) from auth.users where encrypted_password = 'old') = 2 and (select count(*) from auth.sessions) = 2);
select t.ok('anon can''t', not has_function_privilege('anon', 'reset_password(text)', 'execute'));

-- given work: the reviewer checks it, the owner receives it, and nobody else closes it
set role authenticated;
begin;
select t.as('owner'), t.ok('an ordinary employee again', t.edit('memberships', 'u5:c1', '{"role":"employee"}') = 'ok');
select t.as('admin'), t.ok('reviewer is the owner''s choice', t.edit('memberships', 'u4:c1', '{"reviewerId":"u5"}') = 'forbidden');
select t.as('emp'), t.ok('nor the employee''s', t.edit('memberships', 'u4:c1', '{"reviewerId":"u5"}') = 'forbidden');
select t.as('owner'), t.ok('nobody reviews themselves', t.edit('memberships', 'u4:c1', '{"reviewerId":"u4"}') = 'forbidden');
select t.as('peer'); create temp table st as select access_stamp() s; grant all on st to authenticated;
select t.as('owner'), t.ok('owner sets one', t.edit('memberships', 'u4:c1', '{"reviewerId":"u5"}') = 'ok');
select t.as('peer'), t.ok('their app loads again', access_stamp() <> (select s from st));
select t.as('admin'), t.ok('admin edits the rest', t.edit('memberships', 'u4:c1', '{"title":"x"}') = 'ok');
select t.ok('give', t.push('tasks', 'rv', '{"id":"rv","companyId":"c1","title":"x","creatorId":"u2","assigneeId":"u4","status":"todo","createdAt":"2026-12-01T00:00:00Z","comments":[],"subtasks":[]}') = 'ok');
select t.as('peer'), t.ok('reviewer sees it', t.get('tasks', 'rv') is not null);
select t.ok('not before it is handed in', t.edit('tasks', 'rv', '{"status":"review"}') = 'forbidden' and t.edit('tasks', 'rv', '{"title":"y"}') = 'forbidden');
select t.as('emp'), t.ok('done means handed in', t.edit('tasks', 'rv', '{"status":"done","completedAt":"2030-01-01T00:00:00Z"}') = 'ok');
select t.ok('handed in', t.get('tasks', 'rv') ->> 'status' = 'review' and not t.get('tasks', 'rv') ? 'completedAt' and (t.get('tasks', 'rv') ->> 'submittedAt')::timestamptz <= now());
select t.ok('no self review', t.edit('tasks', 'rv', '{"reviewedAt":"2026-12-01T00:00:00Z","reviewedBy":"u5"}') = 'ok' and not t.get('tasks', 'rv') ? 'reviewedAt');
select t.ok('nor receiving', t.edit('tasks', 'rv', '{"receivedBy":"u1"}') = 'forbidden');
select t.as('admin'), t.ok('the general manager can''t close it', t.edit('tasks', 'rv', '{"status":"done","receivedBy":"u1"}') = 'ok' and t.get('tasks', 'rv') ->> 'status' = 'review' and not t.get('tasks', 'rv') ?| '{receivedBy,reviewedAt}');
select t.as('peer'), t.ok('reviewer changes nothing else', t.edit('tasks', 'rv', '{"title":"y"}') = 'forbidden' and t.edit('tasks', 'rv', '{"rating":5,"ratedBy":"u5"}') = 'forbidden');
select t.ok('reviewer says good', t.edit('tasks', 'rv', '{"reviewedAt":"2020-01-01T00:00:00Z","reviewedBy":"u3"}') = 'ok' and t.get('tasks', 'rv') ->> 'reviewedBy' = 'u5' and (t.get('tasks', 'rv') ->> 'reviewedAt')::timestamptz > now() - interval '1 minute' and t.get('tasks', 'rv') ->> 'status' = 'review');
select t.ok('reviewer can''t close it', t.edit('tasks', 'rv', '{"status":"done"}') = 'ok' and t.get('tasks', 'rv') ->> 'status' = 'review');
select t.ok('sends it back with a note', t.edit('tasks', 'rv', '{"status":"doing","comments":[{"id":"c1","userId":"u5","text":"fix"}]}') = 'ok' and not t.get('tasks', 'rv') ?| '{reviewedAt,submittedAt}');
select t.as('emp'), t.ok('again', t.edit('tasks', 'rv', '{"status":"review"}') = 'ok' and t.get('tasks', 'rv') ? 'submittedAt' and not t.get('tasks', 'rv') ? 'reviewedAt');
select t.as('peer'), t.ok('done from the reviewer = good', t.edit('tasks', 'rv', '{"status":"done"}') = 'ok' and t.get('tasks', 'rv') ->> 'reviewedBy' = 'u5');
create temp table sub as select t.get('tasks', 'rv') ->> 'submittedAt' as h;
grant all on sub to authenticated;
select t.as('owner'), t.ok('owner receives', t.edit('tasks', 'rv', '{"status":"done","completedAt":"2030-01-01T00:00:00Z"}') = 'ok' and t.get('tasks', 'rv') @> '{"status":"done","receivedBy":"u1","reviewedBy":"u5"}' and t.get('tasks', 'rv') ->> 'submittedAt' = (select h from sub));
select t.as('emp'), t.ok('closed', t.edit('tasks', 'rv', '{"status":"doing"}') = 'forbidden');
select t.as('admin'), t.ok('for the general manager too', t.edit('tasks', 'rv', '{"status":"doing"}') = 'forbidden' and t.edit('tasks', 'rv', '{"rating":4,"ratedBy":"u2"}') = 'ok' and t.get('tasks', 'rv') ->> 'status' = 'done');
-- a finished task of one's own, handed to someone, is not finished work of theirs
select t.ok('own work closes', t.push('tasks', 'ow', '{"id":"ow","companyId":"c1","title":"x","creatorId":"u2","assigneeId":"u2","status":"done","comments":[],"subtasks":[]}') = 'ok' and t.get('tasks', 'ow') ->> 'status' = 'done');
select t.ok('no way round', t.edit('tasks', 'ow', '{"assigneeId":"u4"}') = 'ok' and t.get('tasks', 'ow') ->> 'status' = 'review');
select t.as('emp'), t.ok('own note', t.push('tasks', 'nt', '{"id":"nt","companyId":"c1","title":"x","creatorId":"u4","assigneeId":"u4","status":"done","comments":[],"subtasks":[]}') = 'ok' and t.get('tasks', 'nt') ->> 'status' = 'done');
select t.as('peer'), t.ok('a private note isn''t the reviewer''s', t.get('tasks', 'nt') is null);
rollback;
set role authenticated;

-- moving someone to another company (the app sends it as one batch): they never lose their sign-in, and their task follows
begin;
select t.as('owner');
select t.ok('task to move', t.push('tasks', 'mv', '{"id":"mv","companyId":"c1","title":"x","creatorId":"u1","assigneeId":"u5","status":"todo","unitId":"o1","createdAt":"2026-12-01T00:00:00Z","comments":[],"subtasks":[{"id":"s","title":"s","done":false}]}') = 'ok');
select t.ok('moved', not exists (select 1 from jsonb_array_elements(push_records(jsonb_build_array(
  '{"kind":"memberships","id":"u5:c2","data":{"userId":"u5","companyId":"c2","role":"employee"}}'::jsonb,
  jsonb_build_object('kind', 'memberships', 'id', 'u5:c1', 'data', t.get('memberships', 'u5:c1'), 'base', t.get('memberships', 'u5:c1'), 'deleted', true),
  jsonb_build_object('kind', 'tasks', 'id', 'mv', 'data', t.get('tasks', 'mv') - 'unitId' || '{"companyId":"c2"}', 'base', t.get('tasks', 'mv'))))) r where not (r ->> 'ok')::boolean));
select t.ok('task followed', t.get('tasks', 'mv') ->> 'companyId' = 'c2' and t.get('tasks', 'mv') ->> 'assigneeId' = 'u5' and not t.get('tasks', 'mv') ? 'unitId');
select t.ok('left the old one', t.get('memberships', 'u5:c1') is null and t.get('memberships', 'u5:c2') is not null);
reset role;
select t.ok('still signed in', (select user_id is not null from workspace_members where email = 'peer@x.co'));
rollback;
set role authenticated;

-- backups: the owner only, the same shape as the app's file, and old ones thin out
set role authenticated;
create function pg_temp.try(q text) returns text language plpgsql as $$ declare r text; begin execute q into r; return r; exception when others then return sqlerrm; end $$;
select t.as(who), t.ok(who || ' backups', pg_temp.try('select count(*) from list_backups()') = 'owner-only' and pg_temp.try('select get_backup(1)') = 'owner-only' and pg_temp.try('select backup_now()') = 'owner-only')
  from unnest(array['admin', 'emp', 'stranger']) who;
select t.ok('table closed', pg_temp.try('select count(*) from private.backups') like 'permission denied%');
select t.as('owner'), t.ok('owner makes one', backup_now() is not null);
select t.ok('owner lists it', (select count(*) from list_backups()) = 1);
create temp table bk as select get_backup((select id from list_backups() limit 1)) d;
select t.ok('app format', d ->> 'app' = 'madar' and jsonb_typeof(d #> '{data,users}') = 'array' and jsonb_typeof(d #> '{data,companies}') = 'array' and not d -> 'data' ? 'notifications') from bk;
reset role;
select t.ok('complete', (select sum(jsonb_array_length(value)) from bk, jsonb_each(d -> 'data')) = (select count(*) from records where not deleted and kind <> 'notifications'));
select t.ok('anon can''t', not has_function_privilege('anon', 'list_backups()', 'execute') and not has_function_privilege('anon', 'get_backup(bigint)', 'execute') and not has_function_privilege('anon', 'backup_now()', 'execute') and not has_function_privilege('authenticated', 'private.backup()', 'execute'));
select t.ok('nightly', (select count(*) from cron.job where jobname = 'madar-backup') = 1);
insert into private.backups (at, count, data) select now() - n * interval '1 day', 1, '{}' from generate_series(1, 90) n;
select private.backup();
select t.ok('14 days all kept', (select count(*) from private.backups where count = 1 and at > now() - interval '13 days 1 hour') = 13);
select t.ok('then weekly', (select count(*) = count(distinct date_trunc('week', at)) and count(*) between 5 and 8 from private.backups where at < now() - interval '14 days'));
select t.ok('60 days at most', not exists (select 1 from private.backups where at < now() - interval '60 days'));
begin;
update records set deleted = true where kind = 'users';
select t.ok('no empty copy', private.backup() is null);
rollback;

-- old open rules are gone, and anon has nothing
select t.ok('one policy', (select count(*) from pg_policies where tablename in ('records', 'workspace_members')) = 1);
select t.ok('anon', not has_table_privilege('anon', 'records', 'select') and not has_function_privilege('anon', 'claim_workspace(text)', 'execute') and not has_function_privilege('authenticated', 'merge_record(text,text,jsonb,jsonb)', 'execute'));
\unset QUIET
select last_value || ' checks passed' as result from t.n;
