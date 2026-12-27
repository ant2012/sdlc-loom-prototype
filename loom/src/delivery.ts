// What happens after the agreement: modules, teams, who gets a change, and going back.
import { LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Graph, type Brief } from './graph.ts';
import type { ContractChange } from './contracts.ts';
import { syncFindings } from './findings.ts';
import { tellStakeholders } from './needs.ts';
import { notify } from './people.ts';
import { approversOf, changesOf, day, examine, loadProposal, partsOf, revise, type Change, type Part, type Proposal } from './proposals.ts';
import { contents, counting, currentContents, judge, scenariosLinkedTo, type Content } from './scenarios.ts';

// ---- Who gets what ----

type Running = { id: number; version: number; process: string; audience: string; product: string; everyone: boolean; modules: string[] };

const inEffectNow = (tx: Tx, scenarios: string[]) => rows<Running & { scenario: string }>(
  tx,
  `select i.id, v.scenario_id as scenario, i.scenario_version_id as version, i.business_process_id as process, i.audience_id as audience, a.product_id as product, a.is_everyone as everyone,
     array(select m.module_id from in_effect_module m where m.in_effect_id = i.id order by m.module_id) as modules
   from in_effect i join scenario_version v on v.id = i.scenario_version_id join audience a on a.id = i.audience_id where v.scenario_id = any($1) and i.ended_at is null order by i.id`, [scenarios],
);

const end = async (tx: Tx, list: { id: number }[]) => (await tx.query('update in_effect set ended_at = now() where id = any($1) and ended_at is null', [list.map((r) => r.id)])).rowCount ?? 0;

async function start(tx: Tx, version: number, process: string, audience: string, modules: string[], note = '') {
  const added = await row<{ id: number }>(
    tx, 'insert into in_effect (scenario_version_id, business_process_id, audience_id, note) values ($1, $2, $3, $4) on conflict do nothing returning id', [version, process, audience, note],
  );
  if (added) await tx.query('insert into in_effect_module select $1, unnest($2::text[])', [added.id, modules]);
  return added ? 1 : 0;
}

const everyoneOf = async (tx: Tx, product: string) => (await row<{ id: string }>(tx, 'select id from audience where product_id = $1 and is_everyone', [product]))!.id;

/** What these people had there before, with the modules that delivered it. */
const hadBefore = (tx: Tx, scenario: string, process: string, audience: string, except: number | null) => row<{ version: number; modules: string[] }>(
  tx,
  `select i.scenario_version_id as version, array(select m.module_id from in_effect_module m where m.in_effect_id = i.id) as modules
   from in_effect i join version_now v on v.id = i.scenario_version_id
   where v.scenario_id = $1 and i.business_process_id = $2 and i.audience_id = $3 and i.ended_at is not null and v.state <> 'withdrawn' and v.id is distinct from $4
   order by i.ended_at desc, i.id desc limit 1`, [scenario, process, audience, except],
);

async function restore(tx: Tx, scenario: string, process: string, audience: string, except: number | null, note = '') {
  const before = await hadBefore(tx, scenario, process, audience, except);
  return before ? start(tx, before.version, process, audience, before.modules, note) : 0;
}

/** Whom a version is in effect for. `except` are those who have another version, though everyone has this one. */
export type Audiences = { everyone: boolean; on: string[]; except: string[]; missing: { process: string; product: string }[] };

export async function audiencesOf(tx: Tx, list: Content[]): Promise<Map<number, Audiences>> {
  const running = Map.groupBy(await inEffectNow(tx, list.map((c) => c.scenario_id)), (r) => r.scenario);
  return new Map(list.map((c) => {
    const all = running.get(c.scenario_id) ?? [];
    const mine = all.filter((r) => r.version === c.id);
    const has = (process: string, product: string) => mine.some((r) => r.everyone && r.process === process && r.product === product);
    const missing = c.applies.filter((a) => !has(a.process, a.product));
    return [c.id, {
      everyone: mine.some((r) => r.everyone) && !missing.length, on: [...new Set(mine.filter((r) => !r.everyone).map((r) => r.audience))],
      except: [...new Set(all.filter((r) => r.version !== c.id && !r.everyone && has(r.process, r.product)).map((r) => r.audience))],
      missing: mine.some((r) => r.everyone) ? missing : [],
    }];
  }));
}

const showAudiences = (graph: Graph, a: Audiences) => ({
  everyone: a.everyone, ...(a.on.length && { only: a.on.map((i) => graph.brief(i)) }), ...(a.except.length && { except: a.except.map((i) => graph.brief(i)) }),
  ...(a.missing.length && { not_yet_in: a.missing.map((m) => ({ process: graph.brief(m.process), product: graph.brief(m.product) })) }),
});

// ---- Agreement ----

/** From now on these processes expect the scenario, or no longer do. */
async function applyPlaces(tx: Tx, changes: Change[]) {
  for (const c of changes) {
    const place = [c.process, c.scenario_id];
    if (c.kind === 'join') {
      await tx.query('insert into process_scenario (business_process_id, scenario_id, position) values ($1, $2, $3) on conflict do nothing', [...place, c.position]);
      await tx.query(
        `insert into process_scenario_product (business_process_id, scenario_id, product_id) select $1, $2, product_id from process_product where business_process_id = $1 and product_id = coalesce($3, product_id)
         on conflict do nothing`, [...place, c.product],
      );
    } else if (c.kind === 'leave') await leavePlace(tx, c);
  }
}

async function leavePlace(tx: Tx, c: Change) {
  const place = [c.process, c.scenario_id];
  if (c.product) await tx.query('delete from process_scenario_product where business_process_id = $1 and scenario_id = $2 and product_id = $3', [...place, c.product]);
  await tx.query(
    `delete from process_scenario where business_process_id = $1 and scenario_id = $2 and ($3::text is null or not exists (
       select from process_scenario_product x where x.business_process_id = $1 and x.scenario_id = $2))`, [...place, c.product],
  );
}

/** Takes joining and leaving back. What a scenario left comes back where it is still in effect, or for all the process serves. */
async function undoPlaces(tx: Tx, changes: Change[]) {
  for (const c of changes) {
    if (c.kind === 'join') await leavePlace(tx, c);
    if (c.kind !== 'leave') continue;
    const still = (await inEffectNow(tx, [c.scenario_id!])).filter((r) => r.process === c.process).map((r) => r.product);
    const products = c.product ? [c.product] : [...new Set(still)];
    await applyPlaces(tx, products.length ? products.map((product) => ({ ...c, kind: 'join' as const, product })) : [{ ...c, kind: 'join' }]);
  }
}

/** Carries out what people have agreed to. */
export async function applyAgreement(tx: Tx, event: number, graph: Graph, proposal: Proposal, parts: Part[], _contracts: ContractChange[]) {
  for (const part of parts) {
    await applyPlaces(tx, part.changes);
    if (!part.draft) continue;
    await tx.query(
      `update scenario_version set number = (select coalesce(max(number), 0) + 1 from scenario_version where scenario_id = $2), previous_version_id = $3 where id = $1`,
      [part.draft.id, part.scenario_id, part.base?.id ?? null],
    );
    await tx.query('update scenario set name = $2 where id = $1', [part.scenario_id, part.draft.title]);
  }
  await tx.query("update proposal set state = 'agreed', agreed_at = now() where id = $1", [proposal.id]);
  for (const part of parts) {
    if (part.draft?.behavior === 'existing') await isInEffect(tx, event, graph, part.draft, part.base, proposal.id);
    else if (!part.draft && part.base) {
      for (const c of part.changes.filter((x) => x.behavior === 'existing')) await switchPlace(tx, c, part.base, true, null, `It works this way already, says ${proposal.id}`);
    }
  }
  // Others for the same scenarios are now compared with this version, so they have to be approved again.
  await tx.query(
    `with others as (
       update proposal_change c set rebased = true from proposal p where p.id = c.proposal_id and p.state in ('draft', 'open')
         and coalesce((select v.scenario_id from scenario_version v where v.id = c.scenario_version_id), c.scenario_id) = any($1) returning c.proposal_id)
     update proposal set revision = revision + 1 where id in (select proposal_id from others)`, [parts.map((p) => p.scenario_id)],
  );
  for (const c of await changesOf(tx, proposal.id)) if (c.withdraws) await goBack(tx, event, graph, c.withdraws, c.reason || proposal.why);
  await syncFindings(tx, event, proposal.id);
}

/** Existing behavior is in effect for everyone. A correction takes the place of what was described wrongly, wherever that is. */
async function isInEffect(tx: Tx, event: number, graph: Graph, draft: Content, base: Content | undefined, because: string) {
  const applies = (await contents(tx, 'select * from version_now where id = $1', [draft.id]))[0]!.applies;
  const here = (r: Running) => applies.some((a) => a.process === r.process && a.product === r.product);
  const running = await inEffectNow(tx, [draft.scenario_id]);
  const wrong = running.filter((r) => r.version === base?.id || !here(r));
  await end(tx, wrong);
  for (const r of wrong.filter(here)) await start(tx, draft.id, r.process, r.audience, draft.modules);
  const left = running.filter((r) => !wrong.includes(r));
  for (const { process, product } of applies) {
    const taken = left.some((r) => r.everyone && r.process === process && r.product === product);
    if (!taken) await start(tx, draft.id, process, await everyoneOf(tx, product), draft.modules);
  }
  if (base) await reopenDependents(tx, event, graph, [base.id], `${because} corrected what it builds on`);
}

/** What was built on a version that is gone has to be approved again. An agreed change counts as a proposal until then. */
async function reopenDependents(tx: Tx, event: number, graph: Graph, gone: number[], why: string) {
  const list = await rows<{ id: string; state: string; started: boolean }>(
    tx,
    `select p.id, p.state, exists (select from proposal_change c join in_effect i on i.scenario_version_id = c.scenario_version_id where c.proposal_id = p.id) as started
     from proposal p where p.state in ('draft', 'open', 'agreed') and exists (
       select from proposal_change c join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id and v.previous_version_id = any($1)) order by p.event_id`, [gone],
  );
  for (const { id, state, started } of list) {
    if (state === 'agreed') {
      // Some already get it, so it cannot be a proposal again.
      if (started) continue;
      await undoPlaces(tx, (await changesOf(tx, id)).filter((c) => c.behavior !== 'existing'));
      await tx.query('update scenario_version set number = null where id in (select scenario_version_id from proposal_change where proposal_id = $1)', [id]);
      await tx.query("update proposal set state = 'open', agreed_at = null where id = $1", [id]);
    }
    await tx.query('update proposal_change c set rebased = true from scenario_version v where v.id = c.scenario_version_id and c.proposal_id = $1 and v.previous_version_id = any($2)', [id, gone]);
    await revise(tx, id);
    if (state === 'draft') continue;
    const now = await Graph.load(tx);
    const seen = await examine(tx, now, await loadProposal(tx, now, id));
    await notify(tx, event, seen.approvals.map((a) => a.person.id), id, `${why}. It has to be approved again.`);
  }
}

/** Gives up what not everyone has got. What everyone has stays: going back on that is a new change. */
async function goBack(tx: Tx, event: number, graph: Graph, id: string, reason: string) {
  const proposal = await loadProposal(tx, graph, id);
  const parts = await partsOf(tx, proposal);
  const { needed, notified } = await approversOf(tx, graph, proposal, parts, []);
  const done = new Set((await rows(tx, 'select d.id from change_done d join proposal_change c on c.id = d.id where c.proposal_id = $1', [id])).map((r) => r.id));
  await tx.query("update proposal set state = 'withdrawn', withdrawn_reason = $2 where id = $1", [id, reason]);
  const gone: number[] = [];
  for (const part of parts) {
    const running = await inEffectNow(tx, [part.scenario_id]);
    const { draft } = part;
    const kept = draft && part.changes.some((c) => c.version_id && done.has(c.id));
    if (draft && !kept) {
      gone.push(draft.id);
      const mine = running.filter((r) => r.version === draft.id);
      await end(tx, mine);
      for (const r of mine.filter((x) => x.everyone)) await restore(tx, part.scenario_id, r.process, r.audience, draft.id);
    }
    const back = part.changes.filter((c) => (c.kind === 'join' || c.kind === 'leave') && c.behavior !== 'existing' && (draft ? !kept : !done.has(c.id)));
    if (!draft) for (const c of back.filter((x) => x.kind === 'join')) await end(tx, running.filter((r) => r.process === c.process && (!c.product || r.product === c.product)));
    await undoPlaces(tx, back);
  }
  await tx.query('update scenario s set name = n.title from scenario_now n where n.scenario_id = s.id and s.id = any($1)', [parts.map((p) => p.scenario_id)]);
  await reopenDependents(tx, event, graph, gone, `${id}, which it builds on, was given up`);
  await notify(tx, event, [...needed.keys(), ...notified.keys(), proposal.author_id], id, `The agreed change was given up: ${reason}`);
  await tellStakeholders(tx, event, graph, id, `${id} was given up: ${reason}. It is unanswered again, unless something else answers it.`);
}

// ---- Modules and teams ----

/**
 * Finds a version of a module, or adds it. A new one takes over what the one before needed, and makes the evidence
 * from earlier ones outdated, except for scenarios that it does not affect.
 */
export async function moduleVersion(tx: Tx, module: string, name: string, more: { released?: boolean; changes?: string; not_affected?: string[] } = {}): Promise<number> {
  const known = await row<{ id: number }>(tx, 'select id from module_version where module_id = $1 and name = $2', [module, name]);
  const before = await row<{ id: number }>(tx, 'select max(id) as id from module_version where module_id = $1', [module]);
  const id = known?.id ?? (await row<{ id: number }>(tx, 'insert into module_version (module_id, name, changes) values ($1, $2, $3) returning id', [module, name, more.changes ?? '']))!.id;
  if (known && more.changes) await tx.query('update module_version set changes = $2 where id = $1', [id, more.changes]);
  if (!known && before?.id) {
    await tx.query('insert into module_dependency (module_version_id, depends_on_module_id) select $2, depends_on_module_id from module_dependency where module_version_id = $1', [before.id, id]);
    await tx.query('insert into contract_use (module_version_id, contract_version_id) select $2, contract_version_id from contract_use where module_version_id = $1', [before.id, id]);
  }
  const about = `exists (select from proof f join version_outcome o on o.outcome_id = f.outcome_id join scenario_version v on v.id = o.scenario_version_id where f.id = e.proof_id and v.scenario_id = any($3))`;
  if (!known) {
    await tx.query(`update evidence e set outdated_by_id = $1 from module_version m where m.id = e.module_version_id and m.module_id = $2 and m.id < $1 and e.outdated_by_id is null and not ${about}`, [id, module, more.not_affected ?? []]);
  } else if (more.not_affected?.length) {
    await tx.query(`update evidence e set outdated_by_id = null from module_version m where m.id = e.module_version_id and m.module_id = $2 and e.outdated_by_id = $1 and ${about}`, [id, module, more.not_affected]);
  }
  if (more.released) await tx.query('update module_version set released_at = now() where id = $1 and released_at is null', [id]);
  return id;
}

export type ModuleVersionInput = {
  module: string; version: string; changes?: string; released?: boolean; out_of_production?: boolean; implements?: string[]; not_affected?: string[];
};

export async function recordModuleVersion(tx: Tx, input: ModuleVersionInput) {
  const graph = await Graph.load(tx);
  const module = graph.find(input.module, 'module').id;
  const id = await moduleVersion(tx, module, input.version, { ...input, not_affected: input.not_affected?.map((s) => graph.find(s, 'scenario').id) });
  for (const ref of input.implements ?? []) {
    const scenario = graph.find(ref, 'scenario').id;
    // A change that waits for this module comes first: a retired scenario, whose code goes, or the version that was agreed last.
    const change = await row<{ id: number }>(
      tx,
      `select c.id from proposal_change c join proposal p on p.id = c.proposal_id left join version_now v on v.id = c.scenario_version_id
         join proposal_change_module m on m.proposal_change_id = c.id and m.module_id = $2
       where coalesce(v.scenario_id, c.scenario_id) = $1 and p.state = 'agreed' and (c.scenario_version_id is null or v.state = any($3))
       order by m.implemented_in_id is not null, c.kind = 'retire' desc, p.agreed_at desc, c.id desc limit 1`, [scenario, module, counting],
    );
    if (!change) throw new LoomError(`${scenario} has no agreed version that ${graph.fullName(module)} delivers.`);
    await tx.query('update proposal_change_module set implemented_in_id = coalesce(implemented_in_id, $3) where proposal_change_id = $1 and module_id = $2', [change.id, module, id]);
  }
  if (input.out_of_production) await tx.query('update module_version set out_of_production_at = coalesce(out_of_production_at, now()), released_at = coalesce(released_at, now()) where id = $1', [id]);
  const live = (await currentContents(tx, await scenariosLinkedTo(tx, [module], ['module']))).filter((c) => c.modules.includes(module) && counting.includes(c.state));
  const judged = await judge(tx, live);
  const renew = live.filter((c) => judged.get(c.id)!.outdated);
  const { released_at } = (await row(tx, 'select released_at from module_version where id = $1', [id]))!;
  return {
    module: graph.brief(module), version: input.version, released: !!released_at,
    evidence_to_renew: { total: renew.length, first: renew.slice(0, 50).map((c) => graph.brief(c.scenario_id)) },
  };
}

export async function adopt(tx: Tx, _event: number, actor: Actor, input: { proposal: string; team: string }) {
  refusedForAgents(actor, 'confirm that a team is ready to work the new way');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'agreed') throw new LoomError(`${proposal.id} is not agreed.`);
  const team = graph.find(input.team, 'team').id;
  if (!graph.leadsOf(team).includes(actor.actsFor)) throw new LoomError(`Only the lead of ${graph.item(team).name} can confirm this.`);
  const changes = (await partsOf(tx, proposal)).filter((p) => (p.draft ?? p.base)?.teams.includes(team)).flatMap((p) => p.changes.filter((c) => (p.draft ? c.version_id : c.kind !== 'leave')));
  if (!changes.length) throw new LoomError(`${proposal.id} does not change how ${graph.item(team).name} works.`);
  for (const c of changes) await tx.query('insert into adoption (proposal_change_id, team_id, confirmed_by_id) values ($1, $2, $3) on conflict do nothing', [c.id, team, actor.actsFor]);
  return { proposal: proposal.id, adopted_by: graph.brief(team) };
}

export type Delivery = {
  scenario: Brief; version: number | null; state: string; ready: boolean;
  modules: { module: Brief; implemented_in?: string; verified: boolean; released: boolean }[];
  teams: { team: Brief; adopted: boolean }[];
  on_for: ReturnType<typeof showAudiences>; evidence_expected_later?: { statement: string; by?: string }[];
};

export async function deliveryOf(tx: Tx, graph: Graph, list: Content[]): Promise<Delivery[]> {
  const ids = list.map((c) => c.id);
  const built = await rows(
    tx,
    `select v.version_id, v.module_id, m.name, exists (select from module_version l where l.module_id = m.module_id and l.id >= m.id and l.released_at is not null) as released
     from version_module v join module_version m on m.id = v.implemented_in_id where v.version_id = any($1)`, [ids],
  );
  const adopted = await rows(tx, 'select a.team_id, c.scenario_version_id as version_id from adoption a join proposal_change c on c.id = a.proposal_change_id where c.scenario_version_id = any($1)', [ids]);
  const audiences = await audiencesOf(tx, list);
  const judged = await judge(tx, list);
  return list.map((c) => {
    const { verified, expected } = judged.get(c.id)!;
    const modules = c.modules.map((m) => {
      const mine = built.find((b) => b.version_id === c.id && b.module_id === m);
      return { module: graph.brief(m), implemented_in: mine?.name, verified: verified.has(m), released: !!mine?.released };
    });
    const teams = c.teams.map((t) => ({ team: graph.brief(t), adopted: adopted.some((a) => a.version_id === c.id && a.team_id === t) }));
    return {
      scenario: graph.brief(c.scenario_id), version: c.number, state: c.state, modules, teams,
      ready: modules.every((m) => m.verified && m.released) && teams.every((t) => t.adopted),
      on_for: showAudiences(graph, audiences.get(c.id)!),
      ...(expected.length && { evidence_expected_later: expected.map((s) => ({ statement: s.key, by: s.by && day(s.by)! })) }),
    };
  });
}

// ---- Switching and going back ----

export type SwitchInput = { proposal: string; on: boolean; audience?: string; scenarios?: string[]; note?: string };

/**
 * Notes that people now get a change, or no longer get it. Loom never switches anything itself, so this is only what was seen,
 * and it is accepted also where it does not fit. Loom then points that out.
 */
export async function recordSwitch(tx: Tx, event: number, input: SwitchInput) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'agreed' || proposal.kind !== 'change') throw new LoomError(`${proposal.id} is not an agreed change.`);
  const audience = input.audience && input.audience.toLowerCase() !== 'everyone' ? graph.find(input.audience, 'audience').id : null;
  const its = audience && await row<{ id: string; product: string; everyone: boolean }>(tx, 'select id, product_id as product, is_everyone as everyone from audience where id = $1', [audience]);
  const wanted = input.scenarios?.map((s) => graph.find(s, 'scenario').id);
  const all = await partsOf(tx, proposal);
  let changed = 0;
  for (const part of all.filter((p) => !wanted || wanted.includes(p.scenario_id))) {
    let done = 0;
    if (part.action === 'retire') done = audience ? 0 : await switchRetired(tx, part.scenario_id, input);
    else if (part.draft) done = await switchVersion(tx, graph, part.draft, input, its || null);
    else if (part.base) for (const c of part.changes) done += await switchPlace(tx, c, part.base, input.on, its || null, input.note);
    if (done) changed++;
  }
  if (!changed) throw new LoomError(`Nothing in ${proposal.id} changes by this.`);
  const whom = audience ? ` for ${graph.fullName(audience)}` : '';
  if (input.on) await tellStakeholders(tx, event, graph, proposal.id, `${proposal.id} answers it, and is in effect now${whom}.`);
  const approvers = await approversOf(tx, graph, proposal, all, []);
  await notify(tx, event, [...approvers.needed.keys(), ...approvers.notified.keys()], proposal.id, `It was switched ${input.on ? 'on' : 'off'}${whom}.`);
  return { proposal: proposal.id, scenarios_changed: changed, points: (await rolloutPoints(tx, graph, proposal.id)).map((p) => p.text) };
}

/** A scenario that is no longer wanted stays in effect until everyone is without it. */
async function switchRetired(tx: Tx, scenario: string, input: SwitchInput) {
  const running = await inEffectNow(tx, [scenario]);
  if (input.on) return end(tx, running);
  if (running.length) return 0;
  const last = await rows<Running>(
    tx, `select i.id, i.scenario_version_id as version, i.business_process_id as process, i.audience_id as audience, array(select m.module_id from in_effect_module m where m.in_effect_id = i.id) as modules
         from in_effect i join scenario_version v on v.id = i.scenario_version_id where v.scenario_id = $1
           and i.ended_at = (select max(x.ended_at) from in_effect x join scenario_version y on y.id = x.scenario_version_id where y.scenario_id = $1)`, [scenario],
  );
  for (const r of last) await start(tx, r.version, r.process, r.audience, r.modules, input.note);
  return last.length;
}

type Whom = { id: string; product: string; everyone: boolean } | null;

async function switchVersion(tx: Tx, graph: Graph, draft: Content, input: SwitchInput, whom: Whom) {
  if (!counting.includes(draft.state)) return 0;
  const running = await inEffectNow(tx, [draft.scenario_id]);
  const mine = running.filter((r) => r.version === draft.id);
  const places = draft.applies.filter((a) => !whom || a.product === whom.product);
  let changed = 0;
  if (input.on) {
    for (const { process, product } of places) {
      const here = running.filter((r) => r.process === process && r.product === product);
      const forAll = here.find((r) => r.version === draft.id && r.everyone);
      if (!whom || whom.everyone) {
        // Everyone has one version now, also those who had another one before.
        changed += await end(tx, here.filter((r) => r !== forAll));
        if (!forAll) changed += await start(tx, draft.id, process, await everyoneOf(tx, product), draft.modules, input.note);
      } else {
        changed += await end(tx, here.filter((r) => r.audience === whom.id && r.version !== draft.id));
        if (!forAll) changed += await start(tx, draft.id, process, whom.id, draft.modules, input.note);
      }
    }
    // Where the scenario no longer applies, nobody gets it any more.
    if (!whom) changed += await end(tx, running.filter((r) => !draft.applies.some((a) => a.process === r.process && a.product === r.product)));
    return changed;
  }
  for (const r of mine.filter((x) => !whom || x.audience === whom.id)) {
    changed += await end(tx, [r]);
    if (r.everyone) await restore(tx, draft.scenario_id, r.process, r.audience, draft.id, input.note);
  }
  if (!whom || whom.everyone || changed) return changed;
  // Everyone has it, and these people do not any more: they get back what everyone had before.
  for (const { process, product } of places) {
    const forAll = mine.find((r) => r.everyone && r.process === process && r.product === product);
    if (!forAll || running.some((r) => r.process === process && r.audience === whom.id)) continue;
    const before = await hadBefore(tx, draft.scenario_id, process, forAll.audience, draft.id);
    if (!before) throw new LoomError(`${draft.scenario_id} is new, so there is no earlier version that ${graph.fullName(whom.id)} could have instead. Record for whom it is on.`);
    changed += await start(tx, before.version, process, whom.id, before.modules, input.note);
  }
  return changed;
}

/** For a scenario whose text stays: it joins or leaves a process, or other modules deliver it. */
async function switchPlace(tx: Tx, c: Change, base: Content, on: boolean, whom: Whom, note = '') {
  const running = await inEffectNow(tx, [base.scenario_id]);
  const within = (r: { process: string; product: string }) => (!c.process || r.process === c.process) && (!c.product || r.product === c.product) && (!whom || r.product === whom.product);
  let changed = 0;
  if (c.kind === 'join') {
    const places = base.applies.filter(within);
    if (!on) return end(tx, running.filter((r) => within(r) && (!whom || r.audience === whom.id)));
    for (const { process, product } of places) {
      if (running.some((r) => r.everyone && r.process === process && r.product === product)) continue;
      changed += await start(tx, base.id, process, whom?.id ?? await everyoneOf(tx, product), base.modules, note);
    }
  } else if (c.kind === 'leave') {
    if (on) return end(tx, running.filter((r) => within(r) && (!whom || r.audience === whom.id)));
    const left = await rows<{ process: string; audience: string; product: string }>(
      tx, `select distinct i.business_process_id as process, i.audience_id as audience, a.product_id as product from in_effect i join audience a on a.id = i.audience_id join scenario_version v on v.id = i.scenario_version_id
           where v.scenario_id = $1 and i.ended_at is not null and a.is_everyone`, [base.scenario_id],
    );
    for (const r of left.filter(within)) changed += await restore(tx, base.scenario_id, r.process, whom?.id ?? r.audience, null, note);
  } else if (c.kind === 'move') {
    const isNew = (r: Running) => JSON.stringify([...r.modules].sort()) === JSON.stringify([...c.modules].sort());
    if (!on) {
      for (const r of running.filter((x) => isNew(x) && (!whom || x.audience === whom.id))) {
        changed += await end(tx, [r]);
        if (r.everyone) await restore(tx, base.scenario_id, r.process, r.audience, null, note);
      }
      return changed;
    }
    for (const r of running.filter((x) => !isNew(x) && within(x))) {
      if (whom && !whom.everyone) {
        if (r.everyone) changed += await start(tx, r.version, r.process, whom.id, c.modules, note);
        continue;
      }
      changed += await end(tx, [r]);
      await start(tx, r.version, r.process, r.audience, c.modules, note);
    }
    if (!whom) await end(tx, running.filter((r) => isNew(r) && !r.everyone));
  }
  return changed;
}

// ---- What does not fit ----

export type Point = { kind: string; about: string; text: string; people: string[] };

/** What is in effect before it is ready, only for some, or switched off. */
export async function rolloutPoints(tx: Tx, graph: Graph, only?: string): Promise<Point[]> {
  const proposals = await rows<{ id: string }>(
    tx, `select p.id from proposal p where p.state = 'agreed' and ($1::text is null or p.id = $1) and exists (
           select from proposal_change c join version_now v on v.id = c.scenario_version_id join in_effect i on i.scenario_version_id = v.id
           where c.proposal_id = p.id and v.behavior = 'changed' and v.state = any($2)) order by p.id`, [only ?? null, counting],
  );
  const points: Point[] = [];
  for (const { id } of proposals) {
    const proposal = await loadProposal(tx, graph, id);
    const parts = await partsOf(tx, proposal);
    const people = [...(await approversOf(tx, graph, proposal, parts, [])).needed.keys()];
    const add = (kind: string, about: string, text: string) => points.push({ kind, about, text, people });
    const live = parts.filter((p) => p.draft?.behavior === 'changed' && counting.includes(p.draft.state));
    const drafts = live.map((p) => p.draft!);
    const delivery = new Map((await deliveryOf(tx, graph, drafts)).map((d) => [d.scenario.id, d]));
    const audiences = await audiencesOf(tx, drafts);
    const names = (list: string[]) => list.map((x) => graph.fullName(x)).join(', ');
    for (const draft of drafts) {
      const a = audiences.get(draft.id)!;
      const isOn = draft.state === 'in_effect' || draft.state === 'partly_in_effect';
      if (draft.state === 'switched_off') add('switched_off', draft.scenario_id, `Version ${draft.number} is switched off. Switch it on again, replace it, or give it up.`);
      else if (a.except.length) add('switched_off', draft.scenario_id, `Version ${draft.number} is switched off for ${names(a.except)}.`);
      else if (draft.state === 'partly_in_effect') {
        const where = a.on.length ? `for ${names(a.on)}` : `in some places. It is missing in ${a.missing.map((m) => `${graph.item(m.process).name} (${graph.item(m.product).name})`).join(', ')}`;
        add('partial_rollout', draft.scenario_id, `Version ${draft.number} is in effect only ${where}. Give it to everyone, or give it up.`);
      }
      const d = delivery.get(draft.scenario_id)!;
      if (isOn && !d.ready) {
        const missing = [
          ...d.modules.filter((m) => !m.verified).map((m) => `${m.module.name} is not verified`),
          ...d.modules.filter((m) => !m.released).map((m) => `${m.module.name} is not known to be released`),
          ...d.teams.filter((t) => !t.adopted).map((t) => `${t.team.name} has not adopted it`),
        ];
        add('not_ready', draft.scenario_id, `Version ${draft.number} is in effect before it is ready: ${missing.join(', ')}.`);
      }
    }
    for (const [batch, together] of Map.groupBy(live.filter((p) => p.batch), (p) => p.batch!)) {
      const same = new Set(together.map((p) => JSON.stringify([audiences.get(p.draft!.id)!.everyone, [...audiences.get(p.draft!.id)!.on].sort()])));
      if (same.size > 1) add('batch_apart', id, `The scenarios of batch ${batch} belong together, but are not in effect for the same people.`);
    }
  }
  return points;
}

/** Answers of "not affected" that nothing has proven yet. If all of a change is in versions from before it was proposed, no software changed for it, and there is nothing to prove. */
export async function unprovenAnswers(tx: Tx, only?: string[]) {
  const answers = await rows<{ proposal_id: string; scenario_id: string; reason: string; built: number | null }>(
    tx,
    `select i.proposal_id, i.scenario_id, i.reason, (
       select min(m.event_id) from proposal_change c join proposal_change_module x on x.proposal_change_id = c.id join module_version m on m.id = x.implemented_in_id where c.proposal_id = i.proposal_id) as built
     from (select distinct on (proposal_id, scenario_id) * from impact where scenario_id is not null order by proposal_id, scenario_id, id desc) i
     join proposal p on p.id = i.proposal_id
     where i.result = 'not_affected' and p.state = 'agreed' and (not exists (select from proposal_change c where c.proposal_id = p.id) or exists (
       select from proposal_change c left join proposal_change_module x on x.proposal_change_id = c.id left join module_version m on m.id = x.implemented_in_id
       where c.proposal_id = p.id and (m.id is null or m.event_id > p.event_id))) and ($1::text[] is null or i.scenario_id = any($1)) order by i.id`, [only ?? null],
  );
  const now = await currentContents(tx, answers.map((a) => a.scenario_id));
  const judged = await judge(tx, now);
  return answers.filter((a) => {
    const content = now.find((c) => c.scenario_id === a.scenario_id);
    if (!content) return false;
    const { level, last } = judged.get(content.id)!;
    return !(a.built && level === 'full' && last > a.built);
  });
}
