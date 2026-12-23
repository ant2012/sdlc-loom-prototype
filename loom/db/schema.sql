-- The data model described in docs/model.md. After a change, run: npm run db:diagram.

create extension if not exists pg_trgm;

-- One action: who did it, for whom, and when.
create table event (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  agent     text,                     -- null when a person acts directly
  acts_for  text,                     -- a person or a team; null only for setup
  action    text not null,
  about     text,
  detail    jsonb not null default '{}'
);

create type item_kind as enum (
  'domain', 'product', 'process', 'person', 'team', 'system', 'module', 'contract',
  'scenario', 'need', 'proposal', 'decision'
);

create sequence item_number;

create table item (
  id          text primary key,
  kind        item_kind not null,
  name        text not null check (name <> ''),
  description text not null default '',
  fictional   boolean not null default false,
  team_type   text check (team_type in ('dev', 'business_ops')),
  event_id    bigint not null references event,
  check ((kind = 'team') = (team_type is not null))
);
create index on item (kind, lower(name));

alter table event add foreign key (acts_for) references item deferrable initially deferred;
alter table event add foreign key (about) references item deferrable initially deferred;

create type link_kind as enum (
  'parent_of', 'member_of', 'leads', 'approves', 'delivers', 'has_stake', 'serves',
  'built_on', 'sold_with', 'consists_of', 'depends_on', 'exposes', 'uses'
);

create table link (
  id          bigint generated always as identity primary key,
  kind        link_kind not null,
  from_id     text not null references item,
  to_id       text not null references item,
  event_id    bigint not null references event,
  ended_event bigint references event,
  check (from_id <> to_id)
);
create unique index link_once on link (kind, from_id, to_id) where ended_event is null;
create index on link (to_id);

-- Parts of a process or module that are known to exist but have no scenario.
create table uncovered_part (
  id          bigint generated always as identity primary key,
  item_id     text not null references item,
  description text not null,
  event_id    bigint not null references event,
  unique (item_id, description)
);

create table need (
  id          text primary key references item,
  stakeholder text not null references item,
  words       text not null,
  why         text not null,
  event_id    bigint not null references event
);

create table proposal (
  id           text primary key references item,
  scenario_kind text not null check (scenario_kind in ('existing', 'change')),
  why          text not null,
  alternatives text not null default '',
  revisit      text not null default '',
  state        text not null default 'draft' check (state in ('draft', 'open', 'agreed', 'withdrawn')),
  state_reason text not null default '',
  revision     int not null default 1,
  event_id     bigint not null references event
);

create table proposal_need (
  proposal_id text not null references proposal,
  need_id     text not null references need,
  event_id    bigint not null references event,
  primary key (proposal_id, need_id)
);

create table proposal_item (
  id            bigint generated always as identity primary key,
  proposal_id   text not null references proposal,
  scenario_id   text not null references item,
  action        text not null check (action in ('add', 'change', 'retire')),
  reason        text not null default '',
  event_id      bigint not null references event,
  dropped_event bigint references event
);
create unique index proposal_item_once on proposal_item (proposal_id, scenario_id) where dropped_event is null;

create table version (
  id          bigint generated always as identity primary key,
  scenario_id text not null references item,
  proposal_id text not null references proposal,
  based_on    bigint references version,
  title       text not null,
  situation   text not null,
  event_id    bigint not null references event
);
create index on version (scenario_id);

-- Processes, modules, business ops teams, and other scenarios a version is linked to.
create table version_link (
  version_id bigint not null references version,
  kind       text not null check (kind in ('process', 'module', 'team', 'refers_to')),
  item_id    text not null references item,
  position   int not null default 0,     -- place of the scenario in the process
  primary key (version_id, kind, item_id)
);
create index on version_link (item_id);

create table version_state (
  id         bigint generated always as identity primary key,
  version_id bigint not null references version,
  state      text not null check (state in ('agreed', 'in_effect', 'superseded', 'retired')),
  event_id   bigint not null references event
);
create index on version_state (version_id);

-- Unchanged statements are shared between revisions of one proposal, so their evidence stays.
create table statement (
  id          bigint generated always as identity primary key,
  condition   text not null default '',  -- empty for the expected outcome
  result      text not null,
  proof       text not null default '',
  manual      boolean not null default false,
  recheck     text not null default '',  -- how often the traces of a manual step are checked
  product_id  text references item,      -- set when the variation is for one product only
  event_id    bigint not null references event
);

create table version_statement (
  version_id   bigint not null references version,
  statement_id bigint not null references statement,
  key          text not null,            -- "outcome", "V1", "V2"
  position     int not null,
  primary key (version_id, statement_id),
  unique (version_id, key)
);

create table evidence (
  id           bigint generated always as identity primary key,
  statement_id bigint not null references statement,
  module_id    text references item,
  kind         text not null check (kind in ('source', 'test', 'run', 'trace')),
  reference    text not null,
  result       text not null check (result in ('matches', 'differs', 'cannot_tell')),
  observed     text not null default '',
  seen_on      text not null,
  event_id     bigint not null references event
);
create index on evidence (statement_id);

create table impact (
  id          bigint generated always as identity primary key,
  proposal_id text not null references proposal,
  revision    int not null,
  scenario_id text not null references item,
  answer      text not null check (answer in ('affected', 'not_affected', 'cannot_tell')),
  effect      text check (effect in ('statement_no_longer_true', 'new_case')),
  reason      text not null check (reason <> ''),
  event_id    bigint not null references event,
  check ((answer = 'affected') = (effect is not null))
);

create table impact_confirmation (
  impact_id bigint not null references impact,
  person_id text not null references item,
  event_id  bigint not null references event,
  primary key (impact_id, person_id)
);

create table approval (
  id          bigint generated always as identity primary key,
  proposal_id text not null references proposal,
  revision    int not null,
  person_id   text not null references item,
  answer      text not null check (answer in ('approve', 'object', 'withdraw_objection')),
  reason      text not null default '',
  event_id    bigint not null references event
);

-- An overlap that people decided is not real.
create table overlap_dismissal (
  scenario_a text not null references item,
  scenario_b text not null references item,
  person_id  text not null references item,
  reason     text not null check (reason <> ''),
  event_id   bigint not null references event,
  primary key (scenario_a, scenario_b),
  check (scenario_a < scenario_b)
);

create table decision (
  id           text primary key references item,
  proposal_id  text not null unique references proposal,
  revision     int not null,
  choice       text not null,
  why          text not null,
  alternatives text not null,
  revisit      text not null,
  event_id     bigint not null references event
);

create table decision_version (
  decision_id text not null references decision,
  version_id  bigint not null references version,
  number      int not null,
  primary key (decision_id, version_id)
);

create table message (
  id        bigint generated always as identity primary key,
  about     text not null references item,
  kind      text not null check (kind in ('question', 'answer', 'opinion')),
  body      text not null check (body <> ''),
  asked_to  text references item,
  reply_to  bigint references message,
  event_id  bigint not null references event,
  check ((kind = 'answer') = (reply_to is not null))
);
create index on message (about);

create table question_closing (
  question_id bigint primary key references message,
  how         text not null check (how in ('answered_in_scenario', 'answered', 'does_not_matter', 'moved')),
  note        text not null default '',
  event_id    bigint not null references event
);

-- History is only added to.
create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception 'Rows of % are never changed or deleted', tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'event', 'need', 'proposal_need', 'version', 'version_link', 'version_state', 'statement', 'version_statement',
    'evidence', 'impact', 'impact_confirmation', 'approval', 'overlap_dismissal', 'decision', 'decision_version',
    'message', 'question_closing'
  ] loop
    execute format('create trigger history before update or delete on %I for each row execute function refuse_change()', t);
  end loop;
end $$;

-- The latest state of each version. Without a state it is still proposed, or was given up.
create view version_now as
select v.*, d.number, coalesce(s.state, case
    when exists (select from version n where n.proposal_id = v.proposal_id and n.scenario_id = v.scenario_id and n.id > v.id)
      then 'revised'
    when p.state = 'withdrawn' or not exists (
      select from proposal_item i
      where i.proposal_id = v.proposal_id and i.scenario_id = v.scenario_id and i.dropped_event is null)
      then 'withdrawn'
    else 'proposed' end) as state
from version v
join proposal p on p.id = v.proposal_id
left join lateral (select state from version_state where version_id = v.id order by id desc limit 1) s on true
left join decision_version d on d.version_id = v.id;

-- The version to show for each scenario: in effect, else agreed, else the latest proposed one.
create view scenario_now as
select distinct on (v.scenario_id) v.*
from version_now v
order by v.scenario_id,
  array_position(array['in_effect', 'agreed', 'proposed', 'retired', 'superseded', 'withdrawn', 'revised'], v.state),
  v.id desc;
