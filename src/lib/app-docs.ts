// App guides live in their app (2026-11-28, operator: "app related docs move to
// app"). A guide that belongs to one app is a page of that app now — Quant
// Research's Guide tab, MBB Consultant's Guide — not a card in /studio/docs.
//
// The old links keep working: /studio/docs/<slug> opens the app's page for
// anyone who has the app, and for anyone who has not (a visitor reading the
// onboarding before installing) it renders the SAME file, read from the app's
// published bundle. There is one copy of each guide: the app's.

/** The operator's account, which publishes the first-party apps. */
const FIRST_PARTY = "a3f48236-ffe9-4fb9-9548-6e044d5cd9c7";

export interface AppDoc {
	app: string;        // the app's name (its install name)
	appTitle: string;   // how the app is called on screen
	owner: string;      // the publisher, for reading the published bundle
	surface: string;    // the app page id that shows this guide
	file: string;       // the file in the app's bundle
}

export const APP_DOCS: Record<string, AppDoc> = {
	"quant-quickstart": { app: "quant-research", appTitle: "Quant Research", owner: FIRST_PARTY, surface: "guide_quickstart", file: "ui/guide/quickstart.md" },
	"first-run": { app: "quant-research", appTitle: "Quant Research", owner: FIRST_PARTY, surface: "guide_onboarding", file: "ui/guide/onboarding.md" },
	"lqt-strategies": { app: "quant-research", appTitle: "Quant Research", owner: FIRST_PARTY, surface: "guide_strategies", file: "ui/guide/strategies.md" },
	"lqt-backtest-data": { app: "quant-research", appTitle: "Quant Research", owner: FIRST_PARTY, surface: "guide_backtest_data", file: "ui/guide/backtest-data.md" },
	"lqt-signals": { app: "quant-research", appTitle: "Quant Research", owner: FIRST_PARTY, surface: "guide_signals", file: "ui/guide/signals.md" },
	"mbb-consultant": { app: "mbb-consultant", appTitle: "MBB Consultant", owner: FIRST_PARTY, surface: "guide", file: "ui/guide.md" },
};

/** Docs that belong to an app but are served from here, not from its bundle (no copy in the app yet). Listed with
 *  the app's guides so the docs index and the app agree on where they are. */
const SERVED_HERE: Record<string, { app: string; appTitle: string }> = {
	"trading-api": { app: "quant-research", appTitle: "Quant Research" },
};

/** Each app with guides, its guide slugs in reading order (the app's own first, then any served from here).
 *  Used by the docs index's "App guides" section (2026-11-29, operator: "app related docs — where are they now?"). */
export function appGuideGroups(): { app: string; appTitle: string; slugs: string[] }[] {
	const out: { app: string; appTitle: string; slugs: string[] }[] = [];
	const add = (slug: string, app: string, appTitle: string) => {
		let g = out.find((x) => x.app === app);
		if (!g) out.push((g = { app, appTitle, slugs: [] }));
		g.slugs.push(slug);
	};
	for (const [slug, d] of Object.entries(APP_DOCS)) add(slug, d.app, d.appTitle);
	for (const [slug, d] of Object.entries(SERVED_HERE)) add(slug, d.app, d.appTitle);
	return out;
}

/** The guide an app's tab row should link to when its INSTALLED nav has no guide page: an install from before the
 *  guides moved keeps its old nav until "Get updates" (MBB Consultant on the admin account, 2026-11-29: no Guide tab
 *  though the app has one). null when the nav already has a guide page or the app has none. The link goes to
 *  /studio/docs/<slug>, which renders the app's published copy (or opens the app's page once it has it). */
export function guideFallbackSlug(app: string, nav: ReadonlyArray<{ surface: string }> | undefined): string | null {
	const docs = Object.entries(APP_DOCS).filter(([, d]) => d.app === app);
	if (docs.length === 0) return null;
	const surfaces = new Set((nav ?? []).map((n) => n.surface));
	if (docs.some(([, d]) => surfaces.has(d.surface)) || [...surfaces].some((s) => /^guide/.test(s))) return null;
	return docs[0][0];
}

/** Where the guide opens inside its app. */
export function appDocHref(d: AppDoc): string {
	return `/studio/apps/${encodeURIComponent(d.app)}?surface=${encodeURIComponent(d.surface)}`;
}

/** The guide's markdown, read from the app's published bundle (anonymous: the
 *  same-origin /api/v1/repos proxy serves public repos to anyone). */
export async function fetchAppDoc(d: AppDoc, init?: RequestInit): Promise<string> {
	const url = `/api/v1/repos/${encodeURIComponent(d.owner)}/${encodeURIComponent(d.app)}/blob/main/${d.file
		.split("/").map(encodeURIComponent).join("/")}`;
	const r = await fetch(url, { cache: "no-store", ...init });
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	const body = (await r.json()) as { content?: unknown };
	if (typeof body.content !== "string") throw new Error("the app's guide came back empty");
	return body.content;
}
