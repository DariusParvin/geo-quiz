-- Leaderboard schema for The Atlas Quiz.
-- Run this whole file in the Supabase SQL Editor. It replaces the first test version of the
-- table, so any rows in it are deleted.

drop table if exists scores;

create table scores (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),

  -- who
  nickname    text not null check (char_length(nickname) between 1 and 20 and nickname = btrim(nickname)),

  -- which quiz setup (one leaderboard per exact setup)
  quiz        text not null check (quiz in ('flag-country', 'country-flag', 'country-capital',
                                            'capital-country', 'map-name', 'map-find', 'mixed')),   -- mixed: timed runs
  answer      text not null check (answer in ('choice', 'type', 'tap')),
  regions     text not null check (char_length(regions) between 1 and 120),   -- 'all' or e.g. 'Africa+Asia'
  pop_dir     text not null check (pop_dir in ('over', 'under')),
  pop_limit   bigint not null check (pop_limit >= 0),
  sovereign   boolean not null,
  length      int not null check (length in (0, 10, 20)),                     -- 0 = all matching
  setup       text not null check (char_length(setup) <= 200),               -- all of the above as one key
  mode        text not null default 'custom' check (mode in ('custom', 'timed')),   -- timed: one minute, flag → country
  level       text check (level in ('easy', 'medium', 'hard')),               -- timed only

  -- result
  total       int not null check (total between 1 and 300),                  -- questions in the first round (timed: answered)
  correct     int not null check (correct between 0 and total),              -- right first time
  rounds      int not null check (rounds between 1 and 300),
  time_ms     int not null check (time_ms >= total * 300 and time_ms < 10800000),
  ms_per_q    int generated always as (time_ms / total) stored,               -- pace, to compare across setups
  perfect     boolean generated always as (correct = total) stored,           -- every answer right first time
  check ((mode = 'timed') = (level is not null))
);

-- Indexes for the three ways the site reads scores.
create index scores_setup_rank on scores (setup, correct desc, time_ms, total);
create index scores_recent     on scores (created_at desc);
create index scores_pace       on scores (ms_per_q) where perfect;

-- Layer 1, grants: the public roles may read, and may insert only these columns.
-- (So nobody can backdate created_at or pick their own id.)
revoke all on scores from anon, authenticated;
grant select on scores to anon, authenticated;
grant insert (nickname, quiz, answer, regions, pop_dir, pop_limit, sovereign, length, setup,
              mode, level, total, correct, rounds, time_ms)
  on scores to anon, authenticated;

-- Layer 2, Row Level Security: which rows. Everyone sees every row; anyone may add one.
-- No update or delete policy, so scores can't be changed or removed except from the dashboard.
alter table scores enable row level security;

create policy "anyone can read scores" on scores for select to anon, authenticated using (true);
create policy "anyone can add a score" on scores for insert to anon, authenticated with check (true);
