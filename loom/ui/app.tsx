import { useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Action, Avatar, Changed, Chips, Finder, First, Icon, Loaded, Me, pageOf, Pages, Ref, Refs, Section, useApi, useKept, usePages, useSettled, when, words } from './data.tsx';
import { ItemFacts, Needs, PointRows, Points } from './more.tsx';
import { Proposal, Proposals } from './proposal.tsx';
import { Messages, Scenario, ScenarioRows, Scenarios } from './scenario.tsx';
import './style.css';

const waiting = (a: any) => a.to_approve.length + a.to_confirm.length + a.objections.length + a.questions.length + a.asked_for_an_opinion.length + a.pointed_out.total;

function Attention() {
  const me = useContext(Me);
  const from = useApi(`/attention/${me}`);
  return (
    <Loaded from={from}>{(a) => (
      <>
        <header><h1>{waiting(a) ? 'My attention' : 'You are up to date'}</h1>
          <p className="lead">{waiting(a) ? `${waiting(a)} thing${waiting(a) > 1 ? 's' : ''} waiting for ${a.for.name}.` : `Nothing is waiting for ${a.for.name}. Choose another person at the bottom of the menu to see theirs.`}</p></header>
        {a.to_approve.length > 0 && <Section title="Approve" count={a.to_approve.length}><First list={a.to_approve}>{(some) => <ul className="card rows">{some.map((p) => (
          <li key={p.id}><a href={`#/proposals/${p.id}`}><strong>{p.name}</strong><span className="quiet">{p.id}, by {p.by}</span></a>
            {p.in_the_way > 0 ? <span className="tag bad">{p.in_the_way} in the way</span> : <span className="tag good">ready</span>}</li>))}</ul>}</First></Section>}
        {a.to_confirm.length > 0 && <Section title="Confirm that these are not affected" count={a.to_confirm.length}><First list={a.to_confirm}>{(some) => <ul className="card rows">{some.map((c) => (
          <li key={c.proposal.id + (c.scenario ?? c.module).id}><a href={`#/proposals/${c.proposal.id}`}><strong>{(c.scenario ?? c.module).name}</strong><span className="quiet">by “{c.proposal.name}”: {c.reason}</span></a></li>))}</ul>}</First></Section>}
        {a.objections.length > 0 && <Section title="Objections to your proposals"><First list={a.objections}>{(some) => <ul className="card rows">{some.map((o) => (
          <li key={o.proposal.id + o.by.id}><a href={`#/proposals/${o.proposal.id}`}><strong>{o.proposal.name}</strong><span className="quiet">{o.by.name}: {o.reason}</span></a></li>))}</ul>}</First></Section>}
        {a.questions.length > 0 && <Section title="Answer" count={a.questions.length}><First list={a.questions}>{(some) => <ul className="card rows">{some.map((q) => (
          <li key={q.id}><a href={`#/${pageOf(q.about.id)}/${q.about.id}`}><strong>{q.question}</strong><span className="quiet">{q.about.id} {q.about.name}</span></a></li>))}</ul>}</First></Section>}
        {a.asked_for_an_opinion.length > 0 && <Section title="Say what you think" count={a.asked_for_an_opinion.length}><First list={a.asked_for_an_opinion}>{(some) => <ul className="card rows">{some.map((p) => (
          <li key={p.id}><a href={`#/proposals/${p.id}`}><strong>{p.name}</strong><span className="quiet">{p.id}, by {p.by}</span></a></li>))}</ul>}</First></Section>}
        {a.pointed_out.total > 0 && <Section title="Loom points out" count={a.pointed_out.total}><PointRows list={a.pointed_out.found.slice(0, 8)} done={from.reload} />
          {a.pointed_out.total > 8 && <p><a href="#/points">See all {a.pointed_out.total}</a></p>}</Section>}
        {a.notifications.length > 0 && <Section title="News" count={a.notifications.length}>
          <First list={a.notifications} n={5}>{(some) => <ul className="card rows">{some.map((n) => <li key={n.id}><a href={`#/${pageOf(n.about.id)}/${n.about.id}`}><strong>{n.about.name}</strong><span className="quiet">{n.text}</span></a><span className="quiet">{when(n.at)}</span></li>)}</ul>}</First>
          <Action label="I have seen these" path={`/notifications/${a.notifications[0].id}/seen`} done={from.reload} /></Section>}
        {a.teams_without_lead.length > 0 && <Section title="Your team has no lead"><div className="card"><Refs list={a.teams_without_lead} /></div></Section>}
        {a.for_information.length > 0 && <Section title="For your information"><div className="card"><First list={a.for_information}>{(some) => <Refs list={some} />}</First></div></Section>}
      </>
    )}</Loaded>
  );
}

/** What waits for each of the person's teams. Its lead has to answer, but everyone can see it. */
function Teams() {
  const me = useContext(Me);
  return (
    <>
      <header><h1>My teams</h1><p className="lead">What waits for the leads of your teams, and what the teams are responsible for.</p></header>
      <Loaded from={useApi(`/items/${me}`)}>{(person) => {
        const teams = [...new Map(person.links.filter((l: any) => ['member_of', 'leads'].includes(l.kind)).map((l: any) => [l.to.id, l.to])).values()] as any[];
        return teams.length ? teams.map((t) => <Team key={t.id} team={t} />) : <p className="quiet">{person.name} is in no team.</p>;
      }}</Loaded>
    </>
  );
}

function Team({ team }: { team: any }) {
  return (
    <Section title={team.name}>
      <Loaded from={useApi(`/attention/${team.id}`)}>{(a) => (
        <ul className="card rows">
          {waiting(a) === 0 && <li>Nothing is waiting.</li>}
          {a.to_approve.slice(0, 5).map((p: any) => <li key={p.id}><a href={`#/proposals/${p.id}`}><strong>{p.name}</strong><span className="quiet">{p.id}, waits for approval</span></a></li>)}
          {([['to_confirm', 'to confirm as not affected'], ['questions', 'to answer'], ['objections', 'to settle with someone who objects'], ['asked_for_an_opinion', 'where an opinion is wanted']] as const)
            .filter(([key]) => a[key].length).map(([key, label]) => <li key={key}><span><strong>{a[key].length}</strong> {label}</span></li>)}
          {a.pointed_out.total > 0 && <li><span><strong>{a.pointed_out.total}</strong> pointed out by Loom</span></li>}
          {a.to_approve.length > 5 && <li>{a.to_approve.length - 5} more wait for approval</li>}
          <li><a href={`#/items/${team.id}`}>The team, its modules, and scenarios</a></li>
        </ul>
      )}</Loaded>
    </Section>
  );
}

const views: [string, string][] = [['business', 'Business'], ['systems', 'Systems'], ['people', 'Teams and people'], ['gaps', 'Nobody responsible']];

function Company() {
  const [view, setView] = useKept('loom-company', 'business');
  const [text, setText] = useState('');
  const words = useSettled(text);
  return (
    <>
      <header><h1>Company</h1><p className="lead">Who does what, and how much of it is described.</p></header>
      <div className="filters">
        <input type="search" id="words" aria-label="Search the company" placeholder="Find a team, person, process, system…" value={text} onChange={(e) => setText(e.target.value)} />
        <Chips label="View" options={views} value={words ? '' : view} set={(v) => { setText(''); setView(v); }} />
      </div>
      {words ? <Found words={words} /> : view === 'gaps' ? <Gaps /> : <div className="card tree"><Branches key={view} path={`/tree?view=${view}`} /></div>}
    </>
  );
}

function Found({ words }: { words: string }) {
  return (
    <Pages from={usePages(`/items?${new URLSearchParams({ words })}`)} none="Nothing has this name.">{(list) => (
      <ul className="card rows">{list.map((i) => <li key={i.id}><a href={`#/${pageOf(i.id)}/${i.id}`}><strong>{i.name}</strong><span className="quiet">{i.kind} {i.id}</span></a><Covered c={i.coverage} /></li>)}</ul>
    )}</Pages>
  );
}

function Gaps() {
  return (
    <Pages from={usePages('/gaps')} none="Someone is responsible for everything.">{(list) => (
      <ul className="card rows">{list.map((g) => <li key={g.item.id}><a href={`#/items/${g.item.id}`}><strong>{g.item.name}</strong><span className="quiet">{g.missing}</span></a></li>)}</ul>
    )}</Pages>
  );
}

const Covered = ({ c }: { c?: any }) => c && (
  <span className="tags">
    {c.looks_wrong > 0 && <span className="tag bad">{c.looks_wrong} look{c.looks_wrong === 1 && 's'} wrong</span>}
    {c.not_covered > 0 && <span className="tag warn">{c.not_covered} known gap{c.not_covered > 1 && 's'}</span>}
    {c.waiting_for_approval > 0 && <span className="tag">{c.waiting_for_approval} proposed</span>}
    <span className="quiet">{c.approved ? `${c.approved.toLocaleString()} scenario${c.approved > 1 ? 's' : ''}` : 'no scenarios'}</span>
  </span>
);

const Branches = ({ path }: { path: string }) => (
  <Pages from={usePages(path)} none="Nothing here yet.">{(list) => <ul>{list.map((b) => <Branch key={b.id} b={b} />)}</ul>}</Pages>
);

function Branch({ b }: { b: any }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <div className="branch">
        {b.can_open ? <button aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${b.name}`} onClick={() => setOpen(!open)}><Icon name="open" /></button> : <span className="leaf" />}
        <a href={`#/${pageOf(b.id)}/${b.id}`}>{b.name}</a>
        {b.kind !== 'scenario' && <span className="quiet">{b.kind}</span>}
        {b.note && <span className="tag">{words(b.note)}</span>}
        {b.missing?.map((m: string) => <span key={m} className="tag bad">{m}</span>)}
        <Covered c={b.coverage} />
      </div>
      {open && <Branches path={`/tree?under=${b.id}`} />}
    </li>
  );
}

const filters: Record<string, string> = { BP: 'process', MO: 'module', PD: 'product', TE: 'team', PE: 'concerns' };
/** How a link reads from either end. */
const reads: Record<string, [from: string, to: string]> = {
  parent_of: ['Contains', 'Part of'], member_of: ['Member of', 'Members'], leads: ['Leads', 'Led by'], approves: ['Approves', 'Approved by'],
  delivers: ['Delivers', 'Delivered by'], has_stake: ['Has a stake in', 'Stakeholders'], serves: ['Serves', 'Served by'],
  built_on: ['Built on', 'Basis of'], sold_with: ['Sold with', 'Sold with'], consists_of: ['Consists of', 'Part of'],
  depends_on: ['Depends on', 'Needed by'], exposes: ['Offers', 'Offered by'], uses: ['Uses', 'Used by'], excused_from: ['Does not take part in', 'Do not take part'],
};

function Item({ id }: { id: string }) {
  const me = useContext(Me);
  const from = useApi(`/items/${id}`);
  const filter = filters[id.split('-')[0]];
  return (
    <Loaded from={from}>{(i) => {
      const groups = Map.groupBy(i.links as any[], (l) => (reads[l.kind] ? reads[l.kind][l.from.id === i.id ? 0 : 1] : l.from.id === i.id ? l.kind : `${l.kind} (from)`));
      const parent = i.links.find((l: any) => ['parent_of', 'consists_of'].includes(l.kind) && l.to.id === i.id)?.from;
      return (
        <>
          <header><p className="path"><a href="#/company">Company</a> / {parent && <><Ref plain to={parent} /> / </>}{i.id}</p><h1>{i.name}</h1>
            <p className="tags"><span className="tag">{i.team_type ? `${words(i.team_type)} ` : ''}{i.kind}</span>{i.fictional && <span className="tag">invented for the prototype</span>}</p>
            <p className="lead">{i.need?.words ?? i.description}</p></header>
          <div className="split">
            <div>
              <ItemFacts i={i} me={me} done={from.reload} />
              {filter && <Section title={id.startsWith('PE') ? 'Scenarios that concern them' : 'Scenarios'}><ScenarioRows filter={{ [filter]: id }} none="None yet." /></Section>}
              {i.not_covered.length > 0 && <Section title="Known, but not described" count={i.not_covered.length}><ul className="card refs">{i.not_covered.map((n: string) => <li key={n}>{n}</li>)}</ul></Section>}
              <Messages list={i.messages} about={i.id} done={from.reload} />
            </div>
            <aside>{groups.size > 0 && <div className="card facts">{[...groups].map(([label, links]) => (
              <div key={label}><h3>{label}{links.length > 8 && ` (${links.length})`}</h3><First list={links}>{(some) => <Refs plain list={some.map((l) => (l.from.id === i.id ? l.to : l.from))} />}</First></div>
            ))}</div>}</aside>
          </div>
        </>
      );
    }}</Loaded>
  );
}

const useHash = () => {
  const [hash, set] = useState(location.hash);
  useEffect(() => {
    const change = () => { set(location.hash); scrollTo(0, 0); };
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return hash.replace(/^#\/?/, '').split('/');
};

function App() {
  const [page = '', id] = useHash();
  const [me, setMe] = useKept('loom-me', 'PE-1');
  const [choosing, setChoosing] = useState(false);
  const mine = useApi(`/attention/${me}`);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setSearching(true); } };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, []);
  // The count follows navigation and every action.
  useEffect(() => { mine.reload(); }, [page, id]);
  const nav = [['', 'My attention'], ['teams', 'My teams'], ['proposals', 'Proposals'], ['scenarios', 'Scenarios'], ['needs', 'Needs'], ['points', 'Pointed out'], ['company', 'Company']];
  const name = mine.data?.for.name ?? me;
  return (
    <Me value={me}><Changed value={mine.reload}>
      <nav>
        <a className="brand" href="#/"><Icon name="loom" />Loom</a>
        <button className="go" onClick={() => setSearching(true)}><Icon name="search" /><span>Go to…</span><kbd>⌘K</kbd></button>
        <div className="pages">{nav.map(([to, label]) => (
          <a key={to} href={`#/${to}`} aria-current={page === to || (to === 'company' && page === 'items') ? 'page' : undefined}>
            <Icon name={to || 'inbox'} /><span>{label}</span>{!to && mine.data && waiting(mine.data) > 0 && <span className="badge">{waiting(mine.data)}</span>}
          </a>))}</div>
        <button className="me" onClick={() => setChoosing(true)} aria-label={`You are ${name}. Choose another person`}><Avatar name={name} /><span><span className="quiet">You are</span><strong>{name}</strong></span></button>
      </nav>
      <main key={`${page}/${id}/${me}`}>
        {page === 'scenarios' ? (id && id !== 'looks-wrong' ? <Scenario id={id} /> : <Scenarios />)
          : page === 'proposals' ? (id ? <Proposal id={id} /> : <Proposals />)
            : page === 'items' && id ? <Item id={id} />
              : page === 'company' ? <Company /> : page === 'teams' ? <Teams /> : page === 'needs' ? <Needs /> : page === 'points' ? <Points /> : <Attention />}
      </main>
      {searching && <Finder label="Go to a scenario, proposal, team, module…" pick={(i) => { location.hash = `#/${pageOf(i.id)}/${i.id}`; }} close={() => setSearching(false)} />}
      {choosing && <Finder kind="person" label="Who are you?" pick={(p) => setMe(p.id)} close={() => setChoosing(false)} />}
    </Changed></Me>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
