import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkPackageUpdate,
  fetchNpmLatestVersion,
  getPackageMeta,
  printPackageUpdateNoticeIfDue,
  printVersionInfo,
} from '../dist/cli/version.js';

const cliPath = fileURLToPath(new URL('../dist/cli/index.js', import.meta.url));
const offlineGuard = 'data:text/javascript,' + encodeURIComponent(`
  import childProcess from 'node:child_process';
  import net from 'node:net';
  import { syncBuiltinESMExports } from 'node:module';
  const blocked = () => { throw new Error('离线版本测试禁止网络连接和启动外部进程'); };
  globalThis.fetch = blocked;
  net.Socket.prototype.connect = blocked;
  childProcess.spawn = blocked;
  childProcess.execFile = blocked;
  syncBuiltinESMExports();
`);

function makeTempStatePath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, statePath: join(dir, 'version-check.json') };
}

test('fetchNpmLatestVersion 传入 AbortSignal.timeout 并在响应超时时中止', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let receivedSignal = null;
  globalThis.fetch = (_url, init) => {
    receivedSignal = init?.signal ?? null;
    return new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => {}, 10_000);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(keepAlive);
        reject(init.signal.reason);
      });
    });
  };

  const startedAt = Date.now();
  await assert.rejects(
    () => fetchNpmLatestVersion('@viyzhu/boss-cli-fork', 40),
    error => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'),
  );
  const elapsedMs = Date.now() - startedAt;
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(receivedSignal.aborted, true);
  assert.ok(elapsedMs < 1000, `超时耗时过长: ${elapsedMs}ms`);
});

test('checkPackageUpdate 失败后写入 lastFailedAt 并在退避窗口内跳过重试，窗口过后恢复重试', async t => {
  const { statePath } = makeTempStatePath(t);
  let fetchCalls = 0;
  const t0 = new Date('2027-01-02T00:00:00.000Z');

  await assert.rejects(
    () =>
      checkPackageUpdate({
        packageName: '@viyzhu/boss-cli-fork',
        currentVersion: '0.8.16',
        statePath,
        now: t0,
        fetchLatestVersion: async () => {
          fetchCalls += 1;
          throw new Error('network down');
        },
      }),
    /network down/,
  );
  assert.equal(fetchCalls, 1);

  const failedState = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(failedState.lastFailedAt, t0.toISOString());
  assert.equal(failedState.checkedAt, undefined);
  assert.equal(failedState.latestVersion, undefined);

  const tWithinBackoff = new Date(t0.getTime() + 5 * 60 * 60 * 1000);
  const skipped = await checkPackageUpdate({
    packageName: '@viyzhu/boss-cli-fork',
    currentVersion: '0.8.16',
    statePath,
    now: tWithinBackoff,
    fetchLatestVersion: async () => {
      fetchCalls += 1;
      return '0.8.17';
    },
  });
  assert.equal(fetchCalls, 1);
  assert.deepEqual(skipped, {
    checked: false,
    current: '0.8.16',
    latest: null,
    updateAvailable: false,
  });

  const tAfterBackoff = new Date(t0.getTime() + 6 * 60 * 60 * 1000 + 1);
  const recovered = await checkPackageUpdate({
    packageName: '@viyzhu/boss-cli-fork',
    currentVersion: '0.8.16',
    statePath,
    now: tAfterBackoff,
    fetchLatestVersion: async () => {
      fetchCalls += 1;
      return '0.8.17';
    },
  });
  assert.equal(fetchCalls, 2);
  assert.deepEqual(recovered, {
    checked: true,
    current: '0.8.16',
    latest: '0.8.17',
    updateAvailable: true,
  });

  const recoveredState = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(recoveredState.checkedAt, tAfterBackoff.toISOString());
  assert.equal(recoveredState.latestVersion, '0.8.17');
  assert.equal(recoveredState.lastFailedAt, undefined);
});

test('checkPackageUpdate 在旧缓存过期后检查失败时保留 latestVersion 并记录 lastFailedAt', async t => {
  const { statePath } = makeTempStatePath(t);
  const oldCheckedAt = '2026-12-30T00:00:00.000Z';
  writeFileSync(
    statePath,
    JSON.stringify({
      checkedAt: oldCheckedAt,
      packageName: '@viyzhu/boss-cli-fork',
      currentVersion: '0.8.16',
      latestVersion: '0.8.19',
    }),
  );

  const tFail = new Date('2027-01-02T00:00:00.000Z');
  let fetchCalls = 0;
  await assert.rejects(
    () =>
      checkPackageUpdate({
        packageName: '@viyzhu/boss-cli-fork',
        currentVersion: '0.8.16',
        statePath,
        now: tFail,
        fetchLatestVersion: async () => {
          fetchCalls += 1;
          throw new Error('registry timeout');
        },
      }),
    /registry timeout/,
  );
  assert.equal(fetchCalls, 1);

  const stateAfterFail = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(stateAfterFail.checkedAt, oldCheckedAt);
  assert.equal(stateAfterFail.latestVersion, '0.8.19');
  assert.equal(stateAfterFail.lastFailedAt, tFail.toISOString());

  const skipped = await checkPackageUpdate({
    packageName: '@viyzhu/boss-cli-fork',
    currentVersion: '0.8.16',
    statePath,
    now: new Date(tFail.getTime() + 60 * 60 * 1000),
    fetchLatestVersion: async () => {
      fetchCalls += 1;
      return '0.9.0';
    },
  });
  assert.equal(fetchCalls, 1);
  assert.deepEqual(skipped, {
    checked: false,
    current: '0.8.16',
    latest: '0.8.19',
    updateAvailable: true,
  });
});

test('checkPackageUpdate 将损坏或格式错误的 version-check.json 视为缓存未命中并自动恢复', async t => {
  const corruptPayloads = [
    '{corrupt json',
    '',
    'null',
    '[]',
    JSON.stringify({ checkedAt: 'not-a-date', packageName: 'p', currentVersion: '1.0.0', latestVersion: '1.0.0' }),
    JSON.stringify({ packageName: 'p', currentVersion: '1.0.0' }),
    JSON.stringify({ checkedAt: new Date().toISOString(), packageName: 'p', currentVersion: '1.0.0', latestVersion: 'invalid' }),
  ];

  for (const payload of corruptPayloads) {
    const { statePath } = makeTempStatePath(t);
    writeFileSync(statePath, payload, 'utf8');
    let fetchCalls = 0;
    const now = new Date('2027-01-02T01:00:00.000Z');
    const result = await checkPackageUpdate({
      packageName: '@viyzhu/boss-cli-fork',
      currentVersion: '0.8.16',
      statePath,
      now,
      fetchLatestVersion: async () => {
        fetchCalls += 1;
        return '0.8.16';
      },
    });
    assert.equal(fetchCalls, 1);
    assert.equal(result.checked, true);
    assert.equal(result.latest, '0.8.16');
    const healed = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(healed.checkedAt, now.toISOString());
    assert.equal(healed.latestVersion, '0.8.16');
  }
});

test('BOSS_CLI_NO_UPDATE_CHECK=1 禁用 printPackageUpdateNoticeIfDue 且不触发网络请求', async t => {
  const { statePath } = makeTempStatePath(t);
  const originalFetch = globalThis.fetch;
  const originalNoCheck = process.env.BOSS_CLI_NO_UPDATE_CHECK;
  const originalStatePath = process.env.BOSS_CLI_UPDATE_CHECK_STATE_PATH;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalNoCheck === undefined) {
      delete process.env.BOSS_CLI_NO_UPDATE_CHECK;
    } else {
      process.env.BOSS_CLI_NO_UPDATE_CHECK = originalNoCheck;
    }
    if (originalStatePath === undefined) {
      delete process.env.BOSS_CLI_UPDATE_CHECK_STATE_PATH;
    } else {
      process.env.BOSS_CLI_UPDATE_CHECK_STATE_PATH = originalStatePath;
    }
  });

  let fetchCalls = 0;
  globalThis.fetch = () => {
    fetchCalls += 1;
    throw new Error('should not fetch');
  };
  process.env.BOSS_CLI_NO_UPDATE_CHECK = '1';
  process.env.BOSS_CLI_UPDATE_CHECK_STATE_PATH = statePath;

  await printPackageUpdateNoticeIfDue();
  assert.equal(fetchCalls, 0);
  assert.equal(existsSync(statePath), false);
});

test('printVersionInfo 离线时输出本地版本并给出非致命提示，不抛出异常', async t => {
  const { statePath } = makeTempStatePath(t);
  const { name, version } = getPackageMeta();
  const logs = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  t.after(() => {
    console.log = originalLog;
    console.error = originalError;
  });
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => errors.push(args.join(' '));

  await printVersionInfo({
    statePath,
    fetchLatestVersion: async () => {
      throw new Error('offline');
    },
  });

  assert.deepEqual(logs, [`${name} ${version}`]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /版本更新检查失败.*offline/);
});

test('boss --version 离线运行输出本地版本、记录失败退避并以退出码 0 结束', t => {
  const { dir, statePath } = makeTempStatePath(t);
  const { name, version } = getPackageMeta();
  const result = spawnSync(process.execPath, ['--import', offlineGuard, cliPath, '--version'], {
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
  });

  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${name} ${version}`);
  assert.match(result.stderr, /版本更新检查失败/);
  assert.equal(existsSync(statePath), true);
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(typeof state.lastFailedAt, 'string');
});
