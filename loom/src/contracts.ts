// Contracts: the versions of what modules promise each other, who uses which, and changes to them.
import { LoomError, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Graph, unique } from './graph.ts';
import { agreeWhereReady, loadProposal, openForEditing, revise, summary, type Approvers } from './proposals.ts';
import { currentContents, scenariosLinkedTo } from './scenarios.ts';

export type ContractChange = {
  id: number; contract_id: string; name: string; promise: string; why: string;
  users: { module: string; answer: 'affected' | 'not_affected' | 'cannot_tell' | 'not_assessed'; reason: string; confirmed_by: string | null }[];
};

const usersOf = async (tx: Tx, graph: Graph, contract: string) => unique([
  ...graph.to(contract, 'uses'),
  ...(await rows(
    tx, 'select u.module_id from contract_use u join contract_version v on v.id = u.contract_version_id where v.contract_id = $1 and u.ended_event is null order by u.event_id', [contract],
  )).map((u) => u.module_id as string),
]);

export async function changesIn(tx: Tx, proposal: string): Promise<ContractChange[]> {
  const changes = await rowsOf(tx, 'proposal_id', [proposal], 'select * from contract_change where proposal_id = any($1) and dropped_event is null order by id');
  if (!changes.length) return [];
  const graph = await Graph.load(tx);
  const result: ContractChange[] = [];
  for (const c of changes) {
    const effects = await rows(tx, 'select distinct on (module_id) * from contract_effect where change_id = $1 order by module_id, id desc', [c.id]);
    const users = (await usersOf(tx, graph, c.contract_id)).map((module) => {
      const e = effects.find((x) => x.module_id === module);
      return { module, answer: e?.answer ?? 'not_assessed', reason: e?.reason ?? '', confirmed_by: e?.confirmed_by ?? null };
    });
    result.push({ ...(c as any), users });
  }
  return result;
}

/** Without a confirmed "not affected", a module counts as affected, and the lead behind it approves. */
export async function addContractApprovers(tx: Tx, to: Approvers, changes: ContractChange[]) {
  for (const c of changes) {
    const affected = c.users.filter((u) => u.answer !== 'not_affected' || !u.confirmed_by).map((u) => u.module);
    for (const module of unique([...to.graph.to(c.contract_id, 'exposes'), ...affected])) to.leads(module, true);
    for (const s of await currentContents(tx, await scenariosLinkedTo(tx, affected, ['module']))) {
      for (const p of s.processes) to.owners(p, false);
    }
  }
}

export const showChanges = (graph: Graph, changes: ContractChange[]) => changes.map((c) => ({
  contract: graph.brief(c.contract_id), new_version: c.name, promise: c.promise, why: c.why || undefined,
  users: c.users.map((u) => ({
    module: graph.brief(u.module), answer: u.answer, reason: u.reason || undefined,
    ...(u.answer === 'not_affected' && { without_evidence: true }),
    ...(u.confirmed_by ? { confirmed_by: graph.brief(u.confirmed_by) }
      : u.answer === 'not_affected' && { waiting_for: leadsBehind(graph, u.module).map((p) => graph.brief(p)) }),
  })),
}));

const leadsBehind = (graph: Graph, module: string) => unique(graph.teamsBehind(module).flatMap((t) => graph.leadsOf(t, module).map((l) => l.approves)));

type ContractVersionInput = { name: string; promise?: string; used_by?: string[]; no_longer_used_by?: string[]; removed?: boolean };

/** Which versions of a contract exist, and which modules use each of them. */
export async function describeContract(tx: Tx, event: number, input: { contract: string; versions: ContractVersionInput[] }) {
  const graph = await Graph.load(tx);
  const { id } = graph.find(input.contract, 'contract');
  for (const v of input.versions) {
    const known = await row(tx, 'select id, promise from contract_version where contract_id = $1 and name = $2 and removed_event is null', [id, v.name]);
    if (!known && !v.promise) throw new LoomError(`${id} has no version ${v.name} yet. Say what it promises.`);
    if (known && v.promise && known.promise !== v.promise) throw new LoomError(`Version ${v.name} of ${id} promises something else already. A different promise is a new version.`);
    const version = known?.id ?? (await row(
      tx, 'insert into contract_version (contract_id, name, promise, event_id) values ($1, $2, $3, $4) returning id', [id, v.name, v.promise, event],
    ))!.id;
    for (const m of v.used_by ?? []) await setUse(tx, event, version, graph.find(m, 'module').id, true);
    for (const m of v.no_longer_used_by ?? []) await setUse(tx, event, version, graph.find(m, 'module').id, false);
    if (!v.removed) continue;
    const users = await rows(tx, 'select module_id from contract_use where contract_version_id = $1 and ended_event is null', [version]);
    if (users.length) throw new LoomError(`Version ${v.name} is still used by ${users.map((u) => graph.fullName(u.module_id)).join(', ')}.`);
    await tx.query('update contract_version set removed_event = $2 where id = $1', [version, event]);
  }
  return readContract(tx, graph, id);
}

const setUse = (tx: Tx, event: number, version: number, module: string, uses: boolean) => (uses
  ? tx.query('insert into contract_use (contract_version_id, module_id, event_id) values ($1, $2, $3) on conflict do nothing', [version, module, event])
  : tx.query('update contract_use set ended_event = $3 where contract_version_id = $1 and module_id = $2 and ended_event is null', [version, module, event]));

export async function readContract(tx: Tx, graph: Graph, id: string) {
  const versions = await rows(tx, 'select * from contract_version where contract_id = $1 order by id', [id]);
  const uses = await rows(tx, 'select * from contract_use where contract_version_id = any($1) and ended_event is null order by event_id', [versions.map((v) => v.id)]);
  const users = await usersOf(tx, graph, id);
  const scenarios = (await currentContents(tx, await scenariosLinkedTo(tx, users, ['module']))).filter((c) => c.modules.some((m) => users.includes(m)) && ['agreed', 'in_effect'].includes(c.state));
  const known = new Set(uses.map((u) => u.module_id));
  return {
    contract: graph.brief(id),
    versions: versions.map((v) => {
      const used_by = uses.filter((u) => u.contract_version_id === v.id).map((u) => graph.brief(u.module_id));
      return {
        version: v.name, promise: v.promise, from: v.proposal_id ? graph.brief(v.proposal_id) : undefined, used_by,
        ...(v.removed_event ? { removed: true } : !used_by.length && v.id !== versions.at(-1)!.id && { nobody_uses_it: true }),
      };
    }),
    used_without_a_version: users.filter((u) => !known.has(u)).map((u) => graph.brief(u)),
    scenarios_that_depend_on_it: { total: scenarios.length, first: scenarios.slice(0, 20).map((c) => graph.brief(c.scenario_id)) },
  };
}

type Effect = { module: string; answer: 'affected' | 'not_affected' | 'cannot_tell'; reason: string };

export async function proposeContractChange(
  tx: Tx, event: number, actor: Actor, input: { proposal: string; contract: string; version: string; promise: string; why?: string; effects?: Effect[] },
) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  if (proposal.scenario_kind !== 'change') throw new LoomError('Changing a contract is a change. Start a proposal of the kind "change".');
  const { id } = graph.find(input.contract, 'contract');
  if (await row(tx, 'select from contract_version where contract_id = $1 and name = $2', [id, input.version])) throw new LoomError(`${id} has a version ${input.version} already.`);
  await tx.query('update contract_change set dropped_event = $3 where proposal_id = $1 and contract_id = $2 and dropped_event is null', [proposal.id, id, event]);
  const change = (await row<{ id: number }>(
    tx, 'insert into contract_change (proposal_id, contract_id, name, promise, why, event_id) values ($1, $2, $3, $4, $5, $6) returning id',
    [proposal.id, id, input.version, input.promise, input.why ?? '', event],
  ))!.id;
  const users = await usersOf(tx, graph, id);
  for (const e of input.effects ?? []) {
    const module = graph.find(e.module, 'module').id;
    if (!users.includes(module)) throw new LoomError(`${graph.fullName(module)} does not use ${id}.`);
    await tx.query('insert into contract_effect (change_id, module_id, answer, reason, event_id) values ($1, $2, $3, $4, $5)', [change, module, e.answer, e.reason, event]);
  }
  await revise(tx, proposal.id);
  return { ...(await summary(tx, proposal.id)), contract_changes: await showChanges(graph, await changesIn(tx, proposal.id)) };
}

export async function dropContractChange(tx: Tx, event: number, actor: Actor, input: { proposal: string; contract: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { rowCount } = await tx.query(
    'update contract_change set dropped_event = $3 where proposal_id = $1 and contract_id = $2 and dropped_event is null', [proposal.id, graph.find(input.contract, 'contract').id, event],
  );
  if (!rowCount) throw new LoomError(`${proposal.id} does not change ${input.contract}.`);
  await revise(tx, proposal.id);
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
  const change = (await changesIn(tx, proposal.id)).find((c) => c.contract_id === contract);
  if (!change?.users.some((u) => u.module === module)) throw new LoomError(`${proposal.id} changes nothing that ${graph.fullName(module)} uses there.`);
  if (!leadsBehind(graph, module).includes(actor.actsFor)) throw new LoomError(`Only the lead of the team behind ${graph.fullName(module)} can confirm this.`);
  await tx.query("insert into contract_effect (change_id, module_id, answer, reason, confirmed_by, event_id) values ($1, $2, 'not_affected', $3, $4, $5)", [
    change.id, module, input.reason, actor.actsFor, event,
  ]);
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, state: (await loadProposal(tx, graph, proposal.id)).state };
}

/** The new version exists next to the old one from now on. Modules move to it one after another. */
export const putContractsIntoEffect = (tx: Tx, event: number, proposal: string) => tx.query(
  `insert into contract_version (contract_id, name, promise, proposal_id, event_id)
   select contract_id, name, promise, proposal_id, $2 from contract_change where proposal_id = $1 and dropped_event is null on conflict do nothing`, [proposal, event],
);
