-- The restaurant's own subscription to PlateBy. Separate from order payments: this money comes to PlateBy, not to a restaurant.
-- Nothing is switched off when a restaurant has no plan. Card details live at Stripe only.
create table if not exists public.plans (
  code text primary key, name text not null, cents integer not null check (cents between 100 and 100000),
  trial_days integer not null default 0 check (trial_days between 0 and 365),
  live_ok boolean not null default false);      -- false = practice only, even with a live Stripe key
insert into public.plans (code, name, cents, trial_days) values ('main', 'PlateBy', 6900, 30) on conflict do nothing;
create table if not exists public.restaurant_plans (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade, live boolean not null,
  customer text not null check (customer ~ '^cus_[A-Za-z0-9]+$'),
  subscription text, status text, cents integer, until timestamptz, ending boolean not null default false,
  checked_at timestamptz, created_at timestamptz not null default now(), primary key (restaurant_id, live));
alter table public.plans enable row level security;
alter table public.restaurant_plans enable row level security;
revoke all on public.plans, public.restaurant_plans from public, anon, authenticated;
grant select on public.plans to service_role;
grant select, insert, update, delete on public.restaurant_plans to service_role;
