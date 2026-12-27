// Runs what was agreed for the online shop: Solidus, Kafka, and Axelor are real, with invented data. Can be repeated.
// It orders safety boxes, or syringes with CHECK_PRODUCT=EQPT-0002.
import { writeFileSync } from 'node:fs'
import { BASE as AXELOR, ORDER, Session, check, finish, setStock, sql } from '../axelor/api.ts'
import { BASE as SHOP, buy, call, cancel, changeQuantity, staff, stock } from '../solidus/api.ts'
import { aside, folder, fresh, gateway, quiet, read, retry, send, start, stop, stopAll, until } from './world.ts'

const PRODUCTS = [{ number: 'EQPT-0004', shop: 'BOX-1' }, { number: 'EQPT-0002', shop: 'SYR-5' }]
const ours = PRODUCTS.find((p) => p.number === (process.env.CHECK_PRODUCT ?? 'EQPT-0004'))!
const other = PRODUCTS.find((p) => p !== ours)!
const PIECE = ours.shop

const screen = await Session.signIn()
const press = (id: number, button: string, more = {}) => screen.press(`action-manuf-order-method-${button}`, { id, ...more })
const id = (query: string) => Number(sql(query)[0]![0])
const product = id(`select id from base_product where code = '${ours.number}'`)
const reason = { cancelReason: { id: id('select min(id) from base_cancel_reason') } }

// Enough parts in the factory, and enough goods in the shop.
for (const [part] of sql(`select distinct l.product from production_bill_of_material_line l join base_product p on p.default_bill_of_material = l.bill_of_material_parent where p.code in ('EQPT-0004', 'EQPT-0002')`)) await setStock(screen, Number(part), 1000)
const { id: item } = (await call('GET', 'variants?q[sku_eq]=' + PIECE)).variants[0].stock_items[0]
const setShopStock = async (wanted: number) => call('POST', 'stock_locations/1/stock_movements', { stock_movement: { stock_item_id: item, quantity: wanted - await stock(PIECE) } })
await setShopStock(100)

const factory = await gateway(AXELOR)
const shop = await gateway(SHOP)
writeFileSync(`${folder}/products.json`, JSON.stringify(PRODUCTS))
const since = fresh()
const { topics } = await import('./src/messages.ts')
sql(`update production_manuf_order set import_id = 'earlier-${Date.now()}/' || import_id where import_id like 'shop/%'`)
const group = `checks-${Date.now()}`
const settings = (name: string, more = {}) => ({
  SHOP_URL: shop.url, AXELOR_URL: factory.url, ...since, CONNECT_PRODUCTS: `${folder}/products.json`, CONNECT_GROUP: `${group}-${name}`, ...more,
})
const begin = (name: string, more = {}) => start(name, settings(name, more))
begin('shop')
begin('production')

type Row = { id: number; product: string; state: number; quantity: number }
const made = (order: string): Row[] => sql(`
  select o.id, p.code, o.status_select, o.qty::float from production_manuf_order o join base_product p on p.id = o.product
  where o.import_id like 'shop/${order}/%' order by o.id`).map(([id, product, state, quantity]) => ({ id: Number(id), product: product!, state: Number(state), quantity: Number(quantity) }))
const planned = (rows: Row[]) => rows.filter((r) => r.state === 3).reduce((sum, r) => sum + r.quantity, 0)
const plannedFor = (order: string, quantity: number) => until(() => made(order), (rows) => planned(rows) === quantity)
const inShop = (quantity: number) => until(() => stock(PIECE), (seen) => seen === quantity)

// An order is placed

const first = await buy({ [PIECE]: 5, 'BAG-1': 1 })
const firstMade = await plannedFor(first, 5)
const placed = await call('GET', `orders/${first}`)
const comment = sql(`select mo_comment_from_sale_order from production_manuf_order where import_id like 'shop/${first}/%'`).flat().join()
check('SC-424 outcome', `five of ${PIECE}`, firstMade.length === 1 && planned(firstMade) === 5 && comment.includes(first), { firstMade, comment })
check('SC-424 V2', 'a bag that is bought', firstMade.every((r) => r.product === ours.number), firstMade)
check('SC-424 V3', 'enough in stock', await stock(PIECE) > 5 && planned(firstMade) === 5, { stock: await stock(PIECE) })
check('SC-424 V4', 'not paid', placed.payment_state === 'balance_due' && planned(firstMade) === 5, { payment: placed.payment_state })

// It changes

await changeQuantity(first, PIECE, 7)
const more = await plannedFor(first, 7)
check('SC-425 outcome', 'seven instead of five', planned(more) === 7 && more.length === 2 && more[1]!.quantity === 2, more)
await changeQuantity(first, PIECE, 4)
const less = await plannedFor(first, 4)
check('SC-425 outcome', 'four instead of seven', planned(less) === 4, less)
staff(`o = Spree::Order.find_by(number: '${first}'); Spree::OrderCancellations.new(o).cancel_unit(o.inventory_units.joins(:variant).where(spree_variants: { sku: '${PIECE}' }).first)`)
await quiet()
check('SC-425 V2', 'one piece of four', JSON.stringify(made(first)) === JSON.stringify(less), made(first))
await cancel(first)
const none = await until(() => made(first), (rows) => rows.every((r) => r.state === 2))
check('SC-425 outcome', 'cancelled', none.every((r) => r.state === 2), none)
staff(`Spree::Order.find_by(number: '${first}').resume!`)
const back = await plannedFor(first, 4)
check('SC-425 V3', 'resumed', planned(back) === 4, back)

const byHand = back.find((r) => r.state === 3)!
await press(byHand.id, 'cancel')
await changeQuantity(first, PIECE, 6)
const decided = await plannedFor(first, 2)
check('SC-425 V5', 'four were cancelled by hand, then six instead of four', planned(decided) === 2, decided)

// Goods are finished

let have = await stock(PIECE)
await press(decided.at(-1)!.id, 'start')
await press(decided.at(-1)!.id, 'finish')
check('SC-428 outcome', 'two', await inShop(have + 2) === have + 2, { before: have, after: await stock(PIECE) })

const ten = await buy({ [PIECE]: 10 })
const [big] = await plannedFor(ten, 10)
have = await stock(PIECE)
await press(big!.id, 'start')
await press(big!.id, 'update-real-qty', { qtyToUpdate: 4 })
await press(big!.id, 'part-finish')
const part = await inShop(have + 4)
await press(big!.id, 'finish')
check('SC-428 V2', 'four of ten, then the rest', part === have + 4 && await inShop(have + 10) === have + 10, { before: have, part, after: await stock(PIECE) })

const [[line, version]] = sql(`select l.id, l.version from stock_stock_move_line l join stock_stock_move m on m.id = l.stock_move where m.manuf_order = ${big!.id} and l.product = ${product} order by l.id desc limit 1`) as [[string, string]]
have = await stock(PIECE)
const changed = await screen.call('PUT', 'aos/manuf-order/update-product-qty', { stockMoveLineId: Number(line), version: Number(version), prodProductQty: 50 })
await quiet()
check('SC-428 V5', 'fifty instead of six, too late', changed.body.codeStatus === 200 && await stock(PIECE) === have, { answer: changed.body.messageStatus, before: have, after: await stock(PIECE) })

const single = await buy({ [PIECE]: 1 })
const [extra] = await plannedFor(single, 1)
await press(extra!.id, 'start')
await press(extra!.id, 'update-real-qty', { qtyToUpdate: 3 })
have = await stock(PIECE)
await press(extra!.id, 'finish')
check('SC-428 V3', 'three made of one ordered', await inShop(have + 3) === have + 3, { before: have, after: await stock(PIECE) })

const [empty] = await plannedFor(await buy({ [PIECE]: 2 }), 2)
await press(empty!.id, 'start')
await press(empty!.id, 'update-real-qty', { qtyToUpdate: 0 })
have = await stock(PIECE)
await press(empty!.id, 'finish')
await quiet()
check('SC-428 V4', 'finished with nothing made', sql(`select status_select from production_manuf_order where id = ${empty!.id}`)[0]![0] === '6' && await stock(PIECE) === have, { before: have, after: await stock(PIECE) })

const recipe = id(`select default_bill_of_material from base_product where code = '${ours.number}'`)
const [[way, unit, company]] = sql(`select prod_process, unit, company from production_bill_of_material where id = ${recipe}`).map((r) => r.map(Number)) as [[number, number, number]]
const own = (await screen.save(ORDER, { company: { id: company }, billOfMaterial: { id: recipe }, prodProcess: { id: way }, product: { id: product }, unit: { id: unit }, qty: 2, statusSelect: 1, typeSelect: 1, prioritySelect: 2 })).id
have = await stock(PIECE)
for (const button of ['plan', 'start', 'finish']) await press(own, button)
await quiet()
check('SC-428 V1', 'entered by hand', await stock(PIECE) === have, { before: have, after: await stock(PIECE) })

// The planner puts two production orders together

const [oneOrder, otherOrder] = [await buy({ [PIECE]: 2 }), await buy({ [PIECE]: 3 })]
const together = [(await plannedFor(oneOrder, 2))[0]!.id, (await plannedFor(otherOrder, 3))[0]!.id]
await screen.press('action-manuf-order-method-generate-merge-manuf-order', { _ids: together })
const [[merged, sum]] = sql(`select o.id, o.qty::float from production_manuf_order o where o.id = (select manuf_order_merge_result from production_manuf_order where id = ${together[0]})`).map((r) => r.map(Number)) as [[number, number]]
have = await stock(PIECE)
for (const button of ['plan', 'start', 'finish']) await press(merged, button)
await quiet()
check('SC-428 V6', 'two and three were put together', sum === 5 && Number(sql(`select status_select from production_manuf_order where id = ${merged}`)[0]![0]) === 6 && await stock(PIECE) === have, { merged: sum, before: have, after: await stock(PIECE) })

// The factory has started when the order is cancelled

const late = await buy({ [PIECE]: 2 })
const [started] = await plannedFor(late, 2)
await press(started!.id, 'start')
await cancel(late)
await quiet()
const goesOn = made(late)
have = await stock(PIECE)
await press(started!.id, 'finish')
check('SC-425 V4', 'started before the order was cancelled', goesOn[0]!.state === 4 && await inShop(have + 2) === have + 2, { goesOn, before: have, after: await stock(PIECE) })

// Goods are taken back

await setStock(screen, product, 1)
const refused = await press(started!.id, 'cancel', reason)
await quiet()
check('SC-430 V1', 'the factory has one of two', refused.includes('negative') && await stock(PIECE) === have + 2, { refused, shop: await stock(PIECE) })
await setStock(screen, product, 100)
await press(started!.id, 'cancel', reason)
check('SC-430 outcome', 'two', await inShop(have) === have, { before: have + 2, after: await stock(PIECE) })

await setShopStock(1)
await press(extra!.id, 'cancel', reason)
const stuck = await until(() => aside('shop'), (list) => list.length > 0)
check('SC-430 V2', 'one left of three', stuck.length === 1 && await stock(PIECE) === 1, { stuck, shop: await stock(PIECE) })
staff(`Spree::StockItem.find(${item}).update!(backorderable: true)`)
retry('shop')
check('SC-430 V3', 'the shop may sell more than it has, tried again', await inShop(-2) === -2 && (await until(() => aside('shop'), (l) => l.length === 0)).length === 0, { shop: await stock(PIECE), aside: aside('shop') })
await setShopStock(100)
staff(`Spree::StockItem.find(${item}).update!(backorderable: false)`)

// Trouble

await stop('shop')
await stop('production')
const meanwhile = await buy({ [PIECE]: 3 })
await quiet(3000)
const nobody = made(meanwhile).length
begin('shop')
begin('production')
const caught = await plannedFor(meanwhile, 3)
check('SC-431 V1', 'ordered while both connectors were stopped', nobody === 0 && planned(caught) === 3, caught)

factory.silent = true
const waiting = await buy({ [PIECE]: 2 })
await quiet()
const still = made(waiting).length
factory.silent = false
const awake = await plannedFor(waiting, 2)
check('SC-431 V2', 'Axelor was silent', still === 0 && planned(awake) === 2, awake)

factory.lose = (from, body) => from.method === 'POST' && from.url!.endsWith(`/rest/${ORDER}`) && body.includes('importId')
const once = await buy({ [PIECE]: 2 })
const onlyOne = await plannedFor(once, 2)
await quiet()
check('SC-431 V6', 'Axelor created it, and the answer got lost', factory.lost === 1 && made(once).length === 1 && planned(made(once)) === 2, { lost: factory.lost, made: made(once) })

shop.lose = (from) => from.method === 'POST' && from.url!.includes('stock_movements')
have = await stock(PIECE)
await press(onlyOne[0]!.id, 'start')
await press(onlyOne[0]!.id, 'finish')
await inShop(have + 2)
await quiet()
check('SC-431 V6', 'the shop booked it, and the answer got lost', shop.lost === 1 && await stock(PIECE) === have + 2, { lost: shop.lost, before: have, after: await stock(PIECE) })

const RECIPE = 'com.axelor.apps.production.db.BillOfMaterial'
const kit2 = id(`select default_bill_of_material from base_product where code = '${other.number}'`)
const release = async (statusSelect: number) => screen.save(RECIPE, { id: kit2, version: id(`select version from production_bill_of_material where id = ${kit2}`), statusSelect })
await release(1)
const both = await buy({ [other.shop]: 1, [PIECE]: 1 })
const after = await buy({ [PIECE]: 1 })
const next = await plannedFor(after, 1)
const waits = await until(() => aside('production'), (list) => list.some((a) => a.key === both))
check('SC-431 V5', 'no released recipe', waits.some((a) => a.key === both && a.reason.includes('recipe')) && planned(next) === 1 && made(both).every((r) => r.product === ours.number), { waits, next, both: made(both) })
await release(3)
retry('production')
const worked = await plannedFor(both, 2)
check('SC-431 V5', 'released, and tried again', planned(worked) === 2 && (await until(() => aside('production'), (l) => l.length === 0)).length === 0, worked)

// An older message comes after a newer one

const changing = await buy({ [PIECE]: 3 })
await plannedFor(changing, 3)
const told = (await read(topics.shop)).filter((m) => m.key === changing).at(-1)!.message
await changeQuantity(changing, PIECE, 5)
const newest = await plannedFor(changing, 5)
await send(topics.shop, changing, told)
await quiet()
check('SC-431 V4', 'three, after it was changed to five', planned(newest) === 5 && JSON.stringify(made(changing)) === JSON.stringify(newest), { older: told.products, before: newest, after: made(changing) })

// Axelor and the shop fail each time, at one message each

const [firstGoods, laterGoods] = [(await plannedFor(await buy({ [PIECE]: 7 }), 7))[0]!, (await plannedFor(await buy({ [PIECE]: 1 }), 1))[0]!]
have = await stock(PIECE)
shop.fail = (from, body) => from.method === 'POST' && from.url!.includes('stock_movements') && JSON.parse(body).stock_movement.quantity === 7
for (const button of ['start', 'finish']) await press(firstGoods.id, button)
await until(() => shop.failed, (n) => n > 0)
for (const button of ['start', 'finish']) await press(laterGoods.id, button)
const broken = await buy({ [PIECE]: 2 })
factory.fail = (from, body) => from.method === 'POST' && from.url!.endsWith(`/rest/${ORDER}`) && body.includes(broken)
await until(() => factory.failed, (n) => n > 0)
const following = await buy({ [PIECE]: 1 })
const [byShop, byFactory] = await Promise.all(['shop', 'production'].map((name) => until(() => aside(name), (list) => list.length > 0, 150)))
const went = await plannedFor(following, 1)
// The two orders in between took three pieces.
check('SC-431 V7', 'Axelor fails at one order, and the next is planned', factory.failed === 8 && byFactory!.length === 1 && byFactory![0]!.key === broken && made(broken).length === 0 && planned(went) === 1, { tries: factory.failed, aside: byFactory, next: went })
check('SC-431 V7', 'the shop fails at seven pieces, and the next one comes in', shop.failed === 8 && byShop!.length === 1 && await inShop(have - 3 + 1) === have - 3 + 1, { tries: shop.failed, aside: byShop, before: have, after: await stock(PIECE) })
shop.fail = factory.fail = undefined
for (const name of ['shop', 'production']) retry(name)
const repaired = await plannedFor(broken, 2)
check('SC-431 V7', 'tried again once they work', planned(repaired) === 2 && await inShop(have - 3 + 8) === have - 3 + 8, { planned: repaired, after: await stock(PIECE) })
await until(() => [...aside('shop'), ...aside('production')], (list) => list.length === 0)

const all = () => JSON.stringify(sql(`select id, status_select, qty from production_manuf_order where import_id like 'shop/%' order by id`))
const [orders, pieces] = [all(), await stock(PIECE)]
await stopAll()
begin('shop', { CONNECT_GROUP: `${group}-shop-again` })
begin('production', { CONNECT_GROUP: `${group}-production-again` })
await quiet(15_000)
check('SC-431 V3', 'every message a second time', all() === orders && await stock(PIECE) === pieces, { orders: JSON.parse(orders).length, stock: await stock(PIECE) })
check('SC-431 outcome', 'after all of this', all() === orders && aside('shop').length === 0 && aside('production').length === 0, { aside: [...aside('shop'), ...aside('production')] })

await stopAll()
factory.close()
shop.close()
finish()
