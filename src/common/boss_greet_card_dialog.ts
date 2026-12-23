import type { Frame, Page } from 'puppeteer-core';
import { sleepRandom } from '../browser/timing.js';
import {
  OVERLAY_CLOSE_SELECTOR,
  OVERLAY_EXCLUDED_SELECTOR,
  OVERLAY_ROOT_SELECTOR,
  OVERLAY_TITLE_SELECTORS,
  VIP_PAYWALL_TEXT_PATTERN_SOURCE,
  VIP_PAYWALL_UI_SELECTOR,
} from './boss_paywall_popup.js';

/**
 * 搜索池（/web/chat/search）点「畅聊卡 N/M」后弹出的确认弹层。
 *
 * 实测形态（2026-08-07，Boss 现网）：
 * - 渲染在**顶层 document**（不在 `iframe[name=searchFrame]` 里），根节点 `.common-job-list-dialog`
 *   （完整 class：`boss-popup__wrapper boss-dialog boss-dialog__wrapper common-job-list-dialog`），
 *   内层 `.job-list-dialog-main-ui`，外层还有个 `.dialog-wrap.active`。
 * - 标题「选择该牛人开聊职位」，副标题「畅聊卡可用于全部在线职位开聊，请放心激活」。
 * - 职位候选是 `.select-list li`，当前选中项带 `.active`；`boss search --job` 选过的岗位会被预选中。
 * - 底部两个按钮：`button.boss-btn-outline`（文案「取消」）与
 *   `button.boss-btn-primary`（文案「搜索畅聊卡(3/13)」——**不再是旧版的「沟通/确定」**，
 *   0.6.0 补丁里 `/沟通|确定/` 的正则因此匹配不到，是搜索池打招呼失效的直接原因之一）。
 *
 * 点「取消」后弹层消失、卡片按钮文案不变，不消耗畅聊卡额度。
 */
const DIALOG_ROOT_SELECTOR = '.common-job-list-dialog, .job-list-dialog-main-ui';
export const TOAST_ROOT_SELECTOR =
  '.boss-toast, .toast-con, .bzl-toast, .el-message, .ui-toast, [role="alert"]';

const DIALOG_WAIT_POLL_MS = { min: 220, max: 420 } as const;
const SEARCH_POOL_SNAPSHOT_MAX_AGE_MS = 15 * 60 * 1000;

export const FLUSH_STALLED_VUE_LEAVE_HELPER = `
  const flushStalledVueLeave = (root, forceAfterMs = false) => {
    if (!root || !(root instanceof HTMLElement)) return false;
    const candidates = [root, ...(typeof root.querySelectorAll === "function" ? Array.from(root.querySelectorAll(".v-leave-active")) : [])];
    let flushed = false;
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      const classes = (typeof el.className === "string" ? el.className : "").split(/\\s+/);
      if (!classes.includes("v-leave-active")) continue;
      const cb = el._leaveCb;
      if (typeof cb !== "function" || cb.cancelled) continue;
      const cs = window.getComputedStyle(el);
      const zeroTime = (v) => !v || String(v).split(",").every((p) => parseFloat(p) === 0);
      if (document.hidden || (forceAfterMs && zeroTime(cs.transitionDuration) && zeroTime(cs.animationDuration))) {
        cb();
        flushed = true;
      }
    }
    return flushed;
  };
`;

const FLUSH_STALLED_SEARCH_POOL_TRANSITIONS_SCRIPT = `(() => {
  ${FLUSH_STALLED_VUE_LEAVE_HELPER}
  if (typeof document.querySelectorAll !== "function") return false;
  let flushed = false;
  for (const el of document.querySelectorAll(".common-job-list-dialog, .dialog-lib-resume, .dialog-wrap.active")) {
    if (flushStalledVueLeave(el, true)) flushed = true;
  }
  return flushed;
})()`;

export async function flushStalledSearchPoolTransitions(page: Page): Promise<boolean> {
  return Boolean(await page.evaluate(FLUSH_STALLED_SEARCH_POOL_TRANSITIONS_SCRIPT));
}

export const SEARCH_CANDIDATE_READER_SCRIPT = `
  const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
  const unique = (items) => Array.from(new Set(items.map(norm).filter(Boolean)));
  const readExperience = el => {
    const fields = Array.from(el.querySelectorAll(".date, .t-tooltip-slot"));
    if (norm(el.textContent) && fields.length === 0) throw new Error("经历语义槽位已变化；无法完整核对资料，停止操作。");
    return fields.map(node => norm(node.textContent)).filter(Boolean).join(" ");
  };
  const candidateId = card => {
    const id = card.__vue__?.$props?.geek?.geekCard?.encryptGeekId;
    if (typeof id !== "string" || !id.trim()) throw new Error("缺少可核对的平台候选人标识 encryptGeekId；停止操作。");
    return id;
  };
  const readCandidate = (card) => ({
    candidateId: candidateId(card),
    name: norm(card.querySelector(".name-label")?.textContent),
    active: norm(card.querySelector(".active-desc-text")?.textContent),
    labels: unique(Array.from(card.querySelectorAll(".card-label")).map(el => el.textContent)),
    basicInfo: norm(card.querySelector(".info-labels")?.textContent),
    summary: norm(card.querySelector(".info-detail")?.textContent),
    tags: unique(Array.from(card.querySelectorAll(".info-tags-measure .info-tags-item")).map(el => el.textContent)),
    expectation: norm(card.querySelector(".expect-exp-box")?.textContent),
    work: Array.from(card.querySelectorAll(".work-exp-box .work-exp-item")).map(readExperience).filter(Boolean),
    education: Array.from(card.querySelectorAll(".edu-exp-box li")).map(readExperience).filter(Boolean).join("；"),
    reason: norm(card.querySelector(".recommend-reason")?.textContent),
  });
  const stableFingerprint = ({ active, ...stable }) => JSON.stringify(stable);
  const rowReference = (id, index) => id + "." + index;
`;

export function validateSearchSnapshotScript(stage: string, targetIndexExpr?: string): string {
  const targetCheck =
    targetIndexExpr !== undefined
      ? `
    const targetIndex = Number(${targetIndexExpr});
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= snapshot.cards.length) {
      failSnapshot("目标序号越界");
    }
    const targetCard = snapshot.cards[targetIndex];
    if (!domIndexMap.has(targetCard)) failSnapshot("目标卡片已移出");
    let current;
    try {
      current = readCandidate(targetCard);
    } catch {
      failSnapshot("身份或资料无法读取");
    }
    if (stableFingerprint(current) !== snapshot.fingerprints[targetIndex]) {
      failSnapshot(current.candidateId !== JSON.parse(snapshot.fingerprints[targetIndex]).candidateId ? "身份变化" : "资料变化");
    }
  `
      : `
    for (let i = 0; i < snapshot.cards.length; i++) {
      const card = snapshot.cards[i];
      if (!domIndexMap.has(card)) continue;
      let current;
      try {
        current = readCandidate(card);
      } catch {
        failSnapshot("身份或资料无法读取");
      }
      if (stableFingerprint(current) !== snapshot.fingerprints[i]) {
        failSnapshot(current.candidateId !== JSON.parse(snapshot.fingerprints[i]).candidateId ? "身份变化" : "资料变化");
      }
    }
  `;
  return `
    ${SEARCH_CANDIDATE_READER_SCRIPT}
    const snapshot = searchWindow.__bossCliSearchSnapshot;
    const failSnapshot = category => {
      throw new Error("搜索快照与当前列表不一致 [" + ${JSON.stringify(stage)} + " · " + category + "]；停止操作，请核对触达状态，勿自动重试。");
    };
    if (!snapshot) failSnapshot("缺少搜索快照");
    if (!snapshot.id || !Number.isFinite(snapshot.createdAt) || !Array.isArray(snapshot.cards) ||
        !Array.isArray(snapshot.fingerprints) || snapshot.cards.length !== snapshot.fingerprints.length) {
      failSnapshot("快照结构异常");
    }
    if (Date.now() - snapshot.createdAt > ${SEARCH_POOL_SNAPSHOT_MAX_AGE_MS}) failSnapshot("超过 15 分钟");
    const cards = Array.from(searchDocument.querySelectorAll(".geek-info-card"));
    const domIndexMap = new Map();
    for (let i = 0; i < cards.length; i++) {
      if (!domIndexMap.has(cards[i])) domIndexMap.set(cards[i], i);
    }
    let lastDomIdx = -1;
    let survivingCount = 0;
    for (let i = 0; i < snapshot.cards.length; i++) {
      const pos = domIndexMap.get(snapshot.cards[i]);
      if (pos === undefined) continue;
      if (pos <= lastDomIdx) failSnapshot("顺序变化");
      lastDomIdx = pos;
      survivingCount++;
    }
    if (snapshot.cards.length > 0 && survivingCount === 0) failSnapshot("DOM 重建");
    const snapshotCardSet = new Set(snapshot.cards);
    for (let i = 0; i <= lastDomIdx; i++) {
      if (!snapshotCardSet.has(cards[i])) failSnapshot("列表插入未知卡片");
    }
    const seenIds = new Set();
    for (const card of cards) {
      let id;
      try {
        id = candidateId(card);
      } catch {
        failSnapshot("身份或资料无法读取");
      }
      if (seenIds.has(id)) failSnapshot("身份重复");
      seenIds.add(id);
    }
    ${targetCheck}
  `;
}

export type SearchPoolSelection = { snapshotId: string; frameBinding: string; index: number; name: string };

export function validatedSearchSelectionScript(selection: SearchPoolSelection, stage = '详情校验'): string {
  return `
    const topWindow = window.top;
    if (topWindow.location.origin !== "https://www.zhipin.com" || topWindow.location.pathname.replace(/\\/+$/, "") !== "/web/chat/search") {
      throw new Error("主页面已离开搜索页；未继续沟通或确认。");
    }
    const searchFrames = Array.from(topWindow.document.querySelectorAll('iframe[name="searchFrame"]')).filter(el => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      for (let node = el; node; node = node.parentElement) {
        const style = topWindow.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      }
      return true;
    });
    if (searchFrames.length !== 1) throw new Error("当前可见搜索 frame 绑定已变化；未继续沟通或确认。");
    const searchDocument = searchFrames[0].contentDocument;
    const searchWindow = searchDocument?.defaultView;
    if (!searchWindow || searchWindow.__bossCliSearchFrameBinding !== ${JSON.stringify(selection.frameBinding)} ||
        (window !== topWindow && searchDocument !== document)) {
      throw new Error("当前搜索 frame 与原目标失去绑定；未继续沟通或确认。");
    }
    ${validateSearchSnapshotScript(stage)}
    if (snapshot.id !== ${JSON.stringify(selection.snapshotId)}) failSnapshot("快照已更换");
    const pickedIndex = ${selection.index} - 1;
    if (!Number.isInteger(pickedIndex) || pickedIndex < 0 || pickedIndex >= snapshot.cards.length) failSnapshot("目标序号越界");
    const picked = snapshot.cards[pickedIndex];
    if (!domIndexMap.has(picked)) failSnapshot("目标卡片已移出");
    if (!picked || readCandidate(picked).name !== ${JSON.stringify(selection.name)}) throw new Error("候选人身份已变化；未继续沟通或确认。");
  `;
}

export const ACCOUNT_DIALOG_TITLE_PATTERN = /^使用(?:V?VIP)?账号沟通权益联系牛人$/;
export const CARD_DIALOG_CONFIRM_PATTERN = /^搜索畅聊卡(?:[（(]\d+\/\d+[）)]| \d+\/\d+)$/;

export type GreetCardDialogState = {
  present: boolean;
  title: string;
  /** 弹层内可选职位；`active` 为当前选中项 */
  jobs: Array<{ index: number; name: string; detail: string; active: boolean }>;
  activeJob: string;
  /** 确认按钮文案，形如「搜索畅聊卡(3/13)」 */
  confirmLabel: string;
  cancelLabel: string;
  /** 当前可见弹层全文，用于明确的权益不足提示。 */
  text: string;
  confirmDisabled: boolean;
  /** 是否勾选了「本次搜索下，再次沟通时将默认以该职位开聊」。 */
  jobDefaultChecked?: boolean;
};

export function isKnownGreetCardDialog(state: GreetCardDialogState): boolean {
  if (!state.present) return false;
  return (
    (ACCOUNT_DIALOG_TITLE_PATTERN.test(state.title) && state.confirmLabel === '立即沟通') ||
    (state.title === '选择该牛人开聊职位' && CARD_DIALOG_CONFIRM_PATTERN.test(state.confirmLabel))
  );
}

const GREET_DIALOG_DOM = `
  const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
  const hasClass = (el, cls) => (el.className || "").split(/\\s+/).includes(cls);
  const visible = el => {
    if (!(el instanceof HTMLElement)) return false;
    for (let node = el; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" ||
          Number(style.opacity) === 0 || style.contentVisibility === "hidden") return false;
    }
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const within = (el, outer) => {
    for (let node = el; node; node = node.parentElement) if (node === outer) return true;
    return false;
  };
  const dialogRoot = () => {
    const roots = Array.from(document.querySelectorAll(${JSON.stringify(DIALOG_ROOT_SELECTOR)})).filter(visible);
    if (roots.length <= 1) return roots[0];
    if (roots.length === 2 && hasClass(roots[0], "common-job-list-dialog") &&
        hasClass(roots[1], "job-list-dialog-main-ui") && !hasClass(roots[1], "common-job-list-dialog") &&
        within(roots[1], roots[0])) return roots[0];
    throw new Error("存在多个可见打招呼弹层；无法唯一识别，停止操作。");
  };
  const detailSelectors = ".resume-right-side, .resume-simple-box, .resume-item-detail";
  const isDetailPanel = root => root.matches(detailSelectors) || Array.from(root.querySelectorAll(detailSelectors)).some(visible);
  const assertNoOtherOverlay = (dlg, closing = []) => {
    const mainUi = dlg ? dlg.querySelector(".job-list-dialog-main-ui") : null;
    for (const root of document.querySelectorAll(${JSON.stringify(OVERLAY_ROOT_SELECTOR)})) {
      if (!visible(root) || closing.includes(root)) continue;
      if (dlg && (within(dlg, root) || root === mainUi || (mainUi && within(mainUi, root) && within(root, dlg)))) continue;
      if (isDetailPanel(root)) continue;
      throw new Error("存在其他可见弹层；无法判断当前状态，停止操作。");
    }
  };
  const buttonsOf = dlg => Array.from(dlg.querySelectorAll("button")).filter(visible);
  const titleOf = dlg => {
    const jobs = Array.from(dlg.querySelectorAll(".select-list li"));
    const titles = Array.from(dlg.querySelectorAll("h3")).filter(el => visible(el) && !jobs.some(job => within(el, job)));
    return titles.length === 1 ? norm(titles[0].textContent) : "";
  };
  const primaryOf = buttons => {
    const primary = buttons.filter(b => hasClass(b, "boss-btn-primary"));
    return primary.length === 1 ? primary[0] : null;
  };
  const enabled = el => {
    for (let node = el; node; node = node.parentElement) {
      if (node.inert || node.getAttribute("aria-hidden") === "true" || node.getAttribute("aria-disabled") === "true") return false;
    }
    return !el.disabled && !el.matches(":disabled") && !/disabled|forbid|ban/i.test(el.className) &&
      window.getComputedStyle(el).pointerEvents !== "none";
  };
  const accountTitleRe = new RegExp(${JSON.stringify(ACCOUNT_DIALOG_TITLE_PATTERN.source)});
  const cardConfirmRe = new RegExp(${JSON.stringify(CARD_DIALOG_CONFIRM_PATTERN.source)});
  const assertKnownDialog = (dlg, primary) => {
    const title = titleOf(dlg);
    const label = norm(primary?.textContent);
    if ((accountTitleRe.test(title) && label === "立即沟通") ||
        (title === "选择该牛人开聊职位" && cardConfirmRe.test(label))) return;
    throw new Error("未唯一识别打招呼确认层的标题和确认按钮；停止操作。");
  };
  const cancelOf = buttons => {
    const cancels = buttons.filter(b => norm(b.textContent) === "取消");
    if (cancels.length !== 1 || !hasClass(cancels[0], "boss-btn-outline") ||
        hasClass(cancels[0], "boss-btn-primary") || !enabled(cancels[0])) {
      throw new Error("未找到唯一可见可用的取消按钮；停止操作。");
    }
    return cancels[0];
  };
`;

const READ_DIALOG_SCRIPT = `(() => {
  ${GREET_DIALOG_DOM}
  const dlg = dialogRoot();
  if (!dlg) return { present: false, title: "", jobs: [], activeJob: "", confirmLabel: "", cancelLabel: "", text: "", confirmDisabled: true, jobDefaultChecked: false };
  const jobs = Array.from(dlg.querySelectorAll(".select-list li")).map((li, i) => ({
    index: i + 1,
    name: norm(li.querySelector("h3")?.textContent),
    detail: norm(li.querySelector("h3 + div")?.textContent),
    active: (li.className || "").split(/\\s+/).indexOf("active") !== -1,
  }));
  const buttons = buttonsOf(dlg);
  const confirm = primaryOf(buttons);
  const cancel = buttons.find(b => norm(b.textContent) === "取消");
  const defaultRadios = Array.from(dlg.querySelectorAll(".job-default-checked-wrap .cur-radio")).filter(visible);
  return {
    present: true,
    title: titleOf(dlg),
    jobs,
    activeJob: (jobs.find((j) => j.active) || {}).name || "",
    confirmLabel: norm(confirm?.textContent),
    cancelLabel: norm(cancel?.textContent),
    text: (dlg.innerText ?? "").trim(),
    confirmDisabled: !confirm || !enabled(confirm),
    jobDefaultChecked: defaultRadios.some(el => hasClass(el, "selected")),
  };
})()`;

export async function readGreetCardDialog(page: Page): Promise<GreetCardDialogState> {
  return (await page.evaluate(READ_DIALOG_SCRIPT)) as GreetCardDialogState;
}

/**
 * 弹层容器会先挂上、职位列表与按钮再异步渲染（实测有 1s 量级的空窗）。
 * 只判 `present` 会读到半成品（jobs 为空、按钮读不到，连「取消」都点不着），所以要等内容齐。
 */
function isDialogReady(state: GreetCardDialogState): boolean {
  return state.present && state.confirmLabel.length > 0 && (state.jobs.length > 0 || state.confirmDisabled);
}

/** 轮询等待弹层出现并渲染完；超时返回最后一次读到的状态。 */
export async function waitForGreetCardDialog(
  page: Page,
  timeoutMs: number,
): Promise<GreetCardDialogState> {
  const deadline = Date.now() + timeoutMs;
  let last = await readGreetCardDialog(page);
  while (Date.now() < deadline) {
    if (isDialogReady(last)) {
      return last;
    }
    await sleepRandom(DIALOG_WAIT_POLL_MS.min, DIALOG_WAIT_POLL_MS.max);
    last = await readGreetCardDialog(page);
  }
  return last;
}

export type SearchPoolOverlayDiagnostic = {
  scope: 'top' | 'frame';
  classes: string;
  title: string;
  buttons: string[];
  excerpt: string;
  closable: boolean;
};

export type SearchPoolPostClickApiTrace = {
  path: string;
  status: number;
  code?: number | string;
  message?: string;
};

export type SearchPoolNoneDiagnostic = {
  preOverlayCount: number;
  postOverlayCount: number;
  ignoredOverlayCount: number;
  toasts: string[];
  buttonBefore?: string;
  buttonAfter?: string;
  pagePath?: string;
  chatMode?: string;
  onlineJobCount?: number;
  hasDefaultJob?: boolean;
  hasPropCardChat?: boolean;
  apis?: SearchPoolPostClickApiTrace[];
};

export type SearchPoolPostClickOutcome =
  | { kind: 'dialog'; dialog: GreetCardDialogState }
  | { kind: 'promo'; overlay: SearchPoolOverlayDiagnostic }
  | { kind: 'unknown_overlay'; overlay: SearchPoolOverlayDiagnostic }
  | { kind: 'none'; diagnostic: SearchPoolNoneDiagnostic };

function collapseWhitespace(text: string): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function capText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return text.slice(0, maxLen);
  return `${text.slice(0, maxLen - 1)}…`;
}

export function sanitizeDiagnosticText(text: string, redactions?: string[]): string {
  let out = collapseWhitespace(text);
  if (!out) return '';
  const targets = Array.from(
    new Set(
      (redactions ?? [])
        .map((r) => collapseWhitespace(r))
        .filter((r) => r.length >= 2),
    ),
  ).sort((a, b) => b.length - a.length);
  for (const target of targets) {
    out = out.split(target).join('[已脱敏]');
  }
  out = out
    .replace(/\b1[3-9]\d{9}\b/g, '[已脱敏]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[已脱敏]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[已脱敏]')
    .replace(/[一-龥A-Za-z]\*{2,}/g, '[已脱敏]');
  return collapseWhitespace(out);
}

export function sanitizeOverlayDiagnostic(
  raw: Partial<SearchPoolOverlayDiagnostic>,
  redactions?: string[],
): SearchPoolOverlayDiagnostic {
  const buttons = Array.from(
    new Set(
      (raw.buttons ?? [])
        .map((b) => capText(sanitizeDiagnosticText(b, redactions), 30))
        .filter(Boolean),
    ),
  ).slice(0, 6);
  return {
    scope: raw.scope === 'frame' ? 'frame' : 'top',
    classes: capText(collapseWhitespace(raw.classes ?? ''), 120),
    title: capText(sanitizeDiagnosticText(raw.title ?? '', redactions), 60),
    buttons,
    excerpt: capText(sanitizeDiagnosticText(raw.excerpt ?? '', redactions), 160),
    closable: Boolean(raw.closable),
  };
}

export function formatOverlayDiagnostic(overlay: SearchPoolOverlayDiagnostic): string {
  const parts = [
    `位置=${overlay.scope}`,
    overlay.title ? `标题=${overlay.title}` : '',
    overlay.buttons.length > 0 ? `按钮=[${overlay.buttons.join(' | ')}]` : '',
    overlay.classes ? `class=${overlay.classes}` : '',
    `可安全关闭=${overlay.closable ? '是' : '否'}`,
    overlay.excerpt ? `摘要=${overlay.excerpt}` : '',
  ].filter(Boolean);
  return parts.join('；');
}

function formatApiTrace(trace: SearchPoolPostClickApiTrace): string {
  const parts = [trace.path, String(trace.status)];
  if (trace.code !== undefined) parts.push(`code=${trace.code}`);
  if (trace.message) parts.push(trace.message);
  return parts.join(' ');
}

export function formatNoneDiagnostic(diag: SearchPoolNoneDiagnostic): string {
  const parts = [
    `点击前可见弹层=${diag.preOverlayCount}`,
    `点击后可见弹层=${diag.postOverlayCount}`,
  ];
  if (diag.ignoredOverlayCount > 0) {
    parts.push(`沿用点击前=${diag.ignoredOverlayCount}`);
  }
  parts.push(`按钮前=${diag.buttonBefore || '未知'}`);
  parts.push(`按钮后=${diag.buttonAfter || '未知'}`);
  parts.push(`路径=${diag.pagePath || '未知'}`);
  if (diag.chatMode) {
    parts.push(`模式=${diag.chatMode}`);
  }
  if (diag.onlineJobCount !== undefined) {
    parts.push(`在线职位=${diag.onlineJobCount}`);
  }
  if (diag.hasDefaultJob !== undefined) {
    parts.push(`默认职位记忆=${diag.hasDefaultJob ? '有' : '无'}`);
  }
  if (diag.hasPropCardChat !== undefined) {
    parts.push(`PropCardChat=${diag.hasPropCardChat ? '有' : '无'}`);
  }
  parts.push(`提示=[${diag.toasts.length > 0 ? diag.toasts.join(' | ') : '无'}]`);
  const apis = diag.apis ?? [];
  parts.push(`接口=[${apis.length > 0 ? apis.map(formatApiTrace).join(' | ') : '无相关响应'}]`);
  return parts.join('；');
}

type RawOverlayObservation = {
  key: string;
  isPromo: boolean;
  raw: SearchPoolOverlayDiagnostic;
};

const NODE_VISIBILITY_HELPER = `
    const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
    const isNodeVisible = (el) => {
      for (let cur = el; cur; cur = cur.parentElement) {
        if (!(cur instanceof HTMLElement)) continue;
        const st = typeof window.getComputedStyle === "function" ? window.getComputedStyle(cur) : null;
        if (
          st &&
          (st.display === "none" ||
            st.visibility === "hidden" ||
            (st.opacity !== "" && st.opacity !== undefined && Number(st.opacity) < 0.05))
        ) {
          return false;
        }
      }
      return true;
    };
`;

function buildOverlayVisibilityAndExclusionHelpers(): string {
  return `
    ${NODE_VISIBILITY_HELPER}
    const excludedSel = ${JSON.stringify(OVERLAY_EXCLUDED_SELECTOR)};
    const isExcluded = (root) => {
      if (typeof root.matches === "function" && root.matches(excludedSel)) return true;
      if (typeof root.querySelector === "function" && root.querySelector(excludedSel)) return true;
      for (let p = root.parentElement; p; p = p.parentElement) {
        if (typeof p.matches === "function" && p.matches(excludedSel)) return true;
      }
      return false;
    };
    const findVisibleOverlayRoots = () => {
      const roots = Array.from(document.querySelectorAll(${JSON.stringify(OVERLAY_ROOT_SELECTOR)}));
      return roots.filter((root) => {
        if (!(root instanceof HTMLElement)) return false;
        if (!isNodeVisible(root)) return false;
        const rect = typeof root.getBoundingClientRect === "function" ? root.getBoundingClientRect() : null;
        if (!rect || rect.width < 20 || rect.height < 20) return false;
        if (isExcluded(root)) return false;
        return true;
      });
    };
  `;
}

function buildInspectVisibleOverlaysScript(scope: 'top' | 'frame'): string {
  return `(() => {
    ${buildOverlayVisibilityAndExclusionHelpers()}
    const visibleRoots = findVisibleOverlayRoots();
    const visibleSet = new Set(visibleRoots);
    const outermostRoots = visibleRoots.filter((root) => {
      for (let p = root.parentElement; p; p = p.parentElement) {
        if (visibleSet.has(p)) return false;
      }
      return true;
    });
    const vipUiSel = ${JSON.stringify(VIP_PAYWALL_UI_SELECTOR)};
    const payTextRe = new RegExp(${JSON.stringify(VIP_PAYWALL_TEXT_PATTERN_SOURCE)});
    const closeSel = ${JSON.stringify(OVERLAY_CLOSE_SELECTOR)};
    const titleSels = ${JSON.stringify(OVERLAY_TITLE_SELECTORS)};
    const scope = ${JSON.stringify(scope)};
    const out = [];
    for (const root of outermostRoots) {
      const classes = norm(typeof root.className === "string" ? root.className : "");
      let title = "";
      for (const sel of titleSels) {
        const h = typeof root.querySelector === "function" ? root.querySelector(sel) : null;
        const t = norm(h?.innerText || h?.textContent);
        if (t) {
          title = t;
          break;
        }
      }
      const btnEls =
        typeof root.querySelectorAll === "function"
          ? Array.from(root.querySelectorAll("button, a"))
          : [];
      const buttons = btnEls
        .map((b) => norm(b?.innerText || b?.textContent))
        .filter(Boolean);
      const excerpt = norm(root.innerText || root.textContent);
      const closeEls =
        typeof root.querySelectorAll === "function"
          ? Array.from(root.querySelectorAll(closeSel))
          : [];
      const closable = closeEls.some(
        (btn) =>
          btn instanceof HTMLElement &&
          isNodeVisible(btn) &&
          !(typeof btn.matches === "function" && btn.matches(".vip-but, .vip-btn, .boss-btn-primary")),
      );
      const hasVipUi =
        (typeof root.matches === "function" && root.matches(vipUiSel)) ||
        (typeof root.querySelector === "function" && Boolean(root.querySelector(vipUiSel)));
      const hasPayText = payTextRe.test(excerpt);
      const isPromo = Boolean(hasVipUi || hasPayText);
      const keyParts = [scope, classes, title, buttons.slice(0, 6).join(",")];
      if (!title && buttons.length === 0) keyParts.push(excerpt.slice(0, 60));
      out.push({
        key: keyParts.join("|"),
        isPromo,
        raw: {
          scope,
          classes,
          title,
          buttons,
          excerpt,
          closable,
        },
      });
    }
    return out;
  })()`;
}

function getChildFrames(page: Page): Frame[] {
  const frames = typeof page.frames === 'function' ? page.frames() : [];
  const main = typeof page.mainFrame === 'function' ? page.mainFrame() : null;
  const pageUrl = typeof page.url === 'function' ? page.url() : '';
  return frames.filter((frame) => {
    if (!frame || typeof frame.evaluate !== 'function') return false;
    if (main && frame === main) return false;
    if (typeof frame.parentFrame === 'function' && frame.parentFrame() === null) return false;
    if (
      !main &&
      typeof frame.name === 'function' &&
      frame.name() === '' &&
      typeof frame.url === 'function' &&
      frame.url() === pageUrl
    ) {
      return false;
    }
    return true;
  });
}

async function readVisibleSearchPoolOverlays(page: Page): Promise<RawOverlayObservation[]> {
  const results = (await page.evaluate(buildInspectVisibleOverlaysScript('top'))) as RawOverlayObservation[];
  const frameScript = buildInspectVisibleOverlaysScript('frame');
  for (const frame of getChildFrames(page)) {
    const frameList = (await frame.evaluate(frameScript)) as RawOverlayObservation[];
    results.push(...frameList);
  }
  return results;
}

export async function snapshotVisibleSearchPoolOverlays(page: Page): Promise<string[]> {
  const overlays = await readVisibleSearchPoolOverlays(page);
  return Array.from(new Set(overlays.map((o) => o.key)));
}

function buildReadVisibleToastsScript(): string {
  return `(() => {
    ${NODE_VISIBILITY_HELPER}
    const roots = Array.from(document.querySelectorAll(${JSON.stringify(TOAST_ROOT_SELECTOR)})).filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      if (!isNodeVisible(el)) return false;
      const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      return Boolean(rect && rect.width > 0 && rect.height > 0);
    });
    const visibleSet = new Set(roots);
    const outermost = roots.filter((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (visibleSet.has(p)) return false;
      }
      return true;
    });
    return outermost.map((el) => norm(el.innerText || el.textContent)).filter(Boolean);
  })()`;
}

async function readVisibleSearchPoolToasts(page: Page): Promise<string[]> {
  const script = buildReadVisibleToastsScript();
  const out: string[] = [];
  try {
    const topList = (await page.evaluate(script)) as string[] | undefined;
    if (Array.isArray(topList)) out.push(...topList);
  } catch {}
  for (const frame of getChildFrames(page)) {
    try {
      const frameList = (await frame.evaluate(script)) as string[] | undefined;
      if (Array.isArray(frameList)) out.push(...frameList);
    } catch {}
  }
  return out;
}

export async function waitForSearchPoolPostClickOutcome(
  page: Page,
  timeoutMs: number,
  opts?: { ignoreKeys?: string[]; redactions?: string[] },
): Promise<SearchPoolPostClickOutcome> {
  const ignore = new Set(opts?.ignoreKeys ?? []);
  const redactions = opts?.redactions;
  const deadline = Date.now() + timeoutMs;
  const seenToasts = new Set<string>();
  const toasts: string[] = [];
  const collectToasts = async () => {
    if (toasts.length >= 5) return;
    const rawToasts = await readVisibleSearchPoolToasts(page);
    for (const raw of rawToasts) {
      const cleaned = capText(sanitizeDiagnosticText(raw, redactions), 80);
      if (!cleaned || seenToasts.has(cleaned)) continue;
      seenToasts.add(cleaned);
      toasts.push(cleaned);
      if (toasts.length >= 5) break;
    }
  };

  let lastDialog = await readGreetCardDialog(page);
  for (;;) {
    if (isDialogReady(lastDialog)) {
      if ((await readVisibleSearchPoolOverlays(page)).length) throw new Error('确认层与其他可见弹层并存；停止操作。');
      return { kind: 'dialog', dialog: lastDialog };
    }
    if (!lastDialog.present) {
      const overlays = await readVisibleSearchPoolOverlays(page);
      const promo = overlays.find((o) => o.isPromo);
      if (promo) {
        if (overlays.length !== 1) throw new Error('推广层与其他可见弹层并存；停止操作。');
        return { kind: 'promo', overlay: sanitizeOverlayDiagnostic(promo.raw, redactions) };
      }
    }
    await collectToasts();
    if (Date.now() >= deadline) {
      break;
    }
    await sleepRandom(DIALOG_WAIT_POLL_MS.min, DIALOG_WAIT_POLL_MS.max);
    lastDialog = await readGreetCardDialog(page);
  }

  if (lastDialog.present) {
    return { kind: 'dialog', dialog: lastDialog };
  }
  await collectToasts();
  const overlays = await readVisibleSearchPoolOverlays(page);
  const promo = overlays.find((o) => o.isPromo);
  if (promo) {
    if (overlays.length !== 1) throw new Error('推广层与其他可见弹层并存；停止操作。');
    return { kind: 'promo', overlay: sanitizeOverlayDiagnostic(promo.raw, redactions) };
  }
  const unknown = overlays.find((o) => !o.isPromo && !ignore.has(o.key));
  if (unknown) {
    return { kind: 'unknown_overlay', overlay: sanitizeOverlayDiagnostic(unknown.raw, redactions) };
  }
  return {
    kind: 'none',
    diagnostic: {
      preOverlayCount: ignore.size,
      postOverlayCount: overlays.length,
      ignoredOverlayCount: overlays.filter((o) => !o.isPromo && ignore.has(o.key)).length,
      toasts,
    },
  };
}

function buildClosePromoOverlayScript(targetClasses: string): string {
  return `(() => {
    ${buildOverlayVisibilityAndExclusionHelpers()}
    const vipUiSel = ${JSON.stringify(VIP_PAYWALL_UI_SELECTOR)};
    const payTextRe = new RegExp(${JSON.stringify(VIP_PAYWALL_TEXT_PATTERN_SOURCE)});
    const roots = findVisibleOverlayRoots().filter((root) => {
      const hasVipUi =
        (typeof root.matches === "function" && root.matches(vipUiSel)) ||
        (typeof root.querySelector === "function" && Boolean(root.querySelector(vipUiSel)));
      const text = norm(root.innerText || root.textContent);
      return Boolean(hasVipUi || payTextRe.test(text));
    });
    if (roots.length === 0) return false;
    const wantClasses = ${JSON.stringify(targetClasses)};
    const ordered = wantClasses
      ? [
          ...roots.filter((r) => norm(typeof r.className === "string" ? r.className : "") === wantClasses),
          ...roots.filter((r) => norm(typeof r.className === "string" ? r.className : "") !== wantClasses),
        ]
      : roots;
    for (const root of ordered) {
      const closeEls =
        typeof root.querySelectorAll === "function"
          ? Array.from(root.querySelectorAll(${JSON.stringify(OVERLAY_CLOSE_SELECTOR)}))
          : [];
      const closeBtn = closeEls.find(
        (btn) =>
          btn instanceof HTMLElement &&
          isNodeVisible(btn) &&
          !(typeof btn.matches === "function" && btn.matches(".vip-but, .vip-btn, .boss-btn-primary")),
      );
      if (closeBtn instanceof HTMLElement) {
        closeBtn.click();
        return true;
      }
    }
    return false;
  })()`;
}

export async function closeSearchPoolOverlay(
  page: Page,
  overlay: SearchPoolOverlayDiagnostic,
): Promise<boolean> {
  const script = buildClosePromoOverlayScript(overlay.classes);
  let closed = false;
  if (overlay.scope === 'top') {
    closed = Boolean(await page.evaluate(script));
    if (!closed) {
      for (const frame of getChildFrames(page)) {
        try {
          if (await frame.evaluate(script)) {
            closed = true;
            break;
          }
        } catch {}
      }
    }
  } else {
    for (const frame of getChildFrames(page)) {
      try {
        if (await frame.evaluate(script)) {
          closed = true;
          break;
        }
      } catch {}
    }
    if (!closed) {
      closed = Boolean(await page.evaluate(script));
    }
  }
  if (closed) {
    await sleepRandom(220, 480);
  }
  return closed;
}

/** 仅在关键字唯一匹配时选择职位。 */
export async function selectGreetCardDialogJob(page: Page, keyword: string): Promise<string> {
  const kw = keyword.trim();
  if (!kw) {
    return (await readGreetCardDialog(page)).activeJob;
  }
  // 注意：page.evaluate 传字符串时是「求值表达式」，额外参数会被忽略，
  // 所以关键字必须内联成字面量，不能靠 evaluate 的 args 传进去。
  const kwLiteral = JSON.stringify(kw);
  const picked = (await page.evaluate(`(() => {
    const kw = ${kwLiteral};
    ${GREET_DIALOG_DOM}
    const dlg = dialogRoot();
    assertNoOtherOverlay(dlg);
    if (!dlg) return null;
    const buttons = buttonsOf(dlg);
    assertKnownDialog(dlg, primaryOf(buttons));
    cancelOf(buttons);
    const jobKey = value => norm(value).replace(/\\s+/g, "").toLowerCase();
    const matches = Array.from(dlg.querySelectorAll(".select-list li"))
      .filter((el) => jobKey(el.querySelector("h3")?.textContent).includes(jobKey(kw)));
    if (matches.length !== 1) return null;
    const [li] = matches;
    if (!(li instanceof HTMLElement)) return null;
    li.scrollIntoView({ block: "center", inline: "nearest" });
    li.click();
    return (li.querySelector("h3")?.textContent ?? "").replace(/\\s+/g, " ").trim();
  })()`)) as string | null;
  if (picked === null) {
    await cancelGreetCardDialog(page);
    throw new Error('打招呼弹层职位未唯一匹配；未确认。');
  }
  await sleepRandom(260, 520);
  return picked;
}

export async function cancelGreetCardDialog(page: Page, timeoutMs = 5_000, expected?: GreetCardDialogState): Promise<boolean> {
  await page.evaluate(`(async () => {
    ${GREET_DIALOG_DOM}
    ${FLUSH_STALLED_VUE_LEAVE_HELPER}
    const original = dialogRoot();
    assertNoOtherOverlay(original);
    if (!original) throw new Error("取消前打招呼确认层已消失；无法核实取消，停止操作。");
    const buttons = buttonsOf(original);
    assertKnownDialog(original, primaryOf(buttons));
    const cancel = cancelOf(buttons);
    const observed = ${JSON.stringify(expected ?? null)};
    if (observed && (!observed.present || observed.title !== titleOf(original) ||
        observed.confirmLabel !== norm(primaryOf(buttons).textContent) || norm(observed.text) !== norm(original.innerText))) {
      throw new Error("取消前确认层状态已变化；停止操作。");
    }
    cancel.scrollIntoView({ block: "center", inline: "nearest" });
    const rect = cancel.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (!within(hit, cancel)) throw new Error("取消按钮被遮挡或不在可视区域；停止操作。");
    const shells = Array.from(document.querySelectorAll(${JSON.stringify(OVERLAY_ROOT_SELECTOR)}))
      .filter(el => within(original, el) && visible(el) && !isDetailPanel(el));
    const url = window.location.href;
    const deadline = Date.now() + ${JSON.stringify(timeoutMs)};
    let clear = false;
    const clickedAt = Date.now();
    cancel.click();
    for (;;) {
      const current = dialogRoot();
      if (window.location.href !== url) throw new Error("取消后页面已变化；无法验证关闭结果。");
      assertNoOtherOverlay(current, shells);
      if (current && current !== original) throw new Error("取消后可见确认层已更换；停止操作，未重复点击。");
      const elapsed = Date.now() - clickedAt;
      if (document.hidden || elapsed >= 200) {
        const forceAfterMs = elapsed >= 350;
        if (current) flushStalledVueLeave(current, forceAfterMs);
        for (const shell of shells) {
          if (shell.isConnected) flushStalledVueLeave(shell, forceAfterMs);
        }
      }
      const afterFlush = dialogRoot();
      if (afterFlush && afterFlush !== original) throw new Error("取消后可见确认层已更换；停止操作，未重复点击。");
      const shellVisible = shells.some(el => el.isConnected && el.matches(${JSON.stringify(OVERLAY_ROOT_SELECTOR)}) && visible(el));
      const gone = !afterFlush && !shellVisible;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("已点击一次取消，等待确认层消失超时；停止操作，未重复点击。");
      if (gone && clear) return;
      clear = gone;
      await new Promise(resolve => setTimeout(resolve, Math.min(100, remaining)));
    }
  })()`);
  if ((await snapshotVisibleSearchPoolOverlays(page)).length) {
    throw new Error('取消后仍有其他可见弹层；无法验证关闭结果。');
  }
  return true;
}

/**
 * 点确认按钮（`button.boss-btn-primary`，文案「搜索畅聊卡(N/M)」）真正发出招呼。
 * ⚠️ 不可逆：会消耗一张搜索畅聊卡。仅在调用方已明确要发起沟通时调用。
 */
export async function confirmGreetCardDialog(page: Page, expected?: GreetCardDialogState, searchSelection?: SearchPoolSelection): Promise<boolean> {
  const clicked = (await page.evaluate(`(async () => {
    const validateSelection = () => { ${searchSelection ? validatedSearchSelectionScript(searchSelection, '最终确认') : ''} };
    validateSelection();
    ${GREET_DIALOG_DOM}
    const expected = ${JSON.stringify(expected ?? null)};
    const validateDialog = () => {
      const currentDlg = dialogRoot();
      assertNoOtherOverlay(currentDlg);
      if (!currentDlg) return null;
      const buttons = buttonsOf(currentDlg);
      const btn = primaryOf(buttons);
      assertKnownDialog(currentDlg, btn);
      cancelOf(buttons);
      if (!enabled(btn)) return null;
      if (expected) {
        const activeJobs = Array.from(currentDlg.querySelectorAll(".select-list li"))
          .filter(el => (el.className || "").split(/\\s+/).includes("active"));
        if (activeJobs.length !== 1 || norm(btn.textContent) !== expected.confirmLabel
          || titleOf(currentDlg) !== expected.title
          || norm(currentDlg.querySelector(".select-list li.active h3")?.textContent) !== expected.activeJob
          || norm(currentDlg.innerText) !== norm(expected.text)) return null;
      }
      return { dlg: currentDlg, btn };
    };
    const initial = validateDialog();
    if (!initial) return false;
    const defaultRadiosOf = d => Array.from(d.querySelectorAll(".job-default-checked-wrap .cur-radio")).filter(visible);
    const defaultRadios = defaultRadiosOf(initial.dlg);
    if (defaultRadios.length > 1) throw new Error("确认层默认职位勾选控件重复；停止操作。");
    let targetBtn = initial.btn;
    let targetDlg = initial.dlg;
    if (defaultRadios.length === 1 && hasClass(defaultRadios[0], "selected")) {
      const radio = defaultRadios[0];
      radio.scrollIntoView({ block: "center", inline: "nearest" });
      radio.click();
      const uncheckDeadline = Date.now() + 800;
      for (;;) {
        const current = dialogRoot();
        if (!current || current !== initial.dlg) return false;
        const curRadios = defaultRadiosOf(current);
        if (curRadios.length !== 1) throw new Error("默认开聊职位勾选控件在取消期间消失或重复；停止操作，未确认。");
        if (!hasClass(curRadios[0], "selected")) break;
        const remaining = uncheckDeadline - Date.now();
        if (remaining <= 0) throw new Error("无法取消勾选默认开聊职位；停止操作，未确认。");
        await new Promise(resolve => setTimeout(resolve, Math.min(40, remaining)));
      }
      validateSelection();
      const rechecked = validateDialog();
      if (!rechecked || rechecked.dlg !== initial.dlg) return false;
      const finalRadios = defaultRadiosOf(rechecked.dlg);
      if (finalRadios.length !== 1 || hasClass(finalRadios[0], "selected")) {
        throw new Error("默认开聊职位勾选状态未确认取消；停止操作，未确认。");
      }
      targetBtn = rechecked.btn;
      targetDlg = rechecked.dlg;
    } else if (defaultRadiosOf(targetDlg).some(r => hasClass(r, "selected"))) {
      throw new Error("默认开聊职位仍处于勾选状态；停止操作，未确认。");
    }
    targetBtn.scrollIntoView({ block: "center", inline: "nearest" });
    const btnRect = targetBtn.getBoundingClientRect();
    const btnHit = document.elementFromPoint(btnRect.left + btnRect.width / 2, btnRect.top + btnRect.height / 2);
    if (!within(btnHit, targetBtn)) throw new Error("确认按钮被遮挡或不在可视区域；停止操作。");
    targetBtn.click();
    return true;
  })()`)) as boolean;
  if (clicked) {
    await sleepRandom(900, 1500);
    await flushStalledSearchPoolTransitions(page);
  }
  return clicked;
}

export function renderGreetCardDialog(state: GreetCardDialogState): string {
  if (!state.present) {
    return '未检测到「搜索畅聊卡」确认弹层。';
  }
  const lines = [
    `弹层：${state.title || '选择该牛人开聊职位'}`,
    `当前选中职位：${state.activeJob || '（未选中）'}`,
    `按钮：[${state.cancelLabel || '取消'}] [${state.confirmLabel || '确认'}]`,
  ];
  if (state.jobs.length > 0) {
    lines.push('可选职位：');
    state.jobs.forEach((j) => {
      lines.push(`  ${j.active ? '●' : '○'} ${j.index}. ${j.name}${j.detail ? `｜${j.detail}` : ''}`);
    });
  }
  return lines.join('\n');
}
