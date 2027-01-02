export const BOSS_CHAT_INDEX_URL = 'https://www.zhipin.com/web/chat/index';
export function isBossChatIndexUrl(url) {
    try {
        const u = new URL(url);
        if (!u.hostname.includes('zhipin.com')) {
            return false;
        }
        const p = u.pathname.replace(/\/+$/, '') || '/';
        return p === '/web/chat/index';
    }
    catch {
        return false;
    }
}
export function isBossChatShellUrl(url) {
    try {
        const u = new URL(url);
        if (!u.hostname.includes('zhipin.com')) {
            return false;
        }
        const p = u.pathname.replace(/\/+$/, '') || '/';
        return p === '/web/chat' || p.startsWith('/web/chat/');
    }
    catch {
        return false;
    }
}
export function isWebUserLoginUrl(url) {
    try {
        const u = new URL(url);
        if (!u.hostname.includes('zhipin.com')) {
            return false;
        }
        return u.pathname.includes('/web/user/');
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=auth.js.map