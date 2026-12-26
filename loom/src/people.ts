// Delegation, being asked, leaving, and what Loom tells people.
import { LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Editor, Graph, unique } from './graph.ts';
import { afterEdit, agreeWhereReady, examine, loadProposal } from './proposals.ts';
import { raiseQuestion, say } from './talk.ts';

/** Loom tells people that something changed or needs them. The one who did it knows already. */
export async function notify(tx: Tx, event: number, people: string[], about: string, body: string) {
  await tx.query(
    `insert into notification (person_id, about, body)
     select p, $2, $3 from unnest($1::text[]) p where p is distinct from (select person_id from event where id = $4)`,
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

/** The places in teams and the responsibilities that let this person approve something. For a team, all of them. */
function whatTheyApprove(graph: Graph, person: string, item: string) {
  if (graph.item(item).kind === 'team') return [];
  return [...graph.responsible(item, 'owns'), ...graph.responsible(item, 'delivers')].flatMap((r) => graph.approversFor(r)).filter((a) => a.person === person)
    .map((a) => ({ member: a.member, responsibility: a.responsibility.id }));
}

const placesIn = (tx: Tx, person: string, team: string) => rows<{ member: number; responsibility: null }>(
  tx, 'select m.id as member, null as responsibility from team_member m join role r on r.id = m.role_id where m.person_id = $1 and m.team_id = $2 and r.approves_for is not null', [person, team],
);

/** Somebody else approves for this person: one thing, or everything they approve in a team. The person stays accountable. */
export async function delegate(tx: Tx, event: number, actor: Actor, input: { item: string; to: string }) {
  refusedForAgents(actor, 'delegate approval');
  const graph = await Graph.load(tx);
  const item = graph.find(input.item);
  const to = graph.find(input.to, 'person');
  const mine = item.kind === 'team' ? await placesIn(tx, actor.actsFor, item.id) : whatTheyApprove(graph, actor.actsFor, item.id);
  if (!mine.length) throw new LoomError(`${graph.item(actor.actsFor).name} does not approve for ${item.id}, so there is nothing to delegate.`);
  if (to.id === actor.actsFor) throw new LoomError('You approve it already.');
  for (const { member, responsibility } of mine) {
    await tx.query('update approval_delegation set ended_at = now() where from_team_member_id = $1 and team_responsibility_id is not distinct from $2 and ended_at is null', [member, responsibility]);
    await tx.query('insert into approval_delegation (from_team_member_id, team_responsibility_id, to_person_id) values ($1, $2, $3)', [member, responsibility, to.id]);
  }
  await notify(tx, event, [to.id], item.id, `${graph.item(actor.actsFor).name} asked you to approve for them what concerns ${item.name}.`);
  return { item: item.id, approves_now: graph.brief(to.id) };
}

/** What a delegate has approved still counts, because it was given for whoever is accountable. */
export async function takeBack(tx: Tx, event: number, actor: Actor, input: { item: string }) {
  refusedForAgents(actor, 'take back a delegation');
  const graph = await Graph.load(tx);
  const { id, kind } = graph.find(input.item);
  const mine = kind === 'team' ? await placesIn(tx, actor.actsFor, id) : whatTheyApprove(graph, actor.actsFor, id);
  let ended = 0;
  for (const { member, responsibility } of mine) {
    ended += (await tx.query('update approval_delegation set ended_at = now() where from_team_member_id = $1 and team_responsibility_id is not distinct from $2 and ended_at is null', [member, responsibility])).rowCount ?? 0;
  }
  if (!ended) throw new LoomError(`You have not delegated ${id}.`);
  await agreeWhereReady(tx, event);
  return { item: id, taken_back: true };
}

/** Someone who already has to approve, or who approves for a team, asks somebody else. */
export async function askSomeone(tx: Tx, event: number, actor: Actor, input: { proposal: string; person: string; what: 'approval' | 'opinion' }) {
  refusedForAgents(actor, 'ask people to approve or for an opinion');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (!['draft', 'open'].includes(proposal.state)) throw new LoomError(`${proposal.id} is ${proposal.state}.`);
  const person = graph.find(input.person, 'person');
  const seen = await examine(tx, graph, proposal);
  const leads = graph.from(actor.actsFor, 'leads').length > 0 || graph.from(actor.actsFor, 'product_owner_in').length > 0;
  if (!leads && !seen.approvals.some((a) => a.person.id === actor.actsFor)) throw new LoomError('Product owners and team leads can ask others.');
  if (input.what === 'approval') {
    if (seen.approvals.some((a) => a.person.id === person.id)) throw new LoomError(`${person.name} has to approve it already.`);
    await tx.query('insert into approver (proposal_id, person_id, asked_by_id) values ($1, $2, $3)', [proposal.id, person.id, actor.actsFor]);
    await notify(tx, event, [person.id], proposal.id, 'You were asked to approve this as well.');
  } else {
    // It is a question like any other, but it does not hold up the proposal.
    await say(tx, event, { kind: 'question', proposal: proposal.id, text: 'What do you think of this?', to: [person.id] });
    await notify(tx, event, [person.id], proposal.id, 'You were asked what you think of this.');
  }
  return { proposal: proposal.id, asked: graph.brief(person.id), for: input.what };
}

/** An opinion that was asked for holds up nothing, so only a request to approve is taken back. */
export async function stopAsking(tx: Tx, event: number, actor: Actor, input: { proposal: string; person: string }) {
  refusedForAgents(actor, 'take back a request');
  const graph = await Graph.load(tx);
  const { rowCount } = await tx.query(
    'update approver set request_ended_at = now() where proposal_id = $1 and person_id = $2 and asked_by_id = $3 and request_ended_at is null',
    [graph.find(input.proposal, 'proposal').id, graph.find(input.person, 'person').id, actor.actsFor],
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

/** A person leaves. Their places in teams go to a successor, or show up as gaps. */
export async function handOver(tx: Tx, event: number, actor: Actor, input: { person: string; successor?: string }) {
  refusedForAgents(actor, 'record that somebody left');
  const edit = await Editor.open(tx);
  const { graph } = edit;
  const person = graph.find(input.person, 'person');
  const next = input.successor ? graph.find(input.successor, 'person') : undefined;
  if (next?.id === person.id) throw new LoomError('The successor is the same person.');
  const teams = graph.teamsOf(person.id);
  // Delegations end on both sides: what was lent returns, and nobody can approve for someone who left.
  await tx.query('update approval_delegation set ended_at = now() where ended_at is null and (to_person_id = $1 or from_team_member_id in (select id from team_member where person_id = $1))', [person.id]);
  const places = (await rows<{ id: number; team_id: string; role_id: number }>(tx, 'delete from team_member where person_id = $1 returning id, team_id, role_id', [person.id]));
  if (next) for (const p of places) await tx.query('insert into team_member (team_id, person_id, role_id) values ($1, $2, $3) on conflict do nothing', [p.team_id, next.id, p.role_id]);
  await tx.query('update approver set request_ended_at = now() where person_id = $1 and asked_by_id is not null and request_ended_at is null', [person.id]);

  // What they said in open proposals counts for whoever takes over.
  const open = await rows<{ id: string }>(
    tx, "select p.id from proposal p where p.state = 'open' and exists (select from approver r join approval a on a.approver_id = r.id where r.proposal_id = p.id and (r.person_id = $1 or a.given_by_id = $1)) order by p.event_id", [person.id],
  );
  let objections = 0;
  for (const { id } of open) {
    const mine = await rows<{ responsibility: number | null; answer: string; reason: string | null; revision: number; given_by: string; given_at: Date }>(
      tx, `select r.team_responsibility_id as responsibility, a.answer, a.reason, a.proposal_revision as revision, a.given_by_id as given_by, a.given_at from approver r join approval a on a.approver_id = r.id
           where r.proposal_id = $1 and r.person_id = $2 and a.withdrawn_at is null and r.team_responsibility_id is not null order by a.id`, [id, person.id],
    );
    if (next) {
      for (const a of mine) {
        await tx.query('insert into approver (proposal_id, person_id, team_responsibility_id) values ($1, $2, $3) on conflict do nothing', [id, next.id, a.responsibility]);
        await tx.query(
          `insert into approval (approver_id, given_by_id, answer, proposal_revision, reason, given_at)
           select r.id, $4, $5, $6, $7, $8 from approver r where r.proposal_id = $1 and r.person_id = $2 and r.team_responsibility_id = $3`, [id, next.id, a.responsibility, a.given_by, a.answer, a.revision, a.reason, a.given_at],
        );
      }
    }
    const against = await row<{ reason: string }>(
      tx, "select a.reason from approver r join approval a on a.approver_id = r.id where r.proposal_id = $1 and a.given_by_id = $2 and a.answer = 'objected' and a.withdrawn_at is null order by a.id desc limit 1", [id, person.id],
    );
    if (against) objections++;
    if (against && !next) {
      // Without a successor, an objection stays as a question that somebody has to settle.
      await raiseQuestion(tx, event, { proposal: id, text: `${person.name} objected before leaving, and nobody has taken this over: ${against.reason}` });
    }
    // Whoever left has no objection any more. It is with the successor, or in the question.
    await tx.query("update approval a set withdrawn_at = now() from approver r where r.id = a.approver_id and r.proposal_id = $1 and r.person_id = $2 and a.answer = 'objected' and a.withdrawn_at is null", [id, person.id]);
    await afterEdit(tx, event, id);
  }
  if (next) await notify(tx, event, [next.id], person.id, `You take over from ${person.name}.`);
  const after = await Graph.load(tx);
  return { left: graph.brief(person.id), successor: next && graph.brief(next.id), teams: teams.length, objections, gaps: next ? [] : after.gaps(teams.map((t) => after.item(t))) };
}

/** Who approves for whom, for the page of a person, a team, or a thing. */
export async function delegationsAbout(tx: Tx, graph: Graph, id: string) {
  const list = await rows<{ from: string; to: string; about: string }>(
    tx,
    `select m.person_id as from, d.to_person_id as to, coalesce(r.product_id, r.business_process_id, r.module_id, m.team_id) as about
     from approval_delegation d join team_member m on m.id = d.from_team_member_id left join team_responsibility r on r.id = d.team_responsibility_id
     where d.ended_at is null and $1 in (m.person_id, d.to_person_id, m.team_id, r.product_id, r.business_process_id, r.module_id) order by d.id`, [id],
  );
  return list.map((d) => ({ from: graph.brief(d.from), to: graph.brief(d.to), about: graph.brief(d.about) }));
}
