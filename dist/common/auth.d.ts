export declare const BOSS_CHAT_INDEX_URL = "https://www.zhipin.com/web/chat/index";
export type BossZhipinUrlOptions = {
    allowSubdomains?: boolean;
};
export declare function parseTrustedBossZhipinUrl(url: string, options?: BossZhipinUrlOptions): URL | null;
export declare function isTrustedBossZhipinUrl(url: string, options?: BossZhipinUrlOptions): boolean;
export declare function isBossZhipinSiteUrl(url: string): boolean;
export declare function isBossChatIndexUrl(url: string): boolean;
export declare function isBossChatShellUrl(url: string): boolean;
//# sourceMappingURL=auth.d.ts.map