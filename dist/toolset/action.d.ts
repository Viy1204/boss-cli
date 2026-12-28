import type { Page } from 'puppeteer-core';
export declare function runRequestAttachmentResume(page: Page): Promise<string>;
export type ChatPageAction = 'resume' | 'not-fit' | 'remark' | 'agree-resume' | 'request-attachment-resume' | 'history' | 'exchange-wechat';
export declare function runChatActionOnCurrentConversation(page: Page, options: {
    action: ChatPageAction;
    remark?: string;
}): Promise<string>;
//# sourceMappingURL=action.d.ts.map