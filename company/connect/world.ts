// What the checks need around the connectors: start and stop them, and get between them and a system.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdtempSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { connect, createServer as createLine, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Consumer, Producer, stringDeserializers, stringSerializers } from '@platformatic/kafka'

export const folder = mkdtempSync(`${tmpdir()}/connect-`)

/** Passes everything on, until it is told to be silent or to lose an answer. */
export async function gateway(target: string) {
  const state = { silent: false, lose: undefined as undefined | ((from: IncomingMessage, body: string) => boolean), lost: 0,
    /** Answers with an error for these, without asking the system. */
    fail: undefined as undefined | ((from: IncomingMessage, body: string) => boolean), failed: 0 }
  const server = createServer(async (from, to) => {
    const parts: Buffer[] = []
    for await (const part of from) parts.push(part)
    const body = Buffer.concat(parts)
    if (state.silent) return from.socket.destroy()
    if (state.fail?.(from, body.toString())) {
      state.failed++
      return to.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"broken for this check"}')
    }
    const { hostname, port } = new URL(target)
    const next = request({ hostname, port, path: from.url, method: from.method, headers: { ...from.headers, host: `${hostname}:${port}` } }, (answer) => {
      // The system has done it by now. Only its answer does not arrive.
      if (state.lose?.(from, body.toString())) {
        state.lose = undefined
        state.lost++
        answer.resume()
        return from.socket.destroy()
      }
      to.writeHead(answer.statusCode!, answer.headers)
      answer.pipe(to)
    })
    next.on('error', () => from.socket.destroy())
    next.end(body)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return Object.assign(state, { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => { server.close(); server.closeAllConnections() } })
}

/** A line to a server that can go down and come back. The server behind it keeps running. */
export async function line(port: number) {
  const open = new Set<Socket>()
  const server = createLine((from) => {
    const to = connect(port, '127.0.0.1')
    for (const [one, other] of [[from, to], [to, from]] as const) {
      open.add(one)
      one.on('error', () => other.destroy()).on('close', () => { open.delete(one); other.destroy() })
      one.pipe(other)
    }
  })
  const up = (at = 0) => new Promise<void>((done) => server.listen(at, '127.0.0.1', done))
  await up()
  const at = (server.address() as AddressInfo).port
  return { at, down: () => new Promise<void>((done) => { server.close(() => done()); for (const socket of open) socket.destroy() }), up: () => up(at) }
}

/** Starts from now, with topics of its own, so nothing is left from an earlier run. */
export const fresh = () => {
  process.env.CONNECT_PREFIX = `checks-${Date.now()}-`
  return { CONNECT_SINCE: new Date().toISOString() }
}

const running = new Map<string, ChildProcess>()

export function start(name: string, settings: Record<string, string>) {
  const child = spawn(process.execPath, [`${import.meta.dirname}/src/main.ts`, name], { env: { ...process.env, CONNECT_DATA: folder, CONNECT_EVERY_MS: '1000', ...settings } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => appendFileSync(`${folder}/${name}.log`, text))
  running.set(name, child)
}

export async function stop(name: string) {
  const child = running.get(name)
  if (!child || child.exitCode !== null) return
  const ended = new Promise((done) => child.once('exit', done))
  child.kill('SIGTERM')
  const force = setTimeout(() => child.kill('SIGKILL'), 10_000)
  await ended
  clearTimeout(force)
}

export const stopAll = () => Promise.all([...running.keys()].map(stop))
process.on('exit', () => { for (const child of running.values()) child.kill('SIGKILL') })

/** All that a topic holds now, oldest first. */
export async function read(topic: string): Promise<{ key: string; message: any }[]> {
  const options = { clientId: 'checks', bootstrapBrokers: ['127.0.0.1:9092'] }
  const consumer = new Consumer({ ...options, groupId: `reads-${Date.now()}`, deserializers: stringDeserializers })
  const ends = (await consumer.listOffsets({ topics: [topic] })).get(topic)!
  let left = ends.filter((end) => end > 0n).length
  const found: { key: string; message: any; timestamp: bigint }[] = []
  if (left) {
    const stream = await consumer.consume({ topics: [topic], mode: 'earliest', autocommit: false })
    for await (const { key, value, partition, offset, timestamp } of stream) {
      found.push({ key, message: JSON.parse(value), timestamp })
      if (offset === ends[partition]! - 1n && --left === 0) break
    }
  }
  await consumer.close(true)
  return found.sort((a, b) => Number(a.timestamp - b.timestamp))
}

export async function send(topic: string, key: string, message: object) {
  const producer = new Producer({ clientId: 'checks', bootstrapBrokers: ['127.0.0.1:9092'], serializers: stringSerializers })
  await producer.send({ messages: [{ topic, key, value: JSON.stringify(message) }] })
  await producer.close()
}

/** What a connector set aside. */
export function aside(name: string): { key: string; reason: string }[] {
  const file = new DatabaseSync(`${folder}/${name}.sqlite`, { readOnly: true })
  const list = file.prepare('select key, reason from aside').all() as { key: string; reason: string }[]
  file.close()
  return list
}

export const retry = (name: string) => execFileSync(process.execPath, [`${import.meta.dirname}/src/main.ts`, name, 'retry'], { env: { ...process.env, CONNECT_DATA: folder, CONNECT_SINCE: '2026-01-01' } })

/** Waits for something to come true, and gives what was seen last either way. */
export async function until<T>(look: () => T | Promise<T>, right: (seen: T) => boolean, seconds = 60): Promise<T> {
  for (const end = Date.now() + seconds * 1000; ; await new Promise((done) => setTimeout(done, 700))) {
    const seen = await look()
    if (right(seen) || Date.now() > end) return seen
  }
}

/** Nothing should happen, so all there is to do is to wait longer than it would take. */
export const quiet = (ms = 6000) => new Promise((done) => setTimeout(done, ms))
