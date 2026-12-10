// marketplace-services — what an app offers and uses, on its Marketplace page
// and in its install dialog; Update available; what a publish registered
// (2026-12-10, Phase 3 of "Services: apps offer them, Lumid runs the platform
// ones"). Every sentence those surfaces show comes from here.
//
//   offers  identity GET /me/marketplace/services?slug= → offers: the catalog
//           rows this app offers (the /me/services app-row shape)
//   uses    → uses: one per `services:` alias in its published spec, with the
//           using app's setup, the service's own default setup and its inputs
//
// A service identity doesn't know is named as written, never invented.

import { setupFields, setupFromFields, type SetupField } from "./app-services";
import { appTitleOf, fieldLabel, youLine, type ServiceSummary } from "./service-line";

export interface MarketUse {
	alias: string;
	use: string;
	service_id?: string;
	title?: string;
	offered_by_app?: string;
	/** The using app's setup for it. */
	setup?: Record<string, unknown>;
	/** The service's own default setup. */
	default_setup?: Record<string, unknown>;
	/** The service's inputs: name → words. */
	inputs?: Record<string, string>;
}

export interface MarketServices {
	offers: ServiceSummary[];
	uses: MarketUse[];
}

/** "Backtest · 2 at a time · 50 a day per person". */
export function offerCardWords(o: ServiceSummary): string {
	const parts = [o.title];
	if (o.capacity != null) parts.push(`${o.capacity} at a time`);
	const l = o.limits;
	if (l && l.per_user_daily > 0) parts.push(`${l.per_user_daily} a day per person`);
	else if (l && l.per_user_running > 0) parts.push(`${l.per_user_running} per person at once`);
	return parts.join(" · ");
}

/** "Offers: Backtest · 2 at a time · 50 a day per person" (several joined by "; "), or null. */
export function offersLine(offers: ServiceSummary[] | null | undefined): string | null {
	if (!offers?.length) return null;
	return `Offers: ${offers.map(offerCardWords).join("; ")}`;
}

/** "Backtest, from Quant Research" — or the name as written when unknown. */
export function useTitle(u: MarketUse): string {
	if (!u.title) return u.use;
	return u.offered_by_app ? `${u.title}, from ${appTitleOf(u.offered_by_app)}` : u.title;
}

/** "Uses: Backtest, from Quant Research" (several joined by "; "), or null. */
export function usesLine(uses: MarketUse[] | null | undefined): string | null {
	if (!uses?.length) return null;
	return `Uses: ${uses.map(useTitle).join("; ")}`;
}

/** A used service's fields in the install dialog: what the app sets, filled
 *  in; the service's own defaults blank (shown as hints). */
export function installFields(u: MarketUse): SetupField[] {
	return setupFields(u.setup ?? {}, u.default_setup);
}

/** The hint under one field: what the input is, then the service's own
 *  default (what applies when the field is blank). */
export function installHint(u: MarketUse, name: string): string | undefined {
	const parts: string[] = [];
	const words = u.inputs?.[name];
	if (words) parts.push(words);
	const shown = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
	if (u.default_setup && name in u.default_setup) parts.push(`The service's default: ${shown(u.default_setup[name])}`);
	return parts.length ? parts.join(" · ") : undefined;
}

/** The install body's `services`: only the settings the person changed to a
 *  value of their own. A cleared app setting is not sent (the app's applies). */
export function installOverrides(
	initial: Record<string, SetupField[]>, current: Record<string, SetupField[]>,
): { services?: Record<string, { setup: Record<string, unknown> }>; problem?: string } {
	const out: Record<string, { setup: Record<string, unknown> }> = {};
	for (const [alias, fields] of Object.entries(current)) {
		const before = new Map((initial[alias] ?? []).map((f) => [f.name, f.text.trim()]));
		const changed = fields.filter((f) => f.text.trim() !== "" && f.text.trim() !== (before.get(f.name) ?? ""));
		if (!changed.length) continue;
		const { setup, problem } = setupFromFields(changed);
		if (problem) return { problem: `${alias}: ${problem}` };
		if (setup && Object.keys(setup).length) out[alias] = { setup };
	}
	return Object.keys(out).length ? { services: out } : {};
}

/** Your quota on a used service, from /me/services ("You: nothing running (up to 1 at a time) · 3 of 50 today"). */
export function useQuotaWords(u: MarketUse, rows: ServiceSummary[] | null | undefined): string | null {
	if (!u.service_id) return null;
	const r = (rows ?? []).find((x) => x.id === u.service_id);
	return r ? youLine(r.you) : null;
}

/** "Update available · v0.10.6 → v0.10.8", or null with nothing newer. */
export function updateAvailableWords(update: { from?: string; to?: string } | null | undefined): string | null {
	if (!update?.to) return null;
	const v = (x: string) => (x.startsWith("v") ? x : `v${x}`);
	return update.from ? `Update available · ${v(update.from)} → ${v(update.to)}` : `Update available · ${v(update.to)}`;
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);

/** "quant-research.backtest" → "Backtest"; "<sub>/trace-lab.prompt_stats" → "Prompt stats". */
export function offerIdTitle(id: string): string {
	const tail = id.slice(id.lastIndexOf("/") + 1);
	return fieldLabel(tail.slice(tail.lastIndexOf(".") + 1)).replace(/\b(gpu|llm|kol|lqt|ai|qa|mbb)\b/gi, (w) => w.toUpperCase());
}

/** What a publish did with the app's services and files, one line each; []
 *  when it registered nothing and left nothing out. Reads the publish
 *  intent's result (`data.offers`, `data.left_out`, `data.notes`, or the same
 *  at the top level). */
export function publishServicesWords(result: unknown): string[] {
	if (!isMap(result)) return [];
	const d = isMap(result.data) ? result.data : result;
	const lines: string[] = [];
	const offers = isMap(d.offers) ? d.offers : isMap(result.offers) ? result.offers : null;
	if (offers) {
		const reg = strs(offers.registered);
		const kept = strs(offers.kept);
		if (reg.length) lines.push(`Offers registered: ${reg.map(offerIdTitle).join(", ")}`);
		if (kept.length) lines.push(`Kept the live limits of ${kept.map(offerIdTitle).join(", ")} (changed by the owner or the operator since)`);
		lines.push(...strs(offers.notes));
	}
	const leftRaw = Array.isArray(d.left_out) ? d.left_out : Array.isArray(result.left_out) ? result.left_out : [];
	const left = leftRaw.filter(isMap).map((x) => {
		const path = typeof x.path === "string" ? x.path : "";
		const why = typeof x.why === "string" && x.why.trim() ? ` (${x.why.trim()})` : "";
		return path ? `${path}${why}` : "";
	}).filter(Boolean);
	if (left.length) lines.push(`Not published: ${left.join(", ")}`);
	lines.push(...strs(d.notes ?? result.notes));
	return [...new Set(lines)];
}
