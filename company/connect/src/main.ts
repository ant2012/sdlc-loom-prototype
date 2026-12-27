// Runs one connector:   npm run connect -- shop | clinics | production | stock | less
// What was set aside:   npm run connect -- shop aside
// Try it again:         npm run connect -- shop retry [key]
import { mkdirSync, readFileSync } from 'node:fs'
import { createTransport } from 'nodemailer'
import { OpenLmis, clinicConnector } from './clinics.ts'
import { log, run, type Connector } from './connector.ts'
import { makeTopics, open } from './kafka.ts'
import { clinicMessages, type SendTo } from './less.ts'
import { Memory } from './memory.ts'
import { Axelor, productionConnector } from './production.ts'
import { readProducts } from './products.ts'
import { Solidus, shopConnector } from './shop.ts'
import { stockWatch } from './stock.ts'
import { NoAnswer } from './trouble.ts'

const env = (name: string, otherwise?: string): string => {
  const value = process.env[name] ?? otherwise
  if (value === undefined) throw new Error(`Set ${name}.`)
  return value
}

/** Everything before this day stays as it is. */
const since = () => {
  const day = env('CONNECT_SINCE')
  if (!/^\d{4}-\d\d-\d\d/.test(day) || Number.isNaN(Date.parse(day))) throw new Error('CONNECT_SINCE has to be a day, such as 2026-12-01.')
  return new Date(day)
}
const products = () => readProducts(env('CONNECT_PRODUCTS', `${import.meta.dirname}/../products.json`))

/** By default, to the mail server for trying things out. It keeps every message, and sends none on. */
const mail = (sender: string): SendTo => {
  const server = createTransport(env('MAIL_URL', 'smtp://127.0.0.1:1025'))
  const from = env('MAIL_FROM', sender)
  return async (to, subject, text) => {
    try {
      await server.sendMail({ from, to, subject, text })
    } catch (error) {
      throw new NoAnswer(`The mail server did not take the message: ${(error as Error).message}`)
    }
  }
}
async function* nothing() {}

const shop = () => new Solidus(env('SHOP_URL', 'http://127.0.0.1:8090'), env('SHOP_KEY', 'connector'))

// The accounts are those of the demo data.
const openLmis = () => new OpenLmis(env('OPENLMIS_URL', 'http://127.0.0.1:8088'), {
  user: env('OPENLMIS_USER', 'divo1'), password: env('OPENLMIS_PASSWORD', 'password'), depot: env('OPENLMIS_DEPOT', 'D001'),
  added: env('OPENLMIS_REASON_ADDED', 'Finished goods'), removed: env('OPENLMIS_REASON_REMOVED', 'Finished goods taken back'),
})
/** Clinic Support keeps this list. It is read each time, so an address that is added counts at once. */
const addresses = (): Record<string, string> => JSON.parse(readFileSync(env('CLINIC_ADDRESSES', `${import.meta.dirname}/../addresses.json`), 'utf8'))

const connectors: Record<string, (memory: Memory) => Connector> = {
  shop: (memory) => shopConnector(shop(), memory, products(), since()),
  production: (memory) => productionConnector(new Axelor(env('AXELOR_URL', 'http://127.0.0.1:8089'), env('AXELOR_USER', 'admin'), env('AXELOR_PASSWORD', 'admin'), env('AXELOR_CANCEL_REASON', 'Sale order modified')), memory),
  clinics: (memory) => clinicConnector(openLmis(), memory, products(), since()),
  less: (memory) => clinicMessages(openLmis(), memory, products().flatMap((p) => p.clinics?.asked ?? []), since(),
    (code) => addresses()[code], env('MAIL_SUPPORT', 'clinic-support@example.com'), mail('supply@example.com')),
  stock: (memory) => {
    const send = mail('shop@example.com')
    return stockWatch(shop(), memory, JSON.parse(readFileSync(env('CONNECT_BOUGHT', `${import.meta.dirname}/../bought.json`), 'utf8')), (subject, text) => send(env('MAIL_TO', 'warehouse@example.com'), subject, text))
  },
}

const [name = '', command, key] = process.argv.slice(2)
const make = connectors[name]
if (!make) {
  console.error(`Which connector? ${Object.keys(connectors).join(', ')}`)
  process.exit(2)
}
const folder = env('CONNECT_DATA', `${import.meta.dirname}/../.data`)
mkdirSync(folder, { recursive: true })
const memory = new Memory(`${folder}/${name}.sqlite`)

if (command === 'aside') {
  const list = memory.asides()
  for (const { topic, key, reason, since, message } of list) console.log(`${key}  (${topic}, since ${since})\n  ${reason}\n  ${JSON.stringify(message)}`)
  if (!list.length) console.log('Nothing is set aside.')
} else if (command === 'retry') {
  console.log(`${memory.tryAgain(key)} will be tried again by the running connector.`)
} else {
  const connector = make(memory)
  const stop = new AbortController()
  // One that listens to nobody works without Kafka.
  if (connector.listens.length) await makeTopics()
  const kafka = connector.listens.length ? await open(env('CONNECT_GROUP', `connect-${name}`), connector.listens) : { publish: async () => {}, incoming: nothing, close: async () => {} }
  let closing: Promise<void> | undefined
  const end = () => {
    stop.abort()
    closing ??= kafka.close()
  }
  process.on('SIGINT', end).on('SIGTERM', end)
  log(name, 'runs')
  await run(connector, memory, kafka.publish, kafka.incoming(), stop.signal, Number(env('CONNECT_EVERY_MS', connector.listens.length ? '3000' : '60000')))
  await closing
  memory.close()
}
