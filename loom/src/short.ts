// Answers for agents without what repeats. People see everything in the UI, and an agent can ask for it with "in_full".
import type { ScenarioRow } from './scenarios.ts';

/** With words, the best matches come first, and more than these are rarely read. */
export const BEST = 10;

export const shortRow = (s: ScenarioRow) => ({
  id: s.id, title: s.title, state: s.state, version: s.version ?? undefined, proposal: s.proposal?.id, processes: s.processes.map((p) => p.id).join(', ') || undefined,
  evidence_level: s.evidence_level, open_questions: s.open_questions || undefined,
  looks_wrong: s.looks_wrong && [...new Set(s.looks_wrong.map((w) => w.statement))].join(', '),
});

type Shown = { statements: { evidence?: Record<string, any>[] }[] };

const mostCommon = (values: string[]) => {
  const counts = Map.groupBy(values, (v) => v);
  return [...counts].toSorted((a, b) => b[1].length - a[1].length)[0]?.[0];
};

/** Says once what holds for most of the evidence. Each entry names only what differs, and is a plain link if nothing does. */
export function shortEvidence<T extends Shown>(shown: T) {
  const flat = (e: Record<string, any>): Record<string, any> => {
    const { at, module, ...rest } = e;
    return { ...rest, module: module?.id ?? 'none' };
  };
  const all = shown.statements.flatMap((s) => (s.evidence ?? []).map(flat));
  if (!all.length) return shown;
  const usual: Record<string, string> = {};
  for (const key of ['kind', 'result', 'seen_on', 'module', 'by']) usual[key] = mostCommon(all.map((e) => e[key]))!;
  // The part up to the version is the same for nearly all links to a repository.
  const start = (link: string) => link.match(/^https:\/\/[^/]+\/[^/]+\/[^/]+\/blob\/[^/]+\//)?.[0] ?? '';
  const base = mostCommon(all.map((e) => start(e.reference)).filter(Boolean));
  const statements = shown.statements.map((s) => ({
    ...s,
    evidence: s.evidence?.map(flat).map(({ reference, ...e }) => {
      const link = base && reference.startsWith(base) ? reference.slice(base.length) : reference;
      const other = Object.fromEntries(Object.entries(e).filter(([k, v]) => v !== undefined && v !== usual[k]));
      return Object.keys(other).length ? { reference: link, ...other } : link;
    }),
  }));
  return { ...shown, statements, evidence_unless_it_says_otherwise: { ...usual, ...(base && { links_start_with: base }) } };
}

export function shortScenario<T extends Shown & { history: ({ version: number | null; state: string } & Shown)[] }>(shown: T) {
  return { ...shortEvidence(shown), history: shown.history.map(({ version, state }) => ({ version, state })) };
}

/** For a second reader, who should not see the first answer yet. */
export const onlySituations = (s: { id: string; title: string; situation: string; statements: { key: string; when?: string }[]; processes: unknown; modules: unknown }) => ({
  id: s.id, title: s.title, situation: s.situation, cases: s.statements.map(({ key, when }) => ({ statement: key, when })), processes: s.processes, modules: s.modules,
});

type Part = { id: string; proposed?: Shown; now?: Shown };

/** One scenario of a proposal, without what the proposal says about itself and the others. */
export function shortPart(p: { id: string; name: string; kind: string; state: string; revision: number; problems: { about: string }[]; scenarios: any[] }) {
  const [part] = p.scenarios as Part[];
  return {
    id: p.id, name: p.name, kind: p.kind, state: p.state, revision: p.revision, problems: p.problems.filter((x) => x.about === part.id),
    scenarios: [{ ...part, proposed: part.proposed && shortEvidence(part.proposed), now: part.now && shortEvidence(part.now) }],
  };
}
