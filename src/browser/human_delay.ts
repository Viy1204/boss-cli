import type { Page } from 'puppeteer-core';
import { randomIntInclusive, sleep } from './timing.js';

export function selectAllModifierKey(): 'Meta' | 'Control' {
  return process.platform === 'darwin' ? 'Meta' : 'Control';
}

export const CHAT_GOTO_SETTLE_MS = { min: 2800, max: 5200 } as const;

export const CONTEXT_DESTROY_RETRY_MS = { min: 900, max: 1800 } as const;

export const SIDEBAR_NAV_AFTER_CLICK_MS = { min: 420, max: 1100 } as const;

export const OPEN_CHAT_SCROLL_GAP_MS = { min: 240, max: 760 } as const;

export const LIST_LAZY_LOAD_WAIT_MS = { min: 700, max: 1100 } as const;

export const OPEN_CHAT_AFTER_ROW_CLICK_MS = { min: 420, max: 1200 } as const;

export const MOUSE_CLICK_PRESS_MS = { min: 55, max: 180 } as const;

export const LIST_FILTER_GAP_MS = { min: 780, max: 1400 } as const;

export const JOB_SELECT_ACTION_GAP_MS = { min: 280, max: 760 } as const;

export const JOB_SEARCH_ACTION_GAP_MS = { min: 420, max: 980 } as const;

export const RESUME_PREVIEW_OPEN_GAP_MS = { min: 420, max: 1100 } as const;

export const LIST_POLL_MS = { min: 420, max: 780 } as const;

export const LIST_MIN_BEFORE_READY_MS = 5000;

export const PROBE_LOGIN_POLL_MS = { min: 520, max: 980 } as const;

export const SEND_INPUT_CLICK_MS = { min: 45, max: 160 } as const;

export const SEND_TYPING_GAP_MS = { min: 38, max: 125 } as const;

export const SEND_AFTER_ENTER_MS = { min: 260, max: 920 } as const;

export const SEND_BEFORE_RESUME_MS = { min: 2800, max: 5600 } as const;

export const CHAT_HISTORY_DIALOG_WAIT_MS = { min: 500, max: 1400 } as const;

export const CHAT_HISTORY_TAB_SWITCH_MS = { min: 350, max: 900 } as const;

export const ONLINE_RESUME_IFRAME_APPEAR_MS = { min: 600, max: 1600 } as const;

export const ONLINE_RESUME_IFRAME_WAIT_MAX_MS = 15_000;

export const GREET_PAYWALL_WAIT_MAX_MS = 3500;

export const ONLINE_RESUME_IFRAME_SETTLE_MS = { min: 1800, max: 4200 } as const;

export async function typeTextWithRandomKeyDelay(
  page: Page,
  text: string,
  minGapMs: number,
  maxGapMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const codepoints = Array.from(text);
  for (let i = 0; i < codepoints.length; i++) {
    if (signal?.aborted) {
      throw new Error('Aborted');
    }
    const ch = codepoints[i]!;
    await page.keyboard.type(ch, { delay: 0 });
    if (i < codepoints.length - 1) {
      await sleep(randomIntInclusive(minGapMs, maxGapMs), signal);
    }
  }
}
