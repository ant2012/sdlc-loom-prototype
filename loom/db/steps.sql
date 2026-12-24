-- The order of things: the steps of a scenario, where its variations leave them, and which scenario comes next. Can be run again.

create table if not exists version_step (
  version_id bigint not null references version,
  position   int not null check (position > 0),
  who        text not null check (who <> ''),
  does       text not null check (does <> ''),
  receiver   text not null default '',     -- who or what gets it, if that is someone else
  source     text not null default '',
  primary key (version_id, position)
);

create table if not exists version_branch (
  version_id   bigint not null references version,
  statement_id bigint not null references statement,
  at_step      int not null,
  goes         text not null check (goes in ('on', 'back', 'ends')),
  back_to      int check ((goes = 'back') = (back_to is not null) and back_to <= at_step),
  primary key (version_id, statement_id)
);

create table if not exists version_next (
  version_id  bigint not null references version,
  scenario_id text not null references item,
  condition   text not null default '',     -- when it is not the normal way
  primary key (version_id, scenario_id, condition)
);
create index if not exists version_next_scenario on version_next (scenario_id);

create or replace trigger history before update or delete on version_step for each row execute function refuse_change();
create or replace trigger history before update or delete on version_branch for each row execute function refuse_change();
create or replace trigger history before update or delete on version_next for each row execute function refuse_change();
