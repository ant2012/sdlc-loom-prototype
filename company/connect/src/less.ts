// Beside OpenLMIS: tells a clinic by email when it gets less than it asked for. It changes nothing in OpenLMIS.
import type { Connector } from './connector.ts'
import type { Memory } from './memory.ts'

type Clinic = { code: string; name: string }
export type Decision = {
  clinic: Clinic
  /** Who asked, for which program and period. */
  name: string
  /** When it got its last approval. */
  approved: string | undefined
  lines: { code: string; name: string; asked: number; approved: number; remark?: string }[]
}
export type Delivery = { clinic: Clinic; name: string; shipped: string; lines: { code: string; name: string; ordered: number; sent: number }[] }

export interface Supply {
  /** Requests with their last approval, changed since a moment. */
  approvedSince(moment: Date): AsyncIterable<{ id: string; changed: string }>
  decision(id: string): Promise<Decision>
  /** Orders that a depot recorded as shipped. */
  shipped(): AsyncIterable<string>
  delivery(id: string): Promise<Delivery>
}
export type SendTo = (to: string, subject: string, text: string) => Promise<void>

/** The codes are those that clinics ask with. */
export function clinicMessages(supply: Supply, memory: Memory, codes: string[], since: Date, addressOf: (clinic: string) => string | undefined, support: string, send: SendTo): Connector {
  const ours = (line: { code: string }) => codes.includes(line.code)

  async function tell({ code, name }: Clinic, subject: string, lines: string[], end: string) {
    const to = addressOf(code)
    const first = to ? [] : [`There is no address for ${code} ${name} on the list, so this comes to you. Please tell the clinic, and add its address.`]
    await send(to ?? support, subject, [...first, `${subject}:`, lines.join('\n'), end].join('\n\n'))
  }

  /** Each one once. If one cannot be told, the others still are, and it is tried again the next time. */
  async function each(kind: string, ids: AsyncIterable<string>, handle: (id: string) => Promise<void>) {
    let trouble: unknown
    for await (const id of ids) {
      if (memory.get(kind, id)) continue
      try {
        await handle(id)
        memory.set(kind, id, true)
      } catch (error) {
        trouble ??= error
      }
    }
    return trouble
  }

  return {
    name: 'less',
    listens: [],

    async look() {
      const approved = async function* () { for await (const { id } of supply.approvedSince(since)) yield id }
      const troubles = [
        await each('approved', approved(), async (id) => {
          const { clinic, name, approved, lines } = await supply.decision(id)
          const less = lines.filter((l) => ours(l) && l.approved < l.asked)
          if (!approved || Date.parse(approved) < since.getTime() || !less.length) return
          await tell(clinic, `Less was approved than asked for. ${name}`,
            less.map((l) => `${l.name}: ${l.asked} asked for, ${l.approved || 'none'} approved.${l.remark ? ` Remark: ${l.remark}` : ''}`), 'The whole request is in OpenLMIS.')
        }),
        await each('shipped', supply.shipped(), async (id) => {
          const { clinic, name, shipped, lines } = await supply.delivery(id)
          const less = lines.filter((l) => ours(l) && l.sent < l.ordered)
          if (Date.parse(shipped) < since.getTime() || !less.length) return
          await tell(clinic, `The depot sends less than was approved. ${name}`,
            less.map((l) => `${l.name}: ${l.ordered} approved, ${l.sent || 'none'} on their way.`), 'The rest does not follow.')
        }),
      ].filter((t) => t !== undefined)
      if (troubles.length) throw troubles[0]
    },

    async act() {},
  }
}
