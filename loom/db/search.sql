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

create index if not exists version_search_opening on version_search using gin (opening gin_trgm_ops);

-- Versions of different scenarios with nearly the same wording. A version never changes, so each pair is compared once, when the later one is added.
-- The most alike pair of the first 15 real scenarios, which do not overlap, reaches 0.54.
create table if not exists version_alike (
  version_a bigint not null references version,
  version_b bigint not null references version,
  primary key (version_a, version_b),
  check (version_a < version_b)
);
create index if not exists version_alike_b on version_alike (version_b);

create or replace function find_alike(added bigint) returns void language sql set pg_trgm.similarity_threshold = 0.55 as $$
  insert into version_alike
  select least(v.id, o.id), greatest(v.id, o.id)
  from version_search t join version v on v.id = t.version_id
  join version_search s on s.opening % t.opening join version o on o.id = s.version_id
  where t.version_id = added and o.scenario_id <> v.scenario_id
  on conflict do nothing
$$;

create or replace function on_version_search() returns trigger language plpgsql as $$
begin
  perform find_alike(new.version_id);
  return null;
end $$;

-- A database made before gets its missing texts. Only drafts that are not decided yet are asked about, so only they are compared.
drop trigger if exists alike on version_search;
insert into version_search select * from version_text where version_id not in (select version_id from version_search);
select find_alike(v.id) from version v join proposal p on p.id = v.proposal_id where p.state in ('draft', 'open');
create trigger alike after insert on version_search for each row execute function on_version_search();

create index if not exists version_search_words on version_search using gin (words);
create index if not exists version_proposal on version (proposal_id);
create index if not exists proposal_item_scenario on proposal_item (scenario_id);
create index if not exists impact_proposal on impact (proposal_id);
create index if not exists approval_proposal on approval (proposal_id);
create index if not exists decision_version_version on decision_version (version_id);
create index if not exists version_statement_statement on version_statement (statement_id);
create index if not exists event_about on event (about);
