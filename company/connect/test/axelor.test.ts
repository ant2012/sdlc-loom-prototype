import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { receive } from '../src/connector.ts'
import { Memory } from '../src/memory.ts'
import { topics, type Need } from '../src/messages.ts'
import { Axelor, productionConnector } from '../src/production.ts'

/** Lets everybody in, and fails at everything else in one of the two ways Axelor has. */
async function failing(status: number, body: object, use: (url: string, tries: () => number) => Promise<void>) {
  let tries = 0
  const server = createServer((from, to) => {
    from.resume()
    if (from.url === '/callback') return to.writeHead(200, { 'set-cookie': ['CSRF-TOKEN=t', 'JSESSIONID=s'] }).end()
    tries++
    to.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, () => tries)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

for (const [how, status, body] of [['an error', 500, { error: 'broken' }], ['an answer that says it failed', 200, { status: -1, data: { message: 'broken' } }]] as const) {
  test(`an order at which Axelor fails eight times with ${how} is set aside`, { timeout: 10_000 }, async () => {   // SC-431 V7
    await failing(status, body, async (url, tries) => {
      const memory = new Memory()
      const need: Need = { from: 'shop', number: 'R1', name: 'Online order R1', at: '2026-01-01T00:00:00Z', products: { 'P-BOX': 1 } }
      const connector = productionConnector(new Axelor(url, 'admin', 'admin', 'x'), memory)
      assert.equal(await receive(connector, memory, { topic: topics.shop, key: 'R1', message: need }, AbortSignal.timeout(5000), 0), true)
      assert.deepEqual([tries(), memory.asides().map((a) => a.key)], [8, ['R1']])
    })
  })
}
