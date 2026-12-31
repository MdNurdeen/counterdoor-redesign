-- A delivery must never reach a delivery company without a map point: they price it as 0 km, and the driver is offered the price of
-- a short trip (QFC303: 17 km offered at $5). The ordering page sends the point; when it is missing, it is looked up here first.
create table if not exists public.address_lookups (
  order_id uuid primary key references public.orders(id) on delete cascade,
  asked_at timestamptz not null default now(), photon bigint, nominatim bigint, rounds integer not null default 1,
  lat double precision, lng double precision, how text check (how in ('house','street')), failed_at timestamptz);
alter table public.address_lookups enable row level security;
revoke all on public.address_lookups from public, anon, authenticated;
grant select, insert, update, delete on public.address_lookups to service_role;
alter table public.delivery_outbox add column if not exists anyway boolean not null default false; -- staff chose to send it without a map point

-- Words that name a street, without "street", "road" and so on.
create or replace function public.cd_street_words(t text) returns text language sql immutable set search_path to 'public' as $function$
  select btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(t,'')), '[^a-z0-9]+', ' ', 'g'),
    '\m(street|st|road|rd|avenue|ave|drive|dr|crescent|cres|court|ct|lane|ln|boulevard|blvd|north|south|east|west)\M', ' ', 'g'), '\s+', ' ', 'g')) $function$;

-- Picks the best answer: this exact house, else this street. It must be in Canada, in the same postal area and near the restaurant.
create or replace function public.cd_address_pick(p_address text, p_photon jsonb, p_nominatim jsonb, p_lat double precision, p_lng double precision)
returns jsonb language sql immutable set search_path to 'public' as $function$
  with c as (
    select 1 src, n, f->'properties'->>'housenumber' house, coalesce(f->'properties'->>'street', f->'properties'->>'name') street, f->'properties'->>'postcode' pc,
      lower(f->'properties'->>'countrycode') cc, (f->'geometry'->'coordinates'->>1)::float8 lat, (f->'geometry'->'coordinates'->>0)::float8 lng
    from jsonb_array_elements(case when jsonb_typeof(p_photon->'features') = 'array' then p_photon->'features' else '[]' end) with ordinality x(f,n)
    union all
    select 2, n, f->'address'->>'house_number', f->'address'->>'road', f->'address'->>'postcode', lower(f->'address'->>'country_code'), (f->>'lat')::float8, (f->>'lon')::float8
    from jsonb_array_elements(case when jsonb_typeof(p_nominatim) = 'array' then p_nominatim else '[]' end) with ordinality x(f,n)),
  a as (select ' ' || cd_street_words(p_address) || ' ' words, ' ' || regexp_replace(lower(p_address), '[^a-z0-9]+', ' ', 'g') || ' ' plain, left(cd_postal_of(p_address), 3) fsa)
  select jsonb_build_object('lat', lat, 'lng', lng, 'how', how) from (
    select c.*, case when c.house is not null and a.plain like '% ' || lower(c.house) || ' %' then 'house' else 'street' end how
    from c, a
    where c.lat between 41 and 84 and c.lng between -142 and -52 and c.cc = 'ca' and cd_street_words(c.street) <> ''
      and a.words like '% ' || cd_street_words(c.street) || ' %'
      and (a.fsa is null or c.pc is null or left(upper(replace(c.pc, ' ', '')), 3) = a.fsa)
      and (p_lat is null or 111 * sqrt((c.lat - p_lat)^2 + ((c.lng - p_lng) * cos(radians(p_lat)))^2) < 100)) z
  order by how = 'house' desc, src, n limit 1 $function$;

create or replace function public.cd_address_lookup_step() returns void language plpgsql security definer set search_path to 'public' as $function$
declare o record; l address_lookups; hit jsonb; pj jsonb; nj jsonb; done boolean;
  h jsonb := '{"user-agent":"PlateBy-delivery/1.0 (https://plateby.com)"}';
begin
  for o in select ord.id, ord.restaurant_id, ord.delivery_address->>'text' addr,
      (c.shelf->'location'->>'lat')::float8 rlat, (c.shelf->'location'->>'lng')::float8 rlng
    from orders ord join restaurant_config c on c.restaurant_id = ord.restaurant_id
    where ord.fulfilment = 'delivery' and ord.delivery_address->>'lat' is null and coalesce(ord.delivery_address->>'text','') <> ''
      and c.delivery_connection_on and ord.status in ('new','preparing','ready')
      and (ord.placed_at > now() - interval '3 hours' or exists (select 1 from delivery_outbox q where q.order_id = ord.id and q.kind = 'create' and q.sent_at is null))
      and not exists (select 1 from delivery_assignments a where a.order_id = ord.id and a.external_job_id is not null)
      and not exists (select 1 from address_lookups x where x.order_id = ord.id and (x.lat is not null or x.failed_at > now() - interval '4 minutes'))
    limit 20
  loop
    begin
      select * into l from address_lookups where order_id = o.id;
      if l.order_id is not null and l.failed_at is null then
        begin select content::jsonb into pj from net._http_response where id = l.photon and status_code = 200; exception when others then pj := null; end;
        begin select content::jsonb into nj from net._http_response where id = l.nominatim and status_code = 200; exception when others then nj := null; end;
        done := (select count(*) from net._http_response where id in (l.photon, l.nominatim)) = 2 or l.asked_at < now() - interval '20 seconds';
        hit := cd_address_pick(o.addr, pj, nj, o.rlat, o.rlng);
        if hit->>'how' = 'house' or (done and hit is not null) then
          update address_lookups set lat = (hit->>'lat')::float8, lng = (hit->>'lng')::float8, how = hit->>'how', failed_at = null where order_id = o.id;
          continue;
        end if;
        if not done then continue; end if;
        if l.rounds >= 3 then update address_lookups set failed_at = now() where order_id = o.id; continue; end if;
      end if;
      insert into address_lookups(order_id, photon, nominatim) values (o.id,
        net.http_get('https://photon.komoot.io/api/', jsonb_build_object('q', o.addr, 'limit', '5', 'lat', coalesce(o.rlat, 44.65)::text, 'lon', coalesce(o.rlng, -63.6)::text), h, 8000),
        net.http_get('https://nominatim.openstreetmap.org/search', jsonb_build_object('q', o.addr, 'format', 'json', 'limit', '5', 'countrycodes', 'ca', 'addressdetails', '1'), h, 8000))
      on conflict (order_id) do update set asked_at = now(), photon = excluded.photon, nominatim = excluded.nominatim, failed_at = null,
        rounds = case when address_lookups.failed_at is null then address_lookups.rounds + 1 else 1 end;
    exception when others then raise warning 'address lookup: %', sqlerrm; end;
  end loop;

  -- Not on the map after three tries: tell the kitchen instead of sending it at the price of a short trip.
  for o in select q.id, q.order_id, ord.restaurant_id from delivery_outbox q join orders ord on ord.id = q.order_id join address_lookups x on x.order_id = q.order_id
    where q.kind = 'create' and q.sent_at is null and not q.anyway and q.next_try_at <= now() and x.failed_at is not null and x.lat is null and ord.delivery_address->>'lat' is null
  loop
    update delivery_outbox set sent_at = now(), last_error = 'no map point' where id = o.id;
    insert into delivery_assignments(order_id, restaurant_id, status, delivery_status, no_driver, last_error)
    values (o.order_id, o.restaurant_id, 'failed', 'not_routed', true, 'We could not find this address on the map, so the delivery price would be wrong. Check the address with the customer, then send it')
    on conflict (order_id) do update set status = 'failed', delivery_status = 'not_routed', no_driver = true, last_error = excluded.last_error, updated_at = now();
  end loop;
end $function$;
revoke all on function public.cd_address_lookup_step(), public.cd_address_pick(text,jsonb,jsonb,double precision,double precision), public.cd_street_words(text) from public, anon, authenticated;

-- The four live functions change by a word or two, so they are edited in place and the change is checked.
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.cd_delivery_bridge_due()'::regprocedure);
  n := replace(d, '(o.delivery_address->>''lat'')::float8)', '(o.delivery_address->>''lat'')::float8, l.lat)');
  n := replace(n, '(o.delivery_address->>''lng'')::float8)', '(o.delivery_address->>''lng'')::float8, l.lng)');
  n := replace(n, 'left join delivery_assignments a on a.order_id = o.id', 'left join delivery_assignments a on a.order_id = o.id
  left join address_lookups l on l.order_id = o.id');
  n := replace(n, 'where sent_at is null and next_try_at <= now()', 'where sent_at is null and next_try_at <= now()
          and (kind <> ''create'' or anyway or exists (select 1 from orders w where w.id = order_id and w.delivery_address->>''lat'' is not null)
            or exists (select 1 from address_lookups w where w.order_id = delivery_outbox.order_id and w.lat is not null))');
  if n = d or n not like '%l.lng)%' or n not like '%or anyway or%' or n not like '%join address_lookups%' then raise exception 'due'; end if; execute n;

  d := pg_get_functiondef('public.cd_bridge_tick()'::regprocedure);
  n := replace(d, E'\nbegin\n', E'\nbegin\n  begin perform cd_address_lookup_step(); exception when others then raise warning ''address step: %'', sqlerrm; end;\n');
  if n = d then raise exception 'tick'; end if; execute n;

  d := pg_get_functiondef('public.member_send_to_delivery(uuid)'::regprocedure);
  n := replace(d, 'insert into delivery_outbox(order_id, kind) values (o.id, ''create'');',
    'insert into delivery_outbox(order_id, kind, anyway) values (o.id, ''create'', exists (select 1 from address_lookups l where l.order_id = o.id and l.failed_at is not null));');
  if n = d then raise exception 'send'; end if; execute n;
end $do$;
