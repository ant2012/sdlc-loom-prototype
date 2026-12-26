// Draws docs/database.md from the tables themselves. A test fails when the file is out of date.
import { writeFile } from 'node:fs/promises';
import type pg from 'pg';
import { databaseUrl, openPool } from '../src/db.ts';
import { setup } from '../src/setup.ts';

export const file = new URL('../../docs/database.md', import.meta.url);

const groups: [title: string, about: string, tables: string[]][] = [
  ['Products and business processes', 'What the company sells, and the work behind it.',
    ['business_domain', 'product', 'product_sold_with', 'process_product', 'business_process', 'audience']],
  ['Systems', 'What a module needs from others is recorded for each of its versions.',
    ['system', 'module', 'module_version', 'module_dependency', 'contract', 'contract_version', 'contract_use', 'uncovered_part']],
  ['People', 'A person approves through a role in a team that owns or delivers something.',
    ['person', 'team', 'role', 'team_member', 'team_responsibility', 'stake', 'approval_delegation', 'agent']],
  ['Scenarios', 'A version consists of outcomes: the main one, and one for each variation. An outcome that stays the same belongs to several versions.',
    ['scenario', 'scenario_version', 'version_outcome', 'outcome', 'outcome_product', 'outcome_source', 'outcome_doubt', 'proof', 'process_scenario', 'process_scenario_product', 'scenario_dependency',
      'version_check', 'version_step', 'version_branch', 'version_next', 'version_search', 'version_alike']],
  ['Proposals', 'Each line of a proposal is one change. What stands in the way is a finding.',
    ['proposal', 'proposal_change', 'proposal_change_module', 'approver', 'approval', 'impact', 'impact_confirmation', 'finding']],
  ['User needs', 'What teams and customers asked for. What became of it follows from the changes that answer it.', ['user_need', 'user_need_process', 'user_need_decline', 'user_need_answer', 'user_need_relation']],
  ['Delivery and evidence', 'Who has which version, and what was seen.', ['in_effect', 'in_effect_module', 'adoption', 'evidence']],
  ['Messages and work items', 'What people and agents said, what Loom told people, and what it has read from the work tracker. It changes nothing there.', ['message', 'message_recipient', 'notification', 'ticket', 'ticket_reference']],
  ['Actions', 'Who did what, and when.', ['event']],
];

export async function describeDatabase(pool: pg.Pool): Promise<string> {
  const columns = (await pool.query(`
    select c.relname as table, a.attname as name, t.typname as type, a.attnotnull as required,
      exists (select from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and a.attnum = any(k.conkey)) as pk
    from pg_class c join pg_attribute a on a.attrelid = c.oid join pg_type t on t.oid = a.atttypid
    where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped
    order by c.relname, a.attnum`)).rows;
  const references = (await pool.query(`
    select f.conrelid::regclass::text as table, a.attname as name, f.confrelid::regclass::text as target, a.attnotnull as required,
      exists (select from pg_constraint k where k.conrelid = f.conrelid and k.contype in ('p', 'u') and k.conkey = f.conkey) as once
    from pg_constraint f join pg_attribute a on a.attrelid = f.conrelid and a.attnum = f.conkey[1]
    where f.contype = 'f' and f.connamespace = 'public'::regnamespace order by 1, a.attnum, 3`)).rows;
  const kinds = (await pool.query(`select t.typname as type, string_agg(e.enumlabel, ', ' order by e.enumsortorder) as values
    from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typnamespace = 'public'::regnamespace group by 1 order by 1`)).rows;

  const placed = groups.flatMap(([, , tables]) => tables).sort();
  const real = [...new Set(columns.map((c) => c.table))].sort();
  if (String(placed) !== String(real)) throw new Error(`db/diagram.ts places ${placed}, but the tables are ${real}`);

  const diagram = (tables: string[]) => [
    'erDiagram',
    ...references.filter((r) => tables.includes(r.table) && r.name !== 'event_id')
      .map((r) => `    ${r.target} ${r.required ? '||' : '|o'}--${r.once ? 'o|' : 'o{'} ${r.table} : ${r.name}`),
    ...tables.flatMap((table) => [
      `    ${table} {`,
      ...columns.filter((c) => c.table === table).map((c) => {
        const keys = [c.pk && 'PK', references.some((r) => r.table === table && r.name === c.name) && 'FK'].filter(Boolean).join(', ');
        return `        ${c.type} ${c.name}${keys && ` ${keys}`}${c.required ? '' : ' "optional"'}`;
      }),
      '    }',
    ]),
  ].join('\n');

  return `# Database

<!-- Generated from the tables. Do not edit: run \`npm run db:diagram\` in loom/. -->

Every table and column. For the ideas behind them, start with the [model](model.md). [schema.sql](../loom/db/schema.sql) creates the tables and marks what the concept does not have. [rules.sql](../loom/db/rules.sql) holds the views, and what may never change.

\`version_search\` and \`version_alike\` are only an index of the text. Most other tables have an \`event_id\`: the action that created the row, who did it, and for whom. These links are left out of the diagrams.

${kinds.map((k) => `- \`${k.type}\`: ${k.values}`).join('\n')}

${groups.map(([title, about, tables]) => `## ${title}\n\n${about}\n\n\`\`\`mermaid\n${diagram(tables)}\n\`\`\``).join('\n\n')}
`;
}

if (import.meta.main) {
  // From a new database: where columns were added later, they stand in another order.
  const name = `loom_diagram_${process.pid}`;
  const admin = openPool();
  await admin.query(`create database ${name}`);
  const pool = openPool(databaseUrl.replace(/\/\w+$/, `/${name}`));
  try {
    await setup(pool, 'Nobody');
    await writeFile(file, await describeDatabase(pool));
  } finally {
    await pool.end();
    await admin.query(`drop database ${name}`);
    await admin.end();
  }
}
