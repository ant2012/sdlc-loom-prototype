// Diagrams, drawn from the steps that a scenario holds. Nobody draws them by hand, so they cannot say something else than the text.
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Check, CornerLeftUp, CornerDownRight, OctagonX, TriangleAlert } from 'lucide-react';
import { useTheme } from 'next-themes';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Item } from '@/components/ui/item';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { linkTo, many, named, useKept } from '@/lib/api';
import { Box, Choice, More, Out, Quiet, Ref, Section, Wrong } from '@/parts';

// ---- Mermaid ----

/** Mermaid reads these signs as its own. */
const plain = (text: string) => text.replace(/[#;"<>&`\\{}[\]|:]/g, (c) => `#${c.charCodeAt(0)};`).replace(/\s+/g, ' ');

/** Mermaid is large, so it is loaded only where something is drawn. It draws one at a time. */
let last: Promise<unknown> = Promise.resolve();
const colorsNow = () => {
  const style = getComputedStyle(document.documentElement);
  return (name: string) => style.getPropertyValue(`--${name}`).trim();
};
function draw(id: string, text: string): Promise<string> {
  const mine = last.then(async () => {
    const { default: mermaid } = await import('mermaid');
    const color = colorsNow();
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'base', fontFamily: 'Geist Variable, system-ui, sans-serif',
      flowchart: { useMaxWidth: false, curve: 'basis', nodeSpacing: 14, rankSpacing: 32, padding: 9, wrappingWidth: 130 },
      sequence: { useMaxWidth: false, mirrorActors: false, wrap: true, width: 130, messageFontSize: 13, noteFontSize: 12, actorFontSize: 14 },
      themeVariables: {
        fontSize: '13px', primaryColor: color('muted'), primaryTextColor: color('foreground'), primaryBorderColor: color('mark-rest'), lineColor: color('muted-foreground'),
        textColor: color('foreground'), edgeLabelBackground: color('card'), actorBkg: color('muted'), actorBorder: color('mark-rest'), actorTextColor: color('foreground'), actorLineColor: color('mark-rest'),
        signalColor: color('muted-foreground'), signalTextColor: color('foreground'), noteBkgColor: color('good'), noteTextColor: color('good-foreground'), noteBorderColor: color('mark-seen'),
        sequenceNumberColor: color('card'), labelBoxBkgColor: color('card'),
      },
    });
    await document.fonts.ready;
    return (await mermaid.render(id, text)).svg;
  });
  last = mine.catch(() => {});
  return mine;
}

/** `open` maps the name of a box to where a click on it leads. */
function Drawing({ make, label, open }: { make: (color: (name: string) => string) => string; label: string; open?: Record<string, { to: string; name: string }> }) {
  const box = useRef<HTMLDivElement>(null);
  const id = `d${useId().replace(/\W/g, '')}`;
  const { resolvedTheme } = useTheme();
  const [failed, setFailed] = useState(false);
  const [wide, setWide] = useState(false);
  const text = make(colorsNow());
  useEffect(() => {
    let gone = false;
    draw(id, text).then((svg) => {
      if (gone || !box.current) return;
      box.current.innerHTML = svg;
      setWide(box.current.scrollWidth > box.current.clientWidth);
      // Start at the left, unless the first box is out of sight there, as on a phone.
      const frame = box.current.getBoundingClientRect();
      const nodes = [...box.current.querySelectorAll('g.node')].map((n) => n.getBoundingClientRect());
      const top = Math.min(...nodes.map((n) => n.y));
      const first = nodes.filter((n) => n.y < top + 80).sort((a, b) => a.x - b.x)[0];
      if (first && first.right > frame.right) box.current.scrollLeft = first.x + first.width / 2 - frame.x - frame.width / 2;
      for (const [name, { to, name: title }] of Object.entries(open ?? {})) {
        const node = box.current.querySelector<SVGElement>(`g.node[id*="flowchart-${name}-"]`);
        if (!node) continue;
        node.setAttribute('role', 'link'); node.setAttribute('tabindex', '0'); node.setAttribute('aria-label', title); node.style.cursor = 'pointer';
        node.onclick = () => { location.hash = to; };
        node.onkeydown = (e) => { if (e.key === 'Enter') location.hash = to; };
      }
    }).catch((error) => { console.error(error); if (!gone) setFailed(true); });
    return () => { gone = true; };
    // The colors are part of the drawing.
  }, [text, resolvedTheme]);
  if (failed) return <Quiet>This cannot be drawn. The text says the same.</Quiet>;
  return <>{wide && <Quiet>Wider than the page. Move it sideways to see the rest.</Quiet>}<div ref={box} role="group" aria-label={label} className="flex min-h-40 min-w-0 overflow-x-auto py-1 [&_g.node:focus-visible]:outline-2 [&_g.node:focus-visible]:outline-ring [&>svg]:mx-auto [&>svg]:h-auto [&>svg]:shrink-0" /></>;
}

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
const seen = (s: any) => s.evidence?.some((e: any) => e.result === 'matches');
/** Of the statement in the list, so that a case in the diagram can lead to it. */
export const placeOf = (scenario: string, key: string) => `${scenario}-${key}`;

function show(id: string) {
  const at = document.getElementById(id);
  // It can be in a part that is folded away.
  if (!at) return;
  at.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  at.focus({ preventScroll: true });
}

const goes = { on: { Icon: CornerDownRight, say: () => 'goes on' }, back: { Icon: CornerLeftUp, say: (n?: number) => `back to step ${n}` }, ends: { Icon: OctagonX, say: () => 'ends here' } };

function Case({ s, of }: { s: any; of: string }) {
  const wrong = s.looks_wrong?.length > 0;
  const way = s.place && goes[s.place.goes as keyof typeof goes];
  return (
    <li><Tooltip delayDuration={400}><TooltipTrigger asChild><Item asChild variant="outline" size="xs" className={cn('grid gap-0.5 text-left text-[13px] leading-snug hover:border-ring', seen(s) ? 'border-mark-seen' : 'border-dashed border-input', wrong && 'bg-bad')}>
      <button type="button" onClick={() => show(placeOf(of, s.key))}>
        <span>{wrong && <TriangleAlert className="mr-1.5 inline size-3.5 align-[-2px] text-bad-foreground" aria-label="Looks wrong." />}{s.when}</span>
        {s.only_for && <span className="text-xs font-medium text-link">only {named(s.only_for)}</span>}
        {way && <span className="flex items-center gap-1 text-xs text-muted-foreground"><way.Icon className="size-3.5" />{way.say(s.place.back_to)}</span>}
      </button></Item></TooltipTrigger><TooltipContent side="left" sideOffset={6}>{s.then}</TooltipContent></Tooltip></li>
  );
}

const casesOf = (s: any): any[] => s.statements.filter((x: any) => x.key !== 'outcome');

/** The way down is the normal one. Cases stand beside the step where they begin to differ. */
function Way({ s, of }: { s: any; of: string }) {
  const cases = casesOf(s);
  const at = (n?: number) => cases.filter((x: any) => x.place?.at_step === n);
  const [open, setOpen] = useState<number[]>(cases.length <= 6 ? s.steps.map((x: any) => x.step) : []);
  const [outcome] = s.statements;
  const rest = at(undefined);
  const row = 'relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 pb-5 before:absolute before:top-7 before:bottom-0 before:left-[0.84rem] before:border-l before:border-dashed before:border-muted-foreground/60';
  return (
    <div className="grid grid-cols-1 gap-3">
      <ol>
        {s.steps.map((x: any) => {
          const here = at(x.step);
          const wrong = wrongIn(here);
          const shown = open.includes(x.step);
          return (
            <li key={x.step} className={row}>
              <Badge variant="outline" className="size-7 rounded-full border-input bg-muted p-0 font-semibold">{x.step}</Badge>
              <div className="grid grid-cols-1 content-start gap-x-6 gap-y-2 pt-0.5 md:grid-cols-2">
                <p className="text-[15px] leading-relaxed"><strong className="font-semibold">{x.who}</strong> {x.does}{x.to && <> <span className="whitespace-nowrap text-muted-foreground"><ArrowRight className="inline size-3.5 align-[-2px]" aria-label="to" /> {x.to}</span></>}</p>
                {here.length > 0 && <div className="grid grid-cols-1 content-start justify-items-start gap-1.5">
                  {shown ? <ul className="grid w-full grid-cols-1 gap-1.5">{here.map((c: any) => <Case key={c.key} s={c} of={of} />)}</ul>
                    : <Button variant="outline" size="sm" onClick={() => setOpen([...open, x.step])}>{many(here.length, 'other case')}{wrong > 0 && <Wrong inside n={wrong} />}</Button>}
                </div>}
              </div>
            </li>
          );
        })}
        <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3">
          <Badge variant="good" className="size-7 rounded-full p-0"><Check aria-hidden="true" /></Badge>
          <Item asChild variant="outline" className={cn('block border-mark-seen bg-good text-left text-[15px] leading-relaxed hover:border-ring', !seen(outcome) && 'border-dashed')}><button type="button" onClick={() => show(placeOf(of, 'outcome'))}>{outcome.then}</button></Item>
        </li>
      </ol>
      {rest.length > 0 && <div className="grid grid-cols-1 gap-1.5"><Quiet>At no single step</Quiet><ul className="grid grid-cols-1 gap-1.5">{rest.map((c: any) => <Case key={c.key} s={c} of={of} />)}</ul></div>}
      {cases.length > 6 && cases.length > rest.length && <Button variant="ghost" size="sm" className="-ml-1 justify-self-start text-link" onClick={() => setOpen(open.length ? [] : s.steps.map((x: any) => x.step))}>{open.length ? 'Only the normal way' : 'Show all cases'}</Button>}
    </div>
  );
}

const partiesOf = (steps: any[]) => [...new Set(steps.flatMap((x) => [x.who, ...(x.to ? [x.to] : [])]))];

const sequence = (s: any) => {
  const parties = partiesOf(s.steps);
  const name = (p: string) => `p${parties.indexOf(p)}`;
  return ['sequenceDiagram', 'autonumber', ...parties.map((p) => `participant ${name(p)} as ${plain(p)}`), ...s.steps.flatMap((x: any) => {
    const here = s.statements.filter((c: any) => c.place?.at_step === x.step).map((c: any) => c.key);
    return [`${name(x.who)}->>${name(x.to ?? x.who)}: ${plain(x.does)}`, ...(here.length ? [`Note over ${name(x.who)}: Other cases ${here.join(', ')}`] : [])];
  })].join('\n');
};

/** The steps, as a way down or as what passes between those who take part. */
export function StepsView({ s, of }: { s: any; of: string }) {
  const [view, setView] = useState('way');
  const several = partiesOf(s.steps).length > 2;
  const { product, choice } = useProduct(casesOf(s).some((x) => x.only_for) ? s.products : []);
  const others = product ? casesOf(s).filter((x) => x.only_for && !isFor(x, product.id)) : [];
  const mine = others.length ? { ...s, statements: s.statements.filter((x: any) => !others.includes(x)) } : s;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      {(several || choice) && <div className="flex flex-wrap gap-2.5">{several && <Choice label="Diagram" options={[['way', 'step by step'], ['between', 'who to whom']]} value={view} set={setView} />}{choice}</div>}
      {view === 'way' ? <Way key={product?.id} s={mine} of={of} /> : <Drawing label="Who passes what to whom" make={() => sequence(mine)} />}
      {others.length > 0 && <Quiet>Left out: {many(others.length, 'case')} of another product.</Quiet>}
      <Quiet>{view === 'way' ? 'A dashed frame: only read from the source. A solid one: seen running. Click a case to read what happens.' : 'The normal way only.'}</Quiet>
      {s.steps.some((x: any) => x.source) && <More label="Where the order was read"><ol className="grid gap-1">{s.steps.map((x: any) => <li key={x.step} className="wrap-anywhere">{x.step}. {x.source ? <Out to={x.source} /> : <span className="text-muted-foreground">no source</span>}</li>)}</ol></More>}
    </div>
  );
}

/** What comes before and after. */
export const Around = ({ s }: { s: any }) => {
  const list = (label: string, items?: any[]) => items && <p className="text-[15px]"><span className="text-muted-foreground">{label} </span>{items.map((n, i) => <span key={i}>{i > 0 && ', '}<Ref plain to={n} />{n.when && <span className="text-muted-foreground"> ({n.when})</span>}</span>)}</p>;
  return s.leads_to || s.comes_after ? <div className="grid gap-1 border-t pt-4">{list('Comes after', s.comes_after)}{list('Leads to', s.leads_to)}</div> : null;
};

export const StepsSection = ({ s }: { s: any }) => (s.steps || s.leads_to || s.comes_after) && (
  <Section title="How it goes"><Box className="[&>div]:gap-5">{s.steps && <StepsView s={s} of={s.id} />}<Around s={s} /></Box></Section>
);

// ---- A process ----

/** What leads back to where it came from. Drawn as arrows, these would turn the way upside down. */
function leadsBack(order: string[], leads: { from: string; to: string }[]) {
  const back = new Set<object>();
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

export function ProcessMap({ flow }: { flow: any }) {
  const { product, choice } = useProduct(flow.products);
  const scenarios = flow.scenarios.filter((s: any) => !product || !s.only_for || isFor(s, product.id)).map((s: any) => ({ ...s, ...(product && s.by_product?.[product.id]) }));
  const leads = flow.leads.filter((l: any) => [l.from, l.to].every((id) => scenarios.some((s: any) => s.id === id)));
  const linked = scenarios.filter((s: any) => leads.some((l: any) => l.from === s.id || l.to === s.id));
  // One of another process is only there for its arrow.
  const alone = scenarios.filter((s: any) => !linked.includes(s) && !s.outside);
  const back = leadsBack(linked.map((s: any) => s.id), leads);
  const byId = new Map<string, any>(linked.map((s: any) => [s.id, s]));
  const node = (id: string) => id.replace('-', '');
  const turn = (l: any) => `${node(l.from)}to${node(l.to)}`;
  const returns = leads.filter((l: any) => back.has(l));
  const make = (color: (name: string) => string) => ['flowchart TD',
    ...linked.map((s: any) => `${node(s.id)}${s.outside ? '([' : '('}"${plain(s.name)}${s.looks_wrong ? `<br/>${s.looks_wrong} of ${s.statements} look${s.looks_wrong === 1 ? 's' : ''} wrong` : ''}"${s.outside ? '])' : ')'}:::${s.outside ? 'outside' : s.looks_wrong ? 'wrong' : 'fine'}`),
    ...returns.map((l: any) => `${turn(l)}(["↑ ${plain(byId.get(l.to).name)}"]):::outside`),
    ...leads.map((l: any) => `${node(l.from)} ${l.when ? `-. "${plain(l.when)}" .->` : '-->'} ${back.has(l) ? turn(l) : node(l.to)}`),
    `classDef fine fill:${color('muted')},stroke:${color('mark-rest')},color:${color('foreground')}`,
    `classDef wrong fill:${color('muted')},stroke:${color('mark-bad')},stroke-width:1.5px,color:${color('foreground')}`,
    `classDef outside fill:${color('card')},stroke:${color('mark-rest')},color:${color('muted-foreground')}`,
  ].join('\n');
  const open = Object.fromEntries([...linked.map((s: any) => [node(s.id), s]), ...returns.map((l: any) => [turn(l), byId.get(l.to)])].map(([name, s]) => [name, { to: linkTo(s.id), name: s.name }]));
  return (
    <Section title="How it goes"><Box>
      {choice && <div>{choice}</div>}
      {leads.length > 0 ? <><Drawing label="What leads where in this process" make={make} open={open} />
      <Quiet>Solid arrows are the normal way, dashed ones a special case. With an orange frame, some of it looks wrong. {returns.length > 0 && '↑ goes back to an earlier one. '}{linked.some((s: any) => s.outside) && 'Other round boxes belong to another process. '}Click a box to open it.</Quiet></> : <p className="text-sm">{product ? `For ${product.name}, no` : 'No'} scenario here leads to another, so there is nothing to draw.</p>}
      {scenarios.length < flow.scenarios.length && <Quiet>Left out: {many(flow.scenarios.length - scenarios.length, 'scenario')} of another product.</Quiet>}
      {alone.length > 0 && <p className="text-sm"><span className="text-muted-foreground">At any time: </span>{alone.map((s: any, i: number) => <span key={s.id}>{i > 0 && ', '}<Ref plain to={s} /></span>)}</p>}
    </Box></Section>
  );
}

/** The processes inside a process, and which leads to which. */
export function PartsMap({ parts: { parts, leads } }: { parts: any }) {
  const linked = parts.filter((p: any) => leads.some((l: any) => l.from === p.id || l.to === p.id));
  const back = leadsBack(linked.map((p: any) => p.id), leads);
  const node = (id: string) => id.replace('-', '');
  const make = (color: (name: string) => string) => ['flowchart TD',
    ...linked.map((p: any) => `${node(p.id)}("${plain(p.name)}<br/>${many(p.scenarios, 'scenario')}${p.looks_wrong ? `<br/>${p.looks_wrong} of ${p.statements} look${p.looks_wrong === 1 ? 's' : ''} wrong` : ''}"):::${p.looks_wrong ? 'wrong' : 'fine'}`),
    // Two arrows between the same boxes say more than a box for the way back, because there are few.
    ...leads.map((l: any) => `${node(l.from)} ${l.when ? `-. "${plain(l.when)}" .->` : l.special || back.has(l) ? '-.->' : '-->'} ${node(l.to)}`),
    `classDef fine fill:${color('muted')},stroke:${color('mark-rest')},color:${color('foreground')}`,
    `classDef wrong fill:${color('muted')},stroke:${color('mark-bad')},stroke-width:1.5px,color:${color('foreground')}`,
  ].join('\n');
  const open = Object.fromEntries(linked.map((p: any) => [node(p.id), { to: linkTo(p.id), name: p.name }]));
  return (
    <Section title="How its parts follow each other"><Box>
      {leads.length > 0 ? <><Drawing label="Which part of this process leads to which" make={make} open={open} />
        <Quiet>Taken from the scenarios in each part. Solid arrows are the normal way, dashed ones a special case or a way back. With an orange frame, some of it looks wrong. Click a box to open it.</Quiet></>
        : <p className="text-sm">No scenario of one part leads to another part, so there is nothing to draw.</p>}
      {leads.length > 0 && linked.length < parts.length && <p className="text-sm"><span className="text-muted-foreground">Not linked to the others: </span>{parts.filter((p: any) => !linked.includes(p)).map((p: any, i: number) => <span key={p.id}>{i > 0 && ', '}<Ref plain to={p} /></span>)}</p>}
    </Box></Section>
  );
}
