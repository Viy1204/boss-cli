import { runLogin, runLoginDetailed, type LoginOptions, type LoginResult } from './login.js';
import {
  CHAT_LIST_TABS,
  parseChatListTab,
  runGetCandidateList,
  type ChatListTab,
  type ListCandidatesOptions,
  type ListFetchMode,
} from './list.js';
import { runListOpenPositions } from './jd.js';
import { runOpenCandidateChat, runOpenCandidateChatByIndex } from './chat.js';
import {
  runChatActionOnCurrentConversation,
  type ChatPageAction,
} from './action.js';
import { runSendChatMessage } from './send.js';
import { withBossSessionPage } from '../common/boss_session_page.js';
import { runBossSearch, runBossSearchSet } from './deep-search.js';
import {
  runNormalSearch,
  SEARCH_EXCLUSION_FILTERS,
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
export { runFavorite, type FavoriteCommand } from './favorite.js';
import { runRecommend } from './recommend.js';
import { runPreview } from './preview.js';
import { runRecommendGreet } from './greet.js';
export type { ChatPageAction };
export type { DeepSearchGeekItem } from './deep-search.js';
export {
  CHAT_LIST_TABS,
  parseChatListTab,
  runLoginDetailed,
  type ChatListTab,
  type ListCandidatesOptions,
  type ListFetchMode,
  type LoginOptions,
  type LoginResult,
};

export async function implLogin(options: LoginOptions = {}): Promise<string> {
  return runLogin(options);
}

export async function implListCandidates(opts: ListCandidatesOptions = {}): Promise<string> {
  return runGetCandidateList(opts);
}

export async function implListUnreadCandidates(
  opts: ListCandidatesOptions = {},
): Promise<string> {
  return runGetCandidateList({ ...opts, unreadOnly: true });
}

export async function implOpenChat(
  candidateName: string,
  exact: boolean,
): Promise<string> {
  return withBossSessionPage(async (page) => runOpenCandidateChat(page, candidateName, exact));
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

export async function implChatAction(params: {
  action: ChatPageAction;
  remark?: string;
}): Promise<string> {
  return withBossSessionPage(async (page) => runChatActionOnCurrentConversation(page, params));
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

export async function implListPositions(): Promise<string> {
  return runListOpenPositions();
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

export async function implRecommend(jobKeyword?: string): Promise<string> {
  return runRecommend(jobKeyword);
}

export async function implPreview(opts: {
  snapshotRef?: string;
  candidateTarget: string;
  candidateIndex?: number;
}): Promise<string> {
  return runPreview(opts);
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
