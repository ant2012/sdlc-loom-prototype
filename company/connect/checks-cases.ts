// Runs the cases of the connection that the other checks do not reach, for safety boxes and for syringes.
// Solidus, OpenLMIS, Kafka, and Axelor are real, with invented data. Can be repeated while the clinics have open periods.
import { writeFileSync } from 'node:fs'
import { BASE as AXELOR, check, finish } from '../axelor/api.ts'
import { BASE as OPENLMIS, User, stock as kept } from '../openlmis/api.ts'
import { BASE as SHOP, buy, cancel, changeQuantity, staff } from '../solidus/api.ts'
import { PRODUCTS, admin, ask, depot, idOf, made, make, manager, one, plannedFor, press, vaccines } from './both.ts'
import { aside, folder, fresh, quiet, read, start, stop, stopAll, until } from './world.ts'

const [BOX, SYRINGE] = PRODUCTS.map((p) => p.shop) as [string, string]
const inDepot = () => PRODUCTS.map((p) => kept('D001')[p.clinics.kept]!)
const perProduct = (from: string) => Object.fromEntries(PRODUCTS.map((p) => [p.shop, made(from).filter((r) => r.product === p.number && r.state !== 2).map((r) => r.quantity)]))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const release = (request: string, createOrder: boolean) =>
  manager.must('POST', 'requisitions/batchReleases', { createOrder, requisitionsToRelease: [{ requisitionId: request, supplyingDepotId: depot }] })

// Before the day the connection starts from

const oldOrder = await buy({ [BOX]: 2, [SYRINGE]: 2 })
const oldRequest = await ask()
await manager.step(`requisitions/${oldRequest}/approve`)
await quiet(1500)

const since = fresh()
const { topics } = await import('./src/messages.ts')
writeFileSync(`${folder}/products.json`, JSON.stringify(PRODUCTS))
const group = `checks-${Date.now()}`
const begin = (name: string, more: Record<string, string> = {}) =>
  start(name, { SHOP_URL: SHOP, OPENLMIS_URL: OPENLMIS, AXELOR_URL: AXELOR, ...since, CONNECT_PRODUCTS: `${folder}/products.json`, CONNECT_GROUP: `${group}-${name}`, ...more })

// The same product stands in the order twice. The shop has no page for that, so staff add the lines.
const twice = await buy({ [BOX]: 2, [SYRINGE]: 2 })
staff(`o = Spree::Order.find_by(number: '${twice}'); %w[${BOX} ${SYRINGE}].each { |s| o.line_items.create!(variant: Spree::Variant.find_by(sku: s), quantity: 3) }; o.touch`)
for (const name of ['shop', 'clinics', 'production']) begin(name)
await plannedFor(`shop/${twice}`, 2)
await quiet()
check('SC-424 V5', 'lines with two and three pieces', same(perProduct(`shop/${twice}`), { [BOX]: [5], [SYRINGE]: [5] }), perProduct(`shop/${twice}`))

await changeQuantity(oldOrder, BOX, 3)
await changeQuantity(oldOrder, SYRINGE, 3)
await release(oldRequest, true)
const request = await ask()
await manager.step(`requisitions/${request}/approve`)
const asked = await plannedFor(`clinics/${request}`, 2)
await quiet()
const told = [...await read(topics.shop), ...await read(topics.clinics)].map((m) => m.key)
check('SC-424 V1', 'placed before the start, and changed after it', made(`shop/${oldOrder}`).length === 0 && !told.includes(oldOrder) && told.includes(twice), { orders: made(`shop/${oldOrder}`).length, told: told.includes(oldOrder) })
check('SC-426 V2', 'approved before the start, and ordered after it', made(`clinics/${oldRequest}`).length === 0 && !told.includes(oldRequest) && told.includes(request), { orders: made(`clinics/${oldRequest}`).length, told: told.includes(oldRequest) })

// The request is closed after the factory has started

for (const { id } of asked) await press(id, 'start')
await release(request, false)
await until(() => one(`select status from requisition.requisitions where id = '${request}'`), (s) => s === 'RELEASED_WITHOUT_ORDER')
const heard = await until(async () => (await read(topics.clinics)).filter((m) => m.key === request).at(-1)!.message.products, (p) => Object.keys(p).length === 0)
await quiet()
const goesOn = made(`clinics/${request}`)
const before = inDepot()
for (const { id } of asked) await press(id, 'finish')
const wanted = PRODUCTS.map((p, i) => before[i]! + asked.find((r) => r.product === p.number)!.quantity)
await until(inDepot, (now) => same(now, wanted))
check('SC-427 V1', 'closed after both were started', Object.keys(heard).length === 0 && goesOn.length === 2 && goesOn.every((r) => r.state === 4) && same(inDepot(), wanted), { needed: heard, goesOn, before, after: inDepot() })

// The program does not supply the products to the depot

const approvals = PRODUCTS.map((p) => one(`
  select a.id from referencedata.facility_type_approved_products a join referencedata.facilities f on f.typeid = a.facilitytypeid
  where f.id = '${depot}' and a.programid = '${vaccines}' and a.orderableid = '${idOf('orderables', p.clinics.asked)}' limit 1`))
const supplies = async (active: boolean) => {
  for (const id of approvals) await admin.must('PUT', `facilityTypeApprovedProducts/${id}`, { ...await admin.must('GET', `facilityTypeApprovedProducts/${id}`), active })
}
const next = await ask()
await manager.step(`requisitions/${next}/approve`)
const unsupplied = await plannedFor(`clinics/${next}`, 2)
const had = inDepot()
const all = PRODUCTS.map((p, i) => had[i]! + unsupplied.find((r) => r.product === p.number)!.quantity)
await supplies(false)
try {
  for (const { id } of unsupplied) await make(id)
  await until(inDepot, (now) => same(now, all))
  await quiet()
  check('SC-429 V1', 'not approved for the depot in this program', same(inDepot(), all) && aside('clinics').length === 0, { before: had, after: inDepot(), aside: aside('clinics') })
} finally {
  await supplies(true)
}

// Two levels approve. The connector signs in as someone who sees requests of the second district.

const level = idOf('supervisory_nodes', 'SN-LICHINGA-DIST')
const person = await admin.must('GET', `users/${one(`select id from referencedata.users where username = 'divo2'`)}`)
for (const name of ['Storeroom Manager', 'Store Manager', 'Program Supervisor']) {
  const roleId = one(`select id from referencedata.roles where name = '${name}'`)
  if (!person.roleAssignments.some((r: any) => r.roleId === roleId && r.supervisoryNodeId === level)) person.roleAssignments.push({ roleId, programId: vaccines, supervisoryNodeId: level })
}
await admin.must('PUT', 'users', person)
const [second, above] = [await User.signIn('divo2'), await User.signIn('rivo')]
await stop('clinics')
begin('clinics', { OPENLMIS_USER: 'divo2' })
const far = await ask(second, idOf('facilities', 'N036'))
await second.step(`requisitions/${far}/approve`)
await quiet()
const between = { state: one(`select status from requisition.requisitions where id = '${far}'`), orders: made(`clinics/${far}`).length }
await above.step(`requisitions/${far}/approve`)
const agreed = await plannedFor(`clinics/${far}`, 2)
check('SC-426 V1', 'the first of two approvals, then the second', between.state === 'IN_APPROVAL' && between.orders === 0 && agreed.length === 2, { between, agreed })

// Placed more than 30 days before. The day the connection starts from is earlier here, so it is not the reason.

await stop('shop')
begin('shop', { CONNECT_SINCE: new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString() })
const aged = await buy({ [BOX]: 2, [SYRINGE]: 2 })
await plannedFor(`shop/${aged}`, 2)
const change = async (days: number, quantity: number) => {
  staff(`Spree::Order.find_by(number: '${aged}').update_columns(completed_at: ${days}.days.ago)`)
  for (const sku of [BOX, SYRINGE]) await changeQuantity(aged, sku, quantity)
}
await change(29, 3)
await plannedFor(`shop/${aged}`, 4)
const young = perProduct(`shop/${aged}`)
await change(31, 4)
await quiet()
check('SC-425 V1', 'changed after 29 days', same(young, { [BOX]: [2, 1], [SYRINGE]: [2, 1] }), young, true)
check('SC-425 V1', 'changed after 31 days', same(perProduct(`shop/${aged}`), young), { before: young, after: perProduct(`shop/${aged}`) })
for (const number of [aged, twice, oldOrder]) await cancel(number)

await stopAll()
finish()
