// paired — "is this version really better than the one it is compared against?"
//
// Round 11 (2026-11-28), generic. A research step that measures a version AND
// its baseline on the same items (questions, workloads, windows) can report the
// comparison itself on its step row, under fixed names:
//
//   paired_delta     mean change per item, in the metric's own units
//   paired_ci_low / paired_ci_high   the interval around it (an app may widen
//                    it for every version tried at the step: `trials`)
//   paired_wins / paired_losses / paired_ties   items better / worse / unchanged
//   paired_n         items paired; paired_cases: clusters (optional)
//   trials           versions tried at this step so far (optional)
//   paired_ci_withheld  1 when the step had too few clusters for an interval
//                    (LumidOS sdk.apps.paired, min_clusters): say so, never a bare number
//
// This turns those rows into one verdict per version per step, in words:
//   "Better on 9, worse on 3, same on 41: +2.4 (interval +0.6 to +4.1). A real gain."
// A version whose interval straddles 0 is "not distinguishable" — the null result
// a single mean would have hidden. Nothing here knows what an item is.

import type { MeExperimentRow } from "@/api/me";
import type { EvidenceStepSpec } from "@/lib/evidence";

export type PairedVerdict = "gain" | "loss" | "unclear";

export interface PairedResult {
	version: string;
	step: string;
	delta: number;
	low: number | null;
	high: number | null;
	wins: number | null;
	losses: number | null;
	ties: number | null;
	n: number | null;
	trials: number | null;
	/** The step withheld its interval: too few groups of items to compute one. */
	withheld: boolean;
	verdict: PairedVerdict;
	ts: string;
}

export interface PairedStep {
	step: string;
	label: string;
	results: PairedResult[];
	/** The widest interval end across versions, for a shared axis. */
	span: number;
	/** The version it was paired against, when found from the rows (pairedByRun). */
	baseline?: string;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function verdictOf(low: number | null, high: number | null): PairedVerdict {
	if (low != null && low > 0) return "gain";
	if (high != null && high < 0) return "loss";
	return "unclear";
}

/** One result per version per step: the LATEST row at that step that carries paired_delta. */
export function pairedSteps(input: {
	steps: EvidenceStepSpec[];
	rows: MeExperimentRow[];
	/** The version everything is compared against; never shown as its own row. */
	baseline?: string | null;
	stepLabel?: (step: string) => string;
}): PairedStep[] {
	const latest = new Map<string, MeExperimentRow>();
	for (const r of input.rows) {
		const step = r.dims?.stage;
		if (!r.variant_id || !step || r.dims?.discarded === "1" || r.variant_id === input.baseline) continue;
		if (num(r.metrics?.paired_delta) == null) continue;
		const k = `${step}\u0000${r.variant_id}`;
		const prev = latest.get(k);
		if (!prev || String(r.ts) >= String(prev.ts)) latest.set(k, r);
	}
	const order = input.steps.map((s) => s.step);
	const out: PairedStep[] = [];
	for (const step of [...order, ...[...new Set([...latest.keys()].map((k) => k.split("\u0000")[0]))].filter((s) => !order.includes(s))]) {
		const results: PairedResult[] = [];
		for (const [k, r] of latest) {
			if (k.split("\u0000")[0] !== step) continue;
			const m = r.metrics ?? {};
			const low = num(m.paired_ci_low), high = num(m.paired_ci_high);
			results.push({
				version: r.variant_id!, step, delta: m.paired_delta as number, low, high,
				wins: num(m.paired_wins), losses: num(m.paired_losses), ties: num(m.paired_ties),
				n: num(m.paired_n), trials: num(m.trials), withheld: num(m.paired_ci_withheld) === 1,
				verdict: verdictOf(low, high), ts: String(r.ts ?? ""),
			});
		}
		if (!results.length) continue;
		results.sort((a, b) => b.delta - a.delta || a.version.localeCompare(b.version));
		const span = Math.max(1e-9, ...results.flatMap((x) => [Math.abs(x.delta), Math.abs(x.low ?? x.delta), Math.abs(x.high ?? x.delta)]));
		out.push({ step, label: input.stepLabel?.(step) ?? step, results, span });
	}
	return out;
}

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) < 10 ? Math.abs(v).toFixed(1) : Math.round(Math.abs(v)).toLocaleString("en-US")}`;

/** "Better on 9, worse on 3, same on 41: +2.4 (interval +0.6 to +4.1, 7 versions tried). A real gain." */
export function pairedWords(r: PairedResult, against = "the baseline"): string {
	const counts = r.wins != null && r.losses != null
		? `Better on ${r.wins}, worse on ${r.losses}${r.ties != null ? `, same on ${r.ties}` : ""}: `
		: "";
	const interval = r.low != null && r.high != null
		? ` (interval ${signed(r.low)} to ${signed(r.high)}${r.trials && r.trials > 1 ? `, widened for ${r.trials} versions tried` : ""})`
		: "";
	const verdict = r.verdict === "gain" ? `A real gain over ${against}.`
		: r.verdict === "loss" ? `Worse than ${against}.`
			: r.low != null ? `Not distinguishable from ${against} yet.`
				: r.withheld ? "No interval yet: too few cases to tell. Measure it on the full set." : "";
	return `${counts}${signed(r.delta)}${interval}. ${verdict}`.replace(/\.\s*\.$/, ".").trim();
}

/** The step headline: how many versions are real gains, and the best of them. */
export function pairedHeadline(s: PairedStep, label: (v: string) => string, against = "the baseline"): { text: string; tone: "ok" | "attention" | "idle" } {
	const gains = s.results.filter((r) => r.verdict === "gain");
	const losses = s.results.filter((r) => r.verdict === "loss");
	const n = s.results.length;
	if (gains.length) {
		const best = gains[0];
		return { text: `${gains.length} of ${n} ${n === 1 ? "version is" : "versions are"} a real gain at ${s.label}; best ${label(best.version)}, ${signed(best.delta)}`, tone: "ok" };
	}
	if (losses.length === n) return { text: `Every version measured at ${s.label} is worse than ${against}`, tone: "attention" };
	return { text: `No version at ${s.label} is a clear gain yet${losses.length ? ` (${losses.length} worse)` : ""}`, tone: "idle" };
}

// ── paired by run ─────────────────────────────────────────────────────────
//
// An app that measures several versions IN THE SAME RUN on the same subject
// has a paired design whether or not it reports paired_* metrics: Quant
// Research's kol_alpha replays the same Kalshi symbol and tape with and
// without the tweet lean, two rows per run. Compared unpaired across symbols,
// the per-symbol spread swamped the effect ("tied — within the noise");
// paired, Musk v1 was worse in 13 of 25 runs and better in 3 (round 11).
//
// A pair: rows of two versions with the same run (cycle_ts) and the same
// subject (every dim except the bookkeeping ones below).

const NOT_SUBJECT = new Set(["claim_id", "source_user", "run_id", "intent_id", "metered", "discarded", "stage_index", "passed", "reason", "chain"]);

function subjectKey(r: MeExperimentRow): string {
	const d = r.dims ?? {};
	return Object.keys(d).filter((k) => !NOT_SUBJECT.has(k)).sort().map((k) => `${k}=${d[k]}`).join("&");
}

/** Mean and a normal-approximation 95% interval of the mean. */
function meanCI(xs: number[]): { mean: number; low: number | null; high: number | null } {
	const n = xs.length;
	const mean = xs.reduce((a, x) => a + x, 0) / n;
	if (n < 5) return { mean, low: null, high: null };
	const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1));
	const h = 1.96 * sd / Math.sqrt(n);
	return { mean, low: mean - h, high: mean + h };
}

export function pairedByRun(input: {
	rows: MeExperimentRow[];
	/** The experiment's metric: what each pair is compared on. */
	metric: string;
	higherIsBetter?: boolean;
	/** The version each other version is paired against; else "current", else the most-paired one. */
	baseline?: string | null;
	/** One label for the comparison (a step, or the metric). */
	label: string;
	/** Fewest pairs worth showing for a version. */
	minPairs?: number;
}): PairedStep[] {
	const sign = input.higherIsBetter === false ? -1 : 1;
	const groups = new Map<string, Map<string, number>>();
	for (const r of input.rows) {
		const v = r.metrics?.[input.metric];
		if (!r.cycle_ts || !r.variant_id || typeof v !== "number" || !Number.isFinite(v) || r.dims?.discarded === "1") continue;
		const k = `${r.cycle_ts}\u0000${subjectKey(r)}`;
		const g = groups.get(k) ?? new Map<string, number>();
		g.set(r.variant_id, v); // the run's latest row for the version
		groups.set(k, g);
	}
	const multi = [...groups.values()].filter((g) => g.size > 1);
	if (!multi.length) return [];
	const count = new Map<string, number>();
	for (const g of multi) for (const v of g.keys()) count.set(v, (count.get(v) ?? 0) + 1);
	const base = input.baseline && count.has(input.baseline) ? input.baseline
		: count.has("current") ? "current"
		: [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
	const diffs = new Map<string, number[]>();
	for (const g of multi) {
		const b = g.get(base);
		if (b == null) continue;
		for (const [v, x] of g) if (v !== base) diffs.set(v, [...(diffs.get(v) ?? []), sign * (x - b)]);
	}
	const results: PairedResult[] = [];
	for (const [v, d] of diffs) {
		if (d.length < (input.minPairs ?? 5)) continue;
		const { mean, low, high } = meanCI(d);
		results.push({
			version: v, step: "", delta: mean, low, high,
			wins: d.filter((x) => x > 0).length, losses: d.filter((x) => x < 0).length, ties: d.filter((x) => x === 0).length,
			n: d.length, trials: null, withheld: low == null, verdict: verdictOf(low, high), ts: "",
		});
	}
	if (!results.length) return [];
	results.sort((a, b) => b.delta - a.delta || a.version.localeCompare(b.version));
	const span = Math.max(1e-9, ...results.flatMap((x) => [Math.abs(x.delta), Math.abs(x.low ?? x.delta), Math.abs(x.high ?? x.delta)]));
	return [{ step: "", label: input.label, results, span, baseline: base }];
}
