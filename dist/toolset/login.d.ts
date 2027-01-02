export interface LoginOptions {
    wait?: boolean;
    timeout?: number;
    force?: boolean;
}
export interface LoginResult {
    success: boolean;
    reused: boolean;
    loggedIn: boolean;
    waited: boolean;
    url: string;
    message: string;
}
export declare function runLoginDetailed(options?: LoginOptions): Promise<LoginResult>;
export declare function runLogin(options?: LoginOptions): Promise<string>;
//# sourceMappingURL=login.d.ts.map