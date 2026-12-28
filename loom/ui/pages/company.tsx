// The company: numbers, trees, and the page of one item.
import { useContext, useState } from 'react';
import { ChevronRight, LayoutDashboard, ListTree, SearchX, UserX, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Glyph, kindIcons, stateIcons } from '@/icons';
import { linkTo, many, Me, named, plural, useApi, useKept, usePages, useSettled, words } from '@/lib/api';
import { Box, Choice, companyStep, Fact, Filters, First, Fold, Kind, Loaded, Page, Pages, Ref, Refs, Row, Rows, SearchBox, Section, State, Tags, upper, wayTo, Wrong } from '@/parts';
import { ItemFacts, PastActions } from './more';
import { numbers } from '@/charts';
import { ProcessMap } from '@/flow';
import { Overview } from './overview';
import { Talk } from '@/talk';
import { ScenarioList, ScenarioRows } from './scenario';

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
  <Pages from={usePages(`/items?${new URLSearchParams({ words: typed })}`)} none="Nothing has this name.">{(list) => <Items list={list} />}</Pages>
);
const Items = ({ list }: { list: any[] }) => <Rows>{list.map((i) => <Row key={i.id} to={linkTo(i.id)} title={i.name} note={`${i.kind} ${i.id}`} tags={<><Talk about={i} inside /><Covered c={i.coverage} /></>} />)}</Rows>;

/** All items of one kind, behind the numbers of the overview. */
export function OfKind({ kind }: { kind: string }) {
  const [text, setText] = useState('');
  const typed = useSettled(text);
  return (
    <Page path={[companyStep, { name: upper(plural(kind)) }]} title={upper(plural(kind))}>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <SearchBox label={`Search ${plural(kind)}`} hint="A name, an ID, or words of the description" value={text} set={setText} />
        <Pages from={usePages(`/items?${new URLSearchParams({ kind, ...(typed && { words: typed }) })}`)} none={typed ? 'Nothing matches.' : 'None yet.'}>{(list) => (
          <Rows>{list.map((i) => <Row key={i.id} to={linkTo(i.id)} title={i.name} note={i.description ? `${i.id}, ${i.description}` : i.id} tags={<><Talk about={i} inside /><Covered c={i.coverage} /></>} />)}</Rows>
        )}</Pages>
      </div>
    </Page>
  );
}

const Gaps = () => (
  <Pages from={usePages('/gaps')} none="Someone is responsible for everything.">{(list) => (
    <Rows>{list.map((g) => <Row key={g.item.id} to={linkTo(g.item.id)} title={g.item.name} note={g.missing} />)}</Rows>
  )}</Pages>
);

const Covered = ({ c }: { c?: any }) => c && (
  <Tags className="justify-end">
    {c.looks_wrong > 0 && <Wrong inside n={c.looks_wrong} />}
    {c.not_covered > 0 && <Badge variant="warn"><SearchX aria-hidden="true" />{many(c.not_covered, 'known gap')}</Badge>}
    {c.waiting_for_approval > 0 && <Badge variant="quiet"><Glyph is={stateIcons.proposed} className="text-current" />{c.waiting_for_approval} proposed</Badge>}
    {(c.approved > 0 || !c.waiting_for_approval) && <span className="text-xs text-muted-foreground">{c.approved ? many(c.approved, 'scenario') : 'no scenarios'}</span>}
  </Tags>
);

/** With `start`, a few branches are open from the beginning. */
const Branches = ({ path, start }: { path: string; start?: boolean }) => (
  <Pages from={usePages(path)} none="Nothing here yet.">{(list) => <ul>{list.map((b) => <Branch key={b.id} b={b} start={start && list.length <= 4} />)}</ul>}</Pages>
);

/** What an item contains: as a tree, or all scenarios in it. The search looks at every depth. */
function Inside({ id, filter }: { id: string; filter: Record<string, string> }) {
  const [view, setView] = useState('tree');
  const [text, setText] = useState('');
  const typed = useSettled(text);
  return (
    <Section title="What is in it">
      <Filters>
        <SearchBox label="Search in it" hint="A name, a situation, or an ID" value={text} set={setText} />
        <Choice label="Show" options={[['tree', 'tree', ListTree], ['scenarios', 'scenarios', kindIcons.scenario]]} value={view} set={setView} />
      </Filters>
      {view === 'scenarios' ? <ScenarioRows filter={{ ...filter, words: typed }} none={typed ? 'No scenario in it matches.' : 'No scenarios yet.'} />
        : typed ? <FoundInside id={id} filter={filter} typed={typed} /> : <Tree path={`/tree?under=${id}`} />}
    </Section>
  );
}

const Tree = ({ path }: { path: string }) => <Card className="py-2"><CardContent className="px-2"><Branches start path={path} /></CardContent></Card>;

function FoundInside({ id, filter, typed }: { id: string; filter: Record<string, string>; typed: string }) {
  const items = usePages(`/items?${new URLSearchParams({ inside: id, words: typed })}`);
  return (
    <>
      {(items.total > 0 || items.error) && <Pages from={items} none="">{(list) => <Items list={list} />}</Pages>}
      <ScenarioRows filter={{ ...filter, words: typed }} none={items.total > 0 ? 'No scenario in it matches.' : 'Nothing in it matches.'} />
    </>
  );
}

function Branch({ b, start = false }: { b: any; start?: boolean }) {
  const [open, setOpen] = useState(start && b.can_open);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}><li>
      <div className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-1 py-1 pr-2.5 hover:bg-muted/60">
        {b.can_open ? <CollapsibleTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`${open ? 'Close' : 'Open'} ${b.name}`} className="group/b text-muted-foreground"><ChevronRight className="transition-transform group-data-[state=open]/b:rotate-90" /></Button></CollapsibleTrigger> : <span className="w-7" />}
        <Ref plain icon to={b} className="text-[15px] text-foreground" />
        {b.kind !== 'scenario' && <span className="text-xs text-muted-foreground">{b.kind}</span>}
        {b.serves?.length > 0 && <span className="text-xs text-muted-foreground">also for {b.serves.map((p: any) => p.name).join(', ')}</span>}
        {b.only_for && <span className="text-xs text-muted-foreground">only {named(b.only_for)}</span>}
        {b.note && <State value={b.note} />}
        {b.missing?.map((m: string) => <Badge key={m} variant="bad"><UserX aria-hidden="true" />{m}</Badge>)}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5"><Talk about={b} inside /><Covered c={b.coverage} /></div>
      </div>
      <CollapsibleContent className="ml-4.5 border-l pl-2 max-sm:ml-2 max-sm:pl-1">{open && <Branches path={`/tree?under=${b.id}`} />}</CollapsibleContent>
    </li></Collapsible>
  );
}

const filters: Record<string, string> = { BP: 'process', MO: 'module', PD: 'product', TE: 'team', PE: 'concerns', DO: 'domain', SY: 'system', AU: 'audience' };
const titles: Record<string, string> = { PE: 'Scenarios that concern them', AU: 'Scenarios in effect for them' };
/** How a link reads from either end. */
const reads: Record<string, [from: string, to: string]> = {
  parent_of: ['Contains', 'Part of'], member_of: ['Member of', 'Members'], leads: ['Leads', 'Led by'], product_owner_in: ['Product owner in', 'Product owners'], owns: ['Owns', 'Owned by'],
  delivers: ['Delivers', 'Delivered by'], has_stake: ['Has a stake in', 'Stakeholders'], serves: ['Serves', 'Served by'],
  sold_with: ['Sold with', 'Sold with'], consists_of: ['Consists of', 'Part of'],
  depends_on: ['Depends on', 'Needed by'], exposes: ['Contracts it offers', 'Offered by'], uses: ['Contracts it uses', 'Used by'],
};

/** What nobody has seen to happen yet, those to look at first at the top. */
function NotProven({ filter }: { filter: string }) {
  const list = usePages(`/untried?${filter}`);
  if (!list.total) return null;
  return (
    <Section title="Not proven yet" count={list.total}><Fold title="Nobody has seen these happen yet">
      <Pages from={list} none="">{(found) => <Rows flat>{found.map((s: any) => (
        <Row key={s.statement} to={linkTo(s.statement.split(' ')[0])} title={s.scenario} note={s.statement.split(' ')[0]} tags={s.why === 'looks_wrong' && <Wrong n={1} />}><p>{s.when && `${s.when}: `}{s.then}</p></Row>))}</Rows>}</Pages></Fold></Section>
  );
}

export function Thing({ id }: { id: string }) {
  const me = useContext(Me);
  const from = useApi(`/items/${id}`);
  const told = numbers(useApi(`/summary?about=${id}`));
  const prefix = id.split('-')[0]!;
  const filter = filters[prefix];
  return (
    <Loaded from={from}>{(i) => {
      const parts = (l: any) => (l.from.id === i.id && ['parent_of', 'consists_of'].includes(l.kind)) || (i.kind === 'product' && l.kind === 'serves');
      const contains = ['domain', 'product', 'system'].includes(i.kind) || i.links.some(parts);
      // What is inside is in the tree.
      const groups = Map.groupBy((i.links as any[]).filter((l) => !parts(l)), (l) => (reads[l.kind] ? reads[l.kind]![l.from.id === i.id ? 0 : 1] : l.from.id === i.id ? l.kind : `${l.kind} (from)`));
      const hasTeams = i.kind === 'person' && i.links.some((l: any) => ['leads', 'product_owner_in', 'member_of'].includes(l.kind));
      return (
        <Page path={i.need ? [{ name: 'Needs', to: '#/needs' }, { name: i.id, id: i.id }] : wayTo(i.above, i.id)} title={i.name}
          tags={<><Kind is={i.kind}>{i.team_type ? `${words(i.team_type)} ` : ''}{i.kind}</Kind>{i.fictional && <Badge variant="quiet">invented for the prototype</Badge>}</>} lead={i.need?.words ?? i.description} wide={i.flow && <ProcessMap flow={i.flow} />}
          aside={<div className="grid grid-cols-1 gap-4">{told}{groups.size > 0 && <Box className="[&>div]:gap-4">{[...groups].map(([label, links]) => (
            <Fact key={label} title={`${label}${links.length > 8 ? ` (${links.length})` : ''}`}><First list={links}>{(some) => <Refs plain list={some.map((l) => (l.from.id === i.id ? l.to : l.from))} />}</First></Fact>
          ))}
            {i.responsible?.filter((r: any) => r.from).map((r: any) => <Fact key={r.kind + r.team.id} title={`${reads[r.kind]![1]}, as for ${r.from.name}`}><Refs plain list={[r.team]} /></Fact>)}
            {i.approvers?.length > 0 && <Fact title={i.kind === 'team' ? 'Who approves for it' : 'Who approves changes'}><Refs plain list={i.approvers} /></Fact>}
            {i.built_on?.length > 0 && <Fact title="Built on"><Refs plain list={i.built_on} /></Fact>}</Box>}</div>}>
          {contains && filter && <Inside key={id} id={id} filter={{ [filter]: id }} />}
          {hasTeams && <Section title="Their teams"><Tree path={`/tree?under=${id}`} /></Section>}
          <ItemFacts i={i} me={me} done={from.reload} />
          {filter && !contains && <Section title={titles[prefix] ?? 'Scenarios'}><ScenarioList key={id} filter={{ [filter]: id }} none={hasTeams ? 'None directly. See the teams.' : 'None yet.'} /></Section>}
          {['domain', 'product', 'system', 'process', 'module', 'team'].includes(i.kind) && <NotProven key={`proof ${id}`} filter={`${i.kind}=${id}`} />}
          {i.not_covered.length > 0 && <Section title="Known, but not described" count={i.not_covered.length}><Rows>{i.not_covered.map((n: string) => <Row key={n} icon={SearchX}><p>{n}</p></Row>)}</Rows></Section>}
          <PastActions key={`past ${id}`} about={id} />
        </Page>
      );
    }}</Loaded>
  );
}
