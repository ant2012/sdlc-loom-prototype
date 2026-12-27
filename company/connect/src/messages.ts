// The three contracts between the systems. Each message holds what counts now, never a difference,
// so it does no harm when one arrives twice or is skipped for a newer one.

export type Customer = 'shop' | 'clinics'

/** What an online order or a request of a clinic needs from production. */
export type Need = {
  from: Customer
  number: string
  /** How people know it. */
  name: string
  /** When it changed in its system. The newest counts. */
  at: string
  /** Quantities by product number. What is missing here is not needed any more. */
  products: Record<string, number>
  /** Has to be made before the rest. Left out if not. */
  urgent?: boolean
}

/** Goods that went into the stock of the factory at once. If they are taken back, the quantity is 0. */
export type Goods = {
  id: string
  for: { from: Customer; number: string }
  product: string
  quantity: number
  /** Number of the production order. */
  made_in: string
  /** The number that the factory gave this batch. Left out if it gave none. */
  batch?: string
  at: string
}

/** A prefix keeps trials apart from each other. */
const prefix = process.env.CONNECT_PREFIX ?? ''
export const topics = { shop: `${prefix}online-orders`, clinics: `${prefix}clinic-requests`, goods: `${prefix}finished-goods` }

const isText = (value: unknown) => typeof value === 'string' && value !== ''
const isTime = (value: unknown) => isText(value) && !Number.isNaN(Date.parse(value as string))
const isQuantity = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isCustomer = (value: unknown) => value === 'shop' || value === 'clinics'

export const isNeed = (m: any): m is Need =>
  isCustomer(m?.from) && isText(m.number) && isText(m.name) && isTime(m.at) &&
  typeof m.products === 'object' && m.products !== null && Object.values(m.products).every(isQuantity) &&
  (m.urgent === undefined || typeof m.urgent === 'boolean')

export const isGoods = (m: any): m is Goods =>
  isText(m?.id) && isCustomer(m.for?.from) && isText(m.for.number) && isText(m.product) && isQuantity(m.quantity) && isText(m.made_in) && isTime(m.at) &&
  (m.batch === undefined || isText(m.batch))
