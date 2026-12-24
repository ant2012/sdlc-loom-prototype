// The charts, and the numbers of one item. Orange is what looks wrong, teal what was seen running or done.
import { useState } from 'react';
import { Bar, BarChart, LabelList, XAxis, YAxis } from 'recharts';
import { cn } from 'cn';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, type ChartConfig } from '@/components/ui/chart';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { linkTo, many, type useApi } from '@/lib/api';
import { Box, Choice, Dot, Fact, Quiet } from '@/parts';

const share = (n: number, of: number) => `${n && Math.round((n / of) * 100) < 1 ? '<1' : Math.round((n / of) * 100)}%`;

const known = [
  ['seen', 'seen running', 'bg-mark-seen text-white dark:text-black'], ['read', 'only read from source', 'bg-mark-rest text-black dark:text-white'],
  ['differs', 'evidence against it', 'bg-mark-bad text-black'], ['nothing', 'no evidence', 'bg-mark-none text-black dark:text-white'],
] as const;

/** One whole, split by how each statement is known. */
export function Known({ s }: { s: any }) {
  const parts = known.filter(([k]) => s.known[k] > 0);
  return (
    <div className="grid grid-cols-1 gap-3">
      <ul className="flex h-7 gap-0.5">{parts.map(([k, label, look]) => {
        const text = `${s.known[k].toLocaleString()} ${label}, ${share(s.known[k], s.statements)}`;
        return (
          <Tooltip key={k}><TooltipTrigger asChild><li tabIndex={0} aria-label={text} style={{ flexGrow: s.known[k] }} className={cn('min-w-1.5 basis-0 rounded-sm px-2 font-mono text-xs leading-7 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50', look, s.known[k] / s.statements < 0.07 && 'px-0')}>
            {s.known[k] / s.statements >= 0.07 && share(s.known[k], s.statements)}</li></TooltipTrigger><TooltipContent>{text}</TooltipContent></Tooltip>);
      })}</ul>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">{parts.map(([k, label, look]) => <li key={k} className="flex items-center gap-2"><i className={cn('size-2.5 rounded-[3px]', look)} />{label}</li>)}</ul>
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

/** Counts side by side, narrow enough for the side of a page. With `part`, that share of each bar looks wrong. */
export function Bars({ list, n = 8 }: { list: { key: string; label: string; n: number; part?: number; to?: string; pick?: () => void; active?: boolean }[]; n?: number }) {
  const [all, setAll] = useState(false);
  const most = Math.max(...list.map((b) => b.n), 1);
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <ul className="-mx-2 grid grid-cols-1 gap-0.5">{(all ? list : list.slice(0, n)).map((b) => {
        const inside = (
          <>
            <span className="flex items-baseline justify-between gap-3 text-[13px]"><span className={cn('min-w-0 truncate first-letter:uppercase', b.active && 'font-semibold')}>{b.label}</span>
              <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{b.part === undefined ? b.n.toLocaleString() : <><b className="font-semibold text-foreground">{b.part}</b> of {b.n}</>}</span></span>
            <span className="flex h-1.5 gap-px" style={{ width: `${Math.max((b.n / most) * 100, 2)}%` }}>
              {b.part === undefined ? <i className="flex-1 rounded-full bg-mark-seen" /> : <>
                {b.part > 0 && <i className={cn('rounded-l-full bg-mark-bad', b.part === b.n && 'rounded-r-full')} style={{ flex: b.part }} />}
                {b.n > b.part && <i className={cn('rounded-r-full bg-mark-rest', !b.part && 'rounded-l-full')} style={{ flex: b.n - b.part }} />}</>}</span>
          </>
        );
        const look = 'grid w-full grid-cols-1 gap-1.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50';
        return <li key={b.key}>{b.to ? <a href={b.to} className={look} title={b.label}>{inside}</a> : b.pick ? <button type="button" aria-pressed={b.active} onClick={b.pick} className={cn(look, b.active && 'bg-muted')}>{inside}</button> : <div className={cn(look, 'hover:bg-transparent')}>{inside}</div>}</li>;
      })}</ul>
      {list.length > n && <Button variant="ghost" size="sm" className="-ml-1 justify-self-start text-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>}
    </div>
  );
}

/** A step for each approval: filled when it is given. */
export const Steps = ({ n, of }: { n: number; of: number }) => (
  <span className="flex items-center gap-2 text-xs text-muted-foreground"><span className="flex gap-0.5" aria-hidden="true">{of <= 10 && Array.from({ length: of }, (_, i) => <i key={i} className={cn('h-1.5 w-3.5 rounded-full', i < n ? 'bg-mark-seen' : 'bg-mark-rest')} />)}</span>{n} of {of} approved</span>
);

/** What `/summary` says about one item or everything, for the side of a page. */
export const Numbers = ({ s, title = 'How it is known' }: { s: any; title?: string }) => (
  <Box className="[&>div]:gap-5">
    <Fact title={`${title}: ${many(s.statements, 'statement')}`}><Known s={s} /></Fact>
    {s.processes?.found.length > 0 ? <Fact title="What looks wrong in each process"><Bars n={6} list={s.processes.found.map((p: any) => ({ key: p.id, label: p.name, n: p.statements, part: p.looks_wrong, to: linkTo(p.id) }))} /></Fact>
      : s.looks_wrong > 0 && <p><Dot tone="bad" />{s.looks_wrong === 1 ? '1 statement looks' : `${s.looks_wrong} statements look`} wrong</p>}
  </Box>
);
/** The side stays while its numbers load, and goes away if there is nothing to show. */
export const numbers = (from: ReturnType<typeof useApi>, title?: string) => (from.error || from.data?.statements === 0 ? undefined : from.data ? <Numbers s={from.data} title={title} /> : <span />);
