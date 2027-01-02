import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getBossPageRiskState,
  installBossBrowserPageGuards,
  installBossPageGuards,
} from '../dist/common/boss_page_guards.js';

const RISK_URL = 'https://www.zhipin.com/web/passport/zp/verify.html?from=chat';
const CHAT_INDEX_URL = 'https://www.zhipin.com/web/chat/index';

function createFakePage(initialUrl = CHAT_INDEX_URL) {
  const listeners = new Map();
  const cdpCalls = [];
  const gotos = [];
  const mainFrame = { url: () => page.currentUrl };

  const page = {
    currentUrl: initialUrl,
    gotos,
    cdpCalls,
    isClosed: () => false,
    url: () => page.currentUrl,
    mainFrame: () => mainFrame,
    evaluateOnNewDocument: async () => {},
    evaluate: async () => {},
    on: (event, cb) => {
      const arr = listeners.get(event) ?? [];
      arr.push(cb);
      listeners.set(event, arr);
    },
    createCDPSession: async () => ({
      send: async (method, params) => {
        cdpCalls.push({ method, params });
      },
      on: () => {},
    }),
    goto: async (url) => {
      gotos.push(url);
      page.currentUrl = url;
    },
    emitMainFrameNavigated: (url) => {
      page.currentUrl = url;
      for (const cb of listeners.get('framenavigated') ?? []) {
        cb(mainFrame);
      }
    },
  };
  return page;
}

function silenceStderr() {
  const original = console.error;
  const messages = [];
  console.error = (msg) => messages.push(String(msg));
  return {
    messages,
    restore: () => {
      console.error = original;
    },
  };
}

test('风险页反弹超过阈值后熔断，不再无限跳回沟通页', async () => {
  const page = createFakePage();
  const stderr = silenceStderr();
  try {
    await installBossPageGuards(page);
    for (let i = 0; i < 6; i++) {
      page.emitMainFrameNavigated(RISK_URL);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    stderr.restore();
  }

  const bounces = page.gotos.filter((u) => u === CHAT_INDEX_URL);
  assert.equal(bounces.length, 3, '窗口内最多反弹 3 次');

  const state = getBossPageRiskState(page);
  assert.ok(state, '应记录熔断状态');
  assert.equal(state.kind, 'risk_navigation');
  assert.equal(state.url, RISK_URL);
  assert.ok(stderr.messages.some((m) => m.includes('风控/验证页')));

  const lastFetchEnable = page.cdpCalls
    .filter((c) => c.method === 'Fetch.enable')
    .at(-1);
  const patterns = lastFetchEnable.params.patterns.map((p) => p.urlPattern);
  assert.ok(
    !patterns.some((p) => p.includes('verify')),
    '熔断后应放行验证页导航，让用户手动完成验证',
  );
  assert.ok(page.gotos.includes(RISK_URL), '熔断后应把验证页展示出来');
});

test('同一页面反复自刷新时熔断并给出原因', async () => {
  const page = createFakePage();
  const stderr = silenceStderr();
  try {
    await installBossPageGuards(page);
    for (let i = 0; i < 5; i++) {
      page.emitMainFrameNavigated(CHAT_INDEX_URL);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    stderr.restore();
  }

  const state = getBossPageRiskState(page);
  assert.ok(state, '应记录熔断状态');
  assert.equal(state.kind, 'reload_loop');
  assert.equal(page.gotos.length, 0, '自刷新循环不应触发额外导航');
});

test('命令启动时页面已停在验证页则立即熔断', async () => {
  const page = createFakePage(RISK_URL);
  const stderr = silenceStderr();
  try {
    await installBossPageGuards(page);
  } finally {
    stderr.restore();
  }

  const state = getBossPageRiskState(page);
  assert.ok(state);
  assert.equal(state.kind, 'risk_navigation');
  assert.equal(page.gotos.length, 0, '不应再尝试跳回沟通页');
});

test('正常沟通页不触发熔断', async () => {
  const page = createFakePage();
  await installBossPageGuards(page);
  page.emitMainFrameNavigated('https://www.zhipin.com/web/chat/recommend');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(getBossPageRiskState(page), null);
  assert.equal(page.gotos.length, 0);
});

test('导航中的旁页不影响会话，重新注入仅注册一次，活动页与预载失败必须抛出', async (t) => {
  const stderr = silenceStderr();
  t.after(stderr.restore);
  const active = createFakePage();
  const other = createFakePage('https://unrelated.invalid/');
  const browser = { pages: () => [other, active], on() {} };
  const navigation = new Error(
    'Execution context was destroyed, most likely because of a navigation.',
  );
  let registrations = 0,
    injections = 0;
  other.evaluateOnNewDocument = async () => {
    registrations++;
  };
  other.evaluate = async () => {
    if (++injections === 1) throw navigation;
  };
  await installBossBrowserPageGuards(browser, active);
  assert.ok(active.cdpCalls.length > 0);
  assert.ok(stderr.messages.some((message) => message.includes('导航')));
  await installBossBrowserPageGuards(browser, active);
  await installBossPageGuards(other);
  assert.deepEqual([registrations, injections], [1, 2]);
  const bad = createFakePage();
  browser.pages = () => [bad, active];
  bad.evaluateOnNewDocument = async () => {
    throw navigation;
  };
  await assert.rejects(
    installBossBrowserPageGuards(browser, active),
    navigation,
  );
  bad.evaluateOnNewDocument = async () => {};
  bad.evaluate = async () => {
    throw navigation;
  };
  await assert.rejects(installBossBrowserPageGuards(browser, bad), navigation);
  bad.evaluate = async () => {
    throw Error('unexpected injection failure');
  };
  await assert.rejects(
    installBossBrowserPageGuards(browser, active),
    /unexpected injection failure/,
  );
});

test('目标事件与会话并发安装时只注册一次', async () => {
  const page = createFakePage();
  let registrations = 0,
    injections = 0;
  page.evaluateOnNewDocument = async () => {
    registrations++;
  };
  page.evaluate = async () => {
    injections++;
  };
  await Promise.all([installBossPageGuards(page), installBossPageGuards(page)]);
  assert.deepEqual(
    [registrations, injections, page.cdpCalls.length],
    [1, 1, 2],
  );
});

test('页面诊断在上下文销毁时静默，其他写入错误保留诊断', async (t) => {
  const stderr = silenceStderr();
  t.after(stderr.restore);
  const page = createFakePage();
  let paused, problem;
  page.createCDPSession = async () => ({
    on: (name, cb) => {
      if (name === 'Fetch.requestPaused') paused = cb;
    },
    send: async (name) => {
      if (name === 'Runtime.evaluate') throw new Error(problem);
    },
  });
  await installBossPageGuards(page);
  for (problem of [
    'Cannot find context with specified id',
    'Execution context was destroyed',
    'unexpected protocol failure',
  ]) {
    paused({ requestId: 'fixture', request: { url: RISK_URL, method: 'GET' } });
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(stderr.messages.length, 1);
  assert.match(stderr.messages[0], /CDP 诊断写入失败/);
});
