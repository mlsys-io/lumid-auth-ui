// app-services — an app's services in Manage and in the service chooser
// (2026-12-10, Phase 2 of "Services: apps offer them, Lumid runs the platform
// ones"). Two sides of one spec:
//
//   uses    top-level `services: {<alias>: {use: <app>.<service>, setup?}}` —
//           a service another app offers, under this app's own name for it,
//           with this app's setup (real inputs of the service; anything left
//           out comes from the service's own default setup in identity).
//   offers  `modules:` entries that run on a Lumid executor (`executor:
//           lqt-backtest | mlsys-simulator | mlsys-sandbox`, no image) or
//           declare a `supply:` — registered with identity on publish, each
//           with ONE line (identity /me/services).
//
// Every sentence Manage and the chooser show about them comes from here.

import { aboutDuration, appTitleOf, limitsWords, serviceStatusLine, fieldLabel, type ServiceSummary } from "./service-line";

/** A row of /me/services, optionally with the names that join its line. */
export type CatalogRow = ServiceSummary & { aliases?: string[] };

export interface ServiceUse {
	alias: string;
	use: string;
	setup: Record<string, unknown>;
}

export interface ServiceOffer {
	id: string;
	title: string;
	about?: string;
	executor?: string;
	supply?: { capacity?: number; per_user?: { running?: number; daily?: number; line?: number } };
	setup?: Record<string, unknown>;
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const SLUG = /^[a-z][a-z0-9_-]*$/;

/** The spec's `services:` as a list, in the order written. Malformed entries
 *  (no `use`, a bad alias) are left out: the spec check says why, not Manage. */
export function servicesUsed(spec: Record<string, unknown> | null | undefined): ServiceUse[] {
	const raw = spec?.services;
	if (!isMap(raw)) return [];
	const out: ServiceUse[] = [];
	for (const [alias, v] of Object.entries(raw)) {
		if (!SLUG.test(alias)) continue;
		const use = typeof v === "string" ? v : isMap(v) && typeof v.use === "string" ? v.use : "";
		if (!use.trim()) continue;
		out.push({ alias, use: use.trim(), setup: isMap(v) && isMap(v.setup) ? v.setup : {} });
	}
	return out;
}

/** The spec's offers: modules that run on a Lumid executor or declare a supply. */
export function servicesOffered(spec: Record<string, unknown> | null | undefined): ServiceOffer[] {
	const mods = spec?.modules;
	if (!Array.isArray(mods)) return [];
	const out: ServiceOffer[] = [];
	for (const m of mods) {
		if (!isMap(m) || typeof m.id !== "string" || !SLUG.test(m.id)) continue;
		const executor = typeof m.executor === "string" && m.executor.trim() ? m.executor.trim() : undefined;
		const supply = isMap(m.supply) ? (m.supply as ServiceOffer["supply"]) : undefined;
		if (!executor && !supply) continue;
		out.push({
			id: m.id, title: typeof m.title === "string" && m.title.trim() ? m.title.trim() : fieldLabel(m.id),
			...(typeof m.about === "string" && m.about.trim() ? { about: m.about.trim() } : {}),
			...(executor ? { executor } : {}), ...(supply ? { supply } : {}),
			...(isMap(m.setup) ? { setup: m.setup } : {}),
		});
	}
	return out;
}

/** The catalog row a service name belongs to: its id, "<owner>/<id>", or one
 *  of its aliases (bare or "<owner>/<alias>"). null when the catalog doesn't
 *  list it (an unregistered offer, or identity unreachable). */
export function catalogRowFor(name: string, rows: CatalogRow[] | null | undefined): CatalogRow | null {
	if (!name) return null;
	const bare = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
	for (const r of rows ?? []) {
		if (r.tier !== "app") continue;
		if (r.id === name || r.id === bare || name.endsWith(`/${r.id}`)) return r;
		if ((r.aliases ?? []).some((a) => a === name || a === bare)) return r;
	}
	return null;
}

/** This app's catalog row for one of its offers. */
export function offerRow(app: string, offer: ServiceOffer, rows: CatalogRow[] | null | undefined): CatalogRow | null {
	const r = catalogRowFor(`${app}.${offer.id}`, rows);
	return r && (!r.owner_app || r.owner_app === app) ? r : null;
}

/** "backtest — Backtest, from Quant Research" (or the name as written when the
 *  catalog doesn't know it: "backtest — quant-research.backtest"). */
export function useWords(u: ServiceUse, row: CatalogRow | null): string {
	if (!row) return `${u.alias} — ${u.use}`;
	const from = row.owner_app ? `, from ${appTitleOf(row.owner_app)}` : "";
	return `${u.alias} — ${row.title}${from}`;
}

/** The setup this app sets, in words: "Fill model conservative · Symbol BTCUSD",
 *  or that it takes the service's own. Nested objects say their inner names. */
export function setupWords(setup: Record<string, unknown>): string {
	const parts: string[] = [];
	const walk = (o: Record<string, unknown>) => {
		for (const [k, v] of Object.entries(o)) {
			if (isMap(v)) walk(v);
			else parts.push(`${fieldLabel(k)} ${typeof v === "string" ? v : JSON.stringify(v)}`);
		}
	};
	walk(setup);
	return parts.length ? parts.join(" · ") : "Uses the service's own setup";
}

const EXECUTORS: Record<string, string> = {
	"lqt-backtest": "Runs on LQT's backtest workers, replaying recorded market history",
	"mlsys-simulator": "Runs the MLSys simulator on Fleet CPUs",
	"mlsys-sandbox": "Serves the design for real on a Fleet GPU",
};

/** What runs an offer, in words; an unknown executor is named as written. */
export function executorWords(executor: string | undefined): string | null {
	if (!executor) return null;
	return EXECUTORS[executor] ?? `Runs on ${executor}`;
}

/** The supply an offer declares, before identity has it: "2 at a time · 1 per person · 20 a day". */
export function supplyWords(s: ServiceOffer["supply"]): string | null {
	if (!s) return null;
	const parts: string[] = [];
	if (s.capacity != null) parts.push(`${s.capacity} at a time`);
	const p = s.per_user ?? {};
	if (p.running != null) parts.push(`${p.running} per person`);
	if (p.daily) parts.push(`${p.daily} a day`);
	if (p.line) parts.push(`up to ${p.line} waiting`);
	return parts.length ? parts.join(" · ") : null;
}

/** An offer's line under its name. Registered: how busy it is and its limits
 *  (live, as the owner or operator set them). Not yet: what it declares, and
 *  that it registers when the app is published. */
export function offerStatusWords(offer: ServiceOffer, row: CatalogRow | null): { status: string; limits: string | null } {
	if (row) return { status: serviceStatusLine(row), limits: limitsWords(row.limits) };
	const declared = supplyWords(offer.supply);
	return { status: "Not offered yet — it is registered when you publish this app", limits: declared ? `Declared: ${declared}` : null };
}

/** A chooser card's busy line: "2 of 2 busy · 3 waiting" or null (no line known). */
export function chooserBusyWords(name: string, rows: CatalogRow[] | null | undefined): string | null {
	const r = catalogRowFor(name, rows);
	if (!r) return null;
	const line = serviceStatusLine(r);
	const typical = aboutDuration(r.typical_s);
	return typical && !r.paused ? `${line} · a run takes ${typical}` : line;
}

/** The chooser's groups: this app's own first, then one group per app that
 *  offers services ("From Quant Research"), in name order. */
export function groupByOffer<T extends { by: string }>(services: T[], appName: string, near: Iterable<string> = []): Array<{ key: string; title: string; list: T[] }> {
	const nearSet = new Set(near);
	const own = services.filter((s) => s.by === "this app");
	const byApp = new Map<string, T[]>();
	for (const s of services) {
		if (s.by === "this app") continue;
		byApp.set(s.by, [...(byApp.get(s.by) ?? []), s]);
	}
	const groups = [{ key: "own", title: `In ${appName}`, list: own }];
	// Apps this workflow already uses come first, as in "Add a step" (round 15: MLSys Research sat after MBB Consultant).
	for (const by of [...byApp.keys()].sort((a, b) => Number(nearSet.has(b)) - Number(nearSet.has(a)) || a.localeCompare(b))) {
		groups.push({ key: `from:${by}`, title: `From ${by}`, list: byApp.get(by)! });
	}
	return groups;
}

/** The services whose title, about, app or name has the words typed ("Add a step" searches the same four). */
export function searchServices<T extends { title: string; about?: string; by: string; name: string }>(services: T[], q: string): T[] {
	const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return services;
	return services.filter((s) => { const hay = `${s.title} ${s.about ?? ""} ${s.by} ${s.name}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}

/** One editable setting of a setup: a top-level name and its value as text
 *  (objects and lists as JSON). */
export interface SetupField { name: string; label: string; text: string; json: boolean }

export function setupFields(setup: Record<string, unknown>, defaults?: Record<string, unknown>): SetupField[] {
	const names = [...Object.keys(setup), ...Object.keys(defaults ?? {}).filter((k) => !(k in setup))];
	return names.map((name) => {
		const v = name in setup ? setup[name] : undefined;
		const json = isMap(v ?? defaults?.[name]) || Array.isArray(v ?? defaults?.[name]);
		return { name, label: fieldLabel(name), json, text: v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v, null, json ? 1 : 0) };
	});
}

/** The fields back to a setup. Empty = left out (the service's default
 *  applies); numbers and booleans stay typed; a JSON field must parse.
 *  Returns the first problem in words, or the setup. */
export function setupFromFields(fields: SetupField[]): { setup?: Record<string, unknown>; problem?: string } {
	const out: Record<string, unknown> = {};
	for (const f of fields) {
		const t = f.text.trim();
		if (!t) continue;
		if (f.json || /^[{[]/.test(t)) {
			try { out[f.name] = JSON.parse(t); } catch { return { problem: `${f.label}: that isn't valid JSON` }; }
			continue;
		}
		if (/^-?\d+(\.\d+)?$/.test(t)) out[f.name] = Number(t);
		else if (t === "true" || t === "false") out[f.name] = t === "true";
		else out[f.name] = t;
	}
	return { setup: out };
}
