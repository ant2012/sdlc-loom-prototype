-- Who stands in for whom, who was asked, what Loom told people, and what became of user needs. Can be run again.

alter type link_kind add value if not exists 'excused_from';  -- a person who does not take part in what their team is responsible for
alter type link_kind add value if not exists 'other';         -- a company's own kind of link. Loom only shows it
alter table link add column if not exists label text not null default '';
drop index if exists link_once;
create unique index if not exists link_once_labelled on link (kind, from_id, to_id, label) where ended_event is null;

-- Approval for one thing, given to somebody else. The person who delegates stays accountable.
create table if not exists delegation (
  id          bigint generated always as identity primary key,
  from_person text not null references item,
  to_person   text not null references item,
  item_id     text not null references item,
  event_id    bigint not null references event,
  ended_event bigint references event,
  check (from_person <> to_person)
);
create unique index if not exists delegation_once on delegation (from_person, item_id) where ended_event is null;

-- Somebody was asked to approve as well, or for an opinion.
create table if not exists request (
  id          bigint generated always as identity primary key,
  proposal_id text not null references proposal,
  person_id   text not null references item,
  asked_by    text not null references item,
  what        text not null check (what in ('approval', 'opinion')),
  event_id    bigint not null references event,
  ended_event bigint references event
);
create unique index if not exists request_once on request (proposal_id, person_id, what) where ended_event is null;

create table if not exists notification (
  id        bigint generated always as identity primary key,
  person_id text not null references item,
  about     text not null references item,
  body      text not null,
  event_id  bigint not null references event,
  seen_at   timestamptz
);
create index if not exists notification_unseen on notification (person_id) where seen_at is null;

-- A point Loom raised about a scenario, which people decided is no real problem.
create table if not exists point_dismissal (
  scenario_id text not null references item,
  point       text not null,
  person_id   text not null references item,
  reason      text not null check (reason <> ''),
  event_id    bigint not null references event,
  primary key (scenario_id, point)
);

alter table need add column if not exists about text references item;

-- An owner declines a need, or says which scenario answers it already.
create table if not exists need_answer (
  id          bigint generated always as identity primary key,
  need_id     text not null references need,
  person_id   text not null references item,
  answer      text not null check (answer in ('decline', 'answered_by', 'reopen')),
  scenario_id text references item,
  reason      text not null default '',
  event_id    bigint not null references event,
  check ((answer = 'answered_by') = (scenario_id is not null)),
  check (answer <> 'decline' or reason <> '')
);
create index if not exists need_answer_need on need_answer (need_id);

create table if not exists need_link (
  need_id  text not null references need,
  other_id text not null references item,   -- another need, or a scenario
  kind     text not null check (kind in ('similar', 'contradicts')),
  why      text not null,
  event_id bigint not null references event,
  primary key (need_id, other_id)
);
create index if not exists need_words on need using gin (words gin_trgm_ops);
