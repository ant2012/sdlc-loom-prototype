import { useContext, useState, type ReactNode } from 'react';
import { Eye, TriangleAlert, Ticket as TicketIcon, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Item } from '@/components/ui/item';
import { Glyph, iconOf, stateIcons } from '@/icons';
import { linkTo, many, Me, useApi, useKept, usePages, useSettled, versionOf, when, words } from '@/lib/api';
import { Known, numbers } from '@/charts';
import { Messages, Talk, ToConversations } from '@/talk';
import { placeOf, StepsSection, StepsView } from '@/flow';
import { Action, Box, Buttons, Choice, Fact, Filters, Fold, Loaded, More, Note, Nothing, Out, Page, Pages, Picker, Quiet, Ref, Refs, Row, Rows, SearchBox, Section, State, Tags, Wrong } from '@/parts';

const states: [string, string, LucideIcon?][] = ['', 'in_effect', 'agreed', 'proposed', 'retired'].map((s) => [s, s ? words(s) : 'any state', stateIcons[s]]);

export function ScenarioRows({ filter, none }: { filter: Record<string, string>; none: string }) {
  const from = usePages(`/scenarios?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v))}`);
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
const same = (a: any, b: any) => (a.when ?? '') === (b.when ?? '') && a.then === b.then && a.only_for?.id === b.only_for?.id && !!a.manual === !!b.manual;

const Side = ({ is }: { is: 'new' | 'gone' | 'proposed' }) => <Badge variant={is === 'gone' ? 'bad' : 'good'} className="mb-1 bg-background/70">{{ new: 'after', gone: 'before', proposed: 'changed or new' }[is]}</Badge>;

function Statement({ s, mark = '', of, done }: { s: any; mark?: '' | 'new' | 'gone' | 'proposed'; of?: string; done?: () => void }) {
  return (
    <li id={of && placeOf(of, s.key)} tabIndex={of ? -1 : undefined} className={cn('grid scroll-mt-20 outline-offset-4 outline-ring focus:outline-2 gap-x-7 gap-y-1 py-3.5 text-[15px] leading-relaxed first:pt-0 last:pb-0 md:grid-cols-[2fr_3fr]', mark && 'my-1.5 rounded-lg px-3.5 py-3! first:mt-0', ['new', 'proposed'].includes(mark) && 'bg-good', mark === 'gone' && 'bg-bad')}>
      <div>{mark && <Side is={mark} />}
        <p className={s.when ? 'font-medium' : 'text-muted-foreground'}>{s.when ?? 'Normally'}</p></div>
      <div className="grid min-w-0 content-start gap-1.5">
        <p>{s.then}</p>
        {s.looks_wrong?.map((w: any) => (
          <Note key={w.mark} tone="bad" title="Looks wrong"><p>{w.why}</p><Quiet>{w.by}</Quiet>
            {done && <Buttons><Action label="It is meant to be like this" about={s.then} path={`/marks/${w.mark}/close`} reason="note" required done={done} /></Buttons>}</Note>
        ))}
        {s.only_for && <Quiet>{s.when ? 'Only for' : 'The whole scenario is only about'} {s.only_for.name}</Quiet>}
        {s.manual && <Quiet>Manual step{s.recheck && `, checked again: ${s.recheck}`}</Quiet>}
        {s.evidence_expected_by && <Quiet>Evidence comes by {when(s.evidence_expected_by)}</Quiet>}
        {mark !== 'gone' && s.proof && <Quiet>To prove it: {s.proof}</Quiet>}
        {mark !== 'new' && <Evidence list={s.evidence ?? []} />}
      </div>
    </li>
  );
}

/** `of` is the scenario, if a diagram on the same page leads to them. With `now`, what differs from it is marked. */
export const Statements = ({ list, now, of, done }: { list: any[]; now?: any[]; of?: string; done?: () => void }) => (
  <ol className="divide-y">{list.map((s) => <Statement key={s.key} s={s} mark={now && !now.some((n) => same(n, s)) ? 'proposed' : ''} of={of} done={done} />)}</ol>
);

/** Only what is different, before and after. The rest is folded away. */
export function Difference({ now, proposed }: { now: any; proposed: any }) {
  const kept = proposed.statements.filter((s: any) => now.statements.some((n: any) => same(n, s)));
  const gone = now.statements.filter((n: any) => !proposed.statements.some((s: any) => same(n, s)));
  const added = proposed.statements.filter((s: any) => !kept.includes(s));
  const texts = [['Title', now.title, proposed.title], ['Situation', now.situation, proposed.situation]].filter(([, a, b]) => a !== b);
  const names = (list: any[] = []) => list.map((i) => i.name);
  const order = (x: any) => JSON.stringify([x.steps, x.statements.map((s: any) => s.place)]);
  const moved = proposed.steps && order(now) !== order(proposed);
  const links = [['Processes', 'processes'], ['Modules', 'modules'], ['Teams', 'teams'], ['Refers to', 'refers_to'], ['Leads to', 'leads_to']].flatMap(([label, key]) => {
    const [a, b] = [names(now[key!]), names(proposed[key!])];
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
      {moved && <More label={now.steps ? 'The order changes. This is the new one' : 'The order is new'}><StepsView s={proposed} of="" /></More>}
      {!moved && !texts.length && !links.length && !gone.length && !added.length && <Quiet>Nothing that happens is different.</Quiet>}
      {kept.length > 0 && <More label={`${kept.length} stay${kept.length === 1 ? 's' : ''} the same`}><Statements list={kept} /></More>}
    </>
  );
}

function Evidence({ list }: { list: any[] }) {
  if (!list.length) return <Quiet>No evidence</Quiet>;
  const seen = list.filter((e) => e.kind !== 'source' && e.result === 'matches').length;
  return (
    <More label={<>Evidence ({list.length}){seen > 0 && <Badge variant="good"><Eye aria-hidden="true" />seen running</Badge>}{list.some((e) => e.result === 'differs') && <Badge variant="bad"><Glyph is={stateIcons.differs} className="text-current" />some against it</Badge>}</>}>
      <ul className="grid gap-2">{list.map((e, i) => (
        <li key={i} className="flex items-start gap-2"><State value={e.result} /><span className="min-w-0 wrap-anywhere">{e.kind}, {e.seen_on}: <Out to={e.reference} />{e.observed && <span className="text-muted-foreground"> {e.observed}</span>}</span></li>
      ))}</ul>
    </More>
  );
}

const looked: [string, string][] = [['refused', 'Refused'], ['failed', 'Failed'], ['repeated', 'Repeated'], ['late', 'Late or out of order'], ['partly', 'Partly'], ['who', 'Who'], ['settings', 'Settings'], ['afterwards', 'Afterwards']];

/** What the author looked for. It shows an approver where a case may be missing. */
export function Checked({ list }: { list?: Record<string, string> }) {
  if (!list) return null;
  return <More label="What the author looked for"><dl className="grid gap-1.5 sm:grid-cols-[9rem_1fr]">{looked.map(([k, label]) => list[k] && <div key={k} className="contents"><dt className="font-medium">{label}</dt><dd className="text-muted-foreground">{list[k]}</dd></div>)}</dl></More>;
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

const pathTo = (s: any) => [<a href="#/scenarios">Scenarios</a>, ...(s.processes[0] ? [<Ref plain to={s.processes[0]} />] : []), s.id];

const Around = ({ s }: { s: any }) => (
  <>
    <Fact title="Expected by"><Refs plain list={s.processes} /></Fact>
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
        <Page path={pathTo(s)} title={s.title} tags={<><State value={s.state} /><State value={s.evidence_level} evidence /><ToConversations list={talk} /></>} lead={s.situation} aside={<Box><Around s={s} /></Box>}>
          {choice}
          <Note tone="warn" title="This does not count yet"><p>It is how <Ref plain to={by} /> would change it. Changed and new statements are marked.</p></Note>
          <StepsSection s={s} />
          <Section title="What should happen" count={s.statements.length}><Box><Statements list={s.statements} now={now.statements} of={s.id} />
            {gone.length > 0 && <Fact title="No longer there"><ol>{gone.map((g: any) => <Statement key={g.key} s={g} mark="gone" />)}</ol></Fact>}
            <Checked list={s.checked} /></Box></Section>
          <Messages list={talk} about={now.id} proposal={by.id} done={from.reload} />
          {others > 0 && <Quiet>More was said about the proposal as a whole: <Ref plain to={by} /></Quiet>}
        </Page>
      );
    }}</Loaded>
  );
}

function Current({ s, choice, done }: { s: any; choice: ReactNode; done: () => void }) {
  const told = useApi(`/summary?about=${s.id}`).data;
  return (
    <Page path={pathTo(s)} title={s.title}
      tags={<><State value={s.state} /><State value={s.evidence_level} evidence />{s.version && <span className="text-muted-foreground">version {s.version}</span>}<ToConversations list={s.messages} /></>} lead={s.situation}
      aside={<Box>
        {told && Object.values(told.known).filter(Boolean).length > 1 && <Fact title="How it is known"><Known s={told} /></Fact>}
        <Around s={s} />
        {s.tickets.length > 0 && <Tickets list={s.tickets} />}
        {s.decisions.length > 0 && <Fact title="Decisions">{s.decisions.map((d: any) => (
          <div key={d.id}><Ref plain icon to={{ id: d.id, name: `Version ${d.number}, ${when(d.at)}` }} /><Quiet>{d.why}</Quiet>{d.alternatives && <Quiet>Rejected: {d.alternatives}</Quiet>}</div>))}</Fact>}
      </Box>}>
      {choice}
      {s.open_proposals.length > 0 && <Note title={s.open_proposals.length > 1 ? 'Open proposals would touch this' : 'An open proposal would touch this'}>
        <ul className="grid gap-1">{s.open_proposals.map((p: any) => <li key={p.id} className="flex flex-wrap items-center gap-x-2"><span>To {p.action} it: <Ref plain to={p} /></span><Talk about={p} /></li>)}</ul></Note>}
      {s.not_affected_without_evidence.length > 0 && <Note tone="warn" title="Said not to be affected, but no evidence shows it yet"><Refs plain list={s.not_affected_without_evidence.map((n: any) => n.change)} /></Note>}
      {s.conflicts.map((c: any) => (
        <Note key={c.id} tone="bad" title="In conflict with another scenario"><p><Ref to={c.between.find((b: any) => b.id !== s.id)} /></p><p>{c.why}</p>
          <Quiet>Change one of them, or both, with a proposal.</Quiet><Buttons><Action label="They are not in conflict" path={`/conflicts/${c.id}/close`} reason="note" required done={done} /></Buttons></Note>))}
      <StepsSection s={s} />
      <Section title="What should happen" count={s.statements.length}><Box><Statements list={s.statements} of={s.id} done={done} /><Checked list={s.checked} /></Box></Section>
      {s.delivery.length > 0 && <Delivery list={s.delivery} done={done} />}
      <Messages list={s.messages} about={s.id} proposal={s.state === 'proposed' ? s.open_proposals[0]?.id : undefined} done={done} />
      {s.history.length > 0 && <Section title="Other versions">{s.history.map((v: any) => (
        <Fold key={v.version} title={`Version ${v.version}`} tags={<State value={v.state} />}><p>{v.situation}</p><Statements list={v.statements} /></Fold>))}</Section>}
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
          : d.on_for.only ? `Only ${d.on_for.only.map((a: any) => a.name).join(', ')} get${d.on_for.only.length === 1 ? 's' : ''} it.` : 'Nobody gets it yet.'}</p>
        <Rows flat>{d.modules.map((m: any) => <Row key={m.module.id} icon={iconOf(m.module.id)} title={<Ref plain to={m.module} />} tags={<><Badge variant="quiet">{m.implemented_in ? `in ${m.implemented_in}` : 'planned'}</Badge>{yes(m.verified, 'verified')}{yes(m.released, 'released')}</>} />)}
          {d.teams.map((t: any) => <Row key={t.team.id} icon={iconOf(t.team.id)} title={<Ref plain to={t.team} />} tags={<>{yes(t.adopted, 'adopted')}
            {!t.adopted && proposal && <Action label="We are ready to work this way" path={`/proposals/${proposal}/adopt`} body={{ team: t.team.id }} done={done} />}</>} />)}</Rows>
        {d.evidence_expected_later && <Quiet>Evidence comes later: {d.evidence_expected_later.map((e: any) => `${e.statement} by ${when(e.by)}`).join(', ')}</Quiet>}
      </Box>
    ))}</Section>
  );
}
