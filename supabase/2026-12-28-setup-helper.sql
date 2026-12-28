-- Sign-up helper: who may use the AI, and how often. Every call costs money, so it is counted before it runs.
create table if not exists public.ai_calls (
  id bigint generated always as identity primary key, user_id uuid not null, restaurant_id uuid references public.restaurants(id) on delete cascade,
  kind text not null check (kind in ('find','site','photo')), created_at timestamptz not null default now());
create index if not exists ai_calls_user on public.ai_calls (user_id, created_at);
create index if not exists ai_calls_time on public.ai_calls (created_at);
alter table public.ai_calls enable row level security;
revoke all on public.ai_calls from anon, authenticated;
-- Limits: 10 searches and 40 menu pages a day for each person, 1,500 calls a month for the whole platform.
create or replace function public.member_ai_begin(p_kind text) returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare v_uid uuid := auth.uid(); v_rid uuid; v_role text; n int;
begin
  if v_uid is null then raise exception 'sign-in required'; end if;
  if p_kind is null or p_kind not in ('find','site','photo') then raise exception 'unknown request'; end if;
  select restaurant_id, role into v_rid, v_role from public.restaurant_members where user_id = v_uid
   order by public.cd_role_rank(role) desc, created_at asc limit 1;
  if v_rid is null and p_kind <> 'find' then raise exception 'Save your restaurant name first.'; end if;
  if v_rid is not null then
    if v_role <> 'owner' then raise exception 'those settings need owner access'; end if;
    perform public.cd_require_pin(v_rid, 'owner');
  end if;
  perform pg_advisory_xact_lock(hashtext('ai_calls'));
  select count(*) into n from public.ai_calls where user_id = v_uid and created_at > now() - interval '1 day' and (kind = 'find') = (p_kind = 'find');
  if n >= (case when p_kind = 'find' then 10 else 40 end) then raise exception 'You reached the limit for today. Try again tomorrow, or type it in.'; end if;
  select count(*) into n from public.ai_calls where created_at > now() - interval '30 days';
  if n >= 1500 then raise exception 'The helper is resting right now. You can type it in for now.'; end if;
  insert into public.ai_calls (user_id, restaurant_id, kind) values (v_uid, v_rid, p_kind);
  return jsonb_build_object('ok', true);
end $f$;
revoke all on function public.member_ai_begin(text) from public, anon;
grant execute on function public.member_ai_begin(text) to authenticated;
