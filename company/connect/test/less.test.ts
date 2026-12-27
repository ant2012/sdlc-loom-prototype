import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clinicMessages, type Decision, type Delivery, type Supply } from '../src/less.ts'
import { Memory } from '../src/memory.ts'
import { NoAnswer } from '../src/trouble.ts'

const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString()
const clinic = { code: 'N007', name: 'Lurio' }
const line = (code: string, asked: number, approved: number, remark?: string) => ({ code, name: code.toUpperCase(), asked, approved, remark })

class FakeSupply implements Supply {
  requests = new Map<string, Decision & { changed: string }>()
  orders = new Map<string, Delivery>()
  async* approvedSince() { for (const [id, r] of this.requests) yield { id, changed: r.changed } }
  async decision(id: string) { return this.requests.get(id)! }
  async* shipped() { yield* this.orders.keys() }
  async delivery(id: string) { return this.orders.get(id)! }
  decide(id: string, lines: Decision['lines'], more: Partial<Decision> = {}) { this.requests.set(id, { clinic, name: 'Request of N007', changed: day(6), approved: day(6), lines, ...more }) }
  ship(id: string, lines: Delivery['lines'], at = day(7), who = clinic) { this.orders.set(id, { clinic: who, name: `Order ${id}`, shipped: at, lines }) }
}

const setUp = () => {
  const supply = new FakeSupply(), memory = new Memory(), sent: { to: string; subject: string; text: string }[] = []
  const mail = { refuses: '' }
  const program = clinicMessages(supply, memory, ['box', 'syringe'], new Date(day(5)), (code) => (code === 'N007' ? 'n007@example.com' : undefined), 'support@example.com', async (to, subject, text) => {
    if (mail.refuses === to) throw new NoAnswer('not taken')
    sent.push({ to, subject, text })
  })
  return { supply, memory, sent, mail, look: () => program.look(async () => {}) }
}

test('a clinic learns once that less was approved than it asked for', async () => {
  const { supply, sent, look } = setUp()
  supply.decide('a', [line('box', 50, 30, 'Few are left'), line('syringe', 20, 20), line('vaccine', 9, 1)])
  await look()
  Object.assign(supply.requests.get('a')!, { changed: day(8) })   // It became an order.
  await look()
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.to, 'n007@example.com')
  assert.match(sent[0]!.text, /BOX: 50 asked for, 30 approved\. Remark: Few are left/)
  assert.doesNotMatch(sent[0]!.text, /SYRINGE|VACCINE/)
})

test('a request that is approved in full, or before the start, leads to no message', async () => {
  const { supply, sent, look } = setUp()
  supply.decide('full', [line('box', 50, 50), line('syringe', 5, 8)])
  supply.decide('old', [line('box', 50, 30)], { approved: day(4) })
  supply.decide('waiting', [line('box', 50, 30)], { approved: undefined })
  await look()
  assert.deepEqual(sent, [])
})

test('a clinic learns once that the depot sends less, or nothing of a product', async () => {
  const { supply, sent, look } = setUp()
  supply.ship('o', [{ code: 'box', name: 'BOX', ordered: 30, sent: 20 }, { code: 'syringe', name: 'SYRINGE', ordered: 5, sent: 0 }, { code: 'vaccine', name: 'VACCINE', ordered: 5, sent: 0 }])
  supply.ship('full', [{ code: 'box', name: 'BOX', ordered: 30, sent: 30 }])
  supply.ship('old', [{ code: 'box', name: 'BOX', ordered: 30, sent: 20 }], day(4))
  await look()
  await look()
  assert.equal(sent.length, 1)
  assert.match(sent[0]!.text, /BOX: 30 approved, 20 on their way/)
  assert.match(sent[0]!.text, /SYRINGE: 5 approved, none on their way/)
  assert.match(sent[0]!.text, /does not follow/)
  assert.doesNotMatch(sent[0]!.text, /VACCINE/)
})

test('without an address, Clinic Support gets the message', async () => {
  const { supply, sent, look } = setUp()
  supply.ship('o', [{ code: 'box', name: 'BOX', ordered: 30, sent: 20 }], day(7), { code: 'N999', name: 'New clinic' })
  await look()
  assert.equal(sent[0]!.to, 'support@example.com')
  assert.match(sent[0]!.text, /no address for N999 New clinic/)
})

test('a message that is not taken is sent later, and does not hold up the others', async () => {
  const { supply, sent, mail, look } = setUp()
  supply.decide('a', [line('box', 50, 30)])
  supply.ship('o', [{ code: 'box', name: 'BOX', ordered: 30, sent: 20 }], day(7), { code: 'N999', name: 'New clinic' })
  mail.refuses = 'n007@example.com'
  await assert.rejects(look, NoAnswer)
  assert.deepEqual(sent.map((s) => s.to), ['support@example.com'])
  mail.refuses = ''
  await look()
  await look()
  assert.deepEqual(sent.map((s) => s.to), ['support@example.com', 'n007@example.com'])
})
