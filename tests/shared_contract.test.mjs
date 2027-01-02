import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { AuthExpiredError, RiskControlError } from '../dist/common/auth.js';
import { resolveCliExitCode } from '../dist/cli/cliRouter.js';
import { BossPageRiskError } from '../dist/common/boss_session_page.js';
import * as auth from '../dist/common/auth.js';

const cliPath = fileURLToPath(new URL('../dist/cli/index.js', import.meta.url));
const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function makeCliRunner(t, extraImportCode = '') {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-shared-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statePath = join(dir, 'version-check.json');
  writeFileSync(statePath, JSON.stringify({
    checkedAt: new Date().toISOString(),
    packageName: name,
    currentVersion: version,
    latestVersion: version,
  }));
  const preload = 'data:text/javascript,' + encodeURIComponent(`
    globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
    ${extraImportCode}
  `);
  return (args, env = {}) => {
    const res = spawnSync(process.execPath, ['--import', preload, cliPath, ...args], {
      cwd: dir,
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        BOSS_CLI_UPDATE_CHECK_STATE_PATH: statePath,
        BOSS_BROWSER_REMOTE_DEBUGGING_PORT: '59999',
        npm_lifecycle_event: '',
        ...env,
      },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.ifError(res.error);
    assert.equal(res.signal, null);
    return res;
  };
}

async function loadLoginSource(imports) {
  const source = await readFile(new URL('../src/toolset/login.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const stderr = [];
  vm.runInNewContext(outputText, {
    exports,
    process: { env: {} },
    URL,
    Date,
    setTimeout,
    console: { error: (...args) => stderr.push(args.join(' ')) },
    require(specifier) {
      assert.ok(Object.hasOwn(imports, specifier), 'unmocked dependency: ' + specifier);
      return imports[specifier];
    },
  });
  return { ...exports, stderr };
}

test('resolveCliExitCode 映射 AuthExpiredError=2、RiskControlError/BossPageRiskError=3、一般错误=1', () => {
  assert.equal(resolveCliExitCode(new AuthExpiredError('expired')), 2);
  assert.equal(resolveCliExitCode(new RiskControlError('risk')), 3);
  assert.equal(resolveCliExitCode(new BossPageRiskError('page risk')), 3);
  assert.equal(resolveCliExitCode(new Error('generic')), 1);
  assert.equal(resolveCliExitCode('plain string'), 1);
});

test('shutdown 与非交互 quit 别名支持 --json 且 stdout 仅含纯 JSON', (t) => {
  const run = makeCliRunner(t);
  for (const cmd of ['shutdown', 'quit']) {
    const res = run([cmd, '--json']);
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.success, true);
    assert.equal(parsed.command, 'shutdown');
    assert.equal(parsed.running, false);
    assert.equal(parsed.closed, false);
    assert.match(parsed.message, /没有在跑的 Boss 浏览器/);
  }
});

test('非交互命令别名路由一致且无原始堆栈泄漏', (t) => {
  const run = makeCliRunner(t);
  const cases = [
    [['chatlist', '--bad-flag', '--json'], /list 不支持参数/],
    [['joblist', '--bad-flag', '--json'], /用法: positions/],
    [['resume', '--json'], /用法: preview/],
    [['chatmsg', '--json'], /用法: chat/],
    [['login', '--wait', '--no-wait', '--json'], /--wait 与 --no-wait 不能同时使用/],
  ];
  for (const [args, pattern] of cases) {
    const res = run(args);
    assert.equal(res.status, 1, args.join(' '));
    assert.equal(res.stdout, '');
    assert.match(res.stderr, pattern);
    assert.doesNotMatch(res.stderr, /^\s+at\s+/m);
  }
});

test('login 在已登录时探测并直接复用现有会话，--force 跳过复用', async () => {
  const calls = { raised: 0, navigated: 0, detached: 0 };
  const page = {
    isClosed: () => false,
    url: () => 'https://www.zhipin.com/web/chat/index',
    evaluate: async () => ({ hasNickname: true, navLoginCta: false, hasLogoutHint: true }),
    async bringToFront() { calls.raised++; },
    async goto() { calls.navigated++; },
  };
  const login = await loadLoginSource({
    '../browser/index.js': {
      ensureAndGetBrowser: async () => ({}),
      getPageRef: () => page,
      setSessionPage: () => undefined,
      probeRemoteHeadless: async () => false,
      async detachBrowserSession() { calls.detached++; },
    },
    '../common/auth.js': auth,
  });

  const reused = await login.runLoginDetailed();
  assert.equal(reused.success, true);
  assert.equal(reused.reused, true);
  assert.equal(reused.loggedIn, true);
  assert.equal(reused.waited, false);
  assert.deepEqual(calls, { raised: 0, navigated: 0, detached: 1 });

  const forced = await login.runLoginDetailed({ force: true, wait: false });
  assert.equal(forced.success, true);
  assert.equal(forced.reused, false);
  assert.equal(forced.waited, false);
  assert.deepEqual(calls, { raised: 1, navigated: 1, detached: 2 });
});

test('login --wait 轮询直到登录成功并将进度输出到 stderr', async () => {
  let currentUrl = 'https://www.zhipin.com/web/user/?ka=header-login';
  let polls = 0;
  const page = {
    isClosed: () => false,
    url: () => {
      polls += 1;
      if (polls >= 2) {
        currentUrl = 'https://www.zhipin.com/web/chat/index';
      }
      return currentUrl;
    },
    evaluate: async () => ({ hasNickname: true, navLoginCta: false, hasLogoutHint: true }),
    async bringToFront() {},
    async goto() {},
  };
  const login = await loadLoginSource({
    '../browser/index.js': {
      ensureAndGetBrowser: async () => ({}),
      getPageRef: () => page,
      setSessionPage: () => undefined,
      probeRemoteHeadless: async () => false,
      async detachBrowserSession() {},
    },
    '../common/auth.js': auth,
  });

  const result = await login.runLoginDetailed({ wait: true, timeout: 10 });
  assert.equal(result.success, true);
  assert.equal(result.reused, false);
  assert.equal(result.loggedIn, true);
  assert.equal(result.waited, true);
  assert.ok(login.stderr.some((line) => line.includes('正在等待人工完成登录')));
});
