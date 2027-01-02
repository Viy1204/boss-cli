import type { Page } from 'puppeteer-core';
import { SIDEBAR_NAV_AFTER_CLICK_MS, sleepRandom } from '../browser/index.js';

const SIDEBAR_NAV_WAIT_MS = 15_000;

export async function clickBossSidebarMenuToPath(
  page: Page,
  menuLabel: string,
  targetPath: string,
): Promise<void> {
  const path = targetPath.replace(/\/+$/, '') || '/';
  const point = (await page.evaluate(
    `(() => {
      const label = ${JSON.stringify(menuLabel)};
      const path = ${JSON.stringify(path)};
      const norm = (v) => (v ?? "").replace(/\\s+/g, "");
      const links = Array.from(document.querySelectorAll(".menu-list a"));
      const matches = links.filter((a) => {
        const href = (a.getAttribute("href") ?? "").trim();
        if (href && !href.startsWith("#")) {
          if (!URL.canParse(href, location.href)) return false;
          const url = new URL(href, location.href);
          return url.protocol !== "javascript:" && url.origin === location.origin && (url.pathname.replace(/\\/+$/, "") || "/") === path;
        }
        const text = norm(a.querySelector(".menu-item-content span")?.textContent ?? a.textContent);
        return text === label;
      });
      const [target] = matches;
      if (matches.length !== 1 || !(target instanceof HTMLElement)) return null;
      target.scrollIntoView({ block: "center", inline: "nearest" });
      const { left, top, width, height } = target.getBoundingClientRect();
      const x = left + width / 2;
      const y = top + height / 2;
      return width && height && target.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`,
  )) as { x: number; y: number } | null;
  if (!point) throw new Error('无法唯一定位可点击的侧边栏菜单：' + menuLabel);
  await page.mouse.click(point.x, point.y);
  await sleepRandom(
    SIDEBAR_NAV_AFTER_CLICK_MS.min,
    SIDEBAR_NAV_AFTER_CLICK_MS.max,
  );
  await page.waitForFunction(
    `(location.pathname.replace(/\\/+$/, "") || "/") === ${JSON.stringify(path)}`,
    { timeout: SIDEBAR_NAV_WAIT_MS, polling: 100 },
  );
}
