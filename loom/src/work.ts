// What Loom reads from the work tracker. It never creates, moves, or closes tickets.
import { LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Page } from './graph.ts';
import type { Point } from './delivery.ts';
import { contents, counting, currentContents, inEffect, judge, peopleBehind } from './scenarios.ts';

export type TicketInput = { id: string; title: string; url?: string; state: 'open' | 'closed'; team?: string; refers_to?: string[]; differs?: string };

export async function readTickets(tx: Tx, input: { tickets: TicketInput[] }) {
  const graph = await Graph.load(tx);
  for (const t of input.tickets) {
    const { id } = (await row<{ id: number }>(
      tx,
      `insert into ticket (tracker_reference, title, url, is_closed, team_id, differs) values ($1, $2, $3, $4, $5, $6)
       on conflict (tracker_reference) do update set title = excluded.title, url = excluded.url, is_closed = excluded.is_closed, team_id = coalesce(excluded.team_id, ticket.team_id),
         differs = excluded.differs, event_id = excluded.event_id returning id`,
      [t.id, t.title, t.url ?? '', t.state === 'closed', t.team ? graph.find(t.team, 'team').id : null, t.differs ?? ''],
    ))!;
    if (!t.refers_to) continue;
    const changes: number[] = [], scenarios: string[] = [];
    for (const item of unique(t.refers_to.map((r) => graph.find(r, 'scenario', 'proposal').id))) {
      if (graph.item(item).kind === 'proposal') {
        changes.push(...(await rows<{ id: number }>(tx, 'select id from proposal_change where proposal_id = $1', [item])).map((c) => c.id));
        continue;
      }
      // What it was about when it was read stays, also when a newer change is agreed. A new one is about the change that waits, or else about the scenario as it is, as for a bug.
      const before = await rows<{ change: number | null }>(
        tx, `select r.proposal_change_id as change from ticket_reference r left join proposal_change c on c.id = r.proposal_change_id left join scenario_version v on v.id = c.scenario_version_id
             where r.ticket_id = $1 and coalesce(r.scenario_id, v.scenario_id, c.scenario_id) = $2`, [id, item],
      );
      const waits = before.length ? undefined : await row<{ id: number }>(
        tx, `select c.id from proposal_change c join proposal p on p.id = c.proposal_id left join version_now v on v.id = c.scenario_version_id
             where coalesce(v.scenario_id, c.scenario_id) = $1 and p.state = 'agreed' and (v.id is null or v.behavior = 'changed' and v.state = any($2))
             order by p.agreed_at desc, c.id desc limit 1`, [item, counting],
      );
      const known = before.flatMap((b) => (b.change ? [b.change] : []));
      if (known.length) changes.push(...known);
      else if (waits) changes.push(waits.id);
      else scenarios.push(item);
    }
    await tx.query('delete from ticket_reference where ticket_id = $1 and not coalesce(proposal_change_id = any($2), false) and not coalesce(scenario_id = any($3), false)', [id, changes, scenarios]);
    for (const c of unique(changes)) await tx.query('insert into ticket_reference (ticket_id, proposal_change_id) values ($1, $2) on conflict do nothing', [id, c]);
    for (const s of scenarios) await tx.query('insert into ticket_reference (ticket_id, scenario_id) values ($1, $2) on conflict do nothing', [id, s]);
  }
  const points = (await ticketPoints(tx, graph)).filter((p) => p.ticket && input.tickets.some((t) => t.id === p.ticket));
  return { read: input.tickets.length, points: points.map((p) => p.text) };
}

export async function listTickets(tx: Tx, filter: { state?: string; skip?: number }): Promise<Page<unknown>> {
  const graph = await Graph.load(tx);
  const list = await rows(
    tx,
    `select t.*, count(*) over () as total, array(
       select distinct coalesce(r.scenario_id, v.scenario_id, c.scenario_id, c.proposal_id) from ticket_reference r left join proposal_change c on c.id = r.proposal_change_id
         left join scenario_version v on v.id = c.scenario_version_id where r.ticket_id = t.id order by 1) as items
     from ticket t where $1::text is null or t.is_closed = ($1 = 'closed') order by t.event_id desc, t.tracker_reference limit ${PAGE} offset $2`,
    [filter.state ?? null, filter.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: list.map((t) => ({
    id: t.tracker_reference, title: t.title, url: t.url || undefined, state: t.is_closed ? 'closed' : 'open', team: t.team_id ? graph.brief(t.team_id) : undefined,
    refers_to: t.items.map((i: string) => graph.brief(i)),
    ...(t.needs_no_scenario_by_id && { changes_no_expected_behavior: { reason: t.no_scenario_reason, by: graph.brief(t.needs_no_scenario_by_id) } }),
  })) };
}

export async function workWithoutScenario(tx: Tx, _event: number, actor: Actor, input: { ticket: string; reason: string }) {
  refusedForAgents(actor, 'decide that work changes no expected behavior');
  const graph = await Graph.load(tx);
  const ticket = await row(tx, 'select * from ticket where tracker_reference = $1', [input.ticket]);
  if (!ticket) throw new LoomError(`Loom has not read a ticket ${input.ticket}.`);
  const leads = ticket.team_id ? graph.leadsOf(ticket.team_id) : undefined;
  if (leads ? !leads.includes(actor.actsFor) : !graph.from(actor.actsFor, 'leads').length) throw new LoomError('Only the team lead can decide this.');
  await tx.query('update ticket set needs_no_scenario_by_id = $2, no_scenario_reason = $3 where id = $1 and needs_no_scenario_by_id is null', [ticket.id, actor.actsFor, input.reason]);
  return { ticket: input.ticket, changes_no_expected_behavior: true };
}

/** Where tickets and scenarios are not aligned. Nothing is pointed out until Loom has read any ticket. */
export async function ticketPoints(tx: Tx, graph: Graph): Promise<(Point & { ticket?: string })[]> {
  const points: (Point & { ticket?: string })[] = [];
  if (!(await row(tx, 'select from ticket limit 1'))) return points;

  const undelivered = await contents(
    tx, `select n.* from version_now n where n.state = 'agreed' and n.behavior = 'changed' and not exists (select from ticket_reference r where r.proposal_change_id = n.change_id or r.scenario_id = n.scenario_id) order by n.id`, [],
  );
  for (const c of undelivered) {
    points.push({ kind: 'no_ticket', about: c.scenario_id, text: `Version ${c.number} is agreed, but no ticket delivers it.`, people: unique(c.modules.flatMap((m) => graph.leadsFor(m)).map((a) => a.approves)) });
  }

  const references = await rows(
    tx, `select t.tracker_reference as id, t.title, t.differs, t.team_id, coalesce(r.scenario_id, v.scenario_id, c.scenario_id, c.proposal_id) as about, coalesce(v.state, case when p.state = 'withdrawn' then 'withdrawn' end) as version_state, v.number
         from ticket t join ticket_reference r on r.ticket_id = t.id left join proposal_change c on c.id = r.proposal_change_id left join proposal p on p.id = c.proposal_id left join version_now v on v.id = c.scenario_version_id
         where not t.is_closed and (t.differs <> '' or v.state in ('superseded', 'withdrawn', 'retired') or p.state = 'withdrawn') order by t.id, r.id`,
  );
  const people = new Map((await currentContents(tx, references.map((r) => r.about))).map((c) => [c.scenario_id, peopleBehind(graph, c)]));
  const told = new Set<string>();
  for (const r of references) {
    const about = { ticket: r.id, about: r.about, people: unique([...(people.get(r.about) ?? []), ...(r.team_id ? graph.peopleOf(r.team_id) : [])]) };
    if (r.differs && !told.has(r.id)) points.push({ kind: 'ticket_differs', ...about, text: `Ticket ${r.id} "${r.title}" describes something else: ${r.differs}` });
    told.add(r.id);
    if (['superseded', 'withdrawn', 'retired'].includes(r.version_state)) points.push({ kind: 'ticket_outdated', ...about, text: `Ticket ${r.id} "${r.title}" is open, but ${r.number ? `version ${r.number}` : 'its change'} is ${r.version_state}.` });
  }

  const done = await contents(
    tx, `select n.* from version_now n where n.state = any($1) and n.change_id in (
           select r.proposal_change_id from ticket_reference r join ticket t on t.id = r.ticket_id group by 1 having bool_and(t.is_closed)) order by n.id`, [inEffect],
  );
  const judged = await judge(tx, done);
  for (const c of done) {
    const { missing } = judged.get(c.id)!;
    if (missing.length) points.push({ kind: 'closed_unproven', about: c.scenario_id, text: `All tickets for version ${c.number} are closed, but nothing proves ${missing.length === 1 ? 'this' : 'these'} yet.`, statements: missing.map((s) => s.key), people: peopleBehind(graph, c) });
  }

  for (const t of await rows(
    tx, `select * from ticket t where not is_closed and needs_no_scenario_by_id is null and not exists (select from ticket_reference r where r.ticket_id = t.id) order by id`,
  )) {
    points.push({ kind: 'work_without_scenario', ticket: t.tracker_reference, about: t.team_id ?? '', text: `Ticket ${t.tracker_reference} "${t.title}" refers to no scenario or proposal. Does it change what is expected?`, people: t.team_id ? graph.leadsOf(t.team_id) : [] });
  }
  return points;
}
