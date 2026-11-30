-- ArkMate database setup.
-- Paste all of this into Supabase: SQL Editor -> New query -> Run. It's safe to run again.
--
-- Two tables, one for each logged-in feature:
--   custom_locations  pins people add to the Maps page
--   servers           named sets of multipliers on the Multipliers page
-- Row level security makes each row visible and changeable only by the account that made it,
-- whatever the web page does. Logged-out visitors can't touch either table.

-- ---------- Custom map locations ----------

create table if not exists public.custom_locations (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  game       text not null check (game in ('ase', 'asa')),
  map_id     text not null check (char_length(map_id) between 1 and 40),
  area       text not null check (char_length(area) between 1 and 60),
  lat        double precision not null check (lat between -50 and 150),
  lon        double precision not null check (lon between -50 and 150),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  note       text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists custom_locations_by_map on public.custom_locations (user_id, game, map_id, area);

-- Added later: each pin's colour (one of the site's preset colours, as #rrggbb).
alter table public.custom_locations
  add column if not exists color text not null default '#ff5fa2' check (color ~ '^#[0-9a-f]{6}$');

alter table public.custom_locations enable row level security;

drop policy if exists "See own locations" on public.custom_locations;
drop policy if exists "Add own locations" on public.custom_locations;
drop policy if exists "Remove own locations" on public.custom_locations;
create policy "See own locations" on public.custom_locations
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own locations" on public.custom_locations
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Remove own locations" on public.custom_locations
  for delete to authenticated using ((select auth.uid()) = user_id);
-- No update policy: a pin can't be changed, only removed (by its owner) and added again.

-- ---------- Servers (saved multipliers) ----------

create table if not exists public.servers (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  game       text not null check (game in ('ase', 'asa')),
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  settings   jsonb not null default '{}' check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists servers_by_user on public.servers (user_id, game);

alter table public.servers enable row level security;

drop policy if exists "See own servers" on public.servers;
drop policy if exists "Add own servers" on public.servers;
drop policy if exists "Change own servers" on public.servers;
drop policy if exists "Remove own servers" on public.servers;
create policy "See own servers" on public.servers
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Add own servers" on public.servers
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Change own servers" on public.servers
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Remove own servers" on public.servers
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- Who may use the tables ----------

revoke all on public.custom_locations, public.servers from anon;
grant select, insert, delete on public.custom_locations to authenticated;
grant select, insert, update, delete on public.servers to authenticated;

-- ---------- Limits, so one account can't fill up the free plan ----------

create or replace function public.arkmate_limit_rows()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  how_many int;
  max_rows int := tg_argv[0]::int;
begin
  execute format('select count(*) from %I.%I where user_id = $1', tg_table_schema, tg_table_name)
    into how_many using new.user_id;
  if how_many >= max_rows then
    raise exception 'You can have at most % of these. Remove some first.', max_rows;
  end if;
  return new;
end;
$$;

drop trigger if exists limit_locations on public.custom_locations;
create trigger limit_locations before insert on public.custom_locations
  for each row execute function public.arkmate_limit_rows('1000');

drop trigger if exists limit_servers on public.servers;
create trigger limit_servers before insert on public.servers
  for each row execute function public.arkmate_limit_rows('50');

-- Keep updated_at current when a server's settings change.
create or replace function public.arkmate_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists touch_servers on public.servers;
create trigger touch_servers before update on public.servers
  for each row execute function public.arkmate_touch_updated_at();
