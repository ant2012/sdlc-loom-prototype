// What waits for a person, and for their teams.
import { useContext } from 'react';
import { CheckCheck, CircleCheck, CircleQuestionMark, Construction, Flag, MessageCircle, ShieldCheck, ThumbsDown, ThumbsUp, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { linkTo, many, Me, useApi, versionOf, when } from '@/lib/api';
import { Bars, Numbers, numbers } from '@/charts';
import { Action, Box, Fact, Buttons, First, Loaded, Nothing, Page, Ref, Refs, Row, Rows, Section } from '@/parts';
import { Talk } from '@/talk';
import { PointRows } from './more';

export const waiting = (a: any) => a.to_approve.length + a.to_confirm.length + a.objections.length + a.questions.length + a.asked_for_an_opinion.length + a.pointed_out.total;

const kindsOf = (a: any) => ([['to_approve', 'approve', ThumbsUp], ['to_confirm', 'confirm as not affected', ShieldCheck], ['objections', 'settle objections', ThumbsDown], ['questions', 'answer', CircleQuestionMark], ['asked_for_an_opinion', 'say what you think', MessageCircle]] as const)
  .map(([key, label, icon]) => ({ key: key as string, icon, label: label as string, n: a[key].length as number })).concat({ key: 'points', icon: Flag, label: 'look at what Loom points out', n: a.pointed_out.total }).filter((b) => b.n > 0);

const List = ({ title, list, n, row }: { title: string; list: any[]; n?: number; row: (x: any) => React.ReactNode }) => (
  list.length > 0 && <Section title={title} count={list.length}><First list={list} n={n}>{(some) => <Rows>{some.map(row)}</Rows>}</First></Section>
);

export function Attention() {
  const me = useContext(Me);
  const from = useApi(`/attention/${me}`);
  const told = useApi(`/summary?about=${me}`);
  return (
    <Loaded from={from}>{(a) => (
      <Page title="My attention" aside={(kindsOf(a).length > 1 || !told.data || told.data.statements > 0) && <div className="grid grid-cols-1 gap-4">
        {kindsOf(a).length > 1 && <Box><Fact title="What waits"><Bars list={kindsOf(a)} /></Fact></Box>}{numbers(told, 'What concerns you')}</div>} lead={waiting(a) ? `${many(waiting(a), 'thing')} waiting for ${a.for.name}.` : undefined}>
        {!waiting(a) && <Empty className="border border-dashed py-14"><EmptyHeader><EmptyMedia variant="icon"><CircleCheck /></EmptyMedia><EmptyTitle>Everything is up to date</EmptyTitle>
          <EmptyDescription>Nothing is waiting for {a.for.name}. Choose another person at the bottom of the menu to see theirs.</EmptyDescription></EmptyHeader></Empty>}
        <List title="Approve" list={a.to_approve} row={(p) => <Row key={p.id} to={linkTo(p.id)} title={p.name} note={`${p.id}, by ${p.by}`} tags={<><Talk about={p} />{p.in_the_way > 0 ? <Badge variant="bad"><Construction aria-hidden="true" />{p.in_the_way} in the way</Badge> : <Badge variant="good"><CheckCheck aria-hidden="true" />ready</Badge>}</>} />} />
        <List title="Confirm that these are not affected" list={a.to_confirm} row={(c) => <Row key={c.proposal.id + (c.scenario ?? c.module).id} to={linkTo(c.proposal.id)} title={(c.scenario ?? c.module).name} note={`by “${c.proposal.name}”: ${c.reason}`} />} />
        <List title="Objections to your proposals" list={a.objections} row={(o) => <Row key={o.proposal.id + o.by.id} to={linkTo(o.proposal.id)} title={o.proposal.name} note={`${o.by.name}: ${o.reason}`} />} />
        <List title="Answer" list={a.questions} row={(q) => <Row key={q.id} icon={CircleQuestionMark} to={q.proposal ? versionOf(q.about.id, q.proposal.id) : linkTo(q.about.id)} title={q.question} note={`${q.about.id} ${q.about.name}${q.proposal ? ` as proposed in ${q.proposal.id}` : ''}`} />} />
        <List title="Say what you think" list={a.asked_for_an_opinion} row={(p) => <Row key={p.id} to={linkTo(p.id)} title={p.name} note={`${p.id}, by ${p.by}`} tags={<Talk about={p} />} />} />
        {a.pointed_out.total > 0 && <Section title="Loom points out" count={a.pointed_out.total}><PointRows list={a.pointed_out.found.slice(0, 8)} done={from.reload} />
          {a.pointed_out.total > 8 && <a href="#/points" className="text-sm text-link hover:underline">See all {a.pointed_out.total}</a>}</Section>}
        {a.notifications.length > 0 && <div className="grid gap-3"><List title="News" n={5} list={a.notifications} row={(n) => <Row key={n.id} to={linkTo(n.about.id)} title={n.about.name} note={n.text} tags={<span className="text-xs text-muted-foreground">{when(n.at)}</span>} />} />
          <Buttons><Action label="I have seen these" path={`/notifications/${a.notifications[0].id}/seen`} done={from.reload} /></Buttons></div>}
        {a.teams_without_lead.length > 0 && <Section title="Your team has no lead"><Box><Refs list={a.teams_without_lead} /></Box></Section>}
        {a.for_information.length > 0 && <Section title="For your information" count={a.for_information.length}><Box><First list={a.for_information}>{(some) => <Refs list={some} />}</First></Box></Section>}
      </Page>
    )}</Loaded>
  );
}

/** What waits for each of the person's teams. Its lead has to answer, but everyone can see it. */
export function Teams() {
  const me = useContext(Me);
  return (
    <Page title="My teams" lead="What waits for the leads of your teams, and what the teams are responsible for.">
      <Loaded from={useApi(`/items/${me}`)}>{(person) => {
        const teams = [...new Map(person.links.filter((l: any) => ['member_of', 'leads'].includes(l.kind)).map((l: any) => [l.to.id, l.to])).values()] as any[];
        return teams.length ? teams.map((t) => <Team key={t.id} team={t} />) : <Nothing>{person.name} is in no team.</Nothing>;
      }}</Loaded>
    </Page>
  );
}

const Team = ({ team }: { team: any }) => (
  <Section title={team.name}><div className="grid items-start gap-4 lg:grid-cols-2">
    <Loaded from={useApi(`/attention/${team.id}`)}>{(a) => (
      <Rows>
        {waiting(a) === 0 && <Row note="Nothing is waiting." />}
        {a.to_approve.slice(0, 5).map((p: any) => <Row key={p.id} to={linkTo(p.id)} title={p.name} note={`${p.id}, waits for approval`} tags={<Talk about={p} />} />)}
        {([['to_confirm', 'to confirm as not affected', ShieldCheck], ['questions', 'to answer', CircleQuestionMark], ['objections', 'to settle with someone who objects', ThumbsDown], ['asked_for_an_opinion', 'where an opinion is wanted', MessageCircle]] as const)
          .filter(([key]) => a[key].length).map(([key, label, icon]) => <Row key={key} icon={icon}><p><strong>{a[key].length}</strong> {label}</p></Row>)}
        {a.pointed_out.total > 0 && <Row icon={Flag}><p><strong>{a.pointed_out.total}</strong> pointed out by Loom</p></Row>}
        {a.to_approve.length > 5 && <Row note={`${a.to_approve.length - 5} more wait for approval`} />}
        <Row icon={Users}><Ref plain to={{ id: team.id, name: 'The team, its modules, and scenarios' }} /></Row>
      </Rows>
    )}</Loaded>
    <Loaded from={useApi(`/summary?about=${team.id}`)}>{(s) => s.statements > 0 && <Numbers s={s} title="What concerns the team" />}</Loaded>
  </div></Section>
);
