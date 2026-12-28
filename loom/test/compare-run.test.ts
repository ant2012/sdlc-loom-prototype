// The whole tool, with Docker, on a tiny project in shell. It shows that nothing depends on Ruby or Solidus.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Report } from '../plugin/compare/compare.ts';

const folder = mkdtempSync(join(tmpdir(), 'compare-test-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const code = join(folder, 'code');
const write = (name: string, text: string) => writeFileSync(join(folder, name), text);
const git = (...args: string[]) => execFileSync('git', ['-C', code, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8' }).trim();
const version = (fee: number) => {
  write('code/price.sh', `echo $(($1 + ${fee}))\n`);
  git('add', '.');
  git('commit', '-qm', `Fee ${fee}`);
  return git('rev-parse', 'HEAD');
};
const main = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, '../plugin/compare/main.ts'), folder, ...args], { encoding: 'utf8' });

/** Everything of the tool that Docker has now. */
const leftovers = () => [['ps', '-a', '--format', '{{.Names}}'], ['volume', 'ls', '--format', '{{.Name}}'], ['images', '--format', '{{.Repository}}']]
  .flatMap((args) => execFileSync('docker', args, { encoding: 'utf8' }).split('\n')).filter((l) => /^compare-[0-9a-f]{8}/.test(l));
const before = leftovers();

mkdirSync(code);
git('init', '-q', '-b', 'main');
const first = version(5);
const second = version(7);
write('Dockerfile', 'FROM busybox:1.37\n');
write('project.json', JSON.stringify({
  repository: './code', prepare: 'cp price.sh ready.sh', run: 'sh "$CHECK"',
  checks: [{ file: 'price_check.sh', statements: ['SC-1 V1', 'SC-1 V2'] }, { file: 'broken_check.sh', statements: ['SC-2 V1'] }],
}));
write('price_check.sh', `echo "CHECK {\\"statement\\":\\"SC-1 V1\\",\\"case\\":\\"ten\\",\\"saw\\":{\\"total\\":$(sh ready.sh 10),\\"at\\":\\"$(cat /proc/sys/kernel/random/uuid)\\"}}"
echo 'CHECK {"statement":"SC-1 V2","case":"nothing","saw":{"lines":[]}}'
`);
write('broken_check.sh', 'exit 3\n');
write('words.json', JSON.stringify({ '/scenarios/SC-1': { id: 'SC-1', statements: [{ key: 'V1', when: 'Small order', then: 'A fee is added' }, { key: 'V3', then: 'Other' }] } }));

test('compares a version with the one before', () => {
  const json = join(folder, 'result.json');
  const done = main(second, '--check', 'price', '--words', join(folder, 'words.json'), '--json', json);
  assert.equal(done.status, 0, done.stderr);
  const report: Report = JSON.parse(readFileSync(json, 'utf8'));
  assert.deepEqual([report.old, report.new, report.broken, report.without_a_check], [first, second, [], ['SC-1 V3']]);
  assert.deepEqual(report.results.map((r) => [r.statement, r.answer]), [['SC-1 V1', 'different'], ['SC-1 V2', 'same']]);
  assert.deepEqual([report.results[0]!.cases[0]!.old, report.results[0]!.cases[0]!.new, report.results[0]!.cases[0]!.noise], [{ total: 15 }, { total: 17 }, ['at']]);
  assert.match(done.stdout, /Small order: A fee is added/);
});

test('says so when a check breaks off, and when a version is unknown', () => {
  const broken = main('main', '--old', first, '--check', 'broken');
  assert.equal(broken.status, 1, broken.stderr);
  assert.match(broken.stdout, /SC-2 V1 \| \*\*Cannot tell/);
  assert.match(broken.stdout, /broken_check\.sh, new version: ended with code 3/);
  const unknown = main('nowhere');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /has no version "nowhere"/);
});

test('leaves no containers, volumes, or images behind', () => {
  assert.deepEqual(leftovers().filter((l) => !before.includes(l)), []);
});
