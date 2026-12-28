// Runs a check, and records in Loom what it saw, tied to the commit that the check is at.
import { spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { evidenceFrom, type Known } from './evidence.ts';
import { readSeen } from '../compare/compare.ts';

const usage = `node main.ts <file of the check> --version <module>=<version> [options] [-- <command that runs it>]

Runs the check, and records what it saw as evidence. Say where it ran: one of --production and --testing-environment. Without a command, Node runs the file.
Everything in the repository of the check has to be committed and pushed, so that the evidence links to what really ran.

  --version <module>=<version>  Which version ran, as Loom names both. Can be given several times
  --process <name>              Where it was seen, if a scenario has several processes. Can be given several times
  --product <name>              For which products, if a scenario has several. Can be given several times
  --only <scenario>             Only this scenario, such as SC-12. Can be given several times
  --proposal <id>               For the version that is proposed there
  --production                  It ran against production, and only looked
  --testing-environment <why>   It ran in a testing environment. Say why it cannot come from production
  --dry-run                     Show what would be recorded, and record nothing
  --loom <address>              Where agents reach Loom. Otherwise LOOM_URL, or http://127.0.0.1:4200/mcp

LOOM_FOR is the person or team it records for. It ends with 0 if everything was recorded, with 1 if something was left out, and with 2 if it could not run.`;

const git = (folder: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8' });
  if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr.trim()}`);
  return stdout.trim();
};

/** A link to the file as it is now, which nobody can change later. */
function fixedLink(file: string): { link: string; folder: string } {
  const folder = git(dirname(file), 'rev-parse', '--show-toplevel');
  if (!git(folder, 'ls-files', '--', file)) throw new Error(`Commit and push first. Git does not know ${basename(file)}.`);
  const state = git(folder, 'status', '--porcelain');
  if (state) throw new Error(`Commit and push first. These files are not what the commit says:\n${state}`);
  const commit = git(folder, 'rev-parse', 'HEAD');
  if (!git(folder, 'branch', '--remotes', '--contains', commit)) throw new Error(`Push first. Nobody else can see commit ${commit.slice(0, 10)}.`);
  const address = git(folder, 'remote', 'get-url', 'origin').replace(/^git@([^:]+):/, 'https://$1/').replace(/^ssh:\/\/git@/, 'https://').replace(/\.git$/, '').replace(/^(https?:\/\/)[^/@]*@/, '$1');
  const path = relative(folder, file).split('\\').join('/');
  return { folder, link: /^https?:/.test(address) ? `${address}/blob/${commit}/${path}` : `${path} at ${commit}` };
}

function runCheck(command: string[]): Promise<{ output: string; code: number | null }> {
  return new Promise((done, failed) => {
    const child = spawn(command[0]!, command.slice(1), { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { output += text; process.stderr.write(text); });
    child.on('error', failed);
    child.on('close', (code) => done({ output, code }));
  });
}

async function ask(address: string, tool: string, input: unknown): Promise<any> {
  const response = await fetch(address, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-loom-agent': process.env.LOOM_AGENT ?? 'Claude', 'x-loom-for': process.env.LOOM_FOR ?? 'PE-1' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input } }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  // The answer comes as an event, or as plain JSON.
  const { result, error } = JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text);
  if (error || result.isError) throw new Error(error?.message ?? result.content[0].text);
  return JSON.parse(result.content[0].text);
}

try {
  const split = process.argv.indexOf('--');
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2, split < 0 ? undefined : split), allowPositionals: true,
    options: {
      version: { type: 'string', multiple: true }, process: { type: 'string', multiple: true }, product: { type: 'string', multiple: true }, only: { type: 'string', multiple: true },
      proposal: { type: 'string' }, production: { type: 'boolean' }, 'testing-environment': { type: 'string' }, 'dry-run': { type: 'boolean' }, loom: { type: 'string' }, help: { type: 'boolean' },
    },
  });
  const why_not_production = values['testing-environment']?.trim();
  if (values.help || positionals.length !== 1 || !values.version || !!values.production === !!why_not_production) {
    console.error(usage);
    process.exit(values.help ? 0 : 2);
  }
  const versions = values.version.map((v) => {
    const [, module, version] = v.match(/^(.+)=(.+)$/) ?? [];
    if (!module || !version) throw new Error(`"${v}" is not <module>=<version>.`);
    return { module, version };
  });
  const file = realpathSync(resolve(positionals[0]!));
  const { link, folder } = fixedLink(file);
  const { output, code } = await runCheck(split < 0 ? [process.execPath, file] : process.argv.slice(split + 1));
  // The check could have changed what the link shows.
  if (git(folder, 'status', '--porcelain')) throw new Error('Files of the repository changed while the check ran, so nothing was recorded.');
  const only = values.only?.map((s) => s.toUpperCase());
  const seen = readSeen(output).filter((s) => !only || only.includes(s.statement.split(' ')[0]!));
  if (!seen.length) throw new Error(`${basename(file)} printed no case${only ? ` of ${only.join(', ')}` : ''}.`);
  // A check that found a difference may end badly. One that found none and ends badly broke off, and what is missing is unknown.
  if (code && !readSeen(output).some((s) => s.holds === false)) throw new Error(`${basename(file)} ended with code ${code}, so nothing was recorded.`);

  const address = values.loom ?? process.env.LOOM_URL ?? 'http://127.0.0.1:4200/mcp';
  const about = { ...(values.proposal && { proposal: values.proposal }) };
  const left: string[] = [];
  for (const id of new Set(seen.map((s) => s.statement.split(' ')[0]!))) {
    const shown = values.proposal ? await ask(address, 'read_proposal', { ...about, scenario: id }) : await ask(address, 'read_scenario', { scenario: id, in_full: true });
    const known: Known | null = shown.statements ? shown : shown.scenarios[0].proposed;
    if (!known) throw new Error(`${values.proposal} does not change what ${id} says.`);
    const { evidence, left_out } = evidenceFrom(id, seen, known, versions, { link, processes: values.process, products: values.product, why_not_production });
    left.push(...left_out);
    for (const e of evidence) console.log(`${id} ${e.statement}: ${e.result}. ${e.observed}`);
    if (!evidence.length || values['dry-run']) continue;
    try {
      const { evidence_level, seen, not_seen_yet } = await ask(address, 'record_evidence', { scenario: id, ...about, evidence });
      console.log(`${id}: recorded. ${seen ?? 'No'} statements are seen as described${evidence_level === 'differs' ? ', and some differ' : ''}${not_seen_yet.length ? `, not seen yet: ${not_seen_yet.join(', ')}` : ''}.`);
    } catch (error) {
      left.push(`${id}: ${(error as Error).message}`);
    }
  }
  if (values['dry-run']) console.log(`Nothing was recorded. The evidence would link to ${link}`);
  if (left.length) console.log(`\nLeft out:\n${left.map((l) => `- ${l}`).join('\n')}`);
  process.exitCode = left.length ? 1 : 0;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 2;
}
