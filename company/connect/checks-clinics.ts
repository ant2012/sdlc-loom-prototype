// Runs what was agreed for clinics: OpenLMIS, Kafka, and Axelor are real, with invented data. 
// Goods that are finished are safety boxes, or syringes with CHECK_PRODUCT=EQPT-0002. Requests ask for both.
// Can be repeated while the clinic has open periods. Requests with two approvals are there once after a fresh start.
import { writeFileSync } from 'node:fs'
import { BASE as AXELOR, ORDER, Session, setStock, sql as inAxelor } from '../axelor/api.ts'
import { BASE as OPENLMIS, User, check, fill, finish, reasonsForGoods, sql, stock } from '../openlmis/api.ts'
import type { Goods } from './src/messages.ts'
import { aside, folder, fresh, gateway, quiet, read, send, start, stop, stopAll, until } from './world.ts'

const since = fresh()
const { topics } = await import('./src/messages.ts')
const PRODUCTS = [
  { number: 'EQPT-0004', clinics: { asked: 'safetybox', kept: 'ACM-SAFETYBOX-1234' } }, { number: 'EQPT-0002', clinics: { asked: 'syringe5ml', kept: 'ACM-SYRINGE5ML-1234' } },
]
const ours = PRODUCTS.find((p) => p.number === (process.env.CHECK_PRODUCT ?? 'EQPT-0004'))!
const other = PRODUCTS.find((p) => p !== ours)!
const [ASKED, KEPT] = [ours.clinics.asked, ours.clinics.kept]
const one = (query: string) => sql(query)[0]![0]!
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)
const [vaccines, hiv, post, depot] = [idOf('programs', 'PRG004'), idOf('programs', 'PRG005'), idOf('facilities', 'N007'), idOf('facilities', 'D001')]
const [admin, nurse, manager, supervisor] = [await User.signIn('admin'), await User.signIn('vnurse1'), await User.signIn('divo1'), await User.signIn('psupervisor')]

await reasonsForGoods(admin)

// Otherwise requests to this depot become orders at the moment of the approval.
const place = await admin.must('GET', `facilities/${depot}`)
for (const p of place.supportedPrograms) p.supportLocallyFulfilled = false
await admin.must('PUT', `facilities/${depot}`, place)

// Urgent requests need a period with today in it, and those of the demo data are over. An administrator adds it once.
const [schedule, last] = sql(`
  select s.id, max(p.enddate) from referencedata.processing_periods p join referencedata.processing_schedules s on s.id = p.processingscheduleid where s.code = 'SCH001' group by 1`)[0]!
const today = new Date().toISOString().slice(0, 10)
if (last! < today) await admin.must('POST', 'processingPeriods', {
  name: `Until ${today.slice(0, 4)}`, processingSchedule: { id: schedule, code: 'SCH001', name: 'Monthly' },
  startDate: new Date(Date.parse(last!) + 24 * 3600 * 1000).toISOString().slice(0, 10), endDate: `${today.slice(0, 4)}-12-31`,
})

const screen = await Session.signIn()
const press = (id: number, button: string, more = {}) => screen.press(`action-manuf-order-method-${button}`, { id, ...more })
const reason = { cancelReason: { id: Number(inAxelor('select min(id) from base_cancel_reason')[0]![0]) } }
for (const [part] of inAxelor(`select l.product from production_bill_of_material_line l join base_product p on p.default_bill_of_material = l.bill_of_material_parent where p.code in ('EQPT-0004', 'EQPT-0002')`)) await setStock(screen, Number(part), 1000)

const clinics = await gateway(OPENLMIS)
inAxelor(`update production_manuf_order set import_id = 'earlier-${Date.now()}/' || import_id where import_id like 'clinics/%'`)
const group = `checks-${Date.now()}`
const products = `${folder}/products.json`
writeFileSync(products, JSON.stringify(PRODUCTS))
const settings = { OPENLMIS_URL: clinics.url, AXELOR_URL: AXELOR, ...since, CONNECT_PRODUCTS: products }
const begin = (name: string, more = {}) => start(name, { ...settings, CONNECT_GROUP: `${group}-${name}`, ...more })
begin('clinics')
begin('production')

type Row = { id: number; product: string; state: number; quantity: number; comment: string; priority: number }
const made = (request: string): Row[] => inAxelor(`
  select o.id, p.code, o.status_select, o.qty::float, o.mo_comment_from_sale_order, o.priority_select from production_manuf_order o join base_product p on p.id = o.product
  where o.import_id like 'clinics/${request}/%' order by o.id`).map(([id, product, state, quantity, comment, priority]) => ({ id: Number(id), product: product!, state: Number(state), quantity: Number(quantity), comment: comment!, priority: Number(priority) }))
const plannedFor = (request: string, count: number) => until(() => made(request), (rows) => rows.filter((r) => r.state === 3).length === count)
const messages = async (request: string) => (await read(topics.clinics)).filter((m) => m.key === request).map((m) => m.message.products)
const packs = (request: string) => Object.fromEntries(sql(`
  select o.code, l.packstoship from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber
  where l.requisitionid = '${request}' and o.code in ('safetybox', 'syringe5ml')`).map(([code, n]) => [code, Number(n)]))
const pieces = () => stock('D001')[KEPT]!
const inDepot = (quantity: number) => until(pieces, (seen) => seen === quantity)

async function ask(figures: (code: string) => object = () => ({})) {
  const { id } = await nurse.must('POST', `requisitions/initiate?program=${vaccines}&facility=${post}&emergency=false`)
  await fill(nurse, id, figures)
  await nurse.step(`requisitions/${id}/submit`)
  return id as string
}
/** An urgent request is for the period of today, and the clinic adds what it needs. */
async function askUrgently() {
  const [period] = await nurse.must('GET', `requisitions/periodsForInitiate?programId=${vaccines}&facilityId=${post}&emergency=true`)
  const { id } = await nurse.must('POST', `requisitions/initiate?program=${vaccines}&facility=${post}&suggestedPeriod=${period.id}&emergency=true`)
  // Nobody recorded its stock, so there are no days without any to give.
  await fill(nurse, id, { totalStockoutDays: undefined }, ['safetybox', 'syringe5ml'])
  await nurse.step(`requisitions/${id}/submit`)
  return id as string
}
const release = (request: string, createOrder: boolean) =>
  manager.must('POST', 'requisitions/batchReleases', { createOrder, requisitionsToRelease: [{ requisitionId: request, supplyingDepotId: depot }] })

// A request is approved

const first = await ask()
await quiet()
const early = made(first).length
await manager.step(`requisitions/${first}/approve`)
const orders = await plannedFor(first, 2)
const wanted = packs(first)
check('SC-426 outcome', 'boxes and syringes', early === 0 && orders.length === 2 && orders.find((r) => r.product === 'EQPT-0004')!.quantity === wanted.safetybox && orders[0]!.comment.includes('N007'), { wanted, orders })
const lines = Number(one(`select count(*) from requisition.requisition_line_items where requisitionid = '${first}' and packstoship > 0`))
check('SC-426 V4', `${lines} products, and two are on the list`, lines > 2 && orders.length === 2, { lines, orders: orders.length })
await release(first, true)
await quiet()
check('SC-426 V5', 'it became an order', one(`select status from requisition.requisitions where id = '${first}'`) === 'RELEASED' && JSON.stringify(made(first)) === JSON.stringify(orders) && (await messages(first)).length === 1, made(first))

const pressing = await askUrgently()
await manager.step(`requisitions/${pressing}/approve`)
const hurried = await plannedFor(pressing, 2)
// 4 is the highest priority of Axelor, and 2 the usual one.
check('SC-426 V6', 'an urgent request', hurried.length === 2 && hurried.every((r) => r.priority === 4), hurried)
check('SC-426 V6', 'a regular request', orders.every((r) => r.priority === 2), orders, true)

const second = await ask((code) => (code === ASKED ? { requestedQuantity: 0 } : {}))
await manager.step(`requisitions/${second}/approve`)
const without = await plannedFor(second, 1)
check('SC-426 V3', `no ${ASKED}`, packs(second)[ASKED] === 0 && without.length === 1 && without[0]!.product === other.number, { packs: packs(second), without })

// What the planner sees: the list as Axelor defines it, with a regular order that came after the urgent ones.
const list = (await screen.call('GET', `meta/view?${new URLSearchParams({ model: ORDER, type: 'grid', name: 'manuf-order-grid' })}`)).body.data.view
const { data: rows } = (await screen.call('POST', `rest/${ORDER}/search`, { data: { _domain: 'self.typeSelect = 1' }, fields: ['prioritySelect'], sortBy: list.orderBy.split(','), limit: 3 })).body
const red = list.hilites.filter((i: any) => i.color === 'danger').map((i: any) => i.condition)
check('SC-426 V6', 'in the list of the planner, by number and marked red', rows[0].id === without[0]!.id && hurried.every((h) => rows.slice(1).some((r: any) => r.id === h.id)) && red.includes('prioritySelect == 4'), { orderBy: list.orderBy, red, rows })

await release(second, false)
const closed = await until(() => made(second), (rows) => rows.every((r) => r.state === 2))
check('SC-427 outcome', 'closed without an order', closed.length === 1 && closed[0]!.state === 2, closed)

// Two levels approve in this program, and the connector signs in as someone who sees its requests.
const [level] = sql(`select id from requisition.requisitions where programid = '${hiv}' and status = 'AUTHORIZED' limit 1`).flat()
if (level) {
  await supervisor.step(`requisitions/${level}/approve`)
  // The first approval can move products to a request for another partner, so only now it is clear what is left.
  const left = one(`select o.code from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber where l.requisitionid = '${level}' and l.packstoship > 0 limit 1`)
  writeFileSync(`${folder}/two.json`, JSON.stringify([{ number: 'EQPT-0004', clinics: { asked: left, kept: left } }]))
  await stop('clinics')
  begin('clinics', { OPENLMIS_USER: 'psupervisor', CONNECT_PRODUCTS: `${folder}/two.json` })
  await quiet()
  const between = { state: one(`select status from requisition.requisitions where id = '${level}'`), orders: made(level).length }
  await supervisor.step(`requisitions/${level}/approve`)
  const now = await plannedFor(level, 1)
  check('SC-426 V1', 'the first of two approvals, then the second', between.state === 'IN_APPROVAL' && between.orders === 0 && now.length === 1, { between, now })
  for (const { id } of now) await press(id, 'cancel')
  await stop('clinics')
  begin('clinics')
}

// Goods are finished, and taken back

const batch = orders.find((r) => r.product === ours.number)!
const before = pieces()
await press(batch.id, 'start')
await press(batch.id, 'finish')
const after = await inDepot(before + batch.quantity)
const entries = () => sql(`
  select l.documentnumber, l.quantity, r.name from stockmanagement.stock_card_line_items l join stockmanagement.stock_card_line_item_reasons r on r.id = l.reasonid
  where l.documentnumber like (select '${inAxelor(`select manuf_order_seq from production_manuf_order where id = ${batch.id}`)[0]![0]}' || '/%') order by l.processeddate`)
check('SC-429 outcome', ASKED, after === before + batch.quantity && entries().length === 1, { before, after, entries: entries() })
await press(batch.id, 'cancel', reason)
check('SC-430 outcome', `${ASKED} in the depot`, await inDepot(before) === before && entries().length === 2, { after: pieces(), entries: entries() })

// The factory finishes again, and the answer of OpenLMIS gets lost.
await press(batch.id, 'plan')
await press(batch.id, 'start')
clinics.lose = (from) => from.method === 'POST' && from.url!.endsWith('/stockEvents')
await press(batch.id, 'finish')
await inDepot(before + batch.quantity)
await quiet()
check('SC-431 V6', 'the depot booked it, and the answer got lost', clinics.lost === 1 && pieces() === before + batch.quantity, { lost: clinics.lost, before, after: pieces() })

// Taking back more than the depot has left. The message is written here, as if the factory had taken back what it once finished.
const goods: Goods = { id: `check-${Date.now()}`, for: { from: 'clinics', number: first }, product: ours.number, quantity: 5, made_in: 'CHECK', at: new Date().toISOString() }
let have = pieces()
await send(topics.goods, goods.id, goods)
await inDepot(have + 5)
const event = (quantity: number, name: string) => manager.must('POST', 'stockEvents', {
  facilityId: depot, programId: vaccines, lineItems: [{ orderableId: idOf('orderables', KEPT), quantity, occurredDate: new Date().toISOString().slice(0, 10), reasonId: one(`select id from stockmanagement.stock_card_line_item_reasons where name = '${name}'`) }],
})
await event(have + 5 - 2, 'Lost')
await send(topics.goods, goods.id, { ...goods, quantity: 0, at: new Date().toISOString() })
const stuck = await until(() => aside('clinics'), (list) => list.length > 0)
check('SC-430 V4', 'two left of five', stuck.length === 1 && pieces() === 2, { stuck, left: pieces() })
await event(have, 'Facility return')

// OpenLMIS fails each time, at one message

const failing = (quantity: number): Goods => ({ ...goods, id: `check-${quantity}-${Date.now()}`, quantity, at: new Date().toISOString() })
have = pieces()
const [bad, good] = [failing(7), failing(3)]
clinics.fail = (from, body) => from.method === 'POST' && from.url!.endsWith('/stockEvents') && body.includes(bad.id)
await send(topics.goods, bad.id, bad)
await send(topics.goods, good.id, good)
const given = await until(() => aside('clinics'), (list) => list.some((a) => a.key === bad.id), 150)
check('SC-431 V7', 'OpenLMIS fails at seven, and the next three come in', clinics.failed === 8 && given.some((a) => a.key === bad.id) && await inDepot(have + 3) === have + 3, { tries: clinics.failed, aside: given, before: have, after: pieces() })
clinics.fail = undefined

have = pieces()
const all = () => JSON.stringify(inAxelor(`select id, status_select, qty from production_manuf_order where import_id like 'clinics/%' order by id`))
const same = all()
await stopAll()
begin('clinics', { CONNECT_GROUP: `${group}-clinics-again` })
begin('production', { CONNECT_GROUP: `${group}-production-again` })
await quiet(15_000)
// What was set aside is tried again too, and there is enough now.
check('SC-431 V3', 'every message a second time', all() === same && [have + 7, have + 7 - 5].includes(pieces()), { before: have, after: pieces(), aside: aside('clinics') })

await stopAll()
clinics.close()
finish()
