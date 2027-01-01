-- order_kitchen_note
alter table public.orders add column if not exists kitchen_note text;
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.place_order(jsonb)'::regprocedure);
  n := replace(d, $a$  v_duplicate := coalesce((v_result->>'duplicate')::boolean, false);
$a$, $b$  v_duplicate := coalesce((v_result->>'duplicate')::boolean, false);
  if not v_duplicate and coalesce(public.cd_clean(p->>'kitchen_note', 200), '') <> '' then
    update public.orders set kitchen_note = public.cd_clean(p->>'kitchen_note', 200) where id = v_order_id; end if;
$b$);
  if n = d then raise exception 'place'; end if; execute n;
  d := pg_get_functiondef('public.cd_order_json(uuid)'::regprocedure);
  n := replace(d, $a$    'allergy', coalesce(o.allergy_note,''),$a$, $b$    'allergy', coalesce(o.allergy_note,''), 'kitchen_note', coalesce(o.kitchen_note,''),$b$);
  if n = d then raise exception 'json'; end if; execute n;
end $do$;
create or replace function public.cd_forget_note() returns trigger language plpgsql set search_path to 'public' as $f$ begin new.kitchen_note := null; return new; end $f$;
revoke all on function public.cd_forget_note() from public, anon, authenticated;
create or replace trigger orders_forget_note before update of customer_name on public.orders for each row when (new.customer_name = 'Removed' and old.customer_name is distinct from 'Removed') execute function public.cd_forget_note();

-- ratings_shown
-- The restaurant's rating for its ordering page: an average and a count, never who said what. Shown from 5 ratings, unless the owner hides it.
create or replace function public.get_public_rating(p_slug text) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select case when count(o.rating) >= 5 then jsonb_build_object('avg', round(avg(o.rating), 1), 'n', count(o.rating)) end
  from restaurants r join restaurant_config c on c.restaurant_id = r.id left join orders o on o.restaurant_id = r.id and o.rating is not null
  where r.slug = p_slug and r.status = 'live' and coalesce(c.shelf->>'hide_rating', '') <> 'true' $f$;
create or replace function public.member_ratings() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare rid uuid := cd_pick();
begin
  if not coalesce(is_manager_or_owner(rid), false) then raise exception 'This needs manager or owner access.'; end if;
  perform cd_require_pin(rid, 'manager');
  return (select jsonb_build_object('avg', round(avg(rating), 1), 'n', count(*), 'each', (select jsonb_agg((select count(*) from orders x where x.restaurant_id = rid and x.rating = s) order by s desc) from generate_series(1, 5) s),
    'last', (select coalesce(jsonb_agg(jsonb_build_object('order', order_number, 'stars', rating, 'text', rating_comment, 'who', split_part(customer_name, ' ', 1), 'at', coalesce(delivered_at, placed_at)) order by placed_at desc), '[]') from (select * from orders where restaurant_id = rid and rating is not null order by placed_at desc limit 30) l))
    from orders where restaurant_id = rid and rating is not null);
end $f$;
revoke all on function public.get_public_rating(text), public.member_ratings() from public, anon, authenticated;
grant execute on function public.get_public_rating(text) to anon, authenticated;
grant execute on function public.member_ratings() to authenticated;
