-- 1. An owner can close a restaurant or delete the whole account. The page goes offline at once; everything is removed after 14 days,
--    and until then one tap brings it back. Orders keep only dishes and amounts (tax records).
create table if not exists public.closings (id uuid primary key default gen_random_uuid(), restaurant_id uuid references public.restaurants(id) on delete cascade, user_id uuid not null,
  account boolean not null default false, was_status text, asked_at timestamptz not null default now(), due_at timestamptz not null default now() + interval '14 days', done_at timestamptz);
create unique index if not exists closings_open on public.closings (restaurant_id) where done_at is null;
alter table public.closings enable row level security;
revoke all on public.closings from public, anon, authenticated;
grant select, insert, update, delete on public.closings to service_role;

create or replace function public.member_close(p_account boolean, p_name text) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare rid uuid := cd_pick(); r record; due timestamptz := now() + interval '14 days'; n int := 0;
begin
  if not coalesce(is_owner(rid), false) then raise exception 'Only the owner can do this.'; end if;
  perform cd_require_pin(rid, 'owner');
  if lower(btrim(coalesce(p_name, ''))) is distinct from (select lower(btrim(name)) from restaurants where id = rid) then raise exception 'Type the restaurant name exactly as it is shown.'; end if;
  for r in select x.* from restaurants x join restaurant_members m on m.restaurant_id = x.id and m.user_id = auth.uid() and m.role = 'owner' where (x.id = rid or p_account) and x.status <> 'exited' order by x.id for update of x loop
    if exists (select 1 from orders where restaurant_id = r.id and status in ('awaiting_payment','new','preparing','ready','picked_up','delivering')) then raise exception '% still has open orders. Finish them first.', r.name; end if;
    if exists (select 1 from refunds where restaurant_id = r.id and status = 'pending') then raise exception '% still has a refund on its way. Try again when it is done.', r.name; end if;
    if exists (select 1 from restaurant_plans where restaurant_id = r.id and subscription is not null and status in ('active','trialing','past_due') and not coalesce(ending, false)) then
      raise exception 'Cancel the PlateBy plan of % first, so you are not charged again.', r.name; end if;
    insert into closings (restaurant_id, user_id, account, was_status, due_at) values (r.id, auth.uid(), p_account, r.status, due);
    update restaurants set status = 'exited' where id = r.id;
    insert into audit_log (restaurant_id, actor, action, detail) values (r.id, auth.uid()::text, 'closing_asked', jsonb_build_object('account', p_account, 'due', due));
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'restaurants', n, 'due_at', due);
end $f$;

create or replace function public.member_closing() returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select (select jsonb_build_object('due_at', due_at, 'account', account) from closings where restaurant_id = cd_pick() and done_at is null) $f$;

create or replace function public.member_keep() returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare rid uuid := cd_pick(); c record; acc boolean; n int := 0;
begin
  if not coalesce(is_owner(rid), false) then raise exception 'Only the owner can do this.'; end if;
  select account into acc from closings where restaurant_id = rid and done_at is null;
  if not found then raise exception 'This restaurant is not closing.'; end if;
  for c in select * from closings where done_at is null and (restaurant_id = rid or (acc and account and user_id = auth.uid())) for update loop
    update restaurants set status = coalesce(c.was_status, 'setup') where id = c.restaurant_id and status = 'exited';
    insert into audit_log (restaurant_id, actor, action, detail) values (c.restaurant_id, auth.uid()::text, 'closing_stopped', '{}');
    delete from closings where id = c.id; n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'restaurants', n);
end $f$;
revoke all on function public.member_close(boolean, text), public.member_closing(), public.member_keep() from public, anon;
grant execute on function public.member_close(boolean, text), public.member_closing(), public.member_keep() to authenticated;

-- Used only by the close-account function on the server, once the 14 days are over.
create or replace function public.cd_close_due() returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select jsonb_agg(jsonb_build_object('restaurant_id', c.restaurant_id, 'user_id', c.user_id, 'account', c.account,
      'files', (select coalesce(jsonb_agg(o.name), '[]') from storage.objects o where o.bucket_id = 'counterdoor-images' and o.name like c.restaurant_id::text || '/%')))
    from (select * from closings where done_at is null and due_at <= now() order by due_at limit 10) c join restaurants r on r.id = c.restaurant_id and r.status = 'exited'), '[]')
  -- if removing the login failed once, it is tried again every hour
  || coalesce((select jsonb_agg(distinct jsonb_build_object('user_id', c.user_id, 'login_only', true)) from closings c join auth.users u on u.id = c.user_id
    where c.account and c.done_at is not null and u.created_at < c.asked_at and not exists (select 1 from profiles p where p.id = c.user_id)
      and not exists (select 1 from restaurant_members m where m.user_id = c.user_id) and not exists (select 1 from closings x where x.user_id = c.user_id and x.done_at is null)), '[]') $f$;

create or replace function public.cd_close_purge(p_restaurant uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare c closings; ids uuid[]; gone boolean := false;
begin
  select * into c from closings where restaurant_id = p_restaurant and done_at is null and due_at <= now() for update;
  if c.id is null or not exists (select 1 from restaurants where id = p_restaurant and status = 'exited') then return jsonb_build_object('ok', false); end if;
  select array_agg(id) into ids from orders where restaurant_id = p_restaurant and customer_phone <> '';
  if ids is not null then perform cd_forget_orders(ids); end if;
  update order_items set item_id = null where restaurant_id = p_restaurant;
  delete from menu_items where restaurant_id = p_restaurant;
  delete from menu_groups where restaurant_id = p_restaurant;
  delete from pin_sessions where restaurant_id = p_restaurant; delete from access_codes where restaurant_id = p_restaurant; delete from devices where restaurant_id = p_restaurant;
  delete from push_devices where restaurant_id = p_restaurant; delete from page_previews where restaurant_id = p_restaurant; delete from scan_left where restaurant_id = p_restaurant;
  delete from ai_calls where restaurant_id = p_restaurant; delete from phone_ai_lines where restaurant_id = p_restaurant; delete from owner_invites where restaurant_id = p_restaurant;
  delete from delivery_connections where restaurant_id = p_restaurant; delete from delivery_links_cache where restaurant_id = p_restaurant; delete from support_access_grants where restaurant_id = p_restaurant;
  delete from whatsapp_configs where restaurant_id = p_restaurant; delete from whatsapp_contacts where restaurant_id = p_restaurant; delete from whatsapp_challenges where restaurant_id = p_restaurant;
  delete from restaurant_payouts where restaurant_id = p_restaurant; delete from restaurant_plans where restaurant_id = p_restaurant;
  delete from audit_log where restaurant_id = p_restaurant;
  delete from restaurant_config where restaurant_id = p_restaurant;
  delete from restaurant_members where restaurant_id = p_restaurant;
  update restaurants set name = 'Closed restaurant', slug = 'closed-' || replace(id::text, '-', ''), legal_name = null, hst_number = null, address = null, phone = null, owner_phone = null where id = p_restaurant;
  update closings set done_at = now() where id = c.id;
  if c.account and not exists (select 1 from restaurant_members where user_id = c.user_id) and not exists (select 1 from closings where user_id = c.user_id and done_at is null) then
    update access_codes set created_by = null where created_by = c.user_id; update devices set enrolled_by = null where enrolled_by = c.user_id;
    delete from ai_jobs where user_id = c.user_id; delete from ai_calls where user_id = c.user_id; delete from push_devices where user_id = c.user_id;
    delete from profiles where id = c.user_id; gone := true;
  end if;
  return jsonb_build_object('ok', true, 'delete_user', gone);
end $f$;
create or replace function public.cd_close_tick() returns void language plpgsql security definer set search_path to 'public' as $f$
begin
  if cd_close_due() <> '[]' then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/close-account', headers := '{"content-type":"application/json"}'::jsonb, body := '{"action":"due"}'::jsonb, timeout_milliseconds := 30000);
  end if;
end $f$;
revoke all on function public.cd_close_due(), public.cd_close_purge(uuid), public.cd_close_tick() from public, anon, authenticated;
grant execute on function public.cd_close_due(), public.cd_close_purge(uuid) to service_role;
select cron.schedule('cd-close', '7 * * * *', 'select public.cd_close_tick()');

-- 2. Two lists of choices in one dish can hold the same name ("First curry" and "Second curry" both with Butter Chicken). The order could not be placed.
--    The second one is saved as "Second curry: Butter Chicken".
create or replace function public.cd_unique_choices(p jsonb) returns jsonb language plpgsql immutable set search_path to 'public' as $f$
declare g jsonb; c jsonb; out_g jsonb := '[]'; out_c jsonb; used text[] := '{}'; nm text; k int;
begin
  if jsonb_typeof(p) is distinct from 'array' then return p; end if;
  for g in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(g->'choices') is distinct from 'array' then out_g := out_g || jsonb_build_array(g); continue; end if;
    out_c := '[]';
    for c in select value from jsonb_array_elements(g->'choices') loop
      nm := btrim(coalesce(c->>'name', '')); k := 2;
      if nm <> '' and nm = any(used) then nm := left(btrim(regexp_replace(coalesce(g->>'name', 'Choice'), ',\s*', ' ', 'g')) || ': ' || nm, 76); end if;
      while nm <> '' and nm = any(used) loop nm := left(regexp_replace(nm, ' [0-9]+$', ''), 76) || ' ' || k; k := k + 1; end loop;
      used := used || nm; out_c := out_c || jsonb_build_array(c || jsonb_build_object('name', nm));
    end loop;
    out_g := out_g || jsonb_build_array(g || jsonb_build_object('choices', out_c));
  end loop;
  return out_g;
end $f$;

-- 3. Short links: a name in Chinese, Arabic or Hindi letters became "restaurant", which is the address of the restaurant app itself. "Café" became "caf".
create or replace function public.cd_link_kept(s text) returns boolean language sql immutable set search_path to 'public' as $f$
  select s in ('restaurant','restaurants','images','fonts','pull','share','index','privacy','terms','admin','api','app','order','orders','plateby','help','support','login','driver','drivers','dispatch','supabase','www','error','errors','sw','closed') or s like 'closed-%' $f$;
create or replace function public.cd_link_from(p_name text) returns text language plpgsql immutable set search_path to 'public' as $f$
declare w text; s text := ''; n int := 0; t text := translate(lower(coalesce(p_name, '')), 'àáâãäåāçćčèéêëēìíîïīñńòóôõöøōùúûüūýÿžšğışł', 'aaaaaaaccceeeeeiiiiinnooooooouuuuuyyzsgisl');
begin
  t := replace(replace(t, 'œ', 'oe'), 'æ', 'ae');
  foreach w in array regexp_split_to_array(trim(both '-' from regexp_replace(regexp_replace(regexp_replace(t, '\([^)]*\)', ' ', 'g'), '[''’`.]', '', 'g'), '[^a-z0-9]+', '-', 'g')), '-') loop
    exit when n >= 3 or length(s) + length(w) > 29;
    if w <> '' then s := s || case when s = '' then '' else '-' end || w; n := n + 1; end if;
  end loop;
  if length(s) < 3 then s := case when s = '' then 'my-restaurant' else s || '-restaurant' end; end if;
  return case when cd_link_kept(s) then s || '-menu' else s end;
end $f$;
revoke all on function public.cd_unique_choices(jsonb), public.cd_link_kept(text), public.cd_link_from(text) from public, anon, authenticated;

do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.member_upsert_menu_item(jsonb)'::regprocedure);
  n := replace(d, '  perform public.cd_validate_menu_item_patch(', E'  if p ? ''options'' then p := jsonb_set(p, ''{options}'', coalesce(public.cd_unique_choices(p->''options''), ''[]'')); end if;\n  perform public.cd_validate_menu_item_patch(');
  if n = d then raise exception 'item'; end if; execute n;

  d := pg_get_functiondef('public.member_set_link(text)'::regprocedure);
  n := replace(d, E'  begin update public.restaurants set slug = s', E'  if public.cd_link_kept(s) then raise exception ''That link is used by PlateBy itself. Try adding your town, like %-halifax.'', left(s, 30); end if;\n  begin update public.restaurants set slug = s');
  if n = d then raise exception 'link'; end if; execute n;

  -- 4. Tapping Reject or Cancel twice showed an error although it had worked.
  d := pg_get_functiondef('public.member_transition(uuid,text,text,integer,jsonb)'::regprocedure);
  n := replace(d, E'  if not (v_status = any(allowed)) then\n', E'  if v_status = o.status and not (v_status = any(allowed)) then return public.cd_order_json(o.id); end if;\n  if not (v_status = any(allowed)) then\n');
  if n = d then raise exception 'transition'; end if; execute n;

  -- 5. Guessing PINs: after three locks in a day the wait grows (staff 5 minutes, manager and owner 30 minutes).
  d := pg_get_functiondef('public.member_verify_pin(text,text)'::regprocedure);
  n := replace(d, 'v_cooldown := now() + case when p_role = ''staff''', 'v_cooldown := now() + case when (select count(*) from public.audit_log where restaurant_id = ctx.restaurant_id and action = ''pin_verify_failed'' and detail->>''role'' = p_role
        and detail->>''cooldown'' = ''true'' and created_at > now() - interval ''1 day'') >= 3 then case when p_role = ''staff'' then interval ''5 minutes'' else interval ''30 minutes'' end when p_role = ''staff''');
  if n = d then raise exception 'pin'; end if; execute n;

  -- 6. Removing a customer's details left the note they typed for a dish.
  d := pg_get_functiondef('public.cd_forget_orders(uuid[])'::regprocedure);
  n := replace(d, '  update order_items set note = null where order_id = any(p_ids) and note is not null;', E'  update order_items set note = null, options = case when options->>''detail'' like ''%Note: %'' then jsonb_set(options, ''{detail}'', to_jsonb(regexp_replace(options->>''detail'', ''(^|, )Note: .*$'', ''''))) else options end where order_id = any(p_ids);');
  n := replace(n, 'rating_comment = null,', 'rating_comment = null, substitute_request = null, order_change = order_change - ''req'',');
  if n = d or n not like '%- ''req''%' then raise exception 'forget'; end if; execute n;
end $do$;
