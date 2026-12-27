// What the checks of both products share: the accounts, the factory, and requests of a clinic.
import { Session, setStock, sql as inAxelor } from '../axelor/api.ts'
import { User, fill, reasonsForGoods, sql } from '../openlmis/api.ts'
import { until } from './world.ts'

export const PRODUCTS = [
  { number: 'EQPT-0004', shop: 'BOX-1', clinics: { asked: 'safetybox', kept: 'ACM-SAFETYBOX-1234' } },
  { number: 'EQPT-0002', shop: 'SYR-5', clinics: { asked: 'syringe5ml', kept: 'ACM-SYRINGE5ML-1234' } },
]
export const one = (query: string) => sql(query)[0]![0]!
export const idOf = (table: string, code: string) => one(`select id from referencedata.${table} where code = '${code}'`)
export const [vaccines, post, depot] = [idOf('programs', 'PRG004'), idOf('facilities', 'N007'), idOf('facilities', 'D001')]
export const [admin, nurse, manager] = [await User.signIn('admin'), await User.signIn('vnurse1'), await User.signIn('divo1')]
await reasonsForGoods(admin)
// Otherwise requests to this depot become orders at the moment of the approval.
const place = await admin.must('GET', `facilities/${depot}`)
for (const p of place.supportedPrograms) p.supportLocallyFulfilled = false
await admin.must('PUT', `facilities/${depot}`, place)

export const screen = await Session.signIn()
export const press = (id: number, button: string, more = {}) => screen.press(`action-manuf-order-method-${button}`, { id, ...more })
export const make = async (id: number) => { for (const button of ['plan', 'start', 'finish']) await press(id, button) }
export const takeBack = (id: number) => press(id, 'cancel', { cancelReason: { id: Number(inAxelor('select min(id) from base_cancel_reason')[0]![0]) } })
export const inFactory = (code: string) => Number(inAxelor(`select id from base_product where code = '${code}'`)[0]![0])
for (const [part] of inAxelor(`select distinct l.product from production_bill_of_material_line l join base_product p on p.default_bill_of_material = l.bill_of_material_parent where p.code in ('EQPT-0004', 'EQPT-0002')`)) await setStock(screen, Number(part), 1000)

inAxelor(`update production_manuf_order set import_id = 'earlier-${Date.now()}/' || import_id where import_id like 'shop/%' or import_id like 'clinics/%'`)

export type Row = { id: number; product: string; state: number; quantity: number }
export const made = (from: string): Row[] => inAxelor(`
  select o.id, p.code, o.status_select, o.qty::float from production_manuf_order o join base_product p on p.id = o.product where o.import_id like '${from}/%' order by o.id`)
  .map(([id, product, state, quantity]) => ({ id: Number(id), product: product!, state: Number(state), quantity: Number(quantity) }))
export const plannedFor = (from: string, count: number) => until(() => made(from), (rows) => rows.filter((r) => r.state === 3).length === count)
export const seen = (look: () => number | Promise<number>, quantity: number) => until(look, (now) => now === quantity)

export async function ask(user = nurse, clinic = post) {
  const { id } = await user.must('POST', `requisitions/initiate?program=${vaccines}&facility=${clinic}&emergency=false`)
  await fill(user, id, {})
  await user.step(`requisitions/${id}/submit`)
  return id as string
}
