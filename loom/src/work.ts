// What Loom reads from the work tracker. It never creates, moves, or closes tickets.
import { LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Page } from './graph.ts';
import type { Point } from './delivery.ts';
import { contents, currentContents, judge, peopleBehind } from './scenarios.ts';

export type TicketInput = {
  id: string; title: string; url?: string; state: 'open' | 'closed'; team?: string; refers_to?: string[]; removes_leftover?: boolean; differs?: string;
};

export async function readTickets(tx: Tx, event: number, input: { tickets: TicketInput[] }) {
  const graph = await Graph.load(tx);
  for (const t of input.tickets) {
    await tx.query(
      `insert into ticket (id, title, url, state, team_id, removes_leftover, differs, event_id) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (id) do update set title = excluded.title, url = excluded.url, state = excluded.state, team_id = coalesce(excluded.team_id, ticket.team_id),
         removes_leftover = excluded.removes_leftover, differs = excluded.differs, event_id = excluded.event_id`,
      [t.id, t.title, t.url ?? '', t.state, t.team ? graph.find(t.team, 'team').id : null, t.removes_leftover ?? false, t.differs ?? '', event],
    );
    if (!t.refers_to) continue;
    const items = unique(t.refers_to.map((r) => graph.find(r, 'scenario', 'proposal').id));
    await tx.query('delete from ticket_reference where ticket_id = $1 and item_id <> all($2)', [t.id, items]);
    for (const item of items) {
      // The version that waits to be delivered, or else the one the software should already match, as for a bug.
      const version = await row(
        tx, "select id from version_now where scenario_id = $1 and state in ('agreed', 'overtaken', 'in_effect') order by state = 'agreed' desc, id desc limit 1", [item],
      );
      await tx.query('insert into ticket_reference values ($1, $2, $3, $4) on conflict do nothing', [t.id, item, version?.id ?? null, event]);
    }
  }
  const points = (await ticketPoints(tx, graph)).filter((p) => p.ticket ? input.tickets.some((t) => t.id === p.ticket) : false);
  return { read: input.tickets.length, points: points.map((p) => p.text) };
}

export async function listTickets(tx: Tx, filter: { state?: string; skip?: number }): Promise<Page<unknown>> {
  const graph = await Graph.load(tx);
  const list = await rows(
    tx,
    `select t.*, w.reason, w.person_id, count(*) over () as total, (select coalesce(array_agg(item_id order by item_id), '{}') from ticket_reference r where r.ticket_id = t.id) as items
     from ticket t left join ticket_without_scenario w on w.ticket_id = t.id where $1::text is null or t.state = $1 order by t.event_id desc, t.id limit ${PAGE} offset $2`,
    [filter.state ?? null, filter.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: list.map((t) => ({
    id: t.id, title: t.title, url: t.url || undefined, state: t.state, team: t.team_id ? graph.brief(t.team_id) : undefined,
    refers_to: t.items.map((i: string) => graph.brief(i)),
    ...(t.reason && { changes_no_expected_behavior: { reason: t.reason, by: graph.brief(t.person_id) } }),
  })) };
}

export async function workWithoutScenario(tx: Tx, event: number, actor: Actor, input: { ticket: string; reason: string }) {
  refusedForAgents(actor, 'decide that work changes no expected behavior');
  const graph = await Graph.load(tx);
  const ticket = await row(tx, 'select * from ticket where id = $1', [input.ticket]);
  if (!ticket) throw new LoomError(`Loom has not read a ticket ${input.ticket}.`);
  const leads = ticket.team_id ? graph.leadsOf(ticket.team_id).map((l) => l.approves) : undefined;
  if (leads ? !leads.includes(actor.actsFor) : !graph.from(actor.actsFor, 'leads').length) throw new LoomError('Only the team lead can decide this.');
  await tx.query('insert into ticket_without_scenario values ($1, $2, $3, $4) on conflict do nothing', [input.ticket, actor.actsFor, input.reason, event]);
  return { ticket: input.ticket, changes_no_expected_behavior: true };
}

/** Where tickets and scenarios are not aligned. Nothing is pointed out until Loom has read any ticket. */
export async function ticketPoints(tx: Tx, graph: Graph): Promise<(Point & { ticket?: string })[]> {
  const points: (Point & { ticket?: string })[] = [];
  if (!(await row(tx, 'select from ticket limit 1'))) return points;
  const behind = async (ids: string[]) => new Map((await currentContents(tx, ids)).map((c) => [c.scenario_id, peopleBehind(graph, c)]));

  const undelivered = await contents(
    tx, `select n.* from version_now n where n.state = 'agreed' and not exists (
           select from ticket_reference r where (r.item_id = n.scenario_id and r.version_id = n.id) or r.item_id = n.proposal_id) order by n.id`, [],
  );
  for (const c of undelivered) {
    points.push({ kind: 'no_ticket', about: c.scenario_id, text: `Version ${c.number} is agreed, but no ticket delivers it.`, people: unique(c.modules.flatMap((m) => graph.teamsBehind(m)).flatMap((t) => graph.leadsOf(t).map((l) => l.approves))) });
  }

  const references = await rows(
    tx, `select t.id, t.title, t.state, t.differs, t.team_id, t.removes_leftover, r.item_id, v.state as version_state, v.number
         from ticket t join ticket_reference r on r.ticket_id = t.id left join version_now v on v.id = r.version_id
         where t.state = 'open' and (t.differs <> '' or (v.state in ('superseded', 'withdrawn', 'retired') and not t.removes_leftover)) order by t.id`,
  );
  const people = await behind(references.map((r) => r.item_id));
  for (const r of references) {
    const about = { ticket: r.id, about: r.item_id, people: unique([...(people.get(r.item_id) ?? []), ...(r.team_id ? graph.peopleOf(r.team_id) : [])]) };
    if (r.differs) points.push({ kind: 'ticket_differs', ...about, text: `Ticket ${r.id} "${r.title}" describes something else: ${r.differs}` });
    if (['superseded', 'withdrawn', 'retired'].includes(r.version_state) && !r.removes_leftover) points.push({ kind: 'ticket_outdated', ...about, text: `Ticket ${r.id} "${r.title}" is open, but version ${r.number} is ${r.version_state}.` });
  }

  const done = await contents(
    tx, `select * from version_now where id in (select r.version_id from ticket_reference r join ticket t on t.id = r.ticket_id
           group by 1 having bool_and(t.state = 'closed')) and state in ('agreed', 'in_effect', 'overtaken') order by id`, [],
  );
  const judged = await judge(tx, done);
  for (const c of done) {
    const { missing, overdue } = judged.get(c.id)!;
    if (missing.length + overdue.length) points.push({ kind: 'closed_unproven', about: c.scenario_id, text: `All tickets for version ${c.number} are closed, but nothing proves ${[...missing, ...overdue].map((s) => s.key).join(', ')}.`, people: peopleBehind(graph, c) });
  }

  for (const t of await rows(
    tx, `select * from ticket t where state = 'open' and not exists (select from ticket_reference r where r.ticket_id = t.id)
           and not exists (select from ticket_without_scenario w where w.ticket_id = t.id) order by id`,
  )) {
    points.push({ kind: 'work_without_scenario', ticket: t.id, about: t.team_id ?? '', text: `Ticket ${t.id} "${t.title}" refers to no scenario or proposal. Does it change what is expected?`, people: t.team_id ? graph.leadsOf(t.team_id).map((l) => l.approves) : [] });
  }
  return points;
}
