-- What the later parts change about versions, and which of their tables are only added to. Can be run again.

-- A proposal can be agreed again, after the version it was built on was given up.
alter table decision drop constraint if exists decision_proposal_id_key;
alter table version_state drop constraint if exists version_state_state_check;
alter table version_state add constraint version_state_state_check
  check (state in ('proposed', 'agreed', 'in_effect', 'superseded', 'retired', 'overtaken', 'switched_off', 'withdrawn'));

create or replace view version_now as
select v.*, d.number, coalesce(nullif(s.state, 'proposed'), case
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
left join lateral (select max(number) as number from decision_version where version_id = v.id) d on true;

create or replace view scenario_now as
select distinct on (v.scenario_id) v.*
from version_now v
order by v.scenario_id,
  array_position(array['in_effect', 'agreed', 'overtaken', 'switched_off', 'proposed', 'retired', 'superseded', 'withdrawn', 'revised'], v.state),
  v.id desc;

do $$
declare t text;
begin
  foreach t in array array[
    'point_dismissal', 'need_answer', 'need_link', 'rollout_step', 'switch', 'module_version_effect', 'implementation', 'adoption',
    'withdrawal', 'decision_review', 'contract_effect', 'ticket_without_scenario'
  ] loop
    execute format('create or replace trigger history before update or delete on %I for each row execute function refuse_change()', t);
  end loop;
end $$;
