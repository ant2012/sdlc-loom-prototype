// Builds two versions of a system in containers, and runs the checks on them.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { readSeen, type Arrived, type Run } from './compare.ts';

const exec = promisify(execFile);

/** `project.json` in the folder of a project. Next to it are a Dockerfile and the checks. */
export type Project = {
  /** Address of the Git repository, or a folder. */
  repository: string;
  /** Command that gets one version ready, in the folder with its code. It has the network, the checks do not. */
  prepare: string;
  /** Command that runs one check. `$CHECK` is its file. */
  run: string;
  /** Folder in the container where downloaded libraries stay for the next time. */
  cache?: string;
  /** The checks run once in each setting, with these variables. */
  settings?: Record<string, Record<string, string>>;
  checks: { file: string; statements: string[] }[];
  /** For one run of one check. */
  timeout_seconds?: number;
};

export type Found = { old: string; new: string; runs: Run[]; broken: string[] };

export type Options = { folder: string; project: Project; old?: string; new: string; checks: Project['checks']; jobs?: number; logs: string; say: (text: string) => void };

/** Runs at most `limit` at a time. */
async function some<T>(list: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = [];
  const left = [...list.entries()];
  await Promise.all(Array.from({ length: limit }, async () => { for (let next; (next = left.shift());) results[next[0]] = await next[1](); }));
  return results;
}

/** Runs a command and keeps everything it prints. */
function capture(args: string[], input?: { git: string[] }, seconds?: number): Promise<{ code: number | null; output: string; arrived: Arrived; late: boolean }> {
  return new Promise((done, failed) => {
    const child = spawn('docker', args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let output = '';
    const arrived: Arrived = [];
    const began = performance.now();
    let late = false;
    const timer = seconds && setTimeout(() => { late = true; child.kill(); }, seconds * 1000);
    for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding('utf8').on('data', (text) => { output += text; arrived.push([output.length, (performance.now() - began) / 1000]); });
    if (input) {
      const git = spawn('git', input.git, { stdio: ['ignore', 'pipe', 'inherit'] });
      git.stdout.pipe(child.stdin!);
      git.on('error', failed);
      git.on('close', (code) => { if (code) failed(new Error(`git ${input.git.join(' ')} ended with code ${code}`)); });
    }
    child.on('error', failed);
    child.on('close', (code) => { clearTimeout(timer || undefined); done({ code, output, arrived, late }); });
  });
}

/** Fetches only the two versions. Without an old one, it is the version just before. */
async function fetchVersions(repository: string, folder: string, old: string | undefined, now: string) {
  const git = async (...args: string[]) => (await exec('git', ['-C', folder, ...args])).stdout.trim();
  await exec('git', ['init', '-q', '--bare', folder]);
  const get = async (name: string, depth: number) => {
    await git('fetch', '-q', '--depth', String(depth), repository, name).catch((error) => {
      throw new Error(`${repository} has no version "${name}". Give a whole commit number, a tag, or a branch.\n${error.stderr ?? ''}`);
    });
    return git('rev-parse', 'FETCH_HEAD^{commit}');
  };
  const after = await get(now, old ? 1 : 2);
  const before = old ? await get(old, 1) : await git('rev-parse', `${after}^1`);
  return { before, after };
}

export async function runAll({ folder, project, old, new: now, checks, jobs, logs, say }: Options): Promise<Found> {
  const id = `compare-${randomUUID().slice(0, 8)}`;
  const home = await mkdtemp(join(tmpdir(), 'compare-'));
  const volumes = { old: `${id}-old`, new: `${id}-new` };
  const clean = async () => {
    const running = (await exec('docker', ['ps', '-aq', '--filter', `label=${id}`])).stdout.split('\n').filter(Boolean);
    if (running.length) await exec('docker', ['rm', '-f', ...running]);
    await exec('docker', ['volume', 'rm', '-f', volumes.old, volumes.new]);
    // The layers stay in the build cache, so the next time is quick.
    await exec('docker', ['rmi', '-f', `${id}-image`]).catch(() => {});
    await rm(home, { recursive: true, force: true });
  };
  const stopped = () => { void clean().finally(() => process.exit(130)); };
  process.once('SIGINT', stopped);
  process.once('SIGTERM', stopped);
  try {
    const repository = /^[./]/.test(project.repository) ? resolve(folder, project.repository) : project.repository;
    say('Fetching both versions');
    const code = join(home, 'code.git');
    const found = await fetchVersions(repository, code, old, now);

    say('Building the image');
    const image = `${id}-image`;
    const built = await capture(['build', '-q', '--label', id, '-t', image, folder]);
    if (built.code) throw new Error(`The image could not be built.\n${built.output}`);

    const base = (volume: string) => [
      'run', '--rm', '--init', '--label', id, '-v', `${volume}:/code`, '-v', `${resolve(folder)}:/project:ro`, '-w', '/code',
      ...(project.cache ? ['-v', `compare-cache-${createHash('sha256').update(repository).digest('hex').slice(0, 12)}:${project.cache}`] : []),
    ];
    // One after the other, because both write into the same cache.
    for (const [name, commit] of [['old', found.before], ['new', found.after]] as const) {
      say(`Getting the ${name} version ready: ${commit.slice(0, 10)}`);
      const copied = await capture([...base(volumes[name]), '-i', image, 'tar', '-x'], { git: ['-C', code, 'archive', commit] });
      const ready = copied.code ? copied : await capture([...base(volumes[name]), image, 'sh', '-ec', project.prepare]);
      await writeFile(join(logs, `prepare-${name}.log`), ready.output);
      if (ready.code) throw new Error(`The ${name} version could not be made ready. See ${join(logs, `prepare-${name}.log`)}\n${ready.output.slice(-1500)}`);
    }

    const settings = Object.entries(project.settings ?? { '': {} });
    const plan = checks.flatMap((check) => settings.map(([setting, variables]) => ({ check, setting, variables })));
    const cpus = Number((await exec('docker', ['info', '--format', '{{.NCPU}}'])).stdout) || availableParallelism();
    const limit = jobs ?? Math.max(1, Math.floor(cpus / 2));
    say(`Running ${plan.length * 3} times, ${limit} at once`);
    const broken: string[] = [];
    const one = async ({ check, setting, variables }: (typeof plan)[number], which: 'old' | 'again' | 'new') => {
      const { code: exit, output, arrived, late } = await capture([
        ...base(volumes[which === 'new' ? 'new' : 'old']), '--name', `${id}-${randomUUID().slice(0, 8)}`,
        // The checks work with invented data, and reach nothing outside.
        '--network', 'none', ...Object.entries({ ...variables, CHECK: `/project/${check.file}` }).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image, 'sh', '-c', project.run,
      ], undefined, project.timeout_seconds ?? 300);
      const name = [check.file.replace(/\W+/g, '-'), setting, which].filter(Boolean).join('-');
      await writeFile(join(logs, `${name}.log`), output);
      if (late || exit) {
        const run = { old: 'first run of the old version', again: 'second run of the old version', new: 'new version' }[which];
        broken.push(`${check.file}${setting && `, ${setting}`}, ${run}: ${late ? 'took too long and was stopped' : `ended with code ${exit}`}. See ${name}.log`);
      }
      return readSeen(output, arrived);
    };
    const seen = await some(plan.flatMap((p) => (['old', 'again', 'new'] as const).map((which) => () => one(p, which))), limit);
    return {
      old: found.before, new: found.after, broken: broken.sort(),
      runs: plan.map(({ check, setting }, i) => ({ check: check.file, setting, old: seen[i * 3]!, again: seen[i * 3 + 1]!, new: seen[i * 3 + 2]! })),
    };
  } finally {
    process.off('SIGINT', stopped);
    process.off('SIGTERM', stopped);
    await clean();
  }
}
