export const EXIT_CODES = {
    OK: 0,
    GENERAL: 1,
    AUTH_EXPIRED: 2,
    RISK_CONTROL: 3,
    PAYWALL_BLOCKED: 4,
};
export class CliError extends Error {
    code = 'CLI_ERROR';
    exitCode = EXIT_CODES.GENERAL;
    constructor(message, options) {
        super(message, options);
        this.name = 'CliError';
    }
}
export class AuthExpiredError extends Error {
    code = 'AUTH_EXPIRED';
    exitCode = EXIT_CODES.AUTH_EXPIRED;
    constructor(message, options) {
        super(message, options);
        this.name = 'AuthExpiredError';
    }
}
export class RiskControlError extends Error {
    code = 'RISK_CONTROL';
    exitCode = EXIT_CODES.RISK_CONTROL;
    constructor(message, options) {
        super(message, options);
        this.name = 'RiskControlError';
    }
}
export class BossPageRiskError extends RiskControlError {
    constructor(message, options) {
        super(message, options);
        this.name = 'BossPageRiskError';
    }
}
export class PaywallBlockedError extends Error {
    code = 'PAYWALL_BLOCKED';
    exitCode = EXIT_CODES.PAYWALL_BLOCKED;
    title;
    constructor(message, title, options) {
        super(message, options);
        this.name = 'PaywallBlockedError';
        if (title) {
            this.title = title;
        }
    }
}
export function isTypedBossError(error) {
    return (error instanceof AuthExpiredError ||
        error instanceof RiskControlError ||
        error instanceof BossPageRiskError ||
        error instanceof PaywallBlockedError ||
        error instanceof CliError);
}
function findTypedErrorInChain(error) {
    const seen = new Set();
    let current = error;
    while (current && typeof current === 'object' && !seen.has(current)) {
        seen.add(current);
        if (current instanceof AuthExpiredError ||
            current instanceof BossPageRiskError ||
            current instanceof RiskControlError ||
            current instanceof PaywallBlockedError ||
            current instanceof CliError) {
            return current;
        }
        const candidate = current;
        if (candidate.name === 'AuthExpiredError' ||
            candidate.name === 'BossPageRiskError' ||
            candidate.name === 'RiskControlError' ||
            candidate.name === 'PaywallBlockedError' ||
            candidate.name === 'CliError') {
            return current instanceof Error ? current : null;
        }
        current = candidate.cause;
    }
    return null;
}
export function classifyCliError(error) {
    const topMessage = error instanceof Error ? error.message : String(error);
    const typed = findTypedErrorInChain(error) ?? (error instanceof Error ? error : null);
    const name = typed?.name ?? (error instanceof Error ? error.name : 'Error');
    const message = topMessage || typed?.message || String(error);
    if (typed instanceof AuthExpiredError || name === 'AuthExpiredError') {
        return {
            exitCode: EXIT_CODES.AUTH_EXPIRED,
            code: 'AUTH_EXPIRED',
            name: 'AuthExpiredError',
            message,
            isRiskError: false,
        };
    }
    if (typed instanceof BossPageRiskError ||
        typed instanceof RiskControlError ||
        name === 'BossPageRiskError' ||
        name === 'RiskControlError') {
        return {
            exitCode: EXIT_CODES.RISK_CONTROL,
            code: 'RISK_CONTROL',
            name: name === 'BossPageRiskError' ? 'BossPageRiskError' : 'RiskControlError',
            message,
            isRiskError: true,
        };
    }
    if (typed instanceof PaywallBlockedError || name === 'PaywallBlockedError') {
        const title = typed instanceof PaywallBlockedError
            ? typed.title
            : typeof typed?.title === 'string'
                ? (typed.title || undefined)
                : undefined;
        return {
            exitCode: EXIT_CODES.PAYWALL_BLOCKED,
            code: 'PAYWALL_BLOCKED',
            name: 'PaywallBlockedError',
            message,
            ...(title ? { title } : {}),
            isRiskError: false,
        };
    }
    if (typed instanceof CliError || name === 'CliError') {
        return {
            exitCode: EXIT_CODES.GENERAL,
            code: 'CLI_ERROR',
            name: 'CliError',
            message,
            isRiskError: false,
        };
    }
    return {
        exitCode: EXIT_CODES.GENERAL,
        code: 'COMMAND_ERROR',
        name,
        message,
        isRiskError: false,
    };
}
export function buildSuccessEnvelope(command, data) {
    return {
        ok: true,
        command,
        data,
        error: null,
        exitCode: EXIT_CODES.OK,
    };
}
export function buildErrorEnvelope(command, classified) {
    return {
        ok: false,
        command,
        data: null,
        error: {
            code: classified.code,
            name: classified.name,
            message: classified.message,
            ...(classified.title ? { title: classified.title } : {}),
        },
        exitCode: classified.exitCode,
    };
}
//# sourceMappingURL=errors.js.map