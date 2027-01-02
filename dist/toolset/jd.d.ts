import { type CommandExecutionResult } from '../common/errors.js';
import type { Frame, Page } from 'puppeteer-core';
export type ListOpenPositionsDeps = {
    settleWaitMsMin?: number;
    settleWaitMsMax?: number;
    detail?: boolean;
    detailName?: string;
    projectDir?: string;
    detailWaitMs?: number;
};
type JobListItem = {
    id: string;
    title: string;
    label: string;
    status: string;
    meta: string[];
    viewed: string;
    chatted: string;
    interested: string;
};
type JobReadState = {
    rows: number;
    totalText: string;
    title: string;
    url: string;
    bodyPreview: string;
};
type JobReadResult = JobReadState & {
    jobs: JobListItem[];
};
type JobListContext = {
    frame: Frame;
    data: JobReadResult;
    fromFrame: boolean;
    frameUrl: string;
    mainState: JobReadState;
};
type JobDetail = {
    pageTitle: string;
    pageUrl: string;
    company: string;
    recruitmentType: string;
    jobName: string;
    description: string;
    overseas: string;
    jobCategory: string;
    experience: string;
    education: string;
    salaryRange: string;
    salaryMonths: string;
    keywords: string;
    workLocation: string;
};
export declare function readJobsFromFrame(frame: Frame): Promise<JobReadResult>;
export declare function waitForJobRowsReady(page: Page, timeoutMs: number): Promise<JobListContext>;
export declare function waitForJobDetailReady(page: Page, timeoutMs: number): Promise<JobDetail>;
export type PositionsData = {
    sourceUrl: string;
    totalText: string;
    counts: {
        total: number;
        open: number;
        pending: number;
        closed: number;
    };
    positions: Array<JobListItem & {
        index: number;
    }>;
};
export type JdData = {
    query: string;
    cached: boolean;
    cachePath: string;
    title: string;
    markdown: string;
    detail?: JobDetail;
};
export declare function runListOpenPositionsResult(deps?: ListOpenPositionsDeps): Promise<CommandExecutionResult<PositionsData | JdData>>;
export declare function runListOpenPositions(deps?: ListOpenPositionsDeps): Promise<string>;
export {};
//# sourceMappingURL=jd.d.ts.map