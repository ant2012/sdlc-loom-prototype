// Runs what Loom marks as wrong in the supply of clinics, on OpenLMIS with its demo data.
// Every check changes the data, so they run once, on a fresh start: ./start.sh stop && ./start.sh
import { execFileSync } from 'node:child_process'
import { User, check, container, emails, files, finish, now, pause, sql, stock } from './api.ts'

const one = (query: string) => sql(query)[0]?.[0]
const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)
const program = { essential: idOf('programs', 'PRG002'), vaccines: idOf('programs', 'PRG004'), hiv: idOf('programs', 'PRG005') }
const why = (answer: { status: number; body: any }) =>
  answer.status < 300 ? `${answer.status} ${answer.body?.status ?? ''}`.trim() : `${answer.status} ${answer.body?.messageKey ?? JSON.stringify(answer.body)?.slice(0, 160)}`

const admin = await User.signIn('admin')
const many = await User.signIn('administrator')

async function until(what: string, ready: () => Promise<boolean> | boolean, seconds = 240) {
  for (let left = seconds; left > 0; left -= 3) {
    if (await Promise.resolve(ready()).catch(() => false)) return
    await pause(3000)
  }
  throw new Error(`${what} did not happen in ${seconds} seconds`)
}

// Approved requests become orders

const order = (request: string) => {
  const [row] = sql(`select id, status, ordercode from fulfillment.orders where externalid = '${request}'`)
  if (!row) return undefined
  const [id, status, code] = row
  const numbers = (query: string) => sql(query).map(([n]) => Number(n)).sort((a, b) => a - b)
  return {
    id, status, code,
    ordered: numbers(`select orderedquantity from fulfillment.order_line_items where orderid = '${id}'`),
    shipped: numbers(`select l.quantityshipped from fulfillment.shipments s join fulfillment.shipment_line_items l on l.shipmentid = s.id where s.orderid = '${id}'`),
    delivery: one(`select p.id from fulfillment.shipments s join fulfillment.proofs_of_delivery p on p.shipmentid = s.id where s.orderid = '${id}'`),
  }
}
const requestStatus = (id: string) => one(`select status from requisition.requisitions where id = '${id}'`)

async function makeOrder(user: User, name: string, clinic: string) {
  const list = (await user.must('GET', 'requisitions/requisitionsForConvert?size=100')).content
  const found = list.find((r: any) => r.requisition.program.name === name && r.requisition.facility.code === clinic)
  if (!found) throw new Error(`no approved request of ${clinic} for ${name}`)
  const id = found.requisition.id
  const since = now()
  const answer = await user.call('POST', 'requisitions/batchReleases', {
    createOrder: true, requisitionsToRelease: [{ requisitionId: id, supplyingDepotId: found.supplyingDepots[0].id }],
  })
  await pause(4000)
  return { answer: answer.status, request: requestStatus(id), order: order(id), emails: emails(since) }
}

async function sendFilesTo(depot: string, type: 'ORDER' | 'SHIPMENT', where: object) {
  const facility = idOf('facilities', depot)
  for (const [id] of sql(`select id from fulfillment.transfer_properties where facilityid = '${facility}' and transfertype = '${type}'`)) {
    await admin.must('DELETE', `transferProperties/${id}`)
  }
  await admin.must('POST', 'transferProperties', { facility: { id: facility }, transferType: type, ...where })
}
const server = (directory: string) => ({
  type: 'ftp', protocol: 'FTP', serverHost: 'ftp', serverPort: 21, username: 'admin', password: 'p@ssw0rd', passiveMode: true,
  remoteDirectory: directory, localDirectory: `/var/lib/openlmis/fulfillment${directory}`,
})

execFileSync('docker', ['stop', container('fulfillment')])
try {
  const saw = await makeOrder(many, 'Essential Meds', 'HF01')
  check('SC-383 V8', 'the part for orders is down',
    saw.request === 'APPROVED' && !saw.order && saw.emails.includes('administrator: Requisition converted to order'), saw)
} finally {
  execFileSync('docker', ['start', container('fulfillment')])
}
await until('The part for orders comes back', async () => (await many.call('GET', 'orders?size=1')).status === 200)

const essential = await makeOrder(many, 'Essential Meds', 'HF01')
check('SC-385 V5', 'the file server does not answer', essential.order?.status === 'IN_ROUTE', essential)
check('SC-385 V7', 'the depot has a system of its own',
  essential.order!.ordered.join() === essential.order!.shipped.join() && !!essential.order!.delivery, essential.order)

const hiv = await makeOrder(many, 'ARV', 'HC04')
check('SC-385 V2', 'nobody set up where files go',
  hiv.order?.status === 'TRANSFER_FAILED' && !hiv.emails.some((line) => line.startsWith('wclerk')), hiv)

execFileSync('docker', ['exec', container('fulfillment'), 'mkdir', '-p', '/tmp/orders'])
await sendFilesTo('WH01', 'ORDER', { type: 'local', path: '/tmp/orders' })
const family = await makeOrder(many, 'Family Planning', 'HF01')
const written = execFileSync('docker', ['exec', container('fulfillment'), 'ls', '/tmp/orders'], { encoding: 'utf8' })
check('SC-385 V3', 'files go to a folder', family.order?.status === 'READY_TO_PACK' && written === '', { status: family.order?.status, written })

// The file server is up from here on.
execFileSync('docker', ['compose', '-p', container('x').replace(/-x-1$/, ''), 'up', '-d', '--no-deps', 'ftp'], {
  cwd: `${import.meta.dirname}/.distro`,
  env: {
    ...process.env, LOOM_OPENLMIS: import.meta.dirname, OL_DHIS2_INTEGRATION: 'none',
    LOOM_NATIVE: process.arch === 'arm64' ? 'linux/arm64' : 'linux/amd64', COMPOSE_FILE: `docker-compose.yml:${import.meta.dirname}/small.yml`,
  },
  stdio: 'ignore',
})
await pause(4000)
files('cd /home/admin',
  ...['orders/files/csv/WH03', 'orders/files/csv/WH02', ...['incoming', 'archive', 'error'].flatMap((d) => [`shipments/files/csv/WH02/${d}`, `shipments/files/csv/D001/${d}`])].map((d) => `mkdir -p ${d}`),
  'chown -R admin .')
await sendFilesTo('WH03', 'ORDER', server('/orders/files/csv/WH03'))
// No role of the demo data may send orders again.
const clerk = (await admin.must('GET', 'roles')).find((role: any) => role.name === 'Warehouse Clerk')
clerk.rights.push((await admin.must('GET', 'rights/search?name=ORDERS_TRANSFER'))[0])
await admin.must('PUT', `roles/${clerk.id}`, clerk)
await pause(3000)
const again = await (await User.signIn('wclerk1')).call('GET', `orders/${hiv.order!.id}/retry`)
await pause(8000)
const sent = files('find /home/admin/orders -type f')
check('SC-385 V6', 'sent again, and the file server works',
  again.body.result === true && one(`select status from fulfillment.orders where id = '${hiv.order!.id}'`) === 'IN_ROUTE' && sent === '',
  { answer: again.body, status: one(`select status from fulfillment.orders where id = '${hiv.order!.id}'`), files: sent })

// Clinics confirm what arrived

/** Records on the stock cards of a clinic since a moment: how many for each product. */
const movements = (clinic: string, since: string) => Object.fromEntries(sql(`
  select o.code, count(*) from stockmanagement.stock_card_line_items l
  join stockmanagement.stock_cards c on c.id = l.stockcardid
  join referencedata.facilities f on f.id = c.facilityid
  join (select distinct id, code from referencedata.orderables) o on o.id = c.orderableid
  where f.code = '${clinic}' and l.processeddate > '${since}' group by 1 order by 1`).map(([code, n]) => [code, Number(n)]))

async function confirm(delivery: string, clinic: string, people: number) {
  const proof = await many.must('GET', `proofsOfDelivery/${delivery}`)
  const shipment = await many.must('GET', `shipments/${proof.shipment.id}`)
  for (const line of proof.lineItems) {
    line.quantityAccepted = shipment.lineItems.find((s: any) => s.orderable.id === line.orderable.id).quantityShipped
    line.quantityRejected = 0
    if (one(`select 1 from referencedata.orderables where id = '${line.orderable.id}' and extradata->>'useVVM' = 'true'`)) line.vvmStatus = 'STAGE_1'
  }
  Object.assign(proof, { status: 'CONFIRMED', receivedBy: 'Receiver', deliveredBy: 'Driver', receivedDate: today })
  const since = now()
  const before = stock(clinic)
  const answers = await Promise.all(Array.from({ length: people }, () => many.call('PUT', `proofsOfDelivery/${delivery}`, proof)))
  await pause(2000)
  return { answers: answers.map(why), before, after: stock(clinic), records: movements(clinic, since) }
}
const today = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10)
const all = (values: Record<string, number>, test: (n: number, code: string) => boolean) =>
  Object.keys(values).length > 0 && Object.entries(values).every(([code, n]) => test(n, code))

// This clinic has stock records of these products already. The depot has to be set up as a source.
await admin.must('POST', 'validSources', {
  programId: program.hiv, facilityTypeId: idOf('facility_types', 'health_center'), node: { referenceId: idOf('facilities', 'WH03'), refDataFacility: true },
})
const both = await confirm(hiv.order!.delivery!, 'HC04', 2)
check('SC-388 V11', 'two at the same moment', all(both.records, (n) => n === 2), both)
const repeat = await many.call('PUT', `proofsOfDelivery/${hiv.order!.delivery}`, await many.must('GET', `proofsOfDelivery/${hiv.order!.delivery}`))
check('SC-388 V2', 'confirmed already', repeat.status === 400, why(repeat), true)

// As if the answer of the stock part had got lost: the stock is raised, and the delivery still open.
sql(`update fulfillment.proofs_of_delivery set status = 'INITIATED' where id = '${hiv.order!.delivery}'`)
const later = await confirm(hiv.order!.delivery!, 'HC04', 1)
check('SC-388 V10', 'confirmed again after a lost answer',
  all(later.after, (n, code) => n > later.before[code]) && all(later.records, (n) => n === 1), later)

const single = await confirm(essential.order!.delivery!, 'HF01', 1)
check('SC-388 outcome', 'one person', all(single.records, (n) => n === 1), single, true)

// A depot that ships inside OpenLMIS

const depot = await User.signIn('divo1')
const vaccine = 'IVX-BCG-20-1234'
const line = (code: string, quantityShipped: number) => {
  const [[id, version, lot]] = sql(`
    select o.id, o.versionnumber, c.lotid from referencedata.orderables o
    join stockmanagement.stock_cards c on c.orderableid = o.id join referencedata.facilities f on f.id = c.facilityid
    where f.code = 'D001' and o.code = '${code}' order by o.versionnumber desc,
      (select stockonhand from stockmanagement.calculated_stocks_on_hand s where s.stockcardid = c.id order by occurreddate desc limit 1) desc limit 1`)
  return { orderable: { id, versionNumber: Number(version) }, lot: lot ? { id: lot } : null, quantityShipped }
}
async function ship(orderId: string, lineItems: unknown[]) {
  const before = stock('D001')
  const answer = await depot.call('POST', 'shipments', { order: { id: orderId }, lineItems })
  const after = stock('D001')
  return {
    answer: why(answer), order: one(`select status from fulfillment.orders where id = '${orderId}'`),
    stock: Object.fromEntries(Object.keys(after).filter((code) => after[code] !== before[code]).map((code) => [code, after[code] - before[code]])),
  }
}
const vaccines = (await makeOrder(depot, 'EPI', 'N003')).order!
const nothing = await ship(vaccines.id, [line(vaccine, 0)])
check('SC-386 V5', 'zero of everything', nothing.order === 'ORDERED', nothing)
const tooMuch = await ship(vaccines.id, [line(vaccine, 100_000)])
check('SC-386 V8', 'more than in stock', tooMuch.order === 'ORDERED' && Object.keys(tooMuch.stock).length === 0, tooMuch, true)
const wrong = await ship(vaccines.id, [line('MRK-MEASLES-10-1234', 1)])
check('SC-386 V7', 'a vaccine that nobody ordered', wrong.order === 'SHIPPED', wrong)

const second = (await makeOrder(depot, 'EPI', 'N008')).order!
const ordered = sql(`select o.code, l.orderedquantity from fulfillment.order_line_items l join (select distinct id, code from referencedata.orderables) o on o.id = l.orderableid where l.orderid = '${second.id}' and o.code = 'rota1'`)
const more = await ship(second.id, [line('MRK-ROTA-1-1234', Number(ordered[0][1]) + 7)])
check('SC-386 V7', 'more than ordered', more.order === 'SHIPPED', { ordered, ...more })
// As if the answer of the stock part had got lost: the stock is reduced, and nothing else saved.
sql(`
  delete from fulfillment.proof_of_delivery_line_items where proofofdeliveryid in (select p.id from fulfillment.proofs_of_delivery p join fulfillment.shipments s on s.id = p.shipmentid where s.orderid = '${second.id}');
  delete from fulfillment.proofs_of_delivery where shipmentid in (select id from fulfillment.shipments where orderid = '${second.id}');
  delete from fulfillment.shipment_line_items where shipmentid in (select id from fulfillment.shipments where orderid = '${second.id}');
  delete from fulfillment.shipments where orderid = '${second.id}';
  update fulfillment.orders set status = 'ORDERED' where id = '${second.id}'`)
const twice = await ship(second.id, [line('MRK-ROTA-1-1234', Number(ordered[0][1]) + 7)])
check('SC-386 V10', 'shipped again after a lost answer', twice.order === 'SHIPPED' && twice.stock['MRK-ROTA-1-1234'] === more.stock['MRK-ROTA-1-1234'], { first: more.stock, ...twice })

// Files from the warehouse system. In the demo data, the column for the product has a name that OpenLMIS does not take.
sql(`update fulfillment.file_columns c set keypath = 'productCode', nested = 'lineItem' from fulfillment.file_templates t where t.id = c.filetemplateid and t.templatetype = 'SHIPMENT' and c.position = 2`)
await sendFilesTo('D001', 'SHIPMENT', server('/shipments/files/csv/D001'))
const outside = (await makeOrder(depot, 'EPI', 'N007')).order!
const report = (place: string, code: string, clinic: string, lines: string[]) => {
  const at = `/home/admin/shipments/files/csv/${place}/incoming/S${code}.csv`
  files(`printf '%s\\n' 'Order,Facility,Product,Shipped' ${lines.map((l) => `'${code},${clinic},${l}'`).join(' ')} > ${at}.part`, `chown admin ${at}.part`, `mv ${at}.part ${at}`)
}
const onFile = (orderId: string) => sql(`select o.code, l.quantityshipped from fulfillment.shipments s join fulfillment.shipment_line_items l on l.shipmentid = s.id join (select distinct id, code from referencedata.orderables) o on o.id = l.orderableid where s.orderid = '${orderId}' order by 1`)
const depotBefore = stock('D001')
const madeWithOrder = onFile(essential.order!.id)
report('WH02', essential.order!.code, 'HF01', ['C1,10', 'C4,0', 'C5,0'])
report('D001', outside.code, 'N007', [`${vaccine},3`])
await until('The files are read', () => files('ls /home/admin/shipments/files/csv/D001/archive') !== '' && files('ls /home/admin/shipments/files/csv/WH02/error') !== '', 60)
const reason = files('cat $(ls /home/admin/shipments/files/csv/WH02/error/*.csv.log | head -n 1) | head -n 1').trim()
check('SC-387 V2', 'the order went to that system as a file',
  JSON.stringify(onFile(essential.order!.id)) === JSON.stringify(madeWithOrder), { reason, shipment: onFile(essential.order!.id) })
check('SC-387 outcome', 'the order has no shipment yet', JSON.stringify(onFile(outside.id)) === JSON.stringify([[vaccine, '3']]), onFile(outside.id), true)
check('SC-387 V5', 'after the file', one(`select status from fulfillment.orders where id = '${outside.id}'`) === 'ORDERED' && JSON.stringify(stock('D001')) === JSON.stringify(depotBefore),
  { order: one(`select status from fulfillment.orders where id = '${outside.id}'`), stock: 'the same' })

// Clinics make requests

async function fill(user: User, id: string, figures: object) {
  const request = await user.must('GET', `requisitions/${id}`)
  for (const item of request.requisitionLineItems) {
    Object.assign(item, { requestedQuantity: 20, requestedQuantityExplanation: 'check', totalStockoutDays: 0 }, figures)
    // Columns that this form does not show have to stay empty.
    for (const [name, column] of Object.entries<any>(request.template.columnsMap)) if (!column.isDisplayed && name in item && name !== 'skipped') delete item[name]
    item.orderable = { id: item.orderable.id, meta: item.orderable.meta }
  }
  // Long lists that are not needed: the gateway takes 1 MB.
  Object.assign(request, { availableFullSupplyProducts: [], availableNonFullSupplyProducts: [], datePhysicalStockCountCompleted: request.processingPeriod.endDate })
  await user.must('PUT', `requisitions/${id}`, request)
}
const byHand = { beginningBalance: 100, totalReceivedQuantity: 0, totalConsumedQuantity: 40, totalLossesAndAdjustments: 0, stockAdjustments: [], stockOnHand: 60 }

const clerkOfClinic = await User.signIn('srmanager2')
const headOfClinic = await User.signIn('smanager2')
const clinic = idOf('facilities', 'HC01')
const requests = () => sql(`select p.name, r.status from requisition.requisitions r join referencedata.processing_periods p on p.id = r.processingperiodid where r.facilityid = '${clinic}' and r.programid = '${program.essential}' order by p.startdate, r.createddate`).map((r) => r.join(' '))
const start = (period?: string) => clerkOfClinic.call('POST', `requisitions/initiate?program=${program.essential}&facility=${clinic}&emergency=false${period ? `&suggestedPeriod=${period}` : ''}`)
const periods = (more: string) => clerkOfClinic.call('GET', `requisitions/periodsForInitiate?programId=${program.essential}&facilityId=${clinic}&emergency=false${more}`)

const thirdPeriod = one(`select p.id from referencedata.processing_periods p join referencedata.processing_schedules s on s.id = p.processingscheduleid where s.name = 'Quarterly' and p.name = '2017Q3'`)
await start(thirdPeriod)
check('SC-374 V6', 'the third period named first', requests().join() === '2017Q3 INITIATED', requests())

const joined = (day: string) => sql(`update referencedata.supported_programs set startdate = ${day} where facilityid = '${clinic}' and programid = '${program.essential}'`)
joined(`'2018-01-01'`)
await periods('')
check('SC-381 V6', 'all periods listed', requests().length === 1, requests(), true)
await periods('&unfinished=true')
check('SC-381 V6', 'unfinished periods listed', requests().length === 0, requests())
joined('null')

const first = await start()
await fill(clerkOfClinic, first.body.id, byHand)
await clerkOfClinic.must('POST', `requisitions/${first.body.id}/submit`)
const groups = sql(`select m.requisitiongroupid from referencedata.requisition_group_members m join referencedata.requisition_group_program_schedules s on s.requisitiongroupid = m.requisitiongroupid where m.facilityid = '${clinic}' and s.programid = '${program.essential}'`).flat()
for (const group of groups) sql(`delete from referencedata.requisition_group_members where facilityid = '${clinic}' and requisitiongroupid = '${group}'`)
const nobody = await headOfClinic.call('POST', `requisitions/${first.body.id}/authorize`)
check('SC-377 V6', 'nobody approves for this clinic', nobody.status === 500 && requests().join() === '2017Q1 SUBMITTED', { answer: why(nobody), message: nobody.body?.message, requests: requests() })
for (const group of groups) sql(`insert into referencedata.requisition_group_members (requisitiongroupid, facilityid) values ('${group}', '${clinic}')`)
const somebody = await headOfClinic.call('POST', `requisitions/${first.body.id}/authorize`)
check('SC-377 V6', 'somebody does', requests().join() === '2017Q1 AUTHORIZED', { answer: why(somebody), requests: requests() }, true)
await start(first.body.processingPeriod.id)
check('SC-374 V6', 'a period whose request waits for approval', requests().join() === '2017Q1 AUTHORIZED,2017Q1 INITIATED', requests())

// Approved requests and the stock record of the clinic. The form for vaccines takes its figures from there.

const nurse = await User.signIn('vnurse1')
const post = idOf('facilities', 'N007')
const bookings = () => sql(`
  select e.id, o.code, l.quantity from stockmanagement.stock_events e join stockmanagement.stock_event_line_items l on l.stockeventid = e.id
  join (select distinct id, code from referencedata.orderables) o on o.id = l.orderableid
  where e.facilityid = '${post}' and l.reasonid is null and l.sourceid is null and l.destinationid is null and e.processeddate > '${began}'`)
const began = now()
for (const together of [false, true]) {
  const { id } = await nurse.must('POST', `requisitions/initiate?program=${program.vaccines}&facility=${post}&emergency=false`)
  await fill(nurse, id, {})
  await nurse.must('POST', `requisitions/${id}/submit`)
  const answer = await depot.call('POST', together ? `requisitions?approveAll&id=${id}` : `requisitions/${id}/approve`)
  await pause(2000)
  const seen = { answer: why(answer), request: requestStatus(id), counts: new Set(bookings().map(([event]) => event)).size, figures: bookings().map(([, code, quantity]) => `${code} ${quantity}`) }
  if (!together) {
    check('SC-389 V1', 'approved alone', seen.counts === 0 && answer.status === 200, seen, true)
    continue
  }
  check('SC-389 V2', 'approved with the button for several', seen.counts === 1, { ...seen, stock: stock('N007') })
  const repeated = await depot.call('POST', `requisitions?approveAll&id=${id}`)
  await pause(2000)
  const counts = new Set(bookings().map(([event]) => event)).size
  check('SC-389 V3', 'the same one again', repeated.status === 400 && counts === 2, { answer: repeated.body?.requisitionErrors?.[0]?.errorMessage?.messageKey, counts })
}
finish()
