-- Statements that describe what the software does, although it looks wrong. Can be run again on an existing database.

create table if not exists looks_wrong (
  id           bigint generated always as identity primary key,
  scenario_id  text not null references item,
  statement_id bigint not null references statement,
  why          text not null check (why <> ''),
  event_id     bigint not null references event
);
create index if not exists looks_wrong_scenario on looks_wrong (scenario_id);

-- A person said that it is meant to be like this, or that the mark was a mistake.
create table if not exists looks_wrong_closing (
  mark_id  bigint primary key references looks_wrong,
  note     text not null check (note <> ''),
  event_id bigint not null references event
);

create or replace trigger history before update or delete on looks_wrong for each row execute function refuse_change();
create or replace trigger history before update or delete on looks_wrong_closing for each row execute function refuse_change();

-- A mark holds for every version of the scenario that still says the same. When the statement changes, it is gone.
create or replace view version_wrong as
select vs.version_id, vs.statement_id, m.id, m.why, m.event_id
from looks_wrong m join statement marked on marked.id = m.statement_id
join version v on v.scenario_id = m.scenario_id
join version_statement vs on vs.version_id = v.id
join statement s on s.id = vs.statement_id and s.condition = marked.condition and s.result = marked.result
where not exists (select from looks_wrong_closing c where c.mark_id = m.id);
