// run-through — how far a press runs an experiment's chain, and what that costs.
//
// "Run the untried versions" queued the WHOLE chain, so every version that
// passed the cheap step went straight on to the expensive one (MLSys: GPU
// minutes per version; quant: robustness, which reads the held-out year). The
// engine now stops a chain after a named step (`until_step`, LumidOS #172) and
// holds the rest for a later press. These pure functions pick the choices and
// price them from the experiment's OWN history — the average usage of each step
// per run — so no app has to declare a cost. Round 10, 2026-11-28. A step's
// dollars are the MEDIAN of its rows' cost_usd, else its instrument's estimate.

import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import type { MeExperimentRow } from "@/api/me";
import type { EvidenceStepSpec } from "@/lib/evidence";
import { humanId } from "@/lib/research-map";
import { notionalPart, stepSpend, usageOfRow, workflowRunEstimate, type MeUsage } from "@/lib/spend";

export interface ThroughChoice {
	/** The step to stop after; null = run every step. */
	until: string | null;
	/** "Data check and Bar backtest" — what the press runs, in words. */
	through: string;
	/** "holds Robustness" — what waits for a later press. */
	holds: string;
}

const joinWords = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** One choice in the "How far" list, in plain words: "Data check now, Robustness later", or "Every step".
 *  It read "Analyze (holds Act)" and "all the way (…)" (2026-12-21 fresh-user pass: "holds" is our word, not theirs). */
export function throughWords(c: ThroughChoice): string {
	if (!c.until) return "Every step";
	const later = c.holds.replace(/^holds /, "");
	return later ? `${c.through} now, ${later} later` : c.through;
}

/** A step costs money when its runs so far averaged at least this much each
 *  (a CPU-metered step costs fractions of a cent and stays "free"). */
export const PAID_STEP_USD = 0.01;

/** The first step whose own past runs averaged a real cost, or -1. */
export function firstPaidStep(steps: EvidenceStepSpec[], rows?: MeExperimentRow[] | null): number {
	if (!rows?.length) return -1;
	return steps.findIndex((s) => {
		const sp = stepSpend(rows, s.step);
		return sp.metered > 0 && sp.cost_usd / sp.metered >= PAID_STEP_USD;
	});
}

/**
 * The ways a press can run a chain of steps: through each step but the last
 * (holding the rest), or all the way. None for a single step. The default holds
 * the LAST step — in a gated chain it is the expensive or the final one (real
 * hardware, the held-out data) — and never runs a PAID step unasked: when the
 * experiment's own rows show a step costing money, the default stops before it.
 * (2026-11-28: MBB's default ran its paid Claude step, $0.92 nobody chose.)
 */
export function throughChoices(steps: EvidenceStepSpec[], rows?: MeExperimentRow[] | null): { choices: ThroughChoice[]; preferred: number } {
	if (steps.length < 2) return { choices: [], preferred: 0 };
	const names = steps.map((s) => humanId(s.step));
	const choices: ThroughChoice[] = names.slice(0, -1).map((_, k) => ({
		until: steps[k].step,
		through: joinWords(names.slice(0, k + 1)),
		holds: `holds ${joinWords(names.slice(k + 1))}`,
	}));
	choices.push({ until: null, through: joinWords(names), holds: "" });
	let preferred = choices.length - 2;
	const paid = firstPaidStep(steps, rows);
	if (paid >= 0) preferred = Math.max(0, Math.min(preferred, paid - 1));
	return { choices, preferred };
}

const median = (xs: number[]): number => {
	const v = [...xs].sort((a, b) => a - b);
	return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};

/**
 * What one version costs through `until` (or every step), from the experiment's
 * own rows: each step's average device time per metered run and its MEDIAN
 * cost_usd (one long Claude answer shouldn't price every version), summed. A
 * step with no metered row of its own is priced from its instrument (`service`
 * on the step — this app's history on /me/usage first, then the platform
 * estimate's cost_usd) when `usage` is given. `notional_usd` is the part that
 * is device time at platform rates. Null when nothing on the way says — then
 * the press says nothing about cost rather than guessing.
 */
export function estimateThrough(
	rows: MeExperimentRow[] | null | undefined,
	steps: Array<EvidenceStepSpec & { service?: string }>,
	until: string | null,
	opts: { usage?: MeUsage | null } = {},
): { gpu_s: number; cpu_s: number; cost_usd: number; notional_usd: number } | null {
	if (!steps.length) return null;
	const stop = until === null ? steps.length - 1 : steps.findIndex((s) => s.step === until);
	if (stop < 0) return null;
	const out = { gpu_s: 0, cpu_s: 0, cost_usd: 0, notional_usd: 0 };
	let metered = false;
	for (const s of steps.slice(0, stop + 1)) {
		const here = (rows ?? []).filter((r) => (r.dims?.stage ?? "") === s.step);
		const sp = stepSpend(here);
		if (sp.metered) {
			metered = true;
			const costs = here.map((r) => usageOfRow(r)).filter((u) => u && u.metered !== "reused" && typeof u.cost_usd === "number").map((u) => u!.cost_usd!);
			const cost = costs.length ? median(costs) : 0;
			const gpu = sp.gpu_s / sp.metered, cpu = sp.cpu_s / sp.metered;
			out.gpu_s += gpu; out.cpu_s += cpu; out.cost_usd += cost;
			out.notional_usd += Math.min(cost, sp.cost_usd > 0 ? (sp.notional_usd / sp.cost_usd) * cost : 0);
			continue;
		}
		const svc = (s as { service?: string }).service;
		const u = opts.usage;
		if (!svc || !u) continue;
		const est = workflowRunEstimate({ ...u, used: { ...u.used, by_workflow: {} } }, "", [svc]);
		if (!est) continue;
		metered = true;
		out.gpu_s += est.gpu_s; out.cpu_s += est.cpu_s; out.cost_usd += est.cost_usd;
		out.notional_usd += notionalPart(est);
	}
	return metered ? out : null;
}

/**
 * The run button's words. A version's own panel runs just it ("Run X once"); versions ticked in the experiment's
 * answer table run on their own ("Run 0.6B · concurrency 16 once more", 2026-12-12, operator: "when selected a
 * version … make the button into something like run selected version once more"); else the untried ones, else
 * every version once more.
 */
export function runPressLabel(o: { ids: string[]; untried: boolean; only?: string; selected?: boolean; labelOf: (id: string) => string; words?: AppWords }): string {
	const L = o.words ?? NORMAL_WORDS;
	if (o.only) return `Run ${o.labelOf(o.only)} once`;
	if (o.selected) return o.ids.length === 1 ? `Run ${o.labelOf(o.ids[0])} once more` : `Run the ${o.ids.length} selected ${L.many("version")} once more`;
	if (o.untried) return o.ids.length === 1 ? `Run the untried ${L.one("version")} (${o.labelOf(o.ids[0])})` : `Run the ${o.ids.length} untried ${L.many("version")}`;
	return `Run each ${L.one("version")} once more (${L.n(o.ids.length, "run")})`;
}

/**
 * Ticked versions that stopped at a gate (2026-12-12, operator: "the didn't
 * pass items should also be runnable — just burning quota; select ones and send
 * them to Sandbox"). A press over a selection that holds any of them sends
 * `past_gates` (LumidOS #231): the miss is still recorded, the run goes on.
 * `progress` is `versionProgress` (each version's furthest step and its verdict).
 */
export function pastGate(ids: string[], progress: ReadonlyMap<string, { tag: string; step: string }>, labelOf: (id: string) => string): { ids: string[]; text: string } | null {
	const missed = ids.filter((id) => progress.get(id)?.tag === "stopped");
	if (!missed.length) return null;
	const steps = [...new Set(missed.map((id) => humanId(progress.get(id)!.step)))];
	const at = steps.length === 1 ? steps[0] : "a gate";
	const text = missed.length === 1
		? `${labelOf(missed[0])} didn't pass ${at}; it goes on anyway.`
		: missed.length === ids.length
			? `These didn't pass ${at}; they go on anyway.`
			: `${missed.length} of these didn't pass ${at}; they go on anyway.`;
	return { ids: missed, text };
}
