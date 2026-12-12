-- Every shop's data is a handful of JSON documents per user:
-- products, orders, todos, parties, settings and one document per day of entries.
create table public.kdocs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  body jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key),
  constraint kdocs_key_format check (key ~ '^(e-[0-9]{4}-[0-9]{2}-[0-9]{2}|products|orders|todos|parties|settings)$'),
  constraint kdocs_body_size check (octet_length(body::text) < 400000)
);

create index kdocs_user_updated_idx on public.kdocs (user_id, updated_at);

create function public.kdocs_before() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and (select count(*) from public.kdocs where user_id = new.user_id) >= 4000 then
    raise exception 'too many documents' using errcode = '54000';
  end if;
  new.updated_at := now();
  return new;
end
$$;

create trigger kdocs_before before insert or update on public.kdocs
for each row execute function public.kdocs_before();

alter table public.kdocs enable row level security;

create policy kdocs_select_own on public.kdocs for select to authenticated
  using ((select auth.uid()) = user_id);
create policy kdocs_insert_own on public.kdocs for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy kdocs_update_own on public.kdocs for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy kdocs_delete_own on public.kdocs for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.kdocs from anon;
grant select, insert, update, delete on public.kdocs to authenticated;

-- Daily AI usage per user. Only the AI Edge Function (service role) writes here.
create table public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default ((now() at time zone 'Asia/Karachi')::date),
  calls integer not null default 0,
  scans integer not null default 0,
  primary key (user_id, day)
);

alter table public.ai_usage enable row level security;
create policy ai_usage_select_own on public.ai_usage for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.ai_usage from anon;
revoke all on public.ai_usage from authenticated;
grant select on public.ai_usage to authenticated;

-- Atomically spend one AI call (or photo scan) from today's allowance.
-- Returns false when the daily limit is already used up.
create function public.ai_take(p_user uuid, p_kind text, p_limit integer) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Karachi')::date;
  n integer;
begin
  insert into public.ai_usage (user_id, day) values (p_user, today)
  on conflict (user_id, day) do nothing;

  if p_kind = 'scan' then
    update public.ai_usage set scans = scans + 1
    where user_id = p_user and day = today and scans < p_limit
    returning scans into n;
  else
    update public.ai_usage set calls = calls + 1
    where user_id = p_user and day = today and calls < p_limit
    returning calls into n;
  end if;
  return n is not null;
end
$$;

revoke all on function public.ai_take(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.ai_take(uuid, text, integer) to service_role;
