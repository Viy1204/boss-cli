import { detachBrowserSession, disconnectBrowserSession, ensureAndGetBrowser, ensureBrowserSession, getBrowserRef, getPageRef, setSessionPage, closeRemoteBrowser, probeRemoteHeadless, } from '../browser/index.js';
import { BOSS_CHAT_INDEX_URL, isBossZhipinSiteUrl, probeLoggedInFromPage, } from '../common/auth.js';
const BOSS_LOGIN_URL = 'https://www.zhipin.com/web/user/?ka=header-login';
const DEFAULT_LOGIN_WAIT_TIMEOUT_SEC = 120;
const LOGIN_WAIT_POLL_INTERVAL_MS = 1000;
function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function pickExistingPage(browser) {
    const pages = (await browser.pages()).filter((p) => !p.isClosed());
    if (pages.length === 0)
        return null;
    const urls = pages.map(page => page.url());
    const zhipin = pages.find((p, i) => {
        const u = urls[i] ?? '';
        return u.length > 0 && u !== 'about:blank' && u.includes('zhipin.com');
    });
    if (zhipin)
        return zhipin;
    const nonBlank = pages.find((p, i) => {
        const u = urls[i] ?? '';
        return u.length > 0 && u !== 'about:blank';
    });
    return nonBlank ?? null;
}
async function connectLoginBrowser() {
    let browser = null;
    try {
        browser = (await ensureAndGetBrowser()) ?? (getBrowserRef() ?? null);
        if (!browser) {
            await ensureBrowserSession();
            browser = getBrowserRef() ?? null;
        }
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`连接浏览器失败：${msg}`);
    }
    if (!browser) {
        throw new Error('无法获取浏览器实例，登录失败。');
    }
    return browser;
}
async function getOrOpenPage(browser) {
    let page = getPageRef() ?? null;
    if (!page || page.isClosed()) {
        page = (await pickExistingPage(browser)) ?? (await browser.newPage());
    }
    setSessionPage(page);
    return page;
}
async function probeCurrentSession(page) {
    const currentUrl = page.url();
    if (!isBossZhipinSiteUrl(currentUrl)) {
        await page.goto(BOSS_CHAT_INDEX_URL, { waitUntil: 'load', timeout: 60_000 });
    }
    return probeLoggedInFromPage(page);
}
export async function runLogin(options = {}) {
    const check = options.check === true;
    const wait = options.wait === true;
    const force = options.force === true;
    const timeout = options.timeout ?? DEFAULT_LOGIN_WAIT_TIMEOUT_SEC;
    try {
        let browser = null;
        let page = null;
        if (!force) {
            browser = await connectLoginBrowser();
            page = await getOrOpenPage(browser);
            const probed = await probeCurrentSession(page);
            if (probed.loggedIn) {
                return [
                    `Boss 登录态有效（复用现有会话），当前页面：${probed.url}`,
                    '如需强制重新打开登录页，请使用：boss login --force',
                ].join('\n');
            }
            if (check) {
                throw new Error(`Boss 当前未登录（当前页面：${probed.url || '未知'}）。请运行 boss login 完成登录。`);
            }
        }
        process.env.BOSS_BROWSER_HEADLESS = 'false';
        if ((await probeRemoteHeadless()) === true) {
            if (getBrowserRef())
                await disconnectBrowserSession();
            else if (!(await closeRemoteBrowser()))
                throw new Error('无法关闭无头浏览器，已停止登录。');
            browser = null;
            page = null;
        }
        if (!browser) {
            browser = await connectLoginBrowser();
        }
        if (!page || page.isClosed()) {
            page = await getOrOpenPage(browser);
        }
        await page.bringToFront();
        await page.goto(BOSS_LOGIN_URL, { waitUntil: 'load', timeout: 60_000 });
        if (!wait) {
            return [
                `已在浏览器中打开 Boss 登录页：${BOSS_LOGIN_URL}`,
                '本命令已同步结束并立即返回，CLI 不会等待 / 轮询 / 校验登录结果。',
                'Agent调用方：把控制权交还给人类，不要在这一步自行 sleep / poll / retry',
            ].join('\n');
        }
        const deadline = Date.now() + timeout * 1000;
        while (true) {
            if (page.isClosed()) {
                throw new Error('等待 Boss 登录中断：浏览器页面已关闭。');
            }
            const status = await probeLoggedInFromPage(page);
            if (status.loggedIn) {
                return `Boss 登录成功并已验证，当前页面：${status.url}`;
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                throw new Error(`等待 Boss 登录超时（${timeout} 秒），当前页面：${status.url || '未知'}。`);
            }
            await waitMs(Math.min(LOGIN_WAIT_POLL_INTERVAL_MS, remaining));
        }
    }
    finally {
        await detachBrowserSession();
    }
}
//# sourceMappingURL=login.js.map