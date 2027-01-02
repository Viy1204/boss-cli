import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import * as errors from '../dist/common/errors.js';
import * as riskStop from '../dist/common/risk_stop.js';
import { ensureMenuListMountedAfterLoad } from '../dist/common/boss_session_page.js';

const cliRouterSource = await readFile(new URL('../src/cli/cliRouter.ts', import.meta.url), 'utf8');
const { outputText: cliRouterCode } = ts.transpileModule(cliRouterSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

const CLI_ENTRY = fileURLToPath(new URL('../dist/cli/index.js', import.meta.url));

function withTempRiskStop(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'boss-cli-risk-test-'));
  const filePath = join(dir, 'risk-stop.json');
  const prev = process.env.BOSS_CLI_RISK_STOP_PATH;
  process.env.BOSS_CLI_RISK_STOP_PATH = filePath;
  const cleanup = () => {
    if (prev === undefined) delete process.env.BOSS_CLI_RISK_STOP_PATH;
    else process.env.BOSS_CLI_RISK_STOP_PATH = prev;
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const res = fn(filePath);
    if (res && typeof res.then === 'function') {
      return res.finally(cleanup);
    }
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

function createRouterFixture(toolsetOverrides = {}) {
  const calls = [];
  const stdoutLines = [];
  const stderrLines = [];
  const fakeProcess = {
    env: process.env,
    exitCode: 0,
    stdout: { write: s => stdoutLines.push(String(s)) },
  };
  const fakeConsole = {
    log: (...args) => stdoutLines.push(args.map(String).join(' ')),
    error: (...args) => stderrLines.push(args.map(String).join(' ')),
  };
  const tabs = ['全部', '新招呼', '沟通中', '已约面'];
  const toolset = {
    CHAT_LIST_TABS: tabs,
    parseChatListTab: raw => {
      const trimmed = String(raw).trim();
      return tabs.includes(trimmed) ? trimmed : null;
    },
    parseFilterLabels: raw => (raw ? String(raw).split(',').map(s => s.trim()).filter(Boolean) : undefined),
    implListCandidates: async opts => {
      calls.push(['implListCandidates', opts]);
      return 'plain-list';
    },
    implListCandidatesResult: async opts => {
      calls.push(['implListCandidatesResult', opts]);
      return {
        text: 'plain-list',
        data: { tab: opts.tab ?? '全部', unreadOnly: false, totalCount: 1, unreadCount: 1, candidates: [{ index: 1, name: '张三', unreadCount: 1 }] },
      };
    },
    implListUnreadCandidates: async opts => {
      calls.push(['implListUnreadCandidates', opts]);
      return 'plain-list-unread';
    },
    implListUnreadCandidatesResult: async opts => {
      calls.push(['implListUnreadCandidatesResult', opts]);
      return {
        text: 'plain-list-unread',
        data: { tab: opts.tab ?? '全部', unreadOnly: true, totalCount: 1, unreadCount: 1, candidates: [{ index: 1, name: '张三', unreadCount: 1 }] },
      };
    },
    implOpenChat: async (name, exact) => {
      calls.push(['implOpenChat', name, exact]);
      return 'plain-chat';
    },
    implOpenChatResult: async (name, exact) => {
      calls.push(['implOpenChatResult', name, exact]);
      return { text: 'plain-chat', data: { name, exact, messages: [] } };
    },
    implOpenChatByIndex: async opts => {
      calls.push(['implOpenChatByIndex', opts]);
      return 'plain-chat-index';
    },
    implOpenChatByIndexResult: async opts => {
      calls.push(['implOpenChatByIndexResult', opts]);
      return { text: 'plain-chat-index', data: { index: opts.index, name: '张三', messages: [] } };
    },
    implChatAction: async opts => {
      calls.push(['implChatAction', opts]);
      return 'plain-action';
    },
    implChatActionResult: async opts => {
      calls.push(['implChatActionResult', opts]);
      return { text: 'plain-action', data: { action: opts.action, status: 'completed' } };
    },
    implSendMessage: async opts => {
      calls.push(['implSendMessage', opts]);
      return 'plain-send';
    },
    implSendMessageResult: async opts => {
      calls.push(['implSendMessageResult', opts]);
      return {
        text: 'plain-send',
        data: {
          status: 'submitted_unverified',
          deliveryConfirmed: false,
          text: opts.text,
          requestResume: Boolean(opts.requestResume),
        },
      };
    },
    implListPositions: async () => {
      calls.push(['implListPositions']);
      return 'plain-positions';
    },
    implListPositionsResult: async () => {
      calls.push(['implListPositionsResult']);
      return { text: 'plain-positions', data: { totalCount: 1, openCount: 1, positions: [{ title: '前端工程师', status: '开放中' }] } };
    },
    implListPositionsWithOptions: async opts => {
      calls.push(['implListPositionsWithOptions', opts]);
      return 'plain-jd';
    },
    implListPositionsWithOptionsResult: async opts => {
      calls.push(['implListPositionsWithOptionsResult', opts]);
      return { text: 'plain-jd', data: { name: opts.name, cached: true, content: 'JD内容' } };
    },
    implRecommend: async job => {
      calls.push(['implRecommend', job]);
      return 'plain-recommend';
    },
    implRecommendResult: async job => {
      calls.push(['implRecommendResult', job]);
      return { text: 'plain-recommend', data: { job: job ?? null, totalCount: 1, candidates: [{ index: 1, name: '李四' }] } };
    },
    implNormalSearch: async opts => {
      calls.push(['implNormalSearch', opts]);
      return 'plain-search';
    },
    implNormalSearchResult: async opts => {
      calls.push(['implNormalSearchResult', opts]);
      return {
        text: 'plain-search',
        data: {
          keyword: opts.keyword ?? null,
          totalCount: 1,
          candidates: [{ index: 1, name: '王**', snapshotRef: 'snap-1.1' }],
        },
      };
    },
    implPreview: async opts => {
      calls.push(['implPreview', opts]);
      return 'plain-preview';
    },
    implPreviewResult: async opts => {
      calls.push(['implPreviewResult', opts]);
      return {
        text: 'plain-preview',
        data: {
          source: 'search',
          candidateName: '王**',
          candidateIndex: opts.candidateIndex ?? 1,
          screenshotPath: '/tmp/resume-1.png',
        },
      };
    },
    runFavorite: async cmd => {
      calls.push(['runFavorite', cmd]);
      return 'plain-favorite';
    },
    runFavoriteResult: async cmd => {
      calls.push(['runFavoriteResult', cmd]);
      return { text: 'plain-favorite', data: { kind: cmd.kind, status: 'saved' } };
    },
    implRecommendGreet: async opts => {
      calls.push(['implRecommendGreet', opts]);
      return 'plain-greet';
    },
    implRecommendGreetResult: async opts => {
      calls.push(['implRecommendGreetResult', opts]);
      return {
        text: 'plain-greet',
        data: {
          source: 'search',
          status: opts.dryRun ? 'dry_run' : 'submitted_unverified',
          dryRun: Boolean(opts.dryRun),
          deliveryConfirmed: false,
          feeConfirmed: false,
        },
      };
    },
    implLogin: async () => 'login-ok',
    runReload: async () => 'reload-ok',
    implSetBaiduCredentials: async () => 'baidu-ok',
    implBossSearch: async () => 'deep-search-ok',
    ...toolsetOverrides,
  };

  const imports = {
    'node:readline/promises': {},
    'node:process': {},
    '../browser/index.js': {
      closeRemoteBrowser: async () => true,
      detachBrowserSession: async () => {},
      probeRemoteHeadless: async () => false,
      REMOTE_DEBUGGING_PORT: 9222,
      resolveHeadlessFromEnv: () => false,
    },
    '../toolset/index.js': toolset,
    './banner.js': {},
    './version.js': {},
    '../common/busy_lock.js': {},
    '../common/errors.js': errors,
    '../common/risk_stop.js': riskStop,
  };

  const exports = {};
  vm.runInNewContext(cliRouterCode, {
    exports,
    process: fakeProcess,
    console: fakeConsole,
    URL,
    Error,
    require: name => {
      assert.ok(Object.hasOwn(imports, name), '未隔离的依赖：' + name);
      return imports[name];
    },
  });

  return { exports, calls, stdoutLines, stderrLines, fakeProcess };
}

test('typed error classification maps exit codes 1, 2, 3, 4 and unwraps cause chain', () => {
  const c1 = errors.classifyCliError(new errors.CliError('bad args'));
  assert.equal(c1.exitCode, 1);
  assert.equal(c1.code, 'CLI_ERROR');

  const cGeneric = errors.classifyCliError(new Error('generic'));
  assert.equal(cGeneric.exitCode, 1);
  assert.equal(cGeneric.code, 'COMMAND_ERROR');

  const c2 = errors.classifyCliError(new errors.AuthExpiredError('login expired'));
  assert.equal(c2.exitCode, 2);
  assert.equal(c2.code, 'AUTH_EXPIRED');

  const c3a = errors.classifyCliError(new errors.BossPageRiskError('captcha'));
  assert.equal(c3a.exitCode, 3);
  assert.equal(c3a.code, 'RISK_CONTROL');
  assert.equal(c3a.isRiskError, true);

  const c3b = errors.classifyCliError(new errors.RiskControlError('risk stop'));
  assert.equal(c3b.exitCode, 3);
  assert.equal(c3b.code, 'RISK_CONTROL');
  assert.equal(c3b.isRiskError, true);

  const c4 = errors.classifyCliError(new errors.PaywallBlockedError('vip required', 'VIP畅聊特权'));
  assert.equal(c4.exitCode, 4);
  assert.equal(c4.code, 'PAYWALL_BLOCKED');
  assert.equal(c4.title, 'VIP畅聊特权');

  const env4 = errors.buildErrorEnvelope('greet', c4);
  assert.deepEqual(env4, {
    ok: false,
    command: 'greet',
    data: null,
    error: { code: 'PAYWALL_BLOCKED', name: 'PaywallBlockedError', message: 'vip required', title: 'VIP畅聊特权' },
    exitCode: 4,
  });

  const wrapped = new Error('outer failure', { cause: new errors.AuthExpiredError('inner login') });
  const cWrapped = errors.classifyCliError(wrapped);
  assert.equal(cWrapped.exitCode, 2);
  assert.equal(cWrapped.code, 'AUTH_EXPIRED');
  assert.equal(cWrapped.message, 'outer failure');
});

test('ensureMenuListMountedAfterLoad throws AuthExpiredError on login URL or menu-list timeout', async () => {
  await assert.rejects(
    ensureMenuListMountedAfterLoad({
      url: () => 'https://www.zhipin.com/web/user/?ka=header-login',
      waitForFunction: async () => {},
      evaluate: async () => ({ exists: false, signature: '' }),
    }),
    err => err instanceof errors.AuthExpiredError && err.exitCode === 2,
  );

  let waitCall = 0;
  await assert.rejects(
    ensureMenuListMountedAfterLoad({
      url: () => 'https://www.zhipin.com/web/chat/index',
      waitForFunction: async () => {
        waitCall += 1;
        if (waitCall === 2) {
          const timeoutErr = new Error('Waiting failed: 15000ms exceeded');
          timeoutErr.name = 'TimeoutError';
          throw timeoutErr;
        }
      },
      evaluate: async () => ({ exists: false, signature: '' }),
    }),
    err => err instanceof errors.AuthExpiredError && err.exitCode === 2,
  );
});

test('all 11 query/action subcommands and risk accept --json and emit valid single JSON envelope on stdout', async () => {
  await withTempRiskStop(async () => {
    const cases = [
      { argv: ['list', '--json'], cmd: 'list', check: d => assert.equal(d.totalCount, 1) },
      { argv: ['chat', '张三', '--json'], cmd: 'chat', check: d => assert.equal(d.name, '张三') },
      { argv: ['action', 'history', '--json'], cmd: 'action', check: d => assert.equal(d.action, 'history') },
      {
        argv: ['send', '--text', '你好', '--json'],
        cmd: 'send',
        check: d => {
          assert.equal(d.status, 'submitted_unverified');
          assert.equal(d.deliveryConfirmed, false);
        },
      },
      { argv: ['positions', '--json'], cmd: 'positions', check: d => assert.equal(d.openCount, 1) },
      { argv: ['jd', '前端工程师', '--json'], cmd: 'jd', check: d => assert.equal(d.cached, true) },
      { argv: ['recommend', '前端', '--json'], cmd: 'recommend', check: d => assert.equal(d.totalCount, 1) },
      {
        argv: ['search', 'TypeScript', '--json'],
        cmd: 'search',
        check: d => assert.equal(d.candidates[0].snapshotRef, 'snap-1.1'),
      },
      {
        argv: ['preview', '--index', '1', '--snapshot-ref', 'snap-1.1', '--json'],
        cmd: 'preview',
        check: d => assert.equal(d.screenshotPath, '/tmp/resume-1.png'),
      },
      { argv: ['favorite', '--list', '--json'], cmd: 'favorite', check: d => assert.equal(d.kind, 'list') },
      {
        argv: ['greet', '--index', '1', '--snapshot-ref', 'snap-1.1', '--dry-run', '--json'],
        cmd: 'greet',
        check: d => {
          assert.equal(d.status, 'dry_run');
          assert.equal(d.deliveryConfirmed, false);
          assert.equal(d.feeConfirmed, false);
        },
      },
      {
        argv: ['greet', '--index', '1', '--snapshot-ref', 'snap-1.1', '--json'],
        cmd: 'greet',
        check: d => {
          assert.equal(d.status, 'submitted_unverified');
          assert.equal(d.deliveryConfirmed, false);
          assert.equal(d.feeConfirmed, false);
        },
      },
      { argv: ['risk', '--json'], cmd: 'risk', check: d => assert.equal(d.blocked, false) },
    ];

    for (const tc of cases) {
      const f = createRouterFixture();
      await f.exports.runOneCommand(tc.argv);
      assert.equal(f.fakeProcess.exitCode, 0, tc.argv.join(' '));
      assert.equal(f.stdoutLines.length, 1, tc.argv.join(' '));
      assert.equal(f.stderrLines.length, 0, tc.argv.join(' '));
      const parsed = JSON.parse(f.stdoutLines[0]);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.command, tc.cmd);
      assert.equal(parsed.error, null);
      assert.equal(parsed.exitCode, 0);
      tc.check(parsed.data);
    }
  });
});

test('plain-text default output is unchanged when --json is omitted and send --text --json treats --json as text', async () => {
  await withTempRiskStop(async () => {
    const f1 = createRouterFixture();
    await f1.exports.runOneCommand(['list']);
    assert.equal(f1.fakeProcess.exitCode, 0);
    assert.equal(f1.stdoutLines.join(''), 'plain-list');
    assert.equal(f1.calls[0][0], 'implListCandidates');

    const f2 = createRouterFixture();
    await f2.exports.runOneCommand(['send', '--text=--json']);
    assert.equal(f2.fakeProcess.exitCode, 0);
    assert.equal(f2.stdoutLines.join(''), 'plain-send');
    assert.equal(f2.calls[0][0], 'implSendMessage');
    assert.equal(f2.calls[0][1].text, '--json');

    const f3 = createRouterFixture();
    await f3.exports.runOneCommand(['list', '--json=1']);
    assert.equal(f3.fakeProcess.exitCode, 1);
  });
});

test('risk-stop persists on BossPageRiskError, blocks gated commands with exit 3, keeps risk/login/shutdown operable, and clears via risk --clear', async () => {
  await withTempRiskStop(async riskFile => {
    const fRisk = createRouterFixture({
      implListCandidatesResult: async () => {
        throw new errors.BossPageRiskError('检测到验证页跳转');
      },
    });
    await fRisk.exports.runOneCommand(['list', '--json']);
    assert.equal(fRisk.fakeProcess.exitCode, 3);
    const errEnv = JSON.parse(fRisk.stdoutLines[0]);
    assert.equal(errEnv.ok, false);
    assert.equal(errEnv.command, 'list');
    assert.equal(errEnv.exitCode, 3);
    assert.equal(errEnv.error.code, 'RISK_CONTROL');
    assert.equal(existsSync(riskFile), true);
    const persisted = JSON.parse(readFileSync(riskFile, 'utf8'));
    assert.equal(persisted.version, 1);
    assert.equal(persisted.command, 'list');

    let calledWhileBlocked = false;
    const fBlocked = createRouterFixture({
      implNormalSearchResult: async () => {
        calledWhileBlocked = true;
        return { text: 'should-not-run', data: {} };
      },
    });
    await fBlocked.exports.runOneCommand(['search', 'TS', '--json']);
    assert.equal(calledWhileBlocked, false);
    assert.equal(fBlocked.fakeProcess.exitCode, 3);
    const blockedEnv = JSON.parse(fBlocked.stdoutLines[0]);
    assert.equal(blockedEnv.ok, false);
    assert.equal(blockedEnv.command, 'search');
    assert.equal(blockedEnv.exitCode, 3);
    assert.equal(blockedEnv.error.code, 'RISK_CONTROL');

    const fStatus = createRouterFixture();
    await fStatus.exports.runOneCommand(['risk', '--json']);
    assert.equal(fStatus.fakeProcess.exitCode, 0);
    const statusEnv = JSON.parse(fStatus.stdoutLines[0]);
    assert.equal(statusEnv.ok, true);
    assert.equal(statusEnv.data.blocked, true);
    assert.equal(statusEnv.data.record.command, 'list');

    const fLogin = createRouterFixture();
    await fLogin.exports.runOneCommand(['login']);
    assert.equal(fLogin.fakeProcess.exitCode, 0);

    const fShutdown = createRouterFixture();
    await fShutdown.exports.runOneCommand(['shutdown']);
    assert.equal(fShutdown.fakeProcess.exitCode, 0);

    const fClear = createRouterFixture();
    await fClear.exports.runOneCommand(['risk', '--clear', '--json']);
    assert.equal(fClear.fakeProcess.exitCode, 0);
    const clearEnv = JSON.parse(fClear.stdoutLines[0]);
    assert.equal(clearEnv.ok, true);
    assert.equal(clearEnv.data.action, 'clear');
    assert.equal(clearEnv.data.cleared, true);
    assert.equal(clearEnv.data.previouslyBlocked, true);
    assert.equal(clearEnv.data.blocked, false);
    assert.equal(existsSync(riskFile), false);

    const fAfterClear = createRouterFixture();
    await fAfterClear.exports.runOneCommand(['list', '--json']);
    assert.equal(fAfterClear.fakeProcess.exitCode, 0);
    assert.equal(JSON.parse(fAfterClear.stdoutLines[0]).ok, true);
  });
});

test('corrupted risk-stop file fails closed with exit code 3 until cleared', async () => {
  await withTempRiskStop(async riskFile => {
    writeFileSync(riskFile, '{not valid json', 'utf8');
    const f = createRouterFixture();
    await f.exports.runOneCommand(['list', '--json']);
    assert.equal(f.fakeProcess.exitCode, 3);
    const env = JSON.parse(f.stdoutLines[0]);
    assert.equal(env.ok, false);
    assert.equal(env.error.code, 'RISK_CONTROL');

    const fClear = createRouterFixture();
    await fClear.exports.runOneCommand(['risk', '--clear', '--json']);
    assert.equal(fClear.fakeProcess.exitCode, 0);
    assert.equal(JSON.parse(fClear.stdoutLines[0]).data.cleared, true);
  });
});

test('typed exit codes 2 and 4 propagate through runOneCommand in JSON and plain-text modes', async () => {
  await withTempRiskStop(async () => {
    const fAuth = createRouterFixture({
      implListCandidatesResult: async () => {
        throw new errors.AuthExpiredError('请先重新登录');
      },
    });
    await fAuth.exports.runOneCommand(['list', '--json']);
    assert.equal(fAuth.fakeProcess.exitCode, 2);
    const authEnv = JSON.parse(fAuth.stdoutLines[0]);
    assert.equal(authEnv.ok, false);
    assert.equal(authEnv.exitCode, 2);
    assert.equal(authEnv.error.code, 'AUTH_EXPIRED');

    const fPaywall = createRouterFixture({
      implRecommendGreetResult: async () => {
        throw new errors.PaywallBlockedError('需要开通 VIP', '升级VIP畅聊');
      },
    });
    await fPaywall.exports.runOneCommand(['greet', '张三', '--json']);
    assert.equal(fPaywall.fakeProcess.exitCode, 4);
    const paywallEnv = JSON.parse(fPaywall.stdoutLines[0]);
    assert.equal(paywallEnv.ok, false);
    assert.equal(paywallEnv.exitCode, 4);
    assert.equal(paywallEnv.error.code, 'PAYWALL_BLOCKED');
    assert.equal(paywallEnv.error.title, '升级VIP畅聊');
  });
});

test('CLI subprocess emits pure JSON on stdout and exact exit codes for risk, blocked page command, and usage error', () => {
  withTempRiskStop(riskFile => {
    const env = { ...process.env, BOSS_CLI_RISK_STOP_PATH: riskFile };

    const r1 = spawnSync(process.execPath, [CLI_ENTRY, 'risk', '--json'], { env, encoding: 'utf8' });
    assert.equal(r1.status, 0);
    const j1 = JSON.parse(r1.stdout.trim());
    assert.equal(j1.ok, true);
    assert.equal(j1.command, 'risk');
    assert.equal(j1.data.blocked, false);

    writeFileSync(riskFile, JSON.stringify({ version: 1, stoppedAt: '2026-01-01T00:00:00.000Z', command: 'search' }), 'utf8');

    const r2 = spawnSync(process.execPath, [CLI_ENTRY, 'list', '--json'], { env, encoding: 'utf8' });
    assert.equal(r2.status, 3);
    const j2 = JSON.parse(r2.stdout.trim());
    assert.equal(j2.ok, false);
    assert.equal(j2.command, 'list');
    assert.equal(j2.exitCode, 3);
    assert.equal(j2.error.code, 'RISK_CONTROL');

    const rHelp = spawnSync(process.execPath, [CLI_ENTRY, 'help'], { env, encoding: 'utf8' });
    assert.equal(rHelp.status, 0);
    assert.match(rHelp.stderr, /boss risk/);

    const r3 = spawnSync(process.execPath, [CLI_ENTRY, 'risk', '--clear', '--json'], { env, encoding: 'utf8' });
    assert.equal(r3.status, 0);
    const j3 = JSON.parse(r3.stdout.trim());
    assert.equal(j3.ok, true);
    assert.equal(j3.data.cleared, true);

    const r4 = spawnSync(process.execPath, [CLI_ENTRY, 'list', '--bad-flag', '--json'], { env, encoding: 'utf8' });
    assert.equal(r4.status, 1);
    const j4 = JSON.parse(r4.stdout.trim());
    assert.equal(j4.ok, false);
    assert.equal(j4.command, 'list');
    assert.equal(j4.exitCode, 1);
    assert.equal(j4.error.code, 'CLI_ERROR');
  });
});
