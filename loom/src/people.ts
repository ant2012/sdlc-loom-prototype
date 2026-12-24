// Delegation, being asked, leaving, and what Loom tells people.
import { LoomError, refusedForAgents, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Editor, Graph, unique, type LinkKind } from './graph.ts';
import { agreeWhereReady, examine, loadProposal } from './proposals.ts';

/** Loom tells people that something changed or needs them. The one who did it knows already. */
export async function notify(tx: Tx, event: number, people: string[], about: string, body: string) {
  await tx.query(
    `insert into notification (person_id, about, body, event_id)
     select p, $2, $3, $4 from unnest($1::text[]) p where p is distinct from (select acts_for from event where id = $4 and agent is null)`,
    [unique(people), about, body, event],
  );
}

export async function readNotifications(tx: Tx, person: string) {
  const graph = await Graph.load(tx);
  const list = await rows(
    tx, `select n.id, n.about, n.body, e.at from notification n join event e on e.id = n.event_id
         where n.person_id = $1 and n.seen_at is null order by n.id desc limit 50`, [graph.find(person, 'person').id],
  );
  return list.map((n) => ({ id: n.id, about: graph.brief(n.about), text: n.body, at: n.at }));
}

export async function markSeen(tx: Tx, actor: Actor, upTo: number) {
  refusedForAgents(actor, 'mark notifications as seen');
  await tx.query('update notification set seen_at = now() where person_id = $1 and id <= $2 and seen_at is null', [actor.actsFor, upTo]);
  return { seen: true };
}

/** Somebody else approves for this person, about one thing. The person stays accountable. */
export async function delegate(tx: Tx, event: number, actor: Actor, input: { item: string; to: string }) {
  refusedForAgents(actor, 'delegate approval');
  const graph = await Graph.load(tx);
  const item = graph.find(input.item);
  const to = graph.find(input.to, 'person');
  const accountable = item.kind === 'team' ? graph.to(item.id, 'leads')
    : [...graph.accountable(item.id).map((a) => a.person), ...graph.teamsBehind(item.id).flatMap((t) => graph.to(t, 'leads'))];
  if (!accountable.includes(actor.actsFor)) throw new LoomError(`${graph.item(actor.actsFor).name} does not approve for ${item.id}, so there is nothing to delegate.`);
  if (to.id === actor.actsFor) throw new LoomError('You approve it already.');
  await tx.query('update delegation set ended_event = $3 where from_person = $1 and item_id = $2 and ended_event is null', [actor.actsFor, item.id, event]);
  await tx.query('insert into delegation (from_person, to_person, item_id, event_id) values ($1, $2, $3, $4)', [actor.actsFor, to.id, item.id, event]);
  await notify(tx, event, [to.id], item.id, `${graph.item(actor.actsFor).name} asked you to approve for them what concerns ${item.name}.`);
  return { item: item.id, approves_now: graph.brief(to.id) };
}

/** What a delegate has approved still counts, so it is carried over to whoever delegated it. */
async function endDelegations(tx: Tx, event: number, where: string, values: unknown[], none?: string) {
  const ended = await rows(tx, `update delegation set ended_event = $${values.length + 1} where ${where} and ended_event is null returning from_person, to_person`, [...values, event]);
  if (!ended.length && none) throw new LoomError(none);
  for (const { from_person, to_person } of ended) await carryOver(tx, event, to_person, from_person, 'approve', 'Given before by');
}

/** Repeats the latest answer of one person for another, in every open proposal that now needs the other. */
async function carryOver(tx: Tx, event: number, from: string, to: string, answer: 'approve' | 'object', how: string) {
  const graph = await Graph.load(tx);
  const answers = await rows(
    tx,
    `select a.* from (select distinct on (proposal_id) * from approval where person_id = $1 order by proposal_id, id desc) a
     join proposal p on p.id = a.proposal_id where p.state = 'open' and a.answer = $2 and (a.answer = 'object' or a.revision = p.revision)`, [from, answer],
  );
  for (const a of answers) {
    const { approvals } = await examine(tx, graph, await loadProposal(tx, graph, a.proposal_id));
    const mine = approvals.find((x) => x.person.id === to);
    if (!mine || mine.answer === 'objected' || mine.answer === (answer === 'approve' ? 'approved' : 'objected')) continue;
    await tx.query('insert into approval (proposal_id, revision, person_id, answer, reason, event_id) values ($1, $2, $3, $4, $5, $6)', [
      a.proposal_id, a.revision, to, answer, `${how} ${graph.item(from).name}${a.reason && `: ${a.reason}`}`, event,
    ]);
  }
}

export async function takeBack(tx: Tx, event: number, actor: Actor, input: { item: string }) {
  refusedForAgents(actor, 'take back a delegation');
  const { id } = (await Graph.load(tx)).find(input.item);
  await endDelegations(tx, event, 'from_person = $1 and item_id = $2', [actor.actsFor, id], `You have not delegated ${id}.`);
  return { item: id, taken_back: true };
}

/** Someone who already has to approve, or stands for a product or team, asks somebody else. */
export async function askSomeone(tx: Tx, event: number, actor: Actor, input: { proposal: string; person: string; what: 'approval' | 'opinion' }) {
  refusedForAgents(actor, 'ask people to approve or for an opinion');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (!['draft', 'open'].includes(proposal.state)) throw new LoomError(`${proposal.id} is ${proposal.state}.`);
  const person = graph.find(input.person, 'person');
  const seen = await examine(tx, graph, proposal);
  const leads = graph.from(actor.actsFor, 'leads').length > 0 || graph.from(actor.actsFor, 'approves').length > 0;
  if (!leads && !seen.approvals.some((a) => a.person.id === actor.actsFor)) throw new LoomError('Product owners and team leads can ask others.');
  if (input.what === 'approval' && seen.approvals.some((a) => a.person.id === person.id)) throw new LoomError(`${person.name} has to approve it already.`);
  await tx.query(
    'insert into request (proposal_id, person_id, asked_by, what, event_id) values ($1, $2, $3, $4, $5) on conflict do nothing',
    [proposal.id, person.id, actor.actsFor, input.what, event],
  );
  await notify(tx, event, [person.id], proposal.id, input.what === 'approval' ? 'You were asked to approve this as well.' : 'You were asked what you think of this.');
  return { proposal: proposal.id, asked: graph.brief(person.id), for: input.what };
}

export async function stopAsking(tx: Tx, event: number, actor: Actor, input: { proposal: string; person: string; what: 'approval' | 'opinion' }) {
  refusedForAgents(actor, 'take back a request');
  const graph = await Graph.load(tx);
  const { rowCount } = await tx.query(
    'update request set ended_event = $5 where proposal_id = $1 and person_id = $2 and what = $3 and asked_by = $4 and ended_event is null',
    [graph.find(input.proposal, 'proposal').id, graph.find(input.person, 'person').id, input.what, actor.actsFor, event],
  );
  if (!rowCount) throw new LoomError('Only whoever asked can take the request back.');
  await agreeWhereReady(tx, event);
  return { taken_back: true };
}

export async function remind(tx: Tx, event: number, input: { proposal: string }) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'open') throw new LoomError(`${proposal.id} is ${proposal.state}, not open.`);
  const missing = (await examine(tx, graph, proposal)).approvals.filter((a) => a.answer === 'missing').map((a) => a.person);
  await notify(tx, event, missing.map((p) => p.id), proposal.id, 'Reminder: this waits for your approval.');
  return { reminded: missing };
}

/** A person leaves. What they stood for goes to a successor, or shows up as a gap. */
export async function handOver(tx: Tx, event: number, actor: Actor, input: { person: string; successor?: string }) {
  refusedForAgents(actor, 'record that somebody left');
  const edit = await Editor.open(tx, event);
  const { graph } = edit;
  const person = graph.find(input.person, 'person');
  const next = input.successor ? graph.find(input.successor, 'person') : undefined;
  if (next?.id === person.id) throw new LoomError('The successor is the same person.');
  const mine: LinkKind[] = ['member_of', 'leads', 'approves', 'has_stake', 'excused_from'];
  const links = graph.linksOf(person.id).filter((l) => l.from_id === person.id && mine.includes(l.kind));
  for (const l of links) {
    await edit.endLink(l.kind, person, graph.item(l.to_id));
    if (next && l.kind !== 'excused_from') await edit.link(l.kind, next, graph.item(l.to_id));
  }
  // Delegations end on both sides: what was lent returns, and nobody can approve for someone who left.
  await endDelegations(tx, event, '(from_person = $1 or to_person = $1)', [person.id]);
  await tx.query('update request set ended_event = $2 where person_id = $1 and ended_event is null', [person.id, event]);
  const objections = await rows(
    tx,
    `select a.* from (select distinct on (proposal_id) * from approval where person_id = $1 order by proposal_id, id desc) a
     join proposal p on p.id = a.proposal_id where a.answer = 'object' and p.state = 'open'`,
    [person.id],
  );
  if (next) {
    await carryOver(tx, event, person.id, next.id, 'approve', 'Given before by');
    await carryOver(tx, event, person.id, next.id, 'object', 'Taken over from');
  } else {
    // Without a successor, an objection stays as a question that somebody has to settle.
    for (const o of objections) {
      await tx.query("insert into message (about, kind, body, event_id) values ($1, 'question', $2, $3)", [
        o.proposal_id, `${person.name} objected before leaving, and nobody has taken this over: ${o.reason}`, event,
      ]);
    }
  }
  if (next) await notify(tx, event, [next.id], person.id, `You take over from ${person.name}.`);
  return { left: graph.brief(person.id), successor: next && graph.brief(next.id), links: links.length, objections: objections.length, gaps: next ? [] : (await Graph.load(tx)).gaps(links.map((l) => graph.item(l.to_id))) };
}

/** A member does not take part in something their team is responsible for, or does again. */
export async function adjust(tx: Tx, event: number, actor: Actor, input: { person: string; item: string; takes_part: boolean }) {
  refusedForAgents(actor, 'change what a person is responsible for');
  const edit = await Editor.open(tx, event);
  const person = edit.graph.find(input.person, 'person');
  const item = edit.graph.find(input.item);
  const leads = edit.graph.teamsOf(person.id).some((t) => edit.graph.to(t, 'leads').includes(actor.actsFor));
  if (actor.actsFor !== person.id && !leads) throw new LoomError('Only the person or their team lead can change this.');
  if (input.takes_part) await edit.endLink('excused_from', person, item);
  else await edit.link('excused_from', person, item);
  return { person: person.id, item: item.id, takes_part: input.takes_part };
}

/** What people have given up about delegations, for the page of a person or thing. */
export async function delegationsAbout(tx: Tx, graph: Graph, id: string) {
  const list = await rows(tx, 'select * from delegation where ended_event is null and (from_person = $1 or to_person = $1 or item_id = $1) order by id', [id]);
  return list.map((d) => ({ from: graph.brief(d.from_person), to: graph.brief(d.to_person), about: graph.brief(d.item_id) }));
}

export const isAsked = (tx: Tx, proposal: string, what: 'approval' | 'opinion') =>
  rowsOf<{ person_id: string; asked_by: string }>(tx, 'proposal_id', [proposal], `select proposal_id, person_id, asked_by from request where proposal_id = any($1) and what = '${what}' and ended_event is null order by id`);
