-- Server copy of session history. Health-related: keep only what the History screen shows.
-- No column can hold audio: the check constraints keep every text value short or one of a fixed list.

create table history_owner (
  id uuid primary key default gen_random_uuid(),
  key_hash bytea not null unique check (octet_length(key_hash) = 32),
  consent_version text not null check (char_length(consent_version) <= 32),
  consented_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table history_session (
  owner_id uuid not null references history_owner (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  created_at timestamptz not null,
  completed_at timestamptz,
  mode text not null check (mode in ('voice', 'text')),
  task_text text not null check (char_length(task_text) between 1 and 280),
  first_step text not null check (char_length(first_step) between 1 and 280),
  barrier_type text not null check (barrier_type in ('overwhelm', 'unclear_next_step', 'perfectionism_or_fear', 'boredom_or_distraction', 'low_energy', 'other')),
  strategy_key text not null check (strategy_key in ('task_shrinking', 'implementation_intention', 'reframing', 'timeboxing')),
  planned_minutes integer not null check (planned_minutes between 1 and 60),
  actual_seconds integer check (actual_seconds between 0 and 86400),
  outcome text check (outcome in ('started', 'partly_started', 'not_started', 'paused_or_stopped')),
  helpful_rating integer check (helpful_rating between 1 and 5),
  primary key (owner_id, id)
);

create index history_session_newest on history_session (owner_id, created_at desc);

-- Feedback has no link to a person, and only the day it came in.
create table feedback (
  id bigint generated always as identity primary key,
  created_on date not null default current_date,
  helpful boolean not null,
  message text check (char_length(message) <= 500)
);
