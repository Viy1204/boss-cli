export declare const UPDATE_CHECK_INTERVAL_MS: number;
export declare const UPDATE_CHECK_FAILURE_BACKOFF_MS: number;
export declare const NPM_FETCH_TIMEOUT_MS = 3000;
export declare function getPackageMeta(): {
    name: string;
    version: string;
};
export declare function compareSemver(a: string, b: string): number;
export type PackageUpdateCheckResult = {
    checked: boolean;
    current: string;
    latest: string | null;
    updateAvailable: boolean;
};
export type CachedPackageUpdateResult = PackageUpdateCheckResult & {
    shouldRefresh: boolean;
    state: PackageUpdateCheckState | null;
};
export type PackageUpdateCheckState = {
    checkedAt?: string | null;
    packageName: string;
    currentVersion: string;
    latestVersion?: string | null;
    lastFailedAt?: string | null;
    lastAttemptAt?: string | null;
};
export type CheckPackageUpdateOptions = {
    backoffMs?: number;
    currentVersion?: string;
    fetchLatestVersion?: (packageName: string) => Promise<string>;
    force?: boolean;
    intervalMs?: number;
    now?: Date;
    packageName?: string;
    statePath?: string;
    timeoutMs?: number;
};
export type PrintPackageUpdateNoticeOptions = CheckPackageUpdateOptions & {
    spawnBackgroundRefresh?: (statePath: string) => void;
};
export declare function fetchNpmLatestVersion(packageName: string, options?: {
    timeoutMs?: number;
}): Promise<string>;
export declare function getUpdateCheckStatePath(): string;
export declare function isBackgroundRefreshDisabled(): boolean;
export declare function formatPackageUpdateNotice(result: PackageUpdateCheckResult): string;
export declare function checkCachedPackageUpdate(options?: CheckPackageUpdateOptions): Promise<CachedPackageUpdateResult>;
export declare function refreshPackageUpdateCache(options?: CheckPackageUpdateOptions): Promise<PackageUpdateCheckResult>;
export declare function checkPackageUpdate(options?: CheckPackageUpdateOptions): Promise<PackageUpdateCheckResult>;
export declare function spawnBackgroundUpdateRefresh(statePath: string): void;
export declare function printPackageUpdateNoticeIfDue(options?: PrintPackageUpdateNoticeOptions): Promise<void>;
export declare function printVersionInfo(): Promise<void>;
export declare function runPackageUpdate(): Promise<string>;
//# sourceMappingURL=version.d.ts.map