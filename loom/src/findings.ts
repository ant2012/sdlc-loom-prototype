// What stands in the way of a proposal until its author removes it, or someone who approves dismisses it.
import { LoomError, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Graph } from './graph.ts';
import { agreeWhereReady, buildsOn, loadProposal, partsOf, requireApprover, type Part } from './proposals.ts';
import { counting, currentContents, type Content } from './scenarios.ts';

export type Finding = {
  id: number; proposal_id: string; kind: 'overlap' | 'contradiction' | 'incomplete' | 'question'; scenario_id: string | null; other_scenario_id: string | null; description: string;
  /** For a question, the message that asks it. */
  question: number | null;
};

export const openFindings = (tx: Tx, proposal: string) => rowsOf<Finding>(
  tx, 'proposal_id', [proposal],
  `select f.id, f.proposal_id, f.kind, f.scenario_id, f.other_scenario_id, f.description, m.id as question
   from finding f left join message m on m.finding_id = f.id and m.kind = 'question' where f.state = 'open' and f.proposal_id = any($1) order by f.id`,
);

type Found = { kind: 'overlap' | 'incomplete'; scenario: string; other: string | null; description: string };

/** Signs that something is missing. Whether it really is, people decide. */
function incomplete(draft: Content): Found[] {
  const found: Found[] = [];
  const add = (description: string) => found.push({ kind: 'incomplete', scenario: draft.scenario_id, other: null, description });
  for (const s of draft.statements) {
    const vague = s.result.match(/\b(as expected|as usual|correctly|properly|appropriate(ly)?|as needed|if necessary|and so on|etc)\b/i)?.[0];
    if (vague) add(`"${s.key}" says "${vague}". Would two people read that the same way?`);
  }
  if (draft.statements.length === 1) add('It has no variations. Does the outcome never change?');
  return found;
}

/** A change builds on what was seen, never on what is assumed. If nobody can look, people decide what to do about it. */
const unproven = async (tx: Tx, graph: Graph, parts: Part[]): Promise<Found[]> => (await buildsOn(tx, graph, parts)).flatMap(({ for: scenario, on, how, statements }): Found[] => {
  const add = (description: string): Found => ({ kind: 'incomplete', scenario, other: null, description });
  if (how === 'changes') {
    return statements.filter((s) => s.known !== 'proven').map((s) => add(s.known === 'differs'
      ? `It changes "${s.key}", and what was seen today differs from that.`
      : `It changes "${s.key}", and nobody has seen yet that this happens today. Look at the running software first.`));
  }
  return statements.some((s) => s.known !== 'proven') ? [add(`It relies on ${on.id} "${on.name}", and not everything there was seen to happen yet. Look at the running software first.`)] : [];
});

/** Overlap with every other scenario that is agreed, in effect, or in an open proposal. */
async function overlaps(tx: Tx, proposal: string, drafts: Content[], retiring: string[]): Promise<Found[]> {
  const alike = await rows<{ mine: number; a: string; b: string; version: number }>(
    tx,
    `select mine.id as mine, mine.scenario_id as a, its.scenario_id as b, its.id as version
     from (select version_a as id, version_b as other from version_alike where version_a = any($1) union all select version_b, version_a from version_alike where version_b = any($1)) x
     join scenario_version mine on mine.id = x.id join scenario_version its on its.id = x.other
     join proposal_change c on c.scenario_version_id = its.id join proposal p on p.id = c.proposal_id
     where p.id = $2 or p.state <> 'draft' order by mine.id, its.id`, [drafts.map((d) => d.id), proposal],
  );
  if (!alike.length) return [];
  const others = (await currentContents(tx, alike.map((x) => x.b))).filter((c) => [...counting, 'proposed'].includes(c.state));
  const found = new Map<string, Found>();
  for (const { a, b, version } of alike) {
    // Only versions that count now, or that this proposal drafts.
    const its = [...drafts, ...others].find((d) => d.id === version);
    const mine = drafts.find((d) => d.scenario_id === a)!;
    const pair = [a, b].sort().join(' ');
    if (!its || found.has(pair) || retiring.includes(b) || mine.refers_to.includes(b) || its.refers_to.includes(a)) continue;
    found.set(pair, { kind: 'overlap', scenario: a, other: b, description: `It may overlap with ${b} "${its.title}". Refer to it, share it, or change both. If the overlap is not real, a person who approves can dismiss this.` });
  }
  return [...found.values()];
}

/** Compares what is found now with what was found before, for this proposal and for those with similar scenarios. */
export async function syncFindings(tx: Tx, event: number, id: string) {
  await syncOne(tx, event, id);
  const near = await rows<{ id: string }>(
    tx,
    `with mine as (select c.scenario_version_id as version, coalesce(v.scenario_id, c.scenario_id) as scenario from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = $1)
     select p.id from proposal p where p.id <> $1 and p.state in ('draft', 'open') and (
       exists (select from finding f where f.proposal_id = p.id and f.state = 'open' and f.kind = 'overlap' and f.other_scenario_id in (select scenario from mine))
       or exists (select from proposal_change c join version_alike a on c.scenario_version_id in (a.version_a, a.version_b)
         where c.proposal_id = p.id and case when c.scenario_version_id = a.version_a then a.version_b else a.version_a end in (select version from mine))) order by p.event_id`, [id],
  );
  for (const p of near) await syncOne(tx, event, p.id);
}

export async function syncOne(tx: Tx, event: number, id: string) {
  const graph = await Graph.load(tx);
  // Someone else's draft is not theirs to see, and its author gets it with the next edit.
  if (!graph.items.has(id)) return;
  const proposal = await loadProposal(tx, graph, id);
  const live = proposal.state === 'draft' || proposal.state === 'open';
  const parts = live ? await partsOf(tx, proposal) : [];
  const drafts = parts.flatMap((p) => (p.draft ? [p.draft] : []));
  const found = [...drafts.flatMap(incomplete), ...live ? await unproven(tx, graph, parts) : [], ...await overlaps(tx, id, drafts, parts.filter((p) => p.action === 'retire').map((p) => p.scenario_id))];
  const known = await rows(tx, "select * from finding where proposal_id = $1 and kind in ('overlap', 'incomplete') order by id", [id]);
  const same = (f: Found, k: any) => k.kind === f.kind && (f.kind === 'overlap' ? [k.scenario_id, k.other_scenario_id].sort().join() === [f.scenario, f.other].sort().join() : k.scenario_id === f.scenario && k.description === f.description);
  for (const f of found) {
    const mine = known.filter((k) => same(f, k));
    const open = mine.find((k) => k.state === 'open');
    if (open) {
      if (open.description !== f.description) await tx.query('update finding set description = $2, scenario_id = $3, other_scenario_id = $4 where id = $1', [open.id, f.description, f.scenario, f.other]);
      continue;
    }
    // What people dismissed comes back only when the author has changed the scenario since.
    const revised = Math.max(...parts.find((p) => p.scenario_id === f.scenario)!.changes.filter((c) => c.version_id).map((c) => c.revised_in));
    if (mine.some((k) => k.state === 'dismissed' && k.dismissed_revision >= revised)) continue;
    await tx.query('insert into finding (proposal_id, kind, scenario_id, other_scenario_id, description) values ($1, $2, $3, $4, $5)', [id, f.kind, f.scenario, f.other, f.description]);
  }
  const over = known.filter((k) => k.state === 'open' && !found.some((f) => same(f, k))).map((k) => k.id);
  if (over.length) await tx.query("update finding set state = 'resolved', settled_event_id = $2 where id = any($1)", [over, event]);
}

/** Evidence can settle what stood in the way of proposals that change this scenario or rely on it. */
export async function syncAfterEvidence(tx: Tx, event: number, scenario: string) {
  const list = await rows<{ id: string }>(
    tx,
    `select p.id from proposal p where p.state in ('draft', 'open') and exists (select from proposal_change c join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id
       and (v.scenario_id = $1 or exists (select from scenario_dependency d where d.scenario_version_id = v.id and d.depends_on_scenario_id = $1))) order by p.event_id`, [scenario],
  );
  for (const p of list) await syncOne(tx, event, p.id);
}

/** Someone who approves decides that it is no real problem. Between two proposals, an overlap is dismissed for both. */
export async function dismissFinding(tx: Tx, event: number, actor: Actor, input: { proposal: string; finding: number; reason: string }) {
  refusedForAgents(actor, 'dismiss what was found');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  await requireApprover(tx, graph, actor, proposal);
  const finding = await row<Finding>(tx, "select * from finding where id = $1 and proposal_id = $2 and state = 'open'", [input.finding, proposal.id]);
  if (!finding) throw new LoomError(`${proposal.id} has no open finding ${input.finding}.`);
  await tx.query(
    `update finding f set state = 'dismissed', dismissed_by_id = $2, dismissed_reason = $3, dismissed_revision = p.revision, settled_event_id = $4 from proposal p
     where p.id = f.proposal_id and f.state = 'open' and (f.id = $1 or f.kind = 'overlap' and $5 in (f.scenario_id, f.other_scenario_id) and $6 in (f.scenario_id, f.other_scenario_id))`,
    [finding.id, actor.actsFor, input.reason, event, finding.scenario_id, finding.other_scenario_id],
  );
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, dismissed: finding.description, state: (await loadProposal(tx, graph, proposal.id)).state };
}
