import type { Page } from 'puppeteer-core';
export declare function selectAllModifierKey(): 'Meta' | 'Control';
export declare const CHAT_GOTO_SETTLE_MS: {
    readonly min: 2800;
    readonly max: 5200;
};
export declare const CONTEXT_DESTROY_RETRY_MS: {
    readonly min: 900;
    readonly max: 1800;
};
export declare const SIDEBAR_NAV_AFTER_CLICK_MS: {
    readonly min: 420;
    readonly max: 1100;
};
export declare const OPEN_CHAT_SCROLL_GAP_MS: {
    readonly min: 240;
    readonly max: 760;
};
export declare const LIST_LAZY_LOAD_WAIT_MS: {
    readonly min: 700;
    readonly max: 1100;
};
export declare const OPEN_CHAT_AFTER_ROW_CLICK_MS: {
    readonly min: 420;
    readonly max: 1200;
};
export declare const MOUSE_CLICK_PRESS_MS: {
    readonly min: 55;
    readonly max: 180;
};
export declare const LIST_FILTER_GAP_MS: {
    readonly min: 780;
    readonly max: 1400;
};
export declare const JOB_SELECT_ACTION_GAP_MS: {
    readonly min: 280;
    readonly max: 760;
};
export declare const JOB_SEARCH_ACTION_GAP_MS: {
    readonly min: 420;
    readonly max: 980;
};
export declare const RESUME_PREVIEW_OPEN_GAP_MS: {
    readonly min: 420;
    readonly max: 1100;
};
export declare const LIST_POLL_MS: {
    readonly min: 420;
    readonly max: 780;
};
export declare const LIST_MIN_BEFORE_READY_MS = 5000;
export declare const PROBE_LOGIN_POLL_MS: {
    readonly min: 520;
    readonly max: 980;
};
export declare const SEND_INPUT_CLICK_MS: {
    readonly min: 45;
    readonly max: 160;
};
export declare const SEND_TYPING_GAP_MS: {
    readonly min: 38;
    readonly max: 125;
};
export declare const SEND_AFTER_ENTER_MS: {
    readonly min: 260;
    readonly max: 920;
};
export declare const SEND_BEFORE_RESUME_MS: {
    readonly min: 2800;
    readonly max: 5600;
};
export declare const CHAT_HISTORY_DIALOG_WAIT_MS: {
    readonly min: 500;
    readonly max: 1400;
};
export declare const CHAT_HISTORY_TAB_SWITCH_MS: {
    readonly min: 350;
    readonly max: 900;
};
export declare const ONLINE_RESUME_IFRAME_APPEAR_MS: {
    readonly min: 600;
    readonly max: 1600;
};
export declare const ONLINE_RESUME_IFRAME_WAIT_MAX_MS = 15000;
export declare const GREET_PAYWALL_WAIT_MAX_MS = 3500;
export declare const ONLINE_RESUME_IFRAME_SETTLE_MS: {
    readonly min: 1800;
    readonly max: 4200;
};
export declare function typeTextWithRandomKeyDelay(page: Page, text: string, minGapMs: number, maxGapMs: number, signal?: AbortSignal): Promise<void>;
//# sourceMappingURL=human_delay.d.ts.map