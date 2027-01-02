import type { Page } from 'puppeteer-core';
export declare const BOSS_ZHIPIN_HOME = "https://www.zhipin.com/";
export declare const BOSS_DEFAULT_LANDING_URL = "https://www.zhipin.com/hangzhou/?seoRefer=index";
export declare const BOSS_CHAT_INDEX_URL = "https://www.zhipin.com/web/chat/index";
export declare function createWaitManualLoginRequiredText(action: string): string;
export type BossZhipinUrlOptions = {
    allowSubdomains?: boolean;
};
export declare function parseTrustedBossZhipinUrl(url: string, options?: BossZhipinUrlOptions): URL | null;
export declare function isTrustedBossZhipinUrl(url: string, options?: BossZhipinUrlOptions): boolean;
export declare function isBossZhipinSiteUrl(url: string): boolean;
export declare function isBossChatIndexUrl(url: string): boolean;
export declare function isBossChatShellUrl(url: string): boolean;
export declare function isWebUserLoginUrl(url: string): boolean;
export type ProbeLoggedInSignals = {
    hasNickname: boolean;
    navLoginCta: boolean;
    hasLogoutHint: boolean;
};
export declare function probeLoggedInFromPage(page: Page): Promise<{
    loggedIn: boolean;
    url: string;
}>;
export declare function probeBossChatIndexLoggedIn(page: Page): Promise<boolean>;
//# sourceMappingURL=auth.d.ts.map