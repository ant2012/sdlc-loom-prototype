// Beside OpenLMIS: tells which of our products approved requests need, and books finished goods into the stock of the depot.
import { tell, type Connector } from './connector.ts'
import type { Decision, Delivery, Supply } from './less.ts'
import type { Memory } from './memory.ts'
import { isGoods, topics, type Need } from './messages.ts'
import type { Product } from './products.ts'
import { NoAnswer, Refused, StillFailing, ask, short } from './trouble.ts'

export type Request = {
  /** Who asks, for which program and period. */
  name: string
  program: string
  changed: string
  approved: string | undefined
  closedWithoutOrder: boolean
  urgent: boolean
  /** In packs. */
  lines: { code: string; quantity: number }[]
}

export interface Clinics {
  /** Requests with their last approval, changed since a moment. */
  approvedSince(moment: Date): AsyncIterable<{ id: string; changed: string }>
  request(id: string): Promise<Request>
  /** Packs that entries with this document number added to the stock of the depot, less those they took out, all batches together. */
  booked(program: string, code: string, document: string): Promise<number>
  /** Under the number of a batch, if there is one. */
  book(program: string, code: string, document: string, packs: number, batch: string | undefined): Promise<void>
}

export function clinicConnector(clinics: Clinics, memory: Memory, products: Product[], since: Date): Connector {
  const numberOf = new Map(products.flatMap((p) => (p.clinics ? [[p.clinics.asked, p.number]] : [])))
  const codeOf = new Map(products.flatMap((p) => (p.clinics ? [[p.number, p.clinics.kept]] : [])))
  return {
    name: 'clinics',
    listens: [topics.goods],

    async look(publish) {
      // A day back: OpenLMIS counts in the time zone of its server, and changes can become visible late.
      const last = memory.get<string>('seen', 'last')
      const from = last ? new Date(Date.parse(last) - 24 * 3600 * 1000) : since
      let newest = last ?? ''
      for await (const { id, changed } of clinics.approvedSince(from > since ? from : since)) {
        if (memory.get('seen', id) === changed) continue
        const request = await clinics.request(id)
        if (request.approved && Date.parse(request.approved) >= since.getTime()) {
          const products: Need['products'] = {}
          for (const { code, quantity } of request.closedWithoutOrder ? [] : request.lines) {
            const product = numberOf.get(code)
            if (product && quantity > 0) products[product] = (products[product] ?? 0) + quantity
          }
          const need: Need = { from: 'clinics', number: id, name: request.name, at: request.changed, products, ...(request.urgent && { urgent: true }) }
          await tell(memory, publish, topics.clinics, id, need, Object.keys(products).length > 0)
        }
        memory.set('seen', id, request.changed)
        if (!newest || Date.parse(request.changed) > Date.parse(newest)) newest = request.changed
      }
      if (newest !== (last ?? '')) memory.set('seen', 'last', newest)
    },

    async act(_topic, message) {
      if (!isGoods(message)) throw new Refused('The message cannot be understood.')
      if (message.for.from !== 'clinics') return
      const handled = memory.get<string>('handled', message.id)
      if (handled && Date.parse(message.at) < Date.parse(handled)) return
      const code = codeOf.get(message.product)
      if (!code) throw new Refused(`${message.product} is not on the list of products for clinics.`)
      const { program } = await clinics.request(message.for.number)
      // The stock record says what was booked for these goods, so nothing is booked twice.
      const document = `${message.made_in}/${message.id}`
      const difference = message.quantity - await clinics.booked(program, code, document)
      if (difference !== 0) await clinics.book(program, code, document, difference, message.batch)
      memory.set('handled', message.id, message.at)
    },
  }
}

export type Settings = {
  /** An account that may view the requests and adjust the stock of the depot. What it cannot see does not exist for the connector. */
  user: string
  password: string
  depot: string
  /** Names of the reasons in the stock record, one that adds and one that removes. */
  added: string
  removed: string
}

const nameOf = (r: any) => `Request of ${r.facility.code} ${r.facility.name} for ${r.program.name}, ${r.processingPeriod.name}`

/** A new state does not always change the date of the request, so the newest of both counts. */
const changeOf = (r: any) => [r.modifiedDate, ...Object.values<any>(r.statusChanges ?? {}).map((c) => c.changeDate)].reduce((a: string, b: string) => (Date.parse(b) > Date.parse(a) ? b : a))

/** Whoever approves starts with the quantity of the clinic, or else with the one worked out for it. A product that was moved to another request is marked as skipped. */
export const askedAndApproved = (lines: any[]): Decision['lines'] => lines.filter((l) => !l.skipped && l.approvedQuantity !== null && l.approvedQuantity !== undefined).map((l) => ({
  code: l.orderable.productCode, name: l.orderable.fullProductName, asked: l.requestedQuantity ?? l.calculatedOrderQuantityIsa ?? l.calculatedOrderQuantity ?? 0, approved: l.approvedQuantity,
  ...(l.remarks && { remark: l.remarks }),
}))

/** Clinics ask for a kind of product, and the depot sends brands of it. OpenLMIS says which belong together. */
export const orderedAndSent = (ordered: any[], sent: any[], fulfills: Record<string, { canFulfillForMe: string[] }>): Delivery['lines'] => ordered.map(({ orderable, orderedQuantity }) => {
  const same = [orderable.id, ...(fulfills[orderable.id]?.canFulfillForMe ?? [])]
  return { code: orderable.productCode, name: orderable.fullProductName, ordered: orderedQuantity, sent: sent.filter((l) => same.includes(l.orderable.id)).reduce((sum, l) => sum + l.quantityShipped, 0) }
})

type Item = { id: string; netContent: number; identifiers?: { tradeItem?: string } }

export class OpenLmis implements Clinics, Supply {
  readonly #base: string
  readonly #settings: Settings
  #token?: string
  #depot?: { id: string; type: string }

  constructor(base: string, settings: Settings) {
    this.#base = base
    this.#settings = settings
  }

  async #signIn(): Promise<string> {
    const { status, body } = await ask(`${this.#base}/api/oauth/token?${new URLSearchParams({ grant_type: 'password', username: this.#settings.user, password: this.#settings.password })}`, {
      method: 'POST', headers: { authorization: `Basic ${Buffer.from('user-client:changeme').toString('base64')}` },
    })
    if (status !== 200) throw new NoAnswer(`OpenLMIS does not let ${this.#settings.user} in: ${status}`)
    return body.access_token
  }

  async #call(path: string, body?: unknown): Promise<any> {
    for (const again of [false, true]) {
      this.#token ??= await this.#signIn()
      const answer = await ask(`${this.#base}/api/${path}`, {
        method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${this.#token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      })
      if (answer.status < 300) return answer.body
      const what = `${path.split('?')[0]}: ${answer.status} ${short(answer.body?.message ?? answer.body)}`
      if (answer.status === 401) this.#token = undefined
      if (answer.status === 401 && !again) continue
      if (answer.status === 401) throw new NoAnswer(`OpenLMIS does not take the sign-in for ${what}`)
      if (answer.status >= 500) throw new StillFailing(`OpenLMIS failed at ${what}`)
      throw new Refused(`OpenLMIS refused ${what}`)
    }
  }

  async* approvedSince(moment: Date) {
    const query = new URLSearchParams({ modifiedDateFrom: moment.toISOString(), size: '100' })
    for (const status of ['APPROVED', 'RELEASED', 'RELEASED_WITHOUT_ORDER']) query.append('requisitionStatus', status)
    for (let page = 0, last = false; !last; page++) {
      query.set('page', String(page))
      const list = await this.#call(`requisitions/search?${query}`)
      last = list.last ?? true
      for (const request of list.content) yield { id: request.id as string, changed: changeOf(request) }
    }
  }

  async request(id: string): Promise<Request> {
    const r = await this.#call(`requisitions/${encodeURIComponent(id)}`)
    return {
      name: nameOf(r), program: r.program.id, changed: changeOf(r),
      approved: r.statusChanges.APPROVED?.changeDate, closedWithoutOrder: r.status === 'RELEASED_WITHOUT_ORDER', urgent: r.emergency === true,
      lines: r.requisitionLineItems.filter((l: any) => !l.skipped).map((l: any) => ({ code: l.orderable.productCode, quantity: l.packsToShip ?? 0 })),
    }
  }

  async decision(id: string): Promise<Decision> {
    const r = await this.#call(`requisitions/${encodeURIComponent(id)}`)
    return { clinic: { code: r.facility.code, name: r.facility.name }, name: nameOf(r), approved: r.statusChanges.APPROVED?.changeDate, lines: askedAndApproved(r.requisitionLineItems) }
  }

  async* shipped() {
    // Once the clinic confirmed it, an order counts as received.
    const query = new URLSearchParams([['status', 'SHIPPED'], ['status', 'RECEIVED'], ['size', '100']])
    for (let page = 0, last = false; !last; page++) {
      query.set('page', String(page))
      const list = await this.#call(`orders?${query}`)
      last = list.last ?? true
      for (const order of list.content) yield order.id as string
    }
  }

  async delivery(id: string): Promise<Delivery> {
    const order = await this.#call(`orders/${id}`)
    const [shipment] = (await this.#call(`shipments?${new URLSearchParams({ orderId: id })}`)).content
    if (!shipment) throw new NoAnswer(`OpenLMIS has no shipment for the order ${order.orderCode} yet.`)
    const { lineItems } = await this.#call(`shipments/${shipment.id}`)
    return {
      clinic: { code: order.requestingFacility.code, name: order.requestingFacility.name }, name: `Order ${order.orderCode} for ${order.program.name}, ${order.processingPeriod.name}`,
      shipped: shipment.shippedDate, lines: orderedAndSent(order.orderLineItems, lineItems, await this.#call('orderableFulfills')),
    }
  }

  async #place() {
    if (!this.#depot) {
      const depot = (await this.#call(`facilities?${new URLSearchParams({ code: this.#settings.depot })}`)).content?.find((f: any) => f.code === this.#settings.depot)
      if (!depot) throw new Refused(`OpenLMIS has no depot ${this.#settings.depot}.`)
      this.#depot = { id: depot.id, type: depot.type.id }
    }
    return this.#depot
  }

  async #item(code: string): Promise<Item> {
    const item = (await this.#call(`orderables?${new URLSearchParams({ code })}`)).content.find((o: any) => o.productCode === code)
    if (!item) throw new Refused(`OpenLMIS has no product ${code}.`)
    return item
  }

  /** OpenLMIS keeps a list of batches for each brand, and one has to be on it before anything is booked under its number. */
  async #batch(item: Item, code: string, number: string, enter: boolean): Promise<string> {
    const tradeItemId = item.identifiers?.tradeItem
    if (!tradeItemId) throw new Refused(`OpenLMIS keeps no batches of ${code}, because it is not a brand.`)
    // It also gives numbers that only contain this one.
    const { content } = await this.#call(`lots?${new URLSearchParams({ lotCode: number, tradeItemId })}`)
    const known = content.find((l: any) => l.lotCode === number)
    if (known) return known.id
    if (!enter) throw new Refused(`OpenLMIS has no batch ${number} of ${code}.`)
    return (await this.#call('lots', { lotCode: number, tradeItemId, active: true })).id
  }

  async booked(program: string, code: string, document: string) {
    const [{ id: facility }, item] = [await this.#place(), await this.#item(code)]
    let pieces = 0
    for (let page = 0, last = false; !last; page++) {
      const cards = await this.#call(`stockCardSummaries?${new URLSearchParams({ program, facility, size: '200', page: String(page) })}`)
      last = cards.last ?? true
      for (const { id } of cards.content.filter((c: any) => c.orderable.id === item.id)) {
        for (const line of (await this.#call(`stockCards/${id}`)).lineItems) if (line.documentNumber === document) pieces += line.reason?.reasonType === 'DEBIT' ? -line.quantity : line.quantity
      }
    }
    return pieces / item.netContent
  }

  async book(program: string, code: string, document: string, packs: number, batch: string | undefined) {
    const [depot, item] = [await this.#place(), await this.#item(code)]
    const name = packs > 0 ? this.#settings.added : this.#settings.removed
    const reasons: any[] = await this.#call(`validReasons?${new URLSearchParams({ program, facilityType: depot.type })}`)
    const reason = reasons.find((r) => r.reason.name === name)
    if (!reason) throw new Refused(`OpenLMIS does not offer the reason "${name}" for this program and depot.`)
    const lotId = batch && await this.#batch(item, code, batch, packs > 0)
    await this.#call('stockEvents', {
      facilityId: depot.id, programId: program, documentNumber: document, signature: 'Connection',
      lineItems: [{ orderableId: item.id, ...(lotId && { lotId }), quantity: Math.abs(packs) * item.netContent, occurredDate: new Date().toISOString().slice(0, 10), reasonId: reason.reason.id }],
    })
  }
}
