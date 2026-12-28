import type { Browser, Page } from 'puppeteer-core';
export type BossPageRiskKind = 'risk_navigation' | 'reload_loop';
export type BossPageRiskState = {
    kind: BossPageRiskKind;
    url: string;
    message: string;
};
export declare function getBossPageRiskState(page: Page): BossPageRiskState | null;
export declare function clearBossPageRiskState(page: Page): void;
export declare function installBossPageGuards(page: Page): Promise<void>;
export declare function installBossBrowserPageGuards(browser: Browser, active?: Page): Promise<void>;
//# sourceMappingURL=boss_page_guards.d.ts.map