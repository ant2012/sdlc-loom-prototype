// Runs what was agreed for finished goods that are taken back (SC-430), for safety boxes and for syringes, in the shop and in the depot.
// Solidus, OpenLMIS, Kafka, and Axelor are real, with invented data. Can be repeated while the clinic has open periods.
import { writeFileSync } from 'node:fs'
import { BASE as AXELOR, check, finish, setStock } from '../axelor/api.ts'
import { BASE as OPENLMIS, stock as kept } from '../openlmis/api.ts'
import { BASE as SHOP, buy, call, staff, stock } from '../solidus/api.ts'
import { PRODUCTS, ask, depot, idOf, inFactory, make, manager, one, plannedFor, screen, seen, takeBack, vaccines } from './both.ts'
import { aside, folder, fresh, quiet, retry, start, stopAll, until } from './world.ts'

const since = fresh()
writeFileSync(`${folder}/products.json`, JSON.stringify(PRODUCTS))
const group = `checks-${Date.now()}`
for (const name of ['shop', 'clinics', 'production']) {
  start(name, { SHOP_URL: SHOP, OPENLMIS_URL: OPENLMIS, AXELOR_URL: AXELOR, ...since, CONNECT_PRODUCTS: `${folder}/products.json`, CONNECT_GROUP: `${group}-${name}` })
}
const request = await ask()
await manager.step(`requisitions/${request}/approve`)
const asked = await plannedFor(`clinics/${request}`, 2)

for (const { number, shop, clinics } of PRODUCTS) {
  const product = inFactory(number)
  const { id: item, backorderable } = (await call('GET', `variants?q[sku_eq]=${shop}`)).variants[0].stock_items[0]
  const usual = await stock(shop)
  const setShop = async (wanted: number) => call('POST', 'stock_locations/1/stock_movements', { stock_movement: { stock_item_id: item, quantity: wanted - await stock(shop) } })
  const sellMore = (may: boolean) => staff(`Spree::StockItem.find(${item}).update!(backorderable: ${may})`)
  sellMore(false)
  await setShop(100)

  // The shop

  const [two] = await plannedFor(`shop/${await buy({ [shop]: 2 })}`, 1)
  const [three] = await plannedFor(`shop/${await buy({ [shop]: 3 })}`, 1)
  let have = await stock(shop)
  await make(two!.id)
  check('SC-428 outcome', `${shop}, two came in`, await seen(() => stock(shop), have + 2) === have + 2, { before: have, after: await stock(shop) }, true)
  await setStock(screen, product, 1)
  const refused = await takeBack(two!.id)
  await quiet()
  check('SC-430 V1', `${shop}, the factory has one of two`, refused.includes('negative') && await stock(shop) === have + 2, { refused, before: have + 2, after: await stock(shop) })
  await setStock(screen, product, 100)
  await takeBack(two!.id)
  check('SC-430 outcome', `${shop}, two in the shop`, await seen(() => stock(shop), have) === have, { before: have + 2, after: await stock(shop) })

  await make(three!.id)
  await seen(() => stock(shop), have + 3)
  await setShop(1)
  await takeBack(three!.id)
  const stuck = await until(() => aside('shop'), (list) => list.length > 0)
  check('SC-430 V2', `${shop}, one left of three`, stuck.length === 1 && await stock(shop) === 1, { stuck, shop: await stock(shop) })
  sellMore(true)
  retry('shop')
  const below = await seen(() => stock(shop), -2)
  const left = await until(() => aside('shop'), (list) => list.length === 0)
  check('SC-430 V3', `${shop}, the shop may sell more than it has, tried again`, below === -2 && left.length === 0, { shop: below, aside: left })
  await setShop(usual)
  sellMore(backorderable)

  // The depot

  const { id, quantity } = asked.find((r) => r.product === number)!
  const inDepot = () => kept('D001')[clinics.kept]!
  const event = (count: number, name: string) => manager.must('POST', 'stockEvents', {
    facilityId: depot, programId: vaccines, lineItems: [{ orderableId: idOf('orderables', clinics.kept), quantity: count, occurredDate: new Date().toISOString().slice(0, 10), reasonId: one(`select id from stockmanagement.stock_card_line_item_reasons where name = '${name}'`) }],
  })
  have = inDepot()
  await make(id)
  check('SC-429 outcome', `${clinics.asked}, ${quantity} came in`, await seen(inDepot, have + quantity) === have + quantity, { before: have, after: inDepot() }, true)
  await setStock(screen, product, quantity - 1)
  const also = await takeBack(id)
  await quiet()
  check('SC-430 V1', `${clinics.asked}, the factory has one too few`, also.includes('negative') && inDepot() === have + quantity, { refused: also, before: have + quantity, after: inDepot() })
  await setStock(screen, product, 100)
  await takeBack(id)
  check('SC-430 outcome', `${clinics.asked}, ${quantity} in the depot`, await seen(inDepot, have) === have, { before: have + quantity, after: inDepot() })

  await make(id)
  await seen(inDepot, have + quantity)
  await event(have + quantity - 2, 'Lost')
  const earlier = aside('clinics').length
  await takeBack(id)
  const waiting = (await until(() => aside('clinics'), (list) => list.length > earlier)).slice(earlier)
  check('SC-430 V4', `${clinics.asked}, two left of ${quantity}`, waiting.length === 1 && inDepot() === 2, { waiting, left: inDepot() })
  if (have > 2) await event(have - 2, 'Facility return')
}

await stopAll()
finish()
