import type { Page } from 'puppeteer-core';
type ViewportState = Awaited<ReturnType<Page['viewport']>>;
export type BossViewportSnapshot = NonNullable<ViewportState>;
export declare function snapshotBossPageViewport(page: Page): Promise<BossViewportSnapshot>;
export declare function setTempHeight(page: Page, prev: ViewportState, heightPx?: number): Promise<void>;
export declare function resumeHeight(page: Page, prev: ViewportState): Promise<void>;
export {};
//# sourceMappingURL=viewport_temp.d.ts.map