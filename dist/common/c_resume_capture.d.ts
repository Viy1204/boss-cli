import type { ElementHandle, Frame, Page } from 'puppeteer-core';
export declare const C_RESUME_IFRAME_SELECTOR: "iframe[src*=\"c-resume\"], iframe[src*=\"frame/c-resume\"]";
export declare function frameHasVisibleCResumeIframe(frame: Frame): Promise<boolean>;
export declare function safeResumeScreenshotFileBase(name: string): string;
export declare function closeCResumePanel(page: Page): Promise<boolean>;
export declare function countVisibleCResumeIframes(page: Page): Promise<number>;
export declare function findVisibleCResumeIframeHandle(page: Page): Promise<ElementHandle<Element> | null>;
export declare function waitForVisibleCResumeIframeReady(page: Page, timeoutMs?: number): Promise<boolean>;
export declare function blankBytesPerPixelThreshold(): number;
export declare function classifyResumeCaptureDensity(byteLength: number, pixels: number, threshold?: number): {
    verdict: 'blank' | 'borderline' | 'ok';
    density: number;
};
export type CResumeCaptureOutcome = {
    ok: boolean;
    detail?: string;
    blankShell?: boolean;
    panelClosed?: boolean;
    visibleIframes?: number;
};
export declare function captureCResumeIframeToFile(page: Page, preOpenViewport: Awaited<ReturnType<Page['viewport']>>, absPath: string): Promise<CResumeCaptureOutcome>;
//# sourceMappingURL=c_resume_capture.d.ts.map