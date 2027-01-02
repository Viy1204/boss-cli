import assert from 'node:assert/strict';
import test from 'node:test';
import * as auth from '../dist/common/auth.js';
import * as deepSearch from '../dist/toolset/deep-search.js';
import * as jd from '../dist/toolset/jd.js';
import * as normalSearch from '../dist/toolset/normal-search.js';
import * as recommend from '../dist/toolset/recommend.js';

const SPOOFED_BASE_URLS = [
  'https://zhipin.com.example.test',
  'http://zhipin.com.example.test',
  'http://evil-zhipin.com',
  'https://evil-zhipin.com',
  'http://www.zhipin.com',
  'https://www.zhipin.com:8443',
  'https://.zhipin.com',
  'https://a..zhipin.com',
];

const INVALID_OR_NON_HTTP_URLS = [
  '',
  'about:blank',
  'not-a-url',
  "javascript:alert('zhipin.com')",
  'https://example.test/?zhipin.com',
  'https://example.test/?q=zhipin.com',
  'https://example.test/www.zhipin.com/web/chat/index',
  'data:text/html,https://www.zhipin.com/web/chat/index',
];

test('isBossZhipinSiteUrl accepts genuine HTTPS zhipin.com origins and rejects spoofs', () => {
  for (const valid of [
    'https://www.zhipin.com/',
    'https://www.zhipin.com/web/chat/index',
    'https://www.zhipin.com:443/web/chat/index',
    'https://WWW.ZHIPIN.COM/web/chat/index',
    'https://zhipin.com/',
    'https://m.zhipin.com/web/chat/index',
    'https://login.zhipin.com/web/user/',
  ]) {
    assert.equal(auth.isBossZhipinSiteUrl(valid), true, `expected true for ${valid}`);
  }

  for (const base of SPOOFED_BASE_URLS) {
    assert.equal(auth.isBossZhipinSiteUrl(`${base}/`), false, `expected false for ${base}/`);
  }
  for (const bad of INVALID_OR_NON_HTTP_URLS) {
    assert.equal(auth.isBossZhipinSiteUrl(bad), false, `expected false for ${bad}`);
  }
});

test('isTrustedBossZhipinUrl enforces strict www.zhipin.com by default and allows subdomains only when opted in', () => {
  assert.equal(auth.isTrustedBossZhipinUrl('https://www.zhipin.com/web/chat/index'), true);
  assert.equal(auth.isTrustedBossZhipinUrl('https://m.zhipin.com/web/chat/index'), false);
  assert.equal(auth.isTrustedBossZhipinUrl('https://zhipin.com/web/chat/index'), false);
  assert.equal(
    auth.isTrustedBossZhipinUrl('https://m.zhipin.com/web/chat/index', { allowSubdomains: true }),
    true,
  );
  assert.equal(
    auth.isTrustedBossZhipinUrl('https://zhipin.com/web/chat/index', { allowSubdomains: true }),
    true,
  );
  assert.equal(
    auth.isTrustedBossZhipinUrl('https://zhipin.com.example.test/', { allowSubdomains: true }),
    false,
  );
});

const ROUTE_GUARD_CASES = [
  {
    name: 'isBossChatIndexUrl',
    fn: auth.isBossChatIndexUrl,
    path: '/web/chat/index',
    validUrls: [
      'https://www.zhipin.com/web/chat/index',
      'https://www.zhipin.com/web/chat/index/',
      'https://www.zhipin.com/web/chat/index?ka=header',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/chat/search', 'https://www.zhipin.com/'],
  },
  {
    name: 'isBossChatShellUrl',
    fn: auth.isBossChatShellUrl,
    path: '/web/chat/index',
    validUrls: [
      'https://www.zhipin.com/web/chat',
      'https://www.zhipin.com/web/chat/',
      'https://www.zhipin.com/web/chat/index',
      'https://www.zhipin.com/web/chat/recommend/',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/user/', 'https://www.zhipin.com/web/chats'],
  },
  {
    name: 'isWebUserLoginUrl',
    fn: auth.isWebUserLoginUrl,
    path: '/web/user/',
    validUrls: [
      'https://www.zhipin.com/web/user/',
      'https://www.zhipin.com/web/user/?ka=header-login',
      'https://www.zhipin.com/web/user/safe/verify-slider',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/chat/index', 'https://www.zhipin.com/'],
  },
  {
    name: 'isBossChatJobListUrl',
    fn: jd.isBossChatJobListUrl,
    path: '/web/chat/job/list',
    validUrls: [
      'https://www.zhipin.com/web/chat/job/list',
      'https://www.zhipin.com/web/chat/job/list/',
      'https://www.zhipin.com/web/chat/job/list?status=0',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/chat/index', 'https://www.zhipin.com/web/chat/job'],
  },
  {
    name: 'isBossChatRecommendUrl',
    fn: recommend.isBossChatRecommendUrl,
    path: '/web/chat/recommend',
    validUrls: [
      'https://www.zhipin.com/web/chat/recommend',
      'https://www.zhipin.com/web/chat/recommend/',
      'https://www.zhipin.com/web/chat/recommend?ka=menu',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/chat/search', 'https://www.zhipin.com/web/chat/index'],
  },
  {
    name: 'isBossChatSearchUrl',
    fn: normalSearch.isBossChatSearchUrl,
    path: '/web/chat/search',
    validUrls: [
      'https://www.zhipin.com/web/chat/search',
      'https://www.zhipin.com/web/chat/search/',
      'https://www.zhipin.com/web/chat/search?ka=menu',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/chat/search/ai', 'https://www.zhipin.com/web/chat/index'],
  },
  {
    name: 'isBossChatAiFormUrl',
    fn: deepSearch.isBossChatAiFormUrl,
    path: '/web/chat/aiform',
    validUrls: [
      'https://www.zhipin.com/web/chat/aiform',
      'https://www.zhipin.com/web/chat/aiform/',
      'https://www.zhipin.com/web/chat/aiform?from=menu',
    ],
    wrongPathUrls: ['https://www.zhipin.com/web/chat/search', 'https://www.zhipin.com/web/chat/index'],
  },
];

for (const guard of ROUTE_GUARD_CASES) {
  test(`${guard.name} accepts canonical https://www.zhipin.com URLs and rejects spoofed or HTTP URLs`, () => {
    for (const valid of guard.validUrls) {
      assert.equal(guard.fn(valid), true, `${guard.name} expected true for ${valid}`);
    }
    for (const wrong of guard.wrongPathUrls) {
      assert.equal(guard.fn(wrong), false, `${guard.name} expected false for ${wrong}`);
    }
    for (const base of [
      ...SPOOFED_BASE_URLS,
      'https://zhipin.com',
      'https://m.zhipin.com',
    ]) {
      const url = `${base}${guard.path}`;
      assert.equal(guard.fn(url), false, `${guard.name} expected false for ${url}`);
    }
    for (const bad of INVALID_OR_NON_HTTP_URLS) {
      assert.equal(guard.fn(bad), false, `${guard.name} expected false for ${bad}`);
    }
  });
}

test('probeBossChatIndexLoggedIn returns false without calling page.evaluate on spoofed or HTTP origins', async () => {
  for (const spoofedUrl of [
    'http://zhipin.com.example.test/web/chat/index',
    'https://zhipin.com.example.test/web/chat/index',
    'http://www.zhipin.com/web/chat/index',
    'http://evil-zhipin.com/web/chat/index',
  ]) {
    let evaluated = false;
    const loggedIn = await auth.probeBossChatIndexLoggedIn({
      url: () => spoofedUrl,
      evaluate: async () => {
        evaluated = true;
        throw new Error('must not evaluate spoofed origin');
      },
    });
    assert.equal(loggedIn, false, `expected false for ${spoofedUrl}`);
    assert.equal(evaluated, false, `must not evaluate DOM for ${spoofedUrl}`);
  }
});
