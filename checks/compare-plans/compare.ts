/**
 * Do two versions of the service make the same plans? See README.md.
 *
 *   node checks/compare-plans/compare.ts OLD NEW FILE...
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PlanDay, Played, Upgrade } from './play.ts';

const PLAYER = join(import.meta.dirname, 'play.ts');
const DAYS_SHOWN = 12;
const MAX_OUTPUT = 2 ** 30;

const run = (command: string, args: string[]) => execFileSync(command, args, { maxBuffer: MAX_OUTPUT, stdio: ['ignore', 'pipe', 'inherit'] });

/** The stage folder that `side` names: a folder, a commit (its newest stage) or `commit:stage-N`. */
function folderOf(side: string, scratch: string): string {
  if (existsSync(join(side, 'src/state.ts'))) return side;
  const root = run('git', ['rev-parse', '--show-toplevel']).toString().trim();
  const [commit, named] = side.split(':');
  const stages = run('git', ['-C', root, 'ls-tree', '-d', '--name-only', commit]).toString().split('\n').filter((name) => /^stage-\d+$/.test(name));
  const stage = named ?? stages.sort((a, b) => Number(a.slice(6)) - Number(b.slice(6))).at(-1);
  if (!stage || !stages.includes(stage)) throw new Error(`${side} has no ${named ?? 'stage folder'}`);
  const into = mkdtempSync(join(scratch, 'side-'));
  const archive = join(into, 'src.tar');
  run('git', ['-C', root, 'archive', `--output=${archive}`, commit, `${stage}/src`]);
  run('tar', ['-xf', archive, '-C', into]);
  return join(into, stage);
}

function play(side: string, folder: string, file: string): Played {
  try {
    return JSON.parse(run(process.execPath, [PLAYER, folder, file]).toString());
  } catch {
    throw new Error(`${side} could not play ${file}`); // play.ts has said why
  }
}

const textOf = (u: Upgrade) => `${u.deployment_id} ${u.ecosystem}/${u.package} ${u.version}`;
const inOrder = ({ upgrades }: PlanDay) => upgrades.map(textOf).join('\n');
const sorted = ({ upgrades }: PlanDay) => upgrades.map(textOf).sort().join('\n');

const closed = ({ plans }: Played) => plans.reduce((sum, plan) => sum + plan.closed, 0);
const number = (value: number) => Math.round(value).toLocaleString('en-US');
const change = (old: number, now: number) => (old === now ? 'same' : `${now > old ? '+' : ''}${((100 * (now - old)) / old).toFixed(2)}%`);

function times({ plans }: Played): string {
  const ms = plans.map((plan) => plan.ms).sort((a, b) => a - b);
  const slowest = plans.find((plan) => plan.ms === ms.at(-1))!;
  return `slowest ${ms.at(-1)!.toFixed(0)} ms (day ${slowest.day}), p99 ${ms[Math.ceil(ms.length * 0.99) - 1].toFixed(0)} ms`;
}

/** Prints how the two sides differ on a file. True when every plan is the same, in the same order. */
function report(file: string, old: Played, now: Played): boolean {
  if (old.plans.length === 0 || old.plans.length !== now.plans.length) throw new Error(`${file}: ${old.plans.length} and ${now.plans.length} plans`);
  const pairs = old.plans.map((plan, i) => [plan, now.plans[i]] as const);
  const others = pairs.filter(([a, b]) => sorted(a) !== sorted(b)).map(([{ day }]) => day);
  const reordered = pairs.filter(([a, b]) => sorted(a) === sorted(b) && inOrder(a) !== inOrder(b)).length;
  const days = others.slice(0, DAYS_SHOWN).join(', ') + (others.length > DAYS_SHOWN ? ', ...' : '');
  console.log(file);
  console.log(`  another plan    ${others.length} of ${pairs.length} days${others.length > 0 ? `: ${days}` : ''}`);
  if (reordered > 0) console.log(`  another order   ${reordered} days, with the same upgrades`);
  console.log(`  weight closed   ${number(closed(old))} -> ${number(closed(now))}  ${change(closed(old), closed(now))}`);
  if (old.loss !== null) console.log(`  loss            ${number(old.loss)} -> ${number(now.loss!)}  ${change(old.loss, now.loss!)}`);
  console.log(`  time, old       ${times(old)}\n  time, new       ${times(now)}`);
  return others.length === 0 && reordered === 0;
}

const [oldSide, newSide, ...files] = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: node checks/compare-plans/compare.ts OLD NEW FILE...');
  process.exit(2);
}
const scratch = mkdtempSync(join(tmpdir(), 'compare-plans-'));
try {
  const [old, now] = [oldSide, newSide].map((side) => folderOf(side, scratch));
  let same = true;
  for (const file of files) if (!report(file, play(oldSide, old, file), play(newSide, now, file))) same = false;
  console.log(same ? 'SAME PLANS' : 'OTHER PLANS');
  process.exitCode = same ? 0 : 1;
} catch (error) {
  console.error(`NOT COMPARED: ${(error as Error).message.split('\n')[0]}`);
  process.exitCode = 2;
} finally {
  rmSync(scratch, { recursive: true });
}
