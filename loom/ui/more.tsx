// User needs, what Loom points out, and what is special about some kinds of items.
import { useContext, useState } from 'react';
import { Action, Chips, First, Me, Pages, Ref, Refs, Section, Tag, useApi, useKept, usePages, when, words } from './data.tsx';

/** What each kind of point is called in the filter. */
const kinds: Record<string, string> = {
  drift: 'differs from the software', renew_evidence: 'to be proven again', evidence_overdue: 'promised evidence missing', conflict: 'scenarios in conflict',
  not_ready: 'in effect too early', beyond_rollout: 'beyond the rollout', switched_off: 'switched off', rollout_overdue: 'rollout without an end', batch_apart: 'batch apart',
  not_proven: '"not affected" unproven', leftover_code: 'leftover code', revisit_decision: 'decisions to revisit', old_contract: 'unused contracts',
  need_unanswered: 'needs without an answer', need_contradicts: 'needs that contradict', no_ticket: 'no ticket', ticket_differs: 'ticket says something else',
  ticket_outdated: 'ticket is outdated', closed_unproven: 'closed, not proven', work_without_scenario: 'work without a scenario', nobody_responsible: 'nobody responsible',
};

export function PointRows({ list, done }: { list: any[]; done: () => void }) {
  return (
    <ul className="card rows">{list.map((p, n) => (
      <li key={n}><div>
        <p>{p.about ? <strong><Ref plain to={p.about} /></strong> : <strong>{p.ticket}</strong>}</p><p>{p.text}</p>
        {p.people.length > 0 && <p className="quiet">For {p.people.slice(0, 4).map((x: any) => x.name).join(', ')}{p.people.length > 4 && ` and ${p.people.length - 4} more`}</p>}
        {p.kind === 'work_without_scenario' && <Action label="It changes nothing expected" path={`/tickets/${encodeURIComponent(p.ticket)}/no-scenario`} reason="reason" required done={done} />}
      </div><span className="tag">{kinds[p.kind] ?? words(p.kind)}</span></li>
    ))}</ul>
  );
}

export function Points() {
  const me = useContext(Me);
  const [whose, setWhose] = useKept('loom-points', 'mine');
  const [kind, setKind] = useState('');
  const [done, setDone] = useState(0);
  const query = new URLSearchParams({ ...(whose === 'mine' && { concerns: me }), ...(kind && { kind }) });
  const all = useApi(`/points?${new URLSearchParams(whose === 'mine' ? { concerns: me } : {})}`);
  const options = Object.entries(all.data?.kinds ?? {}).map(([k, n]) => [k, `${kinds[k] ?? words(k)} ${(n as number).toLocaleString()}`] as [string, string]);
  return (
    <>
      <header><h1>Pointed out</h1><p className="lead">Where what was agreed, built, and done does not fit together. Loom blocks nothing: people decide.</p></header>
      <div className="filters"><Chips label="Whose" options={[['mine', 'for me'], ['all', 'all']]} value={whose} set={(v) => { setKind(''); setWhose(v); }} />
        {options.length > 1 && <Chips label="Kind" options={[['', 'every kind'], ...options]} value={kind} set={setKind} />}</div>
      <PointList key={done} path={`/points?${query}`} none={whose === 'mine' ? 'Nothing for you.' : 'Everything fits together.'} done={() => { setDone(done + 1); all.reload(); }} />
    </>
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
  return (
    <>
      <header><h1>Needs</h1><p className="lead">What people asked for, in their own words, and what became of it.</p></header>
      <p className="buttons"><Action main label="Record a need" path="/needs" reason="words" required done={() => setAdded(added + 1)}
        fields={[{ name: 'title', label: 'In a few words' }, { name: 'why', label: 'Why it is needed' }, { name: 'about', label: 'Which process', kind: 'process', optional: true }]} /></p>
      <div className="filters"><Chips label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
        <Chips label="State" options={[['unanswered', 'waiting for an answer'], ['answered', 'answered'], ['', 'both']]} value={state} set={setState} /></div>
      <NeedRows key={added} path={`/needs?${new URLSearchParams({ ...(state && { state }), ...(whose === 'mine' && { concerns: me }) })}`} />
    </>
  );
}

const NeedRows = ({ path }: { path: string }) => (
  <Pages from={usePages(path)} none="No need here.">{(list) => <ul className="card rows">{list.map((n) => (
    <li key={n.id}><a href={`#/items/${n.id}`}><strong>{n.name}</strong><span className="quiet">{n.stakeholder.name}{n.about && `, about ${n.about.name}`}: {n.words}</span></a><Tag value={n.state} /></li>
  ))}</ul>}</Pages>
);

/** The parts of an item page that only some kinds have. */
export function ItemFacts({ i, me, done }: { i: any; me: string; done: () => void }) {
  const kind = i.kind as string;
  const responsible = ['product', 'process', 'team', 'module', 'system', 'scenario'].includes(kind);
  return (
    <>
      {i.need && <Need n={i.need} me={me} done={done} />}
      {i.decision && <Decision d={i.decision} id={i.id} done={done} />}
      {i.contract && <Contract c={i.contract} />}
      {i.products_differ?.length > 0 && <Section title="Where its products differ" count={i.products_differ.length}><First list={i.products_differ}>{(some) => <ul className="card rows">{some.map((d, n) => (
        <li key={n}><a href={`#/scenarios/${d.scenario.id}`}><strong>{d.product.name}: {d.when}</strong><span className="quiet">{d.then}</span></a></li>))}</ul>}</First></Section>}
      {i.what_is_left && <Section title="If it is replaced"><div className="card inside">
        <p>It delivers {i.what_is_left.scenarios_it_delivers} scenario{i.what_is_left.scenarios_it_delivers !== 1 && 's'}. {i.what_is_left.of_these_only_here ? `${i.what_is_left.of_these_only_here} of them only here, so they have to move or be retired first.` : 'None of them only here, so it can be switched off.'}</p>
        <First list={i.what_is_left.first}>{(some) => (some.length ? <Refs plain list={some} /> : null)}</First>
        {i.what_is_left.contracts_others_use.length > 0 && <><h3>Contracts that other systems use</h3><Refs plain list={i.what_is_left.contracts_others_use} /></>}</div></Section>}
      {i.delegations.length > 0 && <Section title="Approval is delegated"><ul className="card rows">{i.delegations.map((d: any, n: number) => (
        <li key={n}><div><p><Ref plain to={d.to} /> approves for <Ref plain to={d.from} /> about <Ref plain to={d.about} /></p></div>
          {d.from.id === me && <Action label="Take back" path={`/items/${d.about.id}/take-back`} done={done} />}</li>))}</ul></Section>}
      {(responsible || kind === 'person') && <p className="buttons">
        {responsible && i.links.some((l: any) => l.from.id === me && ['approves', 'leads'].includes(l.kind)) && <Action label="Delegate my approval" path={`/items/${i.id}/delegate`} fields={[{ name: 'to', label: 'To whom', kind: 'person' }]} done={done} />}
        {['process', 'module', 'system'].includes(kind) && <Action label="Excuse someone" path={`/items/${i.id}/takes-part`} fields={[{ name: 'person', label: 'Who', kind: 'person' }]} body={{ takes_part: false }} done={done} />}
        {kind === 'person' && i.links.length > 0 && <Action label="They leave" path={`/items/${i.id}/leave`} fields={[{ name: 'successor', label: 'Who takes over, if anyone', kind: 'person', optional: true }]} done={done} />}
      </p>}
    </>
  );
}

function Need({ n, me, done }: { n: any; me: string; done: () => void }) {
  const answer = `/needs/${n.id}/answer`;
  return (
    <Section title="What became of it"><div className="card inside">
      <p className="tags"><Tag value={n.state} />{n.about && <span>about <Ref plain to={n.about} /></span>}</p>
      <p><strong>Why:</strong> {n.why}</p><p className="quiet">{n.stakeholder.name}, recorded by {n.by} on {when(n.at)}</p>
      {n.proposals.length > 0 && <><h3>Proposals that answer it</h3><Refs plain list={n.proposals} /></>}
      {n.scenario && <><h3>Answered by</h3><Refs plain list={[n.scenario]} /></>}
      {n.declined_by.map((d: any) => <blockquote key={d.person.id}><p>{d.reason}</p><p className="quiet">Declined by {d.person.name}</p></blockquote>)}
      {n.related.map((r: any) => <p key={r.id}>{r.kind === 'similar' ? 'Similar to' : 'Contradicts'} <Ref plain to={r} /> <span className="quiet">{r.why}</span></p>)}
      {!n.owners.length && <p className="quiet">Nobody is named who could answer it.</p>}
      {(n.owners.some((o: any) => o.id === me) || !n.about) && <p className="buttons">
        {['unanswered', 'proposed'].includes(n.state) && <><Action label="A scenario answers it already" path={answer} body={{ answer: 'answered_by' }} fields={[{ name: 'scenario', label: 'Which one', kind: 'scenario' }]} done={done} />
          <Action label="Decline" path={answer} body={{ answer: 'decline' }} reason="reason" required done={done} /></>}
        {['declined', 'answered_by_scenario'].includes(n.state) && <Action label="Open it again" path={answer} body={{ answer: 'reopen' }} done={done} />}</p>}
    </div></Section>
  );
}

function Decision({ d, id, done }: { d: any; id: string; done: () => void }) {
  return (
    <Section title="The decision"><div className="card inside">
      <p className="tags"><Tag value={d.still_stands ? 'agreed' : 'given up'} /><span className="quiet">{when(d.decided_at)}, from <Ref plain to={d.proposal} /></span></p>
      <p><strong>Why:</strong> {d.why}</p>{d.rejected_alternatives && <p><strong>Rejected:</strong> {d.rejected_alternatives}</p>}{d.revisit && <p><strong>Look at it again:</strong> {d.revisit}</p>}
      {d.given_up.map((g: any) => <p key={g.by.id}><strong>Given up by {g.by.name}:</strong> {g.reason}</p>)}
      {d.scenarios.length > 0 && <><h3>Scenarios it shaped</h3><Refs plain list={d.scenarios} /></>}
      <h3>Approved by</h3><Refs plain list={d.approved_by.map((a: any) => a.person)} />
      {d.confirmed.map((c: any, n: number) => <blockquote key={n}><p>{c.note}</p><p className="quiet">Confirmed by {c.by.name}, {when(c.at)}</p></blockquote>)}
      {d.still_stands && <p className="buttons"><Action label="Confirm it" path={`/decisions/${id}/confirm`} reason="note" required fields={[{ name: 'revisit_on', label: 'Look at it again on', date: true, optional: true }]} done={done} /></p>}
    </div></Section>
  );
}

function Contract({ c }: { c: any }) {
  return (
    <>
      <Section title="Versions" count={c.versions.length}>{c.versions.map((v: any) => (
        <div key={v.version} className="card inside"><p className="tags"><strong>{v.version}</strong>{v.removed ? <span className="tag">removed</span> : v.nobody_uses_it && <span className="tag warn">nobody uses it</span>}{v.from && <span className="quiet">from <Ref plain to={v.from} /></span>}</p>
          <p>{v.promise}</p>{v.used_by.length > 0 && <><h3>Used by</h3><Refs plain list={v.used_by} /></>}</div>))}
        {!c.versions.length && <p className="quiet">No version is recorded.</p>}</Section>
      {c.scenarios_that_depend_on_it.total > 0 && <Section title="Scenarios that depend on it" count={c.scenarios_that_depend_on_it.total}><div className="card"><Refs list={c.scenarios_that_depend_on_it.first} /></div></Section>}
    </>
  );
}
