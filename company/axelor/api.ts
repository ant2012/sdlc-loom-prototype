// Small helpers to use Axelor the way its screens do, and to look into its database.
import { execFileSync } from 'node:child_process'

export const BASE = process.env.AXELOR_URL ?? 'http://127.0.0.1:8089'
const DATABASE = process.env.AXELOR_DATABASE ?? 'loom-axelor-db-1'
export const ORDER = 'com.axelor.apps.production.db.ManufOrder'

export type Answer = { status: number; body: any }

export class Session {
  readonly #headers: Record<string, string>

  private constructor(headers: Record<string, string>) {
    this.#headers = headers
  }

  static async signIn(username = 'admin', password = 'admin'): Promise<Session> {
    const response = await fetch(`${BASE}/callback`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
    })
    // The answer starts a session, ends it, and starts another one. The last of each name counts.
    const cookies = Object.fromEntries(response.headers.getSetCookie().map((cookie) => cookie.split(';')[0].split('=')).filter(([, value]) => value !== 'deleteMe'))
    const token = cookies['CSRF-TOKEN']
    if (!response.ok || !token) throw new Error(`${username} cannot sign in: ${response.status}`)
    return new Session({ cookie: Object.entries(cookies).map((pair) => pair.join('=')).join('; '), 'x-csrf-token': token, 'content-type': 'application/json', accept: 'application/json' })
  }

  async call(method: string, path: string, body?: unknown): Promise<Answer> {
    const response = await fetch(`${BASE}/ws/${path}`, { method, headers: this.#headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await response.text()
    let parsed: unknown = text
    try {
      parsed = text === '' ? null : JSON.parse(text)
    } catch { /* not JSON, keep the text */ }
    return { status: response.status, body: parsed }
  }

  /** What a form does when it is saved. */
  async save(model: string, data: Record<string, unknown>): Promise<any> {
    const answer = await this.call('POST', `rest/${model}`, { data })
    if (answer.body?.status !== 0) throw new Error(`${model}: ${JSON.stringify(answer.body).slice(0, 500)}`)
    return answer.body.data[0]
  }

  async find(model: string, domain: string, fields: string[], limit = 40): Promise<any[]> {
    const answer = await this.call('POST', `rest/${model}/search`, { data: { _domain: domain }, fields, limit, sortBy: ['id'] })
    if (answer.body?.status !== 0) throw new Error(`${model}: ${JSON.stringify(answer.body).slice(0, 500)}`)
    return answer.body.data ?? []
  }

  /** What a button does. The answer is what the screen shows: an error, a message, or nothing. */
  async press(action: string, context: Record<string, unknown>, model = ORDER): Promise<string> {
    const answer = await this.call('POST', 'action', { action, model, data: { context: { _model: model, ...context } } })
    const parts = Array.isArray(answer.body?.data) ? answer.body.data : []
    const shown = parts.flatMap((part: any) => ['error', 'info', 'alert', 'notify'].flatMap((kind) => part[kind] ? [`${kind}: ${text(part[kind].message ?? part[kind])}`] : []))
    if (answer.body?.status !== 0) shown.push(`failed: ${text(answer.body?.data?.message ?? answer.body)}`)
    return shown.join(' | ')
  }

  /** The interface for the mobile app: 3 plan, 4 start or continue, 5 pause, 6 finish. */
  mobile(id: number, version: number, status: number) {
    return this.call('PUT', `aos/manuf-order/${id}`, { version, status })
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 240)

export function sql(query: string): string[][] {
  const out = execFileSync('docker', ['exec', DATABASE, 'psql', '-U', 'axelor', '-v', 'ON_ERROR_STOP=1', '-qAt', '-F', '\t', '-c', query], { encoding: 'utf8' })
  return out.split('\n').filter((line) => line !== '').map((line) => line.split('\t'))
}

/** Sets what is in the main warehouse, as after a count. */
export async function setStock(screen: Session, product: number, realQty: number) {
  const warehouse = Number(sql(`select id from stock_stock_location where name = 'Main Warehouse'`)[0]![0])
  const answer = await screen.call('POST', 'aos/stock-correction', { productId: product, stockLocationId: warehouse, reasonId: 1, status: 2, realQty })
  if (![200, 201].includes(answer.body.codeStatus) && !String(answer.body.messageStatus).startsWith('No stock correction needed')) throw new Error(`stock was not corrected: ${JSON.stringify(answer.body)}`)
}

/** Switches batch numbers of a product on, with at most so many pieces in a batch, or off. The setting of the company counts, and not the one of the product. */
export async function batches(screen: Session, code: string, most: number | undefined) {
  const [forCompany] = await screen.find('com.axelor.apps.base.db.ProductCompany', `self.product.code = '${code}'`, ['version'])
  const rule = most && await screen.save('com.axelor.apps.stock.db.TrackingNumberConfiguration', {
    name: `Batches of ${most}`, isProductionTrackingManaged: true, generateProductionAutoTrackingNbr: true, productionQtyByTracking: most,
    sequence: { id: Number(sql(`select sequence from stock_tracking_number_configuration where sequence is not null order by id limit 1`)[0]![0]) },
  })
  await screen.save('com.axelor.apps.base.db.ProductCompany', { id: forCompany.id, version: forCompany.version, trackingNumberConfiguration: rule ? { id: rule.id } : null })
}

let differing = 0

/** One line for each case: what was seen, and whether the statement in Loom says the same. */
export function check(statement: string, name: string, holds: boolean, saw: unknown, control = false) {
  if (!holds) differing++
  console.log(`CHECK ${JSON.stringify({ statement, case: name, holds, ...(control ? { control } : {}), saw })}`)
}

export function finish() {
  console.log(differing === 0 ? 'Every case is as described.' : `${differing} cases differ from the description.`)
  process.exitCode = differing === 0 ? 0 : 1
}
