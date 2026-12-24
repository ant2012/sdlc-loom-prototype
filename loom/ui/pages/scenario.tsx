import { useContext, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { linkTo, many, Me, useApi, useKept, usePages, useSettled, when, words } from '@/lib/api';
import { Known, numbers } from '@/charts';
import { placeOf, StepsSection, StepsView } from '@/flow';
import { Action, Box, Buttons, Choice, Dot, Fact, Filters, First, Fold, Loaded, More, Nothing, Out, Page, Pages, Picker, Quiet, Quote, Ref, Refs, Row, Rows, SearchBox, Section, State, Tags } from '@/parts';

const states: [string, string][] = ['', 'in_effect', 'agreed', 'proposed', 'retired'].map((s) => [s, s ? words(s) : 'any state']);

export function ScenarioRows({ filter, none }: { filter: Record<string, string>; none: string }) {
  const from = usePages(`/scenarios?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v))}`);
  return (
    <Pages from={from} none={none}>{(list) => (
      <>
        <Quiet>{many(from.total, 'scenario')}</Quiet>
        <Rows>{list.map((s: any) => (
          <Row key={s.id} to={linkTo(s.id)} title={s.title} note={`${s.id}, ${s.modules.map((m: any) => m.name.split(' / ').at(-1)).join(', ')}`}
            tags={<>{s.looks_wrong && <Badge variant="bad">{s.looks_wrong.length > 1 ? `${s.looks_wrong.length} look` : 'looks'} wrong</Badge>}
              {s.open_questions > 0 && <Badge variant="warn">{many(s.open_questions, 'open question')}</Badge>}
              <State value={s.evidence_level} evidence /><State value={s.state} /></>}>
            {filter.looks_wrong && s.looks_wrong.map((w: any, n: number) => <p key={n} className="text-sm"><Dot tone="bad" />{w.why}</p>)}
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
          <SearchBox label="Search scenarios" hint="Describe a situation, for example: guest gets store credit" value={text} set={setText} />
          <Choice label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
          <Choice label="What it does" options={[['', 'right or wrong'], ['yes', 'looks wrong']]} value={wrong} set={setWrong} />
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

function Statement({ s, mark = '', of, done }: { s: any; mark?: '' | 'new' | 'gone'; of?: string; done?: () => void }) {
  return (
    <li id={of && placeOf(of, s.key)} tabIndex={of ? -1 : undefined} className={cn('grid scroll-mt-20 outline-offset-4 outline-ring focus:outline-2 gap-x-7 gap-y-1 py-3.5 text-[15px] leading-relaxed first:pt-0 last:pb-0 md:grid-cols-[2fr_3fr]', mark && 'my-1.5 rounded-lg px-3.5 py-3! first:mt-0', mark === 'new' && 'bg-good', mark === 'gone' && 'bg-bad')}>
      <div>{mark && <span className={cn('block font-mono text-[11px]', mark === 'new' ? 'text-good-foreground' : 'text-bad-foreground')}>{mark === 'new' ? 'After' : 'Before'}</span>}
        <p className={s.when ? 'font-medium' : 'text-muted-foreground'}>{s.when ?? 'Normally'}</p></div>
      <div className="grid min-w-0 content-start gap-1.5">
        <p>{s.then}</p>
        {s.looks_wrong?.map((w: any) => (
          <div key={w.mark} className="grid gap-2 rounded-lg bg-bad px-3.5 py-3 text-sm">
            <p><strong className="font-semibold text-bad-foreground"><TriangleAlert className="mr-1.5 inline size-3.5 align-[-2px]" />Looks wrong.</strong> {w.why}</p><Quiet>{w.by}</Quiet>
            {done && <Buttons><Action label="It is meant to be like this" about={s.then} path={`/marks/${w.mark}/close`} reason="note" required done={done} /></Buttons>}</div>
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

/** `of` is the scenario, if a diagram on the same page leads to them. */
export const Statements = ({ list, of, done }: { list: any[]; of?: string; done?: () => void }) => <ol className="divide-y">{list.map((s) => <Statement key={s.key} s={s} of={of} done={done} />)}</ol>;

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
      {texts.map(([label, a, b]) => <Fact key={label} title={label!}><p className="rounded-lg bg-bad px-3.5 py-2.5">{a}</p><p className="rounded-lg bg-good px-3.5 py-2.5">{b}</p></Fact>)}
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
    <More label={<>Evidence ({list.length}){seen > 0 && <Badge variant="good">seen running</Badge>}{list.some((e) => e.result === 'differs') && <Badge variant="bad">some against it</Badge>}</>}>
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

export function Scenario({ id }: { id: string }) {
  const from = useApi(`/scenarios/${id}`);
  const told = useApi(`/summary?about=${id}`).data;
  return (
    <Loaded from={from}>{(s) => (
      <Page path={[<a href="#/scenarios">Scenarios</a>, ...(s.processes[0] ? [<Ref plain to={s.processes[0]} />] : []), s.id]} title={s.title}
        tags={<><State value={s.state} /><State value={s.evidence_level} evidence />{s.version && <span className="text-muted-foreground">version {s.version}</span>}</>} lead={s.situation}
        aside={<Box>
          {told && Object.values(told.known).filter(Boolean).length > 1 && <Fact title="How it is known"><Known s={told} /></Fact>}
          <Fact title="Expected by"><Refs plain list={s.processes} /></Fact>
          <Fact title="Delivered by"><Refs plain list={[...s.modules, ...s.teams]} /></Fact>
          {s.refers_to.length > 0 && <Fact title="Refers to"><Refs plain list={s.refers_to} /></Fact>}
          {s.referred_to_by.length > 0 && <Fact title="Referred to by"><Refs plain list={s.referred_to_by} /></Fact>}
          {s.tickets.length > 0 && <Tickets list={s.tickets} />}
          {s.decisions.length > 0 && <Fact title="Decisions">{s.decisions.map((d: any) => (
            <div key={d.id}><Ref plain to={{ id: d.id, name: `Version ${d.number}, ${when(d.at)}` }} /><Quiet>{d.why}</Quiet>{d.alternatives && <Quiet>Rejected: {d.alternatives}</Quiet>}</div>))}</Fact>}
        </Box>}>
        {(s.open_proposals.length > 0 || s.not_affected_without_evidence.length > 0) && <Box>
          {s.open_proposals.map((p: any) => <p key={p.id} className="text-[15px]"><Dot tone="warn" />A proposal would {p.action} this: <Ref plain to={p} /></p>)}
          {s.not_affected_without_evidence.map((n: any) => <p key={n.change.id}><Dot tone="warn" />Said not to be affected by <Ref plain to={n.change} />. No evidence shows it yet.</p>)}</Box>}
        {s.conflicts.map((c: any) => (
          <Box key={c.id} className="bg-bad"><p><strong className="text-bad-foreground">In conflict with</strong> <Ref to={c.between.find((b: any) => b.id !== s.id)} /></p><p>{c.why}</p>
            <Quiet>Change one of them, or both, with a proposal.</Quiet><Buttons><Action label="They are not in conflict" path={`/conflicts/${c.id}/close`} reason="note" required done={from.reload} /></Buttons></Box>))}
        <StepsSection s={s} />
        <Section title="What should happen" count={s.statements.length}><Box><Statements list={s.statements} of={s.id} done={from.reload} /><Checked list={s.checked} /></Box></Section>
        {s.delivery.length > 0 && <Delivery list={s.delivery} done={from.reload} />}
        <Messages list={s.messages} about={s.id} done={from.reload} />
        {s.history.length > 0 && <Section title="Other versions">{s.history.map((v: any) => (
          <Fold key={v.version} title={`Version ${v.version}`} tags={<State value={v.state} />}><p>{v.situation}</p><Statements list={v.statements} /></Fold>))}</Section>}
      </Page>
    )}</Loaded>
  );
}

export function Messages({ list, about, done }: { list: any[]; about: string; done: () => void }) {
  const [closed, setClosed] = useState(false);
  const questions = list.filter((m) => m.kind === 'question');
  const open = questions.filter((q) => q.state === 'open');
  const opinions = list.filter((m) => m.kind === 'opinion');
  return (
    <>
      <Section title="Open questions" count={open.length}>
        {(closed ? questions : open).map((q) => (
          <Box key={q.id}>
            <p className="text-[15px]">{q.text}</p>
            <Quiet>{q.by}{q.asked_to && `, to ${q.asked_to.name}`}{q.state !== 'open' && `. Closed: ${words(q.state)}. ${q.note ?? ''}`}</Quiet>
            {list.filter((m) => m.reply_to === q.id).map((a) => <Quote key={a.id} by={a.by}>{a.text}</Quote>)}
            {q.state === 'open' && (
              <Buttons>
                <Action label="Answer" about={q.text} path={`/questions/${q.id}/answers`} reason="answer" required done={done} />
                <Action label="Close as answered" about={q.text} path={`/questions/${q.id}/close`} body={{ how: 'answered' }} reason="note" done={done} />
                <Action label="It does not matter" about={q.text} path={`/questions/${q.id}/close`} body={{ how: 'does_not_matter' }} reason="note" done={done} />
              </Buttons>
            )}
          </Box>
        ))}
        <Buttons>
          <Action label="Ask a question" path={`/items/${about}/questions`} reason="question" required done={done} />
          {questions.length > open.length && <Button variant="ghost" onClick={() => setClosed(!closed)}>{closed ? 'Hide' : 'Show'} {questions.length - open.length} closed</Button>}
        </Buttons>
      </Section>
      {opinions.length > 0 && <Section title="Opinions" count={opinions.length}><First list={opinions}>{(some) => some.map((o) => <Quote key={o.id} by={o.by}>{o.text}</Quote>)}</First></Section>}
    </>
  );
}

export const Tickets = ({ list }: { list: any[] }) => (
  <Fact title="Tickets"><ul className="grid gap-1.5">{list.map((t) => <li key={t.id}>{t.url ? <a href={t.url} target="_blank" rel="noreferrer" className="text-link hover:underline">{t.id}</a> : t.id} {t.title} <span className="text-muted-foreground">{t.state}</span></li>)}</ul></Fact>
);

/** How far a version is: built, proven, released, adopted, and for whom it is switched on. */
export function Delivery({ list, proposal, done }: { list: any[]; proposal?: string; done: () => void }) {
  const yes = (is: boolean, word: string) => <Badge variant={is ? 'good' : 'quiet'}>{is ? word : `not ${word}`}</Badge>;
  if (!list.length) return <Nothing>Nothing to deliver.</Nothing>;
  return (
    <Section title="Delivery">{list.map((d) => (
      <Box key={`${d.scenario.id} ${d.version}`}>
        <Tags><strong className="text-[15px] font-medium">{proposal ? <Ref plain to={d.scenario} /> : `Version ${d.version}`}</strong><State value={d.state} />{d.ready && <State value="ready" />}</Tags>
        <p>{d.on_for.everyone ? `Everyone gets it${d.on_for.except ? `, except ${d.on_for.except.map((a: any) => a.name).join(', ')}` : ''}.`
          : d.on_for.only ? `Only ${d.on_for.only.map((a: any) => a.name).join(', ')} get${d.on_for.only.length === 1 ? 's' : ''} it.` : 'Nobody gets it yet.'}</p>
        <ul className="grid gap-2">{d.modules.map((m: any) => <li key={m.module.id}><Tags><Ref plain to={m.module} /><Badge variant="quiet">{m.implemented_in ? `in ${m.implemented_in}` : 'planned'}</Badge>{yes(m.verified, 'verified')}{yes(m.released, 'released')}</Tags></li>)}
          {d.teams.map((t: any) => <li key={t.team.id}><Tags><Ref plain to={t.team} />{yes(t.adopted, 'adopted')}
            {!t.adopted && proposal && <Action label="We are ready to work this way" path={`/proposals/${proposal}/adopt`} body={{ team: t.team.id }} done={done} />}</Tags></li>)}</ul>
        {d.evidence_expected_later && <Quiet>Evidence comes later: {d.evidence_expected_later.map((e: any) => `${e.statement} by ${when(e.by)}`).join(', ')}</Quiet>}
      </Box>
    ))}</Section>
  );
}
