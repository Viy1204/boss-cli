import { seeded } from './seeded.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compiled = new Map(
  await Promise.all(
    [
      '../src/common/ensure_page.ts',
      '../src/toolset/list.ts',
      '../src/cli/cliRouter.ts',
    ].map(async (path) => {
      const source = await readFile(new URL(path, import.meta.url), 'utf8');
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return [path, outputText];
    }),
  ),
);

class BossPageRiskError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BossPageRiskError';
  }
}

class Element {
  constructor(
    className = '',
    textContent = '',
    children = [],
    tagName = 'DIV',
    attrs = {},
  ) {
    this.className = className;
    this.ownText = textContent;
    this.children = [];
    this.parentElement = null;
    this.tagName = tagName;
    this.attrs = { ...attrs };
    this.style = {
      display: 'block',
      visibility: 'visible',
      overflowY: 'visible',
    };
    this.clientHeight = 0;
    this.scrollHeight = 0;
    this._scrollTop = 0;
    this.append(...children);
  }
  get scrollTop() {
    return this._scrollTop;
  }
  set scrollTop(val) {
    const maxTop = Math.max(0, this.scrollHeight - this.clientHeight);
    this._scrollTop = Math.max(0, Math.min(val, maxTop));
  }
  append(...children) {
    children.forEach((child) => {
      child.parentElement = this;
      this.children.push(child);
    });
  }
  get textContent() {
    return (
      this.ownText + this.children.map((child) => child.textContent).join('')
    );
  }
  get classList() {
    return { contains: (name) => this.className.split(/\s+/).includes(name) };
  }
  getAttribute(name) {
    if (Object.hasOwn(this.attrs, name)) return this.attrs[name];
    if (name === 'aria-selected')
      return String(this.classList.contains('selected'));
    return null;
  }
  click() {}
  dispatchEvent(event) {
    if (event.type === 'click') this.click();
  }
  closest(selector) {
    for (let current = this; current; current = current.parentElement) {
      if (matches(current, selector)) return current;
    }
    return null;
  }
  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  querySelectorAll(selector) {
    return this.descendants().filter((child) => matches(child, selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matches(element, selector) {
  const matchesToken = (node, token) => {
    const tag = token.match(/^[a-z][\w-]*/i)?.[0];
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    return [...token.matchAll(/\.([\w-]+)/g)].every(([, name]) =>
      node.classList.contains(name),
    );
  };
  return selector.split(',').some((part) => {
    const tokens = part
      .trim()
      .replace(/\s*>\s*/g, ' > ')
      .split(/\s+/);
    const visit = (node, index) => {
      if (!node || !matchesToken(node, tokens[index])) return false;
      if (index === 0) return true;
      if (tokens[index - 1] === '>')
        return visit(node.parentElement, index - 2);
      for (
        let parent = node.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        if (visit(parent, index - 1)) return true;
      }
      return false;
    };
    return visit(element, tokens.length - 1);
  });
}

function makeRows(
  count,
  { prefix = '候选人', unreadEvery = 5, withDataId = true } = {},
) {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    return {
      id: withDataId ? `id-${prefix}-${n}` : '',
      name: `${prefix}${String(n).padStart(3, '0')}`,
      job: '前端工程师',
      time: '10:00',
      message: `消息${n}`,
      badge: n % unreadEvery === 0 ? String((n % 3) + 1) : '',
    };
  });
}

function listFixture(config = {}) {
  const rowHeight = config.rowHeight ?? 72;
  const clientHeight = config.clientHeight ?? 600;
  const windowSize = config.windowSize ?? 40;
  const state = {
    now: 0,
    scheduled: [],
    url: 'https://www.zhipin.com/web/chat/index',
    currentTab: config.initialTab ?? '全部',
    filterTab: 'all',
    maxScrollTop: 0,
    scrollMoves: 0,
    riskError: null,
    evaluateCount: 0,
    tabClicks: [],
  };

  const tabData = config.tabs ?? {
    全部: makeRows(config.allCount ?? 50),
  };
  const tabLabels = config.tabLabels ?? Object.keys(tabData);
  const tabLoaded = new Map();
  const lazyTriggered = new Set();
  for (const [tabName, rows] of Object.entries(tabData)) {
    const initial = config.initialLoadedByTab?.[tabName] ?? rows.length;
    tabLoaded.set(tabName, Math.min(initial, rows.length));
  }

  const advance = (ms) => {
    const deadline = state.now + ms;
    while (state.scheduled.some((ev) => ev.at <= deadline)) {
      state.scheduled.sort((a, b) => a.at - b.at);
      const ev = state.scheduled.shift();
      state.now = ev.at;
      ev.run();
    }
    state.now = deadline;
  };
  const schedule = (delay, run) => {
    if (delay > 0) state.scheduled.push({ at: state.now + delay, run });
    else run();
  };

  const document = new Element();
  const scroller = new Element('user-list b-scroll-stable');
  scroller.style.overflowY = 'hidden';
  scroller.clientHeight = clientHeight;
  document.append(scroller);

  const buildRowElement = (row) => {
    const children = [
      new Element('geek-name', row.name),
      new Element('source-job', row.job ?? '工程师'),
      new Element('time', row.time ?? '今天'),
      new Element('push-text', row.message ?? '你好'),
    ];
    if (row.badge !== null && row.badge !== undefined) {
      children.push(new Element('badge-count', row.badge));
    }
    const attrs = row.id ? { 'data-id': row.id } : {};
    const geekItem = new Element('geek-item', '', children, 'DIV', attrs);
    return new Element('geek-item-wrap', '', [geekItem]);
  };

  const renderWindow = () => {
    const allRows = tabData[state.currentTab] ?? [];
    const loadedCount = tabLoaded.get(state.currentTab) ?? allRows.length;
    scroller.scrollHeight = loadedCount * rowHeight;
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (scroller._scrollTop > maxTop) scroller._scrollTop = maxTop;

    const firstVisible = Math.floor(scroller._scrollTop / rowHeight);
    const start = Math.max(
      0,
      Math.min(Math.max(0, loadedCount - windowSize), firstVisible - 2),
    );
    const end = Math.min(loadedCount, start + windowSize);

    scroller.children = [];
    const slice = allRows.slice(start, end).map(buildRowElement);
    scroller.append(...slice);
  };

  const triggerScrollSideEffects = () => {
    const next = scroller._scrollTop;
    renderWindow();

    const loadedCount = tabLoaded.get(state.currentTab) ?? 0;
    const totalCount = (tabData[state.currentTab] ?? []).length;
    if (
      next + scroller.clientHeight >= scroller.scrollHeight - 2 &&
      loadedCount < totalCount &&
      !lazyTriggered.has(`${state.currentTab}:${loadedCount}`)
    ) {
      lazyTriggered.add(`${state.currentTab}:${loadedCount}`);
      const batch = config.lazyBatchSize ?? 25;
      schedule(config.lazyLoadDelayMs ?? 50, () => {
        const cur = tabLoaded.get(state.currentTab) ?? 0;
        tabLoaded.set(state.currentTab, Math.min(totalCount, cur + batch));
        renderWindow();
      });
    }
  };

  scroller.dispatchEvent = (event) => {
    if (event?.type === 'scroll') {
      triggerScrollSideEffects();
    }
  };

  Object.defineProperty(scroller, 'scrollTop', {
    get() {
      return this._scrollTop;
    },
    set(val) {
      const prev = this._scrollTop;
      const maxTop = Math.max(0, this.scrollHeight - this.clientHeight);
      const next = Math.max(0, Math.min(val, maxTop));
      this._scrollTop = next;
      if (next !== prev) state.scrollMoves++;
      if (next > state.maxScrollTop) state.maxScrollTop = next;
      config.onScroll?.({ prev, next, state, tabData });
      if (!config.requireScrollEvent) {
        triggerScrollSideEffects();
      }
    },
  });

  if (config.includeTopTabs !== false) {
    const labelList = new Element('label-list');
    const labelItems = tabLabels.map((rawLabel) => {
      const cleanName = rawLabel
        .replace(/\s+/g, '')
        .replace(/[（(]\d+\+?[)）]$/, '');
      const item = new Element(
        cleanName === state.currentTab
          ? 'chat-label-item selected'
          : 'chat-label-item',
        rawLabel,
      );
      item.click = () => {
        state.tabClicks.push(cleanName);
        labelItems.forEach((x) => {
          x.className = 'chat-label-item';
        });
        schedule(config.tabSwitchDelayMs ?? 20, () => {
          item.className = 'chat-label-item selected';
          state.currentTab = cleanName;
          scroller._scrollTop = 0;
          renderWindow();
        });
      };
      return item;
    });
    labelList.append(...labelItems);
    document.append(new Element('chat-label', '', [labelList]));
  }

  const filterSpans = ['all', 'unread'].map((key) => {
    const span = new Element(
      key === 'all' ? 'selected' : '',
      key === 'all' ? '全部' : '未读',
      [],
      'SPAN',
    );
    span.click = () => {
      filterSpans.forEach((s) => {
        s.className = '';
      });
      span.className = 'selected';
      state.filterTab = key;
    };
    return span;
  });
  document.append(new Element('chat-message-filter-left', '', filterSpans));

  renderWindow();

  const evaluate = (script) => {
    assert.equal(typeof script, 'string', '注入浏览器的表达式必须为字符串');
    state.evaluateCount++;
    return vm.runInNewContext(script, {
      document,
      window: { getComputedStyle: (el) => el.style },
      HTMLElement: Element,
      Event: class {
        constructor(type) {
          this.type = type;
        }
      },
      MouseEvent: class {
        constructor(type) {
          this.type = type;
        }
      },
      Error,
    });
  };

  const page = {
    url: () => state.url,
    isClosed: () => false,
    goto: async () => {
      throw new Error('不应重新导航');
    },
    evaluate: async (script) => evaluate(script),
    waitForFunction: async (script, options = {}) => {
      if (evaluate(script)) return;
      const timeout = options.timeout ?? 8_000;
      const deadline = state.now + timeout;
      const interval = options.polling ?? 100;
      while (state.now + interval <= deadline) {
        advance(interval);
        if (evaluate(script)) return;
      }
      advance(deadline - state.now);
      throw new Error(`Waiting failed: ${timeout}ms exceeded`);
    },
  };

  const loadSource = (path, imports) => {
    const exports = {};
    vm.runInNewContext(
      compiled.get(path),
      {
        exports,
        Error,
        Date: class extends Date {
          static now() {
            return state.now;
          }
        },
        require: (specifier) => {
          assert.ok(
            Object.hasOwn(imports, specifier),
            '未隔离的依赖：' + specifier,
          );
          return imports[specifier];
        },
      },
      { filename: path },
    );
    return exports;
  };

  const browser = {
    LIST_FILTER_GAP_MS: { min: 10, max: 10 },
    LIST_LAZY_LOAD_WAIT_MS: { min: 100, max: 100 },
    LIST_POLL_MS: { min: 50, max: 50 },
    LIST_MIN_BEFORE_READY_MS: 0,
    OPEN_CHAT_SCROLL_GAP_MS: { min: 10, max: 10 },
    sleepRandom: async (min) => advance(min),
  };
  const auth = {
    BOSS_CHAT_INDEX_URL: 'https://www.zhipin.com/web/chat/index',
    isBossChatIndexUrl: (url) => new URL(url).pathname === '/web/chat/index',
  };
  const session = {
    withBossSessionPage: async (callback) => callback(page),
    assertNoPageRisk: () => {
      if (state.riskError) throw state.riskError;
    },
    getBossPageRiskState: () =>
      state.riskError ? { message: state.riskError.message } : null,
  };

  const list = loadSource('../src/toolset/list.ts', {
    '../browser/index.js': browser,
    '../common/auth.js': auth,
    '../common/ensure_page.js': loadSource('../src/common/ensure_page.ts', {}),
    '../common/boss_session_page.js': session,
  });

  return { state, page, scroller, list, tabData };
}

function cliFixture() {
  const calls = [];
  const tabs = ['全部', '新招呼', '沟通中', '已约面'];
  const imports = {
    'node:readline/promises': {},
    'node:process': {},
    '../browser/index.js': { resolveHeadlessFromEnv: () => false },
    '../toolset/index.js': {
      CHAT_LIST_TABS: tabs,
      parseChatListTab: (raw) => {
        const trimmed = String(raw).trim();
        return tabs.includes(trimmed) ? trimmed : null;
      },
      implListCandidates: async (opts = {}) => {
        calls.push({ unread: false, opts: structuredClone(opts) });
        return 'list-ok';
      },
      implListUnreadCandidates: async (opts = {}) => {
        calls.push({ unread: true, opts: structuredClone(opts) });
        return 'unread-ok';
      },
    },
    './banner.js': {},
    './version.js': {},
    '../common/busy_lock.js': {},
  };
  const exports = {};
  vm.runInNewContext(compiled.get('../src/cli/cliRouter.ts'), {
    exports,
    process: { env: {} },
    require: (name) => {
      assert.ok(Object.hasOwn(imports, name), '未隔离的依赖：' + name);
      return imports[name];
    },
  });
  return { calls, execute: exports.executeCommand };
}

test('默认 boss list 与 boss list --unread 保持零滚动并保留精确旧版输出', async () => {
  const f = listFixture({ allCount: 60 });
  const allOut = await f.list.runGetCandidateList();
  assert.equal(f.state.maxScrollTop, 0, '默认 window 模式不应触发滚动');
  assert.ok(
    allOut.startsWith(
      '沟通列表共 40 人，其中 8 人有未读消息。\n候选人明细：\n',
    ),
  );
  assert.match(allOut, /1\. 候选人001/);
  assert.match(allOut, /40\. 候选人040/);
  assert.doesNotMatch(allOut, /41\. 候选人041/);

  const unreadOut = await f.list.runGetCandidateList({ unreadOnly: true });
  assert.equal(f.state.maxScrollTop, 0);
  assert.ok(
    unreadOut.startsWith(
      '未读筛选：共 8 人（从全量列表按未读角标筛选）。\n候选人明细：\n',
    ),
  );
  assert.match(unreadOut, /1\. 候选人005/);
  assert.match(unreadOut, /8\. 候选人040/);
});

test('--all 穿透 40 条虚拟窗口与触底懒加载收集全量会话并在 --unread 下精确过滤，结束后复位滚动位置', async () => {
  const f = listFixture({
    tabs: { 全部: makeRows(95) },
    initialLoadedByTab: { 全部: 55 },
    lazyBatchSize: 20,
  });

  const allOut = await f.list.runGetCandidateList({ mode: { kind: 'all' } });
  assert.ok(
    allOut.startsWith(
      '沟通列表共 95 人，其中 19 人有未读消息（已读取全部 95 人，已到底）。',
    ),
    allOut,
  );
  assert.match(allOut, /1\. 候选人001/);
  assert.match(allOut, /56\. 候选人056/);
  assert.match(allOut, /95\. 候选人095/);
  assert.equal(f.scroller.scrollTop, 0, '读取结束后应将列表滚回顶部');

  const unreadOut = await f.list.runGetCandidateList({
    unreadOnly: true,
    mode: { kind: 'all' },
  });
  assert.ok(
    unreadOut.startsWith(
      '未读筛选：共 19 人（已读取全部 95 人，已到底，按未读角标筛选）。',
    ),
    unreadOut,
  );
  assert.match(unreadOut, /1\. 候选人005/);
  assert.match(unreadOut, /19\. 候选人095/);
});

test('最小化窗口下虚拟列表仅响应显式 scroll 事件时仍可完整翻页并回顶复位', async () => {
  const f = listFixture({
    tabs: { 全部: makeRows(85) },
    initialLoadedByTab: { 全部: 55 },
    lazyBatchSize: 30,
    requireScrollEvent: true,
  });

  const out = await f.list.runGetCandidateList({ mode: { kind: 'all' } });
  assert.ok(
    out.startsWith(
      '沟通列表共 85 人，其中 17 人有未读消息（已读取全部 85 人，已到底）。',
    ),
    out,
  );
  assert.match(out, /85\. 候选人085/);
  assert.equal(f.scroller.scrollTop, 0);
  const firstVisibleName = f.scroller.querySelector('.geek-name')?.textContent;
  assert.equal(firstVisibleName, '候选人001');
});

test('去重优先使用 data-id 保留同名同消息候选人，无 data-id 时按复合文本去重并在后续轮次更新更高未读角标', async () => {
  const sameTextRows = [
    {
      id: 'uid-1',
      name: '张伟',
      job: '架构师',
      time: '今天',
      message: '您好',
      badge: '',
    },
    {
      id: 'uid-2',
      name: '张伟',
      job: '架构师',
      time: '今天',
      message: '您好',
      badge: '1',
    },
    ...makeRows(3, { prefix: '前置' }),
    {
      id: '',
      name: '无ID候选',
      job: '测试',
      time: '昨天',
      message: '在吗',
      badge: '',
    },
    ...makeRows(42, { prefix: '填充' }),
  ];

  const f = listFixture({
    tabs: { 全部: sameTextRows },
    onScroll: ({ next, tabData }) => {
      if (next > 0) {
        tabData.全部[5].badge = '3';
      }
    },
  });

  const out = await f.list.runGetCandidateList({ mode: { kind: 'all' } });
  assert.ok(
    out.startsWith(
      '沟通列表共 48 人，其中 10 人有未读消息（已读取全部 48 人，已到底）。',
    ),
    out,
  );
  assert.match(
    out,
    /1\. 张伟｜架构师｜时间:今天｜消息:您好\n2\. 张伟｜架构师｜未读:1｜时间:今天｜消息:您好/,
  );
  assert.match(out, /6\. 无ID候选｜测试｜未读:3｜时间:昨天｜消息:在吗/);
});

test('--limit 分别在小于 40、大于 40 及总数不足或刚好等于上限时输出正确截断状态', async () => {
  const f = listFixture({ allCount: 80 });

  const under40 = await f.list.runGetCandidateList({
    mode: { kind: 'limit', limit: 12 },
  });
  assert.ok(
    under40.startsWith(
      '沟通列表共 12 人，其中 2 人有未读消息（已读取 12 人，按 --limit 12 截断（仍有更多未读入））。',
    ),
    under40,
  );
  assert.doesNotMatch(under40, /13\. 候选人013/);

  const over40 = await f.list.runGetCandidateList({
    mode: { kind: 'limit', limit: 50 },
  });
  assert.ok(
    over40.startsWith(
      '沟通列表共 50 人，其中 10 人有未读消息（已读取 50 人，按 --limit 50 截断（仍有更多未读入））。',
    ),
    over40,
  );
  assert.match(over40, /50\. 候选人050/);
  assert.doesNotMatch(over40, /51\. 候选人051/);

  const exactUnderWindow = listFixture({ allCount: 25 });
  const exactUnderWindowOut = await exactUnderWindow.list.runGetCandidateList({
    mode: { kind: 'limit', limit: 25 },
  });
  assert.ok(
    exactUnderWindowOut.startsWith(
      '沟通列表共 25 人，其中 5 人有未读消息（已读取全部 25 人，已到底）。',
    ),
    exactUnderWindowOut,
  );

  const exactFixture = listFixture({ allCount: 50, windowSize: 11 });
  const exactEnd = await exactFixture.list.runGetCandidateList({
    mode: { kind: 'limit', limit: 50 },
  });
  assert.ok(
    exactEnd.startsWith(
      '沟通列表共 50 人，其中 10 人有未读消息（已读取全部 50 人，已到底）。',
    ),
    exactEnd,
  );

  const fewerFixture = listFixture({ allCount: 30 });
  const fewerEnd = await fewerFixture.list.runGetCandidateList({
    mode: { kind: 'limit', limit: 50 },
  });
  assert.ok(
    fewerEnd.startsWith(
      '沟通列表共 30 人，其中 6 人有未读消息（已读取全部 30 人，已到底）。',
    ),
    fewerEnd,
  );
});

test('--tab 切换带数量后缀的顶部分类并支持跨页与未读；后续默认 list 切回「全部」', async () => {
  const f = listFixture({
    tabs: {
      全部: makeRows(30, { prefix: '全' }),
      新招呼: makeRows(64, { prefix: '招' }),
      沟通中: makeRows(15, { prefix: '聊' }),
      已约面: makeRows(4, { prefix: '面' }),
    },
    tabLabels: ['全部', '新招呼(64)', '沟通中(15)', '已约面(4)'],
  });

  const windowTab = await f.list.runGetCandidateList({ tab: '新招呼' });
  assert.ok(
    windowTab.startsWith(
      '沟通列表（新招呼）共 40 人，其中 8 人有未读消息（当前仅读取首屏窗口，如需完整列表可用 --all 或 --limit <数量>）。',
    ),
    windowTab,
  );
  assert.match(windowTab, /1\. 招001/);
  assert.deepEqual(
    f.state.tabClicks,
    ['新招呼'],
    '单次切 tab 不应重复触发点击',
  );

  const windowTabUnread = await f.list.runGetCandidateList({
    tab: '新招呼',
    unreadOnly: true,
  });
  assert.ok(
    windowTabUnread.startsWith(
      '未读筛选（新招呼）：共 8 人（当前首屏窗口共 40 人，当前仅读取首屏窗口，如需完整列表可用 --all 或 --limit <数量>，按未读角标筛选）。',
    ),
    windowTabUnread,
  );

  const allTab = await f.list.runGetCandidateList({
    tab: '新招呼',
    mode: { kind: 'all' },
  });
  assert.ok(
    allTab.startsWith(
      '沟通列表（新招呼）共 64 人，其中 12 人有未读消息（已读取全部 64 人，已到底）。',
    ),
    allTab,
  );
  assert.match(allTab, /64\. 招064/);

  const defaultAfterTab = await f.list.runGetCandidateList();
  assert.equal(f.state.currentTab, '全部', '省略 --tab 时应切回「全部」分类');
  assert.ok(
    defaultAfterTab.startsWith('沟通列表共 30 人，其中 6 人有未读消息。'),
    defaultAfterTab,
  );
});

test('显式传入 --tab 但分类项缺失或分类栏不存在时明确报错', async () => {
  const missingItem = listFixture({
    tabs: { 全部: makeRows(10), 沟通中: makeRows(5) },
    tabLabels: ['全部', '沟通中(5)'],
  });
  await assert.rejects(
    missingItem.list.runGetCandidateList({ tab: '已约面' }),
    /已约面[\s\S]*全部[\s\S]*沟通中/,
  );

  const missingBar = listFixture({
    includeTopTabs: false,
    tabs: { 全部: makeRows(10) },
  });
  await assert.rejects(
    missingBar.list.runGetCandidateList({ tab: '新招呼' }),
    /新招呼|chat-label|分类/,
  );
});

test('滚动过程中触发页面风控熔断时立即中止而不返回残缺列表', async () => {
  const f = listFixture({
    allCount: 90,
    onScroll: ({ state }) => {
      if (state.scrollMoves >= 2) {
        state.riskError = new BossPageRiskError('检测到风控验证页反弹');
      }
    },
  });

  await assert.rejects(
    f.list.runGetCandidateList({ mode: { kind: 'all' } }),
    (err) =>
      err instanceof BossPageRiskError && /风控验证页反弹/.test(err.message),
  );
});

test('CLI list 参数校验拒绝非法组合并正确分发合法组合', async () => {
  for (const args of [
    ['--all', '--limit', '50'],
    ['--limit', '0'],
    ['--limit', '-3'],
    ['--limit', '1.5'],
    ['--limit', 'abc'],
    ['--limit'],
    ['--limit='],
    ['--limit=9007199254740992'],
    ['--tab', '未知'],
    ['--tab'],
    ['--tab='],
    ['--unknown'],
    ['--foo', 'bar'],
    ['extra'],
  ]) {
    const cli = cliFixture();
    await assert.rejects(
      cli.execute(['list', ...args]),
      /list|用法|--limit|--tab|不支持/,
      args.join(' '),
    );
    assert.deepEqual(cli.calls, [], args.join(' '));
  }

  {
    const cli = cliFixture();
    assert.equal(await cli.execute(['list']), 'list-ok');
    assert.equal(cli.calls.length, 1);
    assert.equal(cli.calls[0].unread, false);
    assert.equal(cli.calls[0].opts.mode?.kind ?? 'window', 'window');
    assert.equal(cli.calls[0].opts.tab, undefined);
  }
  {
    const cli = cliFixture();
    assert.equal(await cli.execute(['list', '--unread']), 'unread-ok');
    assert.equal(cli.calls.length, 1);
    assert.equal(cli.calls[0].unread, true);
    assert.equal(cli.calls[0].opts.mode?.kind ?? 'window', 'window');
  }
  {
    const cli = cliFixture();
    assert.equal(await cli.execute(['list', '--all']), 'list-ok');
    assert.deepEqual(cli.calls[0], {
      unread: false,
      opts: { mode: { kind: 'all' } },
    });
  }
  {
    const cli = cliFixture();
    assert.equal(
      await cli.execute(['list', '--limit', '80', '--unread']),
      'unread-ok',
    );
    assert.deepEqual(cli.calls[0], {
      unread: true,
      opts: { mode: { kind: 'limit', limit: 80 } },
    });
  }
  {
    const cli = cliFixture();
    assert.equal(
      await cli.execute(['list', '--limit=25', '--tab=新招呼']),
      'list-ok',
    );
    assert.deepEqual(cli.calls[0], {
      unread: false,
      opts: { mode: { kind: 'limit', limit: 25 }, tab: '新招呼' },
    });
  }
  {
    const cli = cliFixture();
    assert.equal(
      await cli.execute(['list', '--tab', '沟通中', '--all', '--unread']),
      'unread-ok',
    );
    assert.deepEqual(cli.calls[0], {
      unread: true,
      opts: { mode: { kind: 'all' }, tab: '沟通中' },
    });
  }
});

test('seed 0x077e97d 虚拟窗口精确截断、去重、保持首见顺序并复位', async () => {
  const next = seeded(0x077e97d);
  for (let i = 0; i < 32; i++) {
    const count = 12 + next(85);
    const limit = [count, count - 1, count + 1, 1 + next(count)][i % 4];
    const f = listFixture({ allCount: count, windowSize: 12 + next(29) });
    const result = await f.list.collectCandidateList(f.page, {
      kind: 'limit',
      limit,
    });
    assert.deepEqual(
      Array.from(result.items, (r) => r.name),
      makeRows(count)
        .slice(0, limit)
        .map((r) => r.name),
    );
    assert.equal(result.stopReason, count > limit ? 'limit' : 'end');
    assert.equal(f.scroller.scrollTop, 0);
  }
});
