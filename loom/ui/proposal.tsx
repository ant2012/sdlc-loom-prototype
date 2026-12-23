import { useContext, useState } from 'react';
import { Action, Avatar, Chips, First, Loaded, Me, Pages, Ref, Refs, Section, Tag, useApi, useKept, usePages, useSettled } from './data.tsx';
import { Checked, Delivery, Difference, Messages, Statements, Tickets } from './scenario.tsx';

const live = (p: any) => ['draft', 'open'].includes(p.state);
const kinds: Record<string, string> = { change: 'change', existing: 'existing behavior', rollout: 'rollout' };

export function Proposals() {
  const me = useContext(Me);
  const [text, setText] = useState('');
  const [state, setState] = useState('live');
  const [whose, setWhose] = useKept('loom-proposals', 'all');
  const words = useSettled(text);
  const from = usePages(`/proposals?${new URLSearchParams({ state, ...(words && { words }), ...(whose === 'mine' && { concerns: me }) })}`);
  const row = (p: any) => (
    <li key={p.id}>
      <a href={`#/proposals/${p.id}`}><strong>{p.name}</strong><span className="quiet">{p.id}, {kinds[p.kind]}{p.kind !== 'rollout' && `, ${p.scenarios.length} scenario${p.scenarios.length !== 1 ? 's' : ''}`}, by {p.by}</span></a>
      <span className="tags">
        {live(p) && p.cannot_tell > 0 && <span className="tag warn">{p.cannot_tell} cannot tell</span>}
        {live(p) && p.in_the_way > 0 && <span className="tag bad">{p.in_the_way} in the way</span>}
        {p.state === 'open' && <span className="tag">{p.approvals_missing.length} approval{p.approvals_missing.length !== 1 && 's'} missing</span>}
        {p.state !== 'open' && <Tag value={p.state} />}
      </span>
    </li>
  );
  return (
    <>
      <header><h1>Proposals</h1><p className="lead">What should be added, changed, or retired, and where each one stands.</p></header>
      <div className="filters">
        <input type="search" id="words" aria-label="Search proposals" placeholder="Part of a name or ID" value={text} onChange={(e) => setText(e.target.value)} />
        <Chips label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
        <Chips label="State" options={[['live', 'open'], ['closed', 'decided']]} value={state} set={setState} />
      </div>
      <Pages from={from} none={state === 'live' ? 'No open proposal here.' : 'Nothing decided here.'}>{(list) => (
        <><p className="quiet total">{from.total.toLocaleString()} proposal{from.total !== 1 && 's'}</p><ul className="card rows">{list.map(row)}</ul></>
      )}</Pages>
    </>
  );
}

export function Proposal({ id }: { id: string }) {
  const me = useContext(Me);
  const from = useApi(`/proposals/${id}`);
  const done = from.reload;
  return (
    <Loaded from={from}>{(p) => {
      // What the impact section shows is not repeated among the other problems.
      const impacted = p.impact.map((i: any) => i.scenario.id);
      const problems = p.problems.filter((x: any) => !x.question && !impacted.includes(x.about));
      const waits = p.scenarios.some((s: any) => (s.action === 'retire' ? s.now : ['agreed', 'overtaken', 'switched_off'].includes(s.proposed.state)));
      const mine = p.approvals.find((a: any) => a.person.id === me);
      return (
        <>
          <header>
            <p className="path"><a href="#/proposals">Proposals</a> / {p.id}</p>
            <h1>{p.name}</h1>
            <p className="tags"><Tag value={p.state} /><span className="tag">{kinds[p.kind]}</span><span className="quiet">revision {p.revision}, by {p.by}</span></p>
            <p className="lead">{p.why}</p>
            {p.goes_beyond_the_rollout_of && <p><strong>Goes beyond the rollout of</strong> <Ref to={p.goes_beyond_the_rollout_of} /></p>}
            {p.batch && <p>Its scenarios are switched on together.</p>}
            {p.rejected_alternatives && <p><strong>Rejected:</strong> {p.rejected_alternatives}</p>}
            {p.revisit && <p><strong>Look at it again:</strong> {p.revisit}</p>}
            {p.state_reason && <p><strong>Withdrawn:</strong> {p.state_reason}</p>}
          </header>
          <div className="split">
            <div>
              {problems.length > 0 && <Section title="To sort out" count={problems.length}>
                <ul className="card rows">{problems.map((x: any, i: number) => (
                  <li key={i}><div><p><span className={`dot ${x.holds_up_the_proposal ? 'bad' : ''}`} />{x.text}</p>
                    <span className="quiet">{x.about}{x.holds_up_the_proposal ? ', holds up the proposal' : ', worth a look'}</span>
                    {x.can_be_set_aside && mine && p.state === 'open' && <p>{x.other
                      ? <Action label="Not a real overlap" path={`/proposals/${id}/no-overlap`} body={{ scenario: x.about, other: x.other }} reason="reason" required done={done} />
                      : <Action label="Not a real problem" path={`/proposals/${id}/set-aside`} body={{ scenario: x.about, point: x.point }} reason="reason" required done={done} />}</p>}</div></li>
                ))}</ul>
              </Section>}
              {(p.rollout || p.rollout_ends || p.running_rollout) && <Rollout p={p} />}
              {p.contract_changes && <Contracts p={p} me={me} done={done} />}
              {p.scenarios.length > 0 && <Section title={p.kind === 'change' ? 'What changes' : 'What it describes'} count={p.scenarios.length}>{p.scenarios.map((s: any) => (
                <details key={s.id} className="card fold" open={p.scenarios.length < 4}>
                  <summary><strong>{(s.proposed ?? s.now)?.title}</strong><span className="tag">{{ add: 'new', change: 'changed', retire: 'retired' }[s.action as string]}</span></summary>
                  <div className="inside">
                    {s.reason && <p>{s.reason}</p>}
                    {s.proposed && s.now ? <Difference now={s.now} proposed={s.proposed} /> : <><p>{(s.proposed ?? s.now)?.situation}</p><Statements list={(s.proposed ?? s.now)?.statements ?? []} /></>}
                    <Checked list={s.proposed?.checked} />
                    <p><a href={`#/scenarios/${s.id}`}>Open {s.id}</a></p>
                  </div>
                </details>
              ))}</Section>}
              {p.delivery?.length > 0 && <Delivery list={p.delivery} proposal={p.id} done={done} />}
              {p.kind === 'change' && p.scenarios.length > 0 && <Impact p={p} me={me} done={done} />}
              <Messages list={p.messages} about={p.id} done={done} />
            </div>
            <aside><Decide p={p} mine={mine} waits={waits} done={done} /></aside>
          </div>
        </>
      );
    }}</Loaded>
  );
}

const Approval = ({ a, p, done }: { a: any; p: any; done: () => void }) => (
  <li><Avatar name={a.person.name} state={a.answer} /><div><Ref plain to={a.person} />
    {a.reason && <p className="quiet">“{a.reason}”</p>}
    {p.state === 'open' && a.because.some((b: string) => b.startsWith('was asked by')) && <Action label="Stop asking" path={`/proposals/${p.id}/stop-asking`} body={{ person: a.person.id, what: 'approval' }} done={done} />}
    <details><summary>Why they are asked</summary><ul>{a.because.map((b: string) => <li key={b}>{b}</li>)}</ul></details></div></li>
);

function Decide({ p, mine, waits, done }: { p: any; mine: any; waits: boolean; done: () => void }) {
  const answer = `/proposals/${p.id}/answer`;
  const given = p.approvals.filter((a: any) => a.answer === 'approved').length;
  const stops = p.problems.filter((x: any) => x.holds_up_the_proposal).length;
  return (
    <div className="card decide">
      <h2>{p.state === 'open' ? `${given} of ${p.approvals.length} approved` : p.state === 'draft' ? 'Not submitted yet' : p.state === 'agreed' ? 'Agreed' : 'Withdrawn'}</h2>
      <progress aria-label="Approved" value={given} max={Math.max(p.approvals.length, 1)} />
      {stops > 0 && <p className="stop">{stops} thing{stops > 1 && 's'} in the way. It cannot be agreed until {stops > 1 ? 'they are' : 'it is'} sorted out.</p>}
      {p.state === 'open' && (
        <>
          <p>{mine ? { missing: 'Your approval is needed.', approved: 'You approved this revision.', objected: 'You object, which holds up the proposal.' }[mine.answer as string] : 'Your approval is not needed.'}</p>
          <p className="buttons">
            {mine && mine.answer !== 'approved' && <Action main label="Approve" path={answer} body={{ revision: p.revision, answer: 'approve' }} done={done} />}
            {mine && mine.answer !== 'objected' && <Action label="Object" path={answer} body={{ revision: p.revision, answer: 'object' }} reason="reason" required done={done} />}
            {mine?.answer === 'objected' && <Action label="Take back" path={answer} body={{ revision: p.revision, answer: 'withdraw_objection' }} done={done} />}
            <Action label="Give an opinion" path={`/proposals/${p.id}/opinions`} reason="opinion" required done={done} />
            <Action label="Ask someone" path={`/proposals/${p.id}/ask`} fields={[{ name: 'person', label: 'Who', kind: 'person' }, { name: 'what', label: 'For what', options: [['opinion', 'their opinion'], ['approval', 'their approval as well']] }]} done={done} />
            {p.approvals.some((a: any) => a.answer === 'missing') && <Action label="Remind" path={`/proposals/${p.id}/remind`} done={done} />}
          </p>
        </>
      )}
      {p.state === 'agreed' && p.kind === 'change' && waits && (
        <><p>Once people really get this behavior, record it.</p><p className="buttons">
          <Action main label="On for everyone" path={`/proposals/${p.id}/switch`} body={{ on: true }} done={done} />
          <Action label="On for some" path={`/proposals/${p.id}/switch`} body={{ on: true }} fields={[{ name: 'audience', label: 'Which audience', kind: 'audience' }]} done={done} />
          <Action label="Give up the change" path={`/proposals/${p.id}/give-up`} reason="reason" required done={done} />
        </p></>
      )}
      {p.delivery?.some((d: any) => d.on_for.everyone || d.on_for.only) && <p className="buttons">
        <Action label="Switched off" path={`/proposals/${p.id}/switch`} body={{ on: false }} fields={[{ name: 'audience', label: 'For everyone, or choose an audience', kind: 'audience', optional: true }]} done={done} /></p>}
      {p.decisions.length > 0 && <><h3>Decision</h3><Refs plain list={p.decisions} /></>}
      {p.tickets.length > 0 && <Tickets list={p.tickets} />}
      {p.asked_for_an_opinion.length > 0 && <><h3>Asked for an opinion</h3><Refs plain list={p.asked_for_an_opinion} /></>}
      {(['objected', 'missing', 'approved'] as const).map((answer) => {
        // Yourself first, then the others.
        const people = p.approvals.filter((a: any) => a.answer === answer).sort((a: any, b: any) => Number(b === mine) - Number(a === mine));
        if (!people.length) return null;
        const list = <First list={people} n={5}>{(some) => <ul className="people">{some.map((a) => <Approval key={a.person.id} a={a} p={p} done={done} />)}</ul>}</First>;
        return answer === 'approved' && people.length > 5
          ? <details key={answer}><summary>{people.length} approved</summary>{list}</details>
          : <div key={answer}><h3>{{ objected: 'Object', missing: 'Have not answered', approved: 'Approved' }[answer]}</h3>{list}</div>;
      })}
      {p.notified.length > 0 && <details><summary>{p.notified.length} more {p.notified.length > 1 ? 'are' : 'is'} notified</summary><First list={p.notified} n={20}>{(some) => <ul className="refs">{some.map((n) => <li key={n.person.id}>{n.person.name} <span className="quiet">{n.because[0]}</span></li>)}</ul>}</First></details>}
      {p.answers_needs.map((n: any) => <blockquote key={n.id}><p>{n.words}</p><p className="quiet">{n.stakeholder.name}</p></blockquote>)}
      {p.other_proposals_for_the_same_scenarios.length > 0 && <><h3>Alternatives open now</h3><Refs list={p.other_proposals_for_the_same_scenarios} /></>}
    </div>
  );
}

function Impact({ p, me, done }: { p: any; me: string; done: () => void }) {
  const clear = p.impact.filter((i: any) => i.answer === 'not_affected' && !i.holds_up_the_proposal);
  const weak = p.impact.filter((i: any) => i.answer === 'not_assessed' && !i.holds_up_the_proposal);
  const rest = p.impact.filter((i: any) => !clear.includes(i) && !weak.includes(i));
  const line = (i: any) => (
    <li key={i.scenario.id}>
      <div>
        <p><Ref plain to={i.scenario} /></p>
        {i.reason && <p>{i.effect && <strong>{i.effect === 'new_case' ? 'New case. ' : 'A statement is no longer true. '}</strong>}{i.reason}</p>}
        {i.answer === 'affected' && <p className="next">It has to join this proposal.</p>}
        {i.outdated && <p className="next">Assessed for an earlier revision. It has to be assessed again.</p>}
        {i.waiting_for?.length > 0 && <p className="next">Waiting for {i.waiting_for.map((w: any) => w.name).join(', ')} to confirm.</p>}
        {i.waiting_for?.some((w: any) => w.id === me) && p.state === 'open' && <p><Action main label="Confirm: not affected" path={`/proposals/${p.id}/not-affected`} body={{ scenario: i.scenario.id }} done={done} /></p>}
        <details><summary>{i.scenario.id}: why it is listed</summary><p className="quiet">It {i.because.join(', and ')}. {i.by && `Assessed by ${i.by}. `}{i.without_evidence && 'There is no evidence for this answer.'}</p></details>
      </div>
      <Tag value={i.answer} />
    </li>
  );
  return (
    <Section title="Impact on other scenarios" count={rest.length}>
      {rest.length ? <First list={rest} n={20}>{(some) => <ul className="card rows">{some.map(line)}</ul>}</First> : <p className="quiet">No other scenario needs attention.</p>}
      {clear.length > 0 && <details className="card fold"><summary>{clear.length} more look{clear.length === 1 && 's'} not affected</summary><First list={clear} n={20}>{(some) => <ul className="rows inside">{some.map(line)}</ul>}</First></details>}
      {weak.length > 0 && <details className="card fold"><summary>{weak.length} only share a module, and nobody has looked at them</summary><First list={weak} n={20}>{(some) => <ul className="rows inside">{some.map(line)}</ul>}</First></details>}
    </Section>
  );
}

function Rollout({ p }: { p: any }) {
  return (
    <Section title="Who gets it, and when"><div className="card inside">
      {p.rollout && <ol className="steps">{p.rollout.map((s: any, n: number) => <li key={n}>{s.audience === 'everyone' ? 'Everyone' : <Ref plain to={s.audience} />}{s.pilot && <span className="tag">pilot</span>}</li>)}</ol>}
      {p.rollout_ends && <p><strong>Ends:</strong> {p.rollout_ends}</p>}
      {p.people_in_two_audiences && <p><strong>Someone in two audiences:</strong> {p.people_in_two_audiences}</p>}
      {p.running_rollout && <p>The rollout of the earlier version {p.running_rollout === 'ends' ? 'ends when this is agreed' : 'continues until this replaces it'}.</p>}
    </div></Section>
  );
}

function Contracts({ p, me, done }: { p: any; me: string; done: () => void }) {
  return (
    <Section title="Contracts that change" count={p.contract_changes.length}>{p.contract_changes.map((c: any) => (
      <div key={c.contract.id} className="card inside">
        <p><strong><Ref plain to={c.contract} />, version {c.new_version}</strong></p><p>{c.promise}</p>{c.why && <p className="quiet">{c.why}</p>}
        <ul className="rows inside">{c.users.map((u: any) => (
          <li key={u.module.id}><div><p><Ref plain to={u.module} /></p>{u.reason && <p>{u.reason}</p>}
            {u.waiting_for && <p className="next">Waiting for {u.waiting_for.map((w: any) => w.name).join(', ') || 'a team lead, but there is none'} to confirm.</p>}
            {u.confirmed_by && <p className="quiet">Confirmed by {u.confirmed_by.name}. There is no evidence for it.</p>}
            {p.state === 'open' && !u.confirmed_by && p.approvals.some((a: any) => a.person.id === me) && <Action label="My module is not affected" path={`/proposals/${p.id}/module-not-affected`} body={{ contract: c.contract.id, module: u.module.id }} reason="reason" required done={done} />}
          </div><Tag value={u.answer} /></li>
        ))}</ul>
      </div>
    ))}</Section>
  );
}
