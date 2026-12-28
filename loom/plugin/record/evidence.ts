// Turns the cases that a check saw into evidence for statements. It never guesses: what is unclear is left out, with the reason.
import type { Seen } from '../compare/compare.ts';

type Module = { id: string; name: string };
/** What Loom says about a scenario, as far as it is needed here. */
export type Known = { modules?: Module[]; statements: { key: string; proofs?: unknown[]; sources?: { module?: Module }[] }[] };
export type Version = { module: string; version: string };
type Where = { link: string; processes?: string[]; products?: string[]; stand_in?: string };
export type Evidence = {
  statement: string; result: 'matches' | 'differs'; reference: string; observed: string; seen_with: 'real' | 'stand_in'; module: string; seen_on: string; processes?: string[]; products?: string[];
};

const isNamed = (module: Module, name: string) => [module.id, module.name, module.name.split(' / ').at(-1)!].some((n) => n.toLowerCase() === name.toLowerCase());
const short = (value: unknown) => { const s = typeof value === 'string' ? value : JSON.stringify(value); return s.length > 300 ? `${s.slice(0, 300)}…` : s; };

export function evidenceFrom(id: string, seen: Seen[], known: Known, versions: Version[], where: Where): { evidence: Evidence[]; left_out: string[] } {
  const evidence: Evidence[] = [], left_out: string[] = [];
  const mine = Map.groupBy(seen.filter((s) => s.statement.split(' ')[0] === id), (s) => s.statement.slice(id.length + 1));
  for (const [key, cases] of mine) {
    const leave = (why: string) => { left_out.push(`${id} ${key}: ${why}`); };
    const statement = known.statements.find((s) => s.key === key);
    if (!statement) { leave('Loom has no such statement.'); continue; }
    if (cases.some((c) => c.holds === undefined)) { leave('the check does not say in "holds" whether the statement is true.'); continue; }
    if (!statement.proofs?.length) { leave('it does not say yet what proves it. Say so once with record_evidence, in "new_proof".'); continue; }
    if (statement.proofs.length > 1) { leave(`it has ${statement.proofs.length} proofs, and the check does not say which one this is. Use record_evidence.`); continue; }
    const control = cases.find((c) => c.control && !c.holds);
    if (control) { leave(`the control "${control.case}" came out differently, so look at the check first.`); continue; }

    // Where the statement was read says which module does it.
    const modules = [...new Map((statement.sources ?? []).flatMap((s) => (s.module ? [[s.module.id, s.module] as const] : []))).values()];
    const candidates = modules.length ? modules : known.modules ?? [];
    const ran = versions.flatMap((v) => candidates.filter((m) => isNamed(m, v.module)).map((m) => ({ id: m.id, version: v.version })));
    if (ran.length !== 1) {
      leave(ran.length ? 'several of the modules ran. Use record_evidence, and say which one did it.' : `no version was given for ${candidates.map((m) => `"${m.name}"`).join(' or ') || 'its module'}.`);
      continue;
    }
    const wrong = cases.filter((c) => !c.holds);
    const observed = wrong.length
      ? wrong.map((c) => `${c.case}: ${short(c.saw)}`).join('. ')
      : `As described. Cases: ${cases.map((c) => c.case).join('; ')}.`;
    evidence.push({
      statement: key, result: wrong.length ? 'differs' : 'matches', reference: where.link, observed: where.stand_in ? `${where.stand_in}. ${observed}` : observed, seen_with: where.stand_in ? 'stand_in' : 'real',
      module: ran[0]!.id, seen_on: ran[0]!.version, ...(where.processes && { processes: where.processes }), ...(where.products && { products: where.products }),
    });
  }
  return { evidence, left_out };
}
