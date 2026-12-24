import { randomUUID } from 'node:crypto';
import { TimeoutError } from 'puppeteer-core';
import type { ElementHandle, Frame, HTTPRequest, HTTPResponse, Page } from 'puppeteer-core';
import { RESUME_PREVIEW_OPEN_GAP_MS, sleepRandom } from '../browser/index.js';
import { withBossSessionPage } from '../common/boss_session_page.js';
import {
  ACCOUNT_DIALOG_TITLE_PATTERN,
  CARD_DIALOG_CONFIRM_PATTERN,
  type GreetCardDialogState,
  type SearchPoolNoneDiagnostic,
  type SearchPoolPostClickApiTrace,
  type SearchPoolPostClickOutcome,
  type SearchPoolSelection,
  SEARCH_CANDIDATE_READER_SCRIPT,
  FLUSH_STALLED_VUE_LEAVE_HELPER,
  validateSearchSnapshotScript,
  cancelGreetCardDialog,
  closeSearchPoolOverlay,
  confirmGreetCardDialog,
  flushStalledSearchPoolTransitions,
  formatNoneDiagnostic,
  formatOverlayDiagnostic,
  isKnownGreetCardDialog,
  readGreetCardDialog,
  renderGreetCardDialog,
  sanitizeDiagnosticText,
  selectGreetCardDialogJob,
  snapshotVisibleSearchPoolOverlays,
  validatedSearchSelectionScript,
  waitForSearchPoolPostClickOutcome,
} from '../common/boss_greet_card_dialog.js';

/** 点「畅聊卡」后等确认弹层出现**并渲染完**（职位列表是异步拉的）的最长时间 */
const GREET_CARD_DIALOG_WAIT_MS = 12_000;
const SEARCH_FRAME_READY_TIMEOUT_MS = 18_000;
const JOB_SWITCH_SETTLE_MS = { min: 700, max: 1300 } as const;
/** 城市控件是输入即联想，等联想列表渲染；也顺带把连续点击拉开距离。 */
const CITY_SETTLE_MS = { min: 800, max: 1500 } as const;
/** 等城市联想列表出现的上限。异步拉取，固定 sleep 会偶发误报「没有联想结果」。 */
const CITY_SUGGEST_TIMEOUT_MS = 8_000;
/** 等筛选面板（学历/院校）重渲染完成的上限。选完城市后整块会重挂。 */
const FILTER_PANEL_TIMEOUT_MS = 10_000;
/** 学历 / 院校勾选之间的间隔，别连点。 */
const FILTER_SETTLE_MS = { min: 600, max: 1200 } as const;
/** 平台对「专业」的限制，弹层标题写死「最多选择10个」。 */
const MAJOR_MAX_SELECT = 10;
/** 滑块拖几次还没停在目标档位就认输报错，别无限纠偏。 */
const SLIDER_MAX_ATTEMPTS = 6;
/** 年龄下拉里「46岁+」这一项在 hidden 里存的哨兵值（实测）。 */
const AGE_PLUS_HIDDEN_VALUE = 10000;
/**
 * 页面上有两个 `.major-dialog`（专业、资格证书），没展开的那个 `display:none` 但仍在 DOM 里。
 * 所有弹层内的查找都得先挑出可见的那个，否则会操作到「资格证书」的控件上。
 */
const VISIBLE_MAJOR_DIALOG =
  'Array.from(document.querySelectorAll(".major-dialog")).find((el) => getComputedStyle(el).display !== "none")';
/**
 * 专业**联想结果**（打字之后出现的那一列），必须限定在 `.major-lists` 里。
 *
 * 弹层里还有一棵分类树（工学 / 经管类 / 教育学…），它的条目**用的是同一个
 * `li[ka="search_select_major"]`**。不限定的话，输入框一清空就会立刻匹配到分类树，
 * 「等联想结果出现」直接空转，读到的候选是上一轮的或者整棵树。
 */
const MAJOR_SUGGEST_ITEMS = `Array.from(${VISIBLE_MAJOR_DIALOG}?.querySelectorAll('.major-lists li[ka="search_select_major"]') ?? [])`;

/**
 * 默认搜索城市。**不硬编码深圳**——这个包是公开发布的，别人不一定在深圳；
 * 不设这个变量时完全不碰城市控件，行为与加本功能之前一致。
 */
export function defaultSearchCityFromEnv(): string {
  return process.env.BOSS_SEARCH_CITY?.trim() ?? '';
}

/**
 * 解析 `--school` / `--status` / `--major` 这类可多选参数的逗号分隔值。
 * 中英文逗号都收——中文输入法下顺手打出全角逗号太常见，
 * 因此而报「院校要求没有『统招本科,985院校』这一项」纯属自找麻烦。
 */
export function parseFilterLabels(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 「跳槽频率」的选项里有个 `时间≥1年`——`≥` 在键盘上打不出来。
 * 允许用户写 `>=`，映射到页面上的真实文案；其余一律按原样完全匹配。
 */
export function normalizeFilterLabel(raw: string): string {
  return raw.trim().replace(/>=/g, '≥');
}

/**
 * 拆 `--exp-range` / `--age-range` 的 `下限-上限`。
 * 半角/全角连字符和波浪号都收，理由同逗号：中文输入法下这几个键太容易打串。
 */
export function parseRangeArg(raw: string): { min: string; max: string } {
  const parts = raw
    .trim()
    .split(/[-－~～]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length !== 2) {
    throw new Error(`区间要写成「下限-上限」两段，收到「${raw}」。`);
  }
  return { min: parts[0], max: parts[1] };
}

/**
 * 经验滑块共 12 档，档位文案是实测出来的（拖到各个百分比读 tooltip）：
 * 1=在校/应届，2..11=「(档位-1)年」，12=10年以上。
 */
export const EXP_SLIDER_STOPS = 12;

export function expSliderLabel(index: number): string {
  if (index === 1) {
    return '在校/应届';
  }
  if (index === EXP_SLIDER_STOPS) {
    return '10年以上';
  }
  return `${index - 1}年`;
}

/**
 * 学历滑块共 7 档，档位文案同样是实测 tooltip 读出来的，**不是照学历常识排的**
 * （第 2 档是「中专/中技」不是「中专」，写错就永远匹配不上）。
 */
export const DEGREE_SLIDER_LABELS = [
  '初中及以下',
  '中专/中技',
  '高中',
  '大专',
  '本科',
  '硕士',
  '博士',
] as const;

export const DEGREE_SLIDER_STOPS = DEGREE_SLIDER_LABELS.length;

export function degreeSliderLabel(index: number): string {
  return DEGREE_SLIDER_LABELS[index - 1] ?? `第${index}档`;
}

/** 把 `--degree-range` 的一段转成滑块档位；只认页面上那七个文案。 */
export function degreeTokenToIndex(token: string): number {
  const t = token.trim();
  const i = DEGREE_SLIDER_LABELS.indexOf(t as (typeof DEGREE_SLIDER_LABELS)[number]);
  if (i < 0) {
    throw new Error(`学历区间只认：${DEGREE_SLIDER_LABELS.join('｜')}，收到「${token}」。`);
  }
  return i + 1;
}

/**
 * 把 `--exp-range` 的一段转成滑块档位。收 `应届`、`0`~`10`、`10+`。
 * 不认的值直接报错——猜错档位＝搜错人群，而且用户不会发现。
 */
export function expTokenToIndex(token: string): number {
  const t = token.trim();
  if (t === '应届' || t === '在校' || t === '在校/应届' || t === '0') {
    return 1;
  }
  if (t === '10+' || t === '10以上' || t === '10年以上') {
    return EXP_SLIDER_STOPS;
  }
  const years = Number(t.replace(/年$/, ''));
  if (!Number.isInteger(years) || years < 1 || years > 10) {
    throw new Error(`经验区间只认「应届」、1-10 的整数年、或「10+」，收到「${token}」。`);
  }
  return years + 1;
}

/** 把 `--age-range` 的一段转成年龄下拉里的文案。收 `16`~`46` 与 `46+`。 */
export function ageTokenToLabel(token: string): string {
  const t = token.trim();
  if (t === '46+' || t === '46以上' || t === '46岁+') {
    return '46岁+';
  }
  const age = Number(t.replace(/岁$/, ''));
  if (!Number.isInteger(age) || age < 16 || age > 46) {
    throw new Error(`年龄区间只认 16-46 的整数、或「46+」，收到「${token}」。`);
  }
  return `${age}岁`;
}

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

export function isBossChatSearchUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!u.hostname.includes('zhipin.com')) {
      return false;
    }
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return p === '/web/chat/search';
  } catch {
    return false;
  }
}

const VISIBLE_SEARCH_IFRAME_SCRIPT = `
  const searchIframes = Array.from(document.querySelectorAll('iframe[name="searchFrame"]')).filter(el => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    for (let node = el; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    }
    return true;
  });
  if (searchIframes.length > 1) throw new Error("存在多个可见搜索 iframe；无法可靠定位。");
  const iframe = searchIframes[0];
`;

async function getSearchFrame(page: Page): Promise<Frame> {
  const token = randomUUID();
  const binding = await page.evaluate(`(() => {
    ${VISIBLE_SEARCH_IFRAME_SCRIPT}
    const doc = iframe?.contentDocument;
    if (!doc) throw new Error("当前搜索 iframe 文档尚未就绪。");
    doc.defaultView.__bossCliSearchFrameBinding = ${JSON.stringify(token)};
    return { name: iframe.name, url: doc.location.href };
  })()`) as { name: string; url: string };
  const matches = page.frames().filter(frame => frame.name() === binding.name && frame.url() === binding.url);
  const verified: Frame[] = [];
  for (const frame of matches) {
    if (await frame.evaluate(`window.__bossCliSearchFrameBinding === ${JSON.stringify(token)}`)) verified.push(frame);
  }
  if (verified.length !== 1) throw new Error('搜索 iframe 与读取 frame 不匹配；停止操作。');
  return verified[0]!;
}

async function ensureSearchFrameReady(frame: Frame): Promise<void> {
  await frame.waitForFunction(
    `(() => {
      const input = document.querySelector(".search-input");
      if (!(input instanceof HTMLInputElement)) return false;
      const list = document.querySelector(".geek-list-wrap, .card-list");
      const hasCard = document.querySelectorAll(".geek-info-card").length > 0;
      const empty = document.querySelector(".empty-tips");
      return !!list || hasCard || !!empty;
    })()`,
    { timeout: SEARCH_FRAME_READY_TIMEOUT_MS, polling: 100 },
  );
}

async function invalidateSearchSnapshots(page: Page): Promise<void> {
  for (const frame of page.frames()) {
    if (frame.name() !== 'searchFrame') continue;
    await frame.evaluate('delete window.__bossCliSearchSnapshot');
  }
}

export async function ensureInNormalSearchPage(page: Page): Promise<Frame> {
  let stage = '搜索表单与当前 iframe 就绪';
  try {
    if (!isBossChatSearchUrl(page.url())) {
      stage = '侧栏进入 /web/chat/search';
      const clicked = await page.evaluate(`(() => {
        const link = document.querySelector('.menu-geeksearch a[ka="menu-geek-search"]');
        if (!(link instanceof HTMLElement)) throw new Error("未找到侧栏搜索入口；停止操作。");
        link.click();
        return true;
      })()`);
      if (!clicked) throw new Error('侧栏搜索入口点击失败；停止操作。');
      await page.waitForFunction('location.pathname === "/web/chat/search"', { timeout: SEARCH_FRAME_READY_TIMEOUT_MS, polling: 100 });
    }
    stage = '搜索表单与当前 iframe 就绪';
    return await settleNormalSearchFrame(page);
  } catch (error) {
    if (!(error instanceof TimeoutError)) throw error;
    throw new Error(`search 初始化超时（阶段：${stage}；当前页面：${page.url()}）。${error.message}\n请先在浏览器中确认登录和验证状态，再显式执行 boss reload；主壳刷新成功后重新执行原 boss search 命令。`, { cause: error });
  }
}

export type SearchExclusionFilterKey = 'excludeViewed' | 'excludeColleagueExchange';
export type SearchExclusionFilterSpec = {
  readonly key: SearchExclusionFilterKey;
  readonly flag: string;
  readonly ka: string;
  readonly label: string;
  readonly queryParam: string;
};
export const SEARCH_EXCLUSION_FILTERS: readonly SearchExclusionFilterSpec[] = [
  {
    key: 'excludeViewed',
    flag: '--exclude-viewed',
    ka: 'search_change_view_resume',
    label: '过滤近14天查看',
    queryParam: 'viewResume',
  },
  {
    key: 'excludeColleagueExchange',
    flag: '--exclude-colleague-exchange',
    ka: 'search_change_exchange_resume',
    label: '近30天未和同事交换简历',
    queryParam: 'exchangeResume',
  },
] as const;

export type ExpectedSearchState = {
  job?: string;
  keyword?: string;
  city?: string;
  excludeViewed?: boolean;
  excludeColleagueExchange?: boolean;
};
const selectedSearchJobs = new WeakMap<Page, { label: string; id: string }>();

export async function settleNormalSearchFrame(page: Page, expected: ExpectedSearchState = {}, phase: 'form' | 'results' = 'form'): Promise<Frame> {
  if (!isBossChatSearchUrl(page.url())) throw new Error('搜索期间页面已离开 /web/chat/search；停止操作。');
  await page.waitForFunction('!!document.querySelector(\'iframe[name="searchFrame"]\')', { timeout: SEARCH_FRAME_READY_TIMEOUT_MS, polling: 100 });
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: SEARCH_FRAME_READY_TIMEOUT_MS });
  const token = randomUUID();
  await page.waitForFunction(`(() => {
    if (location.pathname !== "/web/chat/search") throw new Error("搜索期间页面已离开搜索页；停止操作。");
    ${VISIBLE_SEARCH_IFRAME_SCRIPT}
    const doc = iframe?.contentDocument;
    if (!doc || !["interactive", "complete"].includes(doc.readyState)) return false;
    return (() => {
      const document = doc;
      ${SEARCH_CANDIDATE_READER_SCRIPT}
      const visible = el => {
        if (!el || el.getBoundingClientRect().width <= 0 || el.getBoundingClientRect().height <= 0) return false;
        for (let node = el; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        }
        return true;
      };
      if (!visible(iframe) || Array.from(document.querySelectorAll(".toast-con.toast-loading")).some(visible)) return false;
      const input = document.querySelector(".search-input");
      const job = norm(document.querySelector(".search-current-job")?.textContent);
      const active = document.querySelector('.search-job-list-C li[ka="search_select_job"].active');
      const activeJob = active?.querySelector(".job-name");
      const selectedJob = activeJob ? norm(activeJob.textContent) : norm(active?.textContent);
      const cityLabel = norm(document.querySelector(".city-wrap .city")?.textContent);
      const city = cityLabel === "城市" ? "" : cityLabel;
      const expected = ${JSON.stringify(expected)};
      const list = document.querySelector(".geek-list-wrap, .card-list");
      if (!input || !list || !job || selectedJob !== job) return false;
      if (expected.job !== undefined && job !== expected.job) return false;
      if (expected.keyword !== undefined && input.value !== expected.keyword) return false;
      if (expected.city !== undefined && city !== expected.city) return false;
      const cards = Array.from(document.querySelectorAll(".geek-info-card"));
      if (${phase === 'results'} && cards.length === 0 && !visible(document.querySelector(".empty-tips"))) return false;
      const signature = JSON.stringify({ job, keyword: input.value, city, candidates: ${phase === 'results'} ? cards.map(readCandidate) : [] });
      const previous = window.__bossCliSearchSettling;
      if (!previous || previous.token !== ${JSON.stringify(token)} || previous.doc !== doc || previous.signature !== signature) {
        window.__bossCliSearchSettling = { token: ${JSON.stringify(token)}, doc, signature, since: Date.now() };
        return false;
      }
      return Date.now() - previous.since >= 500;
    })();
  })()`, { timeout: SEARCH_FRAME_READY_TIMEOUT_MS, polling: 100 });
  if (!isBossChatSearchUrl(page.url())) throw new Error('搜索期间页面已离开 /web/chat/search；停止操作。');
  const frame = await getSearchFrame(page);
  const stillBound = await page.evaluate(`(() => {
    ${VISIBLE_SEARCH_IFRAME_SCRIPT}
    return iframe?.contentDocument === window.__bossCliSearchSettling?.doc;
  })()`);
  if (!stillBound || await getSearchFrame(page) !== frame) throw new Error('搜索结果 frame 已重建；请重新执行 boss search。');
  return frame;
}

export async function assertNormalSearchPageReadyForPreview(page: Page): Promise<Frame> {
  if (!isBossChatSearchUrl(page.url())) {
    throw new Error('当前不在常规搜索页（/web/chat/search），请先通过 boss search 进入。');
  }
  const frame = await getSearchFrame(page);
  await ensureSearchFrameReady(frame);
  return frame;
}

export async function runKeywordSearch(page: Page, frame: Frame, keyword: string, expected: ExpectedSearchState): Promise<{ frame: Frame; candidateIds: string[] }> {
  const selected = selectedSearchJobs.get(page);
  const jobId = expected.job === '不限职位' ? '' : selected && selected.label === expected.job ? selected.id : undefined;
  if (jobId === undefined) throw new Error('缺少当前已选岗位与请求 jobId 的绑定证据；停止关键词搜索。');
  const pending = new Set<HTTPRequest>();
  let resolveResult!: (value: HTTPResponse) => void;
  let rejectResult!: (error: Error) => void;
  const result = new Promise<HTTPResponse>((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
  const started = (request: HTTPRequest) => {
    const url = new URL(request.url());
    const exclusionsMatch = SEARCH_EXCLUSION_FILTERS.every((spec) => {
      if (expected[spec.key]) {
        return url.searchParams.get(spec.queryParam) === '1';
      }
      return !url.searchParams.has(spec.queryParam) || url.searchParams.get(spec.queryParam) === '0';
    });
    if (request.frame() === frame && url.origin === 'https://www.zhipin.com' &&
        url.pathname === '/wapi/zpitem/web/boss/search/geeks.json' &&
        url.searchParams.get('keywords') === keyword && url.searchParams.get('jobId') === jobId &&
        url.searchParams.get('page') === '1' && exclusionsMatch) pending.add(request);
  };
  const responded = (response: HTTPResponse) => { if (pending.has(response.request())) resolveResult(response); };
  page.on('request', started);
  page.on('response', responded);
  const timeout = setTimeout(() => rejectResult(new Error('没有等到与本次关键词及岗位绑定的结果响应；停止搜索。')), SEARCH_FRAME_READY_TIMEOUT_MS);
  try {
    const [dispatched, response] = await Promise.all([frame.evaluate(`(() => {
      const input = document.querySelector(".search-input");
      if (!(input instanceof HTMLInputElement)) throw new Error("未找到搜索关键词输入框。");
      input.focus(); input.value = ${JSON.stringify(keyword)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      ["keydown", "keyup"].forEach(type => input.dispatchEvent(new KeyboardEvent(type, {
        key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true,
      })));
      return true;
    })()`), result]);
    if (!dispatched) throw new Error('搜索关键词事件未触发；停止搜索。');
    if (response.status() < 200 || response.status() >= 300) throw new Error(`搜索结果 HTTP ${response.status()}；停止搜索。`);
    const payload = await response.json();
    if (payload?.code !== 0 || !Array.isArray(payload?.zpData?.geeks) || payload.zpData.page !== 1) {
      throw new Error(`搜索结果业务状态或数据结构异常（code=${payload?.code}）；停止搜索。`);
    }
    const ids = payload.zpData.geeks.map((geek: { geekCard?: { encryptGeekId?: unknown } }) => geek?.geekCard?.encryptGeekId);
    if (ids.some((id: unknown) => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
      throw new Error('结果响应缺少唯一候选人ID；停止搜索。');
    }
    try {
      await page.waitForFunction(`(() => {
        if (location.pathname !== "/web/chat/search") throw new Error("搜索期间页面已离开搜索页。");
        ${VISIBLE_SEARCH_IFRAME_SCRIPT}
        const doc = iframe?.contentDocument;
        if (!doc) return false;
        const expectedIds = ${JSON.stringify(ids)};
        const actualIds = Array.from(doc.querySelectorAll(".geek-info-card")).map(card => card.__vue__?.$props?.geek?.geekCard?.encryptGeekId);
        return actualIds.length === expectedIds.length && actualIds.every((id, i) => id === expectedIds[i]);
      })()`, { timeout: SEARCH_FRAME_READY_TIMEOUT_MS, polling: 100 });
    } catch (error) {
      throw new Error(`本次搜索结果候选人ID未应用到当前列表：${error instanceof Error ? error.message : String(error)}`);
    }
    const resultFrame = await settleNormalSearchFrame(page, { ...expected, keyword }, 'results');
    const applied = await resultFrame.evaluate(`(() => {
      const expectedIds = ${JSON.stringify(ids)};
      const actualIds = Array.from(document.querySelectorAll(".geek-info-card")).map(card => card.__vue__?.$props?.geek?.geekCard?.encryptGeekId);
      return actualIds.length === expectedIds.length && actualIds.every((id, i) => id === expectedIds[i]);
    })()`);
    if (!applied) throw new Error('当前搜索列表候选人ID与本次结果响应不一致；未创建搜索快照。');
    return { frame: resultFrame, candidateIds: ids };
  } finally {
    clearTimeout(timeout);
    page.off('request', started);
    page.off('response', responded);
  }
}

async function readNormalSearchKeyword(frame: Frame): Promise<string> {
  return (await frame.evaluate(
    `(() => document.querySelector(".search-input")?.value?.trim() ?? "")()`,
  )) as string;
}

async function readCurrentSearchJob(frame: Frame): Promise<string> {
  return (await frame.evaluate(
    `(() => (document.querySelector(".search-current-job")?.textContent ?? "").replace(/\\s+/g, " ").trim())()`,
  )) as string;
}

export async function readNormalSearchSelectedJobLabel(frame: Frame): Promise<string> {
  const label = await readCurrentSearchJob(frame);
  return label || '默认';
}

/**
 * 在常规搜索页（iframe）切换当前岗位。岗位选项常驻 `.job-name`（即账号自己的开放职位），
 * 模糊匹配 keyword 后点击，等待 `.search-current-job` 变更。keyword 为空则返回当前岗位。
 */
export async function selectNormalSearchJob(frame: Frame, keyword: string, page?: Page): Promise<string> {
  const kw = keyword.trim();
  if (!kw) {
    return readNormalSearchSelectedJobLabel(frame);
  }
  const kwLiteral = JSON.stringify(kw);

  // 岗位下拉的选项（.job-name）常驻 DOM，但先点触发器展开以兼容折叠态。
  await frame.evaluate(`(() => {
    const h = document.querySelector(".search-job-list-C .ui-dropmenu-label");
    if (h instanceof HTMLElement) {
      h.scrollIntoView({ block: "center", inline: "nearest" });
      h.click();
    }
  })()`);
  await sleepRandom(JOB_SWITCH_SETTLE_MS.min, JOB_SWITCH_SETTLE_MS.max);

  let selectedId: string | undefined;
  const recordJob = (request: HTTPRequest) => {
    const url = new URL(request.url());
    if (request.frame() === frame && url.origin === 'https://www.zhipin.com' && url.pathname === '/wapi/zpitem/web/boss/search/getFilterConditions.json') {
      const id = url.searchParams.get('encryptJobId');
      if (id) selectedId = id;
    }
  };
  page?.on('request', recordJob);
  try {
    const picked = (await frame.evaluate(`(() => {
      const kw = ${kwLiteral};
      const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim().toLowerCase();
      const items = Array.from(document.querySelectorAll('.search-job-list-C li[ka="search_select_job"] .job-name'));
      if (items.length === 0) return { ok: false, reason: "empty" };
      const matches = items.filter((el) => norm(el.textContent).includes(norm(kw)));
      if (matches.length > 1) return { ok: false, reason: "ambiguous", available: matches.map(el => (el.textContent ?? "").trim()) };
      const target = matches[0];
      if (!(target instanceof HTMLElement)) {
        return { ok: false, reason: "not_found", available: items.map((el) => (el.textContent ?? "").replace(/\\s+/g, " ").trim()) };
      }
      const label = (target.textContent ?? "").replace(/\\s+/g, " ").trim();
      target.scrollIntoView({ block: "center", inline: "nearest" });
      target.click();
      return { ok: true, label };
    })()`)) as { ok: boolean; label?: string; reason?: string; available?: string[] };

    if (!picked.ok) {
      if (picked.reason === 'ambiguous') throw new Error(`岗位关键词命中多人选项，请使用完整职位名称：${(picked.available ?? []).join('｜')}`);
      if (picked.reason === 'not_found') {
        const avail = (picked.available ?? []).join('｜');
        throw new Error(`未找到匹配岗位“${kw}”。可选岗位：${avail || '（空）'}`);
      }
      throw new Error('未找到常规搜索岗位下拉选项（.job-name）。');
    }

    const label = picked.label ?? kw;
    const selectedFrame = page ? await settleNormalSearchFrame(page, { job: label }) : frame;
    await waitForSelectedSearchJob(selectedFrame, label);

    await sleepRandom(JOB_SWITCH_SETTLE_MS.min, JOB_SWITCH_SETTLE_MS.max);
    if (page) {
      if (!selectedId) throw new Error('已选岗位缺少 getFilterConditions 请求绑定；停止搜索。');
      selectedSearchJobs.set(page, { label, id: selectedId });
    }
    return label;
  } finally {
    page?.off('request', recordJob);
  }

}

async function waitForSelectedSearchJob(frame: Frame, label: string): Promise<void> {
  await frame.waitForFunction(`(() => {
    const norm = v => (v ?? "").replace(/\\s+/g, " ").trim();
    return norm(document.querySelector(".search-current-job")?.textContent) === ${JSON.stringify(label)};
  })()`, { timeout: 8_000, polling: 100 });
  const actual = await readCurrentSearchJob(frame);
  if (actual !== label) throw new Error(`搜索岗位未生效：期望「${label}」，实际「${actual}」。`);
}

/**
 * 把当前岗位切成「不限职位」——搜全池而不是被某个岗位的画像圈住。
 *
 * 它是岗位下拉的第一项，但**不带 `.job-name`**（那个 class 只给真实职位用），
 * 所以 `selectNormalSearchJob` 的选择器扫不到它，得单独按 `li[ka="search_select_job"]` 找。
 */
export async function selectNormalSearchAnyJob(frame: Frame, page?: Page): Promise<string> {
  const current = await readCurrentSearchJob(frame);
  if (current === '不限职位') {
    return current;
  }

  await frame.evaluate(`(() => {
    const h = document.querySelector(".search-job-list-C .ui-dropmenu-label");
    if (h instanceof HTMLElement) {
      h.scrollIntoView({ block: "center", inline: "nearest" });
      h.click();
    }
  })()`);
  await sleepRandom(JOB_SWITCH_SETTLE_MS.min, JOB_SWITCH_SETTLE_MS.max);

  const ok = (await frame.evaluate(`(() => {
    const items = Array.from(document.querySelectorAll('li[ka="search_select_job"]'));
    const target = items.find((el) => (el.textContent ?? "").replace(/\\s+/g, "").trim() === "不限职位");
    if (!(target instanceof HTMLElement)) return false;
    target.scrollIntoView({ block: "center", inline: "nearest" });
    target.click();
    return true;
  })()`)) as boolean;

  if (!ok) {
    throw new Error('未找到岗位下拉里的「不限职位」项（li[ka="search_select_job"]）。');
  }
  await sleepRandom(JOB_SWITCH_SETTLE_MS.min, JOB_SWITCH_SETTLE_MS.max);
  const selectedFrame = page ? await settleNormalSearchFrame(page, { job: '不限职位' }) : frame;
  await waitForSelectedSearchJob(selectedFrame, '不限职位');
  return '不限职位';
}

export async function prepareNormalSearchJob(page: Page, frame: Frame, keyword: string): Promise<{ frame: Frame; label: string }> {
  await selectNormalSearchAnyJob(frame, page);
  let current = await settleNormalSearchFrame(page, { job: '不限职位' });
  const label = keyword ? await selectNormalSearchJob(current, keyword, page) : '不限职位';
  current = await settleNormalSearchFrame(page, { job: label });
  return { frame: current, label };
}

/**
 * 读当前已选城市；未选时返回空串。
 *
 * ⚠️ **不能用 `gray-color` 判占位**：实测选中深圳之后该 class 仍然挂着，
 * 只有文案从「城市」变成「深圳」。所以判据是文案本身。
 */
async function readSelectedCity(frame: Frame): Promise<string> {
  return (await frame.evaluate(`(() => {
    const el = document.querySelector(".city-wrap .city");
    if (!el) return "";
    const t = (el.textContent ?? "").replace(/\\s+/g, " ").trim();
    return t === "城市" ? "" : t;
  })()`)) as string;
}

/**
 * 选搜索城市。控件是「输入即联想」，不是普通下拉：
 * 点 `.city-wrap` 让输入框获焦 → 往 `.search-city-kw input` 里敲字 →
 * 冒出 `.city-box .search-result-item` → 点中文本完全相同的那一项。
 *
 * **必须走真实键盘输入**（ElementHandle.type）：页面是 Vue，直接改 `input.value`
 * 不触发 input 事件，联想列表根本不会出来。
 *
 * 已经是目标城市就直接返回，不做任何点击——少一次无谓交互就少一分自动化特征。
 */
export async function selectNormalSearchCity(frame: Frame, city: string): Promise<string> {
  const target = city.trim();
  if (!target) {
    return readSelectedCity(frame);
  }
  const current = await readSelectedCity(frame);
  if (current === target) {
    return current;
  }

  await frame.evaluate(`(() => {
    const el = document.querySelector(".city-wrap");
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: "center", inline: "nearest" });
      el.click();
    }
  })()`);
  await sleepRandom(CITY_SETTLE_MS.min, CITY_SETTLE_MS.max);

  const input = await frame.$('.search-city-kw input');
  if (!input) {
    throw new Error('未找到城市输入框（.search-city-kw input）。');
  }
  /**
   * 先清空残留再输入，否则会叠成「深圳深圳」，联想列表直接给「暂无结果」。
   *
   * ⚠️ **必须走 DOM 赋值 + 派发 input 事件**，不能用键盘 Backspace 清：
   * 本机实测按 4 次 Backspace 后 `input.value` 纹丝不动（Vue 受控输入，
   * 且这个框在 `hideCity` 状态下拿不到真实焦点）。派发 input 事件才是 v-model 认的那条路。
   * 清空之后再用真实键盘打字——打字本身没问题，有问题的只有清空。
   */
  await frame.evaluate(`(() => {
    const el = document.querySelector(".search-city-kw input");
    if (el) {
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()`);
  await sleepRandom(CITY_SETTLE_MS.min, CITY_SETTLE_MS.max);
  await input.type(target, { delay: 90 });

  /**
   * 联想列表是异步拉的，**必须等它出现再读**——早先用固定 sleep 等，
   * 本机实测会偶发「没有联想结果」误报（sleep 到点了列表还没渲染）。
   */
  try {
    await frame.waitForFunction(
      `(() => document.querySelectorAll(".city-box .search-result-item").length > 0)()`,
      { timeout: CITY_SUGGEST_TIMEOUT_MS, polling: 100 },
    );
  } catch {
    throw new Error(
      `城市「${target}」在 ${CITY_SUGGEST_TIMEOUT_MS / 1000}s 内没等到联想结果，换个写法试试（如「深圳」而不是「深圳市」）。`,
    );
  }
  await sleepRandom(CITY_SETTLE_MS.min, CITY_SETTLE_MS.max);

  // 目标城市内联进脚本，理由同 runKeywordSearch：字符串 pageFunction 收不到入参，
  // 走入参的话这里恒为 `{}`，每次都报「查无此项」。
  const picked = (await frame.evaluate(
    `(() => {
      const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
      const want = ${JSON.stringify(target)};
      const all = Array.from(document.querySelectorAll(".city-box .search-result-item"));
      // 没命中时平台会渲染一条「暂无结果」占位项——它不是候选城市，别当成选项。
      const items = all.filter((el) => norm(el.textContent) !== "暂无结果");
      if (items.length === 0) return { ok: false, reason: "empty" };
      const exact = items.find((el) => norm(el.textContent) === norm(want));
      // 只点完全匹配项。模糊命中就点第一个太危险——「南京」可能点成「南京市六合区」。
      if (!exact) return { ok: false, reason: "no_exact", options: items.map((el) => norm(el.textContent)) };
      const label = norm(exact.textContent);
      exact.scrollIntoView({ block: "center", inline: "nearest" });
      exact.click();
      return { ok: true, label, exact: true };
    })()`,
  )) as { ok: boolean; label?: string; exact?: boolean; reason?: string; options?: string[] };

  if (!picked.ok) {
    if (picked.reason === 'no_exact') {
      throw new Error(
        `城市「${target}」没有完全匹配项，已中止以免选错。候选：${(picked.options ?? []).join('｜')}`,
      );
    }
    throw new Error(`城市「${target}」查无此项，换个写法试试（如「深圳」而不是「深圳市」）。`);
  }
  await sleepRandom(CITY_SETTLE_MS.min, CITY_SETTLE_MS.max);
  return picked.label ?? target;
}

/**
 * 等筛选面板挂上来。
 *
 * 选完城市后平台会重渲染整个筛选区，紧接着去点 `.school-ui` 会扑空
 * （本机实测报「未找到院校要求控件」）。所以碰学历/院校之前先等一下。
 */
type FilterClickResult = {
  ok: boolean;
  label?: string;
  already?: boolean;
  reason?: string;
  options?: string[];
};

/**
 * 在筛选面板里点一项，**查找与点击在同一次 evaluate 内完成**。
 *
 * 为什么不能「先等面板出现、再点」：选完城市后这块会异步重渲染，
 * 「等到了」和「去点」之间存在窗口期，元素在这中间被卸载 —— 本机实测稳定复现
 * 「等待通过、紧接着 querySelector 返回 null」。把两步合成一次原子操作，
 * 外层只负责在 `no_root` 时重试，重渲染就只是多试一轮而不是直接报错。
 */
async function clickFilterItem(
  frame: Frame,
  rootSel: string,
  itemSel: string,
  want: string,
  opts: { skipIfActive?: boolean } = {},
): Promise<FilterClickResult> {
  const expr = `(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
    const root = document.querySelector(${JSON.stringify(rootSel)});
    if (!root) return { ok: false, reason: "no_root" };
    const items = Array.from(root.querySelectorAll(${JSON.stringify(itemSel)}));
    const target = items.find((el) => norm(el.textContent) === norm(${JSON.stringify(want)}));
    if (!(target instanceof HTMLElement)) {
      return { ok: false, reason: "not_found", options: items.map((el) => norm(el.textContent)) };
    }
    const label = norm(target.textContent);
    if (${opts.skipIfActive ? 'true' : 'false'} && target.className.includes("active")) {
      return { ok: true, label, already: true };
    }
    target.scrollIntoView({ block: "center", inline: "nearest" });
    target.click();
    return { ok: true, label, already: false };
  })()`;

  return evalWithPanelRetry<FilterClickResult>(frame, expr);
}

/**
 * 跑一段筛选面板脚本，只在它报 `no_root`（整块还没挂上来）时重试。
 * 选项本身不存在是用户传错了值，立即返回让上层报错。
 */
async function evalWithPanelRetry<T extends { ok: boolean; reason?: string }>(
  frame: Frame,
  expr: string,
): Promise<T> {
  const deadline = Date.now() + FILTER_PANEL_TIMEOUT_MS;
  for (;;) {
    const r = (await frame.evaluate(expr)) as T;
    if (r.ok || r.reason !== 'no_root' || Date.now() > deadline) {
      return r;
    }
    await sleepRandom(300, 600);
  }
}

/** 学历要求：`.degree-ui` 里的单选项，当前选中项带 `.active`（已选中就不重复点）。 */
export async function selectNormalSearchDegree(frame: Frame, degree: string): Promise<string> {
  const target = degree.trim();
  if (!target) {
    return '';
  }
  const picked = await clickFilterItem(frame, '.degree-ui', '.degree-item', target, {
    skipIfActive: true,
  });
  if (!picked.ok) {
    if (picked.reason === 'not_found') {
      throw new Error(`学历要求没有「${target}」这一项。可选：${(picked.options ?? []).join('｜')}`);
    }
    throw new Error(`未找到学历要求控件（.degree-ui），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }
  if (!picked.already) {
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }
  return picked.label ?? target;
}

/**
 * 经验要求：预设项和自定义滑块是互斥的两条路，读的时候两条都得看。
 * 只看预设项的话，用自定义区间筛出来的结果标题里会什么都不显示。
 */
async function readSelectedExp(frame: Frame): Promise<string> {
  const preset = await readActiveFilterItem(frame, '.exp-list-ui', '.exp-item');
  if (preset) {
    return preset;
  }
  const range = await readSliderRange(frame, EXP_SLIDER);
  return range ? `${expSliderLabel(range.min)}-${expSliderLabel(range.max)}（自定义）` : '';
}

/** 年龄要求：同上，预设项之外还要看自定义的那两个下拉。 */
async function readSelectedAge(frame: Frame): Promise<string> {
  const preset = await readActiveFilterItem(frame, '.age-list-ui', '.age-item');
  if (preset) {
    return preset;
  }
  const range = await readAgeCustomRange(frame);
  return range ? `${range.min}-${range.max}（自定义）` : '';
}

/**
 * 经验要求：`.exp-list-ui` 里的单选项
 * （在校/应届 / 25年毕业 / 26年毕业 / 26年后毕业 / 1-3年 / 3-5年 / 5-10年）。
 *
 * 旁边还有个「自定义」滑块（`.experience-select-custom-slider`）没做——拖滑块的交互
 * 和点选项完全是两回事，等真有人需要「6-8年」这种区间再说。
 */
export async function selectNormalSearchExp(frame: Frame, exp: string): Promise<string> {
  const target = exp.trim();
  if (!target) {
    return '';
  }
  const picked = await clickFilterItem(frame, '.exp-list-ui', '.exp-item', target, {
    skipIfActive: true,
  });
  if (!picked.ok) {
    if (picked.reason === 'not_found') {
      throw new Error(`经验要求没有「${target}」这一项。可选：${(picked.options ?? []).join('｜')}`);
    }
    throw new Error(`未找到经验要求控件（.exp-list-ui），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }
  if (!picked.already) {
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }
  return picked.label ?? target;
}

/**
 * 年龄要求：`.age-list-ui` 里的单选项（20-25 / 25-30 / 30-35 / 35-40 / 40-50 / 50以上）。
 * 「自定义」那对下拉（`.age-custom`，默认 `display:none`）同样没做。
 */
export async function selectNormalSearchAge(frame: Frame, age: string): Promise<string> {
  const target = age.trim();
  if (!target) {
    return '';
  }
  const picked = await clickFilterItem(frame, '.age-list-ui', '.age-item', target, {
    skipIfActive: true,
  });
  if (!picked.ok) {
    if (picked.reason === 'not_found') {
      throw new Error(`年龄要求没有「${target}」这一项。可选：${(picked.options ?? []).join('｜')}`);
    }
    throw new Error(`未找到年龄要求控件（.age-list-ui），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }
  if (!picked.already) {
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }
  return picked.label ?? target;
}

/** 经验、学历各有一个双手柄滑块，结构完全一样，只有容器和档位数不同。 */
type SliderSpec = {
  /** 容器选择器 */
  wrap: string;
  /** 档位总数 */
  stops: number;
  /** 档位 → 页面文案 */
  label: (index: number) => string;
  /** 报错时怎么称呼它 */
  name: string;
};

const EXP_SLIDER: SliderSpec = {
  wrap: '.experience-select-custom-slider',
  stops: EXP_SLIDER_STOPS,
  label: expSliderLabel,
  name: '经验',
};

const DEGREE_SLIDER: SliderSpec = {
  wrap: '.degree-select-custom-slider',
  stops: DEGREE_SLIDER_STOPS,
  label: degreeSliderLabel,
  name: '学历',
};

/** 读滑块的当前档位；`null` 表示还是默认的整段（＝没用自定义）。 */
async function readSliderRange(
  frame: Frame,
  spec: SliderSpec,
): Promise<{ min: number; max: number } | null> {
  const { min, max } = await readSliderIndices(frame, spec);
  if (!Number.isInteger(min) || !Number.isInteger(max)) {
    return null;
  }
  if (min === 1 && max === spec.stops) {
    return null;
  }
  return { min, max };
}

/**
 * 拖经验滑块到指定档位区间。
 *
 * ⚠️ **拖完必须按 hidden input 的真实档位校验并纠偏**，不能拖完就当成了：
 * 本机实测按百分比一把拖过去经常差一格（要第 4 档落在第 3 档、要第 9 档落在第 8 档），
 * 因为按下的位置是手柄中心、而手柄本身有 12px 宽，半格的偏移足够跨过吸附边界。
 * 差一格就是搜错人群，而且用户完全看不出来。
 *
 * 也没有键盘可用——手柄拿不到焦点，方向键实测无效。
 */
async function dragSliderRange(
  page: Page,
  frame: Frame,
  spec: SliderSpec,
  minIndex: number,
  maxIndex: number,
): Promise<void> {
  const bar = await frame.$(`${spec.wrap} .ui-slider-wrap`);
  const barBox = await bar?.boundingBox();
  if (!barBox) {
    throw new Error(`未找到${spec.name}自定义滑块（${spec.wrap}）。`);
  }
  const stepPx = barBox.width / (spec.stops - 1);

  // 先拖右手柄再拖左手柄：清空后默认是整段，右手柄往左收不会被左手柄挡住。
  await dragOneHandle(page, frame, spec, barBox.x, stepPx, 1, maxIndex);
  await dragOneHandle(page, frame, spec, barBox.x, stepPx, 0, minIndex);
}

async function dragOneHandle(
  page: Page,
  frame: Frame,
  spec: SliderSpec,
  barLeft: number,
  stepPx: number,
  handleIndex: 0 | 1,
  targetIndex: number,
): Promise<void> {
  const targetX = barLeft + (targetIndex - 1) * stepPx;
  /**
   * 拖完按 hidden 的真实档位校验，没到位就把「差了几格」累积成像素偏置，
   * 拖到**绝对目标位置 + 偏置**再来一次。实测三轮内收敛。
   *
   * 不按「从当前手柄位置相对移动几格」算：那样会在差一格的位置反复横跳，六次全废。
   * 也不要试图给某个手柄写死一个固定偏移——组件的响应跟手柄的起始位置有关
   * （同一个指针位置，从第 7 档拖过来落在第 4 档，从第 6 档拖过来落在第 5 档），
   * 写死偏移能修好学历滑块就会弄坏经验滑块。只有"拖完读真值再纠"这条路是通的。
   */
  let biasPx = 0;
  for (let attempt = 0; attempt < SLIDER_MAX_ATTEMPTS; attempt++) {
    const handles = await frame.$$(`${spec.wrap} .ui-slider-button-wrap`);
    const box = await handles[handleIndex]?.boundingBox();
    if (!box) {
      throw new Error(`未找到${spec.name}滑块的拖动手柄（.ui-slider-button-wrap）。`);
    }
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const landed = await readSliderIndices(frame, spec);
    const current = handleIndex === 0 ? landed.min : landed.max;
    if (current === targetIndex) {
      return;
    }
    if (attempt > 0) {
      biasPx += (targetIndex - current) * stepPx;
    }
    /**
     * 钳住：**不许拖到对面手柄的位置上去**。
     * 两个手柄一旦重叠，`$$` 出来的第 0 / 第 1 个就分不清谁是谁了，后面每一轮都在抓错的那个，
     * 纠偏彻底失效——本机实测就这么把 [1,7] 拖成了 [7,7] 然后六轮全废。
     */
    const otherIndex = handleIndex === 0 ? landed.max : landed.min;
    const otherX = barLeft + (otherIndex - 1) * stepPx;
    const to =
      handleIndex === 0
        ? Math.min(targetX + biasPx, otherX - stepPx / 2)
        : Math.max(targetX + biasPx, otherX + stepPx / 2);
    /**
     * 松手前那一下 0.5px 的微动 + 停顿是必须的：最后一个 mousemove 会被帧合并吃掉，
     * 组件按上一帧的位置吸附。加上之后实测 5 次里 4 次一把到位。
     */
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await sleepRandom(120, 200);
    await page.mouse.move(to, from.y, { steps: 20 });
    await sleepRandom(120, 200);
    await page.mouse.move(to + 0.5, from.y);
    await sleepRandom(300, 420);
    await page.mouse.up();
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }

  const final = await readSliderIndices(frame, spec);
  const got = handleIndex === 0 ? final.min : final.max;
  if (got !== targetIndex) {
    throw new Error(
      `${spec.name}滑块拖了 ${SLIDER_MAX_ATTEMPTS} 次也没停在「${spec.label(targetIndex)}」，当前停在「${spec.label(got)}」。`,
    );
  }
}

async function readSliderIndices(
  frame: Frame,
  spec: SliderSpec,
): Promise<{ min: number; max: number }> {
  const raw = (await frame.evaluate(
    `(() => document.querySelector("${spec.wrap} .ui-slider input[type=hidden]")?.value ?? "")()`,
  )) as string;
  const [min, max] = raw.split(',').map((s) => Number(s));
  return { min, max };
}

/**
 * 经验要求（自定义区间）：拖 `.experience-select-custom-slider` 的双手柄滑块。
 * 一拖动，预设那排的「不限」就会自动取消，两者是互斥的。
 */
export async function selectNormalSearchExpRange(
  page: Page,
  frame: Frame,
  minToken: string,
  maxToken: string,
): Promise<string> {
  return setSliderRange(page, frame, EXP_SLIDER, expTokenToIndex(minToken), expTokenToIndex(maxToken));
}

/**
 * 学历要求（自定义区间）：拖 `.degree-select-custom-slider`，七档
 * 初中及以下 → 博士。预设那排只有「本科及以上 / 硕士及以上 / 博士」，
 * 想要「大专-本科」这种带上限的区间只能走这里。
 */
export async function selectNormalSearchDegreeRange(
  page: Page,
  frame: Frame,
  minToken: string,
  maxToken: string,
): Promise<string> {
  return setSliderRange(
    page,
    frame,
    DEGREE_SLIDER,
    degreeTokenToIndex(minToken),
    degreeTokenToIndex(maxToken),
  );
}

async function setSliderRange(
  page: Page,
  frame: Frame,
  spec: SliderSpec,
  minIndex: number,
  maxIndex: number,
): Promise<string> {
  if (minIndex > maxIndex) {
    throw new Error(
      `${spec.name}区间的下限「${spec.label(minIndex)}」比上限「${spec.label(maxIndex)}」还大。`,
    );
  }
  await dragSliderRange(page, frame, spec, minIndex, maxIndex);
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  return `${spec.label(minIndex)}-${spec.label(maxIndex)}`;
}

/**
 * 读年龄自定义的两个下拉；没展开或没选满两头就返回 `null`。
 *
 * ⚠️ 值在 **`input[type=hidden]`** 上，不在可见的那个 `input.ipt`——后者选完仍然是空的
 * （和「跳槽频率」那种把文案写进 `span.ipt` 的下拉不是一个渲染方式）。
 * 取值实测：普通年龄存数字本身，「46岁+」存 `10000`，「不限」存 `-1`，没选过是 `0`。
 */
async function readAgeCustomRange(frame: Frame): Promise<{ min: string; max: string } | null> {
  const raw = (await frame.evaluate(`(() => {
    const box = document.querySelector(".age-custom");
    if (!box || getComputedStyle(box).display === "none") return null;
    const vals = Array.from(box.querySelectorAll(".dropdown-wrap")).map((w) => w.querySelector('input[type=hidden]')?.value ?? "");
    return vals.length === 2 ? vals : null;
  })()`)) as string[] | null;
  if (!raw) {
    return null;
  }
  const labels = raw.map((v) => ageHiddenToLabel(v));
  if (labels.some((v) => !v)) {
    return null;
  }
  return { min: labels[0], max: labels[1] };
}

/** 年龄下拉的 hidden 值 → 页面文案；`0`（没选）和 `-1`（不限）都算"没筛"。 */
function ageHiddenToLabel(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n === 0 || n === -1) {
    return '';
  }
  return n >= AGE_PLUS_HIDDEN_VALUE ? '46岁+' : `${n}岁`;
}

/**
 * 年龄要求（自定义区间）：点「自定义」展开 `.age-custom`，里面是两个下拉（16岁…46岁+）。
 * 和经验那个滑块不一样，这里是规规矩矩的下拉，选完读回 `span.ipt` 校验。
 */
export async function selectNormalSearchAgeRange(
  frame: Frame,
  minToken: string,
  maxToken: string,
): Promise<string> {
  const minLabel = ageTokenToLabel(minToken);
  const maxLabel = ageTokenToLabel(maxToken);

  const opened = await evalWithPanelRetry<{ ok: boolean; reason?: string }>(
    frame,
    `(() => {
      const custom = document.querySelector(".age-list-ui .custom");
      if (!(custom instanceof HTMLElement)) return { ok: false, reason: "no_root" };
      const box = document.querySelector(".age-custom");
      if (box && getComputedStyle(box).display !== "none") return { ok: true };
      custom.scrollIntoView({ block: "center", inline: "nearest" });
      custom.click();
      return { ok: true };
    })()`,
  );
  if (!opened.ok) {
    throw new Error(`未找到年龄的「自定义」入口（.age-list-ui .custom），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);

  await pickAgeCustomDropdown(frame, 0, minLabel);
  await pickAgeCustomDropdown(frame, 1, maxLabel);

  // 两头都选完再校验一次页面上真实显示的值，别拿入参当结果。
  const got = await readAgeCustomRange(frame);
  if (!got || got.min !== minLabel || got.max !== maxLabel) {
    throw new Error(
      `年龄自定义区间没落到「${minLabel}-${maxLabel}」，页面现在显示：${got ? `${got.min}-${got.max}` : '（空）'}。`,
    );
  }
  return `${minLabel}-${maxLabel}`;
}

async function pickAgeCustomDropdown(frame: Frame, index: 0 | 1, label: string): Promise<void> {
  const opened = await evalWithPanelRetry<{ ok: boolean; reason?: string }>(
    frame,
    `(() => {
      const wrap = document.querySelectorAll(".age-custom .dropdown-wrap")[${index}];
      if (!wrap) return { ok: false, reason: "no_root" };
      const trigger = wrap.querySelector(".dropdown-select");
      if (!(trigger instanceof HTMLElement)) return { ok: false, reason: "no_root" };
      trigger.scrollIntoView({ block: "center", inline: "nearest" });
      trigger.click();
      return { ok: true };
    })()`,
  );
  if (!opened.ok) {
    throw new Error('未找到年龄自定义的下拉（.age-custom .dropdown-wrap）。');
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);

  const picked = (await frame.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
    const wrap = document.querySelectorAll(".age-custom .dropdown-wrap")[${index}];
    if (!wrap) return { ok: false, reason: "no_root" };
    const options = Array.from(wrap.querySelectorAll(".dropdown-menu li"));
    const hit = options.find((el) => norm(el.textContent) === norm(${JSON.stringify(label)}));
    if (!(hit instanceof HTMLElement)) {
      return { ok: false, reason: "not_found", options: options.map((el) => norm(el.textContent)) };
    }
    hit.click();
    return { ok: true, label: norm(hit.textContent) };
  })()`)) as FilterClickResult;

  if (!picked.ok) {
    throw new Error(
      `年龄下拉里没有「${label}」这一项。可选：${(picked.options ?? []).join('｜') || '（菜单未展开）'}`,
    );
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
}

/**
 * 院校要求：`.school-ui` 里的多选框（统招本科 / 双一流院校 / 211院校 / 985院校 /
 * 留学生 / QS 100 / QS 500），以及单独一个「只看第一学历」（提示语写明＝第一学历为全日制本科）。
 *
 * 逐个点，每点一个歇一下——一次性连点是很明显的机器行为。
 */
export async function selectNormalSearchSchools(frame: Frame, labels: string[]): Promise<string[]> {
  const wanted = labels.map((s) => s.trim()).filter(Boolean);
  const done: string[] = [];
  for (const label of wanted) {
    const picked = await clickFilterItem(frame, '.school-ui', '.checkbox-text', label);
    if (!picked.ok) {
      if (picked.reason === 'not_found') {
        throw new Error(`院校要求没有「${label}」这一项。可选：${(picked.options ?? []).join('｜')}`);
      }
      throw new Error(`未找到院校要求控件（.school-ui），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
    }
    done.push(picked.label ?? label);
    // 逐个点、每点一个歇一下——一次性连点是很明显的机器行为。
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }
  return done;
}

/**
 * 读页面上**当前生效**的学历要求；「不限」＝没筛，返回空串。
 *
 * 回显必须读页面，不能把入参原样打印：筛选条件是平台侧状态、跨命令粘着，
 * 打入参的话「上次设过、这次没传」的条件会照样生效却不显示，用户会以为没筛。
 */
async function readSelectedDegree(frame: Frame): Promise<string> {
  const preset = await readActiveFilterItem(frame, '.degree-ui', '.degree-item');
  if (preset) {
    return preset;
  }
  const range = await readSliderRange(frame, DEGREE_SLIDER);
  return range
    ? `${degreeSliderLabel(range.min)}-${degreeSliderLabel(range.max)}（自定义）`
    : '';
}

/**
 * 读「经验要求」/「年龄要求」当前选中项；「不限」＝没筛，返回空串。
 *
 * 这两块和 `.degree-ui` 长得一模一样（单选 `span`，选中带 `.active`），
 * 但它们**不在**「其他筛选」里，是两个独立的顶层块，别到 `.more-filter-container` 里找。
 */
async function readActiveFilterItem(frame: Frame, rootSel: string, itemSel: string): Promise<string> {
  return (await frame.evaluate(`(() => {
    const el = document.querySelector("${rootSel} ${itemSel}.active");
    const t = (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    return t === "不限" ? "" : t;
  })()`)) as string;
}

/** 读页面上当前勾中的院校要求。勾中态在 `input.checkbox-input` 的 `checked` 属性上。 */
async function readSelectedSchools(frame: Frame): Promise<string[]> {
  return (await frame.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
    return Array.from(document.querySelectorAll(".school-ui .checkbox"))
      .filter((el) => el.querySelector("input.checkbox-input")?.checked)
      .map((el) => norm(el.querySelector(".checkbox-text")?.textContent))
      .filter(Boolean);
  })()`)) as string[];
}

/**
 * 读「其他筛选」里当前非默认的条件。
 *
 * 三类控件的判据不一样：
 * - 下拉型（性别 / 牛人活跃度 / 跳槽频率）：`input.ipt` 的 `placeholder` 一直在，
 *   拿它和显示文案 `span.ipt` 比，不同即已选。这也是选中之后唯一还认得出「这是哪一项」的锚点。
 * - 多选型（求职状态 / 牛人职位要求）：选中后 `.input-container` 挂上 `not-default-select`，
 *   占位文案 `.defalut-select` 被替换成若干 `.select-item`——**没有** placeholder 可读，
 *   所以只回显值不回显项名（值本身够自解释，如「离职-随时到岗」）。
 * - 专业 / 资格证书：`.major-input-ui` 的文案直接被选中项替换掉。
 */
async function readOtherFilters(frame: Frame): Promise<string[]> {
  return (await frame.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
    const out = [];
    const root = document.querySelector(".more-filter-container");
    if (!root) return out;

    root.querySelectorAll(".dropdown-wrap").forEach((wrap) => {
      const ph = norm(wrap.querySelector("input.ipt")?.getAttribute("placeholder"));
      const shown = norm(wrap.querySelector("span.ipt")?.textContent);
      if (ph && shown && shown !== ph && shown !== "不限") out.push(ph + "：" + shown);
    });

    root.querySelectorAll(".input-container.not-default-select").forEach((box) => {
      const vals = Array.from(box.querySelectorAll(".select-item")).map((el) => norm(el.textContent));
      if (vals.length > 0) out.push(vals.join("/"));
    });

    root.querySelectorAll(".major-input-ui").forEach((el) => {
      const t = norm(el.textContent);
      if (t && t !== "专业" && t !== "资格证书") out.push("专业：" + t);
    });

    const salary = norm(root.querySelector(".salary-container")?.textContent);
    if (salary && salary !== "薪资区间") out.push("薪资：" + salary);

    return out;
  })()`)) as string[];
}

/**
 * 点「清空筛选」把筛选条件归零。
 *
 * 为什么每次搜索前都要清：条件存在**平台侧**、跨命令粘着。不清的话「这次怎么只有 3 个人」
 * 永远得靠猜是不是上次设的条件还挂着——这跟「不传 --job 就切不限职位」是同一个理由。
 *
 * 实测 `.reset-btn` 清的是学历 / 院校 / 其他筛选；关键词、当前岗位、城市**不动**
 * （那三项本来就由 `--job` / `--city` / 关键词各自显式管）。
 *
 * 已经全是默认态就跳过——少一次无谓点击就少一分自动化特征。
 */
export async function readSelectedExclusions(frame: Frame): Promise<string[]> {
  return (await frame.evaluate(`(() => {
    const specs = ${JSON.stringify(SEARCH_EXCLUSION_FILTERS.map(({ ka, label }) => ({ ka, label })))};
    const out = [];
    for (const spec of specs) {
      const el = document.querySelector('label[ka="' + spec.ka + '"]');
      if (el?.querySelector("input.checkbox-input")?.checked) out.push(spec.label);
    }
    return out;
  })()`)) as string[];
}

export async function selectNormalSearchExclusions(
  frame: Frame,
  keys: SearchExclusionFilterKey[],
): Promise<string[]> {
  const uniqueKeys = Array.from(new Set(keys));
  const done: string[] = [];
  for (const key of uniqueKeys) {
    const spec = SEARCH_EXCLUSION_FILTERS.find((item) => item.key === key);
    if (!spec) {
      throw new Error(`未知的搜索过滤项：${key}`);
    }
    const picked = await evalWithPanelRetry<{ ok: boolean; already?: boolean; reason?: string }>(
      frame,
      `(() => {
        const labelEl = document.querySelector(${JSON.stringify(`label[ka="${spec.ka}"]`)});
        if (!(labelEl instanceof HTMLElement)) return { ok: false, reason: "no_root" };
        for (let node = labelEl; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
            return { ok: false, reason: "no_root" };
          }
        }
        const rect = labelEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return { ok: false, reason: "no_root" };
        const input = labelEl.querySelector("input.checkbox-input");
        if (!input) return { ok: false, reason: "no_root" };
        if (input.disabled || input.getAttribute?.("disabled") !== null || /disabled/i.test(labelEl.className || "")) {
          return { ok: false, reason: "disabled" };
        }
        if (input.checked) return { ok: true, already: true };
        labelEl.scrollIntoView({ block: "center", inline: "nearest" });
        labelEl.click();
        return { ok: true, already: false };
      })()`,
    );
    if (!picked.ok) {
      if (picked.reason === 'disabled') {
        throw new Error(`「${spec.label}」筛选项不可用（已禁用）。`);
      }
      throw new Error(`未找到「${spec.label}」筛选项（label[ka="${spec.ka}"]），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
    }
    if (!picked.already) {
      try {
        await frame.waitForFunction(
          `(() => Boolean(document.querySelector(${JSON.stringify(`label[ka="${spec.ka}"]`)})?.querySelector("input.checkbox-input")?.checked))()`,
          { timeout: FILTER_PANEL_TIMEOUT_MS, polling: 100 },
        );
      } catch {
        throw new Error(`「${spec.label}」勾选未生效，可能需要对应账号权限或页面未响应。`);
      }
      await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
    }
    done.push(spec.label);
  }
  return done;
}

export async function assertNormalSearchFiltersClear(frame: Frame): Promise<void> {
  const [degree, exp, age, schools, others, exclusions] = await Promise.all([
    readSelectedDegree(frame),
    readSelectedExp(frame),
    readSelectedAge(frame),
    readSelectedSchools(frame),
    readOtherFilters(frame),
    readSelectedExclusions(frame),
  ]);
  if (degree || exp || age || schools.length > 0 || others.length > 0 || exclusions.length > 0) {
    throw new Error(`清空筛选未生效：${[degree, exp, age, ...schools, ...others, ...exclusions].filter(Boolean).join('｜')}；停止搜索。`);
  }
}

export async function resetNormalSearchFilters(frame: Frame, page?: Page): Promise<boolean> {
  const dirty =
    (await readSelectedDegree(frame)) !== '' ||
    (await readSelectedExp(frame)) !== '' ||
    (await readSelectedAge(frame)) !== '' ||
    (await readSelectedSchools(frame)).length > 0 ||
    (await readOtherFilters(frame)).length > 0 ||
    (await readSelectedExclusions(frame)).length > 0;
  if (!dirty) {
    return false;
  }

  const clicked = await evalWithPanelRetry<{ ok: boolean; reason?: string }>(
    frame,
    `(() => {
      const btn = document.querySelector(".reset-btn");
      if (!btn) return { ok: false, reason: "no_root" };
      btn.scrollIntoView({ block: "center", inline: "nearest" });
      btn.click();
      return { ok: true };
    })()`,
  );
  if (!clicked.ok) {
    throw new Error(`未找到「清空筛选」按钮（.reset-btn），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }

  const resetFrame = page ? await settleNormalSearchFrame(page) : frame;
  await resetFrame.waitForFunction(
    `(() => {
      const isDefault = (sel) => {
        const el = document.querySelector(sel);
        return !el || (el.textContent ?? "").replace(/\\s+/g, "").trim() === "不限";
      };
      const schoolOk = Array.from(document.querySelectorAll(".school-ui input.checkbox-input")).every((el) => !el.checked);
      const exclusionKas = ${JSON.stringify(SEARCH_EXCLUSION_FILTERS.map((s) => s.ka))};
      const exclusionOk = exclusionKas.every((ka) => !document.querySelector('label[ka="' + ka + '"]')?.querySelector("input.checkbox-input")?.checked);
      // 自定义区间也要回到默认，否则下一轮会在上一轮的滑块位置上继续拖。
      const sliderDefault = (sel, stops) => {
        const el = document.querySelector(sel + " .ui-slider input[type=hidden]");
        return !el || el.value === "1," + stops;
      };
      const sliderOk = sliderDefault(".experience-select-custom-slider", ${EXP_SLIDER_STOPS})
        && sliderDefault(".degree-select-custom-slider", ${DEGREE_SLIDER_STOPS});
      const ageBox = document.querySelector(".age-custom");
      const ageOk = !ageBox || getComputedStyle(ageBox).display === "none";
      return isDefault(".degree-ui .degree-item.active")
        && isDefault(".exp-list-ui .exp-item.active")
        && isDefault(".age-list-ui .age-item.active")
        && schoolOk && exclusionOk && sliderOk && ageOk;
    })()`,
    { timeout: FILTER_PANEL_TIMEOUT_MS, polling: 100 },
  );
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  return true;
}

/**
 * 求职状态：`.mutil-select` 多选下拉（离职-随时到岗 / 在职-暂不考虑 / 在职-考虑机会 / 在职-月内到岗）。
 *
 * 只能先展开再点选项——菜单是展开时才挂上 DOM 的。而占位文案「求职状态」一旦选中第一项就被
 * 替换掉，所以**先记住它在 `.filter-2-item` 里的下标**，后续都按下标操作，不再按文案找。
 * （这里能靠下标是因为每次搜索前都清过筛选，展开时占位文案一定还在。）
 */
export async function selectNormalSearchStatus(frame: Frame, labels: string[]): Promise<string[]> {
  const wanted = labels.map((s) => s.trim()).filter(Boolean);
  if (wanted.length === 0) {
    return [];
  }

  const opened = await evalWithPanelRetry<{ ok: boolean; reason?: string; index?: number }>(
    frame,
    `(() => {
      const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
      const items = Array.from(document.querySelectorAll(".more-filter-container .filter-2-item"));
      if (items.length === 0) return { ok: false, reason: "no_root" };
      const index = items.findIndex((el) => norm(el.querySelector(".defalut-select")?.textContent) === "求职状态");
      if (index < 0) return { ok: false, reason: "not_found" };
      const trigger = items[index].querySelector(".input-container");
      if (!(trigger instanceof HTMLElement)) return { ok: false, reason: "not_found" };
      trigger.scrollIntoView({ block: "center", inline: "nearest" });
      trigger.click();
      return { ok: true, index };
    })()`,
  );
  if (!opened.ok) {
    throw new Error('未找到「求职状态」筛选项（.more-filter-container 里的 .mutil-select）。');
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);

  const done: string[] = [];
  for (const label of wanted) {
    const picked = (await frame.evaluate(`(() => {
      const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
      const item = document.querySelectorAll(".more-filter-container .filter-2-item")[${opened.index}];
      if (!item) return { ok: false, reason: "no_root" };
      const options = Array.from(item.querySelectorAll('li[ka="search_dropdown_menu_click"]'));
      const target = options.find((el) => norm(el.textContent) === norm(${JSON.stringify(label)}));
      if (!(target instanceof HTMLElement)) {
        return { ok: false, reason: "not_found", options: options.map((el) => norm(el.textContent)) };
      }
      target.click();
      return { ok: true, label: norm(target.textContent) };
    })()`)) as FilterClickResult;
    if (!picked.ok) {
      throw new Error(
        `求职状态没有「${label}」这一项。可选：${(picked.options ?? []).join('｜') || '（菜单未展开）'}`,
      );
    }
    done.push(picked.label ?? label);
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }

  // 收起菜单，别让它挂在页面上挡住后面的点击。
  await frame.evaluate(`(() => {
    const item = document.querySelectorAll(".more-filter-container .filter-2-item")[${opened.index}];
    const trigger = item?.querySelector(".input-container");
    if (trigger instanceof HTMLElement) trigger.click();
  })()`);
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  return done;
}

/**
 * 跳槽频率：`.work-year-select` 单选下拉（不限 / 5年少于3份 / 时间≥1年）。
 *
 * 锚点用 `input.ipt` 的 placeholder 而不是文案——「性别」和「牛人活跃度」共用
 * `.gender-select` 这个 class，只有 placeholder 能把三个下拉分开。
 */
export async function selectNormalSearchJobHop(frame: Frame, label: string): Promise<string> {
  const target = normalizeFilterLabel(label);
  if (!target) {
    return '';
  }

  const opened = await evalWithPanelRetry<{ ok: boolean; reason?: string }>(
    frame,
    `(() => {
      const wrap = document.querySelector('.more-filter-container input.ipt[placeholder="跳槽频率"]')?.closest(".dropdown-wrap");
      if (!wrap) return { ok: false, reason: "no_root" };
      const trigger = wrap.querySelector(".dropdown-select");
      if (!(trigger instanceof HTMLElement)) return { ok: false, reason: "no_root" };
      trigger.scrollIntoView({ block: "center", inline: "nearest" });
      trigger.click();
      return { ok: true };
    })()`,
  );
  if (!opened.ok) {
    throw new Error(`未找到「跳槽频率」筛选项，等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);

  const picked = (await frame.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
    const wrap = document.querySelector('.more-filter-container input.ipt[placeholder="跳槽频率"]')?.closest(".dropdown-wrap");
    if (!wrap) return { ok: false, reason: "no_root" };
    const options = Array.from(wrap.querySelectorAll(".dropdown-menu li"));
    const want = norm(${JSON.stringify(target)});
    const hit = options.find((el) => norm(el.textContent) === want);
    if (!(hit instanceof HTMLElement)) {
      return { ok: false, reason: "not_found", options: options.map((el) => norm(el.textContent)) };
    }
    hit.click();
    return { ok: true, label: norm(hit.textContent) };
  })()`)) as FilterClickResult;

  if (!picked.ok) {
    throw new Error(
      `跳槽频率没有「${target}」这一项。可选：${(picked.options ?? []).join('｜') || '（菜单未展开）'}`,
    );
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  return picked.label ?? target;
}

/**
 * 专业：点 `.major-input-ui` 弹出 `.major-dialog` 弹层（`v-transfer-dom`，挂在 body 上，
 * 但仍在同一个 iframe 文档里），在搜索框里打专业名 → 点联想项 → 点「确定」。
 *
 * 和城市一样**只认完全匹配**：搜「计算机」会出几十条（计算机科学与技术 / 计算机应用工程 /
 * 计算机速录……），替用户挑一条的代价是整轮白跑且他不知道。平台限选 10 个。
 *
 * ⚠️ **一个专业开一次弹层**。平台的搜索框选中一项之后就不再出联想了——本机实测：
 * 选完「计算机科学与技术」再打「软件工程」，`.major-lists` 根本不渲染，失焦重聚焦、
 * 多敲一个字再退格都救不回来。而「确定」关掉再重开，搜索框就恢复正常，
 * 且已选的专业还在。所以多个专业只能一个一个来，这是平台行为不是效率取舍。
 */
export async function selectNormalSearchMajors(frame: Frame, labels: string[]): Promise<string[]> {
  const wanted = labels.map((s) => s.trim()).filter(Boolean);
  if (wanted.length === 0) {
    return [];
  }
  if (wanted.length > MAJOR_MAX_SELECT) {
    throw new Error(`专业最多选 ${MAJOR_MAX_SELECT} 个，收到 ${wanted.length} 个。`);
  }

  // 上一次跑崩留下的弹层会挡住后面所有点击，先收干净再开工。
  await closeMajorDialog(frame, false);

  const done: string[] = [];
  for (const label of wanted) {
    const input = await openMajorDialog(frame);
    try {
      await input.click();
      await input.type(label, { delay: 90 });
      try {
        await frame.waitForFunction(`(() => (${MAJOR_SUGGEST_ITEMS}).length > 0)()`, {
          timeout: CITY_SUGGEST_TIMEOUT_MS, polling: 100,
        });
      } catch {
        const blank = (await frame.evaluate(
          `(() => (${VISIBLE_MAJOR_DIALOG}?.querySelector(".major-lists .blank")?.textContent ?? "").replace(/\\s+/g, " ").trim())()`,
        )) as string;
        throw new Error(
          blank
            ? `专业「${label}」查无此项（平台提示：${blank}）。`
            : `专业「${label}」在 ${CITY_SUGGEST_TIMEOUT_MS / 1000}s 内没等到联想结果。`,
        );
      }
      await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);

      const picked = (await frame.evaluate(`(() => {
        const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
        const options = ${MAJOR_SUGGEST_ITEMS};
        if (options.length === 0) return { ok: false, reason: "no_root" };
        const want = norm(${JSON.stringify(label)});
        const hit = options.find((el) => norm(el.textContent) === want);
        if (!(hit instanceof HTMLElement)) {
          return { ok: false, reason: "not_found", options: options.map((el) => norm(el.textContent)).slice(0, 20) };
        }
        hit.click();
        return { ok: true, label: norm(hit.textContent) };
      })()`)) as FilterClickResult;

      if (!picked.ok) {
        throw new Error(
          `专业「${label}」没有完全匹配项，已中止以免选错。候选（最多列 20 条）：${(picked.options ?? []).join('｜')}`,
        );
      }
      done.push(picked.label ?? label);
    } catch (e) {
      // 报错也得把弹层收掉，否则下一条命令一上来就被这个遮罩挡死。
      await closeMajorDialog(frame, false);
      throw e;
    }
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
    await closeMajorDialog(frame, true);
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }
  return done;
}

/**
 * 展开「专业」弹层，返回里面的搜索框。
 *
 * 触发器认「`.more-filter-container` 里那个没被 `display:none` 藏起来的 `.major-input-ui`」——
 * 不能按文案找「专业」：选中之后文案会被选中的专业名替换掉，第二轮就找不着了。
 * 另一个 `.major-input-ui` 是「资格证书」，它所在的 `.filter-2-item` 一直是 `display:none`。
 */
async function openMajorDialog(frame: Frame): Promise<ElementHandle<Element>> {
  const opened = await evalWithPanelRetry<{ ok: boolean; reason?: string }>(
    frame,
    `(() => {
      const el = Array.from(document.querySelectorAll(".more-filter-container .major-input-ui"))
        .find((node) => {
          const item = node.closest(".filter-2-item");
          return item && getComputedStyle(item).display !== "none";
        });
      if (!(el instanceof HTMLElement)) return { ok: false, reason: "no_root" };
      el.scrollIntoView({ block: "center", inline: "nearest" });
      el.click();
      return { ok: true };
    })()`,
  );
  if (!opened.ok) {
    throw new Error(`未找到「专业」筛选项（.major-input-ui），等了 ${FILTER_PANEL_TIMEOUT_MS / 1000}s。`);
  }

  /**
   * ⚠️ 必须带 `visible: true`：页面上有**两个** `.major-dialog`（专业、资格证书），
   * 没展开的那个是 `display:none` 但仍在 DOM 里，不挑可见的会抓到「资格证书」的输入框。
   */
  const input = await frame.waitForSelector('.major-dialog .major-input input', {
    timeout: FILTER_PANEL_TIMEOUT_MS,
    visible: true,
  });
  if (!input) {
    throw new Error('「专业」弹层没出来（.major-dialog .major-input input）。');
  }
  await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  return input;
}

/**
 * 关「专业」弹层：`confirm` 为真点「确定」落选中项，否则点「取消」丢弃。
 * 弹层本来就没开时点不到按钮，对「取消」来说这不是错（收拾残局用得上）。
 */
async function closeMajorDialog(frame: Frame, confirm: boolean): Promise<void> {
  const wantText = confirm ? '确定' : '取消';
  const ok = (await frame.evaluate(`(() => {
    const norm = (v) => (v ?? "").replace(/\\s+/g, "").trim();
    const btns = Array.from(${VISIBLE_MAJOR_DIALOG}?.querySelectorAll(".major-footer-btns *") ?? []);
    const hit = btns.find((el) => norm(el.textContent) === ${JSON.stringify(wantText)});
    if (!(hit instanceof HTMLElement)) return false;
    hit.click();
    return true;
  })()`)) as boolean;
  if (!ok && confirm) {
    throw new Error('「专业」弹层里没找到「确定」按钮，选中的专业可能没生效。');
  }
  if (ok) {
    await sleepRandom(FILTER_SETTLE_MS.min, FILTER_SETTLE_MS.max);
  }
}

function requireSearchReference(index?: number, snapshotRef?: string): void {
  if (index === undefined || !Number.isSafeInteger(index) || index < 1 || !snapshotRef) {
    throw new Error('搜索池须同时提供原 --index 序号和该行快照引用 --snapshot-ref；禁止按姓名补发。');
  }
}

export async function openNormalSearchResumePreview(
  frame: Frame,
  target: string,
  index?: number,
  snapshotRef?: string,
): Promise<{ name: string; index: number }> {
  requireSearchReference(index, snapshotRef);
  const selection = await openNormalSearchResumeDetail(frame, target, index, snapshotRef);
  return { name: selection.name, index: selection.index };
}

export async function openNormalSearchResumeDetail(
  frame: Frame,
  target: string,
  index?: number,
  snapshotRef?: string,
): Promise<SearchPoolSelection> {
  const selection = await selectSearchPoolCandidate(frame, { target, index, snapshotRef, match: 'name' });
  await frame.evaluate(`(() => {
    ${validatedSearchSelectionScript(selection, '简历点击前')}
    const nameLabel = picked.querySelector(".name-label");
    if (!(nameLabel instanceof HTMLElement)) throw new Error("候选人简历入口 .name-label 不存在；未点击。");
    nameLabel.scrollIntoView({ block: "center", inline: "nearest" });
    (() => { ${validatedSearchSelectionScript(selection, '简历滚动后')} })();
    if (picked.querySelector(".name-label") !== nameLabel) throw new Error("候选人简历入口已变化；未点击。");
    nameLabel.click();
  })()`);
  await sleepRandom(RESUME_PREVIEW_OPEN_GAP_MS.min, RESUME_PREVIEW_OPEN_GAP_MS.max);
  return selection;
}

/**
 * 搜索池卡片上「开聊」按钮的文案白名单（前缀匹配）。
 *
 * ⚠️ 平台 2026-10 改版：按钮文案由「畅聊卡 N/M」变为「立即沟通(N/M)」，类名也由
 * `btn-getcontact` 变为 `btn position-rights`。同卡片还有「不感兴趣」，故只能按文案
 * 白名单挑按钮，不能取卡片里第一个 `button`——取错会把候选人标成不合适。
 * 加了 `^` 前缀锚定：宁可漏判（报错文案会列出卡片内按钮供排查），也不误点。
 *
 * ⚠️ 2026-10-10 补充：部分候选人卡片上没有「畅聊/立即沟通」，只显示「联系Ta」——
 * 「联系Ta」只表示开聊入口，实际凭据须由模式和确认弹层验证，
 * 故并入白名单（大小写用 `[Tt][Aa]` 兜住）。
 */
export const SEARCH_POOL_CONTACT_LABEL_PATTERN = '^(立即沟通|继续沟通|畅聊卡|畅聊|沟通|联系[Tt][Aa])';

async function selectSearchPoolCandidate(
  frame: Frame,
  locator: { index?: number; snapshotRef?: string; target?: string; match?: 'name' | 'name-and-summary' },
): Promise<SearchPoolSelection> {
  const targetIndexExpr = locator.index !== undefined ? JSON.stringify(locator.index - 1) : undefined;
  return (await frame.evaluate(`(() => {
    const frameBinding = window.__bossCliSearchFrameBinding;
    if (!frameBinding) throw new Error("缺少当前搜索 frame 绑定；请重新执行 boss search。");
    const searchWindow = window;
    const searchDocument = document;
    ${validateSearchSnapshotScript(locator.match === 'name' ? '简历定位' : '沟通定位', targetIndexExpr)}
    const wantIndex = ${JSON.stringify(locator.index ?? null)};
    const requestedRef = ${JSON.stringify(locator.snapshotRef ?? null)};
    if (requestedRef !== null && requestedRef !== rowReference(snapshot.id, wantIndex)) failSnapshot("快照引用与序号不匹配");
    const raw = ${JSON.stringify((locator.target ?? '').trim())};
    const loose = (v) => norm(v).replace(/[*＊\\s]/g, "").toLowerCase();
    const key = loose(raw);
    const nameOnly = ${JSON.stringify(locator.match === 'name')};
    const matchesCandidate = info => key && (loose(info.name).includes(key) ||
      (!nameOnly && loose(info.summary).includes(key)));
    const matches = card => matchesCandidate(readCandidate(card));
    let index = wantIndex;
    if (index !== null) {
      if (!Number.isInteger(index) || index < 1 || index > snapshot.cards.length) throw new Error("搜索快照中没有此序号。");
      const pickedCard = snapshot.cards[index - 1];
      if (!domIndexMap.has(pickedCard)) failSnapshot("目标卡片已移出");
      if (raw && !matches(pickedCard)) throw new Error("--index 与候选人关键词不匹配，目标冲突；未点击任何候选人。");
    } else {
      const origHits = snapshot.fingerprints
        .map((fp, i) => matchesCandidate(JSON.parse(fp)) ? i + 1 : null)
        .filter(i => i !== null);
      const domHits = cards.filter(card => matches(card));
      if (origHits.length !== 1 || domHits.length !== 1 || snapshot.cards[origHits[0] - 1] !== domHits[0]) {
        throw new Error("搜索快照中关键词没有唯一匹配；请核对后用 --index 指定。");
      }
      index = origHits[0];
    }
    const name = readCandidate(snapshot.cards[index - 1]).name;
    if (!name) throw new Error("搜索快照目标没有可核对的姓名；未点击候选人。");
    return { snapshotId: snapshot.id, frameBinding, index, name };
  })()`)) as SearchPoolSelection;
}

async function validateSearchPoolSelection(frame: Frame, selection: SearchPoolSelection, stage: string): Promise<void> {
  await frame.evaluate(`(() => { ${validatedSearchSelectionScript(selection, stage)} })()`);
}

async function clickSearchPoolContactButton(frame: Frame, selection: SearchPoolSelection): Promise<
  | { kind: 'no_btn'; name: string; hint: string[] }
  | { kind: 'disabled'; name: string; text: string }
  | { kind: 'clicked'; index: number; name: string; text: string; summary: string }
> {
  return (await frame.evaluate(`(() => {
    ${validatedSearchSelectionScript(selection, '联系前')}
    const { name, summary } = readCandidate(picked);
    const contactByText = new RegExp(${JSON.stringify(SEARCH_POOL_CONTACT_LABEL_PATTERN)});
    const btn = Array.from(picked.querySelectorAll("button, .btn-getcontact"))
      .find(el => contactByText.test(norm(el.textContent)));
    if (!(btn instanceof HTMLElement)) return { kind: "no_btn", name, hint: Array.from(picked.querySelectorAll("button")).map(el => norm(el.textContent)).filter(Boolean).slice(0, 8) };
    const text = norm(btn.textContent);
    if (/disabled|forbid|ban/i.test(btn.className || "") || btn.getAttribute("disabled") !== null) return { kind: "disabled", name, text };
    btn.scrollIntoView({ block: "center", inline: "nearest" });
    (() => { ${validatedSearchSelectionScript(selection, '联系滚动后')} })();
    if (!Array.from(picked.querySelectorAll("button, .btn-getcontact")).includes(btn) || norm(btn.textContent) !== text ||
        /disabled|forbid|ban/i.test(btn.className || "") || btn.getAttribute("disabled") !== null) {
      throw new Error("沟通按钮已变化；未点击。");
    }
    btn.click();
    return { kind: "clicked", index: pickedIndex + 1, name, text, summary };
  })()`)) as never;
}

/**
 * 候选人详情面板（右侧）里「选择开聊模式」的当前值。
 *
 * 平台有两套开聊凭据：**账号权益**（VVIP）与**畅聊卡**。默认走账号权益；
 * 账号权益弹层不证明耗尽；只有明确不足才允许切卡。
 * 无明确失败证据时不补发，避免重复发送。
 * ⚠️ 该模式是**全局且持久**的——切一次之后列表卡按钮会从「联系Ta」变成「畅聊卡 N/M」。
 */
export type SearchPoolChatModeState = {
  present: boolean;
  /** 当前选中项文案，如「使用账号权益进行沟通」/「使用畅聊卡进行沟通」 */
  current: string;
  options: string[];
  /** selector = 旧版开聊模式下拉；account-button = 新版详情面板只有账号权益按钮 */
  source?: 'selector' | 'account-button';
};

// 搜索详情的身份在 .resume-simple-box 上，外层 right-side 和内层 item-detail 不是独立人选。
const SEARCH_DETAIL_DOM = `
  const visibleDetail = el => {
    for (let node = el; node; node = node.parentElement) {
      const style = window.top.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" ||
          Number(style.opacity) === 0 || style.contentVisibility === "hidden" ||
          /(?:^|\\s)\\S+-leave-(?:active|to)(?:\\s|$)/.test(node.className)) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const within = (node, root) => {
    for (; node; node = node.parentElement) if (node === root) return true;
    return false;
  };
  const detailPanels = doc => {
    const boxes = Array.from(doc.querySelectorAll(".resume-simple-box"));
    const other = Array.from(doc.querySelectorAll(".resume-right-side, .resume-item-detail"))
      .filter(el => !boxes.some(box => within(el, box) || within(box, el)));
    return [...boxes, ...other.filter(el => !other.some(parent => parent !== el && within(el, parent)))];
  };
  const detailId = el => el.matches(".resume-simple-box") ? el.__vue__?.$props?.geekInfo?.encryptGeekId : undefined;
  // 折叠时 .chat-modes 隐藏，图标没有可见文字，仍须计入可见控件中的选项。
  const visibleModeWraps = el => Array.from(el.querySelectorAll(".change-chat-mode-wrap"))
    .filter(visibleDetail).map(wrap => ({ wrap, items: Array.from(wrap.querySelectorAll(".chat-mode")) }));
  const hasModeContent = ({ wrap, items }) => items.length || wrap.textContent.trim();
  const activeDetails = roots => roots.filter(el => visibleDetail(el) &&
    (detailId(el) != null || (el.innerText ?? el.textContent).trim() ||
      Array.from(el.querySelectorAll("button, .chat-mode")).some(visibleDetail) ||
      visibleModeWraps(el).some(hasModeContent)));
`;

function searchPoolChatModeScript(selection: SearchPoolSelection, stage: 'account' | 'card' | 'read'): string {
  return `(async () => {
    ${SEARCH_DETAIL_DOM}
    const start = Date.now();
    const stage = ${JSON.stringify(stage)};
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const list = (el, sel) => Array.from(el.querySelectorAll(sel));
    const label = el => el.textContent.replace(/\\s+/g, " ").trim();
    const kind = text => /^使用(?:V?VIP)?账号权益进行沟通$/.test(text) ? "account" :
      text === "使用畅聊卡进行沟通" ? "card" : null;
    const checked = el => /(?:^|\\s)checked(?:\\s|$)/.test(el.className);
    let counts, pending;
    const fail = status => {
      throw new Error("无法识别详情面板当前开聊模式或切换失败；停止操作。脱敏诊断 stage=" + stage +
        " elapsedMs=" + (Date.now() - start) + " " + counts + " status=" + status);
    };
    const assertEnabled = el => {
      for (let node = el; node; node = node.parentElement) {
        if (node.disabled || node.inert || node.getAttribute("disabled") !== null || node.getAttribute("inert") !== null ||
            node.getAttribute("aria-disabled") === "true" || node.getAttribute("aria-busy") === "true" ||
            /(?:^|\\s)(?:is-)?(?:disabled|loading)(?:\\s|$)/.test(node.className)) fail("disabled");
      }
    };
    let boundRoot;
    const read = () => {
      const expectedId = (() => {
        ${validatedSearchSelectionScript(selection, '开聊模式')}
        return candidateId(picked);
      })();
      const panels = detailPanels(document);
      const roots = activeDetails(panels);
      const wraps = list(document, ".change-chat-mode-wrap");
      const root = roots[0];
      const visibleWraps = roots.flatMap(visibleModeWraps);
      const controls = visibleWraps.filter(hasModeContent);
      const loose = roots.flatMap(el => list(el, ".chat-mode.checked"))
        .filter(el => visibleDetail(el) && !visibleWraps.some(({ wrap }) => within(el, wrap)));
      const modes = controls.flatMap(control => control.items).concat(loose);
      const selected = modes.filter(checked);
      const buttons = roots.flatMap(el => list(el, "button.position-rights, button.prop-card-chat").filter(visibleDetail));
      counts = "panels=" + panels.length + " visiblePanels=" + roots.length +
        " wraps=" + wraps.length + " visibleWraps=" + visibleWraps.length +
        " modes=" + modes.length + " checked=" + selected.length + " buttons=" + buttons.length;
      if (roots.length > 1) fail("multiple-details");
      if (boundRoot && root !== boundRoot) fail("detail-changed");
      if (!root) { pending = "no-detail"; return null; }
      const id = detailId(root);
      if (id == null || id === "") {
        if (boundRoot) fail("identity-lost");
        pending = "unbound-detail";
        return null;
      }
      if (id !== expectedId) fail("identity-mismatch");
      boundRoot = root;
      if (loose.length || controls.length > 1 || selected.length > 1 || buttons.length > 1) fail("conflict");
      const button = buttons[0];
      const rights = button?.matches(".position-rights");
      if (button && rights && button.matches(".prop-card-chat")) fail("conflict");
      if (modes.length) {
        const options = modes.map(label);
        const kinds = options.map(kind);
        if (kinds.includes(null)) fail("unknown-option");
        if (new Set(kinds).size !== modes.length) fail("conflict");
        if (!selected.length) { pending = "no-selection"; return null; }
        const current = label(selected[0]);
        if (button && rights !== (kind(current) === "account")) fail("conflict");
        const { wrap } = controls[0];
        return { root, wrap, arrow: wrap.querySelector(".arrow") || wrap, modes, options, kinds, current };
      }
      if (controls.length || !rights) { pending = "no-mode"; return null; }
      assertEnabled(button);
      const text = label(button);
      if (!/^立即沟通\\s*(?:\\(\\s*\\d+\\s*\\/\\s*\\d+\\s*\\)|（\\s*\\d+\\s*\\/\\s*\\d+\\s*）)$/.test(text)) fail("unknown-button");
      const current = "使用账号权益进行沟通";
      return { root, button, text, modes: [], options: [current], kinds: [], current };
    };

    let before = read();
    for (let i = 0; !before && i < 12; i++) {
      await sleep(200);
      before = read();
    }
    if (!before) fail(pending);
    const reread = () => {
      const now = read();
      if (!now || now.wrap !== before.wrap || now.arrow !== before.arrow ||
          now.button !== before.button || now.text !== before.text ||
          now.modes.length !== before.modes.length ||
          now.modes.some((el, i) => el !== before.modes[i] || now.options[i] !== before.options[i])) fail("control-changed");
      return now;
    };
    const unchanged = () => {
      if (reread().current !== before.current) fail("selection-changed");
    };
    await sleep(150);
    unchanged();
    let result = before;
    if (stage !== "read" && kind(before.current) !== stage) {
      const target = before.modes[before.kinds.indexOf(stage)];
      if (!target) fail("missing-option");
      const dispatch = (el, type) => {
        unchanged();
        assertEnabled(el);
        el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      };
      for (const type of ["mouseenter", "mouseover"]) {
        dispatch(before.arrow, type);
        await Promise.resolve();
      }
      await sleep(300);
      for (const type of ["mousedown", "mouseup", "click"]) {
        dispatch(target, type);
        await Promise.resolve();
      }
      for (let i = 0; i < 50; i++) {
        await sleep(100);
        result = reread();
        if (kind(result.current) === stage) break;
      }
      if (kind(result.current) !== stage) fail("switch-timeout");
      await sleep(100);
      result = reread();
      if (kind(result.current) !== stage) fail("switch-changed");
    }
    return { present: true, current: result.current, options: result.options, source: result.wrap ? "selector" : "account-button" };
  })()`;
}

export async function readSearchPoolChatMode(page: Page, selection: SearchPoolSelection): Promise<SearchPoolChatModeState> {
  return await page.evaluate(searchPoolChatModeScript(selection, 'read')) as SearchPoolChatModeState;
}

export async function ensureSearchPoolChatMode(
  page: Page, mode: 'account' | 'card', selection: SearchPoolSelection,
): Promise<SearchPoolChatModeState> {
  return await page.evaluate(searchPoolChatModeScript(selection, mode)) as SearchPoolChatModeState;
}

/** 调用方必须先确认账号权益明确不足。 */
export async function ensureSearchPoolChatCardMode(page: Page, selection: SearchPoolSelection): Promise<SearchPoolChatModeState> {
  return ensureSearchPoolChatMode(page, 'card', selection);
}

export async function closeSearchPoolDetailPanel(page: Page, timeoutMs = 3_000): Promise<boolean> {
  return Boolean(await page.evaluate(`(async () => {
    ${FLUSH_STALLED_VUE_LEAVE_HELPER}
    const visible = el => {
      if (!(el instanceof HTMLElement)) return false;
      for (let node = el; node; node = node.parentElement) {
        const style = window.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" ||
            Number(style.opacity) === 0 || style.contentVisibility === "hidden") return false;
      }
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    };
    const panels = () => Array.from(document.querySelectorAll(".dialog-lib-resume")).filter(visible);
    if (panels().length === 0) return true;
    const closeSel = ".boss-popup__close, .boss-dialog__close, .close-btn, .icon-close, .drawer-close";
    const clickedAt = Date.now();
    for (const panel of panels()) {
      const btn = Array.from(panel.querySelectorAll(closeSel)).find(visible);
      if (btn instanceof HTMLElement) {
        btn.scrollIntoView({ block: "center", inline: "nearest" });
        btn.click();
      }
    }
    const deadline = Date.now() + ${JSON.stringify(timeoutMs)};
    for (;;) {
      const currentPanels = panels();
      if (currentPanels.length === 0) return true;
      const elapsed = Date.now() - clickedAt;
      if (document.hidden || elapsed >= 200) {
        const forceAfterMs = elapsed >= 350;
        for (const panel of currentPanels) {
          flushStalledVueLeave(panel, forceAfterMs);
        }
        if (panels().length === 0) return true;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return false;
      await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining)));
    }
  })()`));
}

async function openSearchPoolCardDetail(frame: Frame, selection: SearchPoolSelection): Promise<void> {
  await frame.evaluate(`(() => {
    ${validatedSearchSelectionScript(selection, '详情入口')}
    ${SEARCH_DETAIL_DOM}
    if (activeDetails(detailPanels(topWindow.document)).length) {
      throw new Error("仍有可见候选人详情；未重新打开详情或点击沟通。");
    }
    const nameLabel = picked.querySelector(".name-label");
    if (!(nameLabel instanceof HTMLElement)) throw new Error("候选人详情入口不存在；未点击沟通按钮。");
    ["mousedown", "mouseup", "click"].forEach(ev => {
      (() => { ${validatedSearchSelectionScript(selection, '详情点击前')} })();
      if (picked.querySelector(".name-label") !== nameLabel) throw new Error("候选人详情入口已变化；未继续点击。");
      nameLabel.dispatchEvent(new MouseEvent(ev, { bubbles: true }));
    });
  })()`);
  await sleepRandom(1200, 1800);
  await validateSearchPoolSelection(frame, selection, '详情后');
}

/**
 * 账号权益弹层「使用VVIP账号沟通权益联系牛人」的确认按钮是「立即沟通」，
 * 与畅聊卡弹层的「搜索畅聊卡(N/M)」区分开——只有后者才真的走畅聊卡。
 * 仅用于识别按钮类型，不能据此判断账号权益是否耗尽。
 */
export function isChatCardDialog(label: string): boolean {
  return /畅聊卡/.test(label);
}

/** 标题不是耗尽证据；只接受当前弹层明确不足且确认不可用。 */
export function searchPoolDialogFunding(state: GreetCardDialogState): 'account' | 'exhausted' | 'card' | 'unknown' {
  if (!state.present) return 'unknown';
  if (state.title === '选择该牛人开聊职位' && CARD_DIALOG_CONFIRM_PATTERN.test(state.confirmLabel)) return state.confirmDisabled ? 'unknown' : 'card';
  if (!ACCOUNT_DIALOG_TITLE_PATTERN.test(state.title) || state.confirmLabel !== '立即沟通') return 'unknown';
  const exhausted = /^\s*(?:V?VIP)?账号(?:沟通)?权益(?:已耗尽|已用完|不足)[。！!；;]?\s*$/m.test(state.text);
  if (state.confirmDisabled && exhausted) return 'exhausted';
  if (state.confirmDisabled || exhausted) return 'unknown';
  return 'account';
}

export async function captureSearchPoolSnapshot(frame: Frame, expectedCandidateIds?: string[], expectedState?: ExpectedSearchState): Promise<NormalSearchCandidate[]> {
  return (await frame.evaluate(`(() => {
    ${SEARCH_CANDIDATE_READER_SCRIPT}
    const expected = ${JSON.stringify(expectedState ?? null)};
    if (expected) {
      const topWindow = window.top;
      if (topWindow.location.origin !== "https://www.zhipin.com" || topWindow.location.pathname.replace(/\\/+$/, "") !== "/web/chat/search") {
        throw new Error("采集快照时主页面已离开搜索页；未创建搜索快照。");
      }
      const boundIframe = (() => {
        const document = topWindow.document;
        const window = topWindow;
        ${VISIBLE_SEARCH_IFRAME_SCRIPT}
        return iframe;
      })();
      if (!boundIframe || boundIframe.contentDocument !== document) throw new Error("采集快照时当前搜索 iframe 绑定已变化；未创建搜索快照。");
      const job = norm(document.querySelector(".search-current-job")?.textContent);
      const keyword = document.querySelector(".search-input")?.value;
      const cityLabel = norm(document.querySelector(".city-wrap .city")?.textContent);
      const city = cityLabel === "城市" ? "" : cityLabel;
      const exclusionSpecs = ${JSON.stringify(SEARCH_EXCLUSION_FILTERS.map(({ key, ka }) => ({ key, ka })))};
      const exclusionsOk = exclusionSpecs.every(spec => {
        if (expected[spec.key] === undefined) return true;
        const checked = Boolean(document.querySelector('label[ka="' + spec.ka + '"]')?.querySelector("input.checkbox-input")?.checked);
        return checked === Boolean(expected[spec.key]);
      });
      if ((expected.job !== undefined && job !== expected.job) ||
          (expected.keyword !== undefined && keyword !== expected.keyword) ||
          (expected.city !== undefined && city !== expected.city) ||
          !exclusionsOk) {
        throw new Error("采集快照时搜索条件已变化；未创建搜索快照。");
      }
    }
    const cards = Array.from(document.querySelectorAll(".geek-info-card"));
    const candidates = cards.map(readCandidate);
    if (new Set(candidates.map(candidate => candidate.candidateId)).size !== candidates.length) throw new Error("搜索结果候选人ID重复；不能创建可靠快照。");
    const expectedCandidateIds = ${JSON.stringify(expectedCandidateIds ?? null)};
    if (expectedCandidateIds && (candidates.length !== expectedCandidateIds.length ||
        candidates.some((candidate, i) => candidate.candidateId !== expectedCandidateIds[i]))) {
      throw new Error("采集快照时当前候选人ID与本次结果响应不一致；未创建搜索快照。");
    }
    window.__bossCliSearchSnapshot = {
      id: ${JSON.stringify(randomUUID())}, createdAt: Date.now(), cards,
      fingerprints: candidates.map(stableFingerprint),
    };
    return candidates.map((candidate, i) => ({ ...candidate,
      snapshotRef: rowReference(window.__bossCliSearchSnapshot.id, i + 1),
      contactText: norm(cards[i].querySelector(".btn-getcontact")?.textContent),
    }));
  })()`)) as NormalSearchCandidate[];
}

function renderNormalSearchCandidates(
  candidates: NormalSearchCandidate[],
  meta: {
    keyword: string;
    job: string;
    city?: string;
    degree?: string;
    exp?: string;
    age?: string;
    schools?: string[];
    others?: string[];
    exclusions?: string[];
  },
): string {
  const titleKeyword = meta.keyword ? `关键词：${meta.keyword}` : '关键词：默认/热门词';
  // 生效的筛选条件要回显：否则「怎么只有 3 个人」得靠猜是不是自己上次设的条件还挂着。
  // meta 里的每一项都来自**页面实时状态**，不是入参——打入参的话粘在平台上的旧条件不会显示。
  const conds = [
    meta.job ? `当前岗位：${meta.job}` : '',
    meta.city ? `城市：${meta.city}` : '',
    meta.degree ? `学历：${meta.degree}` : '',
    (meta.schools ?? []).length > 0 ? `院校：${(meta.schools ?? []).join('+')}` : '',
    meta.exp ? `经验：${meta.exp}` : '',
    meta.age ? `年龄：${meta.age}` : '',
    ...(meta.others ?? []),
    ...(meta.exclusions ?? []),
  ].filter(Boolean);
  const lines = [
    `常规搜索结果（${titleKeyword}${conds.length > 0 ? `；${conds.join('；')}` : ''}）`,
    `共 ${candidates.length} 人`,
  ];
  if (candidates.length === 0) {
    return lines.join('\n');
  }

  lines.push('');
  candidates.forEach((item, idx) => {
    const labelText = item.labels.length > 0 ? `｜标签:${item.labels.join('/')}` : '';
    const activeText = item.active ? `｜${item.active}` : '';
    lines.push(`${idx + 1}. ${item.name}${activeText}${item.basicInfo ? `｜${item.basicInfo}` : ''}${labelText}｜快照引用：${item.snapshotRef}`);
    if (item.summary) {
      lines.push(`   摘要: ${item.summary}`);
    }
    if (item.tags.length > 0) {
      lines.push(`   亮点: ${item.tags.join(' / ')}`);
    }
    if (item.expectation) {
      lines.push(`   ${item.expectation}`);
    }
    if (item.work.length > 0) {
      lines.push(`   经历: ${item.work.join('；')}`);
    }
    if (item.education) {
      lines.push(`   ${item.education}`);
    }
    if (item.reason) {
      lines.push(`   ${item.reason}`);
    }
  });
  return lines.join('\n');
}

export type SearchPoolGreetOptions = {
  snapshotRef?: string;
  /** 1-based 序号，绑定最近一次 search 的页面快照，15 分钟有效。 */
  index?: number;
  /** 打码姓名或摘要关键词 */
  target?: string;
  /** 弹层内改选职位（不传则用平台预选，通常即 `--job` 选中的岗位） */
  jobKeyword?: string;
  /** true = 点击沟通入口，确认弹层出现后取消，不点击确认。 */
  dryRun: boolean;
};

function formatGreetDialogFailureDetail(state: GreetCardDialogState, redactions: string[]): string {
  const sanitized = sanitizeDiagnosticText(state.text, redactions);
  const excerpt = sanitized.length <= 160 ? sanitized : `${sanitized.slice(0, 159)}…`;
  return `disabled=${state.confirmDisabled}${excerpt ? `；摘要=${excerpt}` : ''}`;
}

export type SearchPoolPreClickContext = {
  buttonText: string;
  onlineJobCount?: number;
  chatMode?: string;
  hasDefaultJob?: boolean;
  hasPropCardChat?: boolean;
};

export function detectDryRunDirectSendRisk(ctx: SearchPoolPreClickContext): string | null {
  if (/^(继续沟通|助手沟通中|联系中)/.test(ctx.buttonText)) {
    return `卡片按钮为「${ctx.buttonText}」（已在沟通或助手沟通中），点击可能直接跳转或触达，跳过点击。`;
  }
  if (ctx.onlineJobCount === 1) {
    return '当前仅 1 个在线职位（onlineJobList$.length=1），平台可能跳过确认弹层直接发出沟通。';
  }
  if (ctx.hasDefaultJob === true) {
    return '平台已记忆默认开聊职位（searchChatCardJobDefaultInfo），点击后可能跳过确认弹层直接发出沟通。';
  }
  return null;
}

async function readSearchPoolPreClickContext(
  frame: Frame,
  selection: SearchPoolSelection,
): Promise<SearchPoolPreClickContext> {
  return (await frame.evaluate(`(() => {
    ${validatedSearchSelectionScript(selection, '联系预检')}
    const contactByText = new RegExp(${JSON.stringify(SEARCH_POOL_CONTACT_LABEL_PATTERN)});
    const extraByText = /^(?:继续沟通|助手沟通中|联系中)/;
    const btn = Array.from(picked.querySelectorAll("button, .btn-getcontact"))
      .find(el => contactByText.test(norm(el.textContent)) || extraByText.test(norm(el.textContent)));
    const buttonText = btn ? norm(btn.textContent) : "";
    const vue = picked.__vue__;
    const onlineJobCount = Array.isArray(vue?.onlineJobList$) ? vue.onlineJobList$.length : undefined;
    const rawMode = vue?.currChatMode;
    const chatMode = rawMode !== undefined && rawMode !== null && String(rawMode).trim()
      ? String(rawMode).trim()
      : undefined;
    const hasRoot = Boolean(topWindow.iBossRoot);
    let hasDefaultJob = undefined;
    let hasPropCardChat = undefined;
    if (hasRoot) {
      hasDefaultJob = Boolean(topWindow.iBossRoot?.bossStore?.state?.searchChatCardJobDefaultInfo);
      hasPropCardChat = Boolean(topWindow.PropCardChat && typeof topWindow.PropCardChat.combine === "function");
    }
    return { buttonText, onlineJobCount, chatMode, hasDefaultJob, hasPropCardChat };
  })()`)) as SearchPoolPreClickContext;
}

async function readSearchPoolCardButtonAfterClick(
  frame: Frame,
  selection: SearchPoolSelection,
  redactions: string[],
): Promise<string> {
  try {
    const raw = (await frame.evaluate(`(() => {
      const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
      const snapshot = window.__bossCliSearchSnapshot;
      if (!snapshot || !Array.isArray(snapshot.cards)) return "未知";
      const picked = snapshot.cards[${selection.index - 1}];
      if (!picked) return "卡片已移除";
      const currentCards = Array.from(document.querySelectorAll(".geek-info-card"));
      if (!currentCards.includes(picked)) return "卡片已移除";
      const contactByText = new RegExp(${JSON.stringify(SEARCH_POOL_CONTACT_LABEL_PATTERN)});
      const extraByText = /^(?:继续沟通|助手沟通中|联系中)/;
      const btn = Array.from(picked.querySelectorAll("button, .btn-getcontact"))
        .find((el) => contactByText.test(norm(el.textContent)) || extraByText.test(norm(el.textContent)));
      if (!btn) return "按钮已消失";
      const label = norm(btn.textContent);
      if (!label) return "未知";
      const disabled = Boolean(
        btn.disabled ||
        btn.getAttribute?.("disabled") !== null ||
        /disabled|forbid|ban/i.test(btn.className || ""),
      );
      return disabled ? label + "(disabled)" : label;
    })()`)) as string;
    return sanitizeDiagnosticText(raw, redactions) || raw || '未知';
  } catch {
    return '未知';
  }
}

const WATCHED_CONTACT_API_PATHS = new Set([
  '/wapi/zpitem/web/userItem/isShowAndItemCount.json',
  '/wapi/zpitem/web/userItem/jobList.json',
  '/wapi/zpitem/web/boss/defaultJob4Select',
  '/wapi/zpitem/web/searchChatCard/useCard',
  '/wapi/zpitem/web/searchEasyChatCard/useCard',
  '/wapi/zpitem/web/searchChatCard/preUse',
  '/wapi/zpjob/chat/start',
]);

function createSearchPoolContactApiObserver(page: Page, redactions: string[]) {
  const entries: Array<{ trace: SearchPoolPostClickApiTrace; rawMessage?: string }> = [];
  const pending: Promise<void>[] = [];
  const canListen = typeof page.on === 'function' && typeof page.off === 'function';

  const onResponse = (response: HTTPResponse) => {
    if (entries.length >= 8) return;
    let url: URL;
    try {
      url = new URL(response.url());
    } catch {
      return;
    }
    if (url.origin !== 'https://www.zhipin.com') return;
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (!WATCHED_CONTACT_API_PATHS.has(path)) return;

    const status = typeof response.status === 'function' ? response.status() : 0;
    const entry: { trace: SearchPoolPostClickApiTrace; rawMessage?: string } = {
      trace: { path, status },
    };
    entries.push(entry);

    if (typeof response.json === 'function') {
      const task = (async () => {
        try {
          const body = (await response.json()) as {
            code?: unknown;
            message?: unknown;
            msg?: unknown;
          } | null;
          if (body && typeof body === 'object') {
            if (typeof body.code === 'number' || typeof body.code === 'string') {
              entry.trace.code = body.code;
            }
            const rawMsg =
              typeof body.message === 'string'
                ? body.message
                : typeof body.msg === 'string'
                  ? body.msg
                  : '';
            if (rawMsg) entry.rawMessage = rawMsg;
          }
        } catch {}
      })();
      pending.push(task);
    }
  };

  if (canListen) {
    page.on('response', onResponse);
  }

  return {
    async collect(): Promise<SearchPoolPostClickApiTrace[]> {
      if (pending.length > 0) {
        await Promise.race([
          Promise.allSettled(pending),
          new Promise<void>((resolve) => setTimeout(resolve, 300)),
        ]);
      }
      return entries.map(({ trace, rawMessage }) => {
        if (!rawMessage) return trace;
        const sanitized = sanitizeDiagnosticText(rawMessage, redactions);
        if (!sanitized) return trace;
        return {
          ...trace,
          message: sanitized.length <= 60 ? sanitized : `${sanitized.slice(0, 59)}…`,
        };
      });
    },
    detach(): void {
      if (canListen) {
        page.off('response', onResponse);
      }
    },
  };
}

function readPagePath(page: Page): string {
  try {
    const raw = typeof page.url === 'function' ? page.url() : '';
    return new URL(raw).pathname || raw || '未知';
  } catch {
    return typeof page.url === 'function' ? page.url() || '未知' : '未知';
  }
}

function buildNoneDiagnostic(
  base: SearchPoolNoneDiagnostic,
  ctx: {
    buttonBefore: string;
    buttonAfter: string;
    pagePath: string;
    preCtx: SearchPoolPreClickContext;
    apis: SearchPoolPostClickApiTrace[];
    redactions: string[];
  },
): SearchPoolNoneDiagnostic {
  return {
    ...base,
    buttonBefore: sanitizeDiagnosticText(ctx.buttonBefore, ctx.redactions) || ctx.buttonBefore,
    buttonAfter: sanitizeDiagnosticText(ctx.buttonAfter, ctx.redactions) || ctx.buttonAfter,
    pagePath: ctx.pagePath,
    chatMode: ctx.preCtx.chatMode
      ? sanitizeDiagnosticText(ctx.preCtx.chatMode, ctx.redactions) || ctx.preCtx.chatMode
      : undefined,
    onlineJobCount: ctx.preCtx.onlineJobCount,
    hasDefaultJob: ctx.preCtx.hasDefaultJob,
    hasPropCardChat: ctx.preCtx.hasPropCardChat,
    apis: ctx.apis,
  };
}

async function runObservedSearchPoolClick(
  page: Page,
  frame: Frame,
  selection: SearchPoolSelection,
  preCtx: SearchPoolPreClickContext,
  opts: { retry?: boolean } = {},
): Promise<{
  clicked: { index: number; name: string; text: string; summary: string };
  outcome: SearchPoolPostClickOutcome;
}> {
  const preClickOverlays = await snapshotVisibleSearchPoolOverlays(page);
  if (preClickOverlays.length) throw new Error('联系入口前出现其他可见弹层；停止操作。');
  const redactions = [selection.name];
  const apiObserver = createSearchPoolContactApiObserver(page, redactions);
  let clicked: Awaited<ReturnType<typeof clickSearchPoolContactButton>>;
  let outcome: SearchPoolPostClickOutcome;
  try {
    clicked = await clickSearchPoolContactButton(frame, selection);
    if (opts.retry) {
      if (clicked.kind !== 'clicked' || clicked.name !== selection.name) {
        throw new Error('切卡后候选人定位失败；未确认、未继续重试。');
      }
    } else {
      switch (clicked.kind) {
        case 'no_btn':
          throw new Error(
            `候选人 ${clicked.name} 卡片上没有「畅聊」按钮。\n卡片内按钮：${(clicked.hint ?? []).join(' | ')}`,
          );
        case 'disabled':
          throw new Error(`候选人 ${clicked.name} 的按钮不可点（${clicked.text}）。`);
        default:
          break;
      }
    }
    if (clicked.summary) redactions.push(clicked.summary);
    outcome = await waitForSearchPoolPostClickOutcome(page, GREET_CARD_DIALOG_WAIT_MS, {
      ignoreKeys: preClickOverlays,
      redactions,
    });
  } finally {
    apiObserver.detach();
  }

  if (outcome.kind === 'none' || (outcome.kind === 'dialog' && !outcome.dialog.present)) {
    const apis = await apiObserver.collect();
    const buttonAfter = await readSearchPoolCardButtonAfterClick(frame, selection, redactions);
    const baseDiag: SearchPoolNoneDiagnostic =
      outcome.kind === 'none'
        ? outcome.diagnostic
        : {
            preOverlayCount: preClickOverlays.length,
            postOverlayCount: 0,
            ignoredOverlayCount: 0,
            toasts: [],
          };
    outcome = {
      kind: 'none',
      diagnostic: buildNoneDiagnostic(baseDiag, {
        buttonBefore: clicked.text || preCtx.buttonText,
        buttonAfter,
        pagePath: readPagePath(page),
        preCtx,
        apis,
        redactions,
      }),
    };
  }
  return { clicked, outcome };
}

async function handleNonDialogPostClickOutcome(
  page: Page,
  outcome: Exclude<SearchPoolPostClickOutcome, { kind: 'dialog' }>,
  opts: { head: string; dryRun: boolean; retry?: boolean },
): Promise<string> {
  if (outcome.kind === 'promo') {
    const closed = await closeSearchPoolOverlay(page, outcome.overlay);
    const diag = formatOverlayDiagnostic(outcome.overlay);
    const closeNote = closed
      ? '已点击该弹层的关闭按钮（未点击开通按钮）'
      : '未能自动关闭该弹层（未点击开通按钮）';
    throw new Error(
      `点击后出现 VIP/推广弹层，已停止操作（${diag}）；${closeNote}；未确认、未切卡、未重试。`,
    );
  }
  if (outcome.kind === 'unknown_overlay') {
    const diag = formatOverlayDiagnostic(outcome.overlay);
    throw new Error(
      `点击后出现未识别弹层，未点击其中任何按钮（${diag}）；未确认、未切卡、未重试。`,
    );
  }
  const diag = formatNoneDiagnostic(outcome.diagnostic);
  if (opts.retry) {
    throw new Error(`切卡后未出现畅聊卡确认弹层；未确认、未继续重试。脱敏诊断：${diag}`);
  }
  const message = [
    opts.head,
    '⚠️ 点击后未出现确认弹层。可能是平台改版、风控拦截，或该卡片无需确认。',
    `脱敏诊断：${diag}`,
    '未做进一步操作，未切换会话列表核对（保留当前搜索页）。请人工在浏览器或用 boss list --all 核对是否新增会话。',
  ].join('\n');
  if (opts.dryRun) throw new Error(`dry-run 未出现确认弹层，无法核实取消。\n脱敏诊断：${diag}\n请人工在浏览器或用 boss list --all 核对是否新增会话。`);
  return message;
}

export async function greetSearchPoolOnPage(
  page: Page,
  options: SearchPoolGreetOptions,
): Promise<string> {
  const { index, target, jobKeyword, dryRun, snapshotRef } = options;
  requireSearchReference(index, snapshotRef);
  {
    {
      const frame = await assertNormalSearchPageReadyForPreview(page);
      await flushStalledSearchPoolTransitions(page);
      if ((await snapshotVisibleSearchPoolOverlays(page)).length) {
        throw new Error('搜索页存在其他可见弹层；未点击候选人。');
      }
      const residual = await readGreetCardDialog(page);
      if (residual.present) {
        await cancelGreetCardDialog(page, undefined, residual);
      }
      // dry-run 只预览当前模式，不能修改全局持久选择。
      const selection = await selectSearchPoolCandidate(frame, { index, target, snapshotRef });
      if (!dryRun) {
        if (!(await closeSearchPoolDetailPanel(page))) {
          throw new Error('无法关闭残留候选人详情抽屉（.dialog-lib-resume）；停止操作。');
        }
        let modeReady = false;
        try {
          await openSearchPoolCardDetail(frame, selection);
          await ensureSearchPoolChatMode(page, 'account', selection);
          modeReady = true;
        } finally {
          const closed = await closeSearchPoolDetailPanel(page);
          if (modeReady && !closed) {
            throw new Error('无法关闭候选人详情抽屉（.dialog-lib-resume）；停止操作。');
          }
        }
      }
      const preCtx = await readSearchPoolPreClickContext(frame, selection);
      if (dryRun) {
        const risk = detectDryRunDirectSendRisk(preCtx);
        if (risk) {
          throw new Error(`dry-run 前置直发保护：${risk}；未点击联系入口，零触达、零消耗。`);
        }
      }

      const { clicked, outcome } = await runObservedSearchPoolClick(page, frame, selection, preCtx);
      const head = `目标：#${clicked.index} ${clicked.name}｜按钮：${clicked.text}`;
      const redactions = [clicked.name, clicked.summary].filter(Boolean);
      if (outcome.kind !== 'dialog') {
        return handleNonDialogPostClickOutcome(page, outcome, { head, dryRun });
      }
      const chooseJob = async () => {
        const requested = jobKeyword?.trim();
        const picked = requested ? await selectGreetCardDialogJob(page, requested) : '';
        const dialog = await readGreetCardDialog(page);
        if (requested && (!picked || dialog.activeJob !== picked || dialog.jobs.filter(job => job.active).length !== 1)) {
          await cancelGreetCardDialog(page);
          throw new Error('弹层选中职位与目标不一致；未确认。');
        }
        return dialog;
      };
      const state = await chooseJob();
      const lines = [head, '', renderGreetCardDialog(state)];
      if (jobKeyword?.trim()) {
        lines.push(`（已在弹层内切换职位为：${state.activeJob}）`);
      }

      if (dryRun) {
        await cancelGreetCardDialog(page, undefined, state);
        lines.push('', 'dry-run：已取消弹层并验证消失，未确认招呼、未修改持久开聊模式。');
        return lines.join('\n');
      }

      let funding = searchPoolDialogFunding(state);
      if (funding === 'exhausted') {
        await cancelGreetCardDialog(page);
        let cardModeReady = false;
        try {
          await openSearchPoolCardDetail(frame, selection);
          await ensureSearchPoolChatCardMode(page, selection);
          cardModeReady = true;
        } finally {
          const closed = await closeSearchPoolDetailPanel(page);
          if (cardModeReady && !closed) {
            throw new Error('无法关闭候选人详情抽屉（.dialog-lib-resume）；停止操作。');
          }
        }
        const retryPreCtx = await readSearchPoolPreClickContext(frame, selection);
        const { outcome: retryOutcome } = await runObservedSearchPoolClick(
          page,
          frame,
          selection,
          retryPreCtx,
          { retry: true },
        );
        if (retryOutcome.kind !== 'dialog') {
          return handleNonDialogPostClickOutcome(page, retryOutcome, { head, dryRun: false, retry: true });
        }
        Object.assign(state, await chooseJob());
        funding = searchPoolDialogFunding(state);
        if (funding !== 'card') {
          await cancelGreetCardDialog(page);
          throw new Error(
            `切卡后未得到可用畅聊卡弹层（${state.title} / ${state.confirmLabel}）；${formatGreetDialogFailureDetail(state, redactions)}；未确认、未继续重试。`,
          );
        }
        lines.push('账号权益明确不足且确认不可用；已验证切卡模式和新弹层。', renderGreetCardDialog(state));
      } else if (funding !== 'account') {
        if (isKnownGreetCardDialog(state)) {
          await cancelGreetCardDialog(page, undefined, state);
        }
        throw new Error(
          `无法可靠确认账号权益状态（${state.title} / ${state.confirmLabel}）；${formatGreetDialogFailureDetail(state, redactions)}；未确认、未切卡、未重试。`,
        );
      }
      if (!state.activeJob || state.jobs.filter(j => j.active).length !== 1) {
        await cancelGreetCardDialog(page);
        throw new Error('没有可验证的已选职位；未确认。');
      }
      try {
        await validateSearchPoolSelection(frame, selection, '确认前');
      } catch (error) {
        await cancelGreetCardDialog(page);
        throw error;
      }
      const confirmed = await confirmGreetCardDialog(page, state, selection);
      if (!confirmed) {
        await cancelGreetCardDialog(page);
        throw new Error('确认按钮不可用或弹层状态已变化，已尝试取消；未重试。');
      }
      await sleepRandom(600, 1200);
      const after = await readGreetCardDialog(page);
      lines.push(
        '',
        after.present
          ? '已点击确认但弹层仍在；发送结果未确认，未自动补发。'
          : `已提交${funding === 'account' ? '账号权益' : '畅聊卡'}确认（${state.confirmLabel}）；弹层已关闭，发送和实际扣费结果未确认，未自动补发。`,
      );
      return lines.join('\n');
    }
  }
}

export async function runSearchPoolGreet(options: SearchPoolGreetOptions): Promise<string> {
  return withBossSessionPage((page) => greetSearchPoolOnPage(page, options), {
    retryOnContextDestroyed: false,
    ensureChatShell: false,
    ensureMenuList: false,
  });
}

export type NormalSearchOptions = {
  keyword?: string;
  jobKeyword?: string;
  /** 不传则读 `BOSS_SEARCH_CITY`；仍为空就完全不碰城市控件。 */
  city?: string;
  degree?: string;
  /** 学历要求的自定义区间，如 `大专-本科`；与 `degree` 互斥 */
  degreeRange?: string;
  schools?: string[];
  /** 经验要求，单选：在校/应届 / 25年毕业 / 1-3年 / 3-5年 / 5-10年 等 */
  exp?: string;
  /** 经验要求的自定义区间，如 `3-8`；与 `exp` 互斥 */
  expRange?: string;
  /** 年龄要求，单选：20-25 / 25-30 / 30-35 / 35-40 / 40-50 / 50以上 */
  age?: string;
  /** 年龄要求的自定义区间，如 `23-27`；与 `age` 互斥 */
  ageRange?: string;
  /** 求职状态，可多选：离职-随时到岗 / 在职-暂不考虑 / 在职-考虑机会 / 在职-月内到岗 */
  status?: string[];
  /** 跳槽频率，单选：5年少于3份 / 时间≥1年 */
  jobHop?: string;
  /** 专业，可多选，最多 10 个 */
  majors?: string[];
  /** 过滤近14天查看（viewResume=1） */
  excludeViewed?: boolean;
  /** 近30天未和同事交换简历（exchangeResume=1） */
  excludeColleagueExchange?: boolean;
};

export async function runNormalSearch(opts: NormalSearchOptions = {}, withSessionPage = withBossSessionPage): Promise<string> {
  const kw = (opts.keyword ?? '').trim();
  const jobKw = (opts.jobKeyword ?? '').trim();
  const city = (opts.city ?? defaultSearchCityFromEnv()).trim();
  const degree = (opts.degree ?? '').trim();
  const degreeRange = (opts.degreeRange ?? '').trim();
  const schools = (opts.schools ?? []).map((s) => s.trim()).filter(Boolean);
  const exp = (opts.exp ?? '').trim();
  const expRange = (opts.expRange ?? '').trim();
  const age = (opts.age ?? '').trim();
  const ageRange = (opts.ageRange ?? '').trim();
  if (degree && degreeRange) {
    throw new Error('--degree 和 --degree-range 只能给一个：预设档位和自定义区间在页面上是互斥的。');
  }
  if (exp && expRange) {
    throw new Error('--exp 和 --exp-range 只能给一个：预设档位和自定义区间在页面上是互斥的。');
  }
  if (age && ageRange) {
    throw new Error('--age 和 --age-range 只能给一个：预设档位和自定义区间在页面上是互斥的。');
  }
  const status = (opts.status ?? []).map((s) => s.trim()).filter(Boolean);
  const jobHop = (opts.jobHop ?? '').trim();
  const majors = (opts.majors ?? []).map((s) => s.trim()).filter(Boolean);
  if (kw.length > 20) {
    throw new Error('常规搜索关键词最多 20 个字符。');
  }
  try {
    return await withSessionPage(async (page) => {
      await invalidateSearchSnapshots(page);
      let frame = await ensureInNormalSearchPage(page);
      if (!kw) {
        return '未提供关键词，本次仅进入搜索页，未执行查询。\n已清除旧搜索快照。请提供关键词执行 boss search <关键词>。';
      }

      /**
       * 岗位：给了关键字就按关键字选，**没给就切「不限职位」**。
       * 以前没给是「保持上次的岗位」——跨命令沿用上一次的状态，结果不可预测，
       * 同一条命令跑两次可能搜的是两个池子。
       */
      const selectedJob = await prepareNormalSearchJob(page, frame, jobKw);
      const expectedJob = selectedJob.label;
      frame = selectedJob.frame;

      /**
       * 清空上一轮残留的筛选条件，**再**按本次参数重设。
       * 不清的话「这次怎么只有 3 个人」永远得靠猜是不是上次的条件还挂着。
       * 必须在设条件之前——它会把学历 / 院校 / 其他筛选一起归零。
       */
      await resetNormalSearchFilters(frame, page);
      frame = await settleNormalSearchFrame(page, { job: expectedJob });
      await assertNormalSearchFiltersClear(frame);

      // 顺序固定：岗位 → 清空 → 城市 → 学历 → 院校 → 其他筛选 → 关键词。
      // 筛选条件都在关键词之前落定，否则先搜后筛会多打一次列表请求。
      if (city) {
        await selectNormalSearchCity(frame, city);
        frame = await settleNormalSearchFrame(page, { job: expectedJob, city });
      }
      if (degree) {
        await selectNormalSearchDegree(frame, degree);
      }
      if (degreeRange) {
        const { min, max } = parseRangeArg(degreeRange);
        await selectNormalSearchDegreeRange(page, frame, min, max);
      }
      if (schools.length > 0) {
        await selectNormalSearchSchools(frame, schools);
      }
      if (exp) {
        await selectNormalSearchExp(frame, exp);
      }
      if (expRange) {
        const { min, max } = parseRangeArg(expRange);
        await selectNormalSearchExpRange(page, frame, min, max);
      }
      if (age) {
        await selectNormalSearchAge(frame, age);
      }
      if (ageRange) {
        const { min, max } = parseRangeArg(ageRange);
        await selectNormalSearchAgeRange(frame, min, max);
      }
      if (status.length > 0) {
        await selectNormalSearchStatus(frame, status);
      }
      if (jobHop) {
        await selectNormalSearchJobHop(frame, jobHop);
      }
      if (majors.length > 0) {
        await selectNormalSearchMajors(frame, majors);
      }
      const exclusionKeys: SearchExclusionFilterKey[] = SEARCH_EXCLUSION_FILTERS
        .filter((spec) => Boolean(opts[spec.key]))
        .map((spec) => spec.key);
      if (exclusionKeys.length > 0) {
        await selectNormalSearchExclusions(frame, exclusionKeys);
      }

      const expectedExclusions: Partial<ExpectedSearchState> = {};
      for (const spec of SEARCH_EXCLUSION_FILTERS) {
        expectedExclusions[spec.key] = Boolean(opts[spec.key]);
      }
      const result = await runKeywordSearch(page, frame, kw, {
        job: expectedJob,
        ...(city ? { city } : {}),
        ...expectedExclusions,
      });
      frame = await settleNormalSearchFrame(page, { job: expectedJob, keyword: kw, ...(city ? { city } : {}) }, 'results');

      // 回显一律读页面实时状态，不打入参——见 readSelectedDegree 的注释。
      const [
        currentKeyword,
        currentJob,
        currentCity,
        currentDegree,
        currentSchools,
        currentExp,
        currentAge,
        others,
        currentExclusions,
      ] = await Promise.all([
        readNormalSearchKeyword(frame),
        readCurrentSearchJob(frame),
        readSelectedCity(frame),
        readSelectedDegree(frame),
        readSelectedSchools(frame),
        readSelectedExp(frame),
        readSelectedAge(frame),
        readOtherFilters(frame),
        readSelectedExclusions(frame),
      ]);
      const expectedExclusionLabels = SEARCH_EXCLUSION_FILTERS
        .filter((spec) => Boolean(opts[spec.key]))
        .map((spec) => spec.label);
      const exclusionsEqual =
        currentExclusions.length === expectedExclusionLabels.length &&
        expectedExclusionLabels.every((label) => currentExclusions.includes(label));
      if (currentJob !== expectedJob || (kw && currentKeyword !== kw) || (city && currentCity !== city) || !exclusionsEqual) {
        throw new Error('读取结果时搜索条件已变化；未创建搜索快照。');
      }
      if (!isBossChatSearchUrl(page.url()) || await getSearchFrame(page) !== frame) throw new Error('读取结果时页面或搜索 frame 已变化；未创建搜索快照。');
      const candidates = await captureSearchPoolSnapshot(frame, result.candidateIds, {
        job: expectedJob,
        keyword: kw,
        ...(city ? { city } : {}),
        ...expectedExclusions,
      });
      return renderNormalSearchCandidates(candidates, {
        keyword: currentKeyword || kw,
        job: currentJob,
        city: currentCity,
        degree: currentDegree,
        schools: currentSchools,
        exp: currentExp,
        age: currentAge,
        others,
        exclusions: currentExclusions,
      });
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(`读取常规搜索列表失败：${message}`, { cause: e });
  }
}
