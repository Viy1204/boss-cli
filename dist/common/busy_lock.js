import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const SOURCE = 'boss';
function lockFile() {
    return join(homedir(), '.recruit-browser', `${SOURCE}.busy.json`);
}
export function acquireBusyLock(command) {
    mkdirSync(join(homedir(), '.recruit-browser'), { recursive: true });
    writeFileSync(lockFile(), JSON.stringify({
        pid: process.pid,
        command: `boss ${command}`,
        startedAt: Date.now(),
    }));
}
export function releaseBusyLock() {
    try {
        unlinkSync(lockFile());
    }
    catch (error) {
        if (error.code !== 'ENOENT') {
            console.error('[boss-cli] 无法删除浏览器占用标记', error);
            process.exitCode = 1;
        }
    }
}
//# sourceMappingURL=busy_lock.js.map