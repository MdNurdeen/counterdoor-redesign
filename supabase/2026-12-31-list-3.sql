-- Check list items 6, 11 and 26 (Dec 31).
-- 6. Reading needs the PIN too. A locked device still gets the orders it must ring for: open ones, and ones that changed in the
--    last 2 hours so a finished order leaves the screen. Older orders, customers and refunds need an unlocked session.
create or replace function public.cd_unlocked_restaurants() returns setof uuid
language sql stable security definer set search_path to 'public' as $$
  select m.restaurant_id from restaurant_members m
   where m.user_id = auth.uid() and (cd_pin_setup_exempt(m.restaurant_id) or cd_pin_session_role(m.restaurant_id) is not null)
$$;
revoke all on function public.cd_unlocked_restaurants() from public, anon;
grant execute on function public.cd_unlocked_restaurants() to authenticated;

alter policy orders_member_read on public.orders using (is_member(restaurant_id) and (
  status in ('new','preparing','ready','picked_up','delivering') or updated_at > now() - interval '2 hours'
  or restaurant_id in (select public.cd_unlocked_restaurants())));
-- Dishes, messages and refunds follow their order: if the order cannot be read, neither can they.
alter policy order_items_member_read on public.order_items using (is_member(restaurant_id) and exists (select 1 from public.orders o where o.id = order_id));
alter policy messages_member_read on public.messages using (is_member(restaurant_id) and exists (select 1 from public.orders o where o.id = order_id));
alter policy refunds_manager_read on public.refunds using (is_manager_or_owner(restaurant_id) and exists (select 1 from public.orders o where o.id = order_id));

create or replace function public.member_delivery_covered(p_restaurant_id uuid, p_from timestamp with time zone) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_manager_or_owner(p_restaurant_id) then raise exception 'Money needs manager or owner access.'; end if;
  perform public.cd_require_pin(p_restaurant_id, 'manager');
  return (select jsonb_build_object(
      'covered_cents', coalesce(sum(greatest(a.fee_charged_cents - o.delivery_fee_cents, 0)), 0),
      'kept_cents', coalesce(sum(greatest(o.delivery_fee_cents - a.fee_charged_cents, 0)), 0),
      'orders', count(*))
    from delivery_assignments a join orders o on o.id = a.order_id
   where o.restaurant_id = p_restaurant_id and a.status = 'delivered' and a.fee_charged_cents is not null
     and coalesce(a.delivered_at, o.delivered_at, a.updated_at) >= p_from);
end $$;

-- 11. Take a person's details off finished orders. Dishes, money and dates stay, for the restaurant's tax records.
create or replace function public.cd_forget_orders(p_ids uuid[]) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n int; phones text[]; people uuid[];
begin
  select array_agg(distinct customer_phone), array_agg(distinct customer_id) into phones, people from orders where id = any(p_ids);
  delete from messages where order_id = any(p_ids);
  delete from driver_messages_out where order_id = any(p_ids);
  delete from address_lookups where order_id = any(p_ids);
  update order_items set note = null where order_id = any(p_ids) and note is not null;
  update delivery_assignments set dropoff_lat = null, dropoff_lng = null, driver_lat = null, driver_lng = null, messages = null, proof = null where order_id = any(p_ids);
  delete from whatsapp_outbox where order_id = any(p_ids);
  update orders set customer_name = 'Removed', customer_phone = '', delivery_address = null, allergy_note = null, rating_comment = null,
    complaint = null, proof_photo_url = null, tracking_token_hash = null, customer_id = null where id = any(p_ids);
  get diagnostics n = row_count;
  delete from customers c where c.id = any(people) and not exists (select 1 from orders o where o.customer_id = c.id);
  delete from whatsapp_contacts w where w.phone_e164 = any(phones) and not exists (select 1 from orders o where o.restaurant_id = w.restaurant_id and o.customer_phone = w.phone_e164);
  return n;
end $$;
revoke all on function public.cd_forget_orders(uuid[]) from public, anon, authenticated;

create or replace function public.member_forget_customer(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare o orders; ids uuid[]; n int;
begin
  select * into o from orders where id = p_order_id;
  if o.id is null or not public.is_owner(o.restaurant_id) then raise exception 'Only the owner can do this.'; end if;
  perform public.cd_require_pin(o.restaurant_id, 'owner');
  if o.customer_phone = '' then raise exception 'These details are already removed.'; end if;
  if exists (select 1 from orders where restaurant_id = o.restaurant_id and customer_phone = o.customer_phone and status in ('awaiting_payment','new','preparing','ready','picked_up','delivering')) then
    raise exception 'This customer has an open order. Finish it first.'; end if;
  select array_agg(id) into ids from orders where restaurant_id = o.restaurant_id and customer_phone = o.customer_phone;
  n := public.cd_forget_orders(ids);
  insert into audit_log (restaurant_id, actor, action, detail) values (o.restaurant_id, auth.uid()::text, 'customer_removed', jsonb_build_object('orders', n));
  return jsonb_build_object('ok', true, 'orders', n);
end $$;
revoke all on function public.member_forget_customer(uuid) from public, anon;
grant execute on function public.member_forget_customer(uuid) to authenticated;

-- The privacy page says seven years. Every night, orders older than that lose the person's details.
create or replace function public.cd_forget_old() returns integer
language sql security definer set search_path to 'public' as $$
  select coalesce(public.cd_forget_orders(x.ids), 0) from (select array_agg(id) ids from (select id from orders
    where placed_at < now() - interval '7 years' and customer_phone <> '' order by placed_at limit 2000) y) x where x.ids is not null
$$;
revoke all on function public.cd_forget_old() from public, anon, authenticated;
select cron.schedule('cd-forget-old', '17 4 * * *', 'select public.cd_forget_old()');

-- 26. An owner can take away a menu section with no dishes.
create or replace function public.member_remove_menu_group(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare g menu_groups;
begin
  select * into g from menu_groups where id = p_id;
  if g.id is null or not public.is_owner(g.restaurant_id) then raise exception 'those settings need owner access'; end if;
  perform public.cd_require_pin(g.restaurant_id, 'owner');
  if exists (select 1 from menu_items where group_id = g.id and archived_at is null) then raise exception 'This section still has dishes. Move or remove them first.'; end if;
  delete from menu_groups where id = g.id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.member_remove_menu_group(uuid) from public, anon;
grant execute on function public.member_remove_menu_group(uuid) to authenticated;
-- applied to the live database Dec 31
