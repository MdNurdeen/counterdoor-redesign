-- Staff PINs are 4 digits, manager and owner stay at 6. Staff PINs made before keep working until they are changed.
alter table public.access_codes add column if not exists pin_len int not null default 6;

create or replace function public.cd_pin_is_trivial(p_pin text) returns boolean
language sql immutable set search_path to 'public', 'extensions' as $f$
  select p_pin is null or p_pin !~ '^([0-9]{4}|[0-9]{6})$'
      or p_pin ~ '^([0-9])\1+$' or p_pin ~ '^([0-9]{2})\1+$' or p_pin ~ '^([0-9]{3})\1$'
      or position(p_pin in '0123456789') > 0 or position(p_pin in '9876543210') > 0 $f$;

do $m$
declare d text;
begin
  d := pg_get_functiondef('public.cd_member_set_pin_v06(text,text)'::regprocedure);
  if position($q$p_pin !~ '^[0-9]{6}$' then$q$ in d) = 0 or position($q$raise exception 'PIN must be exactly 6 digits';$q$ in d) = 0 then raise exception 'set pin: not the text we expected'; end if;
  d := replace(d, $q$p_pin !~ '^[0-9]{6}$' then$q$, $q$p_pin !~ (case when p_role = 'staff' then '^([0-9]{4}|[0-9]{6})$' else '^[0-9]{6}$' end) then$q$);
  d := replace(d, $q$raise exception 'PIN must be exactly 6 digits';$q$, $q$raise exception 'PIN must be exactly % digits', case when p_role = 'staff' then 4 else 6 end;$q$);
  execute d;
  d := pg_get_functiondef('public.member_set_pin(text,text)'::regprocedure);
  if position('  delete from public.pin_sessions' in d) = 0 then raise exception 'member set pin: not the text we expected'; end if;
  d := replace(d, '  delete from public.pin_sessions', $q$  update public.access_codes set pin_len = length(p_pin)
   where restaurant_id = ctx.restaurant_id and role = p_role and (p_role <> 'manager' or manager_name is null);
  delete from public.pin_sessions$q$);
  execute d;
  d := pg_get_functiondef('public.member_verify_pin(text,text)'::regprocedure);
  if position($q$p_pin !~ '^[0-9]{6}$' then$q$ in d) = 0 then raise exception 'verify: not the text we expected'; end if;
  d := replace(d, $q$p_pin !~ '^[0-9]{6}$' then$q$, $q$p_pin !~ '^[0-9]+$' or length(p_pin) <> code.pin_len then$q$);
  execute d;
  d := pg_get_functiondef('public.member_pin_status()'::regprocedure);
  if position($q$    'code_version', v_ver,$q$ in d) = 0 then raise exception 'status: not the text we expected'; end if;
  d := replace(d, $q$    'code_version', v_ver,$q$, $q$    'staff_len', coalesce((select a.pin_len from public.access_codes a where a.restaurant_id = ctx.restaurant_id and a.role = 'staff' limit 1), 4),
    'code_version', v_ver,$q$);
  execute d;
end $m$;

-- A check that undoes itself, and cancels everything above if anything is wrong. Uses the newest restaurant still being set up.
do $c$
declare u uuid; got text; t text; h0 text; h1 text;
  want text := 'staff4:true len:4 right:true six:bad_format wrong:wrong_pin mgr4:PIN must be exactly 6 digits easy:choose a less obvious PIN — not repeated digits or a straight sequence same6:true own:true old:6';
begin
  select md5(string_agg(a::text, '|' order by id)) into h0 from public.access_codes a;
  select m.user_id into u from public.restaurant_members m join public.restaurants r on r.id = m.restaurant_id where r.status = 'setup' and m.role = 'owner' order by r.created_at desc limit 1;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    got := 'staff4:' || (public.member_set_pin('staff', '4826')->>'ok');
    got := got || ' len:' || (public.member_pin_status()->>'staff_len');
    got := got || ' right:' || (public.member_verify_pin('staff', '4826')->>'ok');
    got := got || ' six:' || (public.member_verify_pin('staff', '482613')->>'reason');
    got := got || ' wrong:' || (public.member_verify_pin('staff', '4827')->>'reason');
    begin perform public.member_set_pin('manager', '7391'); t := 'let in'; exception when others then t := sqlerrm; end; got := got || ' mgr4:' || t;
    begin perform public.member_set_pin('staff', '2345'); t := 'let in'; exception when others then t := sqlerrm; end; got := got || ' easy:' || t;
    got := got || ' same6:' || (public.member_set_pin('manager', '739164')->>'ok') || ' own:' || (public.member_set_pin('owner', '508217')->>'ok')
      || ' old:' || (select string_agg(distinct a.pin_len::text, ',') from public.access_codes a join public.restaurants r on r.id = a.restaurant_id where r.status <> 'setup');
    raise exception using errcode = 'CDOK1';
  exception when sqlstate 'CDOK1' then null; end;
  perform set_config('request.jwt.claims', '', true);
  select md5(string_agg(a::text, '|' order by id)) into h1 from public.access_codes a;
  if got is distinct from want or h0 is distinct from h1 then raise exception 'pin check failed: got % want % kept %', got, want, h0 = h1; end if;
end $c$;
