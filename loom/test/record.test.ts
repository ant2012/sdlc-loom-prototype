// A check that runs, and what becomes evidence of it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { serve } from '../src/main.ts';
import { mcpHandler } from '../src/mcp.ts';
import { evidenceFrom } from '../plugin/record/evidence.ts';
import { describeShop, draft, inEffect, openWorld, type World } from './world.ts';

const payments = { id: 'MO-1', name: 'Shop / Payments' }, stock = { id: 'MO-2', name: 'Shop / Stock' };
const statement = (key: string, more = {}) => ({ key, proofs: [{}], sources: [{ module: payments }], ...more });
const seen = (key: string, more = {}) => ({ statement: `SC-1 ${key}`, case: 'one', saw: { total: 5 }, holds: true, ...more });
const from = (cases: ReturnType<typeof seen>[], statements = [statement('V1')], versions = [{ module: 'payments', version: '1' }]) =>
  evidenceFrom('SC-1', cases, { modules: [payments, stock], statements }, versions, { link: 'here' });

test('one case that differs is enough, and says what was seen', () => {
  const [found] = from([seen('V1'), seen('V1', { case: 'two', holds: false })]).evidence;
  assert.deepEqual([found!.result, found!.observed, found!.module, found!.seen_on, found!.comes_from], ['differs', 'two: {"total":5}', 'MO-1', '1', 'production']);
  assert.equal(from([seen('V1'), seen('V1', { case: 'two' })]).evidence[0]!.observed, 'As described. Cases: one; two.');
});

test('leaves out what is unclear, and says why', () => {
  const why = (...args: Parameters<typeof from>) => { const r = from(...args); assert.equal(r.evidence.length, 0); return r.left_out.join(); };
  assert.match(why([seen('V9')]), /SC-1 V9: Loom has no such statement/);
  assert.match(why([seen('V1', { holds: undefined })]), /does not say in "holds"/);
  assert.match(why([seen('V1')], [statement('V1', { proofs: [] })]), /revise_statements/);
  assert.match(why([seen('V1')], [statement('V1', { proofs: [{}, {}] })]), /2 proofs/);
  assert.match(why([seen('V1', { control: true, holds: false }), seen('V1', { case: 'two' })]), /the control "one" came out differently/);
  assert.match(why([seen('V1')], undefined, [{ module: 'Stock', version: '1' }]), /no version was given for "Shop \/ Payments"/);
  assert.match(why([seen('V1')], [statement('V1', { sources: [] })], [{ module: 'MO-1', version: '1' }, { module: 'Stock', version: '1' }]), /several of the modules ran/);
});

let world: World, mcp: Awaited<ReturnType<typeof serve>>, scenario: string;
const home = mkdtempSync(join(tmpdir(), 'record-test-'));
const repo = join(home, 'repo');
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8' }).trim();
const check = (lines: string) => writeFileSync(join(repo, 'check.mjs'), lines);
const push = () => { git('add', '.'); git('commit', '-qm', 'x'); git('push', '-q', 'origin', 'main'); return git('rev-parse', 'HEAD'); };
const record = (...args: string[]) => new Promise<{ status: number | null; out: string; err: string }>((done) => {
  const child = spawn(process.execPath, [join(import.meta.dirname, '../plugin/record/main.ts'), join(repo, 'check.mjs'), '--version', 'Payments=3.2.0', '--product', 'Web shop', '--product', 'Shop tills', '--production', '--loom', `http://127.0.0.1:${mcp.port}/mcp`, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('close', (status) => done({ status, out, err }));
});
const line = (key: string, holds: boolean) => `console.log('CHECK ' + JSON.stringify({ statement: '${scenario} ${key}', case: 'one', holds: ${holds}, saw: { paid: ${holds} } }));\n`;
const evidenceOf = async () => (await world.person('PE-1')(`/scenarios/${scenario}`)).statements.map((s: any) => (s.evidence ?? []).map((e: any) => [e.result, e.reference]));

before(async () => {
  world = await openWorld();
  mcp = await serve(mcpHandler(world.pool), 0);
  const { agent } = await describeShop(world);
  scenario = await inEffect(world, agent, draft());
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(home, 'origin.git')]);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', join(home, 'origin.git'));
});
after(async () => { await mcp.close(); await world.close(); rmSync(home, { recursive: true, force: true }); });

test('refuses a check that nobody else can see as it ran', async () => {
  check(line('outcome', true));
  assert.match((await record()).err, /Commit and push first/);
  writeFileSync(join(repo, '.gitignore'), 'check.mjs\n');
  git('add', '.');
  git('commit', '-qm', 'x');
  assert.match((await record()).err, /Git does not know check\.mjs/, 'also if it is ignored');
  rmSync(join(repo, '.gitignore'));
  git('add', '.');
  git('commit', '-qm', 'x');
  const { status, err } = await record();
  assert.deepEqual([status, /Push first/.test(err)], [2, true]);
  assert.deepEqual((await evidenceOf()).flat(), []);
});

test('records what the check saw, with the commit it ran at', async () => {
  check(line('outcome', true) + line('V1', false) + 'process.exitCode = 1;\n');
  const commit = push();
  const dry = await record('--dry-run');
  assert.deepEqual([dry.status, (await evidenceOf()).flat()], [0, []], dry.err);
  const { status, out, err } = await record();
  assert.equal(status, 0, err + out);
  const link = `check.mjs at ${commit}`;
  // One for each product.
  assert.deepEqual(await evidenceOf(), [[['matches', link], ['matches', link]], [['differs', link], ['differs', link]]]);
  assert.match(out, /recorded\. 1 of 2 statements are seen as described, and some differ/);
});

test('records nothing if the check broke off', async () => {
  const had = await evidenceOf();
  check(line('outcome', true) + 'process.exitCode = 3;\n');
  push();
  const { status, err } = await record();
  assert.deepEqual([status, /ended with code 3, so nothing was recorded/.test(err)], [2, true]);
  assert.deepEqual(await evidenceOf(), had);
});
