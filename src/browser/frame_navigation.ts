import type { Frame } from 'puppeteer-core';

export function isFrameNavigationError(error: unknown, frame?: Frame): boolean {
  if (frame?.detached) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /Execution context was destroyed|Cannot find context with specified id|Attempted to use detached Frame/.test(
    message,
  );
}
