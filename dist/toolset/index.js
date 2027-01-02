import { runLogin } from './login.js';
import { CHAT_LIST_TABS, parseChatListTab, runGetCandidateList, runGetCandidateListResult, } from './list.js';
import { runListOpenPositions, runListOpenPositionsResult, } from './jd.js';
import { runOpenCandidateChat, runOpenCandidateChatByIndex, runOpenCandidateChatByIndexResult, runOpenCandidateChatResult, } from './chat.js';
import { runChatActionOnCurrentConversation, runChatActionOnCurrentConversationResult, } from './action.js';
import { runSendChatMessage, runSendChatMessageResult, } from './send.js';
import { withBossSessionPage } from '../common/boss_session_page.js';
import { runBossSearch, runBossSearchSet } from './deep-search.js';
import { runNormalSearch, runNormalSearchResult, } from './normal-search.js';
export { SEARCH_EXCLUSION_FILTERS, parseFilterLabels, normalizeFilterLabel, parseRangeArg, expTokenToIndex, degreeTokenToIndex, degreeSliderLabel, expSliderLabel, ageTokenToLabel, defaultSearchCityFromEnv, } from './normal-search.js';
export { runReload } from './reload.js';
export { runFavorite, runFavoriteResult } from './favorite.js';
import { runRecommend, runRecommendResult } from './recommend.js';
import { runPreview, runPreviewResult } from './preview.js';
import { runRecommendGreet, runRecommendGreetResult } from './greet.js';
export { CHAT_LIST_TABS, parseChatListTab, };
export async function implLogin() {
    return runLogin();
}
export async function implListCandidatesResult(opts = {}) {
    return runGetCandidateListResult(opts);
}
export async function implListCandidates(opts = {}) {
    return runGetCandidateList(opts);
}
export async function implListUnreadCandidatesResult(opts = {}) {
    return runGetCandidateListResult({ ...opts, unreadOnly: true });
}
export async function implListUnreadCandidates(opts = {}) {
    return runGetCandidateList({ ...opts, unreadOnly: true });
}
export async function implOpenChatResult(candidateName, exact) {
    return withBossSessionPage(async (page) => runOpenCandidateChatResult(page, candidateName, exact));
}
export async function implOpenChat(candidateName, exact) {
    return withBossSessionPage(async (page) => runOpenCandidateChat(page, candidateName, exact));
}
export async function implOpenChatByIndexResult(params) {
    return withBossSessionPage(async (page) => runOpenCandidateChatByIndexResult(page, {
        index: params.index,
        filter: params.unreadOnly ? 'unread' : 'all',
        expectedName: params.expectedName,
        exact: params.exact,
    }));
}
export async function implOpenChatByIndex(params) {
    return withBossSessionPage(async (page) => runOpenCandidateChatByIndex(page, {
        index: params.index,
        filter: params.unreadOnly ? 'unread' : 'all',
        expectedName: params.expectedName,
        exact: params.exact,
    }));
}
export async function implChatActionResult(params) {
    return withBossSessionPage(async (page) => runChatActionOnCurrentConversationResult(page, params));
}
export async function implChatAction(params) {
    return withBossSessionPage(async (page) => runChatActionOnCurrentConversation(page, params));
}
export async function implSendMessageResult(params) {
    return runSendChatMessageResult({
        text: params.text || undefined,
        requestResume: params.requestResume,
    });
}
export async function implSendMessage(params) {
    return runSendChatMessage({
        text: params.text || undefined,
        requestResume: params.requestResume,
    });
}
export async function implListPositionsResult() {
    return runListOpenPositionsResult();
}
export async function implListPositions() {
    return runListOpenPositions();
}
export async function implListPositionsWithOptionsResult(opts) {
    return runListOpenPositionsResult({
        detail: opts.detail,
        detailName: opts.name,
    });
}
export async function implListPositionsWithOptions(opts) {
    return runListOpenPositions({
        detail: opts.detail,
        detailName: opts.name,
    });
}
export async function implBossSearch(opts = {}) {
    return runBossSearch(opts);
}
export async function implNormalSearchResult(opts = {}) {
    return runNormalSearchResult(opts);
}
export async function implNormalSearch(opts = {}) {
    return runNormalSearch(opts);
}
export async function implBossSearchSet(opts) {
    return runBossSearchSet(opts);
}
export async function implRecommendResult(jobKeyword) {
    return runRecommendResult(jobKeyword);
}
export async function implRecommend(jobKeyword) {
    return runRecommend(jobKeyword);
}
export async function implPreviewResult(opts) {
    return runPreviewResult(opts);
}
export async function implPreview(opts) {
    return runPreview(opts);
}
export async function implRecommendGreetResult(opts) {
    return runRecommendGreetResult(opts);
}
export async function implRecommendGreet(opts) {
    return runRecommendGreet(opts);
}
export { implSetBaiduCredentials } from './baidu_credentials.js';
//# sourceMappingURL=index.js.map