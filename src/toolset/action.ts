import { join } from 'node:path';
import type { Page } from 'puppeteer-core';
import {
  ONLINE_RESUME_IFRAME_WAIT_MAX_MS,
  selectAllModifierKey,
  sleepRandom,
  snapshotBossPageViewport,
  withWindowVisible,
} from '../browser/index.js';
import { isBossChatIndexUrl } from '../common/auth.js';
import {
  closeBossPaywallPopupIfPresent,
  createPaywallBlockedError,
  inspectBossPaywallPopupIfPresent,
  waitForCResumeIframeOrPaywall,
} from '../common/boss_paywall_popup.js';
import type { CommandExecutionResult } from '../common/errors.js';
import {
  captureCResumeIframeToFile,
  closeCResumePanel,
  safeResumeScreenshotFileBase,
  waitForVisibleCResumeIframeReady,
} from '../common/c_resume_capture.js';
import { ensureAppDataLayout, RESUME_SCREENSHOTS_DIR } from '../config.js';
import { isResumeOcrEnabled, ocrResumePngToTextFile } from '../ocr/index.js';
import { runGetCommunicationHistory } from './chat.js';

type IncomingCardBtn = 'agree' | 'refuse';

function ensureInCandidateChat(page: Page, actionLabel: string): Promise<void> {
  return (async () => {
    const currentUrl = page.url();
    if (!isBossChatIndexUrl(currentUrl)) {
      throw new Error('请先进入聊天列表页（/web/chat/index）并打开候选人聊天。');
    }
    const inCandidateChat = await page.$('.base-info-single-container');
    if (!inCandidateChat) {
      throw new Error(`请先打开候选人聊天详情页，再执行“${actionLabel}”操作。`);
    }
  })();
}

async function markCandidateNotFitWithoutReason(page: Page): Promise<string> {
  await ensureInCandidateChat(page, '不合适');

  const hovered = (await page.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
    function fireHover(el) {
      if (!(el instanceof HTMLElement)) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      ["mouseover", "mouseenter", "mousemove"].forEach((type) => {
        el.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, view: window }),
        );
      });
    }
    const roots = Array.from(document.querySelectorAll(".operate-exchange-right .operate-icon-item, .operate-icon-item"));
    const target = roots.find((el) => {
      const t = norm(el.querySelector(".operate-btn")?.textContent || el.textContent || "");
      return t.includes("不合适");
    });
    if (!target) return false;
    target.scrollIntoView({ block: "center", inline: "nearest" });
    fireHover(target);
    const btn = target.querySelector(".operate-btn");
    if (btn instanceof HTMLElement) fireHover(btn);
    return true;
  })()`)) as boolean;
  if (!hovered) {
    throw new Error('未找到“不合适”按钮，无法执行操作。');
  }

  await sleepRandom(200, 450);

  const clicked = (await page.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
    const roots = Array.from(document.querySelectorAll(".operate-exchange-right .operate-icon-item, .operate-icon-item"));
    const target = roots.find((el) => {
      const t = norm(el.querySelector(".operate-btn")?.textContent || el.textContent || "");
      return t.includes("不合适");
    });
    if (!target) return false;
    const btn = target.querySelector(".operate-btn");
    const host = btn instanceof HTMLElement ? btn : target;
    host.scrollIntoView({ block: "center", inline: "nearest" });
    host.click();
    return true;
  })()`)) as boolean;
  if (!clicked) {
    throw new Error('未找到“不合适”按钮，无法执行点击。');
  }

  await sleepRandom(320, 780);
  return '已点击「不合适」。';
}

async function runExchangeWechat(page: Page): Promise<string> {
  await ensureInCandidateChat(page, '换微信');

  const availability = (await page.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "");
    const items = Array.from(
      document.querySelectorAll(".operate-exchange-left .operate-icon-item, .operate-icon-item"),
    );
    const target = items.find((el) => norm(el.querySelector(".operate-btn")?.textContent).includes("换微信"));
    if (!target) return { found: false, available: false };
    const btn = target.querySelector(".operate-btn");
    const className = [target.className ?? "", btn?.className ?? ""].join(" ");
    const disabled = /disabled|forbid|ban/i.test(className) || btn?.getAttribute("disabled") !== null;
    return { found: true, available: !disabled };
  })()`)) as { found: boolean; available: boolean };
  if (!availability.found) {
    throw new Error('未找到“换微信”按钮，当前页面可能不支持该操作。');
  }
  if (!availability.available) {
    throw new Error('当前“换微信”按钮不可用，请先确认会话状态是否满足交换条件。');
  }

  await sleepRandom(220, 620);

  const clicked = (await page.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "");
    const items = Array.from(
      document.querySelectorAll(".operate-exchange-left .operate-icon-item, .operate-icon-item"),
    );
    const target = items.find((el) => norm(el.querySelector(".operate-btn")?.textContent).includes("换微信"));
    if (!target) return false;
    const btn = target.querySelector(".operate-btn");
    const host = btn instanceof HTMLElement ? btn : target;
    host.scrollIntoView({ block: "center", inline: "nearest" });
    host.click();
    return true;
  })()`)) as boolean;
  if (!clicked) {
    throw new Error('点击“换微信”失败，请确认当前会话是否仍处于可操作状态。');
  }

  await sleepRandom(280, 520);

  await page.waitForFunction(
    `(() => {
      function isVisible(el) {
        if (!(el instanceof HTMLElement)) return false;
        const st = window.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }
      const tips = Array.from(document.querySelectorAll(".exchange-tooltip"));
      for (const tip of tips) {
        if (!isVisible(tip)) continue;
        const raw = (tip.textContent ?? "").replace(/\\s+/g, "");
        if (!raw.includes("交换微信")) continue;
        const primary = tip.querySelector(".btn-box .boss-btn-primary");
        return primary instanceof HTMLElement;
      }
      return false;
    })()`,
    { timeout: 12_000 },
  );

  const confirmed = (await page.evaluate(`(() => {
    function isVisible(el) {
      if (!(el instanceof HTMLElement)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    function norm(v) {
      return (v ?? "").replace(/\\s+/g, "").trim();
    }
    const tips = Array.from(document.querySelectorAll(".exchange-tooltip"));
    for (const tip of tips) {
      if (!isVisible(tip)) continue;
      if (!norm(tip.textContent).includes("交换微信")) continue;
      const primary = tip.querySelector(".btn-box .boss-btn-primary.boss-btn, .btn-box .boss-btn-primary");
      if (!(primary instanceof HTMLElement)) continue;
      if (!norm(primary.textContent).includes("确定")) continue;
      primary.scrollIntoView({ block: "center", inline: "nearest" });
      primary.click();
      return true;
    }
    return false;
  })()`)) as boolean;
  if (!confirmed) {
    throw new Error('已弹出交换微信确认框，但未点到「确定」按钮。');
  }

  await sleepRandom(320, 780);
  return '已点击「换微信」并在弹窗中确认。';
}

export async function runRequestAttachmentResume(page: Page): Promise<string> {
  await ensureInCandidateChat(page, '求简历');

  const availability = (await page.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "");
    const items = Array.from(
      document.querySelectorAll(".operate-exchange-left .operate-icon-item, .operate-icon-item"),
    );
    const target = items.find((el) => norm(el.querySelector(".operate-btn")?.textContent).includes("求简历"));
    if (!target) return { found: false, available: false };
    const btn = target.querySelector(".operate-btn");
    const className = [target.className ?? "", btn?.className ?? ""].join(" ");
    const disabled = /disabled|forbid|ban/i.test(className) || btn?.getAttribute("disabled") !== null;
    return { found: true, available: !disabled };
  })()`)) as { found: boolean; available: boolean };
  if (!availability.found) {
    throw new Error('未找到「求简历」按钮，当前页面可能不支持该操作。');
  }
  if (!availability.available) {
    throw new Error(
      '当前「求简历」不可用。Boss 要求双方各至少发送一条消息后才可以向对方请求附件简历，请先与对方互发消息后再试。',
    );
  }

  await sleepRandom(220, 620);

  const clicked = (await page.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "");
    const items = Array.from(
      document.querySelectorAll(".operate-exchange-left .operate-icon-item, .operate-icon-item"),
    );
    const target = items.find((el) => norm(el.querySelector(".operate-btn")?.textContent).includes("求简历"));
    if (!target) return false;
    const btn = target.querySelector(".operate-btn");
    const host = btn instanceof HTMLElement ? btn : target;
    host.scrollIntoView({ block: "center", inline: "nearest" });
    host.click();
    return true;
  })()`)) as boolean;
  if (!clicked) {
    throw new Error('点击「求简历」失败，请确认当前会话是否仍处于可操作状态。');
  }

  await sleepRandom(280, 520);

  await page.waitForFunction(
    `(() => {
      function isVisible(el) {
        if (!(el instanceof HTMLElement)) return false;
        const st = window.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }
      const tips = Array.from(document.querySelectorAll(".exchange-tooltip"));
      for (const tip of tips) {
        if (!isVisible(tip)) continue;
        const raw = (tip.textContent ?? "").replace(/\\s+/g, "");
        if (!raw.includes("索取简历")) continue;
        const primary = tip.querySelector(".btn-box .boss-btn-primary");
        return primary instanceof HTMLElement;
      }
      return false;
    })()`,
    { timeout: 12_000 },
  );

  const confirmed = (await page.evaluate(`(() => {
    function isVisible(el) {
      if (!(el instanceof HTMLElement)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    function norm(v) {
      return (v ?? "").replace(/\\s+/g, "").trim();
    }
    const tips = Array.from(document.querySelectorAll(".exchange-tooltip"));
    for (const tip of tips) {
      if (!isVisible(tip)) continue;
      if (!norm(tip.textContent).includes("索取简历")) continue;
      const primary = tip.querySelector(".btn-box .boss-btn-primary.boss-btn, .btn-box .boss-btn-primary");
      if (!(primary instanceof HTMLElement)) continue;
      if (!norm(primary.textContent).includes("确定")) continue;
      primary.scrollIntoView({ block: "center", inline: "nearest" });
      primary.click();
      return true;
    }
    return false;
  })()`)) as boolean;
  if (!confirmed) {
    throw new Error('已弹出求简历确认框，但未点到「确定」按钮。');
  }

  await sleepRandom(320, 780);
  return '已点击「求简历」并在弹窗中确认（将发送默认话术「方便发一份你的简历过来吗？」）。';
}

async function updateCandidateRemark(page: Page, remarkText: string): Promise<string> {
  const nextRemark = remarkText.trim();
  if (!nextRemark) {
    throw new Error('备注内容不能为空。');
  }
  if (nextRemark.length > 120) {
    throw new Error(`备注内容过长（${nextRemark.length}/120），请缩短后重试。`);
  }

  await ensureInCandidateChat(page, '备注');

  const openedMoreMenu = (await page.evaluate(`(() => {
    function isVisible(el) {
      if (!(el instanceof HTMLElement)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    const popovers = Array.from(document.querySelectorAll(".rightbar-item .popover"))
      .filter((el) => !!el.querySelector(".popover-wrap.rightbar-more-tooltip"));
    if (popovers.length === 0) return false;
    const popover = popovers[popovers.length - 1];
    const host = popover.querySelector(".icon") || popover;
    host.scrollIntoView({ block: "center", inline: "nearest" });
    host.click();
    const wrap = popover.querySelector(".popover-wrap.rightbar-more-tooltip");
    return !!wrap && isVisible(wrap);
  })()`)) as boolean;
  if (!openedMoreMenu) {
    throw new Error('未找到右侧“更多”按钮（rightbar-more），无法打开备注菜单。');
  }

  await sleepRandom(120, 300);

  const clickedRemarkItem = (await page.evaluate(`(() => {
    function norm(v) {
      return (v ?? "").replace(/\\s+/g, "").trim();
    }
    function isVisible(el) {
      if (!(el instanceof HTMLElement)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    const wraps = Array.from(document.querySelectorAll(".popover-wrap.rightbar-more-tooltip"))
      .filter((el) => isVisible(el));
    if (wraps.length === 0) return false;
    const wrap = wraps[wraps.length - 1];
    const items = Array.from(wrap.querySelectorAll(".more-list .item"))
      .filter((el) => isVisible(el));
    const remark = items.find((el) => norm(el.textContent).includes("备注"));
    if (!remark) return false;
    remark.scrollIntoView({ block: "center", inline: "nearest" });
    remark.click();
    return true;
  })()`)) as boolean;
  if (!clickedRemarkItem) {
    throw new Error('未找到“备注”菜单项，无法打开备注弹窗。');
  }

  const textareaSel =
    '.boss-dialog__wrapper.dialog-default-v2 .dialog-geek-remark textarea.input, ' +
    '.boss-popup__wrapper.dialog-default-v2 .dialog-geek-remark textarea.input';
  const textarea = await page.waitForSelector(textareaSel, { timeout: 12_000 }).catch(() => null);
  if (!textarea) {
    throw new Error('已点击“备注”，但未出现备注输入弹窗。');
  }
  await sleepRandom(260, 520);

  await page.click(textareaSel);
  await sleepRandom(80, 180);
  const selectAllMod = selectAllModifierKey();
  await page.keyboard.down(selectAllMod);
  await page.keyboard.press('KeyA');
  await page.keyboard.up(selectAllMod);
  await sleepRandom(50, 140);
  await page.keyboard.press('Backspace');
  await sleepRandom(120, 260);
  await page.type(textareaSel, nextRemark, { delay: 24 });
  await sleepRandom(200, 360);

  const filledOk = (await page.evaluate(
    `(() => {
      const el = document.querySelector(${JSON.stringify(textareaSel)});
      if (!(el instanceof HTMLTextAreaElement)) return false;
      return (el.value ?? "").trim() === ${JSON.stringify(nextRemark)};
    })()`,
  )) as boolean;
  if (!filledOk) {
    throw new Error('备注输入未生效，请重试。');
  }

  const confirmed = (await page.evaluate(`(() => {
    function norm(v) {
      return (v ?? "").replace(/\\s+/g, "").trim();
    }
    function isVisible(el) {
      if (!(el instanceof HTMLElement)) return false;
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    const wrappers = Array.from(document.querySelectorAll(".dialog-default-v2"))
      .filter((el) => isVisible(el) && !!el.querySelector(".dialog-geek-remark"));
    if (wrappers.length === 0) return false;
    const wrapper = wrappers[wrappers.length - 1];
    const buttons = Array.from(wrapper.querySelectorAll(".boss-dialog__footer .boss-dialog__button, .boss-btn"))
      .filter((el) => isVisible(el));
    const confirmBtn = buttons.find((el) => norm(el.textContent).includes("确认"));
    if (!confirmBtn) return false;
    confirmBtn.scrollIntoView({ block: "center", inline: "nearest" });
    confirmBtn.click();
    return true;
  })()`)) as boolean;
  if (!confirmed) {
    throw new Error('已填写备注，但未找到“确认”按钮。');
  }

  await sleepRandom(220, 580);
  return `已更新备注: ${nextRemark}`;
}

async function runIncomingResumeCardAction(page: Page, which: IncomingCardBtn): Promise<string> {
  await ensureInCandidateChat(page, '附件简历处理');
  await sleepRandom(200, 550);

  const result = (await page.evaluate(`((w) => {
    function norm(v) {
      return (v ?? "").replace(/\\s+/g, " ").trim();
    }
    function isDisabledBtn(el) {
      const cls = el.className ?? "";
      if (/disabled|forbid|ban/i.test(cls)) return true;
      if (el.getAttribute("disabled") !== null) return true;
      const st = window.getComputedStyle(el);
      return st.pointerEvents === "none" || Number(st.opacity) < 0.35;
    }
    function matchesLabel(t, mode) {
      if (mode === "agree") {
        return t === "同意" || t.indexOf("同意") === 0;
      }
      return t === "拒绝" || t.indexOf("拒绝") === 0;
    }
    const items = Array.from(document.querySelectorAll(".chat-message-list .message-item"));
    for (let i = items.length - 1; i >= 0; i--) {
      const friend = items[i].querySelector(".item-friend");
      if (!friend) continue;
      const title = norm(friend.querySelector(".message-card-top-title")?.textContent);
      if (!title || title.indexOf("附件简历") === -1) continue;
      const buttons = friend.querySelectorAll(".message-card-buttons .card-btn");
      for (let j = 0; j < buttons.length; j++) {
        const btn = buttons[j];
        const t = norm(btn.textContent);
        if (!matchesLabel(t, w)) continue;
        if (isDisabledBtn(btn)) {
          return { kind: "already_handled", which: w };
        }
        (btn).scrollIntoView({ block: "center", inline: "nearest" });
        (btn).click();
        return { kind: "clicked", which: w };
      }
    }
    return { kind: "not_found", which: w };
  })(${JSON.stringify(which)})`)) as
    | { kind: 'clicked'; which: IncomingCardBtn }
    | { kind: 'already_handled'; which: IncomingCardBtn }
    | { kind: 'not_found'; which: IncomingCardBtn };

  if (result.kind === 'not_found') {
    throw new Error('未找到待处理的「对方发送附件简历」确认卡片（标题需含「附件简历」）。');
  }
  if (result.kind === 'already_handled') {
    return result.which === 'agree'
      ? '对方发来的附件简历请求已处理（同意按钮已禁用）。'
      : '对方发来的附件简历请求已处理（拒绝按钮已禁用）。';
  }
  await sleepRandom(350, 900);
  return result.which === 'agree'
    ? '已点击「同意」，接受对方发送的附件简历。'
    : '已点击「拒绝」，拒绝接收对方附件简历。';
}

async function getCandidateLabelForResumeShot(page: Page): Promise<string> {
  const name = (await page.evaluate(`(() => {
    const node = document.querySelector(".base-info-single-container .name-box");
    const text = node?.textContent ?? "";
    return text.replace(/\\s+/g, " ").trim();
  })()`)) as string;
  return name || 'candidate';
}

async function captureOnlineResumeScreenshot(
  page: Page,
  candidateLabel: string,
): Promise<{ path: string; detail?: string }> {
  // 最小化时 canvas 可能停止绘制，截图前需恢复渲染。
  return withWindowVisible(page, () => captureOnlineResumeScreenshotVisible(page, candidateLabel));
}

async function captureOnlineResumeScreenshotVisible(
  page: Page,
  candidateLabel: string,
): Promise<{ path: string; detail?: string }> {
  ensureAppDataLayout();

  const savedViewport = await snapshotBossPageViewport(page);

  const opened = await page.evaluate(`(() => {
    const button = document.querySelector('.resume-btn-online');
    if (!button || button.classList.contains('disabled')) return false;
    button.scrollIntoView({ block: 'center', inline: 'nearest' });
    button.click();
    return true;
  })()`);
  if (!opened) {
    throw new Error('未找到可用的在线简历入口（.resume-btn-online）。');
  }

  const outcome = await waitForCResumeIframeOrPaywall(page, ONLINE_RESUME_IFRAME_WAIT_MAX_MS);
  if (outcome !== 'iframe') {
    const paywall = await inspectBossPaywallPopupIfPresent(page);
    await closeBossPaywallPopupIfPresent(page);
    if (paywall) {
      throw createPaywallBlockedError(paywall, paywall.message);
    }
    throw new Error('点击后未出现在线简历 iframe（c-resume）。');
  }

  const ready = await waitForVisibleCResumeIframeReady(page);
  if (!ready) {
    await closeCResumePanel(page);
    throw new Error('在线简历 iframe 已出现，但内容未在预期时间内渲染完成。');
  }

  const fileName = `online-resume-${safeResumeScreenshotFileBase(candidateLabel)}-${Date.now()}.png`;
  const absPath = join(RESUME_SCREENSHOTS_DIR, fileName);

  const capture = await captureCResumeIframeToFile(page, savedViewport, absPath);
  if (!capture.ok) {
    await closeCResumePanel(page);
    throw new Error(capture.detail ?? '在线简历 iframe 截图失败。');
  }
  return { path: absPath, detail: capture.detail };
}

export type ChatPageAction =
  | 'resume'
  | 'not-fit'
  | 'remark'
  | 'agree-resume'
  | 'request-attachment-resume'
  | 'history'
  | 'exchange-wechat';

export type ChatActionData = {
  action: ChatPageAction;
  message: string;
  screenshotPath?: string;
  warning?: string;
  ocrEnabled?: boolean;
  ocrText?: string;
  remark?: string;
};

export async function runChatActionOnCurrentConversationResult(
  page: Page,
  options: { action: ChatPageAction; remark?: string },
): Promise<CommandExecutionResult<ChatActionData>> {
  const action = options.action;
  switch (action) {
    case 'not-fit': {
      const message = await markCandidateNotFitWithoutReason(page);
      return { text: message, data: { action, message } };
    }
    case 'remark': {
      const remark = options.remark ?? '';
      const message = await updateCandidateRemark(page, remark);
      return { text: message, data: { action, remark, message } };
    }
    case 'resume': {
      await ensureInCandidateChat(page, '在线简历');
      const candidateLabel = await getCandidateLabelForResumeShot(page);
      const capture = await captureOnlineResumeScreenshot(page, candidateLabel);
      const result = [
        `在线简历截图文件：${capture.path}`,
        capture.detail,
      ].filter(Boolean).join('\n');
      if (!isResumeOcrEnabled()) {
        return {
          text: result,
          data: {
            action,
            message: result,
            screenshotPath: capture.path,
            ...(capture.detail ? { warning: capture.detail } : {}),
            ocrEnabled: false,
          },
        };
      }
      try {
        const ocr = await ocrResumePngToTextFile(capture.path);
        const text = `${result}\n在线简历 OCR 正文：\n\n${ocr.text}`;
        return {
          text,
          data: {
            action,
            message: text,
            screenshotPath: capture.path,
            ...(capture.detail ? { warning: capture.detail } : {}),
            ocrEnabled: true,
            ocrText: ocr.text,
          },
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`${result}\n在线简历截图成功，但 OCR 失败：${msg}`, { cause: e });
      }
    }
    case 'agree-resume': {
      const message = await runIncomingResumeCardAction(page, 'agree');
      return { text: message, data: { action, message } };
    }
    case 'request-attachment-resume': {
      const message = await runRequestAttachmentResume(page);
      return { text: message, data: { action, message } };
    }
    case 'exchange-wechat': {
      const message = await runExchangeWechat(page);
      return { text: message, data: { action, message } };
    }
    case 'history': {
      const message = await runGetCommunicationHistory(page);
      return { text: message, data: { action, message } };
    }
    default: {
      const _x: never = action;
      throw new Error(`未知的 chat action: ${String(_x)}`);
    }
  }
}

export async function runChatActionOnCurrentConversation(
  page: Page,
  options: { action: ChatPageAction; remark?: string },
): Promise<string> {
  return (await runChatActionOnCurrentConversationResult(page, options)).text;
}
