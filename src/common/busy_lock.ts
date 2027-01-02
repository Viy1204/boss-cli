import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const LOCK_ROOT = join(homedir(), '.recruit-browser');
const file = join(LOCK_ROOT, 'boss.busy.json');

type BusyOwner = { pid: number; command: string; startedAt: number; owner: string };

function readOwners(): BusyOwner[] {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const { pid, command, startedAt, owner, others = [] } = JSON.parse(raw);
  if (!owner) return [];
  return [{ pid, command, startedAt, owner }, ...others];
}

function publish(owners: BusyOwner[], token: string): void {
  const [current, ...others] = owners;
  if (!current) {
    unlinkSync(file);
    return;
  }
  const tmp = file + '.' + token;
  writeFileSync(tmp, JSON.stringify({ ...current, others }), { flag: 'wx', mode: 0o600 });
  try {
    renameSync(tmp, file);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], '占用标记发布和清理均失败：' + error + ' / ' + cleanup, { cause: error });
    }
    throw error;
  }
}

export function acquireBusyLock(command: string, owner: string): void {
  const marker = { pid: process.pid, command: 'boss ' + command, startedAt: Date.now(), owner };
  publish([marker, ...readOwners()], owner);
}

export function releaseBusyLock(owner: string): void {
  try {
    const owners = readOwners();
    const remaining = owners.filter(entry => entry.owner !== owner);
    if (remaining.length !== owners.length) publish(remaining, owner);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    console.error('[boss-cli] 无法更新浏览器占用标记', error);
    process.exitCode = 1;
  }
}
