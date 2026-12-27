// Runs what Loom says about starting a request, on OpenLMIS with its demo data.
// Can be repeated: each clinic goes on with its next open period. What an administrator changes for a case is put back.
import { randomUUID } from 'node:crypto'
import { User, check, fill, finish, mayEnterBatches, pause, reasonsForGoods, sql } from './api.ts'

const one = (query: string) => sql(query)[0]?.[0]
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}' limit 1`)!
const [program, health, depot] = [idOf('programs', 'PRG004'), idOf('facility_types', 'health_center'), idOf('facilities', 'D001')]
const [BOXES, SYRINGES, GAS, OTHER] = ['ACM-SAFETYBOX-1234', 'ACM-SYRINGE5ML-1234', 'ACM-GAS-1234', 'syringe05ml']
const [admin, nurse, keeper, stranger] = [await User.signIn('admin'), await User.signIn('vnurse1'), await User.signIn('divo1'), await User.signIn('divo2')]
const why = (answer: { status: number; body: any }) => (answer.status < 300 ? `${answer.status}` : `${answer.status} ${answer.body?.messageKey ?? answer.body?.message ?? ''}`.trim())
const refused = (answer: { status: number }) => answer.status >= 400 && answer.status < 500

const start = (clinic: string, { user = nurse, of = program, key = '' } = {}) =>
  user.call('POST', `requisitions/initiate?program=${of}&facility=${idOf('facilities', clinic)}&emergency=false`, undefined, key ? { 'Idempotency-Key': key } : {})
const requests = (clinic: string, of = program) => Number(one(`select count(*) from requisition.requisitions where facilityid = '${idOf('facilities', clinic)}' and programid = '${of}'`))
const status = (id: string) => one(`select status from requisition.requisitions where id = '${id}'`)
const HAND = { beginningBalance: 100, totalReceivedQuantity: 0, totalConsumedQuantity: 40, totalLossesAndAdjustments: 0, stockAdjustments: [], stockOnHand: 60 }
async function submit(id: string, figures: object | ((code: string) => object) = HAND) {
  await fill(nurse, id, figures)
  await nurse.step(`requisitions/${id}/submit`)
}
async function begin(clinic: string) {
  const answer = await start(clinic)
  if (answer.status >= 300) throw new Error(`no request for ${clinic}: ${why(answer)}`)
  return answer.body
}
/** The new request as the clinic sees it, by product. */
const figures = (request: any) => Object.fromEntries(request.requisitionLineItems.map((l: any) => [l.orderable.productCode,
  { opening: l.beginningBalance, received: l.totalReceivedQuantity, used: l.totalConsumedQuantity, lost: l.totalLossesAndAdjustments, end: l.stockOnHand, skipped: l.skipped }]))

async function form(change: (template: any) => void) {
  const id = one(`select t.id from requisition.requisition_templates t join requisition.requisition_template_assignments a on a.templateid = t.id where a.programid = '${program}' and a.facilitytypeid = '${health}' and not t.archived`)
  const template = await admin.must('GET', `requisitionTemplates/${id}`)
  change(template)
  await admin.must('PUT', `requisitionTemplates/${id}`, template)
}
const COUNTED = ['beginningBalance', 'totalReceivedQuantity', 'totalConsumedQuantity', 'totalLossesAndAdjustments', 'totalStockoutDays', 'stockOnHand', 'averageConsumption']
const byHand = (hand: boolean) => form((template) => {
  template.populateStockOnHandFromStockCards = !hand
  for (const name of COUNTED) template.columnsMap[name].source = !hand ? 'STOCK_CARDS' : name === 'averageConsumption' ? 'CALCULATED' : 'USER_INPUT'
})
const carriesOver = (on: boolean) => form((template) => { template.columnsMap.skipped.source = on ? 'PREVIOUS_REQUISITION' : 'USER_INPUT' })

const mayStart = (facility: string) => sql(`select 1 from referencedata.right_assignments a join referencedata.users u on u.id = a.userid where u.username = 'vnurse1' and a.rightname = 'REQUISITION_CREATE' and a.programid = '${program}' and a.facilityid = '${idOf('facilities', facility)}'`).length > 0
/** Changes how a facility takes part in the program for one case, and puts it back. OpenLMIS works out the rights of its people after its answer. */
async function meanwhile<T>(facility: string, change: object, step: () => Promise<T>): Promise<T> {
  const path = `facilities/${idOf('facilities', facility)}`
  const place = await admin.must('GET', path)
  const settled = async () => {
    await pause(3000)
    for (let left = 20; left > 0 && !mayStart(facility); left--) await pause(1000)
  }
  await admin.must('PUT', path, { ...place, supportedPrograms: place.supportedPrograms.map((p: any) => (p.id === program ? { ...p, ...change } : p)) })
  try {
    if (!('supportActive' in change)) await settled()
    return await step()
  } finally {
    await admin.must('PUT', path, place)
    await settled()
  }
}
const place = await admin.must('GET', `facilities/${depot}`)
/** Whether the depot ships inside OpenLMIS. An approval then becomes an order by itself. */
const shipsInside = (inside: boolean) => admin.must('PUT', `facilities/${depot}`, { ...place, supportedPrograms: place.supportedPrograms.map((p: any) => ({ ...p, supportLocallyFulfilled: inside })) })

await reasonsForGoods(admin)
await byHand(false)

// The form takes its figures from the stock records

{
  const reason = (tag: string) => one(`select r.id from stockmanagement.stock_card_line_item_reasons r join stockmanagement.stock_card_line_item_reason_tags t on t.reasonid = r.id
    join stockmanagement.valid_reason_assignments v on v.reasonid = r.id where v.programid = '${program}' and v.facilitytypeid = '${health}' and t.tag = '${tag}' and r.name in ('Receipts', 'Consumed', 'Lost') limit 1`)
  const clinic = idOf('facilities', 'N020')
  const [next] = await nurse.must('GET', `requisitions/periodsForInitiate?programId=${program}&facilityId=${clinic}&emergency=false`)
  const day = (n: number) => new Date(Date.parse(next.startDate) + n * 24 * 3600 * 1000).toISOString().slice(0, 10)
  const had = Number(one(`select coalesce(max(s.stockonhand), 0) from (select stockonhand from stockmanagement.calculated_stocks_on_hand s join stockmanagement.stock_cards c on c.id = s.stockcardid
    where c.facilityid = '${clinic}' and c.orderableid = '${idOf('orderables', 'safetybox')}' order by s.occurreddate desc, s.processeddate desc limit 1) s`))
  for (const [tag, quantity, on] of [['received', 50, -1], ['received', 30, 3], ['consumed', 8, 5], ['adjustment', 2, 7]] as const) {
    await nurse.must('POST', 'stockEvents', { facilityId: clinic, programId: program, lineItems: ['safetybox', 'syringe5ml'].map((code) => ({ orderableId: idOf('orderables', code), quantity, occurredDate: day(on), reasonId: reason(tag) })) })
  }
  const request = await begin('N020')
  const saw = figures(request)
  // In the demo data, the reasons for receiving and using are also marked for the column of losses: 30 - 8 - 2.
  const right = (l: any) => l.opening === had + 50 && l.received === 30 && l.used === 8 && l.lost === 20 && l.end === had + 70
  check('SC-374 V9', 'two products with a stock record, 30 received, 8 used, 2 lost', Object.keys(saw).sort().join() === 'safetybox,syringe5ml' && Object.values(saw).every(right), { 'opening should be': had + 50, ...saw })
  await submit(request.id, {})
}

await byHand(true)

// Who may start, and when

const regular = (await admin.must('GET', `facilities/${idOf('facilities', 'N016')}/approvedProducts?programId=${program}&fullSupply=true&size=500`)).content.map((p: any) => p.orderable.productCode).sort()
let had = requests('N016')
const other = await start('N016', { user: stranger })
check('SC-374 V1', 'staff of other clinics', other.status === 403 && requests('N016') === had, { answer: why(other), requests: requests('N016') - had })

const key = randomUUID()
const oldest = one(`select p.name from referencedata.processing_periods p where p.processingscheduleid = (select processingscheduleid from referencedata.requisition_group_program_schedules s
  join referencedata.requisition_group_members m on m.requisitiongroupid = s.requisitiongroupid where m.facilityid = '${idOf('facilities', 'N016')}' and s.programid = '${program}' limit 1)
  and not exists (select 1 from requisition.requisitions r where r.processingperiodid = p.id and r.facilityid = '${idOf('facilities', 'N016')}' and r.programid = '${program}') order by p.startdate limit 1`)
const first = await start('N016', { key })
const listed = first.body.requisitionLineItems?.map((l: any) => l.orderable.productCode).sort() ?? []
check('SC-374 outcome', 'boxes and syringes among them', first.status === 201 && first.body.processingPeriod.name === oldest && listed.join() === regular.join() && ['safetybox', 'syringe5ml'].every((code) => listed.includes(code)),
  { answer: why(first), period: first.body.processingPeriod?.name, oldest, products: listed.length, regular: regular.length }, true)
had = requests('N016')
const again = await start('N016', { key })
const without = await start('N016')
check('SC-374 V2', 'the same mark twice', refused(again) && why(again) !== why(without) && requests('N016') === had, { answer: why(again), 'without the mark': why(without), requests: requests('N016') - had })
check('SC-374 V4', 'not authorized yet', refused(without) && requests('N016') === had, { answer: why(without) })
await submit(first.body.id)
const after = await start('N016')
check('SC-374 V4', 'authorized', after.status === 201, { before: status(first.body.id), answer: why(after) }, true)
await submit(after.body.id)

// In the demo data, the form for family planning is one of those that let a clinic skip a period.
{
  const family = idOf('programs', 'PRG001')
  const clerk = await User.signIn('srmanager2')
  const latest = () => one(`select r.id from requisition.requisitions r join referencedata.processing_periods p on p.id = r.processingperiodid where r.facilityid = '${idOf('facilities', 'HC01')}' and r.programid = '${family}' and r.status = 'INITIATED' order by p.startdate desc limit 1`)
  if (!latest()) await start('HC01', { user: clerk, of: family })
  const open = latest()!
  const before = await start('HC01', { user: clerk, of: family })
  const skipped = await clerk.call('PUT', `requisitions/${open}/skip`)
  const next = await start('HC01', { user: clerk, of: family })
  check('SC-374 V4', 'skipped', refused(before) && status(open) === 'SKIPPED' && next.status === 201, { before: why(before), skip: why(skipped), after: why(next) }, true)
}

// What is set up

had = requests('N105')
const apart = await meanwhile('N105', { supportActive: false }, () => start('N105'))
check('SC-374 V3', 'the clinic does not take part', refused(apart) && requests('N105') === had, { answer: why(apart), requests: requests('N105') - had })

const last = sql(`select p.id, p.startdate, p.name from referencedata.processing_periods p where p.processingscheduleid = '${one(`select processingscheduleid from referencedata.processing_periods where id = '${first.body.processingPeriod.id}'`)}' order by p.startdate desc limit 1`)[0] as [string, string, string]
const full = await meanwhile('N105', { supportStartDate: last[1] }, async () => {
  const opened = await start('N105')
  if (opened.status < 300) await submit(opened.body.id)
  had = requests('N105')
  return { last: opened.body?.processingPeriod?.name ?? why(opened), answer: await start('N105') }
})
check('SC-374 V5', 'the last period has a request too', refused(full.answer) && requests('N105') === had, { last: full.last, answer: why(full.answer), requests: requests('N105') - had })

const forms = sql(`select id, programid, facilitytypeid, templateid from requisition.requisition_template_assignments where programid = '${program}' and facilitytypeid = '${health}'`)
had = requests('N016')
sql(`delete from requisition.requisition_template_assignments where programid = '${program}' and facilitytypeid = '${health}'`)
const formless = await start('N016').finally(() => { for (const f of forms) sql(`insert into requisition.requisition_template_assignments (id, programid, facilitytypeid, templateid) values ('${f.join("','")}')`) })
check('SC-374 V8', 'no form for this kind of clinic', refused(formless) && requests('N016') === had, { answer: why(formless), requests: requests('N016') - had })

{
  const [open] = await nurse.must('GET', `requisitions/periodsForInitiate?programId=${program}&facilityId=${idOf('facilities', 'N016')}&emergency=false`)
  const report = async (only: boolean) => {
    const p = await admin.must('GET', `processingPeriods/${open.id}`)
    await admin.must('PUT', `processingPeriods/${open.id}`, { ...p, extraData: { ...p.extraData, reportOnly: String(only) } })
  }
  await report(true)
  const { id, reportOnly } = await begin('N016').finally(() => report(false))
  await submit(id)
  // The form of a report has no column for the approved quantity. Its screen saves the request before it approves it.
  await fill(keeper, id, HAND)
  const orders = () => sql(`select id from fulfillment.orders where externalid = '${id}'`).length
  await shipsInside(true)
  const tries = [await keeper.call('POST', `requisitions/${id}/approve`), await keeper.call('POST', `requisitions/${id}/approve`)]
  const waits = { answers: tries.map(why), status: status(id), orders: orders() }
  check('SC-378 V13', 'a report, and the depot ships inside OpenLMIS', tries.every(refused) && waits.status === 'AUTHORIZED' && waits.orders === 0, waits)
  await shipsInside(false)
  await keeper.step(`requisitions/${id}/approve`).finally(() => admin.must('PUT', `facilities/${depot}`, place))
  await pause(2000)
  check('SC-374 V7', 'only for reporting', reportOnly === true && status(id) === 'RELEASED_WITHOUT_ORDER' && orders() === 0, { 'marked as a report': reportOnly, 'after approval': status(id), orders: orders() })
}

// What a new request takes from the one before. The form lists two brands beside the kinds here, because the depot delivers brands.

const today = new Date().toISOString().slice(0, 10)
const approvals: string[] = []
async function list(code: string) {
  const [[id, version]] = sql(`select id, versionnumber from referencedata.orderables where code = '${code}' order by versionnumber desc limit 1`) as [[string, string]]
  const answer = await admin.must('POST', 'facilityTypeApprovedProducts', { orderable: { id, meta: { versionNumber: Number(version) } }, program: { id: program }, facilityType: { id: health }, maxPeriodsOfStock: 3, minPeriodsOfStock: 1, emergencyOrderPoint: 1, active: true })
  approvals.push(answer.id)
}
const batches: Record<string, string> = {}
const shipped = (code: string, quantityShipped: number, batch?: string) => {
  const [[id, version]] = sql(`select id, versionnumber from referencedata.orderables where code = '${code}' order by versionnumber desc limit 1`) as [[string, string]]
  return { orderable: { id, versionNumber: Number(version) }, lot: batch ? { id: batches[batch] } : null, quantityShipped }
}
/** The depot ships an approved request, and the clinic confirms it. It rejects two of everything that comes without a batch. */
async function deliver(request: string, lineItems: any[]) {
  await keeper.step(`requisitions/${request}/approve`)
  const order = () => one(`select id from fulfillment.orders where externalid = '${request}'`)
  for (let left = 20; left > 0 && !order(); left--) await pause(1000)
  const finished = one("select id from stockmanagement.stock_card_line_item_reasons where name = 'Finished goods'")
  await keeper.must('POST', 'stockEvents', { facilityId: depot, programId: program, lineItems: lineItems.map((l) => ({ orderableId: l.orderable.id, lotId: l.lot?.id, quantity: l.quantityShipped, occurredDate: today, reasonId: finished })) })
  const shipment = await keeper.must('POST', 'shipments', { order: { id: order() }, lineItems })
  const id = one(`select id from fulfillment.proofs_of_delivery where shipmentid = '${shipment.id}'`)
  const proof = await nurse.must('GET', `proofsOfDelivery/${id}`)
  for (const l of proof.lineItems) {
    const sent = lineItems.find((s) => s.orderable.id === l.orderable.id && s.lot?.id === l.lot?.id).quantityShipped
    const bad = l.lot ? 0 : 2
    Object.assign(l, { quantityAccepted: sent - bad, quantityRejected: bad, ...(bad && { rejectionReasonId: one(`select id from stockmanagement.stock_card_line_item_reasons where name = 'Damage' limit 1`) }) })
  }
  await nurse.must('PUT', `proofsOfDelivery/${id}`, { ...proof, status: 'CONFIRMED', receivedBy: 'Receiver', deliveredBy: 'Driver', receivedDate: today })
}

await mayEnterBatches(admin, 'divo1', true)
await shipsInside(true)
await carriesOver(true)
try {
  for (const name of ['A', 'B']) batches[name] = (await keeper.must('POST', 'lots', { lotCode: `START-${name}-${Date.now()}`, tradeItemId: one(`select value from referencedata.orderable_identifiers where key = 'tradeItem' and orderableid = '${idOf('orderables', SYRINGES)}' limit 1`), active: true })).id
  await list(BOXES)
  await list(SYRINGES)
  const before = await begin('N014')
  await submit(before.id, (code) => (code === OTHER ? { skipped: true } : { ...HAND, ...(code === 'safetybox' && { stockOnHand: 73, totalConsumedQuantity: 27 }) }))
  await deliver(before.id, [shipped(BOXES, 20), shipped(SYRINGES, 12, 'A'), shipped(SYRINGES, 8, 'B')])

  await list(GAS)
  const next = await begin('N014')
  const saw = figures(next)
  check('SC-374 V10', '73 boxes and 60 of the others at the end', saw.safetybox.opening === 73 && saw.syringe5ml.opening === 60, { safetybox: saw.safetybox, syringe5ml: saw.syringe5ml })
  check('SC-374 V11', '18 of 20 accepted, and the form lists the brand', saw[BOXES].received === 18, saw[BOXES])
  check('SC-374 V11', 'the form lists the kind, and a brand of it was delivered', saw.safetybox.received === undefined, saw.safetybox)
  check('SC-374 V13', 'batches of 12 and 8', [12, 8].includes(saw[SYRINGES].received), saw[SYRINGES])
  check('SC-374 V14', 'not needed before', saw[OTHER].skipped === true && saw.syringe5ml.skipped !== true, { [OTHER]: saw[OTHER], syringe5ml: saw.syringe5ml })
  check('SC-374 V15', 'on the list since this request', saw[GAS].skipped === true && saw.syringe5ml.skipped !== true, saw[GAS])

  // Two orders for one period. A clinic can make an urgent request only in the present month, so the period is moved there for a moment.
  await submit(next.id, (code) => (code === OTHER ? { skipped: true } : { ...HAND, skipped: false }))
  await deliver(next.id, [shipped(BOXES, 11)])
  const { id: period, startDate, endDate } = next.processingPeriod
  const lasts = (from: string, to: string) => sql(`update referencedata.processing_periods set startdate = '${from}', enddate = '${to}' where id = '${period}'`)
  lasts(today, today)
  const urgent = await nurse.must('POST', `requisitions/initiate?program=${program}&facility=${idOf('facilities', 'N014')}&emergency=true`).finally(() => lasts(startDate, endDate))
  await fill(nurse, urgent.id, HAND, [BOXES])
  await nurse.step(`requisitions/${urgent.id}/submit`)
  await deliver(urgent.id, [shipped(BOXES, 7)])
  await carriesOver(false)
  // OpenLMIS does not say which order comes first. Both were seen.
  const third = await begin('N014')
  const then = figures(third)
  check('SC-374 V12', '9 accepted from the regular order, and 5 from an urgent one', [9, 5].includes(then[BOXES].received), { ...then[BOXES], 'orders for the period': 2 })
  check('SC-374 V14', 'the form does not carry it over', then[OTHER].skipped !== true, then[OTHER], true)
  await submit(third.id)
} finally {
  for (const id of approvals) await admin.must('DELETE', `facilityTypeApprovedProducts/${id}`)
  await carriesOver(false)
  await admin.must('PUT', `facilities/${depot}`, place)
  await mayEnterBatches(admin, 'divo1', false)
  await byHand(false)
}
finish()
