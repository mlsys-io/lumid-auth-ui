// app-refresh — an app changed under the open pages (it finished installing, was installed again over an older copy,
// or the person made their own copy of it): drop what was kept about it and read it again.
//
// Found by the fresh-learner pass (2026-12-20): after "Install it for me" the app page drew the OLD install for about a
// minute (7 workflows, the old name) — the graph kept per app in this tab (useAppGraph) and the short /me cache were
// shown until their next poll — and "Make my own copy" appeared only after a full reload, because the app's owner was
// asked once per page load (useAppGit) and the answer from before the install was kept.
//
// Pure, no "@/" imports: the arrival rule is tested under node (app-refresh.test.ts).

/** Fired on window with `{app, why}`; useAppGraph drops its kept graph, useAppGit asks for the owner again. */
export const APP_CHANGED_EVENT = "lumid:app-changed";
export type AppChangeWhy = "installed" | "forked";
export interface AppChanged { app: string; why: AppChangeWhy }

/** What an app's arrival can change on screen (studio:data scopes; chat/effects DataScope). */
export const APP_CHANGED_SCOPES = ["apps", "workflows", "loops", "experiments", "config", "ui", "prompts", "cycles", "runs"] as const;

/** When to read again after the change: at once, then a few times while the scheduler finishes writing the install
 *  (an install intent lands before every read reflects it). */
export const APP_REREAD_MS = [0, 3000, 10000, 30000] as const;

/** The apps that just arrived, comparing two reads of /me/apps (name → status): one seen installing that is now
 *  neither installing nor failed, and one that appeared ready between two reads. The first read (prev null) names
 *  nothing: an app already there when the page opened did not just arrive. */
export function appArrivals(prev: ReadonlyMap<string, string> | null, next: ReadonlyArray<{ name: string; status?: string }>): string[] {
	if (!prev) return [];
	const settled = (s?: string) => s !== "installing" && s !== "failed";
	return next.filter((a) => settled(a.status) && (prev.get(a.name) === "installing" || !prev.has(a.name))).map((a) => a.name);
}

/** The app statuses of one read, for the next comparison. */
export function appStatuses(apps: ReadonlyArray<{ name: string; status?: string }>): Map<string, string> {
	return new Map(apps.map((a) => [a.name, a.status ?? ""]));
}

/** Say that `app` changed: the event at once, then the data bus at each of APP_REREAD_MS. Safe to call twice (a guide
 *  install and the sidebar's own poll can both see one install): every read it causes is idempotent. */
export function announceAppChanged(app: string, why: AppChangeWhy, w: Pick<Window, "dispatchEvent" | "setTimeout"> = window): void {
	w.dispatchEvent(new CustomEvent<AppChanged>(APP_CHANGED_EVENT, { detail: { app, why } }));
	for (const ms of APP_REREAD_MS) {
		w.setTimeout(() => w.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: [...APP_CHANGED_SCOPES], tool: `app-${why}`, app } })), ms);
	}
}
