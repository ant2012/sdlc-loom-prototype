// The numbers of the company, and the lists behind them.
import { Bot, CircleQuestionMark, Flag, SearchX, Ticket, TriangleAlert, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Bars, Known, Processes } from '@/charts';
import { Glyph, kindIcons, pointIcon, stateIcons } from '@/icons';
import { aboutQuestion, linkTo, many, plural, toQuestion, useApi, usePages, when, words } from '@/lib/api';
import { companyStep, Fold, Kind, Loaded, Page, Pages, Quiet, Ref, Refs, Row, Rows, State } from '@/parts';
import { kinds } from './more';

/** One number, what it is part of, and the list behind it. Without `n`, it is still loading. */
const Stat = ({ n, icon, label, note, to, tag }: { n?: number; icon?: LucideIcon; label: string; note?: string; to: string; tag?: React.ReactNode }) => (
  <a href={to} className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
    <Card size="sm" className="h-full gap-1 transition-colors group-hover:bg-muted/60">
      <CardHeader><CardDescription className="flex items-center gap-1.5"><Glyph is={icon} />{label}</CardDescription><CardTitle className="text-3xl! font-semibold tracking-tight tabular-nums">{n === undefined ? <Skeleton className="my-1 h-7 w-14" /> : n.toLocaleString()}</CardTitle>{tag && <CardAction>{tag}</CardAction>}</CardHeader>
      <CardContent className="min-h-5 text-[13px] text-muted-foreground">{note}</CardContent>
    </Card>
  </a>
);

const Panel = ({ title, lead, to, all, children, className }: { title: string; lead: string; to?: string; all?: string; children: React.ReactNode; className?: string }) => (
  <Card className={cn('min-w-0', className)}><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{lead}</CardDescription>{to && <CardAction><a href={to} className="text-[13px] text-link underline-offset-4 hover:underline">{all}</a></CardAction>}</CardHeader>
    <CardContent>{children}</CardContent></Card>
);

const most = (counts: Record<string, number> = {}) => Object.entries(counts).toSorted((a, b) => b[1] - a[1]);

export function Overview() {
  // Each comes on its own, so the slowest does not hold up the others.
  const needs = useApi('/needs').data;
  const points = useApi('/points').data;
  const decisions = useApi('/decisions').data;
  return (
    <Loaded from={useApi('/summary')}>{(s) => (
      <div className="grid grid-cols-1 gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat n={s.scenarios} icon={kindIcons.scenario} label="Scenarios" to="#/scenarios" note={s.waiting_for_approval ? `${s.waiting_for_approval.toLocaleString()} not approved yet` : many(s.statements, 'statement')} />
          <Stat n={s.looks_wrong} icon={TriangleAlert} label="Look wrong" to="#/scenarios/looks-wrong" note={`of ${many(s.statements, 'statement')}`} tag={s.looks_wrong > 0 && <Badge variant="bad">{Math.max(1, Math.round((s.looks_wrong / s.statements) * 100))}%</Badge>} />
          <Stat n={s.proposals.open ?? 0} icon={kindIcons.proposal} label="Open proposals" to="#/proposals" note={`${(s.proposals.agreed ?? 0).toLocaleString()} agreed`} />
          <Stat n={s.decisions} icon={kindIcons.decision} label="Decisions" to="#/company/decisions" note={decisions?.found[0] && `the latest on ${when(decisions.found[0].decided_at)}`} />
          <Stat n={needs && (needs.states.unanswered ?? 0)} icon={kindIcons.need} label="Needs without an answer" to="#/needs" note={needs && `of ${many(needs.total, 'need')}`} />
          <Stat n={points?.total} icon={Flag} label="Pointed out" to="#/points" note={points && many(Object.keys(points.kinds).length, 'kind')} />
          <Stat n={s.open_questions} icon={CircleQuestionMark} label="Open questions" to="#/company/questions" note={`${many(s.conversations.all, 'conversation')} about open proposals`} />
          <Stat n={s.not_covered} icon={SearchX} label="Known gaps" to="#/company/known-gaps" note="found, but not described" />
        </div>
        {s.statements > 0 && <Panel title={`How the ${s.statements.toLocaleString()} statements are known`} lead="“Seen running” means at least once, on the real system. Reading the source shows what it says, not what happens."><Known s={s} /></Panel>}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {needs?.total > 0 && <Panel title="What became of the needs" lead="What people asked for" to="#/needs" all="All needs"><Bars list={most(needs.states).map(([k, n]) => ({ key: k, icon: stateIcons[k], label: words(k), n }))} /></Panel>}
          {points?.total > 0 && <Panel title="What Loom points out" lead="Where things do not fit together" to="#/points" all="See all"><Bars n={5} list={most(points.kinds).map(([k, n]) => ({ key: k, icon: pointIcon(k), label: kinds[k] ?? words(k), n, to: `#/points/${k}` }))} /></Panel>}
          {decisions?.total > 0 && <Panel title="Latest decisions" lead="What was agreed, and when" to="#/company/decisions" all={`All ${decisions.total.toLocaleString()}`}>
            <div className="-mx-4 -my-2"><Rows flat>{decisions.found.slice(0, 5).map((d: any) => <Row key={d.id} to={linkTo(d.id)} title={d.name} note={`${when(d.decided_at)}, ${many(d.scenarios, 'scenario')}`} tags={!d.still_stands && <State value="given up" />} />)}</Rows></div></Panel>}
          <Panel title="What the company consists of" lead="As far as Loom knows it"><Table><TableBody>
            {([...Object.entries<number>(s.company).filter(([, n]) => n > 0).map(([k, n]) => [plural(k), n, kindIcons[k], `#/company/all/${k}`]), ...(s.agents ? [['agents', s.agents, Bot, '#/company/agents']] : []), ...Object.entries<number>(s.tickets).map(([k, n]) => [`${k} tickets`, n, Ticket, '#/company/tickets'])] as [string, number, LucideIcon | undefined, string][])
              .map(([label, n, icon, to]) => <TableRow key={label} className="relative"><TableCell><a href={to} className="flex items-center gap-2 after:absolute after:inset-0"><Glyph is={icon} /><span className="first-letter:uppercase">{label}</span></a></TableCell><TableCell className="text-right font-mono text-xs tabular-nums">{n.toLocaleString()}</TableCell></TableRow>)}
          </TableBody></Table></Panel>
        </div>
        {s.statements > 0 && <>
          {s.processes.found.length > 0 && <Processes list={s.processes.found} total={s.processes.total} />}
          <Fold title="The same numbers as a table"><Table>
            <TableHeader><TableRow><TableHead>Process</TableHead>{['Scenarios', 'Statements', 'Look wrong'].map((h) => <TableHead key={h} className="text-right">{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{s.processes.found.map((p: any) => <TableRow key={p.id}><TableCell><Ref plain to={p} /></TableCell>{[p.scenarios, p.statements, p.looks_wrong].map((n, i) => <TableCell key={i} className="text-right tabular-nums">{n}</TableCell>)}</TableRow>)}</TableBody>
          </Table></Fold>
          <Quiet>These numbers cover what is described. Nobody can know how much is missing.</Quiet>
        </>}
      </div>
    )}</Loaded>
  );
}


export const Questions = () => (
  <Page path={[companyStep, { name: 'Open questions' }]} title="Open questions" lead="What the software or the people could not settle yet. Open one to answer it.">
    <Pages from={usePages('/questions')} none="No question is open.">{(list) => (
      <Rows>{list.map((q) => <Row key={q.id} icon={CircleQuestionMark} to={toQuestion(q)} title={q.question} note={`${aboutQuestion(q)}, asked by ${q.by}`} tags={q.asked_to && <Badge variant="quiet">for {q.asked_to.name}</Badge>} />)}</Rows>
    )}</Pages>
  </Page>
);

export const KnownGaps = () => (
  <Page path={[companyStep, { name: 'Known gaps' }]} title="Known gaps" lead="Parts that someone found but left out, each with the item it belongs to.">
    <Pages from={usePages('/not-covered')} none="No gap is noted.">{(list) => (
      <Rows>{list.map((g) => <Row key={g.item.id + g.description} icon={SearchX} to={linkTo(g.item.id)} title={g.description} note={`${g.item.id} ${g.item.name}`} tags={<Kind is={g.item.kind} />} />)}</Rows>
    )}</Pages>
  </Page>
);

export const AllTickets = () => (
  <Page path={[companyStep, { name: 'Tickets' }]} title="Tickets" lead="Work in the issue tracker, and the scenarios and proposals it is about.">
    <Pages from={usePages('/tickets')} none="No ticket is known.">{(list) => (
      <Rows>{list.map((t) => <Row key={t.id} icon={Ticket} title={t.url ? <a href={t.url} target="_blank" rel="noreferrer" className="text-link underline-offset-4 hover:underline">{t.title}</a> : t.title} tags={<State value={t.state} />}>
        <Quiet>{t.id}{t.team && `, ${t.team.name}`}</Quiet>{t.refers_to.length > 0 && <Refs list={t.refers_to} />}</Row>)}</Rows>
    )}</Pages>
  </Page>
);

export const Agents = () => (
  <Page path={[companyStep, { name: 'Agents' }]} title="Agents" lead="They draft, look things up, and record. They act for a person or a team, and never approve.">
    <Pages from={usePages('/agents')} none="No agent has done anything yet.">{(list) => (
      <Rows>{list.map((a) => <Row key={a.id} icon={Bot} title={a.name} tags={<span className="text-xs text-muted-foreground">{many(a.actions ?? 0, 'action')}{a.last_at && `, the last on ${when(a.last_at)}`}</span>}>
        <p className="text-sm">Acts for <Ref plain to={a.acts_for} /></p>
        {a.did && <Quiet>Most of all: {a.did.map((d: any) => `${words(d.action)} (${d.n.toLocaleString()})`).join(', ')}</Quiet>}</Row>)}</Rows>
    )}</Pages>
  </Page>
);

export const Decisions = () => (
  <Page path={[companyStep, { name: 'Decisions' }]} title="Decisions" lead="The proposals that were agreed, the latest first. Open one to see why, who approved it, and what it changed.">
    <Pages from={usePages('/decisions')} none="Nothing is decided yet.">{(list) => (
      <Rows>{list.map((d) => <Row key={d.id} to={linkTo(d.id)} title={d.name} note={`${d.id}, ${many(d.scenarios, 'scenario')}`}
        tags={<>{!d.still_stands && <State value="given up" />}<span className="text-xs text-muted-foreground">{when(d.decided_at)}</span></>} />)}</Rows>
    )}</Pages>
  </Page>
);
