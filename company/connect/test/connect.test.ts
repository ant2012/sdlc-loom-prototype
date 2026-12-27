import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clinicConnector, type Clinics, type Request } from '../src/clinics.ts'
import { receive, type Connector } from '../src/connector.ts'
import { Memory } from '../src/memory.ts'
import { topics, type Goods, type Need } from '../src/messages.ts'
import { productionConnector, type Factory, type Finished, type ProductionOrder } from '../src/production.ts'
import { shopConnector, type Shop } from '../src/shop.ts'
import { NoAnswer, Refused, StillFailing } from '../src/trouble.ts'

const products = [
  { number: 'P-BOX', shop: 'BOX', clinics: { asked: 'box', kept: 'ACME-BOX' } },
  { number: 'P-SYR', shop: 'SYR', clinics: { asked: 'syringe', kept: 'ACME-SYR' } },
]
const day = (n: number) => new Date(Date.UTC(2026, 0, n))
const at = (n: number) => day(n).toISOString()
const outbox = () => {
  const sent: { topic: string; key: string; message: any }[] = []
  return { sent, publish: async (topic: string, key: string, message: object) => { sent.push({ topic, key, message }) } }
}
const never = new AbortController().signal
const pass = (connector: Connector, memory: Memory, topic: string, message: any) => receive(connector, memory, { topic, key: message.id ?? message.number, message }, never, 0)

class FakeShop implements Shop {
  orders = new Map<string, { placed: Date; updated: string; cancelled: boolean; lines: { code: string; quantity: number }[] }>()
  entries: number[] = []
  asked: string[] = []
  /** What happens to the next entry: refused, or booked with a lost answer, or not booked and no answer. */
  next?: 'refuse' | 'lose' | 'fail'
  async* ordersPlacedSince(moment: Date) {
    for (const [number, o] of this.orders) if (o.placed >= moment) yield { number, updated: o.updated }
  }
  async order(number: string) { this.asked.push(number); return this.orders.get(number)! }
  async stockOf() { return { item: 1, place: 1 } }
  async countEntries(_: unknown, __: string, quantity: number) { return this.entries.filter((e) => e === quantity).length }
  async addEntry(_: unknown, quantity: number) {
    const next = this.next
    this.next = undefined
    if (next === 'refuse') throw new Refused('too few')
    if (next !== 'fail') this.entries.push(quantity)
    if (next) throw new NoAnswer('gone')
  }
  place(number: string, placed: number, lines: Record<string, number> | [string, number][], updated = placed) {
    this.orders.set(number, { placed: day(placed), updated: at(updated), cancelled: false, lines: (Array.isArray(lines) ? lines : Object.entries(lines)).map(([code, quantity]) => ({ code, quantity })) })
  }
}

class FakeFactory implements Factory {
  orders: ProductionOrder[] = []
  finished: Finished[] = []
  log: string[] = []
  noRecipe = new Set<string>()
  urgent: string[] = []
  next?: 'lose' | 'stop before planning'
  async ordersWithMark(start: string) { return this.orders.filter((o) => o.mark.startsWith(start)).map((o) => ({ ...o })) }
  async create(mark: string, product: string, quantity: number, _reason: string, urgent: boolean) {
    if (this.noRecipe.has(product)) throw new Refused('no released recipe')
    if (this.orders.some((o) => o.mark === mark)) return
    this.orders.push({ id: this.orders.length + 1, mark, product, quantity, state: 'draft', cancelledByUs: false })
    this.log.push(`create ${quantity}`)
    if (urgent) this.urgent.push(mark)
    const next = this.next
    this.next = undefined
    if (next) throw new NoAnswer(next)
  }
  async plan(id: number) { this.#get(id).state = 'planned'; this.log.push('plan') }
  async cancel(id: number) { Object.assign(this.#get(id), { state: 'cancelled', cancelledByUs: true }); this.log.push('cancel') }
  async finishedSince() { return this.finished }
  #get(id: number) { return this.orders.find((o) => o.id === id)! }
  planned() { return this.orders.filter((o) => o.state === 'planned').map((o) => o.quantity) }
}

class FakeClinics implements Clinics {
  requests = new Map<string, Request>()
  entries: { document: string; packs: number; batch?: string }[] = []
  next?: 'refuse' | 'lose'
  async* approvedSince(moment: Date) { for (const [id, r] of this.requests) if (Date.parse(r.changed) >= moment.getTime()) yield { id, changed: r.changed } }
  async request(id: string) { return this.requests.get(id)! }
  async booked(_: string, __: string, document: string) { return this.entries.filter((e) => e.document === document).reduce((sum, e) => sum + e.packs, 0) }
  async book(_: string, __: string, document: string, packs: number, batch: string | undefined) {
    const next = this.next
    this.next = undefined
    if (next === 'refuse') throw new Refused('this program does not supply it')
    this.entries.push({ document, packs, ...(batch && { batch }) })
    if (next) throw new NoAnswer('gone')
  }
}

const need = (quantities: Record<string, number>, when: number, number = 'R1'): Need => ({ from: 'shop', number, name: `Online order ${number}`, at: at(when), products: quantities })
const goods = (quantity: number, when = 1, more: Partial<Goods> = {}): Goods => ({ id: '7', for: { from: 'shop', number: 'R1' }, product: 'P-BOX', quantity, made_in: 'MO1', at: at(when), ...more })

test('the shop tells what an order needs, once, and again only when that changes', async () => {
  const shop = new FakeShop(), { sent, publish } = outbox()
  const connector = shopConnector(shop, new Memory(), products, day(10), () => day(12))
  shop.place('OLD', 9, { BOX: 1 })                                       // SC-424 V1
  shop.place('R1', 11, [['BOX', 2], ['BAG', 1], ['BOX', 3]])             // SC-424 V2 V5
  shop.place('R2', 11, { BAG: 1 })
  await connector.look(publish)
  await connector.look(publish)
  assert.deepEqual(sent.map((s) => [s.topic, s.key, s.message.products]), [[topics.shop, 'R1', { 'P-BOX': 5 }]])
  assert.deepEqual(shop.asked, ['R1', 'R2'])

  // Something else about the order changed, such as its address.
  shop.orders.get('R1')!.updated = at(12)
  await connector.look(publish)
  assert.equal(sent.length, 1)
  Object.assign(shop.orders.get('R1')!, { updated: at(13), cancelled: true })
  await connector.look(publish)
  assert.deepEqual(sent[1]!.message.products, {})
})

test('an order that was placed more than 30 days before is not looked at again', async () => {   // SC-425 V1
  const shop = new FakeShop(), { sent, publish } = outbox()
  let now = day(1)
  const connector = shopConnector(shop, new Memory(), products, day(1), () => now)
  shop.place('R1', 1, { BOX: 5 })
  await connector.look(publish)
  now = day(31)
  shop.place('R1', 1, { BOX: 6 }, 30)
  await connector.look(publish)
  assert.equal(sent.length, 2)
  now = day(32)
  shop.place('R1', 1, { BOX: 7 }, 32)
  await connector.look(publish)
  assert.equal(sent.length, 2)
})

test('a message that could not be sent is sent the next time', async () => {
  const shop = new FakeShop(), memory = new Memory(), { sent, publish } = outbox()
  const connector = shopConnector(shop, memory, products, day(1), () => day(2))
  shop.place('R1', 1, { BOX: 5 })
  await assert.rejects(connector.look(async () => { throw new Error('Kafka is away') }))
  await connector.look(publish)
  assert.equal(sent.length, 1)
})

test('goods are booked in the shop once, whatever happens to the answers', async () => {
  const shop = new FakeShop(), memory = new Memory()
  const connector = shopConnector(shop, memory, products, day(1))
  const total = () => shop.entries.reduce((a, b) => a + b, 0)
  shop.entries = [4, 4]
  shop.next = 'lose'
  await pass(connector, memory, topics.goods, goods(4))
  assert.deepEqual(shop.entries, [4, 4, 4])
  await pass(connector, memory, topics.goods, goods(4))
  assert.equal(shop.entries.length, 3)

  shop.next = 'fail'
  await pass(connector, memory, topics.goods, goods(4, 1, { id: '8' }))
  assert.equal(total(), 16)

  // Taken back. The older message that comes after it changes nothing.
  await pass(connector, memory, topics.goods, goods(0, 3))
  await pass(connector, memory, topics.goods, goods(4, 2))
  assert.equal(total(), 12)
  // For clinics, and with nothing made.
  await pass(connector, memory, topics.goods, goods(9, 1, { id: '9', for: { from: 'clinics', number: 'x' } }))
  await pass(connector, memory, topics.goods, goods(0, 1, { id: '10' }))
  assert.equal(shop.entries.length, 5)
})

test('what a system refuses is set aside until somebody has it tried again', async () => {
  const shop = new FakeShop(), memory = new Memory()
  const connector = shopConnector(shop, memory, products, day(1))
  shop.next = 'refuse'
  await pass(connector, memory, topics.goods, goods(4))
  await pass(connector, memory, topics.goods, goods(1, 1, { id: '8' }))
  await pass(connector, memory, topics.goods, goods(1, 1, { id: '9', product: 'P-OTHER' }))
  await pass(connector, memory, topics.goods, { id: '10', nonsense: true })
  assert.deepEqual(shop.entries, [1])
  assert.deepEqual(memory.asides().map((a) => a.key).sort(), ['10', '7', '9'])
  assert.equal(memory.tryAgain('7'), 1)
  const [again] = memory.toTryAgain()
  await receive(connector, memory, again!, never, 0)
  assert.deepEqual(shop.entries, [1, 4])
  assert.equal(memory.asides().length, 2)
})

test('a system that keeps failing at one message does not hold up the others for good', async () => {
  const memory = new Memory()
  const calls: unknown[] = []
  const connector: Connector = { name: 'x', listens: [], look: async () => {}, act: async (_topic, message) => { calls.push(message); if (message === 'bad') throw new StillFailing('500') } }
  for (const message of ['bad', 'good']) assert.equal(await receive(connector, memory, { topic: 't', key: message, message }, never, 0), true)
  assert.deepEqual(memory.asides().map((a) => a.key), ['bad'])
  assert.deepEqual(calls, [...Array(8).fill('bad'), 'good'])
})

test('a connector that is stopped while it waits does not count the message as done', async () => {
  const stop = new AbortController()
  const connector: Connector = { name: 'x', listens: [], look: async () => {}, act: async () => { stop.abort(); throw new NoAnswer('away') } }
  assert.equal(await receive(connector, new Memory(), { topic: 't', key: 'k', message: {} }, stop.signal, 10_000), false)
})

test('production plans what is needed, and only the difference', async () => {
  const factory = new FakeFactory(), memory = new Memory()
  const connector = productionConnector(factory, memory)
  const change = (quantity: number, when: number) => pass(connector, memory, topics.shop, need(quantity ? { 'P-BOX': quantity } : {}, when))
  await change(5, 1)
  await change(7, 2)
  assert.deepEqual(factory.planned(), [5, 2])
  await change(4, 3)
  assert.deepEqual(factory.planned(), [4])
  // An older message, and the same one again. SC-431 V4
  await change(7, 2)
  await change(4, 3)
  assert.deepEqual(factory.planned(), [4])
  await change(0, 4)
  assert.deepEqual(factory.planned(), [])
  await change(4, 5)
  assert.deepEqual(factory.planned(), [4])
  // The planner cancels it by hand, and then more is needed.
  factory.orders.at(-1)!.state = 'cancelled'
  await change(6, 6)
  assert.deepEqual(factory.planned(), [2])
})

test('what the factory has started goes on', async () => {   // SC-425 V4, SC-427 V1
  const factory = new FakeFactory(), memory = new Memory()
  const connector = productionConnector(factory, memory)
  const request = (quantity: number, when: number): Need => ({ ...need({ 'P-BOX': quantity }, when, 'abc'), from: 'clinics' })
  await pass(connector, memory, topics.clinics, request(5, 1))
  factory.orders[0]!.state = 'started'
  await pass(connector, memory, topics.clinics, request(7, 2))
  await pass(connector, memory, topics.clinics, { ...request(0, 3), products: {} })
  assert.deepEqual(factory.orders.map((o) => [o.quantity, o.state]), [[5, 'started'], [2, 'cancelled']])
})

test('an order is planned once when the answer gets lost, or when the connector stops halfway', async () => {
  for (const next of ['lose', 'stop before planning'] as const) {
    const factory = new FakeFactory(), memory = new Memory()
    factory.next = next
    await pass(productionConnector(factory, memory), memory, topics.shop, need({ 'P-BOX': 5 }, 1))
    assert.deepEqual(factory.log, ['create 5', 'plan'])
  }
})

test('one product without a recipe does not stop the others', async () => {
  const factory = new FakeFactory(), memory = new Memory()
  const connector = productionConnector(factory, memory)
  factory.noRecipe.add('P-SYR')
  await pass(connector, memory, topics.shop, need({ 'P-SYR': 1, 'P-BOX': 2 }, 1))
  assert.deepEqual(factory.planned(), [2])
  assert.match(memory.asides()[0]!.reason, /P-SYR: no released recipe/)
  factory.noRecipe.clear()
  memory.tryAgain()
  await receive(connector, memory, memory.toTryAgain()[0]!, never, 0)
  assert.deepEqual(factory.planned(), [2, 1])
  assert.equal(memory.asides().length, 0)
})

test('production tells about goods in stock, and when they are taken back', async () => {
  const factory = new FakeFactory(), { sent, publish } = outbox()
  const connector = productionConnector(factory, new Memory())
  const line = (id: string, quantity: number, when: number): Finished => ({ id, mark: 'shop/R1/P-BOX/1', product: 'P-BOX', quantity, order: 'MO1', changed: at(when) })
  factory.finished = [line('1', 4, 1), line('2', 0, 1)]   // Nothing was made with the second. SC-428 V4
  await connector.look(publish)
  await connector.look(publish)
  factory.finished = [line('1', 0, 2)]
  await connector.look(publish)
  assert.deepEqual(sent.map((s) => [s.key, s.message.for, s.message.quantity]), [['1', { from: 'shop', number: 'R1' }, 4], ['1', { from: 'shop', number: 'R1' }, 0]])
})

const request = (when: number, more: Partial<Request> = {}): Request => ({
  name: 'Request of HC01', program: 'epi', changed: at(when), approved: at(when), closedWithoutOrder: false, urgent: false,
  lines: [{ code: 'box', quantity: 3 }, { code: 'syringe', quantity: 0 }, { code: 'vaccine', quantity: 9 }], ...more,
})

test('a request is told once it has its last approval, and again when it is closed without an order', async () => {
  const clinics = new FakeClinics(), { sent, publish } = outbox()
  const connector = clinicConnector(clinics, new Memory(), products, day(5))
  clinics.requests.set('old', request(6, { approved: at(4) }))   // SC-426 V2
  clinics.requests.set('a', request(6))
  await connector.look(publish)
  await connector.look(publish)
  assert.deepEqual(sent.map((s) => [s.key, s.message.products]), [['a', { 'P-BOX': 3 }]])
  clinics.requests.set('a', request(7))
  await connector.look(publish)
  assert.equal(sent.length, 1)
  clinics.requests.set('a', request(8, { closedWithoutOrder: true }))
  await connector.look(publish)
  assert.deepEqual(sent[1]!.message.products, {})
})

test('an urgent request gets the highest priority, and nothing else does', async () => {   // SC-426 V6
  const clinics = new FakeClinics(), factory = new FakeFactory(), memory = new Memory(), { sent, publish } = outbox()
  clinics.requests.set('regular', request(1))
  clinics.requests.set('urgent', request(2, { urgent: true }))
  await clinicConnector(clinics, new Memory(), products, day(1)).look(publish)
  const production = productionConnector(factory, memory)
  for (const { topic, message } of sent) await pass(production, memory, topic, message)
  await pass(production, memory, topics.shop, need({ 'P-BOX': 2 }, 3))
  assert.deepEqual(factory.planned(), [3, 3, 2])
  assert.deepEqual(factory.urgent, ['clinics/urgent/P-BOX/1'])
})

test('a message has to say clearly whether it is urgent', async () => {
  const factory = new FakeFactory(), memory = new Memory()
  await pass(productionConnector(factory, memory), memory, topics.clinics, { ...need({ 'P-BOX': 2 }, 1, 'a'), from: 'clinics', urgent: 'no' })
  assert.deepEqual(factory.planned(), [])
  assert.equal(memory.asides().length, 1)
})

test('goods are booked in the depot once, and refused ones are set aside', async () => {
  const clinics = new FakeClinics(), memory = new Memory()
  const connector = clinicConnector(clinics, memory, products, day(1))
  clinics.requests.set('a', request(1))
  const message = (quantity: number, when: number, id = '7') => goods(quantity, when, { id, for: { from: 'clinics', number: 'a' } })
  clinics.next = 'lose'
  await pass(connector, memory, topics.goods, message(4, 1))
  await pass(connector, memory, topics.goods, message(4, 1))
  // Even if the connector forgets everything, the depot does not.
  await pass(clinicConnector(clinics, new Memory(), products, day(1)), new Memory(), topics.goods, message(4, 1))
  assert.deepEqual(clinics.entries, [{ document: 'MO1/7', packs: 4 }])
  await pass(connector, memory, topics.goods, message(0, 2))
  await pass(connector, memory, topics.goods, message(4, 1))
  assert.deepEqual(clinics.entries.map((e) => e.packs), [4, -4])
  clinics.next = 'refuse'   // SC-429 V1
  await pass(connector, memory, topics.goods, message(2, 3, '8'))
  assert.deepEqual(memory.asides().map((a) => a.key), ['8'])
})

test('goods are booked by batch, and those without a number as before', async () => {
  const factory = new FakeFactory(), clinics = new FakeClinics(), memory = new Memory(), { sent, publish } = outbox()
  clinics.requests.set('a', request(1))
  const made = (id: string, quantity: number, batch: string | undefined, when: number) => ({ id, mark: 'clinics/a/P-BOX/1', product: 'P-BOX', quantity, order: 'MO1', batch, changed: at(when) })
  factory.finished = [made('1', 3, 'B1', 1), made('2', 2, 'B2', 1), made('3', 4, undefined, 1)]
  await productionConnector(factory, new Memory()).look(publish)
  assert.deepEqual(sent.map((s: any) => s.message.batch), ['B1', 'B2', undefined])
  assert.ok(!('batch' in sent[2]!.message))
  const connector = clinicConnector(clinics, memory, products, day(1))
  for (const { key, message } of sent) await pass(connector, memory, topics.goods, { ...message, id: key })
  await pass(connector, memory, topics.goods, { ...sent[0]!.message, quantity: 0, at: at(2) })
  assert.deepEqual(clinics.entries, [{ document: 'MO1/1', packs: 3, batch: 'B1' }, { document: 'MO1/2', packs: 2, batch: 'B2' }, { document: 'MO1/3', packs: 4 }, { document: 'MO1/1', packs: -3, batch: 'B1' }])
  await pass(connector, memory, topics.goods, { ...sent[0]!.message, batch: '', at: at(3) })
  assert.equal(memory.asides().length, 1, 'an empty number is a mistake')
})
