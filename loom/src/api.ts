// The API: a thin layer over the rules, for the UI. People act here directly, so it can approve.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type pg from 'pg';
import { z } from 'zod';
import { findItems, readItem } from './company.ts';
import { act, LoomError, read, rows, type Actor, type Tx } from './db.ts';
import { Graph, type ItemKind } from './graph.ts';
import * as proposals from './proposals.ts';
import { findScenarios, readScenario, who } from './scenarios.ts';
import * as talk from './talk.ts';

const text = z.string().trim().min(1);
const none = z.strictObject({});

type Get = (tx: Tx, id: string, query: Record<string, string>) => Promise<unknown>;
type Post = { body: z.ZodType; run: (tx: Tx, event: number, actor: Actor, input: any) => Promise<unknown>; key: string };

const gets: Record<string, Get> = {
  '/overview': (tx) => talk.overview(tx),
  '/items': (tx, _id, q) => findItems(tx, { kind: q.kind as ItemKind, words: q.words }),
  '/items/:id': (tx, id) => readItem(tx, id),
  '/items/:id/history': history,
  '/scenarios': (tx, _id, q) => findScenarios(tx, q),
  '/scenarios/:id': (tx, id) => readScenario(tx, id),
  '/proposals': (tx) => proposals.listProposals(tx),
  '/proposals/:id': (tx, id) => proposals.readProposal(tx, id),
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
  '/proposals/:id/in-effect': post('proposal', none, (tx, event, actor, i) => proposals.putIntoEffect(tx, event, actor, i.proposal)),
  '/proposals/:id/withdraw': post('proposal', z.strictObject({ reason: text }), (tx, _event, actor, i) => proposals.withdrawProposal(tx, actor, i)),
  '/proposals/:id/opinions': post('proposal', z.strictObject({ opinion: text }), (tx, event, _actor, i) => talk.giveOpinion(tx, event, i)),
  '/items/:id/questions': post('about', z.strictObject({ question: text, to: text.optional() }), (tx, event, _actor, i) => talk.askQuestion(tx, event, i)),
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
    const input = { ...(checked.data as object), [key]: key === 'question' ? Number(found.id) : found.id };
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
