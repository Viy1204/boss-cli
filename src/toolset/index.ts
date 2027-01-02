import { runLogin } from './login.js';
import {
  CHAT_LIST_TABS,
  parseChatListTab,
  runGetCandidateList,
  runGetCandidateListResult,
  type ChatListTab,
  type ListCandidatesData,
  type ListCandidatesOptions,
  type ListFetchMode,
} from './list.js';
import {
  runListOpenPositions,
  runListOpenPositionsResult,
  type JdData,
  type PositionsData,
} from './jd.js';
import {
  runOpenCandidateChat,
  runOpenCandidateChatByIndex,
  runOpenCandidateChatByIndexResult,
  runOpenCandidateChatResult,
  type OpenChatData,
} from './chat.js';
import {
  runChatActionOnCurrentConversation,
  runChatActionOnCurrentConversationResult,
  type ChatActionData,
  type ChatPageAction,
} from './action.js';
import {
  runSendChatMessage,
  runSendChatMessageResult,
  type SendChatMessageData,
} from './send.js';
import { withBossSessionPage } from '../common/boss_session_page.js';
import type { CommandExecutionResult } from '../common/errors.js';
import { runBossSearch, runBossSearchSet } from './deep-search.js';
import {
  runNormalSearch,
  runNormalSearchResult,
  SEARCH_EXCLUSION_FILTERS,
  type NormalSearchData,
  type NormalSearchOptions,
  type SearchExclusionFilterKey,
  type SearchExclusionFilterSpec,
} from './normal-search.js';
export {
  SEARCH_EXCLUSION_FILTERS,
  parseFilterLabels,
  normalizeFilterLabel,
  parseRangeArg,
  expTokenToIndex,
  degreeTokenToIndex,
  degreeSliderLabel,
  expSliderLabel,
  ageTokenToLabel,
  defaultSearchCityFromEnv,
} from './normal-search.js';
export type { NormalSearchOptions, SearchExclusionFilterKey, SearchExclusionFilterSpec };
export { runReload } from './reload.js';
export { runFavorite, runFavoriteResult, type FavoriteCommand, type FavoriteData } from './favorite.js';
import { runRecommend, runRecommendResult, type RecommendData } from './recommend.js';
import { runPreview, runPreviewResult, type PreviewData } from './preview.js';
import { runRecommendGreet, runRecommendGreetResult, type GreetData } from './greet.js';
export type {
  ChatActionData,
  ChatPageAction,
  GreetData,
  JdData,
  ListCandidatesData,
  NormalSearchData,
  OpenChatData,
  PositionsData,
  PreviewData,
  RecommendData,
  SendChatMessageData,
};
export type { DeepSearchGeekItem } from './deep-search.js';
export {
  CHAT_LIST_TABS,
  parseChatListTab,
  type ChatListTab,
  type ListCandidatesOptions,
  type ListFetchMode,
};

export async function implLogin(): Promise<string> {
  return runLogin();
}

export async function implListCandidatesResult(
  opts: ListCandidatesOptions = {},
): Promise<CommandExecutionResult<ListCandidatesData>> {
  return runGetCandidateListResult(opts);
}

export async function implListCandidates(opts: ListCandidatesOptions = {}): Promise<string> {
  return runGetCandidateList(opts);
}

export async function implListUnreadCandidatesResult(
  opts: ListCandidatesOptions = {},
): Promise<CommandExecutionResult<ListCandidatesData>> {
  return runGetCandidateListResult({ ...opts, unreadOnly: true });
}

export async function implListUnreadCandidates(
  opts: ListCandidatesOptions = {},
): Promise<string> {
  return runGetCandidateList({ ...opts, unreadOnly: true });
}

export async function implOpenChatResult(
  candidateName: string,
  exact: boolean,
): Promise<CommandExecutionResult<OpenChatData>> {
  return withBossSessionPage(async (page) => runOpenCandidateChatResult(page, candidateName, exact));
}

export async function implOpenChat(
  candidateName: string,
  exact: boolean,
): Promise<string> {
  return withBossSessionPage(async (page) => runOpenCandidateChat(page, candidateName, exact));
}

export async function implOpenChatByIndexResult(params: {
  index: number;
  unreadOnly?: boolean;
  expectedName?: string;
  exact?: boolean;
}): Promise<CommandExecutionResult<OpenChatData>> {
  return withBossSessionPage(async (page) =>
    runOpenCandidateChatByIndexResult(page, {
      index: params.index,
      filter: params.unreadOnly ? 'unread' : 'all',
      expectedName: params.expectedName,
      exact: params.exact,
    }),
  );
}

export async function implOpenChatByIndex(params: {
  index: number;
  unreadOnly?: boolean;
  expectedName?: string;
  exact?: boolean;
}): Promise<string> {
  return withBossSessionPage(async (page) =>
    runOpenCandidateChatByIndex(page, {
      index: params.index,
      filter: params.unreadOnly ? 'unread' : 'all',
      expectedName: params.expectedName,
      exact: params.exact,
    }),
  );
}

export async function implChatActionResult(params: {
  action: ChatPageAction;
  remark?: string;
}): Promise<CommandExecutionResult<ChatActionData>> {
  return withBossSessionPage(async (page) => runChatActionOnCurrentConversationResult(page, params));
}

export async function implChatAction(params: {
  action: ChatPageAction;
  remark?: string;
}): Promise<string> {
  return withBossSessionPage(async (page) => runChatActionOnCurrentConversation(page, params));
}

export async function implSendMessageResult(params: {
  text: string;
  requestResume?: boolean;
}): Promise<CommandExecutionResult<SendChatMessageData>> {
  return runSendChatMessageResult({
    text: params.text || undefined,
    requestResume: params.requestResume,
  });
}

export async function implSendMessage(params: {
  text: string;
  requestResume?: boolean;
}): Promise<string> {
  return runSendChatMessage({
    text: params.text || undefined,
    requestResume: params.requestResume,
  });
}

export async function implListPositionsResult(): Promise<CommandExecutionResult<PositionsData>> {
  return runListOpenPositionsResult() as Promise<CommandExecutionResult<PositionsData>>;
}

export async function implListPositions(): Promise<string> {
  return runListOpenPositions();
}

export async function implListPositionsWithOptionsResult(opts: {
  detail?: boolean;
  name?: string;
}): Promise<CommandExecutionResult<PositionsData | JdData>> {
  return runListOpenPositionsResult({
    detail: opts.detail,
    detailName: opts.name,
  });
}

export async function implListPositionsWithOptions(opts: {
  detail?: boolean;
  name?: string;
}): Promise<string> {
  return runListOpenPositions({
    detail: opts.detail,
    detailName: opts.name,
  });
}

export async function implBossSearch(
  opts: {
    jobKeyword?: string;
    coreRequirements?: string[];
    bonusRequirements?: string[];
    match?: boolean;
  } = {},
): Promise<string> {
  return runBossSearch(opts);
}

export async function implNormalSearchResult(
  opts: NormalSearchOptions = {},
): Promise<CommandExecutionResult<NormalSearchData>> {
  return runNormalSearchResult(opts);
}

export async function implNormalSearch(opts: NormalSearchOptions = {}): Promise<string> {
  return runNormalSearch(opts);
}

export async function implBossSearchSet(opts: {
  jobKeyword?: string;
  coreRequirements?: string[];
  bonusRequirements?: string[];
}): Promise<string> {
  return runBossSearchSet(opts);
}

export async function implRecommendResult(
  jobKeyword?: string,
): Promise<CommandExecutionResult<RecommendData>> {
  return runRecommendResult(jobKeyword);
}

export async function implRecommend(jobKeyword?: string): Promise<string> {
  return runRecommend(jobKeyword);
}

export async function implPreviewResult(opts: {
  snapshotRef?: string;
  candidateTarget: string;
  candidateIndex?: number;
}): Promise<CommandExecutionResult<PreviewData>> {
  return runPreviewResult(opts);
}

export async function implPreview(opts: {
  snapshotRef?: string;
  candidateTarget: string;
  candidateIndex?: number;
}): Promise<string> {
  return runPreview(opts);
}

export async function implRecommendGreetResult(opts: {
  snapshotRef?: string;
  candidateTarget: string;
  jobKeyword?: string;
  index?: number;
  dryRun?: boolean;
}): Promise<CommandExecutionResult<GreetData>> {
  return runRecommendGreetResult(opts);
}

export async function implRecommendGreet(opts: {
  snapshotRef?: string;
  candidateTarget: string;
  jobKeyword?: string;
  index?: number;
  dryRun?: boolean;
}): Promise<string> {
  return runRecommendGreet(opts);
}

export { implSetBaiduCredentials } from './baidu_credentials.js';
