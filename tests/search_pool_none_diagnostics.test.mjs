import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import * as searchPool from '../dist/toolset/normal-search.js';
import { greetSearchPoolOnPage } from '../dist/toolset/normal-search.js';

const realTimeout = globalThis.setTimeout;
const realDateNow = Date.now;
let fakeNow = realDateNow();
Date.now = () => fakeNow;
globalThis.setTimeout = (fn, ms, ...args) =>
  realTimeout(
    (...cbArgs) => {
      if (typeof ms === 'number' && ms > 0) fakeNow += ms;
      return fn(...cbArgs);
    },
    0,
    ...args,
  );
test.after(() => {
  globalThis.setTimeout = realTimeout;
  Date.now = realDateNow;
});

function createDiagnosticsFixture(config = {}) {
  const state = {
    mode: config.initialCard ? 'card' : 'account',
    dialog: null,
    topOverlays: [],
    frameOverlays: [],
    topToasts: [],
    frameToasts: [],
    detail: false,
    contacts: 0,
    confirms: 0,
    cancels: 0,
    switches: [],
    pollCount: 0,
    url: 'https://www.zhipin.com/web/chat/search',
    listeners: { response: new Set() },
    onCalls: 0,
    offCalls: 0,
  };

  class El {
    constructor(text = '', cls = '') {
      this.textContent = text;
      this.innerText = text;
      this.className = cls;
      this.disabled = false;
      this.parentElement = null;
      this.style = { display: 'block', visibility: 'visible', opacity: '1' };
      this._children = [];
      this._rect = { width: 420, height: 280 };
    }
    appendChild(child) {
      child.parentElement = this;
      this._children.push(child);
      return child;
    }
    getAttribute(name) {
      if (name === 'disabled' && this.disabled) return '';
      if (name === 'role') return this._role ?? null;
      return null;
    }
    getBoundingClientRect() {
      return this._rect;
    }
    scrollIntoView() {}
    click() {}
    dispatchEvent(e) {
      if (e.type === 'click') this.click();
    }
    matches(selector) {
      return matchesSimpleSelector(this, selector);
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node._children) {
          if (matchesSimpleSelector(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  function matchesSimpleSelector(el, selector) {
    return selector.split(',').some((raw) => {
      const s = raw.trim();
      if (!s) return false;
      if (s === 'button') return el._tag === 'button';
      if (s === 'a') return el._tag === 'a';
      if (s === 'h3' || s === 'h4') return el._tag === s;
      if (s === 'button, a') return el._tag === 'button' || el._tag === 'a';
      if (s === '[role="dialog"]') return el._role === 'dialog';
      if (s === '[role="alert"]') return el._role === 'alert';
      if (s.includes(' ')) {
        const parts = s.split(/\s+/);
        const last = parts[parts.length - 1];
        if (!matchesSimpleSelector(el, last)) return false;
        let cur = el.parentElement;
        let idx = parts.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimpleSelector(cur, parts[idx])) idx--;
          cur = cur.parentElement;
        }
        return idx < 0;
      }
      const tagMatch = /^([a-z0-9]+)/i.exec(s);
      if (tagMatch && el._tag !== tagMatch[1].toLowerCase()) return false;
      const clsMatches = [...s.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map(
        (m) => m[1],
      );
      if (clsMatches.length > 0) {
        const classes = (el.className || '').split(/\s+/).filter(Boolean);
        return clsMatches.every((c) => classes.includes(c));
      }
      return Boolean(tagMatch);
    });
  }

  function makeEl(tag, text = '', cls = '') {
    const el = new El(text, cls);
    el._tag = tag;
    return el;
  }

  function makeToast(text, cls = 'boss-toast') {
    const el = makeEl('div', text, cls);
    el._rect = { width: 220, height: 36 };
    return el;
  }

  function makePreExistingOverlay() {
    const root = makeEl('div', '', 'boss-dialog__wrapper pre-existing-notice');
    const title = makeEl('h3', '系统公告', 'title');
    const body = makeEl('div', '本周末系统例行维护', 'dialog-body');
    const okBtn = makeEl('button', '知道了', 'boss-btn-outline');
    root.appendChild(title);
    root.appendChild(body);
    root.appendChild(okBtn);
    root.textContent = '系统公告 本周末系统例行维护 知道了';
    root.innerText = '系统公告\n本周末系统例行维护\n知道了';
    return root;
  }

  function buildGreetDialog({ card = false, exhausted = false } = {}) {
    const dlg = makeEl(
      'div',
      '',
      'boss-popup__wrapper boss-dialog__wrapper common-job-list-dialog',
    );
    const title = makeEl(
      'h3',
      card ? '选择该牛人开聊职位' : '使用VVIP账号沟通权益联系牛人',
    );
    const list = makeEl('ul', '', 'select-list');
    const li = makeEl('li', '', 'active');
    li.appendChild(makeEl('h3', '高级项目经理'));
    list.appendChild(li);
    const btn = makeEl(
      'button',
      card ? '搜索畅聊卡(3/13)' : '立即沟通',
      'boss-btn-primary',
    );
    btn._rect = { left: 120, top: 0, width: 100, height: 40 };
    btn.disabled = Boolean(exhausted);
    btn.click = () => {
      state.confirms++;
      state.dialog = null;
    };
    const cancel = makeEl('button', '取消', 'boss-btn-outline');
    cancel._rect = { left: 0, top: 0, width: 100, height: 40 };
    cancel.click = () => {
      state.cancels++;
      state.dialog = null;
    };
    dlg.appendChild(title);
    dlg.appendChild(list);
    dlg.appendChild(btn);
    dlg.appendChild(cancel);
    const notice = exhausted ? '账号权益已耗尽。' : '';
    dlg.textContent = `${title.textContent} ${notice} 高级项目经理 ${btn.textContent}`;
    dlg.innerText = `${title.textContent}\n${notice}\n高级项目经理\n${btn.textContent}`;
    return dlg;
  }

  function emitResponse({ url, status = 200, body, rejectJson = false }) {
    const res = {
      url: () => url,
      status: () => status,
      json: rejectJson
        ? async () => {
            throw new Error('no json');
          }
        : async () => body,
    };
    for (const fn of state.listeners.response) {
      fn(res);
    }
  }

  if (config.preExistingOverlay) {
    state.topOverlays.push(makePreExistingOverlay());
  }

  const detailDrawer = makeEl('div', '', 'dialog-container dialog-lib-resume');
  const close = makeEl('div', '×', 'boss-popup__close');
  close.click = () => {
    state.detail = false;
    state.topOverlays = state.topOverlays.filter((el) => el !== detailDrawer);
  };
  detailDrawer.appendChild(close);
  const detail = makeEl('div', '', 'resume-simple-box');
  detail.__vue__ = { $props: { geekInfo: { encryptGeekId: 'candidate-1' } } };
  const rightSide = makeEl('div', '', 'resume-right-side');
  const modesWrap = makeEl('div', '', 'change-chat-mode-wrap');
  for (const mode of ['account', 'card']) {
    const el = makeEl(
      'div',
      mode === 'account' ? '使用账号权益进行沟通' : '使用畅聊卡进行沟通',
    );
    Object.defineProperty(el, 'className', {
      get: () => 'chat-mode' + (state.mode === mode ? ' checked' : ''),
    });
    el.click = () => {
      state.switches.push(mode);
      state.mode = mode;
    };
    modesWrap.appendChild(el);
  }
  detail.appendChild(modesWrap);
  rightSide.appendChild(detail);
  detailDrawer.appendChild(rightSide);

  const name = makeEl('span', config.candidateName ?? '张**', 'name-label');
  name.click = () => {
    state.detail = true;
    if (!state.topOverlays.includes(detailDrawer)) {
      state.topOverlays.push(detailDrawer);
    }
  };
  const summary = makeEl(
    'div',
    config.candidateSummary ?? '高级架构师',
    'info-detail',
  );
  const contact = makeEl(
    'button',
    config.buttonText ?? '畅聊卡 2/38',
    'btn position-rights',
  );
  contact.click = () => {
    state.contacts++;
    if (config.onClick) {
      config.onClick({
        state,
        contact,
        card,
        makeToast,
        buildGreetDialog,
        emitResponse,
      });
    }
  };

  const card = makeEl('div', '', 'geek-info-card');
  card.__vue__ = {
    $props: { geek: { geekCard: { encryptGeekId: 'candidate-1' } } },
    ...(config.onlineJobs !== undefined
      ? { onlineJobList$: config.onlineJobs }
      : {}),
    ...(config.currChatMode !== undefined
      ? { currChatMode: config.currChatMode }
      : {}),
  };
  card.appendChild(name);
  card.appendChild(summary);
  card.appendChild(contact);
  state.cards = [card];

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
    querySelectorAll: (sel) => {
      const results = [];
      if (sel.includes('iframe[name="searchFrame"]'))
        results.push(searchIframe);
      const candidates = [
        ...(state.dialog ? [state.dialog] : []),
        ...state.topOverlays,
        ...state.topToasts,
      ];
      for (const root of candidates) {
        if (matchesSimpleSelector(root, sel)) results.push(root);
        results.push(...root.querySelectorAll(sel));
      }
      return Array.from(new Set(results));
    },
  };

  const frameDoc = {
    querySelector: (sel) => frameDoc.querySelectorAll(sel)[0] ?? null,
    querySelectorAll: (sel) => {
      const results = [];
      for (const c of state.cards) {
        if (matchesSimpleSelector(c, sel)) results.push(c);
      }
      for (const root of [...state.frameOverlays, ...state.frameToasts]) {
        if (matchesSimpleSelector(root, sel)) results.push(root);
        results.push(...root.querySelectorAll(sel));
      }
      return Array.from(new Set(results));
    },
  };

  const topWindow = { document: pageDoc, getComputedStyle: (el) => el.style };
  topWindow.top = topWindow;
  Object.defineProperty(topWindow, 'location', {
    get: () => new URL(state.url),
  });
  if (config.iBossRoot !== undefined) {
    topWindow.iBossRoot = config.iBossRoot;
  }
  if (config.propCardChat !== undefined) {
    topWindow.PropCardChat = config.propCardChat;
  }
  const frameWindow = { top: topWindow, getComputedStyle: (el) => el.style };

  const evaluate = (script, document) => {
    assert.equal(typeof script, 'string');
    return vm.runInNewContext(script, {
      setTimeout,
      document,
      HTMLElement: El,
      MouseEvent: class {
        constructor(type) {
          this.type = type;
        }
      },
      window: document === pageDoc ? topWindow : frameWindow,
    });
  };

  frameDoc.location = { href: 'https://www.zhipin.com/web/frame/search' };
  frameDoc.defaultView = frameWindow;
  searchIframe = makeEl('iframe', '', '');
  searchIframe.name = 'searchFrame';
  searchIframe.contentDocument = frameDoc;
  searchIframe.contentWindow = frameWindow;

  const frame = {
    name: () => 'searchFrame',
    url: () => 'https://www.zhipin.com/web/frame/search',
    evaluate: async (script) => evaluate(script, frameDoc),
    waitForFunction: async () => {},
  };
  const mainFrame = {
    name: () => '',
    url: () => state.url,
    evaluate: async (script) => evaluate(script, pageDoc),
  };
  const page = {
    url: () => state.url,
    frames: () => [mainFrame, frame],
    waitForSelector: async () => ({ contentFrame: async () => frame }),
    on: (event, fn) => {
      if (event === 'response') {
        state.onCalls++;
        state.listeners.response.add(fn);
      }
    },
    off: (event, fn) => {
      if (event === 'response') {
        state.offCalls++;
        state.listeners.response.delete(fn);
      }
    },
    evaluate: async (script) => {
      state.pollCount++;
      if (config.onEvaluate) {
        config.onEvaluate(state, { makeToast });
      }
      return evaluate(script, pageDoc);
    },
    waitForFunction: async (script) => {
      if (!evaluate(script, pageDoc)) throw new Error('开聊模式切换未生效');
    },
  };

  return { page, frame, state };
}

const greet = async (f, dryRun = false) => {
  const [row] = await searchPool.captureSearchPoolSnapshot(f.frame);
  return greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: row.snapshotRef,
    dryRun,
  });
};

test('none 分支输出脱敏诊断并提示使用 boss list --all 核对（dry-run 与正式执行）', async () => {
  for (const dryRun of [true, false]) {
    const f = createDiagnosticsFixture({
      buttonText: '畅聊卡 2/38',
      onClick: () => {},
    });
    let out;
    if (dryRun) {
      await assert.rejects(greet(f, true), (err) => {
        out = err.message;
        return true;
      });
    } else {
      out = await greet(f, false);
    }
    assert.match(out, /未出现确认弹层/);
    assert.doesNotMatch(out, /未识别弹层/);
    assert.match(out, /脱敏诊断：/);
    assert.match(out, /点击前可见弹层=0/);
    assert.match(out, /点击后可见弹层=0/);
    assert.match(out, /按钮前=畅聊卡 2\/38/);
    assert.match(out, /按钮后=畅聊卡 2\/38/);
    assert.match(out, /路径=\/web\/chat\/search/);
    assert.match(out, /提示=\[无\]/);
    assert.match(out, /接口=\[无相关响应\]/);
    assert.match(out, /boss list --all/);
    assert.doesNotMatch(out, /13812345678|alice@example\.com|高级架构师/);
    const diagLine =
      out.split('\n').find((line) => line.startsWith('脱敏诊断：')) ?? '';
    assert.ok(diagLine);
    assert.doesNotMatch(diagLine, /张\*\*/);
  }
});

test('等待窗口期瞬时出现的 toast（.boss-toast / .toast-con）会被采集、脱敏并汇报在 提示=[...]', async () => {
  for (const cls of ['boss-toast', 'toast-con']) {
    let clickPoll = 0;
    const f = createDiagnosticsFixture({
      buttonText: '畅聊卡 2/38',
      onClick: ({ state, makeToast }) => {
        clickPoll = state.pollCount;
        state.topToasts.push(
          makeToast(
            '候选人张**（13812345678，alice@example.com，高级架构师）今日权益校验失败',
            cls,
          ),
        );
      },
      onEvaluate: (state) => {
        if (clickPoll > 0 && state.pollCount >= clickPoll + 6) {
          state.topToasts.length = 0;
        }
      },
    });
    const out = await greet(f, false);
    assert.equal(f.state.topToasts.length, 0);
    assert.match(out, /脱敏诊断：/);
    assert.match(out, /提示=\[.*今日权益校验失败/);
    assert.doesNotMatch(out, /提示=\[无\]/);
    assert.doesNotMatch(out, /13812345678|alice@example\.com|高级架构师/);
    const diagLine =
      out.split('\n').find((line) => line.startsWith('脱敏诊断：')) ?? '';
    assert.doesNotMatch(diagLine, /张\*\*/);
  }
});

test('被动采集相关联系接口响应（忽略无关接口），脱敏汇报并在结束时清理 page.off', async () => {
  const f = createDiagnosticsFixture({
    buttonText: '畅聊卡 2/38',
    onClick: ({ emitResponse }) => {
      emitResponse({
        url: 'https://www.zhipin.com/wapi/zpCommon/actionLog/common.json',
        status: 200,
        body: { code: 0, message: '日志成功' },
      });
      emitResponse({
        url: 'https://www.zhipin.com/wapi/zpitem/web/userItem/jobList.json',
        status: 200,
        body: { code: 1001, message: '获取职位信息失败 13812345678' },
      });
      emitResponse({
        url: 'https://www.zhipin.com/wapi/zpitem/web/searchChatCard/useCard/',
        status: 200,
        body: { code: 600201, message: '风控限制' },
      });
    },
  });
  const out = await greet(f, false);
  assert.match(out, /接口=\[/);
  assert.match(out, /\/wapi\/zpitem\/web\/userItem\/jobList\.json/);
  assert.match(out, /200/);
  assert.match(out, /1001/);
  assert.match(out, /获取职位信息失败/);
  assert.match(out, /\/wapi\/zpitem\/web\/searchChatCard\/useCard/);
  assert.match(out, /600201/);
  assert.match(out, /风控限制/);
  assert.doesNotMatch(out, /actionLog\/common\.json/);
  assert.doesNotMatch(out, /13812345678/);
  assert.equal(f.state.onCalls, 1);
  assert.equal(f.state.offCalls, 1);
  assert.equal(f.state.listeners.response.size, 0);
});

test('入口已有非推广弹层时停止，零联系点击', async () => {
  const f = createDiagnosticsFixture({
    preExistingOverlay: true,
    buttonText: '畅聊卡 2/38',
    onClick: () => {},
  });
  await assert.rejects(greet(f, false), /可见弹层/);
  assert.equal(f.state.contacts, 0);
  assert.equal(f.state.confirms, 0);
});

test('点击后卡片按钮变化或卡片移除均如实汇报在 按钮前 / 按钮后', async () => {
  const changedFixture = createDiagnosticsFixture({
    buttonText: '畅聊卡 2/38',
    onClick: ({ contact }) => {
      contact.textContent = '继续沟通';
    },
  });
  const changedOut = await greet(changedFixture, false);
  assert.match(changedOut, /按钮前=畅聊卡 2\/38/);
  assert.match(changedOut, /按钮后=继续沟通/);

  const removedFixture = createDiagnosticsFixture({
    buttonText: '畅聊卡 2/38',
    onClick: ({ state }) => {
      state.cards.length = 0;
    },
  });
  const removedOut = await greet(removedFixture, false);
  assert.match(removedOut, /按钮前=畅聊卡 2\/38/);
  assert.match(removedOut, /按钮后=(?:卡片已移除|已移除|未知)/);

  const disabledFixture = createDiagnosticsFixture({
    buttonText: '畅聊卡 2/38',
    iBossRoot: { bossStore: { state: { searchChatCardJobDefaultInfo: null } } },
    propCardChat: { combine: () => {} },
    onClick: ({ contact }) => {
      contact.textContent = '联系中';
      contact.disabled = true;
    },
  });
  const disabledOut = await greet(disabledFixture, false);
  assert.match(disabledOut, /按钮后=联系中\(disabled\)/);
  assert.match(disabledOut, /PropCardChat=有/);

  const missingPropFixture = createDiagnosticsFixture({
    buttonText: '畅聊卡 2/38',
    iBossRoot: { bossStore: { state: { searchChatCardJobDefaultInfo: null } } },
    onClick: () => {},
  });
  await assert.rejects(greet(missingPropFixture, true), /PropCardChat=无/);
});

test('切卡重试命中 none 时抛出包含脱敏诊断信息的 Error', async () => {
  const f = createDiagnosticsFixture({
    buttonText: '联系Ta',
    onClick: ({ state, buildGreetDialog, makeToast, emitResponse }) => {
      if (state.contacts === 1) {
        state.dialog = buildGreetDialog({ exhausted: true });
      } else {
        state.topToasts.push(makeToast('畅聊卡校验异常 13812345678'));
        emitResponse({
          url: 'https://www.zhipin.com/wapi/zpitem/web/searchChatCard/useCard',
          status: 200,
          body: { code: 500, message: '重试失败 13812345678' },
        });
      }
    },
  });
  await assert.rejects(greet(f, false), (err) => {
    assert.match(err.message, /点击前可见弹层=/);
    assert.match(err.message, /接口=/);
    assert.match(err.message, /提示=/);
    assert.match(err.message, /畅聊卡校验异常/);
    assert.doesNotMatch(err.message, /13812345678/);
    return true;
  });
  assert.equal(f.state.contacts, 2);
  assert.equal(f.state.listeners.response.size, 0);
});

test('--dry-run 前置直发保护：单在线职位、默认职位记忆或已在沟通按钮时在点击前停止', async () => {
  const singleJob = createDiagnosticsFixture({
    onlineJobs: [{ jobId: 'job-1' }],
    buttonText: '畅聊卡 2/38',
  });
  let singleOut;
  await assert.rejects(greet(singleJob, true), (err) => {
    singleOut = err.message;
    return true;
  });
  assert.equal(singleJob.state.contacts, 0);
  assert.match(singleOut, /在线职位|跳过确认弹层/);
  assert.match(singleOut, /未点击联系入口/);

  const defaultJob = createDiagnosticsFixture({
    onlineJobs: [{ jobId: 'j1' }, { jobId: 'j2' }],
    iBossRoot: {
      bossStore: { state: { searchChatCardJobDefaultInfo: { jobId: 'j1' } } },
    },
    buttonText: '畅聊卡 2/38',
  });
  let defaultOut;
  await assert.rejects(greet(defaultJob, true), (err) => {
    defaultOut = err.message;
    return true;
  });
  assert.equal(defaultJob.state.contacts, 0);
  assert.match(defaultOut, /默认.*职位|记忆/);
  assert.match(defaultOut, /跳过确认弹层/);
  assert.match(defaultOut, /未点击联系入口/);

  for (const label of ['继续沟通', '助手沟通中', '联系中']) {
    const existing = createDiagnosticsFixture({
      onlineJobs: [{ jobId: 'j1' }, { jobId: 'j2' }],
      buttonText: label,
    });
    let out;
    await assert.rejects(greet(existing, true), (err) => {
      out = err.message;
      return true;
    });
    assert.equal(existing.state.contacts, 0, `${label} 不应点击联系按钮`);
    assert.match(out, /未点击联系入口/);
  }

  const safeMulti = createDiagnosticsFixture({
    onlineJobs: [{ jobId: 'j1' }, { jobId: 'j2' }, { jobId: 'j3' }],
    iBossRoot: {
      bossStore: { state: { searchChatCardJobDefaultInfo: null } },
    },
    buttonText: '畅聊卡 2/38',
    onClick: ({ state, buildGreetDialog }) => {
      state.dialog = buildGreetDialog({ card: true });
    },
  });
  const safeOut = await greet(safeMulti, true);
  assert.equal(safeMulti.state.contacts, 1);
  assert.equal(safeMulti.state.cancels, 1);
  assert.equal(safeMulti.state.confirms, 0);
  assert.match(safeOut, /dry-run：已取消弹层/);
});
