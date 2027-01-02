export declare function withBossCommand<T>(name: string, callback: () => Promise<T>): Promise<T>;
export declare function withBossSessionLock<T>(callback: (userDataDir: string) => Promise<T>): Promise<T>;
//# sourceMappingURL=boss_session_lock.d.ts.map