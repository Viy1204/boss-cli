import { seeded } from './seeded.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import * as searchPool from '../dist/toolset/normal-search.js';
import {
  greetSearchPoolOnPage,
  searchPoolDialogFunding,
} from '../dist/toolset/normal-search.js';
import { greetOnPage } from '../dist/toolset/greet.js';

const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realTimeout(fn, 0, ...args);
test.after(() => {
  globalThis.setTimeout = realTimeout;
});

function fixture(config = {}) {
  const state = {
    mode: config.initialCard ? 'card' : 'account',
    dialog: null,
    switches: [],
    confirms: 0,
    contacts: 0,
    contactIndices: [],
    cancels: 0,
    detail: false,
    url: 'https://www.zhipin.com/web/chat/search',
  };
  class El {
    constructor(text = '', cls = '') {
      this.textContent = text;
      this.className = cls;
      this.disabled = false;
      this.style = { display: 'block', visibility: 'visible', opacity: '1' };
    }
    append(...children) {
      for (const child of children) {
        child.parentElement = this;
        (this.children ??= []).push(child);
      }
    }
    get childElementCount() {
      return this.children?.length ?? 0;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    }
    querySelectorAll(sel) {
      return (this.children ?? []).flatMap((child) => [
        ...(child.matches(sel) ? [child] : []),
        ...child.querySelectorAll(sel),
      ]);
    }
    getAttribute(name) {
      return name === 'disabled' && this.disabled ? '' : null;
    }
    getBoundingClientRect() {
      return this._rect ?? { left: 0, top: 0, width: 300, height: 300 };
    }
    matches(selector) {
      return selector.split(',').some((raw) => {
        const sel = raw.trim();
        if (sel === ':disabled') return this.disabled;
        const [tag, ...classes] = sel.split('.');
        return (
          (!tag || tag === this.tag) &&
          classes.every((cls) => this.className.split(/\s+/).includes(cls))
        );
      });
    }
    scrollIntoView() {}
    click() {}
    dispatchEvent(e) {
      if (e.type === 'click') this.click();
    }
  }
  const openDetail = (id) => {
    state.detail = true;
    root.__vue__ = { $props: { geekInfo: { encryptGeekId: id } } };
    if (config.afterDetail) config.afterDetail(state);
  };
  const name = new El('张**');
  name.click = () => openDetail('candidate-1');
  const summary = new El('工程师');
  const contact = new El('联系Ta');
  const openContactDialog = () => {
    state.contacts++;
    const card = state.mode === 'card' && !config.wrongRetry;
    const dlg = new El('', 'common-job-list-dialog');
    const title = new El(
      card
        ? '选择该牛人开聊职位'
        : config.unknown
          ? '未知弹层'
          : '使用VVIP账号沟通权益联系牛人',
    );
    const jobName = new El('工程师');
    const alternative = new El('', '');
    const altName = new El(config.ambiguousJob ? '工程师' : '设计师');
    alternative.querySelector = (sel) => (sel === 'h3' ? altName : null);
    const job = new El('', config.noActiveJob ? '' : 'active');
    job.querySelector = (sel) => (sel === 'h3' ? jobName : null);
    const btn = new El(
      card ? '搜索畅聊卡(3/13)' : '立即沟通',
      'boss-btn-primary',
    );
    btn._rect = { left: 120, top: 0, width: 100, height: 40 };
    btn.disabled = card
      ? !!config.disabledCard
      : !!config.exhausted || !!config.disabledUnknown;
    btn.click = () => {
      state.confirms++;
      if (!config.keepDialog) state.dialog = null;
    };
    const cancel = new El('取消', 'boss-btn-outline');
    cancel._rect = { left: 0, top: 0, width: 100, height: 40 };
    cancel.click = () => {
      state.cancels++;
      if (!config.cancelFails) state.dialog = null;
    };
    dlg.innerText =
      title.textContent +
      '\n' +
      (config.exhausted && !card
        ? '账号权益已耗尽。'
        : config.disabledUnknown
          ? '如果账号权益不足，请使用畅聊卡。'
          : '') +
      '\n工程师\n' +
      btn.textContent;
    dlg.querySelectorAll = (sel) =>
      sel === 'button'
        ? [btn, cancel]
        : sel === 'h3'
          ? [title]
          : sel === '.select-list li'
            ? [job, alternative]
            : [];
    dlg.querySelector = (sel) =>
      sel === 'h3'
        ? title
        : sel === '.select-list li.active h3' && !config.noActiveJob
          ? jobName
          : null;
    dlg.btn = btn;
    dlg.cancel = cancel;
    state.dialog = dlg;
    if (config.afterContact) config.afterContact(state);
  };
  contact.click = () => {
    state.contactIndices.push(1);
    openContactDialog();
  };
  contact.scrollIntoView = () => {
    if (config.afterScroll) config.afterScroll(state, contact);
  };
  const card = new El();
  card.__vue__ = {
    $props: { geek: { geekCard: { encryptGeekId: 'candidate-1' } } },
  };
  card.querySelector = (sel) =>
    sel === '.name-label'
      ? name
      : sel === '.info-detail'
        ? summary
        : sel === 'button.btn-getcontact, .btn-getcontact'
          ? contact
          : null;
  card.querySelectorAll = (sel) =>
    ['button', 'button, .btn-getcontact'].includes(sel) ? [contact] : [];
  const modes = ['account', 'card'].map((mode) => {
    const el = new El(
      mode === 'account' ? '使用账号权益进行沟通' : '使用畅聊卡进行沟通',
    );
    Object.defineProperty(el, 'className', {
      get: () => 'chat-mode' + (state.mode === mode ? ' checked' : ''),
    });
    el.click = () => {
      state.switches.push(mode);
      if (!config.modeFails) state.mode = mode;
      if (config.afterModeChange) config.afterModeChange(state);
    };
    return el;
  });
  const wrap = new El('', 'change-chat-mode-wrap');
  const popover = new El('', 'chat-modes');
  popover.style.display = 'none';
  popover.append(...modes);
  wrap.append(popover);
  const accountBtn = new El(
    '立即沟通(30/200)',
    'btn-v2 position-rights btn-sure-v2 btn-v2-new',
  );
  accountBtn.tag = 'button';
  accountBtn.click = () => {
    state.contacts++;
  };
  const drawer = new El('', 'dialog-lib-resume');
  const close = new El('×', 'boss-popup__close');
  close.click = () => {
    state.detail = false;
  };
  const side = new El('', 'resume-right-side');
  const root = new El('虚构详情', 'resume-simple-box');
  const item = new El('', 'resume-item-detail');
  if (!config.missingMode) item.append(wrap);
  if (config.newAccountOnly) item.append(accountBtn);
  root.append(item);
  side.append(root);
  drawer.append(close, side);
  const body = new El();
  body.append(drawer);
  let searchIframe;
  const pageDoc = {
    elementFromPoint: (x) => {
      if (!state.dialog) return null;
      const buttons = state.dialog.querySelectorAll('button');
      return x >= 120
        ? buttons.find((b) => b.textContent !== '取消')
        : buttons.find((b) => b.textContent === '取消');
    },
    querySelector: (sel) => pageDoc.querySelectorAll(sel)[0] ?? null,
    querySelectorAll: (sel) =>
      sel === 'iframe[name="searchFrame"]'
        ? [searchIframe]
        : sel.includes('common-job-list-dialog') && state.dialog
          ? [state.dialog]
          : state.detail
            ? body.querySelectorAll(sel)
            : [],
  };
  const secondName = new El('张**');
  const secondSummary = new El('设计师');
  const secondContact = new El('联系Ta');
  secondContact.click = () => {
    state.contactIndices.push(2);
    openContactDialog();
  };
  const second = new El();
  second.__vue__ = {
    $props: { geek: { geekCard: { encryptGeekId: 'candidate-2' } } },
  };
  second.querySelector = (sel) =>
    sel === '.name-label'
      ? secondName
      : sel === '.info-detail'
        ? secondSummary
        : sel === 'button.btn-getcontact, .btn-getcontact'
          ? secondContact
          : null;
  second.querySelectorAll = (sel) =>
    ['button', 'button, .btn-getcontact'].includes(sel) ? [secondContact] : [];
  secondName.click = () => openDetail('candidate-2');
  state.cards = config.sameName ? [card, second] : [card];
  const frameDoc = {
    querySelectorAll: (sel) => (sel === '.geek-info-card' ? state.cards : []),
  };
  const topWindow = { document: pageDoc, getComputedStyle: (el) => el.style };
  topWindow.top = topWindow;
  Object.defineProperty(topWindow, 'location', {
    get: () => new URL(state.url),
  });
  const frameWindow = { top: topWindow, getComputedStyle: (el) => el.style };
  class FixtureEvent {
    constructor(type) {
      this.type = type;
    }
  }
  const evaluate = (script, document) => {
    assert.equal(typeof script, 'string');
    return vm.runInNewContext(script, {
      setTimeout,
      document,
      window: document === pageDoc ? topWindow : frameWindow,
      location: topWindow.location,
      getComputedStyle: topWindow.getComputedStyle,
      HTMLElement: El,
      HTMLInputElement: El,
      Event: FixtureEvent,
      KeyboardEvent: FixtureEvent,
      MouseEvent: FixtureEvent,
    });
  };
  frameDoc.location = { href: 'https://www.zhipin.com/web/frame/search' };
  frameDoc.defaultView = frameWindow;
  searchIframe = new El();
  searchIframe.name = 'searchFrame';
  searchIframe.contentDocument = frameDoc;
  searchIframe.contentWindow = frameWindow;
  const frame = {
    name: () => 'searchFrame',
    url: () => 'https://www.zhipin.com/web/frame/search',
    evaluate: async (script) => evaluate(script, frameDoc),
    waitForFunction: async () => {},
  };
  const page = {
    url: () => state.url,
    frames: () => [frame],
    waitForSelector: async () => ({ contentFrame: async () => frame }),
    evaluate: async (script) => {
      if (
        config.staleConfirm &&
        script.includes('const expected =') &&
        state.dialog
      )
        state.dialog.btn.textContent = '未知按钮';
      if (
        config.beforeConfirm &&
        script.includes('const expected =') &&
        state.dialog
      )
        config.beforeConfirm(state);
      return evaluate(script, pageDoc);
    },
    waitForFunction: async (script) => {
      if (!evaluate(script, pageDoc)) throw new Error('开聊模式切换未生效');
    },
  };
  return {
    page,
    frame,
    state,
    summary,
    name,
    frameWindow,
    secondSummary,
    searchIframe,
    topWindow,
    El,
    drawer,
    side,
    root,
    item,
    wrap,
    popover,
    modes,
    accountBtn,
  };
}
const capture = async (f) => {
  f.rows = await searchPool.captureSearchPoolSnapshot(f.frame);
};
const greet = async (f, dryRun = false) => {
  await capture(f);
  return greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: f.rows?.[0].snapshotRef,
    dryRun,
  });
};

function nonSearchFixture(url) {
  const state = { contacts: 0, confirms: 0, evaluations: 0 };
  class El {
    constructor(text = '') {
      this.textContent = text;
      this.className = '';
      this.classList = { contains: () => false };
    }
    getAttribute() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    querySelector() {
      return null;
    }
    matches() {
      return false;
    }
    scrollIntoView() {}
    click() {
      state.contacts++;
      throw new Error('离线沟通按钮已点击');
    }
  }
  const name = new El('张三');
  const contact = new El('打招呼');
  const inner = new El();
  const card = new El();
  card.__vue__ = {
    $el: card,
    $options: { name: 'RecommendCandidateCard' },
    $children: [],
    $props: { geekInfo: { encryptGeekId: 'fixture-candidate' } },
  };
  card.querySelector = (sel) =>
    ['.name-wrap .name', '.name', '.geek-name'].includes(sel)
      ? name
      : sel === '.card-inner'
        ? inner
        : [
              '.button-chat-wrap .btn.btn-greet',
              '.geek-chat .btn-ai-v2',
              '.geek-chat',
            ].includes(sel)
          ? contact
          : null;
  const document = {
    querySelector: () => null,
    querySelectorAll: (sel) =>
      sel.includes('.candidate-card-wrap') || sel.includes('.geek-card-item')
        ? [card]
        : [],
  };
  const evaluate = async (script) => {
    state.evaluations++;
    return vm.runInNewContext(script, {
      document,
      HTMLElement: El,
      window: {},
    });
  };
  const frame = {
    url: () => 'https://www.zhipin.com/web/frame/recommend',
    evaluate,
    waitForFunction: async () => {},
  };
  const page = {
    url: () => 'https://www.zhipin.com' + url,
    frames: () => [page],
    evaluate,
    waitForFunction: async () => {},
    waitForSelector: async () => ({ contentFrame: async () => frame }),
    viewport: async () => ({ width: 1200, height: 900 }),
    setViewport: async () => {},
  };
  return { page, state };
}

for (const url of ['/web/chat/recommend', '/web/chat/aiform']) {
  test('非搜索池离线 fixture 可走到真实按钮点击：' + url, async () => {
    const f = nonSearchFixture(url);
    await assert.rejects(
      greetOnPage(f.page, { candidateTarget: '张三' }),
      /离线沟通按钮已点击/,
    );
    assert.equal(f.state.contacts, 1);
  });
  test('非搜索池 dry-run 在任何点击前拒绝：' + url, async () => {
    const f = nonSearchFixture(url);
    await assert.rejects(
      greetOnPage(f.page, { candidateTarget: '张三', dryRun: true }),
      /dry-run.*搜索池/,
    );
    assert.equal(f.state.contacts, 0);
    assert.equal(f.state.confirms, 0);
    assert.equal(f.state.evaluations, 0);
  });
}

test('同名打码卡按快照序号精确沟通，不按姓名重新搜索', async () => {
  const f = fixture({ sameName: true });
  await greet(f);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 1);
});

for (const change of ['reorder', 'disappear', 'replace', 'summary']) {
  test('详情打开后身份变化必须零沟通点击：' + change, async () => {
    const f = fixture({
      sameName: true,
      afterDetail: (state) => {
        if (change === 'reorder') state.cards.reverse();
        if (change === 'disappear') state.cards.shift();
        if (change === 'replace') state.cards[0] = state.cards[1];
        if (change === 'summary') f.summary.textContent = '另一位工程师';
      },
    });
    await assert.rejects(greet(f), /快照|身份|列表已变化/);
    assert.equal(f.state.contacts, 0);
    assert.equal(f.state.confirms, 0);
  });
}

test('没有搜索快照不能沟通，即使只给有效序号', async () => {
  const f = fixture();
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows?.[0].snapshotRef,
      dryRun: true,
    }),
    /快照/,
  );
  assert.equal(f.state.contacts, 0);
});

test('搜索到 dry-run 再正式执行时换人必须停止', async () => {
  const f = fixture();
  await capture(f);
  await greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: f.rows?.[0].snapshotRef,
    dryRun: true,
  });
  f.summary.textContent = '产品经理';
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows?.[0].snapshotRef,
      dryRun: false,
    }),
    /快照|身份|列表已变化/,
  );
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
});

test('index 与关键词冲突必须零沟通点击', async () => {
  const f = fixture();
  await capture(f);
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows?.[0].snapshotRef,
      target: '设计师',
      dryRun: true,
    }),
    /冲突|不匹配/,
  );
  assert.equal(f.state.contacts, 0);
});

for (const change of [
  'reorder',
  'rebuild',
  'expired',
  'missing',
  'fullSummary',
]) {
  test('跨调用快照失效必须停止且不会刷新快照：' + change, async () => {
    const f = fixture({ sameName: true });
    f.summary.textContent = '工程师'.repeat(40) + '原始末尾';
    await capture(f);
    const snapshot = f.frameWindow.__bossCliSearchSnapshot;
    if (change === 'reorder') f.state.cards.reverse();
    if (change === 'rebuild') {
      const original = f.state.cards[0];
      f.state.cards[0] = {
        querySelector: original.querySelector,
        querySelectorAll: original.querySelectorAll,
      };
    }
    if (change === 'expired') snapshot.createdAt -= 15 * 60 * 1000 + 1;
    if (change === 'missing') delete f.frameWindow.__bossCliSearchSnapshot;
    if (change === 'fullSummary')
      f.summary.textContent = '工程师'.repeat(40) + '替换末尾';
    await assert.rejects(
      greetSearchPoolOnPage(f.page, {
        index: 1,
        snapshotRef: f.rows?.[0].snapshotRef,
        dryRun: true,
      }),
      /快照/,
    );
    assert.equal(f.state.contacts, 0);
    assert.equal(f.state.confirms, 0);
    assert.equal(
      f.frameWindow.__bossCliSearchSnapshot,
      change === 'missing' ? undefined : snapshot,
    );
  });
}

test('失配后重新搜索采集快照才能恢复，并且 dry-run 不重写快照', async () => {
  const f = fixture();
  await capture(f);
  f.summary.textContent = '产品经理';
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows?.[0].snapshotRef,
      dryRun: true,
    }),
    /快照/,
  );
  await capture(f);
  const snapshot = f.frameWindow.__bossCliSearchSnapshot;
  await greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: f.rows?.[0].snapshotRef,
    target: '产品经理',
    dryRun: true,
  });
  assert.equal(f.frameWindow.__bossCliSearchSnapshot, snapshot);
  await greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: f.rows?.[0].snapshotRef,
    target: '产品经理',
    dryRun: false,
  });
  assert.equal(f.frameWindow.__bossCliSearchSnapshot, snapshot);
  assert.equal(f.state.contacts, 2);
  assert.equal(f.state.confirms, 1);
});

test('账号权益弹层不代表耗尽，正常确认一次且不切卡', async () => {
  const f = fixture();
  const result = await greet(f);
  assert.equal(f.state.confirms, 1);
  assert.deepEqual(f.state.switches, []);
  assert.equal(f.state.contacts, 1);
  assert.match(result, /已提交账号权益确认/);
  assert.match(result, /结果未确认/);
  assert.doesNotMatch(result, /已确认发出|消耗一张/);
});
test('新版详情面板没有开聊模式下拉时，按账号权益按钮继续沟通', async () => {
  const f = fixture({ newAccountOnly: true, missingMode: true });
  const result = await greet(f);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 1);
  assert.deepEqual(f.state.switches, []);
  assert.match(result, /已提交账号权益确认/);
});

function actions(f) {
  return [f.state.contacts, f.state.cancels, f.state.confirms];
}

async function rejectMode(f, stage, diagnostic) {
  await assert.rejects(greet(f), (error) => {
    assert.match(error.message, /开聊模式/);
    assert.match(
      error.message,
      new RegExp('stage=' + stage + ' elapsedMs=\\d+'),
    );
    assert.match(
      error.message,
      /panels=\d+ visiblePanels=\d+ wraps=\d+ visibleWraps=\d+ modes=\d+ checked=\d+ buttons=\d+ status=[a-z-]+$/,
    );
    if (diagnostic) assert.match(error.message, diagnostic);
    assert.doesNotMatch(
      error.message,
      /PRIVATE|candidate-|张|工程师|虚构详情|https?:|encryptGeekId|设计师|立即沟通|使用畅聊卡/,
    );
    return true;
  });
  assert.deepEqual(actions(f), stage === 'card' ? [1, 1, 0] : [0, 0, 0]);
}

for (const shape of [
  '打开前残留',
  '同时可见',
  '隐藏控件',
  '退场控件',
  '空壳',
]) {
  test('相邻详情只有图标和折叠选项：' + shape, async () => {
    let opens = 0;
    const f = fixture({
      missingMode: true,
      newAccountOnly: true,
      afterDetail() {
        opens++;
      },
    });
    const panel = new f.El('', 'resume-right-side');
    const arrow = new f.El('', 'arrow');
    arrow.append(new f.El('', 'iboss-show'));
    f.wrap.append(arrow);
    panel.append(f.wrap);
    if (shape === '空壳') f.popover.children = [];
    if (shape === '隐藏控件') f.wrap.style.display = 'none';
    if (shape === '退场控件') f.wrap.className += ' v-leave-active';
    panel.innerText = f.wrap.innerText = '';
    panel.textContent = f.wrap.textContent = f.popover.children
      .map((el) => el.textContent)
      .join('');
    if (shape === '打开前残留') {
      const doc = f.topWindow.document;
      const all = doc.querySelectorAll;
      doc.querySelectorAll = (sel) => [
        ...all(sel),
        ...(panel.matches(sel) ? [panel] : []),
        ...panel.querySelectorAll(sel),
      ];
      await assert.rejects(greet(f), /仍有可见候选人详情/);
      assert.equal(opens, 0);
      assert.deepEqual(actions(f), [0, 0, 0]);
    } else {
      f.drawer.append(panel);
      if (shape === '同时可见') {
        await rejectMode(
          f,
          'account',
          /visiblePanels=2 .*status=multiple-details$/,
        );
      } else {
        await greet(f);
        assert.deepEqual(actions(f), [1, 0, 1]);
      }
      assert.equal(opens, 1);
    }
    assert.deepEqual(f.state.switches, []);
  });
}

for (const [reason, disable] of [
  [
    'disabled 属性',
    (el) => {
      el.getAttribute = (key) => (key === 'disabled' ? '' : null);
    },
  ],
  [
    'disabled 类',
    (el) => {
      el.className += ' disabled';
    },
  ],
  [
    'aria-disabled',
    (el) => {
      el.getAttribute = (key) => (key === 'aria-disabled' ? 'true' : null);
    },
  ],
  [
    'inert',
    (el) => {
      el.inert = true;
    },
  ],
  [
    'loading 类',
    (el) => {
      el.className += ' loading';
    },
  ],
  [
    'aria-busy',
    (el) => {
      el.getAttribute = (key) => (key === 'aria-busy' ? 'true' : null);
    },
  ],
]) {
  for (const target of ['自身', '祖先']) {
    test('权益按钮未就绪拒绝沟通：' + target + reason, async () => {
      const f = fixture({ missingMode: true, newAccountOnly: true });
      disable(target === '自身' ? f.accountBtn : f.side);
      await rejectMode(f, 'account', /buttons=1 status=disabled$/);
      assert.deepEqual(f.state.switches, []);
    });
  }
}

test('权益按钮首次就绪，复读时已经禁用，零联系', async () => {
  const f = fixture({ missingMode: true, newAccountOnly: true });
  const text = f.accountBtn.textContent;
  Object.defineProperty(f.accountBtn, 'textContent', {
    get() {
      queueMicrotask(() => {
        f.accountBtn.disabled = true;
      });
      return text;
    },
  });
  await rejectMode(f, 'account', /buttons=1 status=disabled$/);
  assert.equal(f.accountBtn.disabled, true);
  assert.deepEqual(f.state.switches, []);
});

for (const shape of [
  '隐藏旧下拉',
  '空下拉',
  '首面板空',
  '嵌套空层',
  '全角括号',
  '旧详情退场',
  '延迟就绪',
]) {
  test('详情模式只读目标的权益按钮：' + shape, async () => {
    const f = fixture({ missingMode: true, newAccountOnly: true });
    const stale = new f.El('', 'resume-right-side');
    if (['隐藏旧下拉', '首面板空', '旧详情退场'].includes(shape)) {
      f.drawer.append(stale);
      f.drawer.children.reverse();
    }
    if (shape === '隐藏旧下拉') {
      stale.style.opacity = '0';
      stale.append(f.wrap);
      f.popover.children = [];
    }
    if (shape === '空下拉')
      f.item.append(new f.El('', 'change-chat-mode-wrap'));
    if (shape === '嵌套空层') {
      const empty = new f.El('', 'resume-simple-box');
      empty.append(new f.El('', 'resume-item-detail'));
      f.drawer.append(empty);
    }
    if (shape === '全角括号')
      f.accountBtn.textContent = '立即沟通 （ 30 / 200 ）';
    if (shape === '旧详情退场') {
      stale.className += ' v-leave-active';
      const old = new f.El('旧详情', 'resume-simple-box');
      old.__vue__ = { $props: { geekInfo: { encryptGeekId: 'PRIVATE' } } };
      old.append(f.wrap);
      stale.append(old);
    }
    if (shape === '延迟就绪') {
      f.item.children = [];
      const query = f.root.querySelectorAll.bind(f.root);
      f.root.querySelectorAll = (sel) => {
        const result = query(sel);
        if (sel.includes('button') && !f.item.children.length)
          queueMicrotask(() => f.item.append(f.accountBtn));
        return result;
      };
    }
    assert.match(await greet(f), /已提交账号权益确认/);
    assert.deepEqual(actions(f), [1, 0, 1]);
    assert.deepEqual(f.state.switches, []);
  });
}

for (const shape of [
  '错人',
  '缺身份',
  '双面板',
  '相邻面板冲突',
  '隐藏详情',
  '未知选项',
  '选中冲突',
  '空壳外有冲突',
  '游离选中项',
  '错误按钮',
  '复读换人',
  '复读换按钮',
]) {
  test('详情模式拒绝冲突且诊断脱敏：' + shape, async () => {
    const f = fixture({
      newAccountOnly: true,
      missingMode: ['错误按钮', '复读换按钮'].includes(shape),
      afterDetail() {
        const info = f.root.__vue__.$props.geekInfo;
        if (shape === '错人') info.encryptGeekId = 'PRIVATE';
        if (shape === '缺身份') delete info.encryptGeekId;
        if (shape === '双面板') {
          const other = new f.El('PRIVATE', 'resume-simple-box');
          other.__vue__ = f.root.__vue__;
          f.side.append(other);
        }
        if (shape === '相邻面板冲突') {
          const other = new f.El('PRIVATE', 'resume-right-side');
          const otherWrap = new f.El('', 'change-chat-mode-wrap');
          otherWrap.append(new f.El('使用畅聊卡进行沟通', 'chat-mode checked'));
          other.append(otherWrap);
          f.drawer.append(other);
        }
        if (shape === '游离选中项') {
          f.popover.children = [];
          f.item.append(new f.El('使用畅聊卡进行沟通', 'chat-mode checked'));
        }
        if (shape === '隐藏详情') f.side.style.visibility = 'hidden';
        if (shape === '未知选项')
          f.modes[1].textContent = 'PRIVATE 张 工程师 https://invalid.test/';
        if (shape === '选中冲突')
          f.popover.append(new f.El('PRIVATE', 'chat-mode checked'));
        if (shape === '空壳外有冲突') {
          f.item.children.unshift(new f.El('', 'change-chat-mode-wrap'));
          f.modes[0].textContent = 'PRIVATE';
        }
        if (shape === '错误按钮')
          f.accountBtn.textContent = '立即沟通(30/200) PRIVATE';
        if (shape.startsWith('复读')) {
          Object.defineProperty(info, 'encryptGeekId', {
            configurable: true,
            get() {
              queueMicrotask(() => {
                Object.defineProperty(info, 'encryptGeekId', {
                  value: shape === '复读换人' ? 'PRIVATE' : 'candidate-1',
                  configurable: true,
                });
                if (shape === '复读换人') return;
                f.item.children = [];
                const other = new f.El(
                  f.accountBtn.textContent,
                  f.accountBtn.className,
                );
                other.tag = 'button';
                f.item.append(other);
              });
              return 'candidate-1';
            },
          });
        }
      },
    });
    await rejectMode(f, 'account');
    assert.deepEqual(f.state.switches, []);
  });
}

for (const shape of [
  '成功',
  '二次错人',
  '悬停换人',
  '切卡禁用',
  '按下换选项',
  '按下异步换选项',
  '切后换人',
  '切后换节点',
  '切换不生效',
]) {
  test('详情模式耗尽取消后重新绑定切卡：' + shape, async () => {
    let opens = 0;
    const f = fixture({
      exhausted: true,
      modeFails: shape === '切换不生效',
      afterDetail() {
        if (++opens === 2 && shape === '二次错人')
          f.root.__vue__.$props.geekInfo.encryptGeekId = 'PRIVATE';
      },
      afterModeChange() {
        if (shape === '切后换人')
          f.root.__vue__.$props.geekInfo.encryptGeekId = 'PRIVATE';
        if (shape === '切后换节点') replaceMode();
      },
    });
    const replaceMode = () => {
      const other = new f.El(f.modes[1].textContent, f.modes[1].className);
      other.click = f.modes[1].click;
      f.popover.children.pop();
      f.popover.append(other);
    };
    if (shape === '悬停换人')
      f.wrap.dispatchEvent = () => {
        queueMicrotask(() => {
          f.root.__vue__.$props.geekInfo.encryptGeekId = 'PRIVATE';
        });
      };
    if (shape === '切卡禁用') f.modes[1].disabled = true;
    if (shape.startsWith('按下')) {
      const dispatch = f.modes[1].dispatchEvent.bind(f.modes[1]);
      f.modes[1].dispatchEvent = (e) => {
        if (e.type !== 'mousedown') return dispatch(e);
        if (shape === '按下异步换选项') queueMicrotask(replaceMode);
        else replaceMode();
      };
    }
    if (shape === '成功') {
      f.modes[0].textContent = '使用VIP账号权益进行沟通';
      assert.match(await greet(f), /已提交畅聊卡确认/);
      assert.deepEqual(actions(f), [2, 1, 1]);
    } else {
      await rejectMode(f, 'card');
    }
    assert.equal(opens, 2);
    assert.deepEqual(
      f.state.switches,
      ['成功', '切后换人', '切后换节点', '切换不生效'].includes(shape)
        ? ['card']
        : [],
    );
  });
}

test('新版面板没有畅聊卡控件时，账号权益明确不足必须停止', async () => {
  const f = fixture({
    newAccountOnly: true,
    missingMode: true,
    exhausted: true,
  });
  await assert.rejects(greet(f), /无法切换开聊模式|无法识别/);
  assert.equal(f.state.confirms, 0);
});
test('旧持久模式为卡时，正式发送先验证切回账号权益', async () => {
  const f = fixture({ initialCard: true });
  await greet(f);
  assert.deepEqual(f.state.switches, ['account']);
  assert.equal(f.state.confirms, 1);
});
test('明确不足且按钮禁用，验证切卡和二次弹层后只确认一次', async () => {
  const f = fixture({ exhausted: true });
  const result = await greet(f);
  assert.deepEqual(f.state.switches, ['card']);
  assert.equal(f.state.contacts, 2);
  assert.equal(f.state.confirms, 1);
  assert.match(result, /已提交畅聊卡确认/);
});
for (const config of [{}, { exhausted: true }, { initialCard: true }]) {
  test('dry-run 保留持久模式且不确认：' + JSON.stringify(config), async () => {
    const f = fixture(config);
    const initial = f.state.mode;
    await greet(f, true);
    assert.equal(f.state.mode, initial);
    assert.deepEqual(f.state.switches, []);
    assert.equal(f.state.confirms, 0);
    assert.equal(f.state.contacts, 1);
    assert.equal(f.state.dialog, null);
  });
}
for (const config of [
  { unknown: true },
  { disabledUnknown: true },
  { exhausted: true, wrongRetry: true },
  { exhausted: true, disabledCard: true },
  { exhausted: true, cancelFails: true },
  { initialCard: true, modeFails: true },
  { missingMode: true },
  { staleConfirm: true },
  { noActiveJob: true },
]) {
  test('不可靠状态必须停止且没有确认：' + JSON.stringify(config), async () => {
    const f = fixture(config);
    await assert.rejects(greet(f));
    assert.equal(f.state.confirms, 0);
    assert.ok(f.state.contacts <= 2);
    if (config.unknown || config.disabledUnknown || config.cancelFails)
      assert.deepEqual(f.state.switches, []);
  });
}
test('确认后弹层仍在也不能切卡或补发', async () => {
  const f = fixture({ keepDialog: true });
  const result = await greet(f);
  assert.equal(f.state.confirms, 1);
  assert.equal(f.state.contacts, 1);
  assert.deepEqual(f.state.switches, []);
  assert.match(result, /结果未确认/);
});
test('假设、否定或泛化提示不能作为权益耗尽证据', () => {
  const base = {
    present: true,
    title: '使用VVIP账号沟通权益联系牛人',
    confirmLabel: '立即沟通',
    confirmDisabled: true,
  };
  for (const text of [
    '',
    '剩余0',
    '账号权益未耗尽',
    '账号权益不足时可以使用卡',
    '如果账号权益不足，请使用卡',
    '说明：账号权益不足时将提示',
    '如果 账号权益已耗尽。',
    '提示：账号权益已耗尽。',
  ])
    assert.equal(searchPoolDialogFunding({ ...base, text }), 'unknown', text);
  assert.equal(
    searchPoolDialogFunding({ ...base, text: '账号权益已耗尽。' }),
    'exhausted',
  );
  assert.equal(
    searchPoolDialogFunding({
      ...base,
      text: '账号权益已耗尽。',
      confirmDisabled: false,
    }),
    'unknown',
  );
});

test('同名打码卡精确选择第二张且切卡后仍是第二张', async () => {
  const f = fixture({ sameName: true, exhausted: true });
  await capture(f);
  await greetSearchPoolOnPage(f.page, {
    index: 2,
    snapshotRef: f.rows?.[1].snapshotRef,
    dryRun: false,
  });
  assert.deepEqual(f.state.contactIndices, [2, 2]);
  assert.equal(f.state.confirms, 1);
});

test('沟通按钮滚动引起身份变化仍须在点击前停止', async () => {
  const f = fixture({
    afterScroll: () => {
      f.summary.textContent = '另一位工程师';
    },
  });
  await assert.rejects(greet(f), /快照/);
  assert.equal(f.state.contacts, 0);
  assert.equal(f.state.confirms, 0);
});

test('沟通按钮滚动后文案变成不感兴趣时停止', async () => {
  const f = fixture({
    afterScroll: (_state, contact) => {
      contact.textContent = '不感兴趣';
    },
  });
  await assert.rejects(greet(f), /按钮/);
  assert.equal(f.state.contacts, 0);
});

test('沟通弹层期间身份变化不能确认', async () => {
  const f = fixture({
    afterContact: () => {
      f.summary.textContent = '另一位工程师';
    },
  });
  await assert.rejects(greet(f), /快照/);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
  assert.equal(f.state.dialog, null);
});

test('权益不足切卡期间身份变化不能再次沟通或确认', async () => {
  const f = fixture({
    exhausted: true,
    afterModeChange: () => {
      f.summary.textContent = '另一位工程师';
    },
  });
  await assert.rejects(greet(f), /快照/);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
});

test('同DOM同资料更换平台候选人ID必须拒绝', async () => {
  const f = fixture();
  await capture(f);
  f.state.cards[0].__vue__.$props.geek.geekCard.encryptGeekId =
    'candidate-replaced';
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows?.[0].snapshotRef,
      dryRun: true,
    }),
    /快照|身份/,
  );
  assert.equal(f.state.contacts, 0);
  assert.equal(f.state.confirms, 0);
});

test('平台候选人ID缺失不能创建搜索快照', async () => {
  const f = fixture();
  delete f.state.cards[0].__vue__;
  await assert.rejects(capture(f), /标识|ID/);
});

for (const change of ['navigation', 'hidden', 'replaced', 'binding']) {
  const loseBinding = (f) => {
    if (change === 'navigation')
      f.state.url = 'https://www.zhipin.com/web/chat/recommend';
    if (change === 'hidden') f.searchIframe.style.display = 'none';
    if (change === 'replaced')
      f.searchIframe.contentDocument = { defaultView: {} };
    if (change === 'binding')
      f.frameWindow.__bossCliSearchFrameBinding = 'different-frame';
  };
  test('详情后页面失去原搜索frame绑定不得沟通：' + change, async () => {
    const f = fixture({ afterDetail: () => loseBinding(f) });
    await assert.rejects(greet(f), /搜索|frame|绑定|离开/);
    assert.equal(f.state.contacts, 0);
    assert.equal(f.state.confirms, 0);
  });
  test('切卡后页面失去原搜索frame绑定不得重试沟通：' + change, async () => {
    const f = fixture({
      exhausted: true,
      afterModeChange: () => loseBinding(f),
    });
    await assert.rejects(greet(f), /搜索|frame|绑定|离开/);
    assert.equal(f.state.contacts, 1);
    assert.equal(f.state.confirms, 0);
  });
  test('确认点击同次脚本须拒绝已失去搜索frame绑定：' + change, async () => {
    const f = fixture({ beforeConfirm: () => loseBinding(f) });
    await assert.rejects(greet(f), /搜索|frame|绑定|离开/);
    assert.equal(f.state.contacts, 1);
    assert.equal(f.state.confirms, 0);
  });
}

test('最终确认脚本内候选人变化必须拒绝，不能依赖前一次远端校验', async () => {
  const f = fixture({
    beforeConfirm: () => {
      f.summary.textContent = '替换后的资料';
    },
  });
  await assert.rejects(greet(f), /快照|身份/);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
});

test('无法读取同源top时直接停止，不得略过页面绑定校验', async () => {
  const f = fixture();
  Object.defineProperty(f.frameWindow, 'top', {
    get: () => {
      throw new Error('Cross-origin top access blocked');
    },
  });
  await assert.rejects(greet(f), /Cross-origin top access blocked/);
  assert.equal(f.state.contacts, 0);
  assert.equal(f.state.confirms, 0);
});

test('预览后非目标活跃时间变化不影响原序号的试跑和正式确认', async () => {
  const f = fixture({ sameName: true });
  await capture(f);
  const [row, other] = f.rows;
  assert.ok(row.snapshotRef && row.snapshotRef !== other.snapshotRef);
  assert.doesNotMatch(row.snapshotRef, /candidate-/);
  await searchPool.assertNormalSearchPageReadyForPreview(f.page);
  await searchPool.openNormalSearchResumePreview(
    f.frame,
    '',
    1,
    row.snapshotRef,
  );
  const second = f.state.cards[1];
  const original = second.querySelector;
  second.querySelector = (sel) =>
    sel === '.active-desc-text' ? { textContent: '今日活跃' } : original(sel);
  for (const dryRun of [true, false]) {
    await greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: row.snapshotRef,
      dryRun,
    });
  }
  assert.deepEqual(f.state.contactIndices, [1, 1]);
  assert.equal(f.state.confirms, 1);
});

test('换轮后即使同名同序也拒绝旧引用，缺引用和跨行同样拒绝', async () => {
  const f = fixture({ sameName: true });
  await capture(f);
  const stale = f.rows[0].snapshotRef;
  await greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: stale,
    dryRun: true,
  });
  f.state.cards.reverse();
  f.state.detail = false;
  await capture(f);
  for (const snapshotRef of [undefined, '', stale, f.rows[1].snapshotRef]) {
    for (const dryRun of [true, false]) {
      await assert.rejects(
        greetSearchPoolOnPage(f.page, { index: 1, snapshotRef, dryRun }),
        /快照引用/,
      );
    }
    await assert.rejects(
      searchPool.openNormalSearchResumePreview(f.frame, '', 1, snapshotRef),
      /快照引用/,
    );
  }
  assert.equal(f.state.detail, false);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
});

test('重复平台 ID 拒绝采集', async () => {
  const f = fixture({ sameName: true });
  f.state.cards[1].__vue__ = f.state.cards[0].__vue__;
  await assert.rejects(capture(f), /重复/);
});

for (const mode of ['ready', 'timeout', 'conflict', 'unknown']) {
  test('开聊控件先渲染外壳，再读取选中值：' + mode, async () => {
    const f = fixture();
    const query = f.wrap.querySelectorAll.bind(f.wrap);
    let reads = 0;
    f.wrap.querySelectorAll = (sel) => {
      if (sel !== '.chat-mode') return query(sel);
      if (++reads === 1 || mode === 'timeout') return [];
      if (mode === 'ready') return query(sel);
      const checked = {
        className: 'chat-mode checked',
        textContent: '使用账号权益进行沟通',
      };
      return mode === 'conflict'
        ? [checked, checked]
        : [{ ...checked, textContent: '未知模式' }];
    };
    if (mode === 'ready') {
      await greet(f);
      assert.equal(f.state.confirms, 1);
    } else {
      await assert.rejects(greet(f), /开聊模式/);
      assert.equal(
        f.state.contacts + f.state.confirms + f.state.switches.length,
        0,
      );
    }
    assert.ok(reads >= 2);
  });
}

test('岗位不匹配禁止确认', async () => {
  const f = fixture();
  await capture(f);
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      jobKeyword: '无此岗位',
      dryRun: false,
    }),
    /职位|岗位/,
  );
  assert.equal(f.state.confirms, 0);
});

test('快照错误仅输出阶段与类别，不输出资料和身份', async () => {
  const f = fixture({
    afterDetail: () => {
      f.summary.textContent = 'PRIVATE';
    },
  });
  await assert.rejects(greet(f), (error) => {
    assert.match(error.message, /详情后.*资料/);
    assert.doesNotMatch(error.message, /PRIVATE|candidate-|张|工程师/);
    return true;
  });
  assert.equal(f.state.contacts + f.state.confirms, 0);
});

for (const [name, keyword, ambiguousJob] of [
  ['同名岗位', '工程师', true],
  ['切换未生效', '设计师', false],
]) {
  test(name + '不可沿用其他预选岗位确认', async () => {
    const f = fixture({ ambiguousJob });
    await capture(f);
    await assert.rejects(
      greetSearchPoolOnPage(f.page, {
        index: 1,
        snapshotRef: f.rows[0].snapshotRef,
        jobKeyword: keyword,
        dryRun: false,
      }),
      /职位|岗位/,
    );
    assert.equal(f.state.confirms, 0);
  });
}

test('取消无效的试跑失败，始终只点一次取消', async () => {
  const f = fixture({ cancelFails: true });
  await assert.rejects(greet(f, true), /取消|关闭/);
  assert.equal(f.state.cancels, 1);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
});

test('虚构搜索快照、预览、试跑后延迟退场，随即正式沟通，两轮均无残留', async () => {
  const f = fixture({
    afterContact(state) {
      state.dialog.cancel.click = () => {
        state.cancels++;
        realTimeout(() => {
          state.dialog = null;
        }, 20);
      };
    },
  });
  const doc = f.searchIframe.contentDocument;
  const input = new f.name.constructor();
  input.value = '';
  input.focus = () => {};
  const anyJob = new f.name.constructor('不限职位');
  doc.readyState = 'complete';
  doc.querySelector = (sel) => {
    if (sel === '.search-input') return input;
    if (
      sel === '.search-current-job' ||
      sel.includes('search_select_job') ||
      sel === '.geek-list-wrap, .card-list'
    )
      return anyJob;
    return null;
  };
  const listeners = new Map();
  f.page.on = (event, fn) => listeners.set(event, fn);
  f.page.off = (event) => listeners.delete(event);
  f.page.waitForNetworkIdle = async () => {};
  f.page.waitForFunction = async (script) => {
    const until = Date.now() + 3000;
    while (!(await f.page.evaluate(script))) {
      if (Date.now() >= until) throw new Error('虚构搜索页面未就绪');
      await new Promise((resolve) => realTimeout(resolve, 25));
    }
  };
  input.dispatchEvent = (event) => {
    if (event.type !== 'keydown') return;
    const request = {
      frame: () => f.frame,
      url: () =>
        'https://www.zhipin.com/wapi/zpitem/web/boss/search/geeks.json?page=1&jobId=&keywords=' +
        encodeURIComponent(input.value),
    };
    listeners.get('request')(request);
    listeners.get('response')({
      request: () => request,
      status: () => 200,
      json: async () => ({
        code: 0,
        zpData: {
          page: 1,
          geeks: [{ geekCard: { encryptGeekId: 'candidate-1' } }],
        },
      }),
    });
  };
  let previousRef;
  for (let round = 0; round < 2; round++) {
    const result = await searchPool.runNormalSearch(
      { keyword: '测试岗位', city: '' },
      async (callback) => callback(f.page),
    );
    const snapshotRef = result.match(/｜快照引用：([^\s]+)/)?.[1];
    assert.ok(snapshotRef && snapshotRef !== previousRef);
    previousRef = snapshotRef;
    await searchPool.assertNormalSearchPageReadyForPreview(f.page);
    await searchPool.openNormalSearchResumePreview(f.frame, '', 1, snapshotRef);
    const args = { index: 1, snapshotRef, candidateTarget: '' };
    await greetOnPage(f.page, { ...args, dryRun: true });
    assert.equal(f.state.dialog, null);
    await greetOnPage(f.page, args);
    assert.equal(f.state.dialog, null);
  }
  assert.deepEqual(
    [f.state.cancels, f.state.contacts, f.state.confirms],
    [2, 4, 2],
  );
});

for (const shape of [
  '隐藏旧副本',
  '多层',
  '未知',
  '取消禁用',
  '取消缺失',
  '取消重复',
  '取消不可见',
  '确认文案冲突',
]) {
  test('入口确认层判定：' + shape, async () => {
    const f = fixture();
    await capture(f);
    const doc = f.topWindow.document;
    f.state.cards[0]
      .querySelector('button.btn-getcontact, .btn-getcontact')
      .click();
    const root = f.state.dialog;
    const old = Object.create(root);
    let oldClicks = 0;
    const oldCancel = Object.create(root.cancel);
    oldCancel.click = () => oldClicks++;
    old.querySelectorAll = (sel) =>
      sel === 'button' ? [root.btn, oldCancel] : root.querySelectorAll(sel);
    const find = doc.querySelectorAll;
    if (shape === '隐藏旧副本' || shape === '多层') {
      if (shape === '隐藏旧副本') {
        old.parentElement = Object.create(root);
        old.parentElement.style = { ...root.style, opacity: '0' };
      }
      doc.querySelectorAll = (sel) =>
        sel.includes('common-job-list-dialog')
          ? [old, ...find(sel)]
          : find(sel);
    } else if (shape === '未知') {
      root.querySelector('h3').textContent = '其他操作';
    } else if (shape === '取消禁用') {
      root.cancel.disabled = true;
    } else if (shape === '取消不可见') {
      root.cancel.style.visibility = 'hidden';
    } else if (shape === '确认文案冲突') {
      root.btn.textContent = '购买';
    } else {
      const query = root.querySelectorAll;
      root.querySelectorAll = (sel) =>
        sel === 'button'
          ? shape === '取消缺失'
            ? [root.btn]
            : [root.btn, root.cancel, oldCancel]
          : query(sel);
    }
    f.state.contacts = 0;
    const action = greetOnPage(f.page, {
      candidateTarget: '',
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    });
    if (shape === '隐藏旧副本') {
      await action;
      assert.deepEqual([f.state.cancels, f.state.contacts], [2, 1]);
    } else {
      await assert.rejects(action);
      assert.deepEqual([f.state.cancels, f.state.contacts], [0, 0]);
    }
    assert.equal(oldClicks, 0);
    assert.equal(f.state.confirms, 0);
  });
}

test('快照采集后下拉加载追加第二页卡片，不阻断原 #1 和 #2 的 dry-run 与正式沟通', async () => {
  const f = fixture({ sameName: true });
  await capture(f);
  const makeExtraCard = (id, label) => {
    const el = new f.name.constructor();
    el.__vue__ = { $props: { geek: { geekCard: { encryptGeekId: id } } } };
    const n = new f.name.constructor('李**');
    const s = new f.name.constructor(label);
    const c = new f.name.constructor('联系Ta');
    el.querySelector = (sel) =>
      sel === '.name-label'
        ? n
        : sel === '.info-detail'
          ? s
          : sel === 'button.btn-getcontact, .btn-getcontact'
            ? c
            : null;
    el.querySelectorAll = (sel) =>
      ['button', 'button, .btn-getcontact'].includes(sel) ? [c] : [];
    return el;
  };
  f.state.cards.push(
    makeExtraCard('candidate-3', '后端'),
    makeExtraCard('candidate-4', '测试'),
  );
  await greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: f.rows[0].snapshotRef,
    dryRun: true,
  });
  await greetSearchPoolOnPage(f.page, {
    index: 2,
    snapshotRef: f.rows[1].snapshotRef,
    dryRun: false,
  });
  assert.deepEqual(f.state.contactIndices, [1, 2]);
  assert.equal(f.state.confirms, 1);
});

test('沟通 #1 后平台删掉 #1 卡片，仍可用原 --index 2 沟通 #2，重试 #1 被拒', async () => {
  const f = fixture({ sameName: true });
  await capture(f);
  await greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: f.rows[0].snapshotRef,
    dryRun: false,
  });
  assert.equal(f.state.confirms, 1);
  f.state.cards.shift();
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    }),
    /目标卡片已移出/,
  );
  assert.equal(f.state.contacts, 1);
  await greetSearchPoolOnPage(f.page, {
    index: 2,
    snapshotRef: f.rows[1].snapshotRef,
    dryRun: false,
  });
  assert.deepEqual(f.state.contactIndices, [1, 2]);
  assert.equal(f.state.confirms, 2);
});

test('列表追加卡片或删掉其他卡片时，重复 encryptGeekId、换序、全量重建和目标资料变化仍拒绝', async () => {
  const f = fixture({ sameName: true });
  await capture(f);
  const dup = new f.name.constructor();
  dup.__vue__ = {
    $props: { geek: { geekCard: { encryptGeekId: 'candidate-1' } } },
  };
  dup.querySelector = () => null;
  dup.querySelectorAll = () => [];
  f.state.cards.push(dup);
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    }),
    /身份重复/,
  );
  f.state.cards.pop();
  f.state.cards.reverse();
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    }),
    /顺序变化/,
  );
  f.state.cards.reverse();
  f.secondSummary.textContent = '资料被篡改';
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 2,
      snapshotRef: f.rows[1].snapshotRef,
      dryRun: true,
    }),
    /资料变化/,
  );
  assert.equal(f.state.contacts, 0);
  assert.equal(f.state.confirms, 0);
});

test('确认弹层默认职位单选框已勾选时，确认前自动取消勾选；取消失败则中止且零确认', async () => {
  const attachRadio = (f, dialog, uncheckWorks) => {
    let selected = true;
    const radio = new f.name.constructor('', '');
    Object.defineProperty(radio, 'className', {
      get: () => (selected ? 'cur-radio selected' : 'cur-radio'),
    });
    let radioClicks = 0;
    radio.click = () => {
      radioClicks++;
      if (uncheckWorks) selected = false;
    };
    const origAll = dialog.querySelectorAll.bind(dialog);
    dialog.querySelectorAll = (sel) =>
      sel === '.job-default-checked-wrap .cur-radio' ? [radio] : origAll(sel);
    return { isSelected: () => selected, getClicks: () => radioClicks };
  };

  let tracker;
  const fOk = fixture({
    afterContact: (state) => {
      tracker = attachRadio(fOk, state.dialog, true);
    },
  });
  await greet(fOk);
  assert.equal(tracker.getClicks(), 1);
  assert.equal(tracker.isSelected(), false);
  assert.equal(fOk.state.confirms, 1);

  let trackerFail;
  const fFail = fixture({
    afterContact: (state) => {
      trackerFail = attachRadio(fFail, state.dialog, false);
    },
  });
  await assert.rejects(greet(fFail), /无法取消勾选默认开聊职位/);
  assert.equal(trackerFail.getClicks(), 1);
  assert.equal(trackerFail.isSelected(), true);
  assert.equal(fFail.state.confirms, 0);
});

test('VIP 与通用账号沟通权益标题均被接受，未知标题仍拒绝', () => {
  for (const title of [
    '使用VVIP账号沟通权益联系牛人',
    '使用VIP账号沟通权益联系牛人',
    '使用账号沟通权益联系牛人',
  ]) {
    assert.equal(
      searchPoolDialogFunding({
        present: true,
        title,
        confirmLabel: '立即沟通',
        confirmDisabled: false,
        text: title,
        jobs: [{ index: 1, name: '工程师', detail: '', active: true }],
        activeJob: '工程师',
        cancelLabel: '取消',
      }),
      'account',
    );
  }
  assert.equal(
    searchPoolDialogFunding({
      present: true,
      title: '其他未知标题',
      confirmLabel: '立即沟通',
      confirmDisabled: false,
      text: '其他未知标题',
      jobs: [],
      activeJob: '',
      cancelLabel: '取消',
    }),
    'unknown',
  );
});

test('正式沟通先关闭 .dialog-lib-resume 详情抽屉，再点击卡片沟通按钮（错误路径同样关闭）', async () => {
  for (const modeFails of [false, true]) {
    const f = fixture({ initialCard: true, modeFails });
    const events = [];
    let drawerVisible = false;
    const drawer = new f.name.constructor('', 'dialog-lib-resume');
    const closeBtn = new f.name.constructor('×', 'boss-popup__close');
    closeBtn.click = () => {
      events.push('close-drawer');
      drawerVisible = false;
      f.state.detail = false;
    };
    drawer.querySelectorAll = (sel) =>
      sel.includes('.boss-popup__close') ? [closeBtn] : [];
    const origNameClick = f.name.click;
    f.name.click = () => {
      events.push('open-drawer');
      drawerVisible = true;
      origNameClick();
    };
    const contactBtn = f.state.cards[0].querySelector(
      'button.btn-getcontact, .btn-getcontact',
    );
    const origContactClick = contactBtn.click;
    contactBtn.click = () => {
      events.push(
        drawerVisible ? 'contact-while-drawer-open' : 'contact-after-close',
      );
      origContactClick();
    };
    const origDocAll = f.topWindow.document.querySelectorAll;
    f.topWindow.document.querySelectorAll = (sel) =>
      sel === '.dialog-lib-resume'
        ? drawerVisible
          ? [drawer]
          : []
        : origDocAll(sel);

    if (modeFails) {
      await assert.rejects(greet(f), /开聊模式/);
      assert.equal(drawerVisible, false);
      assert.deepEqual(events, ['open-drawer', 'close-drawer']);
    } else {
      await greet(f);
      assert.equal(drawerVisible, false);
      assert.deepEqual(events, [
        'open-drawer',
        'close-drawer',
        'contact-after-close',
      ]);
    }
  }
});

test('账号权益首次弹层为畅聊卡确认层（已知弹层）时，先取消关闭再报错，不遗留卡住的弹层', async () => {
  const fCardMismatch = fixture({
    afterContact: (state) => {
      state.dialog.querySelector('h3').textContent = '选择该牛人开聊职位';
      state.dialog.btn.textContent = '搜索畅聊卡(3/13)';
      state.dialog.innerText = '选择该牛人开聊职位\n工程师\n搜索畅聊卡(3/13)';
    },
  });
  await assert.rejects(greet(fCardMismatch), /无法可靠确认账号权益状态/);
  assert.equal(fCardMismatch.state.cancels, 1);
  assert.equal(fCardMismatch.state.dialog, null);
  assert.equal(fCardMismatch.state.confirms, 0);
});

test('存活快照卡之前插入未知卡片或追加缺少 encryptGeekId 的卡片均拒绝', async () => {
  const f = fixture({ sameName: true });
  await capture(f);
  const foreign = new f.name.constructor();
  foreign.__vue__ = {
    $props: { geek: { geekCard: { encryptGeekId: 'candidate-foreign' } } },
  };
  foreign.querySelector = () => null;
  foreign.querySelectorAll = () => [];
  f.state.cards.unshift(foreign);
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    }),
    /列表插入未知卡片/,
  );
  f.state.cards.shift();
  f.state.cards.splice(1, 0, foreign);
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    }),
    /列表插入未知卡片/,
  );
  f.state.cards.splice(1, 1);
  const unreadable = new f.name.constructor();
  unreadable.querySelector = () => null;
  unreadable.querySelectorAll = () => [];
  f.state.cards.push(unreadable);
  await assert.rejects(
    greetSearchPoolOnPage(f.page, {
      index: 1,
      snapshotRef: f.rows[0].snapshotRef,
      dryRun: true,
    }),
    /身份或资料无法读取/,
  );
  assert.equal(f.state.contacts, 0);
  assert.equal(f.state.confirms, 0);
});

test('权益不足切卡重试时 openSearchPoolCardDetail 打开抽屉后报错仍关闭 .dialog-lib-resume', async () => {
  const f = fixture({ exhausted: true });
  let drawerVisible = false;
  let closeCalls = 0;
  const drawer = new f.name.constructor('', 'dialog-lib-resume');
  const closeBtn = new f.name.constructor('×', 'boss-popup__close');
  closeBtn.click = () => {
    closeCalls++;
    drawerVisible = false;
    f.state.detail = false;
  };
  drawer.querySelectorAll = (sel) =>
    sel.includes('.boss-popup__close') ? [closeBtn] : [];
  let detailOpens = 0;
  const origNameClick = f.name.click;
  f.name.click = () => {
    detailOpens++;
    drawerVisible = true;
    origNameClick();
    if (detailOpens === 2) {
      f.summary.textContent = '切卡重试详情打开后资料被篡改';
    }
  };
  const origDocAll = f.topWindow.document.querySelectorAll;
  f.topWindow.document.querySelectorAll = (sel) =>
    sel === '.dialog-lib-resume'
      ? drawerVisible
        ? [drawer]
        : []
      : origDocAll(sel);
  await assert.rejects(greet(f), /快照|资料变化/);
  assert.equal(detailOpens, 2);
  assert.equal(drawerVisible, false);
  assert.ok(closeCalls >= 2);
  assert.equal(f.state.confirms, 0);
});

test('seed 0xe4c28f5 搜索快照换轮、错行、换序、同名替换与超期均在触达前拒绝', async () => {
  const next = seeded(0xe4c28f5);
  for (let i = 0; i < 48; i++) {
    const f = fixture({ sameName: true });
    await capture(f);
    const row = next(2);
    const snapshotRef = f.rows[row].snapshotRef;
    const opts = { index: row + 1, snapshotRef, dryRun: Boolean(next(2)) };
    switch (i % 6) {
      case 0:
        await capture(f);
        break;
      case 1:
        opts.index = 2 - row;
        break;
      case 2:
        f.state.cards.reverse();
        break;
      case 3:
        f.state.cards[row] = Object.create(f.state.cards[row]);
        break;
      case 4:
        f.frameWindow.__bossCliSearchSnapshot.createdAt -= 900001 + next(60000);
        break;
      case 5:
        f.state.cards[row].__vue__.$props.geek.geekCard.encryptGeekId +=
          '-' + next(999);
        break;
    }
    await assert.rejects(
      greetSearchPoolOnPage(f.page, opts),
      /快照|身份|引用|过期/,
    );
    assert.deepEqual(
      [
        f.state.contacts,
        f.state.confirms,
        f.state.cancels,
        f.state.switches.length,
      ],
      [0, 0, 0, 0],
    );
  }
});

test('seed 0x3bdfdca 详情异步就绪后只接受唯一已知模式', async () => {
  const next = seeded(0x3bdfdca);
  for (let i = 0; i < 12; i++) {
    const f = fixture();
    const query = f.wrap.querySelectorAll.bind(f.wrap);
    const emptyReads = 1 + next(3);
    let reads = 0;
    f.wrap.querySelectorAll = (sel) => {
      if (sel !== '.chat-mode') return query(sel);
      if (++reads <= emptyReads) return [];
      if (i % 3 === 0) return query(sel);
      const item = {
        className: 'chat-mode checked',
        textContent: i % 3 === 1 ? '未知' + i : '使用账号权益进行沟通',
      };
      return Array(i % 3 === 1 ? 1 : 2 + next(4)).fill(item);
    };
    if (i % 3 === 0) await greet(f);
    else await assert.rejects(greet(f), /开聊模式/);
    assert.ok(reads > emptyReads);
    const count = Number(i % 3 === 0);
    assert.deepEqual(
      [f.state.contacts, f.state.confirms, f.state.switches.length],
      [count, count, 0],
    );
  }
});
