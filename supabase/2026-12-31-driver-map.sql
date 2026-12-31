-- The customer can see where the driver is, from the moment the driver has the food until it is handed over.
-- Before that the driver may be at another customer's door, so no position is given. The order's private link is the only key.
create or replace function public.cd_driver_track(p_order uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when a.delivery_status = 'picked_up' and o.status in ('ready','picked_up','delivering') then jsonb_build_object(
      'name', a.driver_name,
      'at', case when a.driver_lat is not null and a.driver_lng is not null and a.driver_seen_at > now() - interval '30 minutes'
        then jsonb_build_object('lat', a.driver_lat, 'lng', a.driver_lng, 'age', greatest(0, extract(epoch from now() - a.driver_seen_at))::int) end,
      'to', case when o.delivery_address->>'lat' ~ '^-?[0-9.]+$' and o.delivery_address->>'lng' ~ '^-?[0-9.]+$'
          then jsonb_build_object('lat', (o.delivery_address->>'lat')::float8, 'lng', (o.delivery_address->>'lng')::float8)
        when a.dropoff_lat is not null then jsonb_build_object('lat', a.dropoff_lat, 'lng', a.dropoff_lng) end) end
  from orders o join delivery_assignments a on a.order_id = o.id where o.id = p_order
$$;
revoke all on function public.cd_driver_track(uuid) from public, anon, authenticated;

create or replace function public.driver_chat_by_token(p_token text, p_seen boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare o orders := cd_order_by_token(p_token);
begin
  if p_seen then perform cd_driver_seen(o.id, 'customer'); end if;
  return cd_driver_chat(o.id, 'customer') || jsonb_build_object('track', cd_driver_track(o.id));
end $$;
