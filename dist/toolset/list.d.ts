import type { Page } from 'puppeteer-core';
import type { CommandExecutionResult } from '../common/errors.js';
export declare const CHAT_LIST_TABS: readonly ["全部", "新招呼", "沟通中", "已约面"];
export type ChatListTab = (typeof CHAT_LIST_TABS)[number];
export type ListFetchMode = {
    kind: 'window';
} | {
    kind: 'limit';
    limit: number;
} | {
    kind: 'all';
};
export type ListCandidatesOptions = {
    unreadOnly?: boolean;
    mode?: ListFetchMode;
    tab?: ChatListTab;
};
export type CandidateItem = {
    id: string;
    name: string;
    job: string;
    time: string;
    message: string;
    unreadCount: number;
};
export type ListCollectStopReason = 'window' | 'end' | 'limit' | 'max-rounds';
export type CollectedCandidateList = {
    items: CandidateItem[];
    stopReason: ListCollectStopReason;
    hasMoreInScroller: boolean;
};
export declare function parseChatListTab(raw: string): ChatListTab | null;
export declare const FIND_CHAT_LIST_SCROLLER_JS = "const findChatListScroller = (startEl) => {\n  const first = startEl || document.querySelector(\".geek-item-wrap\") || document.querySelector(\".geek-item\");\n  let node = first ? first.parentElement : null;\n  while (node) {\n    const overflowY = window.getComputedStyle(node).overflowY;\n    if (\n      overflowY !== \"visible\" &&\n      node.scrollHeight > node.clientHeight + 2 &&\n      node.clientHeight > 100\n    ) {\n      return node;\n    }\n    node = node.parentElement;\n  }\n  return null;\n};";
export declare const UNREAD_BADGE_COUNT_JS = "const unreadCountFromBadgeText = (badgeText) => {\n  const text = badgeText.replace(/\\s+/g, \" \").trim();\n  const count = parseInt(text.replace(/\\D/g, \"\"), 10) || 0;\n  if (count > 0) return count;\n  return text.includes(\"\u65B0\") ? 1 : 0;\n};";
export declare function ensureChatListReady(page: Page, filter?: 'all' | 'unread', tab?: ChatListTab): Promise<void>;
export declare function collectCandidateList(page: Page, mode?: ListFetchMode): Promise<CollectedCandidateList>;
export declare function formatCandidateListOutput(collected: CollectedCandidateList, opts?: ListCandidatesOptions): string;
export type ListCandidatesData = {
    tab: ChatListTab | null;
    unreadOnly: boolean;
    mode: ListFetchMode;
    totalCount: number;
    unreadCount: number;
    count: number;
    stopReason: ListCollectStopReason;
    hasMore: boolean;
    candidates: Array<CandidateItem & {
        index: number;
    }>;
};
export declare function buildCandidateListData(collected: CollectedCandidateList, opts?: ListCandidatesOptions): ListCandidatesData;
export declare function runGetCandidateListResult(opts?: ListCandidatesOptions): Promise<CommandExecutionResult<ListCandidatesData>>;
export declare function runGetCandidateList(opts?: ListCandidatesOptions): Promise<string>;
//# sourceMappingURL=list.d.ts.map