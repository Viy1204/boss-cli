import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { TimeoutError } from 'puppeteer-core';
import { validateSearchSnapshotScript } from '../dist/common/boss_greet_card_dialog.js';
import { ensureMenuListMountedAfterLoad } from '../dist/common/boss_session_page.js';
import { captureSearchPoolSnapshot, ensureInNormalSearchPage, selectNormalSearchAnyJob, selectNormalSearchJob, settleNormalSearchFrame, runKeywordSearch, assertNormalSearchFiltersClear, prepareNormalSearchJob, runNormalSearch } from '../dist/toolset/normal-search.js';

const originalTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => originalTimeout(fn, 0, ...args);
test.after(() => { globalThis.setTimeout = originalTimeout; });

function fixture({ chosen = '不限职位', actual = '游戏主程（UE5）' } = {}) {
  class El {
    constructor(text = '') { this.textContent = text; }
    scrollIntoView() {}
    click() {}
  }
  const current = new El(actual);
  const trigger = new El();
  const item = new El(chosen);
  const document = {
    querySelector: selector => selector === '.search-current-job' ? current : trigger,
    querySelectorAll: selector => selector === 'li[ka="search_select_job"]' || selector === '.search-job-list-C li[ka="search_select_job"] .job-name' ? [item] : [],
  };
  const evaluate = script => vm.runInNewContext(script, { document, HTMLElement: El });
  return { evaluate: async script => evaluate(script), waitForFunction: async script => { if (!evaluate(script)) throw new Error('岗位选择没有生效'); } };
}

test('不限职位点击没有真正生效时必须拒绝，不能返回另一个岗位', async () => {
  await assert.rejects(selectNormalSearchAnyJob(fixture()), /岗位|职位/);
});

test('指定岗位没有真正生效时必须拒绝，不能忽略等待失败', async () => {
  await assert.rejects(selectNormalSearchJob(fixture({ chosen: '动画师' }), '动画师'), /岗位|职位/);
});

test('tooltip浮层副本不应改变完整work和education语义资料', async () => {
  const company = { textContent: '完整公司名称' };
  const role = { textContent: '完整岗位名称' };
  const school = { textContent: '完整院校名称' };
  const degree = { textContent: '本科专业' };
  const work = { textContent: '2019-2024 完整公司名称 完整岗位名称', querySelectorAll: () => [{ textContent: '2019-2024' }, company, role] };
  const edu = { textContent: '2015-2019 完整院校名称 本科专业', querySelectorAll: () => [{ textContent: '2015-2019' }, school, degree] };
  const eduBox = { textContent: edu.textContent, querySelectorAll: () => [edu] };
  const card = { __vue__: { $props: { geek: { geekCard: { encryptGeekId: 'candidate-1' } } } }, querySelector: sel => sel === '.name-label' ? { textContent: '张**' } : sel === '.edu-exp-box' ? eduBox : null,
    querySelectorAll: sel => sel === '.work-exp-box .work-exp-item' ? [work] : sel === '.edu-exp-box li' ? [edu] : [],
  };
  const window = {};
  const document = { querySelectorAll: () => [card] };
  const frame = { evaluate: async script => vm.runInNewContext(script, { document, window }) };
  const before = await captureSearchPoolSnapshot(frame);
  work.textContent += ' 完整公司名称 完整岗位名称';
  eduBox.textContent += ' 完整院校名称 本科专业';
  const after = await captureSearchPoolSnapshot(frame);
  assert.deepEqual(Array.from(after[0].work), Array.from(before[0].work));
  assert.equal(after[0].education, before[0].education);
  assert.match(after[0].work[0], /完整公司名称/);
  assert.match(after[0].education, /完整院校名称/);
  company.textContent = '另一家公司完整名称';
  school.textContent = '另一院校完整名称';
  const changed = await captureSearchPoolSnapshot(frame);
  assert.notEqual(changed[0].work[0], after[0].work[0]);
  assert.notEqual(changed[0].education, after[0].education);
});

function pageFixture({ job = '不限职位', keyword = '', city = '深圳', loading = false, hiddenLoaderParent = false } = {}) {
  const state = { job, keyword, city, loading, signature: '工程师', empty: false, noCards: false, idleCalls: 0, polled: [], pagePath: '/web/chat/search' };
  class El {
    constructor(textContent = '') { this.textContent = textContent; this.parentElement = null; this.style = { display: 'block', visibility: 'visible', opacity: '1' }; }
    getBoundingClientRect() { return { width: 300, height: 300 }; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    focus() {}
    scrollIntoView() {}
    click() { if (state.onJobClick) state.onJobClick(this); }
    dispatchEvent(event) { if (event.type === 'keydown' && state.onEnter) state.onEnter(); }
  }
  const input = new El();
  Object.defineProperty(input, 'value', { get: () => state.keyword, set: value => { state.keyword = value; } });
  const card = new El(); card.__vue__ = { $props: { geek: { geekCard: { encryptGeekId: 'candidate-1' } } } };
  card.querySelector = selector => selector === '.name-label' ? new El('张**') : selector === '.info-detail' ? new El(state.signature) : null;
  const loader = new El();
  if (hiddenLoaderParent) { loader.parentElement = new El(); loader.parentElement.style.display = 'none'; }
  const active = new El();
  Object.defineProperty(active, 'textContent', { get: () => state.job });
  active.querySelector = () => state.job === '不限职位' ? null : new El(state.job);
  const doc = { readyState: 'complete',
    querySelector: selector => selector === '.search-input' ? input : selector === '.search-current-job' ? new El(state.job)
      : selector.includes('search_select_job') ? active : selector === '.geek-list-wrap, .card-list' ? new El() : selector === '.city-wrap .city' ? new El(state.city) : selector === '.empty-tips' && state.empty ? new El('暂无结果') : null,
    querySelectorAll: selector => selector === '.geek-info-card' ? (state.noCards ? [] : [card]) : selector === '.toast-con.toast-loading' && state.loading ? [loader] : selector === '.search-job-list-C li[ka="search_select_job"] .job-name' ? [new El('资深动画师')] : selector === 'li[ka="search_select_job"]' ? [new El('不限职位')] : [],
  };
  const window = { getComputedStyle: el => el.style };
  let tick = 0;
  doc.defaultView = window; doc.location = { href: 'https://www.zhipin.com/web/frame/search' };
  const iframe = new El(); iframe.name = 'searchFrame'; iframe.contentDocument = doc;
  const menuLink = new El('搜索'); menuLink.click = () => { state.menuClicks = (state.menuClicks ?? 0) + 1; state.pagePath = '/web/chat/search'; };
  const mainDoc = { querySelector: selector => selector.includes('menu-geeksearch') ? menuLink : iframe, querySelectorAll: () => [iframe] };
  window.top = { document: mainDoc, location: { origin: 'https://www.zhipin.com', get pathname() { return state.pagePath; } }, getComputedStyle: el => el.style };
  const globals = document => ({ document, window, location: { pathname: state.pagePath }, getComputedStyle: el => el.style,
    HTMLElement: El, HTMLInputElement: El, Event: class { constructor(type) { this.type = type; } }, KeyboardEvent: class { constructor(type) { this.type = type; } },
    Date: class { static now() { tick += 150; return tick; } },
  });
  const frame = { name: () => 'searchFrame', url: () => 'https://www.zhipin.com/web/frame/search', evaluate: async script => vm.runInNewContext(script, globals(doc)), waitForFunction: async script => { if (!vm.runInNewContext(script, globals(doc))) throw new Error('岗位没有生效'); } };
  const handlers = new Map();
  const page = { url: () => 'https://www.zhipin.com' + state.pagePath, frames: () => [state.currentFrame ?? frame], goto: async () => { state.gotos = (state.gotos ?? 0) + 1; state.pagePath = '/web/chat/search'; },
    waitForSelector: async () => ({ contentFrame: async () => state.currentFrame ?? frame }),
    waitForNetworkIdle: async () => { state.idleCalls++; if (state.onIdle) state.onIdle(); },
    waitForFunction: async (script, options) => {
      state.polled.push(options.polling);
      for (let i = 0; i < 20; i++) {
        if (state.onPoll) state.onPoll(i);
        if (vm.runInNewContext(script, globals(mainDoc))) return;
      }
      throw new Error('搜索等待超时');
    },
    evaluate: async script => vm.runInNewContext(script, globals(mainDoc)),
    on: (event, handler) => handlers.set(event, handler), off: event => handlers.delete(event),
  };
  return { page, frame, state, doc, iframe, handlers, window };
}

test('search初始化必须等请求稳定后重新获取当前iframe，不能使用首个旧frame', async () => {
  const f = pageFixture();
  const oldFrame = { url: () => 'https://www.zhipin.com/web/frame/search' };
  f.state.currentFrame = oldFrame;
  f.state.onIdle = () => { f.state.currentFrame = f.frame; };
  assert.equal(await ensureInNormalSearchPage(f.page), f.frame);
  assert.equal(f.state.idleCalls, 1);
  assert.deepEqual(f.state.polled, [100, 100]);
});

for (const expected of [{ job: '动画师' }, { keyword: '动捕精修' }, { city: '北京' }]) {
  test('最终搜索条件不符合预期时必须拒绝：' + JSON.stringify(expected), async () => {
    const f = pageFixture();
    await assert.rejects(settleNormalSearchFrame(f.page, expected), /搜索/);
  });
}

test('真正可见的loading不能判为列表稳定', async () => {
  const f = pageFixture({ loading: true });
  await assert.rejects(settleNormalSearchFrame(f.page), /搜索/);
});

test('隐藏祖先中的常驻loader不阻断真实列表', async () => {
  const f = pageFixture({ loading: true, hiddenLoaderParent: true });
  assert.equal(await settleNormalSearchFrame(f.page), f.frame);
});

test('外部导航离开搜索页必须停止，不能使用缓存frame', async () => {
  const f = pageFixture();
  f.state.onIdle = () => { f.state.pagePath = '/web/chat/job/list'; };
  await assert.rejects(settleNormalSearchFrame(f.page), /离开搜索页/);
});

test('输入框正确但没有请求完成或列表更新不能宣称关键词搜索成功', async () => {
  const f = pageFixture();
  await assert.rejects(runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位' }), /请求|响应|结果/);
  assert.equal(f.handlers.size, 0);
});

test('仅异步资料变化不能代替精确结果响应', async () => {
  const f = pageFixture();
  f.state.onEnter = () => { f.state.signature = '动画工程师'; };
  await assert.rejects(runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位' }), /请求|绑定/);
  assert.equal(f.handlers.size, 0);
});

test('清空后仍有学历筛选时不能继续输出搜索结果', async () => {
  const document = { querySelector: selector => selector === '.degree-ui .degree-item.active' ? { textContent: '本科及以上' } : null,
    querySelectorAll: () => [],
  };
  const frame = { evaluate: async script => vm.runInNewContext(script, { document }) };
  await assert.rejects(assertNormalSearchFiltersClear(frame), /清空筛选未生效/);
});

function emitResult(f, { path = 'geeks.json', keyword = '动捕精修', jobId = '', status = 200, code = 0, change = true, count = 1, candidateId = 'candidate-1' } = {}) {
  const request = { frame: () => f.frame, url: () => 'https://www.zhipin.com/wapi/zpitem/web/boss/search/' + path + '?page=1&keywords=' + encodeURIComponent(keyword) + '&jobId=' + jobId };
  f.handlers.get('request')(request);
  if (change) f.state.signature = '关键词结果动画师';
  const response = { request: () => request, status: () => status, json: async () => ({ code, zpData: { page: 1, geeks: Array.from({ length: count }, (_v, i) => ({ geekCard: { encryptGeekId: count === 1 ? candidateId : candidateId + i } })) } }) };
  f.handlers.get('response')(response);
}

for (const config of [{ path: 'autoSuggest.json' }, { path: 'dapCommon.json' }, { keyword: '别的关键词' }, { jobId: 'otherJob' }, { status: 500 }, { code: 1 }, { candidateId: 'wrong-candidate' }, { count: 2 }]) {
  test('无关请求、业务错误或未应用结果必须拒绝：' + JSON.stringify(config), async () => {
    const f = pageFixture();
    f.state.onEnter = () => emitResult(f, config);
    await assert.rejects(runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位' }), /请求|响应|结果|列表/);
    assert.equal(f.handlers.size, 0);
  });
}

test('同候选列表也可通过精确关键词响应与平台ID应用证明', async () => {
  const f = pageFixture(); f.state.onEnter = () => emitResult(f, { change: false });
  assert.equal((await runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位' })).frame, f.frame);
  assert.equal(f.handlers.size, 0);
});

test('没有选岗请求绑定时非空jobId也不能作为明确岗位证据', async () => {
  const f = pageFixture({ job: '资深动画师' });
  await assert.rejects(runKeywordSearch(f.page, f.frame, '动捕精修', { job: '资深动画师' }), /绑定/);
});

test('进入主壳的非动画DOM等待在隐藏页面采用数值polling', async () => {
  const seen = [];
  const page = { waitForFunction: async (_script, options) => { seen.push(options.polling); assert.equal(options.polling, 100); }, evaluate: async () => ({ exists: true, signature: '职位管理' }) };
  await ensureMenuListMountedAfterLoad(page);
  assert.deepEqual(seen, [100, 100]);
});

test('没有卡片且没有可见empty提示不能成功', async () => {
  const f = pageFixture(); f.state.noCards = true;
  await assert.rejects(settleNormalSearchFrame(f.page, {}, 'results'), /搜索/);
});

test('明确可见empty提示允许空搜索结果', async () => {
  const f = pageFixture(); f.state.noCards = true; f.state.empty = true;
  assert.equal(await settleNormalSearchFrame(f.page, {}, 'results'), f.frame);
});

test('从职位页进入搜索仅点击已观测侧栏，不goto重载主壳', async () => {
  const f = pageFixture(); f.state.pagePath = '/web/chat/job/list';
  assert.equal(await ensureInNormalSearchPage(f.page), f.frame);
  assert.equal(f.state.menuClicks, 1);
  assert.equal(f.state.gotos ?? 0, 0);
});

test('明确选岗请求的encryptJobId必须与最终结果jobId一致', async () => {
  const f = pageFixture();
  f.state.onJobClick = item => {
    f.state.job = item.textContent;
    f.handlers.get('request')({ frame: () => f.frame, url: () => 'https://www.zhipin.com/wapi/zpitem/web/boss/search/getFilterConditions.json?encryptJobId=job-abc' });
  };
  assert.equal(await selectNormalSearchJob(f.frame, '资深动画师', f.page), '资深动画师');
  f.state.onEnter = () => emitResult(f, { jobId: 'job-abc' });
  assert.equal((await runKeywordSearch(f.page, f.frame, '动捕精修', { job: '资深动画师' })).frame, f.frame);
});

test('重复同岗位搜索每次先不限再选目标，绑定新请求而不沿用缓存ID', async () => {
  const f = pageFixture({ job: '资深动画师' });
  const choices = [];
  f.state.onJobClick = item => {
    if (item.textContent === f.state.job) return;
    f.state.job = item.textContent;
    choices.push(item.textContent);
    if (item.textContent === '资深动画师') f.handlers.get('request')({ frame: () => f.frame, url: () => 'https://www.zhipin.com/wapi/zpitem/web/boss/search/getFilterConditions.json?encryptJobId=job-abc' });
  };
  for (let i = 0; i < 2; i++) {
    const selected = await prepareNormalSearchJob(f.page, f.frame, '资深动画师');
    assert.equal(selected.label, '资深动画师');
    f.state.onEnter = () => emitResult(f, { jobId: 'job-abc', change: false });
    assert.equal((await runKeywordSearch(f.page, selected.frame, '动捕精修', { job: selected.label })).frame, f.frame);
  }
  assert.deepEqual(choices, ['不限职位', '资深动画师', '不限职位', '资深动画师']);
});

test('两次相同默认搜索仍各自触发并绑定新响应，允许ID列表不变', async () => {
  const f = pageFixture({ keyword: '动捕精修' });
  let requests = 0;
  f.state.onEnter = () => { requests++; emitResult(f, { change: false }); };
  for (let i = 0; i < 2; i++) {
    const selected = await prepareNormalSearchJob(f.page, f.frame, '');
    assert.equal((await runKeywordSearch(f.page, selected.frame, '动捕精修', { job: selected.label })).frame, f.frame);
  }
  assert.equal(requests, 2);
});

test('输入框已有同词但没有本次有效响应仍须拒绝', async () => {
  const f = pageFixture({ keyword: '动捕精修' });
  await assert.rejects(runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位' }), /绑定|响应/);
});

test('初始搜索form有控件但尚无卡片或empty时必须允许执行查询', async () => {
  const f = pageFixture(); f.state.noCards = true;
  assert.equal(await ensureInNormalSearchPage(f.page), f.frame);
  assert.equal(f.state.keyword, '');
});

test('合法初始form随后仍能触发绑定查询并进入结果阶段', async () => {
  const f = pageFixture(); f.state.noCards = true;
  const ready = await ensureInNormalSearchPage(f.page);
  f.state.onEnter = () => { f.state.noCards = false; emitResult(f); };
  assert.equal((await runKeywordSearch(f.page, ready, '动捕精修', { job: '不限职位' })).frame, f.frame);
});

test('业务空结果不能把尚未查询的使用说明form当作结果已应用', async () => {
  const f = pageFixture(); f.state.noCards = true;
  f.state.onEnter = () => emitResult(f, { count: 0 });
  await assert.rejects(runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位' }), /搜索/);
});

test('新搜索初始化失败后旧快照不能再通过沟通校验', async () => {
  const f = pageFixture({ keyword: '已有关键词' });
  await captureSearchPoolSnapshot(f.frame);
  const validate = () => f.frame.evaluate('(() => { const searchWindow = window; const searchDocument = document;' + validateSearchSnapshotScript('测试') + '})()');
  await assert.doesNotReject(validate);
  f.page.waitForNetworkIdle = async () => { throw new TimeoutError('fixture network idle timeout'); };
  await assert.rejects(runNormalSearch({ keyword: '新的关键词', city: '' }, async callback => callback(f.page)), /search 初始化超时/);
  await assert.rejects(validate, /缺少搜索快照/);
  assert.equal(f.window.__bossCliSearchSnapshot, undefined);
});

for (const warm of [false, true]) {
  test('公开无关键词search仅进入表单并清旧快照：' + (warm ? '暖入口' : '冷入口'), async () => {
    const f = pageFixture({ keyword: warm ? '已有关键词' : '' });
    f.state.noCards = !warm;
    f.window.__bossCliSearchSnapshot = { id: 'old-query' };
    const result = await runNormalSearch({ city: '' }, async callback => callback(f.page));
    assert.equal(result, '未提供关键词，本次仅进入搜索页，未执行查询。\n已清除旧搜索快照。请提供关键词执行 boss search <关键词>。');
    assert.doesNotMatch(result, /共.*人|搜索结果/);
    assert.equal(f.window.__bossCliSearchSnapshot, undefined);
    assert.equal(f.handlers.size, 0);
  });
}

test('本次响应核对后列表被替换，公开search不得给新列表建立快照', async () => {
  const f = pageFixture();
  let responded = false;
  let resultSettles = 0;
  f.state.onEnter = () => { emitResult(f); responded = true; };
  f.state.onIdle = () => {
    if (responded && ++resultSettles === 1) {
      f.doc.querySelectorAll('.geek-info-card')[0].__vue__.$props.geek.geekCard.encryptGeekId = 'unbound-candidate';
    }
  };
  await assert.rejects(runNormalSearch({ keyword: '动捕精修', city: '' }, async callback => callback(f.page)), /候选人ID|响应/);
  assert.equal(resultSettles, 1);
  assert.equal(f.window.__bossCliSearchSnapshot, undefined);
});

for (const change of ['navigation', 'hidden', 'replaced', 'keyword', 'job', 'city']) {
  test('最终采集时搜索状态变化不得创建快照：' + change, async () => {
    const f = pageFixture();
    f.state.onEnter = () => emitResult(f);
    const evaluate = f.frame.evaluate;
    f.frame.evaluate = async script => {
      if (script.includes('window.__bossCliSearchSnapshot =')) {
        if (change === 'navigation') f.state.pagePath = '/web/chat/recommend';
        if (change === 'hidden') f.iframe.style.display = 'none';
        if (change === 'replaced') f.iframe.contentDocument = {};
        if (change === 'keyword') f.state.keyword = '其他关键词';
        if (change === 'job') f.state.job = '其他岗位';
        if (change === 'city') f.state.city = '北京';
      }
      return evaluate(script);
    };
    await assert.rejects(runNormalSearch({ keyword: '动捕精修', city: '深圳' }, async callback => callback(f.page)), /搜索|快照/);
    assert.equal(f.window.__bossCliSearchSnapshot, undefined);
  });
}

test('快照采集必须在实际读取资料时核对本次响应的有序ID', async () => {
  const f = pageFixture();
  await assert.rejects(captureSearchPoolSnapshot(f.frame, ['different-response-candidate']), /候选人ID|响应/);
  assert.equal(f.window.__bossCliSearchSnapshot, undefined);
});

test('搜索结果每行带本轮引用，不含平台 ID，重搜后引用变化', async () => {
  const f = pageFixture();
  f.state.onEnter = () => emitResult(f);
  const run = () => runNormalSearch({ keyword: '动捕精修', city: '' }, async callback => callback(f.page));
  const first = await run();
  const ref = first.match(/｜快照引用：([^\s]+)/)?.[1];
  assert.ok(ref && ref !== 'undefined');
  assert.doesNotMatch(first, /candidate-1/);
  const next = await run();
  assert.match(next, /｜快照引用：/);
  assert.equal(next.includes(ref), false);
});

test('validateSearchSnapshotScript 允许追加新卡和删掉其他卡，但拒绝目标移出、全量重建、换序与重复ID', () => {
  const makeCard = (id, name, summary) => ({
    __vue__: { $props: { geek: { geekCard: { encryptGeekId: id } } } },
    querySelector: sel => sel === '.name-label' ? { textContent: name } : sel === '.info-detail' ? { textContent: summary } : null,
    querySelectorAll: () => [],
  });
  const card1 = makeCard('c-1', '张**', '前端');
  const card2 = makeCard('c-2', '李**', '后端');
  const card3 = makeCard('c-3', '王**', '测试');
  const dupCard = makeCard('c-1', '赵**', '运维');
  const cards = [card1, card2];
  const searchDocument = { querySelectorAll: () => cards };
  const searchWindow = {};
  const ctx = { searchDocument, searchWindow, card1, card2 };
  const captureLocal = () => {
    const fps = vm.runInNewContext(
      `(() => { ${validateSearchSnapshotScript('采集').split('const snapshot =')[0]} return [card1, card2].map(c => stableFingerprint(readCandidate(c))); })()`,
      ctx,
    );
    searchWindow.__bossCliSearchSnapshot = { id: 'snap-1', createdAt: Date.now(), cards: [card1, card2], fingerprints: fps };
  };
  const check = targetExpr => vm.runInNewContext(`(() => { ${validateSearchSnapshotScript('测试', targetExpr)} })()`, ctx);

  captureLocal();
  cards.push(card3);
  assert.doesNotThrow(() => check());
  assert.doesNotThrow(() => check('0'));
  assert.doesNotThrow(() => check('1'));
  cards.shift();
  assert.doesNotThrow(() => check());
  assert.doesNotThrow(() => check('1'));
  assert.throws(() => check('0'), /目标卡片已移出/);
  cards.length = 0;
  cards.push(makeCard('c-2', '李**', '后端'));
  assert.throws(() => check('1'), /DOM 重建/);
  cards.length = 0;
  cards.push(card2, card1);
  assert.throws(() => check('0'), /顺序变化/);
  cards.length = 0;
  cards.push(card1, card2, dupCard);
  assert.throws(() => check('0'), /身份重复/);
});

test('assertNormalSearchFiltersClear 与 resetNormalSearchFilters 覆盖两个排除筛选复选框', async () => {
  const { resetNormalSearchFilters } = await import('../dist/toolset/normal-search.js');
  const makeCheckboxFixture = ({ viewChecked = false, exchangeChecked = false } = {}) => {
    let resetClicks = 0;
    const viewInput = { checked: viewChecked };
    const exchangeInput = { checked: exchangeChecked };
    const resetBtn = {
      scrollIntoView() {},
      click() {
        resetClicks++;
        viewInput.checked = false;
        exchangeInput.checked = false;
      },
    };
    const makeLabel = (ka, input) => ({
      getAttribute: name => name === 'ka' ? ka : null,
      querySelector: sel => sel === 'input.checkbox-input' ? input : null,
    });
    const labels = new Map([
      ['search_change_view_resume', makeLabel('search_change_view_resume', viewInput)],
      ['search_change_exchange_resume', makeLabel('search_change_exchange_resume', exchangeInput)],
    ]);
    const document = {
      querySelector: sel => {
        if (sel === '.reset-btn') return resetBtn;
        const m = sel.match(/^label\[ka="([^"]+)"\]$/);
        if (m) return labels.get(m[1]) ?? null;
        return null;
      },
      querySelectorAll: () => [],
    };
    const evaluate = async script => vm.runInNewContext(script, { document, getComputedStyle: () => ({ display: 'block' }) });
    const waitForFunction = async script => {
      if (!vm.runInNewContext(script, { document, getComputedStyle: () => ({ display: 'block' }) })) {
        throw new Error('reset wait failed');
      }
    };
    return { frame: { evaluate, waitForFunction }, getResetClicks: () => resetClicks, viewInput, exchangeInput };
  };

  for (const state of [{ viewChecked: true }, { exchangeChecked: true }]) {
    const f = makeCheckboxFixture(state);
    await assert.rejects(assertNormalSearchFiltersClear(f.frame), /清空筛选未生效/);
    assert.equal(await resetNormalSearchFilters(f.frame), true);
    assert.equal(f.getResetClicks(), 1);
    assert.doesNotReject(() => assertNormalSearchFiltersClear(f.frame));
  }
});

test('selectNormalSearchExclusions 勾选并等待生效；缺失或未生效时报错', async () => {
  const { selectNormalSearchExclusions } = await import('../dist/toolset/normal-search.js');
  class El {
    constructor(input, clicksApply) {
      this.input = input;
      this.clicksApply = clicksApply;
      this.className = '';
      this.style = { display: 'block', visibility: 'visible', opacity: '1' };
      this.clicks = 0;
    }
    getBoundingClientRect() { return { width: 120, height: 24 }; }
    scrollIntoView() {}
    querySelector(sel) { return sel === 'input.checkbox-input' ? this.input : null; }
    click() {
      this.clicks++;
      if (this.clicksApply) this.input.checked = true;
    }
  }
  const makeFrame = ({ present = true, clicksApply = true } = {}) => {
    const viewInput = { checked: false, disabled: false, getAttribute: () => null };
    const exchangeInput = { checked: false, disabled: false, getAttribute: () => null };
    const viewLabel = new El(viewInput, clicksApply);
    const exchangeLabel = new El(exchangeInput, clicksApply);
    const document = {
      querySelector: sel => {
        if (!present) return null;
        if (sel === 'label[ka="search_change_view_resume"]') return viewLabel;
        if (sel === 'label[ka="search_change_exchange_resume"]') return exchangeLabel;
        return null;
      },
      querySelectorAll: () => [],
    };
    const globals = { document, window: { getComputedStyle: el => el.style }, getComputedStyle: el => el.style, HTMLElement: El };
    return {
      frame: {
        evaluate: async script => vm.runInNewContext(script, globals),
        waitForFunction: async script => {
          if (!vm.runInNewContext(script, globals)) throw new Error('wait timeout');
        },
      },
      viewInput,
      exchangeInput,
      viewLabel,
      exchangeLabel,
    };
  };

  const ok = makeFrame({ present: true, clicksApply: true });
  const selected = await selectNormalSearchExclusions(ok.frame, ['excludeViewed', 'excludeColleagueExchange']);
  assert.deepEqual(selected, ['过滤近14天查看', '近30天未和同事交换简历']);
  assert.equal(ok.viewInput.checked, true);
  assert.equal(ok.exchangeInput.checked, true);
  assert.equal(ok.viewLabel.clicks, 1);
  assert.equal(ok.exchangeLabel.clicks, 1);

  const missing = makeFrame({ present: false });
  await assert.rejects(selectNormalSearchExclusions(missing.frame, ['excludeViewed']), /未找到「过滤近14天查看」/);

  const stuck = makeFrame({ present: true, clicksApply: false });
  await assert.rejects(selectNormalSearchExclusions(stuck.frame, ['excludeViewed']), /勾选未生效/);
});

test('runKeywordSearch 校验 viewResume=1 与 exchangeResume=1，runNormalSearch 回显排除筛选', async () => {
  const f = pageFixture();
  const makeExclusionLabel = input => ({
    style: { display: 'block', visibility: 'visible', opacity: '1' },
    className: '',
    getBoundingClientRect: () => ({ width: 120, height: 24 }),
    scrollIntoView: () => {},
    querySelector: sel => sel === 'input.checkbox-input' ? input : null,
    click: () => { input.checked = true; },
  });
  const viewInput = { checked: false, disabled: false, getAttribute: () => null };
  const exchangeInput = { checked: false, disabled: false, getAttribute: () => null };
  const viewLabel = makeExclusionLabel(viewInput);
  const exchangeLabel = makeExclusionLabel(exchangeInput);
  const origQuery = f.doc.querySelector;
  f.doc.querySelector = sel => {
    if (sel === 'label[ka="search_change_view_resume"]') return viewLabel;
    if (sel === 'label[ka="search_change_exchange_resume"]') return exchangeLabel;
    return origQuery(sel);
  };
  const emitWithParams = (extraQuery = '') => {
    const request = {
      frame: () => f.frame,
      url: () => 'https://www.zhipin.com/wapi/zpitem/web/boss/search/geeks.json?page=1&keywords=' + encodeURIComponent('动捕精修') + '&jobId=' + extraQuery,
    };
    f.handlers.get('request')(request);
    f.state.signature = '关键词结果动画师';
    f.handlers.get('response')({
      request: () => request,
      status: () => 200,
      json: async () => ({ code: 0, zpData: { page: 1, geeks: [{ geekCard: { encryptGeekId: 'candidate-1' } }] } }),
    });
  };

  f.state.onEnter = () => emitWithParams('');
  await assert.rejects(
    runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位', excludeViewed: true }),
    /响应|绑定|参数/,
  );
  f.state.onEnter = () => emitWithParams('&viewResume=1');
  await assert.rejects(
    runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位', excludeColleagueExchange: true }),
    /响应|绑定|参数/,
  );
  f.state.onEnter = () => emitWithParams('&viewResume=1&exchangeResume=1');
  f.doc.querySelector = sel => {
    if (sel === 'label[ka="search_change_view_resume"]') return viewLabel;
    if (sel === 'label[ka="search_change_exchange_resume"]') return exchangeLabel;
    return origQuery(sel);
  };
  assert.equal(
    (await runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位', excludeViewed: true, excludeColleagueExchange: true })).frame,
    f.frame,
  );
  viewInput.checked = true;
  exchangeInput.checked = true;
  const origResetQuery = f.doc.querySelector;
  const origWaitForFn = f.frame.waitForFunction;
  f.frame.evaluate = async script => {
    const ElCtor = Object.getPrototypeOf(f.iframe).constructor;
    if (!(viewLabel instanceof ElCtor)) {
      Object.setPrototypeOf(viewLabel, ElCtor.prototype);
      Object.setPrototypeOf(exchangeLabel, ElCtor.prototype);
    }
    const globals = {
      document: f.doc, window: f.window, location: { pathname: f.state.pagePath },
      getComputedStyle: el => el.style, HTMLElement: ElCtor, HTMLInputElement: ElCtor,
      Event: class { constructor(type) { this.type = type; } },
      KeyboardEvent: class { constructor(type) { this.type = type; } },
    };
    return vm.runInNewContext(script, globals);
  };
  f.frame.waitForFunction = async script => {
    const ElCtor = Object.getPrototypeOf(f.iframe).constructor;
    const globals = { document: f.doc, window: f.window, getComputedStyle: el => el.style, HTMLElement: ElCtor };
    if (!vm.runInNewContext(script, globals)) throw new Error('wait failed');
  };
  const resetBtn = { scrollIntoView() {}, click() { viewInput.checked = false; exchangeInput.checked = false; } };
  f.doc.querySelector = sel => sel === '.reset-btn' ? resetBtn : origResetQuery(sel);
  const out = await runNormalSearch(
    { keyword: '动捕精修', city: '', excludeViewed: true, excludeColleagueExchange: true },
    async cb => cb(f.page),
  );
  f.frame.waitForFunction = origWaitForFn;
  assert.match(out, /过滤近14天查看/);
  assert.match(out, /近30天未和同事交换简历/);
});

test('runKeywordSearch 未要求排除时拒绝 viewResume=1；runNormalSearch 采集前排除条件变化时拒绝快照', async () => {
  const f = pageFixture();
  const makeExclusionLabel = input => ({
    style: { display: 'block', visibility: 'visible', opacity: '1' },
    className: '',
    getBoundingClientRect: () => ({ width: 120, height: 24 }),
    scrollIntoView: () => {},
    querySelector: sel => sel === 'input.checkbox-input' ? input : null,
    click: () => { input.checked = true; },
  });
  const viewInput = { checked: false, disabled: false, getAttribute: () => null };
  const exchangeInput = { checked: false, disabled: false, getAttribute: () => null };
  const viewLabel = makeExclusionLabel(viewInput);
  const exchangeLabel = makeExclusionLabel(exchangeInput);
  const ElCtor = Object.getPrototypeOf(f.iframe).constructor;
  Object.setPrototypeOf(viewLabel, ElCtor.prototype);
  Object.setPrototypeOf(exchangeLabel, ElCtor.prototype);
  const origQuery = f.doc.querySelector;
  const resetBtn = { scrollIntoView() {}, click() { viewInput.checked = false; exchangeInput.checked = false; } };
  f.doc.querySelector = sel => {
    if (sel === '.reset-btn') return resetBtn;
    if (sel === 'label[ka="search_change_view_resume"]') return viewLabel;
    if (sel === 'label[ka="search_change_exchange_resume"]') return exchangeLabel;
    return origQuery(sel);
  };
  const emitWithParams = (extraQuery = '') => {
    const request = {
      frame: () => f.frame,
      url: () => 'https://www.zhipin.com/wapi/zpitem/web/boss/search/geeks.json?page=1&keywords=' + encodeURIComponent('动捕精修') + '&jobId=' + extraQuery,
    };
    f.handlers.get('request')(request);
    f.state.signature = '关键词结果动画师';
    f.handlers.get('response')({
      request: () => request,
      status: () => 200,
      json: async () => ({ code: 0, zpData: { page: 1, geeks: [{ geekCard: { encryptGeekId: 'candidate-1' } }] } }),
    });
  };

  f.state.onEnter = () => emitWithParams('&viewResume=1');
  await assert.rejects(
    runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位', excludeViewed: false }),
    /响应|绑定/,
  );
  f.state.onEnter = () => emitWithParams('&exchangeResume=1');
  await assert.rejects(
    runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位', excludeColleagueExchange: false }),
    /响应|绑定/,
  );
  f.state.onEnter = () => emitWithParams('&viewResume=0&exchangeResume=0');
  assert.equal(
    (await runKeywordSearch(f.page, f.frame, '动捕精修', { job: '不限职位', excludeViewed: false, excludeColleagueExchange: false })).frame,
    f.frame,
  );

  f.state.onEnter = () => emitWithParams('&viewResume=1');
  const origEval = f.frame.evaluate;
  f.frame.evaluate = async script => {
    if (script.includes('window.__bossCliSearchSnapshot =')) {
      viewInput.checked = false;
    }
    const globals = {
      document: f.doc, window: f.window, location: { pathname: f.state.pagePath },
      getComputedStyle: el => el.style, HTMLElement: ElCtor, HTMLInputElement: ElCtor,
      Event: class { constructor(type) { this.type = type; } },
      KeyboardEvent: class { constructor(type) { this.type = type; } },
    };
    return vm.runInNewContext(script, globals);
  };
  f.frame.waitForFunction = async script => {
    const globals = { document: f.doc, window: f.window, getComputedStyle: el => el.style, HTMLElement: ElCtor };
    if (!vm.runInNewContext(script, globals)) throw new Error('wait failed');
  };
  await assert.rejects(
    runNormalSearch({ keyword: '动捕精修', city: '', excludeViewed: true }, async cb => cb(f.page)),
    /搜索条件已变化/,
  );
  assert.equal(f.window.__bossCliSearchSnapshot, undefined);

  viewInput.checked = false;
  exchangeInput.checked = false;
  f.state.onEnter = () => emitWithParams('');
  f.frame.evaluate = async script => {
    if (script.includes('window.__bossCliSearchSnapshot =')) {
      exchangeInput.checked = true;
    }
    return origEval(script);
  };
  await assert.rejects(
    runNormalSearch({ keyword: '动捕精修', city: '' }, async cb => cb(f.page)),
    /搜索条件已变化/,
  );
  assert.equal(f.window.__bossCliSearchSnapshot, undefined);
});

test('settleNormalSearchFrame 每次仅执行一次 getSearchFrame 扫描', async () => {
  const f = pageFixture();
  let frameBindings = 0;
  const origPageEval = f.page.evaluate;
  f.page.evaluate = async script => {
    if (script.includes('__bossCliSearchFrameBinding =')) frameBindings++;
    return origPageEval(script);
  };
  assert.equal(await settleNormalSearchFrame(f.page), f.frame);
  assert.equal(frameBindings, 1);
});

test('runNormalSearch 单一 settle 归属与批量 frame.evaluate 回归保护', async () => {
  const { resetNormalSearchFilters } = await import('../dist/toolset/normal-search.js');

  const clean = pageFixture();
  let cleanFrameEvals = 0;
  let postSearchStateEvals = 0;
  let inPostSearchRead = false;
  const origCleanEval = clean.frame.evaluate;
  clean.frame.evaluate = async script => {
    cleanFrameEvals++;
    if (script.includes('window.__bossCliSearchSnapshot =')) {
      inPostSearchRead = false;
    } else if (inPostSearchRead && !script.includes('__bossCliSearchFrameBinding')) {
      postSearchStateEvals++;
    }
    const res = await origCleanEval(script);
    if (script.includes('const expectedIds =') && !script.includes('window.__bossCliSearchSnapshot =')) {
      inPostSearchRead = true;
    }
    return res;
  };
  clean.state.onEnter = () => emitResult(clean);
  const out = await runNormalSearch({ keyword: '动捕精修', city: '' }, async cb => cb(clean.page));
  assert.match(out, /动捕精修/);
  assert.equal(clean.state.idleCalls, 2);
  assert.equal(postSearchStateEvals, 1);
  assert.ok(cleanFrameEvals > 0);

  let resetEvals = 0;
  let clearEvals = 0;
  const countFrame = {
    evaluate: async script => {
      resetEvals++;
      return origCleanEval(script);
    },
  };
  assert.equal(await resetNormalSearchFilters(countFrame), false);
  assert.equal(resetEvals, 1);

  const clearFrame = {
    evaluate: async script => {
      clearEvals++;
      return origCleanEval(script);
    },
  };
  await assert.doesNotReject(() => assertNormalSearchFiltersClear(clearFrame));
  assert.equal(clearEvals, 1);

  const dirty = pageFixture({ job: '不限职位' });
  let dirtyDegree = '本科及以上';
  const origDirtyQuery = dirty.doc.querySelector;
  const resetBtn = {
    scrollIntoView() {},
    click() { dirtyDegree = '不限'; },
  };
  dirty.doc.querySelector = sel => {
    if (sel === '.reset-btn') return resetBtn;
    if (sel === '.degree-ui .degree-item.active') return { textContent: dirtyDegree };
    return origDirtyQuery(sel);
  };
  dirty.state.onJobClick = item => {
    dirty.state.job = item.textContent;
    dirty.handlers.get('request')({
      frame: () => dirty.frame,
      url: () => 'https://www.zhipin.com/wapi/zpitem/web/boss/search/getFilterConditions.json?encryptJobId=job-abc',
    });
  };
  dirty.state.onEnter = () => emitResult(dirty, { jobId: 'job-abc' });
  const dirtyOut = await runNormalSearch(
    { keyword: '动捕精修', jobKeyword: '资深动画师', city: '' },
    async cb => cb(dirty.page),
  );
  assert.match(dirtyOut, /资深动画师/);
  assert.equal(dirty.state.idleCalls, 4);
});

test('批量读取保持自定义学历、经验滑块与自定义年龄区间文案一致', async () => {
  const f = pageFixture();
  const origQuery = f.doc.querySelector;
  const ageBox = {
    style: { display: 'block' },
    querySelectorAll: sel => sel === '.dropdown-wrap'
      ? [
          { querySelector: s => s === 'input[type=hidden]' ? { value: '25' } : null },
          { querySelector: s => s === 'input[type=hidden]' ? { value: '10000' } : null },
        ]
      : [],
  };
  let customActive = false;
  f.doc.querySelector = sel => {
    if (customActive && sel === '.degree-select-custom-slider .ui-slider input[type=hidden]') return { value: '5,6' };
    if (customActive && sel === '.experience-select-custom-slider .ui-slider input[type=hidden]') return { value: '4,12' };
    if (customActive && sel === '.age-custom') return ageBox;
    return origQuery(sel);
  };
  f.state.onEnter = () => {
    customActive = true;
    emitResult(f);
  };
  const out = await runNormalSearch({ keyword: '动捕精修', city: '' }, async cb => cb(f.page));
  assert.match(out, /本科-硕士（自定义）/);
  assert.match(out, /3年-10年以上（自定义）/);
  assert.match(out, /25岁-46岁\+（自定义）/);
});
