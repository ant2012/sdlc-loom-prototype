// Diagrams, drawn from what a scenario says about its variations and about what comes next. Nobody draws them by hand, so they cannot say something else than the text.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import * as dagre from '@dagrejs/dagre';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { linkTo, many, named, useKept } from '@/lib/api';
import { Glyph, kindIcons } from '@/icons';
import { Box, Choice, Quiet, Ref, Section, Wrong } from '@/parts';

// ---- One product ----

/** The choice stays from the process to its scenarios. It is there only where products differ. */
function useProduct(products?: { id: string; name: string }[]) {
  const [kept, set] = useKept('loom-product', '');
  const product = products?.find((p) => p.id === kept);
  const choice = products && products.length > 1 && <Choice label="Product" options={[['', 'any product'], ...products.map((p): [string, string] => [p.id, p.name])]} value={product?.id ?? ''} set={set} />;
  return { product, choice };
}

const isFor = (x: { only_for: { id: string }[] }, product: string) => x.only_for.some((p) => p.id === product);

// ---- One scenario ----

const wrongIn = (list: any[]) => list.filter((s) => s.looks_wrong?.length).length;
const seen = (s: any) => s.evidence?.some((e: any) => e.result === 'matches' && !e.with_stand_in);

export const LeadsTo = ({ s }: { s: any }) => s.leads_to?.length > 0 && (
  <ul className="grid gap-0.5">{s.leads_to.map((n: any) => <li key={n.id} className="flex items-start gap-1.5"><ArrowRight className="mt-1.5 size-3.5 shrink-0 text-muted-foreground" aria-label="Can lead to" /><Ref plain to={n} /></li>)}</ul>
);

const track = 'relative pb-4 pl-13 before:absolute before:inset-y-0 before:left-3 before:w-1 before:bg-foreground @xl:pl-17';
const frame = (s: any, mark: boolean) => cn('min-w-0 rounded-lg border border-input px-3 py-2', seen(s) && 'border-mark-seen', s.looks_wrong?.length && 'border-mark-bad', mark && 'bg-good');
const Point = () => <span aria-hidden="true" className="absolute -top-1.5 left-2 z-1 size-3 rounded-full border-[3px] border-foreground bg-card" />;
const Loop = () => <span aria-hidden="true" className="absolute inset-y-0.5 left-4 w-5 rounded-r-2xl border-[3px] border-l-0 border-muted-foreground/60 @xl:w-6" />;
const Leave = () => <svg aria-hidden="true" viewBox="0 0 60 34" preserveAspectRatio="none" className="absolute top-0 left-3.5 h-[34px] w-9 fill-none stroke-muted-foreground/60 stroke-3 @xl:w-13"><path vectorEffect="non-scaling-stroke" d="M0,0C0,16 10,20.5 26,20.5H60" /></svg>;
const Stop = () => <span aria-hidden="true" className="relative hidden h-10 before:absolute before:top-[19px] before:right-1 before:left-2 before:h-[3px] before:bg-muted-foreground/60 after:absolute after:top-2 after:right-0 after:h-6 after:w-[5px] after:rounded-[1px] after:bg-muted-foreground/60 @xl:block" />;

/** With more variations than these, those that go on are folded where several leave at the same point. */
const MANY = 8;

/**
 * A scenario as a line from its situation to the expected outcome. A variation that ends it leaves the line, and one that goes on comes back to it.
 * `more` is what else there is to say about a statement, and `isNew` marks what a proposal changes.
 */
export function Line({ s, more, isNew = () => false }: { s: any; more: (s: any) => ReactNode; isNew?: (s: any) => boolean }) {
  const [opened, setOpened] = useState<number[]>([]);
  const { product, choice } = useProduct(s.statements.some((x: any) => x.only_for) ? s.products : []);
  const [outcome, ...all] = s.statements;
  const cases = all.filter((x: any) => !product || !x.only_for || isFor(x, product.id));
  const points = [...new Set<number>(cases.flatMap((c: any) => c.position ?? []))].sort((a, b) => a - b);
  const at = (p: number, ends: boolean) => cases.filter((c: any) => c.position === p && c.ends_here === ends);
  const any = cases.filter((c: any) => !c.position);
  const folding = cases.length > MANY ? points.filter((p) => at(p, false).length > 1) : [];
  const closed = folding.filter((p) => !opened.includes(p));
  const ending = cases.filter((c: any) => c.ends_here).length;
  const isMarked = (c: any) => isNew(c) || !!c.would_add;

  const ends = (c: any) => (
    <div className="grid grid-cols-1 items-start gap-y-1.5 @xl:grid-cols-[minmax(0,1fr)_2.25rem_minmax(0,1fr)]">
      <p className="pt-2 font-medium @xl:pl-1.5">{c.when}</p><Stop />
      <div className={cn(frame(c, isMarked(c)), 'grid gap-1.5 border-l-[5px] @xl:border-l')}><p><span className="sr-only">It ends here: </span>{c.then}</p>{more(c)}<LeadsTo s={c} /></div>
    </div>
  );
  const goes = (c: any) => <div className={cn('grid gap-1 py-1.5', isMarked(c) && 'rounded-lg bg-good px-3')}><p className="font-medium">{c.when}</p><p>{c.then}<span className="sr-only"> Then it goes on.</span></p>{more(c)}<LeadsTo s={c} /></div>;

  return (
    <div className="@container grid grid-cols-1 gap-4 text-[15px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <Quiet>{cases.length ? <>{many(cases.length, 'variation')}, {ending} of them end{ending === 1 && 's'} it early</> : 'No variations'}</Quiet>
        <div className="flex flex-wrap gap-2.5">{choice}{folding.length > 0 && <Button variant="outline" size="sm" onClick={() => setOpened(closed.length ? folding : [])}>{closed.length ? 'Show all variations' : 'Fold those that go on'}</Button>}</div>
      </div>
      <ol>
        <li className={cn(track, 'pb-5 before:top-4')}><span aria-hidden="true" className="absolute top-0.5 left-1 z-1 size-5 rounded-full border-4 border-foreground bg-card" />
          <p className="text-muted-foreground">{s.comes_after?.length ? <>Comes after {s.comes_after.map((n: any, i: number) => <span key={n.id}>{i > 0 && ', '}<Ref plain to={n} /></span>)}</> : 'It starts in this situation'}</p></li>
        {points.flatMap((p) => {
          const on = at(p, false);
          const lines = closed.includes(p) ? [<li key={`${p} on`} className={track}><Loop />
            <Button variant="outline" className="h-auto min-h-9 max-w-full flex-wrap justify-start border-dashed whitespace-normal" onClick={() => setOpened([...opened, p])}>{on.length} variations go on as normal{wrongIn(on) > 0 && <Wrong inside n={wrongIn(on)} />}{on.some(isMarked) && <Badge variant="good">{on.filter(isMarked).length} changed or new</Badge>}</Button></li>]
            : on.map((c: any) => <li key={c.key} className={track}><Loop />{goes(c)}</li>);
          lines.push(...at(p, true).map((c: any) => <li key={c.key} className={track}><Leave />{ends(c)}</li>));
          // The point stands where the first of them leaves.
          return lines.map((l: ReactNode, i: number) => (i ? l : <li key={`${p} first`} className="relative list-none"><Point /><ol>{l}</ol></li>));
        })}
        <li className={cn(track, 'pb-0 before:bottom-auto before:h-5')}><span aria-hidden="true" className="absolute top-2.5 left-1 z-1 grid size-5 place-items-center rounded-full bg-foreground text-card"><Check className="size-3" strokeWidth={4} /></span>
          <div className={cn('grid gap-1.5 rounded-lg border-2 border-foreground px-3.5 py-2.5', isNew(outcome) && 'bg-good')}><p><span className="sr-only">Normally: </span>{outcome.then}</p>{more(outcome)}<LeadsTo s={outcome} /></div></li>
      </ol>
      {any.length > 0 && <div className="grid gap-3 rounded-lg border border-dashed border-input p-4"><h3 className="text-sm font-medium">Can happen at any time</h3>{any.map((c: any) => <div key={c.key}>{c.ends_here ? ends(c) : goes(c)}</div>)}</div>}
      {cases.length < all.length && <Quiet>Left out: {many(all.length - cases.length, 'variation')} of another product.</Quiet>}
    </div>
  );
}

// ---- A process ----

type Brief = { id: string; name: string; situation?: string };
/** Where one end is a process inside, the scenarios in it say what really leads to what. */
type Lead = { from: string; to: string; after?: string[]; from_scenarios?: Brief[]; to_scenarios?: Brief[]; only_for?: Brief[] };
type Node = Brief & { note: string; looks_wrong: number; process?: boolean; empty?: boolean };

/** What leads back to where it came from. */
function leadsBack(order: string[], leads: Lead[]) {
  const back = new Set<Lead>();
  const done = new Set<string>();
  const visit = (id: string, on: string[]) => {
    done.add(id);
    for (const l of leads.filter((x) => x.from === id)) {
      if ([...on, id].includes(l.to)) back.add(l);
      else if (!done.has(l.to)) visit(l.to, [...on, id]);
    }
  };
  for (const id of order) if (!done.has(id)) visit(id, []);
  return back;
}

/** The longest way from the first one. It is drawn as the main line. */
function longestWay(order: string[], leads: Lead[]) {
  const known = new Map<string, string[]>();
  const from = (id: string): string[] => {
    if (!known.has(id)) known.set(id, [id, ...leads.filter((l) => l.from === id).map((l) => from(l.to)).reduce((a, b) => (b.length > a.length ? b : a), [])]);
    return known.get(id)!;
  };
  return order.map(from).reduce((a, b) => (b.length > a.length ? b : a), []);
}

const WIDTH = 208;
/** Titles wrap at about this many letters. */
const heightOf = (n: Node) => 42 + 19 * Math.ceil(n.name.length / 24);

type Spot = { x: number; y: number };
const GAP = 26;

/**
 * Where the boxes and arrows go. The library says which row each is in and in what order they stand there, so that few arrows cross.
 * Then the main line is made straight, and what is beside it moves as close as it can, with long arrows kept upright.
 */
function layOut(every: Node[], leads: Lead[]) {
  const linked = every.filter((n) => connected(n.id, leads));
  // Without any arrow they stand in a row.
  const nodes = linked.length ? linked : every;
  const order = nodes.map((n) => n.id);
  const back = leadsBack(order, leads);
  // What only leads back is beside the way, not on it.
  const aside = new Set(order.filter((id) => leads.some((l) => l.from === id) && leads.every((l) => l.from !== id || back.has(l))));
  const way = longestWay(order.filter((id) => !aside.has(id)), leads.filter((l) => !back.has(l) && !aside.has(l.to) && !aside.has(l.from)));
  const isMain = (l: Lead) => !back.has(l) && way.includes(l.from) && way.indexOf(l.to) === way.indexOf(l.from) + 1;
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'TB', nodesep: GAP, edgesep: GAP, ranksep: 46 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: WIDTH, height: heightOf(n) });
  // A way back is laid out as if it led down, so that it does not turn the picture around.
  leads.forEach((l, i) => (back.has(l) ? g.setEdge(l.to, l.from, { weight: 1 }, String(i)) : g.setEdge(l.from, l.to, { weight: isMain(l) ? 20 : 1 }, String(i))));
  dagre.layout(g);
  const boxes = new Map<string, Spot & { height: number }>(nodes.map((n) => { const { x, y, height } = g.node(n.id); return [n.id, { x, y, height }]; }));
  // The first and the last point are only where the arrow meets a box.
  const bends = leads.map((l, i): Spot[] => g.edge(...(back.has(l) ? [l.to, l.from] as const : [l.from, l.to] as const), String(i)).points.slice(1, -1));

  const middle = way.map((id) => ({ ...boxes.get(id)! }));
  const lineAt = (y: number) => {
    const next = middle.findIndex((m) => m.y >= y);
    if (next < 1) return (next ? middle.at(-1)! : middle[0]!).x;
    const [a, b] = [middle[next - 1]!, middle[next]!];
    return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
  };
  type Part = { spot: Spot; half: number; chain: string };
  const parts: (Part & { side: number })[] = [
    ...[...boxes].filter(([id]) => !way.includes(id)).map(([id, spot]) => ({ spot, half: WIDTH / 2, chain: id })),
    ...bends.flatMap((points, i) => (isMain(leads[i]!) ? [] : points.map((spot) => ({ spot, half: 0, chain: `arrow ${i}` })))),
  ].map((p) => ({ ...p, side: p.spot.x < lineAt(p.spot.y) ? -1 : 1 }));
  for (const side of [-1, 1]) {
    const mine = parts.filter((p) => p.side === side);
    const rows = [...Map.groupBy(mine, (p) => Math.round(p.spot.y)).values()].map((r) => r.toSorted((a, b) => side * (a.spot.x - b.spot.x)));
    const onLine = (y: number) => (way.some((id) => Math.abs(boxes.get(id)!.y - y) < boxes.get(id)!.height) ? WIDTH / 2 : 0);
    const far = new Map(mine.map((p) => [p, 0]));
    // Each one pushes the next, and all bends of an arrow go along. If two arrows cross, that would never end, so it stops after a while.
    for (let turn = 0, moved = true; moved && turn < 40; turn += 1) {
      moved = false;
      for (const row of rows) {
        let edge = onLine(row[0]!.spot.y);
        for (const p of row) {
          const least = edge + GAP + p.half;
          if (far.get(p)! < least) { far.set(p, least); moved = true; }
          edge = far.get(p)! + p.half;
        }
      }
      if (turn < 20) for (const chain of Map.groupBy(mine, (p) => p.chain).values()) { const most = Math.max(...chain.map((p) => far.get(p)!)); for (const p of chain) far.set(p, most); }
    }
    for (const [p, x] of far) p.spot.x = side * x;
  }
  for (const id of way) boxes.get(id)!.x = 0;
  leads.forEach((l, i) => { if (isMain(l)) bends[i] = []; });

  // What nothing leads to stands beside the first box, on the side where the picture grows less.
  for (const n of every.filter((x) => !nodes.includes(x))) {
    const height = heightOf(n);
    const y = boxes.get(way[0]!)!.y - boxes.get(way[0]!)!.height / 2 + height / 2;
    const near = [...[...boxes.values()].map((b) => ({ ...b, half: WIDTH / 2 })), ...bends.flat().map((b) => ({ ...b, half: 0, height: 0 }))];
    const beside = near.filter((b) => Math.abs(b.y - y) < (b.height + height) / 2);
    const places = [-1, 1].map((side) => {
      const x = side * (Math.max(...beside.map((b) => side * b.x + b.half)) + GAP + WIDTH / 2);
      return { x, grows: Math.max(side * x + WIDTH / 2 - Math.max(...near.map((b) => side * b.x + b.half)), 0) };
    });
    boxes.set(n.id, { x: (places[0]!.grows <= places[1]!.grows ? places[0]! : places[1]!).x, y, height });
  }

  const all = [...[...boxes.values()].flatMap((b) => [b.x - WIDTH / 2, b.x + WIDTH / 2]), ...bends.flat().map((p) => p.x)];
  const [left, right] = [Math.min(...all) - 8, Math.max(...all) + 8];
  for (const spot of [...boxes.values(), ...bends.flat()]) spot.x -= left;
  /** An arrow meets a box at its top or bottom, on the side it comes from. Then it never runs behind the next box in the row. */
  const meet = (b: Spot & { height: number }, other: Spot, room: number): Spot => ({
    x: Math.min(Math.max(other.x, b.x - WIDTH / 2 + 20), b.x + WIDTH / 2 - 20), y: b.y + Math.sign(other.y - b.y) * (b.height / 2 + room),
  });
  const lines = leads.map((l, i) => {
    const [from, to] = [boxes.get(l.from)!, boxes.get(l.to)!];
    const through = back.has(l) ? bends[i]!.toReversed() : bends[i]!;
    const [start, end] = [meet(from, through[0] ?? to, 0), meet(to, through.at(-1) ?? from, 8)];
    const curve = through.map((p, n) => { const q = through[n + 1]; return `Q${p.x},${p.y} ${q ? `${(p.x + q.x) / 2},${(p.y + q.y) / 2}` : `${end.x},${end.y}`}`; }).join('');
    return { lead: l, main: isMain(l), path: `M${start.x},${start.y}${curve || `L${end.x},${end.y}`}` };
  });
  return { lines: lines.sort((a, b) => Number(a.main) - Number(b.main)), width: right - left, height: Math.max(...[...boxes.values()].map((b) => b.y + b.height / 2)) + 4, way, at: boxes };
}

/** Boxes and arrows, from top to bottom. The arrows of the main line are thick. */
function Drawing({ nodes, leads, label }: { nodes: Node[]; leads: Lead[]; label: string }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [told, setTold] = useState<{ x: number; y: number; lead: Lead }>();
  const drawn = useMemo(() => layOut(nodes, leads), [JSON.stringify([nodes.map((n) => n.id), leads])]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setWide(el.scrollWidth > el.clientWidth + 1);
    look();
    const first = drawn.at.get(drawn.way[0]!)!;
    el.scrollLeft = first.x - el.clientWidth / 2;
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [drawn]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const next = told && byId.get(told.lead.to);
  return (
    <>
      {wide && <Quiet>Wider than the page. Move it sideways to see the rest.</Quiet>}
      <div ref={box} role="group" aria-label={label} className="min-w-0 overflow-x-auto">
        <div className="relative mx-auto" style={{ width: drawn.width, height: drawn.height }}>
          <svg aria-hidden="true" width={drawn.width} height={drawn.height} className="absolute inset-0 fill-none">
            <defs>{['fill-foreground', 'fill-muted-foreground'].map((c, i) => <marker key={c} id={`${id}${i}`} viewBox="0 0 8 8" refX="1" refY="4" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto"><path d="M0,0L8,4L0,8z" className={c} /></marker>)}</defs>
            {drawn.lines.map(({ lead, main, path }) => (
              <g key={`${lead.from} ${lead.to}`} onPointerMove={(e) => setTold({ x: e.clientX, y: e.clientY, lead })} onPointerLeave={() => setTold(undefined)}>
                <path d={path} markerEnd={`url(#${id}${main ? 0 : 1})`} strokeDasharray={lead.after ? '6 5' : undefined} className={main ? 'stroke-foreground stroke-3' : 'stroke-muted-foreground stroke-2'} />
                <path d={path} className="stroke-transparent stroke-[16px]" pointerEvents="stroke" />
              </g>))}
          </svg>
          {nodes.map((n) => {
            const { x, y, height } = drawn.at.get(n.id)!;
            return (
              <a key={n.id} href={linkTo(n.id)} title={n.situation} style={{ left: x - WIDTH / 2, top: y - height / 2, width: WIDTH, height }}
                className={cn('absolute flex flex-col justify-between rounded-lg border border-input bg-card px-3 py-2 text-sm leading-[19px] hover:border-ring', drawn.way.length > 1 && drawn.way.includes(n.id) && 'border-2 border-foreground', n.process && 'bg-muted shadow-[4px_4px_0_-1px_var(--card),4px_4px_0_0_var(--input)]', n.empty && 'border-dashed')}>
                <span className="font-medium">{n.name}</span><span className="text-xs text-muted-foreground">{n.process && <Glyph is={kindIcons.process} className="mr-1 inline size-3.5 align-[-2px]" />}{n.note}{n.looks_wrong > 0 && <> · <span className="text-bad-foreground">{n.looks_wrong} look{n.looks_wrong === 1 && 's'} wrong</span></>}</span></a>
            );
          })}
          {/* Fixed to the window, because the map would cut it off. */}
          {next && <div className="pointer-events-none fixed z-10 grid w-64 gap-1 rounded-lg border bg-popover p-3 text-[13px] text-popover-foreground shadow-md" style={{ left: Math.min(Math.max(told!.x - 128, 8), innerWidth - 264), ...(told!.y < innerHeight / 2 ? { top: told!.y + 14 } : { bottom: innerHeight - told!.y + 14 }) }}>
            {told!.lead.from_scenarios && <Quiet>From {listed(told!.lead.from_scenarios)}</Quiet>}
            {(told!.lead.to_scenarios ?? [next]).slice(0, 2).map((n) => <div key={n.id} className="grid gap-1"><p className="font-medium">{n.name}</p>{n.situation && <p>{n.situation}</p>}</div>)}
            {told!.lead.to_scenarios && <Quiet>{told!.lead.to_scenarios.length > 2 && `And ${told!.lead.to_scenarios.length - 2} more. `}In {next.name}</Quiet>}
            {told!.lead.after && <Quiet>Only after {told!.lead.after.length === 1 ? 'a variation' : `${told!.lead.after.length} variations`} of {told!.lead.from_scenarios ? 'it' : 'the one before'}.</Quiet>}</div>}
        </div>
      </div>
      <Quiet>{drawn.lines.some((l) => l.main) && 'The thick line is the longest way through. '}{leads.some((l) => l.after) && 'A dashed arrow starts from a variation. '}{nodes.some((n) => n.process) && 'A gray box is a process of its own. Open it to see how it goes. '}{nodes.some((n) => n.process && !connected(n.id, leads)) && 'Without an arrow, no scenario links it to the others. '}{leads.length > 0 && 'Point at an arrow to read when the next scenario applies.'}</Quiet>
    </>
  );
}

const connected = (id: string, leads: Lead[]) => leads.some((l) => l.from === id || l.to === id);
const Names = ({ label, list }: { label: string; list: any[] }) => list.length > 0 && <p className="text-sm"><span className="text-muted-foreground">{label} </span>{list.map((x, i) => <span key={x.id}>{i > 0 && ', '}<Ref plain to={x} /></span>)}</p>;

/** The first two by name, and how many more. */
const listed = (list: Brief[]) => `${list.slice(0, 2).map((x) => x.name).join(', ')}${list.length > 2 ? `, and ${list.length - 2} more` : ''}`;

/** The scenarios of a process and the processes inside it, and which leads to which. */
export function ProcessMap({ flow }: { flow: any }) {
  const { product, choice } = useProduct(flow.products);
  const counted = (x: any) => ({ ...x, ...(product && x.by_product?.[product.id]) });
  const scenarios = flow.scenarios.filter((s: any) => !product || !s.only_for || isFor(s, product.id)).map(counted);
  const parts = (flow.parts ?? []).map(counted);
  const all = [...scenarios.map((s: any) => ({ ...s, note: many(s.statements - 1, 'variation') })), ...parts.map((p: any) => ({ ...p, note: p.scenarios || !product ? many(p.scenarios, 'scenario') : `none for ${product.name}`, process: true, empty: !p.scenarios }))];
  const leads: Lead[] = flow.leads.filter((l: any) => (!product || !l.only_for || isFor(l, product.id)) && [l.from, l.to].every((id) => all.some((x) => x.id === id)));
  // Every process inside is drawn, also if nothing leads to it. Nobody would look for it in a line of text.
  const drawn = all.filter((x) => x.process || connected(x.id, leads));
  return (
    <Section title="How it goes"><Box>
      {choice && <div>{choice}</div>}
      {drawn.length > 0 ? <Drawing key={product?.id} label="What leads where in this process" leads={leads} nodes={drawn} />
        : <p className="text-sm">For {named([product!])}, nothing here leads to anything else, so there is nothing to draw.</p>}
      {scenarios.length < flow.scenarios.length && <Quiet>Left out: {many(flow.scenarios.length - scenarios.length, 'scenario')} of another product.</Quiet>}
      <Names label="Not linked to the others:" list={all.filter((x) => !drawn.includes(x))} />
    </Box></Section>
  );
}
