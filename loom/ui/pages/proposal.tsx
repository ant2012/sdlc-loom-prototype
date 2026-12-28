import { useContext, useState } from 'react';
import { Bell, CircleQuestionMark, Construction, Eye, Layers, MessageCircle, Search, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Item, ItemContent, ItemMedia } from '@/components/ui/item';
import { Progress } from '@/components/ui/progress';
import { Glyph, iconOf, kindIcons, stateIcons } from '@/icons';
import { linkTo, many, Me, named, useApi, useKept, usePages, useSettled, versionOf, when } from '@/lib/api';
import { Bars, Known, Steps } from '@/charts';
import { PastActions } from './more';
import { Action, Box, Buttons, Choice, Fact, Filters, First, Fold, Loaded, Meant, More, Note, Page, Pages, Person, Quiet, Quote, Ref, Refs, Row, Rows, SearchBox, Section, State, Linked, Wrong } from '@/parts';
import { Messages, Talk, ToConversations } from '@/talk';
import { Checked, Delivery, Difference, Tickets, WhatHappens } from './scenario';

const live = (p: any) => ['draft', 'open'].includes(p.state);
const kinds: Record<string, string> = { change: 'change', existing: 'existing behavior', withdraw: 'gives up a change' };
const actions: Record<string, string> = { add: 'new', change: 'changed', retire: 'retired', join: 'used in more places', leave: 'used in fewer places', move: 'moved' };

export function Proposals() {
  const me = useContext(Me);
  const [text, setText] = useState('');
  const [state, setState] = useState('live');
  const [whose, setWhose] = useKept('loom-proposals', 'all');
  const typed = useSettled(text);
  const from = usePages(`/proposals?${new URLSearchParams({ state, ...(typed && { words: typed }), ...(whose === 'mine' && { concerns: me }) })}`);
  // Whom the proposals on the page wait for.
  const missing = Map.groupBy(from.found.filter((p) => p.state === 'open').flatMap((p) => p.approvals_missing as any[]), (a) => a.id);
  const waits = [...missing].map(([key, list]) => ({ key, label: list[0].name, n: list.length, to: linkTo(key) })).toSorted((a, b) => b.n - a.n);
  return (
    <Page title="Proposals" lead="What should be added, changed, or retired, and where each one stands."
      aside={from.loading ? <span /> : waits.length > 0 && <Box><Fact title={`Who ${from.total > from.found.length ? `the ${from.found.length} shown` : 'they'} wait for`}><Bars list={waits} /></Fact></Box>}>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Filters>
          <SearchBox label="Search proposals" hint="Part of a name or ID" value={text} set={setText} />
          <Choice label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
          <Choice label="State" options={[['live', 'open', stateIcons.open], ['closed', 'decided', stateIcons.agreed]]} value={state} set={setState} />
        </Filters>
        <Pages from={from} none={state === 'live' ? 'No open proposal here.' : 'Nothing decided here.'}>{(list) => (
          <><Quiet>{many(from.total, 'proposal')}</Quiet><Rows>{list.map((p) => (
            <Row key={p.id} to={linkTo(p.id)} title={p.name} note={`${p.id}, ${kinds[p.kind]}${p.kind !== 'withdraw' ? `, ${many(p.scenarios.length, 'scenario')}` : ''}, by ${p.by}`}
              tags={<>
                <Talk about={p} />
                {live(p) && p.cannot_tell > 0 && <Badge variant="warn"><CircleQuestionMark aria-hidden="true" />{p.cannot_tell} cannot tell</Badge>}
                {live(p) && p.in_the_way > 0 && <Badge variant="bad"><Construction aria-hidden="true" />{p.in_the_way} in the way</Badge>}
                {p.state === 'open' ? <Steps n={p.approvals_needed - p.approvals_missing.length} of={p.approvals_needed} /> : <State value={p.state} />}</>} />))}</Rows></>
        )}</Pages>
      </div>
    </Page>
  );
}

const Said = ({ label, children }: { label: string; children: React.ReactNode }) => <p className="text-[15px] text-foreground"><strong className="font-medium">{label}</strong> {children}</p>;

export function Proposal({ id }: { id: string }) {
  const me = useContext(Me);
  const from = useApi(`/proposals/${id}`);
  const told = useApi(`/summary?about=${id}`).data;
  const done = from.reload;
  return (
    <Loaded from={from}>{(p) => {
      // What the impact section and the conversations show is not repeated among the other problems.
      const impacted = p.impact.map((i: any) => i.scenario.id);
      const problems = p.problems.filter((x: any) => !p.messages.some((m: any) => m.id === x.question) && !impacted.includes(x.about));
      const mine = p.approvals.find((a: any) => a.person.id === me);
      const title = (scenario: string) => p.scenarios.map((s: any) => s.id === scenario && (s.proposed ?? s.now)?.title).find(Boolean);
      return (
        <Page path={[{ name: 'Proposals', to: '#/proposals' }, { name: p.id, id: p.id }]} title={p.name} decides
          tags={<><State value={p.state} /><Badge variant="quiet"><Glyph is={stateIcons[p.kind]} className="text-current" />{kinds[p.kind]}</Badge><span className="text-muted-foreground">revision {p.revision}, by {p.by}</span><ToConversations list={p.messages} /></>}
          lead={<div className="grid gap-2"><p><Linked>{p.why}</Linked></p>
            {p.gives_up && <Said label="Gives up:">{p.gives_up.map((x: any) => <Ref key={x.id} to={x} />)} As far as not everyone has it.</Said>}
            {p.given_up_by && <Said label="To be given up by:">{p.given_up_by.map((x: any, n: number) => <span key={x.id}>{n > 0 && ', '}<Ref to={x} /></span>)}</Said>}
            {p.rejected_alternatives && <Said label="Rejected:">{p.rejected_alternatives}</Said>}
            {p.accepted_drawbacks && <Said label={p.agreed_at ? 'Accepted drawbacks:' : 'Drawbacks to accept:'}>{p.accepted_drawbacks}</Said>}
            {p.state_reason && <Said label="Withdrawn:">{p.state_reason}</Said>}</div>}
          aside={<Decide p={p} mine={mine} done={done} />}>
          {problems.length > 0 && <Section title="To sort out" count={problems.length}>
            <Rows>{problems.map((x: any, i: number) => (
              <Row key={i} tags={<Badge variant={x.holds_up_the_proposal ? 'bad' : 'quiet'}>{x.holds_up_the_proposal ? <><Construction aria-hidden="true" />in the way</> : <><Eye aria-hidden="true" />worth a look</>}</Badge>}><p className="text-[15px]">{x.text}</p>
                <Meant list={x.statements} />
                {title(x.about) ? <Quiet><Ref to={{ id: x.about, name: title(x.about) }} /></Quiet> : x.about !== id && <Quiet>{x.about}</Quiet>}
                {x.can_be_dismissed && mine && p.state === 'open' && <Buttons>
                  <Action label={x.other ? 'Not a real overlap' : 'Not a real problem'} about={x.text} path={`/proposals/${id}/dismiss`} body={{ finding: x.finding }} reason="reason" required done={done} /></Buttons>}</Row>
            ))}</Rows>
          </Section>}
          {p.suggestions && <Section title="Loom suggests"><Box><ul className="grid gap-1.5">{p.suggestions.map((x: any) => <li key={x.about} className="text-[15px]"><Ref to={{ id: x.about, name: title(x.about) ?? x.about }} /> <span className="text-muted-foreground">{x.text}</span></li>)}</ul><Quiet>This holds nothing up, and nobody has to answer it.</Quiet></Box></Section>}
          {p.builds_on && <Section title="What it builds on" count={p.builds_on.length}><Rows>{p.builds_on.map((b: any) => <BuiltOn key={`${b.how} ${b.on.id}`} b={b} />)}</Rows></Section>}
          {p.not_proven_in_production && <Section title="Will not be proven in production" count={p.not_proven_in_production.length}><Rows>{p.not_proven_in_production.map((x: any, i: number) => (
            <Row key={i} icon={stateIcons.testing_environment} title={<Ref plain to={x.scenario} />}><Meant list={[x]} /><p className="text-[15px]">To prove it: {x.what}</p><Quiet>From a testing environment, because: {x.why_not_production}</Quiet></Row>))}</Rows>
            <Quiet>If you know how production could show it, tell the author before you approve.</Quiet></Section>}
          {p.contract_changes && <Contracts p={p} me={me} done={done} />}
          {told?.statements > 0 && <Section title="How it is known" count={told.statements}><Box><Known s={told} /></Box></Section>}
          {p.scenarios.length > 0 && <Section title={p.kind === 'change' ? 'What changes' : 'What it describes'} count={p.scenarios.length}><div className="grid gap-2.5">{p.scenarios.map((s: any) => {
            const batches = new Set(p.scenarios.flatMap((x: any) => x.batch ?? [])).size;
            const wrong = (s.proposed ?? s.now)?.statements.filter((x: any) => x.looks_wrong?.length).length;
            return (
              <Fold key={s.id} open={p.scenarios.length < 4} title={(s.proposed ?? s.now)?.title}
                tags={<>{wrong > 0 && <Wrong n={wrong} />}<Badge variant="quiet"><Glyph is={stateIcons[s.action]} className="text-current" />{actions[s.action]}</Badge>{p.scenarios.filter((x: any) => x.batch && x.batch === s.batch).length > 1 && <Badge variant="quiet"><Layers aria-hidden="true" />together{batches > 1 && ` ${s.batch}`}</Badge>}</>}>
                {s.reason && <p>{s.reason}</p>}
                <Places s={s} />
                {s.proposed && s.now ? <Difference now={s.now} proposed={s.proposed} /> : <><p className="text-[15px] text-muted-foreground">{(s.proposed ?? s.now)?.situation}</p>{(s.proposed ?? s.now) && <WhatHappens s={{ ...(s.proposed ?? s.now), id: s.id }} />}</>}
                <Checked list={s.proposed?.checked} />
                <p><a href={['draft', 'open'].includes(p.state) && s.proposed && s.now ? versionOf(s.id, p.id) : linkTo(s.id)} className="text-link underline-offset-4 hover:underline">Open {s.id}</a></p>
              </Fold>
            );
          })}</div></Section>}
          {p.delivery?.length > 0 && <Delivery list={p.delivery} proposal />}
          {p.kind === 'change' && p.scenarios.length > 0 && <Impact p={p} me={me} done={done} />}
          <Messages list={p.messages} about={p.id} closed={!['draft', 'open'].includes(p.state)} done={done} />
          <PastActions key={`past ${p.id}`} about={p.id} />
        </Page>
      );
    }}</Loaded>
  );
}

/** What a change starts from today, and how anyone knows. */
function BuiltOn({ b }: { b: any }) {
  const open = b.statements.filter((s: any) => s.known !== 'proven'), tested = b.statements.filter((s: any) => s.why_not_production);
  return (
    <Row icon={kindIcons.scenario} title={<Ref plain to={b.on} />} tags={<><Badge variant="quiet">{b.how === 'changes' ? 'changes it' : 'relies on it'}</Badge>
      <Badge variant={open.length ? 'warn' : 'good'}>{b.statements.length - open.length} of {b.statements.length} seen</Badge></>}>
      {[['Seen, but not as described', open.filter((s: any) => s.known === 'differs')], ['Nobody has seen this yet', open.filter((s: any) => s.known !== 'differs')]].map(([label, list]) => list.length > 0 && (
        <More key={label} label={`${label} (${list.length})`}><Meant list={list} /></More>))}
      {tested.length > 0 && <More label={`Seen in a testing environment (${tested.length})`}><ul className="grid gap-2">{tested.map((s: any) => <li key={s.key}><Meant list={[s]} /><Quiet>Because: {s.why_not_production}</Quiet></li>)}</ul></More>}
    </Row>
  );
}

const Approval = ({ a, p, done }: { a: any; p: any; done: () => void }) => (
  <Item asChild size="xs" className="items-start p-0"><li><ItemMedia><Person name={a.person.name} state={a.answer} /></ItemMedia><ItemContent><Ref plain to={a.person} />
    {a.reason && <Quiet>“{a.reason}”</Quiet>}
    <More label="Why they are asked"><ul className="grid gap-1 text-muted-foreground">{a.because.map((b: string) => <li key={b}>{b}</li>)}</ul></More>
    {p.state === 'open' && a.because.some((b: string) => b.startsWith('was asked by')) && <Action label="Stop asking" path={`/proposals/${p.id}/stop-asking`} body={{ person: a.person.id }} done={done} />}</ItemContent></li></Item>
);

function Decide({ p, mine, done }: { p: any; mine: any; done: () => void }) {
  const answer = `/proposals/${p.id}/answer`;
  const given = p.approvals.filter((a: any) => a.answer === 'approved').length;
  const stops = p.problems.filter((x: any) => x.holds_up_the_proposal).length;
  return (
    <Box className="[&>div]:gap-4">
      <div className="grid gap-2.5"><h2 className="font-mono text-sm font-semibold">{p.state === 'open' ? `${given} of ${p.approvals.length} approved` : p.state === 'draft' ? 'Not submitted yet' : p.state === 'agreed' ? 'Agreed' : 'Withdrawn'}</h2>
        <Progress aria-label="Approved" value={(given / Math.max(p.approvals.length, 1)) * 100} /></div>
      {stops > 0 && <Note tone="bad" title={`${many(stops, 'thing')} in the way`}>It cannot be agreed until {stops > 1 ? 'they are' : 'it is'} sorted out.</Note>}
      {p.state === 'open' && (
        <>
          {p.waits_only_for_a_person && <Note title="Ready to be decided">{p.waits_only_for_a_person}</Note>}
          <p>{mine ? { missing: 'Your approval is needed.', approved: 'You approved this revision.', objected: 'You object, which holds up the proposal.' }[mine.answer as string] : 'Your approval is not needed.'}</p>
          <Buttons>
            {mine && (mine.answer !== 'approved' || p.waits_only_for_a_person) && <Action main icon={stateIcons.approved} label={mine.answer === 'approved' ? 'Approve once more' : 'Approve'} about={`You approve revision ${p.revision} as it is now. This cannot be taken back, but every new revision asks you again.`} path={answer} body={{ revision: p.revision, answer: 'approve' }} done={done} />}
            {mine && mine.answer !== 'objected' && <Action icon={stateIcons.objected} label="Object" about="It cannot be agreed while you object." path={answer} body={{ revision: p.revision, answer: 'object' }} reason="reason" required done={done} />}
            {mine?.answer === 'objected' && <Action icon={stateIcons.withdrawn} label="Take back" path={answer} body={{ revision: p.revision, answer: 'withdraw_objection' }} done={done} />}
            <Action icon={MessageCircle} label="Give an opinion" path={`/proposals/${p.id}/opinions`} reason="opinion" required done={done} />
            <Action icon={UserPlus} label="Ask someone" path={`/proposals/${p.id}/ask`} fields={[{ name: 'person', label: 'Who', kind: 'person' }, { name: 'what', label: 'For what', options: [['opinion', 'their opinion'], ['approval', 'their approval as well']] }]} done={done} />
            {p.approvals.some((a: any) => a.answer === 'missing') && <Action icon={Bell} label="Remind" path={`/proposals/${p.id}/remind`} done={done} />}
          </Buttons>
        </>
      )}
      {p.can_be_given_up && (
        <><p>Not all of it is in use yet.</p><Buttons>
          <Action icon={stateIcons['given up']} label="Give up the change" about="This makes a proposal. The product owners who agreed to the change approve it. What everyone has already stays." path={`/proposals/${p.id}/give-up`} reason="reason" required done={done} />
        </Buttons></>
      )}
      {p.agreed_at && <Fact title="Decided"><p className="text-sm">{when(p.agreed_at)}</p></Fact>}
      {p.tickets.length > 0 && <Tickets list={p.tickets} />}
      {p.asked_for_an_opinion.length > 0 && <Fact title="Asked for an opinion"><Refs plain list={p.asked_for_an_opinion} /></Fact>}
      {(['objected', 'missing', 'approved'] as const).map((answer) => {
        // Yourself first, then the others.
        const people = p.approvals.filter((a: any) => a.answer === answer).sort((a: any, b: any) => Number(b === mine) - Number(a === mine));
        if (!people.length) return null;
        const list = <First list={people} n={5}>{(some) => <ul className="grid gap-3">{some.map((a) => <Approval key={a.person.id} a={a} p={p} done={done} />)}</ul>}</First>;
        return answer === 'approved' && people.length > 5
          ? <More key={answer} label={`${people.length} approved`}>{list}</More>
          : <Fact key={answer} title={{ objected: 'Object', missing: 'Have not answered', approved: 'Approved' }[answer]}>{list}</Fact>;
      })}
      {p.notified.length > 0 && <More label={`${p.notified.length} more ${p.notified.length > 1 ? 'are' : 'is'} notified`}><First list={p.notified} n={20}>{(some) => <ul className="grid gap-1">{some.map((n) => <li key={n.person.id}>{n.person.name} <span className="text-muted-foreground">{n.because[0]}</span></li>)}</ul>}</First></More>}
      {p.answers_needs.map((n: any) => <Quote key={n.id} by={<>{n.stakeholder?.name ?? 'A customer'}, <Ref plain to={n} /></>}>{n.words}</Quote>)}
      {p.other_proposals_for_the_same_scenarios.length > 0 && <Fact title="Alternatives open now"><Refs list={p.other_proposals_for_the_same_scenarios} /></Fact>}
    </Box>
  );
}

const Next = ({ children }: { children: React.ReactNode }) => <p className="font-medium">{children}</p>;

function Impact({ p, me, done }: { p: any; me: string; done: () => void }) {
  const clear = p.impact.filter((i: any) => i.answer === 'not_affected' && !i.holds_up_the_proposal);
  const weak = p.impact.filter((i: any) => i.answer === 'not_assessed' && !i.holds_up_the_proposal);
  const rest = p.impact.filter((i: any) => !clear.includes(i) && !weak.includes(i));
  const loosely = p.loosely_linked ?? [], searched = p.searched ?? [];
  const line = (i: any) => (
    <Row key={i.scenario.id} icon={iconOf(i.scenario.id)} tags={<State value={i.answer} />}>
      <p className="text-[15px]"><Ref plain to={i.scenario} /></p>
      {i.reason && <p>{i.reason}</p>}
      {i.answer === 'affected' && <Next>It has to join this proposal.</Next>}
      {i.outdated && <Next>Assessed for an earlier revision. It has to be assessed again.</Next>}
      {i.waiting_for?.length > 0 && <Next>Waiting for {i.waiting_for.map((w: any) => w.name).join(', ')} to confirm.</Next>}
      {i.waiting_for?.some((w: any) => w.id === me) && p.state === 'open' && <Buttons><Action main icon={stateIcons.not_affected} label="Confirm: not affected" path={`/proposals/${p.id}/not-affected`} body={{ scenario: i.scenario.id }} done={done} /></Buttons>}
      <More label={`${i.scenario.id}: why it is listed`}><Quiet>It {i.because.join(', and ')}. {i.by && `Assessed by ${i.by}. `}{i.without_evidence && 'There is no evidence for this answer.'}</Quiet></More>
    </Row>
  );
  const folded = (list: any[], title: string) => list.length > 0 && <Fold title={title}><First list={list} n={20}>{(some) => <Rows flat>{some.map(line)}</Rows>}</First></Fold>;
  return (
    <Section title="Impact on other scenarios" count={rest.length}>
      {rest.length ? <First list={rest} n={20}>{(some) => <Rows>{some.map(line)}</Rows>}</First> : <Quiet>No other scenario needs attention.</Quiet>}
      {folded(clear, `${clear.length} more look${clear.length === 1 ? 's' : ''} not affected`)}
      {folded(weak, `${weak.length} share a module and a process, and nobody has looked at them`)}
      {loosely.length > 0 && <Fold title={`${loosely.reduce((sum: number, g: any) => sum + g.scenarios.length, 0)} more are linked loosely`}><Rows flat>{loosely.map((g: any, i: number) => (
        <Row key={g.process?.id ?? i} icon={kindIcons.process} title={g.process ? <Ref plain to={g.process} /> : 'No process'}>
          {g.share_modules && <Fact title="Share a module with the change"><Refs plain list={g.share_modules} /></Fact>}
          {g.use_modules_that_need_it && <Fact title="Use a module that needs a changed one"><Refs plain list={g.use_modules_that_need_it} /></Fact>}
          {g.right_before_or_after && <Fact title="Come right before or after"><Refs plain list={g.right_before_or_after} /></Fact>}
          <Fact title="Scenarios"><Refs plain list={g.scenarios} /></Fact>
        </Row>))}</Rows></Fold>}
      {searched.length > 0 && <Fold title={`${searched.length} search${searched.length === 1 ? '' : 'es'} beyond the links`}><Rows flat>{searched.map((x: any) => (
        <Row key={x.effect} icon={Search} title={x.effect}>
          {x.outdated && <Next>Searched for an earlier revision.</Next>}
          <Fact title="The closest scenarios"><Refs plain list={x.closest} /></Fact>
          <Quiet>Searched by {x.by}.</Quiet>
        </Row>))}</Rows></Fold>}
      <Quiet>{searched.length === 0 && 'No search beyond the links was recorded. '}An affected scenario can be in any process, product, or module, and no list is sure to have them all. If you know of one that is missing, say so below.</Quiet>
    </Section>
  );
}

/** Where a scenario is used from then on, or what delivers it. Its text stays. */
const Places = ({ s }: { s: any }) => (
  <>{([['joins', 'Used from then on in'], ['leaves', 'No longer used in']] as const).map(([key, label]) => s[key]?.map((x: any) => (
    <p key={key + x.process.id}><strong className="font-medium">{label}</strong> <Ref plain to={x.process} />{x.products && `, only for ${named(x.products)}`}{x.behavior === 'existing' && (key === 'leaves' ? '. It never applied there' : '. The software does it already')}</p>)))}
  {s.moves_to && <Fact title="Delivered from then on by"><Refs plain list={s.moves_to} /></Fact>}</>
);

function Contracts({ p, me, done }: { p: any; me: string; done: () => void }) {
  return (
    <Section title="Contracts that change" count={p.contract_changes.length}>{p.contract_changes.map((c: any) => (
      <Box key={c.contract.id}>
        <p className="text-[15px] font-medium"><Ref plain to={c.contract} />, version {c.new_version}</p><p>{c.promise}</p>{c.why && <Quiet>{c.why}</Quiet>}
        <Rows flat>{c.users.map((u: any) => (
          <Row key={u.module.id} icon={iconOf(u.module.id)} tags={<State value={u.answer} />}><p><Ref plain to={u.module} /></p>{u.reason && <p>{u.reason}</p>}
            {u.waiting_for && <Next>Waiting for {u.waiting_for.map((w: any) => w.name).join(', ') || 'a team lead, but there is none'} to confirm.</Next>}
            {u.confirmed_by && <Quiet>Confirmed by {u.confirmed_by.name}. There is no evidence for it.</Quiet>}
            {p.state === 'open' && !u.confirmed_by && p.approvals.some((a: any) => a.person.id === me) && <Buttons><Action icon={stateIcons.not_affected} label="My module is not affected" path={`/proposals/${p.id}/module-not-affected`} body={{ contract: c.contract.id, module: u.module.id }} reason="reason" required done={done} /></Buttons>}
          </Row>
        ))}</Rows>
      </Box>
    ))}</Section>
  );
}
