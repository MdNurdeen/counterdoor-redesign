-- A delivery counts as open only while its order is: an order finished by hand hours ago kept the background work running every 10 seconds.
create or replace function public.cd_delivery_bridge_open()
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_agg(a.order_id), '[]') from delivery_assignments a join orders o on o.id = a.order_id
   where a.external_job_id is not null
     and coalesce(a.delivery_status, '') not in ('delivered','cancelled','cannot_cover')
     and a.updated_at > now() - interval '2 days'
     and (o.status in ('new','preparing','ready','picked_up','delivering') or o.updated_at > now() - interval '2 hours')
$function$;
create or replace function public.cd_bridge_tick()
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if exists (select 1 from delivery_outbox where sent_at is null and next_try_at <= now())
     or cd_delivery_bridge_open() <> '[]'::jsonb
     or exists (select 1 from driver_messages_out where sent_at is null and failed_at is null and next_try_at <= now())
     or coalesce((select last_run_at from delivery_bridge_state where id = 1), '-infinity') < now() - interval '55 seconds' then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/delivery-bridge', headers := '{"content-type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 25000);
  end if;
end $function$;
