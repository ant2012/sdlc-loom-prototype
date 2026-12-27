// Do things that worked before the connection still work the same beside it?
// Runs the same checks twice, with the connectors stopped and running, and compares what they saw.
//   node connect/checks-beside.ts making | shopping | supplying
import { spawn } from 'node:child_process'
import { fresh, quiet, read, send, start, stopAll, until } from './world.ts'

type Case = { statement: string; case: string; holds: boolean; saw: unknown }
const SCENARIOS = ['SC-93', 'SC-378', 'SC-383', 'SC-389', 'SC-408', 'SC-410', 'SC-411', 'SC-412']

const since = fresh()
const { topics } = await import('./src/messages.ts')
const what = process.argv[2] ?? ''
const mark = `shop/BESIDE-${Date.now()}`
const plans: Record<string, { script: string; env?: Record<string, string>; connectors: string[]; worked: () => Promise<{ worked: boolean; saw: unknown }>; before?: () => Promise<void>; during?: () => Promise<void> }> = {
  // The orders carry the mark of an online order, so the connection reports their goods, and the shop books them.
  making: {
    script: 'axelor/checks.ts', env: { CHECK_MARK: mark }, connectors: ['shop', 'production'],
    async worked() {
      const told = await until(() => read(topics.goods), (all) => all.length > 0)
      return { worked: told.length > 0, saw: { 'messages about finished goods': told.length } }
    },
  },
  shopping: {
    script: 'solidus/checks.ts', connectors: ['shop', 'production'],
    async worked() {
      const { sql } = await import('../axelor/api.ts')
      const told = await until(async () => (await read(topics.shop)).map((m) => m.key), (all) => all.length > 0)
      const planned = await until(() => Number(sql(`select count(distinct split_part(import_id, '/', 2)) from production_manuf_order where split_part(import_id, '/', 2) in ('${told.join("','")}')`)[0]![0]), (n) => n > 0)
      return { worked: planned > 0, saw: { 'online orders told': new Set(told).size, 'planned in Axelor': planned } }
    },
  },
  supplying: {
    script: 'openlmis/checks-requests.ts', connectors: ['clinics'],
    async before() {
      const { User, reasonsForGoods } = await import('../openlmis/api.ts')
      await reasonsForGoods(await User.signIn('admin'))
    },
    async worked() {
      const { sql } = await import('../openlmis/api.ts')
      const told = await until(() => read(topics.clinics), (all) => all.length > 0)
      const booked = await until(() => Number(sql(`select count(*) from stockmanagement.stock_card_line_items where documentnumber like 'BESIDE/%' and processeddate > '${since.CONNECT_SINCE}'`)[0]![0]), (n) => n > 0)
      return { worked: told.length > 0 && booked > 0, saw: { 'requests told': new Set(told.map((m) => m.key)).size, 'goods booked for the depot': booked } }
    },
    // Axelor does not run here. Its messages are written instead: goods for a request, every few seconds.
    async during() {
      const [first] = await until(() => read(topics.clinics), (all) => all.length > 0, 600)
      for (let n = 1; n <= 5 && first; n++) {
        await send(topics.goods, `beside-${n}`, { id: `beside-${n}-${Date.now()}`, for: { from: 'clinics', number: first.key }, product: 'EQPT-0004', quantity: 5, made_in: 'BESIDE', at: new Date().toISOString() })
        await quiet(3000)
      }
    },
  },
}
const plan = plans[what]
if (!plan) {
  console.error(`What to check? ${Object.keys(plans).join(', ')}`)
  process.exit(2)
}

async function round(name: string): Promise<Case[]> {
  const began = Date.now()
  const child = spawn(process.execPath, [`${import.meta.dirname}/../${plan!.script}`], { env: { ...process.env, ...plan!.env, ...(plan!.env?.CHECK_MARK && { CHECK_MARK: `${mark}-${name}` }) }, stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  child.stdout.on('data', (text) => (out += text))
  const code = await new Promise((done) => child.once('close', done))
  if (!/^(Every case|\d+ cases)/m.test(out)) throw new Error(`The checks broke off ${name} (${code}):\n${out.slice(-2000)}`)
  console.log(`${name}: ${Math.round((Date.now() - began) / 1000)} s`)
  return out.split('\n').filter((line) => line.startsWith('CHECK ')).map((line) => JSON.parse(line.slice(6))).filter((c: Case) => SCENARIOS.includes(c.statement.split(' ')[0]!))
}
/** Numbers of orders, dates, and ids are new each time. */
const lasting = (saw: unknown) => JSON.stringify(saw)
  .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id').replace(/(\bMO|\bR|#)\d+/g, 'number').replace(/\d{4}-\d\d-\d\d[T ][\d:.]+(Z|\+00)?/g, 'time')

await plan.before?.()
const without = await round('without')
for (const name of plan.connectors) start(name, { ...since, CONNECT_GROUP: `beside-${Date.now()}-${name}` })
await quiet(3000)
const during = plan.during?.()
const beside = await round('with')
await during
const { worked, saw } = await plan.worked()
await stopAll()

let wrong = 0
const report = (line: { statement?: string; case: string; same: boolean; saw?: unknown; without?: Case; with?: Case }) => {
  if (!line.same) wrong++
  console.log(`BESIDE ${JSON.stringify(line)}`)
}
report({ case: 'the connection worked meanwhile', same: worked, saw })
for (const a of without) {
  const b = beside.find((c) => c.statement === a.statement && c.case === a.case)
  const same = b !== undefined && a.holds && b.holds && lasting(a.saw) === lasting(b.saw)
  report({ statement: a.statement, case: a.case, same, ...(same ? { saw: b.saw } : { without: a, with: b }) })
}
for (const b of beside) if (!without.some((a) => a.statement === b.statement && a.case === b.case)) report({ statement: b.statement, case: b.case, same: false })
console.log(wrong === 0 ? `All ${without.length} cases are the same beside the connection.` : `${wrong} differ.`)
process.exitCode = wrong === 0 ? 0 : 1
