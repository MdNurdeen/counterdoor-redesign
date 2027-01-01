-- Launch list, part 2: block and unblock a phone number.
create or replace function public.member_block(p_order uuid, p_on boolean default null) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare o orders; h text;
begin
  select * into o from orders where id = p_order;
  if o.id is null or not coalesce(is_manager_or_owner(o.restaurant_id), false) then raise exception 'This needs manager or owner access.'; end if;
  perform cd_require_pin(o.restaurant_id, 'manager');
  if coalesce(o.customer_phone, '') = '' then return jsonb_build_object('blocked', false, 'none', true); end if;
  h := cd_block_hash(o.restaurant_id, o.customer_phone);
  if p_on then insert into blocked_numbers (restaurant_id, phone_hash, by_user) values (o.restaurant_id, h, auth.uid()) on conflict do nothing;
  elsif p_on = false then delete from blocked_numbers where restaurant_id = o.restaurant_id and phone_hash = h; end if;
  if p_on is not null then insert into audit_log (restaurant_id, actor, action, detail) values (o.restaurant_id, auth.uid()::text, case when p_on then 'number_blocked' else 'number_unblocked' end, jsonb_build_object('order', o.order_number)); end if;
  return jsonb_build_object('blocked', exists (select 1 from blocked_numbers where restaurant_id = o.restaurant_id and phone_hash = h));
end $f$;

revoke all on function public.member_block(uuid,boolean) from public, anon;
grant execute on function public.member_block(uuid,boolean) to authenticated;

-- A customer's device is forgotten a day after the order ends, and sent notes after three days.
create or replace function public.cd_tidy_notes() returns void language sql security definer set search_path to 'public' as $f$
  delete from customer_devices d using orders o where o.id = d.order_id and o.status in ('delivered','handed_over','cancelled','rejected','expired') and o.updated_at < now() - interval '1 day';
  delete from push_notes where at < now() - interval '3 days';
$f$;
revoke all on function public.cd_tidy_notes() from public, anon, authenticated;
select cron.schedule('cd-tidy-notes', '31 4 * * *', 'select public.cd_tidy_notes()');
