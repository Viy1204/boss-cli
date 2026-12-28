export function isFrameNavigationError(error, frame) {
    if (frame?.detached)
        return true;
    const message = error instanceof Error ? error.message : String(error);
    return /Execution context was destroyed|Cannot find context with specified id|Attempted to use detached Frame/.test(message);
}
//# sourceMappingURL=frame_navigation.js.map