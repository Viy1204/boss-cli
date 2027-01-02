import { type CommandExecutionResult } from '../common/errors.js';
import { type SearchPoolGreetData } from './normal-search.js';
import type { Page } from 'puppeteer-core';
export type GreetOptions = {
    snapshotRef?: string;
    candidateTarget: string;
    jobKeyword?: string;
    index?: number;
    dryRun?: boolean;
};
export type GreetData = SearchPoolGreetData | {
    source: 'recommend' | 'deep-search';
    status: 'submitted_unverified';
    deliveryConfirmed: false;
    feeConfirmed: false;
    selectedJob: string;
    candidateTarget: string;
    message: string;
};
export declare function runRecommendGreetResult(options: GreetOptions): Promise<CommandExecutionResult<GreetData>>;
export declare function runRecommendGreet(options: GreetOptions): Promise<string>;
export declare function greetOnPageResult(page: Page, options: GreetOptions): Promise<CommandExecutionResult<GreetData>>;
export declare function greetOnPage(page: Page, options: GreetOptions): Promise<string>;
//# sourceMappingURL=greet.d.ts.map