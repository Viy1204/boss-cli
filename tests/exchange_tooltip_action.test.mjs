import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/toolset/action.ts', import.meta.url),
  'utf8',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});

function createFixture(options = {}) {
  const {
    inChatIndex = true,
    hasCandidateChat = true,
    availability = { found: true, available: true },
    clicked = true,
    confirmed = true,
    waitError = null,
  } = options;

  const events = [];
  const evaluateScripts = [];
  const waitCalls = [];

  const page = {
    url: () =>
      inChatIndex
        ? 'https://www.zhipin.com/web/chat/index'
        : 'https://www.zhipin.com/web/geek/recommend',
    $: async (selector) => {
      events.push(['$', selector]);
      return hasCandidateChat ? {} : null;
    },
    evaluate: async (script) => {
      assert.equal(typeof script, 'string');
      new vm.Script(script);
      const index = evaluateScripts.length;
      evaluateScripts.push(script);
      events.push(['evaluate', index]);
      if (index === 0) return availability;
      if (index === 1) return clicked;
      if (index === 2) return confirmed;
      throw new Error('unexpected evaluate call #' + index);
    },
    waitForFunction: async (script, opts) => {
      assert.equal(typeof script, 'string');
      new vm.Script(script);
      const normalizedOpts = { ...opts };
      waitCalls.push({ script, opts: normalizedOpts });
      events.push(['waitForFunction', normalizedOpts]);
      if (waitError) throw waitError;
    },
  };

  const imports = {
    'node:path': { join: (...parts) => parts.join('/') },
    '../browser/index.js': {
      ONLINE_RESUME_IFRAME_WAIT_MAX_MS: 12_000,
      selectAllModifierKey: () => 'Control',
      sleepRandom: async (min, max) => {
        events.push(['sleepRandom', min, max]);
      },
      snapshotBossPageViewport: async () => ({}),
      withWindowVisible: async (_page, fn) => fn(),
    },
    '../common/auth.js': {
      isBossChatIndexUrl: (url) => url.includes('/web/chat/index'),
    },
    '../common/boss_paywall_popup.js': {
      closeBossPaywallPopupIfPresent: async () => false,
      describeBossPaywallPopupIfPresent: async () => null,
      waitForCResumeIframeOrPaywall: async () => 'iframe',
    },
    '../common/c_resume_capture.js': {
      captureCResumeIframeToFile: async () => ({}),
      closeCResumePanel: async () => {},
      safeResumeScreenshotFileBase: () => 'resume',
      waitForVisibleCResumeIframeReady: async () => {},
    },
    '../config.js': {
      ensureAppDataLayout: () => {},
      RESUME_SCREENSHOTS_DIR: '/tmp',
    },
    '../ocr/index.js': {
      isResumeOcrEnabled: () => false,
      ocrResumePngToTextFile: async () => ({ text: '' }),
    },
    './chat.js': {
      runGetCommunicationHistory: async () => '',
    },
  };

  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    Error,
    JSON,
    require: (specifier) => {
      assert.ok(
        Object.hasOwn(imports, specifier),
        '未隔离的依赖：' + specifier,
      );
      return imports[specifier];
    },
  });

  return {
    page,
    events,
    evaluateScripts,
    waitCalls,
    runRequestAttachmentResume: exports.runRequestAttachmentResume,
    runChatActionOnCurrentConversation:
      exports.runChatActionOnCurrentConversation,
  };
}

const cases = [
  {
    name: 'exchange-wechat',
    invoke: (f) =>
      f.runChatActionOnCurrentConversation(f.page, {
        action: 'exchange-wechat',
      }),
    buttonLabel: '换微信',
    tooltipKeyword: '交换微信',
    notInCandidateChatError: '请先打开候选人聊天详情页，再执行“换微信”操作。',
    notFoundError: '未找到“换微信”按钮，当前页面可能不支持该操作。',
    unavailableError:
      '当前“换微信”按钮不可用，请先确认会话状态是否满足交换条件。',
    clickFailedError: '点击“换微信”失败，请确认当前会话是否仍处于可操作状态。',
    confirmFailedError: '已弹出交换微信确认框，但未点到「确定」按钮。',
    successMessage: '已点击「换微信」并在弹窗中确认。',
  },
  {
    name: 'request-attachment-resume (export)',
    invoke: (f) => f.runRequestAttachmentResume(f.page),
    buttonLabel: '求简历',
    tooltipKeyword: '索取简历',
    notInCandidateChatError: '请先打开候选人聊天详情页，再执行“求简历”操作。',
    notFoundError: '未找到「求简历」按钮，当前页面可能不支持该操作。',
    unavailableError:
      '当前「求简历」不可用。Boss 要求双方各至少发送一条消息后才可以向对方请求附件简历，请先与对方互发消息后再试。',
    clickFailedError:
      '点击「求简历」失败，请确认当前会话是否仍处于可操作状态。',
    confirmFailedError: '已弹出求简历确认框，但未点到「确定」按钮。',
    successMessage:
      '已点击「求简历」并在弹窗中确认（将发送默认话术「方便发一份你的简历过来吗？」）。',
  },
  {
    name: 'request-attachment-resume (dispatch)',
    invoke: (f) =>
      f.runChatActionOnCurrentConversation(f.page, {
        action: 'request-attachment-resume',
      }),
    buttonLabel: '求简历',
    tooltipKeyword: '索取简历',
    notInCandidateChatError: '请先打开候选人聊天详情页，再执行“求简历”操作。',
    notFoundError: '未找到「求简历」按钮，当前页面可能不支持该操作。',
    unavailableError:
      '当前「求简历」不可用。Boss 要求双方各至少发送一条消息后才可以向对方请求附件简历，请先与对方互发消息后再试。',
    clickFailedError:
      '点击「求简历」失败，请确认当前会话是否仍处于可操作状态。',
    confirmFailedError: '已弹出求简历确认框，但未点到「确定」按钮。',
    successMessage:
      '已点击「求简历」并在弹窗中确认（将发送默认话术「方便发一份你的简历过来吗？」）。',
  },
];

for (const c of cases) {
  test(`${c.name}: 完整流程保持顺序、间隔、选择器参数与返回值`, async () => {
    const f = createFixture();
    const result = await c.invoke(f);
    assert.equal(result, c.successMessage);
    assert.deepEqual(f.events, [
      ['$', '.base-info-single-container'],
      ['evaluate', 0],
      ['sleepRandom', 220, 620],
      ['evaluate', 1],
      ['sleepRandom', 280, 520],
      ['waitForFunction', { timeout: 12_000 }],
      ['evaluate', 2],
      ['sleepRandom', 320, 780],
    ]);
    assert.ok(
      f.evaluateScripts[0].includes(
        `.includes(${JSON.stringify(c.buttonLabel)})`,
      ),
    );
    assert.ok(
      f.evaluateScripts[1].includes(
        `.includes(${JSON.stringify(c.buttonLabel)})`,
      ),
    );
    assert.equal(f.waitCalls.length, 1);
    assert.ok(
      f.waitCalls[0].script.includes(
        `.includes(${JSON.stringify(c.tooltipKeyword)})`,
      ),
    );
    assert.ok(
      f.evaluateScripts[2].includes(
        `.includes(${JSON.stringify(c.tooltipKeyword)})`,
      ),
    );
  });

  test(`${c.name}: 未打开候选人聊天详情页时抛出对应错误`, async () => {
    const f = createFixture({ hasCandidateChat: false });
    await assert.rejects(() => c.invoke(f), {
      message: c.notInCandidateChatError,
    });
    assert.deepEqual(f.events, [['$', '.base-info-single-container']]);
  });

  test(`${c.name}: 未找到按钮时抛出精确错误且不触发点击`, async () => {
    const f = createFixture({
      availability: { found: false, available: false },
    });
    await assert.rejects(() => c.invoke(f), { message: c.notFoundError });
    assert.deepEqual(f.events, [
      ['$', '.base-info-single-container'],
      ['evaluate', 0],
    ]);
  });

  test(`${c.name}: 按钮不可用时抛出精确错误且不触发点击`, async () => {
    const f = createFixture({
      availability: { found: true, available: false },
    });
    await assert.rejects(() => c.invoke(f), { message: c.unavailableError });
    assert.deepEqual(f.events, [
      ['$', '.base-info-single-container'],
      ['evaluate', 0],
    ]);
  });

  test(`${c.name}: 点击工具栏按钮失败时抛出精确错误且不等待弹框`, async () => {
    const f = createFixture({ clicked: false });
    await assert.rejects(() => c.invoke(f), { message: c.clickFailedError });
    assert.deepEqual(f.events, [
      ['$', '.base-info-single-container'],
      ['evaluate', 0],
      ['sleepRandom', 220, 620],
      ['evaluate', 1],
    ]);
  });

  test(`${c.name}: 弹框确认点击失败时抛出精确错误且不执行收尾等待`, async () => {
    const f = createFixture({ confirmed: false });
    await assert.rejects(() => c.invoke(f), { message: c.confirmFailedError });
    assert.deepEqual(f.events, [
      ['$', '.base-info-single-container'],
      ['evaluate', 0],
      ['sleepRandom', 220, 620],
      ['evaluate', 1],
      ['sleepRandom', 280, 520],
      ['waitForFunction', { timeout: 12_000 }],
      ['evaluate', 2],
    ]);
  });
}
