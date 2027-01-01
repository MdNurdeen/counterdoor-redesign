-- Check list item 15: one account, more than one restaurant. Each device says which restaurant it is for (header x-plateby-restaurant),
-- so a tablet in Halifax and one in Bedford can share an account. Without the header: the first one, as before.
create or replace function public.cd_pick() returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare h text; v uuid;
begin
  begin h := nullif(nullif(current_setting('request.headers', true), '')::json->>'x-plateby-restaurant', ''); exception when others then h := null; end;
  select restaurant_id into v from restaurant_members where user_id = auth.uid() and (h is null or restaurant_id::text = h)
   order by cd_role_rank(role) desc, created_at asc limit 1;
  return v;
end $$;
revoke all on function public.cd_pick() from public, anon, authenticated;

do $x$
declare f text; d text; n text; a text; b text;
begin
  foreach f in array array['cd_member_context','cd_member_archive_item_v09','cd_member_upsert_group_v09','cd_member_upsert_item_v09','member_upsert_menu_group',
    'member_upsert_menu_item','member_archive_menu_item','member_update_restaurant_content','cd_member_update_content_v09','member_ai_begin','member_ai_job_finish','member_push_save'] loop
    d := pg_get_functiondef(('public.' || f)::regproc);
    if f = 'cd_member_context' then a := 'where m.user_id = auth.uid()'; b := a || ' and m.restaurant_id = public.cd_pick()';
    elsif f = 'member_ai_begin' then a := 'restaurant_members where user_id = v_uid'; b := a || ' and restaurant_id = public.cd_pick()';
    else a := 'where user_id = auth.uid()'; b := a || ' and restaurant_id = public.cd_pick()'; end if;
    n := replace(d, a, b);
    if (length(n) - length(d)) <> length(b) - length(a) then raise exception 'unexpected text in %', f; end if;
    execute n;
  end loop;
end $x$;

-- Lock ends the PIN session of this restaurant only.
create or replace function public.member_pin_lock() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'sign-in required'; end if;
  delete from public.pin_sessions where user_id = auth.uid() and restaurant_id = public.cd_pick();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'locked', true, 'sessions', n);
end $$;

create or replace function public.member_add_restaurant(p_name text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare u uuid := auth.uid(); v_name text := trim(coalesce(p_name, '')); v_slug text; r restaurants; tries int := 0;
begin
  if u is null then raise exception 'sign-in required'; end if;
  if not coalesce(public.is_owner(public.cd_pick()), false) then raise exception 'Only the owner can do this.'; end if;
  perform public.cd_require_pin(public.cd_pick(), 'owner');
  if length(v_name) not between 2 and 80 then raise exception 'Type the restaurant name (2 to 80 characters).'; end if;
  perform pg_advisory_xact_lock(hashtext('add-restaurant' || u::text));
  if (select count(*) from restaurant_members m join restaurants x on x.id = m.restaurant_id where m.user_id = u and m.role = 'owner' and x.status = 'setup') >= 3 then
    raise exception 'Finish setting up the restaurants you already added first.'; end if;
  loop
    tries := tries + 1;
    v_slug := public.cd_link_from(v_name) || case when tries = 1 then '' when tries < 5 then '-' || tries else '-' || lower(encode(gen_random_bytes(3), 'hex')) end;
    begin insert into restaurants (name, slug, status) values (v_name, v_slug, 'setup') returning * into r; exit;
    exception when unique_violation then if tries >= 6 then raise; end if; end;
  end loop;
  insert into restaurant_config (restaurant_id) values (r.id) on conflict (restaurant_id) do nothing;
  insert into restaurant_members (restaurant_id, user_id, role, manager_name) values (r.id, u, 'owner', 'Owner');
  insert into audit_log (restaurant_id, actor, action, detail) values (r.id, u::text, 'restaurant_added', jsonb_build_object('from', public.cd_pick()));
  return jsonb_build_object('ok', true, 'restaurant_id', r.id, 'slug', r.slug, 'name', r.name);
end $$;
revoke all on function public.member_add_restaurant(text) from public, anon;
grant execute on function public.member_add_restaurant(text) to authenticated;
-- applied to the live database Dec 31
