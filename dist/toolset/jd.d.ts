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
export declare function isPathWithinDir(rootDir: string, targetPath: string): boolean;
export declare function stripControlChars(input: string): string;
export declare function cacheFileCandidates(projectDir: string, title: string): string[];
export declare function readCachedJobDetail(projectDir: string, title: string): Promise<string | null>;
export declare function writeCachedJobDetail(projectDir: string, title: string, markdown: string): Promise<string>;
export declare function readJobsFromFrame(frame: Frame): Promise<JobReadResult>;
export declare function waitForJobRowsReady(page: Page, timeoutMs: number): Promise<JobListContext>;
export declare function waitForJobDetailReady(page: Page, timeoutMs: number): Promise<JobDetail>;
export declare function runListOpenPositions(deps?: ListOpenPositionsDeps): Promise<string>;
export {};
//# sourceMappingURL=jd.d.ts.map