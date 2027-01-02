import { type RiskStopRecord } from '../common/risk_stop.js';
export type ExecutedCommand = {
    command: string;
    json: boolean;
    text: string;
    data: unknown;
};
export type RiskCommandData = {
    action: 'status';
    blocked: boolean;
    record: RiskStopRecord | null;
    reason?: string;
    path: string;
} | {
    action: 'clear';
    cleared: boolean;
    previouslyBlocked: boolean;
    blocked: false;
    path: string;
};
export declare function isReadlineAbortError(e: unknown): boolean;
export declare function extractJsonFlag(cmd: string, tail: string[]): {
    json: boolean;
    args: string[];
};
export declare function executeCommandWithResult(rawArgv: string[]): Promise<ExecutedCommand>;
export declare function executeCommand(argv: string[]): Promise<string>;
export declare function runOneCommand(argv: string[], executor?: (args: string[]) => Promise<ExecutedCommand>): Promise<void>;
export declare function runCli(argv: string[]): Promise<void>;
//# sourceMappingURL=cliRouter.d.ts.map