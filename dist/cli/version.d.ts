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
type CheckPackageUpdateOptions = {
    currentVersion?: string;
    failureBackoffMs?: number;
    fetchLatestVersion?: (packageName: string) => Promise<string>;
    force?: boolean;
    intervalMs?: number;
    now?: Date;
    packageName?: string;
    statePath?: string;
    timeoutMs?: number;
};
export declare function fetchNpmLatestVersion(packageName: string, timeoutMs?: number): Promise<string>;
export declare function formatPackageUpdateNotice(result: PackageUpdateCheckResult): string;
export declare function checkPackageUpdate(options?: CheckPackageUpdateOptions): Promise<PackageUpdateCheckResult>;
export declare function printPackageUpdateNoticeIfDue(): Promise<void>;
export declare function printVersionInfo(options?: Pick<CheckPackageUpdateOptions, 'fetchLatestVersion' | 'now' | 'statePath' | 'timeoutMs'>): Promise<void>;
export declare function runPackageUpdate(): Promise<string>;
export {};
//# sourceMappingURL=version.d.ts.map