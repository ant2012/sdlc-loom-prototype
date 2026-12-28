-- What follows from the tables, as views, and what may never change, as triggers. Setup runs it again on every start of an existing database.

drop trigger if exists alike on version_search;
drop view if exists change_to_give_up, change_done, contract_version_now, version_text, version_wrong, version_link, version_team, process_responsibility, version_module, version_process, version_product, scenario_now, version_now, link, item, need_state, event_by cascade;

-- ---- Who sees what

/* A draft is seen only by its author, and by agents acting for them. src/db.ts says who is looking. */
create or replace function sees(author text) returns boolean language sql stable as $$
  select author = any(string_to_array(coalesce(current_setting('loom.viewer', true), ''), ' '))
$$;

-- Who did something. For an agent, also for whom.
create view event_by as
select e.id, e.at, e.action, e.about, e.detail, a.name as agent, coalesce(e.person_id, a.person_id, a.team_id) as acts_for
from event e left join agent a on a.id = e.agent_id;

-- ---- Everything that has an ID, and how it is related

create view item as
select id, 'domain' as kind, name, description, fictional, null::team_type as team_type, event_id from business_domain
union all select id, 'product', name, description, fictional, null, event_id from product
union all select id, 'process', name, description, fictional, null, event_id from business_process
union all select id, 'person', name, description, fictional, null, event_id from person
union all select id, 'team', name, description, fictional, type, event_id from team
union all select id, 'system', name, description, fictional, null, event_id from system
union all select id, 'module', name, description, fictional, null, event_id from module
union all select id, 'contract', name, description, false, null, event_id from contract
union all select id, 'audience', users, description, fictional, null, event_id from audience
union all select id, 'need', name, '', false, null, event_id from user_need
union all select id, 'proposal', title, '', false, null, event_id from proposal where state <> 'draft' or sees(author_id)
union all select s.id, 'scenario', s.name, '', false, null, s.event_id from scenario s where exists (
  select from scenario_version v join proposal_change c on c.scenario_version_id = v.id join proposal p on p.id = c.proposal_id
  where v.scenario_id = s.id and (p.state <> 'draft' or sees(p.author_id)));

create view link as
select 'parent_of' as kind, business_domain_id as from_id, id as to_id, event_id from product
union all select 'parent_of', parent_process_id, id, event_id from business_process where parent_process_id is not null
union all select 'parent_of', parent_team_id, id, event_id from team where parent_team_id is not null
union all select 'sold_with', dependent_product_id, parent_product_id, event_id from product_sold_with
union all select 'serves', business_process_id, product_id, event_id from process_product
union all select 'consists_of', system_id, id, event_id from module
union all select 'exposes', module_id, id, event_id from contract
union all select 'has_stake', team_id, business_process_id, event_id from stake
union all select r.kind::text, r.team_id, coalesce(r.product_id, r.business_process_id, r.module_id), r.event_id from team_responsibility r where r.ended_at is null
union all select case r.approves_for when 'delivers' then 'leads' when 'owns' then 'product_owner_in' else 'member_of' end, m.person_id, m.team_id, m.event_id from team_member m join role r on r.id = m.role_id
-- What the latest version of a module needs.
union all select 'depends_on', v.module_id, d.depends_on_module_id, d.event_id from module_dependency d join module_version v on v.id = d.module_version_id
  where v.id = (select max(id) from module_version x where x.module_id = v.module_id)
union all select distinct 'uses', v.module_id, c.contract_id, min(u.event_id) from contract_use u join module_version v on v.id = u.module_version_id join contract_version c on c.id = u.contract_version_id
  where v.id = (select max(id) from module_version x where x.module_id = v.module_id) group by 2, 3;

/* The team responsible for a process is that of the nearest process above it, for each kind of responsibility on its own. */
create view process_responsibility as
with recursive up as (
  select id as process, id as at, parent_process_id as parent, 0 as depth from business_process
  union all select up.process, b.id, b.parent_process_id, up.depth + 1 from up join business_process b on b.id = up.parent),
near as (
  select up.process, r.id, r.kind, r.team_id, up.depth, min(up.depth) over (partition by up.process, r.kind) as nearest
  from up join team_responsibility r on r.business_process_id = up.at and r.ended_at is null)
select process as business_process_id, id as team_responsibility_id, kind, team_id from near where depth = nearest;

-- ---- Versions

/* Where each version stands. Nothing of it is recorded: it follows from its proposal, from what is in effect, and from newer versions. */
create view version_now as
select v.id, v.scenario_id, c.proposal_id, c.id as change_id, c.behavior, v.previous_version_id as based_on, v.name as title, v.situation, v.number, v.event_id, p.agreed_at, c.rebased,
  case
    when p.state in ('draft', 'open') then 'proposed'
    -- What everyone already gets stays, also if the rest of its proposal is given up.
    when p.state = 'withdrawn' and coalesce(e.running, 0) = 0 then 'withdrawn'
    when e.running > 0 then case when e.covered >= (select count(*) from process_scenario_product x where x.scenario_id = v.scenario_id) then 'in_effect' else 'partly_in_effect' end
    when exists (select from scenario_version n where n.scenario_id = v.scenario_id and n.number > v.number
      and (exists (select from proposal_change nc join proposal np on np.id = nc.proposal_id where nc.scenario_version_id = n.id and np.state = 'agreed')
        or exists (select from in_effect ni where ni.scenario_version_id = n.id and ni.ended_at is null))) then 'superseded'
    when exists (select from proposal_change r join proposal rp on rp.id = r.proposal_id where r.scenario_id = v.scenario_id and r.kind = 'retire' and rp.state = 'agreed') then 'retired'
    when e.ever > 0 then 'switched_off'
    else 'agreed' end as state
from scenario_version v
join proposal_change c on c.scenario_version_id = v.id
join proposal p on p.id = c.proposal_id
left join lateral (
  select count(*) as ever, count(*) filter (where i.ended_at is null) as running,
    count(distinct (i.business_process_id, a.product_id)) filter (where i.ended_at is null and a.is_everyone and s.scenario_id is not null) as covered
  from in_effect i join audience a on a.id = i.audience_id
  left join process_scenario_product s on s.scenario_id = v.scenario_id and s.business_process_id = i.business_process_id and s.product_id = a.product_id
  where i.scenario_version_id = v.id) e on p.agreed_at is not null and p.state <> 'open'
where p.state <> 'draft' or sees(p.author_id);

-- The version to show for each scenario: in effect, else agreed, else the latest proposed one.
create view scenario_now as
select distinct on (v.scenario_id) v.*
from version_now v
order by v.scenario_id,
  array_position(array['in_effect', 'partly_in_effect', 'agreed', 'switched_off', 'proposed', 'retired', 'superseded', 'withdrawn'], v.state),
  v.number desc nulls last, v.id desc;

/* Which processes expect a scenario, and for which products. For a version that is not decided, as its proposal would have it. */
create view version_process as
select v.id as version_id, s.business_process_id, s.position
from scenario_version v join proposal_change c on c.scenario_version_id = v.id join proposal p on p.id = c.proposal_id
join process_scenario s on s.scenario_id = v.scenario_id
where p.state not in ('draft', 'open') or not exists (
  select from proposal_change l where l.proposal_id = p.id and l.kind = 'leave' and l.scenario_id = v.scenario_id and l.business_process_id = s.business_process_id and l.product_id is null)
union
select v.id, j.business_process_id, min(j.position)
from scenario_version v join proposal_change c on c.scenario_version_id = v.id join proposal p on p.id = c.proposal_id
join proposal_change j on j.proposal_id = p.id and j.kind = 'join' and j.scenario_id = v.scenario_id
where p.state <> 'agreed' and not exists (select from process_scenario s where s.scenario_id = v.scenario_id and s.business_process_id = j.business_process_id)
group by 1, 2;

create view version_product as
select v.id as version_id, s.business_process_id, s.product_id
from scenario_version v join proposal_change c on c.scenario_version_id = v.id join proposal p on p.id = c.proposal_id
join process_scenario_product s on s.scenario_id = v.scenario_id
where p.state not in ('draft', 'open') or not exists (
  select from proposal_change l where l.proposal_id = p.id and l.kind = 'leave' and l.scenario_id = v.scenario_id and l.business_process_id = s.business_process_id
    and (l.product_id is null or l.product_id = s.product_id))
union
select v.id, j.business_process_id, s.product_id
from scenario_version v join proposal_change c on c.scenario_version_id = v.id join proposal p on p.id = c.proposal_id
join proposal_change j on j.proposal_id = p.id and j.kind = 'join' and j.scenario_id = v.scenario_id
join process_product s on s.business_process_id = j.business_process_id and (j.product_id is null or j.product_id = s.product_id)
where p.state <> 'agreed';

/* The modules named with the version, or with a later move, until the next version. */
create view version_module as
with moved as (
  select distinct on (v.id) v.id, mc.id as change_id
  from proposal_change mc join proposal mp on mp.id = mc.proposal_id
  join scenario_version v on v.scenario_id = mc.scenario_id join proposal_change c on c.scenario_version_id = v.id join proposal p on p.id = c.proposal_id
  where mc.kind = 'move' and p.state = 'agreed' and mp.state = 'agreed' and mp.agreed_at >= p.agreed_at
    and not exists (select from scenario_version n join proposal_change nc on nc.scenario_version_id = n.id join proposal np on np.id = nc.proposal_id
      where n.scenario_id = v.scenario_id and n.number > v.number and np.state = 'agreed' and np.agreed_at <= mp.agreed_at)
  order by v.id, mp.agreed_at desc, mc.id desc)
select c.scenario_version_id as version_id, m.module_id, m.implemented_in_id, m.proposal_change_id
from proposal_change c join proposal_change_module m on m.proposal_change_id = c.id
where c.scenario_version_id is not null and not exists (select from moved where moved.id = c.scenario_version_id)
union all select moved.id, m.module_id, m.implemented_in_id, m.proposal_change_id from moved join proposal_change_module m on m.proposal_change_id = moved.change_id;

/* Business ops teams that have to do something for it: they deliver one of its processes, and an outcome depends on work done by people. */
create view version_team as
select distinct o.scenario_version_id as version_id, r.team_id
from version_outcome o join proof f on f.outcome_id = o.outcome_id and f.by_people
join version_process s on s.version_id = o.scenario_version_id
join process_responsibility r on r.business_process_id = s.business_process_id and r.kind = 'delivers';

create view version_link as
select version_id, 'process' as kind, business_process_id as item_id, position from version_process
union all select version_id, 'module', module_id, null from version_module
union all select version_id, 'team', team_id, null from version_team
union all select scenario_version_id, 'refers_to', depends_on_scenario_id, null from scenario_dependency;

-- A doubt holds for every version of the scenario that still says the same. When the words change, it is over.
create view version_wrong as
select distinct o.scenario_version_id as version_id, o.outcome_id, d.id, d.why, d.event_id
from outcome_doubt d join outcome doubted on doubted.id = d.outcome_id
join version_outcome at on at.outcome_id = d.outcome_id join scenario_version av on av.id = at.scenario_version_id
join scenario_version v on v.scenario_id = av.scenario_id
join version_outcome o on o.scenario_version_id = v.id
join outcome says on says.id = o.outcome_id and says.situation is not distinct from doubted.situation and says.expected_outcome = doubted.expected_outcome
where d.closed_by_id is null;

/* A version of a contract counts once its proposal is agreed, or if it needed none. It is gone once a released module version no longer has it. */
create view contract_version_now as
select v.*, c.proposal_id, c.id as change_id, coalesce(p.state = 'agreed', true) as counts, v.dropped_in_id is not null as gone
from contract_version v left join proposal_change c on c.contract_version_id = v.id left join proposal p on p.id = c.proposal_id
where coalesce(p.state <> 'draft' or sees(p.author_id), true);

/* The changes of agreed proposals that everyone has got. A replaced version was in effect before. */
create view change_done as
select c.id from proposal_change c join proposal p on p.id = c.proposal_id left join version_now v on v.id = c.scenario_version_id
where p.agreed_at is not null and p.state in ('agreed', 'withdrawn') and case c.kind
  when 'withdraw' then true
  when 'contract' then exists (select from contract_version k where k.id = c.contract_version_id and (k.added_in_id is not null or exists (select from contract_use u where u.contract_version_id = k.id)))
  when 'retire' then not exists (select from in_effect i join scenario_version x on x.id = i.scenario_version_id where x.scenario_id = c.scenario_id and i.ended_at is null)
  when 'move' then not exists (select from proposal_change_module m where m.proposal_change_id = c.id and not exists (
    select from module_version b where b.module_id = m.module_id and b.id >= m.implemented_in_id and b.released_at is not null))
  when 'join' then not exists (
    select from process_scenario_product s where s.scenario_id = c.scenario_id and s.business_process_id = c.business_process_id and s.product_id = coalesce(c.product_id, s.product_id)
      and not exists (select from in_effect i join scenario_version x on x.id = i.scenario_version_id join audience a on a.id = i.audience_id
        where x.scenario_id = c.scenario_id and i.business_process_id = s.business_process_id and a.product_id = s.product_id and a.is_everyone and i.ended_at is null))
  when 'leave' then not exists (
    select from in_effect i join scenario_version x on x.id = i.scenario_version_id join audience a on a.id = i.audience_id
    where x.scenario_id = c.scenario_id and i.business_process_id = c.business_process_id and a.product_id = coalesce(c.product_id, a.product_id) and i.ended_at is null)
  else v.state = 'in_effect' or v.state = 'superseded' and exists (select from in_effect i where i.scenario_version_id = v.id) end;

/* What can still be given up: not everyone has got it, and no newer version took its place before they did. */
create view change_to_give_up as
select c.id from proposal_change c join proposal p on p.id = c.proposal_id left join version_now v on v.id = c.scenario_version_id
where p.state = 'agreed' and c.id not in (select id from change_done) and v.state is distinct from 'superseded';

-- ---- Search

create view version_text as
select v.id as scenario_version_id,
  v.name || ' ' || v.situation || ' ' || max(s.expected_outcome) filter (where o.number = 0) as opening,
  to_tsvector('english', v.name || ' ' || v.situation || ' ' || string_agg(coalesce(s.situation, '') || ' ' || s.expected_outcome, ' ')) as words
from scenario_version v join version_outcome o on o.scenario_version_id = v.id join outcome s on s.id = o.outcome_id
group by v.id;

create or replace function find_alike(added bigint) returns void language sql set pg_trgm.similarity_threshold = 0.55 as $$
  insert into version_alike
  select least(v.id, o.id), greatest(v.id, o.id)
  from version_search t join scenario_version v on v.id = t.scenario_version_id
  join version_search s on s.opening % t.opening join scenario_version o on o.id = s.scenario_version_id
  where t.scenario_version_id = added and o.scenario_id <> v.scenario_id
  on conflict do nothing
$$;

create or replace function on_version_search() returns trigger language plpgsql as $$
begin
  perform find_alike(new.scenario_version_id);
  return null;
end $$;

-- A database without the index gets it here. Only proposals that are not decided yet are asked about, so only they are compared.
insert into version_search select * from version_text where scenario_version_id not in (select scenario_version_id from version_search) and opening is not null;
select find_alike(c.scenario_version_id) from proposal_change c join proposal p on p.id = c.proposal_id
where p.state in ('draft', 'open') and c.scenario_version_id is not null and not exists (select from version_alike a where c.scenario_version_id in (a.version_a, a.version_b));
create trigger alike after insert on version_search for each row execute function on_version_search();

-- ---- What never changes

/* Rows are only added. The arguments name the columns that can be filled in later. */
create or replace function keep_history() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    -- A draft nobody else has seen can be deleted with everything in it.
    if coalesce(current_setting('loom.deleting_draft', true), '') = 'on' then return old; end if;
  elsif to_jsonb(new) - coalesce(tg_argv, '{}') = to_jsonb(old) - coalesce(tg_argv, '{}') then
    return new;
  end if;
  raise exception 'Rows of % are never changed or deleted', tg_table_name;
end $$;

/* What people agreed to stays as it was. Until then, the author can change it. */
create or replace function keep_agreed() returns trigger language plpgsql as $$
declare
  version bigint;
begin
  if tg_table_name = 'scenario_version' then
    if old.number is null or (tg_op = 'UPDATE' and (new.number is null or to_jsonb(new) = to_jsonb(old))) then
      return case tg_op when 'DELETE' then old else new end;
    end if;
  else
    version := case tg_op when 'DELETE' then old.scenario_version_id else new.scenario_version_id end;
    if not exists (select from scenario_version v where v.id = version and v.number is not null) then
      return case tg_op when 'DELETE' then old else new end;
    end if;
  end if;
  raise exception 'Rows of % are never changed or deleted once agreed', tg_table_name;
end $$;

do $$
declare
  t record;
begin
  for t in select * from (values
    ('event', ''), ('outcome', ''), ('outcome_product', ''), ('outcome_source', ''), ('proof', ''), ('impact', ''), ('impact_confirmation', ''), ('impact_search', ''),
    ('message', '''proposal_id'''), ('message_recipient', ''), ('evidence', ''), ('approval', '''withdrawn_at'''),
    ('outcome_doubt', '''closed_by_id'', ''closed_reason'', ''outcome_id''')) x(name, later)
  loop
    execute format('create or replace trigger history before update or delete on %I for each row execute function keep_history(%s)', t.name, t.later);
  end loop;
  for t in select unnest(array['version_outcome', 'scenario_dependency', 'version_check', 'outcome_next']) as name loop
    execute format('create or replace trigger agreed before insert or update or delete on %I for each row execute function keep_agreed()', t.name);
  end loop;
  create or replace trigger agreed before update or delete on scenario_version for each row execute function keep_agreed();
end $$;
