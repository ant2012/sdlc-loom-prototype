// Talking to the API, and what is remembered between visits.
import { createContext, useCallback, useEffect, useState } from 'react';

import { answerFrom } from './copy';

/** Whether this is a copy without a server, as on GitHub Pages. */
export const copied = import.meta.env.MODE === 'site';
const loaded = new Map<string, Promise<any>>();
export const file = (name: string): Promise<any> => {
  if (!loaded.has(name)) loaded.set(name, fetch(`./data/${name}.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('This part of the copy could not be loaded.')))));
  return loaded.get(name)!;
};

export type Brief = { id: string; name: string };

export const Me = createContext<string>('');
/** Told after every action, so the count in the menu stays right. */
export const Changed = createContext<() => void>(() => {});

export async function call(path: string, me?: string, body?: unknown): Promise<any> {
  if (copied) return answerFrom(file, path);
  const response = await fetch(`/api${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-loom-person': me ?? '' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

/** Loads something, and loads it again after an action. */
export function useApi(path: string) {
  const [state, set] = useState<{ path?: string; data?: any; error?: string }>({});
  const reload = useCallback(() => {
    let current = true;
    call(path).then((data) => current && set({ path, data }), (e) => current && set({ path, error: e.message }));
    return () => { current = false; };
  }, [path]);
  useEffect(reload, [reload]);
  return { data: state.path === path ? state.data : undefined, error: state.path === path ? state.error : undefined, reload };
}

/** A long list, read page by page. */
export function usePages(path: string) {
  const first = useApi(path);
  const [more, setMore] = useState<{ path: string; found: any[]; total: number; error?: string }>();
  const mine = more?.path === path && first.data ? more : undefined;
  const found: any[] = [...(first.data?.found ?? []), ...(mine?.found ?? [])];
  const next = async () => {
    try {
      const page = await call(`${path}${path.includes('?') ? '&' : '?'}skip=${found.length}`);
      setMore((m) => ({ path, total: page.total, found: [...(m?.path === path ? m.found : []), ...page.found] }));
    } catch (e) {
      setMore((m) => ({ path, total: first.data.total, found: m?.path === path ? m.found : [], error: (e as Error).message }));
    }
  };
  return { loading: !first.data && !first.error, error: first.error ?? mine?.error, total: (first.data?.total ?? 0) as number, found, next };
}

/** Follows typing after a short pause, so not every letter asks the server. */
export function useSettled(text: string) {
  const [settled, set] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => set(text), 180);
    return () => clearTimeout(timer);
  }, [text]);
  return settled.trim();
}

/** A choice that is kept for the next visit. */
export function useKept(key: string, start: string) {
  const [value, set] = useState(localStorage.getItem(key) ?? start);
  return [value, (v: string) => { localStorage.setItem(key, v); set(v); }] as const;
}

export const words = (value: string) => value.replaceAll('_', ' ');
export const when = (at: string) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;

const plurals: Record<string, string> = { process: 'processes', person: 'people' };
export const plural = (kind: string) => plurals[kind] ?? `${kind}s`;

const pages: Record<string, string> = { SC: 'scenarios', PP: 'proposals' };
export const linkTo = (id: string) => `#/${pages[id.split('-')[0]!] ?? 'items'}/${id}`;
/** A scenario as a proposal would change it. */
export const versionOf = (scenario: string, proposal: string) => `${linkTo(scenario)}/${proposal}`;
