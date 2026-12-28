import type { Browser, Page } from 'puppeteer-core';
import { clearSpawnedChromeProcessRef, connectBrowser } from './cdp_browser.js';
import { installBossBrowserPageGuards, installBossPageGuards } from '../common/boss_page_guards.js';
let browserRef: Browser | null = null;
let pageRef: Page | null = null;
let connectPromise: Promise<void> | null = null;

function attachDisconnectedHandler(b: Browser): void {
  b.once('disconnected', () => {
    if (browserRef === b) {
      browserRef = null;
      pageRef = null;
      console.error(
        '[boss-cli] 与浏览器断开连接（窗口关闭或进程退出）；下次使用工具时会自动重连。',
      );
    }
  });
}

async function pickOrCreatePage(b: Browser): Promise<Page> {
  const pages = (await b.pages()).filter((p) => !p.isClosed());
  if (pages.length === 0) {
    return b.newPage();
  }

  const urls = pages.map(page => page.url());

  const zhipin = pages.find((p, i) => {
    const u = urls[i] ?? '';
    return u.length > 0 && u !== 'about:blank' && u.includes('zhipin.com');
  });
  if (zhipin) {
    return zhipin;
  }

  const nonBlank = pages.find((p, i) => {
    const u = urls[i] ?? '';
    return u.length > 0 && u !== 'about:blank';
  });
  if (nonBlank) {
    return nonBlank;
  }

  return pages[0]!;
}

async function closeRedundantBlankPages(b: Browser, keep: Page | null): Promise<void> {
  const pages = (await b.pages()).filter((p) => !p.isClosed());
  if (pages.length <= 1) return;

  const urls = pages.map(page => page.url());

  const blankPages = pages.filter((_, i) => {
    const u = urls[i] ?? '';
    return u === '' || u === 'about:blank';
  });
  if (blankPages.length === 0) return;

  const hasNonBlank = pages.some((_, i) => {
    const u = urls[i] ?? '';
    return u !== '' && u !== 'about:blank';
  });

  for (const p of blankPages) {
    if (p === keep) continue;
    if (!hasNonBlank && p === blankPages[0]) continue;
    try {
      await p.close({ runBeforeUnload: false });
    } catch (error) {
      if (!p.isClosed()) throw error;
    }
  }
}

function isSessionHealthy(): boolean {
  return !!(browserRef?.connected && pageRef && !pageRef.isClosed());
}

async function establishSession(): Promise<void> {
  const prev = browserRef;
  if (prev) {
    prev.removeAllListeners('disconnected');
    browserRef = null;
    pageRef = null;
  }

  const b = await connectBrowser();
  browserRef = b;
  attachDisconnectedHandler(b);
  await installBossBrowserPageGuards(b);
  pageRef = await pickOrCreatePage(b);
  await installBossPageGuards(pageRef);
  await closeRedundantBlankPages(b, pageRef);
}

export async function ensureAndGetBrowser(): Promise<Browser | null> {
  await ensureBrowserSession();
  return getBrowserRef();
}

export async function ensureBrowserSession(): Promise<void> {
  if (browserRef?.connected) {
    await installBossBrowserPageGuards(browserRef);
    if (pageRef && !pageRef.isClosed()) {
      if (pageRef.url() === 'about:blank' || !pageRef.url()) pageRef = await pickOrCreatePage(browserRef);
      await closeRedundantBlankPages(browserRef, pageRef);
      await installBossPageGuards(pageRef);
      return;
    }
    pageRef = await pickOrCreatePage(browserRef);
    await installBossPageGuards(pageRef);
    await closeRedundantBlankPages(browserRef, pageRef);
    return;
  }

  if (connectPromise) {
    await connectPromise;
    return;
  }

  connectPromise = (async () => {
    if (isSessionHealthy()) return;
    await establishSession();
  })();

  try {
    await connectPromise;
  } finally {
    connectPromise = null;
  }
}

export function getBrowserRef(): Browser | null {
  return browserRef?.connected ? browserRef : null;
}

export function getPageRef(): Page | null {
  if (!pageRef || pageRef.isClosed()) return null;
  if (!browserRef?.connected) return null;
  return pageRef;
}

export function setSessionPage(page: Page): void {
  if (!browserRef?.connected) return;
  if (page.browser() !== browserRef) return;
  if (page.isClosed()) return;
  pageRef = page;
}

async function endSession(close: boolean): Promise<void> {
  const browser = browserRef;
  if (!browser) return;
  browserRef = null;
  pageRef = null;
  clearSpawnedChromeProcessRef();
  browser.removeAllListeners('disconnected');
  if (close) {
    await browser.close();
    return;
  }
  const proc = browser.process();
  try {
    await browser.disconnect();
  } finally {
    proc?.unref();
  }
}

export function disconnectBrowserSession(): Promise<void> {
  return endSession(true);
}

export function detachBrowserSession(): Promise<void> {
  return endSession(false);
}
