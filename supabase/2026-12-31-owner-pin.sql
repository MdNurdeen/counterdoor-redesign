-- A forgotten owner PIN is changed with the account password. The sign-in must be fresh (10 minutes) and made with the
-- password or an email link. "Continue with Google" does not count: a shared tablet may still be signed in to Google.
create or replace function public.member_reset_owner_pin(p_pin text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare ctx record; fresh boolean; v jsonb;
begin
  select * into ctx from public.cd_member_context();
  if ctx.member_role <> 'owner' then raise exception 'Only the owner can do this.'; end if;
  select coalesce(bool_or(x->>'method' in ('password', 'otp', 'magiclink', 'recovery') and to_timestamp((x->>'timestamp')::bigint) > now() - interval '10 minutes'), false)
    into fresh from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr') = 'array' then auth.jwt()->'amr' else '[]'::jsonb end) x where x->>'timestamp' ~ '^[0-9]{9,12}$';
  if not fresh then raise exception 'Type your account password again to change the owner PIN.'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{6}$' then raise exception 'The owner PIN needs 6 digits.'; end if;
  v := public.cd_member_set_pin_v06('owner', p_pin);
  update public.access_codes set pin_len = 6, failed_tries = 0, cooldown_until = null where restaurant_id = ctx.restaurant_id and role = 'owner';
  delete from public.pin_sessions where restaurant_id = ctx.restaurant_id and role = 'owner';
  insert into public.audit_log (restaurant_id, actor, action, detail) values (ctx.restaurant_id, ctx.user_id::text, 'owner_pin_reset', '{"by":"account password"}');
  return v;
end $$;
revoke all on function public.member_reset_owner_pin(text) from public, anon;
grant execute on function public.member_reset_owner_pin(text) to authenticated;
