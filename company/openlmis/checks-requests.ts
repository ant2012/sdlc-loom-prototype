// Runs what Loom says about approving requests, making orders of them, and the stock record of the clinic,
// on OpenLMIS with its demo data. The clinics ask for safety boxes and syringes, among others.
// Can be repeated: each request is for the next open period.
import { execFileSync } from 'node:child_process'
import { User, check, container, fill, finish, now, pause, sql, stock } from './api.ts'

const one = (query: string) => sql(query)[0]?.[0]
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)!
const [program, health, depot, province] = [idOf('programs', 'PRG004'), idOf('facility_types', 'health_center'), idOf('facilities', 'D001'), idOf('facilities', 'W001')]
const OURS = ['safetybox', 'syringe5ml']
const why = (answer: { status: number; body: any }) => (answer.status < 300 ? `${answer.status}` : `${answer.status} ${answer.body?.messageKey ?? answer.body?.message ?? ''}`.trim())

const admin = await User.signIn('admin')
const north = one(`select id from referencedata.users where username = 'divo2'`)
const role = (name: string) => one(`select id from referencedata.roles where name = '${name}'`)
// In the demo data, nobody works for the clinics of the second district. An administrator gives someone these roles.
const level = idOf('supervisory_nodes', 'SN-LICHINGA-DIST')
const person = await admin.must('GET', `users/${north}`)
for (const name of ['Storeroom Manager', 'Store Manager', 'Program Supervisor']) {
  if (!person.roleAssignments.some((r: any) => r.roleId === role(name) && r.supervisoryNodeId === level)) person.roleAssignments.push({ roleId: role(name), programId: program, supervisoryNodeId: level })
}
await admin.must('PUT', 'users', person)
const [nurse, chief, second, above] = [await User.signIn('vnurse1'), await User.signIn('divo1'), await User.signIn('divo2'), await User.signIn('rivo')]
// Staff of a depot in another place.
const faraway = await User.signIn('vwclerk1')

/** Whether requests become orders at the moment of the approval, without anyone at the depot. */
async function atOnce(on: boolean) {
  const place = await admin.must('GET', `facilities/${depot}`)
  for (const p of place.supportedPrograms) p.supportLocallyFulfilled = on
  await admin.must('PUT', `facilities/${depot}`, place)
}
/** The form of the clinics: with figures from the stock records, or entered by hand. */
async function form(change: (template: any) => void) {
  const [[id]] = sql(`select t.id from requisition.requisition_templates t join requisition.requisition_template_assignments a on a.templateid = t.id where a.programid = '${program}' and a.facilitytypeid = '${health}' and not t.archived`) as [[string]]
  const template = await admin.must('GET', `requisitionTemplates/${id}`)
  change(template)
  await admin.must('PUT', `requisitionTemplates/${id}`, template)
}
const COUNTED = ['beginningBalance', 'totalReceivedQuantity', 'totalConsumedQuantity', 'totalLossesAndAdjustments', 'totalStockoutDays', 'stockOnHand', 'averageConsumption']
const byHand = (hand: boolean) => form((template) => {
  template.populateStockOnHandFromStockCards = !hand
  for (const name of COUNTED) template.columnsMap[name].source = !hand ? 'STOCK_CARDS' : name === 'averageConsumption' ? 'CALCULATED' : 'USER_INPUT'
})

const status = (id: string) => one(`select status from requisition.requisitions where id = '${id}'`)
const lines = (id: string) => sql(`
  select o.code, l.requestedquantity, l.approvedquantity, l.packstoship, l.skipped, coalesce(l.remarks, '') from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber
  where l.requisitionid = '${id}' and o.code in ('${OURS.join("','")}') order by o.code`).map(([code, asked, approved, packs, skipped, remark]) => ({ code, asked, approved, packs, skipped: skipped === 't', remark }))
const ordersOf = (...ids: string[]) => sql(`select id from fulfillment.orders where externalid in ('${ids.join("','")}')`).length
const ordered = (id: string) => Object.fromEntries(sql(`
  select p.code, l.orderedquantity from fulfillment.orders o join fulfillment.order_line_items l on l.orderid = o.id join referencedata.orderables p on p.id = l.orderableid and p.versionnumber = l.orderableversionnumber
  where o.externalid = '${id}' and p.code in ('${OURS.join("','")}') order by 1`).map(([code, n]) => [code, Number(n)]))
/** Who was emailed since a moment, and how often. */
const mails = (since: string) => sql(`
  select u.username || ': ' || m.subject, count(*) from notification.notifications n join notification.notification_messages m on m.notificationid = n.id and m.channel = 'EMAIL'
  join referencedata.users u on u.id = n.userid where n.createddate > '${since}' group by 1 order by 1`).map(([line, n]) => `${line} (${n})`)

type Figures = object | ((code: string) => object)
const HAND = { beginningBalance: 100, totalReceivedQuantity: 0, totalConsumedQuantity: 40, totalLossesAndAdjustments: 0, stockAdjustments: [], stockOnHand: 60 }
const start = (user: User, clinic: string) => user.must('POST', `requisitions/initiate?program=${program}&facility=${idOf('facilities', clinic)}&emergency=false`)
async function ask(figures: Figures = {}, user = nurse, clinic = 'N007', base: object = HAND) {
  const { id } = await start(user, clinic)
  await fill(user, id, (code) => ({ ...base, ...(typeof figures === 'function' ? (figures as (code: string) => object)(code) : figures) }))
  await user.step(`requisitions/${id}/submit`)
  return id as string
}
const approve = (user: User, id: string) => user.step(`requisitions/${id}/approve`)
const together = (user: User, ...ids: string[]) => user.call('POST', `requisitions?approveAll&${ids.map((id) => `id=${id}`).join('&')}`)
/** The screen saves the request before it approves it. That matters if the form shows no approved quantities. */
async function saved(figures: Figures = {}, approver = chief, clinic = 'N007') {
  const id = await ask(figures, approver === chief ? nurse : approver, clinic)
  await fill(approver, id, HAND)
  await approve(approver, id)
  return id
}
async function approved(figures: Figures = {}) {
  const id = await ask(figures)
  await approve(chief, id)
  return id
}
const release = (user: User, supplier: string, ...ids: string[]) =>
  user.call('POST', 'requisitions/batchReleases', { createOrder: true, requisitionsToRelease: ids.map((requisitionId) => ({ requisitionId, supplyingDepotId: supplier })) })
const forOrders = async (id: string) => (await chief.must('GET', `requisitions/requisitionsForConvert?size=100&facilityId=${idOf('facilities', 'N007')}`)).content.some((r: any) => r.requisition.id === id)

/** Counts that were booked for the clinic since a moment. */
const counts = (since: string, clinic = 'N007') => sql(`
  select e.id, o.code, l.quantity, l.occurreddate from stockmanagement.stock_events e join stockmanagement.stock_event_line_items l on l.stockeventid = e.id
  join (select distinct id, code from referencedata.orderables) o on o.id = l.orderableid
  where e.facilityid = '${idOf('facilities', clinic)}' and l.reasonid is null and l.sourceid is null and l.destinationid is null and e.processeddate > '${since}'`)
const ours = (rows: string[][]) => rows.filter(([, code]) => OURS.includes(code!)).map(([, code, quantity]) => `${code} ${quantity}`).sort()
const events = (rows: string[][]) => new Set(rows.map(([event]) => event)).size
const has = (clinic = 'N007') => { const all = stock(clinic); return Object.fromEntries(OURS.map((code) => [code, all[code]])) }

await atOnce(false)

// The form takes its figures from the stock records

await byHand(false)
const alone = await ask({}, nurse, 'N007', {})
let since = now()
await approve(chief, alone)
await pause(1500)
check('SC-389 V1', 'approved alone', status(alone) === 'APPROVED' && events(counts(since)) === 0, { status: status(alone), counts: events(counts(since)) })
const several = await ask({}, nurse, 'N007', {})
since = now()
await together(chief, several)
await pause(1500)
check('SC-389 V2', 'approved with the button for several', events(counts(since)) === 1 && ours(counts(since)).length === 2, { counts: events(counts(since)), ours: ours(counts(since)).length })
since = now()
const repeated = await together(chief, several)
await pause(1500)
check('SC-389 V3', 'the same one again', repeated.status === 400 && events(counts(since)) === 1, { answer: repeated.body?.requisitionErrors?.[0]?.errorMessage?.messageKey ?? repeated, counts: events(counts(since)) })

// The clinic enters its stock by hand

await byHand(true)
const draft = await start(nurse, 'N007')
const early = await chief.call('POST', `requisitions/${draft.id}/approve`)
check('SC-378 V2', 'not submitted yet', early.status === 400 && status(draft.id) === 'INITIATED', { answer: why(early), status: status(draft.id) })
await fill(nurse, draft.id, HAND)
await nurse.step(`requisitions/${draft.id}/submit`)
const waiting = status(draft.id)
const stranger = await second.call('POST', `requisitions/${draft.id}/approve`)
check('SC-378 V1', 'approves for other clinics', stranger.status === 403 && status(draft.id) === waiting, { answer: why(stranger), status: status(draft.id) })
since = now()
await approve(chief, draft.id)
await pause(3000)
const told = mails(since)
check('SC-378 outcome', 'boxes and syringes', status(draft.id) === 'APPROVED' && await forOrders(draft.id) && ordersOf(draft.id) === 0, { status: status(draft.id), 'waits for an order': await forOrders(draft.id) }, true)
check('SC-378 V10', 'emails', told.some((m) => m.startsWith('divo1: Action Required')), told)
const count = counts(since)
const end = one(`select p.enddate from requisition.requisitions r join referencedata.processing_periods p on p.id = r.processingperiodid where r.id = '${draft.id}'`)
check('SC-389 outcome', '60 reported', ours(count).join() === 'safetybox 60,syringe5ml 60' && count.every((c) => c[3] === end) && Object.values(has()).every((n) => n === 60), { booked: ours(count), 'on the last day': count.every((c) => c[3] === end), has: has() }, true)

const changed = await ask()
await fill(chief, changed, (code) => ({ ...HAND, approvedQuantity: code === 'safetybox' ? 7 : 0, remarks: 'Less this time' }))
await approve(chief, changed)
const decided = lines(changed)
since = now()
const made = await release(chief, depot, changed)
await pause(3000)
check('SC-378 V3', 'seven instead of 20, with a remark', decided.every((l) => l.asked === '20' && l.remark === 'Less this time') && ordered(changed).safetybox === Number(decided[0]!.packs) && decided[0]!.approved === '7', { decided, ordered: ordered(changed) })
check('SC-383 V6', 'zero syringes', ordered(changed).syringe5ml === 0, { answer: why(made), ordered: ordered(changed) })
const converted = mails(since)
check('SC-383 V7', 'emails', converted.some((m) => m.startsWith('vnurse1: Requisition converted to order')), converted)

const [a, b] = [await approved((code: string) => (code === 'syringe5ml' ? { skipped: true } : {})), await approved()]
await release(chief, depot, a, b)
const packs = (id: string) => Object.fromEntries(lines(id).filter((l) => !l.skipped).map((l) => [l.code, Number(l.packs)]))
check('SC-383 outcome', 'two requests', ordersOf(a) === 1 && ordersOf(b) === 1 && JSON.stringify(ordered(b)) === JSON.stringify(packs(b)) && [a, b].every((id) => status(id) === 'RELEASED'), { orders: ordersOf(a, b), ordered: ordered(b), status: [a, b].map(status) }, true)
check('SC-383 V5', 'no syringes needed', ordered(a).syringe5ml === undefined && ordered(a).safetybox !== undefined, ordered(a))

const next = await approved()
const mixed = await release(chief, depot, next, b)
check('SC-383 V2', 'one has an order already', mixed.status === 400 && status(next) === 'APPROVED' && ordersOf(next) === 0 && ordersOf(b) === 1, { answer: why(mixed), status: status(next), orders: ordersOf(next) })
const other = await release(second, depot, next)
check('SC-383 V1', 'staff of another depot', other.status === 403 && status(next) === 'APPROVED' && ordersOf(next) === 0, { answer: why(other), status: status(next), orders: ordersOf(next) })
const wrong = await release(faraway, province, next)
check('SC-383 V4', 'a depot that does not supply the clinic', wrong.status === 400 && status(next) === 'APPROVED' && ordersOf(next) === 0, { answer: why(wrong), status: status(next), orders: ordersOf(next) })

// Two together, one of them has no right to be there.
const good = await ask()
const both = await together(chief, good, b)
check('SC-378 V11', 'one waits, and one was approved before', status(good) === 'APPROVED' && both.status === 400 && both.body.requisitionErrors.length === 1 && both.body.requisitionErrors[0].requisitionId === b,
  { status: status(good), approved: both.body.requisitionDtos?.length, errors: both.body.requisitionErrors?.map((e: any) => e.errorMessage.messageKey) })

// As if the answer had got lost: the order is there, and the request not marked.
await release(chief, depot, good)
const orderId = one(`select id from fulfillment.orders where externalid = '${good}'`)
sql(`delete from requisition.status_changes where requisitionid = '${good}' and status = 'RELEASED'; update requisition.requisitions set status = 'APPROVED', supplyingfacilityid = null where id = '${good}'`)
const retried = await release(chief, depot, good)
check('SC-383 V9', 'tried again', retried.status < 300 && status(good) === 'RELEASED' && ordersOf(good) === 1 && one(`select id from fulfillment.orders where externalid = '${good}'`) === orderId, { answer: why(retried), status: status(good), orders: ordersOf(good) })

// The stock record of the clinic

since = now()
await approved((code: string) => (code === 'safetybox' ? { skipped: true, stockOnHand: 1 } : { stockOnHand: 50, beginningBalance: 90 }))
await pause(1500)
check('SC-389 V4', 'no boxes needed', ours(counts(since)).join() === 'syringe5ml 50', { booked: ours(counts(since)) })
const regular = (on: boolean) => sql(`update referencedata.program_orderables set fullsupply = ${on} where programid = '${program}' and orderableid = '${idOf('orderables', 'safetybox')}'`)
const rare = await ask()
regular(false)
since = now()
await approve(chief, rare).finally(() => regular(true))
await pause(1500)
check('SC-389 V4', 'boxes are not for regular requests', ours(counts(since)).join() === 'syringe5ml 60', { booked: ours(counts(since)) })

const day = (days: number) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 10)
const future = await ask()
sql(`update requisition.requisitions set datephysicalstockcountcompleted = '${day(30)}' where id = '${future}'`)
since = now()
const [was, hadCounts] = [status(future), has()]
const refused = await chief.call('POST', `requisitions/${future}/approve`)
await pause(3000)
check('SC-389 V5', 'counted in the future', refused.status >= 400 && status(future) === was && events(counts(since)) === 0 && JSON.stringify(has()) === JSON.stringify(hadCounts) && mails(since).some((m) => m.startsWith('vnurse1: Requisition Status Update')), { answer: why(refused), status: status(future), emails: mails(since) })
sql(`update requisition.requisitions set datephysicalstockcountcompleted = null where id = '${future}'`)
await approve(chief, future)

// Another clinic, because these boxes stay in its record.
const moved = await ask({}, nurse, 'N008')
const received = one(`select r.id from stockmanagement.stock_card_line_item_reasons r join stockmanagement.valid_reason_assignments v on v.reasonid = r.id where v.programid = '${program}' and v.facilitytypeid = '${health}' and r.reasontype = 'CREDIT' and r.reasoncategory = 'ADJUSTMENT' order by r.name limit 1`)
await nurse.must('POST', 'stockEvents', { facilityId: idOf('facilities', 'N008'), programId: program, lineItems: [{ orderableId: idOf('orderables', 'safetybox'), quantity: 5, occurredDate: day(0), reasonId: received }] })
await approve(chief, moved)
await pause(1500)
const sum = has('N008')
check('SC-389 V6', 'five boxes came after the count', sum.syringe5ml === 60 && sum.safetybox! > 60 && (sum.safetybox! - 60) % 5 === 0, { 'more than 60': sum.safetybox! > 60, syringes: sum.syringe5ml })

since = now()
await approved({ stockOnHand: 0, totalConsumedQuantity: 100 })
await pause(3000)
const alarm = mails(since)
check('SC-389 V7', 'nothing left', alarm.some((m) => /stock/i.test(m)), alarm)

// No order

const period = async (id: string, reportOnly: boolean) => {
  const p = await admin.must('GET', `processingPeriods/${id}`)
  await admin.must('PUT', `processingPeriods/${id}`, { ...p, extraData: { ...p.extraData, reportOnly: String(reportOnly) } })
}
// The period of the next request. The request keeps what the period says when it is started.
const [open] = await second.must('GET', `requisitions/periodsForInitiate?programId=${program}&facilityId=${idOf('facilities', 'N036')}&emergency=false`)
await period(open.id, true)
const report = await saved({}, second, 'N036').finally(() => period(open.id, false))
check('SC-378 V5', 'only for reporting, with a level above', status(report) === 'RELEASED_WITHOUT_ORDER' && ordersOf(report) === 0, { status: status(report) })

// Two levels

const two = await ask({}, second, 'N036')
await approve(second, two)
const between = status(two)
await approve(above, two)
check('SC-378 V6', 'no depot at the first level', between === 'IN_APPROVAL' && status(two) === 'APPROVED', { first: between, second: status(two) })
const skipping = await ask({}, second, 'N036')
const single = await above.call('POST', `requisitions/${skipping}/approve`)
const still = status(skipping)
check('SC-378 V1', 'approves at the level above', single.status === 403 && still !== 'APPROVED', { answer: why(single), status: still })

const top = idOf('supervisory_nodes', 'SN-NIASSA-PROV')
const lone = await ask({}, second, 'N036')
await approve(second, lone)
const line = await admin.must('GET', `supplyLines/${one(`select id from referencedata.supply_lines where supervisorynodeid = '${top}' and programid = '${program}'`)}`)
await admin.must('DELETE', `supplyLines/${line.id}`)
let nowhere
try {
  await approve(above, lone)
  nowhere = await release(faraway, province, lone)
} finally {
  await admin.must('POST', 'supplyLines', { ...line, id: undefined })
}
check('SC-378 V7', 'no depot at all', status(lone) === 'APPROVED' && nowhere.status === 400 && ordersOf(lone) === 0, { status: status(lone), answer: why(nowhere), orders: ordersOf(lone) })

// A partner supplies some of the products. The demo data has one for the program of HIV medicines, whose requests have two levels.

const hiv = idOf('programs', 'PRG005')
const [keeper, head, supervisor] = [await User.signIn('srmanager1'), await User.signIn('smanager1'), await User.signIn('psupervisor')]
const { id: shared } = await keeper.must('POST', `requisitions/initiate?program=${hiv}&facility=${idOf('facilities', 'HC04')}&emergency=false`)
const { stockOnHand: _, ...entered } = HAND
await fill(keeper, shared, entered)
await keeper.step(`requisitions/${shared}/submit`)
await head.step(`requisitions/${shared}/authorize`)
await supervisor.step(`requisitions/${shared}/approve`)
await supervisor.step(`requisitions/${shared}/approve`)
const [theirs] = sql(`select id from requisition.requisitions where extradata->>'originalRequisition' = '${shared}'`).flat()
const products = (id: string, where: string) => sql(`
  select o.code from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber where l.requisitionid = '${id}' and ${where} order by 1`).flat()
const [passed, partners, kept] = [products(shared, `l.skipped and l.remarks <> ''`), theirs ? products(theirs, 'not l.skipped') : [], products(shared, 'not l.skipped')]
check('SC-378 V4', 'a partner supplies some medicines', partners.length > 0 && kept.length > 0 && passed.join() === partners.join(), { 'the first request': status(shared), kept, passed, 'the one for the partner': { status: theirs && status(theirs), products: partners } })

// The depot handles the program inside this system

await atOnce(true)
since = now()
const direct = await approved()
await pause(4000)
const messages = mails(since)
await atOnce(false)
check('SC-378 V8', 'an order at once', status(direct) === 'RELEASED' && ordersOf(direct) === 1, { status: status(direct), orders: ordersOf(direct) })
check('SC-378 V9', 'an order at once', messages.includes('vnurse1: Requisition converted to order (2)'), messages)

// The form does not show approved quantities

const shows = (on: boolean) => form((template) => { template.columnsMap.approvedQuantity.isDisplayed = on })
await shows(false)
const blind = await saved().finally(() => shows(true))
const unseen = await release(chief, depot, blind)
check('SC-383 V3', 'no column for it', unseen.status === 400 && status(blind) === 'APPROVED' && ordersOf(blind) === 0, { answer: why(unseen), status: status(blind), orders: ordersOf(blind) })

// The part for orders is down

const lost = await approved()
since = now()
execFileSync('docker', ['stop', container('fulfillment')])
let down
try {
  down = await release(chief, depot, lost)
  await pause(3000)
} finally {
  execFileSync('docker', ['start', container('fulfillment')])
}
check('SC-383 V8', 'the part for orders is down', status(lost) === 'APPROVED' && mails(since).some((m) => m.startsWith('vnurse1: Requisition converted to order')), { answer: down.status, status: status(lost), emails: mails(since) })
for (let left = 80; left > 0 && (await chief.call('GET', 'orders?size=1').catch(() => ({ status: 0 }))).status !== 200; left--) await pause(3000)
check('SC-383 V8', 'no order either', ordersOf(lost) === 0, { orders: ordersOf(lost) })
// As it was, for the other checks.
await byHand(false)
finish()
