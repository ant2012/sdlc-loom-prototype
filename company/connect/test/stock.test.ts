import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Memory } from '../src/memory.ts'
import { stockWatch, type Shelf } from '../src/stock.ts'
import { NoAnswer } from '../src/trouble.ts'

const now = new Date(Date.UTC(2026, 6, 31))
const daysAgo = (n: number) => new Date(now.getTime() - n * 24 * 3600 * 1000)

/** A shop with one product, and other goods in the same orders. */
class FakeShelf implements Shelf {
  left = 50
  entries: number[] = []
  orders = new Map<string, { placed: Date; updated: string; cancelled: boolean; bags: number }>()
  sell(bags: number, placed = now) {
    this.orders.set(`R${this.orders.size}`, { placed, updated: '1', cancelled: false, bags })
    this.enter(-bags)
  }
  enter(quantity: number) { this.left += quantity; this.entries.push(quantity) }
  async* ordersPlacedSince(moment: Date) { for (const [number, o] of this.orders) if (o.placed >= moment) yield { number, updated: o.updated } }
  async order(number: string) {
    const o = this.orders.get(number)!
    return { updated: o.updated, cancelled: o.cancelled, lines: [{ code: 'BAG', quantity: o.bags }, { code: 'BOX', quantity: 99 }] }
  }
  async stockLeft() { return this.left }
  async newestEntry() { return this.entries.length }
  async added(_: string, after: number, atLeast: number) { return this.entries.slice(after).some((q) => q >= atLeast) }
}

const setUp = () => {
  const shelf = new FakeShelf(), memory = new Memory(), sent: string[] = []
  const mail = { fails: false }
  const watch = stockWatch(shelf, memory, [{ shop: 'BAG', name: 'Cool bag', days: 10 }], async (subject, text) => {
    if (mail.fails) throw new NoAnswer('no mail server')
    sent.push(`${subject}\n${text}`)
  }, () => now)
  return { shelf, memory, sent, mail, look: () => watch.look(async () => {}) }
}

test('the warehouse gets one message when fewer are left than are sold in ten days', async () => {   // SC-484 outcome, V1
  const { shelf, sent, look } = setUp()
  shelf.left = 60
  shelf.sell(30, daysAgo(20))   // 30 in 30 days, so ten days need 10.
  shelf.left = 11
  await look()
  shelf.sell(0)
  shelf.enter(-1)
  await look()
  assert.deepEqual(sent, [], 'ten are enough for ten days')
  shelf.sell(3)   // Now 33 in 30 days, and 7 left.
  await look()
  assert.equal(sent.length, 1)
  assert.match(sent[0]!, /Cool bag/)
  assert.match(sent[0]!, /7 left/)
  assert.match(sent[0]!, /order 37/i)   // 33 for a month, and 11 for the time until they arrive, less 7.
  shelf.sell(2)
  await look()
  await look()
  assert.equal(sent.length, 1, 'a second sale on the same day')
})

test('a cancelled order is no delivery, and after a delivery the next message can come', async () => {   // SC-484 V1
  const { shelf, sent, look } = setUp()
  shelf.sell(30, daysAgo(5))
  shelf.left = 5
  await look()
  shelf.enter(8)   // A customer cancelled, and more than the limit are left for a moment.
  await look()
  shelf.enter(-8)
  await look()
  assert.equal(sent.length, 1)
  shelf.enter(35)
  await look()
  assert.equal(sent.length, 1)
  shelf.enter(-33)
  await look()
  assert.equal(sent.length, 2)
})

test('cancelled orders and those of more than 30 days ago do not count as sold', async () => {
  const { shelf, sent, look } = setUp()
  shelf.sell(300, daysAgo(31))
  shelf.sell(300, daysAgo(3))
  shelf.left = 5
  Object.assign(shelf.orders.get('R1')!, { cancelled: true })
  await look()
  assert.deepEqual(sent, [])
  Object.assign(shelf.orders.get('R1')!, { cancelled: false, updated: '2' })
  await look()
  assert.equal(sent.length, 1)
})

test('a message that could not be sent is sent the next time', async () => {
  const { shelf, sent, mail, look } = setUp()
  shelf.sell(30, daysAgo(5))
  shelf.left = 5
  mail.fails = true
  await assert.rejects(look)
  mail.fails = false
  await look()
  await look()
  assert.equal(sent.length, 1)
})
