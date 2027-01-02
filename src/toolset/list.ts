import type { Page } from 'puppeteer-core';
import {
  LIST_FILTER_GAP_MS,
  LIST_LAZY_LOAD_WAIT_MS,
  LIST_MIN_BEFORE_READY_MS,
  LIST_POLL_MS,
  OPEN_CHAT_SCROLL_GAP_MS,
  sleepRandom,
} from '../browser/index.js';
import { BOSS_CHAT_INDEX_URL, isBossChatIndexUrl } from '../common/auth.js';
import { ensurePage } from '../common/ensure_page.js';
import {
  assertNoPageRisk,
  getBossPageRiskState,
  withBossSessionPage,
} from '../common/boss_session_page.js';
import type { CommandExecutionResult } from '../common/errors.js';

export const CHAT_LIST_TABS = ['全部', '新招呼', '沟通中', '已约面'] as const;
export type ChatListTab = (typeof CHAT_LIST_TABS)[number];

export type ListFetchMode =
  | { kind: 'window' }
  | { kind: 'limit'; limit: number }
  | { kind: 'all' };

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

export function parseChatListTab(raw: string): ChatListTab | null {
  const trimmed = raw.trim();
  return (CHAT_LIST_TABS as readonly string[]).includes(trimmed)
    ? (trimmed as ChatListTab)
    : null;
}

const MAX_LIST_SCROLL_ROUNDS = 300;

export const FIND_CHAT_LIST_SCROLLER_JS = `const findChatListScroller = (startEl) => {
  const first = startEl || document.querySelector(".geek-item-wrap") || document.querySelector(".geek-item");
  let node = first ? first.parentElement : null;
  while (node) {
    const overflowY = window.getComputedStyle(node).overflowY;
    if (
      overflowY !== "visible" &&
      node.scrollHeight > node.clientHeight + 2 &&
      node.clientHeight > 100
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
};`;

export const UNREAD_BADGE_COUNT_JS = `const unreadCountFromBadgeText = (badgeText) => {
  const text = badgeText.replace(/\\s+/g, " ").trim();
  const count = parseInt(text.replace(/\\D/g, ""), 10) || 0;
  if (count > 0) return count;
  return text.includes("新") ? 1 : 0;
};`;

const TOP_CATEGORY_TAB_UTILS_JS = `
  const normalizeTopTabLabel = (v) =>
    (v ?? "").replace(/\\s+/g, "").replace(/[（(]\\d+\\+?[)）]$/, "");
  const isTopTabSelected = (el) => {
    if (!el) return false;
    const cls = String(el.className || "");
    return (
      /active|selected|current|checked/.test(cls) ||
      el.getAttribute("aria-selected") === "true"
    );
  };
  const getTopTabItems = () => {
    const container = document.querySelector(".chat-label .label-list");
    if (!container) return { container: null, items: [] };
    return {
      container,
      items: Array.from(container.querySelectorAll(".chat-label-item")),
    };
  };
`;

async function waitForCandidateListSettled(
  page: Page,
  opts: { timeoutMs: number; pollMsMin: number; pollMsMax: number; minMsBeforeReady: number },
): Promise<void> {
  const start = Date.now();
  let prevKey: string | null = null;
  let stable = 0;
  let lastCount = 0;
  while (Date.now() - start < opts.timeoutMs) {
    const snapshot = (await page.evaluate(
      `(() => {
        const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
        return Array.from(document.querySelectorAll(".geek-item")).map((el) => [
          norm(el.querySelector(".geek-name")?.textContent),
          norm(el.querySelector(".badge-count")?.textContent),
        ]);
      })()`,
    )) as Array<[string, string]>;
    lastCount = snapshot.length;
    const key = JSON.stringify(snapshot);
    if (key === prevKey) {
      stable++;
    } else {
      prevKey = key;
      stable = 1;
    }
    if (Date.now() - start >= opts.minMsBeforeReady && stable >= 2) {
      return;
    }
    await sleepRandom(opts.pollMsMin, opts.pollMsMax);
  }
  throw new Error(
    `候选人列表在 ${opts.timeoutMs}ms 内未稳定（仍在变化），拒绝读取未就绪数据。最后快照行数：${lastCount}`,
  );
}

async function waitForTopCategoryTabSelected(page: Page, label: ChatListTab): Promise<void> {
  const labelLiteral = JSON.stringify(label);
  await page.waitForFunction(
    `(() => {
      ${TOP_CATEGORY_TAB_UTILS_JS}
      const targetLabel = ${labelLiteral};
      const { items } = getTopTabItems();
      const target = items.find((el) => normalizeTopTabLabel(el.textContent) === targetLabel);
      return isTopTabSelected(target);
    })()`,
    { timeout: 8_000, polling: 100 },
  );
}

async function ensureTopCategoryTab(page: Page, tab?: ChatListTab): Promise<void> {
  const targetTab: ChatListTab = tab ?? '全部';
  const required = tab !== undefined;

  if (required) {
    try {
      await page.waitForFunction(
        `(() => {
          ${TOP_CATEGORY_TAB_UTILS_JS}
          const { container, items } = getTopTabItems();
          return !!container && items.length > 0;
        })()`,
        { timeout: 8_000, polling: 100 },
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/timeout|waiting failed/i.test(msg)) {
        throw new Error(`未找到顶部沟通分类栏（.chat-label .label-list），无法切换到分类「${targetTab}」。`);
      }
      throw e;
    }
  }

  const clicked = (await page.evaluate(`(() => {
    ${TOP_CATEGORY_TAB_UTILS_JS}
    const targetLabel = ${JSON.stringify(targetTab)};
    const required = ${JSON.stringify(required)};
    const { container, items } = getTopTabItems();
    if (!container || items.length === 0) {
      if (required) {
        throw new Error("未找到顶部沟通分类栏（.chat-label .label-list）");
      }
      return false;
    }
    const target = items.find((el) => normalizeTopTabLabel(el.textContent) === targetLabel);
    if (!target) {
      if (!required) return false;
      const available = items.map((el) => normalizeTopTabLabel(el.textContent)).filter(Boolean).join("、");
      throw new Error("未找到顶部沟通分类「" + targetLabel + "」；当前分类：" + (available || "空"));
    }
    if (isTopTabSelected(target)) {
      return false;
    }
    target.click();
    return true;
  })()`)) as boolean;

  if (clicked) {
    await sleepRandom(LIST_FILTER_GAP_MS.min, LIST_FILTER_GAP_MS.max);
    await waitForTopCategoryTabSelected(page, targetTab);
  }
}

async function clickChatFilterTab(page: Page, label: string): Promise<void> {
  const labelLiteral = JSON.stringify(label);
  await page.evaluate(`(() => {
    const targetText = ${labelLiteral};
    const container = document.querySelector(".chat-message-filter-left");
    if (!container) {
      throw new Error("未找到聊天筛选容器：.chat-message-filter-left");
    }
    const spans = Array.from(container.querySelectorAll("span"));
    const norm = (v) => (v ?? "").replace(/\\s+/g, "");
    const target = spans.find((el) => norm(el.textContent).includes(targetText));
    if (!target) {
      const labels = spans.map((el) => norm(el.textContent)).filter(Boolean).join(",");
      throw new Error("未找到聊天筛选项：" + targetText + "；当前筛选项：" + (labels || "空"));
    }
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    target.click();
  })()`);
}

async function waitForChatFilterTabSelected(page: Page, label: string): Promise<void> {
  const labelLiteral = JSON.stringify(label);
  await page.waitForFunction(
    `(() => {
      const targetText = ${labelLiteral};
      const container = document.querySelector(".chat-message-filter-left");
      if (!container) return false;
      const norm = (v) => (v ?? "").replace(/\\s+/g, "");
      const tabs = Array.from(container.querySelectorAll("span"));
      const tab = tabs.find((el) => norm(el.textContent).includes(targetText));
      if (!tab) return false;
      const cls = String(tab.className || "");
      const selectedByClass = /active|selected|current|checked/.test(cls);
      const selectedByAria = tab.getAttribute("aria-selected") === "true";
      const selectedByAncestor = !!tab.closest(".active, .selected, .current, .checked");
      return selectedByClass || selectedByAria || selectedByAncestor;
    })()`,
    { timeout: 8_000, polling: 100 },
  );
}

export async function ensureChatListReady(
  page: Page,
  filter: 'all' | 'unread' = 'all',
  tab?: ChatListTab,
): Promise<void> {
  await ensurePage(page, {
    name: '沟通列表页',
    targetUrl: BOSS_CHAT_INDEX_URL,
    matches: isBossChatIndexUrl,
  });

  await page.waitForFunction(
    `(() => {
      const filter = document.querySelector(".chat-message-filter-left");
      if (!filter) return false;
      const tabs = Array.from(filter.querySelectorAll("span"));
      return tabs.length >= 2;
    })()`,
    { timeout: 15_000, polling: 100 },
  );

  await ensureTopCategoryTab(page, tab);

  const filterLabel = filter === 'unread' ? '未读' : '全部';
  await clickChatFilterTab(page, filterLabel);
  await sleepRandom(LIST_FILTER_GAP_MS.min, LIST_FILTER_GAP_MS.max);
  await waitForChatFilterTabSelected(page, filterLabel);

  await page.evaluate(`(() => {
    ${FIND_CHAT_LIST_SCROLLER_JS}
    const scroller = findChatListScroller();
    if (scroller && scroller.scrollTop > 0) {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event("scroll"));
    }
  })()`);

  await waitForCandidateListSettled(page, {
    timeoutMs: 18_000,
    pollMsMin: LIST_POLL_MS.min,
    pollMsMax: LIST_POLL_MS.max,
    minMsBeforeReady: LIST_MIN_BEFORE_READY_MS,
  });
}

type DomListSnapshot = {
  rows: CandidateItem[];
  hasScroller: boolean;
  atEnd: boolean;
};

async function readDomListSnapshot(page: Page): Promise<DomListSnapshot> {
  return (await page.evaluate(`(() => {
    ${UNREAD_BADGE_COUNT_JS}
    ${FIND_CHAT_LIST_SCROLLER_JS}
    const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
    const rows = Array.from(document.querySelectorAll(".geek-item")).map((el) => {
      const id = (el.getAttribute("data-id") ?? "").trim();
      const name = norm(el.querySelector(".geek-name")?.textContent);
      const job = norm(el.querySelector(".source-job")?.textContent);
      const time = norm(el.querySelector(".time")?.textContent);
      const message = norm(el.querySelector(".push-text")?.textContent);
      const badge = el.querySelector(".badge-count");
      const unreadCount = unreadCountFromBadgeText(norm(badge?.textContent));
      return { id, name, job, time, message, unreadCount };
    });
    const scroller = findChatListScroller();
    const hasScroller = !!scroller;
    const atEnd = hasScroller ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 : true;
    return { rows, hasScroller, atEnd };
  })()`)) as DomListSnapshot;
}

function mergeCandidateRows(seen: Map<string, CandidateItem>, rows: CandidateItem[]): number {
  let added = 0;
  for (const item of rows) {
    if (!item.name) continue;
    const key = item.id
      ? `id:${item.id}`
      : `text:${item.name}\0${item.job}\0${item.time}\0${item.message}`;
    const prev = seen.get(key);
    if (prev) {
      if (item.unreadCount > prev.unreadCount) {
        prev.unreadCount = item.unreadCount;
      }
    } else {
      seen.set(key, item);
      added += 1;
    }
  }
  return added;
}

export async function collectCandidateList(
  page: Page,
  mode: ListFetchMode = { kind: 'window' },
): Promise<CollectedCandidateList> {
  const seen = new Map<string, CandidateItem>();

  if (mode.kind === 'window') {
    const snap = await readDomListSnapshot(page);
    mergeCandidateRows(seen, snap.rows);
    return {
      items: Array.from(seen.values()),
      stopReason: 'window',
      hasMoreInScroller: snap.hasScroller && !snap.atEnd,
    };
  }

  let lastHasMoreInScroller = false;
  let stuckRounds = 0;

  const endResult = (): CollectedCandidateList => ({
    items: Array.from(seen.values()),
    stopReason: 'end',
    hasMoreInScroller: false,
  });

  try {
    for (let round = 0; round < MAX_LIST_SCROLL_ROUNDS; round++) {
      assertNoPageRisk(page);
      const snap = await readDomListSnapshot(page);
      lastHasMoreInScroller = snap.hasScroller && !snap.atEnd;
      const addedThisRound = mergeCandidateRows(seen, snap.rows);

      if (mode.kind === 'limit' && seen.size > mode.limit) {
        return {
          items: Array.from(seen.values()).slice(0, mode.limit),
          stopReason: 'limit',
          hasMoreInScroller: true,
        };
      }

      if (!snap.hasScroller) {
        return endResult();
      }

      const scrollState = (await page.evaluate(`(() => {
        ${FIND_CHAT_LIST_SCROLLER_JS}
        const scroller = findChatListScroller();
        if (!scroller) return { hasScroller: false, moved: false, atEnd: true };
        const prev = scroller.scrollTop;
        const step = Math.max(160, Math.floor(scroller.clientHeight * 0.8));
        scroller.scrollTop = Math.min(scroller.scrollTop + step, scroller.scrollHeight);
        const moved = scroller.scrollTop !== prev;
        if (moved) {
          scroller.dispatchEvent(new Event("scroll"));
        }
        const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
        return { hasScroller: true, moved, atEnd };
      })()`)) as { hasScroller: boolean; moved: boolean; atEnd: boolean };

      lastHasMoreInScroller = scrollState.hasScroller && !scrollState.atEnd;

      if (!scrollState.hasScroller) {
        return endResult();
      }

      if (!scrollState.moved && addedThisRound === 0) {
        stuckRounds += 1;
        if (stuckRounds >= 3) {
          return endResult();
        }
      } else {
        stuckRounds = 0;
      }

      if (scrollState.atEnd) {
        await sleepRandom(LIST_LAZY_LOAD_WAIT_MS.min, LIST_LAZY_LOAD_WAIT_MS.max);
      }
      await sleepRandom(OPEN_CHAT_SCROLL_GAP_MS.min, OPEN_CHAT_SCROLL_GAP_MS.max);
    }

    return {
      items: Array.from(seen.values()),
      stopReason: 'max-rounds',
      hasMoreInScroller: lastHasMoreInScroller,
    };
  } finally {
    if (!page.isClosed() && !getBossPageRiskState(page)) {
      await page
        .evaluate(
          `(() => {
            ${FIND_CHAT_LIST_SCROLLER_JS}
            const scroller = findChatListScroller();
            if (scroller && scroller.scrollTop > 0) {
              scroller.scrollTop = 0;
              scroller.dispatchEvent(new Event("scroll"));
            }
          })()`,
        )
        .catch(() => {});
    }
  }
}

export function formatCandidateListOutput(
  collected: CollectedCandidateList,
  opts: ListCandidatesOptions = {},
): string {
  const unreadOnly = opts.unreadOnly === true;
  const mode = opts.mode ?? { kind: 'window' };
  const candidates = collected.items;
  const withUnread = candidates.filter((it) => it.unreadCount > 0).length;
  const visible = unreadOnly
    ? candidates.filter((it) => it.unreadCount > 0)
    : candidates;

  const lines = visible.map((it, idx) => {
    const base = `${idx + 1}. ${it.name}${it.job ? `｜${it.job}` : ''}`;
    const meta = [
      it.unreadCount > 0 ? `未读:${it.unreadCount}` : '',
      it.time ? `时间:${it.time}` : '',
      it.message ? `消息:${it.message}` : '',
    ]
      .filter(Boolean)
      .join('｜');
    return meta ? `${base}｜${meta}` : base;
  });
  const previewText =
    lines.length > 0 ? `候选人明细：\n${lines.join('\n')}` : '候选人明细：暂无。';

  let header: string;
  if (mode.kind === 'window' && !opts.tab) {
    header = unreadOnly
      ? `未读筛选：共 ${visible.length} 人（从全量列表按未读角标筛选）。`
      : `沟通列表共 ${candidates.length} 人，其中 ${withUnread} 人有未读消息。`;
  } else if (mode.kind === 'window' && opts.tab) {
    const windowHint = collected.hasMoreInScroller
      ? '当前仅读取首屏窗口，如需完整列表可用 --all 或 --limit <数量>'
      : '已读完当前分类';
    header = unreadOnly
      ? `未读筛选（${opts.tab}）：共 ${visible.length} 人（当前首屏窗口共 ${candidates.length} 人，${windowHint}，按未读角标筛选）。`
      : `沟通列表（${opts.tab}）共 ${candidates.length} 人，其中 ${withUnread} 人有未读消息（${windowHint}）。`;
  } else {
    const scope = opts.tab ? `（${opts.tab}）` : '';
    let status: string;
    if (collected.stopReason === 'end') {
      status = `已读取全部 ${candidates.length} 人，已到底`;
    } else if (collected.stopReason === 'limit' && mode.kind === 'limit') {
      status = `已读取 ${candidates.length} 人，按 --limit ${mode.limit} 截断（仍有更多未读入）`;
    } else {
      status = `已读取 ${candidates.length} 人，达到安全滚动上限截断（仍有更多未读入）`;
    }
    header = unreadOnly
      ? `未读筛选${scope}：共 ${visible.length} 人（${status}，按未读角标筛选）。`
      : `沟通列表${scope}共 ${candidates.length} 人，其中 ${withUnread} 人有未读消息（${status}）。`;
  }

  return [header, previewText].filter(Boolean).join('\n');
}

export type ListCandidatesData = {
  tab: ChatListTab | null;
  unreadOnly: boolean;
  mode: ListFetchMode;
  totalCount: number;
  unreadCount: number;
  count: number;
  stopReason: ListCollectStopReason;
  hasMore: boolean;
  candidates: Array<CandidateItem & { index: number }>;
};

export function buildCandidateListData(
  collected: CollectedCandidateList,
  opts: ListCandidatesOptions = {},
): ListCandidatesData {
  const unreadOnly = opts.unreadOnly === true;
  const mode = opts.mode ?? { kind: 'window' };
  const candidates = collected.items;
  const unreadCount = candidates.filter((it) => it.unreadCount > 0).length;
  const visible = unreadOnly
    ? candidates.filter((it) => it.unreadCount > 0)
    : candidates;
  const hasMore =
    mode.kind === 'window'
      ? collected.hasMoreInScroller
      : collected.stopReason !== 'end';
  return {
    tab: opts.tab ?? null,
    unreadOnly,
    mode,
    totalCount: candidates.length,
    unreadCount,
    count: visible.length,
    stopReason: collected.stopReason,
    hasMore,
    candidates: visible.map((item, idx) => ({
      index: idx + 1,
      ...item,
    })),
  };
}

export async function runGetCandidateListResult(
  opts: ListCandidatesOptions = {},
): Promise<CommandExecutionResult<ListCandidatesData>> {
  const mode = opts.mode ?? { kind: 'window' };

  try {
    return await withBossSessionPage(async (page) => {
      await ensureChatListReady(page, 'all', opts.tab);
      const collected = await collectCandidateList(page, mode);
      return {
        text: formatCandidateListOutput(collected, opts),
        data: buildCandidateListData(collected, opts),
      };
    });
  } catch (e) {
    if (e instanceof Error) {
      throw e;
    }
    throw new Error(`获取候选人列表失败：${String(e)}`);
  }
}

export async function runGetCandidateList(
  opts: ListCandidatesOptions = {},
): Promise<string> {
  return (await runGetCandidateListResult(opts)).text;
}
