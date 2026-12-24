// The API: a thin layer over the rules, for the UI. People act here directly, so it can approve.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type pg from 'pg';
import { z } from 'zod';
import { findItems, readItem } from './company.ts';
import { act, LoomError, read, rows, type Actor, type Tx } from './db.ts';
import { Graph, type ItemKind } from './graph.ts';
import { confirmContractEffect } from './contracts.ts';
import * as delivery from './delivery.ts';
import * as needs from './needs.ts';
import * as people from './people.ts';
import * as proposals from './proposals.ts';
import { closeConflict, closeMark, findScenarios, readScenario, who } from './scenarios.ts';
import * as talk from './talk.ts';
import { summary } from './summary.ts';
import { above, aboveScenario, readTree } from './tree.ts';
import * as watch from './watch.ts';
import * as work from './work.ts';

const text = z.string().trim().min(1);
const none = z.strictObject({});

type Get = (tx: Tx, id: string, query: Record<string, string>) => Promise<unknown>;
type Post = { body: z.ZodType; run: (tx: Tx, event: number, actor: Actor, input: any) => Promise<unknown>; key: string };

/** Where a page of a list starts. */
const skip = (q: Record<string, string>) => {
  const n = Number(q.skip ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) throw new LoomError('"skip" is a number, from 0.');
  return n;
};

const gets: Record<string, Get> = {
  '/tree': (tx, _id, q) => readTree(tx, { view: q.view, under: q.under, skip: skip(q) }),
  '/summary': (tx, _id, q) => summary(tx, q.about),
  '/gaps': (tx, _id, q) => talk.gaps(tx, { skip: skip(q) }),
  '/questions': (tx, _id, q) => talk.listQuestions(tx, { skip: skip(q) }),
  '/not-covered': (tx, _id, q) => talk.listNotCovered(tx, { skip: skip(q) }),
  '/items': (tx, _id, q) => findItems(tx, { kind: q.kind as ItemKind, words: q.words, skip: skip(q) }),
  '/items/:id': async (tx, id) => {
    const item = await readItem(tx, id);
    return { ...item, above: await above(tx, item.id) };
  },
  '/items/:id/history': history,
  '/scenarios': (tx, _id, q) => findScenarios(tx, { ...q, looks_wrong: q.looks_wrong === 'yes', skip: skip(q) }),
  '/scenarios/:id': async (tx, id) => {
    const scenario = await readScenario(tx, id);
    return { ...scenario, above: await aboveScenario(tx, scenario) };
  },
  '/proposals': (tx, _id, q) => proposals.listProposals(tx, { ...q, skip: skip(q) }),
  '/proposals/:id': (tx, id) => proposals.readProposal(tx, id),
  '/points': (tx, _id, q) => watch.listPoints(tx, { concerns: q.concerns, kind: q.kind, skip: skip(q) }),
  '/needs': (tx, _id, q) => needs.listNeeds(tx, { state: q.state, concerns: q.concerns, skip: skip(q) }),
  '/decisions': (tx, _id, q) => watch.listDecisions(tx, { skip: skip(q) }),
  '/tickets': (tx, _id, q) => work.listTickets(tx, { state: q.state, skip: skip(q) }),
  '/attention/:id': (tx, id) => talk.attention(tx, id),
};

const post = <S extends z.ZodType>(key: string, body: S, run: (tx: Tx, event: number, actor: Actor, input: any) => Promise<unknown>): Post =>
  ({ key, body, run });

const posts: Record<string, Post> = {
  '/proposals/:id/answer': post('proposal', z.strictObject({
    revision: z.int(), answer: z.enum(['approve', 'object', 'withdraw_objection']), reason: text.optional(),
  }), proposals.answerProposal),
  '/proposals/:id/not-affected': post('proposal', z.strictObject({ scenario: text }), proposals.confirmNotAffected),
  '/proposals/:id/no-overlap': post('proposal', z.strictObject({ scenario: text, other: text, reason: text }), proposals.dismissOverlap),
  '/proposals/:id/withdraw': post('proposal', z.strictObject({ reason: text }), proposals.withdrawProposal),
  '/proposals/:id/give-up': post('proposal', z.strictObject({ reason: text }), delivery.withdrawAgreed),
  '/proposals/:id/switch': post('proposal', z.strictObject({
    on: z.boolean(), audience: text.optional(), scenarios: z.array(text).optional(), note: text.optional(), code_removed: z.boolean().optional(),
  }), (tx, event, _actor, i) => delivery.recordSwitch(tx, event, i)),
  '/proposals/:id/adopt': post('proposal', z.strictObject({ team: text }), delivery.adopt),
  '/proposals/:id/set-aside': post('proposal', z.strictObject({ scenario: text, point: text, reason: text }), proposals.setAside),
  '/proposals/:id/module-not-affected': post('proposal', z.strictObject({ contract: text, module: text, reason: text }), confirmContractEffect),
  '/proposals/:id/ask': post('proposal', z.strictObject({ person: text, what: z.enum(['approval', 'opinion']) }), people.askSomeone),
  '/proposals/:id/stop-asking': post('proposal', z.strictObject({ person: text, what: z.enum(['approval', 'opinion']) }), people.stopAsking),
  '/proposals/:id/remind': post('proposal', none, (tx, event, _actor, i) => people.remind(tx, event, i)),
  '/items/:id/delegate': post('item', z.strictObject({ to: text }), people.delegate),
  '/items/:id/take-back': post('item', none, people.takeBack),
  '/items/:id/takes-part': post('item', z.strictObject({ person: text, takes_part: z.boolean() }), people.adjust),
  '/items/:id/leave': post('person', z.strictObject({ successor: text.optional() }), people.handOver),
  '/needs': post('', z.strictObject({ title: text, words: text, why: text, about: text.optional(), stakeholder: text.optional() }),
    (tx, event, actor, i) => needs.recordNeed(tx, event, { stakeholder: actor.actsFor, ...i })),
  '/needs/:id/answer': post('need', z.strictObject({
    answer: z.enum(['decline', 'answered_by', 'reopen']), scenario: text.optional(), reason: text.optional(),
  }), needs.answerNeed),
  '/decisions/:id/confirm': post('decision', z.strictObject({ note: text, revisit: text.optional(), revisit_on: z.iso.date().optional() }), watch.confirmDecision),
  '/conflicts/:id/close': post('conflict', z.strictObject({ note: text }), closeConflict),
  '/tickets/:id/no-scenario': post('ticket', z.strictObject({ reason: text }), work.workWithoutScenario),
  '/notifications/:id/seen': post('notification', none, (tx, _event, actor, i) => people.markSeen(tx, actor, i.notification)),
  '/proposals/:id/opinions': post('proposal', z.strictObject({ opinion: text, scenario: text.optional() }), (tx, event, _actor, i) => talk.giveOpinion(tx, event, i)),
  '/items/:id/questions': post('about', z.strictObject({ question: text, to: text.optional(), proposal: text.optional() }), (tx, event, _actor, i) => talk.askQuestion(tx, event, i)),
  '/marks/:id/close': post('mark', z.strictObject({ note: text }), closeMark),
  '/questions/:id/answers': post('question', z.strictObject({ answer: text }), (tx, event, _actor, i) => talk.answerQuestion(tx, event, i)),
  '/questions/:id/close': post('question', z.strictObject({
    how: z.enum(['answered', 'does_not_matter', 'moved']), note: text.optional(),
  }), talk.closeQuestion),
};

async function history(tx: Tx, id: string) {
  const graph = await Graph.load(tx);
  const item = graph.find(id);
  const events = await rows(tx, 'select * from event where about = $1 or id = $2 order by id desc', [item.id, item.event_id]);
  return events.map((e) => ({ at: e.at, by: who(graph, e), action: e.action, detail: e.detail }));
}

function match<T>(routes: Record<string, T>, path: string): { route: T; name: string; id: string } | undefined {
  const parts = path.split('/');
  for (const [name, route] of Object.entries(routes)) {
    const wanted = name.split('/');
    if (wanted.length !== parts.length || !wanted.every((w, i) => w === ':id' || w === parts[i])) continue;
    return { route, name, id: decodeURIComponent(parts[wanted.indexOf(':id')] ?? '') };
  }
}

const numbered = ['question', 'mark', 'conflict', 'notification'];

class NotFound extends Error {}

export function apiHandler(pool: pg.Pool) {
  const answer = async (req: IncomingMessage): Promise<unknown> => {
    const url = new URL(req.url!, 'http://localhost');
    const path = url.pathname.replace(/^\/api/, '');
    if (req.method === 'GET') {
      const found = match(gets, path);
      if (!found) throw new NotFound('There is nothing at this address.');
      return read(pool, (tx) => found.route(tx, found.id, Object.fromEntries(url.searchParams)));
    }
    const found = req.method === 'POST' && match(posts, path);
    if (!found) throw new NotFound('There is nothing at this address.');
    // JSON only, so that another web page cannot send a request from the person's browser.
    if (!req.headers['content-type']?.startsWith('application/json')) throw new LoomError('Send JSON.');
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(parts).toString() || '{}');
    } catch {
      throw new LoomError('This is not valid JSON.');
    }
    const checked = found.route.body.safeParse(body);
    if (!checked.success) throw new LoomError(z.prettifyError(checked.error));
    const { key, run } = found.route;
    const input = { ...(checked.data as object), ...(key && { [key]: numbered.includes(key) ? Number(found.id) : found.id }) };
    const actor = { actsFor: String(req.headers['x-loom-person'] ?? 'nobody').toUpperCase() };
    return act(pool, actor, found.name.split('/').at(-1)!, input, (tx, event) => run(tx, event, actor, input));
  };

  return async (req: IncomingMessage, res: ServerResponse) => {
    let status = 200;
    let result: unknown;
    try {
      result = await answer(req);
    } catch (error) {
      status = error instanceof NotFound ? 404 : error instanceof LoomError ? 422 : 500;
      if (status === 500) console.error(error);
      result = { error: status === 500 ? 'Loom failed. Nothing was saved.' : (error as Error).message };
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  };
}
