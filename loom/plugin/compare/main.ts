// Says which statements of business scenarios come out differently in two versions of a system.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compare, render, type Report } from './compare.ts';
import { runAll, type Project } from './docker.ts';
import { runSystem, type System } from './system.ts';
import { readWords } from './words.ts';

const usage = `node main.ts <folder of the system> <new version> [options]

A version is a whole commit number, a tag, or a branch. For a system that is started as a whole, it is what its start command takes.

  --old <version>    What to compare with. Otherwise the version just before, or the one that the company runs
  --check <text>     Only checks with this in their file name. Can be given several times
  --words <address>  A Loom that runs, or data/scenarios.json of a copy, to show what the statements say
  --json <file>      Also write the result as JSON
  --logs <folder>    Where to keep everything the runs printed
  --jobs <number>    How many runs at once. Otherwise half of the processors

It ends with 0 if every statement has an answer, with 1 if it cannot tell for some or a check broke off, and with 2 if it could not run.`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { old: { type: 'string' }, check: { type: 'string', multiple: true }, words: { type: 'string' }, json: { type: 'string' }, logs: { type: 'string' }, jobs: { type: 'string' }, help: { type: 'boolean' } },
  });
  const [folder, version] = positionals;
  if (values.help || positionals.length !== 2) {
    console.error(usage);
    process.exit(values.help ? 0 : 2);
  }
  const jobs = values.jobs === undefined ? undefined : Number(values.jobs);
  if (jobs !== undefined && !(Number.isInteger(jobs) && jobs > 0)) throw new Error('--jobs is a number, from 1.');
  const project: Project | System = JSON.parse(await readFile(join(folder!, 'project.json'), 'utf8'));
  const fits = (c: { file: string }) => !values.check || values.check.some((part) => c.file.includes(part));
  const checks: { file: string; statements?: string[] }[] = project.checks.filter(fits);
  if (!checks.length) throw new Error(`No check fits. There are: ${project.checks.map((c) => c.file).join(', ')}`);
  const logs = values.logs ? resolve(values.logs) : await mkdtemp(join(tmpdir(), 'compare-logs-'));
  await mkdir(logs, { recursive: true });

  const say = (text: string) => console.error(text);
  if ('start' in project && jobs) throw new Error('--jobs is only for systems that are built from their code. This one is started once at a time.');
  const { runs, ...versions } = 'start' in project
    ? await runSystem({ folder: folder!, system: project, checks: project.checks.filter(fits), logs, new: version!, old: values.old, say })
    : await runAll({ folder: folder!, project, checks: project.checks.filter(fits), logs, new: version!, old: values.old, jobs, say });
  const results = compare(runs, Object.fromEntries(checks.map((c) => [c.file, c.statements ?? []])));
  const report: Report = { ...versions, results };
  // The result counts, also if the words cannot be read.
  const words = values.words ? await readWords(values.words, results.map((r) => r.statement)).catch((error) => { console.error(`The words are missing: ${error.message}`); }) : undefined;
  if (words) report.without_a_check = [...words.keys()].filter((s) => !results.some((r) => r.statement === s));
  if (values.json) await writeFile(values.json, `${JSON.stringify(report, null, 2)}\n`);
  console.log(render(report, words ?? undefined));
  console.error(`Everything the runs printed is in ${logs}`);
  process.exitCode = report.broken.length || results.some((r) => r.answer === 'cannot_tell') ? 1 : 0;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
