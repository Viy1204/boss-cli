import type { Page } from 'puppeteer-core';
export declare const TOAST_ROOT_SELECTOR = ".boss-toast, .toast-con, .bzl-toast, .el-message, .ui-toast, [role=\"alert\"]";
export declare const FLUSH_STALLED_VUE_LEAVE_HELPER = "\n  const flushStalledVueLeave = (el, forceAfterMs = false) => {\n    if (!el || !(el instanceof HTMLElement)) return false;\n    const classes = (typeof el.className === \"string\" ? el.className : \"\").split(/\\s+/);\n    if (!classes.includes(\"v-leave-active\")) return false;\n    const cb = el._leaveCb;\n    if (typeof cb !== \"function\" || cb.cancelled) return false;\n    const cs = window.getComputedStyle(el);\n    const zeroTime = (v) => !v || String(v).split(\",\").every((p) => parseFloat(p) === 0);\n    if (document.hidden || (forceAfterMs && zeroTime(cs.transitionDuration) && zeroTime(cs.animationDuration))) {\n      cb();\n      return true;\n    }\n    return false;\n  };\n";
export declare function flushStalledSearchPoolTransitions(page: Page): Promise<boolean>;
export declare const SEARCH_CANDIDATE_READER_SCRIPT = "\n  const norm = (v) => (v ?? \"\").replace(/\\s+/g, \" \").trim();\n  const unique = (items) => Array.from(new Set(items.map(norm).filter(Boolean)));\n  const readExperience = el => {\n    const fields = Array.from(el.querySelectorAll(\".date, .t-tooltip-slot\"));\n    if (norm(el.textContent) && fields.length === 0) throw new Error(\"\u7ECF\u5386\u8BED\u4E49\u69FD\u4F4D\u5DF2\u53D8\u5316\uFF1B\u65E0\u6CD5\u5B8C\u6574\u6838\u5BF9\u8D44\u6599\uFF0C\u505C\u6B62\u64CD\u4F5C\u3002\");\n    return fields.map(node => norm(node.textContent)).filter(Boolean).join(\" \");\n  };\n  const candidateId = card => {\n    const id = card.__vue__?.$props?.geek?.geekCard?.encryptGeekId;\n    if (typeof id !== \"string\" || !id.trim()) throw new Error(\"\u7F3A\u5C11\u53EF\u6838\u5BF9\u7684\u5E73\u53F0\u5019\u9009\u4EBA\u6807\u8BC6 encryptGeekId\uFF1B\u505C\u6B62\u64CD\u4F5C\u3002\");\n    return id;\n  };\n  const readCandidate = (card) => ({\n    candidateId: candidateId(card),\n    name: norm(card.querySelector(\".name-label\")?.textContent),\n    active: norm(card.querySelector(\".active-desc-text\")?.textContent),\n    labels: unique(Array.from(card.querySelectorAll(\".card-label\")).map(el => el.textContent)),\n    basicInfo: norm(card.querySelector(\".info-labels\")?.textContent),\n    summary: norm(card.querySelector(\".info-detail\")?.textContent),\n    tags: unique(Array.from(card.querySelectorAll(\".info-tags-measure .info-tags-item\")).map(el => el.textContent)),\n    expectation: norm(card.querySelector(\".expect-exp-box\")?.textContent),\n    work: Array.from(card.querySelectorAll(\".work-exp-box .work-exp-item\")).map(readExperience).filter(Boolean),\n    education: Array.from(card.querySelectorAll(\".edu-exp-box li\")).map(readExperience).filter(Boolean).join(\"\uFF1B\"),\n    reason: norm(card.querySelector(\".recommend-reason\")?.textContent),\n  });\n  const stableFingerprint = ({ active, ...stable }) => JSON.stringify(stable);\n  const rowReference = (id, index) => id + \".\" + index;\n";
export declare function validateSearchSnapshotScript(stage: string, targetIndexExpr?: string): string;
export type SearchPoolSelection = {
    snapshotId: string;
    frameBinding: string;
    index: number;
    name: string;
};
export declare function validatedSearchSelectionScript(selection: SearchPoolSelection, stage?: string): string;
export declare const ACCOUNT_DIALOG_TITLE_PATTERN: RegExp;
export declare const CARD_DIALOG_CONFIRM_PATTERN: RegExp;
export type GreetCardDialogState = {
    present: boolean;
    title: string;
    jobs: Array<{
        index: number;
        name: string;
        detail: string;
        active: boolean;
    }>;
    activeJob: string;
    confirmLabel: string;
    cancelLabel: string;
    text: string;
    confirmDisabled: boolean;
    jobDefaultChecked?: boolean;
};
export declare function isKnownGreetCardDialog(state: GreetCardDialogState): boolean;
export declare function readGreetCardDialog(page: Page): Promise<GreetCardDialogState>;
export declare function waitForGreetCardDialog(page: Page, timeoutMs: number): Promise<GreetCardDialogState>;
export type SearchPoolOverlayDiagnostic = {
    scope: 'top' | 'frame';
    classes: string;
    title: string;
    buttons: string[];
    excerpt: string;
    closable: boolean;
};
export type SearchPoolPostClickApiTrace = {
    path: string;
    status: number;
    code?: number | string;
    message?: string;
};
export type SearchPoolNoneDiagnostic = {
    preOverlayCount: number;
    postOverlayCount: number;
    ignoredOverlayCount: number;
    toasts: string[];
    buttonBefore?: string;
    buttonAfter?: string;
    pagePath?: string;
    chatMode?: string;
    onlineJobCount?: number;
    hasDefaultJob?: boolean;
    hasPropCardChat?: boolean;
    apis?: SearchPoolPostClickApiTrace[];
};
export type SearchPoolPostClickOutcome = {
    kind: 'dialog';
    dialog: GreetCardDialogState;
} | {
    kind: 'promo';
    overlay: SearchPoolOverlayDiagnostic;
} | {
    kind: 'unknown_overlay';
    overlay: SearchPoolOverlayDiagnostic;
} | {
    kind: 'none';
    diagnostic: SearchPoolNoneDiagnostic;
};
export declare function sanitizeDiagnosticText(text: string, redactions?: string[]): string;
export declare function sanitizeOverlayDiagnostic(raw: Partial<SearchPoolOverlayDiagnostic>, redactions?: string[]): SearchPoolOverlayDiagnostic;
export declare function formatOverlayDiagnostic(overlay: SearchPoolOverlayDiagnostic): string;
export declare function formatNoneDiagnostic(diag: SearchPoolNoneDiagnostic): string;
export declare function snapshotVisibleSearchPoolOverlays(page: Page): Promise<string[]>;
export declare function waitForSearchPoolPostClickOutcome(page: Page, timeoutMs: number, opts?: {
    ignoreKeys?: string[];
    redactions?: string[];
}): Promise<SearchPoolPostClickOutcome>;
export declare function closeSearchPoolOverlay(page: Page, overlay: SearchPoolOverlayDiagnostic): Promise<boolean>;
export declare function selectGreetCardDialogJob(page: Page, keyword: string): Promise<string>;
export declare function cancelGreetCardDialog(page: Page, timeoutMs?: number, expected?: GreetCardDialogState): Promise<boolean>;
export declare function confirmGreetCardDialog(page: Page, expected?: GreetCardDialogState, searchSelection?: SearchPoolSelection): Promise<boolean>;
export declare function renderGreetCardDialog(state: GreetCardDialogState): string;
//# sourceMappingURL=boss_greet_card_dialog.d.ts.map