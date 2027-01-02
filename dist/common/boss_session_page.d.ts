import type { Page } from 'puppeteer-core';
import { getBossPageRiskState } from './boss_page_guards.js';
export { getBossPageRiskState };
type BossSessionPageOptions = {
    ensureChatShell?: boolean;
    ensureMenuList?: boolean;
    retryOnContextDestroyed?: boolean;
};
export declare class AuthExpiredError extends Error {
    constructor(message: string);
}
export declare class RiskControlError extends Error {
    constructor(message: string);
}
export declare class BossPageRiskError extends RiskControlError {
    constructor(message: string);
}
export declare function assertNoPageRisk(page: Page): void;
export declare function ensureMenuListMountedAfterLoad(page: Page): Promise<void>;
export declare function withBossSessionPage<T>(callback: (page: Page) => Promise<T>, options?: BossSessionPageOptions): Promise<T>;
//# sourceMappingURL=boss_session_page.d.ts.map