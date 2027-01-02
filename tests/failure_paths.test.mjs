import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { closeBossModalIfPresent } from '../dist/common/boss_modal.js';
import { clickBossSidebarMenuToPath } from '../dist/common/boss_sidebar_nav.js';
import { installBossPageGuards } from '../dist/common/boss_page_guards.js';
import { waitForJobDetailReady } from '../dist/toolset/jd.js';
import {
  closeCResumePanel, countVisibleCResumeIframes, frameHasVisibleCResumeIframe, waitForVisibleCResumeIframeReady,
} from '../dist/common/c_resume_capture.js';

function isolated(file, imports, expose = '') {
  const source = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source + (expose ? '\nexport { ' + expose + ' };' : ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  const errors = [];
  const process = { env: {}, pid: 77 };
  vm.runInNewContext(outputText, {
    exports, process, setTimeout, clearTimeout, console: { error: (...args) => errors.push(args) },
    require(key) {
      assert.ok(Object.hasOwn(imports, key), key);
      return imports[key];
    },
  });
  return { ...exports, errors, process };
}

const failure = new Error('fixture operation failed');
const fail = () => { throw failure; };

test('当前文档守卫安装失败不登记为成功', async () => {
  let attempts = 0;
  let injections = 0;
  const page = {
    isClosed: () => false, evaluateOnNewDocument: () => attempts++,
    evaluate() { injections++; fail(); },
  };
  for (let i = 0; i < 2; i++) await assert.rejects(installBossPageGuards(page), failure);
  assert.deepEqual([attempts, injections], [1, 2]);
});

test('活动 frame 读取失败不能视为无弹层、已关闭或缺少职位', async () => {
  const frame = { evaluate: fail, $$: fail };
  const page = { frames: () => [frame] };
  for (const probe of [closeBossModalIfPresent, countVisibleCResumeIframes, closeCResumePanel, waitForJobDetailReady]) {
    await assert.rejects(probe(page, 100), failure);
  }
  await assert.rejects(frameHasVisibleCResumeIframe(frame), failure);
  frame.detached = true;
  assert.equal(await closeBossModalIfPresent(page), false);
  assert.equal(await countVisibleCResumeIframes(page), 0);
});

test('简历尺寸读取中断仍释放本轮已选和未读的句柄', async () => {
  const disposed = [];
  const handles = [0, 1, 2].map(i => ({
    boundingBox: () => i === 1 ? fail() : { width: 800, height: 900 },
    dispose: () => disposed.push(i),
  }));
  await assert.rejects(countVisibleCResumeIframes({ frames: () => [{ $$: () => handles }] }), failure);
  assert.deepEqual(disposed, [0, 1, 2]);
});

test('简历没有内容、上下文丢失和真实正文三种状态不可混同', async () => {
  for (const state of [null, 'not-ready', 'shell', 'content', failure]) {
    let disposed = 0;
    const handle = {
      boundingBox: () => ({ width: 900, height: 900 }), dispose: () => disposed++,
      contentFrame: () => state && { evaluate: () => state === failure ? fail() : state },
    };
    const page = { frames: () => [{ $$: () => [handle] }] };
    const ready = waitForVisibleCResumeIframeReady(page, 30);
    if (state === failure) await assert.rejects(ready, failure);
    else assert.equal(await ready, state === 'content' || state === 'shell');
    assert.ok(disposed > 0);
  }
});

const navigationErrors = [
  'Execution context was destroyed, most likely because of a navigation.',
  'Protocol error (Runtime.callFunctionOn): Cannot find context with specified id',
  'Attempted to use detached Frame 42',
];

for (const message of navigationErrors) {
  test('导航中的子 frame 不阻断其他 frame 或下一轮 ' + message, async () => {
    const navigate = () => { throw new Error(message); };
    const moving = { detached: false, evaluate: navigate, $$: navigate };
    const detail = { jobName: '虚构岗位' };
    const frames = () => [moving, { evaluate: () => detail }];
    assert.equal(await waitForJobDetailReady({ frames }, 500), detail);
    assert.equal(await closeBossModalIfPresent({ frames }), true);
    assert.equal(await frameHasVisibleCResumeIframe(moving), false);
    let reads = 0, disposed = 0;
    const child = { detached: false, evaluate: () => ++reads === 1 ? navigate() : 'content' };
    const handle = {
      contentFrame: () => child, boundingBox: () => ({ width: 800, height: 900 }),
      dispose: () => disposed++,
    };
    const page = { frames: () => [moving, { $$: () => [handle] }] };
    assert.equal(await waitForVisibleCResumeIframeReady(page, 1500), true);
    assert.deepEqual([reads, disposed], [2, 2]);
  });
}

test('导航销毁时丢弃同一 frame 的旧句柄，关闭状态未知时不得报成功', async () => {
  const navigate = () => { throw new Error(navigationErrors[0]); };
  let disposed = 0;
  const handles = [() => ({ width: 600, height: 400 }), navigate].map(boundingBox => ({
    boundingBox, dispose: () => disposed++,
  }));
  const frame = { detached: false, $$: () => handles };
  const page = { frames: () => [frame] };
  assert.equal(await countVisibleCResumeIframes(page), 0);
  assert.equal(disposed, 2);
  frame.$$ = navigate;
  assert.equal(await closeCResumePanel(page), false);
  frame.detached = true;
  assert.equal(await closeCResumePanel(page), true);
});

test('持续导航等待超时，不能沿用已销毁文档的空壳状态', async () => {
  const navigate = () => { throw new Error(navigationErrors[0]); };
  const frame = { evaluate: navigate };
  const handle = { contentFrame: () => frame, boundingBox: () => ({ width: 600, height: 400 }), dispose() {} };
  let attempts = 0;
  frame.$$ = () => [handle];
  frame.evaluate = () => ++attempts === 1 ? 'shell' : navigate();
  const page = { frames: () => [frame] };
  assert.equal(await waitForVisibleCResumeIframeReady(page, 550), false);
  assert.ok(attempts >= 2);
  await assert.rejects(waitForJobDetailReady(page, 100), /等待职位详情表单超时/);
  assert.equal(await closeBossModalIfPresent(page), false);
});

test('侧栏遮挡或导航失败不直跳或重复点击', async () => {
  const clicks = [];
  class HTMLElement {
    getAttribute() { return this.href; }
    querySelector() { return null; }
    scrollIntoView() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 80, height: 60 }; }
    contains(hit) { return this === hit; }
  }
  const link = new HTMLElement();
  link.href = '/web/chat/job/list';
  const document = { querySelectorAll: () => [link], elementFromPoint: () => null };
  const page = {
    evaluate: script => vm.runInNewContext(script, { document, URL, HTMLElement, location: new URL('https://example.invalid') }), mouse: { click: (...args) => clicks.push(args) },
    waitForFunction: fail, goto: () => assert.fail('unexpected goto'),
  };
  await assert.rejects(clickBossSidebarMenuToPath(page, '职位管理', '/web/chat/job/list'), /唯一/);
  document.elementFromPoint = () => link;
  link.href = 'https://elsewhere.invalid/web/chat/job/list';
  await assert.rejects(clickBossSidebarMenuToPath(page, '职位管理', '/web/chat/job/list'), /唯一/);
  link.href = '/web/chat/job/list';
  await assert.rejects(clickBossSidebarMenuToPath(page, '职位管理', '/web/chat/job/list'), failure);
  assert.deepEqual(clicks, [[40, 30]]);
});

test('侧栏按同源归一化路径选中唯一链接，忽略畸形及脚本地址', async () => {
  const { clickBossSidebarMenuToPath: navigate } = isolated('common/boss_sidebar_nav', {
    '../browser/index.js': { SIDEBAR_NAV_AFTER_CLICK_MS: { min: 0, max: 0 }, sleepRandom() {} },
  });
  class HTMLElement {
    constructor(href) { this.href = href; this.textContent = '职位管理'; }
    getAttribute() { return this.href; }
    querySelector() { return null; }
    scrollIntoView() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 80, height: 60 }; }
    contains(hit) { return hit === this; }
  }
  const links = ['http://[bad', 'jAvAsCrIpT:void(0)', ' javascript:alert(1)', 'https://elsewhere.invalid/'].map(href => new HTMLElement(href));
  const location = new URL('https://example.invalid/base');
  const document = { querySelectorAll: () => links, elementFromPoint: () => links.at(-1) };
  const clicked = [];
  const page = {
    evaluate: code => vm.runInNewContext(code, { URL, location, document, HTMLElement }),
    mouse: { click: () => clicked.push(links.at(-1).href) },
    waitForFunction: code => assert.equal(vm.runInNewContext(code, { location }), true),
  };
  await assert.rejects(navigate(page, '职位管理', '/'), /唯一/);
  for (const [href, dest] of [['/web/chat/job/list/?ka=menu', '/web/chat/job/list'], ['/web/chat/job/list', '/web/chat/job/list/'], ['/', '/']]) {
    links.push(new HTMLElement(href));
    location.href = new URL(href, location);
    await navigate(page, '职位管理', dest);
    assert.equal(clicked.at(-1), href);
    links.pop();
  }
  assert.equal(clicked.length, 3);
});

test('占用标记写入失败阻止执行，释放只接受已经删除', () => {
  let code = 'ENOENT';
  const lock = isolated('common/busy_lock', {
    'node:os': { homedir: () => 'fixture' }, 'node:path': { join },
    'node:fs': {
      readFileSync() { return JSON.stringify({ pid: 77, command: 'boss list', startedAt: 0, owner: 'test', others: [] }); },
      unlinkSync() { throw Object.assign(new Error(), { code }); },
      writeFileSync: fail,
    },
  });
  assert.throws(() => lock.acquireBusyLock('list', 'test'), failure);
  lock.releaseBusyLock('test');
  assert.equal(lock.errors.length, 0);
  code = 'EACCES';
  lock.releaseBusyLock('test');
  assert.equal(lock.errors.length, 1);
  assert.equal(lock.process.exitCode, 1);
});

function offlineCdp() {
  return isolated('browser/cdp_browser', {
    'node:child_process': {}, 'node:crypto': {}, 'node:fs': {}, 'node:readline': {}, 'node:path': {},
    'node:util': { promisify: () => fail }, 'puppeteer-core': {}, '../config.js': {},
  });
}

test('CDP 断开错误保留，仍释放子进程句柄且不关闭窗口', async () => {
  let unrefs = 0;
  let closes = 0;
  const page = { isClosed: () => false, url: () => 'about:blank' };
  const browser = {
    connected: true, once() {}, removeAllListeners() {}, pages: () => [page], disconnect: fail,
    close() { closes++; fail(); }, process: () => ({ unref: () => unrefs++ }),
  };
  const session = isolated('browser/browser_session', {
    './cdp_browser.js': {
      ...offlineCdp(), resolveUserDataDir: () => 'fixture',
      connectBrowser() { browser.connected = true; return browser; },
    },
    '../common/boss_page_guards.js': { installBossBrowserPageGuards() {}, installBossPageGuards() {} },
  });
  await session.ensureBrowserSession();
  page.url = fail;
  await assert.rejects(session.ensureBrowserSession(), failure);
  await assert.rejects(session.detachBrowserSession(), failure);
  assert.deepEqual([unrefs, closes, session.getBrowserRef()], [1, 0, null]);
  page.url = () => 'about:blank';
  await assert.rejects(session.ensureBrowserSession(), /仍连接/);
  browser.connected = false;
  await session.ensureBrowserSession();
  await assert.rejects(session.disconnectBrowserSession(), failure);
  assert.equal(session.getBrowserRef(), null);
  assert.equal(closes, 1);
});

test('F3 同进程切换配置时不能复用或重连旧浏览器', async () => {
  let dir = 'one';
  let connects = 0;
  const page = { isClosed: () => false, url: () => 'about:blank' };
  const browser = {
    connected: true, once() {}, removeAllListeners() {}, pages: () => [page],
    disconnect() { this.connected = false; }, process: () => null,
  };
  const session = isolated('browser/browser_session', {
    './cdp_browser.js': {
      ...offlineCdp(), resolveUserDataDir: () => dir,
      connectBrowser() { connects++; return browser; },
      clearSpawnedChromeProcessRef() {},
    },
    '../common/boss_page_guards.js': { installBossBrowserPageGuards() {} },
  });
  await session.ensureBrowserSession();
  dir = 'two';
  await assert.rejects(session.ensureBrowserSession(), /目录.*变/);
  assert.throws(() => session.getBrowserRef(), /目录.*变/);
  assert.throws(() => session.getPageRef(), /目录.*变/);
  assert.equal(connects, 1);
  await session.detachBrowserSession();
});

test('启动和清理同时失败保留两个错误，已经退出的进程不再终止', async () => {
  const { abortLaunch } = isolated('browser/cdp_browser', {
    'node:child_process': {}, 'node:crypto': {}, 'node:fs': {}, 'node:readline': {}, 'node:path': {},
    'node:util': { promisify: () => fail }, 'puppeteer-core': {}, '../config.js': {},
  }, 'abortLaunch');
  const proc = { pid: 77, exitCode: null, signalCode: null, kill: () => false, unref() {} };
  await assert.rejects(() => abortLaunch(proc, failure), e => e.errors.length === 2 && e.cause === failure);
  proc.exitCode = 0;
  await assert.rejects(() => abortLaunch(proc, failure), failure);
});
