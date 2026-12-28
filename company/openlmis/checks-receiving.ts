// Runs what Loom says about a clinic that confirms what arrived, on OpenLMIS with its demo data.
// Can be repeated while the clinic has open periods. Two people at once and a lost answer are in checks.ts.
import { User, check, emails, fill, finish, now, pause, reasonsForGoods, sql, stock } from './api.ts'

const one = (query: string) => sql(query)[0]?.[0]
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)!
const [program, clinic, depot] = [idOf('programs', 'PRG004'), idOf('facilities', 'N007'), idOf('facilities', 'D001')]
const [BOXES, SYRINGES, VACCINE] = ['ACM-SAFETYBOX-1234', 'ACM-SYRINGE5ML-1234', 'IVX-BCG-20-1234']
const [admin, nurse, keeper, stranger] = [await User.signIn('admin'), await User.signIn('vnurse1'), await User.signIn('divo1'), await User.signIn('divo2')]
const why = (answer: { status: number; body: any }) => (answer.status < 300 ? `${answer.status}` : `${answer.status} ${answer.body?.messageKey ?? answer.body?.message ?? ''}`.trim())
const day = (days: number) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10)
await reasonsForGoods(admin)
const finished = one("select id from stockmanagement.stock_card_line_item_reasons where name = 'Finished goods'")
const damaged = one("select id from stockmanagement.stock_card_line_item_reasons where name = 'Damage'")

/** The depot ships 20 boxes, 20 syringes, and maybe two packs of a vaccine to the clinic. */
async function deliver(vaccine: boolean) {
  await keeper.must('POST', 'stockEvents', { facilityId: depot, programId: program, lineItems: [BOXES, SYRINGES].map((code) => ({ orderableId: idOf('orderables', code), quantity: 20, occurredDate: day(0), reasonId: finished })) })
  const request = (await nurse.must('POST', `requisitions/initiate?program=${program}&facility=${clinic}&emergency=false`)).id
  await fill(nurse, request, {})
  await nurse.step(`requisitions/${request}/submit`)
  await keeper.step(`requisitions/${request}/approve`)
  const order = () => one(`select id from fulfillment.orders where externalid = '${request}'`)
  for (let left = 20; left > 0 && !order(); left--) await pause(1000)
  const lines = [[BOXES, 20], [SYRINGES, 20], ...(vaccine ? [[VACCINE, 2]] : [])] as [string, number][]
  const shipment = await keeper.must('POST', 'shipments', { order: { id: order() }, lineItems: lines.map(([code, quantityShipped]) => {
    // The batch that the depot has most of.
    const [[id, version, lot]] = sql(`select o.id, o.versionnumber, c.lotid from referencedata.orderables o join stockmanagement.stock_cards c on c.orderableid = o.id
      where c.facilityid = '${depot}' and o.code = '${code}' order by o.versionnumber desc,
      (select stockonhand from stockmanagement.calculated_stocks_on_hand s where s.stockcardid = c.id order by occurreddate desc, processeddate desc limit 1) desc limit 1`) as [[string, string, string]]
    return { orderable: { id, versionNumber: Number(version) }, lot: lot ? { id: lot } : null, quantityShipped }
  }) })
  return { order: order()!, delivery: one(`select id from fulfillment.proofs_of_delivery where shipmentid = '${shipment.id}'`)! }
}

type Counted = { accepted?: number; rejected?: number; reason?: string | null; marker?: string | null }
type Delivery = Awaited<ReturnType<typeof deliver>>
const counted = (delivery: Delivery) => sql(`select distinct o.code, l.quantityaccepted, l.quantityrejected from fulfillment.proof_of_delivery_line_items l
  join referencedata.orderables o on o.id = l.orderableid where l.proofofdeliveryid = '${delivery.delivery}' order by 1`).map((r) => r.join(' '))
/** Saves or confirms a delivery, and gives what that changed. All is accepted, unless it says something else. */
async function send(delivery: Delivery, lines: Record<string, Counted> = {}, about: object = {}, user = nurse) {
  const proof = await nurse.must('GET', `proofsOfDelivery/${delivery.delivery}`)
  for (const line of proof.lineItems) {
    const code = one(`select code from referencedata.orderables where id = '${line.orderable.id}' limit 1`)!
    const { accepted = code === VACCINE ? 2 : 20, rejected = 0, reason = null, marker = code === VACCINE ? 'STAGE_1' : null } = lines[code] ?? {}
    Object.assign(line, { quantityAccepted: accepted, quantityRejected: rejected, rejectionReasonId: reason, vvmStatus: marker })
  }
  const [clinicHad, depotHad, since] = [stock('N007'), stock('D001'), now()]
  const answer = await user.call('PUT', `proofsOfDelivery/${delivery.delivery}`, { ...proof, status: 'CONFIRMED', receivedBy: 'Receiver', deliveredBy: 'Driver', receivedDate: day(0), ...about })
  await pause(answer.status < 300 ? 3000 : 500)
  const change = (before: Record<string, number>, after: Record<string, number>) => Object.fromEntries(Object.keys(after).filter((code) => after[code] !== (before[code] ?? 0)).map((code) => [code, after[code]! - (before[code] ?? 0)]))
  return {
    answer: why(answer), order: one(`select status from fulfillment.orders where id = '${delivery.order}'`), delivery: one(`select status from fulfillment.proofs_of_delivery where id = '${delivery.delivery}'`),
    clinic: change(clinicHad, stock('N007')), depot: change(depotHad, stock('D001')), emails: emails(since!),
  }
}
type Saw = Awaited<ReturnType<typeof send>>
const same = (saw: Saw) => saw.order === 'SHIPPED' && saw.delivery === 'INITIATED' && Object.keys(saw.clinic).length === 0 && Object.keys(saw.depot).length === 0
const refused = (saw: Saw, reason = '') => /^4/.test(saw.answer) && saw.answer.includes(reason) && same(saw)

const place = await admin.must('GET', `facilities/${depot}`)
await admin.must('PUT', `facilities/${depot}`, { ...place, supportedPrograms: place.supportedPrograms.map((p: any) => ({ ...p, supportLocallyFulfilled: true })) })
try {
  const first = await deliver(true)
  const other = await send(first, {}, {}, stranger)
  check('SC-388 V1', 'staff of other clinics', refused(other, 'permission'), other)
  const saved = await send(first, { [BOXES]: { accepted: 15, rejected: 1 } }, { status: 'INITIATED', receivedBy: null })
  check('SC-388 V3', '16 of 20 boxes counted so far', saved.answer === '200' && same(saved) && counted(first).includes(`${BOXES} 15 1`), { ...saved, counted: counted(first) })
  for (const [what, about] of [['who brought them', { deliveredBy: '' }], ['who received them', { receivedBy: '' }], ['when', { receivedDate: null }]] as const) {
    const saw = await send(first, {}, about)
    check('SC-388 V4', `missing: ${what}`, refused(saw), saw)
  }
  for (const [what, accepted] of [['one box less', 19], ['one box more', 21]] as const) {
    const saw = await send(first, { [BOXES]: { accepted } })
    check('SC-388 V5', what, refused(saw), saw)
  }
  const silent = await send(first, { [BOXES]: { accepted: 18, rejected: 2 } })
  check('SC-388 V6', 'two boxes rejected without a reason', refused(silent, 'reason'), silent)
  for (const [what, marker] of [['missing', null], ['shows that it is spoiled', 'STAGE_3']] as const) {
    const saw = await send(first, { [VACCINE]: { marker } })
    check('SC-388 V7', what, refused(saw), saw)
  }
  const early = await send(first, {}, { receivedDate: day(3) })
  check('SC-388 V8', 'in three days', refused(early), early)

  const type = one(`select typeid from referencedata.facilities where id = '${clinic}'`)
  const allowed = sql(`select v.id from stockmanagement.valid_source_assignments v join stockmanagement.nodes n on n.id = v.nodeid where v.programid = '${program}' and v.facilitytypeid = '${type}' and n.referenceid = '${depot}'`).flat()
  for (const id of allowed) await admin.must('DELETE', `validSources/${id}`)
  const unknown = await send(first).finally(async () => {
    for (const _ of allowed) await admin.must('POST', 'validSources', { programId: program, facilityTypeId: type, node: { referenceId: depot, refDataFacility: true } })
  })
  check('SC-388 V9', 'the depot is not among the places that the clinic receives from', allowed.length > 0 && refused(unknown), unknown)

  const part = await send(first, { [BOXES]: { accepted: 18, rejected: 2, reason: damaged } })
  check('SC-388 outcome', 'boxes, syringes, and a vaccine', part.order === 'RECEIVED' && part.delivery === 'CONFIRMED' && part.clinic[SYRINGES] === 20 && part.clinic[VACCINE] === 40, part, true)
  check('SC-388 V12', 'two of 20 boxes rejected', part.clinic[BOXES] === 18 && Object.keys(part.depot).length === 0, { clinic: part.clinic, depot: part.depot })
  check('SC-388 V13', 'divo1 shipped it', part.emails.some((m) => m.startsWith('divo1: ')), part.emails)
  const again = await send(first)
  check('SC-388 V2', 'confirmed already', /^400/.test(again.answer) && again.order === 'RECEIVED' && Object.keys(again.clinic).length === 0, again)

  const second = await deliver(false)
  const none = { accepted: 0, rejected: 20, reason: damaged }
  const rest = await send(second, { [BOXES]: none })
  check('SC-388 V12', 'all boxes rejected', rest.order === 'RECEIVED' && rest.clinic[SYRINGES] === 20 && rest.clinic[BOXES] === undefined && Object.keys(rest.depot).length === 0, rest)
} finally {
  await admin.must('PUT', `facilities/${depot}`, place)
}
finish()
