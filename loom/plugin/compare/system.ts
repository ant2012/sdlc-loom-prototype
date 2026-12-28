// Starts a whole system in one version after the other, and runs the same checks on each.
// For systems of several services, or that are published ready to run.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readSeen, settle, type Arrived, type Run, type Seen } from './compare.ts';
import type { Found } from './docker.ts';

/** `project.json` of such a system. The commands run in its folder, on this computer, with `$VERSION` and a `$COMPOSE_PROJECT_NAME` of their own. */
export type System = {
  /** The version that the company runs. */
  version: string;
  /** Starts `$VERSION` with fresh data, and ends when it is ready. */
  start: string;
  /** Removes what `start` made, with its data. */
  stop: string;
  /** Runs one check. `$CHECK` is its file. */
  run: string;
  checks: { file: string; statements?: string[] }[];
  /** Patterns of texts that are new every time, such as order numbers. */
  new_every_time?: string[];
  /** For one run of one check. */
  timeout_seconds?: number;
};

type Options = { folder: string; system: System; old?: string; new: string; checks: System['checks']; logs: string; say: (text: string) => void };

export async function runSystem({ folder, system, old = system.version, new: now, checks, logs, say }: Options): Promise<Found> {
  if (old === now) throw new Error(`Both versions are ${now}.`);
  // Its own name, so that a system somebody already runs is never touched. If that one holds the ports, starting fails.
  const name = `compare-${randomUUID().slice(0, 8)}`;
  let running: number | undefined;

  const run = (command: string, version: string, seconds: number, check = '') => new Promise<{ code: number | null; output: string; arrived: Arrived; late: boolean }>((done, failed) => {
    const child = spawn('sh', ['-ec', command], { cwd: folder, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VERSION: version, COMPOSE_PROJECT_NAME: name, CHECK: check } });
    running = child.pid;
    let output = '';
    const arrived: Arrived = [];
    const began = performance.now();
    let late = false;
    // The command starts others, so all of them are stopped.
    const timer = setTimeout(() => { late = true; process.kill(-child.pid!, 'SIGKILL'); }, seconds * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { output += text; arrived.push([output.length, (performance.now() - began) / 1000]); });
    child.on('error', (error) => { clearTimeout(timer); failed(error); });
    child.on('close', (code) => { clearTimeout(timer); running = undefined; done({ code, output, arrived, late }); });
  });
  const stop = async (version: string) => {
    const { code, output } = await run(system.stop, version, 300);
    if (code) throw new Error(`Version ${version} could not be removed. Its containers begin with ${name}.\n${output.slice(-1500)}`);
  };

  let version = old;
  const stopped = () => {
    if (running) try { process.kill(-running, 'SIGKILL'); } catch { /* It just ended. */ }
    void stop(version).catch((error) => console.error(error.message)).finally(() => process.exit(130));
  };
  process.once('SIGINT', stopped);
  process.once('SIGTERM', stopped);
  try {
    const broken: string[] = [];
    const seen: Record<'old' | 'again' | 'new', Seen[][]> = { old: [], again: [], new: [] };
    // Each time from the start, so that every run finds the same data.
    for (const [which, which_version, about] of [['old', old, 'first run of the old version'], ['again', old, 'second run of the old version'], ['new', now, 'new version']] as const) {
      version = which_version;
      say(`Starting ${version}, for the ${about}`);
      try {
        const started = await run(system.start, version, 1800);
        await writeFile(join(logs, `start-${which}.log`), started.output);
        if (started.code !== 0) throw new Error(`Version ${version} did not start. See ${join(logs, `start-${which}.log`)}\n${started.output.slice(-1500)}`);
        for (const { file } of checks) {
          say(`  ${file}`);
          const { code, output, arrived, late } = await run(system.run, version, system.timeout_seconds ?? 600, file);
          const log = `${file.replace(/\W+/g, '-')}-${which}.log`;
          await writeFile(join(logs, log), output);
          const lines = readSeen(output, arrived);
          // A check that judges ends badly when a statement is not true. That is an answer, and it did not break off.
          if (late || (code && !lines.some((l) => l.holds === false))) broken.push(`${file}, ${about}: ${late ? 'took too long and was stopped' : `ended with code ${code}`}. See ${log}`);
          seen[which].push(settle(lines, system.new_every_time ?? []));
        }
      } finally {
        await stop(version);
      }
    }
    const runs: Run[] = checks.map(({ file }, i) => ({ check: file, setting: '', old: seen.old[i]!, again: seen.again[i]!, new: seen.new[i]! }));
    return { old, new: now, runs, broken: broken.sort() };
  } finally {
    process.off('SIGINT', stopped);
    process.off('SIGTERM', stopped);
  }
}
