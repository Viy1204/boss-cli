import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { promisify } from 'node:util';
import puppeteer, {
  type Browser,
  type CDPSession,
  type Page,
} from 'puppeteer-core';
import { BROWSER_USER_DATA_DIR, ensureAppDataLayout } from '../config.js';

const CDP_WEBSOCKET_ENDPOINT_REGEX = /^DevTools listening on (ws:\/\/.*)$/;

const LAUNCH_READY_MS = 30_000;

export const REMOTE_DEBUGGING_PORT: number = (() => {
  const raw = process.env.BOSS_BROWSER_REMOTE_DEBUGGING_PORT?.trim();
  if (raw) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0 && n <= 65535) return n;
  }
  return 53470;
})();

let spawnedChromeChild: ChildProcess | null = null;

export function clearSpawnedChromeProcessRef(): void {
  spawnedChromeChild = null;
}

export function resolveHeadlessFromEnv(): boolean {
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

const LAUNCH_ARGS_HEADLESS_SCREEN = [
  '--screen-info={0,0 1920x1080 workAreaBottom=40}',
] as const;

export async function probeRemoteHeadless(
  port: number = REMOTE_DEBUGGING_PORT,
  timeoutMs = 800,
): Promise<boolean | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { 'User-Agent'?: string };
    const ua = data['User-Agent'];
    return typeof ua === 'string' ? /HeadlessChrome/i.test(ua) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function closeRemoteBrowser(
  port: number = REMOTE_DEBUGGING_PORT,
): Promise<boolean> {
  const wsUrl = await probeRemoteDebuggingWsEndpoint(port, 800);
  if (!wsUrl) return false;
  try {
    const browser = await puppeteer.connect({ browserWSEndpoint: wsUrl });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

async function probeRemoteDebuggingWsEndpoint(
  port: number,
  timeoutMs: number,
): Promise<string | undefined> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { webSocketDebuggerUrl?: string };
    const ws = data.webSocketDebuggerUrl;
    return typeof ws === 'string' && ws.length > 0 ? ws : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function abortLaunch(proc: ChildProcess, cause: unknown): never {
  clearSpawnedChromeProcessRef();
  if (proc.pid && proc.exitCode === null && proc.signalCode === null) {
    try {
      if (!proc.kill()) throw new Error('未能终止浏览器进程 ' + proc.pid);
    } catch (error) {
      throw new AggregateError([cause, error], '浏览器启动和清理均失败', {
        cause,
      });
    }
  }
  throw cause;
}

function waitForDevToolsWebSocketUrl(
  proc: ChildProcess,
  userDataDir: string,
  timeoutMs: number,
): Promise<string> {
  const streams = [proc.stdout, proc.stderr].filter(
    (s): s is NonNullable<typeof s> => s != null,
  );
  if (streams.length === 0) {
    return Promise.reject(
      new Error('浏览器子进程无 stdout/stderr，无法获取 CDP 地址'),
    );
  }

  return new Promise((resolve, reject) => {
    const rls: readline.Interface[] = [];
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      for (const rl of rls) {
        try {
          rl.close();
        } catch (error) {
          console.error('[boss-cli] 关闭浏览器启动日志流失败', error);
        }
      }
      rls.length = 0;
    };

    const finish = (fn: () => void) => {
      if (settled) return;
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
        reject(
          new Error(`等待 Chrome 输出 DevTools 地址超时（${timeoutMs}ms）`),
        );
      });
    }, timeoutMs);

    const onExit = (code: number | null) => {
      finish(() => {
        reject(
          new Error(
            code === 0
              ? `浏览器进程立即以代码 0 退出：user-data-dir「${userDataDir}」可能正被另一只「无远程调试端口」的 Chrome 持有（Chrome 单例锁会让我们 spawn 的新进程把命令行交还给它后立刻退出）。请关闭占用该目录的 Chrome 窗口后重试。`
              : `浏览器进程在就绪前退出（代码 ${code ?? 'unknown'}）`,
          ),
        );
      });
    };

    const onProcError = (err: Error) => {
      finish(() => {
        reject(err);
      });
    };

    const onLine = (line: string) => {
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

export function toWindowsCommandLine(
  exe: string,
  args: readonly string[],
): string {
  const quote = (s: string): string => {
    if (s.length > 0 && !/[\s"]/.test(s)) return s;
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

export function shouldBreakawayFromJob(): boolean {
  if (process.platform !== 'win32') return false;
  const v = process.env.BOSS_SPAWN_BREAKAWAY?.trim().toLowerCase();
  return !(v === 'false' || v === '0' || v === 'no' || v === 'n');
}

export async function spawnViaWmi(
  commandLine: string,
  powershellExe = 'powershell.exe',
): Promise<number> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      powershellExe,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create ' +
          '-Arguments @{CommandLine=$env:BOSS_SPAWN_CMDLINE}; ' +
          'if ($r.ReturnValue -ne 0) { exit 1 }; $r.ProcessId',
      ],
      {
        env: { ...process.env, BOSS_SPAWN_CMDLINE: commandLine },
        timeout: 15_000,
        windowsHide: true,
      },
    ));
  } catch (e) {
    throw new Error(
      `经 WMI 启动浏览器失败（${e instanceof Error ? e.message : String(e)}）。` +
        'WMI 用于让浏览器脱离调用方的 Job Object，否则 CLI 一退出 Chrome 就被连带杀掉、登录态丢失。' +
        '若本机禁用了 WMI/PowerShell，可显式设 BOSS_SPAWN_BREAKAWAY=false 退回普通启动（届时 #43 会复现）。',
    );
  }
  const pid = Number.parseInt(stdout.trim(), 10);
  if (!Number.isFinite(pid) || pid <= 0) {
    throw new Error(
      `WMI 已受理启动请求但未返回有效 PID（stdout: ${JSON.stringify(stdout)}）。`,
    );
  }
  return pid;
}

export function warnBreakawayUnavailable(cause: unknown): void {
  const reason = cause instanceof Error ? cause.message : String(cause);
  console.error(
    [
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
    ].join('\n'),
  );
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForRemoteDebuggingWsEndpoint(
  pid: number,
  userDataDir: string,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const wsUrl = await probeRemoteDebuggingWsEndpoint(
      REMOTE_DEBUGGING_PORT,
      800,
    );
    if (wsUrl) return wsUrl;
    if (!isProcessAlive(pid)) {
      throw new Error(
        `浏览器进程在就绪前退出：user-data-dir「${userDataDir}」可能正被另一只「无远程调试端口」的 Chrome 持有（Chrome 单例锁会让新进程把命令行交还给它后立刻退出）。请关闭占用该目录的 Chrome 窗口后重试。`,
      );
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(
    `等待浏览器在端口 ${REMOTE_DEBUGGING_PORT} 就绪超时（${timeoutMs}ms，PID ${pid}）。`,
  );
}

function findLocalChromiumExecutable(): string | undefined {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    const pf = process.env.PROGRAMFILES;
    const pf86 = process.env['PROGRAMFILES(X86)'];
    if (local) {
      candidates.push(
        path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      );
    }
    if (pf) {
      candidates.push(
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      );
      candidates.push(
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
    if (pf86) {
      candidates.push(
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      );
      candidates.push(
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome-stable',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge-stable',
      '/usr/bin/microsoft-edge',
    );
  }

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return undefined;
}

export const LAUNCH_ARGS_LESS_AUTOMATION = ['--disable-infobars'] as const;

export const LAUNCH_ARGS_ALLOW_ALL_CORS = [
  '--disable-web-security',
  '--allow-running-insecure-content',
] as const;

export type ConnectBrowserOptions = {
  executablePath?: string;
  userDataDir?: string;
  profileDirectory?: string;
  headless?: boolean;
  allowAllCors?: boolean;
};

export function defaultViewportFromEnv(): { width: number; height: number } {
  const w = Number.parseInt(
    process.env.BOSS_BROWSER_VIEWPORT_WIDTH?.trim() ?? '',
    10,
  );
  const h = Number.parseInt(
    process.env.BOSS_BROWSER_VIEWPORT_HEIGHT?.trim() ?? '',
    10,
  );
  return {
    width: Number.isFinite(w) && w > 0 ? w : 1280,
    height: Number.isFinite(h) && h > 0 ? h : 1200,
  };
}

function launchViewportFromEnv(): { width: number; height: number } | null {
  const rawW = process.env.BOSS_BROWSER_VIEWPORT_WIDTH?.trim() ?? '';
  const rawH = process.env.BOSS_BROWSER_VIEWPORT_HEIGHT?.trim() ?? '';
  if (!rawW && !rawH) {
    return null;
  }
  return defaultViewportFromEnv();
}

export async function connectBrowser(
  options: ConnectBrowserOptions = {},
): Promise<Browser> {
  const executablePath =
    options.executablePath?.trim() ||
    process.env.CHROME_PATH?.trim() ||
    process.env.PUPPETEER_EXECUTABLE_PATH?.trim() ||
    findLocalChromiumExecutable();

  const envUserData = process.env.BOSS_BROWSER_USER_DATA_DIR?.trim();
  if (!envUserData) {
    ensureAppDataLayout();
  }
  const userDataDir =
    options.userDataDir?.trim() || envUserData || BROWSER_USER_DATA_DIR;

  const profileDirectory =
    options.profileDirectory?.trim() ||
    process.env.BOSS_BROWSER_PROFILE_DIRECTORY?.trim();

  if (!executablePath) {
    throw new Error(
      '未找到本机 Chrome/Edge：请设置 CHROME_PATH / PUPPETEER_EXECUTABLE_PATH（可执行文件路径）。',
    );
  }

  const headless = options.headless ?? resolveHeadlessFromEnv();
  const allowAllCors =
    options.allowAllCors ?? process.env.BOSS_BROWSER_ALLOW_ALL_CORS === 'true';
  const disableGpu = process.env.BOSS_BROWSER_DISABLE_GPU === 'true';

  clearSpawnedChromeProcessRef();

  const existingWsUrl = await probeRemoteDebuggingWsEndpoint(
    REMOTE_DEBUGGING_PORT,
    800,
  );
  if (existingWsUrl) {
    return await puppeteer.connect({
      browserWSEndpoint: existingWsUrl,
      defaultViewport: launchViewportFromEnv(),
    });
  }

  const disableWasm =
    process.env.BOSS_BROWSER_DISABLE_WASM === 'true' ||
    process.env.BOSS_BROWSER_DISABLE_WASM === '1';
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
    .filter(
      (a) =>
        a !== '--enable-automation' && a !== 'about:blank' && a !== 'data:,',
    );

  if (!chromeArgs.some((a) => a.startsWith('--remote-debugging-'))) {
    chromeArgs.push(`--remote-debugging-port=${REMOTE_DEBUGGING_PORT}`);
  }

  let breakawayPid: number | null = null;
  if (shouldBreakawayFromJob()) {
    try {
      breakawayPid = await spawnViaWmi(
        toWindowsCommandLine(executablePath, chromeArgs),
      );
    } catch (e) {
      warnBreakawayUnavailable(e);
    }
  }

  if (breakawayPid !== null) {
    // WMI 已创建进程，端口超时再启动会争用同一 profile。
    const wsUrl = await waitForRemoteDebuggingWsEndpoint(
      breakawayPid,
      userDataDir,
      LAUNCH_READY_MS,
    );
    return await puppeteer.connect({
      browserWSEndpoint: wsUrl,
      defaultViewport: launchViewportFromEnv(),
    });
  }

  const proc = spawn(executablePath, chromeArgs, {
    detached: true,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  spawnedChromeChild = proc;

  let wsUrl: string;
  try {
    wsUrl = await waitForDevToolsWebSocketUrl(
      proc,
      userDataDir,
      LAUNCH_READY_MS,
    );
  } catch (e) {
    abortLaunch(proc, e);
  }

  // proc.unref() 不释放 stdio，管道还必须排空并单独 unref。
  try {
    for (const stream of [proc.stdout, proc.stderr]) {
      stream.resume();
      (stream as import('node:net').Socket).unref();
    }
    if (proc.exitCode === null && proc.signalCode === null) proc.unref();
    else clearSpawnedChromeProcessRef();
    return await puppeteer.connect({
      browserWSEndpoint: wsUrl,
      defaultViewport: launchViewportFromEnv(),
    });
  } catch (e) {
    abortLaunch(proc, e);
  }
}

export function resolveNoForegroundFromEnv(): boolean {
  const v = process.env.BOSS_BROWSER_NO_FOREGROUND?.trim().toLowerCase();
  if (v === 'false' || v === '0' || v === 'no' || v === 'n') return false;
  return true;
}

export type BringToFrontOutcome =
  'raised' | 'skipped-env' | 'skipped-minimized';

export function decideBringToFront(
  windowState: string | undefined,
  noForeground: boolean,
): BringToFrontOutcome {
  if (noForeground) return 'skipped-env';
  if (windowState === 'minimized') return 'skipped-minimized';
  return 'raised';
}

export async function bringToFrontUnlessMinimized(
  page: Page,
): Promise<BringToFrontOutcome> {
  const noForeground = resolveNoForegroundFromEnv();
  let windowState: string | undefined;
  if (!noForeground) {
    const cdp = await page.createCDPSession();
    try {
      ({ windowState } = (await cdp.send('Browser.getWindowForTarget')).bounds);
    } finally {
      await cdp.detach();
    }
  }
  const outcome = decideBringToFront(windowState, noForeground);
  if (outcome === 'raised') await page.bringToFront();
  return outcome;
}

export async function withWindowVisible<T>(
  page: Page,
  fn: () => Promise<T>,
): Promise<T> {
  const cdp = await page.createCDPSession();
  let windowId: number;
  let wasMinimized: boolean;
  try {
    const info = await cdp.send('Browser.getWindowForTarget');
    windowId = info.windowId;
    wasMinimized = info.bounds.windowState === 'minimized';
    if (wasMinimized) {
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { windowState: 'normal' },
      });
    }
  } catch (e) {
    await cdp.detach();
    throw e;
  }
  try {
    return await fn();
  } finally {
    try {
      if (wasMinimized) {
        await cdp.send('Browser.setWindowBounds', {
          windowId,
          bounds: { windowState: 'minimized' },
        });
      }
    } finally {
      await cdp.detach();
    }
  }
}

export async function createPageCDPSession(page: Page): Promise<CDPSession> {
  return page.createCDPSession();
}
