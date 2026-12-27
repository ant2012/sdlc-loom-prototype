// Runs what Loom says about shipping an order from the depot, on OpenLMIS with its demo data.
// Can be repeated while the clinic has open periods. It books in what it ships.
import { User, check, fill, finish, pause, reasonsForGoods, sql, stock } from './api.ts'

const one = (query: string) => sql(query)[0]?.[0]
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)!
const [program, clinic, depot] = [idOf('programs', 'PRG004'), idOf('facilities', 'N007'), idOf('facilities', 'D001')]
const [BOXES, SYRINGES, VACCINE] = ['ACM-SAFETYBOX-1234', 'ACM-SYRINGE5ML-1234', 'IVX-BCG-20-1234']
const [admin, nurse, keeper, faraway] = [await User.signIn('admin'), await User.signIn('vnurse1'), await User.signIn('divo1'), await User.signIn('vwclerk1')]
const why = (answer: { status: number; body: any }) => (answer.status < 300 ? `${answer.status}` : `${answer.status} ${answer.body?.messageKey ?? answer.body?.message ?? ''}`.trim())
await reasonsForGoods(admin)
const today = new Date().toISOString().slice(0, 10)
const finished = one("select id from stockmanagement.stock_card_line_item_reasons where name = 'Finished goods'")
const goods = [BOXES, SYRINGES].map((code) => ({ orderableId: idOf('orderables', code), quantity: 30, occurredDate: today, reasonId: finished }))
await keeper.must('POST', 'stockEvents', { facilityId: depot, programId: program, lineItems: goods })

// The depot ships inside OpenLMIS. An approval then becomes an order by itself.
const place = await admin.must('GET', `facilities/${depot}`)
const usually = place.supportedPrograms.map((p: any) => p.supportLocallyFulfilled)
const shipsInside = (inside: (n: number) => boolean) => admin.must('PUT', `facilities/${depot}`, { ...place, supportedPrograms: place.supportedPrograms.map((p: any, n: number) => ({ ...p, supportLocallyFulfilled: inside(n) })) })

async function makeOrder(): Promise<string> {
  const request = (await nurse.must('POST', `requisitions/initiate?program=${program}&facility=${clinic}&emergency=false`)).id
  await fill(nurse, request, {})
  await nurse.step(`requisitions/${request}/submit`)
  await keeper.step(`requisitions/${request}/approve`)
  for (let left = 20; left > 0; left--) {
    const id = one(`select id from fulfillment.orders where externalid = '${request}'`)
    if (id) return id
    await pause(1000)
  }
  throw new Error('the approval did not become an order')
}
const line = (code: string, quantityShipped: number) => {
  // The batch that the depot has most of.
  const [[id, version, lot]] = sql(`
    select o.id, o.versionnumber, c.lotid from referencedata.orderables o join stockmanagement.stock_cards c on c.orderableid = o.id
    where c.facilityid = '${depot}' and o.code = '${code}' order by o.versionnumber desc,
      (select stockonhand from stockmanagement.calculated_stocks_on_hand s where s.stockcardid = c.id order by occurreddate desc, processeddate desc limit 1) desc limit 1`) as [[string, string, string]]
  return { orderable: { id, versionNumber: Number(version) }, lot: lot ? { id: lot } : null, quantityShipped }
}
const status = (order: string) => one(`select status from fulfillment.orders where id = '${order}'`)
const shipments = (order: string) => Number(one(`select count(*) from fulfillment.shipments where orderid = '${order}'`))
/** What a step answered, and what it changed. */
async function seen(order: string, step: () => Promise<{ status: number; body: any }>) {
  const before = stock('D001')
  const answer = await step()
  await pause(1500)
  const after = stock('D001')
  return {
    answer: why(answer), order: status(order), shipments: shipments(order),
    stock: Object.fromEntries(Object.keys(after).filter((code) => after[code] !== before[code]).map((code) => [code, after[code]! - before[code]!])),
  }
}
const ship = (order: string, lineItems: unknown[], user = keeper) => seen(order, () => user.call('POST', 'shipments', { order: { id: order }, lineItems }))
const same = (saw: { stock: object }) => Object.keys(saw.stock).length === 0

await shipsInside(() => true)
try {
  const first = await makeOrder()
  const both = [line(BOXES, 20), line(SYRINGES, 20)]
  const elsewhere = await ship(first, both, faraway)
  check('SC-386 V1', 'staff of another depot', elsewhere.answer.startsWith('403') && elsewhere.order === 'ORDERED' && elsewhere.shipments === 0 && same(elsewhere), elsewhere)

  let draft = ''
  const packing = await seen(first, async () => {
    const answer = await keeper.call('POST', 'shipmentDrafts', { order: { id: first }, lineItems: both })
    draft = answer.body?.id
    return answer
  })
  check('SC-386 V3', 'saved while packing', packing.order === 'FULFILLING' && packing.shipments === 0 && same(packing), packing)
  const unpacked = await seen(first, () => keeper.call('DELETE', `shipmentDrafts/${draft}`))
  check('SC-386 V4', 'deleted again', unpacked.order === 'ORDERED' && unpacked.shipments === 0 && same(unpacked), unpacked)

  const shipped = await ship(first, both)
  check('SC-386 outcome', '20 boxes and 20 syringes', shipped.order === 'SHIPPED' && shipped.shipments === 1 && shipped.stock[BOXES] === -20 && shipped.stock[SYRINGES] === -20 && Object.keys(shipped.stock).length === 2, shipped, true)
  const again = await ship(first, both)
  check('SC-386 V2', 'shipped already', again.answer.startsWith('400') && again.order === 'SHIPPED' && again.shipments === 1 && same(again), again)

  const second = await makeOrder()
  const orders = () => Number(one(`select count(*) from fulfillment.orders where receivingfacilityid = '${clinic}'`))
  const had = orders()
  const less = await ship(second, [line(BOXES, 5), line(SYRINGES, 0)])
  const rest = await ship(second, [line(BOXES, 15), line(SYRINGES, 20)])
  check('SC-386 V6', 'five boxes instead of 20, and no syringes', less.order === 'SHIPPED' && less.stock[BOXES] === -5 && Object.keys(less.stock).length === 1 && rest.answer.startsWith('400') && rest.shipments === 1 && same(rest) && orders() === had,
    { ordered: sql(`select p.code, l.orderedquantity from fulfillment.order_line_items l join (select distinct id, code from referencedata.orderables) p on p.id = l.orderableid where l.orderid = '${second}' and p.code in ('safetybox', 'syringe5ml') order by 1`), less, 'the rest': rest, 'new orders': orders() - had })

  const third = await makeOrder()
  const allowed = sql(`select v.id from stockmanagement.valid_destination_assignments v join stockmanagement.nodes n on n.id = v.nodeid
    where v.programid = '${program}' and v.facilitytypeid = '${one(`select typeid from referencedata.facilities where id = '${depot}'`)}' and n.referenceid = '${clinic}'`).flat()
  for (const id of allowed) await admin.must('DELETE', `validDestinations/${id}`)
  let stopped
  try {
    stopped = await ship(third, [line(BOXES, 1)])
  } finally {
    for (const _ of allowed) await admin.must('POST', 'validDestinations', { programId: program, facilityTypeId: one(`select typeid from referencedata.facilities where id = '${depot}'`), node: { referenceId: clinic, refDataFacility: true } })
  }
  check('SC-386 V9', 'the clinic is not among the places that the depot sends to', allowed.length > 0 && Number(stopped.answer.slice(0, 3)) >= 400 && stopped.order === 'ORDERED' && stopped.shipments === 0 && same(stopped), stopped)
  const pieces = Number(one(`select netcontent from referencedata.orderables where code = '${VACCINE}' order by versionnumber desc limit 1`))
  const packed = await ship(third, [line(BOXES, 1), line(VACCINE, 2)])
  check('SC-386 V11', `two packs of ${pieces}`, pieces > 1 && packed.order === 'SHIPPED' && packed.stock[VACCINE] === -2 * pieces && packed.stock[BOXES] === -1, packed)
} finally {
  await shipsInside((n) => usually[n])
}
finish()
