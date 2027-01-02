import { runLoginDetailed, type LoginOptions, type LoginResult } from './login.js';
import { CHAT_LIST_TABS, parseChatListTab, type ChatListTab, type ListCandidatesOptions, type ListFetchMode } from './list.js';
import { type ChatPageAction } from './action.js';
import { type NormalSearchOptions, type SearchExclusionFilterKey, type SearchExclusionFilterSpec } from './normal-search.js';
export { SEARCH_EXCLUSION_FILTERS, parseFilterLabels, normalizeFilterLabel, parseRangeArg, expTokenToIndex, degreeTokenToIndex, degreeSliderLabel, expSliderLabel, ageTokenToLabel, defaultSearchCityFromEnv, } from './normal-search.js';
export type { NormalSearchOptions, SearchExclusionFilterKey, SearchExclusionFilterSpec };
export { runReload } from './reload.js';
export { runFavorite, type FavoriteCommand } from './favorite.js';
export type { ChatPageAction };
export type { DeepSearchGeekItem } from './deep-search.js';
export { CHAT_LIST_TABS, parseChatListTab, runLoginDetailed, type ChatListTab, type ListCandidatesOptions, type ListFetchMode, type LoginOptions, type LoginResult, };
export declare function implLogin(options?: LoginOptions): Promise<string>;
export declare function implListCandidates(opts?: ListCandidatesOptions): Promise<string>;
export declare function implListUnreadCandidates(opts?: ListCandidatesOptions): Promise<string>;
export declare function implOpenChat(candidateName: string, exact: boolean): Promise<string>;
export declare function implOpenChatByIndex(params: {
    index: number;
    unreadOnly?: boolean;
    expectedName?: string;
    exact?: boolean;
}): Promise<string>;
export declare function implChatAction(params: {
    action: ChatPageAction;
    remark?: string;
}): Promise<string>;
export declare function implSendMessage(params: {
    text: string;
    requestResume?: boolean;
}): Promise<string>;
export declare function implListPositions(): Promise<string>;
export declare function implListPositionsWithOptions(opts: {
    detail?: boolean;
    name?: string;
}): Promise<string>;
export declare function implBossSearch(opts?: {
    jobKeyword?: string;
    coreRequirements?: string[];
    bonusRequirements?: string[];
    match?: boolean;
}): Promise<string>;
export declare function implNormalSearch(opts?: NormalSearchOptions): Promise<string>;
export declare function implBossSearchSet(opts: {
    jobKeyword?: string;
    coreRequirements?: string[];
    bonusRequirements?: string[];
}): Promise<string>;
export declare function implRecommend(jobKeyword?: string): Promise<string>;
export declare function implPreview(opts: {
    snapshotRef?: string;
    candidateTarget: string;
    candidateIndex?: number;
}): Promise<string>;
export declare function implRecommendGreet(opts: {
    snapshotRef?: string;
    candidateTarget: string;
    jobKeyword?: string;
    index?: number;
    dryRun?: boolean;
}): Promise<string>;
export { implSetBaiduCredentials } from './baidu_credentials.js';
//# sourceMappingURL=index.d.ts.map