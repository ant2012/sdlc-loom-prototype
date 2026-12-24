// Draws docs/database.md from the tables themselves. A test fails when the file is out of date.
import { writeFile } from 'node:fs/promises';
import type pg from 'pg';
import { openPool } from '../src/db.ts';

export const file = new URL('../../docs/database.md', import.meta.url);

const groups: [title: string, about: string, tables: string[]][] = [
  ['Items and links', `Everything that can be linked or discussed is a row in \`item\`, and \`kind\` says what it is. **People and teams are items too**, so there is no table for them. Who leads, belongs to, approves, or delivers what is in \`link\`.`,
    ['item', 'link', 'uncovered_part', 'event']],
  ['Scenarios', 'The scenario itself is an item. Its content is in versions, and a version consists of statements.',
    ['version', 'version_link', 'version_state', 'statement', 'version_statement', 'version_check', 'version_step', 'version_branch', 'version_next', 'evidence', 'looks_wrong', 'looks_wrong_closing', 'version_search', 'version_alike']],
  ['Proposals and decisions', '`person_id` is always an item of the kind `person`.',
    ['proposal', 'proposal_item', 'proposal_need', 'impact', 'impact_confirmation', 'approval', 'overlap_dismissal', 'decision', 'decision_version']],
  ['User needs', 'What stakeholders asked for, and what an owner answered. What became of a need follows from the proposals that answer it.', ['need', 'need_answer', 'need_link']],
  ['People and messages', 'Who approves for whom, who was asked, and what people and Loom said about an item.',
    ['delegation', 'request', 'message', 'question_closing', 'notification', 'point_dismissal']],
  ['Delivery', 'Who gets which version, and what modules and teams have done for it. Audiences are items.',
    ['rollout_step', 'switch', 'module_version', 'module_version_effect', 'implementation', 'adoption', 'leftover', 'withdrawal', 'decision_review', 'conflict']],
  ['Contracts', 'What modules promise each other. The contract itself is an item.', ['contract_version', 'contract_use', 'contract_change', 'contract_effect']],
  ['Work tracker', 'What Loom has read. It changes nothing there.', ['ticket', 'ticket_reference', 'ticket_without_scenario']],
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
    where f.contype = 'f' order by 1, a.attnum`)).rows;
  const kinds = (await pool.query(`select t.typname as type, string_agg(e.enumlabel, ', ' order by e.enumsortorder) as values
    from pg_enum e join pg_type t on t.oid = e.enumtypid group by 1 order by 1`)).rows;

  const placed = groups.flatMap(([, , tables]) => tables).sort();
  const real = [...new Set(columns.map((c) => c.table))].sort();
  if (String(placed) !== String(real)) throw new Error(`db/diagram.ts places ${placed}, but the tables are ${real}`);

  const diagram = (tables: string[]) => [
    'erDiagram',
    ...references.filter((r) => tables.includes(r.table) && !['event_id', 'ended_event', 'dropped_event'].includes(r.name))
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

Every table and column. For the ideas behind them, start with the [model](model.md). The tables are created by [schema.sql](../loom/db/schema.sql) and the files next to it.

\`version_search\` is only an index of the text. Every other table except \`event\` has an \`event_id\`: the action that created the row, who did it, and for whom. These links are left out of the diagrams.

${kinds.map((k) => `- \`${k.type}\`: ${k.values}`).join('\n')}

${groups.map(([title, about, tables]) => `## ${title}\n\n${about}\n\n\`\`\`mermaid\n${diagram(tables)}\n\`\`\``).join('\n\n')}
`;
}

if (import.meta.main) {
  const pool = openPool();
  await writeFile(file, await describeDatabase(pool));
  await pool.end();
}
