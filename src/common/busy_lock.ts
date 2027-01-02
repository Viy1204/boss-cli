import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SOURCE = 'boss';

function lockFile(): string {
  return join(homedir(), '.recruit-browser', `${SOURCE}.busy.json`);
}

export function acquireBusyLock(command: string): void {
  mkdirSync(join(homedir(), '.recruit-browser'), { recursive: true });
  writeFileSync(
    lockFile(),
    JSON.stringify({
      pid: process.pid,
      command: `boss ${command}`,
      startedAt: Date.now(),
    }),
  );
}

export function releaseBusyLock(): void {
  try {
    unlinkSync(lockFile());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('[boss-cli] 无法删除浏览器占用标记', error);
      process.exitCode = 1;
    }
  }
}
