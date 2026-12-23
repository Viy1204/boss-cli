/**
 * 在线简历预览：须在「推荐」页、「深度搜索 aiform」页或「常规搜索」页且列表已加载；不自动跳转，否则报错。
 */
import { join } from 'node:path';
import { ONLINE_RESUME_IFRAME_WAIT_MAX_MS, snapshotBossPageViewport, withWindowVisible, } from '../browser/index.js';
import { withBossSessionPage } from '../common/boss_session_page.js';
import { closeBossPaywallPopupIfPresent, describeBossPaywallPopupIfPresent, waitForCResumeIframeOrPaywall, } from '../common/boss_paywall_popup.js';
import { captureCResumeIframeToFile, closeCResumePanel, safeResumeScreenshotFileBase, waitForVisibleCResumeIframeReady, } from '../common/c_resume_capture.js';
import { ensureAppDataLayout, RESUME_SCREENSHOTS_DIR } from '../config.js';
import { isResumeOcrEnabled, ocrResumePngToTextFile } from '../ocr/index.js';
import { ensureInDeepSearchPage, isBossChatAiFormUrl, openDeepSearchResumePreview, readAiFormSelectedJobLabel, } from './deep-search.js';
import { assertRecommendPageReadyForPreview, isBossChatRecommendUrl, openRecommendResumePreview, } from './recommend.js';
import { assertNormalSearchPageReadyForPreview, isBossChatSearchUrl, openNormalSearchResumePreview, readNormalSearchSelectedJobLabel, } from './normal-search.js';
export async function runPreview(options) {
    const target = options.candidateTarget.trim();
    const index = options.candidateIndex;
    if (index !== undefined && (!Number.isSafeInteger(index) || index < 1)) {
        throw new Error('候选人序号必须是从 1 开始的整数。');
    }
    if (!target && index === undefined) {
        throw new Error('请提供候选人姓名或 --index <序号>。');
    }
    try {
        return await withBossSessionPage((page) => withWindowVisible(page, async () => {
            const url = page.url();
            if (options.snapshotRef !== undefined && !isBossChatSearchUrl(url)) {
                throw new Error('搜索快照引用不能用于其他页面；未点击候选人。');
            }
            let jobLine;
            let savedOriginal;
            let selected;
            if (isBossChatAiFormUrl(url)) {
                if (index !== undefined) {
                    throw new Error('旧深度搜索页不支持 --index；未导航或点击。');
                }
                await ensureInDeepSearchPage(page);
                const label = await readAiFormSelectedJobLabel(page);
                jobLine = `当前岗位：${label}`;
                savedOriginal = await snapshotBossPageViewport(page);
                const opened = await openDeepSearchResumePreview(page, target);
                if (!opened)
                    throw new Error('未在列表中找到该候选人，或点击未能打开简历预览。');
                selected = { name: target };
            }
            else if (isBossChatRecommendUrl(url)) {
                const frame = await assertRecommendPageReadyForPreview(page);
                jobLine = '当前岗位：当前推荐列表';
                savedOriginal = await snapshotBossPageViewport(page);
                selected = await openRecommendResumePreview(frame, target, index);
            }
            else if (isBossChatSearchUrl(url)) {
                const frame = await assertNormalSearchPageReadyForPreview(page);
                const label = await readNormalSearchSelectedJobLabel(frame);
                jobLine = `当前岗位：${label}`;
                savedOriginal = await snapshotBossPageViewport(page);
                selected = await openNormalSearchResumePreview(frame, target, index, options.snapshotRef);
            }
            else {
                throw new Error('当前不在推荐列表页、深度搜索页或常规搜索页，无法预览候选人。');
            }
            const outcome = await waitForCResumeIframeOrPaywall(page, ONLINE_RESUME_IFRAME_WAIT_MAX_MS);
            if (outcome !== 'iframe') {
                const paywall = await describeBossPaywallPopupIfPresent(page);
                await closeBossPaywallPopupIfPresent(page);
                if (paywall) {
                    throw new Error(paywall);
                }
                throw new Error('点击后未出现在线简历 iframe（c-resume）。');
            }
            const ready = await waitForVisibleCResumeIframeReady(page);
            if (!ready) {
                if (isBossChatSearchUrl(url) && !(await closeCResumePanel(page))) {
                    throw new Error('在线简历未渲染完成且面板未确认关闭。');
                }
                throw new Error('在线简历 iframe 已出现，但内容未在预期时间内渲染完成。');
            }
            ensureAppDataLayout();
            const targetLabel = selected.index === undefined ? selected.name : `#${selected.index} ${selected.name}`;
            const fileName = `preview-${safeResumeScreenshotFileBase(targetLabel)}-${Date.now()}.png`;
            const absPath = join(RESUME_SCREENSHOTS_DIR, fileName);
            const capture = await captureCResumeIframeToFile(page, savedOriginal, absPath);
            if (!capture.ok) {
                const closed = capture.panelClosed ?? await closeCResumePanel(page);
                const reason = capture.detail ?? '在线简历 iframe 截图失败。';
                throw new Error(closed ? reason : reason + ' 在线简历弹层未确认关净。');
            }
            if (isBossChatSearchUrl(url) && capture.panelClosed !== true) {
                throw new Error(`简历预览截图已保存：${absPath}\n在线简历弹层未确认关净，已停止搜索池预览。`);
            }
            const head = [jobLine, `目标：${targetLabel}`, `简历预览截图：${absPath}`, ''];
            if (capture.detail) {
                head.push(`⚠️ ${capture.detail}`, '');
            }
            if (!isResumeOcrEnabled()) {
                return head.join('\n').trimEnd();
            }
            try {
                const ocr = await ocrResumePngToTextFile(absPath);
                return [
                    ...head,
                    '在线简历 OCR 正文：',
                    '',
                    ocr.text,
                ].join('\n');
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                throw new Error(`简历预览截图已保存：${absPath}\n但 OCR 失败：${msg}`, { cause: e });
            }
        }));
    }
    catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(`简历预览失败：${message}`, { cause: e });
    }
}
//# sourceMappingURL=preview.js.map