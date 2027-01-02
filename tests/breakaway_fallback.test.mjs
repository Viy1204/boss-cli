import assert from 'node:assert/strict';
import test from 'node:test';

import {
  spawnViaWmi,
  warnBreakawayUnavailable,
} from '../dist/browser/cdp_browser.js';

const FAILING_EXE = 'boss-cli-nonexistent-powershell-stub.exe';

function captureStderr(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.join(' '));
  try {
    fn();
  } finally {
    console.error = original;
  }
  return lines.join('\n');
}

test('WMI 起不来时 spawnViaWmi 抛错，且错误里带得出下一步动作', async () => {
  await assert.rejects(
    () => spawnViaWmi('chrome.exe --remote-debugging-port=53470', FAILING_EXE),
    (e) => {
      assert.ok(e instanceof Error);
      assert.match(e.message, /WMI/);
      assert.match(e.message, /Job Object/);
      assert.match(e.message, /BOSS_SPAWN_BREAKAWAY=false/);
      return true;
    },
  );
});

test('告警块含用户真正需要的四样：原因 / 影响 / 自查命令 / 缓解办法', () => {
  const out = captureStderr(() =>
    warnBreakawayUnavailable(new Error('spawn ENOENT')),
  );

  assert.match(out, /spawn ENOENT/);
  assert.match(out, /Crashed/);
  assert.match(out, /风控/);
  assert.match(out, /Invoke-CimMethod/);
  assert.match(out, /ReturnValue/);
  assert.match(out, /boss shutdown/);
  assert.match(out, /BOSS_SPAWN_BREAKAWAY=false/);
});

test('告警是刷屏块不是一行 stderr——否则等于静默兜底，违反 AGENTS.md', () => {
  const out = captureStderr(() => warnBreakawayUnavailable(new Error('x')));
  assert.ok(
    out.split('\n').length >= 10,
    `告警只有 ${out.split('\n').length} 行，太容易被刷过去`,
  );
  assert.match(out, /={20,}/);
});
