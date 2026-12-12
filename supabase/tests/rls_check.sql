-- Run in the Supabase SQL editor. It creates two throw-away users, checks that
-- one shop can never read or change another's data, then rolls everything back
-- by raising an error on purpose. Expected result text:
--   A wrote 2 docs; A insert for B: blocked; bad key: blocked; A sees 2; B sees 0;
--   B updated 0 of As rows; B deleted 0 of As rows; ai_take: blocked;
--   ai_usage write: blocked; anon read: blocked; service ai_take 1st=true 2nd=false;
do $$
declare
  a uuid := '00000000-0000-0000-0000-0000000000a1';
  b uuid := '00000000-0000-0000-0000-0000000000a2';
  r text := '';
  n int;
begin
  insert into auth.users (id, instance_id, aud, role, email) values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rls-a@test.invalid'),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rls-b@test.invalid');

  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.kdocs (key, body) values ('products', '{"items":[1]}');
  insert into public.kdocs (key, body) values ('e-2026-12-12', '{"items":[]}');
  r := r || 'A wrote 2 docs; ';

  begin insert into public.kdocs (user_id, key, body) values (b, 'products', '{}'); r := r || 'A inserted for B: ALLOWED (BAD); ';
  exception when others then r := r || 'A insert for B: blocked; '; end;

  begin insert into public.kdocs (key, body) values ('badkey', '{}'); r := r || 'bad key: ALLOWED (BAD); ';
  exception when others then r := r || 'bad key: blocked; '; end;

  select count(*) into n from public.kdocs; r := r || 'A sees ' || n || '; ';

  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from public.kdocs; r := r || 'B sees ' || n || '; ';
  update public.kdocs set body = '{"x":1}' where key = 'products'; get diagnostics n = row_count; r := r || 'B updated ' || n || ' of As rows; ';
  delete from public.kdocs where key = 'products'; get diagnostics n = row_count; r := r || 'B deleted ' || n || ' of As rows; ';

  begin perform public.ai_take(b, 'chat', 5); r := r || 'ai_take callable by user (BAD); ';
  exception when others then r := r || 'ai_take: blocked; '; end;

  begin insert into public.ai_usage (user_id) values (b); r := r || 'ai_usage write by user (BAD); ';
  exception when others then r := r || 'ai_usage write: blocked; '; end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin select count(*) into n from public.kdocs; r := r || 'anon read: ALLOWED ' || n || ' (BAD); ';
  exception when others then r := r || 'anon read: blocked; '; end;

  reset role;
  r := r || 'service ai_take 1st=' || public.ai_take(a, 'chat', 1) || ' 2nd=' || public.ai_take(a, 'chat', 1) || '; ';

  raise exception 'RLS RESULT: %', r;
end
$$;
