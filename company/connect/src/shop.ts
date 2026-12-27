// Beside Solidus: tells which of our products online orders need, and books finished goods into the stock of the shop.
import { tell, type Connector } from './connector.ts'
import type { Memory } from './memory.ts'
import { isGoods, topics, type Need } from './messages.ts'
import type { Product } from './products.ts'
import { NoAnswer, Refused, StillFailing, ask, short } from './trouble.ts'

export type ShopOrder = { number: string; updated: string }
export type ShopStock = { item: number; place: number }

export interface Shop {
  /** Orders placed since a moment, whatever became of them. */
  ordersPlacedSince(moment: Date): AsyncIterable<ShopOrder>
  order(number: string): Promise<{ updated: string; cancelled: boolean; lines: { code: string; quantity: number }[] }>
  stockOf(code: string): Promise<ShopStock>
  /** How many entries with exactly this quantity the stock record has. */
  countEntries(stock: ShopStock, code: string, quantity: number): Promise<number>
  addEntry(stock: ShopStock, quantity: number): Promise<void>
}

const DAYS = 30

export function shopConnector(shop: Shop, memory: Memory, products: Product[], since: Date, today = () => new Date()): Connector {
  const numberOf = new Map(products.flatMap((p) => (p.shop ? [[p.shop, p.number]] : [])))
  const codeOf = new Map(products.flatMap((p) => (p.shop ? [[p.number, p.shop]] : [])))
  return {
    name: 'shop',
    listens: [topics.goods],

    async look(publish) {
      const oldest = new Date(today().getTime() - DAYS * 24 * 3600 * 1000)
      for await (const { number, updated } of shop.ordersPlacedSince(since > oldest ? since : oldest)) {
        if (memory.get('seen', number) === updated) continue
        const order = await shop.order(number)
        const products: Need['products'] = {}
        for (const { code, quantity } of order.cancelled ? [] : order.lines) {
          const product = numberOf.get(code)
          if (product && quantity > 0) products[product] = (products[product] ?? 0) + quantity
        }
        const need: Need = { from: 'shop', number, name: `Online order ${number}`, at: order.updated, products }
        await tell(memory, publish, topics.shop, number, need, Object.keys(products).length > 0)
        memory.set('seen', number, order.updated)
      }
    },

    async act(_topic, message) {
      if (!isGoods(message)) throw new Refused('The message cannot be understood.')
      if (message.for.from !== 'shop') return
      const booked = memory.get<{ quantity: number; at: string }>('booked', message.id) ?? { quantity: 0, at: '' }
      if (booked.at && Date.parse(message.at) < Date.parse(booked.at)) return
      const difference = message.quantity - booked.quantity
      if (difference !== 0) {
        const code = codeOf.get(message.product)
        if (!code) throw new Refused(`${message.product} is not on the list of products for the shop.`)
        const stock = await shop.stockOf(code)
        const entries = await shop.countEntries(stock, code, difference)
        // Solidus takes no reference for an entry. So the connector writes down first how many there are,
        // and can tell after a lost answer whether its own was added.
        const begun = memory.get<{ difference: number; entries: number }>('begun', message.id)
        if (!(begun && begun.difference === difference && entries > begun.entries)) {
          memory.set('begun', message.id, { difference, entries })
          try {
            await shop.addEntry(stock, difference)
          } catch (error) {
            if (!(error instanceof Refused)) throw error
            memory.forget('begun', message.id)
            throw new Refused(difference < 0 ? `The shop cannot give back ${-difference} of ${code}: too few are left, and it may not sell more than it has.` : error.message)
          }
        }
      }
      memory.set('booked', message.id, { quantity: message.quantity, at: message.at })
      memory.forget('begun', message.id)
    },
  }
}

export class Solidus implements Shop {
  readonly #base: string
  readonly #key: string

  constructor(base: string, key: string) {
    this.#base = base
    this.#key = key
  }

  async #call(path: string, body?: unknown): Promise<any> {
    const answer = await ask(`${this.#base}/api/${path}`, {
      method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${this.#key}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    })
    if (answer.status === 422 || answer.status === 404) throw new Refused(`Solidus refused ${path.split('?')[0]}: ${short(answer.body)}`)
    if (answer.status >= 500) throw new StillFailing(`Solidus failed at ${path.split('?')[0]}: ${answer.status}`)
    if (answer.status >= 300) throw new NoAnswer(`Solidus answers ${answer.status} to ${path.split('?')[0]}: ${short(answer.body)}`)
    return answer.body
  }

  async* ordersPlacedSince(moment: Date) {
    for (let page = 1, pages = 1; page <= pages; page++) {
      const list = await this.#call(`orders?${new URLSearchParams({ 'q[completed_at_gteq]': moment.toISOString(), 'q[s]': 'completed_at asc', per_page: '100', page: String(page) })}`)
      pages = list.pages
      for (const order of list.orders) yield { number: order.number, updated: order.updated_at }
    }
  }

  async order(number: string) {
    const order = await this.#call(`orders/${number}`)
    return {
      updated: order.updated_at, cancelled: order.state === 'canceled',
      lines: order.line_items.map((line: any) => ({ code: line.variant.sku, quantity: line.quantity })),
    }
  }

  async stockOf(code: string) {
    const { variants } = await this.#call(`variants?${new URLSearchParams({ 'q[sku_eq]': code })}`)
    const [item] = variants[0]?.stock_items ?? []
    if (!item) throw new Refused(`The shop has no product ${code}, or keeps no stock of it.`)
    return { item: item.id, place: item.stock_location_id }
  }

  async stockLeft(code: string) {
    const { variants } = await this.#call(`variants?${new URLSearchParams({ 'q[sku_eq]': code })}`)
    if (!variants[0]) throw new Refused(`The shop has no product ${code}.`)
    return variants[0].total_on_hand as number
  }

  async #entries(code: string, more: Record<string, string>) {
    const { place } = await this.stockOf(code)
    return (await this.#call(`stock_locations/${place}/stock_movements?${new URLSearchParams({ 'q[variant_sku_eq]': code, 'q[s]': 'id desc', per_page: '1', ...more })}`)).stock_movements
  }

  async newestEntry(code: string): Promise<number> {
    return (await this.#entries(code, {}))[0]?.id ?? 0
  }

  async added(code: string, after: number, atLeast: number) {
    // The shop cannot be asked for entries after another one, so it gives the newest large one.
    return ((await this.#entries(code, { 'q[quantity_gteq]': String(Math.ceil(atLeast)) }))[0]?.id ?? 0) > after
  }

  async countEntries({ place }: ShopStock, code: string, quantity: number) {
    return (await this.#call(`stock_locations/${place}/stock_movements?${new URLSearchParams({ 'q[variant_sku_eq]': code, 'q[quantity_eq]': String(quantity), per_page: '1' })}`)).total_count
  }

  async addEntry({ item, place }: ShopStock, quantity: number) {
    await this.#call(`stock_locations/${place}/stock_movements`, { stock_movement: { stock_item_id: item, quantity } })
  }
}
