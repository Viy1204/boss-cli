import {
  GREET_PAYWALL_WAIT_MAX_MS,
  resumeHeight,
  setTempHeight,
  sleepRandom,
  snapshotBossPageViewport,
} from '../browser/index.js';
import { closeBossModalIfPresent, waitAndCloseBossModalIfPresent } from '../common/boss_modal.js';
import {
  closeBossPaywallPopupIfPresent,
  createPaywallBlockedError,
  inspectBossPaywallPopupIfPresent,
  waitForBossPaywallPopup,
} from '../common/boss_paywall_popup.js';
import { withBossSessionPage } from '../common/boss_session_page.js';
import { isTypedBossError, type CommandExecutionResult } from '../common/errors.js';
import {
  clickGreetDeepSearch,
  ensureInDeepSearchPage,
  isBossChatAiFormUrl,
  readDeepSearchGeekList,
  renderGeekListSection,
  selectAiFormJob,
} from './deep-search.js';
import {
  clickGreet,
  assertRecommendPageReady,
  markGreetProduced,
  readRecommendList,
  renderRecommendList,
  selectRecommendJob,
} from './recommend.js';
import {
  greetSearchPoolOnPageResult,
  isBossChatSearchUrl,
  type SearchPoolGreetData,
} from './normal-search.js';
import type { Page } from 'puppeteer-core';

const RECOMMEND_GREET_EXPAND_HEIGHT_PX = 3000;
const RECOMMEND_GREET_EXPAND_SETTLE_MS = { min: 600, max: 1400 } as const;

const GREET_MODAL_CLEANUP_WAIT_MAX_MS = 4000;

async function assertNoGreetPaywallPopup(page: Page): Promise<void> {
  if (await waitForBossPaywallPopup(page, GREET_PAYWALL_WAIT_MAX_MS)) {
    const paywall = await inspectBossPaywallPopupIfPresent(page, 'greet');
    await closeBossPaywallPopupIfPresent(page);
    throw createPaywallBlockedError(
      paywall,
      '页面出现 VIP/付费购买弹层，打招呼可能需开通权益或充值直豆。',
    );
  }
}

async function cleanupGreetModalIfPresent(page: Page): Promise<void> {
  await waitAndCloseBossModalIfPresent(page, GREET_MODAL_CLEANUP_WAIT_MAX_MS);
}

export type GreetOptions = {
  snapshotRef?: string;
  candidateTarget: string;
  jobKeyword?: string;
  index?: number;
  dryRun?: boolean;
};

export type GreetData =
  | SearchPoolGreetData
  | {
      source: 'recommend' | 'deep-search';
      status: 'submitted_unverified';
      deliveryConfirmed: false;
      feeConfirmed: false;
      selectedJob: string;
      candidateTarget: string;
      message: string;
    };

export async function runRecommendGreetResult(
  options: GreetOptions,
): Promise<CommandExecutionResult<GreetData>> {
  const t = options.candidateTarget.trim();
  if (!t && options.index === undefined) {
    throw new Error('请提供打招呼目标（姓名），或在搜索池用 --index <序号> --snapshot-ref <引用>。');
  }
  try {
    return await withBossSessionPage((page) => greetOnPageResult(page, options), { ensureChatShell: false, ensureMenuList: false, retryOnContextDestroyed: false });
  } catch (e) {
    if (isTypedBossError(e)) {
      throw e;
    }
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(`执行打招呼失败：${message}`, { cause: e });
  }
}

export async function runRecommendGreet(options: GreetOptions): Promise<string> {
  return (await runRecommendGreetResult(options)).text;
}

export async function greetOnPageResult(
  page: Page,
  options: GreetOptions,
): Promise<CommandExecutionResult<GreetData>> {
  const t = options.candidateTarget.trim();
  const kw = (options.jobKeyword ?? '').trim();
  const url = page.url();
  if (options.dryRun && !isBossChatSearchUrl(url)) {
    throw new Error(`--dry-run 仅支持搜索池 /web/chat/search；当前 URL：${url}。未点击任何按钮。`);
  }
  if ((options.snapshotRef !== undefined || options.index !== undefined) && !isBossChatSearchUrl(url)) {
    throw new Error('搜索池定位参数不能用于其他页面；未点击任何按钮。');
  }
  if (isBossChatSearchUrl(url)) {
    return greetSearchPoolOnPageResult(page, {
      index: options.index,
      snapshotRef: options.snapshotRef,
      target: t || undefined,
      jobKeyword: kw || undefined,
      dryRun: options.dryRun === true,
    });
  }
  await closeBossModalIfPresent(page);
  if (!t) {
    throw new Error('请提供打招呼目标（姓名）。');
  }
  if (isBossChatAiFormUrl(url)) {
    await ensureInDeepSearchPage(page);
    let jobLabel = '默认';
    let jobLine = '';
    if (kw) {
      const label = await selectAiFormJob(page, kw);
      await ensureInDeepSearchPage(page);
      jobLabel = label;
      jobLine = `当前岗位：${label}`;
    }
    const greetResult = await clickGreetDeepSearch(page, t);
    await assertNoGreetPaywallPopup(page);
    await sleepRandom(380, 1000);
    const after = await readDeepSearchGeekList(page);
    await cleanupGreetModalIfPresent(page);
    const lines = [greetResult.message];
    if (jobLine) {
      lines.unshift(jobLine);
    }
    lines.push('', '当前深度搜索列表：', renderGeekListSection('深度搜索匹配结果', after));
    return {
      text: lines.join('\n'),
      data: {
        source: 'deep-search',
        status: 'submitted_unverified',
        deliveryConfirmed: false,
        feeConfirmed: false,
        selectedJob: jobLabel,
        candidateTarget: t,
        message: greetResult.message,
      },
    };
  }

  const frame = await assertRecommendPageReady(page, '打招呼');
  const selectedJob = await selectRecommendJob(frame, kw);
  const jobLine = selectedJob ? `当前岗位：${selectedJob}` : '当前岗位：默认';
  const savedViewport = await snapshotBossPageViewport(page);
  try {
    await setTempHeight(page, savedViewport, RECOMMEND_GREET_EXPAND_HEIGHT_PX);
    await sleepRandom(
      RECOMMEND_GREET_EXPAND_SETTLE_MS.min,
      RECOMMEND_GREET_EXPAND_SETTLE_MS.max,
    );
    const before = await readRecommendList(frame);
    const greetResult = await clickGreet(frame, t);
    await assertNoGreetPaywallPopup(page);
    await sleepRandom(380, 1000);
    const after = await readRecommendList(frame);
    markGreetProduced(before, after);
    await cleanupGreetModalIfPresent(page);
    return {
      text: [jobLine, greetResult.message, '', '当前推荐列表（来源分组）：', renderRecommendList(after)].join('\n'),
      data: {
        source: 'recommend',
        status: 'submitted_unverified',
        deliveryConfirmed: false,
        feeConfirmed: false,
        selectedJob: selectedJob || '默认',
        candidateTarget: t,
        message: greetResult.message,
      },
    };
  } finally {
    await resumeHeight(page, savedViewport);
  }
}

export async function greetOnPage(page: Page, options: GreetOptions): Promise<string> {
  return (await greetOnPageResult(page, options)).text;
}
