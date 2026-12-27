import { useContext, useState, type ReactNode } from 'react';
import { Eye, TriangleAlert, Ticket as TicketIcon, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Item } from '@/components/ui/item';
import { Glyph, iconOf, stateIcons } from '@/icons';
import { linkTo, many, Me, named, useApi, useKept, usePages, useSettled, versionOf, when, words } from '@/lib/api';
import { Known, numbers } from '@/charts';
import { Messages, Talk, ToConversations } from '@/talk';
import { LeadsTo, Line } from '@/flow';
import { PastActions } from './more';
import { Action, Box, Buttons, Choice, Fact, Filters, Fold, Loaded, More, Note, Nothing, Out, Page, Pages, Picker, Quiet, Ref, Refs, Row, Rows, SearchBox, Section, State, Tags, upper, wayTo, Wrong } from '@/parts';

const states: [string, string, LucideIcon?][] = ['', 'in_effect', 'partly_in_effect', 'agreed', 'proposed', 'switched_off', 'retired'].map((s) => [s, s ? words(s) : 'any state', stateIcons[s]]);

type Filter = Record<string, string>;
const listOf = (filter: Filter) => `/scenarios?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v))}`;

export const ScenarioRows = ({ filter, none }: { filter: Filter; none: string }) => <Listed from={usePages(listOf(filter))} filter={filter} none={none} />;

/** The scenarios of one item. A long list can be searched. */
export function ScenarioList({ filter, none }: { filter: Filter; none: string }) {
  const [text, setText] = useState('');
  const typed = useSettled(text);
  const all = usePages(listOf(filter));
  return (
    <>
      {all.total > 8 && <SearchBox label="Search these scenarios" hint="Describe a situation, or type an ID" value={text} set={setText} />}
      {typed ? <ScenarioRows filter={{ ...filter, words: typed }} none="No scenario matches." /> : <Listed from={all} filter={filter} none={none} />}
    </>
  );
}

function Listed({ from, filter, none }: { from: ReturnType<typeof usePages>; filter: Filter; none: string }) {
  return (
    <Pages from={from} none={none}>{(list) => (
      <>
        <Quiet>{many(from.total, filter.state === 'proposed' ? 'proposed version' : 'scenario')}</Quiet>
        <Rows>{list.map((s: any) => (
          <Row key={`${s.id} ${s.proposal?.id}`} to={s.proposal ? versionOf(s.id, s.proposal.id) : linkTo(s.id)} title={s.title} note={`${s.id}${s.proposal ? ` in ${s.proposal.id} “${s.proposal.name}”` : ''}, ${s.modules.map((m: any) => m.name.split(' / ').at(-1)).join(', ')}`}
            tags={<>{s.looks_wrong && <Wrong n={s.looks_wrong.length} />}
              <Talk about={s} />
              <State value={s.evidence_level} evidence /><State value={s.state} /></>}>
            {filter.looks_wrong && s.looks_wrong.map((w: any, n: number) => <p key={n} className="text-sm">{w.why}</p>)}
          </Row>
        ))}</Rows>
      </>
    )}</Pages>
  );
}

export function Scenarios() {
  const me = useContext(Me);
  const [text, setText] = useState('');
  const [state, setState] = useState('');
  const [whose, setWhose] = useKept('loom-scenarios', 'all');
  const [wrong, setWrong] = useState(location.hash.endsWith('/looks-wrong') ? 'yes' : '');
  const [process, setProcess] = useState<any>();
  const about = process?.id ?? (whose === 'mine' ? me : '');
  const told = numbers(useApi(`/summary${about && `?about=${about}`}`));
  return (
    <Page title="Scenarios" lead="What should happen, in words that every role understands." aside={told}>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Filters>
          <SearchBox label="Search scenarios" hint="Describe a situation, or type an ID" value={text} set={setText} />
          <Choice label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
          <Choice label="What it does" options={[['', 'right or wrong'], ['yes', 'looks wrong', TriangleAlert]]} value={wrong} set={setWrong} />
          <Choice label="State" options={states} value={state} set={setState} />
          <Picker kind="process" label="Any process" value={process} set={setProcess} clear="Any process" />
        </Filters>
        <ScenarioRows filter={{ words: useSettled(text), process: process?.id ?? '', state, looks_wrong: wrong, concerns: whose === 'mine' ? me : '' }}
          none={whose === 'mine' ? 'No scenario like this concerns you.' : 'No scenario matches.'} />
      </div>
    </Page>
  );
}

/** Proofs are left out: how something is proven does not change what happens. */
const same = (a: any, b: any) => (a.when ?? '') === (b.when ?? '') && a.then === b.then && a.ends_here === b.ends_here && ids(a.only_for) === ids(b.only_for);
const ids = (list: any[] = []) => list.map((i) => i.id).sort().join(' ');

const Side = ({ is }: { is: 'new' | 'gone' | 'proposed' }) => <Badge variant={is === 'gone' ? 'bad' : 'good'} className="mb-1 bg-background/70">{{ new: 'after', gone: 'before', proposed: 'changed or new' }[is]}</Badge>;

/** What else there is to say about a statement. `short` folds why it looks wrong. */
function Details({ s, mark = '', short, done }: { s: any; mark?: string; short?: boolean; done?: () => void }) {
  const wrong = s.looks_wrong?.map((w: any) => (
    <Note key={w.mark} tone="bad" title="Looks wrong"><p>{w.why}</p><Quiet>{w.by}</Quiet>
      {done && <Buttons><Action label="It is meant to be like this" about={s.then} path={`/marks/${w.mark}/close`} reason="note" required done={done} /></Buttons>}</Note>));
  return (
    <>
      {short && wrong ? <More label={<Badge variant="bad"><TriangleAlert aria-hidden="true" />looks wrong</Badge>}><div className="grid gap-2">{wrong}</div></More> : wrong}
      {s.only_for && <Quiet>Only for {named(s.only_for)}</Quiet>}
      {mark !== 'gone' && s.proofs?.map((p: any, n: number) => (
        <Quiet key={n}>{s.proofs.length > 1 ? `Proof ${n + 1}` : 'To prove it'}: {p.what}. How: {p.how}.{p.recheck_every && ` Looked at again every ${p.recheck_every}.`}{p.due_after_start && ` Can be seen ${p.due_after_start} after the start.`}</Quiet>))}
      {mark !== 'new' && !s.would_add && <HowKnown s={s} />}
    </>
  );
}

function Statement({ s, mark = '', done }: { s: any; mark?: '' | 'new' | 'gone' | 'proposed'; done?: () => void }) {
  return (
    <li className={cn('grid gap-x-7 gap-y-1 py-3.5 text-[15px] leading-relaxed first:pt-0 last:pb-0 md:grid-cols-[2fr_3fr]', mark && 'my-1.5 rounded-lg px-3.5 py-3! first:mt-0', ['new', 'proposed'].includes(mark) && 'bg-good', mark === 'gone' && 'bg-bad')}>
      <div>{mark && <Side is={mark} />}
        <p className={s.when ? 'font-medium' : 'text-muted-foreground'}>{s.when ?? 'Normally'}</p>
        {s.when && <Quiet>{s.ends_here ? 'It ends here' : 'Then it goes on'}{!s.position && '. Can happen at any time'}</Quiet>}</div>
      <div className="grid min-w-0 content-start gap-1.5">
        <p>{s.then}</p>
        <Details s={s} mark={mark} done={done} />
        <LeadsTo s={s} />
      </div>
    </li>
  );
}

/** With `now`, what differs from it is marked. */
const Statements = ({ list, now, done }: { list: any[]; now?: any[]; done?: () => void }) => (
  <ol className="divide-y">{list.map((s) => <Statement key={s.key} s={s} mark={now && !now.some((n) => same(n, s)) ? 'proposed' : ''} done={done} />)}</ol>
);

/** What happens, as a line or as a list with everything unfolded. What open proposals would do is only in the line. */
export function WhatHappens({ s, now, done }: { s: any; now?: any[]; done?: () => void }) {
  const [view, setView] = useKept('loom-scenario-view', 'line');
  const proposals = (s.open_proposals ?? []).filter((p: any) => p.changes || p.adds);
  const link = (p: any, says: string) => <a key={p.id} href={versionOf(s.id, p.id)} className="w-fit"><Badge variant="warn">{p.id} would {says} this</Badge></a>;
  const added = proposals.flatMap((p: any) => (p.adds ?? []).map((a: any) => ({ ...a, key: `${p.id} ${a.key}`, would_add: p })));
  return (
    <>
      <div><Choice label="Shown as" options={[['line', 'as a line'], ['list', 'as a list']]} value={view} set={setView} /></div>
      {view === 'list' ? <Statements list={s.statements} now={now} done={done} />
        : <Line s={{ ...s, statements: [...s.statements, ...added] }} isNew={(x) => !!now && !now.some((n) => same(n, x))}
          more={(x) => <><Details s={x} short done={done} />{x.would_add ? link(x.would_add, 'add') : proposals.filter((p: any) => p.changes?.includes(x.key)).map((p: any) => link(p, 'change'))}</>} />}
    </>
  );
}

/** Only what is different, before and after. The rest is folded away. */
export function Difference({ now, proposed }: { now: any; proposed: any }) {
  const kept = proposed.statements.filter((s: any) => now.statements.some((n: any) => same(n, s)));
  const gone = now.statements.filter((n: any) => !proposed.statements.some((s: any) => same(n, s)));
  const added = proposed.statements.filter((s: any) => !kept.includes(s));
  const texts = [['Title', now.title, proposed.title], ['Situation', now.situation, proposed.situation]].filter(([, a, b]) => a !== b);
  const names = (list: any[] = []) => list.map((i) => i.name);
  // The points are counted anew among what stays, so a new one between them moves none of the others.
  const order = (x: any) => {
    const list = x.statements.filter((s: any) => kept.some((k: any) => same(k, s)));
    const points = [...new Set(list.flatMap((s: any) => s.position ?? []))].sort();
    return JSON.stringify(list.map((s: any) => [s.when, s.then, points.indexOf(s.position)]).sort());
  };
  const moved = order(now) !== order(proposed);
  const next = (x: any) => ({ leads_to: [...new Map(x.statements.flatMap((s: any) => (s.leads_to ?? []).map((n: any) => [`${n.id} ${s.key}`, { name: s.when ? `${n.name} (after “${s.when}”)` : n.name }]))).values()] });
  const links = [['Processes', 'processes'], ['Modules', 'modules'], ['Teams', 'teams'], ['Refers to', 'refers_to'], ['Leads to', 'leads_to']].flatMap(([label, key]) => {
    const [a, b] = [now, proposed].map((x) => names({ ...x, ...next(x) }[key!])) as [string[], string[]];
    const more = b.filter((x) => !a.includes(x));
    const less = a.filter((x) => !b.includes(x));
    return more.length || less.length ? [<p key={key}><strong className="font-medium">{label}:</strong> {[...more.map((x) => `added ${x}`), ...less.map((x) => `removed ${x}`)].join(', ')}</p>] : [];
  });
  return (
    <>
      {texts.map(([label, a, b]) => <Fact key={label} title={label!}><Item size="sm" className="block bg-bad"><Side is="gone" /><p>{a}</p></Item><Item size="sm" className="block bg-good"><Side is="new" /><p>{b}</p></Item></Fact>)}
      {links}
      <ol>
        {gone.map((s: any) => <Statement key={`gone ${s.key}`} s={s} mark="gone" />)}
        {added.map((s: any) => <Statement key={s.key} s={s} mark="new" />)}
      </ol>
      {moved && <Quiet>The order of the variations changes.</Quiet>}
      {(moved || added.length > 0 || gone.length > 0) && <More label="See it as a line"><Line s={proposed} isNew={(x) => added.includes(x)} more={() => null} /></More>}
      {!moved && !texts.length && !links.length && !gone.length && !added.length && <Quiet>Nothing that happens is different.</Quiet>}
      {kept.length > 0 && <More label={`${kept.length} stay${kept.length === 1 ? 's' : ''} the same`}><Statements list={kept} /></More>}
    </>
  );
}

/** What was seen, and where it was read. Only the first is evidence. */
function HowKnown({ s }: { s: any }) {
  const [evidence, sources]: any[][] = [s.evidence ?? [], s.sources ?? []];
  if (!evidence.length && !sources.length) return <Quiet>No evidence</Quiet>;
  const against = evidence.some((e) => e.result === 'differs');
  return (
    <More label={<>{[evidence.length && `Evidence (${evidence.length})`, sources.length && `Sources (${sources.length})`].filter(Boolean).join(', ')}{evidence.some((e) => e.result === 'matches' && !e.with_stand_in) ? <Badge variant="good"><Eye aria-hidden="true" />seen running</Badge>
      : evidence.some((e) => e.result === 'matches') && <Badge variant="warn"><Glyph is={stateIcons.stand_in} className="text-current" />only with a stand-in</Badge>}{against && <Badge variant="bad"><Glyph is={stateIcons.differs} className="text-current" />some against it</Badge>}</>}>
      <ul className="grid gap-2">
        {evidence.map((e, i) => (
          <li key={i} className="flex items-start gap-2"><State value={e.result} /><span className="min-w-0 wrap-anywhere">Seen{e.with_stand_in && ' with a stand-in'}{e.seen_on && ` in ${e.seen_on}`}: <Out to={e.reference} />{e.observed && <span className="text-muted-foreground"> {e.observed}</span>}
            <span className="text-muted-foreground"> For {e.seen_in.audience.name}, in {e.seen_in.process.name}.{s.proofs?.length > 1 && ` Proof ${e.proof}.`}</span>
            {e.outdated_by && <span className="font-medium"> Outdated by {e.outdated_by}.</span>}{e.conflicts_with && <> It does what <Ref plain to={e.conflicts_with} /> says.</>}</span></li>))}
        {sources.map((e, i) => (
          <li key={`source ${i}`} className="flex items-start gap-2"><Glyph is={stateIcons.from_source} className="mt-1" /><span className="min-w-0 wrap-anywhere">Read{e.seen_on && ` in ${e.seen_on}`}: <Out to={e.reference} />{e.observed && <span className="text-muted-foreground"> {e.observed}</span>}{e.outdated_by && <span className="text-muted-foreground"> There is a newer version, {e.outdated_by}. It may be worth another look.</span>}</span></li>))}
      </ul>
    </More>
  );
}

const looked: [string, string][] = [['refused', 'Refused'], ['failed', 'Failed'], ['repeated', 'Repeated'], ['early', 'Too early'], ['late', 'Too late'], ['order', 'In another order'], ['partly', 'Partly'], ['amount', 'More or less'], ['replaced', 'Replaced'], ['who', 'Who'], ['settings', 'Settings'], ['afterwards', 'Afterwards']];

/** What the author looked for. It shows an approver where a case may be missing. */
export function Checked({ list }: { list?: Record<string, string> }) {
  if (!list) return null;
  // Loom did not always ask for all of them.
  const missing = looked.filter(([k]) => !list[k]).map(([, label]) => label.toLowerCase());
  return <More label="What the author looked for"><dl className="grid gap-1.5 sm:grid-cols-[9rem_1fr]">{looked.map(([k, label]) => list[k] && <div key={k} className="contents"><dt className="font-medium">{label}</dt><dd className="text-muted-foreground">{list[k]}</dd></div>)}</dl>{missing.length > 0 && <Quiet>Nobody said what they found for: {missing.join(', ')}.</Quiet>}</More>;
}

/** What counts now, or what one of the open proposals would make of it. */
export function Scenario({ id, proposal }: { id: string; proposal?: string }) {
  const from = useApi(`/scenarios/${id}`);
  return (
    <Loaded from={from}>{(s) => {
      const changes = s.open_proposals.filter((p: any) => p.action === 'change' && s.state !== 'proposed');
      const chosen = changes.find((p: any) => p.id === proposal);
      const choice = changes.length > 0 && (
        <Choice label="Version" value={chosen?.id ?? ''} set={(p) => location.replace(p ? versionOf(id, p) : linkTo(id))}
          options={[['', words(s.state), stateIcons[s.state]], ...changes.map((p: any): [string, string, LucideIcon?] => [p.id, changes.length > 1 ? `proposed in ${p.id}` : 'proposed', stateIcons.proposed])]} />
      );
      const old = proposal && !chosen && !s.open_proposals.some((p: any) => p.id === proposal);
      return chosen ? <Proposed s={s} by={chosen} choice={choice} />
        : <Current s={s} choice={<>{choice}{old && <Note title={`${proposal} is no longer open`}><p>This is what counts now. <Ref to={{ id: proposal, name: 'See the proposal' }} /></p></Note>}</>} done={from.reload} />;
    }}</Loaded>
  );
}

const Around = ({ s }: { s: any }) => (
  <>
    <Fact title="Expected by"><Refs plain list={s.processes} /></Fact>
    {s.only_for && <Fact title="Only for"><Refs plain list={s.only_for} /></Fact>}
    <Fact title="Delivered by"><Refs plain list={[...s.modules, ...s.teams]} /></Fact>
    {s.refers_to.length > 0 && <Fact title="Refers to"><Refs plain list={s.refers_to} /></Fact>}
    {s.referred_to_by.length > 0 && <Fact title="Referred to by"><Refs plain list={s.referred_to_by} /></Fact>}
  </>
);

function Proposed({ s: now, by, choice }: { s: any; by: any; choice: ReactNode }) {
  const from = useApi(`/proposals/${by.id}`);
  return (
    <Loaded from={from}>{(p) => {
      const { proposed } = p.scenarios.find((x: any) => x.id === now.id);
      const s = { ...proposed, id: now.id, comes_after: now.comes_after, referred_to_by: now.referred_to_by };
      const talk = p.messages.filter((m: any) => m.scenario?.id === now.id);
      const others = p.messages.filter((m: any) => m.kind !== 'answer').length - talk.filter((m: any) => m.kind !== 'answer').length;
      const gone = now.statements.filter((n: any) => !s.statements.some((x: any) => x.key === n.key || same(n, x)));
      return (
        <Page path={wayTo(now.above, s.id)} title={s.title} tags={<><State value={s.state} /><State value={s.evidence_level} evidence /><ToConversations list={talk} /></>} lead={s.situation} aside={<Box><Around s={s} /></Box>}>
          {choice}
          <Note tone="warn" title="This does not count yet"><p>It is how <Ref plain to={by} /> would change it. Changed and new statements are marked.</p></Note>
          <Section title="What should happen" count={s.statements.length}><Box><WhatHappens s={s} now={now.statements} />
            {gone.length > 0 && <Fact title="No longer there"><ol>{gone.map((g: any) => <Statement key={g.key} s={g} mark="gone" />)}</ol></Fact>}
            <Checked list={s.checked} /></Box></Section>
          <Messages list={talk} about={now.id} proposal={by.id} done={from.reload} />
          {others > 0 && <Quiet>More was said about the proposal as a whole: <Ref plain to={by} /></Quiet>}
        </Page>
      );
    }}</Loaded>
  );
}

/** What an open proposal would do to a scenario. */
const wants: Record<string, string> = {
  add: 'To add it', change: 'To change it', retire: 'To retire it', join: 'To use it in more processes or products', leave: 'To use it in fewer processes or products', move: 'To deliver it by other modules',
};
/** And what an agreed one did, if there is no new version. */
const did: Record<string, string> = { retire: 'retired', join: 'used in more places', leave: 'used in fewer places', move: 'moved to other modules' };

function Current({ s, choice, done }: { s: any; choice: ReactNode; done: () => void }) {
  const told = useApi(`/summary?about=${s.id}`).data;
  const waits = s.state === 'proposed' ? s.open_proposals[0]?.id : undefined;
  return (
    <Page path={wayTo(s.above, s.id)} title={s.title}
      tags={<><State value={s.state} /><State value={s.evidence_level} evidence />{s.version && <span className="text-muted-foreground">version {s.version}</span>}{waits && <ToConversations list={s.messages} />}</>} lead={s.situation}
      aside={<Box>
        {told && Object.values(told.known).filter(Boolean).length > 1 && <Fact title="How it is known"><Known s={told} /></Fact>}
        <Around s={s} />
        {s.tickets.length > 0 && <Tickets list={s.tickets} />}
        {s.decisions.length > 0 && <Fact title="Decisions">{s.decisions.map((d: any) => (
          <div key={d.id}><Ref plain icon to={{ id: d.id, name: `${d.number ? `Version ${d.number}` : upper(did[d.action]!)}, ${when(d.at)}` }} /><Quiet>{d.why}</Quiet>{d.alternatives && <Quiet>Rejected: {d.alternatives}</Quiet>}{d.drawbacks && <Quiet>Accepted drawbacks: {d.drawbacks}</Quiet>}</div>))}</Fact>}
      </Box>}>
      {choice}
      {s.open_proposals.length > 0 && <Note title={s.open_proposals.length > 1 ? 'Open proposals would touch this' : 'An open proposal would touch this'}>
        <ul className="grid gap-1">{s.open_proposals.map((p: any) => <li key={p.id} className="flex flex-wrap items-center gap-x-2"><span>{wants[p.action]}: <Ref plain to={p} /></span><Talk about={p} /></li>)}</ul></Note>}
      {s.not_affected_without_evidence.length > 0 && <Note tone="warn" title="Said not to be affected, but no evidence shows it yet"><Refs plain list={s.not_affected_without_evidence.map((n: any) => n.change)} /></Note>}
      {s.still_due && <Note title="Proven so far"><p>Everything that can be seen right away was seen. Some evidence can only come some time after people have it: {s.still_due.join(', ')}.</p></Note>}
      {s.seen_only_with_stand_ins && <Note tone="warn" title="Seen only with a stand-in, and not on the real systems"><p>{s.seen_only_with_stand_ins.join(', ')}. A stand-in does what its author believes. The real system may do something else.</p></Note>}
      {s.conflicts.map((c: any) => (
        <Note key={c.id} tone="bad" title="In conflict with another scenario"><p><Ref to={c.between.find((b: any) => b.id !== s.id)} /></p><p>{c.why}</p>
          <Quiet>Change one of them, or both, with a proposal. It ends once newer evidence shows no conflict.</Quiet></Note>))}
      <Section title="What should happen" count={s.statements.length}><Box><WhatHappens s={s} done={done} /><Checked list={s.checked} /></Box></Section>
      {s.delivery.length > 0 && <Delivery list={s.delivery} done={done} />}
      <Messages list={s.messages} about={s.id} proposal={waits} closed={!waits} done={done} />
      {s.history.length > 0 && <Section title="Other versions">{s.history.map((v: any) => (
        <Fold key={v.version} title={`Version ${v.version}`} tags={<State value={v.state} />}><p>{v.situation}</p><Statements list={v.statements} /></Fold>))}</Section>}
      <PastActions key={`past ${s.id}`} about={s.id} />
    </Page>
  );
}

export const Tickets = ({ list }: { list: any[] }) => (
  <Fact title="Tickets"><ul className="grid gap-1.5">{list.map((t) => <li key={t.id}><Glyph is={TicketIcon} className="mr-2 inline align-[-3px]" />{t.url ? <a href={t.url} target="_blank" rel="noreferrer" className="text-link hover:underline">{t.id}</a> : t.id} {t.title} <span className="text-muted-foreground">{t.state}</span></li>)}</ul></Fact>
);

/** How far a version is: built, proven, released, adopted, and for whom it is switched on. */
export function Delivery({ list, proposal, done }: { list: any[]; proposal?: string; done: () => void }) {
  const yes = (is: boolean, word: string) => <Badge variant={is ? 'good' : 'quiet'}><Glyph is={is ? stateIcons[word] : stateIcons.open} className="text-current" />{is ? word : `not ${word}`}</Badge>;
  if (!list.length) return <Nothing>Nothing to deliver.</Nothing>;
  return (
    <Section title="Delivery">{list.map((d) => (
      <Box key={`${d.scenario.id} ${d.version}`}>
        <Tags><strong className="text-[15px] font-medium">{proposal ? <Ref plain to={d.scenario} /> : `Version ${d.version}`}</strong><State value={d.state} />{d.ready && <State value="ready" />}</Tags>
        <p>{d.on_for.everyone ? `Everyone gets it${d.on_for.except ? `, except ${d.on_for.except.map((a: any) => a.name).join(', ')}` : ''}.`
          : d.on_for.only ? `Only ${d.on_for.only.map((a: any) => a.name).join(', ')} get${d.on_for.only.length === 1 ? 's' : ''} it.` : 'Nobody gets it yet.'}
          {d.on_for.not_yet_in && ` Not yet in: ${d.on_for.not_yet_in.map((x: any) => `${x.process.name} for ${x.product.name}`).join(', ')}.`}</p>
        <Rows flat>{d.modules.map((m: any) => <Row key={m.module.id} icon={iconOf(m.module.id)} title={<Ref plain to={m.module} />} tags={<><Badge variant="quiet">{m.implemented_in ? `in ${m.implemented_in}` : 'planned'}</Badge>{yes(m.verified, 'verified')}{yes(m.released, 'released')}</>} />)}
          {d.teams.map((t: any) => <Row key={t.team.id} icon={iconOf(t.team.id)} title={<Ref plain to={t.team} />} tags={<>{yes(t.adopted, 'adopted')}
            {!t.adopted && proposal && <Action label="We are ready to work this way" path={`/proposals/${proposal}/adopt`} body={{ team: t.team.id }} done={done} />}</>} />)}</Rows>
        {d.evidence_expected_later && <Quiet>Evidence comes later: {d.evidence_expected_later.map((e: any) => `${e.statement} by ${when(e.by)}`).join(', ')}</Quiet>}
      </Box>
    ))}</Section>
  );
}
