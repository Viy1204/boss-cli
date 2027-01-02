import { clearSpawnedChromeProcessRef, connectBrowser, endBrowserConnection, unresolvedBrowserState, resolveUserDataDir, } from './cdp_browser.js';
import { installBossBrowserPageGuards } from '../common/boss_page_guards.js';
let browserRef = null;
let pageRef = null;
let connectPromise = null;
let sessionDir;
export function assertBrowserSessionConfig(lockedDir) {
    const unresolved = unresolvedBrowserState();
    if (unresolved)
        throw new Error(unresolved + '请停止操作并人工核对浏览器锁。');
    const dir = resolveUserDataDir();
    if ((lockedDir && lockedDir !== dir) || ((browserRef?.connected || connectPromise) && sessionDir !== dir)) {
        throw new Error('浏览器数据目录已改变，请先结束原会话。');
    }
    return dir;
}
function attachDisconnectedHandler(b) {
    b.once('disconnected', () => {
        if (browserRef === b) {
            browserRef = null;
            pageRef = null;
            console.error('[boss-cli] 与浏览器断开连接（窗口关闭或进程退出）；下次使用工具时会自动重连。');
        }
    });
}
async function pickOrCreatePage(b) {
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
    return pages[0];
}
async function closeRedundantBlankPages(b, keep) {
    const pages = (await b.pages()).filter((p) => !p.isClosed());
    if (pages.length <= 1)
        return;
    const urls = pages.map(page => page.url());
    const blankPages = pages.filter((_, i) => {
        const u = urls[i] ?? '';
        return u === '' || u === 'about:blank';
    });
    if (blankPages.length === 0)
        return;
    const hasNonBlank = pages.some((_, i) => {
        const u = urls[i] ?? '';
        return u !== '' && u !== 'about:blank';
    });
    for (const p of blankPages) {
        if (p === keep)
            continue;
        if (!hasNonBlank && p === blankPages[0])
            continue;
        try {
            await p.close({ runBeforeUnload: false });
        }
        catch (error) {
            if (!p.isClosed())
                throw error;
        }
    }
}
function isSessionHealthy() {
    return !!(browserRef?.connected && pageRef && !pageRef.isClosed());
}
async function establishSession(userDataDir) {
    const prev = browserRef;
    if (prev) {
        prev.removeAllListeners('disconnected');
        browserRef = null;
        pageRef = null;
    }
    sessionDir = userDataDir;
    const b = await connectBrowser({ userDataDir });
    browserRef = b;
    attachDisconnectedHandler(b);
    assertBrowserSessionConfig(userDataDir);
    pageRef = await pickOrCreatePage(b);
    await installBossBrowserPageGuards(b, pageRef);
    await closeRedundantBlankPages(b, pageRef);
}
export async function ensureAndGetBrowser(lockedDir) {
    await ensureBrowserSession(lockedDir);
    return getBrowserRef();
}
export async function ensureBrowserSession(lockedDir) {
    const dir = assertBrowserSessionConfig(lockedDir);
    if (browserRef?.connected) {
        if (!pageRef || pageRef.isClosed() || pageRef.url() === 'about:blank' || !pageRef.url()) {
            pageRef = await pickOrCreatePage(browserRef);
        }
        await installBossBrowserPageGuards(browserRef, pageRef);
        await closeRedundantBlankPages(browserRef, pageRef);
        return;
    }
    if (connectPromise) {
        await connectPromise;
        return;
    }
    connectPromise = (async () => {
        if (isSessionHealthy())
            return;
        await establishSession(dir);
    })();
    try {
        await connectPromise;
    }
    finally {
        connectPromise = null;
    }
}
export function getBrowserRef() {
    if (!browserRef?.connected)
        return null;
    assertBrowserSessionConfig();
    return browserRef;
}
export function getPageRef() {
    if (!getBrowserRef() || !pageRef || pageRef.isClosed())
        return null;
    return pageRef;
}
export function setSessionPage(page) {
    if (!getBrowserRef() || page.browser() !== browserRef)
        return;
    if (page.isClosed())
        return;
    pageRef = page;
}
async function endSession(close) {
    const browser = browserRef;
    if (!browser)
        return;
    browserRef = null;
    pageRef = null;
    clearSpawnedChromeProcessRef();
    browser.removeAllListeners('disconnected');
    if (close) {
        await endBrowserConnection(browser, true);
        return;
    }
    const proc = browser.process();
    try {
        await endBrowserConnection(browser, false);
    }
    finally {
        proc?.unref();
    }
}
export function disconnectBrowserSession() {
    return endSession(true);
}
export function detachBrowserSession() {
    return endSession(false);
}
//# sourceMappingURL=browser_session.js.map