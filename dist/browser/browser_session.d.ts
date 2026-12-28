import type { Browser, Page } from 'puppeteer-core';
export declare function ensureAndGetBrowser(): Promise<Browser | null>;
export declare function ensureBrowserSession(): Promise<void>;
export declare function getBrowserRef(): Browser | null;
export declare function getPageRef(): Page | null;
export declare function setSessionPage(page: Page): void;
export declare function disconnectBrowserSession(): Promise<void>;
export declare function detachBrowserSession(): Promise<void>;
//# sourceMappingURL=browser_session.d.ts.map