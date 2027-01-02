import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { CACHE_DIR } from '../config.js';

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const UPDATE_CHECK_FAILURE_BACKOFF_MS = 60 * 60 * 1000;
export const NPM_FETCH_TIMEOUT_MS = 3000;
const UPDATE_CHECK_STATE_FILE = join(CACHE_DIR, 'version-check.json');
const UPDATE_REFRESH_WORKER_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  'versionRefreshWorker.js',
);

function getPackageJsonPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
}

export function getPackageMeta(): { name: string; version: string } {
  const raw = readFileSync(getPackageJsonPath(), 'utf8');
  const parsed = JSON.parse(raw) as { name?: string; version?: string };
  const name = typeof parsed.name === 'string' ? parsed.name : '';
  const version = typeof parsed.version === 'string' ? parsed.version : '';
  if (!name || !version) {
    throw new Error('package.json 缺少有效的 name 或 version 字段');
  }
  return { name, version };
}

export function compareSemver(a: string, b: string): number {
  const core = (s: string) => s.split('-')[0] ?? '';
  const pa = core(a).split('.').map((x) => parseInt(x, 10));
  const pb = core(b).split('.').map((x) => parseInt(x, 10));
  if (pa.some((n) => Number.isNaN(n)) || pb.some((n) => Number.isNaN(n))) {
    throw new Error(`无法解析的版本号: ${JSON.stringify(a)} / ${JSON.stringify(b)}`);
  }
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) {
      return da > db ? 1 : -1;
    }
  }
  return 0;
}

export type PackageUpdateCheckResult = {
  checked: boolean;
  current: string;
  latest: string | null;
  updateAvailable: boolean;
};

export type CachedPackageUpdateResult = PackageUpdateCheckResult & {
  shouldRefresh: boolean;
  state: PackageUpdateCheckState | null;
};

export type PackageUpdateCheckState = {
  checkedAt?: string | null;
  packageName: string;
  currentVersion: string;
  latestVersion?: string | null;
  lastFailedAt?: string | null;
  lastAttemptAt?: string | null;
};

export type CheckPackageUpdateOptions = {
  backoffMs?: number;
  currentVersion?: string;
  fetchLatestVersion?: (packageName: string) => Promise<string>;
  force?: boolean;
  intervalMs?: number;
  now?: Date;
  packageName?: string;
  statePath?: string;
  timeoutMs?: number;
};

export type PrintPackageUpdateNoticeOptions = CheckPackageUpdateOptions & {
  spawnBackgroundRefresh?: (statePath: string) => void;
};

export async function fetchNpmLatestVersion(
  packageName: string,
  options: { timeoutMs?: number } = {},
): Promise<string> {
  const path = `${encodeURIComponent(packageName)}/latest`;
  const url = `https://registry.npmjs.org/${path}`;
  const timeoutMs = options.timeoutMs ?? NPM_FETCH_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new Error(`查询 npm 最新版本超时（超过 ${timeoutMs}ms）：${url}`);
    }
    throw error;
  }
  if (!res.ok) {
    throw new Error(`查询 npm 最新版本失败：HTTP ${res.status}（${url}）`);
  }
  const data = (await res.json()) as { version?: unknown };
  if (typeof data.version !== 'string' || data.version.length === 0) {
    throw new Error('npm registry 响应缺少有效的 version 字段');
  }
  return data.version;
}

export function getUpdateCheckStatePath(): string {
  return process.env.BOSS_CLI_UPDATE_CHECK_STATE_PATH?.trim() || UPDATE_CHECK_STATE_FILE;
}

export function isBackgroundRefreshDisabled(): boolean {
  const raw = process.env.BOSS_CLI_DISABLE_UPDATE_CHECK?.trim().toLowerCase();
  return raw === '1' || raw === 'true';
}

function parseTimestamp(value: string, fieldName: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error(`版本检查缓存 ${fieldName} 无法解析：${value}`);
  }
  return ms;
}

function isWithinWindow(
  timestamp: string | null | undefined,
  fieldName: string,
  now: Date,
  windowMs: number,
): boolean {
  if (!timestamp) {
    return false;
  }
  const tsMs = parseTimestamp(timestamp, fieldName);
  return now.getTime() - tsMs < windowMs;
}

function shouldRefreshFromState(
  state: PackageUpdateCheckState | null,
  packageName: string,
  now: Date,
  intervalMs: number,
  backoffMs: number,
): boolean {
  if (!state || state.packageName !== packageName) {
    return true;
  }
  if (isWithinWindow(state.lastFailedAt, 'lastFailedAt', now, backoffMs)) {
    return false;
  }
  if (isWithinWindow(state.lastAttemptAt, 'lastAttemptAt', now, backoffMs)) {
    return false;
  }
  if (!state.checkedAt) {
    return true;
  }
  const checkedAtMs = parseTimestamp(state.checkedAt, 'checkedAt');
  return now.getTime() - checkedAtMs > intervalMs;
}

function isOptionalNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string';
}

async function readUpdateCheckState(statePath: string): Promise<PackageUpdateCheckState | null> {
  if (!existsSync(statePath)) {
    return null;
  }
  const raw = await readFile(statePath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<PackageUpdateCheckState>;
  if (
    typeof parsed.packageName !== 'string' ||
    typeof parsed.currentVersion !== 'string' ||
    !isOptionalNullableString(parsed.checkedAt) ||
    !isOptionalNullableString(parsed.latestVersion) ||
    !isOptionalNullableString(parsed.lastFailedAt) ||
    !isOptionalNullableString(parsed.lastAttemptAt) ||
    (!parsed.checkedAt && !parsed.lastFailedAt && !parsed.lastAttemptAt)
  ) {
    throw new Error(`版本检查缓存格式无效：${statePath}`);
  }
  return {
    checkedAt: parsed.checkedAt ?? null,
    packageName: parsed.packageName,
    currentVersion: parsed.currentVersion,
    latestVersion: parsed.latestVersion ?? null,
    lastFailedAt: parsed.lastFailedAt ?? null,
    lastAttemptAt: parsed.lastAttemptAt ?? null,
  };
}

async function writeUpdateCheckState(
  statePath: string,
  state: PackageUpdateCheckState,
): Promise<void> {
  await mkdir(dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmpPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await rename(tmpPath, statePath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function formatPackageUpdateNotice(result: PackageUpdateCheckResult): string {
  if (!result.updateAvailable || !result.latest) {
    throw new Error('没有可用更新，无法生成升级提示');
  }
  return `[boss-cli] boss-cli 需要升级：当前 ${result.current}，最新 ${result.latest}。请运行 boss update`;
}

export async function checkCachedPackageUpdate(
  options: CheckPackageUpdateOptions = {},
): Promise<CachedPackageUpdateResult> {
  const meta = getPackageMeta();
  const packageName = options.packageName ?? meta.name;
  const current = options.currentVersion ?? meta.version;
  const now = options.now ?? new Date();
  const intervalMs = options.intervalMs ?? UPDATE_CHECK_INTERVAL_MS;
  const backoffMs = options.backoffMs ?? UPDATE_CHECK_FAILURE_BACKOFF_MS;
  const statePath = options.statePath ?? getUpdateCheckStatePath();
  const state = await readUpdateCheckState(statePath);
  const latest =
    state &&
    state.packageName === packageName &&
    typeof state.latestVersion === 'string' &&
    state.latestVersion.length > 0
      ? state.latestVersion
      : null;

  return {
    checked: false,
    current,
    latest,
    updateAvailable: latest ? compareSemver(latest, current) > 0 : false,
    shouldRefresh: shouldRefreshFromState(state, packageName, now, intervalMs, backoffMs),
    state,
  };
}

export async function refreshPackageUpdateCache(
  options: CheckPackageUpdateOptions = {},
): Promise<PackageUpdateCheckResult> {
  const meta = getPackageMeta();
  const packageName = options.packageName ?? meta.name;
  const current = options.currentVersion ?? meta.version;
  const now = options.now ?? new Date();
  const statePath = options.statePath ?? getUpdateCheckStatePath();
  const fetchLatestVersion =
    options.fetchLatestVersion ??
    ((pkg: string) => fetchNpmLatestVersion(pkg, { timeoutMs: options.timeoutMs }));

  let previousState: PackageUpdateCheckState | null = null;
  try {
    previousState = await readUpdateCheckState(statePath);
  } catch {
    previousState = null;
  }

  try {
    const latest = await fetchLatestVersion(packageName);
    const result: PackageUpdateCheckResult = {
      checked: true,
      current,
      latest,
      updateAvailable: compareSemver(latest, current) > 0,
    };
    await writeUpdateCheckState(statePath, {
      checkedAt: now.toISOString(),
      packageName,
      currentVersion: current,
      latestVersion: latest,
    });
    return result;
  } catch (error) {
    const preserved =
      previousState && previousState.packageName === packageName ? previousState : null;
    try {
      await writeUpdateCheckState(statePath, {
        checkedAt: preserved?.checkedAt ?? null,
        packageName,
        currentVersion: current,
        latestVersion: preserved?.latestVersion ?? null,
        lastFailedAt: now.toISOString(),
        lastAttemptAt: null,
      });
    } catch {
    }
    throw error;
  }
}

export async function checkPackageUpdate(
  options: CheckPackageUpdateOptions = {},
): Promise<PackageUpdateCheckResult> {
  const cached = await checkCachedPackageUpdate(options);
  if (!options.force && !cached.shouldRefresh) {
    return {
      checked: false,
      current: cached.current,
      latest: cached.latest,
      updateAvailable: cached.updateAvailable,
    };
  }
  return refreshPackageUpdateCache(options);
}

export function spawnBackgroundUpdateRefresh(statePath: string): void {
  const child = spawn(process.execPath, [UPDATE_REFRESH_WORKER_PATH], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
    },
  });
  child.on('error', () => undefined);
  child.unref();
}

export async function printPackageUpdateNoticeIfDue(
  options: PrintPackageUpdateNoticeOptions = {},
): Promise<void> {
  try {
    const meta = getPackageMeta();
    const packageName = options.packageName ?? meta.name;
    const current = options.currentVersion ?? meta.version;
    const now = options.now ?? new Date();
    const statePath = options.statePath ?? getUpdateCheckStatePath();
    const cached = await checkCachedPackageUpdate({
      ...options,
      packageName,
      currentVersion: current,
      now,
      statePath,
    });

    if (cached.updateAvailable) {
      console.error(formatPackageUpdateNotice(cached));
    }

    if (cached.shouldRefresh && !isBackgroundRefreshDisabled()) {
      const preserved =
        cached.state && cached.state.packageName === packageName ? cached.state : null;
      await writeUpdateCheckState(statePath, {
        checkedAt: preserved?.checkedAt ?? null,
        packageName,
        currentVersion: current,
        latestVersion: preserved?.latestVersion ?? null,
        lastFailedAt: preserved?.lastFailedAt ?? null,
        lastAttemptAt: now.toISOString(),
      });
      const spawnRefresh = options.spawnBackgroundRefresh ?? spawnBackgroundUpdateRefresh;
      spawnRefresh(statePath);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[boss-cli] 版本更新检查失败：${message}`);
  }
}

export async function printVersionInfo(): Promise<void> {
  const { name, version: current } = getPackageMeta();
  console.log(`${name} ${current}`);
  const result = await checkPackageUpdate({ force: true });
  if (result.updateAvailable) {
    console.log(formatPackageUpdateNotice(result));
  } else if (result.latest) {
    console.log(`未发现更新：当前 ${result.current}，npm latest ${result.latest}`);
  }
}

export async function runPackageUpdate(): Promise<string> {
  const { name } = getPackageMeta();
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const args = ['install', '-g', `${name}@latest`];
  console.error(`[boss-cli] 正在执行：npm install -g ${name}@latest`);

  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(npmCommand, args, {
      shell: process.platform === 'win32',
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (exitCode, signal) => {
      if (signal) {
        reject(new Error(`npm 更新进程被信号中断：${signal}`));
        return;
      }
      resolve(exitCode ?? 0);
    });
  });

  if (code !== 0) {
    throw new Error(`npm 更新失败，退出码 ${code}`);
  }
  return 'boss-cli 更新完成。请重新运行 boss version 确认当前版本。';
}
