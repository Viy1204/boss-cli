import { type CommandExecutionResult } from '../common/errors.js';
export type PreviewOptions = {
    snapshotRef?: string;
    candidateTarget: string;
    candidateIndex?: number;
};
export type PreviewData = {
    source: 'recommend' | 'search' | 'deep-search';
    job: string;
    candidate: {
        name: string;
        index?: number;
    };
    snapshotRef?: string;
    screenshotPath: string;
    warning?: string;
    ocrEnabled: boolean;
    ocrText?: string;
};
export declare function runPreviewResult(options: PreviewOptions): Promise<CommandExecutionResult<PreviewData>>;
export declare function runPreview(options: PreviewOptions): Promise<string>;
//# sourceMappingURL=preview.d.ts.map