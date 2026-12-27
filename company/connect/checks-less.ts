// Runs what was agreed for clinics that get less than they asked for: OpenLMIS is real, with its demo data, and the mail server keeps every message.
// Needs OpenLMIS freshly started: some of its requests are there only once.
import { writeFileSync } from 'node:fs'
import { User, check, fill, finish, reasonsForGoods, sql } from '../openlmis/api.ts'
import { folder, line, quiet, start, stop, until } from './world.ts'

const MAIL = process.env.MAIL_PAGE ?? 'http://127.0.0.1:8025'
const run = Date.now()
const [clinic, support] = [`n007-${run}@example.com`, `support-${run}@example.com`]
const mails = async (to: string): Promise<string[]> => {
  const { messages } = await (await fetch(`${MAIL}/api/v1/search?${new URLSearchParams({ query: `to:${to}` })}`)).json()
  return Promise.all(messages.map(async (m: { ID: string }) => (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).Text))
}
const count = (to: string, wanted: number) => until(() => mails(to), (list) => list.length >= wanted, 25)

const one = (query: string) => sql(query)[0]![0]!
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)
const [vaccines, post] = [idOf('programs', 'PRG004'), idOf('facilities', 'N007')]
const [nurse, depot, supervisor, many] = [await User.signIn('vnurse1'), await User.signIn('divo1'), await User.signIn('psupervisor'), await User.signIn('administrator')]

/** What an approver does in the form: other quantities and remarks. */
async function decide(user: User, id: string, change: (code: string) => object) {
  const r = await user.must('GET', `requisitions/${id}`)
  for (const l of r.requisitionLineItems) {
    Object.assign(l, change(l.orderable.productCode))
    for (const [name, column] of Object.entries<any>(r.template.columnsMap)) if ((!column.isDisplayed || column.source === 'CALCULATED') && name in l && name !== 'skipped') delete l[name]
    l.orderable = { id: l.orderable.id, meta: l.orderable.meta }
  }
  await user.must('PUT', `requisitions/${id}`, { ...r, availableFullSupplyProducts: [], availableNonFullSupplyProducts: [] })
}
async function ask(own: (code: string) => object = () => ({})) {
  const { id } = await nurse.must('POST', `requisitions/initiate?program=${vaccines}&facility=${post}&emergency=false`)
  await fill(nurse, id, (code) => ({ requestedQuantity: 50, ...own(code) }))
  await nurse.step(`requisitions/${id}/submit`)
  return id as string
}
const orderOf = (request: string) => until(() => sql(`select id from fulfillment.orders where externalid = '${request}'`)[0]?.[0], (id) => id !== undefined)
const goods = (code: string, quantityShipped: number) => {
  const [id, version] = sql(`select id, versionnumber from referencedata.orderables where code = '${code}' order by versionnumber desc limit 1`)[0]!
  return { orderable: { id, versionNumber: Number(version) }, lot: null, quantityShipped }
}
const [BOX, OTHER_BOX, SYRINGE, SMALL_SYRINGE] = ['ACM-SAFETYBOX-1234', 'OTH-SAFETYBOX-1', 'ACM-SYRINGE5ML-1234', 'ACM-SYRINGE05ML-1234']

/** The demo data has one brand of safety boxes. A second one is added the way an administrator does it. */
async function secondBrand() {
  if (sql(`select 1 from referencedata.orderables where code = '${OTHER_BOX}'`).length) return
  const { id: _, meta: __, ...box } = (await many.must('GET', `orderables?code=${BOX}`)).content.find((o: any) => o.productCode === BOX)
  const { id: tradeItem } = await many.must('PUT', 'tradeItems', { manufacturerOfTradeItem: 'Other', classifications: [{ classificationSystem: 'UNSPSC', classificationId: '42142529' }] })
  await many.must('PUT', 'orderables', { ...box, productCode: OTHER_BOX, fullProductName: 'Other Safety Box', identifiers: { tradeItem } })
}
await secondBrand()
/** Enough in the depot for all orders of this check. */
await reasonsForGoods(many)
await depot.must('POST', 'stockEvents', {
  facilityId: idOf('facilities', 'D001'), programId: vaccines, documentNumber: `check-${run}`, signature: 'Check',
  lineItems: [BOX, OTHER_BOX].map((code) => ({ orderableId: goods(code, 0).orderable.id, quantity: 200, occurredDate: new Date().toISOString().slice(0, 10), reasonId: one("select id from stockmanagement.stock_card_line_item_reasons where name = 'Finished goods'") })),
})
const mail = await line(1025)

const begin = (codes: string[], user = 'divo1') => {
  writeFileSync(`${folder}/products.json`, JSON.stringify(codes.map((asked, i) => ({ number: `P${i}`, clinics: { asked, kept: asked } }))))
  start('less', { OPENLMIS_USER: user, CONNECT_SINCE: since, CONNECT_PRODUCTS: `${folder}/products.json`, CLINIC_ADDRESSES: `${folder}/addresses.json`, MAIL_SUPPORT: support, MAIL_URL: `smtp://127.0.0.1:${mail.at}` })
}
writeFileSync(`${folder}/addresses.json`, JSON.stringify({ N007: clinic }))
const since = new Date().toISOString()
begin(['safetybox', 'syringe5ml'])

// The approver lowers a quantity

const full = await ask()
await depot.step(`requisitions/${full}/approve`)
await quiet()
check('SC-502 outcome', 'approved in full', (await mails(clinic)).length === 0, await mails(clinic), true)

const cut = await ask()
await decide(depot, cut, (code) => (code === 'safetybox' ? { approvedQuantity: 30, remarks: 'Few are left' } : code === 'syringe5ml' ? { approvedQuantity: 40 } : code === 'rota1' ? { approvedQuantity: 1 } : {}))
await quiet()
const early = (await mails(clinic)).length
await depot.step(`requisitions/${cut}/approve`)
const [told = ''] = await count(clinic, 1)
await quiet()
check('SC-502 outcome', '30 of 50 boxes, and 40 of 50 syringes', early === 0 && (await mails(clinic)).length === 1 && told.includes('50 asked for, 30 approved. Remark: Few are left') && told.includes('50 asked for, 40 approved.') && told.split('asked for,').length === 3, { early, mails: await mails(clinic) })

// The depot ships

const [fullOrder, cutOrder] = [await orderOf(full), await orderOf(cut)]
await depot.must('POST', 'shipments', { order: { id: fullOrder }, lineItems: [goods(BOX, 50), goods(SYRINGE, 50)] })
await quiet()
check('SC-503 outcome', 'shipped in full', (await mails(clinic)).length === 1, { mails: (await mails(clinic)).length }, true)

const draft = await depot.must('POST', 'shipmentDrafts', { order: { id: cutOrder }, lineItems: [goods(BOX, 20)] })
await quiet()
check('SC-503 V2', 'packed 20 so far', one(`select status from fulfillment.orders where id = '${cutOrder}'`) === 'FULFILLING' && (await mails(clinic)).length === 1, { mails: (await mails(clinic)).length })
await depot.must('DELETE', `shipmentDrafts/${draft.id}`)
await depot.must('POST', 'shipments', { order: { id: cutOrder }, lineItems: [goods(BOX, 20)] })
const both = await count(clinic, 2)
await quiet()
const sent = both.find((t) => t.includes('on their way')) ?? ''
check('SC-503 outcome', '20 of 30 boxes, and no syringes', sent.includes('30 approved, 20 on their way') && sent.includes('40 approved, none on their way') && sent.includes('does not follow') && (await mails(clinic)).length === 2, { sent, mails: (await mails(clinic)).length })

await stop('less')
begin(['safetybox', 'syringe5ml'])
await quiet()
check('SC-503 outcome', 'after a restart', (await mails(clinic)).length === 2 && (await mails(support)).length === 0, { clinic: (await mails(clinic)).length, support: (await mails(support)).length })

// The clinic gives no quantity of its own, and the mail server cannot be reached while a request is approved and an order is shipped

const none = { requestedQuantity: null, requestedQuantityExplanation: null }
const waiting = await ask()
await decide(depot, waiting, (code) => (code === 'safetybox' || code === 'syringe5ml' ? { approvedQuantity: 50 } : {}))
await depot.step(`requisitions/${waiting}/approve`)
const own = await ask((code) => (code === 'syringe5ml' ? none : {}))
const workedOut = one(`select coalesce(l.calculatedorderquantityisa, l.calculatedorderquantity) from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber where l.requisitionid = '${own}' and o.code = 'syringe5ml'`)
await decide(depot, own, (code) => (code === 'syringe5ml' ? { approvedQuantity: 30 } : {}))
const waitingOrder = await orderOf(waiting)
await mail.down()
await depot.step(`requisitions/${own}/approve`)
await depot.must('POST', 'shipments', { order: { id: waitingOrder }, lineItems: [goods(BOX, 10), goods(OTHER_BOX, 20), goods(SYRINGE, 50)] })
await quiet()
const unsent = (await mails(clinic)).length
await mail.up()
const after = await count(clinic, 4)
await quiet()
const once = (await mails(clinic)).length === 4
const lower = after.filter((t) => t.includes(`${workedOut} asked for, 30 approved`)), fewer = after.filter((t) => t.includes('50 approved, 30 on their way'))
check('SC-502 V3', 'no quantity of its own', Number(workedOut) > 30 && lower.length === 1, { workedOut, lower })
check('SC-502 V5', 'the mail server came back', unsent === 2 && once && lower.length === 1, { before: unsent, after: (await mails(clinic)).length })
check('SC-503 V5', 'the mail server came back', unsent === 2 && once && fewer.length === 1, { before: unsent, after: (await mails(clinic)).length })
check('SC-503 V1', '10 of one brand and 20 of another, of 50', fewer.length === 1, { fewer })

// Two brands make up the whole quantity

const ownOrder = await orderOf(own)
await depot.must('POST', 'shipments', { order: { id: ownOrder }, lineItems: [goods(BOX, 20), goods(OTHER_BOX, 30), goods(SYRINGE, 30)] })
await quiet()
check('SC-503 V1', '20 of one brand and 30 of another, of 50', (await mails(clinic)).length === 4, { mails: (await mails(clinic)).length }, true)

// Another size is another product. OpenLMIS has all syringes as one kind, and tells them apart by size

const sizes = await ask()
await depot.step(`requisitions/${sizes}/approve`)
await depot.must('POST', 'shipments', { order: { id: await orderOf(sizes) }, lineItems: [goods(BOX, 50), goods(SMALL_SYRINGE, 50)] })
await quiet()
const small = (await mails(clinic)).filter((t) => t.includes('50 approved, none on their way'))
check('SC-503 outcome', 'syringes of 0.5 ml, and none of 5 ml', small.length === 1, { mails: (await mails(clinic)).length, small })

// The list has no address for this clinic

await stop('less')
writeFileSync(`${folder}/addresses.json`, '{}')
begin(['safetybox', 'syringe5ml'])
const unknown = await ask()
await depot.step(`requisitions/${unknown}/approve`)
const earlier = (await mails(clinic)).length
await depot.must('POST', 'shipments', { order: { id: await orderOf(unknown) }, lineItems: [goods(BOX, 20), goods(SYRINGE, 20)] })
const [toSupport = ''] = await count(support, 1)
await quiet()
check('SC-503 V4', 'no address for this clinic', toSupport.includes('no address for N007') && toSupport.includes('50 approved, 20 on their way') && (await mails(support)).length === 1 && (await mails(clinic)).length === earlier, { toSupport })
await stop('less')

// Two levels approve in this program, and its clinic has no address on the list

const hiv = idOf('programs', 'PRG005')
const [level] = sql(`select id from requisition.requisitions where programid = '${hiv}' and status = 'AUTHORIZED' limit 1`).flat()
if (!level) throw new Error('No request waits for two approvals. Start OpenLMIS freshly.')
await supervisor.step(`requisitions/${level}/approve`)
const [code, asked] = sql(`select o.code, coalesce(l.requestedquantity, l.calculatedorderquantityisa, l.calculatedorderquantity) from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber
  where l.requisitionid = '${level}' and l.packstoship > 1 and not coalesce(l.skipped, false) limit 1`)[0]!
await decide(supervisor, level, (c) => (c === code ? { approvedQuantity: 1 } : {}))
const [moved, ofPartner] = sql(`select o.code, r.id from requisition.requisitions r join requisition.requisition_line_items l on l.requisitionid = r.id join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber where r.extradata::jsonb ->> 'originalRequisition' = '${level}' limit 1`)[0]!
const formerly = (await mails(support)).length
begin([code!, moved!], 'psupervisor')
await quiet()
const between = { state: one(`select status from requisition.requisitions where id = '${level}'`), mails: (await mails(support)).length - formerly }
await supervisor.step(`requisitions/${level}/approve`)
const forSupport = (await count(support, formerly + 1)).filter((t) => t.includes('1 approved')).join('\n')
await quiet()
check('SC-502 V1', 'the first of two approvals', between.state === 'IN_APPROVAL' && between.mails === 0, between)
check('SC-502 V4', 'no address for this clinic', forSupport.includes('no address') && forSupport.includes(`${asked} asked for, 1 approved`), { forSupport })
const kept = sql(`select l.skipped, coalesce(l.approvedquantity::text, 'empty'), l.remarks from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid and o.versionnumber = l.orderableversionnumber where l.requisitionid = '${level}' and o.code = '${moved}'`)[0]
check('SC-502 V2', 'a product moved to a request for a partner', kept?.[0] === 't' && (await mails(support)).length === formerly + 1 && forSupport.split('asked for,').length === 2, { moved, inTheOldRequest: kept, requestForPartner: one(`select status from requisition.requisitions where id = '${ofPartner}'`), mails: (await mails(support)).length - formerly })
await stop('less')

// A depot with a warehouse system of its own

const found = (await many.must('GET', 'requisitions/requisitionsForConvert?size=100')).content.find((r: any) => r.requisition.program.name === 'Essential Meds' && r.requisition.facility.code === 'HF01')
const outside = found.requisition.id
const shipments = async () => (await mails(support)).filter((t) => t.includes('on their way')).length
const before = await shipments()
begin(sql(`select distinct o.code from requisition.requisition_line_items l join referencedata.orderables o on o.id = l.orderableid where l.requisitionid = '${outside}' and l.packstoship > 0`).flat(), 'administrator')
await quiet()
await many.must('POST', 'requisitions/batchReleases', { createOrder: true, requisitionsToRelease: [{ requisitionId: outside, supplyingDepotId: found.supplyingDepots[0].id }] })
const passedOn = await orderOf(outside)
await quiet()
const state = one(`select status from fulfillment.orders where id = '${passedOn}'`)
check('SC-503 V3', 'passed on to a warehouse system', ['IN_ROUTE', 'TRANSFER_FAILED'].includes(state) && (await shipments()) === before, { state, before, after: await shipments() })

await stop('less')
await mail.down()
finish()
