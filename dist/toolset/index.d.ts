import { CHAT_LIST_TABS, parseChatListTab, type ChatListTab, type ListCandidatesData, type ListCandidatesOptions, type ListFetchMode } from './list.js';
import { type JdData, type PositionsData } from './jd.js';
import { type OpenChatData } from './chat.js';
import { type ChatActionData, type ChatPageAction } from './action.js';
import { type SendChatMessageData } from './send.js';
import type { CommandExecutionResult } from '../common/errors.js';
import { type NormalSearchData, type NormalSearchOptions, type SearchExclusionFilterKey, type SearchExclusionFilterSpec } from './normal-search.js';
export { SEARCH_EXCLUSION_FILTERS, parseFilterLabels, normalizeFilterLabel, parseRangeArg, expTokenToIndex, degreeTokenToIndex, degreeSliderLabel, expSliderLabel, ageTokenToLabel, defaultSearchCityFromEnv, } from './normal-search.js';
export type { NormalSearchOptions, SearchExclusionFilterKey, SearchExclusionFilterSpec };
export { runReload } from './reload.js';
export { runFavorite, runFavoriteResult, type FavoriteCommand, type FavoriteData } from './favorite.js';
import { type RecommendData } from './recommend.js';
import { type PreviewData } from './preview.js';
import { type GreetData } from './greet.js';
export type { ChatActionData, ChatPageAction, GreetData, JdData, ListCandidatesData, NormalSearchData, OpenChatData, PositionsData, PreviewData, RecommendData, SendChatMessageData, };
export type { DeepSearchGeekItem } from './deep-search.js';
export { CHAT_LIST_TABS, parseChatListTab, type ChatListTab, type ListCandidatesOptions, type ListFetchMode, };
export declare function implLogin(): Promise<string>;
export declare function implListCandidatesResult(opts?: ListCandidatesOptions): Promise<CommandExecutionResult<ListCandidatesData>>;
export declare function implListCandidates(opts?: ListCandidatesOptions): Promise<string>;
export declare function implListUnreadCandidatesResult(opts?: ListCandidatesOptions): Promise<CommandExecutionResult<ListCandidatesData>>;
export declare function implListUnreadCandidates(opts?: ListCandidatesOptions): Promise<string>;
export declare function implOpenChatResult(candidateName: string, exact: boolean): Promise<CommandExecutionResult<OpenChatData>>;
export declare function implOpenChat(candidateName: string, exact: boolean): Promise<string>;
export declare function implOpenChatByIndexResult(params: {
    index: number;
    unreadOnly?: boolean;
    expectedName?: string;
    exact?: boolean;
}): Promise<CommandExecutionResult<OpenChatData>>;
export declare function implOpenChatByIndex(params: {
    index: number;
    unreadOnly?: boolean;
    expectedName?: string;
    exact?: boolean;
}): Promise<string>;
export declare function implChatActionResult(params: {
    action: ChatPageAction;
    remark?: string;
}): Promise<CommandExecutionResult<ChatActionData>>;
export declare function implChatAction(params: {
    action: ChatPageAction;
    remark?: string;
}): Promise<string>;
export declare function implSendMessageResult(params: {
    text: string;
    requestResume?: boolean;
}): Promise<CommandExecutionResult<SendChatMessageData>>;
export declare function implSendMessage(params: {
    text: string;
    requestResume?: boolean;
}): Promise<string>;
export declare function implListPositionsResult(): Promise<CommandExecutionResult<PositionsData>>;
export declare function implListPositions(): Promise<string>;
export declare function implListPositionsWithOptionsResult(opts: {
    detail?: boolean;
    name?: string;
}): Promise<CommandExecutionResult<PositionsData | JdData>>;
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
export declare function implNormalSearchResult(opts?: NormalSearchOptions): Promise<CommandExecutionResult<NormalSearchData>>;
export declare function implNormalSearch(opts?: NormalSearchOptions): Promise<string>;
export declare function implBossSearchSet(opts: {
    jobKeyword?: string;
    coreRequirements?: string[];
    bonusRequirements?: string[];
}): Promise<string>;
export declare function implRecommendResult(jobKeyword?: string): Promise<CommandExecutionResult<RecommendData>>;
export declare function implRecommend(jobKeyword?: string): Promise<string>;
export declare function implPreviewResult(opts: {
    snapshotRef?: string;
    candidateTarget: string;
    candidateIndex?: number;
}): Promise<CommandExecutionResult<PreviewData>>;
export declare function implPreview(opts: {
    snapshotRef?: string;
    candidateTarget: string;
    candidateIndex?: number;
}): Promise<string>;
export declare function implRecommendGreetResult(opts: {
    snapshotRef?: string;
    candidateTarget: string;
    jobKeyword?: string;
    index?: number;
    dryRun?: boolean;
}): Promise<CommandExecutionResult<GreetData>>;
export declare function implRecommendGreet(opts: {
    snapshotRef?: string;
    candidateTarget: string;
    jobKeyword?: string;
    index?: number;
    dryRun?: boolean;
}): Promise<string>;
export { implSetBaiduCredentials } from './baidu_credentials.js';
//# sourceMappingURL=index.d.ts.map