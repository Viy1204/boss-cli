import type { Page } from 'puppeteer-core';
import { getBossPageRiskState } from './boss_page_guards.js';
import { BossPageRiskError } from './errors.js';
export { BossPageRiskError, getBossPageRiskState };
type BossSessionPageOptions = {
    ensureChatShell?: boolean;
    ensureMenuList?: boolean;
    retryOnContextDestroyed?: boolean;
};
export declare function assertNoPageRisk(page: Page): void;
export declare function ensureMenuListMountedAfterLoad(page: Page): Promise<void>;
export declare function withBossSessionPage<T>(callback: (page: Page) => Promise<T>, options?: BossSessionPageOptions): Promise<T>;
//# sourceMappingURL=boss_session_page.d.ts.map