// Small helpers to use the shop as customers and staff do.
import { execFileSync } from 'node:child_process'

export const BASE = process.env.SHOP_URL ?? 'http://127.0.0.1:8090'

export async function call(method: string, path: string, body?: unknown): Promise<any> {
  const response = await fetch(`${BASE}/api/${path}`, {
    method, headers: { authorization: 'Bearer connector', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 400)}`)
  return text === '' ? null : JSON.parse(text)
}

const variant = async (sku: string) => (await call('GET', `variants?q[sku_eq]=${sku}`)).variants[0]
export const stock = async (sku: string): Promise<number> => (await variant(sku)).stock_items[0].count_on_hand

/** Goes through the checkout up to the step where the payment is chosen. */
export async function checkout(pieces: Record<string, number>): Promise<{ number: string; invoice: number }> {
  const line_items = await Promise.all(Object.entries(pieces).map(async ([sku, quantity]) => ({ variant_id: (await variant(sku)).id, quantity })))
  const { number } = await call('POST', 'orders', { order: { email: 'someone@example.com', line_items } })
  const country_id = (await call('GET', 'countries?q[iso_eq]=US')).countries[0].id
  const state_id = (await call('GET', `states?country_id=${country_id}`)).states[0].id
  const address = { name: 'A Person', address1: '1 Street', city: 'Town', zipcode: '12345', phone: '5550100', country_id, state_id }
  await call('PUT', `checkouts/${number}/next`)
  await call('PUT', `checkouts/${number}`, { order: { bill_address_attributes: address, ship_address_attributes: address } })
  const { payment_methods } = await call('PUT', `checkouts/${number}/next`)
  return { number, invoice: payment_methods[0].id }
}

/** Pays by invoice, so the order is placed and not paid yet. */
export async function buy(pieces: Record<string, number>): Promise<string> {
  const { number, invoice } = await checkout(pieces)
  await call('PUT', `checkouts/${number}`, { order: { payments_attributes: [{ payment_method_id: invoice }] } })
  const done = await call('PUT', `checkouts/${number}/complete`)
  if (done.state !== 'complete') throw new Error(`${number} was not placed: ${done.state}`)
  return number
}

export async function changeQuantity(number: string, sku: string, quantity: number) {
  const line = (await call('GET', `orders/${number}`)).line_items.find((l: any) => l.variant.sku === sku)
  await call('PUT', `orders/${number}/line_items/${line.id}`, { line_item: { quantity } })
}

export const cancel = (number: string) => call('PUT', `orders/${number}/cancel`)

/** What only the staff pages offer, done with the same methods of the shop. */
export const staff = (ruby: string) =>
  execFileSync('docker', ['exec', 'loom-solidus-shop-1', 'bundle', 'exec', 'ruby', '-e', `require './shop'; ${ruby}`], { encoding: 'utf8' }).trim()
