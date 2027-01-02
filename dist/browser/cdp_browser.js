import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, } from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { promisify } from 'node:util';
import puppeteer from 'puppeteer-core';
import { BROWSER_USER_DATA_DIR, CACHE_DIR, ensureAppDataLayout } from '../config.js';
const CDP_WEBSOCKET_ENDPOINT_REGEX = /^DevTools listening on (ws:\/\/.*)$/;
const LAUNCH_READY_MS = 30_000;
export const REMOTE_DEBUGGING_PORT = (() => {
    const raw = process.env.BOSS_BROWSER_REMOTE_DEBUGGING_PORT?.trim();
    if (raw) {
        const n = Number.parseInt(raw, 10);
        if (Number.isFinite(n) && n > 0 && n <= 65535)
            return n;
    }
    return 53470;
})();
let spawnedChromeChild = null;
export function clearSpawnedChromeProcessRef() {
    spawnedChromeChild = null;
}
export function resolveHeadlessFromEnv() {
    const own = process.env.BOSS_BROWSER_HEADLESS?.trim().toLowerCase();
    if (own === 'true' || own === '1' || own === 'yes' || own === 'y')
        return true;
    if (own === 'false' || own === '0' || own === 'no' || own === 'n')
        return false;
    const shared = process.env.RECRUIT_BROWSER_HIDDEN?.trim().toLowerCase();
    if (shared === 'true' || shared === '1' || shared === 'yes' || shared === 'y')
        return true;
    if (shared === 'false' || shared === '0' || shared === 'no' || shared === 'n')
        return false;
    return false;
}
const LAUNCH_ARGS_HEADLESS_SCREEN = ['--screen-info={0,0 1920x1080 workAreaBottom=40}'];
async function remoteVersion(port, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctrl.signal, redirect: 'error' });
        if (!res.ok)
            throw new Error('调试端口响应异常，HTTP ' + res.status);
        const data = await res.json();
        if (!data || typeof data !== 'object')
            throw new Error('调试端口响应格式异常');
        return data;
    }
    catch (error) {
        if (error.cause?.code === 'ECONNREFUSED')
            return;
        throw new Error('无法核实调试端口状态，请手动退出原浏览器后重试。' + error, { cause: error });
    }
    finally {
        clearTimeout(timer);
    }
}
function headlessMode(version) {
    const ua = version?.['User-Agent'];
    return typeof ua === 'string' ? /HeadlessChrome/i.test(ua) : null;
}
export async function probeRemoteHeadless(port = REMOTE_DEBUGGING_PORT, timeoutMs = 800) {
    try {
        return headlessMode(await remoteVersion(port, timeoutMs));
    }
    catch {
        return null;
    }
}
export function profileKey(dir) {
    if (process.platform === 'darwin')
        return dir.normalize('NFD').toLowerCase();
    return process.platform === 'win32' ? dir.toLowerCase() : dir;
}
function digest(value) {
    return createHash('sha256').update(value).digest('hex');
}
function registration() {
    return path.join(CACHE_DIR, 'boss-browser-' + digest(String(REMOTE_DEBUGGING_PORT)) + '.sha256');
}
function identityError() {
    return new Error('无法核实端口上的浏览器与当前数据目录属于同一受管实例，已停止。' +
        '请恢复启动时的端口和数据目录，或手动退出原浏览器后重试。');
}
function endpoint(ws) {
    const prefix = 'ws://127.0.0.1:' + REMOTE_DEBUGGING_PORT + '/devtools/browser/';
    if (typeof ws !== 'string' || !ws.startsWith(prefix) ||
        !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(ws.slice(prefix.length))) {
        throw identityError();
    }
    return ws;
}
function binding(userDataDir, ws) {
    return digest(JSON.stringify([REMOTE_DEBUGGING_PORT, profileKey(userDataDir), ws]));
}
function registerBrowser(userDataDir, ws) {
    const file = registration();
    const temp = file + '.' + randomUUID();
    const fd = openSync(temp, 'wx', 0o600);
    try {
        try {
            writeFileSync(fd, binding(userDataDir, ws));
        }
        finally {
            closeSync(fd);
        }
        renameSync(temp, file);
    }
    catch (error) {
        try {
            unlinkSync(temp);
        }
        catch (cleanup) {
            throw new AggregateError([error, cleanup], '登记和清理均失败：' + error + ' / ' + cleanup, { cause: error });
        }
        throw error;
    }
}
async function managedBrowser(userDataDir) {
    const version = await remoteVersion(REMOTE_DEBUGGING_PORT, 800);
    if (!version)
        return;
    const ws = endpoint(version.webSocketDebuggerUrl);
    let saved;
    try {
        saved = readFileSync(registration(), 'utf8');
    }
    catch (error) {
        if (error.code === 'ENOENT')
            throw identityError();
        throw error;
    }
    if (saved !== binding(userDataDir, ws))
        throw identityError();
    return { ws, version };
}
export async function probeManagedHeadless(userDataDir) {
    const current = await managedBrowser(userDataDir);
    if (!current)
        return null;
    const mode = headlessMode(current.version);
    if (mode === null)
        throw identityError();
    return mode;
}
let failedConnection;
let unresolvedLaunch;
export function unresolvedBrowserState() {
    if (unresolvedLaunch)
        return unresolvedLaunch;
    if (failedConnection?.connected)
        return '上次断开失败且 CDP 仍连接。';
    failedConnection = undefined;
}
export async function endBrowserConnection(browser, close) {
    try {
        if (close)
            await browser.close();
        else
            await browser.disconnect();
    }
    catch (error) {
        if (browser.connected)
            failedConnection = browser;
        throw error;
    }
}
export async function closeRemoteBrowser(userDataDir) {
    const current = await managedBrowser(userDataDir);
    if (!current)
        return false;
    const browser = await puppeteer.connect({ browserWSEndpoint: current.ws });
    await endBrowserConnection(browser, true);
    unlinkSync(registration());
    return true;
}
function exited(proc) {
    if (typeof proc !== 'number')
        return !proc.pid || proc.exitCode != null || proc.signalCode != null;
    try {
        process.kill(proc, 0);
        return false;
    }
    catch (error) {
        if (error.code === 'ESRCH')
            return true;
        throw error;
    }
}
async function endFailedLaunchConnection(browser, close) {
    let timer;
    try {
        await Promise.race([
            endBrowserConnection(browser, close),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(close ? '等待关闭浏览器超时' : '等待断开 CDP 超时')), 2000);
            }),
        ]);
    }
    finally {
        clearTimeout(timer);
    }
}
async function abortLaunch(proc, cause, browser) {
    clearSpawnedChromeProcessRef();
    const errors = [];
    if (browser) {
        try {
            await endFailedLaunchConnection(browser, true);
        }
        catch (error) {
            errors.push(error);
            if (browser.connected) {
                try {
                    await endFailedLaunchConnection(browser, false);
                }
                catch (disconnect) {
                    errors.push(disconnect);
                    if (browser.connected)
                        failedConnection = browser;
                }
            }
        }
    }
    if (typeof proc !== 'number' && !exited(proc)) {
        try {
            if (!proc.kill())
                throw new Error('未能终止浏览器进程 ' + proc.pid);
        }
        catch (error) {
            errors.push(error);
        }
    }
    const pid = typeof proc === 'number' ? proc : proc.pid;
    try {
        for (let i = 0; !exited(proc); i++) {
            if (i === 60)
                throw new Error('等待浏览器进程退出超时，PID ' + pid);
            await new Promise(resolve => setTimeout(resolve, 50));
        }
    }
    catch (error) {
        errors.push(error);
        unresolvedLaunch = '上次启动失败，未确认浏览器进程退出（PID ' + pid + '）。';
        if (typeof proc !== 'number') {
            try {
                proc.unref();
                proc.stdout?.destroy();
                proc.stderr?.destroy();
            }
            catch (cleanup) {
                errors.push(cleanup);
            }
        }
    }
    if (errors.length) {
        const cleanup = errors.length === 1 ? errors[0] : new AggregateError(errors, errors.join(' / '));
        throw new AggregateError([cause, cleanup], '浏览器启动和清理均失败：' + cause + ' / ' + cleanup, { cause });
    }
    throw cause;
}
function waitForDevToolsWebSocketUrl(proc, userDataDir, timeoutMs) {
    const streams = [proc.stdout, proc.stderr].filter((s) => s != null);
    if (streams.length === 0) {
        return Promise.reject(new Error('浏览器子进程无 stdout/stderr，无法获取 CDP 地址'));
    }
    return new Promise((resolve, reject) => {
        const rls = [];
        let settled = false;
        let timer;
        const cleanup = () => {
            for (const rl of rls) {
                try {
                    rl.close();
                }
                catch (error) {
                    console.error("[boss-cli] 关闭浏览器启动日志流失败", error);
                }
            }
            rls.length = 0;
        };
        const finish = (fn) => {
            if (settled)
                return;
            settled = true;
            if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
            }
            proc.off('exit', onExit);
            proc.off('error', onProcError);
            cleanup();
            fn();
        };
        timer = setTimeout(() => {
            finish(() => {
                reject(new Error(`等待 Chrome 输出 DevTools 地址超时（${timeoutMs}ms）`));
            });
        }, timeoutMs);
        const onExit = (code) => {
            finish(() => {
                reject(new Error(code === 0
                    ? `浏览器进程立即以代码 0 退出：user-data-dir「${userDataDir}」可能正被另一只「无远程调试端口」的 Chrome 持有（Chrome 单例锁会让我们 spawn 的新进程把命令行交还给它后立刻退出）。请关闭占用该目录的 Chrome 窗口后重试。`
                    : `浏览器进程在就绪前退出（代码 ${code ?? 'unknown'}）`));
            });
        };
        const onProcError = (err) => {
            finish(() => {
                reject(err);
            });
        };
        const onLine = (line) => {
            const m = line.trim().match(CDP_WEBSOCKET_ENDPOINT_REGEX);
            if (m?.[1]) {
                finish(() => {
                    resolve(m[1]);
                });
            }
        };
        proc.once('exit', onExit);
        proc.once('error', onProcError);
        for (const s of streams) {
            const rl = readline.createInterface(s);
            rls.push(rl);
            rl.on('line', onLine);
        }
    });
}
const execFileAsync = promisify(execFile);
export function toWindowsCommandLine(exe, args) {
    const quote = (s) => {
        if (s.length > 0 && !/[\s"]/.test(s))
            return s;
        let out = '"';
        let pendingBackslashes = 0;
        for (const ch of s) {
            if (ch === '\\') {
                pendingBackslashes++;
                continue;
            }
            if (ch === '"') {
                out += '\\'.repeat(pendingBackslashes * 2 + 1) + '"';
                pendingBackslashes = 0;
                continue;
            }
            out += '\\'.repeat(pendingBackslashes) + ch;
            pendingBackslashes = 0;
        }
        return out + '\\'.repeat(pendingBackslashes * 2) + '"';
    };
    return [exe, ...args].map(quote).join(' ');
}
export function shouldBreakawayFromJob() {
    if (process.platform !== 'win32')
        return false;
    const v = process.env.BOSS_SPAWN_BREAKAWAY?.trim().toLowerCase();
    return !(v === 'false' || v === '0' || v === 'no' || v === 'n');
}
class WmiCreationFailed extends Error {
}
export async function spawnViaWmi(commandLine, powershellExe = 'powershell.exe') {
    let stdout;
    try {
        ({ stdout } = await execFileAsync(powershellExe, [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create ' +
                '-Arguments @{CommandLine=$env:BOSS_SPAWN_CMDLINE}; ' +
                'if ($null -eq $r.ReturnValue) { exit 1 }; if ($r.ReturnValue -ne 0) { exit 42 }; $r.ProcessId',
        ], {
            env: { ...process.env, BOSS_SPAWN_CMDLINE: commandLine },
            timeout: 15_000,
            windowsHide: true,
        }));
    }
    catch (e) {
        const error = e;
        if (error.code !== 42 && !error.syscall?.startsWith('spawn ')) {
            throw new Error('未能确认 WMI 是否已创建浏览器，已停止启动。' + e, { cause: e });
        }
        throw new WmiCreationFailed(`经 WMI 启动浏览器失败（${e instanceof Error ? e.message : String(e)}）。` +
            'WMI 用于让浏览器脱离调用方的 Job Object，否则 CLI 一退出 Chrome 就被连带杀掉、登录态丢失。' +
            '若本机禁用了 WMI/PowerShell，可显式设 BOSS_SPAWN_BREAKAWAY=false 退回普通启动（届时 #43 会复现）。');
    }
    const pid = Number(stdout.trim());
    if (!/^\d+$/.test(stdout.trim()) || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0xffffffff) {
        throw new Error(`WMI 已受理启动请求但未返回有效 PID（stdout: ${JSON.stringify(stdout)}）。`);
    }
    return pid;
}
export function warnBreakawayUnavailable(cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    console.error([
        '',
        '='.repeat(72),
        '⚠️  浏览器无法脱离调用方的 Job Object —— 已退回普通启动方式',
        '='.repeat(72),
        `原因：${reason}`,
        '',
        '影响：从 AI Agent 宿主调用时，本条命令结束后 Chrome 可能被连带杀掉，',
        '      profile 会留下 exit_type: Crashed，会话级登录态丢失、需要重新扫码。',
        '      高频重登本身就是平台风控信号（见 recruiting-copilot#43）。',
        '',
        '常见成因：本机策略拒绝了 WMI 创建进程（Invoke-CimMethod Win32_Process Create',
        '          返回 ReturnValue=2），或 PowerShell 被禁用。自查：',
        `          powershell -NoProfile -Command "(Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine='cmd.exe /c exit'}).ReturnValue"`,
        '          返回 0 表示可用；2 表示被拒。',
        '',
        '缓解：把 login / 业务动作 / shutdown 放进同一次调用，收尾用 boss shutdown 干净退出。',
        '      确认本机就是起不来、不想再看这条告警：设 BOSS_SPAWN_BREAKAWAY=false。',
        '='.repeat(72),
        '',
    ].join('\n'));
}
async function verifyWmiListener(pid, ws) {
    let stdout;
    try {
        ({ stdout } = await execFileAsync('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-Command',
            'Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort ' + REMOTE_DEBUGGING_PORT +
                ' -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess',
        ], { timeout: 15_000, windowsHide: true }));
    }
    catch (error) {
        throw new Error('无法核实监听进程，请手动退出原浏览器并检查 Get-NetTCPConnection 权限。' + error, { cause: error });
    }
    if (stdout.trim() !== String(pid) ||
        (await remoteVersion(REMOTE_DEBUGGING_PORT, 800))?.webSocketDebuggerUrl !== ws) {
        throw identityError();
    }
}
async function waitForRemoteDebuggingWsEndpoint(pid, userDataDir, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const version = await remoteVersion(REMOTE_DEBUGGING_PORT, 800);
        if (version) {
            const ws = endpoint(version.webSocketDebuggerUrl);
            await verifyWmiListener(pid, ws);
            return ws;
        }
        if (exited(pid)) {
            throw new Error(`浏览器进程在就绪前退出：user-data-dir「${userDataDir}」可能正被另一只「无远程调试端口」的 Chrome 持有（Chrome 单例锁会让新进程把命令行交还给它后立刻退出）。请关闭占用该目录的 Chrome 窗口后重试。`);
        }
        await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`等待浏览器在端口 ${REMOTE_DEBUGGING_PORT} 就绪超时（${timeoutMs}ms，PID ${pid}）。`);
}
function findLocalChromiumExecutable() {
    const candidates = [];
    if (process.platform === 'win32') {
        const local = process.env.LOCALAPPDATA;
        const pf = process.env.PROGRAMFILES;
        const pf86 = process.env['PROGRAMFILES(X86)'];
        if (local) {
            candidates.push(path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'));
        }
        if (pf) {
            candidates.push(path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'));
            candidates.push(path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
        }
        if (pf86) {
            candidates.push(path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'));
            candidates.push(path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
        }
    }
    else if (process.platform === 'darwin') {
        candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium');
    }
    else {
        candidates.push('/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge');
    }
    for (const p of candidates) {
        if (existsSync(p))
            return p;
    }
    return undefined;
}
export const LAUNCH_ARGS_LESS_AUTOMATION = [
    '--disable-infobars',
];
export const LAUNCH_ARGS_ALLOW_ALL_CORS = [
    '--disable-web-security',
    '--allow-running-insecure-content',
];
export function defaultViewportFromEnv() {
    const w = Number.parseInt(process.env.BOSS_BROWSER_VIEWPORT_WIDTH?.trim() ?? '', 10);
    const h = Number.parseInt(process.env.BOSS_BROWSER_VIEWPORT_HEIGHT?.trim() ?? '', 10);
    return {
        width: Number.isFinite(w) && w > 0 ? w : 1280,
        height: Number.isFinite(h) && h > 0 ? h : 1200,
    };
}
function launchViewportFromEnv() {
    const rawW = process.env.BOSS_BROWSER_VIEWPORT_WIDTH?.trim() ?? '';
    const rawH = process.env.BOSS_BROWSER_VIEWPORT_HEIGHT?.trim() ?? '';
    if (!rawW && !rawH) {
        return null;
    }
    return defaultViewportFromEnv();
}
function checkWindowsPath(dir) {
    if (process.platform === 'win32' &&
        dir.split(/[\\/]/).some(part => part !== '.' && part !== '..' && /[. ]$/.test(part))) {
        throw new Error('浏览器数据目录含尾点或尾空格，请使用无歧义的路径。');
    }
}
export function resolveUserDataDir(override) {
    const configured = override?.trim() ? override : process.env.BOSS_BROWSER_USER_DATA_DIR;
    if (configured?.trim())
        checkWindowsPath(configured);
    let dir = path.resolve(configured?.trim() || BROWSER_USER_DATA_DIR);
    const missing = [];
    while (!lstatSync(dir, { throwIfNoEntry: false })) {
        const parent = path.dirname(dir);
        if (parent === dir)
            throw new Error('无法定位浏览器数据目录的根路径');
        missing.unshift(path.basename(dir));
        dir = parent;
    }
    if (!statSync(dir).isDirectory())
        throw new Error('浏览器数据目录路径被文件占用：' + dir);
    const resolved = path.join(realpathSync.native(dir), ...missing);
    checkWindowsPath(resolved);
    return resolved;
}
export async function connectBrowser(options = {}) {
    const unresolved = unresolvedBrowserState();
    if (unresolved)
        throw new Error(unresolved + '请停止操作并人工核对浏览器锁。');
    const executablePath = options.executablePath?.trim() ||
        process.env.CHROME_PATH?.trim() ||
        process.env.PUPPETEER_EXECUTABLE_PATH?.trim() ||
        findLocalChromiumExecutable();
    const userDataDir = resolveUserDataDir(options.userDataDir);
    if (!process.env.BOSS_BROWSER_USER_DATA_DIR?.trim())
        ensureAppDataLayout();
    const profileDirectory = options.profileDirectory?.trim() || process.env.BOSS_BROWSER_PROFILE_DIRECTORY?.trim();
    if (!executablePath) {
        throw new Error('未找到本机 Chrome/Edge：请设置 CHROME_PATH / PUPPETEER_EXECUTABLE_PATH（可执行文件路径）。');
    }
    const headless = options.headless ?? resolveHeadlessFromEnv();
    const allowAllCors = options.allowAllCors ?? process.env.BOSS_BROWSER_ALLOW_ALL_CORS === 'true';
    const disableGpu = process.env.BOSS_BROWSER_DISABLE_GPU === 'true';
    clearSpawnedChromeProcessRef();
    const current = await managedBrowser(userDataDir);
    if (current) {
        return await puppeteer.connect({
            browserWSEndpoint: current.ws,
            defaultViewport: launchViewportFromEnv(),
        });
    }
    const disableWasm = process.env.BOSS_BROWSER_DISABLE_WASM === 'true' || process.env.BOSS_BROWSER_DISABLE_WASM === '1';
    const userArgs = [
        ...LAUNCH_ARGS_LESS_AUTOMATION,
        '--hide-crash-restore-bubble',
        ...(headless ? LAUNCH_ARGS_HEADLESS_SCREEN : []),
        ...(disableGpu ? ['--disable-gpu'] : []),
        ...(disableWasm ? ['--js-flags=--noexpose_wasm'] : []),
        ...(allowAllCors ? LAUNCH_ARGS_ALLOW_ALL_CORS : []),
        ...(profileDirectory ? [`--profile-directory=${profileDirectory}`] : []),
    ];
    let chromeArgs = puppeteer
        .defaultArgs({
        browser: 'chrome',
        userDataDir,
        headless,
        args: userArgs,
    })
        .filter((a) => a !== '--enable-automation' && a !== 'about:blank' && a !== 'data:,');
    if (!chromeArgs.some((a) => a.startsWith('--remote-debugging-'))) {
        chromeArgs.push(`--remote-debugging-port=${REMOTE_DEBUGGING_PORT}`);
    }
    let breakawayPid;
    if (shouldBreakawayFromJob()) {
        try {
            breakawayPid = await spawnViaWmi(toWindowsCommandLine(executablePath, chromeArgs));
        }
        catch (error) {
            if (!(error instanceof WmiCreationFailed)) {
                unresolvedLaunch = '上次启动的 WMI 创建结果不明，未确认浏览器进程退出。';
                throw error;
            }
            warnBreakawayUnavailable(error);
        }
    }
    const proc = breakawayPid ?? spawn(executablePath, chromeArgs, {
        detached: true,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let browser;
    try {
        let wsUrl;
        if (typeof proc === 'number') {
            wsUrl = await waitForRemoteDebuggingWsEndpoint(proc, userDataDir, LAUNCH_READY_MS);
        }
        else {
            spawnedChromeChild = proc;
            wsUrl = endpoint(await waitForDevToolsWebSocketUrl(proc, userDataDir, LAUNCH_READY_MS));
            // proc.unref() 不释放 stdio，管道还必须排空并单独 unref。
            for (const stream of [proc.stdout, proc.stderr]) {
                stream.resume();
                stream.unref();
            }
            if (exited(proc))
                throw new Error('浏览器进程在连接前退出。');
            proc.unref();
        }
        browser = await puppeteer.connect({
            browserWSEndpoint: wsUrl,
            defaultViewport: launchViewportFromEnv(),
        });
        registerBrowser(userDataDir, wsUrl);
        return browser;
    }
    catch (error) {
        return abortLaunch(proc, error, browser);
    }
}
export function resolveNoForegroundFromEnv() {
    const v = process.env.BOSS_BROWSER_NO_FOREGROUND?.trim().toLowerCase();
    if (v === 'false' || v === '0' || v === 'no' || v === 'n')
        return false;
    return true;
}
export function decideBringToFront(windowState, noForeground) {
    if (noForeground)
        return 'skipped-env';
    if (windowState === 'minimized')
        return 'skipped-minimized';
    return 'raised';
}
export async function bringToFrontUnlessMinimized(page) {
    const noForeground = resolveNoForegroundFromEnv();
    let windowState;
    if (!noForeground) {
        const cdp = await page.createCDPSession();
        try {
            ({ windowState } = (await cdp.send('Browser.getWindowForTarget')).bounds);
        }
        finally {
            await cdp.detach();
        }
    }
    const outcome = decideBringToFront(windowState, noForeground);
    if (outcome === 'raised')
        await page.bringToFront();
    return outcome;
}
export async function withWindowVisible(page, fn) {
    const cdp = await page.createCDPSession();
    let windowId;
    let wasMinimized;
    try {
        const info = await cdp.send('Browser.getWindowForTarget');
        windowId = info.windowId;
        wasMinimized = info.bounds.windowState === 'minimized';
        if (wasMinimized) {
            await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
        }
    }
    catch (e) {
        await cdp.detach();
        throw e;
    }
    try {
        return await fn();
    }
    finally {
        try {
            if (wasMinimized) {
                await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
            }
        }
        finally {
            await cdp.detach();
        }
    }
}
export async function createPageCDPSession(page) {
    return page.createCDPSession();
}
//# sourceMappingURL=cdp_browser.js.map