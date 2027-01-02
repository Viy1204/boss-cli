import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {
  closeBossPaywallPopupIfPresent,
  describeBossPaywallPopupIfPresent,
  detectBossPaywallPopup,
} from '../dist/common/boss_paywall_popup.js';
import * as searchPool from '../dist/toolset/normal-search.js';
import { greetSearchPoolOnPage } from '../dist/toolset/normal-search.js';

const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realTimeout(fn, 0, ...args);
test.after(() => {
  globalThis.setTimeout = realTimeout;
});

function createOverlayFixture(config = {}) {
  const state = {
    mode: config.initialCard ? 'card' : 'account',
    dialog: null,
    topOverlays: [],
    frameOverlays: [],
    detail: false,
    contacts: 0,
    confirms: 0,
    cancels: 0,
    switches: [],
    promoCloses: 0,
    promoCtaClicks: 0,
    unknownButtonClicks: 0,
    url: 'https://www.zhipin.com/web/chat/search',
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
      return selector.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s === '[role="dialog"]') return this._role === 'dialog';
        const classes = (this.className || '').split(/\s+/).filter(Boolean);
        const classParts = s.split('.').filter(Boolean);
        if (s.startsWith('.') && classParts.length > 0) {
          return classParts.every((c) => classes.includes(c));
        }
        return false;
      });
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

  function buildVipFilterGuideDialog({
    hidden = false,
    hiddenAncestor = false,
  } = {}) {
    const root = makeEl('div', '', 'ui-dialog vip-filter-guide-dialog');
    const title = makeEl('h3', '过滤不符牛人', 'title');
    const desc = makeEl('p', '自动过滤不符牛人，急速提升工作效率', 'desc');
    const banner = makeEl('p', '', 'vip-filter-banner');
    const cta = makeEl('a', '开通VIP立享该特权', 'vip-but');
    cta.click = () => {
      state.promoCtaClicks++;
    };
    const closeBtn = makeEl('span', '', 'ui-dialog-close icon-close');
    closeBtn.click = () => {
      state.promoCloses++;
      state.topOverlays = state.topOverlays.filter((o) => o !== root);
      state.frameOverlays = state.frameOverlays.filter((o) => o !== root);
    };
    root.appendChild(title);
    root.appendChild(desc);
    root.appendChild(banner);
    root.appendChild(cta);
    root.appendChild(closeBtn);
    root.textContent =
      '过滤不符牛人 自动过滤不符牛人，急速提升工作效率 开通VIP立享该特权';
    root.innerText =
      '过滤不符牛人\n自动过滤不符牛人，急速提升工作效率\n开通VIP立享该特权';
    if (hidden) {
      root.style.display = 'none';
    }
    if (hiddenAncestor) {
      const wrapper = makeEl('div', '', 'vip-filter-bar-warp');
      wrapper.style.display = 'none';
      wrapper.appendChild(root);
    }
    return root;
  }

  function buildUnknownModal() {
    const root = makeEl('div', '', 'boss-dialog__wrapper some-new-modal');
    const title = makeEl('h3', '风险提示', 'title');
    const body = makeEl(
      'div',
      '当前牛人张**（手机13812345678，高级架构师）暂不支持该入口，请联系客服处理。',
      'dialog-body',
    );
    const okBtn = makeEl('button', '我知道了', 'boss-btn-primary');
    okBtn.click = () => {
      state.unknownButtonClicks++;
    };
    root.appendChild(title);
    root.appendChild(body);
    root.appendChild(okBtn);
    root.textContent = `风险提示 ${body.textContent} 我知道了`;
    root.innerText = `风险提示\n${body.textContent}\n我知道了`;
    return root;
  }

  function buildGreetDialog({
    card = false,
    exhausted = false,
    customTitle,
    customConfirm,
    customBody,
  } = {}) {
    const dlg = makeEl(
      'div',
      '',
      'boss-popup__wrapper boss-dialog__wrapper common-job-list-dialog',
    );
    const title = makeEl(
      'h3',
      customTitle ??
        (card ? '选择该牛人开聊职位' : '使用VVIP账号沟通权益联系牛人'),
    );
    const list = makeEl('ul', '', 'select-list');
    const li = makeEl('li', '', 'active');
    const jobH3 = makeEl('h3', '高级项目经理');
    li.appendChild(jobH3);
    list.appendChild(li);
    const btn = makeEl(
      'button',
      customConfirm ?? (card ? '搜索畅聊卡(3/13)' : '立即沟通'),
      'boss-btn-primary',
    );
    btn._rect = { left: 120, top: 0, width: 100, height: 40 };
    btn.disabled = Boolean(exhausted || config.customDisabled);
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
    const notice = customBody ?? (exhausted ? '账号权益已耗尽。' : '');
    dlg.textContent = `${title.textContent} ${notice} 高级项目经理 ${btn.textContent}`;
    dlg.innerText = `${title.textContent}\n${notice}\n高级项目经理\n${btn.textContent}`;
    return dlg;
  }

  if (config.preHiddenPromo) {
    state.topOverlays.push(buildVipFilterGuideDialog({ hidden: true }));
  }
  if (config.preHiddenAncestorPromo) {
    state.topOverlays.push(buildVipFilterGuideDialog({ hiddenAncestor: true }));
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
  const modes = ['account', 'card'].map((mode) => {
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
    return el;
  });
  detail.appendChild(modesWrap);
  rightSide.appendChild(detail);
  detailDrawer.appendChild(rightSide);
  detailDrawer.textContent = '简历详情 张** 使用账号权益进行沟通';
  detailDrawer.innerText = '简历详情\n张**\n使用账号权益进行沟通';

  const name = makeEl('span', '张**', 'name-label');
  name.click = () => {
    state.detail = true;
    if (!state.topOverlays.includes(detailDrawer)) {
      state.topOverlays.push(detailDrawer);
    }
  };
  const summary = makeEl('div', '高级架构师', 'info-detail');
  const contact = makeEl('button', '联系Ta', 'btn position-rights');
  contact.click = () => {
    state.contacts++;
    if (config.onClick) {
      config.onClick({
        state,
        buildVipFilterGuideDialog,
        buildUnknownModal,
        buildGreetDialog,
      });
    }
  };
  const card = makeEl('div', '', 'geek-info-card');
  card.__vue__ = {
    $props: { geek: { geekCard: { encryptGeekId: 'candidate-1' } } },
  };
  card.appendChild(name);
  card.appendChild(summary);
  card.appendChild(contact);

  const pageRoot = makeEl('div', '', 'page-root');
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
      if (matchesSimpleSelector(card, sel)) results.push(card);
      for (const root of state.frameOverlays) {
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
  const searchIframe = makeEl('iframe', '', '');
  searchIframe.name = 'searchFrame';
  searchIframe.contentDocument = frameDoc;
  searchIframe.contentWindow = frameWindow;
  pageRoot.appendChild(searchIframe);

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
    evaluate: async (script) => evaluate(script, pageDoc),
    waitForFunction: async (script) => {
      if (!evaluate(script, pageDoc)) throw new Error('开聊模式切换未生效');
    },
  };

  return { page, frame, state, buildVipFilterGuideDialog };
}

const greet = async (f, dryRun = false) => {
  const [row] = await searchPool.captureSearchPoolSnapshot(f.frame);
  return greetSearchPoolOnPage(f.page, {
    index: 1,
    snapshotRef: row.snapshotRef,
    dryRun,
  });
};

test('dry-run 点击联系Ta出现 VIP 推广层时报告推广层文案而非无弹层，并安全关闭', async () => {
  const f = createOverlayFixture({
    onClick: ({ state, buildVipFilterGuideDialog }) => {
      state.topOverlays.push(buildVipFilterGuideDialog());
    },
  });
  await assert.rejects(greet(f, true), (err) => {
    assert.doesNotMatch(err.message, /未出现确认弹层/);
    assert.match(err.message, /VIP|推广/);
    assert.match(err.message, /过滤不符牛人/);
    assert.match(err.message, /开通VIP立享该特权/);
    return true;
  });
  assert.equal(f.state.promoCloses, 1);
  assert.equal(f.state.promoCtaClicks, 0);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
  assert.deepEqual(f.state.switches, []);
});

test('正式 greet 点击联系Ta出现 VIP 推广层时明确报错并关闭，不切卡不重试', async () => {
  const f = createOverlayFixture({
    onClick: ({ state, buildVipFilterGuideDialog }) => {
      state.topOverlays.push(buildVipFilterGuideDialog());
    },
  });
  await assert.rejects(greet(f, false), (err) => {
    assert.match(err.message, /VIP|推广/);
    assert.match(err.message, /过滤不符牛人/);
    assert.match(err.message, /开通VIP立享该特权/);
    assert.match(err.message, /未确认/);
    assert.match(err.message, /未重试/);
    return true;
  });
  assert.equal(f.state.promoCloses, 1);
  assert.equal(f.state.promoCtaClicks, 0);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
  assert.equal(f.state.switches.includes('card'), false);
});

test('searchFrame 子文档内弹出 VIP 推广层同样识别并阻止重试', async () => {
  const f = createOverlayFixture({
    onClick: ({ state, buildVipFilterGuideDialog }) => {
      state.frameOverlays.push(buildVipFilterGuideDialog());
    },
  });
  await assert.rejects(greet(f, false), /VIP|推广/);
  assert.equal(f.state.promoCloses, 1);
  assert.equal(f.state.promoCtaClicks, 0);
  assert.equal(f.state.contacts, 1);
  assert.equal(f.state.confirms, 0);
});

test('隐藏的 vip-filter-guide-dialog（自身或祖先不可见）不误判为推广层', async () => {
  for (const cfg of [
    { preHiddenPromo: true },
    { preHiddenAncestorPromo: true },
  ]) {
    const f = createOverlayFixture({
      ...cfg,
      onClick: ({ state, buildGreetDialog }) => {
        state.dialog = buildGreetDialog();
      },
    });
    const out = await greet(f, false);
    assert.match(out, /已提交账号权益确认/);
    assert.equal(f.state.confirms, 1);
    assert.equal(f.state.promoCloses, 0);
  }
});

test('点击前已打开的候选人详情面板不会被误判为点击后未识别弹层', async () => {
  const f = createOverlayFixture({
    onClick: () => {},
  });
  const out = await greet(f, false);
  assert.match(out, /未出现确认弹层/);
  assert.doesNotMatch(out, /未识别弹层/);
  assert.equal(f.state.confirms, 0);
});

test('点击后出现未识别可见弹层时输出脱敏诊断且不点击其按钮（dry-run 与正式执行）', async () => {
  for (const dryRun of [true, false]) {
    const f = createOverlayFixture({
      onClick: ({ state, buildUnknownModal }) => {
        state.topOverlays.push(buildUnknownModal());
      },
    });
    await assert.rejects(greet(f, dryRun), (err) => {
      assert.match(err.message, /未识别/);
      assert.match(err.message, /风险提示/);
      assert.match(err.message, /我知道了/);
      assert.doesNotMatch(err.message, /未出现确认弹层|13812345678|高级架构师/);
      assert.match(err.message, /未确认/);
      return true;
    });
    assert.equal(f.state.unknownButtonClicks, 0);
    assert.equal(f.state.contacts, 1);
    assert.equal(f.state.confirms, 0);
  }
});

test('未知权益状态的确认弹层报错包含脱敏弹层诊断且不泄露候选人敏感信息', async () => {
  const f = createOverlayFixture({
    customDisabled: true,
    onClick: ({ state, buildGreetDialog }) => {
      state.dialog = buildGreetDialog({
        customTitle: '新权益弹层',
        customConfirm: '立即联系',
        customBody: '当前岗位需升级权益，张** 13800138000',
      });
    },
  });
  await assert.rejects(greet(f, false), (err) => {
    assert.match(
      err.message,
      /无法可靠确认账号权益状态（新权益弹层 \/ 立即联系）/,
    );
    assert.match(err.message, /disabled=true/);
    assert.match(err.message, /当前岗位需升级权益/);
    assert.doesNotMatch(err.message, /13800138000/);
    return true;
  });
  assert.equal(f.state.cancels, 0);
  assert.equal(f.state.confirms, 0);
});

test('切卡重试后遇到 VIP 推广层时明确报告推广层并关闭，不继续重试', async () => {
  const f = createOverlayFixture({
    onClick: ({ state, buildGreetDialog, buildVipFilterGuideDialog }) => {
      if (state.contacts === 1) {
        state.dialog = buildGreetDialog({ exhausted: true });
      } else {
        state.topOverlays.push(buildVipFilterGuideDialog());
      }
    },
  });
  await assert.rejects(greet(f, false), (err) => {
    assert.match(err.message, /VIP|推广/);
    assert.match(err.message, /过滤不符牛人/);
    return true;
  });
  assert.equal(f.state.contacts, 2);
  assert.equal(f.state.promoCloses, 1);
  assert.equal(f.state.confirms, 0);
});

test('boss_paywall_popup 公共检测能识别并关闭 vip-filter-guide-dialog 且忽略隐藏实例', async () => {
  const hiddenFixture = createOverlayFixture({ preHiddenPromo: true });
  assert.equal(await detectBossPaywallPopup(hiddenFixture.page), false);
  assert.equal(
    await describeBossPaywallPopupIfPresent(hiddenFixture.page, 'greet'),
    null,
  );

  const visibleFixture = createOverlayFixture();
  visibleFixture.state.topOverlays.push(
    visibleFixture.buildVipFilterGuideDialog(),
  );
  assert.equal(await detectBossPaywallPopup(visibleFixture.page), true);
  const desc = await describeBossPaywallPopupIfPresent(
    visibleFixture.page,
    'greet',
  );
  assert.ok(desc);
  assert.match(desc, /过滤不符牛人|VIP/);
  assert.equal(await closeBossPaywallPopupIfPresent(visibleFixture.page), true);
  assert.equal(visibleFixture.state.promoCloses, 1);
  assert.equal(visibleFixture.state.promoCtaClicks, 0);
});

test('不同 frame 的推广和未知层同时出现，两个层内均零点击', async () => {
  const f = createOverlayFixture({
    onClick: ({ state, buildVipFilterGuideDialog, buildUnknownModal }) => {
      state.topOverlays.push(buildVipFilterGuideDialog());
      state.frameOverlays.push(buildUnknownModal());
    },
  });
  await assert.rejects(greet(f, true), /并存/);
  assert.equal(
    f.state.promoCloses +
      f.state.promoCtaClicks +
      f.state.unknownButtonClicks +
      f.state.confirms,
    0,
  );
});
