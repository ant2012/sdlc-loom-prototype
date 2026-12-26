// Conversations about an item: each question with its answers, and what people think of a proposal.
import { useContext, useState, type ReactNode } from 'react';
import { Bot, CircleQuestionMark, MessageCircle, MessagesSquare, Send } from 'lucide-react';
import { cn } from 'cn';
import { toast } from 'sonner';
import { AvatarGroup } from '@/components/ui/avatar';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { Marker, MarkerContent } from '@/components/ui/marker';
import { Message as Chat, MessageAvatar, MessageContent, MessageGroup, MessageHeader } from '@/components/ui/message';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { stateIcons } from '@/icons';
import { call, Changed, copied, many, Me, versionOf, when, words, type Brief } from '@/lib/api';
import { Action, Buttons, Failed, First, Linked, Person, Section, State, upper } from '@/parts';

type Message = {
  /** Both are there if it is about the scenario as the proposal would change it. */
  scenario?: Brief; proposal?: Brief;
  id: number; kind: 'question' | 'answer' | 'opinion'; text: string; reply_to?: number; by: string; at: string; person?: { id: string; name: string }; agent?: string;
  asked_to?: { id: string; name: string }; state?: string; note?: string; closed_by?: { id: string; name: string }; closed_at?: string;
};

const nameOf = (m: Message) => (m.agent ? m.by : m.person?.name ?? m.by);
const Face = ({ m }: { m: Message }) => (m.agent ? <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"><Bot className="size-3.5" /></span> : <Person name={nameOf(m)} />);

/** What the reader wrote stands on the right, like in any chat. */
function Bubbles({ list }: { list: Message[] }) {
  const me = useContext(Me);
  return (
    <MessageGroup role="list" className="gap-4">{list.map((m, i) => {
      const mine = !m.agent && m.person?.id === me;
      const align = mine ? 'end' : 'start';
      const goesOn = i > 0 && nameOf(list[i - 1]!) === nameOf(m);
      return (
        <Chat key={m.id} role="listitem" align={align} className={cn(goesOn && '-mt-2')}>
          <MessageAvatar className="bg-transparent"><Face m={m} /></MessageAvatar>
          <MessageContent className="gap-1">
            {!goesOn && <MessageHeader className="gap-1 font-normal"><span className="truncate">{mine ? 'You' : nameOf(m)}{m.asked_to && `, to ${m.asked_to.name}`}</span><span aria-hidden="true">·</span><time className="shrink-0" dateTime={m.at}>{when(m.at)}</time></MessageHeader>}
            <Bubble align={align} variant={mine ? 'default' : 'muted'}><BubbleContent className={cn('text-[15px]', mine && '[&_a]:text-inherit [&_a]:underline')}><Linked>{m.text}</Linked></BubbleContent></Bubble>
          </MessageContent>
        </Chat>
      );
    })}</MessageGroup>
  );
}

function Write({ label, path, field, body, done }: { label: string; path: string; field: string; body?: object; done: () => void }) {
  const me = useContext(Me);
  const changed = useContext(Changed);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    if (!text.trim() || busy) return;
    if (copied) return void toast.info('Nothing was sent', { description: 'This is a read-only copy, so nothing is saved.' });
    setBusy(true);
    setError('');
    try {
      await call(path, me, { ...body, [field]: text.trim() });
      setText('');
      done();
      changed();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <form className="grid w-full gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <InputGroup>
        <InputGroupTextarea rows={1} className="min-h-9 py-2" aria-label={label} placeholder={`${label}…`} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <InputGroupAddon align="inline-end"><InputGroupButton type="submit" size="icon-sm" variant="default" className="rounded-full" aria-label="Send" disabled={busy || !text.trim()}><Send /></InputGroupButton></InputGroupAddon>
      </InputGroup>
      {error && <span role="alert"><Failed>{error}</Failed></span>}
    </form>
  );
}

function Thread({ title, state, list, end, children }: { title: ReactNode; state?: string; list: Message[]; end?: ReactNode; children?: ReactNode }) {
  const people = [...new Map(list.map((m) => [nameOf(m), m])).values()];
  return (
    <Card>
      <CardHeader className="items-center border-b">
        <CardTitle className="flex items-center gap-3">
          <AvatarGroup className="-space-x-1">{people.slice(0, 4).map((m) => <Face key={nameOf(m)} m={m} />)}</AvatarGroup>
          <span className="text-sm font-normal text-muted-foreground">{title}</span>
        </CardTitle>
        {state && <CardAction className="row-span-1 self-center"><State value={state} /></CardAction>}
      </CardHeader>
      <CardContent className="grid gap-4"><Bubbles list={list} />{end}</CardContent>
      {children && <CardFooter className="grid gap-3">{children}</CardFooter>}
    </Card>
  );
}

/** Being asked for an opinion holds nothing up, so it is never settled. */
const settled = (q: Message) => ['resolved', 'dismissed', 'left_open'].includes(q.state!);

/** Opinions about the whole proposal, and about each of its versions, are conversations of their own. */
const opinionsIn = (list: Message[]) => [...Map.groupBy(list.filter((m) => m.kind === 'opinion'), (m) => m.scenario?.id ?? '').values()];
const conversations = (list: Message[]) => list.filter((m) => m.kind === 'question').length + opinionsIn(list).length;

/** In a list: how many conversations there are about open changes to an item, highlighted while a question is open. */
export function Talk({ about: { conversations: n }, inside }: { about: { conversations?: { all: number; open: number } }; inside?: boolean }) {
  if (!n) return null;
  const text = `${many(n.all, 'conversation')}, ${n.open ? `${many(n.open, 'question')} open` : 'nothing open'}. ${inside ? 'About open proposals that change something here. One that is shared counts in each place, but only once above' : 'About open proposals'}`;
  return <Tooltip><TooltipTrigger asChild><Badge variant={n.open ? 'warn' : 'quiet'}><MessagesSquare aria-hidden="true" /><span aria-hidden="true">{n.all}</span><span className="sr-only">{text}</span></Badge></TooltipTrigger><TooltipContent>{text}</TooltipContent></Tooltip>;
}

/** They stand at the end of a page that can be long. */
export const ToConversations = ({ list }: { list: Message[] }) => (list.length ? (
  <Button variant="link" size="sm" className="h-auto p-0 text-link" onClick={() => document.getElementById('conversations')?.scrollIntoView({ behavior: 'smooth' })}>
    <MessagesSquare />{many(conversations(list), 'conversation')}</Button>) : null);

/** About a proposal, or with `proposal` about a scenario as it would change it. They end with the proposal. After that, they are only to read. */
export function Messages({ list, about, proposal, closed, done }: { list: Message[]; about: string; proposal?: string; closed?: boolean; done: () => void }) {
  if (closed && !list.length) return null;
  const whole = about.startsWith('PP-');
  // On the page of a proposal, those about one of its versions say which.
  const on = (m: Message) => whole && m.scenario && <> about <a className="text-link underline-offset-4 hover:underline" href={versionOf(m.scenario.id, about)}>{m.scenario.name}</a></>;
  const questions = list.filter((m) => m.kind === 'question');
  const open = questions.filter((q) => q.state === 'open');
  return (
    <div id="conversations" className="scroll-mt-20"><Section title={closed ? 'Conversations before the decision' : 'Conversations'} count={closed ? undefined : conversations(list)}>
      <First list={[...open, ...questions.filter((q) => q.state !== 'open')]} n={4}>{(some: Message[]) => some.map((q) => {
        const answers = list.filter((m) => m.reply_to === q.id);
        return (
          <Thread key={q.id} title={<>{settled(q) || q.state === 'open' ? 'Question' : 'Asked for an opinion'}{on(q)}{answers.length > 0 && `, ${many(answers.length, 'answer')}`}</>} state={q.state} list={[q, ...answers]}
            end={settled(q) && (
              <div className="grid gap-2">
                <Marker variant="separator" className="text-xs"><MarkerContent className="shrink! text-balance">{q.state === 'left_open' ? 'Left open when the proposal was closed' : upper(words(q.state!))}{q.closed_by && ` by ${q.closed_by.name}`}{q.closed_at && `, ${when(q.closed_at)}`}</MarkerContent></Marker>
                {q.note && <Marker className="justify-center text-xs"><MarkerContent className="max-w-prose text-center text-balance"><Linked>{q.note}</Linked></MarkerContent></Marker>}</div>)}>
            {!closed && q.state === 'asked' && <Write label="Answer" path={`/questions/${q.id}/answers`} field="answer" done={done} />}
            {q.state === 'open' && <>
              <Write label="Answer" path={`/questions/${q.id}/answers`} field="answer" done={done} />
              <Buttons>
                <Action icon={stateIcons.resolved} label="It is settled" about="For whoever made the proposal. It becomes a new revision, so everyone is asked to approve again." path={`/questions/${q.id}/close`} body={{ how: 'resolved' }} done={done} />
                <Action icon={stateIcons.dismissed} label="It does not matter" about={`For those who approve: “${q.text}”`} path={`/questions/${q.id}/close`} body={{ how: 'dismissed' }} reason="note" required done={done} />
              </Buttons></>}
          </Thread>
        );
      })}</First>
      {opinionsIn(list).map((some) => {
        const of = some[0]!.proposal?.id ?? about;
        return (
          <Thread key={some[0]!.id} title={<>{many(some.length, 'opinion')}{on(some[0]!)}</>} list={some}>
            {!closed && of.startsWith('PP-') && <Write label="Say what you think" path={`/proposals/${of}/opinions`} field="opinion" body={{ scenario: some[0]!.scenario?.id }} done={done} />}</Thread>
        );
      })}
      {!closed && <Buttons>
        <Action icon={CircleQuestionMark} label="Ask a question" path={`/items/${about}/questions`} body={{ proposal }} reason="question" required done={done}
          about={proposal ? `About this version only. While the question is open, it holds up ${proposal}, and no other proposal.` : 'While the question is open, it holds up this proposal.'} />
        {proposal && !opinionsIn(list).length && <Action icon={MessageCircle} label="Say what you think" path={`/proposals/${proposal}/opinions`} body={{ scenario: about }} reason="opinion" required done={done} />}
      </Buttons>}
    </Section></div>
  );
}
