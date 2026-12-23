-- Versions of contracts, who uses which, and changes to them in proposals. Can be run again.

create table if not exists contract_version (
  id            bigint generated always as identity primary key,
  contract_id   text not null references item,
  name          text not null check (name <> ''),
  promise       text not null check (promise <> ''),
  proposal_id   text references proposal,
  event_id      bigint not null references event,
  removed_event bigint references event,
  unique (contract_id, name)
);

create table if not exists contract_use (
  contract_version_id bigint not null references contract_version,
  module_id           text not null references item,
  event_id            bigint not null references event,
  ended_event         bigint references event
);
create unique index if not exists contract_use_once on contract_use (contract_version_id, module_id) where ended_event is null;

create table if not exists contract_change (
  id            bigint generated always as identity primary key,
  proposal_id   text not null references proposal,
  contract_id   text not null references item,
  name          text not null check (name <> ''),
  promise       text not null check (promise <> ''),
  why           text not null default '',
  event_id      bigint not null references event,
  dropped_event bigint references event
);
create unique index if not exists contract_change_once on contract_change (proposal_id, contract_id) where dropped_event is null;

-- What a user of the contract has to do about the change. Without an answer, the module counts as affected.
create table if not exists contract_effect (
  id        bigint generated always as identity primary key,
  change_id bigint not null references contract_change,
  module_id text not null references item,
  answer    text not null check (answer in ('affected', 'not_affected', 'cannot_tell')),
  reason    text not null check (reason <> ''),
  confirmed_by text references item,       -- the lead of the team behind the module
  event_id  bigint not null references event
);
create index if not exists contract_effect_change on contract_effect (change_id);
