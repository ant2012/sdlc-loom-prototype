// Loom's own pieces, made of the components of shadcn/ui.
import { Fragment, useContext, useEffect, useState, type ReactNode } from 'react';
import { ChevronsUpDown, CircleAlert, Info, MoreHorizontal, SearchIcon, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { toast } from 'sonner';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Avatar as Round, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger } from '@/components/ui/trace';
import { Glyph, iconOf, kindIcons, stateIcons } from '@/icons';
import { call, Changed, copied, linkTo, Me, useApi, useSettled, words, type Brief, type usePages } from '@/lib/api';

/** The sign of Loom: two threads that run side by side and never mix. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path className="fill-mark-bad" d="M0.6 3.97a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM16.66 3.97a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM8.63 12a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM0.6 20.03a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM16.66 20.03a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM3.97 3.97L7.34 3.97A4.66 4.66 0 0 0 12 8.63L12 12L8.63 12A4.66 4.66 0 0 0 3.97 7.34ZM12 12L15.37 12A4.66 4.66 0 0 0 20.03 16.66L20.03 20.03L16.66 20.03A4.66 4.66 0 0 0 12 15.37Z" />
    <path className="fill-mark-seen" d="M8.63 3.97a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM0.6 12a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM16.66 12a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM8.63 20.03a3.37 3.37 0 1 1 6.74 0a3.37 3.37 0 1 1 -6.74 0ZM12 3.97L15.37 3.97A4.66 4.66 0 0 0 20.03 8.63L20.03 12L16.66 12A4.66 4.66 0 0 0 12 7.34ZM3.97 12L7.34 12A4.66 4.66 0 0 0 12 16.66L12 20.03L8.63 20.03A4.66 4.66 0 0 0 3.97 15.37Z" />
  </svg>
);

// ---- Page ----

/** One step of the way to a page. The last one is the page itself, and has no address. */
export type Step = { name: string; to?: string; id?: string };
export const companyStep: Step = { name: 'Company', to: '#/company' };
/** The way to an item through the company, as the trees show it. */
export const wayTo = (above: Brief[], id: string): Step[] => [companyStep, ...above.map((a) => ({ ...a, to: linkTo(a.id) })), { name: id, id }];

/** The whole way. On a small screen, only its start, the step above, and the page. The rest opens from the dots. */
function Crumbs({ path }: { path: Step[] }) {
  const inside = path.slice(1, -2);
  const link = (s: Step) => <BreadcrumbLink href={s.to} className="flex items-center gap-1.5">{s.id && <Glyph is={iconOf(s.id)} />}{s.name}</BreadcrumbLink>;
  return (
    <Breadcrumb><BreadcrumbList>{path.map((s, n) => (
      <Fragment key={n}>
        {n > 0 && <BreadcrumbSeparator className={cn(inside.includes(s) && 'max-md:hidden')} />}
        {n === path.length - 1 ? <BreadcrumbItem><BreadcrumbPage className={cn('flex items-center gap-1.5', s.id && 'font-mono text-xs')}>{s.id && <Glyph is={iconOf(s.id)} />}{s.name}</BreadcrumbPage></BreadcrumbItem>
          : <BreadcrumbItem className={cn(inside.includes(s) && 'max-md:hidden')}>{link(s)}</BreadcrumbItem>}
        {n === 0 && inside.length > 0 && <>
          <BreadcrumbSeparator className="md:hidden" />
          <BreadcrumbItem className="md:hidden"><DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Show ${inside.map((i) => i.name).join(', ')}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto">{inside.map((i) => <DropdownMenuItem key={i.to} asChild><a href={i.to}>{i.id && <Glyph is={iconOf(i.id)} />}{i.name}</a></DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu></BreadcrumbItem></>}
      </Fragment>
    ))}</BreadcrumbList></Breadcrumb>
  );
}

export function Page({ path = [], title, tags, lead, aside, decides, wide, children }: {
  path?: Step[]; title: string; tags?: ReactNode; lead?: ReactNode; aside?: ReactNode; decides?: boolean; wide?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-7">
      <header className="grid grid-cols-1 gap-3">
        {path.length > 0 && <Crumbs path={path} />}
        <h1 className="max-w-3xl font-mono text-2xl leading-tight font-semibold tracking-tighter text-balance md:text-[1.7rem]">{title}</h1>
        {tags && <Tags>{tags}</Tags>}
        {lead && <div className="max-w-[72ch] text-base text-muted-foreground">{lead}</div>}
      </header>
      {wide}
      {aside ? (
        <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid min-w-0 grid-cols-1 gap-8">{children}</div>
          <aside className={cn('min-w-0 lg:sticky lg:top-20', decides && 'max-lg:order-first')}>
            <ScrollArea className="*:data-[slot=scroll-area-viewport]:p-px lg:*:data-[slot=scroll-area-viewport]:max-h-[calc(100svh-6rem)] [&>[data-slot=scroll-area-viewport]>div]:block!">{aside}</ScrollArea></aside>
        </div>
      ) : <div className="grid min-w-0 grid-cols-1 gap-8">{children}</div>}
    </div>
  );
}

export const Section = ({ title, count, children }: { title: string; count?: number; children: ReactNode }) => (
  <section className="grid min-w-0 gap-3">
    <h2 className="flex items-center gap-2 font-mono text-sm font-semibold tracking-tight">{title}{count !== undefined && <span className="font-normal text-muted-foreground">{count.toLocaleString()}</span>}</h2>
    {children}
  </section>
);

export const Box = ({ children, className }: { children: ReactNode; className?: string }) => <Card className={className}><CardContent className="grid grid-cols-1 gap-3">{children}</CardContent></Card>;
export const Fact = ({ title, children }: { title: string; children: ReactNode }) => <div className="grid grid-cols-1 gap-1.5"><h3 className="text-xs font-medium text-muted-foreground">{title}</h3>{children}</div>;
export const Quiet = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('text-[13px] text-muted-foreground', className)}>{children}</p>;
export const Tags = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('flex flex-wrap items-center gap-1.5 text-[13px]', className)}>{children}</div>;
export const Buttons = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>;
export const Quote = ({ children, by }: { children: ReactNode; by: ReactNode }) => (
  <Item asChild variant="muted" size="sm"><blockquote><ItemContent><p>{children}</p><ItemDescription className="text-[13px]">{by}</ItemDescription></ItemContent></blockquote></Item>
);
/** Something to know before reading on. It is there from the start, so screen readers do not interrupt for it. */
export const Note = ({ tone, title, children }: { tone?: 'warn' | 'bad'; title?: ReactNode; children?: ReactNode }) => (
  <Alert role="note" variant={tone ?? 'default'}>{tone ? <TriangleAlert /> : <Info />}{title && <AlertTitle>{title}</AlertTitle>}{children && <AlertDescription className="grid gap-2 text-foreground">{children}</AlertDescription>}</Alert>
);
export const Failed = ({ children }: { children: ReactNode }) => <Alert variant="destructive"><CircleAlert /><AlertDescription>{children}</AlertDescription></Alert>;
export const Nothing = ({ children }: { children: ReactNode }) => <Empty className="border border-dashed p-8"><EmptyHeader><EmptyDescription>{children}</EmptyDescription></EmptyHeader></Empty>;

// ---- States ----

const tones: Record<string, 'good' | 'warn' | 'bad'> = {
  in_effect: 'good', approved: 'good', proven: 'good', agreed: 'good', not_affected: 'good', matches: 'good',
  partly_in_effect: 'warn', unanswered: 'warn', switched_off: 'warn', partly: 'warn', not_yet: 'warn',
  objected: 'bad', affected: 'bad', differs: 'bad',
  cannot_tell: 'warn', not_assessed: 'warn', missing: 'warn', open: 'warn', proposed: 'warn',
};
export const State = ({ value }: { value: string }) => <Badge variant={tones[value] ?? 'quiet'}><Glyph is={stateIcons[value]} className="text-current" />{words(value)}</Badge>;
const where: Record<string, string> = { production: ' in production', testing_environment: ' in testing environment', both: ', partly in testing environment' };
/** Next to "in effect": whether anyone has seen it, and where. What nobody gets yet cannot be proven. */
export const Proven = ({ s }: { s: any }) => s.evidence_level && s.evidence_level !== 'not_in_effect' && (
  <Badge variant={tones[s.evidence_level]}><Glyph is={stateIcons[s.evidence_level]} className="text-current" />
    {s.evidence_level === 'proven' ? `proven${where[s.proven_in]}` : s.evidence_level === 'partly' ? `${s.seen} proven${s.proven_in === 'production' ? '' : where[s.proven_in]}` : s.evidence_level === 'differs' ? 'differs' : 'not proven yet'}</Badge>);
/** How many statements look wrong. In an item with others inside, one is counted too. */
export const Wrong = ({ n, inside }: { n: number; inside?: boolean }) => <Badge variant="bad"><TriangleAlert aria-hidden="true" />{n > 1 ? `${n} look` : inside ? '1 looks' : 'looks'} wrong</Badge>;
export const Kind = ({ is, children }: { is: string; children?: ReactNode }) => <Badge variant="quiet"><Glyph is={kindIcons[is]} className="text-current" />{children ?? is}</Badge>;

const initials = (name: string) => name.split(' ').map((w) => w[0]).slice(0, 2).join('');
export const Person = ({ name, state }: { name: string; state?: string }) => (
  <Round className="size-7 shrink-0" aria-hidden="true"><AvatarFallback className={cn('font-mono text-[10px]', state === 'approved' && 'bg-good text-good-foreground', state === 'objected' && 'bg-bad text-bad-foreground')}>{initials(name)}</AvatarFallback></Round>
);

// ---- Links ----

/** What is behind a link, without leaving the page. Read only when someone stops at it. */
function Peek({ id }: { id: string }) {
  const { data: i, error } = useApi(id.startsWith('SC-') ? `/scenarios/${id}` : id.startsWith('PP-') ? `/proposals/${id}` : `/items/${id}`);
  if (error) return <Quiet>{error}</Quiet>;
  if (!i) return <div className="grid gap-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-full" /></div>;
  const about = i.situation ?? i.why ?? i.need?.words ?? i.description;
  return (
    <div className="grid gap-2 text-sm">
      <Tags><span className="font-mono text-xs text-muted-foreground">{id}</span>{i.state ? <State value={i.state} /> : <Kind is={i.kind} />}<Proven s={i} /></Tags>
      <strong className="font-medium">{i.title ?? i.name}</strong>
      {about && <p className="line-clamp-4 text-[13px] text-muted-foreground">{about}</p>}
    </div>
  );
}

/** With `icon`, for a list. Inside a sentence it would be in the way. */
export const Ref = ({ to, plain, icon, className }: { to: Brief; plain?: boolean; icon?: boolean; className?: string }) => (
  <HoverCard openDelay={450} closeDelay={100}>
    <HoverCardTrigger asChild><a href={linkTo(to.id)} className={cn('text-link underline-offset-4 hover:underline', className)}>{icon && <Glyph is={iconOf(to.id)} className="mr-2 inline align-[-3px]" />}{!plain && <span className="mr-2 font-mono text-xs text-muted-foreground">{to.id}</span>}{to.name}</a></HoverCardTrigger>
    <HoverCardContent align="start" className="w-80"><Peek id={to.id} /></HoverCardContent>
  </HoverCard>
);
export const Refs = ({ list, plain }: { list: Brief[]; plain?: boolean }) => (
  list.length ? <ul className="grid gap-1.5 text-sm">{list.map((i) => <li key={i.id}><Ref icon to={i} plain={plain} /></li>)}</ul> : <Quiet>None</Quiet>
);
export const Out = ({ to }: { to: string }) => (
  /^https?:\/\//.test(to) ? <a href={to} target="_blank" rel="noreferrer" className="break-all text-link underline-offset-4 hover:underline">{to.replace(/^https?:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\//, '')}</a> : <>{to}</>
);

// ---- Lists ----

export const Rows = ({ children, flat }: { children: ReactNode; flat?: boolean }) => {
  const list = <ItemGroup className="gap-0! divide-y">{children}</ItemGroup>;
  return flat ? list : <Card className="gap-0 py-0">{list}</Card>;
};
/** One line of a list. With `to`, all of it is the link, and the icon is that of the item it leads to. */
export function Row({ to, icon = iconOf(to ?? ''), title, note, tags, children }: { to?: string; icon?: LucideIcon; title?: ReactNode; note?: ReactNode; tags?: ReactNode; children?: ReactNode }) {
  const inside = (
    <>
      {icon && <ItemMedia className="translate-y-0.5 self-start"><Glyph is={icon} /></ItemMedia>}
      <ItemContent className="min-w-60">
        {title && <ItemTitle className="line-clamp-none text-[15px]">{title}</ItemTitle>}
        {note && <ItemDescription className="line-clamp-3 text-[13px]">{note}</ItemDescription>}
        {children && <div className="grid gap-1.5">{children}</div>}
      </ItemContent>
      {tags && <ItemActions className="flex-wrap gap-1.5">{tags}</ItemActions>}
    </>
  );
  const look = 'rounded-none border-0 px-4 py-3';
  return <div role="listitem">{to ? <Item asChild className={look}><a href={to}>{inside}</a></Item> : <Item className={look}>{inside}</Item>}</div>;
}

export function Loaded({ from, children }: { from: ReturnType<typeof useApi>; children: (data: any) => ReactNode }) {
  if (from.error) return <Failed>{from.error}</Failed>;
  return from.data === undefined ? <Waiting /> : <>{children(from.data)}</>;
}
/** Shown only if it takes a moment, so quick pages do not flicker. */
const Waiting = () => (
  <div role="status" aria-label="Loading" className="grid animate-in gap-3 delay-200 duration-300 fill-mode-both fade-in">
    <Skeleton className="h-7 w-2/5" /><Skeleton className="h-4 w-3/5" /><Skeleton className="mt-3 h-40 w-full rounded-xl" />
  </div>
);

export function Pages({ from, children, none }: { from: ReturnType<typeof usePages>; children: (found: any[]) => ReactNode; none: string }) {
  const [busy, setBusy] = useState(false);
  const left = from.total - from.found.length;
  if (from.loading) return <Waiting />;
  return (
    <div className="grid gap-3">
      {from.found.length > 0 ? children(from.found) : !from.error && <Nothing>{none}</Nothing>}
      {from.error && <Failed>{from.error}</Failed>}
      {left > 0 && <Button variant="outline" disabled={busy} onClick={async () => { setBusy(true); await from.next(); setBusy(false); }}>{busy && <Spinner />}Show more, {left.toLocaleString()} left</Button>}
    </div>
  );
}

/** The first few of a list that is already here, and the rest when asked. */
export function First({ list, n = 8, children }: { list: any[]; n?: number; children: (list: any[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <>{children(all ? list : list.slice(0, n))}{!all && list.length > n && <Button variant="ghost" size="sm" className="justify-self-start text-link" onClick={() => setAll(true)}>Show all {list.length.toLocaleString()}</Button>}</>;
}

/** A small thing to open inside a text. */
export const More = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <TraceCollapsible className="text-[13px]">
    <TraceCollapsibleTrigger className="flex-wrap gap-1.5">{label}</TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="text-foreground">{children}</TraceCollapsibleContent>
  </TraceCollapsible>
);
/** Which statements are meant, in their own words. Their short names are only for agents. */
export const Meant = ({ list }: { list?: { key?: string; when?: string; then?: string }[] }) => (list?.length ? (
  <ul className="grid gap-1 text-[13px]">{list.map((s, i) => <li key={i}><span className="font-medium">{s.when ?? 'What happens normally'}:</span> <span className="text-muted-foreground">{s.then}</span></li>)}</ul>
) : null);
/** A card that opens. */
export const Fold = ({ title, tags, open, children }: { title: ReactNode; tags?: ReactNode; open?: boolean; children: ReactNode }) => (
  <Card className="py-0"><Accordion type="single" collapsible defaultValue={open ? 'it' : undefined}><AccordionItem value="it">
    <AccordionTrigger className="items-center gap-2.5 px-4 py-3 text-[15px]"><span className="flex-1">{title}</span>{tags}</AccordionTrigger>
    <AccordionContent className="border-t p-4"><div className="grid grid-cols-1 gap-3">{children}</div></AccordionContent>
  </AccordionItem></Accordion></Card>
);

// ---- Choosing ----

const NONE = '-';
export const upper = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** One of a few. Many choices become a menu. */
export function Choice({ label, options, value, set }: { label: string; options: [value: string, label: string, icon?: LucideIcon][]; value: string; set: (v: string) => void }) {
  const choose = (v: string) => v && set(v === NONE ? '' : v);
  if (options.length > 5 || options.reduce((n, [, l]) => n + l.length, 0) > 60) {
    return (
      <Select value={value || NONE} onValueChange={choose}><SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([v, l, icon]) => <SelectItem key={v} value={v || NONE}><Glyph is={icon} />{upper(l)}</SelectItem>)}</SelectContent></Select>
    );
  }
  return (
    <ToggleGroup type="single" variant="segment" spacing={0} aria-label={label} value={value || NONE} onValueChange={choose} className="h-8 max-w-full gap-0.5 overflow-x-auto bg-muted p-[3px]">
      {options.map(([v, l, icon]) => <ToggleGroupItem key={v} value={v || NONE}><Glyph is={icon} className="size-3.5 text-current" />{upper(l)}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

export const Filters = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2.5">{children}</div>;
export const SearchBox = ({ label, hint, value, set }: { label: string; hint: string; value: string; set: (v: string) => void }) => (
  <InputGroup className="min-w-64 flex-1 basis-full md:basis-72"><InputGroupInput type="search" id="words" aria-label={label} placeholder={hint} value={value} onChange={(e) => set(e.target.value)} /><InputGroupAddon><SearchIcon /></InputGroupAddon></InputGroup>
);

/** Finds one item among any number, by typing a part of its name or ID. */
function Search({ kind, label, pick, children }: { kind?: string; label: string; pick: (item: any) => void; children?: ReactNode }) {
  const [text, setText] = useState('');
  const typed = useSettled(text);
  const items = useApi(`/items?${new URLSearchParams({ ...(kind && { kind }), ...(typed && { words: typed }) })}`);
  // The earlier results stay until the new ones are there.
  const [shown, setShown] = useState<{ total: number; found: any[] }>();
  useEffect(() => { if (items.data) setShown(items.data); }, [items.data]);
  const found = (shown?.found ?? []).slice(0, 9);
  // Enter takes the first result, also when the list has changed.
  const [at, setAt] = useState('');
  useEffect(() => { if (typed && shown?.found[0]) setAt(shown.found[0].id); }, [shown]);
  // Not before the results belong to what was typed.
  const choose = (i: any) => { if (typed === text.trim() && items.data === shown) pick(i); };
  return (
    <Command shouldFilter={false} value={at} onValueChange={setAt}>
      <CommandInput autoFocus aria-label={label} placeholder={label} value={text} onValueChange={setText} />
      <CommandList>
        {shown && <CommandEmpty>Nothing has this name</CommandEmpty>}
        {!typed && children}
        {found.length > 0 && <CommandGroup heading={shown!.total > found.length ? `${found.length} of ${shown!.total.toLocaleString()}. Type to narrow it down` : undefined}>{found.map((i) => (
          <CommandItem key={i.id} value={i.id} onSelect={() => choose(i)}><Glyph is={kindIcons[i.kind]} /><span className="truncate">{i.name}</span><CommandShortcut className="shrink-0 font-mono tracking-normal">{i.kind} {i.id}</CommandShortcut></CommandItem>
        ))}</CommandGroup>}
        {items.error && <Failed>{items.error}</Failed>}
      </CommandList>
    </Command>
  );
}

export const Finder = ({ open, close, pick, ...search }: { open: boolean; close: () => void; kind?: string; label: string; pick: (item: any) => void; children?: ReactNode }) => (
  <CommandDialog open={open} onOpenChange={(o) => !o && close()} title={search.label} description="Type a part of its name or ID" className="top-[12vh] sm:max-w-xl"><Search {...search} pick={(i) => { pick(i); close(); }} /></CommandDialog>
);

/** Chooses one item in a form or a filter. */
export function Picker({ kind, label, value, set, clear }: { kind?: string; label: string; value?: Brief; set: (item?: Brief) => void; clear?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild><Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={value ? `${label}: ${value.name}` : label} className="justify-between font-normal"><span className={cn('truncate', !value && 'text-muted-foreground')}>{value?.name ?? label}</span><ChevronsUpDown className="opacity-50" /></Button></PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-0"><Search kind={kind} label={label} pick={(i) => { set(i); setOpen(false); }}>
        {clear && value && <CommandGroup><CommandItem value="-clear" onSelect={() => { set(undefined); setOpen(false); }}>{clear}</CommandItem></CommandGroup>}</Search></PopoverContent>
    </Popover>
  );
}

// ---- Acting ----

/** One more thing to say in the form of an action. With `kind`, an item to find, or `several`; with `options`, a choice. */
export type Ask = { name: string; label: string; kind?: string; options?: [value: string, label: string][]; several?: boolean; optional?: boolean };

const filled = (value: any) => (Array.isArray(value) ? value.length > 0 : !!value);

/** Chooses any number of items. */
const Several = ({ kind, list, set }: { kind: string; list: Brief[]; set: (list: Brief[]) => void }) => (
  <div className="grid gap-2">
    {list.length > 0 && <ul className="flex flex-wrap gap-1.5">{list.map((i) => (
      <li key={i.id}><Button type="button" variant="secondary" size="sm" aria-label={`Leave out ${i.name}`} onClick={() => set(list.filter((x) => x.id !== i.id))}>{i.name}<X aria-hidden="true" /></Button></li>))}</ul>}
    <Picker kind={kind} label={list.length ? 'Add another…' : 'Choose…'} set={(i) => i && !list.some((x) => x.id === i.id) && set([...list, i])} />
  </div>
);

/** A button that asks for what is needed, and shows a refusal of the rules where it was pressed. With `about`, it always asks first. */
export function Action({ label, icon: Icon, path, body = {}, reason, required, fields = [], done, main, about }: {
  label: string; icon?: LucideIcon; path: string; body?: object; reason?: string; required?: boolean; fields?: Ask[]; done: () => void; main?: boolean; about?: string;
}) {
  const me = useContext(Me);
  const changed = useContext(Changed);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [more, setMore] = useState<Record<string, any>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (copied) {
      setOpen(false);
      toast.info(`“${label}” does nothing here`, { description: 'This is a read-only copy, so nothing is saved.' });
      return;
    }
    setBusy(true);
    setError('');
    try {
      await call(path, me, { ...body, ...(reason && text.trim() && { [reason]: text.trim() }),
        ...Object.fromEntries(fields.flatMap((f) => (filled(more[f.name]) ? [[f.name, f.several ? more[f.name].map((i: Brief) => i.id) : more[f.name].id ?? more[f.name]]] : []))) });
      setOpen(false);
      setText('');
      setMore({});
      toast.success(`Done: ${label}`);
      done();
      changed();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const asks = !!(reason || fields.length || about);
  const button = <Button variant={main ? 'default' : 'outline'} disabled={busy} onClick={asks ? undefined : () => void run()}>{busy && !open ? <Spinner /> : Icon && <Icon aria-hidden="true" />}{label}</Button>;
  if (!asks) return <span className="grid gap-2">{button}{error && <span role="alert"><Failed>{error}</Failed></span>}</span>;
  const incomplete = (required && !text.trim()) || fields.some((f) => !f.optional && !filled(more[f.name]));
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setError(''); }}>
      <DialogTrigger asChild>{button}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (!incomplete) void run(); }}>
          <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription className={about ? '' : 'sr-only'}>{about ?? 'Fill in what is needed'}</DialogDescription></DialogHeader>
          {(reason || fields.length > 0 || error) && <FieldGroup className="gap-4">
            {fields.map((f) => {
              const set = (v: any) => setMore((m) => ({ ...m, [f.name]: v }));
              return (
                <Field key={f.name}><FieldLabel htmlFor={`ask-${f.name}`}>{f.label}{f.optional && <span className="font-normal text-muted-foreground">optional</span>}</FieldLabel>
                  {f.several ? <Several kind={f.kind!} list={more[f.name] ?? []} set={set} />
                    : f.kind ? <Picker kind={f.kind} label="Choose…" value={more[f.name]} set={set} clear={f.optional ? 'Nobody or nothing' : undefined} />
                    : f.options ? <Select value={more[f.name] ?? ''} onValueChange={set}><SelectTrigger id={`ask-${f.name}`} className="w-full"><SelectValue placeholder="Choose…" /></SelectTrigger><SelectContent>{f.options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>
                      : <Input id={`ask-${f.name}`} value={more[f.name] ?? ''} onChange={(e) => set(e.target.value)} />}</Field>
              );
            })}
            {reason && <Field><FieldLabel htmlFor="ask-text">{required ? { words: 'In their own words', question: 'Your question', answer: 'Your answer', opinion: 'What you think' }[reason] ?? 'Why' : 'Note'}{!required && <span className="font-normal text-muted-foreground">optional</span>}</FieldLabel>
              <Textarea id="ask-text" rows={4} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }} /></Field>}
            {error && <div role="alert"><Failed>{error}</Failed></div>}
          </FieldGroup>}
          <DialogFooter><DialogClose asChild><Button type="button" variant="ghost">Cancel</Button></DialogClose><Button type="submit" disabled={busy || incomplete}>{busy && <Spinner />}{label}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Text in which web addresses can be clicked. */
export const Linked = ({ children }: { children: string }) => <>{children.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:)])/).map((part, i) => (
  i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer" className="break-words text-link underline-offset-4 hover:underline">{part.replace(/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:pull|issues)\/(\d+).*/, '#$1').replace(/^https:\/\/(github\.com\/)?/, '')}</a> : part))}</>;
