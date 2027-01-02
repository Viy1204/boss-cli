import type { Frame, Page } from 'puppeteer-core';
import { withBossSessionPage } from '../common/boss_session_page.js';
import { type CommandExecutionResult } from '../common/errors.js';
import { type GreetCardDialogState, type SearchPoolSelection } from '../common/boss_greet_card_dialog.js';
export declare function defaultSearchCityFromEnv(): string;
export declare function parseFilterLabels(raw: string | undefined): string[];
export declare function normalizeFilterLabel(raw: string): string;
export declare function parseRangeArg(raw: string): {
    min: string;
    max: string;
};
export declare const EXP_SLIDER_STOPS = 12;
export declare function expSliderLabel(index: number): string;
export declare const DEGREE_SLIDER_LABELS: readonly ["初中及以下", "中专/中技", "高中", "大专", "本科", "硕士", "博士"];
export declare const DEGREE_SLIDER_STOPS: 7;
export declare function degreeSliderLabel(index: number): string;
export declare function degreeTokenToIndex(token: string): number;
export declare function expTokenToIndex(token: string): number;
export declare function ageTokenToLabel(token: string): string;
type NormalSearchCandidate = {
    snapshotRef: string;
    candidateId: string;
    name: string;
    active: string;
    labels: string[];
    basicInfo: string;
    summary: string;
    tags: string[];
    expectation: string;
    work: string[];
    education: string;
    reason: string;
    contactText: string;
};
export declare function isBossChatSearchUrl(url: string): boolean;
export declare function ensureInNormalSearchPage(page: Page): Promise<Frame>;
export type SearchExclusionFilterKey = 'excludeViewed' | 'excludeColleagueExchange';
export type SearchExclusionFilterSpec = {
    readonly key: SearchExclusionFilterKey;
    readonly flag: string;
    readonly ka: string;
    readonly label: string;
    readonly queryParam: string;
};
export declare const SEARCH_EXCLUSION_FILTERS: readonly SearchExclusionFilterSpec[];
export type ExpectedSearchState = {
    job?: string;
    keyword?: string;
    city?: string;
    excludeViewed?: boolean;
    excludeColleagueExchange?: boolean;
};
export declare function settleNormalSearchFrame(page: Page, expected?: ExpectedSearchState, phase?: 'form' | 'results'): Promise<Frame>;
export declare function assertNormalSearchPageReadyForPreview(page: Page): Promise<Frame>;
export declare function runKeywordSearch(page: Page, frame: Frame, keyword: string, expected: ExpectedSearchState): Promise<{
    frame: Frame;
    candidateIds: string[];
}>;
export declare function readNormalSearchSelectedJobLabel(frame: Frame): Promise<string>;
export declare function selectNormalSearchJob(frame: Frame, keyword: string, page?: Page): Promise<string>;
export declare function selectNormalSearchAnyJob(frame: Frame, page?: Page): Promise<string>;
export declare function prepareNormalSearchJob(page: Page, frame: Frame, keyword: string): Promise<{
    frame: Frame;
    label: string;
}>;
export declare function selectNormalSearchCity(frame: Frame, city: string): Promise<string>;
export declare function selectNormalSearchDegree(frame: Frame, degree: string): Promise<string>;
export declare function selectNormalSearchExp(frame: Frame, exp: string): Promise<string>;
export declare function selectNormalSearchAge(frame: Frame, age: string): Promise<string>;
export declare function selectNormalSearchExpRange(page: Page, frame: Frame, minToken: string, maxToken: string): Promise<string>;
export declare function selectNormalSearchDegreeRange(page: Page, frame: Frame, minToken: string, maxToken: string): Promise<string>;
export declare function selectNormalSearchAgeRange(frame: Frame, minToken: string, maxToken: string): Promise<string>;
export declare function selectNormalSearchSchools(frame: Frame, labels: string[]): Promise<string[]>;
export declare function readSelectedExclusions(frame: Frame): Promise<string[]>;
export declare function selectNormalSearchExclusions(frame: Frame, keys: SearchExclusionFilterKey[]): Promise<string[]>;
export declare function assertNormalSearchFiltersClear(frame: Frame): Promise<void>;
export declare function resetNormalSearchFilters(frame: Frame, page?: Page): Promise<boolean>;
export declare function selectNormalSearchStatus(frame: Frame, labels: string[]): Promise<string[]>;
export declare function selectNormalSearchJobHop(frame: Frame, label: string): Promise<string>;
export declare function selectNormalSearchMajors(frame: Frame, labels: string[]): Promise<string[]>;
export declare function openNormalSearchResumePreview(frame: Frame, target: string, index?: number, snapshotRef?: string): Promise<{
    name: string;
    index: number;
}>;
export declare function openNormalSearchResumeDetail(frame: Frame, target: string, index?: number, snapshotRef?: string): Promise<SearchPoolSelection>;
export declare const SEARCH_POOL_CONTACT_LABEL_PATTERN = "^(\u7ACB\u5373\u6C9F\u901A|\u7EE7\u7EED\u6C9F\u901A|\u7545\u804A\u5361|\u7545\u804A|\u6C9F\u901A|\u8054\u7CFB[Tt][Aa])";
export type SearchPoolChatModeState = {
    present: boolean;
    current: string;
    options: string[];
    source?: 'selector' | 'account-button';
};
export declare function readSearchPoolChatMode(page: Page, selection: SearchPoolSelection): Promise<SearchPoolChatModeState>;
export declare function ensureSearchPoolChatMode(page: Page, mode: 'account' | 'card', selection: SearchPoolSelection): Promise<SearchPoolChatModeState>;
export declare function ensureSearchPoolChatCardMode(page: Page, selection: SearchPoolSelection): Promise<SearchPoolChatModeState>;
export declare function closeSearchPoolDetailPanel(page: Page, timeoutMs?: number): Promise<boolean>;
export declare function isChatCardDialog(label: string): boolean;
/** 标题不是耗尽证据；只接受当前弹层明确不足且确认不可用。 */
export declare function searchPoolDialogFunding(state: GreetCardDialogState): 'account' | 'exhausted' | 'card' | 'unknown';
export declare function captureSearchPoolSnapshot(frame: Frame, expectedCandidateIds?: string[], expectedState?: ExpectedSearchState): Promise<NormalSearchCandidate[]>;
export type SearchPoolGreetOptions = {
    snapshotRef?: string;
    index?: number;
    target?: string;
    jobKeyword?: string;
    dryRun: boolean;
};
export type SearchPoolPreClickContext = {
    buttonText: string;
    onlineJobCount?: number;
    chatMode?: string;
    hasDefaultJob?: boolean;
    hasPropCardChat?: boolean;
};
export declare function detectDryRunDirectSendRisk(ctx: SearchPoolPreClickContext): string | null;
export type SearchPoolGreetData = {
    source: 'search';
    status: 'dry_run' | 'submitted_unverified' | 'blocked';
    deliveryConfirmed: false;
    feeConfirmed: false;
    candidate: {
        name: string;
        index: number;
    };
    snapshotRef?: string;
    selectedJob?: string;
    funding?: 'account' | 'card';
    dialogClosed?: boolean;
    message: string;
};
export declare function greetSearchPoolOnPageResult(page: Page, options: SearchPoolGreetOptions): Promise<CommandExecutionResult<SearchPoolGreetData>>;
export declare function greetSearchPoolOnPage(page: Page, options: SearchPoolGreetOptions): Promise<string>;
export declare function runSearchPoolGreet(options: SearchPoolGreetOptions): Promise<string>;
export type NormalSearchOptions = {
    keyword?: string;
    jobKeyword?: string;
    city?: string;
    degree?: string;
    degreeRange?: string;
    schools?: string[];
    exp?: string;
    expRange?: string;
    age?: string;
    ageRange?: string;
    status?: string[];
    jobHop?: string;
    majors?: string[];
    excludeViewed?: boolean;
    excludeColleagueExchange?: boolean;
};
export type NormalSearchData = {
    searched: boolean;
    keyword: string | null;
    snapshotCleared?: boolean;
    filters: {
        job: string;
        city: string;
        degree: string;
        schools: string[];
        exp: string;
        age: string;
        others: string[];
        exclusions: string[];
    } | null;
    count: number;
    candidates: Array<NormalSearchCandidate & {
        index: number;
    }>;
};
export declare function runNormalSearchResult(opts?: NormalSearchOptions, withSessionPage?: typeof withBossSessionPage): Promise<CommandExecutionResult<NormalSearchData>>;
export declare function runNormalSearch(opts?: NormalSearchOptions, withSessionPage?: typeof withBossSessionPage): Promise<string>;
export {};
//# sourceMappingURL=normal-search.d.ts.map