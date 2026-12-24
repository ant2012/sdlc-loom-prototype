// Writes everything the UI reads into JSON files, for a read-only copy that needs no server. See ui/lib/copy.ts.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

type Ask = (path: string) => Promise<any>;

/** Every answer by its address. Lists are complete, and lists for one item hold only IDs. */
export async function exportAll(ask: Ask) {
  const files: Record<string, Record<string, unknown>> = {};
  const keep = (path: string, answer: unknown) => { (files[path.split(/[/?]/)[1]!] ??= {})[path] = answer; };
  const all = async (path: string) => {
    const first = await ask(path);
    while (first.found.length < first.total) {
      const { found } = await ask(`${path}${path.includes('?') ? '&' : '?'}skip=${first.found.length}`);
      if (!found.length) break;
      first.found.push(...found);
    }
    return first;
  };
  const each = async <T>(list: T[], run: (x: T) => Promise<void>) => {
    const left = [...list];
    await Promise.all(Array.from({ length: 6 }, async () => { for (let x; (x = left.shift()) !== undefined;) await run(x); }));
  };

  const items: { id: string; kind: string }[] = (await all('/items')).found;
  const of = (...kinds: string[]) => items.filter((i) => kinds.includes(i.kind)).map((i) => i.id);
  const one = async (path: string) => keep(path, await ask(path));
  const list = async (path: string) => keep(path, await all(path));
  const ids = async (path: string) => keep(path, (await all(path)).found.map((x: any) => x.id));

  await each(['/items', '/scenarios', '/proposals', '/points', '/needs', '/questions', '/gaps', '/not-covered', ...['business', 'systems', 'people'].map((v) => `/tree?view=${v}`)], list);
  await one('/summary');
  await each(items, async ({ id, kind }) => {
    await one(kind === 'scenario' ? `/scenarios/${id}` : kind === 'proposal' ? `/proposals/${id}` : `/items/${id}`);
    await one(`/summary?about=${id}`);
  });
  await each(of('domain', 'system', 'team', 'process', 'module'), (id) => list(`/tree?under=${id}`));
  await each(of('process', 'module', 'product', 'team'), (id) => ids(`/scenarios?${items.find((i) => i.id === id)!.kind}=${id}`));
  await each(of('person', 'team'), async (id) => {
    await one(`/attention/${id}`);
    await ids(`/scenarios?concerns=${id}`);
    await ids(`/proposals?concerns=${id}`);
    await list(`/points?concerns=${id}`);
    await list(`/needs?concerns=${id}`);
  });
  // The visitor starts as someone for whom there is something to see.
  const busy = of('person').toSorted((a, b) => (files.attention![`/attention/${b}`] as any).to_approve.length - (files.attention![`/attention/${a}`] as any).to_approve.length);
  files.about = { at: new Date().toISOString(), person: busy[0] };
  return files;
}

/** Leaves out single statements, such as possible security holes that nobody should read before they are fixed. `held` has lines like "SC-12 V3", or "SC-12" for only what the author of a scenario looked for. */
export function holdBack(files: Record<string, Record<string, unknown>>, held: string[]) {
  const texts = new Set<string>();
  const scenarios = new Set<string>();
  for (const line of held) {
    const [id, key] = line.split(/\s+/) as [string, string?];
    const scenario = files.scenarios?.[`/scenarios/${id}`] as any;
    const statement = scenario?.statements.find((s: any) => s.key === key);
    if (!scenario || (key && !statement)) throw new Error(`There is no statement ${line}.`);
    scenarios.add(id);
    if (!key) continue;
    for (const text of [statement.then, ...(statement.looks_wrong ?? []).map((w: any) => w.why)]) texts.add(text);
  }
  const hidden = (x: any) => x && typeof x === 'object' && (texts.has(x.then) || texts.has(x.why));
  const clean = (x: any, inside = false): any => {
    if (Array.isArray(x)) return x.filter((y) => !hidden(y)).map((y) => clean(y, inside));
    if (!x || typeof x !== 'object') return x;
    // What the author looked for names the same cases in other words.
    const about = inside || scenarios.has(x.id);
    return Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'checked' || !about).map(([k, v]) => [k, clean(v, about)]));
  };
  const cleaned = clean(files) as typeof files;
  const left = JSON.stringify(cleaned);
  for (const text of texts) if (left.includes(JSON.stringify(text).slice(1, -1))) throw new Error(`Still in the copy: ${text}`);
  return cleaned;
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  const [folder = 'dist/site/data', from = `http://127.0.0.1:${process.env.LOOM_API_PORT ?? 4100}/api`] = process.argv.slice(2);
  const all = await exportAll(async (path) => {
    const response = await fetch(from + path);
    if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
    return response.json();
  });
  // The list is not in the repository: it would say where to look.
  const list = process.env.LOOM_HOLD_BACK;
  const held = list ? (await readFile(list, 'utf8')).split('\n').map((l) => l.trim()).filter(Boolean) : [];
  const files = holdBack(all, held);
  if (held.length) console.log(`${held.filter((l) => /\s/.test(l)).length} statements are held back`);
  await mkdir(folder, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    const text = JSON.stringify(content);
    await writeFile(`${folder}/${name}.json`, text);
    console.log(`${name.padEnd(12)} ${String(Object.keys(content).length).padStart(5)} answers ${(text.length / 1000).toFixed(0).padStart(6)} kB`);
  }
}
