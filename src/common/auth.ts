export const BOSS_CHAT_INDEX_URL = 'https://www.zhipin.com/web/chat/index';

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
