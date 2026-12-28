// Agents point at a statement by a short name, such as "V2". People never see where that is written, so they get its words instead.
import { rows, type Tx } from './db.ts';

type Said = { when: string | null; then: string };

const short = /"(outcome|V\d+)"|(?<![\w/.#=-])V\d+(?![\w-])/g;
const isScenario = (x: unknown): x is string => typeof x === 'string' && /^SC-\d+$/.test(x);
/** What the statements themselves say, names, and what the UI needs to tell statements apart. */
const kept = new Set(['key', 'statement', 'statements', 'changes', 'after', 'when', 'then', 'situation', 'title', 'name', 'reference']);

/** The scenario that something is about: it names it, or it is that scenario. */
const scenarioOf = (x: any): string | undefined => [x.scenario?.id, x.scenario, x.about?.id, x.about, x.id].find(isScenario);

/** Goes through an answer. `text` gets every text, and `list` every list of short names, both with the scenario they are about. */
function walk(x: unknown, about: string | undefined, text: (t: string, about?: string) => unknown, list: (keys: string[], about?: string) => unknown, inside = ''): unknown {
  if (typeof x === 'string') return kept.has(inside) ? x : text(x, about);
  if (Array.isArray(x)) {
    if (inside === 'statements' && x.length && x.every((k) => typeof k === 'string')) return list(x, about);
    return x.map((y) => walk(y, about, text, list, inside));
  }
  if (!x || typeof x !== 'object' || x instanceof Date) return x;
  const its = scenarioOf(x) ?? about;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, its, text, list, k)]));
}

/** Says in words which statement is meant, in everything that people read. */
export async function inWords(tx: Tx, answer: any): Promise<unknown> {
  const found = new Set<string>();
  const note = (about?: string) => about && found.add(about);
  walk(answer, undefined, (t, about) => (t.match(short) || t === 'outcome' ? note(about) : 0), (_keys, about) => note(about));
  if (!found.size) return answer;
  // A statement keeps its number. The words are those of this proposal, else those that count now, else the latest.
  const said = new Map((await rows<Said & { scenario: string; number: number }>(
    tx,
    `select distinct on (v.scenario_id, vo.number) v.scenario_id as scenario, vo.number, o.situation as when, o.expected_outcome as then
     from version_now v join version_outcome vo on vo.scenario_version_id = v.id join outcome o on o.id = vo.outcome_id where v.scenario_id = any($1)
     order by v.scenario_id, vo.number, (v.proposal_id = $2) desc, (v.state in ('in_effect', 'partly_in_effect')) desc, v.id desc`,
    [[...found], typeof answer?.id === 'string' && answer.id.startsWith('PP-') ? answer.id : ''],
  )).map((s) => [`${s.scenario} ${s.number}`, s]));
  const find = (about: string | undefined, key: string) => said.get(`${about} ${key === 'outcome' ? 0 : key.slice(1)}`);
  const named = (about: string | undefined, key: string, otherwise: string) => {
    if (key === 'outcome') return 'what happens normally';
    const { when } = find(about, key) ?? {};
    return when ? `“${when}”` : otherwise;
  };
  return walk(
    answer, undefined,
    (t, about) => {
      const all = t === 'outcome' ? named(about, t, t) : t.replace(short, (whole, quoted) => named(about, quoted ?? whole, whole));
      return all === t ? t : all.replace(/^what happens/, 'What happens');
    },
    (keys, about) => keys.map((key) => ({ key, ...find(about, key) && { when: find(about, key)!.when ?? undefined, then: find(about, key)!.then } })),
  );
}
