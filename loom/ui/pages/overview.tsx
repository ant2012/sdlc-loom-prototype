// The numbers of the company, and the lists behind them.
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Bars, Known, Processes } from '@/charts';
import { linkTo, many, useApi, usePages, versionOf, when, words } from '@/lib/api';
import { Fold, Loaded, Page, Pages, Quiet, Ref, Row, Rows, State } from '@/parts';
import { Talk } from '@/talk';
import { kinds } from './more';

/** One number, what it is part of, and the list behind it. Without `n`, it is still loading. */
const Stat = ({ n, label, note, to, tag }: { n?: number; label: string; note?: string; to: string; tag?: React.ReactNode }) => (
  <a href={to} className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
    <Card size="sm" className="h-full gap-1 transition-colors group-hover:bg-muted/60">
      <CardHeader><CardDescription>{label}</CardDescription><CardTitle className="text-3xl! font-semibold tracking-tight tabular-nums">{n === undefined ? <Skeleton className="my-1 h-7 w-14" /> : n.toLocaleString()}</CardTitle>{tag && <CardAction>{tag}</CardAction>}</CardHeader>
      <CardContent className="min-h-5 text-[13px] text-muted-foreground">{note}</CardContent>
    </Card>
  </a>
);

const Panel = ({ title, lead, to, all, children, className }: { title: string; lead: string; to?: string; all?: string; children: React.ReactNode; className?: string }) => (
  <Card className={cn('min-w-0', className)}><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{lead}</CardDescription>{to && <CardAction><a href={to} className="text-[13px] text-link underline-offset-4 hover:underline">{all}</a></CardAction>}</CardHeader>
    <CardContent>{children}</CardContent></Card>
);

const most = (counts: Record<string, number> = {}) => Object.entries(counts).toSorted((a, b) => b[1] - a[1]);
const plural: Record<string, string> = { process: 'processes', person: 'people' };

export function Overview() {
  // Each comes on its own, so the slowest does not hold up the others.
  const needs = useApi('/needs').data;
  const points = useApi('/points').data;
  const decisions = useApi('/decisions').data;
  return (
    <Loaded from={useApi('/summary')}>{(s) => (
      <div className="grid grid-cols-1 gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat n={s.scenarios} label="Scenarios" to="#/scenarios" note={s.waiting_for_approval ? `${s.waiting_for_approval.toLocaleString()} not approved yet` : many(s.statements, 'statement')} />
          <Stat n={s.looks_wrong} label="Look wrong" to="#/scenarios/looks-wrong" note={`of ${many(s.statements, 'statement')}`} tag={s.looks_wrong > 0 && <Badge variant="bad">{Math.max(1, Math.round((s.looks_wrong / s.statements) * 100))}%</Badge>} />
          <Stat n={s.proposals.open ?? 0} label="Open proposals" to="#/proposals" note={`${(s.proposals.agreed ?? 0).toLocaleString()} agreed`} />
          <Stat n={s.decisions} label="Decisions" to="#/company/decisions" note={decisions?.found[0] && `the latest on ${when(decisions.found[0].decided_at)}`} />
          <Stat n={needs && (needs.states.unanswered ?? 0)} label="Needs without an answer" to="#/needs" note={needs && `of ${many(needs.total, 'need')}`} />
          <Stat n={points?.total} label="Pointed out" to="#/points" note={points && many(Object.keys(points.kinds).length, 'kind')} />
          <Stat n={s.open_questions} label="Open questions" to="#/company/questions" note={`${many(s.conversations.all, 'conversation')} in all`} />
          <Stat n={s.not_covered} label="Known gaps" to="#/company/known-gaps" note="found, but not described" />
        </div>
        {s.statements > 0 && <Panel title={`How the ${s.statements.toLocaleString()} statements are known`} lead="“Seen running” means at least once. Reading the source shows what it says, not what happens."><Known s={s} /></Panel>}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {needs?.total > 0 && <Panel title="What became of the needs" lead="What people asked for" to="#/needs" all="All needs"><Bars list={most(needs.states).map(([k, n]) => ({ key: k, label: words(k), n }))} /></Panel>}
          {points?.total > 0 && <Panel title="What Loom points out" lead="Where things do not fit together" to="#/points" all="See all"><Bars n={5} list={most(points.kinds).map(([k, n]) => ({ key: k, label: kinds[k] ?? words(k), n, to: `#/points/${k}` }))} /></Panel>}
          {decisions?.total > 0 && <Panel title="Latest decisions" lead="What was agreed, and when" to="#/company/decisions" all={`All ${decisions.total.toLocaleString()}`}>
            <div className="-mx-4 -my-2"><Rows flat>{decisions.found.slice(0, 5).map((d: any) => <Row key={d.id} to={linkTo(d.id)} title={d.name} note={`${when(d.decided_at)}, ${many(d.scenarios, 'scenario')}`} tags={!d.still_stands && <State value="given up" />} />)}</Rows></div></Panel>}
          <Panel title="What the company consists of" lead="As far as Loom knows it"><Table><TableBody>
            {([...Object.entries<number>(s.company).filter(([, n]) => n > 0).map(([k, n]) => [plural[k] ?? `${k}s`, n]), ...Object.entries<number>(s.tickets).map(([k, n]) => [`${k} tickets`, n])] as [string, number][])
              .map(([label, n]) => <TableRow key={label}><TableCell className="first-letter:uppercase">{label}</TableCell><TableCell className="text-right font-mono text-xs tabular-nums">{n.toLocaleString()}</TableCell></TableRow>)}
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

const company = <a href="#/company">Company</a>;

export const Questions = () => (
  <Page path={[company, 'Open questions']} title="Open questions" lead="What the software or the people could not settle yet. Open one to answer it.">
    <Pages from={usePages('/questions')} none="No question is open.">{(list) => (
      <Rows>{list.map((q) => <Row key={q.id} to={q.proposal ? versionOf(q.about.id, q.proposal.id) : linkTo(q.about.id)} title={q.question} note={`${q.about.id} ${q.about.name}${q.proposal ? ` as proposed in ${q.proposal.id}` : ''}, asked by ${q.by}`} tags={q.asked_to && <Badge variant="quiet">for {q.asked_to.name}</Badge>} />)}</Rows>
    )}</Pages>
  </Page>
);

export const KnownGaps = () => (
  <Page path={[company, 'Known gaps']} title="Known gaps" lead="Parts that someone found but left out, each with the item it belongs to.">
    <Pages from={usePages('/not-covered')} none="No gap is noted.">{(list) => (
      <Rows>{list.map((g) => <Row key={g.item.id + g.description} to={linkTo(g.item.id)} title={g.description} note={`${g.item.id} ${g.item.name}`} tags={<Badge variant="quiet">{g.item.kind}</Badge>} />)}</Rows>
    )}</Pages>
  </Page>
);

export const Decisions = () => (
  <Page path={[company, 'Decisions']} title="Decisions" lead="What was agreed, the latest first. Open one to see why, who approved it, and what it changed.">
    <Pages from={usePages('/decisions')} none="Nothing is decided yet.">{(list) => (
      <Rows>{list.map((d) => <Row key={d.id} to={linkTo(d.id)} title={d.name} note={`${d.id} from ${d.proposal.id}, ${many(d.scenarios, 'scenario')}`}
        tags={<><Talk about={d} />{d.look_again_on && <Badge variant="quiet">look again on {d.look_again_on}</Badge>}{!d.still_stands && <State value="given up" />}<span className="text-xs text-muted-foreground">{when(d.decided_at)}</span></>} />)}</Rows>
    )}</Pages>
  </Page>
);
