import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  UPDATE_CHECK_FAILURE_BACKOFF_MS,
  UPDATE_CHECK_INTERVAL_MS,
  checkCachedPackageUpdate,
  fetchNpmLatestVersion,
  formatPackageUpdateNotice,
  printPackageUpdateNoticeIfDue,
  refreshPackageUpdateCache,
} from '../dist/cli/version.js';

const cliPath = fileURLToPath(new URL('../dist/cli/index.js', import.meta.url));
const { name: pkgName, version: pkgVersion } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const strictOfflineGuard =
  'data:text/javascript,' +
  encodeURIComponent(`
    import childProcess from 'node:child_process';
    import net from 'node:net';
    import { syncBuiltinESMExports } from 'node:module';
    const blocked = () => { throw new Error('OFFLINE_GUARD_BLOCKED'); };
    globalThis.fetch = blocked;
    net.Socket.prototype.connect = blocked;
    childProcess.spawn = blocked;
    childProcess.execFile = blocked;
    syncBuiltinESMExports();
  `);

const shutdownOfflineGuard =
  'data:text/javascript,' +
  encodeURIComponent(`
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
        throw new Error('ECONNREFUSED');
      }
      throw new Error('UNEXPECTED_EXTERNAL_FETCH:' + url);
    };
    childProcess.spawn = () => { throw new Error('UNEXPECTED_SPAWN'); };
    childProcess.execFile = () => { throw new Error('UNEXPECTED_EXEC_FILE'); };
    syncBuiltinESMExports();
  `);

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function captureConsoleError(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.error = orig;
    })
    .then(() => lines);
}

test('help、--help、-h 和 shutdown 在缺少 version-check.json 时零网络请求且零子进程派生', (t) => {
  const dir = makeTempDir(t, 'boss-cli-local-cmds-');
  const statePath = join(dir, 'version-check.json');
  const baseEnv = {
    ...process.env,
    HOME: dir,
    USERPROFILE: dir,
    BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
    npm_lifecycle_event: '',
  };

  for (const arg of ['help', '--help', '-h']) {
    const result = spawnSync(process.execPath, ['--import', strictOfflineGuard, cliPath, arg], {
      cwd: dir,
      env: baseEnv,
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /OFFLINE_GUARD_BLOCKED|版本更新检查失败/);
    assert.equal(existsSync(statePath), false);
  }

  const shutdown = spawnSync(
    process.execPath,
    ['--import', shutdownOfflineGuard, cliPath, 'shutdown'],
    {
      cwd: dir,
      env: baseEnv,
      encoding: 'utf8',
      timeout: 10_000,
    },
  );
  assert.ifError(shutdown.error);
  assert.equal(shutdown.status, 0, shutdown.stderr);
  assert.match(shutdown.stdout, /没有在跑的 Boss 浏览器/);
  assert.doesNotMatch(shutdown.stderr, /UNEXPECTED_EXTERNAL_FETCH|UNEXPECTED_SPAWN|版本更新检查失败/);
  assert.equal(existsSync(statePath), false);
});

test('缓存存在更新版本时输出到 stderr 且保持 stdout 干净，包名不匹配或无更新时不输出', async (t) => {
  const dir = makeTempDir(t, 'boss-cli-cached-notice-');
  const statePath = join(dir, 'version-check.json');
  const now = new Date('2027-01-02T12:00:00.000Z');

  writeFileSync(
    statePath,
    JSON.stringify({
      checkedAt: new Date(now.getTime() - 60_000).toISOString(),
      packageName: pkgName,
      currentVersion: '0.8.16',
      latestVersion: '0.9.0',
    }),
  );

  let spawnCount = 0;
  const lines = await captureConsoleError(() =>
    printPackageUpdateNoticeIfDue({
      packageName: pkgName,
      currentVersion: '0.8.16',
      now,
      statePath,
      spawnBackgroundRefresh: () => {
        spawnCount++;
      },
    }),
  );
  assert.equal(spawnCount, 0);
  assert.deepEqual(lines, [
    formatPackageUpdateNotice({
      checked: false,
      current: '0.8.16',
      latest: '0.9.0',
      updateAvailable: true,
    }),
  ]);

  const cliRes = spawnSync(
    process.execPath,
    ['--import', strictOfflineGuard, cliPath, 'favorite', '--index', '0'],
    {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
        npm_lifecycle_event: '',
      },
      encoding: 'utf8',
      timeout: 10_000,
    },
  );
  assert.ifError(cliRes.error);
  assert.equal(cliRes.status, 1);
  assert.equal(cliRes.stdout, '');
  assert.match(cliRes.stderr, /\[boss-cli\] boss-cli 需要升级：当前 .*，最新 0\.9\.0。请运行 boss update/);

  writeFileSync(
    statePath,
    JSON.stringify({
      checkedAt: new Date(now.getTime() - 60_000).toISOString(),
      packageName: '@other/pkg',
      currentVersion: '0.8.16',
      latestVersion: '9.9.9',
    }),
  );
  let mismatchSpawn = 0;
  const mismatchLines = await captureConsoleError(() =>
    printPackageUpdateNoticeIfDue({
      packageName: pkgName,
      currentVersion: '0.8.16',
      now,
      statePath,
      spawnBackgroundRefresh: () => {
        mismatchSpawn++;
      },
    }),
  );
  assert.deepEqual(mismatchLines, []);
  assert.equal(mismatchSpawn, 1);
});

test('启动阶段只读本地缓存不等待网络超时，耗时低于 50ms 且仅派生一次后台刷新', async (t) => {
  const dir = makeTempDir(t, 'boss-cli-startup-latency-');
  const statePath = join(dir, 'version-check.json');
  const now = new Date('2027-01-02T12:00:00.000Z');
  const origFetch = globalThis.fetch;
  globalThis.fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => undefined, 10_000);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(keepAlive);
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        reject(err);
      });
    });
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const liveStart = performance.now();
  await assert.rejects(
    () => fetchNpmLatestVersion(pkgName, { timeoutMs: 120 }),
    /查询 npm 最新版本超时（超过 120ms）/,
  );
  const liveElapsedMs = performance.now() - liveStart;
  assert.ok(liveElapsedMs >= 90, `expected timeout wait >= 90ms, got ${liveElapsedMs}`);

  let spawnCount = 0;
  const startupStart = performance.now();
  await printPackageUpdateNoticeIfDue({
    packageName: pkgName,
    currentVersion: '0.8.16',
    now,
    statePath,
    spawnBackgroundRefresh: () => {
      spawnCount++;
    },
  });
  const startupElapsedMs = performance.now() - startupStart;
  assert.equal(spawnCount, 1);
  assert.ok(
    startupElapsedMs < 50,
    `expected local startup latency < 50ms, got ${startupElapsedMs.toFixed(2)}ms`,
  );

  await printPackageUpdateNoticeIfDue({
    packageName: pkgName,
    currentVersion: '0.8.16',
    now: new Date(now.getTime() + 5_000),
    statePath,
    spawnBackgroundRefresh: () => {
      spawnCount++;
    },
  });
  assert.equal(spawnCount, 1);
});

test('刷新失败时写入 lastFailedAt 保留已缓存 latestVersion，并在退避窗口内抑制重复刷新', async (t) => {
  const dir = makeTempDir(t, 'boss-cli-failure-backoff-');
  const statePath = join(dir, 'version-check.json');
  const baseTime = new Date('2027-01-02T12:00:00.000Z');
  const staleCheckedAt = new Date(
    baseTime.getTime() - UPDATE_CHECK_INTERVAL_MS - 60_000,
  ).toISOString();

  writeFileSync(
    statePath,
    JSON.stringify({
      checkedAt: staleCheckedAt,
      packageName: pkgName,
      currentVersion: '0.8.16',
      latestVersion: '0.9.5',
    }),
  );

  await assert.rejects(
    () =>
      refreshPackageUpdateCache({
        packageName: pkgName,
        currentVersion: '0.8.16',
        now: baseTime,
        statePath,
        fetchLatestVersion: async () => {
          throw new Error('registry unreachable');
        },
      }),
    /registry unreachable/,
  );

  const saved = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(saved.latestVersion, '0.9.5');
  assert.equal(saved.checkedAt, staleCheckedAt);
  assert.equal(saved.lastFailedAt, baseTime.toISOString());
  assert.equal(saved.lastAttemptAt, null);

  let spawnCount = 0;
  const withinBackoffLines = await captureConsoleError(() =>
    printPackageUpdateNoticeIfDue({
      packageName: pkgName,
      currentVersion: '0.8.16',
      now: new Date(baseTime.getTime() + UPDATE_CHECK_FAILURE_BACKOFF_MS - 60_000),
      statePath,
      spawnBackgroundRefresh: () => {
        spawnCount++;
      },
    }),
  );
  assert.equal(spawnCount, 0);
  assert.equal(withinBackoffLines.length, 1);
  assert.match(withinBackoffLines[0], /最新 0\.9\.5/);

  await captureConsoleError(() =>
    printPackageUpdateNoticeIfDue({
      packageName: pkgName,
      currentVersion: '0.8.16',
      now: new Date(baseTime.getTime() + UPDATE_CHECK_FAILURE_BACKOFF_MS + 1_000),
      statePath,
      spawnBackgroundRefresh: () => {
        spawnCount++;
      },
    }),
  );
  assert.equal(spawnCount, 1);
});

test('并发写入 version-check.json 保持原子性且不遗留临时文件', async (t) => {
  const dir = makeTempDir(t, 'boss-cli-atomic-write-');
  const statePath = join(dir, 'version-check.json');
  const now = new Date('2027-01-02T12:00:00.000Z');

  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      refreshPackageUpdateCache({
        packageName: pkgName,
        currentVersion: '0.8.16',
        now: new Date(now.getTime() + i * 1000),
        statePath,
        fetchLatestVersion: async () => `0.9.${i}`,
      }),
    ),
  );

  const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(parsed.packageName, pkgName);
  assert.match(parsed.latestVersion, /^0\.9\.\d+$/);
  const leftoverTmp = readdirSync(dir).filter((f) => f.endsWith('.tmp'));
  assert.deepEqual(leftoverTmp, []);
});

test('BOSS_CLI_DISABLE_UPDATE_CHECK=1 禁用后台派生但仍展示本地缓存提示', async (t) => {
  const dir = makeTempDir(t, 'boss-cli-disable-env-');
  const statePath = join(dir, 'version-check.json');
  const now = new Date('2027-01-02T12:00:00.000Z');
  const staleCheckedAt = new Date(
    now.getTime() - UPDATE_CHECK_INTERVAL_MS - 60_000,
  ).toISOString();

  writeFileSync(
    statePath,
    JSON.stringify({
      checkedAt: staleCheckedAt,
      packageName: pkgName,
      currentVersion: '0.8.16',
      latestVersion: '0.9.8',
    }),
  );

  const prev = process.env.BOSS_CLI_DISABLE_UPDATE_CHECK;
  process.env.BOSS_CLI_DISABLE_UPDATE_CHECK = '1';
  t.after(() => {
    if (prev === undefined) delete process.env.BOSS_CLI_DISABLE_UPDATE_CHECK;
    else process.env.BOSS_CLI_DISABLE_UPDATE_CHECK = prev;
  });

  let spawnCount = 0;
  const lines = await captureConsoleError(() =>
    printPackageUpdateNoticeIfDue({
      packageName: pkgName,
      currentVersion: '0.8.16',
      now,
      statePath,
      spawnBackgroundRefresh: () => {
        spawnCount++;
      },
    }),
  );
  assert.equal(spawnCount, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /最新 0\.9\.8/);
  const saved = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(saved.lastAttemptAt, undefined);
});

test('boss version 执行带超时的实时检查并更新缓存或快速报超时错', (t) => {
  const dir = makeTempDir(t, 'boss-cli-version-live-');
  const statePath = join(dir, 'version-check.json');
  const mockSuccessLoader =
    'data:text/javascript,' +
    encodeURIComponent(`
      globalThis.fetch = async (_url, init) => {
        if (!init?.signal) throw new Error('MISSING_ABORT_SIGNAL');
        return new Response(JSON.stringify({ version: '99.0.0' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };
    `);

  const okRes = spawnSync(
    process.execPath,
    ['--import', mockSuccessLoader, cliPath, 'version'],
    {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
        npm_lifecycle_event: '',
      },
      encoding: 'utf8',
      timeout: 10_000,
    },
  );
  assert.ifError(okRes.error);
  assert.equal(okRes.status, 0, okRes.stderr);
  assert.match(okRes.stdout, new RegExp(`${pkgName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ${pkgVersion}`));
  assert.match(okRes.stdout, /最新 99\.0\.0/);
  const updatedState = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(updatedState.latestVersion, '99.0.0');
  assert.equal(updatedState.lastFailedAt, undefined);

  const mockTimeoutLoader =
    'data:text/javascript,' +
    encodeURIComponent(`
      globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
        if (!init?.signal) {
          reject(new Error('MISSING_ABORT_SIGNAL'));
          return;
        }
        const keepAlive = setTimeout(() => undefined, 30_000);
        init.signal.addEventListener('abort', () => {
          clearTimeout(keepAlive);
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          reject(err);
        });
      });
    `);

  const start = performance.now();
  const timeoutRes = spawnSync(
    process.execPath,
    ['--import', mockTimeoutLoader, cliPath, 'version'],
    {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
        npm_lifecycle_event: '',
      },
      encoding: 'utf8',
      timeout: 10_000,
    },
  );
  const elapsedMs = performance.now() - start;
  assert.ifError(timeoutRes.error);
  assert.equal(timeoutRes.status, 1);
  assert.match(timeoutRes.stderr, /查询 npm 最新版本超时（超过 3000ms）/);
  assert.ok(elapsedMs < 8_000, `expected bounded timeout < 8s, got ${elapsedMs}ms`);
  const afterFail = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(afterFail.latestVersion, '99.0.0');
  assert.ok(typeof afterFail.lastFailedAt === 'string');
});

test('分离后台刷新进程不阻塞父 CLI 退出并异步更新 version-check.json', async (t) => {
  const dir = makeTempDir(t, 'boss-cli-detached-worker-');
  const statePath = join(dir, 'version-check.json');
  const mockWorkerFetch =
    'data:text/javascript,' +
    encodeURIComponent(`
      globalThis.fetch = async () => {
        await new Promise((r) => setTimeout(r, 150));
        return new Response(JSON.stringify({ version: '88.0.0' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };
    `);

  const start = performance.now();
  const cliRes = spawnSync(
    process.execPath,
    [cliPath, 'favorite', '--index', '0'],
    {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
        NODE_OPTIONS: `--import=${mockWorkerFetch}`,
        npm_lifecycle_event: '',
      },
      encoding: 'utf8',
      timeout: 10_000,
    },
  );
  const elapsedMs = performance.now() - start;
  assert.ifError(cliRes.error);
  assert.equal(cliRes.status, 1);
  assert.equal(cliRes.stdout, '');
  assert.ok(elapsedMs < 5_000, `expected parent CLI to exit without hanging, got ${elapsedMs}ms`);

  let refreshed = null;
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (existsSync(statePath)) {
      const candidate = JSON.parse(readFileSync(statePath, 'utf8'));
      if (candidate.latestVersion === '88.0.0') {
        refreshed = candidate;
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(refreshed, 'detached worker should asynchronously update version-check.json');
  assert.equal(refreshed.latestVersion, '88.0.0');
  assert.equal(refreshed.packageName, pkgName);

  const cached = await checkCachedPackageUpdate({ statePath });
  assert.equal(cached.shouldRefresh, false);
  assert.equal(cached.updateAvailable, true);
  assert.equal(cached.latest, '88.0.0');
});
