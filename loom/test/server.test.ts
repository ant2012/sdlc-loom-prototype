// Loom keeps running when a request is broken or the database goes away.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openPool, read } from '../src/db.ts';
import { sendUi, serve } from '../src/main.ts';
import { openWorld, type World } from './world.ts';

let world: World;
before(async () => { world = await openWorld(); });
after(() => world.close());

test('an address that is none is answered, and the next request works', async () => {
  const ui = await serve(sendUi, 0);
  try {
    for (const path of ['//', '/nothing-here']) assert.equal((await fetch(`http://127.0.0.1:${ui.port}${path}`)).status, 404, path);
  } finally {
    await ui.close();
  }
});

test('an error that nobody expected ends one request, not Loom', async (t) => {
  t.mock.method(console, 'error', () => {});
  const broken = await serve(async () => { throw new Error('unexpected'); }, 0);
  try {
    for (let i = 0; i < 2; i++) assert.equal((await fetch(`http://127.0.0.1:${broken.port}/`)).status, 500);
  } finally {
    await broken.close();
  }
});

test('Loom goes on after the database closed its connections, idle or in use', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const admin = openPool();
  try {
    const { name } = (await world.pool.query('select current_database() as name')).rows[0];
    // Two connections: one is busy when they are closed, the other is idle.
    const [busy, idle] = [await world.pool.connect(), await world.pool.connect()];
    busy.release();
    idle.release();
    const running = assert.rejects(read(world.pool, 'PE-1', (tx) => tx.query('select pg_sleep(30)')), /terminat/);
    const count = async (state: string) => (await admin.query('select count(*) as n from pg_stat_activity where datname = $1 and state = $2', [name, state])).rows[0].n;
    while (!(await count('active')) || !(await count('idle'))) await new Promise((done) => setTimeout(done, 20));
    await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1', [name]);
    await running;
    while (!log.mock.callCount()) await new Promise((done) => setTimeout(done, 20));
    assert.match(String(log.mock.calls[0]!.arguments[0]), /connection to the database was lost/);
    assert.ok((await world.person('PE-1')('/items')).total > 0);
  } finally {
    await admin.end();
  }
});
