import type { Browser, Page } from 'puppeteer-core';
import {
  detachBrowserSession,
  disconnectBrowserSession,
  ensureAndGetBrowser,
  ensureBrowserSession,
  getBrowserRef,
  getPageRef,
  setSessionPage,
  closeRemoteBrowser,
  probeRemoteHeadless,
} from '../browser/index.js';
import {
  isBossZhipinSiteUrl,
  isWebUserLoginUrl,
  probeLoggedInFromPage,
} from '../common/auth.js';

const BOSS_LOGIN_URL = 'https://www.zhipin.com/web/user/?ka=header-login';
const DEFAULT_LOGIN_WAIT_TIMEOUT_SEC = 120;
const LOGIN_POLL_INTERVAL_MS = 2_000;

export interface LoginOptions {
  wait?: boolean;
  timeout?: number;
  force?: boolean;
}

export interface LoginResult {
  success: boolean;
  reused: boolean;
  loggedIn: boolean;
  waited: boolean;
  url: string;
  message: string;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pickExistingPage(browser: Browser): Promise<Page | null> {
  const pages = (await browser.pages()).filter((p) => !p.isClosed());
  if (pages.length === 0) return null;

  const urls = pages.map(page => page.url());

  const zhipin = pages.find((p, i) => {
    const u = urls[i] ?? '';
    return u.length > 0 && u !== 'about:blank' && u.includes('zhipin.com');
  });
  if (zhipin) return zhipin;

  const nonBlank = pages.find((p, i) => {
    const u = urls[i] ?? '';
    return u.length > 0 && u !== 'about:blank';
  });
  return nonBlank ?? null;
}

async function probeExistingSession(page: Page): Promise<{ loggedIn: boolean; url: string }> {
  if (typeof page.url !== 'function' || typeof page.evaluate !== 'function') {
    return { loggedIn: false, url: '' };
  }
  const currentUrl = page.url();
  if (!isBossZhipinSiteUrl(currentUrl) || isWebUserLoginUrl(currentUrl)) {
    return { loggedIn: false, url: currentUrl };
  }
  return probeLoggedInFromPage(page);
}

async function pollForLoginCompletion(
  page: Page,
  timeoutSec: number,
): Promise<{ loggedIn: boolean; url: string }> {
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    if (page.isClosed()) {
      return { loggedIn: false, url: '' };
    }
    if (typeof page.url === 'function' && typeof page.evaluate === 'function') {
      const currentUrl = page.url();
      if (isBossZhipinSiteUrl(currentUrl) && !isWebUserLoginUrl(currentUrl)) {
        const probed = await probeLoggedInFromPage(page);
        if (probed.loggedIn) {
          return probed;
        }
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    await sleepMs(Math.min(LOGIN_POLL_INTERVAL_MS, remaining));
  }
  const finalUrl = typeof page.url === 'function' ? page.url() : BOSS_LOGIN_URL;
  return { loggedIn: false, url: finalUrl };
}

export async function runLoginDetailed(options: LoginOptions = {}): Promise<LoginResult> {
  const wait = options.wait === true;
  const force = options.force === true;
  const timeoutSec =
    typeof options.timeout === 'number' && Number.isFinite(options.timeout) && options.timeout > 0
      ? options.timeout
      : DEFAULT_LOGIN_WAIT_TIMEOUT_SEC;

  process.env.BOSS_BROWSER_HEADLESS = 'false';
  if ((await probeRemoteHeadless()) === true) {
    if (getBrowserRef()) await disconnectBrowserSession();
    else if (!await closeRemoteBrowser()) throw new Error('无法关闭无头浏览器，已停止登录。');
  }

  let browser: Browser | null = null;
  try {
    browser = (await ensureAndGetBrowser()) ?? (getBrowserRef() ?? null);
    if (!browser) {
      await ensureBrowserSession();
      browser = getBrowserRef() ?? null;
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`连接浏览器失败：${msg}`);
  }
  if (!browser) {
    throw new Error('无法获取浏览器实例，登录失败。');
  }

  let page: Page | null = getPageRef() ?? null;
  if (!page || page.isClosed()) {
    page = (await pickExistingPage(browser)) ?? (await browser.newPage());
  }
  setSessionPage(page);

  if (!force) {
    const existing = await probeExistingSession(page);
    if (existing.loggedIn) {
      await detachBrowserSession();
      return {
        success: true,
        reused: true,
        loggedIn: true,
        waited: false,
        url: existing.url,
        message: '登录态仍然有效，无需重新登录（复用现有会话）。如需强制重新登录，请加 --force。',
      };
    }
  }

  await page.bringToFront();
  await page.goto(BOSS_LOGIN_URL, { waitUntil: 'load', timeout: 60_000 });

  if (wait) {
    console.error(`已在浏览器中打开 Boss 登录页：${BOSS_LOGIN_URL}`);
    console.error(`正在等待人工完成登录（最多 ${timeoutSec}s）...`);
    const result = await pollForLoginCompletion(page, timeoutSec);
    await detachBrowserSession();
    if (result.loggedIn) {
      return {
        success: true,
        reused: false,
        loggedIn: true,
        waited: true,
        url: result.url,
        message: '登录成功（已通过页面登录态验证）。',
      };
    }
    return {
      success: false,
      reused: false,
      loggedIn: false,
      waited: true,
      url: result.url,
      message: `等待登录超时（${timeoutSec}s），请在浏览器中完成登录后重试。`,
    };
  }

  await detachBrowserSession();

  const message = [
    `已在浏览器中打开 Boss 登录页：${BOSS_LOGIN_URL}`,
    '本命令已同步结束并立即返回，CLI 不会等待 / 轮询 / 校验登录结果。',
    'Agent调用方：把控制权交还给人类，不要在这一步自行 sleep / poll / retry',
  ].join('\n');

  return {
    success: true,
    reused: false,
    loggedIn: false,
    waited: false,
    url: BOSS_LOGIN_URL,
    message,
  };
}

export async function runLogin(options: LoginOptions = {}): Promise<string> {
  const result = await runLoginDetailed(options);
  return result.message;
}

