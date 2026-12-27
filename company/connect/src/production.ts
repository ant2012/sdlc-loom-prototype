// Beside Axelor: plans and cancels production orders for what customers need, and tells which goods are finished.
import { tell, type Connector } from './connector.ts'
import type { Memory } from './memory.ts'
import { isNeed, topics, type Customer, type Goods, type Need } from './messages.ts'
import { NoAnswer, Refused, StillFailing, ask, short } from './trouble.ts'

export type ProductionOrder = {
  id: number
  /** Our own mark: from whom, for what, and which one, such as "shop/R123/EQPT-0004/1". Axelor refuses the same mark twice. */
  mark: string
  product: string
  quantity: number
  state: 'draft' | 'planned' | 'started' | 'cancelled'
  /** Cancelled by this connector, and not by a planner. */
  cancelledByUs: boolean
}
export type Finished = { id: string; mark: string; product: string; quantity: number; order: string; batch?: string; changed: string }

export interface Factory {
  ordersWithMark(start: string): Promise<ProductionOrder[]>
  create(mark: string, product: string, quantity: number, reason: string, urgent: boolean): Promise<void>
  plan(id: number): Promise<void>
  cancel(id: number, reason: string): Promise<void>
  /** Goods with a mark that went into stock, or were taken back, since a moment. */
  finishedSince(moment: string | undefined): Promise<Finished[]>
}

const markOf = (need: Need) => `${need.from}/${need.number}/`

export function productionConnector(factory: Factory, memory: Memory): Connector {
  return {
    name: 'production',
    listens: [topics.shop, topics.clinics],

    async look(publish) {
      const list = await factory.finishedSince(memory.get('seen', 'finished'))
      for (const f of list) {
        const [from, number] = f.mark.split('/') as [Customer, string]
        const goods: Goods = { id: f.id, for: { from, number }, product: f.product, quantity: f.quantity, made_in: f.order, ...(f.batch && { batch: f.batch }), at: f.changed }
        await tell(memory, publish, topics.goods, f.id, goods, f.quantity > 0)
        memory.set('seen', 'finished', f.changed)
      }
    },

    async act(_topic, need) {
      if (!isNeed(need)) throw new Refused('The message cannot be understood.')
      const id = `${need.from}/${need.number}`
      const handled = memory.get<string>('handled', id)
      if (handled && Date.parse(need.at) <= Date.parse(handled)) return
      // Some of the products can work out while another is refused.
      const refused: string[] = []
      const before = await factory.ordersWithMark(markOf(need))
      for (const product of new Set([...before.map((o) => o.product), ...Object.keys(need.products)])) {
        try {
          await makeEnough(factory, need, product, before.filter((o) => o.product === product))
        } catch (error) {
          if (!(error instanceof Refused)) throw error
          refused.push(`${product}: ${error.message}`)
        }
      }
      if (refused.length) throw new Refused(refused.join(' '))
      memory.set('handled', id, need.at)
    },
  }
}

/** Compares what is planned with what is needed, so it can be repeated at any point. */
async function makeEnough(factory: Factory, need: Need, product: string, orders: ProductionOrder[]) {
  const wanted = need.products[product] ?? 0
  // What a planner cancelled was decided by a person, and is not planned again.
  const counted = orders.filter((o) => !o.cancelledByUs)
  let total = counted.reduce((sum, o) => sum + o.quantity, 0)
  const kept = new Map(counted.map((o) => [o.id, o]))
  for (const order of counted.filter((o) => o.state === 'draft' || o.state === 'planned').sort((a, b) => b.id - a.id)) {
    if (total <= wanted) break
    await factory.cancel(order.id, `${need.name} needs ${wanted}`)
    kept.delete(order.id)
    total -= order.quantity
  }
  if (total < wanted) await factory.create(`${markOf(need)}${product}/${orders.length + 1}`, product, wanted - total, `For: ${need.name}`, need.urgent ?? false)
  // The new one, and any that was left as a draft when something broke off.
  for (const order of await factory.ordersWithMark(`${markOf(need)}${product}/`)) {
    if (order.state === 'draft') await factory.plan(order.id)
  }
}

const ORDER = 'com.axelor.apps.production.db.ManufOrder'
const LINE = 'com.axelor.apps.stock.db.StockMoveLine'
const BY_US = 'Cancelled by the connection. '
// The highest and the usual priority of a production order.
const [URGENT, NORMAL] = [4, 2]
const states: Record<number, ProductionOrder['state']> = { 1: 'draft', 2: 'cancelled', 3: 'planned' }

export class Axelor implements Factory {
  readonly #base: string
  readonly #user: { username: string; password: string }
  readonly #cancelReason: string
  #session?: Record<string, string>

  constructor(base: string, username: string, password: string, cancelReason: string) {
    this.#base = base
    this.#cancelReason = cancelReason
    this.#user = { username, password }
  }

  async #signIn() {
    const { headers, status } = await ask(`${this.#base}/callback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(this.#user) })
    // The answer starts a session, ends it, and starts another one. The last of each name counts.
    const cookies = Object.fromEntries(headers.getSetCookie().map((c) => c.split(';')[0]!.split('=') as [string, string]).filter(([, value]) => value !== 'deleteMe'))
    const token = cookies['CSRF-TOKEN']
    if (status >= 400 || !token) throw new NoAnswer(`Axelor does not let ${this.#user.username} in: ${status}`)
    return { cookie: Object.entries(cookies).map((pair) => pair.join('=')).join('; '), 'x-csrf-token': token, 'content-type': 'application/json', accept: 'application/json' }
  }

  async #post(path: string, body: unknown): Promise<any> {
    for (const again of [false, true]) {
      this.#session ??= await this.#signIn()
      const answer = await ask(`${this.#base}/ws/${path}`, { method: 'POST', headers: this.#session, body: JSON.stringify(body) })
      if (answer.status === 200 && typeof answer.body?.status === 'number') return answer.body
      if (answer.status >= 500) throw new StillFailing(`Axelor failed at ${path}: ${answer.status} ${short(answer.body)}`)
      // Signed out in the meantime.
      this.#session = undefined
      if (again) throw new NoAnswer(`Axelor answers ${answer.status} to ${path}: ${short(answer.body)}`)
    }
  }

  async #find(model: string, where: string, fields: string[], sortBy: string[]): Promise<any[]> {
    const found = []
    for (let offset = 0; ; offset += 100) {
      const { status, data, total } = await this.#post(`rest/${model}/search`, { data: { _domain: where }, fields, sortBy, limit: 100, offset })
      if (status !== 0) throw new StillFailing(`Axelor cannot search: ${short(data)}`)
      found.push(...(data ?? []))
      if (found.length >= (total ?? 0) || !data?.length) return found
    }
  }

  async ordersWithMark(start: string) {
    const list = await this.#find(ORDER, `self.importId like '${quoted(start)}%'`, ['importId', 'product.code', 'qty', 'statusSelect', 'cancelReasonStr'], ['id'])
    return list.map((o): ProductionOrder => ({
      id: o.id, mark: o.importId, product: o['product.code'], quantity: Number(o.qty), state: states[o.statusSelect] ?? 'started',
      cancelledByUs: o.statusSelect === 2 && String(o.cancelReasonStr ?? '').startsWith(BY_US),
    }))
  }

  async create(mark: string, code: string, quantity: number, reason: string, urgent: boolean) {
    const [product] = await this.#find('com.axelor.apps.base.db.Product', `self.code = '${quoted(code)}'`, ['defaultBillOfMaterial'], ['id'])
    if (!product) throw new Refused(`Axelor has no product ${code}.`)
    const recipe = product.defaultBillOfMaterial && (await this.#find('com.axelor.apps.production.db.BillOfMaterial', `self.id = ${product.defaultBillOfMaterial.id}`, ['company', 'prodProcess', 'product', 'unit', 'statusSelect'], ['id']))[0]
    // 3: released for use.
    if (!recipe?.prodProcess || recipe.statusSelect !== 3) throw new Refused(`${code} has no released recipe in Axelor.`)
    const { status, data } = await this.#post(`rest/${ORDER}`, { data: {
      company: recipe.company, billOfMaterial: { id: recipe.id }, prodProcess: recipe.prodProcess, product: recipe.product, unit: recipe.unit,
      qty: quantity, statusSelect: 1, typeSelect: 1, prioritySelect: urgent ? URGENT : NORMAL, importId: mark, moCommentFromSaleOrder: reason,
    } })
    if (status === 0) return
    // Made before, and the answer got lost.
    if ((await this.ordersWithMark(mark)).some((o) => o.mark === mark)) return
    throw new Refused(`Axelor did not create the order: ${short(data?.message ?? data)}`)
  }

  async #press(button: string, id: number, more: object, reached: (o: ProductionOrder | undefined) => boolean) {
    const { data } = await this.#post('action', { action: `action-manuf-order-method-${button}`, model: ORDER, data: { context: { _model: ORDER, id, ...more } } })
    // The answer is a message for the screen. What counts is what became of the order.
    const [order] = await this.#find(ORDER, `self.id = ${id}`, ['importId', 'statusSelect'], ['id'])
    if (!reached(order && { state: states[order.statusSelect] ?? 'started' } as ProductionOrder)) throw new Refused(`Axelor did not ${button} the order: ${short(data)}`)
  }

  plan(id: number) {
    return this.#press('plan', id, {}, (o) => o?.state === 'planned' || o?.state === 'started')
  }

  async cancel(id: number, reason: string) {
    // Axelor keeps the text only together with one of its reasons.
    const [why] = await this.#find('com.axelor.apps.base.db.CancelReason', `self.name = '${quoted(this.#cancelReason)}'`, ['name'], ['id'])
    if (!why) throw new Refused(`Axelor has no reason "${this.#cancelReason}" to cancel orders.`)
    await this.#press('cancel', id, { cancelReason: { id: why.id }, cancelReasonStr: BY_US + reason }, (o) => o?.state === 'cancelled')
  }

  async finishedSince(moment: string | undefined) {
    // 3: the goods are in stock. 4: cancelled, and with a real date they were in stock before.
    const list = await this.#find(LINE, [
      "(self.stockMove.manufOrder.importId like 'shop/%' or self.stockMove.manufOrder.importId like 'clinics/%')",
      'self.product = self.stockMove.manufOrder.product', '(self.stockMove.statusSelect = 3 or self.stockMove.statusSelect = 4 and self.stockMove.realDate is not null)',
      // A day back: changes can become visible late, and Axelor compares in the time zone of its server.
      ...(moment ? [`self.stockMove.updatedOn >= {ts '${new Date(Date.parse(moment) - 26 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ')}'}`] : []),
    ].join(' and '), ['product.code', 'realQty', 'stockMove.statusSelect', 'stockMove.updatedOn', 'stockMove.manufOrder.importId', 'stockMove.manufOrder.manufOrderSeq', 'trackingNumber.trackingNumberSeq'], ['stockMove.updatedOn', 'id'])
    return list.map((l): Finished => ({
      id: String(l.id), mark: l['stockMove.manufOrder.importId'], product: l['product.code'], order: l['stockMove.manufOrder.manufOrderSeq'],
      quantity: l['stockMove.statusSelect'] === 3 ? Number(l.realQty) : 0, changed: l['stockMove.updatedOn'], batch: l['trackingNumber.trackingNumberSeq'] || undefined,
    }))
  }
}

const quoted = (value: string) => {
  if (!/^[\w .:/-]+$/.test(value)) throw new Refused(`Not a number that can be looked up: ${value}`)
  return value
}
