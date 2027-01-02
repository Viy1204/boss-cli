export const EXIT_CODES = {
  OK: 0,
  GENERAL: 1,
  AUTH_EXPIRED: 2,
  RISK_CONTROL: 3,
  PAYWALL_BLOCKED: 4,
} as const;

export type BossExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export type BossErrorCode =
  | 'CLI_ERROR'
  | 'COMMAND_ERROR'
  | 'AUTH_EXPIRED'
  | 'RISK_CONTROL'
  | 'PAYWALL_BLOCKED';

export class CliError extends Error {
  readonly code: BossErrorCode = 'CLI_ERROR';
  readonly exitCode: BossExitCode = EXIT_CODES.GENERAL;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CliError';
  }
}

export class AuthExpiredError extends Error {
  readonly code: BossErrorCode = 'AUTH_EXPIRED';
  readonly exitCode: BossExitCode = EXIT_CODES.AUTH_EXPIRED;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AuthExpiredError';
  }
}

export class RiskControlError extends Error {
  readonly code: BossErrorCode = 'RISK_CONTROL';
  readonly exitCode: BossExitCode = EXIT_CODES.RISK_CONTROL;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RiskControlError';
  }
}

export class BossPageRiskError extends RiskControlError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BossPageRiskError';
  }
}

export class PaywallBlockedError extends Error {
  readonly code: BossErrorCode = 'PAYWALL_BLOCKED';
  readonly exitCode: BossExitCode = EXIT_CODES.PAYWALL_BLOCKED;
  readonly title?: string;

  constructor(message: string, title?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PaywallBlockedError';
    if (title) {
      this.title = title;
    }
  }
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

export function isTypedBossError(error: unknown): boolean {
  return (
    error instanceof AuthExpiredError ||
    error instanceof RiskControlError ||
    error instanceof BossPageRiskError ||
    error instanceof PaywallBlockedError ||
    error instanceof CliError
  );
}

function findTypedErrorInChain(error: unknown): Error | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    if (
      current instanceof AuthExpiredError ||
      current instanceof BossPageRiskError ||
      current instanceof RiskControlError ||
      current instanceof PaywallBlockedError ||
      current instanceof CliError
    ) {
      return current;
    }
    const candidate = current as { name?: unknown; cause?: unknown };
    if (
      candidate.name === 'AuthExpiredError' ||
      candidate.name === 'BossPageRiskError' ||
      candidate.name === 'RiskControlError' ||
      candidate.name === 'PaywallBlockedError' ||
      candidate.name === 'CliError'
    ) {
      return current instanceof Error ? current : null;
    }
    current = candidate.cause;
  }
  return null;
}

export function classifyCliError(error: unknown): ClassifiedCliError {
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

  if (
    typed instanceof BossPageRiskError ||
    typed instanceof RiskControlError ||
    name === 'BossPageRiskError' ||
    name === 'RiskControlError'
  ) {
    return {
      exitCode: EXIT_CODES.RISK_CONTROL,
      code: 'RISK_CONTROL',
      name: name === 'BossPageRiskError' ? 'BossPageRiskError' : 'RiskControlError',
      message,
      isRiskError: true,
    };
  }

  if (typed instanceof PaywallBlockedError || name === 'PaywallBlockedError') {
    const title =
      typed instanceof PaywallBlockedError
        ? typed.title
        : typeof (typed as { title?: unknown } | null)?.title === 'string'
          ? ((typed as { title?: string }).title || undefined)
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

export function buildSuccessEnvelope<T>(command: string, data: T): JsonEnvelope<T> {
  return {
    ok: true,
    command,
    data,
    error: null,
    exitCode: EXIT_CODES.OK,
  };
}

export function buildErrorEnvelope(command: string, classified: ClassifiedCliError): JsonEnvelope<null> {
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
