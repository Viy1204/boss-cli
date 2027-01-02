import type { Browser, CDPSession, Page, Target } from 'puppeteer-core';
import { isFrameNavigationError } from '../browser/frame_navigation.js';
import { BOSS_CHAT_INDEX_URL } from './auth.js';

const SHOULD_ALLOW_CONSOLE_CLEAR =
  process.env.BOSS_BROWSER_ALLOW_CONSOLE_CLEAR === 'true' ||
  process.env.BOSS_BROWSER_ALLOW_CONSOLE_CLEAR === '1';

const SHOULD_ALLOW_VERBOSE_CONSOLE =
  process.env.BOSS_BROWSER_ALLOW_VERBOSE_CONSOLE === 'true' ||
  process.env.BOSS_BROWSER_ALLOW_VERBOSE_CONSOLE === '1';

const BLOCKED_SECURITY_SCRIPT_PATTERNS = [
  { urlPattern: '*zhipin-security/web/boss/*', requestStage: 'Request' },
  { urlPattern: '*zhipin-boss*risk-detection*', requestStage: 'Request' },
  {
    urlPattern: '*bosszhipin.com/static/zhipin/geek/sdk/*',
    requestStage: 'Request',
  },
] as const;

const REPORT_REQUEST_PATTERNS = [
  { urlPattern: '*logapi.zhipin.com/dap/api/json*', requestStage: 'Request' },
  {
    urlPattern: '*logapi-dev.weizhipin.com/dap/api/json*',
    requestStage: 'Request',
  },
  { urlPattern: '*apm-fe.zhipin.com/wapi/zpApm/*', requestStage: 'Request' },
  {
    urlPattern: '*apm-fe-qa.weizhipin.com/wapi/zpApm/*',
    requestStage: 'Request',
  },
  { urlPattern: '*warlock.zhipin.com/wapi/warlock/*', requestStage: 'Request' },
  {
    urlPattern: '*shink.zhipin.com/wapi/dapCommon/json*',
    requestStage: 'Request',
  },
] as const;

const SHOULD_ALLOW_RISK_NAV =
  process.env.BOSS_BROWSER_ALLOW_RISK_NAV === 'true' ||
  process.env.BOSS_BROWSER_ALLOW_RISK_NAV === '1';

const RISK_NAVIGATION_PATTERNS = [
  { urlPattern: '*/web/common/403.html*', requestStage: 'Request' },
  { urlPattern: '*/web/common/nonsupport.html*', requestStage: 'Request' },
  { urlPattern: '*/web/user/safe/verify*', requestStage: 'Request' },
  { urlPattern: '*/web/passport/zp/403.html*', requestStage: 'Request' },
  { urlPattern: '*/web/passport/zp/verify.html*', requestStage: 'Request' },
  { urlPattern: '*/web/passport/zp/security.html*', requestStage: 'Request' },
  { urlPattern: '*/web/passport/cm/403.html*', requestStage: 'Request' },
  { urlPattern: '*/web/passport/cm/verify.html*', requestStage: 'Request' },
  {
    urlPattern: '*/web/passport/cm/security-check.html*',
    requestStage: 'Request',
  },
] as const;

const REPORT_REQUEST_RE =
  /(?:logapi(?:-dev)?\.(?:zhipin|weizhipin)\.com\/dap\/api\/json|apm-fe(?:-qa)?\.(?:zhipin|weizhipin)\.com\/wapi\/zpApm\/|warlock\.zhipin\.com\/wapi\/warlock\/|shink\.zhipin\.com\/wapi\/dapCommon\/json)/i;

const RISK_NAVIGATION_RE =
  /about:blank|\/web\/common\/(?:403|nonsupport)\.html|\/web\/user\/safe\/verify|\/web\/passport\/(?:zp\/(?:403|verify|security)\.html|cm\/(?:403|verify|security-check)\.html)/i;

type RequestHeaders = Record<string, string | undefined>;

type PausedKind = 'report' | 'security_script' | 'risk_navigation';

const PAUSED_LABEL: Record<PausedKind, string> = {
  report: 'report:204',
  security_script: 'block:script',
  risk_navigation: 'block:nav',
};

const POST_DATA_PREVIEW_LIMIT = 200;

function isReportRequestUrl(url: string): boolean {
  return REPORT_REQUEST_RE.test(url);
}

function isRiskNavigationUrl(url: string): boolean {
  return RISK_NAVIGATION_RE.test(url);
}

function classifyPausedRequest(url: string): PausedKind {
  if (REPORT_REQUEST_RE.test(url)) return 'report';
  if (RISK_NAVIGATION_RE.test(url)) return 'risk_navigation';
  return 'security_script';
}

function previewPostData(raw: string | undefined): string {
  if (!raw) return '';
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) return '';
  return compact.length > POST_DATA_PREVIEW_LIMIT
    ? `${compact.slice(0, POST_DATA_PREVIEW_LIMIT)}…`
    : compact;
}

function logToPageConsole(cdp: CDPSession, message: string): void {
  void cdp
    .send('Runtime.evaluate', {
      expression: `console.info(${JSON.stringify(message)})`,
      awaitPromise: false,
      returnByValue: true,
    })
    .catch((error) => {
      if (isFrameNavigationError(error)) return;
      console.error(
        '[boss-cli] CDP 诊断写入失败',
        error instanceof Error ? error.name : 'unknown',
      );
    });
}

function readRequestHeader(
  headers: RequestHeaders,
  name: string,
): string | undefined {
  const lowerName = name.toLowerCase();
  const entry = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === lowerName,
  );
  return entry?.[1];
}

function buildNoContentResponseHeaders(headers: RequestHeaders) {
  const origin =
    readRequestHeader(headers, 'origin') ?? 'https://www.zhipin.com';
  const requestedHeaders =
    readRequestHeader(headers, 'access-control-request-headers') ??
    'content-type,x-requested-with,traceid,zp_token,__zp_stoken__';
  return [
    { name: 'access-control-allow-origin', value: origin },
    { name: 'access-control-allow-credentials', value: 'true' },
    {
      name: 'access-control-allow-methods',
      value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    },
    { name: 'access-control-allow-headers', value: requestedHeaders },
    { name: 'cache-control', value: 'no-store' },
  ];
}

const BOSS_PAGE_GUARD_SCRIPT_TEMPLATE = `(function() {
  'use strict';

  var _Object = Object;
  var _defineProperty = _Object.defineProperty;
  var _getOwnPropertyDescriptor = _Object.getOwnPropertyDescriptor;
  var _Function = Function;
  var _origFunctionToString = _Function.prototype.toString;
  var _String = String;
  var _Map = Map;

  var nativeSourceMap = new _Map();
  var fakeToString = function toString() {
    if (this != null) {
      var mapped = nativeSourceMap.get(this);
      if (typeof mapped === 'string') return mapped;
    }
    return _origFunctionToString.call(this);
  };
  nativeSourceMap.set(fakeToString, 'function toString() { [native code] }');
  try {
    _defineProperty(_Function.prototype, 'toString', {
      value: fakeToString,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  } catch (e) {}

  var asNative = function(replacement, nativeName) {
    var src = 'function ' + nativeName + '() { [native code] }';
    nativeSourceMap.set(replacement, src);
    try {
      _defineProperty(replacement, 'name', {
        value: nativeName,
        writable: false,
        configurable: true,
        enumerable: false,
      });
    } catch (e) {}
    return replacement;
  };

  var replaceProtoMethod = function(proto, key, replacement) {
    try {
      var desc = _getOwnPropertyDescriptor(proto, key);
      if (!desc) return null;
      if (!desc.configurable) return null;
      _defineProperty(proto, key, {
        value: replacement,
        writable: 'writable' in desc ? !!desc.writable : true,
        configurable: true,
        enumerable: !!desc.enumerable,
      });
      return desc.value;
    } catch (e) {
      return null;
    }
  };

  var replaceProtoAccessor = function(proto, key, options) {
    try {
      var desc = _getOwnPropertyDescriptor(proto, key);
      if (!desc || !desc.configurable) return null;
      var nextDesc = {
        configurable: true,
        enumerable: !!desc.enumerable,
      };
      if (options.get || desc.get) nextDesc.get = options.get || desc.get;
      if (options.set || desc.set) nextDesc.set = options.set || desc.set;
      _defineProperty(proto, key, nextDesc);
      return desc;
    } catch (e) {
      return null;
    }
  };

  try {
    var navProto = Object.getPrototypeOf(navigator);
    if (navProto) {
      replaceProtoAccessor(navProto, 'webdriver', {
        get: asNative(function() { return false; }, 'get webdriver'),
      });
    }
  } catch (e) {}

  try {
    if (!navigator.languages || navigator.languages.length === 0) {
      var navProto2 = Object.getPrototypeOf(navigator);
      if (navProto2) {
        var langs = ['zh-CN', 'zh', 'en'];
        replaceProtoAccessor(navProto2, 'languages', {
          get: asNative(function() { return langs; }, 'get languages'),
        });
      }
    }
  } catch (e) {}

  try {
    var winProto = Object.getPrototypeOf(window);
    if (winProto) {
      replaceProtoMethod(winProto, 'close', asNative(function close() {}, 'close'));
    }
  } catch (e) {}

  try {
    var historyProto = Object.getPrototypeOf(history);
    if (historyProto) {
      var origGo = historyProto.go;
      replaceProtoMethod(historyProto, 'back', asNative(function back() {}, 'back'));
      replaceProtoMethod(historyProto, 'forward', asNative(function forward() {}, 'forward'));
      replaceProtoMethod(historyProto, 'go', asNative(function go(n) {
        if (typeof n === 'number' && n < 0) return undefined;
        return origGo.call(this, n);
      }, 'go'));
    }
  } catch (e) {}

  var BLOCK_PATH = /\\/web\\/common\\/(?:403|nonsupport)\\.html|\\/web\\/user\\/safe\\/verify|\\/web\\/passport\\/(?:zp\\/(?:403|verify|security)\\.html|cm\\/(?:403|verify|security-check)\\.html)/i;
  var isBlockedTarget = function(value) {
    var s = _String(value);
    if (s === 'about:blank') return true;
    return BLOCK_PATH.test(s);
  };
  try {
    var locProto = Location.prototype;
    var origAssign = locProto.assign;
    var origReplace = locProto.replace;
    replaceProtoMethod(locProto, 'assign', asNative(function assign(url) {
      if (isBlockedTarget(url)) return undefined;
      return origAssign.call(this, url);
    }, 'assign'));
    replaceProtoMethod(locProto, 'replace', asNative(function replace(url) {
      if (isBlockedTarget(url)) return undefined;
      return origReplace.call(this, url);
    }, 'replace'));

    var hrefDesc = _getOwnPropertyDescriptor(locProto, 'href');
    if (hrefDesc && hrefDesc.configurable && hrefDesc.set) {
      var origHrefSet = hrefDesc.set;
      _defineProperty(locProto, 'href', {
        get: hrefDesc.get,
        set: asNative(function(value) {
          if (isBlockedTarget(value)) return undefined;
          return origHrefSet.call(this, value);
        }, 'set href'),
        configurable: true,
        enumerable: !!hrefDesc.enumerable,
      });
    }
  } catch (e) {}

  if (!__SHOULD_ALLOW_CONSOLE_CLEAR__) {
    try {
      var consoleProtoForClear = Object.getPrototypeOf(console);
      var ownClearDesc = Object.getOwnPropertyDescriptor(console, 'clear');
      var protoClearDesc = consoleProtoForClear
        ? _getOwnPropertyDescriptor(consoleProtoForClear, 'clear')
        : null;
      var clearSrcDesc = ownClearDesc || protoClearDesc;
      if (clearSrcDesc && typeof clearSrcDesc.value === 'function') {
        try {
          _defineProperty(console, 'clear', {
            value: asNative(function clear() {}, 'clear'),
            writable: 'writable' in clearSrcDesc ? clearSrcDesc.writable !== false : true,
            configurable: true,
            enumerable: !!clearSrcDesc.enumerable,
          });
        } catch (_) {}
      }
    } catch (e) {}
  }

  if (!__SHOULD_ALLOW_VERBOSE_CONSOLE__) {
    try {
      var _objToString = Object.prototype.toString;
      var sanitizeArgs = function(rawArgs) {
        var len = rawArgs.length;
        var out = new Array(len);
        for (var i = 0; i < len; i++) {
          var a = rawArgs[i];
          if (a !== null && typeof a === 'object') {
            try {
              out[i] = _objToString.call(a);
            } catch (_) {
              out[i] = '[object Object]';
            }
          } else if (typeof a === 'function') {
            out[i] = '[Function: ' + (a.name || 'anonymous') + ']';
          } else {
            out[i] = a;
          }
        }
        return out;
      };
      var consoleProtoForLog = Object.getPrototypeOf(console);
      var consoleMethodNames = [
        'log', 'info', 'debug', 'warn', 'error',
        'table', 'dir', 'dirxml', 'trace',
        'group', 'groupCollapsed',
      ];
      for (var ci = 0; ci < consoleMethodNames.length; ci++) {
        (function(method) {
          var ownDesc = Object.getOwnPropertyDescriptor(console, method);
          var protoDesc = consoleProtoForLog
            ? _getOwnPropertyDescriptor(consoleProtoForLog, method)
            : null;
          var srcDesc = ownDesc || protoDesc;
          if (!srcDesc || typeof srcDesc.value !== 'function') return;
          var orig = srcDesc.value;
          var wrapped = asNative(function() {
            return orig.apply(this, sanitizeArgs(arguments));
          }, method);
          try {
            _defineProperty(console, method, {
              value: wrapped,
              writable: 'writable' in srcDesc ? srcDesc.writable !== false : true,
              configurable: true,
              enumerable: !!srcDesc.enumerable,
            });
          } catch (_) {}
        })(consoleMethodNames[ci]);
      }
    } catch (e) {}
  }
})();`;

function buildPageGuardScript(): string {
  return BOSS_PAGE_GUARD_SCRIPT_TEMPLATE.replace(
    '__SHOULD_ALLOW_CONSOLE_CLEAR__',
    SHOULD_ALLOW_CONSOLE_CLEAR ? 'true' : 'false',
  ).replace(
    '__SHOULD_ALLOW_VERBOSE_CONSOLE__',
    SHOULD_ALLOW_VERBOSE_CONSOLE ? 'true' : 'false',
  );
}

const browsersWithTargetGuard = new WeakSet<Browser>();
const pendingGuards = new WeakMap<Page, Promise<void>>();
const pagesWithPreload = new WeakSet<Page>();
const pagesWithInitGuard = new WeakSet<Page>();
const pagesWithNavigationGuard = new WeakSet<Page>();
const pagesWithRequestGuard = new WeakSet<Page>();

const RISK_BOUNCE_WINDOW_MS = 60_000;
const RISK_BOUNCE_LIMIT = 3;

const RELOAD_LOOP_WINDOW_MS = 15_000;
const RELOAD_LOOP_LIMIT = 5;

export type BossPageRiskKind = 'risk_navigation' | 'reload_loop';

export type BossPageRiskState = {
  kind: BossPageRiskKind;
  url: string;
  message: string;
};

const riskStateByPage = new WeakMap<Page, BossPageRiskState>();
const cdpSessionByPage = new WeakMap<Page, CDPSession>();

export function getBossPageRiskState(page: Page): BossPageRiskState | null {
  return riskStateByPage.get(page) ?? null;
}

export function clearBossPageRiskState(page: Page): void {
  riskStateByPage.delete(page);
}

async function relaxRiskNavigationBlocking(page: Page): Promise<void> {
  const cdp = cdpSessionByPage.get(page);
  if (!cdp) return;
  await cdp.send('Fetch.enable', {
    patterns: [...BLOCKED_SECURITY_SCRIPT_PATTERNS, ...REPORT_REQUEST_PATTERNS],
  });
}

function tripPageRisk(page: Page, state: BossPageRiskState): void {
  if (riskStateByPage.has(page)) return;
  riskStateByPage.set(page, state);
  console.error(`[boss-cli] ${state.message}`);
}

async function ensurePageInitGuard(page: Page): Promise<void> {
  if (pagesWithInitGuard.has(page)) return;
  const script = buildPageGuardScript();
  if (!pagesWithPreload.has(page)) {
    await page.evaluateOnNewDocument(script);
    pagesWithPreload.add(page);
  }
  // evaluateOnNewDocument 不覆盖已经加载的文档。
  await page.evaluate(script);
  pagesWithInitGuard.add(page);
}

function ensurePageNavigationGuard(page: Page): void {
  if (pagesWithNavigationGuard.has(page)) return;

  const bounceAt: number[] = [];
  const commitAt = new Map<string, number[]>();

  const withinWindow = (
    stamps: number[],
    now: number,
    windowMs: number,
  ): number[] => {
    const kept = stamps.filter((t) => now - t <= windowMs);
    stamps.length = 0;
    stamps.push(...kept);
    return stamps;
  };

  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    const url = frame.url();
    const now = Date.now();

    if (!isRiskNavigationUrl(url)) {
      const stamps = commitAt.get(url) ?? [];
      stamps.push(now);
      commitAt.set(url, withinWindow(stamps, now, RELOAD_LOOP_WINDOW_MS));
      if (stamps.length >= RELOAD_LOOP_LIMIT) {
        tripPageRisk(page, {
          kind: 'reload_loop',
          url,
          message: `页面在 ${RELOAD_LOOP_WINDOW_MS / 1000}s 内重复加载 ${stamps.length} 次（${url}），疑似 Boss 侧风控或安全脚本被拦导致自刷新。已停止自动干预，请在浏览器中确认页面状态。`,
        });
      }
      return;
    }

    if (riskStateByPage.has(page) || SHOULD_ALLOW_RISK_NAV) return;

    bounceAt.push(now);
    withinWindow(bounceAt, now, RISK_BOUNCE_WINDOW_MS);
    if (bounceAt.length > RISK_BOUNCE_LIMIT) {
      tripPageRisk(page, {
        kind: 'risk_navigation',
        url,
        message: `检测到 Boss 反复跳转风控/验证页（${url}），${RISK_BOUNCE_WINDOW_MS / 1000}s 内已 ${bounceAt.length} 次。已停止跳回沟通页并放行该页面：请在浏览器中完成验证/登录后重试；继续自动操作可能触发封号。`,
      });
      void relaxRiskNavigationBlocking(page)
        .then(() => page.goto(url, { waitUntil: 'load', timeout: 60_000 }))
        .catch((error) => {
          console.error(
            '[boss-cli] 熔断后恢复验证页失败',
            error instanceof Error ? error.name : 'unknown',
          );
        });
      return;
    }

    void page
      .goto(BOSS_CHAT_INDEX_URL, { waitUntil: 'load', timeout: 60_000 })
      .catch(() => {
        console.error(`[boss-cli] 风险页导航恢复失败：${url}`);
      });
  });
  pagesWithNavigationGuard.add(page);
}

async function ensurePageRequestGuard(page: Page): Promise<void> {
  if (pagesWithRequestGuard.has(page)) return;
  const cdp = await page.createCDPSession();
  cdpSessionByPage.set(page, cdp);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Fetch.enable', {
    patterns: [
      ...BLOCKED_SECURITY_SCRIPT_PATTERNS,
      ...REPORT_REQUEST_PATTERNS,
      ...(SHOULD_ALLOW_RISK_NAV ? [] : RISK_NAVIGATION_PATTERNS),
    ],
  });
  cdp.on('Fetch.requestPaused', (params) => {
    const url = params.request.url;
    const method = params.request.method;
    const kind = classifyPausedRequest(url);
    const label = PAUSED_LABEL[kind];

    if (kind === 'report') {
      const body = previewPostData(params.request.postData);
      logToPageConsole(
        cdp,
        body
          ? `[boss-cli][${label}] ${method} ${url} body=${body}`
          : `[boss-cli][${label}] ${method} ${url}`,
      );
      void cdp
        .send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: 204,
          responsePhrase: 'No Content',
          responseHeaders: buildNoContentResponseHeaders(
            params.request.headers,
          ),
        })
        .catch(() => {
          console.error(`[boss-cli] 日志上报请求拦截响应失败：${url}`);
        });
      return;
    }

    logToPageConsole(cdp, `[boss-cli][${label}] ${method} ${url}`);
    void cdp
      .send('Fetch.failRequest', {
        requestId: params.requestId,
        errorReason: 'BlockedByClient',
      })
      .catch(() => {
        console.error(`[boss-cli] 风险请求阻断失败：${url}`);
      });
  });
  pagesWithRequestGuard.add(page);
}

function tripIfAlreadyOnRiskPage(page: Page): void {
  if (SHOULD_ALLOW_RISK_NAV) return;
  let url = '';
  try {
    url = page.url();
  } catch {
    return;
  }
  if (!url || url === 'about:blank' || !isRiskNavigationUrl(url)) return;
  tripPageRisk(page, {
    kind: 'risk_navigation',
    url,
    message: `当前页面停留在 Boss 验证/风控页（${url}）。已停止自动操作：请在浏览器中完成验证或重新登录后重试。`,
  });
}

async function installPageGuards(page: Page): Promise<void> {
  if (page.isClosed()) return;
  await ensurePageInitGuard(page);
  ensurePageNavigationGuard(page);
  await ensurePageRequestGuard(page);
  tripIfAlreadyOnRiskPage(page);
}

export async function installBossPageGuards(page: Page): Promise<void> {
  const pending = pendingGuards.get(page);
  if (pending) return pending;
  const installing = installPageGuards(page);
  pendingGuards.set(page, installing);
  try {
    await installing;
  } finally {
    pendingGuards.delete(page);
  }
}

async function installBackgroundPageGuards(page: Page): Promise<void> {
  try {
    await installBossPageGuards(page);
  } catch (error) {
    if (
      !pagesWithPreload.has(page) ||
      pagesWithInitGuard.has(page) ||
      !isFrameNavigationError(error)
    )
      throw error;
    console.error(
      '[boss-cli] 其他标签页正在导航，当前文档上下文已销毁，新文档守卫已注册。',
    );
  }
}

async function installTargetPageGuards(target: Target): Promise<void> {
  if (target.type() !== 'page') return;
  const page = await target.page();
  if (!page || page.isClosed()) return;
  await installBackgroundPageGuards(page);
}

export async function installBossBrowserPageGuards(
  browser: Browser,
  active?: Page,
): Promise<void> {
  if (!browsersWithTargetGuard.has(browser)) {
    browser.on('targetcreated', (target) => {
      void installTargetPageGuards(target).catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[boss-cli] 新页面防护安装失败：${msg}`);
      });
    });
    browsersWithTargetGuard.add(browser);
  }

  if (active) await installBossPageGuards(active);
  for (const page of await browser.pages()) {
    if (page !== active && !page.isClosed())
      await installBackgroundPageGuards(page);
  }
}
