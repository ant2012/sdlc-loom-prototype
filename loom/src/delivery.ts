// What happens after the agreement: modules, teams, audiences, switching on and off, and going back.
import { each, LoomError, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Editor, Graph, type Brief } from './graph.ts';
import { changesIn } from './contracts.ts';
import { tellStakeholders } from './needs.ts';
import { notify } from './people.ts';
import { approversOf, day, examine, loadProposal, openForEditing, partsOf, revise, summary, type Proposal } from './proposals.ts';
import { contents, currentContents, judge, scenariosLinkedTo, type Content } from './scenarios.ts';

const setState = (tx: Tx, event: number, version: number, state: string) =>
  tx.query('insert into version_state (version_id, state, event_id) values ($1, $2, $3)', [version, state, event]);

// ---- Audiences and rollout ----

/** Whom a version is switched on for. `on` and `off` name audiences; `everyone` comes first and they are the differences. */
export type Audiences = { everyone: boolean; on: string[]; off: string[]; switched: boolean };

export async function audiencesOf(tx: Tx, versions: number[]): Promise<Map<number, Audiences>> {
  const result = new Map<number, Audiences>(versions.map((v) => [v, { everyone: false, on: [], off: [], switched: false }]));
  if (!versions.length) return result;
  for (const v of await rows(tx, "select id from version_now where id = any($1) and state = 'in_effect'", [versions])) result.get(v.id)!.everyone = true;
  for (const s of await rows(tx, 'select * from switch where version_id = any($1) order by id', [versions])) {
    const now = result.get(s.version_id)!;
    now.switched = true;
    if (!s.audience_id) {
      now.on = [];
      now.off = [];
    } else {
      now.on = now.on.filter((a) => a !== s.audience_id);
      now.off = now.off.filter((a) => a !== s.audience_id);
      if (s.is_on && !now.everyone) now.on.push(s.audience_id);
      if (!s.is_on && now.everyone) now.off.push(s.audience_id);
    }
  }
  return result;
}

const showAudiences = (graph: Graph, a: Audiences) => ({
  everyone: a.everyone, ...(a.on.length && { only: a.on.map((i) => graph.brief(i)) }), ...(a.off.length && { except: a.off.map((i) => graph.brief(i)) }),
});

type Step = { audience_id: string | null; pilot: boolean };

export const stepsOf = (tx: Tx, proposal: string) => rowsOf<Step>(
  tx, 'proposal_id', [proposal],
  `select proposal_id, audience_id, pilot from rollout_step r
   where proposal_id = any($1) and revision = (select max(revision) from rollout_step x where x.proposal_id = r.proposal_id) order by position`,
);

/** The rollout that people have approved so far. Without one, everyone gets the change at once. */
async function approvedRollout(tx: Tx, proposal: Proposal) {
  const more = await rows<Proposal>(tx, "select * from proposal where rollout_of = $1 and state = 'agreed' order by event_id", [proposal.id]);
  const steps = (await each([proposal, ...more], (p) => stepsOf(tx, p.id))).flat();
  return { steps: steps.length ? steps : [{ audience_id: null, pilot: false }], end: more.at(-1) ?? proposal };
}

const showSteps = (graph: Graph, steps: Step[]) => steps.map((s) => ({ audience: s.audience_id ? graph.brief(s.audience_id) : 'everyone', ...(s.pilot && { pilot: true }) }));

export async function rolloutOf(tx: Tx, graph: Graph, p: Proposal) {
  const steps = await stepsOf(tx, p.id);
  return {
    ...(p.rollout_of && { goes_beyond_the_rollout_of: graph.brief(p.rollout_of) }),
    ...(steps.length && { rollout: showSteps(graph, steps) }),
    ...((p.ends_when || p.ends_on) && { rollout_ends: [day(p.ends_on), p.ends_when].filter(Boolean).join(', ') }),
    ...(p.overlap && { people_in_two_audiences: p.overlap }),
    ...(p.running_rollout && { running_rollout: p.running_rollout }),
  };
}

export type RolloutInput = {
  proposal: string; steps?: { audience: string; pilot?: boolean }[]; ends_when?: string; ends_on?: string; overlap?: string; running_rollout?: 'continues' | 'ends'; why?: string;
};

/** Says who gets the change, in what order, and what ends a partial rollout. Approved with the proposal. */
export async function planRollout(tx: Tx, event: number, actor: Actor, input: RolloutInput): Promise<unknown> {
  const edit = await Editor.open(tx, event);
  const { graph } = edit;
  const agreed = await loadProposal(tx, graph, input.proposal);
  if (agreed.state === 'agreed') return extendRollout(edit, actor, agreed, input);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  if (proposal.scenario_kind === 'existing') throw new LoomError('Existing behavior is in effect already, so there is nothing to roll out.');
  await revise(tx, proposal.id);
  if (input.steps) {
    const ids = input.steps.map((s) => (s.audience.toLowerCase() === 'everyone' ? null : graph.find(s.audience, 'audience').id));
    if (new Set(ids).size !== ids.length) throw new LoomError('Each audience can appear once.');
    if (ids.includes(null) && ids.at(-1) !== null) throw new LoomError('"everyone" comes last.');
    for (const [i, id] of ids.entries()) {
      await tx.query('insert into rollout_step values ($1, $2, $3, $4, $5, $6)', [proposal.id, proposal.revision + 1, i, id, input.steps[i]!.pilot ?? false, event]);
    }
  }
  await tx.query(
    `update proposal set ends_when = coalesce($2, ends_when), ends_on = coalesce($3, ends_on), overlap = coalesce($4, overlap), running_rollout = coalesce($5, running_rollout)
     where id = $1`, [proposal.id, input.ends_when ?? null, input.ends_on ?? null, input.overlap ?? null, input.running_rollout ?? null],
  );
  return { ...(await summary(tx, proposal.id)), ...(await rolloutOf(tx, graph, await loadProposal(tx, graph, proposal.id))) };
}

/** Going beyond what was approved, also only for longer, needs the same approvals again. */
async function extendRollout(edit: Editor, actor: Actor, change: Proposal, input: RolloutInput) {
  const { tx, event } = edit;
  if (change.scenario_kind !== 'change') throw new LoomError(`${change.id} is not an agreed change.`);
  if (!input.why) throw new LoomError(`${change.id} is agreed. Going beyond its rollout takes a proposal of its own. Say why.`);
  const { id } = await edit.add('proposal', `Rollout of ${edit.graph.item(change.id).name}`);
  await tx.query("insert into proposal (id, scenario_kind, why, rollout_of, event_id) values ($1, 'rollout', $2, $3, $4)", [id, input.why, change.id, event]);
  return planRollout(tx, event, actor, { ...input, proposal: id });
}

// ---- Modules and teams ----

export type ModuleVersionInput = {
  module: string; version: string; changes?: string; released?: boolean; implements?: string[]; removes_leftover_of?: string[];
  effects?: { scenario: string; answer: 'affected' | 'not_affected' | 'cannot_tell'; reason: string }[];
};

/** The version of a scenario that teams deliver next. */
const waiting = async (tx: Tx, scenario: string) =>
  (await contents(tx, "select * from version_now where scenario_id = $1 and state in ('agreed', 'overtaken', 'in_effect') order by state = 'agreed' desc, id desc limit 1", [scenario]))[0];

export async function recordModuleVersion(tx: Tx, event: number, input: ModuleVersionInput) {
  const graph = await Graph.load(tx);
  const module = graph.find(input.module, 'module').id;
  const known = await row(tx, 'select id, released_event from module_version where module_id = $1 and name = $2', [module, input.version]);
  const id: number = known?.id ?? (await row(
    tx, 'insert into module_version (module_id, name, changes, event_id) values ($1, $2, $3, $4) returning id', [module, input.version, input.changes ?? '', event],
  ))!.id;
  for (const ref of input.implements ?? []) {
    const scenario = graph.find(ref, 'scenario').id;
    const version = await waiting(tx, scenario);
    if (!version?.modules.includes(module)) throw new LoomError(`${scenario} has no agreed version that ${graph.fullName(module)} delivers.`);
    await tx.query('insert into implementation values ($1, $2, $3) on conflict do nothing', [version.id, id, event]);
  }
  for (const e of input.effects ?? []) {
    const { rowCount } = await tx.query('insert into module_version_effect values ($1, $2, $3, $4, $5) on conflict do nothing', [id, graph.find(e.scenario, 'scenario').id, e.answer, e.reason, event]);
    if (!rowCount) throw new LoomError(`Whether ${input.version} affects ${e.scenario} was answered already.`);
  }
  for (const s of input.removes_leftover_of ?? []) await removeLeftover(tx, event, { scenario: s });
  if (input.released && !known?.released_event) await tx.query('update module_version set released_event = $2 where id = $1', [id, event]);
  const live = (await currentContents(tx, await scenariosLinkedTo(tx, [module], ['module']))).filter((c) => c.modules.includes(module) && ['agreed', 'in_effect'].includes(c.state));
  const judged = await judge(tx, live);
  const renew = live.filter((c) => judged.get(c.id)!.outdated);
  return {
    module: graph.brief(module), version: input.version, released: !!(input.released || known?.released_event),
    evidence_to_renew: { total: renew.length, first: renew.slice(0, 50).map((c) => graph.brief(c.scenario_id)) },
  };
}

export async function adopt(tx: Tx, event: number, actor: Actor, input: { proposal: string; team: string }) {
  refusedForAgents(actor, 'confirm that a team is ready to work the new way');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'agreed') throw new LoomError(`${proposal.id} is not agreed.`);
  const team = graph.find(input.team, 'team').id;
  if (!graph.leadsOf(team).some((l) => l.approves === actor.actsFor)) throw new LoomError(`Only the lead of ${graph.item(team).name} can confirm this.`);
  const versions = (await partsOf(tx, proposal)).flatMap((p) => (p.draft?.teams.includes(team) ? [p.draft.id] : []));
  if (!versions.length) throw new LoomError(`${proposal.id} does not change how ${graph.item(team).name} works.`);
  for (const v of versions) await tx.query('insert into adoption values ($1, $2, $3, $4) on conflict do nothing', [v, team, actor.actsFor, event]);
  return { proposal: proposal.id, adopted_by: graph.brief(team) };
}

export type Delivery = {
  scenario: Brief; version: number | null; state: string; ready: boolean;
  modules: { module: Brief; implemented_in?: string; verified: boolean; released: boolean }[];
  teams: { team: Brief; adopted: boolean }[];
  on_for: ReturnType<typeof showAudiences>; evidence_expected_later?: { statement: string; by: string }[];
};

export async function deliveryOf(tx: Tx, graph: Graph, list: Content[]): Promise<Delivery[]> {
  const ids = list.map((c) => c.id);
  const built = await rows(
    tx,
    `select i.version_id, m.module_id, m.name, exists (select from module_version l where l.module_id = m.module_id and l.id >= m.id and l.released_event is not null) as released
     from implementation i join module_version m on m.id = i.module_version_id where i.version_id = any($1) order by m.id`, [ids],
  );
  const adopted = await rows(tx, 'select version_id, team_id from adoption where version_id = any($1)', [ids]);
  const audiences = await audiencesOf(tx, ids);
  const judged = await judge(tx, list);
  return list.map((c) => {
    const { verified, expected } = judged.get(c.id)!;
    const modules = c.modules.map((m) => {
      const mine = built.filter((b) => b.version_id === c.id && b.module_id === m);
      return { module: graph.brief(m), implemented_in: mine[0]?.name, verified: verified.has(m), released: mine.some((b) => b.released) };
    });
    const teams = c.teams.map((t) => ({ team: graph.brief(t), adopted: adopted.some((a) => a.version_id === c.id && a.team_id === t) }));
    return {
      scenario: graph.brief(c.scenario_id), version: c.number, state: c.state, modules, teams,
      ready: modules.every((m) => m.verified && m.released) && teams.every((t) => t.adopted),
      on_for: showAudiences(graph, audiences.get(c.id)!),
      ...(expected.length && { evidence_expected_later: expected.map((s) => ({ statement: s.key, by: day(s.expected_by)! })) }),
    };
  });
}

// ---- Switching and going back ----

export type SwitchInput = { proposal: string; on: boolean; audience?: string; scenarios?: string[]; note?: string; code_removed?: boolean };

/**
 * Notes that people now get a change, or no longer get it. Loom never switches anything itself, so this is only what was seen,
 * and it is accepted also where it goes beyond the approved rollout. Loom then points that out.
 */
export async function recordSwitch(tx: Tx, event: number, input: SwitchInput) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'agreed' || proposal.scenario_kind !== 'change') throw new LoomError(`${proposal.id} is not an agreed change.`);
  const audience = input.audience && input.audience.toLowerCase() !== 'everyone' ? graph.find(input.audience, 'audience').id : null;
  const wanted = input.scenarios?.map((s) => graph.find(s, 'scenario').id);
  const all = await partsOf(tx, proposal);
  if (wanted && proposal.batch && !all.every((p) => wanted.includes(p.scenario_id))) throw new LoomError(`The scenarios of ${proposal.id} are a batch, so they are switched together.`);
  let changed = 0;
  for (const part of all.filter((p) => !wanted || wanted.includes(p.scenario_id))) {
    changed += part.action === 'retire'
      ? await switchRetired(tx, event, part.scenario_id, input, audience)
      : part.draft ? await switchVersion(tx, event, part.draft, input, audience) : 0;
  }
  if (!changed) throw new LoomError(`Nothing in ${proposal.id} changes by this.`);
  const whom = audience ? ` for ${graph.item(audience).name}` : '';
  if (input.on) {
    await tellStakeholders(tx, event, graph, proposal.id, `${proposal.id} answers it, and is in effect now${whom}.`);
  }
  const approvers = await approversOf(tx, graph, proposal, all, []);
  await notify(tx, event, [...approvers.needed.keys(), ...approvers.notified.keys()], proposal.id, `It was switched ${input.on ? 'on' : 'off'}${whom}.`);
  return { proposal: proposal.id, scenarios_changed: changed, points: (await rolloutPoints(tx, graph, proposal.id)).map((p) => p.text) };
}

/** A scenario that is no longer wanted stays in effect until everyone is without it. */
async function switchRetired(tx: Tx, event: number, scenario: string, input: SwitchInput, audience: string | null) {
  if (audience) return 0;
  if (input.on) {
    const old = await rows(tx, "select id from version_now where scenario_id = $1 and state in ('agreed', 'overtaken', 'in_effect')", [scenario]);
    for (const v of old) await setState(tx, event, v.id, 'retired');
    if (old.length && !input.code_removed) await tx.query('insert into leftover (scenario_id, event_id) values ($1, $2) on conflict do nothing', [scenario, event]);
    return old.length;
  }
  const last = await row(tx, "select id from version_now where scenario_id = $1 and state = 'retired' order by id desc limit 1", [scenario]);
  if (last) await setState(tx, event, last.id, 'in_effect');
  return last ? 1 : 0;
}

async function switchVersion(tx: Tx, event: number, draft: Content, input: SwitchInput, audience: string | null) {
  if (!['agreed', 'overtaken', 'in_effect', 'switched_off'].includes(draft.state)) return 0;
  const now = (await audiencesOf(tx, [draft.id])).get(draft.id)!;
  const isOn = audience ? now.on.includes(audience) || (now.everyone && !now.off.includes(audience)) : now.everyone && !now.off.length;
  const isOff = audience ? !isOn : !now.everyone && !now.on.length;
  if (input.on ? isOn : isOff) return 0;
  await tx.query('insert into switch (version_id, audience_id, is_on, note, event_id) values ($1, $2, $3, $4, $5)', [draft.id, audience, input.on, input.note ?? '', event]);
  const others = await contents(tx, "select * from version_now where scenario_id = $1 and id <> $2 and state in ('in_effect', 'overtaken')", [draft.scenario_id, draft.id]);
  if (input.on && !audience) {
    for (const v of others) await setState(tx, event, v.id, 'superseded');
    if (draft.state !== 'in_effect') await setState(tx, event, draft.id, 'in_effect');
  } else if (input.on) {
    // An audience has one version at a time, so this one takes the place of an older rollout.
    if (draft.state === 'switched_off') await setState(tx, event, draft.id, 'agreed');
    const rollouts = await audiencesOf(tx, others.filter((v) => v.state === 'overtaken').map((v) => v.id));
    for (const [id, a] of rollouts) {
      if (!a.on.includes(audience!)) continue;
      await tx.query("insert into switch (version_id, audience_id, is_on, note, event_id) values ($1, $2, false, 'Replaced by a newer version', $3)", [id, audience, event]);
      if (a.on.length === 1) await setState(tx, event, id, 'superseded');
    }
  } else if (!audience) {
    if (draft.state === 'in_effect') await bringBack(tx, event, draft);
    await setState(tx, event, draft.id, 'switched_off');
  } else if (!now.everyone && now.on.length === 1) {
    await setState(tx, event, draft.id, 'switched_off');
  }
  return 1;
}

/** The version that was in effect before this one is in effect again. */
async function bringBack(tx: Tx, event: number, version: Content) {
  const before = await row(
    tx,
    `select v.id from version_now v join version_state s on s.version_id = v.id and s.state = 'in_effect'
     where v.scenario_id = $1 and v.id <> $2 and v.state = 'superseded' order by s.id desc limit 1`, [version.scenario_id, version.id],
  );
  if (before) await setState(tx, event, before.id, 'in_effect');
}

/** Gives up an agreed change that is not in effect for everyone. It is done when all who are needed for it agree. */
export async function withdrawAgreed(tx: Tx, event: number, actor: Actor, input: { proposal: string; reason: string }) {
  refusedForAgents(actor, 'give up an agreed change');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'agreed' || proposal.scenario_kind !== 'change') throw new LoomError(`${proposal.id} is not an agreed change.`);
  const parts = await partsOf(tx, proposal);
  const open = parts.filter((p) => p.draft && ['agreed', 'overtaken', 'switched_off'].includes(p.draft.state));
  const everywhere = parts.some((p) => p.draft?.state === 'in_effect');
  const contracts = (await changesIn(tx, proposal.id)).length > 0;
  const retiring = await row(
    tx, "select from version_now where scenario_id = any($1) and state = 'in_effect'", [parts.filter((p) => p.action === 'retire').map((p) => p.scenario_id)],
  );
  if (!open.length && !retiring && !(contracts && !parts.length)) throw new LoomError(`Nothing in ${proposal.id} can be given up: it is in effect for everyone, or a newer version has replaced it. Going back takes a new proposal.`);
  const { needed, productOwners, notified } = await approversOf(tx, graph, proposal, parts, await changesIn(tx, proposal.id));
  // Product owners decide. A pure move or a contract change was approved by team leads only.
  const wanted = productOwners.size ? [...productOwners] : [...needed.keys()];
  if (!wanted.includes(actor.actsFor)) throw new LoomError(`This is up to ${wanted.map((p) => graph.item(p).name).join(', ')}.`);
  await tx.query('insert into withdrawal values ($1, $2, $3, $4) on conflict do nothing', [proposal.id, actor.actsFor, input.reason, event]);
  const said = (await rows(tx, 'select person_id from withdrawal where proposal_id = $1', [proposal.id])).map((w) => w.person_id);
  const missing = wanted.filter((p) => !said.includes(p));
  if (missing.length) {
    await notify(tx, event, missing, proposal.id, `${graph.item(actor.actsFor).name} wants to give up this change: ${input.reason}`);
    return { proposal: proposal.id, state: 'agreed', waiting_for: missing.map((p) => graph.brief(p)) };
  }
  for (const { draft } of open) await setState(tx, event, draft!.id, 'withdrawn');
  // A rollout that this change had overtaken goes on as before.
  for (const { scenario_id } of open) {
    for (const v of await rows(tx, "select id from version_now where scenario_id = $1 and state = 'overtaken'", [scenario_id])) await setState(tx, event, v.id, 'agreed');
  }
  if (contracts) {
    await tx.query(
      `update contract_version v set removed_event = $2 where proposal_id = $1 and removed_event is null
         and not exists (select from contract_use u where u.contract_version_id = v.id and u.ended_event is null)`, [proposal.id, event],
    );
  }
  // Parts that everyone already gets stay as they are, and with them the agreement.
  if (!everywhere) await tx.query("update proposal set state = 'withdrawn', state_reason = $2 where id = $1", [proposal.id, input.reason]);
  await reopenDependents(tx, event, graph, open.map((p) => p.draft!.id), proposal.id);
  await notify(tx, event, [...needed.keys(), ...notified.keys()], proposal.id, `The agreed change was given up: ${input.reason}`);
  await tellStakeholders(tx, event, graph, proposal.id, `${proposal.id} was given up: ${input.reason}. It is unanswered again, unless something else answers it.`);
  return { proposal: proposal.id, state: everywhere ? 'agreed' : 'withdrawn', scenarios_changed: open.length };
}

/** What was built on a version that is gone has to be approved again. An agreed change counts as a proposal until then. */
async function reopenDependents(tx: Tx, event: number, graph: Graph, gone: number[], because: string) {
  const list = await rows<{ id: string; state: string }>(
    tx, `select distinct p.id, p.state from version v join proposal p on p.id = v.proposal_id where v.based_on = any($1) and p.state in ('draft', 'open', 'agreed')`, [gone],
  );
  for (const { id, state } of list) {
    if (state === 'agreed') {
      const versions = await rows(tx, "select id, state from version_now where proposal_id = $1 and state in ('agreed', 'in_effect', 'overtaken', 'switched_off')", [id]);
      if (versions.some((v) => v.state === 'in_effect')) continue;
      for (const v of versions) await setState(tx, event, v.id, 'proposed');
      await tx.query("update proposal set state = 'open' where id = $1", [id]);
    }
    await tx.query('update proposal set revision = revision + 1 where id = $1', [id]);
    if (state === 'draft') continue;
    const seen = await examine(tx, graph, await loadProposal(tx, graph, id));
    await notify(tx, event, seen.approvals.map((a) => a.person.id), id, `${because}, which it builds on, was given up. It has to be approved again.`);
  }
}

export async function removeLeftover(tx: Tx, event: number, input: { scenario: string }) {
  const { id } = (await Graph.load(tx)).find(input.scenario, 'scenario');
  const { rowCount } = await tx.query('update leftover set removed_event = $2 where scenario_id = $1 and removed_event is null', [id, event]);
  if (!rowCount) throw new LoomError(`${id} has no leftover code.`);
  return { scenario: id, code_removed: true };
}

// ---- What does not fit ----

export type Point = { kind: string; about: string; text: string; people: string[] };

/** Where what is switched on differs from the approved rollout, or a rollout does not end. */
export async function rolloutPoints(tx: Tx, graph: Graph, only?: string): Promise<Point[]> {
  const proposals = await rows<{ id: string }>(
    tx, `select distinct p.id from proposal p join version_now v on v.proposal_id = p.id join switch s on s.version_id = v.id
         where p.state = 'agreed' and v.state in ('agreed', 'overtaken', 'in_effect', 'switched_off') and ($1::text is null or p.id = $1) order by p.id`, [only ?? null],
  );
  const points: Point[] = [];
  const today = day(new Date())!;
  for (const { id } of proposals) {
    const proposal = await loadProposal(tx, graph, id);
    const parts = await partsOf(tx, proposal);
    const { steps, end } = await approvedRollout(tx, proposal);
    const people = [...(await approversOf(tx, graph, proposal, parts, [])).needed.keys()];
    const add = (kind: string, about: string, text: string) => points.push({ kind, about, text, people });
    const live = parts.flatMap((p) => (p.draft && ['agreed', 'overtaken', 'in_effect', 'switched_off'].includes(p.draft.state) ? [p.draft] : []));
    const delivery = new Map((await deliveryOf(tx, graph, live)).map((d) => [d.scenario.id, d]));
    const audiences = await audiencesOf(tx, live.map((d) => d.id));
    let partly = false;
    for (const draft of live) {
      const a = audiences.get(draft.id)!;
      const on = [...a.on, ...(a.everyone ? [null] : [])];
      if (a.on.length) partly = true;
      if (draft.state === 'switched_off') add('switched_off', draft.scenario_id, `Version ${draft.number} is switched off. Switch it on again, replace it, or give it up.`);
      else if (a.off.length) add('switched_off', draft.scenario_id, `Version ${draft.number} is switched off for ${a.off.map((x) => graph.item(x).name).join(', ')}.`);
      for (const audience of on) {
        const place = steps.findIndex((s) => s.audience_id === audience);
        const name = audience ? graph.item(audience).name : 'everyone';
        if (place < 0) add('beyond_rollout', draft.scenario_id, `Version ${draft.number} is switched on for ${name}, which goes beyond the approved rollout of ${id}.`);
        else if (audience) {
          const skipped = steps.slice(0, place).filter((s) => s.audience_id && !on.includes(s.audience_id));
          if (skipped.length) add('beyond_rollout', draft.scenario_id, `Version ${draft.number} is switched on for ${name}, before ${skipped.map((s) => graph.item(s.audience_id!).name).join(', ')}, who come first in ${id}.`);
        }
      }
      const d = delivery.get(draft.scenario_id)!;
      if (on.length && !d.ready) {
        const missing = [
          ...d.modules.filter((m) => !m.verified).map((m) => `${m.module.name} is not verified`),
          ...d.modules.filter((m) => !m.released).map((m) => `${m.module.name} is not known to be released`),
          ...d.teams.filter((t) => !t.adopted).map((t) => `${t.team.name} has not adopted it`),
        ];
        add('not_ready', draft.scenario_id, `Version ${draft.number} is in effect before it is ready: ${missing.join(', ')}.`);
      }
    }
    if (partly && end.ends_on && day(end.ends_on)! < today) add('rollout_overdue', id, `Its partial rollout should have ended on ${day(end.ends_on)}. Give it to everyone, give it up, or propose to extend it.`);
    if (proposal.batch && new Set(live.map((d) => JSON.stringify([audiences.get(d.id)!.everyone, [...audiences.get(d.id)!.on].sort()]))).size > 1) add('batch_apart', id, 'Its scenarios are a batch, but are not switched on for the same people.');
  }
  return points;
}

/** Answers of "not affected" that nothing has proven yet. */
export async function unprovenAnswers(tx: Tx, only?: string[]) {
  const answers = await rows<{ proposal_id: string; scenario_id: string; reason: string; built: number | null }>(
    tx,
    `select i.proposal_id, i.scenario_id, i.reason, (
       select min(m.event_id) from implementation m join version v on v.id = m.version_id where v.proposal_id = i.proposal_id) as built
     from (select distinct on (proposal_id, scenario_id) * from impact order by proposal_id, scenario_id, id desc) i
     join proposal p on p.id = i.proposal_id
     where i.answer = 'not_affected' and p.state = 'agreed' and ($1::text[] is null or i.scenario_id = any($1)) order by i.id`, [only ?? null],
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
