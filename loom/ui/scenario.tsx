import { useContext, useState } from 'react';
import { Action, Chips, Finder, Link, Loaded, Me, Pages, Ref, Refs, Section, Tag, useApi, useKept, usePages, useSettled, when, words } from './data.tsx';

const states: [string, string][] = ['', 'in_effect', 'agreed', 'proposed', 'retired'].map((s) => [s, s ? words(s) : 'any state']);

export function ScenarioRows({ filter, none }: { filter: Record<string, string>; none: string }) {
  const from = usePages(`/scenarios?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v))}`);
  return (
    <Pages from={from} none={none}>{(rows) => (
      <>
        <p className="quiet total">{from.total.toLocaleString()} scenario{from.total !== 1 && 's'}</p>
        <ul className="card rows">{rows.map((s: any) => (
          <li key={s.id}>
            <a href={`#/scenarios/${s.id}`}><strong>{s.title}</strong><span className="quiet">{s.id}, {s.modules.map((m: any) => m.name.split(' / ').at(-1)).join(', ')}</span>
              {filter.looks_wrong && s.looks_wrong.map((w: any, n: number) => <span key={n} className="why">{w.why}</span>)}</a>
            <span className="tags">
              {s.looks_wrong && <span className="tag bad">{s.looks_wrong.length > 1 ? `${s.looks_wrong.length} look` : 'looks'} wrong</span>}
              {s.open_questions > 0 && <span className="tag warn">{s.open_questions} open question{s.open_questions > 1 && 's'}</span>}
              <Tag value={s.evidence_level} evidence /><Tag value={s.state} />
            </span>
          </li>
        ))}</ul>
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
  const [choosing, setChoosing] = useState(false);
  return (
    <>
      <header><h1>Scenarios</h1><p className="lead">What should happen, in words that every role understands.</p></header>
      <div className="filters">
        <input type="search" id="words" aria-label="Search scenarios" placeholder="Describe a situation, for example: guest gets store credit" value={text} onChange={(e) => setText(e.target.value)} />
        <Chips label="Whose" options={[['all', 'all'], ['mine', 'concern me']]} value={whose} set={setWhose} />
        <Chips label="What it does" options={[['', 'right or wrong'], ['yes', 'looks wrong']]} value={wrong} set={setWrong} />
        <Chips label="State" options={states} value={state} set={setState} />
        {process ? <button onClick={() => setProcess(undefined)} aria-label={`Any process instead of ${process.name}`}>{process.name} ✕</button>
          : <button onClick={() => setChoosing(true)}>Choose a process…</button>}
      </div>
      <ScenarioRows filter={{ words: useSettled(text), process: process?.id ?? '', state, looks_wrong: wrong, concerns: whose === 'mine' ? me : '' }}
        none={whose === 'mine' ? 'No scenario like this concerns you.' : 'No scenario matches.'} />
      {choosing && <Finder kind="process" label="Choose a process" pick={setProcess} close={() => setChoosing(false)} />}
    </>
  );
}

/** Proofs are left out: how something is proven does not change what happens. */
const same = (a: any, b: any) => (a.when ?? '') === (b.when ?? '') && a.then === b.then && a.only_for?.id === b.only_for?.id && !!a.manual === !!b.manual;

function Statement({ s, mark = '', done }: { s: any; mark?: '' | 'new' | 'gone'; done?: () => void }) {
  return (
    <li className={mark}>
      <p className={s.when ? 'when' : 'when normal'}>{mark && <span className="sign">{mark === 'new' ? 'After' : 'Before'}</span>}{s.when ?? 'Normally'}</p>
      <div>
        <p>{s.then}</p>
        {s.looks_wrong?.map((w: any) => (
          <div key={w.mark} className="wrong"><p><strong>Looks wrong.</strong> {w.why}</p><p className="quiet">{w.by}</p>
            {done && <Action label="It is meant to be like this" path={`/marks/${w.mark}/close`} reason="note" required done={done} />}</div>
        ))}
        {s.only_for && <p className="quiet">Only for {s.only_for.name}</p>}
        {s.manual && <p className="quiet">Manual step{s.recheck && `, checked again: ${s.recheck}`}</p>}
        {s.evidence_expected_by && <p className="quiet">Evidence comes by {when(s.evidence_expected_by)}</p>}
        {mark !== 'gone' && s.proof && <p className="quiet">To prove it: {s.proof}</p>}
        {mark !== 'new' && <Evidence list={s.evidence ?? []} />}
      </div>
    </li>
  );
}

export const Statements = ({ list, done }: { list: any[]; done?: () => void }) => <ol className="statements">{list.map((s) => <Statement key={s.key} s={s} done={done} />)}</ol>;

/** Only what is different, before and after. The rest is folded away. */
export function Difference({ now, proposed }: { now: any; proposed: any }) {
  const kept = proposed.statements.filter((s: any) => now.statements.some((n: any) => same(n, s)));
  const gone = now.statements.filter((n: any) => !proposed.statements.some((s: any) => same(n, s)));
  const added = proposed.statements.filter((s: any) => !kept.includes(s));
  const texts = [['Title', now.title, proposed.title], ['Situation', now.situation, proposed.situation]].filter(([, a, b]) => a !== b);
  const names = (list: any[]) => list.map((i) => i.name);
  const links = [['Processes', 'processes'], ['Modules', 'modules'], ['Teams', 'teams'], ['Refers to', 'refers_to']].flatMap(([label, key]) => {
    const [a, b] = [names(now[key]), names(proposed[key])];
    const more = b.filter((x) => !a.includes(x));
    const less = a.filter((x) => !b.includes(x));
    return more.length || less.length ? [<p key={key}><strong>{label}:</strong> {[...more.map((x) => `added ${x}`), ...less.map((x) => `removed ${x}`)].join(', ')}</p>] : [];
  });
  return (
    <>
      {texts.map(([label, a, b]) => <div key={label}><h3>{label}</h3><ol className="statements"><li className="gone"><p>{a}</p></li><li className="new"><p>{b}</p></li></ol></div>)}
      {links}
      <ol className="statements">
        {gone.map((s: any) => <Statement key={`gone ${s.key}`} s={s} mark="gone" />)}
        {added.map((s: any) => <Statement key={s.key} s={s} mark="new" />)}
      </ol>
      {!texts.length && !links.length && !gone.length && !added.length && <p className="quiet">Nothing that happens is different.</p>}
      {kept.length > 0 && <details><summary>{kept.length} stay{kept.length === 1 && 's'} the same</summary><Statements list={kept} /></details>}
    </>
  );
}

function Evidence({ list }: { list: any[] }) {
  if (!list.length) return <p className="quiet">No evidence</p>;
  return (
    <details>
      <summary>Evidence ({list.length}){list.some((e) => e.result === 'differs') && ', some against it'}</summary>
      <ul className="evidence">{list.map((e, i) => (
        <li key={i}><Tag value={e.result} /> <span>{e.kind}, {e.seen_on}: <Link to={e.reference} />{e.observed && <span className="quiet"> {e.observed}</span>}</span></li>
      ))}</ul>
    </details>
  );
}

const looked: [string, string][] = [['refused', 'Refused'], ['failed', 'Failed'], ['repeated', 'Repeated'], ['late', 'Late or out of order'], ['partly', 'Partly'], ['who', 'Who'], ['settings', 'Settings'], ['afterwards', 'Afterwards']];

/** What the author looked for. It shows an approver where a case may be missing. */
export function Checked({ list }: { list?: Record<string, string> }) {
  if (!list) return null;
  return <details><summary>What the author looked for</summary><ul className="evidence">{looked.map(([k, label]) => list[k] && <li key={k}><strong>{label}:</strong> <span>{list[k]}</span></li>)}</ul></details>;
}

export function Scenario({ id }: { id: string }) {
  const from = useApi(`/scenarios/${id}`);
  return (
    <Loaded from={from}>{(s) => (
      <>
        <header>
          <p className="path"><a href="#/scenarios">Scenarios</a> / {s.processes[0] && <><Ref plain to={s.processes[0]} /> / </>}{s.id}</p>
          <h1>{s.title}</h1>
          <p className="tags"><Tag value={s.state} /><Tag value={s.evidence_level} evidence />{s.version && <span className="quiet">version {s.version}</span>}</p>
          <p className="lead">{s.situation}</p>
        </header>
        {s.open_proposals.length > 0 && <div className="card notice">{s.open_proposals.map((p: any) => <p key={p.id}><span className="dot warn" />A proposal would {p.action} this: <Ref plain to={p} /></p>)}</div>}
        {s.conflicts.map((c: any) => {
          const other = c.between.find((b: any) => b.id !== s.id);
          return <div key={c.id} className="card wrong"><p><strong>In conflict with</strong> <Ref to={other} /></p><p>{c.why}</p>
            <p className="quiet">Change one of them, or both, with a proposal.</p><Action label="They are not in conflict" path={`/conflicts/${c.id}/close`} reason="note" required done={from.reload} /></div>;
        })}
        {s.not_affected_without_evidence.length > 0 && <div className="card notice">{s.not_affected_without_evidence.map((n: any) => <p key={n.change.id}><span className="dot warn" />Said not to be affected by <Ref plain to={n.change} />. No evidence shows it yet.</p>)}</div>}
        <div className="split">
          <div>
            <Section title="What should happen" count={s.statements.length}><div className="card inside"><Statements list={s.statements} done={from.reload} /><Checked list={s.checked} /></div></Section>
            {s.delivery.length > 0 && <Delivery list={s.delivery} done={from.reload} />}
            <Messages list={s.messages} about={s.id} done={from.reload} />
            {s.history.length > 0 && (
              <Section title="Other versions">{s.history.map((v: any) => (
                <details key={v.version} className="card fold"><summary><strong>Version {v.version}</strong><Tag value={v.state} /></summary><div className="inside"><p>{v.situation}</p><Statements list={v.statements} /></div></details>
              ))}</Section>
            )}
          </div>
          <aside><div className="card facts">
            <h3>Expected by</h3><Refs plain list={s.processes} />
            <h3>Delivered by</h3><Refs plain list={[...s.modules, ...s.teams]} />
            {s.refers_to.length > 0 && <><h3>Refers to</h3><Refs plain list={s.refers_to} /></>}
            {s.referred_to_by.length > 0 && <><h3>Referred to by</h3><Refs plain list={s.referred_to_by} /></>}
            {s.tickets.length > 0 && <Tickets list={s.tickets} />}
            {s.decisions.length > 0 && <h3>Decisions</h3>}
            {s.decisions.map((d: any) => (
              <div key={d.id}><p><a href={`#/items/${d.id}`}>Version {d.number}, {when(d.at)}</a></p><p className="quiet">{d.why}</p>
                {d.alternatives && <p className="quiet">Rejected: {d.alternatives}</p>}</div>
            ))}
          </div></aside>
        </div>
      </>
    )}</Loaded>
  );
}

export function Messages({ list, about, done }: { list: any[]; about: string; done: () => void }) {
  const [closed, setClosed] = useState(false);
  const questions = list.filter((m) => m.kind === 'question');
  const open = questions.filter((q) => q.state === 'open');
  const shown = closed ? questions : open;
  const opinions = list.filter((m) => m.kind === 'opinion');
  return (
    <>
      <Section title="Open questions" count={open.length}>
        {shown.map((q) => (
          <div key={q.id} className="card inside">
            <p>{q.text}</p>
            <p className="quiet">{q.by}{q.asked_to && `, to ${q.asked_to.name}`}{q.state !== 'open' && `. Closed: ${words(q.state)}. ${q.note ?? ''}`}</p>
            {list.filter((m) => m.reply_to === q.id).map((a) => <blockquote key={a.id}><p>{a.text}</p><p className="quiet">{a.by}</p></blockquote>)}
            {q.state === 'open' && (
              <p className="buttons">
                <Action label="Answer" path={`/questions/${q.id}/answers`} reason="answer" required done={done} />
                <Action label="Close as answered" path={`/questions/${q.id}/close`} body={{ how: 'answered' }} reason="note" done={done} />
                <Action label="It does not matter" path={`/questions/${q.id}/close`} body={{ how: 'does_not_matter' }} reason="note" done={done} />
              </p>
            )}
          </div>
        ))}
        <p className="buttons">
          <Action label="Ask a question" path={`/items/${about}/questions`} reason="question" required done={done} />
          {questions.length > open.length && <button onClick={() => setClosed(!closed)}>{closed ? 'Hide' : 'Show'} {questions.length - open.length} closed</button>}
        </p>
      </Section>
      {opinions.length > 0 && <Section title="Opinions">{opinions.map((o) => <blockquote key={o.id}><p>{o.text}</p><p className="quiet">{o.by}</p></blockquote>)}</Section>}
    </>
  );
}

export const Tickets = ({ list }: { list: any[] }) => (
  <><h3>Tickets</h3><ul className="refs">{list.map((t) => <li key={t.id}>{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.id}</a> : t.id} {t.title} <span className="quiet">{t.state}</span></li>)}</ul></>
);

/** How far a version is: built, proven, released, adopted, and for whom it is switched on. */
export function Delivery({ list, proposal, done }: { list: any[]; proposal?: string; done: () => void }) {
  const yes = (is: boolean, word: string) => <span className={`tag ${is ? 'good' : ''}`}>{is ? word : `not ${word}`}</span>;
  return (
    <Section title="Delivery">{list.map((d) => (
      <div key={`${d.scenario.id} ${d.version}`} className="card inside">
        <p className="tags"><strong>{proposal ? <Ref plain to={d.scenario} /> : `Version ${d.version}`}</strong><Tag value={d.state} />{d.ready && <Tag value="ready" />}</p>
        <p>{d.on_for.everyone ? `Everyone gets it${d.on_for.except ? `, except ${d.on_for.except.map((a: any) => a.name).join(', ')}` : ''}.`
          : d.on_for.only ? `Only ${d.on_for.only.map((a: any) => a.name).join(', ')} get${d.on_for.only.length === 1 ? 's' : ''} it.` : 'Nobody gets it yet.'}</p>
        <ul>{d.modules.map((m: any) => <li key={m.module.id} className="tags line"><Ref plain to={m.module} />{m.implemented_in ? <span className="tag">in {m.implemented_in}</span> : <span className="tag">planned</span>}{yes(m.verified, 'verified')}{yes(m.released, 'released')}</li>)}
          {d.teams.map((t: any) => <li key={t.team.id} className="tags line"><Ref plain to={t.team} />{yes(t.adopted, 'adopted')}
            {!t.adopted && proposal && <Action label="We are ready to work this way" path={`/proposals/${proposal}/adopt`} body={{ team: t.team.id }} done={done} />}</li>)}</ul>
        {d.evidence_expected_later && <p className="quiet">Evidence comes later: {d.evidence_expected_later.map((e: any) => `${e.statement} by ${when(e.by)}`).join(', ')}</p>}
      </div>
    ))}</Section>
  );
}
