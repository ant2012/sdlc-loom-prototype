// Small helpers to use OpenLMIS the way its screens do, and to look into its database.
import { execFileSync } from 'node:child_process'

export const BASE = process.env.OPENLMIS_URL ?? 'http://127.0.0.1:8088'
const PROJECT = process.env.COMPOSE_PROJECT_NAME ?? 'loom-openlmis'

export type Answer = { status: number; body: any }

/** Someone who is signed in. All accounts of the demo data share one password. */
export class User {
  readonly name: string
  readonly #token: string

  private constructor(name: string, token: string) {
    this.name = name
    this.#token = token
  }

  static async signIn(name: string): Promise<User> {
    const query = new URLSearchParams({ grant_type: 'password', username: name, password: 'password' })
    const response = await fetch(`${BASE}/api/oauth/token?${query}`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from('user-client:changeme').toString('base64')}` },
    })
    if (!response.ok) throw new Error(`${name} cannot sign in: ${response.status}`)
    return new User(name, (await response.json()).access_token)
  }

  async call(method: string, path: string, body?: unknown, more: Record<string, string> = {}): Promise<Answer> {
    const response = await fetch(`${BASE}/api/${path}`, {
      method,
      headers: { authorization: `Bearer ${this.#token}`, 'content-type': 'application/json', ...more },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    let parsed: unknown = text
    try {
      parsed = text === '' ? null : JSON.parse(text)
    } catch { /* not JSON, keep the text */ }
    return { status: response.status, body: parsed }
  }

  get(path: string) {
    return this.call('GET', path)
  }

  async must(method: string, path: string, body?: unknown): Promise<any> {
    const answer = await this.call(method, path, body)
    if (answer.status >= 300) {
      throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 500)}`)
    }
    return answer.body
  }

  /** Submits or approves. While OpenLMIS is busy after a start, two of its own threads can collide. The same step works a moment later. */
  async step(path: string): Promise<any> {
    for (let left = 3; left > 0; left--) {
      const answer = await this.call('POST', path)
      if (answer.status < 300) return answer.body
      if (answer.status < 500 && !JSON.stringify(answer.body).includes('HibernateException')) break
      await pause(2000)
    }
    return this.must('POST', path)
  }
}

/** Rows of a query, for what the API does not show. The checks change nothing here unless they say so. */
export function sql(query: string): string[][] {
  const out = execFileSync(
    'docker',
    ['exec', `${PROJECT}-db-1`, 'psql', '-U', 'postgres', 'open_lmis', '-v', 'ON_ERROR_STOP=1', '-qAt', '-F', '\t', '-c', query],
    { encoding: 'utf8' },
  )
  return out.split('\n').filter((line) => line !== '').map((line) => line.split('\t'))
}

export function container(service: string) {
  return `${PROJECT}-${service}-1`
}

/** What a facility has of each product by its stock records, all batches together. */
export function stock(facility: string): Record<string, number> {
  const rows = sql(`
    select o.code, sum(now.stockonhand)
    from stockmanagement.stock_cards c
    join referencedata.facilities f on f.id = c.facilityid
    join (select distinct id, code from referencedata.orderables) o on o.id = c.orderableid
    join lateral (select stockonhand from stockmanagement.calculated_stocks_on_hand s
                  where s.stockcardid = c.id order by occurreddate desc, processeddate desc limit 1) now on true
    where f.code = '${facility}' group by 1 order by 1`)
  return Object.fromEntries(rows.map(([code, quantity]) => [code, Number(quantity)]))
}

/** Who was emailed about what since a moment. There is no mail server, so nothing leaves this computer. */
export function emails(since: string): string[] {
  return sql(`select distinct u.username || ': ' || coalesce(m.subject, '') from notification.notifications n
    join notification.notification_messages m on m.notificationid = n.id
    join referencedata.users u on u.id = n.userid
    where n.createddate > '${since}' order by 1`).map(([line]) => line)
}

export const now = () => sql('select now()')[0][0]

export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Fills in every line of a request, the way its form does. An urgent request starts empty, so its products are added first. */
export async function fill(user: User, id: string, figures: object | ((code: string) => object), add: string[] = []) {
  const request = await user.must('GET', `requisitions/${id}`)
  for (const orderable of request.availableFullSupplyProducts.filter((o: any) => add.includes(o.productCode))) request.requisitionLineItems.push({ orderable, skipped: false })
  for (const item of request.requisitionLineItems) {
    Object.assign(item, { requestedQuantity: 20, requestedQuantityExplanation: 'check', totalStockoutDays: 0 }, typeof figures === 'function' ? figures(item.orderable.productCode) : figures)
    // Columns that this form does not show have to stay empty.
    for (const [name, column] of Object.entries<any>(request.template.columnsMap)) if (!column.isDisplayed && name in item && name !== 'skipped') delete item[name]
    item.orderable = { id: item.orderable.id, meta: item.orderable.meta }
  }
  // Long lists that are not needed: the gateway takes 1 MB.
  Object.assign(request, { availableFullSupplyProducts: [], availableNonFullSupplyProducts: [], datePhysicalStockCountCompleted: request.processingPeriod.endDate })
  await user.must('PUT', `requisitions/${id}`, request)
}

/** The reasons that the stock record of the depot shows for goods from the factory. An administrator adds them once. */
export async function reasonsForGoods(admin: User) {
  const [[type]] = sql(`select typeid from referencedata.facilities where code = 'D001'`) as [[string]]
  const [[program]] = sql(`select id from referencedata.programs where code = 'PRG004'`) as [[string]]
  for (const [name, reasonType] of [['Finished goods', 'CREDIT'], ['Finished goods taken back', 'DEBIT']] as const) {
    if (sql(`select 1 from stockmanagement.stock_card_line_item_reasons where name = '${name}'`).length) continue
    const reason = await admin.must('POST', 'stockCardLineItemReasons', { name, reasonType, reasonCategory: 'ADJUSTMENT', isFreeTextAllowed: false, tags: [] })
    await admin.must('POST', 'validReasons', { program: { id: program }, facilityType: { id: type }, reason: { id: reason.id }, hidden: false })
  }
}

let differing = 0

/**
 * One line for each case: what was seen, and whether the statement in Loom says the same.
 * A control is the same steps without the doubtful part.
 */
export function check(statement: string, name: string, holds: boolean, saw: unknown, control = false) {
  if (!holds) differing++
  console.log(`CHECK ${JSON.stringify({ statement, case: name, holds, ...(control ? { control } : {}), saw })}`)
}

export function finish() {
  console.log(differing === 0 ? 'Every case is as described.' : `${differing} cases differ from the description.`)
  process.exitCode = differing === 0 ? 0 : 1
}

/** Uploads or lists files on the file server between OpenLMIS and a warehouse system. */
export function files(...command: string[]): string {
  return execFileSync('docker', ['exec', '-i', container('ftp'), 'sh', '-c', command.join('; ')], { encoding: 'utf8' })
}

/** Gives an account other roles. OpenLMIS works out the rights after its answer, and refuses a second change until then. The same change works a moment later. */
export async function changeRoles(admin: User, name: string, change: (roles: any[]) => any[]) {
  const path = `users/${sql(`select id from referencedata.users where username = '${name}'`)[0]![0]}`
  for (let left = 5; ; left--) {
    const user = await admin.must('GET', path)
    const answer = await admin.call('PUT', 'users', { ...user, roleAssignments: change(user.roleAssignments) })
    if (answer.status < 300) return
    if (answer.status < 500 || left === 0) throw new Error(`the roles of ${name} did not change: ${answer.status} ${JSON.stringify(answer.body)?.slice(0, 300)}`)
    await pause(2000)
  }
}

/** Lets an account enter batches, or no longer. An administrator does it once, with a role that has only this right. */
export async function mayEnterBatches(admin: User, name: string, may: boolean) {
  const role = (await admin.must('GET', 'roles')).find((r: any) => r.name === 'Enter batches')
    ?? await admin.must('POST', 'roles', { name: 'Enter batches', rights: await admin.must('GET', 'rights/search?name=LOTS_MANAGE') })
  await changeRoles(admin, name, (roles) => [...roles.filter((r) => r.roleId !== role.id), ...(may ? [{ roleId: role.id }] : [])])
}
