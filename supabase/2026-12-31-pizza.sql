-- Pizza menus (Dec 31): a choice can cost a different amount for each size ("by_size": {"Small": 150, "Large": 250}),
-- and half-and-half choices ("half": "max" = the dearer half, "avg" = half of each) are charged once, not twice.
-- Also: the list of choices on one dish may be 600 characters (was 160: a pizza with many toppings was refused).
-- Dishes without by_size or half are priced exactly as before. Stops, changing nothing, if a live function is not the one expected.
create or replace function public.cd_options_cents(p_item uuid, p_labels text[]) returns integer
language sql stable set search_path to 'public' as $f$
  with hit as (
    select coalesce((select v.value::int from jsonb_each_text(case when jsonb_typeof(ch->'by_size') = 'object' then ch->'by_size' else '{}' end) v
                      where v.key = any(p_labels) limit 1), (ch->>'price_cents')::int, 0) cents, ch->>'half' half
      from public.item_options o, jsonb_array_elements(o.choices) ch
     where o.item_id = p_item and ch->>'name' = any(p_labels))
  select (coalesce(sum(cents) filter (where half is null), 0)
        + coalesce(max(cents) filter (where half = 'max'), 0)
        + coalesce(ceil(avg(cents) filter (where half = 'avg')), 0))::int from hit $f$;
revoke all on function public.cd_options_cents(uuid, text[]) from public, anon, authenticated;

do $m$
declare d text; n int;
  one text := E'          v_unit := v_unit + coalesce((choice->>''price_cents'')::int, 0);\n';
  old_line text := E'    for opt_group in select * from public.item_options where item_id = item.id loop\n      for choice in select * from jsonb_array_elements(opt_group.choices) loop\n        if choice->>''name'' = any(labels) then\n          v_unit := v_unit + coalesce((choice->>''price_cents'')::int, 0);\n        end if;\n      end loop;\n    end loop;\n';
  start_loop text := E'    -- every label must be a real choice on this item; required groups met\n';
  chk text := E'      if v_price < 0 or v_price > 100000 or v_price <> floor(v_price) then\n';
  ends text := E'          if choice ? ''price_cents'' then\n';
begin
  d := pg_get_functiondef('public.cd_place_order_v04(jsonb)'::regprocedure);
  if (length(d) - length(replace(d, one, ''))) / length(one) <> 2 or position(old_line in d) = 0 or position(start_loop in d) = 0
     or (length(d) - length(replace(d, '''opt'', 160)', ''))) / length('''opt'', 160)') <> 2 then raise exception 'cd_place_order_v04 is not the version expected'; end if;
  d := replace(d, old_line, E'    v_unit := v_unit + public.cd_options_cents(item.id, labels);\n');
  d := replace(d, one, '');
  d := replace(d, start_loop, E'    v_unit := v_unit + public.cd_options_cents(item.id, labels);\n' || start_loop);
  d := replace(d, '''opt'', 160)', '''opt'', 600)');
  execute d;

  d := pg_get_functiondef('public.cd_validate_menu_item_patch(jsonb)'::regprocedure);
  if (length(d) - length(replace(d, ends, ''))) / length(ends) <> 1 then raise exception 'cd_validate_menu_item_patch is not the version expected'; end if;
  d := replace(d, ends, E'          if choice->>''name'' like ''%, %'' then raise exception ''A choice name cannot have a comma in it.''; end if;\n'
    || E'          if choice ? ''half'' and coalesce(choice->>''half'', '''') not in (''max'', ''avg'') then raise exception ''That half-and-half rule is not valid.''; end if;\n'
    || E'          if choice ? ''by_size'' and (jsonb_typeof(choice->''by_size'') <> ''object'' or (select count(*) from jsonb_object_keys(choice->''by_size'')) > 12\n'
    || E'             or exists (select 1 from jsonb_each_text(choice->''by_size'') s where s.value !~ ''^[0-9]{1,6}$'' or s.value::int > 100000)) then\n'
    || E'            raise exception ''Option prices must be between $0 and $1,000.''; end if;\n' || ends);
  execute d;
end $m$;
