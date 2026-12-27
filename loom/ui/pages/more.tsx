// User needs, what Loom points out, and what is special about some kinds of items.
import { useContext, useState } from 'react';
import { Ghost, Plus, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Glyph, iconOf, kindIcons, pointIcon, stateIcons } from '@/icons';
import { linkTo, many, Me, named, useApi, useKept, usePages, when, words } from '@/lib/api';
import { Bars } from '@/charts';
import { Action, Box, Buttons, Choice, Fact, Filters, First, Fold, Page, Pages, Quiet, Quote, Ref, Refs, Row, Rows, Section, State, Tags, Linked } from '@/parts';

/** What each kind of point is called in the filter. */
export const kinds: Record<string, string> = {
  drift: 'differs from the software', renew_evidence: 'to be proven again', evidence_overdue: 'promised evidence missing', conflict: 'scenarios in conflict',
  not_ready: 'in effect too early', partial_rollout: 'only for some', switched_off: 'switched off', batch_apart: 'batch apart',
  not_proven: '"not affected" unproven', leftover_code: 'leftover code', old_contract: 'unused contracts',
  only_stand_in: 'seen only with stand-ins',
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
            fields={[{ name: 'title', label: 'In a few words' }, { name: 'why', label: 'Why it is needed' }, { name: 'processes', label: 'Which processes', kind: 'process', several: true }, { name: 'team', label: 'Which team needs it. Nobody for a customer', kind: 'team', optional: true }]} /></span></Filters>
        <NeedRows key={added} path={`/needs?${new URLSearchParams({ ...(state && { state }), ...(whose === 'mine' && { concerns: me }) })}`} />
      </div>
    </Page>
  );
}

const NeedRows = ({ path }: { path: string }) => (
  <Pages from={usePages(path)} none="No need here.">{(list) => <Rows>{list.map((n) => (
    <Row key={n.id} to={linkTo(n.id)} title={n.name} note={`${n.stakeholder?.name ?? 'A customer'}, about ${named(n.processes)}: ${n.words}`} tags={<State value={n.state} />} />
  ))}</Rows>}</Pages>
);

/** What each action is called, where its name alone does not say it. */
const deeds: Record<string, string> = {
  answer: 'answered', approve: 'approved', object: 'objected', questions: 'asked a question', ask_question: 'asked a question', opinions: 'gave an opinion', give_opinion: 'gave an opinion',
  start_proposal: 'started it', submit_proposal: 'submitted it', draft_scenario: 'drafted a scenario', revise_statements: 'changed statements', describe_steps: 'described the order',
  assess_impact: 'assessed the impact', record_evidence: 'recorded evidence', record_source: 'added sources', record_user_need: 'recorded a need', record_module_version: 'recorded a version',
  remind: 'sent a reminder', correct_item: 'corrected it', withdraw: 'withdrew it', withdraw_proposal: 'withdrew it', revise_proposal: 'revised it', link_items: 'connected it',
};
const deed = (e: any) => (e.answer && deeds[e.answer]) ?? deeds[e.action] ?? (e.action.startsWith('describe_') ? 'described it' : words(e.action));

/** Who did what to an item. It is loaded when somebody opens it. */
export const PastActions = ({ about }: { about: string }) => <Fold title="History of actions"><Past about={about} /></Fold>;
function Past({ about }: { about: string }) {
  return (
    <Pages from={usePages(`/history?${new URLSearchParams({ about })}`)} none="Nothing is recorded.">{(list) => {
      // The same thing done several times in a row is one line.
      const lines: { e: any; n: number }[] = [];
      for (const e of list) {
        const last = lines.at(-1);
        if (last && last.e.by === e.by && deed(last.e) === deed(e) && last.e.in?.id === e.in?.id && when(last.e.at) === when(e.at)) last.n += 1;
        else lines.push({ e, n: 1 });
      }
      return <ol className="grid gap-2 text-sm">{lines.map(({ e, n }, k) => (
        <li key={k} className="flex flex-wrap gap-x-2"><span className="w-28 shrink-0 text-muted-foreground">{when(e.at)}</span><span>{e.by} {deed(e)}{n > 1 && `, ${n} times`}{e.in && <> in <Ref plain to={e.in} /></>}</span></li>))}</ol>;
    }}</Pages>
  );
}

/** The parts of an item page that only some kinds have. */
export function ItemFacts({ i, me, done }: { i: any; me: string; done: () => void }) {
  const kind = i.kind as string;
  const left = i.what_is_left;
  const approves = i.approvers?.some((p: any) => p.id === me);
  const leaves = kind === 'person' && i.links.length > 0;
  return (
    <>
      {i.need && <Need n={i.need} me={me} done={done} />}
      {i.contract && <Contract c={i.contract} />}
      {i.products_differ?.length > 0 && <Section title="Where its products differ" count={i.products_differ.length}><First list={i.products_differ}>{(some) => <Rows>{some.map((d, n) => (
        <Row key={n} to={linkTo(d.scenario.id)} title={`${d.product.name}: ${d.when || `${d.scenario.name} (all of it)`}`} note={d.then} />))}</Rows>}</First></Section>}
      {left && <Section title="If it is replaced"><Box>
        <p>It delivers {many(left.scenarios_it_delivers, 'scenario')}. {left.of_these_only_here ? `${left.of_these_only_here} of them only here, so they have to move or be retired first.` : 'None of them only here, so it can be switched off.'}</p>
        <First list={left.first}>{(some) => (some.length ? <Refs plain list={some} /> : null)}</First>
        {left.contracts_others_use.length > 0 && <Fact title="Contracts that other systems use"><Refs plain list={left.contracts_others_use} /></Fact>}</Box></Section>}
      {i.versions?.length > 0 && <Section title="Versions" count={i.versions.length}><First list={i.versions} n={5}>{(some) => <Rows>{some.map((v) => (
        <Row key={v.version} icon={stateIcons[v.released_at ? 'released' : 'draft']} title={v.version} note={v.changes || undefined}
          tags={<span className="text-xs text-muted-foreground">{v.out_of_production_at ? `in production until ${when(v.out_of_production_at)}` : v.released_at ? `in production since ${when(v.released_at)}` : 'not in production'}</span>} />))}</Rows>}</First></Section>}
      {i.audiences?.length > 0 && <Section title="Audiences" count={i.audiences.length}><Rows>{i.audiences.map((a: any, n: number) => (
        <Row key={a.id} to={linkTo(a.id)} title={a.name} note={n === 0 ? 'All who use it' : 'Can get a change before others'} />))}</Rows></Section>}
      {i.delegations.length > 0 && <Section title="Approval is delegated"><Rows>{i.delegations.map((d: any, n: number) => (
        <Row key={n} tags={d.from.id === me && <Action label="Take back" path={`/items/${d.about.id}/take-back`} done={done} />}><p><Ref plain to={d.to} /> approves for <Ref plain to={d.from} /> about <Ref plain to={d.about} /></p></Row>))}</Rows></Section>}
      {(approves || leaves) && <Buttons>
        {approves && <Action label="Delegate my approval" path={`/items/${i.id}/delegate`} fields={[{ name: 'to', label: 'To whom', kind: 'person' }]} done={done} />}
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
      <Tags><State value={n.state} /><span>about {n.processes.map((p: any, k: number) => <span key={p.id}>{k > 0 && ', '}<Ref plain to={p} /></span>)}</span></Tags>
      <Said label="Why:"><Linked>{n.why}</Linked></Said><Quiet>{n.stakeholder?.name ?? 'A customer'}, recorded by {n.by} on {when(n.at)}</Quiet>
      {n.proposals.length > 0 && <Fact title="Answered by">{n.proposals.map((p: any) => <div key={p.id} className="grid gap-1 text-sm"><Tags><Ref icon plain to={p} /><State value={p.state} /></Tags>{p.scenarios.length > 0 && <Refs plain list={p.scenarios} />}</div>)}</Fact>}
      {n.declined_by.map((d: any) => <Quote key={d.person.id} by={`Declined by ${d.person.name}`}>{d.reason}</Quote>)}
      {n.related.map((r: any) => <p key={r.id}>{r.kind === 'similar' ? 'Similar to' : 'Contradicts'} <Ref plain to={r} /> <span className="text-muted-foreground">{r.why}</span></p>)}
      {!n.owners.length && <Quiet>Nobody is named who could answer it.</Quiet>}
      {n.owners.some((o: any) => o.id === me) && <Buttons>
        {['unanswered', 'proposed'].includes(n.state) && <><Action icon={kindIcons.scenario} label="A scenario answers it already" about={n.words} path={answer} body={{ answer: 'answered_by' }} fields={[{ name: 'scenario', label: 'Which one', kind: 'scenario' }]} done={done} />
          <Action icon={stateIcons.declined} label="Decline" about={n.words} path={answer} body={{ answer: 'decline' }} reason="reason" required done={done} /></>}
        {n.declined_by.some((d: any) => d.person.id === me) && <Action label="Take my answer back" path={answer} body={{ answer: 'reopen' }} done={done} />}</Buttons>}
    </Box></Section>
  );
}

function Contract({ c }: { c: any }) {
  return (
    <>
      <Section title="Versions" count={c.versions.length}>{c.versions.map((v: any) => (
        <Box key={v.version}><Tags><strong className="text-[15px] font-medium">Version {v.version}</strong>{v.proposed && <State value="proposed" />}{v.removed ? <Badge variant="quiet"><Glyph is={stateIcons.retired} className="text-current" />removed</Badge> : v.nobody_uses_it && <Badge variant="warn"><Ghost aria-hidden="true" />nobody uses it</Badge>}{v.added_in && <span className="text-muted-foreground">since {v.added_in}</span>}{v.dropped_in && <span className="text-muted-foreground">until {v.dropped_in}</span>}{v.from && <span className="text-muted-foreground">from <Ref plain to={v.from} /></span>}</Tags>
          <p>{v.promise}</p>{v.used_by.length > 0 && <Fact title="Used by"><Refs plain list={v.used_by} /></Fact>}</Box>))}
        {!c.versions.length && <Quiet>No version is recorded.</Quiet>}</Section>
      {c.scenarios_that_depend_on_it.total > 0 && <Section title="Scenarios that depend on it" count={c.scenarios_that_depend_on_it.total}><Box><Refs list={c.scenarios_that_depend_on_it.first} /></Box></Section>}
    </>
  );
}
