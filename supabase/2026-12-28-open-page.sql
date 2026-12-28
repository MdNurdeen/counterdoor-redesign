-- New restaurants: a short link, a private preview, and a way for the owner to open the page. Before this nothing could open it.
create or replace function public.cd_link_from(p_name text) returns text
language plpgsql immutable set search_path to 'public' as $f$
declare w text; s text := ''; n int := 0;
begin
  foreach w in array regexp_split_to_array(trim(both '-' from regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_name, '')), '\([^)]*\)', ' ', 'g'), '[''’`.]', '', 'g'), '[^a-z0-9]+', '-', 'g')), '-') loop
    exit when n >= 3 or length(s) + length(w) > 29;
    if w <> '' then s := s || case when s = '' then '' else '-' end || w; n := n + 1; end if;
  end loop;
  return case when length(s) < 3 then 'restaurant' else s end;
end $f$;

do $m$
declare d text;
begin
  d := pg_get_functiondef('public.create_own_restaurant(text,text)'::regprocedure);
  if d !~ 'v_slug := trim\(both ''-''[^;]*gen_random_bytes\(3\), ''hex''\)\);' then raise exception 'create: not the text we expected'; end if;
  d := regexp_replace(d, 'v_slug := trim\(both ''-''[^;]*gen_random_bytes\(3\), ''hex''\)\);', $q$v_slug := public.cd_link_from(v_name) || case when tries = 1 then '' when tries < 5 then '-' || tries else '-' || lower(encode(gen_random_bytes(2), 'hex')) end;$q$);
  execute d;
  d := pg_get_functiondef('public.cd_get_public_shelf_v04(text)'::regprocedure);
  if position($q$r.status not in ('live','demo') then$q$ in d) = 0 then raise exception 'shelf: not the text we expected'; end if;
  d := replace(d, $q$r.status not in ('live','demo') then$q$, $q$(r.status not in ('live','demo') and coalesce(current_setting('cd.preview', true), '') <> r.id::text) then$q$);
  execute d;
end $m$;

create table if not exists public.page_previews (
  token_hash text primary key, restaurant_id uuid not null references public.restaurants(id) on delete cascade, expires_at timestamptz not null);
alter table public.page_previews enable row level security;
revoke all on public.page_previews from anon, authenticated;

create or replace function public.member_preview() returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare ctx record; t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  select * into ctx from public.cd_member_context();
  if ctx.member_role not in ('owner', 'manager') then raise exception 'those settings need owner access'; end if;
  delete from public.page_previews where expires_at < now();
  insert into public.page_previews values (encode(sha256(convert_to(t, 'utf8')), 'hex'), ctx.restaurant_id, now() + interval '2 hours');
  return jsonb_build_object('token', t);
end $f$;

create or replace function public.get_preview_shelf(p_slug text, p_token text) returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare rid uuid; out_j jsonb;
begin
  select p.restaurant_id into rid from public.page_previews p join public.restaurants r on r.id = p.restaurant_id
   where p.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex') and p.expires_at > now() and r.slug = p_slug;
  if rid is null then raise exception 'preview not available'; end if;
  perform set_config('cd.preview', rid::text, true);
  out_j := public.get_public_shelf(p_slug);
  perform set_config('cd.preview', '', true);
  return out_j;
end $f$;

create or replace function public.member_set_link(p_slug text) returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare ctx record; r public.restaurants; s text := lower(trim(coalesce(p_slug, '')));
begin
  select * into ctx from public.cd_member_context();
  if ctx.member_role <> 'owner' then raise exception 'those settings need owner access'; end if;
  perform public.cd_require_pin(ctx.restaurant_id, 'owner');
  select * into r from public.restaurants where id = ctx.restaurant_id for update;
  if r.status <> 'setup' then raise exception 'Your page is already open, so the link stays the same. Printed links and QR codes would stop working.'; end if;
  if s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(s) not between 3 and 40 then raise exception 'Use 3 to 40 small letters, numbers and dashes, like marios-pizza.'; end if;
  begin update public.restaurants set slug = s where id = r.id;
  exception when unique_violation then raise exception 'That link is taken. Try adding your town, like %-halifax.', left(s, 30); end;
  insert into public.audit_log (restaurant_id, actor, action, detail) values (r.id, ctx.user_id::text, 'link_changed', jsonb_build_object('from', r.slug, 'to', s));
  return jsonb_build_object('ok', true, 'slug', s);
end $f$;

create or replace function public.member_open_page() returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare ctx record; r public.restaurants; c public.restaurant_config; miss text[] := '{}';
begin
  select * into ctx from public.cd_member_context();
  if ctx.member_role <> 'owner' then raise exception 'those settings need owner access'; end if;
  perform public.cd_require_pin(ctx.restaurant_id, 'owner');
  select * into r from public.restaurants where id = ctx.restaurant_id for update;
  if r.status = 'live' then return jsonb_build_object('ok', true, 'status', 'live'); end if;
  if r.status <> 'setup' then raise exception 'This page cannot be opened right now. Contact CounterDoor support.'; end if;
  select * into c from public.restaurant_config where restaurant_id = r.id;
  if coalesce(r.address, '') = '' then miss := miss || 'your address'::text; end if;
  if coalesce(r.phone, '') = '' then miss := miss || 'your phone number'::text; end if;
  if not exists (select 1 from jsonb_each(coalesce(c.hours, '{}'::jsonb)) h where h.value ? 'open' or coalesce((h.value->>'always')::boolean, false)) then miss := miss || 'opening hours'::text; end if;
  if not (coalesce(c.pickup_enabled, false) or coalesce(c.delivery_enabled, false)) then miss := miss || 'pickup or delivery'::text; end if;
  if not exists (select 1 from public.menu_items where restaurant_id = r.id and archived_at is null and in_stock) then miss := miss || 'at least one dish'::text; end if;
  if (select count(distinct role) from public.access_codes where restaurant_id = r.id and (role <> 'manager' or manager_name is null)) < 3 then miss := miss || 'the three PINs'::text; end if;
  if array_length(miss, 1) > 0 then raise exception 'Before you open, add %.', array_to_string(miss, ', '); end if;
  update public.restaurants set status = 'live' where id = r.id;
  insert into public.audit_log (restaurant_id, actor, action, detail) values (r.id, ctx.user_id::text, 'page_opened', '{}'::jsonb);
  return jsonb_build_object('ok', true, 'status', 'live');
end $f$;

revoke all on function public.cd_link_from(text), public.member_preview(), public.member_set_link(text), public.member_open_page(), public.get_preview_shelf(text,text) from public, anon, authenticated;
grant execute on function public.member_preview(), public.member_set_link(text), public.member_open_page() to authenticated;
grant execute on function public.get_preview_shelf(text,text) to anon, authenticated;

-- A check that undoes itself, and cancels everything above if anything is wrong.
do $c$
declare u uuid; sl text; got text; t text; tok text; h0 text; h1 text;
  want text := 'rinaldos-italian-american|marios-pizza|restaurant|hidden:restaurant not available|preview:chana-test|bad:preview not available|still hidden:restaurant not available|taken:That link is taken. Try adding your town, like punjabi-kitchen-halifax.|ugly:Use 3 to 40 small letters, numbers and dashes, like marios-pizza.|early:true|open:live|public:chana-test|locked:true|order:true';
begin
  select md5(string_agg(a::text, '|' order by id)) into h0 from public.restaurants a;
  select m.user_id into u from public.restaurant_members m join public.restaurants r on r.id = m.restaurant_id where r.status = 'setup' and m.role = 'owner' order by r.created_at desc limit 1;
  begin
    got := public.cd_link_from('Rinaldo''s Italian American Specialties (Windsor Street)') || '|' || public.cd_link_from('Mario’s Pizza') || '|' || public.cd_link_from('??');
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    perform public.member_set_link('Chana-Test ');
    begin perform public.get_public_shelf('chana-test'); t := 'shown'; exception when others then t := sqlerrm; end; got := got || '|hidden:' || t;
    tok := public.member_preview()->>'token';
    got := got || '|preview:' || (public.get_preview_shelf('chana-test', tok)->'restaurant'->>'slug');
    begin perform public.get_preview_shelf('chana-test', 'x' || tok); t := 'shown'; exception when others then t := sqlerrm; end; got := got || '|bad:' || t;
    begin perform public.get_public_shelf('chana-test'); t := 'shown'; exception when others then t := sqlerrm; end; got := got || '|still hidden:' || t;
    begin perform public.member_set_link('punjabi-kitchen'); t := 'let in'; exception when others then t := sqlerrm; end; got := got || '|taken:' || t;
    begin perform public.member_set_link('a b!'); t := 'let in'; exception when others then t := sqlerrm; end; got := got || '|ugly:' || t;
    delete from public.access_codes where restaurant_id = (select restaurant_id from public.cd_member_context());
    begin perform public.member_open_page(); t := 'let in'; exception when others then t := sqlerrm; end; got := got || '|early:' || (t like 'Before you open, add %the three PINs.');
    insert into public.access_codes (restaurant_id, role, code_hash) select c.restaurant_id, x, 'x' from public.cd_member_context() c, unnest(array['staff','manager','owner']) x;
    delete from public.pin_sessions where user_id = u;
    insert into public.pin_sessions (user_id, restaurant_id, role, code_version, expires_at) select u, a.restaurant_id, 'owner', a.code_version, now() + interval '1 hour' from public.access_codes a join public.cd_member_context() c on c.restaurant_id = a.restaurant_id where a.role = 'owner';
    t := public.member_open_page()->>'status'; got := got || '|open:' || t;
    t := public.get_public_shelf('chana-test')->'restaurant'->>'slug'; got := got || '|public:' || t;
    begin perform public.member_set_link('other-name'); t := 'let in'; exception when others then t := sqlerrm; end; got := got || '|locked:' || (t like 'Your page is already open%');
    got := got || '|order:' || (select count(*) = 1 from public.restaurants where slug = 'punjabi-kitchen' and status = 'live');
    raise exception using errcode = 'CDOK1';
  exception when sqlstate 'CDOK1' then null; end;
  perform set_config('request.jwt.claims', '', true);
  select md5(string_agg(a::text, '|' order by id)) into h1 from public.restaurants a;
  if got is distinct from want or h0 is distinct from h1 then raise exception 'open page check failed: got % want % kept %', got, want, h0 = h1; end if;
end $c$;
