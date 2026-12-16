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

/** One sentence for the top of the run panel: "Over your goal's limit: TTFT p99 1,158.4 ms (needs ≤ 700 ms)". */
export function goalLimitsHeadline(rows: readonly GoalLimitRow[]): { tone: "ok" | "over" | "unknown"; text: string } | null {
	if (!rows.length) return null;
	const over = rows.filter((r) => r.met === false);
	if (over.length) return { tone: "over", text: `Over your goal's ${over.length > 1 ? "limits" : "limit"}: ${over.map((r) => `${r.label} ${r.observed} (needs ${r.rule})`).join("; ")}` };
	if (rows.every((r) => r.met === true)) return { tone: "ok", text: `Within your goal's ${rows.length > 1 ? "limits" : "limit"}: ${rows.map((r) => `${r.label} ${r.observed}`).join("; ")}` };
	const none = rows.filter((r) => r.met == null);
	return { tone: "unknown", text: `This run did not measure ${none.map((r) => r.label).join(" or ")}, so your goal's limit is not checked` };
}

/** The measuring service's own yes/no ("meets_constraints") is about ITS limits, not the goal's: say whose. */
export function ownLimitsLabel(key: string): string | null {
	return /^meets_constraints$/i.test(key.trim()) ? "Meets the exercise's own limits" : null;
}

/** The metric names a run's number tiles should show first: the goal's limits, in the goal's order. */
export const limitMetricKeys = (limits: readonly GoalLimit[] | null | undefined): string[] => [...new Set((limits ?? []).map((l) => l.metric))];
