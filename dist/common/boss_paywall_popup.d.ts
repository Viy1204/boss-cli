import type { Page } from 'puppeteer-core';
export declare const OVERLAY_ROOT_SELECTOR = ".boss-popup__wrapper, .boss-dialog__wrapper, .ui-dialog, .vip-filter-guide-dialog, .dialog-wrap.active, .dialog-container, [role=\"dialog\"]";
export declare const VIP_PAYWALL_UI_SELECTOR = ".block-vip2, .vip2-layout, .payment-layout-v2, .rights-table-vip, .qrcode-v1, .pay-wrap-qrcode-v1, .panel-deadline, .vip-filter-guide-dialog, .vip-filter-banner, .vip-chat-banner, .vip-but, .vip-btn";
export declare const VIP_PAYWALL_TEXT_PATTERN_SOURCE = "VIP\u8D26\u53F7|\u5F00\u901AVIP|\u7ACB\u4EAB\u8BE5\u7279\u6743|\u89E3\u9501\u8BE5\u6743\u76CA|\u8FC7\u6EE4\u4E0D\u7B26\u725B\u4EBA|\u5546\u54C1\u9700\u4ED8|\u76F4\u8C46|\u626B\u7801\u652F\u4ED8|\u8BF7\u4F7F\u7528.*\u652F\u4ED8\u5B9D|\u8BF7\u4F7F\u7528.*\u5FAE\u4FE1|\u589E\u503C\u670D\u52A1\u534F\u8BAE|VIP\\s*\\d+\u9879|\u9650\u65F6\u7279\u60E0|\u76F4\u8C46\u62B5\u6263";
export declare const OVERLAY_CLOSE_SELECTOR = ".boss-popup__close, .boss-dialog__close, .drawer-close, .dialog-header .close, .close-btn, .icon-close, .iboss-close, .ui-dialog-close, button.close";
export declare const OVERLAY_EXCLUDED_SELECTOR = ".common-job-list-dialog, .job-list-dialog-main-ui, .resume-right-side, .resume-simple-box, .resume-item-detail";
export declare const OVERLAY_TITLE_SELECTORS: readonly ["h3.title", "h4.title", ".card-header .title", "h3", "h4", ".dialog-title", ".title"];
/**
 * 轮询直到出现 c-resume iframe、或出现付费墙、或超时。
 * c-resume 可能在主文档，也可能在 `recommendFrame` 等子 frame 内（推荐预览），故遍历 {@link Page.frames}。
 */
export declare function waitForCResumeIframeOrPaywall(page: Page, timeoutMs?: number): Promise<'iframe' | 'paywall' | 'neither'>;
/**
 * 单次探测：主文档是否当前正显示付费弹层（与 {@link describeBossPaywallPopupIfPresent} 判定一致）。
 * 供合并轮询（同一循环内同时检测多类弹层）使用，避免重复编写检测脚本。
 */
export declare function detectBossPaywallPopup(page: Page): Promise<boolean>;
/**
 * 打招呼等操作后，轮询主文档是否出现付费弹层（与 {@link describeBossPaywallPopupIfPresent} 判定一致）。
 * 命中则返回 true；超时未出现则返回 false。
 */
export declare function waitForBossPaywallPopup(page: Page, timeoutMs?: number): Promise<boolean>;
/**
 * 若当前存在 VIP/付费类弹层（判定规则与 {@link describeBossPaywallPopupIfPresent} 一致），
 * 则点击关闭按钮以恢复页面可操作状态。返回是否执行了关闭。
 */
export declare function closeBossPaywallPopupIfPresent(page: Page): Promise<boolean>;
/**
 * 检测 Boss 页面上是否出现 VIP/付费购买类弹层（如点击「在线简历」、推荐预览或打招呼后拦截权益时）。
 * 命中则返回简短中文说明，供与「未出现 c-resume iframe」类错误拼接。
 * @param purpose `greet` 时将「查看在线简历」类措辞改为适合打招呼的说明。
 */
export declare function describeBossPaywallPopupIfPresent(page: Page, purpose?: 'resume' | 'greet'): Promise<string | null>;
//# sourceMappingURL=boss_paywall_popup.d.ts.map