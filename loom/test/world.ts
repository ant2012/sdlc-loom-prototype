// A fresh Loom on its own database, with agents that use MCP and people who use the API.
import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { apiHandler } from '../src/api.ts';
import { databaseUrl, openPool } from '../src/db.ts';
import { serve } from '../src/main.ts';
import { mcpHandler } from '../src/mcp.ts';
import { setup } from '../src/setup.ts';

export class Refused extends Error {}

export async function openWorld() {
  const name = `loom_test_${randomUUID().slice(0, 8)}`;
  const admin = openPool();
  await admin.query(`create database ${name}`);
  const pool = openPool(databaseUrl.replace(/\/\w+$/, `/${name}`));
  await setup(pool, 'Sam Starter');
  const api = await serve(apiHandler(pool), 0);
  const mcp = await serve(mcpHandler(pool), 0);
  const clients: Client[] = [];

  const connect = async (actsFor?: string) => {
    const client = new Client({ name: 'test', version: '1' });
    const headers = { 'x-loom-agent': 'Test agent', ...(actsFor && { 'x-loom-for': actsFor }) };
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcp.port}/mcp`), { requestInit: { headers } }));
    clients.push(client);
    return client;
  };
  const agent = async (actsFor?: string) => {
    const client = await connect(actsFor);
    return async (tool: string, input: Record<string, unknown> = {}): Promise<any> => {
      const result: any = await client.callTool({ name: tool, arguments: input });
      const text = result.content[0].text;
      if (result.isError) throw new Refused(text);
      return JSON.parse(text);
    };
  };
  const person = (id: string) => async (path: string, body?: unknown): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:${api.port}/api${path}`, {
      headers: { 'content-type': 'application/json', 'x-loom-person': id }, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
    });
    const result: any = await response.json();
    if (!response.ok) throw new Refused(result.error);
    return result;
  };
  const close = async () => {
    for (const c of clients) await c.close();
    await api.close();
    await mcp.close();
    await pool.end();
    await admin.query(`drop database ${name}`);
    await admin.end();
  };
  return { pool, connect, agent, person, close };
}

export type World = Awaited<ReturnType<typeof openWorld>>;

/** A small shop: one process that serves two products, two modules with a team each, and a warehouse team. */
export async function describeShop(world: World) {
  const agent = await world.agent('PE-1');
  await agent('describe_organization', {
    fictional: true,
    people: ['Olga Owner', 'Webb Web', 'Paul Pos', 'Dina Pay', 'Dirk Stock', 'Wanda Warehouse'].map((name) => ({ name })),
    teams: [
      { name: 'Payments team', type: 'dev', lead: 'Dina Pay' },
      { name: 'Stock team', type: 'dev', lead: 'Dirk Stock' },
      { name: 'Warehouse', type: 'business_ops', lead: 'Wanda Warehouse' },
      ...[['Returns owners', 'Olga Owner'], ['Web owners', 'Webb Web'], ['Till owners', 'Paul Pos']].map(([name, who]) => ({ name, lead: who, product_owners: [who] })),
    ],
    domains: [{ name: 'Retail' }],
  });
  await agent('describe_products', {
    fictional: true,
    products: [{ name: 'Web shop', domain: 'Retail', owners: ['Web owners'] }, { name: 'Shop tills', domain: 'Retail', owners: ['Till owners'] }],
  });
  await agent('describe_systems', {
    systems: [{ name: 'Shop', version: '3.2.0', in_production: true, team: 'Payments team', modules: [{ name: 'Payments' }, { name: 'Stock', team: 'Stock team', depends_on: ['Payments'] }] }],
  });
  await agent('describe_process', {
    fictional: false, name: 'Returns', owners: ['Returns owners'], carried_out_by: ['Warehouse'], serves: ['Web shop', 'Shop tills'],
  });
  const people: Record<string, string> = {};
  for (const p of (await agent('find_items', { kind: 'person' })).found) people[p.name.split(' ')[0]] = p.id;
  return { agent, people };
}

export const checked = Object.fromEntries(
  ['refused', 'failed', 'repeated', 'early', 'late', 'order', 'partly', 'amount', 'replaced', 'who', 'settings', 'afterwards'].map((k) => [k, k === 'failed' ? 'V1' : 'Cannot happen here']),
);

/** One proof: what can be seen, and how. */
export const proofs = (what: string, more: Record<string, unknown> = {}) => [{ what, how: 'The payment report', comes_from: 'production', ...more }];

export const draft = (more: Record<string, unknown> = {}) => ({
  title: 'A refund is paid to the customer', situation: 'Staff accepted a returned item.',
  outcome: { then: 'The customer gets the price back.', proofs: proofs('Refund against a test provider'), sources: [{ reference: 'refund.rb:50' }] },
  variations: [{ when: 'The provider refuses', then: 'Staff see an error.', ends_here: false, proofs: proofs('Use a refusing provider'), sources: [{ reference: 'refund.rb:67' }] }],
  processes: [{ process: 'Returns' }], modules: ['Payments'], seen_on: '3.2.0', checked, ...more,
});

/** Puts one scenario into effect as existing behavior, approved by everyone needed. */
export async function inEffect(world: World, agent: Awaited<ReturnType<World['agent']>>, content: Record<string, unknown>) {
  const { proposal } = await agent('start_proposal', { title: `Describe: ${content.title}`, kind: 'existing', why: 'It works like this today.' });
  const { scenario } = await agent('draft_scenario', { proposal, ...content });
  await agent('submit_proposal', { proposal });
  await approveAll(world, proposal);
  return scenario as string;
}

/** Everything in a scenario was seen in production, in each of its modules. */
export async function seeAll(agent: Awaited<ReturnType<World['agent']>>, scenario: string, seen_on = '3.2.0', more: Record<string, unknown> = {}) {
  const { statements, modules, processes, products } = await agent('read_scenario', { scenario, in_full: true });
  return agent('record_evidence', { scenario, evidence: statements.flatMap((s: any) => modules.map((m: any) => ({
    statement: s.key, module: m.id, seen_on, processes: processes.map((p: any) => p.id), products: products.map((p: any) => p.id), comes_from: 'production', result: 'matches', reference: 'The payment report', ...more,
  }))) });
}

/** Everyone needed approves. Most tests are not about what a change builds on, so an approver settles that first. `strict` leaves it. */
export async function approveAll(world: World, proposal: string, strict = false) {
  const { approvals: [first], problems } = await world.person('PE-1')(`/proposals/${proposal}`);
  for (const p of strict ? [] : problems) if (/what was seen today|running software first/.test(p.text)) await world.person(first.person.id)(`/proposals/${proposal}/dismiss`, { finding: p.finding, reason: 'Not what this test is about' });
  const { approvals, revision } = await world.person('PE-1')(`/proposals/${proposal}`);
  for (const a of approvals) {
    if (a.answer === 'missing') await world.person(a.person.id)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' });
  }
  return (await world.person('PE-1')(`/proposals/${proposal}`)).state;
}
