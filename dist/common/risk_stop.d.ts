export type RiskStopRecord = {
    version: 1;
    stoppedAt: string;
    command: string;
};
export type RiskStopStatus = {
    blocked: false;
} | ({
    blocked: true;
} & RiskStopRecord) | {
    blocked: true;
    reason: string;
};
export declare const RISK_STOP_HINT: string;
export declare function getRiskStopFilePath(): string;
export declare function readRiskStop(): RiskStopStatus;
export declare function recordRiskStop(command: string): RiskStopRecord;
export declare function assertRiskStopAllowed(): void;
export declare function clearRiskStop(): boolean;
//# sourceMappingURL=risk_stop.d.ts.map