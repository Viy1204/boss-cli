import type { Page } from 'puppeteer-core';
export type GreetOptions = {
    snapshotRef?: string;
    candidateTarget: string;
    jobKeyword?: string;
    index?: number;
    dryRun?: boolean;
};
export declare function runRecommendGreet(options: GreetOptions): Promise<string>;
export declare function greetOnPage(page: Page, options: GreetOptions): Promise<string>;
//# sourceMappingURL=greet.d.ts.map