-- The text to search, and the indexes a large Loom needs. Setup runs this on a new database, and again on one made before.

create table if not exists version_search (
  version_id bigint primary key references version,
  opening    text not null,      -- title, situation, and expected outcome: compared to find overlaps
  words      tsvector not null   -- everything the version says
);

create or replace view version_text as
select v.id as version_id,
  v.title || ' ' || v.situation || ' ' || max(s.result) filter (where vs.key = 'outcome') as opening,
  to_tsvector('english', v.title || ' ' || v.situation || ' ' || string_agg(s.condition || ' ' || s.result, ' ')) as words
from version v join version_statement vs on vs.version_id = v.id join statement s on s.id = vs.statement_id
group by v.id;

insert into version_search select * from version_text where version_id not in (select version_id from version_search);

create index if not exists version_search_opening on version_search using gin (opening gin_trgm_ops);
create index if not exists version_search_words on version_search using gin (words);
create index if not exists version_proposal on version (proposal_id);
create index if not exists proposal_item_scenario on proposal_item (scenario_id);
create index if not exists impact_proposal on impact (proposal_id);
create index if not exists approval_proposal on approval (proposal_id);
create index if not exists decision_version_version on decision_version (version_id);
create index if not exists version_statement_statement on version_statement (statement_id);
create index if not exists event_about on event (about);
