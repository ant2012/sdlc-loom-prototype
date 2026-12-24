// User needs, what Loom points out, and what is special about some kinds of items.
import { useContext, useState } from 'react';
import { Ghost, Plus, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Glyph, iconOf, kindIcons, pointIcon, stateIcons } from '@/icons';
import { linkTo, many, Me, useApi, useKept, usePages, when, words } from '@/lib/api';
import { Bars } from '@/charts';
import { Talk } from '@/talk';
import { Action, Box, Buttons, Choice, Fact, Filters, First, Page, Pages, Quiet, Quote, Ref, Refs, Row, Rows, Section, State, Tags, Linked } from '@/parts';

/** What each kind of point is called in the filter. */
export const kinds: Record<string, string> = {
  drift: 'differs from the software', renew_evidence: 'to be proven again', evidence_overdue: 'promised evidence missing', conflict: 'scenarios in conflict',
  not_ready: 'in effect too early', beyond_rollout: 'beyond the rollout', switched_off: 'switched off', rollout_overdue: 'rollout without an end', batch_apart: 'batch apart',
  not_proven: '"not affected" unproven', leftover_code: 'leftover code', revisit_decision: 'decisions to revisit', old_contract: 'unused contracts',
  need_unanswered: 'needs without an answer', need_contradicts: 'needs that contradict', no_ticket: 'no ticket', ticket_differs: 'ticket says something else',
  ticket_outdated: 'ticket is outdated', closed_unproven: 'closed, not proven', work_without_scenario: 'work without a scenario', nobody_responsible: 'nobody responsible',
};

export const PointRows = ({ list, done }: { list: any[]; done: () => void }) => (
  <Rows>{list.map((p, n) => (
    <Row key={n} icon={p.about ? iconOf(p.about.id) : pointIcon('work_without_scenario')} title={p.about ? <Ref plain to={p.about} /> : p.ticket} tags={<Badge variant="quiet"><Glyph is={pointIcon(p.kind)} className="text-current" />{kinds[p.kind] ?? words(p.kind)}</Badge>}>
      <p>{p.text}</p>
      {p.people.length > 0 && <Quiet>For {p.people.slice(0, 4).map((x: any) => x.name).join(', ')}{p.people.length > 4 && ` and ${p.people.length - 4} more`}</Quiet>}
      {p.kind === 'work_without_scenario' && <Buttons><Action label="It changes nothing expected" about={p.text} path={`/tickets/${encodeURIComponent(p.ticket)}/no-scenario`} reason="reason" required done={done} /></Buttons>}
    </Row>
  ))}</Rows>
);

export function Points() {
  const me = useContext(Me);
  const [kept, setKept] = useKept('loom-points', 'all');
  // A link can name a kind. It counts them for everyone.
  const [kind, setKind] = useState(location.hash.split('/')[2] ?? '');
  const [linked, setLinked] = useState(!!kind);
  const whose = linked ? 'all' : kept;
  const [done, setDone] = useState(0);
  const query = new URLSearchParams({ ...(whose === 'mine' && { concerns: me }), ...(kind && { kind }) });
  const all = useApi(`/points?${new URLSearchParams(whose === 'mine' ? { concerns: me } : {})}`);
  const options = Object.entries(all.data?.kinds ?? {}).map(([k, n]) => [k, `${kinds[k] ?? words(k)} ${(n as number).toLocaleString()}`, pointIcon(k)] as [string, string, LucideIcon]);
  const counts = Object.entries<number>(all.data?.kinds ?? {}).toSorted((a, b) => b[1] - a[1]);
  return (
    <Page title="Pointed out" lead="Where what was agreed, built, and done does not fit together. Loom blocks nothing: people decide."
      aside={counts.length > 1 && <Box><Fact title="What it is about"><Bars list={counts.map(([k, n]) => ({ key: k, icon: pointIcon(k), label: kinds[k] ?? words(k), n, active: k === kind, pick: () => setKind(k === kind ? '' : k) }))} /></Fact></Box>}>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Filters><Choice label="Whose" options={[['mine', 'for me'], ['all', 'all']]} value={whose} set={(v) => { setKind(''); setLinked(false); setKept(v); }} />
          {options.length > 1 && <Choice label="Kind" options={[['', 'every kind'], ...options]} value={kind} set={setKind} />}</Filters>
        <PointList key={done} path={`/points?${query}`} none={whose === 'mine' ? 'Nothing for you.' : 'Everything fits together.'} done={() => { setDone(done + 1); all.reload(); }} />
      </div>
    </Page>
  );
}

const PointList = ({ path, none, done }: { path: string; none: string; done: () => void }) => (
  <Pages from={usePages(path)} none={none}>{(list) => <PointRows list={list} done={done} />}</Pages>
);

export function Needs() {
  const me = useContext(Me);
  const [whose, setWhose] = useKept('loom-needs', 'all');
  const [state, setState] = useState('unanswered');
  const [added, setAdded] = useState(0);
  const states = Object.entries<number>(useApi(`/needs?${new URLSearchParams(whose === 'mine' ? { concerns: me } : {})}`).data?.states ?? {}).toSorted((a, b) => b[1] - a[1]);
  return (
    <Page title="Needs" lead="What people asked for, in their own words, and what became of it."
      aside={states.length > 1 && <Box><Fact title="What became of them"><Bars list={states.map(([k, n]) => ({ key: k, icon: stateIcons[k], label: words(k), n }))} /></Fact></Box>}>
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Filters><Choice label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
          <Choice label="State" options={[['unanswered', 'waiting for an answer', stateIcons.unanswered], ['answered', 'answered', stateIcons.answered], ['', 'both']]} value={state} set={setState} />
          <span className="sm:ml-auto"><Action main icon={Plus} label="Record a need" path="/needs" reason="words" required done={() => setAdded(added + 1)}
            fields={[{ name: 'title', label: 'In a few words' }, { name: 'why', label: 'Why it is needed' }, { name: 'about', label: 'Which process', kind: 'process', optional: true }]} /></span></Filters>
        <NeedRows key={added} path={`/needs?${new URLSearchParams({ ...(state && { state }), ...(whose === 'mine' && { concerns: me }) })}`} />
      </div>
    </Page>
  );
}

const NeedRows = ({ path }: { path: string }) => (
  <Pages from={usePages(path)} none="No need here.">{(list) => <Rows>{list.map((n) => (
    <Row key={n.id} to={linkTo(n.id)} title={n.name} note={`${n.stakeholder.name}${n.about ? `, about ${n.about.name}` : ''}: ${n.words}`} tags={<><Talk about={n} /><State value={n.state} /></>} />
  ))}</Rows>}</Pages>
);

/** The parts of an item page that only some kinds have. */
export function ItemFacts({ i, me, done }: { i: any; me: string; done: () => void }) {
  const kind = i.kind as string;
  const left = i.what_is_left;
  const approves = ['product', 'process', 'team', 'module', 'system', 'scenario'].includes(kind) && i.links.some((l: any) => l.from.id === me && ['approves', 'leads'].includes(l.kind));
  const part = ['process', 'module', 'system'].includes(kind);
  const leaves = kind === 'person' && i.links.length > 0;
  return (
    <>
      {i.need && <Need n={i.need} me={me} done={done} />}
      {i.decision && <Decision d={i.decision} id={i.id} done={done} />}
      {i.contract && <Contract c={i.contract} />}
      {i.products_differ?.length > 0 && <Section title="Where its products differ" count={i.products_differ.length}><First list={i.products_differ}>{(some) => <Rows>{some.map((d, n) => (
        <Row key={n} to={linkTo(d.scenario.id)} title={`${d.product.name}: ${d.when || `${d.scenario.name} (all of it)`}`} note={d.then} />))}</Rows>}</First></Section>}
      {left && <Section title="If it is replaced"><Box>
        <p>It delivers {many(left.scenarios_it_delivers, 'scenario')}. {left.of_these_only_here ? `${left.of_these_only_here} of them only here, so they have to move or be retired first.` : 'None of them only here, so it can be switched off.'}</p>
        <First list={left.first}>{(some) => (some.length ? <Refs plain list={some} /> : null)}</First>
        {left.contracts_others_use.length > 0 && <Fact title="Contracts that other systems use"><Refs plain list={left.contracts_others_use} /></Fact>}</Box></Section>}
      {i.delegations.length > 0 && <Section title="Approval is delegated"><Rows>{i.delegations.map((d: any, n: number) => (
        <Row key={n} tags={d.from.id === me && <Action label="Take back" path={`/items/${d.about.id}/take-back`} done={done} />}><p><Ref plain to={d.to} /> approves for <Ref plain to={d.from} /> about <Ref plain to={d.about} /></p></Row>))}</Rows></Section>}
      {(approves || part || leaves) && <Buttons>
        {approves && <Action label="Delegate my approval" path={`/items/${i.id}/delegate`} fields={[{ name: 'to', label: 'To whom', kind: 'person' }]} done={done} />}
        {part && <Action label="Excuse someone" about="They are not asked to approve what concerns this." path={`/items/${i.id}/takes-part`} fields={[{ name: 'person', label: 'Who', kind: 'person' }]} body={{ takes_part: false }} done={done} />}
        {leaves && <Action label="They leave" about={i.name} path={`/items/${i.id}/leave`} fields={[{ name: 'successor', label: 'Who takes over, if anyone', kind: 'person', optional: true }]} done={done} />}
      </Buttons>}
    </>
  );
}

const Said = ({ label, children }: { label: string; children: React.ReactNode }) => <p><strong className="font-medium">{label}</strong> {children}</p>;

function Need({ n, me, done }: { n: any; me: string; done: () => void }) {
  const answer = `/needs/${n.id}/answer`;
  return (
    <Section title="What became of it"><Box>
      <Tags><State value={n.state} />{n.about && <span>about <Ref plain to={n.about} /></span>}</Tags>
      <Said label="Why:"><Linked>{n.why}</Linked></Said><Quiet>{n.stakeholder.name}, recorded by {n.by} on {when(n.at)}</Quiet>
      {n.proposals.length > 0 && <Fact title="Proposals that answer it"><Refs plain list={n.proposals} /></Fact>}
      {n.scenario && <Fact title="Answered by"><Refs plain list={[n.scenario]} /></Fact>}
      {n.declined_by.map((d: any) => <Quote key={d.person.id} by={`Declined by ${d.person.name}`}>{d.reason}</Quote>)}
      {n.related.map((r: any) => <p key={r.id}>{r.kind === 'similar' ? 'Similar to' : 'Contradicts'} <Ref plain to={r} /> <span className="text-muted-foreground">{r.why}</span></p>)}
      {!n.owners.length && <Quiet>Nobody is named who could answer it.</Quiet>}
      {(n.owners.some((o: any) => o.id === me) || !n.about) && <Buttons>
        {['unanswered', 'proposed'].includes(n.state) && <><Action icon={kindIcons.scenario} label="A scenario answers it already" about={n.words} path={answer} body={{ answer: 'answered_by' }} fields={[{ name: 'scenario', label: 'Which one', kind: 'scenario' }]} done={done} />
          <Action icon={stateIcons.declined} label="Decline" about={n.words} path={answer} body={{ answer: 'decline' }} reason="reason" required done={done} /></>}
        {['declined', 'answered_by_scenario'].includes(n.state) && <Action label="Open it again" path={answer} body={{ answer: 'reopen' }} done={done} />}</Buttons>}
    </Box></Section>
  );
}

function Decision({ d, id, done }: { d: any; id: string; done: () => void }) {
  return (
    <Section title="The decision"><Box>
      <Tags><State value={d.still_stands ? 'agreed' : 'given up'} /><span className="text-muted-foreground">{when(d.decided_at)}, from <Ref plain to={d.proposal} /></span></Tags>
      <Said label="Why:">{d.why}</Said>{d.rejected_alternatives && <Said label="Rejected:">{d.rejected_alternatives}</Said>}{d.revisit && <Said label="Look at it again:">{d.revisit}</Said>}
      {d.given_up.map((g: any) => <Said key={g.by.id} label={`Given up by ${g.by.name}:`}>{g.reason}</Said>)}
      {d.scenarios.length > 0 && <Fact title="Scenarios it shaped"><Refs plain list={d.scenarios} /></Fact>}
      <Fact title="Approved by"><Refs plain list={d.approved_by.map((a: any) => a.person)} /></Fact>
      {d.confirmed.map((c: any, n: number) => <Quote key={n} by={`Confirmed by ${c.by.name}, ${when(c.at)}`}>{c.note}</Quote>)}
      {d.still_stands && <Buttons><Action label="Confirm it" path={`/decisions/${id}/confirm`} reason="note" required fields={[{ name: 'revisit_on', label: 'Look at it again on', date: true, optional: true }]} done={done} /></Buttons>}
    </Box></Section>
  );
}

function Contract({ c }: { c: any }) {
  return (
    <>
      <Section title="Versions" count={c.versions.length}>{c.versions.map((v: any) => (
        <Box key={v.version}><Tags><strong className="text-[15px] font-medium">{v.version}</strong>{v.removed ? <Badge variant="quiet"><Glyph is={stateIcons.retired} className="text-current" />removed</Badge> : v.nobody_uses_it && <Badge variant="warn"><Ghost aria-hidden="true" />nobody uses it</Badge>}{v.from && <span className="text-muted-foreground">from <Ref plain to={v.from} /></span>}</Tags>
          <p>{v.promise}</p>{v.used_by.length > 0 && <Fact title="Used by"><Refs plain list={v.used_by} /></Fact>}</Box>))}
        {!c.versions.length && <Quiet>No version is recorded.</Quiet>}</Section>
      {c.scenarios_that_depend_on_it.total > 0 && <Section title="Scenarios that depend on it" count={c.scenarios_that_depend_on_it.total}><Box><Refs list={c.scenarios_that_depend_on_it.first} /></Box></Section>}
    </>
  );
}
