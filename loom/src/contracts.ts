// Contracts: the versions of what modules promise each other, who uses which, and changes to them.
import { LoomError, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Graph, unique } from './graph.ts';
import { afterEdit, agreeWhereReady, loadProposal, openForEditing, revise, summary, type Approvers } from './proposals.ts';
import { counting, currentContents, scenariosLinkedTo } from './scenarios.ts';

export type ContractChange = {
  id: number; version_id: number; contract_id: string; number: number; promise: string; why: string;
  users: { module: string; answer: 'affected' | 'not_affected' | 'cannot_tell' | 'not_assessed'; reason: string; confirmed_by: string | null }[];
};

export async function changesIn(tx: Tx, graph: Graph, proposal: string): Promise<ContractChange[]> {
  const changes = await rowsOf(
    tx, 'proposal_id', [proposal],
    'select c.id, c.proposal_id, c.reason as why, v.id as version_id, v.contract_id, v.number, v.promise from proposal_change c join contract_version v on v.id = c.contract_version_id where c.proposal_id = any($1) order by c.id',
  );
  if (!changes.length) return [];
  const effects = await rows(
    tx, `select distinct on (i.module_id) i.module_id, i.result, i.reason, (select person_id from impact_confirmation c where c.impact_id = i.id limit 1) as confirmed_by
         from impact i where i.proposal_id = $1 and i.module_id is not null order by i.module_id, i.id desc`, [proposal],
  );
  return changes.map((c) => ({
    ...c,
    users: graph.to(c.contract_id, 'uses').map((module) => {
      const e = effects.find((x) => x.module_id === module);
      return { module, answer: e?.result ?? 'not_assessed', reason: e?.reason ?? '', confirmed_by: e?.confirmed_by ?? null };
    }),
  }));
}

export async function addContractApprovers(tx: Tx, to: Approvers, changes: ContractChange[]) {
  for (const c of changes) {
    const affected = c.users.filter((u) => u.answer !== 'not_affected' || !u.confirmed_by).map((u) => u.module);
    for (const module of unique([...to.graph.to(c.contract_id, 'exposes'), ...affected])) to.leads(module, true);
    for (const s of await currentContents(tx, await scenariosLinkedTo(tx, affected, ['module']))) {
      for (const p of s.processes) to.owners(p, false);
    }
  }
}

/** The leads who can say whether a module is affected. */
export const leadsBehind = (graph: Graph, module: string) => unique(graph.leadsFor(module).map((a) => a.approves));

const waiting = (graph: Graph, module: string, approved: Set<string>) => {
  const leads = leadsBehind(graph, module);
  const missing = leads.filter((p) => !approved.has(p));
  return (missing.length > 0 || !leads.length) && { waiting_for: missing.map((p) => graph.brief(p)) };
};

/** `approved` are those who approved the proposal, so nothing waits for them. Without it, the proposal is decided and waits for nobody. */
export const showChanges = (graph: Graph, changes: ContractChange[], approved?: Set<string>) => changes.map((c) => ({
  contract: graph.brief(c.contract_id), new_version: c.number, promise: c.promise, why: c.why || undefined,
  users: c.users.map((u) => ({
    module: graph.brief(u.module), answer: u.answer, reason: u.reason || undefined,
    ...(u.answer === 'not_affected' && { without_evidence: true }),
    ...(u.confirmed_by ? { confirmed_by: graph.brief(u.confirmed_by) } : u.answer === 'not_affected' && approved && waiting(graph, u.module, approved)),
  })),
}));

type ContractVersionInput = { number?: number; promise?: string; added_in?: string; used_by?: string[]; no_longer_used_by?: string[]; dropped_in?: string };

const latestVersion = async (tx: Tx, graph: Graph, module: string) => {
  const found = (await row<{ id: number | null }>(tx, 'select max(id) as id from module_version where module_id = $1', [module]))!.id;
  if (!found) throw new LoomError(`Which contracts a module uses is recorded for a version of it. Record a version of ${graph.fullName(module)} with record_module_version first.`);
  return found;
};

/** Which versions of a contract exist, and which modules use each of them. */
export async function describeContract(tx: Tx, input: { contract: string; versions: ContractVersionInput[] }) {
  let graph = await Graph.load(tx);
  const { id } = graph.find(input.contract, 'contract');
  const module = graph.to(id, 'exposes')[0]!;
  const inModule = async (name: string) => {
    const found = await row<{ id: number }>(tx, 'select id from module_version where module_id = $1 and name = $2', [module, name]);
    if (!found) throw new LoomError(`${graph.fullName(module)} has no version ${name} in Loom. Record it with record_module_version first.`);
    return found.id;
  };
  for (const v of input.versions) {
    const list = await rows(tx, 'select id, number, promise, counts from contract_version_now where contract_id = $1 and not gone order by number', [id]);
    const known = v.number ? list.find((k) => k.number === v.number) : list.find((k) => k.promise === v.promise);
    if (!known && !v.promise) throw new LoomError(`${id} has no version ${v.number ?? ''} yet. Say what it promises.`.replace('  ', ' '));
    if (known && !known.counts) throw new LoomError(`Version ${known.number} of ${id} is only proposed yet.`);
    if (known && v.promise && known.promise !== v.promise) throw new LoomError(`Version ${known.number} of ${id} promises something else already. A different promise is a new version.`);
    const [{ next }] = await rows<{ next: number }>(tx, 'select coalesce(max(number), 0) + 1 as next from contract_version where contract_id = $1', [id]);
    if (!known && v.number && v.number < next) throw new LoomError(`${id} had a version ${v.number} already. The next one is ${next}.`);
    const version = known?.id ?? (await row(tx, 'insert into contract_version (contract_id, number, promise) values ($1, $2, $3) returning id', [id, v.number ?? next, v.promise]))!.id;
    if (v.added_in) await tx.query('update contract_version set added_in_id = $2 where id = $1', [version, await inModule(v.added_in)]);
    for (const m of v.used_by ?? []) {
      const user = graph.find(m, 'module').id;
      await tx.query('insert into contract_use (module_version_id, contract_version_id) values ($1, $2) on conflict do nothing', [await latestVersion(tx, graph, user), version]);
    }
    for (const m of v.no_longer_used_by ?? []) {
      const user = graph.find(m, 'module').id;
      await tx.query('delete from contract_use where module_version_id = $1 and contract_version_id = $2', [await latestVersion(tx, graph, user), version]);
    }
    if (!v.dropped_in) continue;
    const users = await usersOfVersion(tx, version);
    if (users.length) throw new LoomError(`Version ${known?.number ?? v.number ?? next} is still used by ${users.map((u) => graph.fullName(u)).join(', ')}.`);
    await tx.query('update contract_version set dropped_in_id = $2 where id = $1', [version, await inModule(v.dropped_in)]);
  }
  graph = await Graph.load(tx);
  return readContract(tx, graph, id);
}

/** The modules whose latest version uses it. */
const usersOfVersion = async (tx: Tx, version: number) => (await rows<{ module_id: string }>(
  tx, `select m.module_id from contract_use u join module_version m on m.id = u.module_version_id where u.contract_version_id = $1
         and m.id = (select max(x.id) from module_version x where x.module_id = m.module_id) order by u.event_id, m.module_id`, [version],
)).map((r) => r.module_id);

export async function readContract(tx: Tx, graph: Graph, id: string) {
  const versions = await rows(
    tx, `select v.*, p.state, a.name as added_in, d.name as dropped_in from contract_version_now v left join proposal p on p.id = v.proposal_id
         left join module_version a on a.id = v.added_in_id left join module_version d on d.id = v.dropped_in_id where v.contract_id = $1 and (v.counts or p.state in ('draft', 'open')) order by v.number`, [id],
  );
  const users = graph.to(id, 'uses');
  const scenarios = (await currentContents(tx, await scenariosLinkedTo(tx, users, ['module']))).filter((c) => c.modules.some((m) => users.includes(m)) && counting.includes(c.state));
  const last = versions.findLast((v) => v.counts);
  const { kind } = (await row(tx, 'select kind from contract where id = $1', [id]))!;
  const shown = [];
  for (const v of versions) {
    const used_by = (await usersOfVersion(tx, v.id)).map((m) => graph.brief(m));
    shown.push({
      version: v.number, promise: v.promise, from: v.proposal_id ? graph.brief(v.proposal_id) : undefined, used_by,
      ...(v.added_in && { added_in: v.added_in }), ...(!v.counts && { proposed: true }),
      ...(v.gone ? { removed: true, dropped_in: v.dropped_in } : v.counts && !used_by.length && v.id !== last?.id && { nobody_uses_it: true }),
    });
  }
  return {
    contract: graph.brief(id), kind, versions: shown,
    scenarios_that_depend_on_it: { total: scenarios.length, first: scenarios.slice(0, 20).map((c) => graph.brief(c.scenario_id)) },
  };
}

type Effect = { module: string; answer: 'affected' | 'not_affected' | 'cannot_tell'; reason: string };

export async function proposeContractChange(
  tx: Tx, event: number, actor: Actor, input: { proposal: string; contract: string; promise: string; why?: string; effects?: Effect[] },
) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { id } = graph.find(input.contract, 'contract');
  const revision = await revise(tx, proposal.id);
  const known = (await changesIn(tx, graph, proposal.id)).find((c) => c.contract_id === id);
  if (known) {
    await tx.query('update contract_version set promise = $2 where id = $1', [known.version_id, input.promise]);
    await tx.query('update proposal_change set reason = $2, revised_in = $3 where id = $1', [known.id, input.why ?? '', revision]);
  } else {
    const version = (await row<{ id: number }>(
      tx, 'insert into contract_version (contract_id, number, promise) values ($1, (select coalesce(max(number), 0) + 1 from contract_version where contract_id = $1), $2) returning id', [id, input.promise],
    ))!.id;
    await tx.query("insert into proposal_change (proposal_id, kind, contract_version_id, reason, revised_in) values ($1, 'contract', $2, $3, $4)", [proposal.id, version, input.why ?? '', revision]);
  }
  const users = graph.to(id, 'uses');
  for (const e of input.effects ?? []) {
    const module = graph.find(e.module, 'module').id;
    if (!users.includes(module)) throw new LoomError(`${graph.fullName(module)} does not use ${id}.`);
    await tx.query('insert into impact (proposal_id, proposal_revision, module_id, result, reason) values ($1, $2, $3, $4, $5)', [proposal.id, revision, module, e.answer, e.reason]);
  }
  await afterEdit(tx, event, proposal.id);
  return { ...(await summary(tx, proposal.id)), contract_changes: showChanges(graph, await changesIn(tx, graph, proposal.id), new Set()) };
}

export async function dropContractChange(tx: Tx, event: number, actor: Actor, input: { proposal: string; contract: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const id = graph.find(input.contract, 'contract').id;
  const change = (await changesIn(tx, graph, proposal.id)).find((c) => c.contract_id === id);
  if (!change) throw new LoomError(`${proposal.id} does not change ${input.contract}.`);
  await tx.query('delete from proposal_change where id = $1', [change.id]);
  await tx.query('delete from contract_version where id = $1', [change.version_id]);
  await revise(tx, proposal.id);
  await afterEdit(tx, event, proposal.id);
  return summary(tx, proposal.id);
}

/** The lead behind a module confirms that it does not have to change. Their approval is then not needed for it. */
export async function confirmContractEffect(tx: Tx, event: number, actor: Actor, input: { proposal: string; contract: string; module: string; reason: string }) {
  refusedForAgents(actor, 'confirm that a module is not affected');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'open') throw new LoomError(`${proposal.id} is ${proposal.state}, not open.`);
  const contract = graph.find(input.contract, 'contract').id;
  const module = graph.find(input.module, 'module').id;
  const change = (await changesIn(tx, graph, proposal.id)).find((c) => c.contract_id === contract);
  if (!change?.users.some((u) => u.module === module)) throw new LoomError(`${proposal.id} changes nothing that ${graph.fullName(module)} uses there.`);
  if (!leadsBehind(graph, module).includes(actor.actsFor)) throw new LoomError(`Only the lead of the team behind ${graph.fullName(module)} can confirm this.`);
  const { id } = (await row<{ id: number }>(
    tx, "insert into impact (proposal_id, proposal_revision, module_id, result, reason) values ($1, $2, $3, 'not_affected', $4) returning id", [proposal.id, proposal.revision, module, input.reason],
  ))!;
  await tx.query('insert into impact_confirmation (impact_id, person_id) values ($1, $2)', [id, actor.actsFor]);
  await afterEdit(tx, event, proposal.id);
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, state: (await loadProposal(tx, graph, proposal.id)).state };
}
