import type { Page } from 'puppeteer-core';
import { PaywallBlockedError } from './errors.js';
export type BossPaywallPopupInfo = {
    title: string | null;
    message: string;
};
export declare const OVERLAY_ROOT_SELECTOR = ".boss-popup__wrapper, .boss-dialog__wrapper, .ui-dialog, .vip-filter-guide-dialog, .dialog-wrap.active, .dialog-container, [role=\"dialog\"]";
export declare const VIP_PAYWALL_UI_SELECTOR = ".block-vip2, .vip2-layout, .payment-layout-v2, .rights-table-vip, .qrcode-v1, .pay-wrap-qrcode-v1, .panel-deadline, .vip-filter-guide-dialog, .vip-filter-banner, .vip-chat-banner, .vip-but, .vip-btn";
export declare const VIP_PAYWALL_TEXT_PATTERN_SOURCE = "VIP\u8D26\u53F7|\u5F00\u901AVIP|\u7ACB\u4EAB\u8BE5\u7279\u6743|\u89E3\u9501\u8BE5\u6743\u76CA|\u8FC7\u6EE4\u4E0D\u7B26\u725B\u4EBA|\u5546\u54C1\u9700\u4ED8|\u76F4\u8C46|\u626B\u7801\u652F\u4ED8|\u8BF7\u4F7F\u7528.*\u652F\u4ED8\u5B9D|\u8BF7\u4F7F\u7528.*\u5FAE\u4FE1|\u589E\u503C\u670D\u52A1\u534F\u8BAE|VIP\\s*\\d+\u9879|\u9650\u65F6\u7279\u60E0|\u76F4\u8C46\u62B5\u6263";
export declare const OVERLAY_CLOSE_SELECTOR = ".boss-popup__close, .boss-dialog__close, .drawer-close, .dialog-header .close, .close-btn, .icon-close, .iboss-close, .ui-dialog-close, button.close";
export declare const OVERLAY_EXCLUDED_SELECTOR = ".common-job-list-dialog, .job-list-dialog-main-ui, .resume-right-side, .resume-simple-box, .resume-item-detail";
export declare const OVERLAY_TITLE_SELECTORS: readonly ["h3.title", "h4.title", ".card-header .title", "h3", "h4", ".dialog-title", ".title"];
export declare function waitForCResumeIframeOrPaywall(page: Page, timeoutMs?: number): Promise<'iframe' | 'paywall' | 'neither'>;
export declare function detectBossPaywallPopup(page: Page): Promise<boolean>;
export declare function waitForBossPaywallPopup(page: Page, timeoutMs?: number): Promise<boolean>;
export declare function closeBossPaywallPopupIfPresent(page: Page): Promise<boolean>;
export declare function inspectBossPaywallPopupIfPresent(page: Page, purpose?: 'resume' | 'greet'): Promise<BossPaywallPopupInfo | null>;
export declare function describeBossPaywallPopupIfPresent(page: Page, purpose?: 'resume' | 'greet'): Promise<string | null>;
export declare function createPaywallBlockedError(info: BossPaywallPopupInfo | null, fallbackMessage: string): PaywallBlockedError;
//# sourceMappingURL=boss_paywall_popup.d.ts.map