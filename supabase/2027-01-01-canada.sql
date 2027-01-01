-- Every restaurant was treated as if it were in Nova Scotia: its clock was set to Halifax, and the delivery areas were measured to Nova Scotia
-- postal codes only. Now the clock and the delivery areas follow the address, anywhere in Canada.
-- Centre, size (km that 98% of the codes are within) and time zone of each postal area. Made from the MIT dataset "canada-postal-codes".
create table if not exists public.postal_areas (fsa text primary key, lat double precision not null, lng double precision not null, size_km real not null, timezone text not null);
alter table public.postal_areas enable row level security;
revoke all on public.postal_areas from public, anon, authenticated;
-- The rows are in supabase/postal-areas.txt ("M5V 43.645 -79.390 1 Toronto"). They were loaded with net.http_get from GitHub and this insert:
--   insert into public.postal_areas select p[1], p[2]::float8, p[3]::float8, p[4]::real, 'America/' || p[5]
--     from (select string_to_array(l, ' ') p from net._http_response r, regexp_split_to_table(r.content, '\n') l where r.id = <id>) x on conflict (fsa) do nothing;

create or replace function public.cd_road_km(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) returns numeric language sql immutable set search_path to 'public' as $f$
  select round(round((6371 * 2 * asin(least(1, sqrt(sin(radians(b_lat - a_lat) / 2)^2 + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(radians(b_lng - a_lng) / 2)^2))))::numeric, 2) * 1.25, 2) $f$;

-- km: how far the middle of each area is. min: the closest an address in that area can be; a closer map point does not belong to the postal code.
create or replace function public.cd_postal_table(p_lat double precision, p_lng double precision) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object('postal_km', coalesce(jsonb_object_agg(fsa, greatest(1, round(km))), '{}'), 'postal_min', coalesce(jsonb_object_agg(fsa, least_km) filter (where least_km > 0), '{}'))
  from (select fsa, km, floor(km - (size_km * 1.3 + 3)::numeric * 1.25) least_km from (select fsa, size_km, cd_road_km(p_lat, p_lng, lat, lng) km from postal_areas
      where lat between p_lat - 1.2 and p_lat + 1.2 and lng between p_lng - 2.2 and p_lng + 2.2) a where km <= 130) b $f$;

create or replace function public.cd_zone_follow() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare la text := coalesce(new.shelf->'location'->>'lat', new.shelf->>'lat'); lo text := coalesce(new.shelf->'location'->>'lng', new.shelf->>'lon', new.shelf->>'lng'); moved boolean := true;
begin
  if la !~ '^-?[0-9]+(\.[0-9]+)?$' or lo !~ '^-?[0-9]+(\.[0-9]+)?$' or la is null or lo is null then return new; end if;
  if tg_op = 'UPDATE' then moved := la is distinct from coalesce(old.shelf->'location'->>'lat', old.shelf->>'lat') or lo is distinct from coalesce(old.shelf->'location'->>'lng', old.shelf->>'lon', old.shelf->>'lng') or not coalesce(old.delivery_zone, '{}') ? 'postal_min'; end if;
  new.delivery_zone := (case when jsonb_typeof(new.delivery_zone) = 'object' then new.delivery_zone else '{}' end)
    || case when moved then cd_postal_table(la::float8, lo::float8) else jsonb_build_object('postal_km', old.delivery_zone->'postal_km', 'postal_min', old.delivery_zone->'postal_min') end;
  return new;
end $f$;
drop trigger if exists restaurant_config_zone on public.restaurant_config;
create trigger restaurant_config_zone before insert or update of shelf, delivery_zone on public.restaurant_config for each row execute function public.cd_zone_follow();

create or replace function public.cd_clock_follow() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare z text;
begin
  select timezone into z from postal_areas where fsa = left(coalesce(cd_full_postal(new.address), cd_postal_of(new.address)), 3);
  if z is not null then new.timezone := z; end if;
  return new;
end $f$;
drop trigger if exists restaurants_clock on public.restaurants;
create trigger restaurants_clock before insert or update of address on public.restaurants for each row execute function public.cd_clock_follow();
revoke all on function public.cd_road_km(double precision,double precision,double precision,double precision), public.cd_postal_table(double precision,double precision), public.cd_zone_follow(), public.cd_clock_follow() from public, anon, authenticated;

-- The last whole postal code in an address ("Unit B2A, 12 Main St, M5V 2T6" is M5V2T6).
create or replace function public.cd_full_postal(p text) returns text language sql immutable set search_path to 'public' as $f$
  select upper(m[1] || m[2]) from regexp_matches(coalesce(p, ''), '\m([A-Za-z][0-9][A-Za-z])[ -]?([0-9][A-Za-z][0-9])\M', 'g') with ordinality x(m, n) order by n desc limit 1 $f$;
revoke all on function public.cd_full_postal(text) from public, anon, authenticated;

create or replace function public.cd_server_distance_km(p jsonb, p_config public.restaurant_config) returns numeric language plpgsql stable security definer set search_path to 'public' as $f$
declare fsa_ text := left(cd_full_postal(p->>'address'), 3); raw text; area numeric; least_km numeric; hav numeric; la float8; lo float8; sla float8; slo float8; a postal_areas;
begin
  raw := coalesce(p_config.shelf->'location'->>'lat', p_config.shelf->>'lat'); if raw ~ '^-?[0-9]+(\.[0-9]+)?$' then sla := raw::float8; end if;
  raw := coalesce(p_config.shelf->'location'->>'lng', p_config.shelf->>'lon', p_config.shelf->>'lng'); if raw ~ '^-?[0-9]+(\.[0-9]+)?$' then slo := raw::float8; end if;
  raw := coalesce(p->>'lat', p->>'latitude', p->'location'->>'lat'); if raw ~ '^-?[0-9]{1,3}(\.[0-9]+)?$' then la := raw::float8; end if;
  raw := coalesce(p->>'lng', p->>'lon', p->>'longitude', p->'location'->>'lng'); if raw ~ '^-?[0-9]{1,3}(\.[0-9]+)?$' then lo := raw::float8; end if;
  raw := p_config.delivery_zone->'postal_km'->>fsa_; if raw ~ '^[0-9]+(\.[0-9]+)?$' then area := raw::numeric; end if;
  raw := p_config.delivery_zone->'postal_min'->>fsa_; if raw ~ '^[0-9]+(\.[0-9]+)?$' then least_km := raw::numeric; end if;
  if area is null and sla is not null and slo is not null then -- a real postal code too far away to be in the restaurant's own table
    select * into a from postal_areas where fsa = fsa_;
    if found then area := greatest(1, round(cd_road_km(sla, slo, a.lat, a.lng))); least_km := floor(area - (a.size_km * 1.3 + 3)::numeric * 1.25); end if;
  end if;
  if la between 41 and 84 and lo between -142 and -52 and sla between -90 and 90 and slo between -180 and 180 then
    hav := cd_road_km(sla, slo, la, lo);
    return case when hav < coalesce(least_km, 0) then area else hav end;
  end if;
  return area;
end $f$;
revoke all on function public.cd_server_distance_km(jsonb, public.restaurant_config) from public, anon, authenticated;

-- An online delivery order always carries a whole postal code: without one the map point could not be checked.
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.place_order(jsonb)'::regprocedure);
  n := replace(d, E'    v_distance := public.cd_server_distance_km(p, c);\n', E'    if v_source = ''web'' and public.cd_full_postal(p->>''address'') is null then raise exception ''Add your postal code so we can check the delivery area.''; end if;\n    v_distance := public.cd_server_distance_km(p, c);\n');
  if n = d then raise exception 'place'; end if; execute n;
  d := pg_get_functiondef('public.cd_validate_content_patch(jsonb)'::regprocedure);
  n := replace(d, 'from jsonb_object_keys(postal)) > 200', 'from jsonb_object_keys(postal)) > 900');
  if n = d then raise exception 'cap'; end if; execute n;
end $do$;
update public.restaurant_config set delivery_zone = coalesce(delivery_zone, '{}') where coalesce(shelf->'location'->>'lat', shelf->>'lat') is not null;
