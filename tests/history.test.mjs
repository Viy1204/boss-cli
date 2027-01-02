import assert from 'node:assert/strict';
import test from 'node:test';
import { seeded } from './seeded.mjs';
import { sanitizeDiagnosticText } from '../dist/common/boss_greet_card_dialog.js';
import {
  searchPoolDialogFunding,
  detectDryRunDirectSendRisk,
  parseRangeArg,
  expTokenToIndex,
  expSliderLabel,
  degreeTokenToIndex,
  degreeSliderLabel,
} from '../dist/toolset/normal-search.js';

test('seed 0xaa98f61 切卡必须同时有可识别的账号弹层、明确不足和禁用确认', () => {
  const next = seeded(0xaa98f61);
  for (let i = 0; i < 512; i++) {
    const present = Boolean(next(2));
    const confirmDisabled = Boolean(next(2));
    const known = Boolean(next(2));
    const depleted = Boolean(next(2));
    const title =
      '使用' +
      ['', 'VIP', 'VVIP'][next(3)] +
      '账号沟通权益联系牛人' +
      (known ? '' : '？');
    const text = depleted
      ? '账号权益' + ['已耗尽', '已用完', '不足'][next(3)]
      : '账号权益明细';
    const actual = searchPoolDialogFunding({
      present,
      confirmDisabled,
      title,
      confirmLabel: '立即沟通',
      text,
    });
    assert.equal(
      actual,
      present && known && depleted === confirmDisabled
        ? depleted
          ? 'exhausted'
          : 'account'
        : 'unknown',
    );
  }
});

test('seed 0x1e03964 任一直发风险独立阻止试跑', () => {
  const next = seeded(0x1e03964);
  for (let i = 0; i < 256; i++) {
    const blocked = ['继续沟通', '助手沟通中', '联系中', '联系Ta', '立即沟通'];
    const index = next(blocked.length);
    const ctx = {
      buttonText: blocked[index] + next(10),
      onlineJobCount: next(7),
      hasDefaultJob: Boolean(next(2)),
    };
    assert.equal(
      Boolean(detectDryRunDirectSendRisk(ctx)),
      index < 3 || ctx.onlineJobCount === 1 || ctx.hasDefaultJob,
    );
  }
});

test('seed 0x46a3bc7 弹层诊断消除重叠姓名、电话、邮箱和多余空白，重复脱敏结果稳定', () => {
  const next = seeded(0x46a3bc7);
  for (let i = 0; i < 128; i++) {
    const name = '虚构用户' + next(100000);
    const phone = '13' + String(next(1e9)).padStart(9, '0');
    const email = 'offline' + next(1000) + '@example.invalid';
    const text = ['提示', name, phone, email, '张**'].join(
      ['  ', '\t', '\n'][next(3)],
    );
    const clean = sanitizeDiagnosticText(text, ['虚构', name]);
    assert.equal(clean, '提示 [已脱敏] [已脱敏] [已脱敏] [已脱敏]');
    assert.equal(sanitizeDiagnosticText(clean), clean);
  }
});

test('seed 0xb447784 经验和学历档位在不同输入法分隔符下往返一致，越界拒绝', () => {
  const next = seeded(0xb447784);
  for (let i = 0; i < 256; i++) {
    const [n, label, index] =
      i % 2
        ? [12, expSliderLabel, expTokenToIndex]
        : [7, degreeSliderLabel, degreeTokenToIndex];
    const a = 1 + next(n);
    const b = a + next(n - a + 1);
    const parsed = parseRangeArg(
      ' ' + label(a) + ' ' + '-－~～'[next(4)] + ' ' + label(b) + ' ',
    );
    assert.deepEqual([index(parsed.min), index(parsed.max)], [a, b]);
    assert.throws(() => index(String(11 + next(1000))));
    const sep = '-－~～'[next(4)];
    assert.throws(() => parseRangeArg(label(a) + sep + sep + label(b)), /两段/);
  }
});
