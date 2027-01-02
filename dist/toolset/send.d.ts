import type { CommandExecutionResult } from '../common/errors.js';
export type SendChatMessageOptions = {
    text?: string;
    requestResume?: boolean;
    signal?: AbortSignal;
};
export type SendChatMessageData = {
    status: 'submitted_unverified';
    deliveryConfirmed: false;
    text: string;
    requestResume: boolean;
    resumeRequestResult?: string;
    message: string;
};
export declare function runSendChatMessageResult(options: SendChatMessageOptions): Promise<CommandExecutionResult<SendChatMessageData>>;
export declare function runSendChatMessage(options: SendChatMessageOptions): Promise<string>;
//# sourceMappingURL=send.d.ts.map