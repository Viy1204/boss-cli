import type { Page } from 'puppeteer-core';
import type { CommandExecutionResult } from '../common/errors.js';
export declare function runGetCommunicationHistory(page: Page): Promise<string>;
type CandidateSummary = {
    name: string;
    active: string;
    basicFacts: string[];
    recentExperience: string[];
    communicationPosition: string;
    expectation: string;
    remark: string;
};
type ChatMessageSnapshot = {
    messages: Array<{
        time: string;
        from: 'friend' | 'myself' | 'system' | 'unknown';
        text: string;
    }>;
    hasFriendResumeAttachment: boolean;
};
export type OpenChatData = {
    candidateName: string;
    summary: CandidateSummary;
    hasFriendResumeAttachment: boolean;
    messages: ChatMessageSnapshot['messages'];
};
export declare function runOpenCandidateChatByIndexResult(page: Page, params: {
    index: number;
    filter?: 'all' | 'unread';
    expectedName?: string;
    exact?: boolean;
}): Promise<CommandExecutionResult<OpenChatData>>;
export declare function runOpenCandidateChatByIndex(page: Page, params: {
    index: number;
    filter?: 'all' | 'unread';
    expectedName?: string;
    exact?: boolean;
}): Promise<string>;
export declare function runOpenCandidateChatResult(page: Page, candidateName: string, exact?: boolean): Promise<CommandExecutionResult<OpenChatData>>;
export declare function runOpenCandidateChat(page: Page, candidateName: string, exact?: boolean): Promise<string>;
export {};
//# sourceMappingURL=chat.d.ts.map