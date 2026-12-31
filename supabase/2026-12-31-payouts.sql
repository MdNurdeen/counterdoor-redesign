-- Restaurants get paid: each one connects its own Stripe account, and card payments go straight to it.
-- No bank details are ever stored here, only Stripe's account id and what Stripe says about it.

create table if not exists public.restaurant_payouts (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  live boolean not null,                       -- false = Stripe test mode
  account text not null unique check (account ~ '^acct_[A-Za-z0-9]+$'),
  submitted boolean not null default false,    -- the owner finished Stripe's form
  charges_ok boolean not null default false,   -- Stripe lets it take cards
  payouts_ok boolean not null default false,   -- Stripe lets it pay out to the bank
  needs integer not null default 0,            -- things Stripe still asks for now
  checked_at timestamptz, created_at timestamptz not null default now(),
  primary key (restaurant_id, live));
create table if not exists public.pay_secrets (name text primary key, value text not null, created_at timestamptz not null default now());
alter table public.restaurant_payouts enable row level security;
alter table public.pay_secrets enable row level security;
revoke all on public.restaurant_payouts, public.pay_secrets from public, anon, authenticated;
grant select, insert, update, delete on public.restaurant_payouts, public.pay_secrets to service_role;

-- Which account a payment sits on. Empty = CounterDoor's own test account (every payment before this).
alter table public.payments add column if not exists stripe_account text;
alter table public.order_extra_payments add column if not exists stripe_account text;

-- Stripe's own description of an account (v1 shape), from the webhook or a check.
create or replace function public.cd_payout_seen(p_account text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare b restaurant_payouts; a restaurant_payouts;
begin
  select * into b from restaurant_payouts where account = p_account for update;
  if b.account is null then return null; end if;
  update restaurant_payouts set submitted = coalesce((p_data->>'details_submitted')::boolean, submitted),
    charges_ok = coalesce((p_data->>'charges_enabled')::boolean, charges_ok),
    payouts_ok = coalesce((p_data->>'payouts_enabled')::boolean, payouts_ok),
    needs = case when jsonb_typeof(p_data#>'{requirements,currently_due}') = 'array' then jsonb_array_length(p_data#>'{requirements,currently_due}') else needs end,
    checked_at = now() where account = p_account returning * into a;
  if (a.charges_ok, a.payouts_ok) is distinct from (b.charges_ok, b.payouts_ok) then
    insert into audit_log(restaurant_id, actor, action, detail) values (a.restaurant_id, 'system', 'payouts_changed',
      jsonb_build_object('cards', a.charges_ok, 'bank', a.payouts_ok, 'live', a.live));
  end if;
  return jsonb_build_object('restaurant_id', a.restaurant_id, 'charges_ok', a.charges_ok, 'newly_on', a.charges_ok and not b.charges_ok);
end $f$;

-- The account a restaurant's card payments go to, or null.
create or replace function public.cd_pay_account(p_restaurant uuid, p_live boolean) returns text
language sql stable security definer set search_path to 'public' as $f$
  select account from restaurant_payouts where restaurant_id = p_restaurant and live = p_live and charges_ok $f$;

-- One word for the restaurant app.
create or replace function public.cd_payout_state(p_restaurant uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $f$
  select coalesce(jsonb_object_agg(case when live then 'live' else 'test' end, case
    when not submitted then 'started'
    when charges_ok and payouts_ok and needs = 0 then 'on'
    when needs > 0 then 'needs'
    when charges_ok then 'bank_waiting'
    else 'checking' end), '{}') from restaurant_payouts where restaurant_id = p_restaurant $f$;

-- Asked by the payouts function with the member's own login, before it talks to Stripe.
create or replace function public.member_payout_authorize(p_slug text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $f$
declare r restaurants;
begin
  if auth.uid() is null then raise exception 'sign-in required'; end if;
  select x.* into r from restaurants x join restaurant_members m on m.restaurant_id = x.id where x.slug = p_slug and m.user_id = auth.uid() and m.role = 'owner';
  if r.id is null then raise exception 'restaurant not available'; end if;
  perform cd_require_pin(r.id, 'owner');
  return jsonb_build_object('id', r.id, 'name', r.name, 'email', (select email from auth.users where id = auth.uid()));
end $f$;

-- The ordering page must open Stripe's card form on the same account. The id is not a secret.
create or replace function public.get_public_shelf(p_slug text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $f$
declare v_shelf jsonb := public.cd_get_public_shelf_v09(p_slug); rid uuid;
begin
  if v_shelf ? 'config' then
    select id into rid from restaurants where slug = p_slug;
    v_shelf := jsonb_set(v_shelf, '{config}', public.cd_strip_private(v_shelf->'config')
      || jsonb_build_object('pay', jsonb_build_object('test', cd_pay_account(rid, false), 'live', cd_pay_account(rid, true))));
  end if;
  return v_shelf;
end $f$;

-- The background worker needs to know which account each payment sits on.
create or replace function public.cd_change_due() returns jsonb
language sql stable security definer set search_path to 'public' as $f$
  select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('do', 'check', 'intent', e.stripe_payment_intent_id, 'account', e.stripe_account,
        'open', coalesce(o.status in ('new','preparing') and (o.order_change#>>'{req,id}')::uuid = e.change_id and o.order_change#>>'{req,state}' = 'paying', false)) x
      from order_extra_payments e join orders o on o.id = e.order_id where e.status = 'pending' and e.created_at < now() - interval '30 seconds'
    union all
    select jsonb_build_object('do', 'refund_extra', 'id', e.id, 'intent', e.stripe_payment_intent_id, 'amount', e.amount_cents, 'account', e.stripe_account)
      from order_extra_payments e join orders o on o.id = e.order_id
     where e.status = 'refund_due' or (e.status = 'succeeded' and o.status in ('cancelled','rejected'))
    union all
    select jsonb_build_object('do', 'refund', 'id', f.id, 'order', o.id, 'amount', f.amount_cents, 'intent', p.stripe_payment_intent_id, 'account', p.stripe_account)
      from refunds f join orders o on o.id = f.order_id
      join lateral (select stripe_payment_intent_id, stripe_account from payments where order_id = o.id and stripe_payment_intent_id is not null
        and status in ('succeeded','partially_refunded') order by created_at limit 1) p on true
     where f.status = 'pending' and f.stripe_refund_id is null and f.created_at < now() - interval '1 minute' and f.created_at > now() - interval '2 days'
    limit 40) q $f$;

revoke all on function public.cd_payout_seen(text, jsonb), public.cd_pay_account(uuid, boolean), public.cd_payout_state(uuid) from public, anon, authenticated;
grant execute on function public.cd_payout_seen(text, jsonb), public.cd_pay_account(uuid, boolean), public.cd_payout_state(uuid) to service_role;
revoke all on function public.member_payout_authorize(text) from public, anon;
grant execute on function public.member_payout_authorize(text) to authenticated;
