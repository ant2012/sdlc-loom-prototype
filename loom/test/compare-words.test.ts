import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { readWords } from '../plugin/compare/words.ts';

test('reads what the statements say from a Loom that runs', async (t) => {
  const server = createServer((req, res) => {
    res.statusCode = req.url === '/api/scenarios/SC-1' ? 200 : 404;
    res.end(JSON.stringify({ id: 'SC-1', statements: [{ key: 'outcome', then: 'It is saved' }, { key: 'V1', when: 'Late', then: 'It is refused' }] }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  assert.deepEqual([...await readWords(address, ['SC-1 V1', 'SC-1 outcome'])], [['SC-1 outcome', 'It is saved'], ['SC-1 V1', 'Late: It is refused']]);
  await assert.rejects(readWords(address, ['SC-2 V1']), /404/);
});
