import type { Page } from 'puppeteer-core';
import type { CommandExecutionResult } from '../common/errors.js';
export declare function runRequestAttachmentResume(page: Page): Promise<string>;
export type ChatPageAction = 'resume' | 'not-fit' | 'remark' | 'agree-resume' | 'request-attachment-resume' | 'history' | 'exchange-wechat';
export type ChatActionData = {
    action: ChatPageAction;
    message: string;
    screenshotPath?: string;
    warning?: string;
    ocrEnabled?: boolean;
    ocrText?: string;
    remark?: string;
};
export declare function runChatActionOnCurrentConversationResult(page: Page, options: {
    action: ChatPageAction;
    remark?: string;
}): Promise<CommandExecutionResult<ChatActionData>>;
export declare function runChatActionOnCurrentConversation(page: Page, options: {
    action: ChatPageAction;
    remark?: string;
}): Promise<string>;
//# sourceMappingURL=action.d.ts.map