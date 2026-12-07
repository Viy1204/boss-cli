import type { Page } from 'puppeteer-core';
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
/** Boss 列表容器 `.user-list.b-scroll-stable` 使用 `overflow-y: hidden` 加自绘滚动条，因此用 `overflowY !== "visible"` 识别 */
export declare const FIND_CHAT_LIST_SCROLLER_JS = "const findChatListScroller = (startEl) => {\n  const first = startEl || document.querySelector(\".geek-item-wrap\") || document.querySelector(\".geek-item\");\n  let node = first ? first.parentElement : null;\n  while (node) {\n    const overflowY = window.getComputedStyle(node).overflowY;\n    if (\n      overflowY !== \"visible\" &&\n      node.scrollHeight > node.clientHeight + 2 &&\n      node.clientHeight > 100\n    ) {\n      return node;\n    }\n    node = node.parentElement;\n  }\n  return null;\n};";
/** 未读角标解析：数字优先且 >0；否则含「新」至少计 1 */
export declare const UNREAD_BADGE_COUNT_JS = "const unreadCountFromBadgeText = (badgeText) => {\n  const text = badgeText.replace(/\\s+/g, \" \").trim();\n  const count = parseInt(text.replace(/\\D/g, \"\"), 10) || 0;\n  if (count > 0) return count;\n  return text.includes(\"\u65B0\") ? 1 : 0;\n};";
export declare function ensureChatListReady(page: Page, filter?: 'all' | 'unread', tab?: ChatListTab): Promise<void>;
export declare function collectCandidateList(page: Page, mode?: ListFetchMode): Promise<CollectedCandidateList>;
export declare function formatCandidateListOutput(collected: CollectedCandidateList, opts?: ListCandidatesOptions): string;
export declare function runGetCandidateList(opts?: ListCandidatesOptions): Promise<string>;
//# sourceMappingURL=list.d.ts.map