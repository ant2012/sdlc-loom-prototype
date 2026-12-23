// Talking to the API, and the small pieces every page uses.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export type Brief = { id: string; name: string };

export const Me = createContext<string>('');
/** Told after every action, so the count in the menu stays right. */
export const Changed = createContext<() => void>(() => {});

export async function call(path: string, me?: string, body?: unknown): Promise<any> {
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

export function Pages({ from, children, none }: { from: ReturnType<typeof usePages>; children: (found: any[]) => ReactNode; none: string }) {
  const [busy, setBusy] = useState(false);
  const left = from.total - from.found.length;
  if (from.loading) return <p className="quiet">Loading…</p>;
  return (
    <>
      {from.found.length > 0 ? children(from.found) : !from.error && <p className="quiet">{none}</p>}
      {from.error && <p className="alert">{from.error}</p>}
      {left > 0 && <button className="more" disabled={busy} onClick={async () => { setBusy(true); await from.next(); setBusy(false); }}>Show more, {left.toLocaleString()} left</button>}
    </>
  );
}

/** The first few of a list that is already here, and the rest when asked. */
export function First({ list, n = 8, children }: { list: any[]; n?: number; children: (list: any[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <>{children(all ? list : list.slice(0, n))}{!all && list.length > n && <button className="more" onClick={() => setAll(true)}>Show all {list.length.toLocaleString()}</button>}</>;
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

export const Chips = ({ label, options, value, set }: { label: string; options: [value: string, label: string][]; value: string; set: (v: string) => void }) => (
  <div className="chips" role="group" aria-label={label}>{options.map(([v, text]) => <button key={v} aria-pressed={v === value} onClick={() => set(v)}>{text}</button>)}</div>
);

/** Finds one item among any number, by typing a part of its name or ID. */
export function Finder({ kind, label, pick, close }: { kind?: string; label: string; pick: (item: any) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const words = useSettled(text);
  const items = useApi(`/items?${new URLSearchParams({ ...(kind && { kind }), ...(words && { words }) })}`);
  const [shown, setShown] = useState<{ total: number; found: any[] }>();
  useEffect(() => dialog.current?.showModal(), []);
  // The earlier results stay until the new ones are there.
  useEffect(() => { if (items.data) { setShown(items.data); setAt(0); } }, [items.data]);
  const found = (shown?.found ?? []).filter((i) => i.kind !== 'decision').slice(0, 9);
  const choose = (i: any) => { if (i) { pick(i); close(); } };
  return (
    <dialog ref={dialog} className="search" aria-label={label} onClose={close} onClick={(e) => e.target === dialog.current && close()}>
      <input autoFocus id="go" role="combobox" aria-expanded="true" aria-controls="found" aria-activedescendant={found[at] && `found-${at}`} aria-label={label} placeholder={label} value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, found.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
          // Not before the results belong to what was typed.
          if (e.key === 'Enter') { e.preventDefault(); if (words === text.trim() && items.data === shown) choose(found[at]); }
        }} />
      <ul id="found" role="listbox">{found.map((i, n) => (
        <li key={i.id} id={`found-${n}`} role="option" aria-selected={n === at} onMouseMove={() => n !== at && setAt(n)} onClick={() => choose(i)}><span>{i.name}</span><span className="quiet">{i.kind} {i.id}</span></li>
      ))}</ul>
      {shown && !found.length && <p className="quiet hint">Nothing has this name</p>}
      {shown && shown.total > found.length && found.length > 0 && <p className="quiet hint">{shown.total.toLocaleString()} match. Type more to narrow it down.</p>}
      {items.error && <p className="alert">{items.error}</p>}
    </dialog>
  );
}

export function Loaded({ from, children }: { from: ReturnType<typeof useApi>; children: (data: any) => ReactNode }) {
  if (from.error) return <p className="alert">{from.error}</p>;
  return from.data === undefined ? <p className="quiet">Loading…</p> : <>{children(from.data)}</>;
}

export const words = (value: string) => value.replaceAll('_', ' ');

const pages: Record<string, string> = { SC: 'scenarios', PP: 'proposals' };
export const pageOf = (id: string) => pages[id.split('-')[0]] ?? 'items';
export const Ref = ({ to, plain }: { to: Brief; plain?: boolean }) => (
  <a href={`#/${pageOf(to.id)}/${to.id}`}>{!plain && <span className="id">{to.id}</span>}{to.name}</a>
);
export const Refs = ({ list, plain }: { list: Brief[]; plain?: boolean }) => (
  list.length ? <ul className="refs">{list.map((i) => <li key={i.id}><Ref to={i} plain={plain} /></li>)}</ul> : <span className="quiet">None</span>
);

const tones: Record<string, string> = {
  in_effect: 'good', approved: 'good', full: 'good', agreed: 'good', not_affected: 'good', matches: 'good',
  verified: 'good', released: 'good', ready: 'good', answered_by_scenario: 'good', declined: '', unanswered: 'warn', outdated: 'warn', switched_off: 'warn',
  objected: 'bad', contradicted: 'bad', affected: 'bad', differs: 'bad',
  cannot_tell: 'warn', not_assessed: 'warn', missing: 'warn', open: 'warn', proposed: 'warn', none: 'warn',
};
const labels: Record<string, string> = {
  full: 'proven', from_source: 'read from source', none: 'no evidence', contradicted: 'contradicted', outdated: 'to be proven again',
};
export const Tag = ({ value, evidence }: { value: string; evidence?: boolean }) => (
  <span className={`tag ${tones[value] ?? ''}`}>{evidence ? labels[value] : words(value)}</span>
);

/** One more thing to say in the form of an action. With `kind`, an item to find; with `options`, a choice. */
export type Field = { name: string; label: string; kind?: string; options?: [value: string, label: string][]; date?: boolean; optional?: boolean };

/** A button that asks for what is needed, and shows a refusal of the rules next to it. */
export function Action({ label, path, body = {}, reason, required, fields = [], done, main }: {
  label: string; path: string; body?: object; reason?: string; required?: boolean; fields?: Field[]; done: () => void; main?: boolean;
}) {
  const me = useContext(Me);
  const changed = useContext(Changed);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [more, setMore] = useState<Record<string, any>>({});
  const [finding, setFinding] = useState<Field>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      await call(path, me, { ...body, ...(reason && text.trim() && { [reason]: text.trim() }),
        ...Object.fromEntries(fields.flatMap((f) => (more[f.name] ? [[f.name, more[f.name].id ?? more[f.name]]] : []))) });
      setOpen(false);
      setText('');
      setMore({});
      done();
      changed();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <span className="action">
      {open ? (
        <form onSubmit={(e) => { e.preventDefault(); void run(); }}>
          {fields.map((f) => (f.kind
            ? <button key={f.name} type="button" onClick={() => setFinding(f)}>{more[f.name]?.name ?? `${f.label}…`}</button>
            : f.options ? <select key={f.name} aria-label={f.label} value={more[f.name] ?? ''} onChange={(e) => setMore({ ...more, [f.name]: e.target.value })}>
              <option value="">{f.label}</option>{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              : <input key={f.name} type={f.date ? 'date' : 'text'} aria-label={f.label} title={f.label} placeholder={f.label} value={more[f.name] ?? ''} onChange={(e) => setMore({ ...more, [f.name]: e.target.value })} />))}
          {reason && <textarea autoFocus aria-label={`${label}: ${reason}`} placeholder={required ? { words: 'In their own words' }[reason] ?? 'Say why' : 'Add a note, if you like'} value={text} onChange={(e) => setText(e.target.value)} />}
          <button className="main" disabled={busy || (required && !text.trim()) || fields.some((f) => !f.optional && !more[f.name])}>{label}</button>
          <button type="button" onClick={() => { setOpen(false); setError(''); }}>Cancel</button>
        </form>
      ) : <button className={main ? 'main' : ''} disabled={busy} onClick={() => (reason || fields.length ? setOpen(true) : void run())}>{label}</button>}
      {finding && <Finder kind={finding.kind || undefined} label={finding.label} pick={(i) => setMore((m) => ({ ...m, [finding.name]: i }))} close={() => setFinding(undefined)} />}
      {error && <span className="alert" role="alert">{error}</span>}
    </span>
  );
}

export const Section = ({ title, children, count }: { title: string; children: ReactNode; count?: number }) => (
  <section><h2>{title}{count !== undefined && <span className="count">{count}</span>}</h2>{children}</section>
);

export const Link = ({ to }: { to: string }) => (
  /^https?:\/\//.test(to) ? <a href={to} target="_blank" rel="noreferrer">{to.replace(/^https?:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\//, '')}</a> : <>{to}</>
);

export const when = (at: string) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const Avatar = ({ name, state = '' }: { name: string; state?: string }) => (
  <span className={`avatar ${state}`} aria-hidden="true">{name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
);

const shapes: Record<string, string> = {
  loom: 'M5 4v16M12 4v16M19 4v16M3 8h6M15 8h6M8 14h8',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5',
  inbox: 'M4 13l2.5-8h11L20 13v6H4zM4 13h5l1.5 3h3L15 13h5',
  proposals: 'M7 4v16M7 6h10l-2 3.500 2 3.500H7',
  scenarios: 'M6 4h12v16H6zM9 8.500h6M9 12h6M9 15.500h3',
  teams: 'M9 5a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7M3 20c0-3.500 2.500-5.500 6-5.500s6 2 6 5.500M16 5.500a3 3 0 0 1 0 6M17.500 14.800c2.200.6 3.500 2.400 3.500 5.200',
  points: 'M12 4l9 16H3zM12 10v4.500M12 17.300h.01',
  needs: 'M4 5h16v11H11l-5 4v-4H4zM8 9h8M8 12h5',
  open: 'M9 6l6 6-6 6',
  company: 'M4 20V8l8-4 8 4v12zM9 20v-5h6v5M9 11h.01M15 11h.01',
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={shapes[name]} /></svg>
);
