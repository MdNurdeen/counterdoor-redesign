-- Check list, first round: exact money totals however many orders there are, unpaid orders expire by themselves,
-- only the owner can change the restaurant's pictures, and helper checks are closed to people who are not signed in.
create or replace function public.member_money(p_restaurant_id uuid, p_from timestamptz) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_manager_or_owner(p_restaurant_id) then raise exception 'Money needs manager or owner access.'; end if;
  perform public.cd_require_pin(p_restaurant_id, 'manager');
  return (
    with o as (select * from orders where restaurant_id = p_restaurant_id and placed_at >= p_from and status <> 'awaiting_payment'),
    d as (select *, coalesce((order_change->>'extra')::int, 0) ex, coalesce((order_change->>'extra_food')::int, 0) exf from o where status in ('delivered', 'handed_over'))
    select jsonb_build_object('orders', count(*),
      'food', coalesce(sum(food_cents - coalesce(discount_cents, 0) + exf), 0), 'tax', coalesce(sum(tax_cents + ex - exf), 0),
      'fees', coalesce(sum(delivery_fee_cents + tip_cents), 0), 'paid', coalesce(sum(total_cents + ex), 0),
      'refunds', (select coalesce(sum(r.amount_cents), 0) from refunds r join o on o.id = r.order_id where r.status <> 'failed'),
      'top', (select coalesce(jsonb_agg(jsonb_build_array(t.name_snapshot, t.n) order by t.n desc, t.name_snapshot), '[]')
        from (select i.name_snapshot, sum(i.qty)::int n from order_items i join d on d.id = i.order_id group by 1 order by 2 desc, 1 limit 5) t))
    from d);
end $$;
revoke all on function public.member_money(uuid, timestamptz) from public, anon;
grant execute on function public.member_money(uuid, timestamptz) to authenticated;
create index if not exists orders_restaurant_placed on public.orders (restaurant_id, placed_at desc);

create or replace function public.cd_money_tick() returns void language plpgsql security definer set search_path to 'public' as $$
begin
  begin perform expire_stale_unpaid(); exception when others then raise warning 'expire: %', sqlerrm; end;
  perform cd_unaccepted_sweep();
  if cd_change_due() <> '[]'::jsonb then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/order-change', headers := '{"content-type":"application/json"}'::jsonb, body := '{"action":"sweep"}'::jsonb, timeout_milliseconds := 25000);
  end if;
end $$;

alter policy "counterdoor images own insert" on storage.objects with check (bucket_id = 'counterdoor-images' and public.is_owner(((storage.foldername(name))[1])::uuid));
alter policy "counterdoor images own update" on storage.objects using (bucket_id = 'counterdoor-images' and public.is_owner(((storage.foldername(name))[1])::uuid));
alter policy "counterdoor images own delete" on storage.objects using (bucket_id = 'counterdoor-images' and public.is_owner(((storage.foldername(name))[1])::uuid));

revoke execute on function public.is_member(uuid), public.is_owner(uuid), public.is_manager_or_owner(uuid), public.member_role(uuid) from public, anon;
grant execute on function public.is_member(uuid), public.is_owner(uuid), public.is_manager_or_owner(uuid), public.member_role(uuid) to authenticated, service_role;
