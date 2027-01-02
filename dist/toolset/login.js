import { detachBrowserSession, ensureAndGetBrowser, ensureBrowserSession, getBrowserRef, getPageRef, setSessionPage, closeRemoteBrowser, probeManagedHeadless, } from '../browser/index.js';
import { withBossSessionLock } from '../common/boss_session_lock.js';
const BOSS_LOGIN_URL = 'https://www.zhipin.com/web/user/?ka=header-login';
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
export async function runLogin() {
    return withBossSessionLock(openLoginPage);
}
async function openLoginPage(userDataDir) {
    process.env.BOSS_BROWSER_HEADLESS = 'false';
    if ((await probeManagedHeadless(userDataDir)) === true) {
        await detachBrowserSession();
        if (!await closeRemoteBrowser(userDataDir))
            throw new Error('无法关闭无头浏览器，已停止登录。');
    }
    let browser = null;
    try {
        browser = (await ensureAndGetBrowser(userDataDir)) ?? (getBrowserRef() ?? null);
        if (!browser) {
            await ensureBrowserSession(userDataDir);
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
    let page = getPageRef() ?? null;
    if (!page || page.isClosed()) {
        page = (await pickExistingPage(browser)) ?? (await browser.newPage());
    }
    setSessionPage(page);
    await page.bringToFront();
    await page.goto(BOSS_LOGIN_URL, { waitUntil: 'load', timeout: 60_000 });
    await detachBrowserSession();
    return [
        `已在浏览器中打开 Boss 登录页：${BOSS_LOGIN_URL}`,
        '本命令已同步结束并立即返回，CLI 不会等待 / 轮询 / 校验登录结果。',
        'Agent调用方：把控制权交还给人类，不要在这一步自行 sleep / poll / retry',
    ].join('\n');
}
//# sourceMappingURL=login.js.map