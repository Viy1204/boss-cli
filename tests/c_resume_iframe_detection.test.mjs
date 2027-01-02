import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { waitForCResumeIframeOrPaywall } from '../dist/common/boss_paywall_popup.js';
import {
  cancelGreetCardDialog,
  confirmGreetCardDialog,
  flushStalledSearchPoolTransitions,
  readGreetCardDialog,
} from '../dist/common/boss_greet_card_dialog.js';
import {
  captureCResumeIframeToFile,
  countVisibleCResumeIframes,
} from '../dist/common/c_resume_capture.js';
import { closeSearchPoolDetailPanel } from '../dist/toolset/normal-search.js';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  ...[
    process.env.LOCALAPPDATA,
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
  ]
    .filter(Boolean)
    .flatMap((root) => [
      join(root, 'Google/Chrome/Application/chrome.exe'),
      join(root, 'Microsoft/Edge/Application/msedge.exe'),
    ]),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((path) => path && existsSync(path));

const hiddenIframe =
  '<iframe src="about:blank#c-resume-old" srcdoc="<p>fixture</p>" style="display:none"></iframe>';
const visibleIframe =
  '<iframe src="about:blank#c-resume-new" srcdoc="<p>fixture</p>" style="width:320px;height:240px"></iframe>';

const cases = [
  {
    name: '只有可见简历',
    html: visibleIframe,
    visibleCount: 1,
    outcome: 'iframe',
  },
  {
    name: '只有隐藏旧简历',
    html: hiddenIframe,
    visibleCount: 0,
    outcome: 'neither',
  },
  {
    name: '隐藏旧简历不遮蔽后方可见简历',
    html: hiddenIframe + visibleIframe,
    visibleCount: 1,
    outcome: 'iframe',
  },
];

test('在线简历等待检测所有匹配 iframe 的可见性', {
  skip: !executablePath && '本地未安装 Chrome/Edge',
  timeout: 20_000,
}, async (t) => {
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    pipe: true,
    protocolTimeout: 5_000,
  });
  try {
    const page = await browser.newPage();
    for (const nested of [false, true]) {
      for (const scenario of cases) {
        await t.test(
          `${nested ? '推荐子 frame' : '主文档'}：${scenario.name}`,
          async () => {
            let owner;
            if (nested) {
              await page.setContent(
                '<!doctype html><iframe name="recommendFrame" style="width:800px;height:600px"></iframe>',
                { waitUntil: 'load', timeout: 5_000 },
              );
              const iframe = await page.$('iframe[name="recommendFrame"]');
              owner = await iframe.contentFrame();
              await iframe.dispose();
            } else {
              owner = page.mainFrame();
            }
            await owner.setContent('<!doctype html>' + scenario.html, {
              waitUntil: 'load',
              timeout: 5_000,
            });
            assert.equal(
              await countVisibleCResumeIframes(page),
              scenario.visibleCount,
            );
            assert.equal(
              await waitForCResumeIframeOrPaywall(page, 700),
              scenario.outcome,
            );
          },
        );
      }
    }
  } finally {
    await browser.close();
  }
});

test('隔离浏览器中的搜索详情、确认层和遮挡', {
  skip: !executablePath && '本地未安装 Chrome/Edge',
}, async (t) => {
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    pipe: true,
  });
  try {
    const page = await browser.newPage();
    await t.test('短文本空壳保存诊断 PNG，零阈值只关闭密度检查', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'resume-density-'));
      const key = 'BOSS_RESUME_BLANK_BYTES_PER_PIXEL';
      const saved = process.env[key];
      try {
        for (const threshold of ['1', '0']) {
          process.env[key] = threshold;
          await page.setContent(
            '<div class="dialog-lib-resume"><button class="close-btn" onclick="this.parentElement.remove()">关</button>' +
              '<iframe src="about:blank#c-resume" width="600" height="400" srcdoc="<h1>虚构人选</h1><p>3年经验 本科 深圳</p>"></iframe></div>',
          );
          const path = join(dir, threshold + '.png');
          const result = await captureCResumeIframeToFile(
            page,
            page.viewport(),
            path,
          );
          assert.equal(result.ok, threshold === '0', result.detail);
          assert.equal(result.panelClosed, true);
          if (threshold === '1') {
            assert.equal(result.blankShell, true);
            assert.ok(result.detail.includes('已保存供排查：' + path));
          }
          assert.equal(
            (await readFile(path)).subarray(0, 8).toString('hex'),
            '89504e470d0a1a0a',
          );
        }
        await page.setContent(
          '<iframe src="about:blank#c-resume" width="600" height="40" srcdoc="<body style=margin:0></body>"></iframe>',
        );
        const missing = join(dir, 'not-ready.png');
        const result = await captureCResumeIframeToFile(
          page,
          page.viewport(),
          missing,
        );
        assert.equal(result.ok, false);
        assert.match(result.detail, /未就绪/);
        assert.equal(existsSync(missing), false);
      } finally {
        if (saved === undefined) delete process.env[key];
        else process.env[key] = saved;
        await rm(dir, { recursive: true });
      }
    });
    const dialog = `<div class="dialog-wrap active"><div class="common-job-list-dialog boss-dialog__wrapper">
      <div class="job-list-dialog-main-ui"><h3>使用VVIP账号沟通权益联系牛人</h3>
      <ul class="select-list"><li class="active"><h3>测试岗位</h3></li></ul>
      <button class="boss-btn-outline"><span>取消</span></button><button class="boss-btn-primary">立即沟通</button></div>
      </div></div>`;
    const details =
      '<aside class="dialog-container"><div class="resume-right-side">模拟详情</div></aside>';
    await t.test('隐藏旧副本、内外嵌套同一层、详情仍在与延迟退场', async () => {
      await page.setContent(
        `<div style="opacity:0">${dialog}</div>${details}${dialog}`,
      );
      await page.evaluate(`(() => {
        window.hits = [];
        document.querySelectorAll(".boss-btn-outline").forEach((btn,i) => btn.onclick = () => {
          window.hits.push(i);
          const shell = btn.closest(".dialog-wrap");
          shell.style.minHeight = "20px";
          btn.closest(".common-job-list-dialog").remove();
          setTimeout(() => shell.remove(), 180);
        });
      })()`);
      assert.equal(
        (await readGreetCardDialog(page)).title,
        '使用VVIP账号沟通权益联系牛人',
      );
      assert.equal(await cancelGreetCardDialog(page, 2000), true);
      assert.deepEqual(await page.evaluate('window.hits'), [1]);
      assert.equal(
        await page.evaluate('document.querySelectorAll(".dialog-wrap").length'),
        1,
      );
      assert.equal((await readGreetCardDialog(page)).present, false);
    });

    for (const [name, mutation] of [
      ['不可见的旧标题', 'document.querySelector("h3").hidden = true'],
      [
        '第二个可见标题',
        'document.querySelector("h3").after(document.querySelector("h3").cloneNode(true))',
      ],
      [
        '可见兄弟弹层',
        `document.body.insertAdjacentHTML("beforeend", '<div role="dialog">其他弹层</div>')`,
      ],
      [
        '遮挡取消按钮',
        `document.body.insertAdjacentHTML("beforeend", '<div style="position:fixed;inset:0;z-index:5"></div>')`,
      ],
      [
        '不可交互的祖先',
        'document.querySelector(".job-list-dialog-main-ui").inert = true',
      ],
      [
        '重复取消按钮',
        'document.querySelector(".boss-btn-outline").after(document.querySelector(".boss-btn-outline").cloneNode(true))',
      ],
    ]) {
      await t.test(name + '时零点击', async () => {
        await page.setContent(dialog);
        await page.evaluate(
          `window.hits = 0; document.onclick = () => window.hits++; ${mutation}`,
        );
        await assert.rejects(cancelGreetCardDialog(page, 500));
        assert.equal(await page.evaluate('window.hits'), 0);
      });
    }
    await t.test('取消后只剩未知弹层仍失败且只点一次', async () => {
      await page.setContent(dialog);
      await page.evaluate(`window.hits = 0; document.onclick = () => {
        window.hits++; document.body.innerHTML = '<div role="dialog">其他弹层</div>';
      }`);
      await assert.rejects(cancelGreetCardDialog(page, 500), /其他可见弹层/);
      assert.equal(await page.evaluate('window.hits'), 1);
    });

    await t.test(
      '取消按钮在视口折叠线下时先滚动进入视口并成功取消',
      async () => {
        await page.setViewport({ width: 800, height: 300 });
        await page.setContent(`<div style="height:600px"></div>${dialog}`);
        await page.evaluate(`(() => {
        window.hits = 0;
        const btn = document.querySelector(".boss-btn-outline");
        btn.onclick = () => { window.hits++; btn.closest(".dialog-wrap").remove(); };
      })()`);
        assert.equal(await cancelGreetCardDialog(page, 1000), true);
        assert.equal(await page.evaluate('window.hits'), 1);
      },
    );

    await t.test(
      '确认层内部嵌套 .dialog-container 不误报存在其他可见弹层',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        const nestedDialog = `<div class="dialog-wrap active"><div class="common-job-list-dialog boss-dialog__wrapper">
        <div class="dialog-container"><div class="job-list-dialog-main-ui"><h3>使用VIP账号沟通权益联系牛人</h3>
        <ul class="select-list"><li class="active"><h3>测试岗位</h3></li></ul>
        <button class="boss-btn-outline"><span>取消</span></button><button class="boss-btn-primary">立即沟通</button></div></div>
        </div></div>`;
        await page.setContent(nestedDialog);
        await page.evaluate(`(() => {
        window.hits = 0;
        const btn = document.querySelector(".boss-btn-outline");
        btn.onclick = () => { window.hits++; btn.closest(".dialog-wrap").remove(); };
      })()`);
        assert.equal(
          (await readGreetCardDialog(page)).title,
          '使用VIP账号沟通权益联系牛人',
        );
        assert.equal(await cancelGreetCardDialog(page, 1000), true);
        assert.equal(await page.evaluate('window.hits'), 1);
      },
    );

    await t.test(
      '确认前异步取消勾选 .job-default-checked-wrap .cur-radio.selected',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        const dialogWithRadio = `<div class="dialog-wrap active"><div class="common-job-list-dialog boss-dialog__wrapper">
        <div class="job-list-dialog-main-ui"><h3>使用VIP账号沟通权益联系牛人</h3>
        <ul class="select-list"><li class="active"><h3>测试岗位</h3></li></ul>
        <div class="job-default-checked-wrap"><span class="cur-radio selected" style="display:inline-block;width:16px;height:16px"></span><span>本次搜索下，再次沟通时将默认以该职位开聊</span></div>
        <button class="boss-btn-outline"><span>取消</span></button><button class="boss-btn-primary">立即沟通</button></div>
        </div></div>`;
        await page.setContent(dialogWithRadio);
        await page.evaluate(`(() => {
        window.events = [];
        const radio = document.querySelector(".cur-radio");
        radio.onclick = () => {
          window.events.push("radio");
          setTimeout(() => radio.classList.remove("selected"), 60);
        };
        document.querySelector(".boss-btn-primary").onclick = () => {
          window.events.push(radio.classList.contains("selected") ? "confirm-still-selected" : "confirm-unchecked");
        };
      })()`);
        const before = await readGreetCardDialog(page);
        assert.equal(before.jobDefaultChecked, true);
        assert.equal(await confirmGreetCardDialog(page, before), true);
        assert.deepEqual(await page.evaluate('window.events'), [
          'radio',
          'confirm-unchecked',
        ]);
      },
    );

    await t.test(
      '取消后进入 v-leave-active 且 rAF 停转时自动 flush _leaveCb 完成关闭',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        await page.setContent(dialog);
        await page.evaluate(`(() => {
        window.hits = 0;
        window.flushed = 0;
        const btn = document.querySelector(".boss-btn-outline");
        const dlg = document.querySelector(".common-job-list-dialog");
        btn.onclick = () => {
          window.hits++;
          dlg.style.transitionDuration = "0s";
          dlg.style.animationDuration = "0s";
          dlg.classList.add("v-leave", "v-leave-active");
          dlg._leaveCb = () => {
            window.flushed++;
            dlg.closest(".dialog-wrap").remove();
          };
        };
      })()`);
        assert.equal(await cancelGreetCardDialog(page, 1500), true);
        assert.equal(await page.evaluate('window.hits'), 1);
        assert.equal(await page.evaluate('window.flushed'), 1);
        assert.equal(
          await page.evaluate(
            'document.querySelectorAll(".dialog-wrap").length',
          ),
          0,
        );
      },
    );

    await t.test(
      '取消未进入 v-leave-active 或 _leaveCb 已取消时仍超时失败',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        await page.setContent(dialog);
        await page.evaluate(`(() => {
        window.hits = 0;
        const btn = document.querySelector(".boss-btn-outline");
        btn.onclick = () => { window.hits++; };
      })()`);
        await assert.rejects(
          cancelGreetCardDialog(page, 600),
          /已点击一次取消，等待确认层消失超时/,
        );
        assert.equal(await page.evaluate('window.hits'), 1);

        await page.setContent(dialog);
        await page.evaluate(`(() => {
        window.hits = 0;
        window.flushed = 0;
        const btn = document.querySelector(".boss-btn-outline");
        const dlg = document.querySelector(".common-job-list-dialog");
        btn.onclick = () => {
          window.hits++;
          dlg.style.transitionDuration = "0s";
          dlg.style.animationDuration = "0s";
          dlg.classList.add("v-leave", "v-leave-active");
          const cb = () => {
            window.flushed++;
            dlg.closest(".dialog-wrap").remove();
          };
          cb.cancelled = true;
          dlg._leaveCb = cb;
        };
      })()`);
        await assert.rejects(
          cancelGreetCardDialog(page, 600),
          /已点击一次取消，等待确认层消失超时/,
        );
        assert.equal(await page.evaluate('window.hits'), 1);
        assert.equal(await page.evaluate('window.flushed'), 0);
      },
    );

    await t.test(
      'closeSearchPoolDetailPanel 自动 flush 卡在 v-leave-active 的 .dialog-lib-resume',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        await page.setContent(
          '<div class="dialog-lib-resume" style="width:400px;height:400px"><button class="boss-popup__close">×</button></div>',
        );
        await page.evaluate(`(() => {
        window.flushed = 0;
        const panel = document.querySelector(".dialog-lib-resume");
        panel.querySelector(".boss-popup__close").onclick = () => {
          panel.style.transitionDuration = "0s";
          panel.style.animationDuration = "0s";
          panel.classList.add("v-leave", "v-leave-active");
          panel._leaveCb = () => {
            window.flushed++;
            panel.remove();
          };
        };
      })()`);
        assert.equal(await closeSearchPoolDetailPanel(page, 1500), true);
        assert.equal(await page.evaluate('window.flushed'), 1);
        assert.equal(
          await page.evaluate(
            'document.querySelectorAll(".dialog-lib-resume").length',
          ),
          0,
        );
      },
    );

    await t.test(
      '.job-list-dialog-main-ui 内部独立 [role="dialog"] 遮挡确认层时拒绝且零确认',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        const nestedForeignOverlay = `<div class="dialog-wrap active"><div class="common-job-list-dialog boss-dialog__wrapper">
        <div class="job-list-dialog-main-ui"><h3>使用VIP账号沟通权益联系牛人</h3>
        <div role="dialog" style="position:fixed;inset:0;z-index:20">异常弹窗</div>
        <ul class="select-list"><li class="active"><h3>测试岗位</h3></li></ul>
        <button class="boss-btn-outline"><span>取消</span></button><button class="boss-btn-primary">立即沟通</button></div>
        </div></div>`;
        await page.setContent(nestedForeignOverlay);
        await page.evaluate(`(() => {
        window.confirms = 0;
        document.querySelector(".boss-btn-primary").onclick = () => { window.confirms++; };
      })()`);
        const before = await readGreetCardDialog(page);
        await assert.rejects(
          confirmGreetCardDialog(page, before),
          /其他可见弹层/,
        );
        assert.equal(await page.evaluate('window.confirms'), 0);
      },
    );

    await t.test(
      '点击旧单选框后 Vue 重渲染出新的 .cur-radio.selected 时拒绝且零确认',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        const dialogWithRerenderRadio = `<div class="dialog-wrap active"><div class="common-job-list-dialog boss-dialog__wrapper">
        <div class="job-list-dialog-main-ui"><h3>使用VIP账号沟通权益联系牛人</h3>
        <ul class="select-list"><li class="active"><h3>测试岗位</h3></li></ul>
        <div class="job-default-checked-wrap"><span class="cur-radio selected" style="display:inline-block;width:16px;height:16px"></span><span>本次搜索下，再次沟通时将默认以该职位开聊</span></div>
        <button class="boss-btn-outline"><span>取消</span></button><button class="boss-btn-primary">立即沟通</button></div>
        </div></div>`;
        await page.setContent(dialogWithRerenderRadio);
        await page.evaluate(`(() => {
        window.confirms = 0;
        const wrap = document.querySelector(".job-default-checked-wrap");
        const oldRadio = wrap.querySelector(".cur-radio");
        oldRadio.onclick = () => {
          oldRadio.classList.remove("selected");
          const fresh = oldRadio.cloneNode(true);
          fresh.classList.add("selected");
          oldRadio.replaceWith(fresh);
        };
        document.querySelector(".boss-btn-primary").onclick = () => { window.confirms++; };
      })()`);
        const before = await readGreetCardDialog(page);
        await assert.rejects(
          confirmGreetCardDialog(page, before),
          /无法取消勾选默认开聊职位/,
        );
        assert.equal(await page.evaluate('window.confirms'), 0);
      },
    );

    await t.test('确认按钮被 fixed 遮罩遮挡时拒绝且零确认', async () => {
      await page.setViewport({ width: 800, height: 600 });
      await page.setContent(
        `${dialog}<div style="position:fixed;inset:0;z-index:50"></div>`,
      );
      await page.evaluate(`(() => {
        window.confirms = 0;
        document.querySelector(".boss-btn-primary").onclick = () => { window.confirms++; };
      })()`);
      const before = await readGreetCardDialog(page);
      await assert.rejects(
        confirmGreetCardDialog(page, before),
        /确认按钮被遮挡或不在可视区域/,
      );
      assert.equal(await page.evaluate('window.confirms'), 0);
    });

    await t.test(
      '原已勾选单选框变透明消失或微任务重绘出新勾选控件时拒绝且零确认',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        const radioDialog = `<div class="dialog-wrap active"><div class="common-job-list-dialog boss-dialog__wrapper">
        <div class="job-list-dialog-main-ui"><h3>使用VIP账号沟通权益联系牛人</h3>
        <ul class="select-list"><li class="active"><h3>测试岗位</h3></li></ul>
        <div class="job-default-checked-wrap"><span class="cur-radio selected" style="display:inline-block;width:16px;height:16px"></span><span>本次搜索下，再次沟通时将默认以该职位开聊</span></div>
        <button class="boss-btn-outline"><span>取消</span></button><button class="boss-btn-primary">立即沟通</button></div>
        </div></div>`;
        await page.setContent(radioDialog);
        const beforeHidden = await readGreetCardDialog(page);
        assert.equal(beforeHidden.jobDefaultChecked, true);
        await page.evaluate(`(() => {
        window.confirms = 0;
        document.querySelector(".cur-radio").style.opacity = "0";
        document.querySelector(".boss-btn-primary").onclick = () => { window.confirms++; };
      })()`);
        await assert.rejects(
          confirmGreetCardDialog(page, beforeHidden),
          /勾选控件消失或不可见/,
        );
        assert.equal(await page.evaluate('window.confirms'), 0);

        await page.setContent(radioDialog);
        const beforeMicrotask = await readGreetCardDialog(page);
        await page.evaluate(`(() => {
        window.confirms = 0;
        const oldRadio = document.querySelector(".cur-radio");
        oldRadio.onclick = () => {
          oldRadio.classList.remove("selected");
          queueMicrotask(() => {
            const fresh = oldRadio.cloneNode(true);
            fresh.classList.add("selected");
            oldRadio.replaceWith(fresh);
          });
        };
        document.querySelector(".boss-btn-primary").onclick = () => { window.confirms++; };
      })()`);
        await assert.rejects(
          confirmGreetCardDialog(page, beforeMicrotask),
          /无法取消勾选默认开聊职位/,
        );
        assert.equal(await page.evaluate('window.confirms'), 0);
      },
    );

    await t.test(
      '前台可见页面不提前 flush 退场回调，也不触发弹层内部无关子元素的 _leaveCb',
      async () => {
        await page.setViewport({ width: 800, height: 600 });
        await page.setContent(
          `<div class="dialog-wrap active"><div class="common-job-list-dialog v-leave-active" style="transition-duration:0s;animation-duration:0s"><span class="child v-leave-active"></span></div></div>`,
        );
        await page.evaluate(`(() => {
        window.parentFlushed = 0;
        window.childFlushed = 0;
        document.querySelector(".common-job-list-dialog")._leaveCb = () => { window.parentFlushed++; };
        document.querySelector(".child")._leaveCb = () => { window.childFlushed++; };
      })()`);
        assert.equal(await flushStalledSearchPoolTransitions(page), false);
        assert.equal(await page.evaluate('window.parentFlushed'), 0);
        assert.equal(await page.evaluate('window.childFlushed'), 0);
      },
    );
  } finally {
    await browser.close();
  }
});
