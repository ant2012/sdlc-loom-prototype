// Runs what Loom says about placing an order, on the shop with its invented products. Can be repeated.
import { check, finish } from '../openlmis/api.ts'
import { BASE, call, checkout, staff, stock } from './api.ts'

// A card that is authorized first and charged later. Nothing leaves this computer.
const card = Number(staff(`m = Spree::PaymentMethod::BogusCreditCard.find_or_create_by!(name: 'Card') { |c| c.auto_capture = false; c.available_to_admin = true; c.available_to_users = true }; puts m.id`))
const paysBy = (number = '4111111111111111') => ({ payment_method_id: card, source_attributes: { number, month: '12', year: '2030', verification_value: '123', name: 'A Person' } })

type Seen = { answer: number; error?: string }
/** What the browser of a shopper sends. The order knows its shopper by a token. */
async function shopper(number: string, method: string, step = '', body?: object): Promise<Seen> {
  const { token } = await call('GET', `orders/${number}`)
  const response = await fetch(`${BASE}/api/checkouts/${number}${step}`, {
    method, headers: { 'x-spree-order-token': token, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  })
  const said = await response.json().catch(() => ({})) as any
  const error = said.errors ? Object.values(said.errors).flat().join() : said.error
  return { answer: response.status, ...(error && { error }) }
}
const confirm = (number: string) => shopper(number, 'PUT', '/complete')
const pay = (number: string, by = paysBy()) => shopper(number, 'PUT', '', { order: { payments_attributes: [by] } })

const order = async (number: string) => {
  const o = await call('GET', `orders/${number}`)
  // The shop suggests the card that was used last, as a payment of 0. It does not count.
  const payments = o.payments.filter((p: any) => Number(p.amount) > 0).sort((a: any, b: any) => a.id - b.id).map((p: any) => `${Number(p.amount)} ${p.state}`)
  return { state: o.state, placed: o.completed_at !== null, total: Number(o.total), payments }
}
const emailed = (...numbers: string[]) => JSON.parse(staff(`puts ${JSON.stringify(numbers)}.map { |n| Spree::Order.find_by(number: n).confirmation_delivered }.to_json`)) as boolean[]
const PLACED = (o: Awaited<ReturnType<typeof order>>) => o.state === 'complete' && o.placed

const setStock = async (sku: string, wanted: number) => {
  const [item] = (await call('GET', `variants?q[sku_eq]=${sku}`)).variants[0].stock_items
  if (item.count_on_hand !== wanted) await call('POST', 'stock_locations/1/stock_movements', { stock_movement: { stock_item_id: item.id, quantity: wanted - item.count_on_hand } })
}

const products = (process.env.CHECK_PRODUCTS ?? 'BOX-1,SYR-5,BAG-1').split(',')
for (const sku of products) {
  await setStock(sku, 100)

  const { number } = await checkout({ [sku]: 2 })
  await pay(number)
  const before = await order(number)
  const said = await confirm(number)
  const after = await order(number)
  const left = await stock(sku)
  const [mail] = emailed(number)
  check('SC-93 outcome', `two of ${sku}`, !before.placed && PLACED(after) && mail && left === 98 && after.payments.join() === `${after.total} pending`, { ...said, ...after, emailed: mail, stock: left - 100 }, true)

  const again = await confirm(number)
  check('SC-93 V2', `${sku}, confirmed again`, again.answer === 401 && JSON.stringify(await order(number)) === JSON.stringify(after) && await stock(sku) === left, { ...again, ...await order(number) })

  const { number: unpaid } = await checkout({ [sku]: 1 })
  await pay(unpaid, paysBy('4000000000000002'))
  await confirm(unpaid)
  await shopper(unpaid, 'PUT', '/next')
  const no = await confirm(unpaid)
  check('SC-93 V3', `${sku}, the card was refused before`, no.answer === 422 && no.error === 'No payment found' && !(await order(unpaid)).placed && await stock(sku) === left, { ...no, ...await order(unpaid) })

  const { number: twice } = await checkout({ [sku]: 1 })
  await call('POST', `orders/${twice}/payments`, { payment: { ...paysBy(), amount: (await order(twice)).total } })
  const { id: first } = (await call('GET', `orders/${twice}/payments`)).payments.sort((a: any, b: any) => a.id - b.id).at(-1)
  // As if the earlier attempt had broken off after the bank agreed.
  await call('PUT', `orders/${twice}/payments/${first}/authorize`)
  await pay(twice)
  await confirm(twice)
  const both = await order(twice)
  check('SC-93 V6', `${sku}, a payment from an earlier attempt`, PLACED(both) && both.payments.join() === [both.total, both.total].map((n) => `${n} pending`).join(), both)

  const { number: free } = await checkout({ [sku]: 1 })
  staff(`o = Spree::Order.find_by(number: '${free}'); o.adjustments.create!(label: 'Gift', amount: -o.total, order: o); o.recalculate`)
  await shopper(free, 'PUT', '/next')
  const nothing = await confirm(free)
  const gift = await order(free)
  check('SC-93 V9', `${sku}, costs nothing`, gift.total === 0 && PLACED(gift) && !gift.payments.length, { ...nothing, ...gift })

  // The shop here answers one request after the other. A second copy of it serves the slower shopper, as with every larger shop.
  const [slow, quick] = [(await checkout({ [sku]: 1 })).number, (await checkout({ [sku]: 1 })).number]
  await pay(slow)
  await pay(quick)
  await setStock(sku, 1)
  const seen = JSON.parse(staff(`
    module Slow
      def authorize(*) = super.tap { $between&.call; $between = nil }
    end
    Spree::PaymentMethod::BogusCreditCard.prepend(Slow)
    require 'net/http'; require 'json'
    done = ->(host, port, number) { Net::HTTP.start(host, port) { |h| h.send_request('PUT', "/api/checkouts/#{number}/complete", '', 'X-Spree-Order-Token' => Spree::Order.find_by(number: number).guest_token) }.code.to_i }
    answers = {}
    $between = -> { answers[:quick] = done.('127.0.0.1', 3000, '${quick}') }
    web = ActionDispatch::Integration::Session.new(Rails.application)
    begin
      web.put "/api/checkouts/${slow}/complete", headers: { 'X-Spree-Order-Token' => Spree::Order.find_by(number: '${slow}').guest_token }
      answers[:slow] = web.response.status
    rescue => e
      answers[:slow] = e.class.name
    end
    puts answers.to_json`).split('\n').at(-1)!)
  const [half, whole] = [await order(slow), await order(quick)]
  const mails = emailed(quick, slow)
  check('SC-93 V5', `the last ${sku}, two shoppers`, PLACED(whole) && half.state === 'complete' && !half.placed && mails.join() === 'true,false' && half.payments.join() === `${half.total} pending` && await stock(sku) === 0,
    { answers: seen, emailed: mails, quick: whole, slow: half, stock: await stock(sku) })
  await setStock(sku, 100)
}
finish()
