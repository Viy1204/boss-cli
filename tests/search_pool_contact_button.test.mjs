import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SEARCH_POOL_CONTACT_LABEL_PATTERN,
  isChatCardDialog,
} from '../dist/toolset/normal-search.js';

const matches = (label) =>
  new RegExp(SEARCH_POOL_CONTACT_LABEL_PATTERN).test(label);

test('认得出平台当前的开聊按钮文案', () => {
  assert.equal(matches('立即沟通(30/140)'), true);
});

test('认得出旧版畅聊卡文案，改版回滚也不失效', () => {
  assert.equal(matches('畅聊卡 3/13'), true);
  assert.equal(matches('畅聊卡(3/13)'), true);
});

test('认得出继续沟通等变体', () => {
  assert.equal(matches('继续沟通'), true);
});

test('不能命中同卡片的其他操作按钮', () => {
  for (const label of ['不感兴趣', '查看简历', '收藏', '举报']) {
    assert.equal(matches(label), false, `${label} 不该被当成开聊按钮`);
  }
});

test('只认文案开头，不认出现在中间的', () => {
  assert.equal(matches('点击立即沟通'), false);
  assert.equal(matches('已沟通过'), false);
});

test('认得出账权模式下的「联系Ta」', () => {
  assert.equal(matches('联系Ta'), true);
  assert.equal(matches('联系TA'), true);
  assert.equal(matches('联系ta'), true);
});

test('分得清畅聊卡弹层与账号权益弹层', () => {
  assert.equal(isChatCardDialog('搜索畅聊卡(3/13)'), true);
  assert.equal(isChatCardDialog('搜索畅聊卡 3/34'), true);
  assert.equal(
    isChatCardDialog('立即沟通'),
    false,
    '账号权益弹层不能当成畅聊卡',
  );
  assert.equal(isChatCardDialog('立即沟通(30/140)'), false);
  assert.equal(isChatCardDialog('取消'), false);
  assert.equal(isChatCardDialog(''), false);
});
