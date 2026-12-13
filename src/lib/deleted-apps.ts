// deleted-apps.ts — apps deleted in this tab, so nothing lands on one again while its async uninstall runs.
//
// 2026-12-13, operator: "hit delete app, and deleted, but page doesn't change". Delete went to /studio/apps, which
// opens the last app you opened (localStorage `studio_featured_app`) — the app just deleted — so the page stayed.

export const FEATURED_KEY = "studio_featured_app";
const deleted = new Set<string>();

/** Mark `app` deleted: hidden at once, and never the app /studio/apps opens. */
export function forgetApp(app: string) {
	deleted.add(app);
	try { if (localStorage.getItem(FEATURED_KEY) === app) localStorage.removeItem(FEATURED_KEY); } catch { /* ignore */ }
}

export function wasDeleted(app: string): boolean {
	return deleted.has(app);
}

/** The app /studio/apps opens: the one asked for, else the last opened while it is still installed, else the first
 *  installed — never one deleted in this tab. `installed` empty = not known yet (the stored one stands). */
export function pickApp(asked: string | undefined, stored: string, installed: string[]): string {
	if (asked) return asked;
	const live = installed.filter((a) => !deleted.has(a));
	if (stored && !deleted.has(stored) && (installed.length === 0 || installed.includes(stored))) return stored;
	return live[0] ?? "";
}
