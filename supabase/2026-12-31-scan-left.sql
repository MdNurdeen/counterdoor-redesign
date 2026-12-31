-- CounterDoor: what menu scans could not fit, kept so we know what to build next.
-- The answers of scans are deleted after a day. This keeps only the short list of what was left out. Nobody reads it through the API.
create table if not exists public.scan_left (
  id bigint generated always as identity primary key,
  restaurant_id uuid references public.restaurants(id) on delete cascade,
  name text not null, section text, printed text, why text,
  created_at timestamptz not null default now()
);
create index if not exists scan_left_restaurant on public.scan_left (restaurant_id);
alter table public.scan_left enable row level security;
revoke all on public.scan_left from public, anon, authenticated;

create or replace function public.member_ai_job_finish(p_id uuid, p_result jsonb)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_rid uuid; v_left jsonb := p_result->'data'->'left';
begin
  if auth.uid() is null or length(coalesce(p_result, 'null')::text) > 2000000 then raise exception 'unknown request'; end if;
  update public.ai_jobs set result = p_result, done_at = now() where id = p_id and user_id = auth.uid() and done_at is null;
  if not found or jsonb_typeof(v_left) is distinct from 'array' then return; end if;
  select restaurant_id into v_rid from public.restaurant_members where user_id = auth.uid()
   order by public.cd_role_rank(role) desc, created_at asc limit 1;
  if v_rid is null then return; end if;
  /* The same thing read again by a second scan is kept once. */
  insert into public.scan_left (restaurant_id, name, section, printed, why)
  select distinct v_rid, left(x->>'name', 120), left(x->>'section', 60), left(x->>'printed', 240), left(x->>'why', 200)
    from (select value x from jsonb_array_elements(v_left) limit 60) q
   where jsonb_typeof(x) = 'object' and coalesce(x->>'name', '') <> ''
     and not exists (select 1 from public.scan_left s where s.restaurant_id = v_rid and s.name = left(x->>'name', 120) and coalesce(s.printed, '') = coalesce(left(x->>'printed', 240), ''));
end $function$;
