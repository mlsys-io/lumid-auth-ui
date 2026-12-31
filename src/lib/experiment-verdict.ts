// experiment-verdict — what an experiment's own read says, in words (2026-12-20, onboarding fresh-user pass #5:
// "None of its versions has run yet" sat above six runs and "best so far 85.4 Strict structure").
//
// Two reads disagree about an experiment. The app's LIST (`/me/apps/:app/experiments`) carries the state evaluate()
// last wrote, so a workflow whose results never reached the ledger lists `n_results: 0` and no versions. The DETAIL
// (`/me/apps/:app/experiments/:id`) carries the same state plus the curve, which identity rebuilds from the run
// store when the ledger is unreadable (`series_source: "run_store"`). The panel reads both; it now says what the
// richer one says (`servedExperiment`) and the comparison evaluate() made (`experimentVerdict`): the leader, the
// difference to its rival, the 95% range of that difference, and whether the range clears zero.
//
// Pure and tested (`experiment-verdict.test.ts`); words follow the glossary ("can't tell apart yet", "winning").

import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import type { MeExperiment, MeExperimentPair, MeExperimentVariantAgg } from "@/api/me";
import type { Tone } from "@/lib/research-map";

/** What the detail read carries that the list may not. */
export interface ExperimentDetailRead {
	state?: Record<string, unknown> | null;
	series?: Array<{ variant_id: string; points: Array<{ v: number; n?: number }>; arm_inferred?: boolean }> | null;
	results?: Array<{ variant_id?: string }> | null;
	/** `series_kind: "running_mean"`: each point is the version's mean so far, carrying its count. */
	runningMean?: boolean;
}

/** State keys the detail's `state` may carry over the list's row. `baseline` is left out on purpose: the list
 *  carries the declaration (an object with `arm`), the state only its id. */
const STATE_KEYS = [
	"n_results", "variants", "best_variant", "not_separable_from", "criteria_met", "criteria_reason", "verdict",
	"comparable", "delta", "delta_pp", "baseline_value", "pairwise", "arms_never_run", "gate_progress",
	"best_failed_gate", "best_stopped_at", "n_rows_total",
] as const;

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** The versions the detail saw run: a ledger row at any step, or a point on the curve of its own (a curve the
 *  server only guessed a version for is not one). The panel offered "Run the 3 untried versions" over six runs. */
export function triedFromDetail(d: ExperimentDetailRead | null | undefined): string[] {
	const out = new Set<string>();
	for (const r of d?.results || []) if (r?.variant_id) out.add(String(r.variant_id));
	for (const s of d?.series || []) if (!s.arm_inferred && s.points?.length && s.variant_id) out.add(s.variant_id);
	return [...out];
}

/** Each version's count and mean from the curve, when nothing else counts them. Raw points: one per result; a running
 *  mean: the last point is the mean so far, its `n` the count (else the number of points). */
export function variantsFromSeries(series: ExperimentDetailRead["series"], runningMean = false, only?: ReadonlySet<string>): Record<string, MeExperimentVariantAgg> {
	const out: Record<string, MeExperimentVariantAgg> = {};
	for (const s of series || []) {
		if (s.arm_inferred || !s.variant_id || (only && only.size && !only.has(s.variant_id))) continue;
		const vals = (s.points || []).map((p) => p.v).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
		if (!vals.length) continue;
		const last = s.points[s.points.length - 1];
		if (runningMean) {
			out[s.variant_id] = { n: num(last?.n) ?? vals.length, mean: vals[vals.length - 1], last: vals[vals.length - 1] };
			continue;
		}
		const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
		const sd = vals.length > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1)) : null;
		out[s.variant_id] = { n: vals.length, mean, stdev: sd, last: vals[vals.length - 1] };
	}
	return out;
}

/**
 * The experiment as the richer of its two reads says it. The detail's `state` wins over the list's row when it counts
 * at least as many results; when neither counts any but the curve has points, each version is counted from the curve
 * (no winner is named then: that is evaluate()'s call, and it hasn't made one). The object is new only when something
 * changed, so `versionsOf`'s per-object cache keeps working.
 */
export function servedExperiment(e: MeExperiment, d: ExperimentDetailRead | null | undefined): MeExperiment {
	if (!d) return e;
	const st = d.state && typeof d.state === "object" ? d.state : null;
	const stN = num(st?.n_results);
	if (st && stN != null && stN > 0 && stN >= (e.n_results || 0)) {
		const over: Record<string, unknown> = {};
		for (const k of STATE_KEYS) if (st[k] !== undefined) over[k] = st[k];
		return { ...e, ...over } as MeExperiment;
	}
	if ((e.n_results || 0) > 0 || Object.keys(e.variants || {}).length) return e;
	const declared = new Set((e.arms || []).map((a) => a.id));
	const vs = variantsFromSeries(d.series, !!d.runningMean, declared);
	const n = Object.values(vs).reduce((a, v) => a + v.n, 0);
	if (!n) return e;
	return { ...e, n_results: n, variants: vs, starved: false, starved_reason: undefined, unrecorded: false, n_zero_reason: undefined, counted_from_runs: true };
}

/** A run of the experiment's workflow as its runs list holds it (the fields `servedFromRuns` reads). */
export interface ExperimentRunRow { ts: string; ok?: boolean; running?: boolean; in_flight?: boolean; branch_label?: string; key_metric?: { name?: string; value?: number } | number }

/**
 * The experiment as its own runs list says it, when neither read counts anything: each version's finished runs with a
 * number on the experiment's metric are counted (marked `counted_from_runs`, so no winner is claimed). The panel said
 * "None of its versions has run yet", every version "no results yet", over "Its runs · 6" (2026-12-21 pass, item 3):
 * the list's read had come back before the detail's. Unchanged (the same object) when a read counts results, or when
 * no run carries a number.
 */
export function servedFromRuns(e: MeExperiment, runs: readonly ExperimentRunRow[] | null | undefined): MeExperiment {
	if (!runs?.length || (e.n_results || 0) > 0 || Object.keys(e.variants || {}).length) return e;
	const metric = e.metric?.name || e.metric_name || "";
	const declared = new Set((e.arms || []).map((a) => String(a.id)));
	const vals = new Map<string, number[]>();
	for (const r of runs) {
		if (r.running || r.in_flight || r.ok !== true || !r.branch_label) continue;
		if (declared.size && !declared.has(r.branch_label)) continue;
		const km = r.key_metric;
		const v = typeof km === "number" ? km : km && typeof km.value === "number" && (!metric || !km.name || km.name === metric || km.name === "objective") ? km.value : null;
		if (v == null || !Number.isFinite(v)) continue;
		vals.set(r.branch_label, [...(vals.get(r.branch_label) ?? []), v]);
	}
	if (!vals.size) return e;
	const variants: Record<string, MeExperimentVariantAgg> = {};
	let n = 0;
	for (const [id, xs] of vals) {
		const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
		const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1)) : null;
		variants[id] = { n: xs.length, mean, stdev: sd, last: xs[0] };
		n += xs.length;
	}
	return { ...e, n_results: n, variants, starved: false, starved_reason: undefined, unrecorded: false, n_zero_reason: undefined, counted_from_runs: true };
}

/** Does the list's row need the detail read to be said right? Only a row that counts nothing: that is where the two
 *  reads disagree (onboarding, 2026-12-20: the list counted 0 for evolve_case while its curve held 3 + 3 runs, so the
 *  panel said "Strict structure is ahead", the map node "None of its versions has run yet" and the Library "pending").
 *  A shared experiment is the operator's and is said as served. */
export function needsDetailRead(e: Pick<MeExperiment, "n_results" | "variants" | "shared" | "arms">): boolean {
	if (e.shared) return false;
	if ((e.n_results || 0) > 0 || Object.keys(e.variants || {}).length) return false;
	return (e.arms?.length ?? 0) > 0;
}

/** The Library's one-word state of an experiment with no verdict: its results, else "no results yet" (it said
 *  "pending", which says nothing about what it waits for). */
export function experimentListLabel(e: Pick<MeExperiment, "n_results">): string {
	const n = e.n_results || 0;
	return n > 0 ? `${n} result${n === 1 ? "" : "s"}` : "no results yet";
}

/** The verdict in words: a heading and one or two sentences under it. */
export interface VerdictWords {
	tone: Tone;
	head: string;
	detail: string;
	/** The leader and the version it was compared with (ids), when there were two to compare. */
	leader?: string; rival?: string;
	/** leader − rival, and its 95% range, when evaluate() computed them. */
	diff?: number | null; range?: [number, number] | null;
	/** true = the range clears zero; false = it includes zero; null = no range yet. */
	separated?: boolean | null;
}

function pairOf(pairs: MeExperimentPair[] | null | undefined, a: string, b: string): MeExperimentPair | null {
	for (const p of pairs || []) {
		if (p.a === a && p.b === b) return p;
		if (p.a === b && p.b === a) {
			const ci = p.ci95 ? ([-p.ci95[1], -p.ci95[0]] as [number, number]) : p.ci95;
			return { ...p, a, b, delta: -p.delta, t: p.t == null ? p.t : -p.t, ci95: ci };
		}
	}
	return null;
}

const baselineOf = (e: MeExperiment): string | undefined => {
	const b = e.baseline as { arm?: string } | string | undefined;
	return typeof b === "string" ? b : b?.arm;
};

/**
 * The comparison evaluate() made, said plainly. `label` names a version, `fmt` writes a metric value (no sign).
 * - measured differently → "Can't compare yet";
 * - one version with results → "Only X has results so far";
 * - a pair with a range → "Winning: X" / "X is ahead" (range clear of zero) or "Can't tell apart yet" (it includes
 *   zero), with "X scores +3.2 over Y (95% range −1.0 to +7.4, 6 paired results)";
 * - two or more with no range yet → "X is ahead of Y", both means, and that the range comes with more results.
 * Null when nothing has results.
 */
export function experimentVerdict(e: MeExperiment, opts: { label: (id: string) => string; fmt: (v: number) => string; metricLabel?: string; words?: AppWords }): VerdictWords | null {
	const L = opts.words ?? NORMAL_WORDS;
	const hib = !(e.higher_is_better === false || e.metric?.higher_is_better === false);
	const declared = new Set((e.arms || []).map((a) => a.id));
	const vs = e.variants || {};
	const all = Object.keys(vs).filter((id) => (vs[id]?.n ?? 0) > 0 && (!declared.size || declared.has(id)));
	if (!all.length) return null;
	// The same ranking the answer table shows (lib/rankings): a version over the goal's limit is not ranked, and a tie
	// is decided by the next metric. The verdict said "RTX 5080 · 0.7 is ahead" over a table saying "0.5 leads".
	const over = new Set(e.ranked?.over ?? []);
	const within = all.filter((id) => !over.has(id));
	const ranked = within.length ? within : all;
	const { label, fmt } = opts;
	const what = opts.metricLabel ? ` on ${opts.metricLabel}` : "";
	if (e.comparable === false) {
		return { tone: "attention", head: "Can't compare yet", detail: `Its ${L.many("version")} were measured differently, so their numbers can't be ranked against each other.` };
	}
	if (ranked.length === 1) {
		const only = ranked[0];
		if (all.length > 1) return { tone: "running", head: `Only ${label(only)} is within your goal's limit`, leader: only, detail: `It scores ${fmt(vs[only].mean)}${what}. The other ${all.length === 2 ? `${L.one("version")} is` : `${all.length - 1} ${L.many("version")} are`} over the limit, so ${all.length === 2 ? "it is" : "they are"} not ranked.` };
		const n = vs[only].n;
		return { tone: "idle", head: `Only ${label(only)} has results so far`, detail: `${n} result${n === 1 ? "" : "s"}, ${fmt(vs[only].mean)} on average. Run another ${L.one("version")} to compare it with.`, leader: only, separated: null };
	}
	const better = (a: string, b: string) => (hib ? vs[a].mean - vs[b].mean : vs[b].mean - vs[a].mean);
	const byMean = [...ranked].sort((a, b) => -better(a, b));
	// evaluate() names a best only when it is clear of its rival; else the top mean leads.
	const first = e.ranked?.best;
	const leader = first && ranked.includes(first) ? first : e.best_variant && ranked.includes(e.best_variant) ? e.best_variant : byMean[0];
	const base = baselineOf(e);
	const rival = base && base !== leader && ranked.includes(base) ? base : byMean.find((x) => x !== leader)!;
	const pair = pairOf((e as { pairwise?: MeExperimentPair[] | null }).pairwise, leader, rival);
	const signed = (x: number) => `${x < 0 ? "−" : "+"}${fmt(Math.abs(x))}`;
	const level = (a: string, b: string) => Math.abs(vs[a].mean - vs[b].mean) <= 1e-9 * Math.max(1, Math.abs(vs[a].mean));
	if ((!pair || !pair.ci95) && level(leader, rival)) {
		const d = e.ranked?.decidedBy;
		const same = `Both score ${fmt(vs[leader].mean)}${what}`;
		return d && d.arm === leader
			? { tone: "running", head: `${label(leader)} is ahead on ${d.label}`, leader, rival, diff: 0, range: null, separated: null, detail: `${same}, so ${d.label} decides. ${unsureWords(e, vs[leader].n, vs[rival].n, L)}` }
			: { tone: "running", head: `${label(leader)} and ${label(rival)} are tied`, leader, rival, diff: 0, range: null, separated: null, detail: `${same}: nothing tells them apart yet.` };
	}
	if (!pair || !pair.ci95) {
		return {
			tone: "running", head: `${label(leader)} is ahead of ${label(rival)}`, leader, rival, diff: vs[leader].mean - vs[rival].mean, range: null, separated: null,
			detail: `${fmt(vs[leader].mean)} against ${fmt(vs[rival].mean)}${what} (${vs[leader].n} and ${vs[rival].n} results${e.counted_from_runs ? `, counted from its ${L.many("run")}` : ""}). ${unsureWords(e, vs[leader].n, vs[rival].n, L)}`,
		};
	}
	const [lo, hi] = pair.ci95;
	const separated = !!pair.separated;
	const basis = pair.paired ? `${pair.n_pairs} paired result${pair.n_pairs === 1 ? "" : "s"}` : `${vs[leader].n} and ${vs[rival].n} results`;
	const diffWords = `${label(leader)} scores ${signed(pair.delta)} over ${label(rival)}${what} (95% range ${signed(lo)} to ${signed(hi)}, ${basis}).`;
	if (separated) {
		const won = e.criteria_met;
		return {
			tone: won ? "ok" : "running", head: won ? `Winning: ${label(leader)}` : `${label(leader)} is ahead`, leader, rival, diff: pair.delta, range: [lo, hi], separated,
			detail: `${diffWords} The whole range is on one side of zero, so the difference is real${won ? "." : `, but the ${L.one("experiment")}'s rule for calling it isn't met yet.`}`,
		};
	}
	const power = num(pair.n_for_80pct_power);
	return {
		tone: "running", head: "Can't tell apart yet", leader, rival, diff: pair.delta, range: [lo, hi], separated,
		detail: `${diffWords} The range includes zero: the difference is smaller than the noise.${power && power > (pair.n_pairs || 0) ? ` About ${Math.ceil(power)} paired results would settle a difference this size.` : ""}`,
	};
}

/** Why there is no range yet, without contradicting the counts beside it. It said "it does once each version has
 *  results it can compare" over 3 and 3 results (2026-12-20): the reason was that lum.id's summary of the experiment
 *  counted none of them (the counts came from its runs), not that results were missing. */
export function unsureWords(e: Pick<MeExperiment, "counted_from_runs">, nLeader: number, nRival: number, L: AppWords = NORMAL_WORDS): string {
	if (e.counted_from_runs) return `These numbers are counted straight from its ${L.many("run")}. lum.id hasn't scored the ${L.one("experiment")} yet, so it can't say yet how sure the difference is.`;
	if (Math.min(nLeader, nRival) < 2) return "How sure that is needs at least two results of each.";
	return "lum.id hasn't worked out how sure that is yet.";
}

/** What "Its runs" says when it lists none. The run boxes come from the workflow's runs, the answer table from the
 *  experiment's results; the two must never disagree, so with results counted it points at the table instead of
 *  claiming there are none (2026-12-20: "No runs of this experiment yet" under "3 results · 3 results"). */
export function experimentRunsEmptyWords(o: { results: number; scanned?: number | null; more?: boolean }, L: AppWords = NORMAL_WORDS): string {
	if (o.results > 0) return `Its ${o.results} result${o.results === 1 ? " is" : "s are"} listed in the table above.`;
	if (o.more) return `None of the ${L.one("workflow")}'s latest ${o.scanned ?? 0} ${L.many("run")} are of this ${L.one("experiment")}.`;
	return `No ${L.many("run")} of this ${L.one("experiment")} yet.`;
}
