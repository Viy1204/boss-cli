import type { Page } from 'puppeteer-core';
import { PROBE_LOGIN_POLL_MS } from '../browser/human_delay.js';
import { sleepRandom } from '../browser/timing.js';

export class AuthExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export class RiskControlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RiskControlError';
  }
}

export const BOSS_ZHIPIN_HOME = 'https://www.zhipin.com/';

export const BOSS_DEFAULT_LANDING_URL =
  'https://www.zhipin.com/hangzhou/?seoRefer=index';

export const BOSS_CHAT_INDEX_URL = 'https://www.zhipin.com/web/chat/index';

export function createWaitManualLoginRequiredText(action: string): string {
  return `浏览器尚未初始化，无法${action}。请先运行 boss login 并在浏览器中完成登录。`;
}

export function isBossZhipinSiteUrl(url: string): boolean {
  if (!url || url === 'about:blank') {
    return false;
  }
  try {
    const u = new URL(url);
    return u.hostname.includes('zhipin.com');
  } catch {
    return false;
  }
}

export function isBossChatIndexUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!u.hostname.includes('zhipin.com')) {
      return false;
    }
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return p === '/web/chat/index';
  } catch {
    return false;
  }
}

export function isBossChatShellUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!u.hostname.includes('zhipin.com')) {
      return false;
    }
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return p === '/web/chat' || p.startsWith('/web/chat/');
  } catch {
    return false;
  }
}

export function isWebUserLoginUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!u.hostname.includes('zhipin.com')) {
      return false;
    }
    return u.pathname.includes('/web/user/');
  } catch {
    return false;
  }
}

export type ProbeLoggedInSignals = {
  hasNickname: boolean;
  navLoginCta: boolean;
  hasLogoutHint: boolean;
};

const PROBE_LOGGED_IN_SIGNALS_SCRIPT = `(() => {
  function isNick(t) {
    const s = t.replace(/\\s+/g, " ").trim();
    if (s.length < 2 || s.length > 64) return false;
    return !/^(我要登录|登录|注册|登录\\/注册)$/u.test(s);
  }
  var hasNickname = false;
  var nickSelectors = [
    ".user-name",
    "span.user-name",
    "[class*='user-name']",
    ".label-name",
    ".nav-user .name",
    ".nav-user-name",
    "a.nav-user",
    ".header-nav [class*='name']",
  ];
  var si, i, els, el, t;
  for (si = 0; si < nickSelectors.length; si++) {
    els = document.querySelectorAll(nickSelectors[si]);
    for (i = 0; i < els.length; i++) {
      el = els[i];
      t = (el.textContent || "").trim();
      if (isNick(t)) {
        hasNickname = true;
        break;
      }
    }
    if (hasNickname) break;
  }
  var navRoots = [];
  var navSels = ["header", ".nav-header", ".nav-wrap", ".top-header", "#header", ".header", ".navbar"];
  var j, ne;
  for (j = 0; j < navSels.length; j++) {
    ne = document.querySelector(navSels[j]);
    if (ne instanceof HTMLElement) navRoots.push(ne);
  }
  var navLoginCta = false;
  for (i = 0; i < navRoots.length; i++) {
    if (/\\b我要登录\\b/u.test(navRoots[i].innerText || "")) {
      navLoginCta = true;
      break;
    }
  }
  var bodyText = document.body instanceof HTMLElement ? document.body.innerText || "" : "";
  var hasLogoutHint =
    /\\b退出登录\\b/u.test(bodyText) ||
    !!document.querySelector("a[href*='logout'], a[href*='signout'], [data-url*='logout']");
  return { hasNickname: hasNickname, navLoginCta: navLoginCta, hasLogoutHint: hasLogoutHint };
})()`;

async function probeLoggedInSignals(page: Page): Promise<ProbeLoggedInSignals> {
  return (await page.evaluate(PROBE_LOGGED_IN_SIGNALS_SCRIPT)) as ProbeLoggedInSignals;
}

export async function probeLoggedInFromPage(
  page: Page,
): Promise<{ loggedIn: boolean; url: string }> {
  const url = page.url();
  if (!url || url === 'about:blank') {
    return { loggedIn: false, url: url || '' };
  }
  if (isWebUserLoginUrl(url)) {
    return { loggedIn: false, url };
  }

  const maxAttempts = 25;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const s = await probeLoggedInSignals(page);
    if (s.hasNickname || s.hasLogoutHint) {
      return { loggedIn: true, url };
    }
    if (s.navLoginCta) {
      return { loggedIn: false, url };
    }
    if (attempt < maxAttempts - 1) {
      await sleepRandom(PROBE_LOGIN_POLL_MS.min, PROBE_LOGIN_POLL_MS.max);
    }
  }

  return { loggedIn: false, url };
}

export async function probeBossChatIndexLoggedIn(page: Page): Promise<boolean> {
  const url = page.url();
  if (!isBossChatIndexUrl(url)) {
    return false;
  }
  const { loggedIn } = await probeLoggedInFromPage(page);
  return loggedIn;
}
