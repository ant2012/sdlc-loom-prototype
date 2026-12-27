// What every connector does: tell others what changed in its system, and do what messages of others ask for.
import type { Memory } from './memory.ts'
import { NoAnswer, Refused, StillFailing } from './trouble.ts'

export type Publish = (topic: string, key: string, message: object) => Promise<void>
export type Incoming = { topic: string; key: string; message: unknown }

export interface Connector {
  name: string
  /** Topics it reads. */
  listens: string[]
  /** Looks for news in its system. */
  look(publish: Publish): Promise<void>
  /** Does what a message asks for. It is called again for the same message after NoAnswer, so it has to look first what is done already. */
  act(topic: string, message: unknown): Promise<void>
}

/** Sends a message if what it says is new. Sent first and remembered after: a stop in between sends it twice, and never not at all. */
export async function tell(memory: Memory, publish: Publish, topic: string, key: string, message: { at: string }, unknownBefore = true) {
  const { at: _, ...says } = message
  const now = JSON.stringify(says)
  const before = memory.get<string>(`told ${topic}`, key)
  if (before === now || (before === undefined && !unknownBefore)) return
  await publish(topic, key, message)
  memory.set(`told ${topic}`, key, now)
}

export const log = (name: string, text: string) => console.log(`${new Date().toISOString()} ${name}: ${text}`)

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((done) => {
  if (signal.aborted) return done()
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); done() }, { once: true })
})

const TRIES = 8

/** A system that does not answer holds up its own messages until it does. One that refuses gets the next message. */
export async function receive(connector: Connector, memory: Memory, { topic, key, message }: Incoming, signal: AbortSignal, pause = 2000): Promise<boolean> {
  for (let tries = 1; !signal.aborted; tries++) {
    try {
      await connector.act(topic, message)
      memory.settle(topic, key)
      return true
    } catch (error) {
      if (error instanceof Refused || (error instanceof StillFailing && tries >= TRIES)) {
        memory.putAside(topic, key, message, error.message)
        log(connector.name, `set aside ${topic} ${key}: ${error.message}`)
        return true
      }
      // Anything unexpected is treated like no answer: nothing gets lost, and the log says why it stands still.
      if (tries === 1 || tries % 30 === 0) log(connector.name, `waits with ${topic} ${key}: ${error instanceof NoAnswer ? error.message : (error as Error).stack}`)
      await wait(Math.min(pause * tries, 15_000), signal)
    }
  }
  return false
}

export async function run(connector: Connector, memory: Memory, publish: Publish, incoming: AsyncIterable<Incoming & { done: () => Promise<void> }>, signal: AbortSignal, every = 3000) {
  // One thing at a time in the receiving system, also when something is tried again.
  let busy: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(act: () => Promise<T>): Promise<T> => {
    const next = busy.then(act)
    busy = next.catch(() => undefined)
    return next
  }
  const looking = (async () => {
    let quiet = true
    while (!signal.aborted) {
      try {
        await connector.look(publish)
        if (!quiet) log(connector.name, 'reads its system again')
        quiet = true
      } catch (error) {
        if (quiet) log(connector.name, `cannot read its system: ${error instanceof NoAnswer ? error.message : (error as Error).stack}`)
        quiet = false
      }
      for (const { topic, key, message } of memory.toTryAgain()) {
        await inTurn(() => receive(connector, memory, { topic, key, message }, signal))
      }
      await wait(every, signal)
    }
  })()
  for await (const next of incoming) {
    if (!(await inTurn(() => receive(connector, memory, next, signal)))) break
    await next.done()
  }
  await looking
}
