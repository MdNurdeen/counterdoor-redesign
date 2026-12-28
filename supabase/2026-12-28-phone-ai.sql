-- Phone orders by AI (practice line first). The phone AI may only: read the live menu, price an order, place ONE pickup order per call.
-- Prices, tax, options, stock, hours and pauses are all decided by cd_place_order_v04, the same code the ordering page uses.
-- Each restaurant's line has its own secret key; only its hash is stored. Turn a line off with enabled = false.
create table if not exists public.phone_ai_lines (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  key_hash text not null unique, enabled boolean not null default true, practice boolean not null default true,
  daily_limit int not null default 30, created_at timestamptz not null default now());
alter table public.phone_ai_lines enable row level security;
revoke all on public.phone_ai_lines from anon, authenticated;

create or replace function public.cd_phone_ai_line() returns public.phone_ai_lines
language plpgsql stable security definer set search_path to 'public' as $f$
declare l public.phone_ai_lines; k text;
begin
  k := coalesce(nullif(current_setting('request.headers', true), '')::json->>'x-phone-key', '');
  select * into l from public.phone_ai_lines
   where length(k) >= 32 and key_hash = encode(sha256(convert_to(k, 'utf8')), 'hex') and enabled;
  if not found then raise exception 'not allowed'; end if;
  return l;
end $f$;

create or replace function public.cd_phone_ai_lunch_ok(rid uuid) returns boolean
language sql stable security definer set search_path to 'public' as $f$
  select c.shelf->'lunch' is null or (
      coalesce(c.shelf->'lunch'->'days', '[1,2,3,4,5]'::jsonb) @> to_jsonb(extract(dow from now() at time zone r.timezone)::int)
      and extract(hour from now() at time zone r.timezone) < coalesce((c.shelf->'lunch'->>'until_hour')::int, 15))
    from public.restaurants r join public.restaurant_config c on c.restaurant_id = r.id where r.id = rid $f$;

create or replace function public.phone_ai_menu() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $f$
declare l public.phone_ai_lines := public.cd_phone_ai_line(); r public.restaurants; c public.restaurant_config; lunch boolean;
begin
  select * into r from public.restaurants where id = l.restaurant_id;
  select * into c from public.restaurant_config where restaurant_id = r.id;
  lunch := public.cd_phone_ai_lunch_ok(r.id);
  return jsonb_build_object('restaurant', r.name, 'address', r.address,
    'taking_orders_now', c.pickup_enabled and public.cd_is_open_at(c.hours, r.timezone, now()) and coalesce(c.paused_until, now()) <= now(),
    'local_time', to_char(now() at time zone r.timezone, 'FMDay HH12:MI AM'), 'hours', c.hours, 'ready_in_minutes', c.prep_default_min,
    'items', (select jsonb_agg(jsonb_build_object('code', i.client_key, 'name', i.name, 'about', i.description,
        'price', to_char(i.price_cents / 100.0, 'FM999990.00'), 'available', i.in_stock and (i.client_key <> 'lunch' or lunch),
        'choices', (select jsonb_agg(jsonb_build_object('group', o.name, 'must_choose', o.min_picks, 'most', o.max_picks,
            'options', (select jsonb_agg(case when coalesce((x->>'price_cents')::int, 0) = 0 then x->>'name'
               else (x->>'name') || ' (+' || to_char((x->>'price_cents')::int / 100.0, 'FM999990.00') || ')' end) from jsonb_array_elements(o.choices) x)) order by o.min_picks desc)
          from public.item_options o where o.item_id = i.id)) order by i.group_id, i.sort_order)
      from public.menu_items i where i.restaurant_id = r.id and i.archived_at is null));
end $f$;

-- p_items: [{"code","quantity","choices":["Medium"],"note":"Coke"}]. p_place false = price only, nothing is kept.
create or replace function public.cd_phone_ai_order(p_items jsonb, p_name text, p_phone text, p_total_cents int, p_call_id text, p_place boolean)
returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare l public.phone_ai_lines := public.cd_phone_ai_line(); r public.restaurants; c public.restaurant_config;
  x jsonb; it public.menu_items; pick text; real text; picks text[]; note text; lines jsonb := '[]'; phone text; idem text; res jsonb; o jsonb; old public.orders;
begin
  select * into r from public.restaurants where id = l.restaurant_id;
  select * into c from public.restaurant_config where restaurant_id = r.id;
  if p_place then
    phone := public.cd_normalize_phone(p_phone);
    if phone is null then return jsonb_build_object('ok', false, 'problem', 'That phone number is not complete. Ask for all ten digits again.'); end if;
    if coalesce(p_call_id, '') !~ '^[A-Za-z0-9_-]{6,70}$' then return jsonb_build_object('ok', false, 'problem', 'The order could not be placed on this line.'); end if;
    if p_total_cents is null then return jsonb_build_object('ok', false, 'problem', 'Check the order first, and read the total to the caller.'); end if;
    idem := 'ai_' || p_call_id;
    perform pg_advisory_xact_lock(hashtext('phone_ai' || r.id::text));
    select * into old from public.orders where idempotency_key = idem;
    if found then return jsonb_build_object('ok', false, 'already_placed', true, 'order_number', old.order_number, 'total', to_char(old.total_cents / 100.0, 'FM999990.00'),
      'problem', 'This call already placed this order. It cannot be changed here. Someone from the restaurant has to change it.'); end if;
    if (select count(*) from public.orders where restaurant_id = r.id and source = 'phone' and idempotency_key like 'ai\_%' and placed_at > now() - interval '24 hours') >= l.daily_limit then
      return jsonb_build_object('ok', false, 'problem', 'This line has reached its limit of orders for today.'); end if;
  else phone := '+19025550100'; idem := 'aicheck_' || replace(gen_random_uuid()::text, '-', ''); end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then return jsonb_build_object('ok', false, 'problem', 'There are no dishes in the order yet.'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    select * into it from public.menu_items where restaurant_id = r.id and archived_at is null and client_key = x->>'code';
    if not found then return jsonb_build_object('ok', false, 'problem', 'Not on the menu: ' || public.cd_clean(x->>'code', 60)); end if;
    if it.client_key = 'lunch' and not public.cd_phone_ai_lunch_ok(r.id) then return jsonb_build_object('ok', false, 'problem', it.name || ' is not available at this time.'); end if;
    picks := '{}';
    if jsonb_typeof(x->'choices') = 'array' then
      for pick in select * from jsonb_array_elements_text(x->'choices') loop
        select ch->>'name' into real from public.item_options g, jsonb_array_elements(g.choices) ch
         where g.item_id = it.id and lower(ch->>'name') = lower(trim(regexp_replace(pick, '\s*\(\+.*$', ''))) limit 1;
        if real is null then return jsonb_build_object('ok', false, 'problem', it.name || ' has no choice called ' || public.cd_clean(pick, 40)); end if;
        if not real = any(picks) then picks := picks || real; end if;
      end loop;
    end if;
    note := trim(public.cd_clean(x->>'note', 80));
    lines := lines || jsonb_build_object('client_key', it.client_key, 'qty', x->'quantity',
      'opt', array_to_string(case when note <> '' then picks || ('Note: ' || note) else picks end, ', '));
  end loop;

  begin
    res := public.cd_place_order_v04(jsonb_build_object('slug', r.slug, 'source', 'web', 'status', 'new', 'fulfilment', 'pickup',
      'customer', case when p_place then p_name else 'Price check' end, 'phone', phone, 'idempotency_key', idem, 'items', lines));
    o := res->'order';
    if not p_place then raise exception using errcode = 'CDOK1'; end if;
    if (o->>'total_cents')::int <> p_total_cents then raise exception using errcode = 'CDOK2'; end if;
    -- pickup only and status unchanged, so no delivery or WhatsApp message starts here
    update public.orders set source = 'phone', delivery_address = coalesce(delivery_address, '{}') || jsonb_build_object('notes',
        case when l.practice then 'PRACTICE CALL, do not cook. ' else '' end || 'Phone order taken by the AI. NOT PAID: collect $' || to_char(total_cents / 100.0, 'FM999990.00') || ' at the counter.')
     where id = (o->>'uuid')::uuid;
    update public.order_events set actor = 'system', detail = jsonb_build_object('note', 'Phone order placed by the AI') where order_id = (o->>'uuid')::uuid and event = 'new';
  exception
    when sqlstate 'CDOK1' then null;
    when sqlstate 'CDOK2' then return jsonb_build_object('ok', false, 'problem', 'The total is different now. Check the order again and read the new total to the caller.');
    when raise_exception then return jsonb_build_object('ok', false, 'problem', sqlerrm);
    when invalid_text_representation or numeric_value_out_of_range or not_null_violation then return jsonb_build_object('ok', false, 'problem', 'A quantity was not clear. Ask how many again.');
  end;
  return jsonb_build_object('ok', true, 'placed', p_place,
    'lines', (select jsonb_agg(jsonb_build_object('quantity', i->'qty', 'name', i->>'name', 'choices', i->>'opt', 'line_total', to_char((i->>'qty')::int * (i->>'price_cents')::int / 100.0, 'FM999990.00'))) from jsonb_array_elements(o->'items') i),
    'food', to_char((o->>'food_cents')::int / 100.0, 'FM999990.00'), 'tax', to_char((o->>'tax_cents')::int / 100.0, 'FM999990.00'),
    'total', to_char((o->>'total_cents')::int / 100.0, 'FM999990.00'), 'total_cents', o->'total_cents', 'ready_in_minutes', c.prep_default_min)
    || case when p_place then jsonb_build_object('order_number', o->>'id') else '{}'::jsonb end;
end $f$;

create or replace function public.phone_ai_check(p_items jsonb) returns jsonb language sql volatile security definer set search_path to 'public' as
$f$ select public.cd_phone_ai_order(p_items, null, null, null, null, false) $f$;
create or replace function public.phone_ai_place(p_items jsonb, p_name text, p_phone text, p_total_cents int, p_call_id text) returns jsonb language sql volatile security definer set search_path to 'public' as
$f$ select public.cd_phone_ai_order(p_items, p_name, p_phone, p_total_cents, p_call_id, true) $f$;

revoke all on function public.cd_phone_ai_line(), public.cd_phone_ai_lunch_ok(uuid), public.cd_phone_ai_order(jsonb,text,text,int,text,boolean) from public, anon, authenticated;
revoke all on function public.phone_ai_menu(), public.phone_ai_check(jsonb), public.phone_ai_place(jsonb,text,text,int,text) from public, authenticated;
grant execute on function public.phone_ai_menu(), public.phone_ai_check(jsonb), public.phone_ai_place(jsonb,text,text,int,text) to anon;
