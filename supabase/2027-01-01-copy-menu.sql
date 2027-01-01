-- Check list 2, item 16: an owner's second restaurant can start with the menu of another one they own. Only into an empty menu.
create or replace function public.member_copy_menu(p_from uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.cd_pick(); g record; i record; ng uuid; ni uuid; n int := 0;
begin
  if not coalesce(public.is_owner(t), false) or not coalesce(public.is_owner(p_from), false) or t = p_from then raise exception 'Only the owner of both restaurants can do this.'; end if;
  perform public.cd_require_pin(t, 'owner');
  perform pg_advisory_xact_lock(hashtext('copy-menu' || t::text));
  if exists (select 1 from menu_items where restaurant_id = t) then raise exception 'This restaurant already has dishes.'; end if;
  for g in select * from menu_groups where restaurant_id = p_from union all select null, p_from, null, 9999, null, null loop
    ng := null;
    if g.id is not null then
      if not exists (select 1 from menu_items where group_id = g.id and archived_at is null) then continue; end if;
      insert into menu_groups (restaurant_id, name, sort_order, layout) values (t, g.name, g.sort_order, g.layout) returning id into ng;
    end if;
    for i in select * from menu_items where restaurant_id = p_from and archived_at is null and group_id is not distinct from g.id loop
      insert into menu_items (restaurant_id, group_id, client_key, name, description, price_cents, photo_url, is_offer, offer, tags, allergen_tags, allergen_confirmed, in_stock, sort_order)
      values (t, ng, i.client_key, i.name, i.description, i.price_cents, i.photo_url, i.is_offer, i.offer, i.tags, i.allergen_tags, i.allergen_confirmed, true, i.sort_order) returning id into ni;
      insert into item_options (item_id, restaurant_id, name, required, min_picks, max_picks, choices, sort_order)
      select ni, t, o.name, o.required, o.min_picks, o.max_picks, o.choices, o.sort_order from item_options o where o.item_id = i.id;
      n := n + 1;
    end loop;
  end loop;
  if n = 0 then raise exception 'That restaurant has no dishes to copy.'; end if;
  insert into audit_log (restaurant_id, actor, action, detail) values (t, auth.uid()::text, 'menu_copied', jsonb_build_object('from', p_from, 'dishes', n));
  return jsonb_build_object('ok', true, 'dishes', n);
end $$;
revoke all on function public.member_copy_menu(uuid) from public, anon;
grant execute on function public.member_copy_menu(uuid) to authenticated;
