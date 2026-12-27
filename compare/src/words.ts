// What the statements say, from a Loom that runs, or from its published copy.
import { readFile } from 'node:fs/promises';
import type { Words } from './compare.ts';

type Scenario = { id: string; statements: { key: string; when?: string; then: string }[] };

/** `from` is the address of Loom, or of the file `data/scenarios.json` of a copy, here or on the web. */
export async function readWords(from: string, statements: string[]): Promise<Words> {
  const get = async (address: string) => {
    if (!/^https?:/.test(address)) return JSON.parse(await readFile(address, 'utf8'));
    const response = await fetch(address);
    if (!response.ok) throw new Error(`${address}: ${response.status}`);
    return response.json() as Promise<any>;
  };
  const copy = from.endsWith('.json') || !/^https?:/.test(from) ? await get(from) : undefined;
  const words: Words = new Map();
  for (const id of new Set(statements.map((s) => s.split(' ')[0]!))) {
    const scenario: Scenario | undefined = copy ? copy[`/scenarios/${id}`] : await get(`${from.replace(/\/$/, '')}/api/scenarios/${id}`);
    if (!scenario) throw new Error(`${from} has no scenario ${id}.`);
    for (const s of scenario.statements) words.set(`${id} ${s.key}`, s.when ? `${s.when}: ${s.then}` : s.then);
  }
  return words;
}
