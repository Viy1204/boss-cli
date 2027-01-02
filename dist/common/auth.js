export const BOSS_CHAT_INDEX_URL = 'https://www.zhipin.com/web/chat/index';
export function parseTrustedBossZhipinUrl(url, options = {}) {
    if (!url || url === 'about:blank') {
        return null;
    }
    let u;
    try {
        u = new URL(url);
    }
    catch {
        return null;
    }
    if (u.protocol !== 'https:' || u.port !== '') {
        return null;
    }
    if (options.allowSubdomains) {
        const validHost = u.hostname === 'zhipin.com' ||
            (u.hostname.endsWith('.zhipin.com') &&
                !u.hostname.startsWith('.') &&
                !u.hostname.includes('..'));
        return validHost ? u : null;
    }
    return u.hostname === 'www.zhipin.com' ? u : null;
}
export function isTrustedBossZhipinUrl(url, options = {}) {
    return parseTrustedBossZhipinUrl(url, options) !== null;
}
export function isBossZhipinSiteUrl(url) {
    return isTrustedBossZhipinUrl(url, { allowSubdomains: true });
}
export function isBossChatIndexUrl(url) {
    const u = parseTrustedBossZhipinUrl(url);
    if (!u) {
        return false;
    }
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return p === '/web/chat/index';
}
export function isBossChatShellUrl(url) {
    const u = parseTrustedBossZhipinUrl(url);
    if (!u) {
        return false;
    }
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return p === '/web/chat' || p.startsWith('/web/chat/');
}
//# sourceMappingURL=auth.js.map