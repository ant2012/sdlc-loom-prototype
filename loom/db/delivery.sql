-- Audiences, rollouts, versions of modules, and what is switched on for whom. Can be run again.

alter type item_kind add value if not exists 'audience';

alter table proposal add column if not exists batch boolean not null default false;             -- all its scenarios are switched together
alter table proposal add column if not exists rollout_of text references proposal;              -- asks to go beyond the rollout of that one
alter table proposal add column if not exists running_rollout text check (running_rollout in ('continues', 'ends'));
alter table proposal add column if not exists ends_when text not null default '';               -- what ends a partial rollout
alter table proposal add column if not exists ends_on date;
alter table proposal add column if not exists revisit_on date;
alter table proposal drop constraint if exists proposal_scenario_kind_check;
alter table proposal add constraint proposal_scenario_kind_check check (scenario_kind in ('existing', 'change', 'rollout'));

alter table statement add column if not exists expected_by date;   -- evidence that can only be collected after the start

create table if not exists rollout_step (
  proposal_id text not null references proposal,
  revision    int not null,
  position    int not null,
  audience_id text references item,        -- null: everyone
  pilot       boolean not null default false,
  event_id    bigint not null references event,
  primary key (proposal_id, revision, position)
);

-- What a version of a scenario is switched on for. The latest row for an audience counts. Loom only notes it.
create table if not exists switch (
  id          bigint generated always as identity primary key,
  version_id  bigint not null references version,
  audience_id text references item,
  is_on       boolean not null,
  note        text not null default '',
  event_id    bigint not null references event
);
create index if not exists switch_version on switch (version_id);

alter table version_state drop constraint if exists version_state_state_check;
alter table version_state add constraint version_state_state_check
  check (state in ('agreed', 'in_effect', 'superseded', 'retired', 'overtaken', 'switched_off', 'withdrawn'));

-- The behavior of a retired scenario is only switched off, and its code is still there.
create table if not exists leftover (
  scenario_id   text primary key references item,
  event_id      bigint not null references event,
  removed_event bigint references event
);

create table if not exists module_version (
  id        bigint generated always as identity primary key,
  module_id text not null references item,
  name      text not null check (name <> ''),
  changes   text not null default '',
  event_id  bigint not null references event,
  released_event bigint references event,
  unique (module_id, name)
);

-- Which scenarios a new version of a module affects. Without an answer, it counts as affected.
create table if not exists module_version_effect (
  module_version_id bigint not null references module_version,
  scenario_id text not null references item,
  answer      text not null check (answer in ('affected', 'not_affected', 'cannot_tell')),
  reason      text not null check (reason <> ''),
  event_id    bigint not null references event,
  primary key (module_version_id, scenario_id)
);

-- This version of the module does what this version of the scenario says.
create table if not exists implementation (
  version_id        bigint not null references version,
  module_version_id bigint not null references module_version,
  event_id          bigint not null references event,
  primary key (version_id, module_version_id)
);

create table if not exists adoption (
  version_id bigint not null references version,
  team_id    text not null references item,
  person_id  text not null references item,
  event_id   bigint not null references event,
  primary key (version_id, team_id)
);

-- People who agree to give up an agreed change.
create table if not exists withdrawal (
  proposal_id text not null references proposal,
  person_id   text not null references item,
  reason      text not null check (reason <> ''),
  event_id    bigint not null references event,
  primary key (proposal_id, person_id)
);

create table if not exists decision_review (
  id          bigint generated always as identity primary key,
  decision_id text not null references decision,
  person_id   text not null references item,
  note        text not null check (note <> ''),
  revisit     text not null default '',
  revisit_on  date,
  event_id    bigint not null references event
);

alter table evidence add column if not exists for_item text references item;  -- the process or product it was seen in. Null: all of them

create table if not exists conflict (
  id          bigint generated always as identity primary key,
  version_a   bigint not null references version,
  version_b   bigint not null references version,
  why         text not null check (why <> ''),
  event_id    bigint not null references event,
  ended_event bigint references event,
  note        text not null default '',
  check (version_a < version_b)
);

alter table proposal add column if not exists overlap text not null default '';   -- which version people in two audiences get
