import type { Page } from 'puppeteer-core';
import { PROBE_LOGIN_POLL_MS } from '../browser/human_delay.js';
import { sleepRandom } from '../browser/timing.js';

export const BOSS_ZHIPIN_HOME = 'https://www.zhipin.com/';

export const BOSS_DEFAULT_LANDING_URL =
  'https://www.zhipin.com/hangzhou/?seoRefer=index';

export const BOSS_CHAT_INDEX_URL = 'https://www.zhipin.com/web/chat/index';

export function createWaitManualLoginRequiredText(action: string): string {
  return `浏览器尚未初始化，无法${action}。请先运行 boss login 并在浏览器中完成登录。`;
}

export type BossZhipinUrlOptions = {
  allowSubdomains?: boolean;
};

export function parseTrustedBossZhipinUrl(
  url: string,
  options: BossZhipinUrlOptions = {},
): URL | null {
  if (!url || url === 'about:blank') {
    return null;
  }
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port !== '') {
    return null;
  }
  if (options.allowSubdomains) {
    const validHost =
      u.hostname === 'zhipin.com' ||
      (u.hostname.endsWith('.zhipin.com') &&
        !u.hostname.startsWith('.') &&
        !u.hostname.includes('..'));
    return validHost ? u : null;
  }
  return u.hostname === 'www.zhipin.com' ? u : null;
}

export function isTrustedBossZhipinUrl(
  url: string,
  options: BossZhipinUrlOptions = {},
): boolean {
  return parseTrustedBossZhipinUrl(url, options) !== null;
}

export function isBossZhipinSiteUrl(url: string): boolean {
  return isTrustedBossZhipinUrl(url, { allowSubdomains: true });
}

export function isBossChatIndexUrl(url: string): boolean {
  const u = parseTrustedBossZhipinUrl(url);
  if (!u) {
    return false;
  }
  const p = u.pathname.replace(/\/+$/, '') || '/';
  return p === '/web/chat/index';
}

export function isBossChatShellUrl(url: string): boolean {
  const u = parseTrustedBossZhipinUrl(url);
  if (!u) {
    return false;
  }
  const p = u.pathname.replace(/\/+$/, '') || '/';
  return p === '/web/chat' || p.startsWith('/web/chat/');
}

export function isWebUserLoginUrl(url: string): boolean {
  const u = parseTrustedBossZhipinUrl(url);
  if (!u) {
    return false;
  }
  return u.pathname.includes('/web/user/');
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
