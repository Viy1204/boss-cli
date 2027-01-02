export declare const EXIT_CODES: {
    readonly OK: 0;
    readonly GENERAL: 1;
    readonly AUTH_EXPIRED: 2;
    readonly RISK_CONTROL: 3;
    readonly PAYWALL_BLOCKED: 4;
};
export type BossExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
export type BossErrorCode = 'CLI_ERROR' | 'COMMAND_ERROR' | 'AUTH_EXPIRED' | 'RISK_CONTROL' | 'PAYWALL_BLOCKED';
export declare class CliError extends Error {
    readonly code: BossErrorCode;
    readonly exitCode: BossExitCode;
    constructor(message: string, options?: ErrorOptions);
}
export declare class AuthExpiredError extends Error {
    readonly code: BossErrorCode;
    readonly exitCode: BossExitCode;
    constructor(message: string, options?: ErrorOptions);
}
export declare class RiskControlError extends Error {
    readonly code: BossErrorCode;
    readonly exitCode: BossExitCode;
    constructor(message: string, options?: ErrorOptions);
}
export declare class BossPageRiskError extends RiskControlError {
    constructor(message: string, options?: ErrorOptions);
}
export declare class PaywallBlockedError extends Error {
    readonly code: BossErrorCode;
    readonly exitCode: BossExitCode;
    readonly title?: string;
    constructor(message: string, title?: string, options?: ErrorOptions);
}
export type ClassifiedCliError = {
    exitCode: BossExitCode;
    code: BossErrorCode;
    name: string;
    message: string;
    title?: string;
    isRiskError: boolean;
};
export type JsonErrorPayload = {
    code: BossErrorCode;
    name: string;
    message: string;
    title?: string;
};
export type JsonEnvelope<T = unknown> = {
    ok: boolean;
    command: string;
    data: T | null;
    error: JsonErrorPayload | null;
    exitCode: BossExitCode;
};
export type CommandExecutionResult<T = unknown> = {
    text: string;
    data: T;
};
export declare function isTypedBossError(error: unknown): boolean;
export declare function classifyCliError(error: unknown): ClassifiedCliError;
export declare function buildSuccessEnvelope<T>(command: string, data: T): JsonEnvelope<T>;
export declare function buildErrorEnvelope(command: string, classified: ClassifiedCliError): JsonEnvelope<null>;
//# sourceMappingURL=errors.d.ts.map