// The charts, and the numbers of one item. Orange is what looks wrong, teal what was seen running or done.
import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Bar, BarChart, LabelList, XAxis, YAxis } from 'recharts';
import { cn } from 'cn';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Item, ItemGroup } from '@/components/ui/item';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { Glyph } from '@/icons';
import { linkTo, many, type useApi } from '@/lib/api';
import { Box, Choice, Fact, Note, Quiet } from '@/parts';

const share = (n: number, of: number) => `${n && Math.round((n / of) * 100) < 1 ? '<1' : Math.round((n / of) * 100)}%`;

const known = {
  production: { label: 'seen in production', color: 'var(--mark-seen)' }, testing_environment: { label: 'seen in a testing environment', color: 'var(--mark-testing)' }, read: { label: 'only read from source', color: 'var(--mark-rest)' },
  differs: { label: 'seen to differ', color: 'var(--mark-bad)' }, nothing: { label: 'neither', color: 'var(--mark-none)' },
} satisfies ChartConfig;

/** One whole, split by how each statement is known. The words below say the same as the bar. */
export function Known({ s }: { s: any }) {
  const parts = Object.entries(known).filter(([k]) => s.known[k] > 0);
  return (
    <div className="grid grid-cols-1 gap-3">
      <ChartContainer config={known} className="aspect-auto h-7 w-full" aria-hidden="true">
        <BarChart accessibilityLayer={false} data={[s.known]} layout="vertical" barCategoryGap={0} margin={{ left: 0, right: 0, top: 0, bottom: 0 }}>
          <XAxis type="number" hide domain={[0, s.statements]} /><YAxis type="category" hide />
          <ChartTooltip cursor={false} allowEscapeViewBox={{ y: true }} offset={16} wrapperStyle={{ zIndex: 20 }} content={<ChartTooltipContent hideLabel className="min-w-56" />} />
          {parts.map(([k, { color }], i) => <Bar key={k} dataKey={k} stackId="all" fill={color} stroke="var(--card)" strokeWidth={parts.length > 1 ? 1 : 0} minPointSize={3} isAnimationActive={false}
            radius={[i ? 0 : 6, i < parts.length - 1 ? 0 : 6, i < parts.length - 1 ? 0 : 6, i ? 0 : 6]} />)}
        </BarChart>
      </ChartContainer>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">{parts.map(([k, { label, color }]) => <li key={k} className="flex items-center gap-1.5"><span className="size-2 rounded-[2px]" style={{ background: color }} /><b className="font-mono text-xs font-semibold text-foreground">{share(s.known[k], s.statements)}</b>{label}</li>)}</ul>
    </div>
  );
}

const config = { looks_wrong: { label: 'looks wrong' }, fine: { label: 'nothing marked' } } satisfies ChartConfig;

export function Processes({ list, total }: { list: any[]; total: number }) {
  const [by, setBy] = useState('looks_wrong');
  const [all, setAll] = useState(false);
  const small = useIsMobile();
  const sorted = list.toSorted((a, b) => b[by] - a[by] || b.statements - a.statements).map((p) => ({ ...p, fine: p.statements - p.looks_wrong }));
  const shown = all ? sorted : sorted.slice(0, 10);
  const open = (bar: any) => { const id = bar?.payload?.id ?? bar?.id; if (id) location.hash = linkTo(id); };
  const room = small ? 118 : 250;
  return (
    <Card>
      <CardHeader className="max-sm:grid-cols-1!"><CardTitle>Statements in each process</CardTitle><CardDescription>The number is what looks wrong. Click a bar to open the process.</CardDescription>
        <CardAction className="max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start"><Choice label="Order" options={[['looks_wrong', 'most wrong'], ['statements', 'most described']]} value={by} set={setBy} /></CardAction></CardHeader>
      <CardContent className="grid gap-3">
        <ChartContainer config={config} className="aspect-auto w-full" style={{ height: shown.length * 32 + 34 }}>
          <BarChart accessibilityLayer data={shown} layout="vertical" barCategoryGap={9} margin={{ left: 0, right: 8, top: 0, bottom: 0 }}>
            <XAxis type="number" hide /><YAxis type="category" dataKey="name" width={room} tickLine={false} axisLine={false} interval={0}
              tick={({ x, y, payload }: any) => <text x={Number(x) - room + 8} y={y} dy={4} className="fill-foreground text-[13px]">{payload.value.length > room / 7 ? `${payload.value.slice(0, Math.floor(room / 7) - 1)}…` : payload.value}</text>} />
            <ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} content={({ active, payload }: any) => {
              const p = active && payload?.[0]?.payload;
              return p ? <div className="grid gap-0.5 rounded-lg border bg-popover px-3 py-2 text-[13px] shadow-lg"><strong className="font-medium">{p.name}</strong><span className="text-muted-foreground"><b className="text-foreground">{p.looks_wrong}</b> of <b className="text-foreground">{p.statements}</b> statements look wrong, in {many(p.scenarios, 'scenario')}</span></div> : null;
            }} />
            <ChartLegend itemSorter={null} verticalAlign="top" align="left" content={<ChartLegendContent className="justify-start pb-3 text-[13px] text-muted-foreground" />} />
            <Bar dataKey="looks_wrong" stackId="a" fill="var(--mark-bad)" stroke="var(--card)" strokeWidth={1} minPointSize={0} onClick={open} className="cursor-pointer" isAnimationActive={false}>
              <LabelList dataKey="looks_wrong" position="insideLeft" className="fill-black font-mono" formatter={(v: any) => (Number(v) > 0 ? v : '')} /></Bar>
            <Bar dataKey="fine" stackId="a" fill="var(--mark-rest)" stroke="var(--card)" strokeWidth={1} radius={[0, 4, 4, 0]} onClick={open} className="cursor-pointer" isAnimationActive={false} />
          </BarChart>
        </ChartContainer>
        {list.length > 10 && <Button variant="ghost" size="sm" className="justify-self-start text-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>}
        {total > list.length && <Quiet>The {list.length} processes with the most marks, of {total.toLocaleString()}.</Quiet>}
      </CardContent>
    </Card>
  );
}

type Counted = { key: string; icon?: LucideIcon; label: string; n: number; part?: number; to?: string; pick?: () => void; active?: boolean };

function Line({ b, most }: { b: Counted; most: number }) {
  const inside = (
    <>
      <span className="flex w-full items-center justify-between gap-3 text-[13px]"><span className="flex min-w-0 items-center gap-1.5"><Glyph is={b.icon} className="size-3.5" /><span className={cn('min-w-0 truncate first-letter:uppercase', b.active && 'font-semibold')}>{b.label}</span></span>
        <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{b.part === undefined ? b.n.toLocaleString() : <><b className="font-semibold text-foreground">{b.part}</b> of {b.n}</>}</span></span>
      <Progress aria-hidden="true" value={b.part === undefined ? 100 : (b.part / b.n) * 100} style={{ width: `${Math.max((b.n / most) * 100, 2)}%` }}
        className={cn('h-1.5', b.part === undefined ? '*:data-[slot=progress-indicator]:bg-mark-seen' : 'bg-mark-rest *:data-[slot=progress-indicator]:bg-mark-bad')} />
    </>
  );
  const look = cn('gap-1.5 px-2 py-1.5', (b.to || b.pick) && 'hover:bg-muted', b.active && 'bg-muted');
  if (!b.to && !b.pick) return <Item size="xs" className={look}>{inside}</Item>;
  return (
    <Tooltip delayDuration={600}><TooltipTrigger asChild><Item asChild size="xs" className={look}>{b.to ? <a href={b.to}>{inside}</a> : <button type="button" aria-pressed={b.active} onClick={b.pick}>{inside}</button>}</Item></TooltipTrigger>
      <TooltipContent>{b.label}</TooltipContent></Tooltip>
  );
}

/** Counts side by side, narrow enough for the side of a page. With `part`, that share of each bar looks wrong. */
export function Bars({ list, n = 8 }: { list: Counted[]; n?: number }) {
  const [all, setAll] = useState(false);
  const most = Math.max(...list.map((b) => b.n), 1);
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <ItemGroup className="-mx-2 w-auto gap-0.5!">{(all ? list : list.slice(0, n)).map((b) => <div key={b.key} role="listitem"><Line b={b} most={most} /></div>)}</ItemGroup>
      {list.length > n && <Button variant="ghost" size="sm" className="-ml-1 justify-self-start text-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>}
    </div>
  );
}

/** How many of the approvals are given. */
export const Steps = ({ n, of }: { n: number; of: number }) => (
  <span className="flex items-center gap-2 text-xs text-muted-foreground"><Progress aria-hidden="true" value={(n / Math.max(of, 1)) * 100} className="h-1.5 w-14 bg-mark-rest *:data-[slot=progress-indicator]:bg-mark-seen" />{n} of {of} approved</span>
);

/** What `/summary` says about one item or everything, for the side of a page. */
export const Numbers = ({ s, title = 'How it is known' }: { s: any; title?: string }) => (
  <Box className="[&>div]:gap-5">
    <Fact title={`${title}: ${many(s.statements, 'statement')}`}><Known s={s} /></Fact>
    {s.processes?.found.length > 0 ? <Fact title="What looks wrong in each process"><Bars n={6} list={s.processes.found.map((p: any) => ({ key: p.id, label: p.name, n: p.statements, part: p.looks_wrong, to: linkTo(p.id) }))} /></Fact>
      : s.looks_wrong > 0 && <Note tone="bad" title={`${s.looks_wrong === 1 ? '1 statement looks' : `${s.looks_wrong} statements look`} wrong`} />}
  </Box>
);
/** The side stays while its numbers load, and goes away if there is nothing to show. */
export const numbers = (from: ReturnType<typeof useApi>, title?: string) => (from.error || from.data?.statements === 0 ? undefined : from.data ? <Numbers s={from.data} title={title} /> : <span />);
