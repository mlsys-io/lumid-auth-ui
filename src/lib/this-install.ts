// this-install — what counts as THIS install's history (2026-12-21 fresh-user pass, items 10, 11 and 3).
//
// An app deleted and installed again keeps its name, and identity's run index is keyed by app and workflow, so the
// new install's cards read the deleted one's runs: a re-take's brand-new My case said "Latest run succeeded 22h ago ·
// Score 10" (a run of the deleted copy), and "vs usual" compared it with runs of other copies and cases.
//
// identity #387 sends `installed_at` (RFC3339 UTC) on each /me/apps card: when the person's current install completed
// (the first completed install after the latest uninstall, so "Make my copy" does not move it). With it, a workflow's
// cards, latest-run lines and baselines count only runs that started at or after it; older runs stay reachable (the
// runs list folds them under "From before you installed it again") but are never this workflow's latest. Without it,
// everything is counted as before. Pure and tested (this-install.test.ts).

import type { MeWorkflowRow } from "@/api/me";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";

/** `installed_at` as epoch ms; null when absent or unreadable. A number is seconds or ms. */
export function installedMs(raw: unknown): number | null {
	if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw < 1e12 ? raw * 1000 : raw;
	if (typeof raw !== "string" || !raw.trim()) return null;
	const t = Date.parse(raw);
	return Number.isFinite(t) ? t : null;
}

/** A run id (cycle dir "20261221T104834Z", possibly with a suffix) or an RFC3339 time as epoch ms; null when it is
 *  neither (an in-flight row's id). */
export function runMs(ts: string | null | undefined): number | null {
	const s = (ts || "").trim();
	const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(s);
	if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
	if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const t = Date.parse(s); return Number.isFinite(t) ? t : null; }
	return null;
}

/** Did this run start before the install (so it belongs to an earlier one)? A run whose time can't be read, or an
 *  unknown install time, is never "before". One second of slack: a cycle id has whole seconds. */
export function beforeInstall(ts: string | null | undefined, installed: number | null | undefined): boolean {
	if (installed == null) return false;
	const t = runMs(ts);
	return t != null && t + 1000 <= installed;
}

/** A workflow's runs split into this install's and the earlier ones (each in the order given). */
export function splitByInstall<T extends { ts: string; running?: boolean; in_flight?: boolean; queued?: boolean }>(cycles: readonly T[], installed: number | null | undefined): { current: T[]; earlier: T[] } {
	if (installed == null) return { current: [...cycles], earlier: [] };
	const current: T[] = [], earlier: T[] = [];
	for (const c of cycles) (!c.running && !c.in_flight && !c.queued && beforeInstall(c.ts, installed) ? earlier : current).push(c);
	return { current, earlier };
}

/** A workflow row (/me/workflows) as this install has it: a last run from before the install is not its last run, and
 *  the run strip keeps only this install's runs. The same object when nothing changes. */
export function rowSinceInstall(row: MeWorkflowRow, installed: number | null | undefined): MeWorkflowRow {
	if (installed == null || row.running) return row;
	const lastMs = typeof row.last_run_ts === "number" && row.last_run_ts > 0 ? (row.last_run_ts < 1e12 ? row.last_run_ts * 1000 : row.last_run_ts) : null;
	const recent = row.runs_recent;
	let keepFrom = 0;
	if (recent?.length && row.run_spark && recent.length === row.run_spark.length) {
		// Oldest → newest: keep from the first run of this install on (a dot with no run id keeps its place).
		const i = recent.findIndex((r) => !beforeInstall(r.ts, installed));
		keepFrom = i < 0 ? recent.length : i;
	}
	const lastBefore = lastMs != null && lastMs + 1000 <= installed;
	if (!lastBefore && keepFrom === 0) return row;
	const out: MeWorkflowRow = { ...row };
	if (lastBefore) {
		delete out.last_run_ts; delete out.last_run_ok; delete out.last_run_version; delete out.prev_run_ok; delete out.last_run_recovered; delete out.last_result;
	}
	if (keepFrom > 0 && recent && keepFrom >= recent.length) {
		delete out.runs_recent; delete out.run_spark;
	} else if (keepFrom > 0 && recent && row.run_spark) {
		out.runs_recent = recent.slice(keepFrom);
		out.run_spark = row.run_spark.slice(keepFrom);
	} else if (lastBefore) {
		delete out.runs_recent; delete out.run_spark;
	}
	return out;
}

/** An experiment detail's curve with only this install's points (each point carries its run's time). */
export function seriesSinceInstall<S extends { points: Array<{ ts?: string }> }>(series: readonly S[] | null | undefined, installed: number | null | undefined): S[] {
	if (!series) return [];
	if (installed == null) return [...series];
	return series.map((s) => ({ ...s, points: s.points.filter((p) => !beforeInstall(p.ts, installed)) }));
}

/** The fold's words over the earlier install's runs. */
export function earlierRunsWords(n: number, L: AppWords = NORMAL_WORDS): string {
	return `${L.n(n, "run")} from before you installed it again`;
}
