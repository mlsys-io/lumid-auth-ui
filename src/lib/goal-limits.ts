// goal-limits — a run's numbers against the limits of the GOAL (round 15, tester: "TTFT p99 1,158.4 ms against a
// 700 ms goal, with 'Meets constraints yes' beside it — whose limits?"). The goal's limits live in the spec
// (`goal.limits`, lib/evidence limitsOf); the measuring service has limits of its own (a metric such as
// `meets_constraints`). The run panel puts the goal's first and says met or over, so the two are never confused.
// Pure; tested in r15-ux.test.ts.

import type { GoalLimit } from "@/lib/app-spec";
import { holds } from "@/lib/evidence";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";

export interface GoalLimitRow {
	metric: string;
	label: string;
	/** "≤ 700 ms" */
	rule: string;
	/** "1,158.4 ms", or "—" when the run did not measure it. */
	observed: string;
	/** null: the run did not report this metric, so nothing can be said. */
	met: boolean | null;
}

const SYMBOL: Record<GoalLimit["op"], string> = { "<=": "≤", "<": "<", ">=": "≥", ">": ">", "==": "=" };

/** Each limit of the goal against what the run measured (`metrics`: name → number). */
export function goalLimitRows(limits: readonly GoalLimit[] | null | undefined, metrics: Record<string, unknown>): GoalLimitRow[] {
	return (limits ?? []).map((l) => {
		const h = humanMetric(l.metric);
		const v = metrics[l.metric.replace(/\./g, "_")] ?? metrics[l.metric];
		const x = typeof v === "number" && Number.isFinite(v) ? v : null;
		return {
			metric: l.metric, label: h.label, rule: `${SYMBOL[l.op]} ${fmtMetricValue(l.value, h.unit, l.metric)}`,
			observed: x == null ? "—" : fmtMetricValue(x, h.unit, l.metric), met: x == null ? null : holds(x, l),
		};
	});
}

/** The goal's limits on one metric that a value breaks: the first limit on `metric` that `value` fails, else null.
 *  Generic: the metric and the limits come from the app's goal, never from a name known here. */
export function limitBreach(limits: readonly GoalLimit[] | null | undefined, metric: string, value: number | null | undefined): GoalLimit | null {
	if (value == null || !Number.isFinite(value)) return null;
	const key = metric.replace(/\./g, "_");
	return (limits ?? []).find((l) => (l.metric === metric || l.metric.replace(/\./g, "_") === key) && !holds(value, l)) ?? null;
}

/** One run's numbers against ALL the goal's limits: false when any measured limit is broken, true when at least one is
 *  measured and none is broken, null when the run measured none of them (nothing can be said). */
export function limitsMeet(limits: readonly GoalLimit[] | null | undefined, metrics: Record<string, unknown>): boolean | null {
	const rows = goalLimitRows(limits, metrics);
	if (rows.some((r) => r.met === false)) return false;
	return rows.some((r) => r.met === true) ? true : null;
}

/** One sentence for the top of the run panel: "Over your goal's limit: TTFT p99 1,158.4 ms (needs ≤ 700 ms)". */
export function goalLimitsHeadline(rows: readonly GoalLimitRow[]): { tone: "ok" | "over" | "unknown"; text: string } | null {
	if (!rows.length) return null;
	const over = rows.filter((r) => r.met === false);
	if (over.length) return { tone: "over", text: `Over your goal's ${over.length > 1 ? "limits" : "limit"}: ${over.map((r) => `${r.label} ${r.observed} (needs ${r.rule})`).join("; ")}` };
	if (rows.every((r) => r.met === true)) return { tone: "ok", text: `Within your goal's ${rows.length > 1 ? "limits" : "limit"}: ${rows.map((r) => `${r.label} ${r.observed}`).join("; ")}` };
	const none = rows.filter((r) => r.met == null);
	return { tone: "unknown", text: `This run did not measure ${none.map((r) => r.label).join(" or ")}, so your goal's limit is not checked` };
}

const SERVICE_FLAG = /^meets_constraints$/i;
const EXERCISE_KEY = /^(task|exercise|exercise_id)$/i;
/** An exercise as the inputs spell it: a number such as "9.2" (what MLSys's `task` input carries), nothing else. */
const EXERCISE_VALUE = /^\d+(?:\.\d+)?$/;

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The exercise one set of inputs names ("9.2" from `task: "9.2"`), looking at the top level and one level down
 *  (`inputs`, `args`, `overrides`-free settings): null when none says so. Never guessed from a name or a title. */
export function exerciseIn(...sources: unknown[]): string | null {
	for (const src of sources) {
		const o = asObj(src);
		for (const [k, v] of Object.entries(o)) {
			if (!EXERCISE_KEY.test(k)) continue;
			const t = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
			if (EXERCISE_VALUE.test(t)) return t;
		}
		for (const nest of ["inputs", "args"]) { const hit = exerciseIn(...(o[nest] && typeof o[nest] === "object" ? [o[nest]] : [])); if (hit) return hit; }
	}
	return null;
}

/** The exercise a run was given: its recorded `args`, `inputs` and the measurement's `expanded_args`. */
export function exerciseOfRun(summary: unknown): string | null {
	const s = asObj(summary);
	return exerciseIn(s.args, s.inputs, asObj(s.metrics).expanded_args);
}

export interface LimitsWords { label: string; title: string }

/** What the measuring service's own yes/no ("meets_constraints") is called, and what its hover says. `exercises` has
 *  one entry per run or version looked at (null = that one names none). One exercise known for all of them:
 *  "Meets exercise 9.2 limits"; several: "Meets each exercise's limits"; any one unknown: nothing is claimed.
 *  The goal's own limits, when given, are listed in the hover as a separate thing ("Your goal's limits: …"). */
export function meetsLimitsWords(exercises: ReadonlyArray<string | null | undefined>, goal?: readonly GoalLimit[] | null): LimitsWords | null {
	const known = exercises.filter((x): x is string => !!x);
	if (!exercises.length || known.length !== exercises.length) return null;
	const distinct = [...new Set(known)];
	const goalWords = (goal ?? []).length
		? ` Your goal's limits are separate: ${(goal ?? []).map((l) => { const h = humanMetric(l.metric); return `${h.label} ${SYMBOL[l.op]} ${fmtMetricValue(l.value, h.unit, l.metric)}`; }).join("; ")}.`
		: "";
	return distinct.length === 1
		? { label: `Meets exercise ${distinct[0]} limits`, title: `The limits exercise ${distinct[0]} sets, checked by the measuring service itself.${goalWords}` }
		: { label: "Meets each exercise's limits", title: `Each run was checked against the limits of its own exercise (${distinct.join(", ")}), by the measuring service itself.${goalWords}` };
}

/** The measuring service's own yes/no is about ITS limits, not the goal's: say whose. With the exercise known
 *  ("9.2"): "Meets exercise 9.2 limits"; without: the exercise's own limits, in general. */
export function ownLimitsLabel(key: string, exercise?: string | null, goal?: readonly GoalLimit[] | null): string | null {
	if (!SERVICE_FLAG.test(key.trim())) return null;
	return meetsLimitsWords(exercise ? [exercise] : [], goal)?.label ?? "Meets the exercise's own limits";
}

/** The hover for that label: the service applies the limits itself; the goal's are listed apart when known. */
export function ownLimitsTitle(key: string, exercise?: string | null, goal?: readonly GoalLimit[] | null): string | undefined {
	if (!SERVICE_FLAG.test(key.trim())) return undefined;
	return meetsLimitsWords(exercise ? [exercise] : [], goal)?.title ?? "The limits the measuring service applies itself, not your goal's";
}

/** The metric names a run's number tiles should show first: the goal's limits, in the goal's order. */
export const limitMetricKeys = (limits: readonly GoalLimit[] | null | undefined): string[] => [...new Set((limits ?? []).map((l) => l.metric))];
