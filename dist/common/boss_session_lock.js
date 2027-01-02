import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, rmdirSync, unlinkSync, writeFileSync, } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertBrowserSessionConfig, detachBrowserSession } from '../browser/browser_session.js';
import { unresolvedBrowserState, profileKey, REMOTE_DEBUGGING_PORT } from '../browser/cdp_browser.js';
import { CACHE_DIR, ensureAppDataLayout } from '../config.js';
import { acquireBusyLock, LOCK_ROOT, releaseBusyLock } from './busy_lock.js';
const command = new AsyncLocalStorage();
const legacy = join(CACHE_DIR, 'session.lock');
const hintGuard = join(LOCK_ROOT, 'boss-hint.lock');
export function withBossCommand(name, callback) {
    return command.run(name, callback);
}
function resource(kind, value) {
    const hash = createHash('sha256').update(value).digest('hex');
    return join(LOCK_ROOT, 'boss-' + kind + '-' + hash + '.lock');
}
function lockError(dir, cause) {
    return new Error('Boss 浏览器锁不可用 ' + dir + '。请先确认所有相关任务和浏览器操作已停止，再人工核对遗留锁。' +
        String(cause), { cause });
}
function assertOwned(path, created) {
    const actual = lstatSync(path, { bigint: true });
    if (!created.ino || actual.dev !== created.dev || actual.ino !== created.ino ||
        actual.birthtimeNs !== created.birthtimeNs || actual.isSymbolicLink()) {
        throw new Error('锁身份已改变或无法确认：' + path);
    }
}
function claim(dir) {
    try {
        mkdirSync(dir, { mode: 0o700 });
    }
    catch (error) {
        if (error.code === 'EEXIST')
            return;
        throw lockError(dir, error);
    }
    const created = lstatSync(dir, { bigint: true });
    if (!created.isDirectory())
        throw lockError(dir, '锁目录身份不明');
    const file = join(dir, randomUUID() + '.owner');
    let owner;
    const release = () => {
        assertOwned(dir, created);
        if (owner) {
            assertOwned(file, owner);
            unlinkSync(file);
            assertOwned(dir, created);
        }
        rmdirSync(dir);
    };
    try {
        const fd = openSync(file, 'wx', 0o600);
        try {
            owner = fstatSync(fd, { bigint: true });
            writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
        }
        finally {
            closeSync(fd);
        }
        assertOwned(dir, created);
        assertOwned(file, owner);
    }
    catch (error) {
        try {
            release();
        }
        catch (cleanup) {
            throw new AggregateError([error, cleanup], '浏览器锁创建和回滚均失败：' + error + ' / ' + cleanup, { cause: error });
        }
        throw lockError(dir, error);
    }
    return release;
}
async function updateHint(update) {
    const deadline = Date.now() + 3000;
    for (;;) {
        const release = claim(hintGuard);
        if (release) {
            try {
                update();
            }
            catch (error) {
                try {
                    release();
                }
                catch (cleanup) {
                    throw new AggregateError([error, cleanup], '占用标记更新和解锁均失败：' + error + ' / ' + cleanup, { cause: error });
                }
                throw error;
            }
            release();
            return;
        }
        if (Date.now() >= deadline)
            throw lockError(hintGuard, '占用标记更新中或状态不明');
        await delay(10);
    }
}
export async function withBossSessionLock(callback) {
    const releases = [];
    const owner = randomUUID();
    try {
        try {
            mkdirSync(LOCK_ROOT, { recursive: true, mode: 0o700 });
            if (!lstatSync(LOCK_ROOT).isDirectory())
                throw new Error('锁根目录异常');
        }
        catch (error) {
            throw lockError(LOCK_ROOT, error);
        }
        if (lstatSync(legacy, { throwIfNoEntry: false }))
            throw lockError(legacy, '存在旧版会话锁');
        const userDataDir = assertBrowserSessionConfig();
        const locks = [resource('port', String(REMOTE_DEBUGGING_PORT)), resource('profile', profileKey(userDataDir))];
        for (const dir of locks) {
            const release = claim(dir);
            if (!release)
                throw lockError(dir, '资源已占用或状态不明');
            releases.push(release);
        }
        ensureAppDataLayout();
        await updateHint(() => acquireBusyLock(command.getStore() ?? 'session', owner));
        try {
            assertBrowserSessionConfig(userDataDir);
            return await callback(userDataDir);
        }
        finally {
            try {
                await detachBrowserSession();
            }
            catch (error) {
                console.error('[boss-cli] 断开 CDP 失败，先核对本次操作结果再继续。', error);
                process.exitCode = 1;
            }
            const unresolved = unresolvedBrowserState();
            if (unresolved) {
                releases.length = 0;
                console.error('[boss-cli] ' + unresolved + '保留浏览器锁和占用标记，请停止操作，人工核对进程归属并确认退出后再隔离遗留锁。');
                process.exitCode = 1;
            }
            else {
                try {
                    await updateHint(() => releaseBusyLock(owner));
                }
                catch (error) {
                    console.error('[boss-cli] 无法释放浏览器占用标记，请人工核对', error);
                    process.exitCode = 1;
                }
            }
        }
    }
    finally {
        for (const release of releases.reverse()) {
            try {
                release();
            }
            catch (error) {
                console.error('[boss-cli] 无法释放浏览器锁，请人工核对', error);
                process.exitCode = 1;
            }
        }
    }
}
//# sourceMappingURL=boss_session_lock.js.map