-- New-order alerts for a closed restaurant app (Dec 31). A device that turned alerts on gets a phone notification when an order
-- is paid, again every 30 seconds until someone accepts it, for up to 5 minutes. Nothing here can stop or slow an order.
create table if not exists public.push_keys (id int primary key check (id = 1), public_key text not null, private_key jsonb not null, created_at timestamptz not null default now());
create table if not exists public.push_devices (id uuid primary key default gen_random_uuid(), restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id uuid not null, endpoint text not null unique, p256dh text not null, auth text not null, created_at timestamptz not null default now(), last_ok_at timestamptz, tested_at timestamptz);
create index if not exists push_devices_restaurant on public.push_devices (restaurant_id);
create table if not exists public.order_alerts (order_id uuid primary key references public.orders(id) on delete cascade, sent int not null default 0, last_at timestamptz not null default now());
alter table public.push_keys enable row level security; alter table public.push_devices enable row level security; alter table public.order_alerts enable row level security;
revoke all on public.push_keys, public.push_devices, public.order_alerts from anon, authenticated;

create or replace function public.member_push_save(p jsonb) returns void language plpgsql security definer set search_path to 'public' as $f$
declare rid uuid; e text := p->>'endpoint';
begin
  select restaurant_id into rid from public.restaurant_members where user_id = auth.uid() order by public.cd_role_rank(role) desc, created_at limit 1;
  if rid is null then raise exception 'sign-in required'; end if;
  if e is null or length(e) > 1000 or e !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     or coalesce(p->>'p256dh','') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p->>'auth','') !~ '^[A-Za-z0-9_-]{20,30}$' then raise exception 'This device cannot get alerts.'; end if;
  insert into public.push_devices (restaurant_id, user_id, endpoint, p256dh, auth) values (rid, auth.uid(), e, p->>'p256dh', p->>'auth')
  on conflict (endpoint) do update set restaurant_id = excluded.restaurant_id, user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  delete from public.push_devices where id in (select id from public.push_devices where restaurant_id = rid order by coalesce(last_ok_at, created_at) desc offset 20);
end $f$;
create or replace function public.member_push_remove(p_endpoint text) returns void language sql security definer set search_path to 'public' as $f$
  delete from public.push_devices where endpoint = p_endpoint and user_id = auth.uid() $f$;
revoke all on function public.member_push_save(jsonb), public.member_push_remove(text) from public, anon;
grant execute on function public.member_push_save(jsonb), public.member_push_remove(text) to authenticated;

-- Paid orders nobody has accepted. An order that is waiting for the customer's answer is not one of them.
create or replace function public.cd_alert_orders() returns table (order_id uuid, restaurant_id uuid) language sql stable security definer set search_path to 'public' as $f$
  select o.id, o.restaurant_id from public.orders o left join public.order_alerts a on a.order_id = o.id
   where o.status = 'new' and o.accepted_at is null and o.updated_at > now() - interval '30 minutes' and o.substitute_request is null and coalesce(jsonb_typeof(o.order_change->'req'), 'null') = 'null'
     and (a.order_id is null or (a.sent < 10 and a.last_at < now() - interval '25 seconds'))
     and exists (select 1 from public.push_devices d where d.restaurant_id = o.restaurant_id) $f$;
-- Claims them, so two runs at once never send the same alert twice.
create or replace function public.cd_alert_claim() returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare r record; out jsonb := '[]'; n int;
begin
  for r in select * from public.cd_alert_orders() limit 50 loop
    n := null;
    insert into public.order_alerts as a (order_id, sent, last_at) values (r.order_id, 1, now())
    on conflict (order_id) do update set sent = a.sent + 1, last_at = now() where a.sent < 10 and a.last_at < now() - interval '25 seconds' returning sent into n;
    if n is not null then
      out := out || (select jsonb_build_object('order', o.id, 'number', o.order_number, 'n', n, 'total', o.total_cents, 'fulfilment', o.fulfilment, 'later', o.scheduled_for is not null,
        'devices', (select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)) from public.push_devices d where d.restaurant_id = o.restaurant_id))
        from public.orders o where o.id = r.order_id);
    end if;
  end loop;
  return out;
end $f$;
revoke all on function public.cd_alert_orders(), public.cd_alert_claim() from public, anon, authenticated;
grant execute on function public.cd_alert_claim() to service_role;

create or replace function public.cd_alert_send() returns void language plpgsql security definer set search_path to 'public' as $f$
begin
  if exists (select 1 from public.cd_alert_orders()) then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/order-alert', headers := '{"content-type":"application/json"}'::jsonb,
      body := '{"action":"send"}'::jsonb, timeout_milliseconds := 15000);
  end if;
end $f$;
revoke all on function public.cd_alert_send() from public, anon, authenticated;
create or replace function public.cd_alert_trigger() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  begin perform public.cd_alert_send(); exception when others then null; end; -- an alert must never stop an order
  return null;
end $f$;
drop trigger if exists orders_alert_paid on public.orders;
create trigger orders_alert_paid after update of status on public.orders for each row when (new.status = 'new' and old.status is distinct from 'new') execute function public.cd_alert_trigger();
drop trigger if exists orders_alert_new on public.orders;
create trigger orders_alert_new after insert on public.orders for each row when (new.status = 'new' and new.source = 'phone') execute function public.cd_alert_trigger();
select cron.schedule('cd-order-alert', '30 seconds', 'select public.cd_alert_send()');
