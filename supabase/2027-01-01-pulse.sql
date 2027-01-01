-- Check list 2: a tablet asks "did anything change?" instead of downloading every order and the whole menu every 5 seconds.
create or replace function public.member_pulse(p_restaurant_id uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare s text;
begin
  if not public.is_member(p_restaurant_id) then raise exception 'not a member of this restaurant'; end if;
  select slug into s from restaurants where id = p_restaurant_id;
  return md5(concat_ws('|', public.member_get_shelf(s)::text,
    (select count(*) || ' ' || max(updated_at) from orders where restaurant_id = p_restaurant_id),
    (select count(*) || ' ' || max(created_at) from messages where restaurant_id = p_restaurant_id),
    (select count(*) || ' ' || max(updated_at) from refunds where restaurant_id = p_restaurant_id),
    public.cd_pin_setup_exempt(p_restaurant_id), public.cd_pin_session_role(p_restaurant_id),
    -- at least once every 5 minutes everything is fetched anyway
    floor(extract(epoch from now()) / 300)));
end $$;
revoke all on function public.member_pulse(uuid) from public, anon;
grant execute on function public.member_pulse(uuid) to authenticated;
create index if not exists orders_restaurant_updated on public.orders (restaurant_id, updated_at desc);
create index if not exists messages_restaurant_created on public.messages (restaurant_id, created_at desc);
create index if not exists refunds_restaurant_updated on public.refunds (restaurant_id, updated_at desc);

-- A customer's own order page never needs Stripe's refund number or the name of the person who sent the refund.
do $x$
declare d text := pg_get_functiondef('public.cd_order_json'::regproc); n text;
begin
  n := replace(replace(d, '''stripe_refund_id'', rf.stripe_refund_id,', '''stripe_refund_id'', case when public.is_member(o.restaurant_id) or auth.role() = ''service_role'' then rf.stripe_refund_id end,'),
    '''issued_by_name'', rf.issued_by_name,', '''issued_by_name'', case when public.is_member(o.restaurant_id) or auth.role() = ''service_role'' then rf.issued_by_name end,');
  if length(n) - length(d) < 100 then raise exception 'unexpected text'; end if;
  execute n;
end $x$;
