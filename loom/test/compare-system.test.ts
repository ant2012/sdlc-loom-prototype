// A system that is started as a whole, played by files: no Docker is needed to see the order and what is removed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Report } from '../plugin/compare/compare.ts';

const folder = mkdtempSync(join(tmpdir(), 'compare-system-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const write = (name: string, text: string) => writeFileSync(join(folder, name), text);
const main = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, '../plugin/compare/main.ts'), folder, ...args], { encoding: 'utf8' });
const history = () => readFileSync(join(folder, 'history'), 'utf8').trim().split('\n');

write('project.json', JSON.stringify({
  version: '1',
  start: 'echo "start $VERSION" >> history; [ "$VERSION" != 9 ]; echo "$VERSION" > "running-$COMPOSE_PROJECT_NAME"',
  stop: 'echo "stop $VERSION" >> history; rm -f "running-$COMPOSE_PROJECT_NAME"',
  run: 'sh "$CHECK"', new_every_time: ['MO\\d+'],
  checks: [{ file: 'fee.sh' }, { file: 'slow.sh' }, { file: 'broken.sh', statements: ['SC-2 V1'] }],
}));
write('fee.sh', `v=$(cat "running-$COMPOSE_PROJECT_NAME")
echo "CHECK {\\"statement\\":\\"SC-1 V1\\",\\"case\\":\\"fee\\",\\"holds\\":$([ "$v" = 1 ] && echo true || echo false),\\"saw\\":{\\"order\\":\\"MO$$\\",\\"fee\\":$v}}"
echo 'CHECK {"statement":"SC-1 V2","case":"nothing","holds":true,"saw":"nothing"}'
[ "$v" = 1 ]
`);
write('broken.sh', 'exit 3\n');
write('slow.sh', `[ "$(cat "running-$COMPOSE_PROJECT_NAME")" = 1 ] || sleep 3.5
echo 'CHECK {"statement":"SC-3 V1","case":"wait","saw":"done"}'
`);

test('notices that a version is much slower, though it does the same', () => {
  const done = main('2', '--check', 'slow');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /\| SC-3 V1 \| Same \|/);
  assert.match(done.stdout, /## Much slower[^#]*\| SC-3 V1 \| wait \| 0\.\d s, 0\.\d s \| 3\.\d s \| slow\.sh \|/);
  rmSync(join(folder, 'history'));
});

test('starts each version from fresh, the old one twice, and removes it again', () => {
  const json = join(folder, 'result.json');
  const done = main('2', '--check', 'fee', '--json', json);
  assert.equal(done.status, 0, done.stderr);
  const report: Report = JSON.parse(readFileSync(json, 'utf8'));
  assert.deepEqual([report.old, report.new, report.broken], ['1', '2', []], 'a statement that is no longer true is no check that broke off');
  assert.deepEqual(report.results.map((r) => [r.statement, r.answer]), [['SC-1 V1', 'different'], ['SC-1 V2', 'same']]);
  const [found] = report.results[0]!.cases;
  assert.deepEqual([found!.old, found!.new, found!.noise], [{ fee: 1, 'as the statement says': true }, { fee: 2, 'as the statement says': false }, undefined]);
  assert.deepEqual(history(), ['start 1', 'stop 1', 'start 1', 'stop 1', 'start 2', 'stop 2']);
});

test('says so when a check breaks off or a version does not start, and still removes it', () => {
  const broken = main('2', '--check', 'broken');
  assert.equal(broken.status, 1, broken.stderr);
  assert.match(broken.stdout, /SC-2 V1 \| \*\*Cannot tell/);
  assert.match(broken.stdout, /broken\.sh, new version: ended with code 3/);
  const none = main('9', '--check', 'fee');
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Version 9 did not start/);
  assert.deepEqual(history().slice(-2), ['start 9', 'stop 9']);
  assert.match(main('1').stderr, /Both versions are 1/);
  assert.deepEqual(readdirSync(folder).filter((f) => f.startsWith('running-')), []);
});
