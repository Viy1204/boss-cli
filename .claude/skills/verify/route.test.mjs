import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import puppeteer from 'puppeteer-core';

test('compiled CLI preview and dry-run share the second row', async () => {
  assert.equal(globalThis.bossVerifyGuard, true, 'run through verify.cjs');
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
    pipe: true,
  });
  try {
    const page = await browser.newPage();
    const url = 'https://www.zhipin.com/web/chat/search';
    const requests = [];
    await page.setOfflineMode(true);
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      requests.push(request.url());
      if (request.url() !== url || requests.length !== 1)
        return void request.abort();
      void request.respond({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><link rel="icon" href="data:,"><iframe name="searchFrame" width="600" height="160"></iframe>',
      });
    });
    await page.goto(url);
    const frame = page.frames().find((f) => f.name() === 'searchFrame');
    await frame.setContent(`<input class="search-input"><span class="search-current-job">离线岗位</span>
      <script>
        top.actions = [];
        for (const i of [1, 2]) {
          const card = document.createElement('div');
          card.className = 'geek-info-card';
          card.__vue__ = { $props: { geek: { geekCard: { encryptGeekId: 'fiction-' + i } } } };
          card.innerHTML = '<button class="name-label">虚构**</button><button class="btn-getcontact">联系Ta</button>';
          document.body.append(card);
          card.firstChild.onclick = () => {
            top.actions.push('preview-' + i);
            const panel = top.document.createElement('div');
            panel.className = 'dialog-lib-resume';
            panel.innerHTML = '<button class="close-btn">关闭</button><iframe width="420" height="260" src="about:blank#c-resume"></iframe>';
            panel.lastChild.srcdoc = '<body style="font:20px monospace">' + ('虚构简历 ' + i + ' ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789 ').repeat(10);
            panel.firstChild.onclick = () => { top.actions.push('close'); panel.remove(); };
            top.document.body.append(panel);
          };
          card.lastChild.onclick = () => {
            top.actions.push('contact-' + i);
            const dialog = top.document.createElement('div');
            dialog.className = 'common-job-list-dialog boss-dialog__wrapper';
            dialog.innerHTML = '<div class="job-list-dialog-main-ui"><h3>使用VIP账号沟通权益联系牛人</h3>' +
              '<ul class="select-list"><li class="active"><h3>离线岗位</h3></li></ul>' +
              '<button class="boss-btn-outline">取消</button><button class="boss-btn-primary">立即沟通</button></div>';
            dialog.querySelector('.boss-btn-outline').onclick = () => { top.actions.push('cancel'); dialog.remove(); };
            dialog.querySelector('.boss-btn-primary').onclick = () => top.actions.push('confirm');
            top.document.body.append(dialog);
          };
        }
      </script>`);

    globalThis.offlinePage = page;
    registerHooks({
      resolve(specifier, context, next) {
        if (
          specifier === '../common/boss_session_page.js' &&
          /\/toolset\/(preview|greet)\.js$/.test(context.parentURL)
        ) {
          return {
            shortCircuit: true,
            url: 'data:text/javascript,export const withBossSessionPage = fn => fn(globalThis.offlinePage)',
          };
        }
        return next(specifier, context);
      },
    });
    const { runCli } = await import('./dist/cli/cliRouter.js');
    const { captureSearchPoolSnapshot } = await import(
      './dist/toolset/normal-search.js'
    );
    const { RESUME_SCREENSHOTS_DIR } = await import('./dist/config.js');
    const [first, second] = await captureSearchPoolSnapshot(frame, [
      'fiction-1',
      'fiction-2',
    ]);
    assert.ok(second.snapshotRef && first.snapshotRef !== second.snapshotRef);
    const locator = ['--index', '2', '--snapshot-ref', second.snapshotRef];
    console.log('preview --index 2 --snapshot-ref <row-2>');
    await runCli(['preview', ...locator]);
    assert.equal(process.exitCode ?? 0, 0);
    assert.deepEqual(await page.evaluate('window.actions'), [
      'preview-2',
      'close',
    ]);
    const files = readdirSync(RESUME_SCREENSHOTS_DIR);
    assert.equal(files.length, 1);
    assert.match(files[0], /^preview-#2 .*\.png$/);
    const png = readFileSync(join(RESUME_SCREENSHOTS_DIR, files[0]));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    console.log('preview PNG bytes', png.length);
    console.log('greet --index 2 --snapshot-ref <row-2> --dry-run');
    await runCli(['greet', ...locator, '--dry-run']);
    const actions = await page.evaluate('window.actions');
    console.log('actions', actions.join(','));
    assert.deepEqual(actions, ['preview-2', 'close', 'contact-2', 'cancel']);
    assert.equal(process.exitCode ?? 0, 0);
    assert.equal(
      await page.evaluate(
        'document.querySelectorAll(".dialog-lib-resume,.common-job-list-dialog").length',
      ),
      0,
    );
    assert.deepEqual(requests, [url]);
    assert.deepEqual(
      readdirSync(join(process.env.HOME, '.recruit-browser')),
      [],
    );
  } finally {
    await browser.close();
  }
});
