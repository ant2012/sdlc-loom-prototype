// Moves the data of a Loom from before the model of the concept into the new tables. It runs once, and the old tables stay in a schema of their own.
import { rows, type Tx } from './db.ts';
import { syncOne } from './findings.ts';
import { syncApprovers } from './proposals.ts';

const old = 'before_concept_model';

/** What goes into the tables. The rules are not there yet, so nothing refuses it, and every row keeps the action that made it. */
export async function moveData(tx: Tx, addRoles: () => Promise<unknown>) {
  const run = (sql: string) => tx.query(sql.replaceAll('old.', `${old}.`));
  // No Loom has used these yet, so nothing here moves them.
  for (const table of ['adoption', 'conflict', 'contract_change', 'contract_effect', 'contract_use', 'contract_version', 'decision_review', 'delegation', 'implementation', 'leftover', 'looks_wrong_closing', 'module_version', 'module_version_effect',
    'need_answer', 'overlap_dismissal', 'point_dismissal', 'request', 'rollout_step', 'switch', 'ticket_without_scenario', 'withdrawal']) {
    if ((await rows(tx, `select from ${old}.${table} limit 1`)).length) throw new Error(`The table ${table} has data that this move does not know. Nothing was changed.`);
  }
  // Statements that people see now: of what is in effect, and of the latest revision of what is proposed. Earlier revisions are in the detail of the actions.
  await run(`
    create temp table live on commit drop as
    select v.*, p.state as proposal_state, p.scenario_kind, p.revision, p.event_id as proposal_event, d.number, s.event_id as in_effect_event
    from old.version v join old.proposal p on p.id = v.proposal_id left join old.decision_version d on d.version_id = v.id
    left join lateral (select min(event_id) as event_id from old.version_state x where x.version_id = v.id and x.state = 'in_effect') s on true
    where s.event_id is not null or v.id = (select max(id) from old.version x where x.scenario_id = v.scenario_id and x.proposal_id = v.proposal_id);
    create temp table said on commit drop as
    select x.version_id, x.statement_id, x.position, s.product_id from old.version_statement x join old.statement s on s.id = x.statement_id where x.version_id in (select id from live)`);
  await run("select setval('item_number', (select last_value from old.item_number))");

  // ---- Who did what
  await run(`
    create temp table actor on commit drop as
    select agent, acts_for, 'AG-' || nextval('item_number') as id, min(id) as event_id from old.event where agent is not null group by agent, acts_for order by min(id);
    insert into event (id, at, person_id, agent_id, action, about, detail) overriding system value
      select e.id, e.at, case when e.agent is null then e.acts_for end, a.id, e.action, coalesce((select proposal_id from old.decision d where d.id = e.about), e.about), e.detail
      from old.event e left join actor a on a.agent = e.agent and a.acts_for = e.acts_for order by e.id;
    select setval(pg_get_serial_sequence('event', 'id'), (select max(id) from event));
    insert into event (action, detail) values ('upgrade', '{"to": "the detailed model of the concept"}');
    select set_config('loom.event', (select max(id) from event)::text, true)`);
  await addRoles();
  const kind = (k: string) => `from old.item i where kind = '${k}' order by event_id, length(id), id`;
  await run(`insert into person (id, name, description, fictional, event_id) select id, name, description, fictional, event_id ${kind('person')};
    insert into agent (id, name, person_id, team_id, event_id) select id, agent, (select id from person p where p.id = acts_for), (select id from old.item t where t.id = acts_for and t.kind = 'team'), event_id from actor`);

  // ---- The company
  await run(`
    insert into business_domain (id, name, description, fictional, event_id) select id, name, description, fictional, event_id ${kind('domain')};
    insert into product (id, business_domain_id, name, description, fictional, event_id)
      select id, (select from_id from old.link l where l.kind = 'parent_of' and l.to_id = i.id and l.ended_event is null limit 1), name, description, fictional, event_id ${kind('product')};
    insert into audience (id, product_id, users, is_everyone, fictional) select 'AU-' || nextval('item_number'), id, 'Everyone', true, fictional from product order by length(id), id;
    insert into business_process (id, name, description, fictional, event_id) select id, name, description, fictional, event_id ${kind('process')};
    update business_process b set parent_process_id = l.from_id, position = null from old.link l where l.kind = 'parent_of' and l.to_id = b.id and l.ended_event is null and l.from_id in (select id from business_process);
    insert into process_product select from_id, to_id, min(event_id) from old.link where kind = 'serves' and ended_event is null group by 1, 2;
    insert into system (id, name, description, fictional, event_id) select id, name, description, fictional, event_id ${kind('system')};
    insert into module (id, system_id, name, description, fictional, event_id)
      select id, (select from_id from old.link l where l.kind = 'consists_of' and l.to_id = i.id and l.ended_event is null limit 1), name, description, fictional, event_id ${kind('module')};
    insert into uncovered_part (business_process_id, module_id, description, event_id)
      select (select id from business_process where id = item_id), (select id from module where id = item_id), description, event_id from old.uncovered_part u order by u.id`);

  // Everything was described from one version, which is in production.
  await run(`
    insert into module_version (module_id, name, released_at, event_id)
      select m.id, coalesce((select seen_on from old.evidence e where e.module_id = m.id and e.kind = 'run' group by 1 order by count(*) desc limit 1),
                            (select seen_on from old.evidence where kind = 'run' group by 1 order by count(*) desc limit 1), 'first described'), e.at, e.id
      from module m join event e on e.id = m.event_id order by length(m.id), m.id;
    insert into module_dependency select v.id, l.to_id, min(l.event_id) from old.link l join module_version v on v.module_id = l.from_id where l.kind = 'depends_on' and l.ended_event is null group by 1, 2;
    insert into contract (id, module_id, kind, name, description, event_id)
      select id, (select from_id from old.link l where l.kind = 'exposes' and l.to_id = i.id limit 1), case when name ilike '%event%' then 'event' else 'api' end::contract_kind, name, description, event_id ${kind('contract')};
    insert into contract_version (contract_id, number, promise, event_id) select id, 1, coalesce(nullif(description, ''), name), event_id from contract order by length(id), id;
    insert into contract_use select v.id, c.id, min(l.event_id) from old.link l join module_version v on v.module_id = l.from_id join contract_version c on c.contract_id = l.to_id where l.kind = 'uses' and l.ended_event is null group by 1, 2`);

  // ---- People. Only teams are responsible now, so everyone who approved something gets a team for it.
  await run(`
    insert into team (id, name, type, description, fictional, event_id) select id, name, team_type::team_type, description, fictional, event_id ${kind('team')};
    insert into team_member (team_id, person_id, role_id, event_id)
      select l.to_id, l.from_id, r.id, l.event_id from old.link l join role r on r.name = case l.kind when 'leads' then 'Team lead' else 'Member' end
      where l.kind in ('leads', 'member_of') and l.ended_event is null order by l.id;
    create temp table owner_team on commit drop as
      select person, 'TE-' || nextval('item_number') as team from (select from_id as person, min(id) as first from old.link where kind = 'approves' and ended_event is null group by 1 order by 2) x;
    insert into team (id, name, description, fictional)
      select o.team, initcap(left(about, 1)) || substr(about, 2) || case when p.fictional then ' (fictional)' else '' end, 'Owns products and business processes', p.fictional
      from owner_team o join person p on p.id = o.person cross join lateral (select coalesce(substring(p.description from '^Product owner for (.+)$'), 'Team of ' || p.name) as about) a;
    insert into team_member (team_id, person_id, role_id) select o.team, o.person, r.id from owner_team o cross join role r where r.name in ('Product owner', 'Team lead') order by o.team, r.id;
    insert into team_responsibility (team_id, kind, product_id, business_process_id, event_id)
      select o.team, 'owns', (select id from product where id = l.to_id), (select id from business_process where id = l.to_id), l.event_id
      from old.link l join owner_team o on o.person = l.from_id where l.kind = 'approves' and l.ended_event is null order by l.id;
    insert into team_responsibility (team_id, kind, business_process_id, module_id, event_id)
      select l.from_id, 'delivers', (select id from business_process where id = l.to_id), m.id, l.event_id
      from old.link l left join module m on l.to_id in (m.id, m.system_id) where l.kind = 'delivers' and l.ended_event is null order by l.id, length(m.id), m.id;
    insert into stake select from_id, to_id, min(event_id) from old.link where kind = 'has_stake' and ended_event is null and from_id in (select id from team) and to_id in (select id from business_process) group by 1, 2`);

  // ---- Proposals. An agreed one is the decision.
  await run(`
    insert into proposal (id, title, author_id, drafted_by_agent_id, state, revision, rationale, rejected_alternatives, agreed_at, withdrawn_reason, usual_behavior, source_base, event_id)
      select p.id, i.name, e.acts_for, n.agent_id, p.state::proposal_state, p.revision, coalesce(d.why, p.why), nullif(coalesce(d.alternatives, p.alternatives), ''), de.at, nullif(p.state_reason, ''),
        case p.scenario_kind when 'existing' then 'existing' else 'changed' end::behavior_kind, p.source_base, p.event_id
      from old.proposal p join old.item i on i.id = p.id join old.event e on e.id = p.event_id join event n on n.id = p.event_id
      left join old.decision d on d.proposal_id = p.id left join old.event de on de.id = d.event_id order by p.event_id, length(p.id), p.id`);

  // ---- Scenarios
  await run(`
    insert into scenario (id, name, event_id) select id, name, event_id ${kind('scenario')};
    insert into scenario_version (id, scenario_id, number, previous_version_id, name, situation, event_id) overriding system value
      select id, scenario_id, number, based_on, title, situation, event_id from live order by id;
    select setval(pg_get_serial_sequence('scenario_version', 'id'), (select max(id) from old.version));
    insert into outcome (id, situation, expected_outcome, event_id) overriding system value
      select id, nullif(condition, ''), result, event_id from old.statement where id in (select statement_id from said) order by id;
    select setval(pg_get_serial_sequence('outcome', 'id'), (select max(id) from old.statement));
    insert into version_outcome select version_id, statement_id, position from said;
    insert into outcome_product select distinct statement_id, product_id from said where position > 0 and product_id is not null;
    insert into version_check select version_id, looked_for, finding from old.version_check where version_id in (select id from live);
    insert into version_step select version_id, position, who, does, receiver, source from old.version_step where version_id in (select id from live);
    insert into version_branch select b.version_id, b.statement_id, b.at_step, b.goes, b.back_to from old.version_branch b join said s using (version_id, statement_id);
    insert into version_next select version_id, scenario_id, condition from old.version_next where version_id in (select id from live);
    insert into scenario_dependency select version_id, item_id from old.version_link where kind = 'refers_to' and version_id in (select id from live)`);
  // A main outcome for one product meant the whole scenario.
  await run(`
    insert into process_scenario (business_process_id, scenario_id, position, event_id)
      select k.item_id, l.scenario_id, k.position, l.event_id from old.version_link k join live l on l.id = k.version_id where k.kind = 'process' and l.in_effect_event is not null;
    insert into process_scenario_product (business_process_id, scenario_id, product_id, event_id)
      select s.business_process_id, s.scenario_id, p.product_id, s.event_id from process_scenario s join process_product p on p.business_process_id = s.business_process_id
      join live l on l.scenario_id = s.scenario_id and l.in_effect_event is not null join said m on m.version_id = l.id and m.position = 0
      where m.product_id is null or m.product_id = p.product_id`);
  await run(`
    insert into proposal_change (proposal_id, kind, behavior, scenario_version_id, revised_in, reason, event_id)
      select l.proposal_id, i.action::change_kind, case l.scenario_kind when 'existing' then 'existing' else 'changed' end::behavior_kind, l.id, l.revision, i.reason, i.event_id
      from live l join old.proposal_item i on i.proposal_id = l.proposal_id and i.scenario_id = l.scenario_id and i.dropped_event is null order by i.id;
    insert into proposal_change_module (proposal_change_id, module_id)
      select c.id, k.item_id from proposal_change c join old.version_link k on k.version_id = c.scenario_version_id and k.kind = 'module'`);

  // ---- What was read, what was seen, and what looks wrong
  await run(`
    insert into outcome_source (outcome_id, where_read, module_version_id, other_module_id, other_version, note, event_id)
      select e.statement_id, e.reference, v.id, case when v.id is null then e.module_id end, case when v.id is null then e.seen_on else '' end, e.observed, e.event_id
      from old.evidence e left join module_version v on v.module_id = e.module_id and v.name = e.seen_on where e.kind = 'source' and e.statement_id in (select statement_id from said) order by e.id;
    -- A mark holds for the same words in the same scenario, also where a revision wrote them down again.
    insert into outcome_doubt (id, outcome_id, why, event_id) overriding system value
      select w.id, n.id, w.why, w.event_id from old.looks_wrong w join old.statement d on d.id = w.statement_id
      cross join lateral (select o.id from said x join live l on l.id = x.version_id join old.statement o on o.id = x.statement_id
        where l.scenario_id = w.scenario_id and o.condition = d.condition and o.result = d.result order by o.id = d.id desc, o.id desc limit 1) n order by w.id;
    select setval(pg_get_serial_sequence('outcome_doubt', 'id'), (select max(id) from old.looks_wrong));
    insert into proof (outcome_id, what_proves_it, how_obtained, event_id)
      select e.statement_id, 'It is seen to happen in the running software', 'By running it, as named in the evidence', min(e.event_id) from old.evidence e
      where e.kind = 'run' and e.result <> 'cannot_tell' and e.statement_id in (select statement_id from said) and not exists (select from proof f where f.outcome_id = e.statement_id) group by 1 order by 1`);
  await run(`
    insert into in_effect (scenario_version_id, business_process_id, audience_id, started_at, event_id)
      select l.id, x.business_process_id, a.id, e.at, e.id from live l join event e on e.id = l.in_effect_event join process_scenario_product x on x.scenario_id = l.scenario_id
      join audience a on a.product_id = x.product_id and a.is_everyone order by l.id, x.business_process_id, a.id;
    insert into in_effect_module select i.id, m.module_id from in_effect i join proposal_change c on c.scenario_version_id = i.scenario_version_id join proposal_change_module m on m.proposal_change_id = c.id;
    insert into evidence (proof_id, business_process_id, audience_id, module_version_id, matches, where_observed, observed_at, observed, event_id)
      select f.id, i.business_process_id, i.audience_id, v.id, e.result = 'matches', e.reference, x.at, e.observed, e.event_id
      from old.evidence e join (select outcome_id, min(id) as id from proof group by 1) f on f.outcome_id = e.statement_id join event x on x.id = e.event_id
      join lateral (select max(l.id) as version from said s join live l on l.id = s.version_id where s.statement_id = e.statement_id and l.in_effect_event is not null) w on w.version is not null
      join in_effect i on i.scenario_version_id = w.version left join module_version v on v.module_id = e.module_id and v.name = e.seen_on
      where e.kind = 'run' and e.result <> 'cannot_tell' order by e.id, i.id`);

  // ---- Impact, questions, and what was said
  await run(`
    insert into impact (id, proposal_id, proposal_revision, scenario_id, result, reason, event_id) overriding system value
      select id, proposal_id, revision, scenario_id, answer::impact_result, reason, event_id from old.impact order by id;
    select setval(pg_get_serial_sequence('impact', 'id'), (select max(id) from old.impact));
    insert into impact_confirmation select impact_id, person_id, event_id from old.impact_confirmation;
    create temp table talk on commit drop as
      select m.*, case when i.kind = 'scenario' then i.id end as scenario_id,
        case when i.kind = 'proposal' then i.id else coalesce(m.proposal_id, (select proposal_id from live l where l.scenario_id = i.id and l.in_effect_event is not null)) end as proposal
      from old.message m join old.item i on i.id = m.about;
    alter table finding add column asked_in bigint;
    insert into finding (proposal_id, kind, scenario_id, description, state, dismissed_by_id, dismissed_reason, dismissed_revision, settled_event_id, event_id, asked_in)
      select t.proposal, 'question', t.scenario_id, t.body, (case when c.how is null then 'open' when d.dismissed then 'dismissed' else 'resolved' end)::finding_state,
        case when d.dismissed then e.acts_for end, case when d.dismissed then coalesce(nullif(c.note, ''), 'It does not matter') end, case when d.dismissed then p.revision end, c.event_id, t.event_id, t.id
      from talk t join proposal p on p.id = t.proposal left join old.question_closing c on c.question_id = t.id left join old.event e on e.id = c.event_id
      cross join lateral (select coalesce(c.how in ('does_not_matter', 'moved') and e.agent is null, false) as dismissed) d where t.kind = 'question' order by t.id;
    insert into message (id, kind, proposal_id, finding_id, scenario_id, person_id, agent_id, replies_to_id, text, sent_at, event_id) overriding system value
      select t.id, t.kind::message_kind, t.proposal, f.id, case when f.id is null then t.scenario_id end, e.person_id, e.agent_id, t.reply_to, t.body, e.at, t.event_id
      from talk t join event e on e.id = t.event_id left join finding f on f.asked_in = coalesce(t.reply_to, t.id) order by t.id;
    alter table finding drop column asked_in;
    select setval(pg_get_serial_sequence('message', 'id'), (select max(id) from old.message));
    insert into message_recipient select distinct t.id, p.id from talk t join person p on p.id = t.asked_to or p.id in (select person_id from team_member m join role r on r.id = m.role_id where m.team_id = t.asked_to and r.approves_for is not null);
    insert into notification (id, person_id, about, body, seen_at, event_id) overriding system value
      select id, person_id, coalesce((select proposal_id from old.decision d where d.id = about), about), body, seen_at, event_id from old.notification order by id;
    select setval(pg_get_serial_sequence('notification', 'id'), (select max(id) from old.notification))`);

  // ---- User needs and tickets
  await run(`
    insert into user_need (id, name, text, why, team_id, recorded_by_id, recorded_at, event_id)
      select n.id, i.name, n.words, n.why, coalesce((select id from team where id = n.stakeholder), (select team_id from team_member where person_id = n.stakeholder order by id limit 1)), e.acts_for, e.at, n.event_id
      from old.need n join old.item i on i.id = n.id join old.event e on e.id = n.event_id order by n.event_id, length(n.id), n.id;
    insert into user_need_process (user_need_id, business_process_id, event_id)
      select n.id, coalesce((select id from business_process where id = n.about), (select business_process_id from process_scenario where scenario_id = n.about order by event_id, business_process_id limit 1)), n.event_id from old.need n where n.about is not null;
    insert into user_need_relation (user_need_id, other_need_id, other_scenario_id, kind, why, event_id)
      select need_id, (select id from user_need where id = other_id), (select id from scenario where id = other_id), kind, why, event_id from old.need_link;
    insert into user_need_answer select a.need_id, c.id, a.event_id from old.proposal_need a join proposal_change c on c.proposal_id = a.proposal_id;
    insert into ticket (tracker_reference, is_closed, title, url, team_id, differs, event_id) select id, state = 'closed', title, url, team_id, differs, event_id from old.ticket order by event_id, id;
    insert into ticket_reference (ticket_id, proposal_change_id, scenario_id, event_id)
      select t.id, case when l.in_effect_event is null then c.id end, case when c.id is null or l.in_effect_event is not null then r.item_id end, r.event_id
      from old.ticket_reference r join ticket t on t.tracker_reference = r.ticket_id left join live l on l.id = r.version_id left join proposal_change c on c.scenario_version_id = l.id order by r.event_id`);
}

/** What follows from the rules, so it needs them: who has to approve, the approvals that were given, and what stands in the way. */
export async function moveApprovals(tx: Tx) {
  const event = (await rows<{ id: number }>(tx, 'select this_event() as id'))[0]!.id;
  for (const { id } of await rows<{ id: string }>(tx, 'select id from proposal order by event_id, length(id), id')) await syncApprovers(tx, id);
  await tx.query(`
    insert into approval (approver_id, given_by_id, answer, proposal_revision, reason, given_at, event_id)
    select r.id, a.person_id, case a.answer when 'approve' then 'approved' else 'objected' end::approval_answer, a.revision, nullif(a.reason, ''), e.at, a.event_id
    from ${old}.approval a join event e on e.id = a.event_id join approver r on r.proposal_id = a.proposal_id and r.person_id = a.person_id where a.answer <> 'withdraw_objection' order by a.id, r.id`);
  for (const { id } of await rows<{ id: string }>(tx, "select id from proposal where state = 'open' order by event_id, length(id), id")) await syncOne(tx, event, id);
}

/** Compares what is there now with what was there before. Anything that got lost without being named here stops the move. */
export async function checkMove(tx: Tx) {
  const said = `(select x.statement_id from ${old}.version_statement x join scenario_version v on v.id = x.version_id)`;
  const count = async (sql: string) => (await rows<{ n: number }>(tx, `select count(*)::int as n from ${sql}`))[0]!.n;
  const same: [what: string, now: string, before: string][] = [
    ...(['domain', 'product', 'process', 'person', 'system', 'module', 'contract', 'scenario', 'need', 'proposal'] as const).map((k): [string, string, string] => [k, `item where kind = '${k}'`, `${old}.item where kind = '${k}'`]),
    ['actions', "event where action <> 'upgrade'", `${old}.event`],
    ['versions in effect', "version_now where state = 'in_effect'", `${old}.version_state where state = 'in_effect'`],
    ['changes', 'proposal_change', `${old}.proposal_item where dropped_event is null`],
    ['outcomes of versions', 'version_outcome', `${old}.version_statement where version_id in (select id from scenario_version)`],
    ['sources', 'outcome_source', `${old}.evidence where kind = 'source' and statement_id in ${said}`],
    ['doubts', '(select distinct version_id, outcome_id, id from version_wrong) x', `${old}.version_wrong where version_id in (select id from scenario_version)`],
    ['steps', 'version_step', `${old}.version_step where version_id in (select id from scenario_version)`],
    ['branches', 'version_branch', `${old}.version_branch where version_id in (select id from scenario_version)`],
    ['messages', 'message', `${old}.message`], ['open questions', "finding where kind = 'question' and state = 'open'", `${old}.message m where kind = 'question' and not exists (select from ${old}.question_closing c where c.question_id = m.id)`],
    ['impacts', 'impact', `${old}.impact`], ['notifications', 'notification', `${old}.notification`], ['tickets', 'ticket', `${old}.ticket`], ['ticket references', 'ticket_reference', `${old}.ticket_reference`],
    ['approvals', '(select distinct a.event_id, a.given_by_id from approval a) x', `${old}.approval where answer <> 'withdraw_objection'`],
    ['known gaps', 'uncovered_part', `${old}.uncovered_part`], ['relations of needs', 'user_need_relation', `${old}.need_link`],
    ['evidence', '(select distinct event_id, where_observed, observed, proof_id from evidence) x', `(select distinct event_id, reference, observed, statement_id from ${old}.evidence where kind = 'run' and result <> 'cannot_tell' and statement_id in ${said}) y`],
  ];
  const lost = [];
  const report: Record<string, number> = {};
  for (const [what, now, before] of same) {
    const [a, b] = [await count(now), await count(before)];
    report[what] = a;
    if (a !== b) lost.push(`${what}: ${b} before, ${a} now`);
  }
  if (lost.length) throw new Error(`The move would lose something, so nothing was changed. ${lost.join('. ')}.`);
  return { ...report, open_findings: await count("finding where state = 'open'"), unrepeated_revisions: await count(`${old}.version where id not in (select id from scenario_version)`) };
}
