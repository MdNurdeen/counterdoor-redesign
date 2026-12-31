-- Look-ups made on every menu load and every order refresh, so they stay fast with many restaurants.
create index if not exists item_options_restaurant on public.item_options (restaurant_id);
create index if not exists item_options_item on public.item_options (item_id);
create index if not exists menu_groups_restaurant on public.menu_groups (restaurant_id);
create index if not exists menu_items_group on public.menu_items (group_id);
create index if not exists order_items_order on public.order_items (order_id);
create index if not exists payments_order on public.payments (order_id);
create index if not exists restaurant_members_user on public.restaurant_members (user_id);
