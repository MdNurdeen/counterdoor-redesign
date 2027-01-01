-- Launch list, part 1: bank before opening, tax number, card disputes, phone notifications, outage watch, blocked numbers, sales file, admin panel.
create table if not exists public.platform_settings (id int primary key default 1 check (id = 1), real_payments boolean not null default false, rules_hash text, rules_changed_at timestamptz,
  sign_ups boolean not null default true, approve_first boolean not null default false, notice text);
insert into public.platform_settings (id) values (1) on conflict do nothing;
alter table public.restaurants add column if not exists approved_at timestamptz;
alter table public.restaurants add column if not exists asked_open_at timestamptz;
alter table public.restaurants add column if not exists stopped_why text;
create table if not exists public.admin_log (id uuid primary key default gen_random_uuid(), user_id uuid, action text not null, detail jsonb not null default '{}', at timestamptz not null default now());
alter table public.admin_log enable row level security;
revoke all on public.admin_log from public, anon, authenticated;
create table if not exists public.platform_admins (user_id uuid primary key, added_at timestamptz not null default now());
create table if not exists public.admin_devices (id uuid primary key default gen_random_uuid(), user_id uuid not null, endpoint text not null unique, p256dh text not null, auth text not null, created_at timestamptz not null default now(), last_ok_at timestamptz);
create table if not exists public.customer_devices (id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders(id) on delete cascade, endpoint text not null, p256dh text not null, auth text not null, created_at timestamptz not null default now(), last_ok_at timestamptz, unique (order_id, endpoint));
create table if not exists public.push_notes (id uuid primary key default gen_random_uuid(), audience text not null check (audience in ('admin','restaurant','customer')), restaurant_id uuid, order_id uuid references public.orders(id) on delete cascade,
  title text not null, body text not null, tag text not null, at timestamptz not null default now(), sent_at timestamptz);
create unique index if not exists push_notes_once on public.push_notes (order_id, tag) where audience = 'customer';
create index if not exists push_notes_waiting on public.push_notes (at) where sent_at is null;
create table if not exists public.blocked_numbers (restaurant_id uuid not null references public.restaurants(id) on delete cascade, phone_hash text not null, at timestamptz not null default now(), by_user uuid, primary key (restaurant_id, phone_hash));
create table if not exists public.platform_watch (name text primary key, url text not null, body jsonb, want text not null, req bigint, asked_at timestamptz, ok boolean, fails int not null default 0, told boolean not null default false, since timestamptz, checked_at timestamptz, note text, pos int not null default 0);
create table if not exists public.platform_outages (id uuid primary key default gen_random_uuid(), name text not null, started_at timestamptz not null, ended_at timestamptz, note text);
alter table public.platform_settings enable row level security; alter table public.platform_admins enable row level security; alter table public.admin_devices enable row level security;
alter table public.customer_devices enable row level security; alter table public.push_notes enable row level security; alter table public.blocked_numbers enable row level security;
alter table public.platform_watch enable row level security; alter table public.platform_outages enable row level security;
revoke all on public.platform_settings, public.platform_admins, public.admin_devices, public.customer_devices, public.push_notes, public.blocked_numbers, public.platform_watch, public.platform_outages from public, anon, authenticated;
grant select, insert, update, delete on public.admin_devices, public.customer_devices to service_role;
alter table public.order_sources add column if not exists restaurant_id uuid;

insert into public.platform_watch (name, url, body, want, pos) values
 ('Website', 'https://plateby.com/robots.txt', null, '%itemap%', 1), ('plateby.ca', 'https://plateby.ca/robots.txt', null, '%itemap%', 2),
 ('Ordering page', 'https://order.plateby.com/manifest.webmanifest', null, '%name%', 3), ('Restaurant app', 'https://order.plateby.com/restaurant/manifest.webmanifest', null, '%PlateBy%', 4),
 ('Driver app', 'https://mdnurdeen.github.io/delivery-apps/driver/manifest.json', null, '%name%', 5),
 ('Order alerts', 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/order-alert', '{"action":"key"}', '%"ok":true%', 6)
on conflict (name) do nothing;

create or replace function public.cd_note_admin(p_title text, p_body text, p_tag text) returns void language sql security definer set search_path to 'public' as $f$
  insert into push_notes (audience, title, body, tag) select 'admin', left(p_title, 80), left(p_body, 160), p_tag where not exists (select 1 from push_notes where audience = 'admin' and tag = p_tag and at > now() - interval '6 hours') $f$;

-- Every 5 minutes: read the last answers, then ask again. Two bad answers in a row count as down.
create or replace function public.cd_watch() returns void language plpgsql security definer set search_path to 'public' as $f$
declare w platform_watch; r record; good boolean; why text; h text;
begin
  for w in select * from platform_watch order by pos loop
    if w.req is not null then
      select status_code, content, timed_out, error_msg into r from net._http_response where id = w.req;
      good := found and coalesce(r.status_code, 0) = 200 and coalesce(r.content, '') like w.want;
      why := case when good then null when not found then 'No answer' when r.status_code is null then coalesce(left(r.error_msg, 100), 'No answer in time') else 'Answered with ' || r.status_code end;
      if good and w.told then
        update platform_outages set ended_at = now() where name = w.name and ended_at is null;
        insert into push_notes (audience, title, body, tag) values ('admin', w.name || ' is back', 'It works again.', 'watch-' || w.name);
      elsif not good and w.fails >= 1 and not w.told then
        insert into platform_outages (name, started_at, note) values (w.name, coalesce(w.asked_at, now()), why);
        insert into push_notes (audience, title, body, tag) values ('admin', w.name || ' is down', why || '. Open the admin panel to see more.', 'watch-' || w.name);
      end if;
      update platform_watch set ok = good, note = why, checked_at = now(), since = case when ok is distinct from good then now() else since end,
        told = case when good then false else told or fails >= 1 end, fails = case when good then 0 else fails + 1 end where name = w.name;
    end if;
    update platform_watch set asked_at = now(), req = case when w.body is null then net.http_get(url := w.url, timeout_milliseconds := 20000)
      else net.http_post(url := w.url, headers := '{"content-type":"application/json"}'::jsonb, body := w.body, timeout_milliseconds := 20000) end where name = w.name;
  end loop;
  if (select count(*) from audit_log where action = 'pin_verify_failed' and detail->>'cooldown' = 'true' and created_at > now() - interval '1 hour') >= 5 then
    perform cd_note_admin('Someone may be guessing PINs', 'Five or more PIN locks in the last hour. Open the admin panel.', 'pins'); end if;
  -- A fingerprint of every server rule, so a change nobody made can be seen.
  if extract(minute from now()) < 5 then
    select md5(string_agg(x, '|' order by x)) into h from (
      select p.oid::regprocedure::text || md5(p.prosrc) || coalesce(array_to_string(p.proacl, ','), '') || p.prosecdef x from pg_proc p where p.pronamespace = 'public'::regnamespace
      union all select tablename || policyname || coalesce(qual, '') || coalesce(with_check, '') || roles::text || cmd from pg_policies where schemaname in ('public', 'storage')
      union all select relname || coalesce(array_to_string(relacl, ','), '') || relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')) z;
    update platform_settings set rules_hash = h, rules_changed_at = now() where id = 1 and rules_hash is distinct from h;
  end if;
end $f$;

create or replace function public.cd_admin_added() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin perform cd_note_admin('New PlateBy admin', 'An account was given admin rights. If this was not you, open the admin panel now.', 'admin-' || new.user_id); return null; end $f$;
create or replace trigger platform_admins_added after insert on public.platform_admins for each row execute function public.cd_admin_added();

create or replace function public.cd_dispute_told() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare n text;
begin
  select order_number into n from orders where id = new.order_id;
  insert into push_notes (audience, restaurant_id, title, body, tag) values ('restaurant', new.restaurant_id, 'A card payment is disputed', 'Order ' || coalesce(n, '') || '. Open Money to see what to do.', 'dispute-' || new.id);
  insert into push_notes (audience, title, body, tag) values ('admin', 'A card payment is disputed', 'Order ' || coalesce(n, '') || '.', 'dispute-' || new.id);
  return null;
end $f$;
create or replace trigger disputes_told after insert on public.disputes for each row execute function public.cd_dispute_told();

create or replace function public.cd_bank_told() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  insert into audit_log (restaurant_id, actor, action, detail) values (new.restaurant_id, 'system', case when tg_op = 'INSERT' then 'bank_connected' else 'bank_changed' end, jsonb_build_object('live', new.live));
  if tg_op = 'UPDATE' then
    insert into push_notes (audience, restaurant_id, title, body, tag) values ('restaurant', new.restaurant_id, 'Your bank account was changed', 'If this was not you, call PlateBy.', 'bank');
    perform cd_note_admin('A restaurant changed its bank account', 'Open the admin panel to see which one.', 'bank-' || new.restaurant_id);
  end if;
  return null;
end $f$;
create or replace trigger restaurant_payouts_added after insert on public.restaurant_payouts for each row execute function public.cd_bank_told();
create or replace trigger restaurant_payouts_changed after update of account on public.restaurant_payouts for each row when (old.account is distinct from new.account) execute function public.cd_bank_told();

create or replace function public.cd_push_ok(p jsonb) returns boolean language sql immutable set search_path to 'public' as $f$
  select coalesce(p->>'endpoint', '') ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' and length(p->>'endpoint') <= 1000
    and coalesce(p->>'p256dh', '') ~ '^[A-Za-z0-9_-]{80,100}$' and coalesce(p->>'auth', '') ~ '^[A-Za-z0-9_-]{20,30}$' $f$;

create or replace function public.customer_push_save(p_token text, p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare o orders := cd_order_by_token(p_token);
begin
  if not coalesce(cd_push_ok(p), false) then raise exception 'This device cannot get notifications.'; end if;
  if o.status in ('delivered','handed_over','cancelled','rejected','expired') then raise exception 'This order is finished.'; end if;
  if (select count(*) from customer_devices where order_id = o.id) >= 5 then return jsonb_build_object('ok', true); end if;
  insert into customer_devices (order_id, endpoint, p256dh, auth) values (o.id, p->>'endpoint', p->>'p256dh', p->>'auth') on conflict (order_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
  return jsonb_build_object('ok', true);
end $f$;

create or replace function public.cd_customer_note() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare r restaurants; b text; t text := new.status;
begin
  if not exists (select 1 from customer_devices where order_id = new.id) then return null; end if;
  select * into r from restaurants where id = new.restaurant_id;
  b := case when t = 'preparing' then 'Your order is accepted.' || case when new.promised_ready_at is not null then ' The food is ready about ' || to_char(new.promised_ready_at at time zone r.timezone, 'FMHH12:MI') || lower(to_char(new.promised_ready_at at time zone r.timezone, ' AM')) || '.' else '' end
    when t = 'ready' and new.fulfilment = 'pickup' then 'Your order is ready. Come and get it.'
    when t in ('picked_up', 'delivering') then 'Your order is on its way.'
    when t in ('rejected', 'cancelled') then 'Your order was cancelled. What you paid goes back to your card.' end;
  if b is null then return null; end if;
  insert into push_notes (audience, restaurant_id, order_id, title, body, tag) values ('customer', new.restaurant_id, new.id, r.name, b, case when t = 'picked_up' then 'delivering' else t end) on conflict do nothing;
  return null;
end $f$;
create or replace trigger orders_customer_note after update of status on public.orders for each row when (old.status is distinct from new.status) execute function public.cd_customer_note();

-- What waits to be sent, with the devices it goes to. Older than an hour is not sent any more.
create or replace function public.cd_note_claim() returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare out jsonb;
begin
  with c as (update push_notes set sent_at = now() where id in (select id from push_notes where sent_at is null order by at limit 50 for update skip locked) returning *)
  select coalesce(jsonb_agg(jsonb_build_object('audience', c.audience, 'title', c.title, 'body', c.body, 'tag', c.tag, 'devices', case c.audience
      when 'admin' then (select jsonb_agg(to_jsonb(d) - 'user_id') from admin_devices d join platform_admins a on a.user_id = d.user_id)
      when 'restaurant' then (select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)) from push_devices d where d.restaurant_id = c.restaurant_id)
      else (select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)) from customer_devices d where d.order_id = c.order_id) end)), '[]')
    into out from c where c.at > now() - interval '1 hour';
  return out;
end $f$;
create or replace function public.cd_alert_send() returns void language plpgsql security definer set search_path to 'public' as $f$
begin
  if exists (select 1 from push_notes where sent_at is null) or exists (select 1 from public.cd_alert_orders()) then
    perform net.http_post(url := 'https://rdvoqnplljmwikmqquuw.supabase.co/functions/v1/order-alert', headers := '{"content-type":"application/json"}'::jsonb, body := '{"action":"send"}'::jsonb, timeout_milliseconds := 15000);
  end if;
end $f$;

-- A restaurant can refuse online orders from a phone number. Only a fingerprint of the number is kept.
create or replace function public.cd_block_hash(p_restaurant uuid, p_phone text) returns text language sql immutable set search_path to 'public' as $f$
  select encode(sha256(convert_to(p_restaurant::text || coalesce(cd_normalize_phone(p_phone), p_phone), 'utf8')), 'hex') $f$;
-- 20 orders an hour from one connection at one restaurant, 60 over all of them: an office or a campus shares one connection.
create or replace function public.cd_order_source_check(p_restaurant uuid) returns void language plpgsql security definer set search_path to 'public' as $f$
declare h json := nullif(current_setting('request.headers', true), '')::json; ip text;
begin
  ip := coalesce(nullif(trim(h->>'cf-connecting-ip'), ''), nullif(trim(split_part(h->>'x-forwarded-for', ',', 1)), ''));
  if ip is null then return; end if;
  ip := encode(sha256(convert_to('counterdoor' || ip, 'utf8')), 'hex');
  if (select count(*) filter (where restaurant_id = p_restaurant) >= 20 or count(*) >= 60 from order_sources where ip_hash = ip and at > now() - interval '1 hour') then
    raise exception 'too many orders — please call the restaurant'; end if;
  insert into order_sources(ip_hash, restaurant_id) values (ip, p_restaurant);
end $f$;

create or replace function public.member_disputes() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare rid uuid := cd_pick();
begin
  if not coalesce(is_owner(rid), false) then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('order', o.order_number, 'uuid', o.id, 'amount_cents', d.amount_cents, 'reason', d.reason, 'deadline', d.evidence_deadline, 'status', d.status, 'at', d.created_at) order by d.created_at desc), '[]')
    from (select * from disputes where restaurant_id = rid order by created_at desc limit 50) d left join orders o on o.id = d.order_id);
end $f$;

create or replace function public.member_sales(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare rid uuid := cd_pick(); tz text;
begin
  if not coalesce(is_manager_or_owner(rid), false) then raise exception 'Money needs manager or owner access.'; end if;
  perform cd_require_pin(rid, 'manager');
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Pick a first and a last day.'; end if;
  if p_to - p_from > 370 then raise exception 'Pick one year or less.'; end if;
  select timezone into tz from restaurants where id = rid;
  return (select coalesce(jsonb_agg(jsonb_build_array(to_char(o.placed_at at time zone tz, 'YYYY-MM-DD'), to_char(o.placed_at at time zone tz, 'HH24:MI'), o.order_number, o.fulfilment,
      o.food_cents - coalesce(o.discount_cents, 0) + coalesce((o.order_change->>'extra_food')::int, 0), o.tax_cents + coalesce((o.order_change->>'extra')::int, 0) - coalesce((o.order_change->>'extra_food')::int, 0),
      o.delivery_fee_cents, o.tip_cents, o.total_cents + coalesce((o.order_change->>'extra')::int, 0), coalesce((select sum(amount_cents) from refunds f where f.order_id = o.id and f.status <> 'failed'), 0), o.status) order by o.placed_at), '[]')
    from orders o where o.restaurant_id = rid and o.placed_at >= (p_from::timestamp at time zone tz) and o.placed_at < ((p_to + 1)::timestamp at time zone tz)
      and (o.status in ('delivered', 'handed_over') or exists (select 1 from refunds f where f.order_id = o.id and f.status <> 'failed')));
end $f$;

-- The admin panel: only accounts in platform_admins, and only with a code from the phone in the last 12 hours.
create or replace function public.admin_state() returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object('admin', exists (select 1 from platform_admins where user_id = auth.uid()), 'second_step', coalesce((select max((a->>'timestamp')::bigint) > extract(epoch from now()) - 43200
    from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr') = 'array' then auth.jwt()->'amr' else '[]' end) a where a->>'method' = 'totp'), false) and auth.jwt()->>'aal' = 'aal2') $f$;
create or replace function public.cd_need_admin() returns void language plpgsql stable security definer set search_path to 'public' as $f$
declare s jsonb := admin_state();
begin
  if not (s->>'admin')::boolean then raise exception 'This account is not a PlateBy admin.'; end if;
  if not coalesce((s->>'second_step')::boolean, false) then raise exception 'Type the code from your phone again.'; end if;
end $f$;
create or replace function public.admin_push_save(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
begin
  perform cd_need_admin();
  if not coalesce(cd_push_ok(p), false) then raise exception 'This device cannot get alerts.'; end if;
  insert into admin_devices (user_id, endpoint, p256dh, auth) values (auth.uid(), p->>'endpoint', p->>'p256dh', p->>'auth') on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  insert into push_notes (audience, title, body, tag) values ('admin', 'Alerts are on', 'You hear from PlateBy here only when something is urgent.', 'admin-test');
  return jsonb_build_object('ok', true);
end $f$;
create or replace function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
  perform cd_need_admin();
  return jsonb_build_object('now', now(), 'settings', (select jsonb_build_object('real_payments', real_payments, 'sign_ups', sign_ups, 'approve_first', approve_first, 'notice', notice, 'rules_changed_at', rules_changed_at) from platform_settings),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', g.d, 'orders', (select count(*) from orders o where o.placed_at >= g.d and o.placed_at < g.d + interval '1 day' and o.status not in ('awaiting_payment', 'expired')), 'cents', (select coalesce(sum(total_cents), 0) from orders o where o.placed_at >= g.d and o.placed_at < g.d + interval '1 day' and o.status not in ('awaiting_payment', 'expired', 'cancelled', 'rejected'))) order by g.d), '[]')
      from (select (date_trunc('day', now() at time zone 'America/Halifax') - make_interval(days => x)) at time zone 'America/Halifax' d from generate_series(0, 29) x) g),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('action', action, 'detail', detail, 'at', at) order by at desc), '[]') from (select * from admin_log order by at desc limit 20) l),
    'watch', (select jsonb_agg(jsonb_build_object('name', name, 'ok', ok, 'since', since, 'checked', checked_at, 'note', note) order by pos) from platform_watch),
    'outages', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'from', started_at, 'to', ended_at, 'note', note) order by started_at desc), '[]') from (select * from platform_outages order by started_at desc limit 10) x),
    'restaurants', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'slug', r.slug, 'id', r.id, 'status', r.status, 'asked', r.asked_open_at, 'approved', r.approved_at, 'why', r.stopped_why, 'created', r.created_at, 'owner', (select u.email from restaurant_members m join auth.users u on u.id = m.user_id where m.restaurant_id = r.id and m.role = 'owner' order by m.created_at limit 1),
      'bank', cd_payout_state(r.id), 'plan', (select status from restaurant_plans p where p.restaurant_id = r.id order by live desc limit 1), 'orders7', (select count(*) from orders o where o.restaurant_id = r.id and o.placed_at > now() - interval '7 days' and o.status not in ('awaiting_payment', 'expired')),
      'last', (select max(placed_at) from orders o where o.restaurant_id = r.id)) order by r.created_at desc), '[]') from restaurants r where r.slug not like 'closed-%'),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('email', u.email, 'at', u.created_at, 'confirmed', u.email_confirmed_at is not null, 'restaurant', (select r.name from restaurant_members m join restaurants r on r.id = m.restaurant_id where m.user_id = u.id limit 1)) order by u.created_at desc), '[]') from (select * from auth.users where created_at > now() - interval '30 days' order by created_at desc limit 50) u),
    'admins', (select coalesce(jsonb_agg(jsonb_build_object('email', u.email, 'at', a.added_at)), '[]') from platform_admins a join auth.users u on u.id = a.user_id),
    'pins', (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('name', r.name, 'wrong', count(*), 'locks', count(*) filter (where l.detail->>'cooldown' = 'true'), 'last', max(l.created_at)) x from audit_log l join restaurants r on r.id = l.restaurant_id where l.action = 'pin_verify_failed' and l.created_at > now() - interval '24 hours' group by r.id, r.name) z),
    'bank_changes', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'what', l.action, 'at', l.created_at) order by l.created_at desc), '[]') from audit_log l join restaurants r on r.id = l.restaurant_id where l.action in ('bank_connected', 'bank_changed') and l.created_at > now() - interval '30 days'),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'order', o.order_number, 'cents', f.amount_cents, 'at', f.created_at, 'by', f.issued_by_name, 'status', f.status) order by f.created_at desc), '[]') from refunds f join restaurants r on r.id = f.restaurant_id join orders o on o.id = f.order_id where f.created_at > now() - interval '7 days' and (f.amount_cents >= 5000 or f.status = 'failed')),
    'disputes', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'order', o.order_number, 'cents', d.amount_cents, 'deadline', d.evidence_deadline, 'status', d.status, 'at', d.created_at) order by d.created_at desc), '[]') from disputes d join restaurants r on r.id = d.restaurant_id left join orders o on o.id = d.order_id where d.created_at > now() - interval '120 days'),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('app', app, 'message', message, 'place', place, 'version', version, 'times', times, 'last', last_at) order by last_at desc), '[]') from (select * from page_errors where day > current_date - 7 order by last_at desc limit 20) e),
    'missed', (select count(*) from audit_log where action = 'order_not_accepted' and created_at > now() - interval '7 days'), 'devices', (select count(*) from admin_devices where user_id = auth.uid()));
end $f$;

create or replace function public.admin_restaurant(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
  perform cd_need_admin();
  return (select jsonb_build_object('id', r.id, 'name', r.name, 'slug', r.slug, 'status', r.status, 'why', r.stopped_why, 'address', r.address, 'phone', r.phone, 'timezone', r.timezone, 'created', r.created_at, 'asked', r.asked_open_at, 'approved', r.approved_at,
    'owner', (select u.email from restaurant_members m join auth.users u on u.id = m.user_id where m.restaurant_id = r.id and m.role = 'owner' order by m.created_at limit 1),
    'pickup', c.pickup_enabled, 'delivery', c.delivery_enabled, 'tax', c.tax_rate_bp, 'gst', coalesce(nullif(c.shelf->>'gst_hst', ''), case when c.shelf->>'no_gst' = 'true' then 'Not registered' end), 'bank', cd_payout_state(r.id),
    'plan', (select jsonb_build_object('status', status, 'until', until, 'ending', ending, 'cents', cents) from restaurant_plans p where p.restaurant_id = r.id order by live desc limit 1),
    'dishes', (select count(*) from menu_items i where i.restaurant_id = r.id and archived_at is null), 'photos', (select count(*) from menu_items i where i.restaurant_id = r.id and archived_at is null and coalesce(photo_url, '') <> ''),
    'rating', (select round(avg(rating), 1) from orders o where o.restaurant_id = r.id and rating is not null),
    'money', (select jsonb_build_object('orders', count(*), 'cents', coalesce(sum(total_cents), 0)) from orders o where o.restaurant_id = r.id and o.placed_at > now() - interval '30 days' and o.status in ('delivered', 'handed_over')),
    'missed', (select count(*) from audit_log l where l.restaurant_id = r.id and action = 'order_not_accepted' and created_at > now() - interval '30 days'),
    'pins', (select count(*) from audit_log l where l.restaurant_id = r.id and action = 'pin_verify_failed' and created_at > now() - interval '24 hours'),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('n', o.order_number, 'at', o.placed_at, 'status', o.status, 'cents', o.total_cents, 'how', o.fulfilment) order by o.placed_at desc), '[]') from (select * from orders where restaurant_id = r.id and status not in ('awaiting_payment', 'expired') order by placed_at desc limit 20) o))
    from restaurants r left join restaurant_config c on c.restaurant_id = r.id where r.id = p_id);
end $f$;
-- Orders over all restaurants. No customer names, phones or addresses: the admin does not need them.
create or replace function public.admin_orders(p_find text default '', p_show text default 'open') returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
  perform cd_need_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('n', o.order_number, 'name', r.name, 'rid', r.id, 'at', o.placed_at, 'status', o.status, 'cents', o.total_cents, 'how', o.fulfilment, 'accepted', o.accepted_at, 'ready', o.promised_ready_at,
      'refund', (select coalesce(sum(amount_cents), 0) from refunds f where f.order_id = o.id and f.status <> 'failed'), 'driver', (select d.status || coalesce(', ' || d.company_name, '') from delivery_assignments d where d.order_id = o.id limit 1),
      'steps', (select coalesce(jsonb_agg(jsonb_build_object('e', e.event, 'at', e.created_at, 'by', e.actor) order by e.created_at), '[]') from order_events e where e.order_id = o.id)) order by o.placed_at desc), '[]')
    from (select o.* from orders o join restaurants r on r.id = o.restaurant_id where (case p_show when 'open' then o.status in ('new', 'preparing', 'ready', 'picked_up', 'delivering') when 'bad' then o.status in ('cancelled', 'rejected') else o.status not in ('awaiting_payment', 'expired') end)
        and (coalesce(p_find, '') = '' or o.order_number ilike '%' || p_find || '%' or r.name ilike '%' || p_find || '%') order by o.placed_at desc limit 60) o join restaurants r on r.id = o.restaurant_id);
end $f$;
-- What the admin can change. Every change is written down.
create or replace function public.admin_set(p_what text, p_value jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare rid uuid; r restaurants; v text;
begin
  perform cd_need_admin();
  if p_what = 'sign_ups' then update platform_settings set sign_ups = (p_value->>'on')::boolean;
  elsif p_what = 'approve_first' then update platform_settings set approve_first = (p_value->>'on')::boolean;
  elsif p_what = 'notice' then update platform_settings set notice = nullif(left(cd_clean(p_value->>'text', 200), 200), '');
  elsif p_what in ('stop', 'start', 'approve', 'unlock_pins') then
    rid := (p_value->>'id')::uuid; select * into r from restaurants where id = rid for update;
    if r.id is null then raise exception 'That restaurant was not found.'; end if;
    v := cd_clean(p_value->>'why', 200);
    if p_what = 'stop' then
      if r.status <> 'live' then raise exception 'This page is not open.'; end if;
      if coalesce(v, '') = '' then raise exception 'Write a reason. The owner sees it.'; end if;
      update restaurants set status = 'locked_out', stopped_why = v where id = rid;
      insert into push_notes (audience, restaurant_id, title, body, tag) values ('restaurant', rid, 'Your ordering page is stopped', 'Open the app to see why.', 'stopped');
    elsif p_what = 'start' then
      if r.status <> 'locked_out' then raise exception 'This page was not stopped by PlateBy.'; end if;
      update restaurants set status = 'live', stopped_why = null where id = rid;
      insert into push_notes (audience, restaurant_id, title, body, tag) values ('restaurant', rid, 'Your ordering page is open again', 'Customers can order now.', 'stopped');
    elsif p_what = 'approve' then
      update restaurants set approved_at = now() where id = rid;
      insert into push_notes (audience, restaurant_id, title, body, tag) values ('restaurant', rid, 'PlateBy approved your page', 'Open the app and tap Open for customers.', 'approved');
    else update access_codes set cooldown_until = null where restaurant_id = rid; end if;
    p_value := p_value || jsonb_build_object('name', r.name);
    insert into audit_log (restaurant_id, actor, action, detail) values (rid, 'plateby', 'admin_' || p_what, jsonb_build_object('why', v));
  else raise exception 'That cannot be changed here.'; end if;
  insert into admin_log (user_id, action, detail) values (auth.uid(), p_what, p_value);
  return jsonb_build_object('ok', true);
end $f$;
-- What the restaurant app shows from PlateBy: a notice for everyone, and the reason when this page was stopped.
create or replace function public.member_notice() returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object('notice', (select notice from platform_settings), 'why', (select stopped_why from restaurants where id = cd_pick() and status = 'locked_out'), 'asked', (select asked_open_at is not null and approved_at is null and status = 'setup' from restaurants where id = cd_pick())) where auth.uid() is not null $f$;

do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.place_order(jsonb)'::regprocedure);
  n := replace(d, 'if v_source = ''web'' then perform public.cd_order_source_check(); end if;', 'if v_source = ''web'' then
    if exists (select 1 from public.blocked_numbers where restaurant_id = r.id and phone_hash = public.cd_block_hash(r.id, v_phone)) then raise exception ''This restaurant does not take online orders from this number. Please call them.''; end if;
    if (select real_payments from public.platform_settings) and public.cd_pay_account(r.id, true) is null then raise exception ''This restaurant cannot take card payments yet. Please call them.''; end if;
    perform public.cd_order_source_check(r.id); end if;');
  if n = d then raise exception 'place'; end if; execute n;
  d := pg_get_functiondef('public.member_open_page()'::regprocedure);
  n := replace(d, '  if array_length(miss, 1) > 0 then', '  if coalesce(c.shelf->>''gst_hst'', '''') = '''' and coalesce(c.shelf->>''no_gst'', '''') <> ''true'' then miss := miss || ''your GST/HST number, or tell us you are not registered (Restaurant details)''::text; end if;
  if (select real_payments from public.platform_settings) and public.cd_pay_account(r.id, true) is null then miss := miss || ''your bank account (Payments and bank)''::text; end if;
  if array_length(miss, 1) > 0 then');
  if n = d then raise exception 'open'; end if; d := n;
  n := replace(d, '  update public.restaurants set status = ''live'' where id = r.id;', '  if r.approved_at is null and (select approve_first from public.platform_settings) then
    update public.restaurants set asked_open_at = coalesce(asked_open_at, now()) where id = r.id;
    perform public.cd_note_admin(r.name || '' wants to open'', ''Open the admin panel to look and approve.'', ''open-'' || r.id);
    return jsonb_build_object(''ok'', true, ''status'', ''asked''); end if;
  update public.restaurants set status = ''live'' where id = r.id;');
  if n = d then raise exception 'open2'; end if; execute n;
  d := pg_get_functiondef('public.create_own_restaurant(text,text)'::regprocedure);
  n := replace(d, '  select email into v_email from auth.users where id = v_uid;', '  if not (select sign_ups from public.platform_settings) then raise exception ''PlateBy is not taking new restaurants right now. Please try again later.''; end if;
  select email into v_email from auth.users where id = v_uid;');
  if n = d then raise exception 'create'; end if; execute n;
end $do$;

revoke all on function public.cd_note_admin(text,text,text), public.cd_watch(), public.cd_admin_added(), public.cd_dispute_told(), public.cd_bank_told(), public.cd_push_ok(jsonb), public.cd_customer_note(), public.cd_note_claim(), public.cd_alert_send(), public.cd_block_hash(uuid,text), public.cd_order_source_check(uuid), public.cd_need_admin() from public, anon, authenticated;
grant execute on function public.cd_note_claim() to service_role;
revoke all on function public.member_disputes(), public.member_sales(date,date), public.admin_state(), public.admin_push_save(jsonb), public.admin_overview(), public.admin_restaurant(uuid), public.admin_orders(text,text), public.admin_set(text,jsonb), public.member_notice() from public, anon;
grant execute on function public.member_disputes(), public.member_sales(date,date), public.admin_state(), public.admin_push_save(jsonb), public.admin_overview(), public.admin_restaurant(uuid), public.admin_orders(text,text), public.admin_set(text,jsonb), public.member_notice() to authenticated;
revoke all on function public.customer_push_save(text,jsonb) from public; grant execute on function public.customer_push_save(text,jsonb) to anon, authenticated;
select cron.schedule('cd-watch', '*/5 * * * *', 'select public.cd_watch()');

-- Later on Jan 1: admin_state with need_code, admin_numbers, admin_activity, admin_ready, admin_tell, member_notice with a note for one restaurant, member_delivery_owed: migration admin_panel_numbers.
