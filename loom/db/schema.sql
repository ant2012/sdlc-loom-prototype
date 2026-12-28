-- The tables, named as in the detailed model of the concept: https://github.com/ant2012/sdlc-loom/blob/main/docs/model.md
-- "Added:" marks what the concept does not have. docs/architecture.md says why. After a change, run: npm run db:diagram.

create extension if not exists pg_trgm;

-- IDs that people read, like SC-12, are numbered together.
create sequence item_number;

-- Added: one action, with who did it and when. Every row says which action made it.
create table event (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  person_id text,                     -- who did it directly
  agent_id  text,                     -- or the agent that did it for someone
  action    text not null,
  about     text,                     -- an ID. What it was about can be a draft that is gone
  detail    jsonb not null default '{}',
  check (num_nonnulls(person_id, agent_id) <= 1)
);

-- The action that runs now. src/db.ts sets it.
create function this_event() returns bigint language sql stable as $$
  select nullif(current_setting('loom.event', true), '')::bigint
$$;

-- ---- Products and business processes

create table business_domain (
  id          text primary key,
  name        text not null check (name <> ''),
  description text not null default '',          -- Added, here and below
  fictional   boolean not null default false,    -- Added, here and below: invented for this prototype
  event_id    bigint not null default this_event() references event
);

create table product (
  id                 text primary key,
  business_domain_id text not null references business_domain,
  name               text not null check (name <> ''),
  description        text not null default '',
  fictional          boolean not null default false,
  event_id           bigint not null default this_event() references event
);

create table product_sold_with (
  dependent_product_id text not null references product,
  parent_product_id    text not null references product,
  event_id             bigint not null default this_event() references event,
  primary key (dependent_product_id, parent_product_id),
  check (dependent_product_id <> parent_product_id)
);

create table business_process (
  id                text primary key,
  parent_process_id text references business_process,
  position          int,
  name              text not null check (name <> ''),
  description       text not null default '',
  fictional         boolean not null default false,
  event_id          bigint not null default this_event() references event,
  check (parent_process_id <> id)
);

create table process_product (
  business_process_id text not null references business_process,
  product_id          text not null references product,
  event_id            bigint not null default this_event() references event,
  primary key (business_process_id, product_id)
);
create index on process_product (product_id);

-- ---- Systems

create table system (
  id          text primary key,
  name        text not null check (name <> ''),
  description text not null default '',
  fictional   boolean not null default false,
  event_id    bigint not null default this_event() references event
);

create table module (
  id          text primary key,
  system_id   text not null references system,
  name        text not null check (name <> ''),
  description text not null default '',
  fictional   boolean not null default false,
  event_id    bigint not null default this_event() references event,
  unique (system_id, name)
);

create table module_version (
  id                   bigint generated always as identity primary key,
  module_id            text not null references module,
  name                 text not null check (name <> ''),
  released_at          timestamptz,
  out_of_production_at timestamptz,
  changes              text not null default '',   -- Added: what is new in it
  event_id             bigint not null default this_event() references event,
  unique (module_id, name),
  check (out_of_production_at is null or released_at is not null)
);

create table module_dependency (
  module_version_id    bigint not null references module_version,
  depends_on_module_id text not null references module,
  event_id             bigint not null default this_event() references event,
  primary key (module_version_id, depends_on_module_id)
);

create type contract_kind as enum ('api', 'event');

create table contract (
  id          text primary key,
  module_id   text not null references module,
  kind        contract_kind not null,
  name        text not null check (name <> ''),
  description text not null default '',
  event_id    bigint not null default this_event() references event
);

create table contract_version (
  id            bigint generated always as identity primary key,
  contract_id   text not null references contract,
  number        int not null check (number > 0),
  promise       text not null check (promise <> ''),
  added_in_id   bigint references module_version,
  dropped_in_id bigint references module_version,
  event_id      bigint not null default this_event() references event,
  unique (contract_id, number)
);

create table contract_use (
  module_version_id   bigint not null references module_version,
  contract_version_id bigint not null references contract_version,
  event_id            bigint not null default this_event() references event,
  primary key (module_version_id, contract_version_id)
);
create index on contract_use (contract_version_id);

create table uncovered_part (
  id                  bigint generated always as identity primary key,
  business_process_id text references business_process,
  module_id           text references module,
  description         text not null check (description <> ''),
  event_id            bigint not null default this_event() references event,
  check (num_nonnulls(business_process_id, module_id) = 1),
  unique nulls not distinct (business_process_id, module_id, description)
);

-- ---- People

create type team_type as enum ('dev', 'business_ops');
create type responsibility_kind as enum ('owns', 'delivers');

create table person (
  id          text primary key,
  name        text not null check (name <> ''),
  description text not null default '',
  fictional   boolean not null default false,
  event_id    bigint not null default this_event() references event
);

create table team (
  id             text primary key,
  parent_team_id text references team,
  name           text not null check (name <> ''),
  type           team_type,
  description    text not null default '',
  fictional      boolean not null default false,
  event_id       bigint not null default this_event() references event,
  check (parent_team_id <> id)
);

create table role (
  id           bigint generated always as identity primary key,
  name         text not null unique check (name <> ''),
  approves_for responsibility_kind,
  event_id     bigint not null default this_event() references event
);

create table team_member (
  id        bigint generated always as identity primary key,
  team_id   text not null references team,
  person_id text not null references person,
  role_id   bigint not null references role,
  event_id  bigint not null default this_event() references event,
  unique (team_id, person_id, role_id)
);

create table team_responsibility (
  id                  bigint generated always as identity primary key,
  team_id             text not null references team,
  kind                responsibility_kind not null,
  product_id          text references product,
  business_process_id text references business_process,
  module_id           text references module,
  ended_at            timestamptz,
  event_id            bigint not null default this_event() references event,
  check (num_nonnulls(product_id, business_process_id, module_id) = 1),
  check (case kind when 'owns' then module_id is null else product_id is null end)
);
create unique index team_responsibility_once on team_responsibility (team_id, kind, product_id, business_process_id, module_id) nulls not distinct where ended_at is null;

create table stake (
  team_id             text not null references team,
  business_process_id text not null references business_process,
  event_id            bigint not null default this_event() references event,
  primary key (team_id, business_process_id)
);

create table approval_delegation (
  id                     bigint generated always as identity primary key,
  from_team_member_id    bigint references team_member on delete set null,   -- empty once that person has left the team
  team_responsibility_id bigint references team_responsibility,
  to_person_id           text not null references person,
  ended_at               timestamptz,
  event_id               bigint not null default this_event() references event,
  check (from_team_member_id is not null or ended_at is not null)
);
create unique index approval_delegation_once on approval_delegation (from_team_member_id, team_responsibility_id) nulls not distinct where ended_at is null;

create table agent (
  id        text primary key,
  name      text not null check (name <> ''),
  person_id text references person,
  team_id   text references team,
  event_id  bigint not null default this_event() references event,
  check (num_nonnulls(person_id, team_id) = 1),
  unique nulls not distinct (name, person_id, team_id)
);
-- An agent is recorded with its first action.
alter table event add foreign key (person_id) references person deferrable initially deferred;
alter table event add foreign key (agent_id) references agent deferrable initially deferred;

-- ---- Scenarios

-- Whether something describes how it works today, or how it should work.
create type behavior_kind as enum ('existing', 'changed');

create table scenario (
  id       text primary key,
  name     text not null check (name <> ''),   -- Added: a copy of the name in the version that counts, because every page needs it
  event_id bigint not null default this_event() references event
);

create table process_scenario (
  business_process_id text not null references business_process,
  scenario_id         text not null references scenario,
  position            int,
  event_id            bigint not null default this_event() references event,
  primary key (business_process_id, scenario_id)
);
create index on process_scenario (scenario_id);

create table process_scenario_product (
  business_process_id text not null,
  scenario_id         text not null,
  product_id          text not null,
  event_id            bigint not null default this_event() references event,
  primary key (business_process_id, scenario_id, product_id),
  foreign key (business_process_id, scenario_id) references process_scenario on delete cascade,
  foreign key (business_process_id, product_id) references process_product
);
create index on process_scenario_product (scenario_id);

create table scenario_version (
  id                  bigint generated always as identity primary key,
  scenario_id         text not null references scenario,
  number              int check (number > 0),
  previous_version_id bigint references scenario_version,
  name                text not null check (name <> ''),
  situation           text not null check (situation <> ''),
  event_id            bigint not null default this_event() references event,
  unique (scenario_id, number)
);
create index on scenario_version (previous_version_id);

create table outcome (
  id               bigint generated always as identity primary key,
  situation        text check (situation <> ''),          -- empty for the main one
  expected_outcome text not null check (expected_outcome <> ''),
  event_id         bigint not null default this_event() references event
);

create table version_outcome (
  scenario_version_id bigint not null references scenario_version on delete cascade,
  outcome_id          bigint not null references outcome,
  number              int not null check (number >= 0),      -- Added: people read "V2" as the name of a variation. It says nothing about the order. 0 is the main outcome
  position            int check (position > 0),              -- the point where a variation leaves the normal way. Empty if it can happen at any time
  ends_here           boolean,                               -- whether the expected outcome no longer happens then
  primary key (scenario_version_id, outcome_id),
  unique (scenario_version_id, number),
  check ((number = 0) = (ends_here is null)),
  check (number > 0 or position is null)
);
create index on version_outcome (outcome_id);

-- Which scenario can come next in the process after an outcome. Its situation says when it applies.
create table outcome_next (
  scenario_version_id bigint not null,
  outcome_id          bigint not null,
  next_scenario_id    text not null references scenario,
  primary key (scenario_version_id, outcome_id, next_scenario_id),
  foreign key (scenario_version_id, outcome_id) references version_outcome on delete cascade
);
create index on outcome_next (next_scenario_id);

create table outcome_product (
  outcome_id bigint not null references outcome,
  product_id text not null references product,
  primary key (outcome_id, product_id)
);

create table outcome_source (
  id                bigint generated always as identity primary key,
  outcome_id        bigint not null references outcome,
  where_read        text not null check (where_read <> ''),
  module_version_id bigint references module_version,       -- empty for a document, and for code that the company does not run
  other_module_id   text references module,                 -- Added: the module that such code is about
  other_version     text not null default '',               -- Added: its version, such as a later one of the software that a module comes from
  note              text not null default '',               -- Added: what it shows
  event_id          bigint not null default this_event() references event,
  check (module_version_id is null or other_module_id is null and other_version = '')
);
create index on outcome_source (outcome_id);

create table outcome_doubt (
  id            bigint generated always as identity primary key,
  outcome_id    bigint not null references outcome,
  why           text not null check (why <> ''),
  closed_by_id  text references person,
  closed_reason text check (closed_reason <> ''),
  event_id      bigint not null default this_event() references event,
  check ((closed_by_id is null) = (closed_reason is null))
);
create index on outcome_doubt (outcome_id);

create table scenario_dependency (
  scenario_version_id    bigint not null references scenario_version on delete cascade,
  depends_on_scenario_id text not null references scenario,
  primary key (scenario_version_id, depends_on_scenario_id)
);
create index on scenario_dependency (depends_on_scenario_id);

create type evidence_source as enum ('production', 'testing_environment');

create table proof (
  id              bigint generated always as identity primary key,
  outcome_id      bigint not null references outcome,
  what_proves_it  text not null check (what_proves_it <> ''),
  how_obtained    text not null check (how_obtained <> ''),
  source          evidence_source not null,   -- where the evidence will come from
  why_not_production text check (why_not_production <> ''),
  by_people       boolean not null default false,   -- it shows work done by people
  event_id        bigint not null default this_event() references event,
  check (source = 'production' or why_not_production is not null)
);
create index on proof (outcome_id);

-- Added: what the author looked for, case by case.
create table version_check (
  scenario_version_id bigint not null references scenario_version on delete cascade,
  looked_for          text not null check (looked_for in ('refused', 'failed', 'repeated', 'early', 'late', 'order', 'partly', 'amount', 'replaced', 'who', 'settings', 'afterwards')),
  found               text not null check (found <> ''),
  primary key (scenario_version_id, looked_for)
);

-- ---- Proposals

create type proposal_state as enum ('draft', 'open', 'agreed', 'withdrawn');
create type change_kind as enum ('add', 'change', 'retire', 'join', 'leave', 'move', 'contract', 'withdraw');
create type impact_result as enum ('affected', 'not_affected', 'cannot_tell');
create type finding_kind as enum ('overlap', 'contradiction', 'incomplete', 'question');
create type finding_state as enum ('open', 'resolved', 'dismissed');
create type approval_answer as enum ('approved', 'objected');

create table proposal (
  id                    text primary key,
  title                 text not null check (title <> ''),
  author_id             text not null references person,
  drafted_by_agent_id   text references agent,
  state                 proposal_state not null default 'draft',
  revision              int not null default 1,
  rationale             text,
  rejected_alternatives text,
  accepted_drawbacks    text,                              -- known downsides that the people who approve accept
  agreed_at             timestamptz,
  withdrawn_reason      text,
  usual_behavior        behavior_kind not null default 'changed', -- Added: for its changes, unless one says otherwise
  source_base           text not null default '',                 -- Added: where its sources are, so that each can be given as a path
  event_id              bigint not null default this_event() references event,
  check (state = 'draft' or rationale <> ''),
  check (state <> 'agreed' or agreed_at is not null)
);

create table proposal_change (
  id                    bigint generated always as identity primary key,
  proposal_id           text not null references proposal on delete cascade,
  kind                  change_kind not null,
  behavior              behavior_kind,                   -- for join, existing: it works this way there already. For leave: it never applied there
  scenario_version_id   bigint unique references scenario_version,
  scenario_id           text references scenario,
  contract_version_id   bigint unique references contract_version,
  withdraws_proposal_id text references proposal,
  business_process_id   text references business_process,
  product_id            text references product,
  batch_number          int,
  position              int,                             -- Added: for join, the place in the reading order
  reason                text not null default '',        -- Added: why this one, if it is not the reason of the proposal
  revised_in            int not null default 1,          -- Added: the revision of the proposal that last changed it
  rebased               boolean not null default false,  -- Added: another version was agreed after it was written
  event_id              bigint not null default this_event() references event,
  check (num_nonnulls(scenario_version_id, scenario_id, contract_version_id, withdraws_proposal_id) = 1),
  check ((behavior is not null) = (kind in ('add', 'change', 'join', 'leave'))),
  check (case kind
    when 'add' then scenario_version_id is not null when 'change' then scenario_version_id is not null
    when 'contract' then contract_version_id is not null when 'withdraw' then withdraws_proposal_id is not null
    else scenario_id is not null end),
  check ((kind in ('join', 'leave')) = (business_process_id is not null)),
  check (product_id is null or kind in ('join', 'leave'))
);
create index on proposal_change (proposal_id);
create index on proposal_change (scenario_id);
create index on proposal_change (withdraws_proposal_id);

create table proposal_change_module (
  proposal_change_id bigint not null references proposal_change on delete cascade,
  module_id          text not null references module,
  implemented_in_id  bigint references module_version,
  primary key (proposal_change_id, module_id)
);
create index on proposal_change_module (module_id);

create table approver (
  id                     bigint generated always as identity primary key,
  proposal_id            text not null references proposal on delete cascade,
  person_id              text not null references person,
  team_responsibility_id bigint references team_responsibility,
  asked_by_id            text references person,
  request_ended_at       timestamptz,
  event_id               bigint not null default this_event() references event,
  check (num_nonnulls(team_responsibility_id, asked_by_id) = 1),
  check (request_ended_at is null or asked_by_id is not null)
);
create unique index approver_once on approver (proposal_id, person_id, team_responsibility_id) where team_responsibility_id is not null;
create unique index approver_asked_once on approver (proposal_id, person_id) where asked_by_id is not null and request_ended_at is null;

create table approval (
  id                bigint generated always as identity primary key,
  approver_id       bigint not null references approver,
  given_by_id       text not null references person,
  answer            approval_answer not null,
  proposal_revision int not null,
  reason            text check (reason <> ''),
  given_at          timestamptz not null default now(),
  withdrawn_at      timestamptz,
  event_id          bigint not null default this_event() references event,
  check (answer = 'approved' or reason is not null),
  check (withdrawn_at is null or answer = 'objected')
);
create index on approval (approver_id);

create table impact (
  id                bigint generated always as identity primary key,
  proposal_id       text not null references proposal on delete cascade,
  proposal_revision int not null,
  scenario_id       text references scenario,
  module_id         text references module,
  result            impact_result not null,
  reason            text not null check (reason <> ''),
  event_id          bigint not null default this_event() references event,
  check (num_nonnulls(scenario_id, module_id) = 1)
);
create index on impact (proposal_id);

create table impact_confirmation (
  impact_id bigint not null references impact on delete cascade,
  person_id text not null references person,
  event_id  bigint not null default this_event() references event,
  primary key (impact_id, person_id)
);

-- Added: what an agent searched for beyond the links, and what Loom gave it. So approvers see whether anyone looked.
create table impact_search (
  id                bigint generated always as identity primary key,
  proposal_id       text not null references proposal on delete cascade,
  proposal_revision int not null,
  effect            text not null check (effect <> ''),   -- what people will notice, in a sentence
  closest           text[] not null,                      -- IDs of the scenarios that came first
  event_id          bigint not null default this_event() references event
);
create index on impact_search (proposal_id);

create table finding (
  id                 bigint generated always as identity primary key,
  proposal_id        text not null references proposal on delete cascade,
  kind               finding_kind not null,
  scenario_id        text references scenario,
  other_scenario_id  text references scenario,
  description        text not null check (description <> ''),
  state              finding_state not null default 'open',
  dismissed_by_id    text references person,
  dismissed_reason   text,
  dismissed_revision int,
  settled_event_id   bigint references event,            -- Added: who settled it, and when
  event_id           bigint not null default this_event() references event,
  check (kind = 'question' or scenario_id is not null),
  check ((other_scenario_id is not null) = (kind in ('overlap', 'contradiction'))),
  check (case when state = 'dismissed' then dismissed_reason <> '' and dismissed_revision is not null and dismissed_by_id is not null else dismissed_by_id is null end)
);
create index on finding (proposal_id);

-- ---- User needs

create table user_need (
  id             text primary key,
  name           text not null check (name <> ''),       -- Added
  text           text not null check (text <> ''),
  why            text not null check (why <> ''),
  team_id        text references team,
  recorded_by_id text not null references person,
  recorded_at    timestamptz not null default now(),
  event_id       bigint not null default this_event() references event
);
create index user_need_words on user_need using gin (text gin_trgm_ops);

create table user_need_process (
  user_need_id        text not null references user_need,
  business_process_id text not null references business_process,
  event_id            bigint not null default this_event() references event,
  primary key (user_need_id, business_process_id)
);

create table user_need_decline (
  user_need_id     text not null references user_need,
  product_owner_id text not null references person,
  reason           text not null check (reason <> ''),
  event_id         bigint not null default this_event() references event,
  primary key (user_need_id, product_owner_id)
);

create table user_need_answer (
  user_need_id       text not null references user_need,
  proposal_change_id bigint not null references proposal_change on delete cascade,
  event_id           bigint not null default this_event() references event,
  primary key (user_need_id, proposal_change_id)
);
create index on user_need_answer (proposal_change_id);

-- Added: needs that ask for the same, or that contradict another need or a scenario.
create table user_need_relation (
  user_need_id      text not null references user_need,
  other_need_id     text references user_need,
  other_scenario_id text references scenario,
  kind              text not null check (kind in ('similar', 'contradicts')),
  why               text not null check (why <> ''),
  event_id          bigint not null default this_event() references event,
  check (num_nonnulls(other_need_id, other_scenario_id) = 1),
  unique nulls not distinct (user_need_id, other_need_id, other_scenario_id)
);

-- ---- Delivery and evidence

create table audience (
  id          text primary key,
  product_id  text not null references product,
  users       text not null check (users <> ''),
  is_everyone boolean not null,
  description text not null default '',
  fictional   boolean not null default false,
  event_id    bigint not null default this_event() references event,
  unique (product_id, users)
);
create unique index audience_everyone on audience (product_id) where is_everyone;

create table in_effect (
  id                  bigint generated always as identity primary key,
  scenario_version_id bigint not null references scenario_version,
  business_process_id text not null references business_process,
  audience_id         text not null references audience,
  started_at          timestamptz not null default now(),
  ended_at            timestamptz,
  note                text not null default '',          -- Added: where it was seen
  event_id            bigint not null default this_event() references event
);
create index on in_effect (scenario_version_id);
create unique index in_effect_once on in_effect (scenario_version_id, business_process_id, audience_id) where ended_at is null;

create table in_effect_module (
  in_effect_id bigint not null references in_effect,
  module_id    text not null references module,
  primary key (in_effect_id, module_id)
);

create table evidence (
  id                         bigint generated always as identity primary key,
  proof_id                   bigint not null references proof,
  business_process_id        text not null references business_process,
  audience_id                text not null references audience,
  module_version_id          bigint references module_version,
  matches                    boolean not null,
  where_observed             text not null check (where_observed <> ''),
  observed_at                timestamptz not null default now(),
  source                     evidence_source not null,   -- where it really came from
  why_not_production         text check (why_not_production <> ''),
  conflicts_with_scenario_id text references scenario,
  observed                   text not null default '',   -- what happened
  event_id                   bigint not null default this_event() references event,
  check (conflicts_with_scenario_id is null or not matches),
  check (matches or observed <> ''),
  check (source = 'production' or why_not_production is not null)
);
create index on evidence (proof_id);

-- ---- Messages and work items

create type message_kind as enum ('question', 'answer', 'opinion');

create table message (
  id            bigint generated always as identity primary key,
  kind          message_kind not null,
  proposal_id   text not null references proposal on delete cascade,
  finding_id    bigint references finding on delete cascade,
  scenario_id   text references scenario,                -- if it is about one scenario of the proposal
  person_id     text references person,
  agent_id      text references agent,
  replies_to_id bigint references message on delete cascade,
  text          text not null check (text <> ''),
  sent_at       timestamptz not null default now(),
  event_id      bigint not null default this_event() references event,
  check (num_nonnulls(person_id, agent_id) = 1),
  check (num_nonnulls(finding_id, scenario_id) <= 1),
  check ((kind = 'answer') = (replies_to_id is not null))
);
create index on message (proposal_id);
create index on message (finding_id);

create table message_recipient (
  message_id bigint not null references message on delete cascade,
  person_id  text not null references person,
  primary key (message_id, person_id)
);

-- Added: what Loom told people. The concept has Loom work it out; here it is kept, to know what was seen.
create table notification (
  id        bigint generated always as identity primary key,
  person_id text not null references person,
  about     text not null,                               -- an ID
  body      text not null,
  seen_at   timestamptz,
  event_id  bigint not null default this_event() references event
);
create index on notification (person_id) where seen_at is null;

create table ticket (
  id                      bigint generated always as identity primary key,
  tracker_reference       text not null unique check (tracker_reference <> ''),
  is_closed               boolean not null,
  needs_no_scenario_by_id text references person,
  no_scenario_reason      text not null default '',      -- Added, like the rest
  title                   text not null,
  url                     text not null default '',
  team_id                 text references team,
  differs                 text not null default '',      -- how it describes something else than its scenario
  event_id                bigint not null default this_event() references event
);

create table ticket_reference (
  id                 bigint generated always as identity primary key,
  ticket_id          bigint not null references ticket on delete cascade,
  proposal_change_id bigint references proposal_change,
  scenario_id        text references scenario,
  event_id           bigint not null default this_event() references event,
  check (num_nonnulls(proposal_change_id, scenario_id) = 1),
  unique nulls not distinct (ticket_id, proposal_change_id, scenario_id)
);
create index on ticket_reference (proposal_change_id);
create index on ticket_reference (scenario_id);

-- ---- Search. Added

create table version_search (
  scenario_version_id bigint primary key references scenario_version on delete cascade,
  opening             text not null,      -- title, situation, and main outcome: compared to find overlaps
  words               tsvector not null   -- everything the version says
);
create index version_search_opening on version_search using gin (opening gin_trgm_ops);
create index version_search_words on version_search using gin (words);

-- Versions of different scenarios with nearly the same wording. Each pair is compared when the text of one changes.
-- The most alike pair of the first 15 real scenarios, which do not overlap, reaches 0.54.
create table version_alike (
  version_a bigint not null references scenario_version on delete cascade,
  version_b bigint not null references scenario_version on delete cascade,
  primary key (version_a, version_b),
  check (version_a < version_b)
);
create index on version_alike (version_b);
