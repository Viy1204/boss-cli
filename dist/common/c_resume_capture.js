import { isFrameNavigationError } from '../browser/frame_navigation.js';
import { writeFile } from 'node:fs/promises';
import { ONLINE_RESUME_IFRAME_SETTLE_MS } from '../browser/human_delay.js';
import { sleepRandom } from '../browser/timing.js';
import { resumeHeight, setTempHeight } from '../browser/viewport_temp.js';
export const C_RESUME_IFRAME_SELECTOR = 'iframe[src*="c-resume"], iframe[src*="frame/c-resume"]';
const CLOSE_C_RESUME_PANEL_SCRIPT = `(() => {
  const sel = ${JSON.stringify(C_RESUME_IFRAME_SELECTOR)};
  function hasCResumeIframe(root) {
    return Array.from(root.querySelectorAll('iframe')).some((iframe) => {
      const src = iframe.getAttribute('src') || '';
      return src.includes('c-resume') || src.includes('frame/c-resume');
    });
  }
  const wraps = Array.from(document.querySelectorAll('.dialog-lib-resume, .boss-popup__wrapper, .boss-dialog__wrapper, .dialog-container'));
  for (var wi = 0; wi < wraps.length; wi++) {
    var w = wraps[wi];
    if (hasCResumeIframe(w)) {
      var c =
        w.querySelector('.close-btn') ||
        w.querySelector('.boss-popup__close') ||
        w.querySelector('.boss-dialog__close') ||
        w.querySelector('.drawer-close') ||
        w.querySelector('.icon-close') ||
        w.querySelector('.btn-quxiao');
      if (c) {
        c.click();
        return true;
      }
    }
  }
  var iframe = document.querySelector(sel);
  var node = iframe ? iframe.parentElement : null;
  for (var i = 0; i < 12 && node; i++) {
    var closeBtn = node.querySelector(
      '.close-btn, .boss-popup__close, .boss-dialog__close, .drawer-close, .icon-close, .btn-quxiao',
    );
    if (closeBtn) {
      closeBtn.click();
      return true;
    }
    node = node.parentElement;
  }
  return false;
})()`;
const C_RESUME_CLOSE_AFTER_CAPTURE_DELAY_MS = 3_000;
const VISIBLE_C_RESUME_IN_FRAME_SCRIPT = `(() => {
  return Array.from(document.querySelectorAll(${JSON.stringify(C_RESUME_IFRAME_SELECTOR)})).some((iframe) => {
    if (!(iframe instanceof HTMLElement)) return false;
    var r = iframe.getBoundingClientRect();
    return r.width > 8 && r.height > 8;
  });
})()`;
export async function frameHasVisibleCResumeIframe(frame) {
    try {
        return (await frame.evaluate(VISIBLE_C_RESUME_IN_FRAME_SCRIPT));
    }
    catch (error) {
        if (!isFrameNavigationError(error, frame))
            throw error;
        return false;
    }
}
export function safeResumeScreenshotFileBase(name) {
    const t = name
        .replace(/[/\\?%*:|"<>]/g, '_')
        .trim()
        .slice(0, 64);
    return t.length > 0 ? t : 'candidate';
}
const FLUSH_STALLED_C_RESUME_LEAVE_SCRIPT = `(() => {
  function hasCResumeIframe(root) {
    return Array.from(root.querySelectorAll('iframe')).some((iframe) => {
      const src = iframe.getAttribute('src') || '';
      return src.includes('c-resume') || src.includes('frame/c-resume');
    });
  }
  if (!document.hidden) return false;
  let flushed = false;
  for (const el of document.querySelectorAll('.dialog-lib-resume, .boss-popup__wrapper')) {
    if (!(el instanceof HTMLElement) || !hasCResumeIframe(el)) continue;
    const classes = (typeof el.className === 'string' ? el.className : '').split(/\\s+/);
    if (!classes.includes('v-leave-active')) continue;
    const cb = el._leaveCb;
    if (typeof cb !== 'function' || cb.cancelled) continue;
    cb();
    flushed = true;
  }
  return flushed;
})()`;
export async function closeCResumePanel(page) {
    for (let round = 0; round < 5; round++) {
        const { count, interrupted } = await visibleResumeState(page);
        if (!count) {
            if (!interrupted)
                return true;
            await sleepRandom(100, 180);
            continue;
        }
        let navigating = false;
        let clickedAny = false;
        for (const frame of page.frames()) {
            try {
                const clicked = (await frame.evaluate(CLOSE_C_RESUME_PANEL_SCRIPT));
                clickedAny = clickedAny || clicked;
            }
            catch (error) {
                if (!isFrameNavigationError(error, frame))
                    throw error;
                navigating = true;
            }
        }
        if (!clickedAny) {
            let flushedAny = false;
            for (const frame of page.frames()) {
                try {
                    const flushed = (await frame.evaluate(FLUSH_STALLED_C_RESUME_LEAVE_SCRIPT));
                    flushedAny = flushedAny || flushed;
                }
                catch (error) {
                    if (!isFrameNavigationError(error, frame))
                        throw error;
                    navigating = true;
                }
            }
            if (!flushedAny && !navigating) {
                break;
            }
            await sleepRandom(150, 300);
            continue;
        }
        await sleepRandom(400, 800);
        for (const frame of page.frames()) {
            try {
                await frame.evaluate(FLUSH_STALLED_C_RESUME_LEAVE_SCRIPT);
            }
            catch (error) {
                if (!isFrameNavigationError(error, frame))
                    throw error;
            }
        }
    }
    const final = await visibleResumeState(page);
    return final.count === 0 && !final.interrupted;
}
async function collectVisibleCResumeIframeHandles(page) {
    let interrupted = false;
    const found = [];
    const pending = new Set();
    try {
        for (const frame of page.frames()) {
            const start = found.length;
            try {
                const handles = await frame.$$(C_RESUME_IFRAME_SELECTOR);
                for (const handle of handles)
                    pending.add(handle);
                for (const handle of handles) {
                    const box = await handle.boundingBox();
                    if (box && box.width > 8 && box.height > 8)
                        found.push(handle);
                }
            }
            catch (error) {
                if (!isFrameNavigationError(error, frame))
                    throw error;
                found.length = start;
                if (!frame.detached)
                    interrupted = true;
            }
        }
        for (const handle of found)
            pending.delete(handle);
        return { handles: found, interrupted };
    }
    finally {
        await Promise.all(Array.from(pending, (handle) => handle.dispose()));
    }
}
async function visibleResumeState(page) {
    const { handles, interrupted } = await collectVisibleCResumeIframeHandles(page);
    await Promise.all(handles.map((handle) => handle.dispose()));
    return { count: handles.length, interrupted };
}
export async function countVisibleCResumeIframes(page) {
    return (await visibleResumeState(page)).count;
}
// 残留旧面板排在前面，新打开的 iframe 排在最后。
export async function findVisibleCResumeIframeHandle(page) {
    const { handles } = await collectVisibleCResumeIframeHandles(page);
    const newest = handles.pop() ?? null;
    for (const handle of handles) {
        await handle.dispose();
    }
    return newest;
}
const C_RESUME_READY_STATE_SCRIPT = `(() => {
  const body = document.body;
  const doc = document.documentElement;
  const readyStateOk = document.readyState === "complete" || document.readyState === "interactive";
  const contentHeight = Math.max(body?.scrollHeight || 0, doc?.scrollHeight || 0);
  if (!body || !readyStateOk || contentHeight <= 100) return "not-ready";
  var paintedArea = 0;
  var nodes = document.querySelectorAll("canvas, img");
  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    var w = n.width || n.clientWidth || 0;
    var h = n.height || n.clientHeight || 0;
    paintedArea += w * h;
  }
  var textLen = (body && body.innerText ? body.innerText : "").replace(/\\s+/g, "").length;
  return paintedArea > 120000 || textLen > 80 ? "content" : "shell";
})()`;
export async function waitForVisibleCResumeIframeReady(page, timeoutMs = 6_000) {
    const deadline = Date.now() + timeoutMs;
    let shell = false;
    while (Date.now() < deadline) {
        shell = false;
        const iframe = await findVisibleCResumeIframeHandle(page);
        if (iframe) {
            let child = null;
            try {
                child = await iframe.contentFrame();
                if (child) {
                    const state = await child.evaluate(C_RESUME_READY_STATE_SCRIPT);
                    if (state === 'content')
                        return true;
                    shell = state === 'shell';
                }
            }
            catch (error) {
                if (!isFrameNavigationError(error, child ?? iframe.frame))
                    throw error;
            }
            finally {
                await iframe.dispose();
            }
        }
        await sleepRandom(100, 180);
    }
    return shell;
}
const DEFAULT_BLANK_BYTES_PER_PIXEL = 0.015;
export function blankBytesPerPixelThreshold() {
    const raw = Number.parseFloat(process.env.BOSS_RESUME_BLANK_BYTES_PER_PIXEL?.trim() ?? '');
    return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_BLANK_BYTES_PER_PIXEL;
}
export function classifyResumeCaptureDensity(byteLength, pixels, threshold = blankBytesPerPixelThreshold()) {
    const density = pixels > 0 ? byteLength / pixels : Number.POSITIVE_INFINITY;
    if (threshold <= 0) {
        return { verdict: 'ok', density };
    }
    if (density < threshold) {
        return { verdict: 'blank', density };
    }
    return { verdict: density < threshold * 2 ? 'borderline' : 'ok', density };
}
export async function captureCResumeIframeToFile(page, preOpenViewport, absPath) {
    try {
        await setTempHeight(page, preOpenViewport);
        if (!(await waitForVisibleCResumeIframeReady(page, 2_000))) {
            return { ok: false, detail: '调整视口后简历正文未就绪，未截图。' };
        }
        const visibleIframes = await countVisibleCResumeIframes(page);
        const iframe = await findVisibleCResumeIframeHandle(page);
        if (!iframe) {
            return {
                ok: false,
                detail: '页面上已没有可见的在线简历 iframe。',
                visibleIframes,
            };
        }
        let box;
        let png;
        try {
            await iframe.scrollIntoView();
            box = await iframe.boundingBox();
            if (!box)
                return {
                    ok: false,
                    detail: '在线简历 iframe 取不到 boundingBox。',
                    visibleIframes,
                };
            // 拉高视口后 canvas 正文需要时间重绘；这段等待缺失时容易截到白图。
            await sleepRandom(ONLINE_RESUME_IFRAME_SETTLE_MS.min, ONLINE_RESUME_IFRAME_SETTLE_MS.max);
            png = await iframe.screenshot({
                type: 'png',
                captureBeyondViewport: true,
            });
        }
        finally {
            await iframe.dispose();
        }
        await writeFile(absPath, png);
        await sleepRandom(C_RESUME_CLOSE_AFTER_CAPTURE_DELAY_MS, C_RESUME_CLOSE_AFTER_CAPTURE_DELAY_MS);
        const closed = await closeCResumePanel(page);
        const scale = preOpenViewport?.deviceScaleFactor ?? 1;
        const pixels = box.width * box.height * scale * scale;
        const threshold = blankBytesPerPixelThreshold();
        const { verdict, density } = classifyResumeCaptureDensity(png.byteLength, pixels, threshold);
        const measured = `${png.byteLength} 字节 / ${Math.round(pixels)} 像素 = ${density.toFixed(4)} B/px（阈值 ${threshold}）`;
        const staleNote = visibleIframes > 1
            ? `截图前页面上有 ${visibleIframes} 个可见在线简历面板，上一次弹层没关净——这是已知会截到旧空壳的成因。`
            : '';
        if (verdict === 'blank') {
            const detail = [
                `在线简历截图疑似空壳（只有水印、正文未渲染）：${measured}。`,
                `已保存供排查：${absPath}`,
                staleNote,
                '若为误判可调 BOSS_RESUME_BLANK_BYTES_PER_PIXEL（设 0 关闭该检查）。',
            ]
                .filter(Boolean)
                .join('\n');
            return {
                ok: false,
                blankShell: true,
                detail,
                visibleIframes,
                panelClosed: closed,
            };
        }
        if (verdict === 'borderline') {
            return {
                ok: true,
                panelClosed: closed,
                visibleIframes,
                detail: [`截图接近空壳阈值，请确认正文完整：${measured}。`, staleNote]
                    .filter(Boolean)
                    .join('\n'),
            };
        }
        if (!closed) {
            return {
                ok: true,
                panelClosed: closed,
                visibleIframes,
                detail: '截图已保存，但在线简历弹层未确认关净；建议下次预览前重启浏览器（boss shutdown）。',
            };
        }
        return { ok: true, visibleIframes, panelClosed: closed };
    }
    finally {
        await resumeHeight(page, preOpenViewport);
    }
}
//# sourceMappingURL=c_resume_capture.js.map