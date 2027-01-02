import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import * as auth from '../dist/common/auth.js';

const routerSource = await readFile(new URL('../src/cli/cliRouter.ts', import.meta.url), 'utf8');
const routerTranspiled = ts.transpileModule(routerSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const loginSource = await readFile(new URL('../src/toolset/login.ts', import.meta.url), 'utf8');
const loginTranspiled = ts.transpileModule(loginSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function routerFixture(headless = false) {
  const calls = [];
  const env = { BOSS_BROWSER_HEADLESS: headless ? 'true' : 'false' };
  const imports = {
    'node:readline/promises': {},
    'node:process': {},
    '../browser/index.js': { resolveHeadlessFromEnv: () => headless },
    '../toolset/index.js': {
      implLogin: async opts => {
        calls.push({ opts: JSON.parse(JSON.stringify(opts)), headlessEnv: env.BOSS_BROWSER_HEADLESS });
        return '登录结果';
      },
    },
    './banner.js': {},
    './version.js': {},
    '../common/busy_lock.js': {},
  };
  const exports = {};
  vm.runInNewContext(routerTranspiled, {
    exports,
    process: { env },
    require: name => {
      assert.ok(Object.hasOwn(imports, name), '未隔离的依赖：' + name);
      return imports[name];
    },
  });
  return { calls, env, execute: exports.executeCommand };
}

function loginFixture(config = {}) {
  const env = { BOSS_BROWSER_HEADLESS: config.headless ? 'true' : 'false' };
  let remoteHeadless = config.headless ?? false;
  let connectedBrowser = null;
  let currentUrl = config.initialUrl ?? auth.BOSS_CHAT_INDEX_URL;
  let closed = false;
  let probeCallCount = 0;

  const events = [];
  const page = {
    url: () => currentUrl,
    isClosed: () => closed,
    async bringToFront() {
      events.push('bringToFront');
    },
    async goto(url) {
      events.push(`goto:${url}`);
      currentUrl = url;
    },
    async evaluate() {
      return { hasNickname: false, navLoginCta: true, hasLogoutHint: false };
    },
  };
  const browser = {
    pages: async () => [page],
    newPage: async () => page,
  };

  const imports = {
    '../browser/index.js': {
      detachBrowserSession: async () => {
        events.push('detach');
        connectedBrowser = null;
      },
      disconnectBrowserSession: async () => {
        events.push('disconnect');
        connectedBrowser = null;
        remoteHeadless = false;
      },
      ensureAndGetBrowser: async () => {
        events.push(`connect:headless=${env.BOSS_BROWSER_HEADLESS}`);
        connectedBrowser = browser;
        return browser;
      },
      ensureBrowserSession: async () => {
        connectedBrowser = browser;
      },
      getBrowserRef: () => connectedBrowser,
      getPageRef: () => (connectedBrowser ? page : null),
      setSessionPage: () => {},
      closeRemoteBrowser: async () => {
        events.push('closeRemote');
        remoteHeadless = false;
        return true;
      },
      probeRemoteHeadless: async () => remoteHeadless,
    },
    '../common/auth.js': {
      BOSS_CHAT_INDEX_URL: auth.BOSS_CHAT_INDEX_URL,
      isBossZhipinSiteUrl: auth.isBossZhipinSiteUrl,
      probeLoggedInFromPage: async p => {
        probeCallCount += 1;
        events.push(`probe:${p.url()}`);
        if (config.probeFn) {
          return config.probeFn(probeCallCount, p, url => {
            currentUrl = url;
          });
        }
        return { loggedIn: config.loggedIn ?? false, url: p.url() };
      },
    },
  };

  const exports = {};
  vm.runInNewContext(loginTranspiled, {
    exports,
    process: { env },
    setTimeout,
    Date,
    Promise,
    require: name => {
      assert.ok(Object.hasOwn(imports, name), '未隔离的依赖：' + name);
      return imports[name];
    },
  });
  return {
    env,
    events,
    setClosed: value => {
      closed = value;
    },
    runLogin: exports.runLogin,
  };
}

for (const [args, expected] of [
  [[], { check: false, wait: false, force: false }],
  [['--check'], { check: true, wait: false, force: false }],
  [['--wait'], { check: false, wait: true, force: false }],
  [['--wait', '--timeout', '30'], { check: false, wait: true, force: false, timeout: 30 }],
  [['--wait', '--timeout=45', '--force'], { check: false, wait: true, force: true, timeout: 45 }],
  [['--force'], { check: false, wait: false, force: true }],
]) {
  test('login CLI 参数解析：' + (args.join(' ') || '(无参数)'), async () => {
    const f = routerFixture(true);
    assert.equal(await f.execute(['login', ...args]), '登录结果');
    assert.deepEqual(f.calls, [{ opts: expected, headlessEnv: 'true' }]);
  });
}

for (const args of [
  ['--check', '--wait'],
  ['--check', '--force'],
  ['--check', '--timeout', '10'],
  ['--timeout', '0'],
  ['--timeout', '-5'],
  ['--timeout=-1'],
  ['--timeout', 'abc'],
  ['--timeout'],
  ['--timeout='],
  ['--unknown'],
  ['--check=true'],
  ['extra'],
]) {
  test('login CLI 拒绝非法或冲突参数：' + args.join(' '), async () => {
    const f = routerFixture(false);
    await assert.rejects(f.execute(['login', ...args]), /login/);
    assert.deepEqual(f.calls, []);
  });
}

test('runLogin: 已有有效登录态且未传 --force 时直接复用并保留无头模式', async () => {
  const f = loginFixture({
    headless: true,
    initialUrl: auth.BOSS_CHAT_INDEX_URL,
    loggedIn: true,
  });

  const out = await f.runLogin();

  assert.match(out, /登录态有效/);
  assert.match(out, /https:\/\/www\.zhipin\.com\/web\/chat\/index/);
  assert.equal(f.env.BOSS_BROWSER_HEADLESS, 'true');
  assert.ok(!f.events.includes('disconnect'));
  assert.ok(!f.events.includes('closeRemote'));
  assert.ok(!f.events.includes('bringToFront'));
  assert.ok(!f.events.some(e => e.includes('header-login')));
  assert.equal(f.events.at(-1), 'detach');
});

test('runLogin: 当前标签为 about:blank 时先导航到 BOSS_CHAT_INDEX_URL 再探测', async () => {
  const f = loginFixture({
    headless: true,
    initialUrl: 'about:blank',
    loggedIn: true,
  });

  const out = await f.runLogin({ check: true });

  assert.match(out, /登录态有效/);
  assert.ok(f.events.includes(`goto:${auth.BOSS_CHAT_INDEX_URL}`));
  assert.ok(f.events.includes(`probe:${auth.BOSS_CHAT_INDEX_URL}`));
  assert.equal(f.env.BOSS_BROWSER_HEADLESS, 'true');
  assert.equal(f.events.at(-1), 'detach');
});

test('runLogin: --check 未登录时报错且不打开登录页、不关闭无头浏览器', async () => {
  const f = loginFixture({
    headless: true,
    initialUrl: 'about:blank',
    loggedIn: false,
  });

  await assert.rejects(f.runLogin({ check: true }), /未登录/);

  assert.equal(f.env.BOSS_BROWSER_HEADLESS, 'true');
  assert.ok(f.events.includes(`goto:${auth.BOSS_CHAT_INDEX_URL}`));
  assert.ok(!f.events.some(e => e.includes('header-login')));
  assert.ok(!f.events.includes('disconnect'));
  assert.ok(!f.events.includes('closeRemote'));
  assert.equal(f.events.at(-1), 'detach');
});

test('runLogin: 未登录且无 --check 时关闭无头实例、切有头并打开登录页后立即返回', async () => {
  const f = loginFixture({
    headless: true,
    initialUrl: auth.BOSS_CHAT_INDEX_URL,
    loggedIn: false,
  });

  const out = await f.runLogin();

  assert.match(out, /已在浏览器中打开 Boss 登录页/);
  assert.equal(f.env.BOSS_BROWSER_HEADLESS, 'false');
  assert.ok(f.events.includes('disconnect'));
  assert.ok(f.events.includes('bringToFront'));
  assert.ok(f.events.includes('goto:https://www.zhipin.com/web/user/?ka=header-login'));
  assert.equal(f.events.at(-1), 'detach');
});

test('runLogin: --force 跳过已有会话复用并强制打开登录页', async () => {
  const f = loginFixture({
    headless: false,
    initialUrl: auth.BOSS_CHAT_INDEX_URL,
    loggedIn: true,
  });

  const out = await f.runLogin({ force: true });

  assert.match(out, /已在浏览器中打开 Boss 登录页/);
  assert.ok(!f.events.some(e => e.startsWith('probe:')));
  assert.ok(f.events.includes('goto:https://www.zhipin.com/web/user/?ka=header-login'));
  assert.equal(f.events.at(-1), 'detach');
});

test('runLogin: --wait 轮询直到登录成功并验证返回当前 URL，结束后 detach', async () => {
  const f = loginFixture({
    headless: false,
    initialUrl: 'https://www.zhipin.com/web/user/?ka=header-login',
    probeFn: (count, _page, setUrl) => {
      if (count >= 3) {
        setUrl(auth.BOSS_CHAT_INDEX_URL);
        return { loggedIn: true, url: auth.BOSS_CHAT_INDEX_URL };
      }
      return { loggedIn: false, url: 'https://www.zhipin.com/web/user/?ka=header-login' };
    },
  });

  const out = await f.runLogin({ wait: true, timeout: 5 });

  assert.match(out, /登录成功并已验证/);
  assert.match(out, /https:\/\/www\.zhipin\.com\/web\/chat\/index/);
  assert.equal(f.events.at(-1), 'detach');
});

test('runLogin: --wait 超时后抛出错误并在 finally 中 detach', async () => {
  const f = loginFixture({
    headless: false,
    initialUrl: 'https://www.zhipin.com/web/user/?ka=header-login',
    loggedIn: false,
  });

  await assert.rejects(f.runLogin({ wait: true, timeout: 0.05 }), /超时/);
  assert.equal(f.events.at(-1), 'detach');
});
