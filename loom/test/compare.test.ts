import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, readSeen, render, settle, type Run, type Seen } from '../plugin/compare/compare.ts';

const saw = (values: Record<string, unknown>, name = 'one', statement = 'SC-1 V1'): Seen => ({ statement, case: name, saw: values });
const run = (old: Seen[], again: Seen[], now: Seen[]): Run => ({ check: 'a.sh', setting: '', old, again, new: now });
const one = (...lists: [Seen[], Seen[], Seen[]]) => compare([run(...lists)], { 'a.sh': ['SC-1 V1'] })[0]!;

test('finds the lines of a check in everything else that is printed', () => {
  const line = 'CHECK {"statement":"SC-1 V1","case":"one","saw":{"total":"1"}}';
  assert.deepEqual(readSeen(`starting\n..${line}\r\nCHECK the oil\n`), [saw({ total: '1' })]);
  assert.throws(() => readSeen('CHECK {"statement":'), /not valid JSON/);
  assert.throws(() => readSeen('CHECK {"statement":"SC-1 V1","saw":{}}'), /has to print/);
});

test('says same or different, and shows only what differs', () => {
  assert.equal(one([saw({ a: 1, b: { x: 1, y: 2 } })], [saw({ a: 1, b: { x: 1, y: 2 } })], [saw({ b: { y: 2, x: 1 }, a: 1 })]).answer, 'same');
  const r = one([saw({ a: 1, b: 2 })], [saw({ a: 1, b: 2 })], [saw({ a: 1, b: 3 })]);
  assert.equal(r.answer, 'different');
  assert.deepEqual([r.cases[0]!.old, r.cases[0]!.new], [{ b: 2 }, { b: 3 }]);
  assert.deepEqual(one([saw({ a: 1 })], [saw({ a: 1 })], [saw({})]).cases[0]!.new, { a: null });
  assert.equal(one([saw({ a: null })], [saw({ a: null })], [saw({})]).answer, 'different', 'nothing seen is not the same as empty');
});

test('leaves out what changes by itself', () => {
  const quiet = one([saw({ a: 1, at: 1 })], [saw({ a: 1, at: 2 })], [saw({ a: 1, at: 3 })]);
  assert.deepEqual([quiet.answer, quiet.cases[0]!.noise], ['same', ['at']]);
  assert.equal(one([saw({ a: 1, at: 1 })], [saw({ a: 1, at: 2 })], [saw({ a: 2, at: 3 })]).answer, 'different');
  assert.equal(one([saw({ at: 1 })], [saw({ at: 2 })], [saw({ at: 3 })]).answer, 'cannot_tell');
});

test('never calls something the same that did not run', () => {
  const a = saw({ a: 1 });
  for (const lists of [[[], [a], [a]], [[a], [], [a]], [[a], [a], []], [[], [], []]] as [Seen[], Seen[], Seen[]][]) assert.equal(one(...lists).answer, 'cannot_tell');
  const b = saw({ a: 1 }, 'two');
  assert.equal(one([a, b], [a, b], [a]).answer, 'cannot_tell', 'one case of two is missing');
  assert.equal(one([a, a], [a, a], [a, a]).answer, 'cannot_tell', 'two cases have the same name');
  assert.equal(one([saw({})], [saw({})], [saw({})]).answer, 'cannot_tell', 'nothing was looked at');
  assert.equal(one([a, b], [a, b], [saw({ a: 2 })]).answer, 'different', 'a difference counts, also when another case is missing');
});

test('puts the settings and checks of one statement together, in the order of the numbers', () => {
  const a = saw({ a: 1 }), late = saw({ a: 1 }, 'one', 'SC-10 V1');
  const results = compare([{ ...run([late, a], [late, a], [late, a]), setting: 'x' }, { ...run([a], [a], [saw({ a: 2 })]), setting: 'y' }], {});
  assert.deepEqual(results.map((r) => [r.statement, r.answer, r.cases.length]), [['SC-1 V1', 'different', 2], ['SC-10 V1', 'same', 1]]);
});

test('writes a report for people', () => {
  const seen = (a: unknown) => [{ ...saw({ a }), control: true }];
  const text = render({ old: 'o', new: 'n', results: compare([run(seen('x|y'), seen('x|y'), seen('z'))], { 'a.sh': ['SC-2 V1'] }), broken: ['a.sh: ended with code 1'], without_a_check: ['SC-1 V2'] }, new Map([['SC-1 V1', 'Says a | b']]));
  assert.match(text, /\| SC-1 V1 \| \*\*Different\*\* \| Says a \\\| b \|/);
  assert.match(text, /\| SC-1 V1 \| one \(control\) \| a: x\\\|y \| a: z \| a\.sh \|/);
  assert.match(text, /A control came out differently/);
  assert.match(text, /- SC-2 V1, all: It ran in no version\./);
  assert.match(text, /## Broke off[^#]*code 1/);
  assert.match(text, /## Without a check[^#]*SC-1 V2/);
});

test('a check may judge, and see something else than names and values', () => {
  assert.deepEqual(readSeen('CHECK {"statement":"SC-1 V1","case":"one","holds":true,"saw":"archived"}'), [{ ...saw({ saw: 'archived' }), holds: true }]);
  const judged = (holds: boolean, at: number) => [{ ...saw({ at }), holds }];
  const r = one(judged(true, 1), judged(true, 2), judged(false, 3));
  assert.deepEqual([r.answer, r.cases[0]!.old, r.cases[0]!.new], ['different', { 'as the statement says': true }, { 'as the statement says': false }], 'also when everything else changes by itself');
});

test('texts that are new every time are made equal, inside of everything a check saw', () => {
  const [first, second] = ['MO12', 'MO345'].map((number) => settle([saw({ said: [`${number} is done`, { of: number }], pieces: 12 })], ['\\bMO\\d+']));
  assert.deepEqual(first, second);
  assert.deepEqual(first![0]!.saw, { said: ['… is done', { of: '…' }], pieces: 12 });
});

test('takes the time between the lines, also when they arrive in pieces or together', () => {
  const line = (name: string) => `CHECK {"statement":"SC-1 V1","case":"${name}","saw":"x"}\n`;
  const [a, b, c] = ['one', 'two', 'three'].map(line) as [string, string, string];
  const output = `start\n${a}${b}${c}`;
  const seen = readSeen(output, [[6, 1], [6 + a.length, 4], [6 + a.length + 20, 5], [output.length, 9]]);
  assert.deepEqual(seen.map((s) => s.seconds), [4, 5, 0]);
  assert.equal('seconds' in readSeen(output)[0]!, false);
});

test('lists what became much slower, and leaves the answer as it is', () => {
  const took = (seconds: number, a = 1) => [{ ...saw({ a }), seconds }];
  const slow = one(took(1), took(5), took(190));
  assert.deepEqual([slow.answer, slow.cases[0]!.slower], ['same', { old: 1, again: 5, new: 190 }]);
  assert.equal(one(took(1), took(5), took(9)).cases[0]!.slower, undefined, 'not twice the slower old run');
  assert.equal(one(took(0.1), took(0.1), took(2)).cases[0]!.slower, undefined, 'too short to matter');
  assert.equal(one(took(190), took(190), took(1)).cases[0]!.slower, undefined, 'faster');
  assert.deepEqual(one(took(1), took(1), took(9, 2)).cases[0]!.slower, { old: 1, again: 1, new: 9 }, 'also when it came out differently');
  const text = render({ old: 'o', new: 'n', results: [slow], broken: [] });
  assert.match(text, /## Much slower[^#]*\| SC-1 V1 \| one \| 1\.0 s, 5\.0 s \| 190 s \| a\.sh \|/);
  assert.doesNotMatch(render({ old: 'o', new: 'n', results: [one(took(1), took(1), took(1))], broken: [] }), /slower/);
});
