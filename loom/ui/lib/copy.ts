// Answers what the UI asks from the files of src/export.ts, in place of the API. Only reads.

type Files = (name: string) => Promise<Record<string, any>>;

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
/** The API knows the forms of a word. Here, the start of it has to be enough. */
const stem = (word: string) => (word.length > 4 ? word.replace(/(ing|ed|es|s)$/, '') : word);

/** The starts of scenario IDs, if nothing else was typed: "192", "sc-19", or several. */
export const idsIn = (text: string): string[] => {
  const typed = text.trim().split(/[\s,]+/);
  return typed.every((w) => /^(sc-?)?\d+$/i.test(w)) ? typed.map((w) => `SC-${w.replace(/\D/g, '')}`) : [];
};

/** A scenario can be in several open proposals, so its proposed versions are told apart by them. */
export const keyOf = (x: any): string => (x.proposal ? `${x.id}/${x.proposal.id}` : x.id);

export async function answerFrom(files: Files, path: string): Promise<any> {
  const [address, rest = ''] = path.split('?') as [string, string?];
  const name = address.split('/')[1]!;
  const file = await files(name);
  const q = Object.fromEntries(new URLSearchParams(rest));
  const known = (key: string) => {
    if (!(key in file)) throw new Error('This is not part of the copy.');
    return file[key];
  };
  if (address !== `/${name}` || !['items', 'scenarios', 'proposals', 'points', 'needs'].includes(name)) return known(path);

  // Proposed versions are a list of their own, because a scenario can have one that counts as well.
  const proposed = name === 'scenarios' && q.state === 'proposed';
  const whose = q.concerns && ['points', 'needs'].includes(name) ? `${address}?concerns=${q.concerns}` : proposed ? `${address}?state=proposed` : address;
  const { total: _, found: everything, ...more } = known(whose);
  let found: any[] = everything;
  for (const link of ['process', 'module', 'product', 'team', 'domain', 'system', 'audience', 'concerns', 'inside']) {
    if (!q[link] || (whose !== address && !proposed)) continue;
    const ids: string[] = known(`${address}?${proposed ? 'state=proposed&' : ''}${link}=${q[link]}`);
    const byId = new Map(found.map((x) => [keyOf(x), x]));
    found = ids.flatMap((id) => byId.get(id) ?? []);
  }
  if (q.kind) found = found.filter((x) => x.kind === q.kind);
  if (q.looks_wrong) found = found.filter((x) => x.looks_wrong);
  if (q.state && name === 'proposals') found = found.filter((x) => ['draft', 'open'].includes(x.state) === (q.state === 'live'));
  else if (q.state && name === 'needs') found = found.filter((x) => (x.state === 'unanswered') === (q.state === 'unanswered'));
  else if (q.state) found = found.filter((x) => x.state === q.state);
  if (q.words && name === 'scenarios') {
    const wanted = wordsOf(q.words).map(stem);
    const proposals = proposed ? await files('proposals') : {};
    const ids = idsIn(q.words);
    const score = (x: any) => {
      if (ids.includes(x.id)) return 2000;
      if (ids.some((id) => x.id.startsWith(id))) return 1000;
      if (ids.length && /sc/i.test(q.words!)) return 0;
      const s = proposed ? proposals[`/proposals/${x.proposal.id}`].scenarios.find((y: any) => y.id === x.id).proposed : file[`/scenarios/${x.id}`];
      const title = wordsOf(x.title);
      const text = wordsOf([s.situation, ...s.statements.flatMap((t: any) => [t.when ?? '', t.then])].join(' '));
      return wanted.reduce((sum, w) => sum + (title.some((t) => t.startsWith(w)) ? 3 : 0) + (text.some((t) => t.startsWith(w)) ? 1 : 0), 0);
    };
    found = found.map((x) => ({ x, n: score(x) })).filter((s) => s.n > 0).toSorted((a, b) => b.n - a.n).map((s) => s.x);
  } else if (q.words) {
    const wanted = q.words.toLowerCase().split(/\s+/).filter(Boolean);
    const has = (text: string) => wanted.every((w) => text.toLowerCase().includes(w));
    const rank = (x: any) => (x.id.toLowerCase() === wanted.join(' ') ? 0 : x.name.toLowerCase().split(' / ').at(-1)!.startsWith(wanted.join(' ')) ? 1 : has(x.name) ? 2 : 3);
    found = found.filter((x) => has(`${x.id} ${x.name} ${name === 'items' ? x.description ?? '' : ''}`)).map((x) => ({ x, n: rank(x) })).toSorted((a, b) => (name === 'items' ? a.n - b.n : 0)).map((r) => r.x);
  }
  const skip = Number(q.skip ?? 0);
  // The API has shorter pages of proposals, see PROPOSALS there.
  return { ...more, total: found.length, found: found.slice(skip, skip + (name === 'proposals' ? 20 : 50)) };
}
