-- What Loom has read from the work tracker. Can be run again.

create table if not exists ticket (
  id       text primary key check (id <> ''),   -- the ID in the tracker
  title    text not null,
  url      text not null default '',
  state    text not null check (state in ('open', 'closed')),
  team_id  text references item,
  removes_leftover boolean not null default false,
  differs  text not null default '',            -- how it describes something else than its scenario
  event_id bigint not null references event
);

create table if not exists ticket_reference (
  ticket_id  text not null references ticket,
  item_id    text not null references item,     -- a scenario, or a proposal that changes none
  version_id bigint references version,         -- the version it was made for
  event_id   bigint not null references event,
  primary key (ticket_id, item_id)
);
create index if not exists ticket_reference_item on ticket_reference (item_id);

-- A team lead decided that this work changes no expected behavior.
create table if not exists ticket_without_scenario (
  ticket_id text primary key references ticket,
  person_id text not null references item,
  reason    text not null check (reason <> ''),
  event_id  bigint not null references event
);
