import { type Browser, type CDPSession, type Page } from 'puppeteer-core';
export declare const REMOTE_DEBUGGING_PORT: number;
export declare function clearSpawnedChromeProcessRef(): void;
export declare function resolveHeadlessFromEnv(): boolean;
export declare function probeRemoteHeadless(port?: number, timeoutMs?: number): Promise<boolean | null>;
export declare function profileKey(dir: string): string;
export declare function probeManagedHeadless(userDataDir: string): Promise<boolean | null>;
export declare function unresolvedBrowserState(): string | undefined;
export declare function endBrowserConnection(browser: Browser, close: boolean): Promise<void>;
export declare function closeRemoteBrowser(userDataDir: string): Promise<boolean>;
export declare function toWindowsCommandLine(exe: string, args: readonly string[]): string;
export declare function shouldBreakawayFromJob(): boolean;
export declare function spawnViaWmi(commandLine: string, powershellExe?: string): Promise<number>;
export declare function warnBreakawayUnavailable(cause: unknown): void;
export declare const LAUNCH_ARGS_LESS_AUTOMATION: readonly ["--disable-infobars"];
export declare const LAUNCH_ARGS_ALLOW_ALL_CORS: readonly ["--disable-web-security", "--allow-running-insecure-content"];
export type ConnectBrowserOptions = {
    executablePath?: string;
    userDataDir?: string;
    profileDirectory?: string;
    headless?: boolean;
    allowAllCors?: boolean;
};
export declare function defaultViewportFromEnv(): {
    width: number;
    height: number;
};
export declare function resolveUserDataDir(override?: string): string;
export declare function connectBrowser(options?: ConnectBrowserOptions): Promise<Browser>;
export declare function resolveNoForegroundFromEnv(): boolean;
export type BringToFrontOutcome = 'raised' | 'skipped-env' | 'skipped-minimized';
export declare function decideBringToFront(windowState: string | undefined, noForeground: boolean): BringToFrontOutcome;
export declare function bringToFrontUnlessMinimized(page: Page): Promise<BringToFrontOutcome>;
export declare function withWindowVisible<T>(page: Page, fn: () => Promise<T>): Promise<T>;
export declare function createPageCDPSession(page: Page): Promise<CDPSession>;
//# sourceMappingURL=cdp_browser.d.ts.map