// What the checks saw, compared. No model, and nothing here knows which software was run.

/** One line that a check prints: `CHECK {"statement": "SC-12 V3", "case": "...", "saw": {...}}`. */
export type Seen = { statement: string; case: string; saw: Record<string, unknown>; control?: boolean; /** Whether the check found what the statement says. */ holds?: boolean; /** Since the line before, or since the check started. */ seconds?: number };
/** Everything one check printed in one setting: on the old version twice, and on the new one. */
export type Run = { check: string; setting: string; old: Seen[]; again: Seen[]; new: Seen[] };

export type Answer = 'different' | 'same' | 'cannot_tell';
export type Case = {
  check: string; setting: string; case: string; control: boolean; answer: Answer;
  /** Only what differs. */
  old?: Record<string, unknown>; new?: Record<string, unknown>;
  /** Differs already between two runs of the old version, so it was left out. */
  noise?: string[]; why?: string;
  /** Seconds in the three runs, if the new version took much longer. It does not change the answer. */
  slower?: { old: number; again: number; new: number };
};
export type Result = { statement: string; answer: Answer; cases: Case[] };

const MARK = 'CHECK ';

/** How long the output was, and how many seconds had passed, each time something was printed. */
export type Arrived = [length: number, seconds: number][];

/** Reads the lines of the checks from everything that was printed. A test runner can print something before them on the same line. */
export function readSeen(output: string, arrived?: Arrived): Seen[] {
  let end = -1;
  let before = 0;
  return output.split('\n').flatMap((line) => {
    end += line.length + 1;
    const start = line.indexOf(`${MARK}{`);
    if (start < 0) return [];
    let found: Omit<Partial<Seen>, 'saw'> & { saw?: unknown };
    try {
      found = JSON.parse(line.slice(start + MARK.length));
    } catch {
      throw new Error(`A check printed a line that is not valid JSON: ${line.slice(start, start + 200)}`);
    }
    const { statement, case: name, saw, control, holds } = found;
    if (typeof statement !== 'string' || typeof name !== 'string' || saw === undefined) {
      throw new Error(`A check has to print "statement", "case", and "saw" with what it saw: ${line.slice(start, start + 200)}`);
    }
    const values = saw && typeof saw === 'object' && !Array.isArray(saw) ? saw as Record<string, unknown> : { saw };
    const at = arrived?.find(([length]) => length >= end)?.[1];
    const seconds = at === undefined ? undefined : at - before;
    before = at ?? before;
    return [{ statement, case: name, saw: values, ...(control && { control }), ...(typeof holds === 'boolean' && { holds }), ...(seconds !== undefined && { seconds }) }];
  });
}

const text = (value: unknown): string => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? 'nothing';
const pick = (from: Record<string, unknown>, names: string[]) => Object.fromEntries(names.map((n) => [n, n in from ? from[n] : null]));

/** Numbers, dates, and names that are new every time become the same text, so the rest of the line can still be compared. */
export function settle(seen: Seen[], patterns: string[]): Seen[] {
  const all = patterns.map((p) => new RegExp(p, 'g'));
  const go = (value: unknown): unknown => typeof value === 'string' ? all.reduce((s, p) => s.replace(p, '…'), value)
    : Array.isArray(value) ? value.map(go)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, go(v)])) : value;
  return seen.map((s) => ({ ...s, saw: go(s.saw) as Seen['saw'] }));
}

/** A check that also judges says it here, so a statement that stops being true is noticed, whatever it saw. */
const all = ({ saw, holds }: Seen) => (holds === undefined ? saw : { ...saw, 'as the statement says': holds });

/** Much slower: twice the slower run of the old version, and three seconds more. Less than that also happens by itself. */
function slower(old: Seen, again: Seen, now: Seen): Pick<Case, 'slower'> {
  if (old.seconds === undefined || again.seconds === undefined || now.seconds === undefined) return {};
  const usual = Math.max(old.seconds, again.seconds);
  return now.seconds >= usual * 2 && now.seconds >= usual + 3 ? { slower: { old: old.seconds, again: again.seconds, new: now.seconds } } : {};
}

function compareCase(run: Run, statement: string, name: string): Case {
  const find = (list: Seen[]) => list.filter((s) => s.statement === statement && s.case === name);
  const [old, again, now] = [find(run.old), find(run.again), find(run.new)];
  const about = { check: run.check, setting: run.setting, case: name, control: [...old, ...again, ...now].some((s) => s.control) };
  const twice = [old, again, now].some((l) => l.length > 1);
  if (twice) return { ...about, answer: 'cannot_tell', why: 'The check used the same name for two cases.' };
  const missing = [!old.length && 'the first run of the old version', !again.length && 'the second run of the old version', !now.length && 'the new version'].filter((x) => x !== false);
  if (missing.length) return { ...about, answer: 'cannot_tell', why: `It did not run in ${missing.join(', ')}.` };
  const [a, b, c] = [all(old[0]!), all(again[0]!), all(now[0]!)];
  const names = [...new Set([a, b, c].flatMap(Object.keys))];
  const differ = (x: Record<string, unknown>, y: Record<string, unknown>) => names.filter((n) => text(x[n]) !== text(y[n]));
  const noise = differ(a, b);
  const changed = differ(a, c).filter((n) => !noise.includes(n));
  const more = { ...(noise.length && { noise }), ...slower(old[0]!, again[0]!, now[0]!) };
  if (changed.length) return { ...about, answer: 'different', old: pick(a, changed), new: pick(c, changed), ...more };
  if (noise.length === names.length) return { ...about, answer: 'cannot_tell', ...more, why: names.length ? 'Everything it saw changes by itself.' : 'It saw nothing.' };
  return { ...about, answer: 'same', ...more };
}

/** The answer for each statement. `expected` are those that each check says it is about, so one that breaks off is noticed. */
export function compare(runs: Run[], expected: Record<string, string[]>): Result[] {
  const cases = new Map<string, Case[]>();
  const add = (statement: string, c: Case) => cases.set(statement, [...(cases.get(statement) ?? []), c]);
  for (const run of runs) {
    const all = [...run.old, ...run.again, ...run.new];
    for (const statement of new Set([...(expected[run.check] ?? []), ...all.map((s) => s.statement)])) {
      const names = new Set(all.filter((s) => s.statement === statement).map((s) => s.case));
      for (const name of names) add(statement, compareCase(run, statement, name));
      if (!names.size) add(statement, { check: run.check, setting: run.setting, case: 'all', control: false, answer: 'cannot_tell', why: 'It ran in no version.' });
    }
  }
  const order = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  return [...cases].sort(([a], [b]) => order(a, b)).map(([statement, list]) => ({
    statement, cases: list,
    // One difference is enough. Without one, a case that did not run is never counted as the same.
    answer: list.some((c) => c.answer === 'different') ? 'different' : list.some((c) => c.answer === 'cannot_tell') ? 'cannot_tell' : 'same',
  }));
}

/** What a statement says, by its name. */
export type Words = Map<string, string>;

const names: Record<Answer, string> = { different: 'Different', same: 'Same', cannot_tell: 'Cannot tell' };
const cell = (s: string) => s.replaceAll('|', '\\|').replace(/\s+/g, ' ');
const show = (saw: Record<string, unknown>) => Object.entries(saw).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : text(v)}`).join('<br>');

export type Report = {
  old: string; new: string; results: Result[];
  /** Runs that did not end well. A case after that point can be missing everywhere, so nothing else would show it. */
  broken: string[];
  without_a_check?: string[];
};

/** For people, as Markdown, so that it can be put into a pull request. */
export function render({ old, new: now, results, broken, without_a_check }: Report, words: Words = new Map()): string {
  const out = [`# Statements, before and after`, '', `Old: \`${old}\`. New: \`${now}\`.`, '', '| Statement | Answer | What it says |', '| --- | --- | --- |'];
  for (const r of results) out.push(`| ${r.statement} | ${r.answer === 'same' ? '' : '**'}${names[r.answer]}${r.answer === 'same' ? '' : '**'} | ${cell(words.get(r.statement) ?? '')} |`);
  const several = new Set(results.flatMap((r) => r.cases.map((c) => c.setting))).size > 1;
  const where = (c: Case) => `${c.case}${c.control ? ' (control)' : ''}${several ? `, ${c.setting}` : ''}`;
  const list = (answer: Answer) => results.flatMap((r) => r.cases.filter((c) => c.answer === answer).map((c) => ({ statement: r.statement, c })));
  const different = list('different');
  if (different.length) {
    out.push('', '## Different', '', '| Statement | Case | Old | New | Check |', '| --- | --- | --- | --- | --- |');
    for (const { statement, c } of different) out.push(`| ${statement} | ${cell(where(c))} | ${cell(show(c.old!))} | ${cell(show(c.new!))} | ${c.check} |`);
    if (different.some(({ c }) => c.control)) out.push('', 'A control came out differently. Look at the check first: a control should stay the same.');
  }
  const slow = results.flatMap((r) => r.cases.flatMap((c) => (c.slower ? [{ statement: r.statement, c, took: c.slower }] : []))).sort((a, b) => b.took.new - a.took.new);
  if (slow.length) {
    const time = (seconds: number) => `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
    out.push('', '## Much slower', '', 'The time since the line before, so it includes getting the case ready. It does not change the answer.', '', '| Statement | Case | Old, two runs | New | Check |', '| --- | --- | --- | --- | --- |');
    for (const { statement, c, took } of slow) out.push(`| ${statement} | ${cell(where(c))} | ${time(took.old)}, ${time(took.again)} | ${time(took.new)} | ${c.check} |`);
  }
  const unclear = list('cannot_tell');
  if (unclear.length) out.push('', '## Cannot tell', '', ...unclear.map(({ statement, c }) => `- ${statement}, ${where(c)}: ${c.why}`));
  if (broken.length) out.push('', '## Broke off', '', 'Cases can be missing here.', '', ...broken.map((b) => `- ${b}`));
  const noise = results.flatMap((r) => r.cases.filter((c) => c.noise).map((c) => `- ${r.statement}, ${where(c)}: ${c.noise!.join(', ')}`));
  if (noise.length) out.push('', '## Left out, because it changes by itself', '', ...noise);
  if (without_a_check?.length) out.push('', '## Without a check', '', `Nothing is known about these statements of the same scenarios: ${without_a_check.join(', ')}.`);
  out.push('', '"Same" means the same in the cases that were run. It does not prove that nothing changed anywhere.', '');
  return out.join('\n');
}
