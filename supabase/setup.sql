-- ArkMate database setup.
-- Paste all of this into Supabase: SQL Editor -> New query -> Run. It's safe to run again.
--
-- Two tables, one for each logged-in feature:
--   custom_locations  pins people add to the Maps page
--   servers           named sets of multipliers on the Multipliers page
-- Row level security makes each row visible and changeable only by the account that made it,
-- whatever the web page does. Logged-out visitors can't touch either table.

-- ---------- Accounts ----------
-- profiles: one row per account with the username everyone sees, plus admin / banned flags.

create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  username   text not null unique,
  is_admin   boolean not null default false,
  banned     boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
-- Added later: why an account was banned (shown to them), and when they agreed to the posting rules.
alter table public.profiles add column if not exists ban_reason text check (char_length(ban_reason) <= 300);
-- Two kinds of ban: banned = the whole website (can't log in); forum_banned = just the Community tab.
alter table public.profiles add column if not exists forum_banned boolean not null default false;
alter table public.profiles add column if not exists accepted_rules_at timestamptz;

-- New accounts get a profile automatically; renamed accounts keep it in step.
create or replace function public.arkmate_sync_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)))
  on conflict (id) do update set username = excluded.username;
  return new;
end;
$$;
drop trigger if exists arkmate_profile_on_signup on auth.users;
create trigger arkmate_profile_on_signup after insert or update of raw_user_meta_data on auth.users
  for each row execute function public.arkmate_sync_profile();

-- Profiles for accounts made before the forum existed.
insert into public.profiles (id, username)
select id, coalesce(raw_user_meta_data ->> 'username', split_part(email, '@', 1)) from auth.users
on conflict (id) do nothing;

-- Questions the rules below ask about the logged-in person (security definer, so the rules can ask
-- without going round in circles):
--   arkmate_is_admin()        is an admin
--   arkmate_not_banned()      not banned from the website (pins, servers, everything that needs an account)
--   arkmate_can_use_forum()   not banned from the website or from the Community tab
create or replace function public.arkmate_is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;

create or replace function public.arkmate_not_banned()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select not banned from public.profiles where id = auth.uid()), false) $$;

create or replace function public.arkmate_can_use_forum()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select not banned and not forum_banned from public.profiles where id = auth.uid()), false) $$;

revoke all on function public.arkmate_is_admin(), public.arkmate_not_banned(), public.arkmate_can_use_forum() from public, anon;
grant execute on function public.arkmate_is_admin(), public.arkmate_not_banned(), public.arkmate_can_use_forum() to authenticated;

drop policy if exists "Logged-in users see profiles" on public.profiles;
drop policy if exists "Admins can ban" on public.profiles;
create policy "Logged-in users see profiles" on public.profiles
  for select to authenticated using (true);
create policy "Admins can ban" on public.profiles
  for update to authenticated using (public.arkmate_is_admin() and not is_admin)
  with check (public.arkmate_is_admin() and not is_admin);   -- admins can't be banned

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (banned, forum_banned, ban_reason) on public.profiles to authenticated;   -- and the rule above limits it to admins

-- Agreeing to the posting rules (shown before someone's first post or reply). Done through this
-- function so people can only stamp their own agreement, and can't touch any other part of their profile.
create or replace function public.arkmate_accept_rules()
returns void language sql security definer set search_path = ''
as $$ update public.profiles set accepted_rules_at = now() where id = auth.uid() and accepted_rules_at is null $$;
revoke all on function public.arkmate_accept_rules() from public, anon;
grant execute on function public.arkmate_accept_rules() to authenticated;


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
  for select to authenticated using ((select auth.uid()) = user_id and public.arkmate_not_banned());
create policy "Add own locations" on public.custom_locations
  for insert to authenticated with check ((select auth.uid()) = user_id and public.arkmate_not_banned());
create policy "Remove own locations" on public.custom_locations
  for delete to authenticated using ((select auth.uid()) = user_id and public.arkmate_not_banned());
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
  for select to authenticated using ((select auth.uid()) = user_id and public.arkmate_not_banned());
create policy "Add own servers" on public.servers
  for insert to authenticated with check ((select auth.uid()) = user_id and public.arkmate_not_banned());
create policy "Change own servers" on public.servers
  for update to authenticated using ((select auth.uid()) = user_id and public.arkmate_not_banned()) with check ((select auth.uid()) = user_id);
create policy "Remove own servers" on public.servers
  for delete to authenticated using ((select auth.uid()) = user_id and public.arkmate_not_banned());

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

-- =====================================================================
-- Community forum (logged-in users only)
-- =====================================================================
-- (profiles, at the top of this file, holds the usernames shown on posts)
-- forum_posts      posts, in one of four sections; hidden after 30 days and deleted by a nightly job
-- forum_replies    replies to posts
-- forum_likes      one like per person per post or reply
-- forum_reports    "this breaks the rules" reports, only visible to admins
-- Everyone logged in can read posts, replies, likes and usernames. People can only change or delete
-- their own posts and replies; admins can delete anything and ban accounts, either from the Community
-- tab only or from the whole website. Banned accounts can't read or write anything in the forum.

-- ---------- Posts ----------

create table if not exists public.forum_posts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid(),
  section    text not null check (section in ('help', 'taming', 'breeding', 'website')),
  game       text check (game in ('ase', 'asa')),
  title      text not null check (char_length(btrim(title)) between 3 and 120),
  body       text not null check (char_length(btrim(body)) between 1 and 5000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  constraint forum_posts_author_fk foreign key (user_id) references public.profiles (id) on delete cascade
);
create index if not exists forum_posts_newest on public.forum_posts (created_at desc);
alter table public.forum_posts enable row level security;

drop policy if exists "Read recent posts" on public.forum_posts;
drop policy if exists "Write own posts" on public.forum_posts;
drop policy if exists "Edit own posts" on public.forum_posts;
drop policy if exists "Delete own posts, admins any" on public.forum_posts;
create policy "Read recent posts" on public.forum_posts
  for select to authenticated using (created_at > now() - interval '30 days' and public.arkmate_can_use_forum());
create policy "Write own posts" on public.forum_posts
  for insert to authenticated with check ((select auth.uid()) = user_id and public.arkmate_can_use_forum());
create policy "Edit own posts" on public.forum_posts
  for update to authenticated using ((select auth.uid()) = user_id and public.arkmate_can_use_forum())
  with check ((select auth.uid()) = user_id);
create policy "Delete own posts, admins any" on public.forum_posts
  for delete to authenticated using ((select auth.uid()) = user_id or public.arkmate_is_admin());

-- ---------- Replies ----------

create table if not exists public.forum_replies (
  id         bigint generated always as identity primary key,
  post_id    bigint not null,
  user_id    uuid not null default auth.uid(),
  body       text not null check (char_length(btrim(body)) between 1 and 3000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  constraint forum_replies_post_fk foreign key (post_id) references public.forum_posts (id) on delete cascade,
  constraint forum_replies_author_fk foreign key (user_id) references public.profiles (id) on delete cascade
);
create index if not exists forum_replies_by_post on public.forum_replies (post_id, created_at);
alter table public.forum_replies enable row level security;

drop policy if exists "Read replies to recent posts" on public.forum_replies;
drop policy if exists "Write own replies" on public.forum_replies;
drop policy if exists "Edit own replies" on public.forum_replies;
drop policy if exists "Delete own replies, admins any" on public.forum_replies;
-- (the post look-ups go through the posts' own rules, so an expired post's replies vanish with it)
create policy "Read replies to recent posts" on public.forum_replies
  for select to authenticated using (exists (select 1 from public.forum_posts p where p.id = post_id));
create policy "Write own replies" on public.forum_replies
  for insert to authenticated with check ((select auth.uid()) = user_id and public.arkmate_can_use_forum()
    and exists (select 1 from public.forum_posts p where p.id = post_id));
create policy "Edit own replies" on public.forum_replies
  for update to authenticated using ((select auth.uid()) = user_id and public.arkmate_can_use_forum())
  with check ((select auth.uid()) = user_id);
create policy "Delete own replies, admins any" on public.forum_replies
  for delete to authenticated using ((select auth.uid()) = user_id or public.arkmate_is_admin());

-- ---------- Likes ----------

create table if not exists public.forum_likes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid(),
  post_id    bigint,
  reply_id   bigint,
  created_at timestamptz not null default now(),
  constraint forum_likes_one_target check (num_nonnulls(post_id, reply_id) = 1),
  constraint forum_likes_post_fk foreign key (post_id) references public.forum_posts (id) on delete cascade,
  constraint forum_likes_reply_fk foreign key (reply_id) references public.forum_replies (id) on delete cascade,
  constraint forum_likes_user_fk foreign key (user_id) references public.profiles (id) on delete cascade
);
create unique index if not exists forum_likes_once_per_post on public.forum_likes (user_id, post_id) where post_id is not null;
create unique index if not exists forum_likes_once_per_reply on public.forum_likes (user_id, reply_id) where reply_id is not null;
alter table public.forum_likes enable row level security;

drop policy if exists "Read likes" on public.forum_likes;
drop policy if exists "Like as yourself" on public.forum_likes;
drop policy if exists "Unlike your own" on public.forum_likes;
create policy "Read likes" on public.forum_likes for select to authenticated using (public.arkmate_can_use_forum());
create policy "Like as yourself" on public.forum_likes
  for insert to authenticated with check ((select auth.uid()) = user_id and public.arkmate_can_use_forum());
create policy "Unlike your own" on public.forum_likes
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- Reports ----------

create table if not exists public.forum_reports (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid(),
  post_id    bigint,
  reply_id   bigint,
  reason     text not null default '' check (char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  constraint forum_reports_one_target check (num_nonnulls(post_id, reply_id) = 1),
  constraint forum_reports_post_fk foreign key (post_id) references public.forum_posts (id) on delete cascade,
  constraint forum_reports_reply_fk foreign key (reply_id) references public.forum_replies (id) on delete cascade,
  constraint forum_reports_reporter_fk foreign key (user_id) references public.profiles (id) on delete cascade
);
create unique index if not exists forum_reports_once_per_post on public.forum_reports (user_id, post_id) where post_id is not null;
create unique index if not exists forum_reports_once_per_reply on public.forum_reports (user_id, reply_id) where reply_id is not null;
alter table public.forum_reports enable row level security;

drop policy if exists "Report as yourself" on public.forum_reports;
drop policy if exists "Admins read reports" on public.forum_reports;
drop policy if exists "Admins clear reports" on public.forum_reports;
create policy "Report as yourself" on public.forum_reports
  for insert to authenticated with check ((select auth.uid()) = user_id and public.arkmate_can_use_forum());
create policy "Admins read reports" on public.forum_reports
  for select to authenticated using (public.arkmate_is_admin());
create policy "Admins clear reports" on public.forum_reports
  for delete to authenticated using (public.arkmate_is_admin());

-- ---------- Who may use the forum tables ----------

revoke all on public.forum_posts, public.forum_replies, public.forum_likes, public.forum_reports from anon, authenticated;
-- People may only fill in these columns; the database sets the author, dates and ids itself
-- (so nobody can, say, date a post in the future to dodge the 30-day removal).
grant select, delete on public.forum_posts, public.forum_replies, public.forum_likes, public.forum_reports to authenticated;
grant insert (section, game, title, body), update (section, game, title, body) on public.forum_posts to authenticated;
grant insert (post_id, body), update (body) on public.forum_replies to authenticated;
grant insert (post_id, reply_id) on public.forum_likes to authenticated;
grant insert (post_id, reply_id, reason) on public.forum_reports to authenticated;

-- Mark edits with the time.
create or replace function public.arkmate_mark_edited()
returns trigger language plpgsql set search_path = ''
as $$ begin new.edited_at := now(); return new; end; $$;
drop trigger if exists mark_edited on public.forum_posts;
create trigger mark_edited before update on public.forum_posts for each row execute function public.arkmate_mark_edited();
drop trigger if exists mark_edited on public.forum_replies;
create trigger mark_edited before update on public.forum_replies for each row execute function public.arkmate_mark_edited();

-- Slow down spam: at most 5 posts and 30 replies per account in any 10 minutes.
create or replace function public.arkmate_rate_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  how_many int;
  max_rows int := tg_argv[0]::int;
begin
  execute format('select count(*) from %I.%I where user_id = $1 and created_at > now() - interval ''10 minutes''',
    tg_table_schema, tg_table_name) into how_many using new.user_id;
  if how_many >= max_rows then
    raise exception 'Slow down: you can only add % of these every 10 minutes.', max_rows;
  end if;
  return new;
end;
$$;
drop trigger if exists rate_limit on public.forum_posts;
create trigger rate_limit before insert on public.forum_posts for each row execute function public.arkmate_rate_limit('5');
drop trigger if exists rate_limit on public.forum_replies;
create trigger rate_limit before insert on public.forum_replies for each row execute function public.arkmate_rate_limit('30');

-- ---------- Delete posts older than 30 days, every night ----------
-- (The "Read recent posts" rule already hides them; this actually removes them.)
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('arkmate-forum-cleanup', '17 3 * * *',
    'delete from public.forum_posts where created_at < now() - interval ''30 days''');
exception when others then
  raise notice 'Nightly clean-up not scheduled (%). Old posts are still hidden after 30 days.', sqlerrm;
end;
$$;

drop function if exists public.arkmate_can_post();

-- ---------- The admin ----------
update public.profiles set is_admin = true
where id = (select id from auth.users where email = 'arkmate_owner1@users.arkmate.invalid');
