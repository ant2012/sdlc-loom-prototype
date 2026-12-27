// Runs what was agreed for cool bags that are running low: Solidus is real, and the mail server keeps every message. Can be repeated.
import { check, finish } from '../axelor/api.ts'
import { buy, call, cancel, staff, stock } from '../solidus/api.ts'
import { quiet, start, stop, until } from './world.ts'

const MAIL = process.env.MAIL_PAGE ?? 'http://127.0.0.1:8025'
const variant = async () => (await call('GET', 'variants?q[sku_eq]=BAG-1')).variants[0]
const { id: item } = (await variant()).stock_items[0]
const enter = (quantity: number) => call('POST', 'stock_locations/1/stock_movements', { stock_movement: { stock_item_id: item, quantity } })
const setStock = async (wanted: number) => { const now = await stock('BAG-1'); if (now !== wanted) await enter(wanted - now) }
/** Asked of the shop itself, and not in the way the connector does. */
const soldInMonth = () => Number(staff(`puts Spree::LineItem.joins(:order, :variant).where(spree_variants: { sku: 'BAG-1' }).where.not(spree_orders: { state: 'canceled' }).where('spree_orders.completed_at > ?', 30.days.ago).sum(:quantity)`).split('\n').at(-1))
const forTenDays = (sold: number) => Math.ceil(sold / 3)

const to = `warehouse-${Date.now()}@example.com`
type Mail = { ID: string; Subject: string }
const mails = async (): Promise<Mail[]> => (await (await fetch(`${MAIL}/api/v1/search?${new URLSearchParams({ query: `to:${to}` })}`)).json()).messages
const count = (wanted: number) => until(mails, (list) => list.length >= wanted, 20)
const begin = (more = {}) => start('stock', { MAIL_TO: to, ...more })

await setStock(200)
for (let sold = soldInMonth(); sold < 12; sold += 6) await buy({ 'BAG-1': 6 })

// Enough are left, and then one fewer

const sold = soldInMonth()
await setStock(forTenDays(sold + 1) + 1)
begin()
await buy({ 'BAG-1': 1 })
await quiet()
check('SC-484 outcome', 'as many left as are sold in ten days', (await mails()).length === 0, { sold: sold + 1, left: await stock('BAG-1'), mails: await mails() }, true)

await stop('stock')
begin({ MAIL_URL: 'smtp://127.0.0.1:9' })
await buy({ 'BAG-1': 1 })
await quiet()
const unsent = (await mails()).length
await stop('stock')
begin()
const [first] = await count(1)
const [left, month] = [await stock('BAG-1'), soldInMonth()]
const order = month + forTenDays(month) - left
const text = first && (await (await fetch(`${MAIL}/api/v1/message/${first.ID}`)).json()).Text
check('SC-484 outcome', 'one fewer, and the mail server did not answer at first', left < forTenDays(month) && unsent === 0 && first?.Subject === `Cool bag: ${left} left, order ${order}`, { month, left, unsent, subject: first?.Subject, text })

// They are ordered, and have not arrived

const small = await buy({ 'BAG-1': 1 })
await quiet()
const again = (await mails()).length
await cancel(small)
await buy({ 'BAG-1': 1 })
await quiet()
const afterCancelled = (await mails()).length
await stop('stock')
begin()
await quiet()
check('SC-484 V1', 'a second sale, a cancelled order, and a restart', again === 1 && afterCancelled === 1 && (await mails()).length === 1, { again, afterCancelled, afterRestart: (await mails()).length })

// The supplier is late, and none are left

await setStock(0)
const empty = await variant()
const refused = await buy({ 'BAG-1': 1 }).then((number) => `sold in ${number}`, (error) => String(error.message))
await quiet()
check('SC-484 V2', 'none left', empty.in_stock === false && refused.includes('InsufficientStock') && (await mails()).length === 1, { in_stock: empty.in_stock, refused: refused.slice(0, 110), mails: (await mails()).length })
await enter(order)
const full = await variant()
const number = await buy({ 'BAG-1': 1 })
await quiet()
check('SC-484 V2', 'new ones arrived', full.in_stock === true && number !== '' && (await mails()).length === 1, { in_stock: full.in_stock, order: number, mails: (await mails()).length })

await setStock(forTenDays(soldInMonth()))
await buy({ 'BAG-1': 1 })
check('SC-484 V1', 'running low again after they arrived', (await count(2)).length === 2, { left: await stock('BAG-1'), subjects: (await mails()).map((m) => m.Subject) })

await stop('stock')
await setStock(50)
finish()
