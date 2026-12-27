// Beside Solidus: tells the warehouse by email when goods that the company buys are running low. It changes nothing in the shop.
import type { Connector } from './connector.ts'
import type { Memory } from './memory.ts'
import type { Shop } from './shop.ts'

export type Bought = {
  /** Its code in the online shop. */
  shop: string
  /** How people call it. */
  name: string
  /** How long the supplier needs. */
  days: number
}

export interface Shelf extends Pick<Shop, 'ordersPlacedSince' | 'order'> {
  stockLeft(code: string): Promise<number>
  /** Number of the newest entry in the stock record, or 0. */
  newestEntry(code: string): Promise<number>
  /** Whether one entry after this one added at least so many. */
  added(code: string, after: number, atLeast: number): Promise<boolean>
}

export type Send = (subject: string, text: string) => Promise<void>

/** What was sold in this time says what is usually sold. */
const MONTH = 30

export function stockWatch(shelf: Shelf, memory: Memory, bought: Bought[], send: Send, today = () => new Date()): Connector {
  return {
    name: 'stock',
    listens: [],

    async look() {
      const sold = new Map<string, number>()
      for await (const { number, updated } of shelf.ordersPlacedSince(new Date(today().getTime() - MONTH * 24 * 3600 * 1000))) {
        let known = memory.get<{ updated: string; lines: { code: string; quantity: number }[] }>('order', number)
        if (known?.updated !== updated) {
          const order = await shelf.order(number)
          known = { updated, lines: order.cancelled ? [] : order.lines.filter((l) => bought.some((b) => b.shop === l.code)) }
          memory.set('order', number, known)
        }
        for (const { code, quantity } of known.lines) sold.set(code, (sold.get(code) ?? 0) + quantity)
      }
      for (const { shop: code, name, days } of bought) {
        const inMonth = sold.get(code) ?? 0
        const needed = Math.ceil((inMonth * days) / MONTH)
        const asked = memory.get<{ entry: number; number: number }>('asked', code)
        if (asked) {
          // Nobody tells the shop about an order to the supplier. A large entry in the stock shows that it arrived.
          // A small one is a cancelled order of a customer, or a correction.
          if (!(await shelf.added(code, asked.entry, asked.number / 2))) continue
          memory.forget('asked', code)
        }
        // First the entry, then the stock: what arrives in between counts as arrived.
        const entry = await shelf.newestEntry(code)
        const left = await shelf.stockLeft(code)
        if (left >= needed) continue
        // Enough for the time until they arrive, and for a month after that.
        const number = inMonth + needed - Math.max(left, 0)
        await send(`${name}: ${left} left, order ${number}`, [
          `${name} (${code}) is running low in the online shop: ${left} left.`,
          `In the last ${MONTH} days, ${inMonth} were sold. The supplier needs ${days} days, and ${needed} are usually sold in that time.`,
          `Please order ${number} from the supplier. That is enough until they arrive, and for a month after that.`,
          'There will be no other message until they are in the stock of the shop.',
        ].join('\n\n'))
        memory.set('asked', code, { entry, number })
      }
    },

    async act() {},
  }
}
