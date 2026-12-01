-- LEDGR Discord bot: Discord members link their LEDGR account, then use /ledgr commands.
-- Nobody shows on a leaderboard unless they opt in; P&L in money is hidden unless they turn it on.
-- Safe to run more than once.

create table if not exists public.discord_links (
  discord_user_id text primary key check (discord_user_id ~ '^[0-9]{5,25}$'),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  username text not null default '' check (char_length(username) <= 64),
  leaderboard boolean not null default false, -- shows on /ledgr leaderboard and the daily recap
  show_pnl boolean not null default false, -- shows money P&L there (otherwise only score, win rate, R)
  created_at timestamptz not null default now()
);

-- Short-lived codes from /ledgr link, approved in a pop-up at ledgrjournal.app/dashboard?discord=CODE.
create table if not exists public.discord_link_codes (
  code text primary key check (code ~ '^[A-Z2-9]{8}$'),
  discord_user_id text not null,
  username text not null default '',
  expires_at timestamptz not null default now() + interval '15 minutes'
);

-- Which servers a linked member has used the bot in (leaderboards are per server).
create table if not exists public.discord_guild_members (
  guild_id text not null,
  discord_user_id text not null references public.discord_links (discord_user_id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (guild_id, discord_user_id)
);

alter table public.discord_links enable row level security;
alter table public.discord_links force row level security;
alter table public.discord_link_codes enable row level security;
alter table public.discord_link_codes force row level security;
alter table public.discord_guild_members enable row level security;
alter table public.discord_guild_members force row level security;
-- Only LEDGR's server (service role) reads or writes these.
revoke all on public.discord_links, public.discord_link_codes, public.discord_guild_members from anon, authenticated;
