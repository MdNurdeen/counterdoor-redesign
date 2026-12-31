-- When a page breaks on someone's phone we hear about it. One line per fault, counted. No names, orders or addresses.
create table if not exists public.page_errors (
  day date not null default current_date, app text not null, version text not null, message text not null, place text not null default '',
  device text not null default '', times integer not null default 1, first_at timestamptz not null default now(), last_at timestamptz not null default now(),
  primary key (day, app, version, message, place));
alter table public.page_errors enable row level security;
revoke all on public.page_errors from public, anon, authenticated;

create or replace function public.report_page_error(p jsonb) returns void
language plpgsql security definer set search_path to 'public' as $f$
declare m text; w text; a text := p->>'app';
begin
  if a is null or a not in ('order', 'restaurant') or coalesce(p->>'message', '') = '' then return; end if;
  -- Anything that could be about a person goes: links, emails, long numbers.
  m := left(regexp_replace(regexp_replace(regexp_replace(p->>'message', 'https?://\S+', '(link)', 'g'), '\S+@\S+', '(email)', 'g'), '[0-9]([ -]?[0-9]){5,}', '(number)', 'g'), 300);
  w := left(regexp_replace(coalesce(p->>'place', ''), '[^A-Za-z0-9_./:-]', '', 'g'), 120);
  update page_errors set times = times + 1, last_at = now() where day = current_date and app = a and version = left(coalesce(p->>'version', ''), 20) and message = m and place = w;
  if found then return; end if;
  if (select count(*) from page_errors where day = current_date) >= 200 then return; end if;
  insert into page_errors(app, version, message, place, device) values (a, left(coalesce(p->>'version', ''), 20), m, w, left(coalesce(p->>'device', ''), 40)) on conflict do nothing;
  delete from page_errors where day < current_date - 60;
end $f$;
revoke all on function public.report_page_error(jsonb) from public;
grant execute on function public.report_page_error(jsonb) to anon, authenticated;
