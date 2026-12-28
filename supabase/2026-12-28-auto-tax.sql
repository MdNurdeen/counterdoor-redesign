-- Applied to the live database on Dec 28 2026 as auto_tax_by_province.
-- Tax follows the province in the restaurant's address, unless the owner sets their own rate (Noor, Dec 28 2026).
-- When a province changes its rate, change one row in tax_rates: every automatic restaurant follows at once.
-- Rates are for restaurant food without alcohol. Quebec is 14.975%; whole basis points make it 14.98%.
create table if not exists public.tax_rates (
  province text primary key, name text not null, label text not null,
  rate_bp int not null check (rate_bp between 0 and 3000), updated_at timestamptz not null default now());
alter table public.tax_rates enable row level security;
revoke all on public.tax_rates from anon, authenticated;
insert into public.tax_rates (province, name, label, rate_bp) values
  ('NL','Newfoundland and Labrador','HST',1500), ('NS','Nova Scotia','HST',1400), ('PE','Prince Edward Island','HST',1500),
  ('NB','New Brunswick','HST',1500), ('QC','Quebec','GST + QST',1498), ('ON','Ontario','HST',1300),
  ('MB','Manitoba','GST + RST',1200), ('SK','Saskatchewan','GST + PST',1100), ('AB','Alberta','GST',500),
  ('BC','British Columbia','GST',500), ('YT','Yukon','GST',500), ('NT','Northwest Territories','GST',500), ('NU','Nunavut','GST',500)
on conflict (province) do nothing;

alter table public.restaurant_config add column if not exists tax_auto boolean not null default true;
alter table public.restaurant_config alter column tax_rate_bp set default 1400;

-- The first letter of a Canadian postal code gives the province.
create or replace function public.cd_province_of(p_address text) returns text
language sql immutable set search_path to 'public' as $f$
  select case when p is null then null
    when p ~ '^X0[ABC]' then 'NU' when left(p,1) = 'X' then 'NT'
    else (jsonb_build_object('A','NL','B','NS','C','PE','E','NB','G','QC','H','QC','J','QC','K','ON','L','ON','M','ON','N','ON','P','ON',
      'R','MB','S','SK','T','AB','V','BC','Y','YT'))->>left(p,1) end
  from (select public.cd_postal_of(p_address) p) x
$f$;
revoke all on function public.cd_province_of(text) from public, anon, authenticated;
create or replace function public.cd_tax_info(p_rid uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object('province', t.name, 'label', t.label, 'rate_bp', t.rate_bp)
    from public.restaurants r join public.tax_rates t on t.province = public.cd_province_of(r.address) where r.id = p_rid
$f$;
revoke all on function public.cd_tax_info(uuid) from public, anon, authenticated;

create or replace function public.protect_money_config() returns trigger
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_auto int;
begin
  -- A typed rate always wins over the automatic one, also from an app version that does not know tax_auto yet.
  if tg_op = 'UPDATE' and old.tax_auto and new.tax_auto and new.tax_rate_bp is distinct from old.tax_rate_bp then
    new.tax_auto := false;
  end if;
  if new.tax_auto then
    v_auto := (public.cd_tax_info(new.restaurant_id)->>'rate_bp')::int;
    if v_auto is not null then new.tax_rate_bp := v_auto; end if;
  end if;
  if tg_op = 'INSERT' then
    if v_auto is null and coalesce(new.tax_rate_bp, 0) <= 0 then new.tax_rate_bp := 1400; end if;
    if coalesce(new.fee_base_cents, 0) <= 0 then new.fee_base_cents := 500; end if;
    if coalesce(new.fee_base_km, 0) <= 0 then new.fee_base_km := 3; end if;
    if coalesce(new.fee_per_km_cents, 0) <= 0 then new.fee_per_km_cents := 100; end if;
    if coalesce(new.minimum_order_cents, 0) <= 0 then new.minimum_order_cents := 1500; end if;
    if coalesce(new.prep_default_min, 0) < 1 then new.prep_default_min := 25; end if;
  else
    -- Never let a save blank the tax or zero the fee formula. A typed 0% tax is allowed: governments do pause it.
    if new.tax_rate_bp is null or new.tax_rate_bp < 0 then new.tax_rate_bp := old.tax_rate_bp; end if;
    if coalesce(old.fee_base_cents, 0) > 0 and coalesce(new.fee_base_cents, 0) <= 0 then new.fee_base_cents := old.fee_base_cents; end if;
    if coalesce(old.fee_base_km, 0) > 0 and coalesce(new.fee_base_km, 0) <= 0 then new.fee_base_km := old.fee_base_km; end if;
    if coalesce(old.fee_per_km_cents, 0) > 0 and coalesce(new.fee_per_km_cents, 0) <= 0 then new.fee_per_km_cents := old.fee_per_km_cents; end if;
    if coalesce(new.prep_default_min, 0) < 1 then new.prep_default_min := old.prep_default_min; end if;
  end if;
  return new;
end $f$;
revoke all on function public.protect_money_config() from public, anon, authenticated;

create or replace function public.cd_tax_follow() returns trigger
language plpgsql security definer set search_path to 'public' as $f$
begin
  if tg_table_name = 'restaurants' then update public.restaurant_config set tax_auto = true where restaurant_id = new.id and tax_auto;
  else update public.restaurant_config c set tax_auto = true from public.restaurants r
        where r.id = c.restaurant_id and c.tax_auto and public.cd_province_of(r.address) = new.province; end if;
  return null;
end $f$;
revoke all on function public.cd_tax_follow() from public, anon, authenticated;
drop trigger if exists restaurants_tax_follow on public.restaurants;
create trigger restaurants_tax_follow after update of address on public.restaurants
  for each row when (old.address is distinct from new.address) execute function public.cd_tax_follow();
drop trigger if exists tax_rates_follow on public.tax_rates;
create trigger tax_rates_follow after update of rate_bp on public.tax_rates for each row execute function public.cd_tax_follow();

-- Small changes inside existing functions; each stops the whole script if the text it expects is not there.
do $do$
declare d text; n text; f text;
begin
  d := pg_get_functiondef('public.member_update_restaurant_content(jsonb)'::regprocedure);
  if position('tax_auto' in d) = 0 then
    n := replace(d, '  return public.cd_member_update_content_v09(p_patch);',
'  declare v_out jsonb := public.cd_member_update_content_v09(p_patch);
  begin
    if jsonb_typeof(p_patch->''tax_auto'') = ''boolean'' then
      if (p_patch->>''tax_auto'')::boolean then
        update public.restaurant_config set tax_auto = false where restaurant_id = v_rid;
        update public.restaurant_config set tax_auto = true where restaurant_id = v_rid;
      else update public.restaurant_config set tax_auto = false where restaurant_id = v_rid; end if;
    end if;
    return v_out;
  end;');
    if n = d then raise exception 'content function changed'; end if; execute n;
  end if;
  d := pg_get_functiondef('public.member_get_shelf(text)'::regprocedure);
  if position('tax_auto' in d) = 0 then
    n := replace(d, '''tax_rate_bp'', coalesce(c.tax_rate_bp, 1500),', '''tax_rate_bp'', coalesce(c.tax_rate_bp, 1400), ''tax_auto'', c.tax_auto, ''tax_info'', public.cd_tax_info(r.id),');
    if n = d then raise exception 'member shelf changed'; end if; execute n;
  end if;
  d := pg_get_functiondef('public.cd_get_public_shelf_v04(text)'::regprocedure);
  if position('tax_label' in d) = 0 then
    n := replace(d, '''tax_rate_bp'', c.tax_rate_bp,', '''tax_rate_bp'', c.tax_rate_bp, ''tax_label'', public.cd_tax_info(r.id)->>''label'',');
    if n = d then raise exception 'public shelf changed'; end if; execute n;
  end if;
  -- greatest(0, null) is 0 in Postgres, so a save without a tax rate wrote 0. Only write the tax when one was sent.
  foreach f in array array['public.cd_member_update_content_v09(jsonb)', 'public.cd_member_set_config_v04(uuid,jsonb)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('when p_patch->>''tax_rate_bp'' is null' in d) = 0 then
      n := regexp_replace(d, 'tax_rate_bp = coalesce\(\s*least\(3000,\s*greatest\(0,\s*\(p_patch->>''tax_rate_bp''\)::int\)\),\s*tax_rate_bp\)',
        'tax_rate_bp = case when p_patch->>''tax_rate_bp'' is null then tax_rate_bp else least(3000, greatest(0, (p_patch->>''tax_rate_bp'')::int)) end');
      if n = d then raise exception 'save function changed: %', f; end if; execute n;
    end if;
  end loop;
end $do$;

-- Everyone starts automatic: recalculate now.
update public.restaurant_config set tax_auto = true where tax_auto;
