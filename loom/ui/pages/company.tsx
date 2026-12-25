// The company: numbers, trees, and the page of one item.
import { useContext, useState } from 'react';
import { ChevronRight, LayoutDashboard, SearchX, UserX, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Glyph, kindIcons, stateIcons } from '@/icons';
import { linkTo, many, Me, plural, useApi, useKept, usePages, useSettled, words } from '@/lib/api';
import { Box, companyStep, Fact, First, Kind, Loaded, Page, Pages, Ref, Refs, Row, Rows, SearchBox, Section, State, Tags, upper, wayTo, Wrong } from '@/parts';
import { ItemFacts } from './more';
import { numbers } from '@/charts';
import { ProcessMap } from '@/flow';
import { Overview } from './overview';
import { Talk } from '@/talk';
import { ScenarioRows } from './scenario';

const views: [string, string, LucideIcon][] = [['overview', 'Overview', LayoutDashboard], ['business', 'Business', kindIcons.process!], ['systems', 'Systems', kindIcons.system!], ['people', 'Teams and people', kindIcons.team!], ['gaps', 'Nobody responsible', UserX]];

export function Company() {
  const [view, setView] = useKept('loom-view', 'overview');
  const [text, setText] = useState('');
  const typed = useSettled(text);
  return (
    <Page title="Company" lead="Who does what, and how much of it is described.">
      <Tabs value={typed ? '' : view} onValueChange={(v) => { setText(''); setView(v); }} className="min-w-0 gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5"><div className="max-w-full overflow-x-auto"><TabsList>{views.map(([v, l, Icon]) => <TabsTrigger key={v} value={v}><Icon aria-hidden="true" />{l}</TabsTrigger>)}</TabsList></div>
          <SearchBox label="Search the company" hint="Find a team, person, process, system…" value={text} set={setText} /></div>
        {typed ? <Found typed={typed} /> : views.map(([v]) => <TabsContent key={v} value={v} className="min-w-0">{v === 'overview' ? <Overview /> : v === 'gaps' ? <Gaps />
          : <Card className="py-2"><CardContent className="px-2"><Branches path={`/tree?view=${v}`} /></CardContent></Card>}</TabsContent>)}
      </Tabs>
    </Page>
  );
}

const Found = ({ typed }: { typed: string }) => (
  <Pages from={usePages(`/items?${new URLSearchParams({ words: typed })}`)} none="Nothing has this name.">{(list) => (
    <Rows>{list.map((i) => <Row key={i.id} to={linkTo(i.id)} title={i.name} note={`${i.kind} ${i.id}`} tags={<><Talk about={i} inside /><Covered c={i.coverage} /></>} />)}</Rows>
  )}</Pages>
);

/** All items of one kind, behind the numbers of the overview. */
export const OfKind = ({ kind }: { kind: string }) => (
  <Page path={[companyStep, { name: upper(plural(kind)) }]} title={upper(plural(kind))}>
    <Pages from={usePages(`/items?${new URLSearchParams({ kind })}`)} none="None yet.">{(list) => (
      <Rows>{list.map((i) => <Row key={i.id} to={linkTo(i.id)} title={i.name} note={i.description ? `${i.id}, ${i.description}` : i.id} tags={<><Talk about={i} inside /><Covered c={i.coverage} /></>} />)}</Rows>
    )}</Pages>
  </Page>
);

const Gaps = () => (
  <Pages from={usePages('/gaps')} none="Someone is responsible for everything.">{(list) => (
    <Rows>{list.map((g) => <Row key={g.item.id} to={linkTo(g.item.id)} title={g.item.name} note={g.missing} />)}</Rows>
  )}</Pages>
);

const Covered = ({ c }: { c?: any }) => c && (
  <Tags className="ml-auto justify-end">
    {c.looks_wrong > 0 && <Wrong inside n={c.looks_wrong} />}
    {c.not_covered > 0 && <Badge variant="warn"><SearchX aria-hidden="true" />{many(c.not_covered, 'known gap')}</Badge>}
    {c.waiting_for_approval > 0 && <Badge variant="quiet"><Glyph is={stateIcons.proposed} className="text-current" />{c.waiting_for_approval} proposed</Badge>}
    {(c.approved > 0 || !c.waiting_for_approval) && <span className="text-xs text-muted-foreground">{c.approved ? many(c.approved, 'scenario') : 'no scenarios'}</span>}
  </Tags>
);

const Branches = ({ path }: { path: string }) => (
  <Pages from={usePages(path)} none="Nothing here yet.">{(list) => <ul>{list.map((b) => <Branch key={b.id} b={b} />)}</ul>}</Pages>
);

function Branch({ b }: { b: any }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}><li>
      <div className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-1 py-1 pr-2.5 hover:bg-muted/60">
        {b.can_open ? <CollapsibleTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`${open ? 'Close' : 'Open'} ${b.name}`} className="group/b text-muted-foreground"><ChevronRight className="transition-transform group-data-[state=open]/b:rotate-90" /></Button></CollapsibleTrigger> : <span className="w-7" />}
        <Ref plain icon to={b} className="text-[15px] text-foreground" />
        {b.kind !== 'scenario' && <span className="text-xs text-muted-foreground">{b.kind}</span>}
        {b.serves?.length > 0 && <span className="text-xs text-muted-foreground">also for {b.serves.map((p: any) => p.name).join(', ')}</span>}
        {b.only_for && <span className="text-xs text-muted-foreground">only {b.only_for.name}</span>}
        {b.note && <State value={b.note} />}
        {b.missing?.map((m: string) => <Badge key={m} variant="bad"><UserX aria-hidden="true" />{m}</Badge>)}
        <Talk about={b} inside />
        <Covered c={b.coverage} />
      </div>
      <CollapsibleContent className="ml-4.5 border-l pl-2 max-sm:ml-2 max-sm:pl-1">{open && <Branches path={`/tree?under=${b.id}`} />}</CollapsibleContent>
    </li></Collapsible>
  );
}

const filters: Record<string, string> = { BP: 'process', MO: 'module', PD: 'product', TE: 'team', PE: 'concerns' };
/** How a link reads from either end. */
const reads: Record<string, [from: string, to: string]> = {
  parent_of: ['Contains', 'Part of'], member_of: ['Member of', 'Members'], leads: ['Leads', 'Led by'], approves: ['Approves', 'Approved by'],
  delivers: ['Delivers', 'Delivered by'], has_stake: ['Has a stake in', 'Stakeholders'], serves: ['Serves', 'Served by'],
  built_on: ['Built on', 'Basis of'], sold_with: ['Sold with', 'Sold with'], consists_of: ['Consists of', 'Part of'],
  depends_on: ['Depends on', 'Needed by'], exposes: ['Offers', 'Offered by'], uses: ['Uses', 'Used by'], excused_from: ['Does not take part in', 'Do not take part'],
};

export function Thing({ id }: { id: string }) {
  const me = useContext(Me);
  const from = useApi(`/items/${id}`);
  const told = numbers(useApi(`/summary?about=${id}`));
  const filter = filters[id.split('-')[0]!];
  return (
    <Loaded from={from}>{(i) => {
      const groups = Map.groupBy(i.links as any[], (l) => (reads[l.kind] ? reads[l.kind]![l.from.id === i.id ? 0 : 1] : l.from.id === i.id ? l.kind : `${l.kind} (from)`));
      return (
        <Page path={i.need ? [{ name: 'Needs', to: '#/needs' }, { name: i.id, id: i.id }] : i.decision ? [companyStep, { name: 'Decisions', to: '#/company/decisions' }, { name: i.id, id: i.id }] : wayTo(i.above, i.id)} title={i.name}
          tags={<><Kind is={i.kind}>{i.team_type ? `${words(i.team_type)} ` : ''}{i.kind}</Kind>{i.fictional && <Badge variant="quiet">invented for the prototype</Badge>}</>} lead={i.need?.words ?? i.description} wide={i.flow && <ProcessMap flow={i.flow} />}
          aside={<div className="grid grid-cols-1 gap-4">{told}{groups.size > 0 && <Box className="[&>div]:gap-4">{[...groups].map(([label, links]) => (
            <Fact key={label} title={`${label}${links.length > 8 ? ` (${links.length})` : ''}`}><First list={links}>{(some) => <Refs plain list={some.map((l) => (l.from.id === i.id ? l.to : l.from))} />}</First></Fact>
          ))}</Box>}</div>}>
          <ItemFacts i={i} me={me} done={from.reload} />
          {filter && <Section title={id.startsWith('PE') ? 'Scenarios that concern them' : 'Scenarios'}><ScenarioRows filter={{ [filter]: id }} none="None yet." /></Section>}
          {i.not_covered.length > 0 && <Section title="Known, but not described" count={i.not_covered.length}><Rows>{i.not_covered.map((n: string) => <Row key={n} icon={SearchX}><p>{n}</p></Row>)}</Rows></Section>}
        </Page>
      );
    }}</Loaded>
  );
}
