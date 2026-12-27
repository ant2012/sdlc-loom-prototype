// What the checks need around the connectors: start and stop them, and get between them and a system.
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdtempSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'

export const folder = mkdtempSync(`${tmpdir()}/connect-`)

/** Passes everything on, until it is told to be silent or to lose an answer. */
export async function gateway(target: string) {
  const state = { silent: false, lose: undefined as undefined | ((from: IncomingMessage, body: string) => boolean), lost: 0 }
  const server = createServer(async (from, to) => {
    const parts: Buffer[] = []
    for await (const part of from) parts.push(part)
    const body = Buffer.concat(parts)
    if (state.silent) return from.socket.destroy()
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

/** Waits for something to come true, and gives what was seen last either way. */
export async function until<T>(look: () => T | Promise<T>, right: (seen: T) => boolean, seconds = 60): Promise<T> {
  for (const end = Date.now() + seconds * 1000; ; await new Promise((done) => setTimeout(done, 700))) {
    const seen = await look()
    if (right(seen) || Date.now() > end) return seen
  }
}

/** Nothing should happen, so all there is to do is to wait longer than it would take. */
export const quiet = (ms = 6000) => new Promise((done) => setTimeout(done, ms))
