// What can go wrong when talking to a system, and what it means for a message.

/** The system did not answer, or not in a useful way. What was asked may have happened or not. Try again later. */
export class NoAnswer extends Error {}

/** The system answers, but breaks each time. After some tries this counts as refused, so one message cannot hold up all others for good. */
export class StillFailing extends NoAnswer {}

/** The system understood and said no. Trying again does not help until somebody changes something. */
export class Refused extends Error {}

/** Calls a system. Answers that say "not now" become NoAnswer. All others are for the caller to judge. */
export async function ask(url: string, init: RequestInit = {}): Promise<{ status: number; body: any; headers: Headers }> {
  let response: Response, text: string
  try {
    response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000), ...init })
    text = await response.text()
  } catch (error) {
    throw new NoAnswer(`${new URL(url).host} does not answer: ${(error as Error).cause ?? (error as Error).message}`)
  }
  if ([408, 425, 429, 502, 503, 504].includes(response.status)) throw new NoAnswer(`${new URL(url).host} answers ${response.status}`)
  let body: unknown = text
  try {
    body = text === '' ? null : JSON.parse(text)
  } catch { /* not JSON, keep the text */ }
  return { status: response.status, body, headers: response.headers }
}

export const short = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value) ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
