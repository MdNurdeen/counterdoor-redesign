-- CounterDoor 3.12: orders that nobody accepts, hours after midnight, holidays, refunds that got stuck, and smaller gaps
-- from the problem list of Dec 31, 2026. Safe to run twice.

-- 1. Opening hours. A day that closes after midnight runs into the next morning, and only into that morning. A holiday replaces its own day.
create or replace function public.cd_day_hours(p_hours jsonb, p_holidays jsonb, p_date date)
returns jsonb language sql immutable set search_path to 'public' as $function$
  select coalesce(
    (select case when coalesce((h->>'closed')::boolean, false) then '{"closed":true}'::jsonb else h end
       from jsonb_array_elements(case when jsonb_typeof(p_holidays) = 'array' then p_holidays else '[]'::jsonb end) h
      where h->>'date' = to_char(p_date, 'YYYY-MM-DD') limit 1),
    p_hours -> (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from p_date)::int + 1]) $function$;

create or replace function public.cd_is_open_at(p_hours jsonb, p_holidays jsonb, p_tz text, p_ts timestamptz)
returns boolean language plpgsql stable set search_path to 'public' as $function$
declare local_ts timestamp := p_ts at time zone p_tz; now_t time := local_ts::time; s jsonb; o time; c time;
begin
  s := cd_day_hours(p_hours, p_holidays, local_ts::date);
  if coalesce((s->>'always')::boolean, false) then return true; end if;
  if s->>'open' is not null and s->>'close' is not null and not coalesce((s->>'closed')::boolean, false) then
    o := (s->>'open')::time; c := (s->>'close')::time;
    if now_t >= o and (c <= o or now_t < c) then return true; end if;
  end if;
  s := cd_day_hours(p_hours, p_holidays, local_ts::date - 1); -- last night, still open
  if s->>'open' is not null and s->>'close' is not null and not coalesce((s->>'closed')::boolean, false) and not coalesce((s->>'always')::boolean, false) then
    o := (s->>'open')::time; c := (s->>'close')::time;
    return c <= o and now_t < c;
  end if;
  return false;
end $function$;

create or replace function public.cd_is_open_at(p_hours jsonb, p_tz text, p_ts timestamptz)
returns boolean language sql stable set search_path to 'public' as $function$ select cd_is_open_at(p_hours, '[]'::jsonb, p_tz, p_ts) $function$;

-- 2. Dishes sold only at lunch: checked here too, for the time the food is for.
create or replace function public.cd_lunch_ok(p_restaurant uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path to 'public' as $function$
  select c.shelf->'lunch' is null or (
      coalesce(c.shelf->'lunch'->'days', '[1,2,3,4,5]'::jsonb) @> to_jsonb(extract(dow from p_at at time zone r.timezone)::int)
      and extract(hour from p_at at time zone r.timezone) < coalesce((c.shelf->'lunch'->>'until_hour')::int, 15))
    from restaurants r join restaurant_config c on c.restaurant_id = r.id where r.id = p_restaurant $function$;

CREATE OR REPLACE FUNCTION public.cd_place_order_v04(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.restaurants; c public.restaurant_config;
  v_source text := coalesce(p->>'source','web');
  v_status text := coalesce(p->>'status','new');
  v_fulfilment text := p->>'fulfilment';
  v_name text := public.cd_clean(p->>'customer', 80);
  v_phone text := regexp_replace(coalesce(p->>'phone',''), '[^0-9+]', '', 'g');
  v_address text := public.cd_clean(p->>'address', 200);
  v_notes text := public.cd_clean(p->>'notes', 300);
  v_allergy text := public.cd_clean(p->>'allergy', 200);
  v_idem text := p->>'idempotency_key';
  v_scheduled timestamptz := nullif(p->>'scheduled_for','')::timestamptz;
  v_tip int := coalesce((p->>'tip_cents')::int, 0);
  v_distance numeric := nullif(p->>'distance_km','')::numeric;
  v_food int := 0; v_fee int := 0; v_tax int := 0; v_total int := 0;
  v_max_km numeric; line jsonb; item public.menu_items;
  v_qty int; v_unit int; v_opt text; labels text[]; lbl text;
  opt_group record; choice jsonb; matched int; v_customer_id uuid;
  v_token text; v_order public.orders; v_number text; tries int := 0;
  existing public.orders;
begin
  select * into r from public.restaurants where slug = p->>'slug';
  if not found then raise exception 'restaurant not found'; end if;
  if r.status not in ('live','demo') then
    raise exception 'restaurant is not taking orders';
  end if;
  select * into c from public.restaurant_config where restaurant_id = r.id;
  if not found then raise exception 'restaurant not set up'; end if;

  -- source/status gate: phone + awaiting_payment are member-only
  if v_source not in ('web','phone','test') then raise exception 'bad source'; end if;
  if v_source = 'test' and r.status <> 'demo' then raise exception 'test orders are demo-only'; end if;
  if v_source = 'phone' or v_status = 'awaiting_payment' then
    if not public.is_member(r.id) then raise exception 'phone orders need restaurant sign-in'; end if;
  end if;
  if v_status not in ('new','awaiting_payment') then raise exception 'bad status'; end if;

  -- idempotency: same key + same phone returns the existing order
  if v_idem is null or v_idem !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'idempotency_key required';
  end if;
  select * into existing from public.orders where idempotency_key = v_idem;
  if found then
    if existing.restaurant_id <> r.id or existing.customer_phone <> v_phone then
      raise exception 'idempotency key conflict';
    end if;
    return jsonb_build_object('duplicate', true,
      'order', public.cd_order_json(existing.id));
  end if;

  -- validation
  if v_fulfilment not in ('delivery','pickup') then raise exception 'bad fulfilment'; end if;
  if v_fulfilment = 'delivery' and not c.delivery_enabled then raise exception 'delivery is off'; end if;
  if v_fulfilment = 'pickup' and not c.pickup_enabled then raise exception 'pickup is off'; end if;
  if length(v_name) < 1 then raise exception 'name required'; end if;
  if length(regexp_replace(v_phone,'[^0-9]','','g')) not between 10 and 15 then
    raise exception 'valid phone required';
  end if;
  if v_fulfilment = 'delivery' and length(v_address) < 5 then
    raise exception 'delivery address required';
  end if;
  if coalesce((p->>'discount_cents')::int,0) <> 0 then
    raise exception 'discounts are not available yet';
  end if;
  if exists (select 1 from public.customers where phone = v_phone and blocked) then
    raise exception 'this phone cannot order online — please call the restaurant';
  end if;
  -- rate limit: 10 orders / phone / hour
  if (select count(*) from public.orders
      where customer_phone = v_phone and placed_at > now() - interval '1 hour') >= 10 then
    raise exception 'too many orders — please call the restaurant';
  end if;

  -- hours / pause
  if v_scheduled is not null then
    if v_scheduled <= now() then raise exception 'scheduled time is in the past'; end if;
    if v_scheduled > now() + interval '7 days' then raise exception 'scheduled too far ahead'; end if;
    if not public.cd_is_open_at(c.hours, c.holiday_overrides, r.timezone, v_scheduled) then
      raise exception 'restaurant is closed at that time';
    end if;
    if c.capacity_per_slot is not null and
       (select count(*) from public.orders
        where restaurant_id = r.id and status not in ('cancelled','rejected','expired')
          and scheduled_for >= date_trunc('hour', v_scheduled)
                              + (floor(extract(minute from v_scheduled)/30) * interval '30 minutes')
          and scheduled_for <  date_trunc('hour', v_scheduled)
                              + (floor(extract(minute from v_scheduled)/30) * interval '30 minutes')
                              + interval '30 minutes') >= c.capacity_per_slot then
      raise exception 'that time slot is full';
    end if;
  else
    if c.paused_until is not null and c.paused_until > now() then
      raise exception 'restaurant is temporarily not taking ASAP orders';
    end if;
    if not public.cd_is_open_at(c.hours, c.holiday_overrides, r.timezone, now()) then
      raise exception 'restaurant is closed now — schedule for later';
    end if;
  end if;

  -- items: recompute from menu prices + option choice prices
  if jsonb_typeof(p->'items') <> 'array'
     or jsonb_array_length(p->'items') not between 1 and 30 then
    raise exception 'items required';
  end if;
  for line in select * from jsonb_array_elements(p->'items') loop
    v_qty := coalesce((line->>'qty')::int, 0);
    if v_qty not between 1 and 20 then raise exception 'bad quantity'; end if;
    select * into item from public.menu_items
      where restaurant_id = r.id and client_key = line->>'client_key'
        and archived_at is null;
    if not found then raise exception 'item not on the menu: %', line->>'client_key'; end if;
    if not item.in_stock then raise exception 'sold out: %', item.name; end if;
    if (item.client_key = 'lunch' or coalesce((item.offer->>'lunch_window')::boolean, false))
       and not public.cd_lunch_ok(r.id, coalesce(v_scheduled, now())) then
      raise exception '% is not available at that time.', item.name;
    end if;
    v_unit := item.price_cents;
    v_opt := public.cd_clean(line->>'opt', 600);
    labels := case when v_opt = '' then '{}'::text[]
                   else string_to_array(regexp_replace(v_opt, '(^|, )Note: .*$', ''), ', ') end;
    labels := array_remove(labels, '');
    v_unit := v_unit + public.cd_options_cents(item.id, labels);
    -- every label must be a real choice on this item; required groups met
    for opt_group in select * from public.item_options where item_id = item.id loop
      matched := 0;
      for choice in select * from jsonb_array_elements(opt_group.choices) loop
        if choice->>'name' = any(labels) then
          matched := matched + 1;
          labels := array_remove(labels, choice->>'name');
        end if;
      end loop;
      if matched < opt_group.min_picks or matched > opt_group.max_picks then
        raise exception 'choose % for %', opt_group.name, item.name;
      end if;
    end loop;
    if coalesce(array_length(labels,1),0) > 0 then
      raise exception 'unknown option for %: %', item.name, labels[1];
    end if;
    v_food := v_food + v_unit * v_qty;
  end loop;

  -- money: minimum / fee / tip / tax (decision 5)
  if v_fulfilment = 'delivery' then
    if v_food < c.minimum_order_cents then
      raise exception 'minimum order for delivery is % cents', c.minimum_order_cents;
    end if;
    v_max_km := coalesce((c.delivery_zone->>'max_km')::numeric, 20);
    if v_distance is null or v_distance < 0 or v_distance > v_max_km then
      raise exception 'address is outside the delivery area';
    end if;
    v_fee := (public.cd_fee_rule(r.id)->>'base_cents')::int
      + greatest(0, ceil(v_distance - (public.cd_fee_rule(r.id)->>'base_km')::numeric))::int * (public.cd_fee_rule(r.id)->>'per_km_cents')::int;
    v_fee := v_fee - public.cd_delivery_offer_cents(c.delivery_offers, v_distance, v_food, v_fee);
  end if;
  if v_tip < 0 or v_tip > v_food then raise exception 'tip out of range'; end if;
  if v_fulfilment = 'pickup' and v_tip > 0 and not c.pickup_tip_enabled then
    raise exception 'pickup tip is not enabled';
  end if;
  v_tax := round((v_food + v_fee) * c.tax_rate_bp / 10000.0)::int;
  v_total := v_food + v_fee + v_tip + v_tax;
  if (p->>'quoted_total_cents') ~ '^[0-9]+$' and (p->>'quoted_total_cents')::int <> v_total then
    raise exception 'The total changed to $%. Nothing was charged. Check your order and pay again.',
      to_char(v_total / 100.0, 'FM999990.00');
  end if;

  -- customer record (phone is identity; SMS verification is a later seam)
  insert into public.customers (phone, name)
  values (v_phone, v_name)
  on conflict (phone) do update set name = excluded.name
  returning id into v_customer_id;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  loop
    tries := tries + 1;
    v_number := 'QFC' || nextval('public.order_number_seq')::text;
    begin
      insert into public.orders (
        restaurant_id, order_number, customer_id, source, fulfilment, status,
        customer_name, customer_phone, delivery_address, allergy_note,
        scheduled_for, food_cents, discount_cents, delivery_fee_cents,
        tip_cents, tax_cents, total_cents, tracking_token_hash,
        idempotency_key)
      values (
        r.id, v_number, v_customer_id, v_source, v_fulfilment, v_status,
        v_name, v_phone,
        jsonb_build_object('text', v_address, 'notes', v_notes,
                           'distance_km', v_distance) || case when (p->>'lat') ~ '^-?[0-9]+(\.[0-9]+)?$' and (p->>'lng') ~ '^-?[0-9]+(\.[0-9]+)?$'
                 then jsonb_build_object('lat', (p->>'lat')::float8, 'lng', (p->>'lng')::float8) else '{}'::jsonb end,
        nullif(v_allergy,''), v_scheduled, v_food, 0, v_fee, v_tip, v_tax,
        v_total, public.cd_hash_token(v_token), v_idem)
      returning * into v_order;
      exit;
    exception when unique_violation then
      if tries >= 5 then raise; end if;
    end;
  end loop;

  -- order lines with server prices (recompute unit incl. options again)
  for line in select * from jsonb_array_elements(p->'items') loop
    select * into item from public.menu_items
      where restaurant_id = r.id and client_key = line->>'client_key';
    v_unit := item.price_cents;
    v_opt := public.cd_clean(line->>'opt', 600);
    labels := case when v_opt = '' then '{}'::text[]
                   else string_to_array(regexp_replace(v_opt, '(^|, )Note: .*$', ''), ', ') end;
    labels := array_remove(labels, '');
    v_unit := v_unit + public.cd_options_cents(item.id, labels);
    insert into public.order_items
      (order_id, restaurant_id, item_id, name_snapshot, price_cents, qty, options)
    values (v_order.id, r.id, item.id, item.name, v_unit,
            (line->>'qty')::int, jsonb_build_object('detail', v_opt));
  end loop;

  insert into public.order_events (order_id, restaurant_id, event, actor, detail)
  values (v_order.id, r.id, v_status,
          case when v_source = 'phone' then 'staff' else 'customer' end,
          jsonb_build_object('note',
            case when v_source = 'phone' then 'Phone order placed'
                 else 'Order placed' end));

  return jsonb_build_object('duplicate', false,
    'tracking_token', v_token, 'order', public.cd_order_json(v_order.id));
end $function$;

CREATE OR REPLACE FUNCTION public.phone_ai_menu()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare l public.phone_ai_lines := public.cd_phone_ai_line(); r public.restaurants; c public.restaurant_config; lunch boolean;
begin
  select * into r from public.restaurants where id = l.restaurant_id;
  select * into c from public.restaurant_config where restaurant_id = r.id;
  lunch := public.cd_phone_ai_lunch_ok(r.id);
  return jsonb_build_object('restaurant', r.name, 'address', r.address,
    'taking_orders_now', c.pickup_enabled and public.cd_is_open_at(c.hours, c.holiday_overrides, r.timezone, now()) and coalesce(c.paused_until, now()) <= now(),
    'local_time', to_char(now() at time zone r.timezone, 'FMDay HH12:MI AM'), 'hours', c.hours, 'ready_in_minutes', c.prep_default_min,
    'items', (select jsonb_agg(jsonb_build_object('code', i.client_key, 'name', i.name, 'about', i.description,
        'price', to_char(i.price_cents / 100.0, 'FM999990.00'), 'available', i.in_stock and (i.client_key <> 'lunch' or lunch),
        'choices', (select jsonb_agg(jsonb_build_object('group', o.name, 'must_choose', o.min_picks, 'most', o.max_picks,
            'options', (select jsonb_agg(case when coalesce((x->>'price_cents')::int, 0) = 0 then x->>'name'
               else (x->>'name') || ' (+' || to_char((x->>'price_cents')::int / 100.0, 'FM999990.00') || ')' end) from jsonb_array_elements(o.choices) x)) order by o.min_picks desc)
          from public.item_options o where o.item_id = i.id)) order by i.group_id, i.sort_order)
      from public.menu_items i where i.restaurant_id = r.id and i.archived_at is null));
end $function$;


-- 3. How far a delivery is. The map point comes from the customer's phone, so it is compared with the postal code: a point far closer than
--    the postal area cannot be right. Country postal codes (second character 0) cover too much ground to compare.
CREATE OR REPLACE FUNCTION public.cd_server_distance_km(p jsonb, p_config restaurant_config)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_postal_km numeric; v_hav_km numeric; v_prefix text; v_raw text;
  v_lat numeric; v_lng numeric; v_slat numeric; v_slon numeric;
  dlat numeric; dlng numeric; a numeric;
begin
  v_prefix := upper(substring(coalesce(p->>'address','') from
    '(?:^|[^A-Za-z0-9])([A-Za-z][0-9][A-Za-z]) ?[0-9][A-Za-z][0-9](?:[^A-Za-z0-9]|$)'));
  if v_prefix is not null then
    v_raw := p_config.delivery_zone->'postal_km'->>v_prefix;
    if v_raw ~ '^[0-9]+(\.[0-9]+)?$' then v_postal_km := v_raw::numeric; end if;
  end if;
  v_raw := coalesce(p->>'lat', p->>'latitude', p->'location'->>'lat');
  if v_raw ~ '^-?[0-9]+(\.[0-9]+)?$' then v_lat := v_raw::numeric; end if;
  v_raw := coalesce(p->>'lng', p->>'lon', p->>'longitude', p->'location'->>'lng');
  if v_raw ~ '^-?[0-9]+(\.[0-9]+)?$' then v_lng := v_raw::numeric; end if;
  v_raw := coalesce(p_config.shelf->'location'->>'lat', p_config.shelf->>'lat');
  if v_raw ~ '^-?[0-9]+(\.[0-9]+)?$' then v_slat := v_raw::numeric; end if;
  v_raw := coalesce(p_config.shelf->'location'->>'lng', p_config.shelf->>'lon', p_config.shelf->>'lng');
  if v_raw ~ '^-?[0-9]+(\.[0-9]+)?$' then v_slon := v_raw::numeric; end if;
  if v_lat between 41 and 84 and v_lng between -142 and -52
     and v_slat between -90 and 90 and v_slon between -180 and 180 then
    dlat := radians(v_lat - v_slat);
    dlng := radians(v_lng - v_slon);
    a := sin(dlat/2)^2 + cos(radians(v_slat)) * cos(radians(v_lat)) * sin(dlng/2)^2;
    v_hav_km := round((6371 * 2 * asin(least(1, sqrt(a))))::numeric, 1);
    -- same two roundings as km_between() and est_road_km() on the delivery side
    v_hav_km := round(round((6371 * 2 * asin(least(1, sqrt(a))))::numeric, 2) * 1.25, 2);
    if v_postal_km is not null and substr(v_prefix, 2, 1) <> '0' and v_hav_km < v_postal_km - greatest(5, v_postal_km * 0.5) then
      return v_postal_km;
    end if;
    return v_hav_km;
  end if;
  return v_postal_km;
end $function$;


-- 4. A paid order that nobody accepts: the customer gets the money back by itself.
create or replace function public.cd_accept_by(o orders)
returns timestamptz language sql stable security definer set search_path to 'public' as $function$
  select case when o.status = 'new' and o.accepted_at is null and o.source = 'web' then
    greatest(coalesce((select max(e.created_at) from order_events e where e.order_id = o.id and e.event = 'new'), o.placed_at) + interval '15 minutes',
      o.scheduled_for - make_interval(mins => coalesce((select prep_default_min from restaurant_config where restaurant_id = o.restaurant_id), 25))) end $function$;

create or replace function public.cd_unaccepted_sweep()
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare o orders; n int := 0; v_left int;
begin
  for o in select * from orders x where x.status = 'new' and x.accepted_at is null and x.source = 'web' and x.placed_at < now() - interval '15 minutes'
      and coalesce(x.order_change#>>'{req,state}', '') not in ('pending', 'paying') and coalesce(x.substitute_request->>'state', '') <> 'pending'
      and cd_accept_by(x) <= now() for update skip locked loop
    update orders set status = 'rejected', tracking_expires_at = now() + interval '24 hours' where id = o.id and status = 'new' and accepted_at is null;
    if not found then continue; end if;
    select o.total_cents - coalesce(sum(amount_cents), 0) into v_left from refunds where order_id = o.id and status <> 'failed';
    if v_left > 0 then
      insert into refunds(order_id, restaurant_id, amount_cents, reason, kind, issued_by_name, status)
      values (o.id, o.restaurant_id, v_left, 'The restaurant did not accept in time', 'system', 'system', 'pending')
      on conflict (order_id) where kind = 'system' do nothing;
    end if;
    insert into order_events(order_id, restaurant_id, event, actor, detail) values (o.id, o.restaurant_id, 'rejected', 'system', '{"note":"Not accepted in time. Full refund."}');
    insert into audit_log(restaurant_id, actor, action, detail) values (o.restaurant_id, 'system', 'order_not_accepted', jsonb_build_object('order', o.order_number, 'refund_cents', greatest(v_left, 0)));
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke all on function public.cd_unaccepted_sweep() from public, anon, authenticated;
revoke all on function public.cd_accept_by(orders) from public, anon, authenticated;
revoke all on function public.cd_lunch_ok(uuid, timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cd_order_json(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', o.order_number, 'uuid', o.id, 'restaurant_id', o.restaurant_id,
    'restaurant_slug', r.slug, 'source', o.source, 'fulfilment', o.fulfilment,
    'status', o.status, 'customer', o.customer_name, 'phone', o.customer_phone,
    'address', coalesce(o.delivery_address->>'text',''),
    'notes', coalesce(o.delivery_address->>'notes',''),
    'allergy', coalesce(o.allergy_note,''),
    'scheduled_for', o.scheduled_for, 'prep_minutes', o.prep_minutes,
    'accepted_at', o.accepted_at, 'accept_by', cd_accept_by(o),
    'arrives_at', case when o.status in ('picked_up','delivering') then (select a.eta_dropoff_at from public.delivery_assignments a where a.order_id = o.id and a.delivery_status = 'picked_up') end, 'promised_ready_at', o.promised_ready_at,
    'substitute_request', o.substitute_request, 'order_change', o.order_change,
    'food_cents', o.food_cents, 'discount_cents', o.discount_cents,
    'fee_cents', o.delivery_fee_cents, 'tip_cents', o.tip_cents,
    'tax_cents', o.tax_cents, 'total_cents', o.total_cents,
    'rating', o.rating, 'rating_comment', o.rating_comment,
    'placed_at', o.placed_at, 'updated_at', o.updated_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', oi.id, 'item_id', oi.item_id, 'client_key', mi.client_key,
        'name', oi.name_snapshot, 'qty', oi.qty, 'price_cents', oi.price_cents,
        'opt', coalesce(oi.options->>'detail','')) order by oi.id)
      from public.order_items oi
      left join public.menu_items mi on mi.id = oi.item_id
      where oi.order_id = o.id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object(
        'from', m.sender, 'text', m.body, 'at', m.created_at) order by m.created_at)
      from public.messages m where m.order_id = o.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object(
        'status', e.event, 'note', coalesce(e.detail->>'note',''),
        'at', e.created_at, 'by', e.actor) order by e.created_at)
      from public.order_events e where e.order_id = o.id), '[]'::jsonb),
    'refund_cents', coalesce((select sum(amount_cents) from public.refunds
      where order_id = o.id and status <> 'failed'), 0),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object(
        'id', rf.id, 'amount_cents', rf.amount_cents, 'reason', rf.reason,
        'kind', rf.kind, 'status', rf.status,
        'stripe_refund_id', rf.stripe_refund_id,
        'issued_by_name', rf.issued_by_name, 'created_at', rf.created_at)
        order by rf.created_at)
      from public.refunds rf where rf.order_id = o.id), '[]'::jsonb)
  ) from public.orders o join public.restaurants r on r.id = o.restaurant_id
  where o.id = p_order_id;
$function$;


-- The alert rings until somebody accepts or declines the order; it never goes quiet while an order waits (Noor, Dec 31). Only when the
-- restaurant is closed does an order for later stop after 15 minutes, and it starts again at opening.
create or replace function public.cd_alert_orders()
returns table(order_id uuid, restaurant_id uuid) language sql stable security definer set search_path to 'public' as $function$
  select o.id, o.restaurant_id from public.orders o left join public.order_alerts a on a.order_id = o.id
    join public.restaurants r on r.id = o.restaurant_id join public.restaurant_config c on c.restaurant_id = r.id
   where o.status = 'new' and o.accepted_at is null and coalesce(o.substitute_request->>'state', '') <> 'pending' and coalesce(o.order_change#>>'{req,state}', '') not in ('pending', 'paying')
     and (o.updated_at > now() - interval '15 minutes' or cd_is_open_at(c.hours, c.holiday_overrides, r.timezone, now()))
     and (a.order_id is null or a.last_at < now() - interval '25 seconds')
     and exists (select 1 from public.push_devices d where d.restaurant_id = o.restaurant_id) $function$;
CREATE OR REPLACE FUNCTION public.cd_alert_claim()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; out jsonb := '[]'; n int;
begin
  for r in select * from public.cd_alert_orders() limit 50 loop
    n := null;
    insert into public.order_alerts as a (order_id, sent, last_at) values (r.order_id, 1, now())
    on conflict (order_id) do update set sent = a.sent + 1, last_at = now() where a.last_at < now() - interval '25 seconds' returning sent into n;
    if n is not null then
      out := out || (select jsonb_build_object('order', o.id, 'number', o.order_number, 'n', n, 'total', o.total_cents, 'fulfilment', o.fulfilment, 'later', o.scheduled_for is not null,
        'devices', (select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)) from public.push_devices d where d.restaurant_id = o.restaurant_id))
        from public.orders o where o.id = r.order_id);
    end if;
  end loop;
  return out;
end $function$;


-- 5. Every refund that is waiting gets sent, not only those from changed orders. The Stripe key is the same one the app uses, so it can never go out twice.
CREATE OR REPLACE FUNCTION public.cd_change_due()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('do', 'check', 'intent', e.stripe_payment_intent_id,
        'open', coalesce(o.status in ('new','preparing') and (o.order_change#>>'{req,id}')::uuid = e.change_id and o.order_change#>>'{req,state}' = 'paying', false)) x
      from order_extra_payments e join orders o on o.id = e.order_id where e.status = 'pending' and e.created_at < now() - interval '30 seconds'
    union all
    select jsonb_build_object('do', 'refund_extra', 'id', e.id, 'intent', e.stripe_payment_intent_id, 'amount', e.amount_cents)
      from order_extra_payments e join orders o on o.id = e.order_id
     where e.status = 'refund_due' or (e.status = 'succeeded' and o.status in ('cancelled','rejected'))
    union all
    select jsonb_build_object('do', 'refund', 'id', f.id, 'order', o.id, 'amount', f.amount_cents, 'intent', p.stripe_payment_intent_id)
      from refunds f join orders o on o.id = f.order_id
      join lateral (select stripe_payment_intent_id from payments where order_id = o.id and stripe_payment_intent_id is not null
        and status in ('succeeded','partially_refunded') order by created_at limit 1) p on true
     where f.status = 'pending' and f.stripe_refund_id is null and f.created_at < now() - interval '1 minute' and f.created_at > now() - interval '2 days'
    limit 40) q
$function$;


-- The page says customers can cancel an order for later until 2 hours before, unless the owner picked another time. The server now agrees.
CREATE OR REPLACE FUNCTION public.cancel_order_by_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o public.orders; c public.restaurant_config; v_remaining int;
begin
  o := public.cd_order_by_token(p_token);
  select * into o from public.orders where id = o.id for update;
  select * into c from public.restaurant_config where restaurant_id = o.restaurant_id;
  if o.status not in ('new','awaiting_payment') then
    raise exception 'order can no longer be cancelled online — message the restaurant';
  end if;
  if o.scheduled_for is not null
     and o.scheduled_for - now() <= make_interval(secs => coalesce(nullif(c.scheduled_cutoff_hours,0),2) * 3600) then
    raise exception 'inside the cancellation cutoff — message the restaurant';
  end if;
  update public.orders
     set status = 'cancelled',
         tracking_expires_at = now() + interval '24 hours'
   where id = o.id and status = o.status;
  if not found then
    raise exception 'This order just changed — refresh and try again.';
  end if;
  if o.status = 'new' then  -- paid order: system refund of the remainder
    select o.total_cents - coalesce(sum(amount_cents),0) into v_remaining
      from public.refunds where order_id = o.id and status <> 'failed';
    if v_remaining > 0 then
      insert into public.refunds (order_id, restaurant_id, amount_cents,
        reason, kind, issued_by_name, status)
      values (o.id, o.restaurant_id, v_remaining,
              'Customer cancelled before acceptance — full refund',
              'system', 'system', 'pending')
      on conflict (order_id) where kind = 'system' do nothing;
    end if;
  end if;
  insert into public.order_events (order_id, restaurant_id, event, actor, detail)
  values (o.id, o.restaurant_id, 'cancelled', 'customer',
          jsonb_build_object('note','Customer cancelled before acceptance'));
  return public.cd_order_json(o.id);
end $function$;


-- 6. A refund after delivery may include the tax on the food. The delivery fee and the tip stay.
CREATE OR REPLACE FUNCTION public.member_refund(p_order_id uuid, p_amount_cents integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o public.orders; v_role text; already int; cap int; v_name text;
  v_refund_id uuid;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'order not found'; end if;
  v_role := public.member_role(o.restaurant_id);
  if v_role not in ('manager','owner') then
    raise exception 'refunds need manager or owner access';
  end if;
  perform public.cd_require_pin(o.restaurant_id, 'manager');
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'refund amount must be positive';
  end if;
  if length(trim(coalesce(p_reason,''))) = 0 then
    raise exception 'a reason is required for every refund';
  end if;
  if o.status in ('awaiting_payment','expired') then
    raise exception 'This order has not been paid, so there is nothing to refund.';
  end if;
  select coalesce(sum(amount_cents),0) into already
    from public.refunds where order_id = o.id and status <> 'failed';
  -- after delivery: food only, fee + driver tip stay (decision 4)
  cap := case when o.status in ('delivered','handed_over')
              then o.food_cents - o.discount_cents + round(o.tax_cents::numeric * (o.food_cents - o.discount_cents) / greatest(1, o.food_cents - o.discount_cents + o.delivery_fee_cents))::int
              else o.total_cents end;
  if already + p_amount_cents > cap then
    raise exception 'refund exceeds the cap (% cents left)',
      greatest(0, cap - already);
  end if;
  select coalesce(manager_name, case when v_role='owner' then 'Owner' else 'Manager' end)
    into v_name from public.restaurant_members
   where restaurant_id = o.restaurant_id and user_id = auth.uid();
  insert into public.refunds (order_id, restaurant_id, amount_cents, reason,
    kind, issued_by_name, status, deduct_from_next_payout)
  values (o.id, o.restaurant_id, p_amount_cents,
          public.cd_clean(p_reason, 200), 'manager', v_name, 'pending',
          exists (select 1 from public.payouts
                  where restaurant_id = o.restaurant_id
                    and created_at > o.placed_at))
  returning id into v_refund_id;
  insert into public.order_events (order_id, restaurant_id, event, actor, actor_name, detail)
  values (o.id, o.restaurant_id, o.status, v_role, v_name,
          jsonb_build_object('note','Refund issued'));
  insert into public.audit_log (restaurant_id, actor, action, detail)
  values (o.restaurant_id, coalesce(auth.uid()::text,'member'), 'refund',
          jsonb_build_object('order', o.order_number,
            'amount_cents', p_amount_cents, 'by', v_name,
            'refund_id', v_refund_id,
            'pin_role', public.cd_pin_session_role(o.restaurant_id),
            'reason', public.cd_clean(p_reason, 200)));
  return public.cd_order_json(o.id) || jsonb_build_object(
    'refund_id', v_refund_id,
    'refund_amount_cents', p_amount_cents,
    'refund_status', 'pending');
end $function$;


-- 7. What the driver did is written in the order's history.
CREATE OR REPLACE FUNCTION public.cd_delivery_bridge_apply(p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s jsonb; n integer := 0; oid_ uuid; st text;
begin
  for s in select * from jsonb_array_elements(coalesce(p, '[]')) loop
    oid_ := (s->>'order_id')::uuid; st := s->>'status';
    update delivery_assignments set
      delivery_status = st,
      status = case st when 'assigned' then 'assigned' when 'at_restaurant' then 'arrived_restaurant'
                       when 'picked_up' then 'picked_up' when 'delivered' then 'delivered'
                       when 'cancelled' then 'failed' when 'cannot_cover' then 'failed' else 'forwarded' end,
      company_name = coalesce(s->>'company', company_name), company_phone = s->>'company_phone',
      handoff_code = coalesce(s->>'handoff_code', handoff_code),
      driver_name = s#>>'{driver,first_name}',
      driver_lat = (s#>>'{driver_location,lat}')::float8, driver_lng = (s#>>'{driver_location,lng}')::float8,
      driver_seen_at = (s#>>'{driver_location,at}')::timestamptz,
      eta_pickup_at = (s->>'eta_pickup_at')::timestamptz, eta_dropoff_at = (s->>'eta_dropoff_at')::timestamptz,
      picked_up_at = (s#>>'{times,picked_up}')::timestamptz, delivered_at = (s#>>'{times,delivered}')::timestamptz,
      proof = s->'proof', messages = s->'messages', chat = s->'chat', no_driver = coalesce((s->>'no_driver_alert')::boolean, false),
      tip_charged_cents = coalesce((s->>'tip_cents')::int, tip_charged_cents),
      fee_charged_cents = coalesce((s->>'price_cents')::int, fee_charged_cents),
      last_error = case when st = 'cannot_cover' then coalesce(s->>'cancel_reason', 'no delivery company could take it') end,
      updated_at = now()
     where order_id = oid_;
    -- messages already sent are now in the delivery side's own list
    update driver_messages_out set confirmed_at = now() where order_id = oid_ and sent_at is not null and confirmed_at is null;
    if st = 'picked_up' then
      update orders set status = 'delivering' where id = oid_ and status in ('new','ready','preparing','picked_up');
      if found then insert into order_events(order_id, restaurant_id, event, actor, detail) select id, restaurant_id, 'delivering', 'driver', '{"note":"Picked up by the driver"}' from orders where id = oid_; end if;
    elsif st = 'delivered' then
      update orders set status = 'delivered', delivered_at = coalesce(delivered_at, now())
       where id = oid_ and status in ('new','ready','preparing','picked_up','delivering');
      if found then insert into order_events(order_id, restaurant_id, event, actor, detail) select id, restaurant_id, 'delivered', 'driver', '{"note":"Delivered by the driver"}' from orders where id = oid_; end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end $function$;


-- 8. A page cannot open with delivery on when the restaurant has no place on the map: every delivery would be refused.
CREATE OR REPLACE FUNCTION public.member_open_page()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ctx record; r public.restaurants; c public.restaurant_config; miss text[] := '{}';
begin
  select * into ctx from public.cd_member_context();
  if ctx.member_role <> 'owner' then raise exception 'those settings need owner access'; end if;
  perform public.cd_require_pin(ctx.restaurant_id, 'owner');
  select * into r from public.restaurants where id = ctx.restaurant_id for update;
  if r.status = 'live' then return jsonb_build_object('ok', true, 'status', 'live'); end if;
  if r.status <> 'setup' then raise exception 'This page cannot be opened right now. Contact CounterDoor support.'; end if;
  select * into c from public.restaurant_config where restaurant_id = r.id;
  if coalesce(r.address, '') = '' then miss := miss || 'your address'::text; end if;
  if coalesce(r.address, '') <> '' and coalesce(c.delivery_enabled, false) and coalesce(c.shelf->'location'->>'lat', c.shelf->>'lat') is null then
    miss := miss || 'your address on the map (save Restaurant details again)'::text; end if;
  if coalesce(r.phone, '') = '' then miss := miss || 'your phone number'::text; end if;
  if not exists (select 1 from jsonb_each(coalesce(c.hours, '{}'::jsonb)) h where h.value ? 'open' or coalesce((h.value->>'always')::boolean, false)) then miss := miss || 'opening hours'::text; end if;
  if not (coalesce(c.pickup_enabled, false) or coalesce(c.delivery_enabled, false)) then miss := miss || 'pickup or delivery'::text; end if;
  if not exists (select 1 from public.menu_items where restaurant_id = r.id and archived_at is null and in_stock) then miss := miss || 'at least one dish'::text; end if;
  if (select count(distinct role) from public.access_codes where restaurant_id = r.id and (role <> 'manager' or manager_name is null)) < 3 then miss := miss || 'the three PINs'::text; end if;
  if array_length(miss, 1) > 0 then raise exception 'Before you open, add %.', array_to_string(miss, ', '); end if;
  update public.restaurants set status = 'live' where id = r.id;
  insert into public.audit_log (restaurant_id, actor, action, detail) values (r.id, ctx.user_id::text, 'page_opened', '{}'::jsonb);
  return jsonb_build_object('ok', true, 'status', 'live');
end $function$;


-- 9. Fake orders: at most 20 an hour from one internet connection. Only a scrambled code of the address is kept, for a day.
create table if not exists public.order_sources (ip_hash text not null, at timestamptz not null default now());
create index if not exists order_sources_ip on public.order_sources (ip_hash, at);
alter table public.order_sources enable row level security;
revoke all on public.order_sources from public, anon, authenticated;
create or replace function public.cd_order_source_check()
returns void language plpgsql security definer set search_path to 'public' as $function$
declare h json := nullif(current_setting('request.headers', true), '')::json; ip text;
begin
  ip := coalesce(nullif(trim(h->>'cf-connecting-ip'), ''), nullif(trim(split_part(h->>'x-forwarded-for', ',', 1)), ''));
  if ip is null then return; end if;
  ip := encode(sha256(convert_to('counterdoor' || ip, 'utf8')), 'hex');
  if (select count(*) from order_sources where ip_hash = ip and at > now() - interval '1 hour') >= 20 then
    raise exception 'too many orders — please call the restaurant'; end if;
  insert into order_sources(ip_hash) values (ip);
end $function$;
revoke all on function public.cd_order_source_check() from public, anon, authenticated;
CREATE OR REPLACE FUNCTION public.place_order(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source text := coalesce(p->>'source', 'web');
  v_phone text := public.cd_normalize_phone(p->>'phone');
  v_challenge_id uuid;
  challenge public.whatsapp_challenges;
  r public.restaurants;
  c public.restaurant_config;
  v_result jsonb;
  v_order_id uuid;
  v_duplicate boolean;
  v_verification_required boolean := false;
  v_distance numeric;
begin
  select * into r from public.restaurants where slug = p->>'slug';
  if not found then raise exception 'restaurant not found'; end if;
  if v_phone is null then raise exception 'valid phone required'; end if;
  if v_source = 'web' then perform public.cd_order_source_check(); end if;

  select coalesce(cfg.verification_enabled, false)
    into v_verification_required
    from public.whatsapp_configs cfg where cfg.restaurant_id = r.id;
  v_verification_required := coalesce(v_verification_required, false);

  if v_source = 'web' and v_verification_required
     and coalesce((p->>'whatsapp_consent')::boolean, false) is not true then
    raise exception 'Please agree to essential WhatsApp order updates before placing this order.';
  end if;
  p := jsonb_set(p, '{phone}', to_jsonb(v_phone), true);

  -- S4: the server derives delivery distance; client distance_km is
  -- ignored for web orders. Member phone orders may keep a
  -- staff-entered distance only when derivation is impossible.
  if coalesce(p->>'fulfilment','') = 'delivery' then
    select * into c from public.restaurant_config where restaurant_id = r.id;
    v_distance := public.cd_server_distance_km(p, c);
    if v_distance is not null then
      p := jsonb_set(p, '{distance_km}', to_jsonb(round(v_distance, 2)), true);
    elsif v_source = 'phone' and public.is_member(r.id)
          and nullif(p->>'distance_km','') is not null then
      null;  -- staff-entered distance for a phone order
    else
      raise exception 'We could not tell how far this address is — please pick your address from the suggestions so the delivery fee is right, or call the restaurant.';
    end if;
  else
    p := p - 'distance_km';
  end if;

  if v_source = 'web' and v_verification_required then
    begin
      v_challenge_id := nullif(p->>'whatsapp_challenge_id','')::uuid;
    exception when invalid_text_representation then
      raise exception 'Verify your phone on WhatsApp before placing this order.';
    end;
    if v_challenge_id is null
       or nullif(p->>'whatsapp_poll_token','') is null then
      raise exception 'Verify your phone on WhatsApp before placing this order.';
    end if;

    select * into challenge from public.whatsapp_challenges
     where id = v_challenge_id
       and poll_token_hash =
         public.cd_hash_token(p->>'whatsapp_poll_token')
     for update;
    if not found then
      raise exception 'WhatsApp verification was not found. Verify again before placing this order.';
    end if;
    if challenge.restaurant_id <> r.id
       or challenge.phone_e164 <> v_phone then
      raise exception 'WhatsApp verification does not match this restaurant or phone number. Verify again.';
    end if;
    if challenge.status = 'pending' then
      raise exception 'WhatsApp verification is not finished yet. Send the WhatsApp message, wait for the verified note, then place the order.';
    end if;
    if challenge.status in ('expired','cancelled') then
      raise exception 'WhatsApp verification expired. Verify again before placing this order.';
    end if;
    if challenge.status = 'verified'
       and challenge.expires_at <= now() then
      update public.whatsapp_challenges
         set status = 'expired', updated_at = now()
       where id = challenge.id;
      raise exception 'WhatsApp verification expired. Verify again before placing this order.';
    end if;
  end if;

  v_result := public.cd_place_order_real_v06(p);
  v_order_id := (v_result->'order'->>'uuid')::uuid;
  v_duplicate := coalesce((v_result->>'duplicate')::boolean, false);

  if v_source = 'web' and v_verification_required then
    if challenge.status = 'consumed'
       and challenge.consumed_order_id is distinct from v_order_id then
      raise exception 'That WhatsApp verification was already used for another order. Verify again.';
    end if;
    if challenge.status = 'verified' then
      update public.whatsapp_challenges set
        status = 'consumed', consumed_at = now(),
        consumed_order_id = v_order_id, updated_at = now()
       where id = challenge.id;
    end if;
    perform public.cd_whatsapp_upsert_contact(
      r.id, v_phone, null, 'opted_in',
      'checkout_whatsapp_verification', null);
  elsif v_source = 'phone'
        and coalesce((p->>'whatsapp_consent')::boolean, false) then
    perform public.cd_whatsapp_upsert_contact(
      r.id, v_phone, null, 'opted_in',
      'staff_phone_order_whatsapp_consent', null);
  end if;

  return v_result || jsonb_build_object(
    'whatsapp_verified', v_source = 'web' and v_verification_required,
    'duplicate', v_duplicate);
end $function$;


-- 10. Background work only calls the server when there is something to do, and at least once a minute for news from the delivery side.
create or replace function public.cd_bridge_tick()
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if exists (select 1 from delivery_outbox where sent_at is null and next_try_at <= now())
     or exists (select 1 from delivery_assignments where external_job_id is not null and coalesce(delivery_status, '') not in ('delivered','cancelled','cannot_cover') and updated_at > now() - interval '2 days')
     or exists (select 1 from driver_messages_out where sent_at is null and failed_at is null and next_try_at <= now())
     or coalesce((select last_run_at from delivery_bridge_state where id = 1), '-infinity') < now() - interval '55 seconds' then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/delivery-bridge', headers := '{"content-type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 25000);
  end if;
end $function$;
create or replace function public.cd_money_tick()
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  perform cd_unaccepted_sweep();
  if cd_change_due() <> '[]'::jsonb then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/order-change', headers := '{"content-type":"application/json"}'::jsonb, body := '{"action":"sweep"}'::jsonb, timeout_milliseconds := 25000);
  end if;
end $function$;
revoke all on function public.cd_bridge_tick() from public, anon, authenticated;
revoke all on function public.cd_money_tick() from public, anon, authenticated;

-- 11. Permissions nobody uses. The apps reach the tables only through row rules and functions.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
revoke execute on function public.cd_alert_trigger() from public, anon, authenticated;

-- 12. The schedule.
select cron.schedule('delivery-bridge', '10 seconds', 'select public.cd_bridge_tick()');
select cron.schedule('cd-order-change', '* * * * *', 'select public.cd_money_tick()');
select cron.schedule('cd-tidy', '41 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'; delete from public.order_sources where at < now() - interval '1 day'$$);
