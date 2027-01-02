import type { Page } from 'puppeteer-core';
import { GREET_PAYWALL_WAIT_MAX_MS, ONLINE_RESUME_IFRAME_WAIT_MAX_MS } from '../browser/human_delay.js';
import { sleepRandom } from '../browser/timing.js';
import { frameHasVisibleCResumeIframe } from './c_resume_capture.js';
import { PaywallBlockedError } from './errors.js';

export type BossPaywallPopupInfo = {
  title: string | null;
  message: string;
};

export const OVERLAY_ROOT_SELECTOR =
  '.boss-popup__wrapper, .boss-dialog__wrapper, .ui-dialog, .vip-filter-guide-dialog, .dialog-wrap.active, .dialog-container, [role="dialog"]';

export const VIP_PAYWALL_UI_SELECTOR =
  '.block-vip2, .vip2-layout, .payment-layout-v2, .rights-table-vip, .qrcode-v1, .pay-wrap-qrcode-v1, .panel-deadline, .vip-filter-guide-dialog, .vip-filter-banner, .vip-chat-banner, .vip-but, .vip-btn';

export const VIP_PAYWALL_TEXT_PATTERN_SOURCE =
  'VIP账号|开通VIP|立享该特权|解锁该权益|过滤不符牛人|商品需付|直豆|扫码支付|请使用.*支付宝|请使用.*微信|增值服务协议|VIP\\s*\\d+项|限时特惠|直豆抵扣';

export const OVERLAY_CLOSE_SELECTOR =
  '.boss-popup__close, .boss-dialog__close, .drawer-close, .dialog-header .close, .close-btn, .icon-close, .iboss-close, .ui-dialog-close, button.close';

export const OVERLAY_EXCLUDED_SELECTOR =
  '.common-job-list-dialog, .job-list-dialog-main-ui, .resume-right-side, .resume-simple-box, .resume-item-detail';

export const OVERLAY_TITLE_SELECTORS = [
  'h3.title',
  'h4.title',
  '.card-header .title',
  'h3',
  'h4',
  '.dialog-title',
  '.title',
] as const;

function buildFindPaywallRootScript(): string {
  return `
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
    const isExcluded = (root) => {
      const sel = ${JSON.stringify(OVERLAY_EXCLUDED_SELECTOR)};
      if (typeof root.matches === "function" && root.matches(sel)) return true;
      if (typeof root.querySelector === "function" && root.querySelector(sel)) return true;
      for (let p = root.parentElement; p; p = p.parentElement) {
        if (typeof p.matches === "function" && p.matches(sel)) return true;
      }
      return false;
    };
    const findPaywallRoot = () => {
      const roots = Array.from(document.querySelectorAll(${JSON.stringify(OVERLAY_ROOT_SELECTOR)}));
      const vipUiSel = ${JSON.stringify(VIP_PAYWALL_UI_SELECTOR)};
      const payTextRe = new RegExp(${JSON.stringify(VIP_PAYWALL_TEXT_PATTERN_SOURCE)});
      for (const root of roots) {
        if (!(root instanceof HTMLElement)) continue;
        if (!isNodeVisible(root)) continue;
        const rect = root.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) continue;
        if (isExcluded(root)) continue;
        const hasVipUi =
          (typeof root.matches === "function" && root.matches(vipUiSel)) ||
          (typeof root.querySelector === "function" && Boolean(root.querySelector(vipUiSel)));
        const text = (root.innerText || root.textContent || "").replace(/\\s+/g, " ");
        const hasPayText = payTextRe.test(text);
        if (!hasVipUi && !hasPayText) continue;
        return root;
      }
      return null;
    };
  `;
}

const HAS_PAYWALL_SCRIPT = `(() => {
  ${buildFindPaywallRootScript()}
  return Boolean(findPaywallRoot());
})()`;

export async function waitForCResumeIframeOrPaywall(
  page: Page,
  timeoutMs: number = ONLINE_RESUME_IFRAME_WAIT_MAX_MS,
): Promise<'iframe' | 'paywall' | 'neither'> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const paywall = (await page.evaluate(HAS_PAYWALL_SCRIPT)) as boolean;
    if (paywall) {
      return 'paywall';
    }

    const frames = page.frames();
    for (const frame of frames) {
      if (await frameHasVisibleCResumeIframe(frame)) {
        return 'iframe';
      }
    }

    await sleepRandom(160, 240);
  }
  return 'neither';
}

export async function detectBossPaywallPopup(page: Page): Promise<boolean> {
  return (await page.evaluate(HAS_PAYWALL_SCRIPT)) as boolean;
}

export async function waitForBossPaywallPopup(
  page: Page,
  timeoutMs: number = GREET_PAYWALL_WAIT_MAX_MS,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await detectBossPaywallPopup(page)) {
      return true;
    }
    await sleepRandom(160, 240);
  }
  return false;
}

export async function closeBossPaywallPopupIfPresent(page: Page): Promise<boolean> {
  const closed = (await page.evaluate(`(() => {
    ${buildFindPaywallRootScript()}
    const root = findPaywallRoot();
    if (!root) return false;
    const closeCandidates =
      typeof root.querySelectorAll === "function"
        ? Array.from(root.querySelectorAll(${JSON.stringify(OVERLAY_CLOSE_SELECTOR)}))
        : [];
    const closeBtn = closeCandidates.find(
      (btn) =>
        btn instanceof HTMLElement &&
        isNodeVisible(btn) &&
        !(typeof btn.matches === "function" && btn.matches(".vip-but, .vip-btn, .boss-btn-primary")),
    );
    if (closeBtn instanceof HTMLElement) {
      closeBtn.click();
      return true;
    }
    return false;
  })()`)) as boolean;
  if (closed) {
    await sleepRandom(220, 480);
  }
  return closed;
}

export async function inspectBossPaywallPopupIfPresent(
  page: Page,
  purpose: 'resume' | 'greet' = 'resume',
): Promise<BossPaywallPopupInfo | null> {
  const result = (await page.evaluate(`(() => {
    ${buildFindPaywallRootScript()}
    const root = findPaywallRoot();
    if (!root) return null;
    let title = "";
    for (const sel of ${JSON.stringify(OVERLAY_TITLE_SELECTORS)}) {
      const h = typeof root.querySelector === "function" ? root.querySelector(sel) : null;
      const t = (h?.textContent || "").replace(/\\s+/g, " ").trim();
      if (t) {
        title = t;
        break;
      }
    }
    if (title) {
      return {
        title,
        message:
          "页面出现付费弹层（" +
          title +
          "），可能需开通 VIP 或购买权益后才能查看在线简历。",
      };
    }
    return {
      title: null,
      message: "页面出现 VIP/付费购买弹层，可能需开通权益后才能查看在线简历。",
    };
  })()`)) as BossPaywallPopupInfo | null;
  if (!result) {
    return null;
  }
  if (purpose === 'resume') {
    return result;
  }
  return {
    title: result.title,
    message: result.message.replace(/后才能查看在线简历/g, '后才能完成打招呼'),
  };
}

export async function describeBossPaywallPopupIfPresent(
  page: Page,
  purpose: 'resume' | 'greet' = 'resume',
): Promise<string | null> {
  const info = await inspectBossPaywallPopupIfPresent(page, purpose);
  return info ? info.message : null;
}

export function createPaywallBlockedError(
  info: BossPaywallPopupInfo | null,
  fallbackMessage: string,
): PaywallBlockedError {
  if (info) {
    return new PaywallBlockedError(info.message, info.title ?? undefined);
  }
  return new PaywallBlockedError(fallbackMessage);
}
