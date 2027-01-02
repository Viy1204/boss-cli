import type { Page } from 'puppeteer-core';
export declare class AuthExpiredError extends Error {
    constructor(message: string);
}
export declare class RiskControlError extends Error {
    constructor(message: string);
}
export declare const BOSS_CHAT_INDEX_URL = "https://www.zhipin.com/web/chat/index";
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
//# sourceMappingURL=auth.d.ts.map