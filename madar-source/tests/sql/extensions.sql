-- stand-ins for pg_net and pg_cron, which a plain Postgres doesn't have
create schema net; create table net.calls (url text, at timestamptz default now());
create function net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls (url) values (url); select 1::bigint $$;
create schema cron; create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n, s, c); select 1::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n; select true $$;
