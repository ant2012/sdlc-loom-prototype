// Runs what was agreed for goods with batch numbers (PP-490), for safety boxes and for syringes.
// Solidus, OpenLMIS, Kafka, and Axelor are real, with invented data. Can be repeated while the clinic has open periods.
import { writeFileSync } from 'node:fs'
import { BASE as AXELOR, batches, check, finish, sql as inAxelor } from '../axelor/api.ts'
import { BASE as OPENLMIS, mayEnterBatches, sql } from '../openlmis/api.ts'
import { BASE as SHOP, buy, stock } from '../solidus/api.ts'
import { PRODUCTS, admin, ask, depot, idOf, make, manager, one, plannedFor, screen, seen, takeBack, vaccines, type Row } from './both.ts'
import { aside, folder, fresh, gateway, quiet, retry, start, stopAll, until } from './world.ts'

const since = fresh()
writeFileSync(`${folder}/products.json`, JSON.stringify(PRODUCTS))
const clinics = await gateway(OPENLMIS)
const group = `checks-${Date.now()}`
for (const name of ['shop', 'clinics', 'production']) {
  start(name, { SHOP_URL: SHOP, OPENLMIS_URL: clinics.url, AXELOR_URL: AXELOR, ...since, CONNECT_PRODUCTS: `${folder}/products.json`, CONNECT_GROUP: `${group}-${name}` })
}

type Stock = Record<string, number>
/** What the depot has of a brand, by batch. What has no batch is under "none". */
const kept = (code: string): Stock => Object.fromEntries(sql(`
  select coalesce(l.lotcode, 'none'), now.stockonhand from stockmanagement.stock_cards c
  join (select distinct id, code from referencedata.orderables) o on o.id = c.orderableid left join referencedata.lots l on l.id = c.lotid
  join lateral (select stockonhand from stockmanagement.calculated_stocks_on_hand s where s.stockcardid = c.id order by occurreddate desc, processeddate desc limit 1) now on true
  where c.facilityid = '${depot}' and o.code = '${code}' order by 1`).map(([batch, n]) => [batch!, Number(n)]))
/** What went into the stock of the factory for an order and is there now, by batch. */
const finished = (id: number): Stock => Object.fromEntries(inAxelor(`
  select coalesce(t.tracking_number_seq, 'none'), sum(l.real_qty)::float from stock_stock_move m join stock_stock_move_line l on l.stock_move = m.id
  join production_manuf_order o on o.id = m.manuf_order and o.product = l.product left join stock_tracking_number t on t.id = l.tracking_number
  where o.id = ${id} and m.status_select = 3 group by 1 order by 1`).map(([batch, n]) => [batch!, Number(n)]))
const documents = (id: number, batch: string) => sql(`
  select e.documentnumber, e.quantity from stockmanagement.stock_card_line_items e join stockmanagement.stock_cards c on c.id = e.stockcardid join referencedata.lots l on l.id = c.lotid
  where l.lotcode = '${batch}' and e.documentnumber like '${inAxelor(`select manuf_order_seq from production_manuf_order where id = ${id}`)[0]![0]}/%'`)
const less = (more: Stock, before: Stock): Stock => Object.fromEntries(Object.entries(more).map(([k, n]) => [k, n - (before[k] ?? 0)] as const).filter(([, n]) => n !== 0))
const same = (one: Stock, other: Stock) => JSON.stringify(Object.entries(one).sort()) === JSON.stringify(Object.entries(other).sort())
const requested = async (): Promise<Row[]> => {
  const request = await ask()
  await manager.step(`requisitions/${request}/approve`)
  return plannedFor(`clinics/${request}`, 2)
}
const numbered = async (most: number | undefined) => { for (const p of PRODUCTS) await batches(screen, p.number, most) }
const ALL = 1_000_000

// Axelor gives a number when an order is planned, so the setting comes first.
await mayEnterBatches(admin, 'divo1', false)
await numbered(ALL)
const whole = await requested()
const most = Math.ceil(whole[0]!.quantity * 0.6)
await numbered(most)
const split = await requested()
await numbered(undefined)
const plain = await requested()

for (const [n, { number, shop, clinics: { kept: code, asked } }] of PRODUCTS.entries()) {
  const order = (rows: Row[]) => rows.find((r) => r.product === number)!
  const quantity = order(whole).quantity
  await batches(screen, number, ALL)

  // One batch. For the first product, the account may not enter batches yet, and then an answer gets lost.

  let before = kept(code)
  if (n === 0) {
    await make(order(whole).id)
    const refused = await until(() => aside('clinics'), (list) => list.length > 0)
    check('SC-431 V5', `${asked}, the account may not enter batches`, refused.length === 1 && same(kept(code), before), { refused, more: less(kept(code), before) })
    await mayEnterBatches(admin, 'divo1', true)
    clinics.lose = (from) => from.method === 'POST' && from.url!.endsWith('/lots')
    retry('clinics')
  } else await make(order(whole).id)
  const now = finished(order(whole).id)
  const [batch] = Object.keys(now) as [string]
  await until(() => kept(code), (k) => same(less(k, before), now))
  await quiet()
  const came = less(kept(code), before)
  if (n === 0) check('SC-431 V6', `${asked}, OpenLMIS entered the batch, and the answer got lost`, clinics.lost === 1 && same(came, now) && aside('clinics').length === 0, { lost: clinics.lost, came })
  check('SC-429 outcome', `${asked}, one batch`, batch !== 'none' && now[batch] === quantity && same(came, now) && documents(order(whole).id, batch).length === 1, { factory: now, came, entries: documents(order(whole).id, batch) })

  await takeBack(order(whole).id)
  const back = await until(() => kept(code), (k) => k[batch] === 0)
  check('SC-430 outcome', `${asked}, the batch is taken back`, back[batch] === 0 && same(less(back, before), {}), { before: came, left: back[batch], others: less(back, before) })

  // Made again, it is a new batch. Most of it leaves the depot, which has enough without a number.

  await make(order(whole).id)
  const [again] = Object.keys(finished(order(whole).id)) as [string]
  await until(() => kept(code), (k) => k[again] === quantity)
  const event = (count: number, name: string, lot?: string) => manager.must('POST', 'stockEvents', { facilityId: depot, programId: vaccines, lineItems: [{
    orderableId: idOf('orderables', code), ...(lot && { lotId: one(`select id from referencedata.lots where lotcode = '${lot}'`) }), quantity: count, occurredDate: new Date().toISOString().slice(0, 10),
    reasonId: one(`select id from stockmanagement.stock_card_line_item_reasons where name = '${name}'`) }] })
  await event(quantity - 2, 'Lost', again)
  await event(quantity, 'Facility return')
  before = kept(code)
  await takeBack(order(whole).id)
  const stuck = await until(() => aside('clinics'), (list) => list.length > 0)
  check('SC-430 V4', `${asked}, two left of the batch, and enough without a number`, again !== batch && stuck.length === 1 && before[again] === 2 && before.none! >= quantity && same(kept(code), before), { batch: again, stuck, left: kept(code) })
  await event(quantity, 'Facility return', again)
  retry('clinics')
  await until(() => aside('clinics'), (list) => list.length === 0)

  // Two batches, and none

  before = kept(code)
  await make(order(split).id)
  const two = finished(order(split).id)
  await until(() => kept(code), (k) => same(less(k, before), two))
  check('SC-429 V2', `${asked}, at most ${most} in a batch`, Object.keys(two).length === 2 && !two.none && same(less(kept(code), before), two), { factory: two, came: less(kept(code), before) })

  await batches(screen, number, undefined)
  before = kept(code)
  await make(order(plain).id)
  await until(() => kept(code), (k) => k.none === (before.none ?? 0) + quantity)
  check('SC-429 V3', `${asked}, batch numbers are switched off`, same(finished(order(plain).id), { none: quantity }) && same(less(kept(code), before), { none: quantity }) && aside('clinics').length === 0, { factory: finished(order(plain).id), came: less(kept(code), before) })

  // Other checks expect stock without batches.
  for (const [lot, left] of Object.entries(kept(code))) if (lot !== 'none' && left > 0) await event(left, 'Lost', lot)

  // The shop only counts

  await batches(screen, number, 3)
  const [five] = await plannedFor(`shop/${await buy({ [shop]: 5 })}`, 1)
  const had = await stock(shop)
  await make(five!.id)
  check('SC-428 outcome', `${shop}, five in two batches`, Object.keys(finished(five!.id)).length === 2 && await seen(() => stock(shop), had + 5) === had + 5, { factory: finished(five!.id), before: had, after: await stock(shop) })
  await takeBack(five!.id)
  check('SC-430 outcome', `${shop}, both batches are taken back`, await seen(() => stock(shop), had) === had, { after: await stock(shop) })
  await batches(screen, number, undefined)
}

await stopAll()
clinics.close()
finish()
