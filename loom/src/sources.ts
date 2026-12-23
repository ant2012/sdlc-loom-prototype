// Which files the scenarios were taken from, so an agent can see what it has not described yet.
import { rows, type Tx } from './db.ts';
import { Graph, PAGE, type Page } from './graph.ts';

/** A link without the line, or the name as it was given. */
const file = `split_part(split_part(e.reference, '#', 1), '?', 1)`;

export async function listSources(tx: Tx, input: { module?: string; words?: string; which_are_missing?: string[]; skip?: number }) {
  const module = input.module && (await Graph.load(tx)).find(input.module, 'module').id;
  const all = await rows<{ file: string; scenarios: string[]; statements: number }>(
    tx,
    `select ${file} as file, array_agg(distinct n.scenario_id order by n.scenario_id) as scenarios, count(distinct e.statement_id)::int as statements
     from evidence e join version_statement vs on vs.statement_id = e.statement_id join scenario_now n on n.id = vs.version_id
     where e.kind = 'source' and n.state not in ('withdrawn', 'retired')
       and ($1::text is null or e.module_id = $1) and ($2::text is null or position(lower($2) in lower(e.reference)) > 0)
     group by 1 order by 1`,
    [module ?? null, input.words ?? null],
  );
  if (input.which_are_missing) {
    const cited = all.map((a) => `/${a.file}`);
    const missing = input.which_are_missing.filter((path) => !cited.some((c) => c.endsWith(`/${path.replace(/^\.?\//, '')}`)));
    return { asked: input.which_are_missing.length, no_scenario_cites: missing };
  }
  const skip = input.skip ?? 0;
  return { total: all.length, found: all.slice(skip, skip + PAGE) } satisfies Page<unknown>;
}
