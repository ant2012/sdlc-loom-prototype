// Who is emailed when the last of a product is shipped, and the stock record of the depot is at zero. OpenLMIS with its demo data.
// The first case differs from what Loom says about SC-386, so this fails. Can be repeated while the clinic has open periods.
import { User, changeRoles, check, emails, fill, finish, now, pause, reasonsForGoods, sql } from './api.ts'

const one = (query: string) => sql(query)[0]![0]!
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)
const [program, clinic, depot, node] = [idOf('programs', 'PRG004'), idOf('facilities', 'N007'), idOf('facilities', 'D001'), idOf('supervisory_nodes', 'SN-NIASSA-PROV')]
const [admin, nurse, keeper] = [await User.signIn('admin'), await User.signIn('vnurse1'), await User.signIn('divo1')]
await reasonsForGoods(admin)
// The depot ships inside OpenLMIS. An approval then becomes an order by itself.
const place = await admin.must('GET', `facilities/${depot}`)
const usually = place.supportedPrograms.map((p: any) => p.supportLocallyFulfilled)
const shipsInside = (inside: (n: number) => boolean) => admin.must('PUT', `facilities/${depot}`, { ...place, supportedPrograms: place.supportedPrograms.map((p: any, n: number) => ({ ...p, supportLocallyFulfilled: inside(n) })) })
await shipsInside(() => true)

/** Ships all that the depot has of a product, and gives who was emailed about it. */
async function shipAll(code: string) {
  const [[id, version]] = sql(`select id, versionnumber from referencedata.orderables where code = '${code}' order by versionnumber desc limit 1`) as [[string, string]]
  const card = async () => (await keeper.must('GET', `stockCardSummaries?program=${program}&facility=${depot}&size=200`)).content.find((c: any) => c.orderable.id === id && !c.lot)
  await keeper.must('POST', 'stockEvents', { facilityId: depot, programId: program, lineItems: [{
    orderableId: id, quantity: 5, occurredDate: new Date().toISOString().slice(0, 10), reasonId: one("select id from stockmanagement.stock_card_line_item_reasons where name = 'Finished goods'") }] })
  const request = (await nurse.must('POST', `requisitions/initiate?program=${program}&facility=${clinic}&emergency=false`)).id
  await fill(nurse, request, {})
  await nurse.step(`requisitions/${request}/submit`)
  await keeper.step(`requisitions/${request}/approve`)
  const order = () => sql(`select id from fulfillment.orders where externalid = '${request}'`)[0]?.[0]
  for (let left = 20; left > 0 && !order(); left--) await pause(1000)
  const [since, { stockOnHand: had }] = [now(), await card()]
  await keeper.must('POST', 'shipments', { order: { id: order() }, lineItems: [{ orderable: { id, versionNumber: Number(version) }, lot: null, quantityShipped: had }] })
  await pause(8000)
  return { had, left: (await card()).stockOnHand, emailed: emails(since!) }
}
const roleId = one("select id from referencedata.roles where name = 'Stock Manager'")
const supervises = (may: boolean) => changeRoles(admin, 'divo1', (roles) => [...roles.filter((r) => r.supervisoryNodeId !== node || r.roleId !== roleId), ...(may ? [{ roleId, programId: program, supervisoryNodeId: node }] : [])])

await supervises(false)
const usual = await shipAll('ACM-SAFETYBOX-1234')
check('SC-386 V12', 'divo1 looks after the stock of this depot', usual.left === 0 && usual.emailed.length > 0, usual)
await supervises(true)
const also = await shipAll('ACM-SYRINGE5ML-1234')
check('SC-386 V12', 'divo1 also supervises the area', also.left === 0 && also.emailed.length > 0, also, true)
await supervises(false)
await shipsInside((n) => usually[n])
finish()
