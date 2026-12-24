// The numbers of the company, and the lists behind them.
import { cn } from 'cn';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { linkTo, useApi, usePages } from '@/lib/api';
import { Known, Processes } from '@/charts';
import { Badge } from '@/components/ui/badge';
import { Dot, Fold, Loaded, Page, Pages, Quiet, Ref, Row, Rows } from '@/parts';

const Tile = ({ n, label, to, bad }: { n: number; label: string; to?: string; bad?: boolean }) => {
  const card = <Card size="sm" className={cn('h-full', to && 'transition-colors group-hover:bg-muted/60')}><CardHeader><CardDescription>{bad && n > 0 && <Dot tone="bad" />}{label}</CardDescription><CardTitle className="text-3xl! font-semibold tracking-tight">{n.toLocaleString()}</CardTitle></CardHeader></Card>;
  return to ? <a href={to} className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">{card}</a> : card;
};

export function Overview() {
  return (
    <Loaded from={useApi('/summary')}>{(s) => (
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <Tile n={s.scenarios} label="Scenarios" to="#/scenarios" />
          <Tile n={s.waiting_for_approval} label="Waiting for approval" to="#/proposals" />
          <Tile n={s.looks_wrong} label="Look wrong" to="#/scenarios/looks-wrong" bad />
          <Tile n={s.open_questions} label="Open questions" to="#/company/questions" />
          <Tile n={s.not_covered} label="Known gaps" to="#/company/known-gaps" />
        </div>
        {s.statements > 0 && <>
          <Card><CardHeader><CardTitle>How the {s.statements.toLocaleString()} statements are known</CardTitle><CardDescription>“Seen running” means at least once. Reading the source shows what it says, not what happens.</CardDescription></CardHeader>
            <CardContent><Known s={s} /></CardContent></Card>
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
      <Rows>{list.map((q) => <Row key={q.id} to={linkTo(q.about.id)} title={q.question} note={`${q.about.id} ${q.about.name}, asked by ${q.by}`} tags={q.asked_to && <Badge variant="quiet">for {q.asked_to.name}</Badge>} />)}</Rows>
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
