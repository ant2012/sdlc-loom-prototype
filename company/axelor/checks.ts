// Runs what Loom says about making products, on Axelor with its demo data. Can be repeated without a fresh start.
import { ORDER, Session, check, finish, sql } from './api.ts'

const screen = await Session.signIn()
const one = (query: string) => sql(query)[0]?.[0]

const DRAFT = 1, CANCELLED = 2, PLANNED = 3, MAKING = 4, PAUSED = 5, FINISHED = 6

// "Classic server": made from parts that the demo data has in stock.
const recipe = Number(one(`select min(b.id) from production_bill_of_material b join base_product p on p.id = b.product where p.code = 'EQPT-0004' and b.prod_process is not null`))
const [[way, product, unit, company]] = sql(`select prod_process, product, unit, company from production_bill_of_material where id = ${recipe}`).map((row) => row.map(Number))
const reason = { cancelReason: { id: Number(one('select min(id) from base_cancel_reason')) } }
const PART = 'COMP-0008'

const create = async (qty: number, more = {}): Promise<number> => (await screen.save(ORDER, {
  company: { id: company }, billOfMaterial: { id: recipe }, prodProcess: { id: way }, product: { id: product }, unit: { id: unit },
  qty, statusSelect: DRAFT, typeSelect: 1, prioritySelect: 2, ...more,
})).id
const press = (order: number, button: string, more = {}) => screen.press(`action-manuf-order-method-${button}`, { id: order, ...more })
const state = (order: number) => Number(one(`select status_select from production_manuf_order where id = ${order}`))
const mobile = async (order: number, to: number, version = Number(one(`select version from production_manuf_order where id = ${order}`))) => {
  const answer = await screen.mobile(order, version, to)
  return `${answer.body.codeStatus} ${answer.body.messageStatus}`
}
const count = (code: string, column = 'current_qty') => Number(one(`
  select coalesce(sum(l.${column}), 0) from stock_stock_location_line l join base_product p on p.id = l.product
  join stock_stock_location s on s.id = l.stock_location where p.code = '${code}' and s.name = 'Main Warehouse'`))
const stock = () => ({ goods: count('EQPT-0004'), part: count(PART) })
/** What changed in stock while something was done. */
async function change(act: () => Promise<unknown>) {
  const before = stock()
  const said = await act()
  const after = stock()
  return { said, goods: after.goods - before.goods, part: after.part - before.part }
}
const recordInApp = async (order: number, qty: number) => {
  const [[id, version]] = sql(`select l.id, l.version from stock_stock_move_line l join stock_stock_move m on m.id = l.stock_move where m.manuf_order = ${order} and l.product = ${product} order by l.id desc limit 1`)
  const answer = await screen.call('PUT', 'aos/manuf-order/update-product-qty', { stockMoveLineId: Number(id), version: Number(version), prodProductQty: qty })
  return `${answer.body.codeStatus} ${answer.body.messageStatus}`
}
const recorded = (order: number) => sql(`select l.qty::float, l.real_qty::float from stock_stock_move_line l join stock_stock_move m on m.id = l.stock_move where m.manuf_order = ${order} and l.product = ${product} order by l.id`).map(([asked, moved]) => ({ asked: Number(asked), moved: Number(moved) }))
async function making(qty: number) {
  const order = await create(qty)
  await press(order, 'plan')
  await press(order, 'start')
  if (state(order) !== MAKING) throw new Error(`order ${order} did not start`)
  return order
}

/** Sets what is in the main warehouse, as after a count. */
async function correct(id: number, realQty: number) {
  const answer = await screen.call('POST', 'aos/stock-correction', { productId: id, stockLocationId: warehouse, reasonId: 1, status: 2, realQty })
  if (answer.body.codeStatus !== 200 && answer.body.codeStatus !== 201) throw new Error(`stock was not corrected: ${JSON.stringify(answer.body)}`)
}
const warehouse = Number(one(`select id from stock_stock_location where name = 'Main Warehouse'`))
for (const [id] of sql(`select product from production_bill_of_material_line where bill_of_material_parent = ${recipe}`)) await correct(Number(id), 1000)

// Create and plan

const first = await create(4)
const number = one(`select manuf_order_seq from production_manuf_order where id = ${first}`)
check('SC-407 outcome', 'a draft', state(first) === DRAFT && number.startsWith('#') && recorded(first).length === 0, { number })
const expected = count('EQPT-0004', 'future_qty')
const planning = await change(() => press(first, 'plan'))
check('SC-408 outcome', 'planned', state(first) === PLANNED && planning.goods === 0 && planning.part === 0 && count('EQPT-0004', 'future_qty') === expected + 4,
  { ...planning, number: one(`select manuf_order_seq from production_manuf_order where id = ${first}`), expected: count('EQPT-0004', 'future_qty') - expected })
const twice = await press(first, 'plan')
check('SC-408 V1', 'planned again', state(first) === PLANNED && twice.includes('already planned') && recorded(first).length === 1, twice)
const removed = await screen.call('DELETE', `rest/${ORDER}/${first}`)
check('SC-414 V1', 'a planned order', removed.body.status !== 0 && state(first) === PLANNED, String(removed.body.data?.message ?? '').slice(0, 80))

const huge = await create(100_000)
await press(huge, 'plan')
check('SC-408 V5', 'far too few parts', state(huge) === PLANNED, { state: state(huge) })
await press(huge, 'start')
const short = await change(() => press(huge, 'finish'))
check('SC-412 V1', 'far too few parts', state(huge) === MAKING && short.goods === 0 && String(short.said).includes('negative'), short)
const none = await press(huge, 'cancel')
check('SC-413 V1', 'being made, no reason given', state(huge) === MAKING, none)
await press(huge, 'cancel', reason)
check('SC-413 outcome', 'being made', state(huge) === CANCELLED, { state: state(huge) })
await screen.call('DELETE', `rest/${ORDER}/${huge}`)
check('SC-414 outcome', 'a cancelled order', one(`select count(*) from production_manuf_order where id = ${huge}`) === '0', 'gone')

// Start, pause, continue

const early = await create(1)
const wrongStep = await mobile(early, MAKING)
check('SC-409 V2', 'a draft', state(early) === DRAFT, wrongStep)
const oldVersion = await mobile(early, PLANNED, 99)
check('SC-409 V1', 'an old version', state(early) === DRAFT && oldVersion.startsWith('409'), oldVersion)
await mobile(early, PLANNED)
const starting = await change(() => mobile(early, MAKING))
check('SC-409 outcome', 'started', state(early) === MAKING && starting.part === 0, starting)
await mobile(early, PAUSED)
check('SC-409 outcome', 'paused', state(early) === PAUSED, { state: state(early) })
const paused = await mobile(early, FINISHED)
check('SC-412 V2', 'paused', state(early) === PAUSED, paused)
await mobile(early, MAKING)

// Record quantities, and finish

const less = await recordInApp(early, -1)
check('SC-410 V1', 'less than zero', less.startsWith('400'), less)
await recordInApp(early, 3)
const three = await change(() => mobile(early, FINISHED))
check('SC-410 V3', 'three made of one ordered, in the app', three.goods === 3 && three.part === -1, three)
check('SC-410 V4', 'three made of one ordered', state(early) === FINISHED && three.goods === 3, three)
const late = await change(() => recordInApp(early, 100))
check('SC-410 V5', 'changed after the goods are in stock', String(late.said).startsWith('200') && late.goods === 0 && recorded(early)[0].asked === 100 && recorded(early)[0].moved === 3, { ...late, recorded: recorded(early) })

const parts = await making(10)
await press(parts, 'update-real-qty', { qtyToUpdate: 4 })
const four = await change(() => press(parts, 'part-finish'))
check('SC-411 outcome', 'four of ten', state(parts) === MAKING && four.goods === 4 && four.part === -4, { ...four, recorded: recorded(parts) })
check('SC-410 V2', 'a quantity for the whole order', four.part === -4, four)
const rest = await change(() => press(parts, 'finish'))
check('SC-412 V5', 'after four of ten', state(parts) === FINISHED && rest.goods === 6 && rest.part === -6, rest)
check('SC-412 V4', 'steps were still open', one(`select count(*) from production_operation_order where manuf_order = ${parts} and status_select <> 6`) === '0', 'all finished')
const everything = await making(3)
const oops = await change(() => press(everything, 'part-finish'))
check('SC-411 V2', 'no quantity entered', state(everything) === FINISHED && oops.goods === 3, oops)

const normal = await making(5)
const five = await change(() => press(normal, 'finish'))
check('SC-412 outcome', 'five', state(normal) === FINISHED && five.goods === 5 && five.part === -5, five, true)
const race = await making(2)
const both = await change(() => Promise.all([press(race, 'finish'), press(race, 'finish')]))
check('SC-412 V3', 'two at the same moment', both.goods === 2 && both.part === -2, both)
const zero = await making(2)
await recordInApp(zero, 0)
const nothing = await change(() => press(zero, 'finish'))
check('SC-412 V6', 'zero recorded', state(zero) === FINISHED && nothing.goods === 0 && nothing.part === -2, nothing)

const [[config, configVersion]] = sql(`select id, version from production_production_config where company = ${company}`).map((row) => row.map(Number))
const emailing = (on: boolean, version: number) => screen.save('com.axelor.apps.production.db.ProductionConfig', { id: config, version, finishMoAutomaticEmail: on })
const { version: switched } = await emailing(true, configVersion)
const told = await press(await making(1), 'finish')
const quiet = await mobile(await making(1), FINISHED)
await emailing(false, switched ?? configVersion + 1)
check('SC-412 V7', 'no mail account, on the screen', told.includes('email was not sent'), told, true)
check('SC-412 V7', 'no mail account, in the app', quiet.startsWith('200') && !/mail/i.test(quiet), quiet)

// An outdated screen

const again = await change(() => press(normal, 'finish'))
check('SC-412 V8', 'finished, and finished again', state(normal) === FINISHED && again.goods === 0 && again.part === 0, again)
const restarted = await change(() => press(normal, 'start'))
check('SC-409 V5', 'finished, and started', state(normal) === MAKING && restarted.goods === 0, { ...restarted, state: state(normal) })
await press(normal, 'finish')
await press(normal, 'plan')
const replanned = state(normal)
await press(normal, 'start')
const secondTime = await change(() => press(normal, 'finish'))
check('SC-408 V7', 'finished, and planned', replanned === PLANNED && secondTime.goods === 5, { state: replanned, ...secondTime })

// Cancel

const back = await change(() => press(parts, 'cancel', reason))
check('SC-413 V3', 'finished', state(parts) === CANCELLED && back.goods === -10 && back.part === 10, back)
const ghost = await change(() => press(parts, 'finish'))
check('SC-412 V9', 'cancelled, and finished', state(parts) === FINISHED && ghost.goods === 0, { ...ghost, state: state(parts) })
const half = await making(4)
await press(half, 'update-real-qty', { qtyToUpdate: 1 })
await press(half, 'part-finish')
const taken = await change(() => press(half, 'cancel', reason))
check('SC-413 V4', 'one of four finished', state(half) === CANCELLED && taken.goods === -1 && taken.part === 1, taken)
const seq = one(`select manuf_order_seq from production_manuf_order where id = ${half}`)
await press(half, 'plan')
check('SC-408 V6', 'cancelled before', state(half) === PLANNED && one(`select manuf_order_seq from production_manuf_order where id = ${half}`) === seq && recorded(half).at(-1)!.asked === 4, { recorded: recorded(half) })

const sold = await making(6)
await press(sold, 'finish')
const left = count('EQPT-0004')
await correct(product, 2)
const gone = await change(() => press(sold, 'cancel', reason))
await correct(product, left)
check('SC-413 V2', 'only two are left of six', state(sold) === FINISHED && gone.goods === 0 && String(gone.said).includes('negative'), gone)

await screen.call('DELETE', `rest/${ORDER}/${sold}`)
check('SC-414 V2', 'a finished order', one(`select archived from production_manuf_order where id = ${sold}`) === 't', 'archived')
finish()
