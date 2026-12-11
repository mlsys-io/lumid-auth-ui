/** The sidebar's Your Apps rows (2026-12-11, operator: "shows only 4 max which is fine, but when >4, need a dropdown
 *  menu to select"). At most `max` rows, in their order; the rest go in a "More apps" menu. The app you are in always
 *  has a row: when it would be in the menu, it takes the last row and that row's app moves to the menu's top. */
export function splitSidebarApps<T extends { app: string }>(items: readonly T[], openApp: string | null, max = 4): { shown: T[]; more: T[] } {
	if (items.length <= max) return { shown: [...items], more: [] };
	const shown = items.slice(0, max), more = items.slice(max);
	const i = openApp ? more.findIndex((x) => x.app === openApp) : -1;
	if (i < 0) return { shown, more };
	const open = more[i], bumped = shown[max - 1];
	return { shown: [...shown.slice(0, max - 1), open], more: [bumped, ...more.slice(0, i), ...more.slice(i + 1)] };
}

/** "3 more apps" — the menu's button. */
export function moreAppsWords(n: number): string {
	return `${n} more app${n === 1 ? "" : "s"}`;
}

/** The app whose pages a Studio path shows (`/studio/apps/<app>…`), else null. */
export function openAppOf(pathname: string): string | null {
	const m = /^\/studio\/apps\/([^/?#]+)/.exec(pathname);
	if (!m) return null;
	const app = decodeURIComponent(m[1]);
	return app === "new" || app === "all" ? null : app;
}
