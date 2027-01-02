// What a workflow's last run found (contract: LumidOS docs/architecture/CLAUDE-CODE.md section 12.10).
//
// A run that looks at 24 things and finds 3 broken has itself succeeded, so its workflow was drawn healthy. identity
// passes on what the newest finished run recorded (`last_result`); this says when that is bad news. Only for a workflow
// that declares a metric `failing` where lower is better: anywhere else the word may mean something else.
//
// Pure. The values come from a run, so they are read as untrusted: whole numbers and short plain text, or nothing.

import type { MeWorkflowRow } from "@/api/me";

type Row = { last_run_ok?: boolean | null } & Partial<Pick<MeWorkflowRow, "last_result" | "metric" | "counts_failing">>;

const whole = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/** Does this workflow (as its app's spec writes it) count failures? */
export const countsFailing = (w: { feedback: ReadonlyArray<{ metrics: ReadonlyArray<{ name: string; better: string }> }> }): boolean =>
	w.feedback.some((f) => f.metrics.some((m) => m.name === "failing" && m.better === "lower"));

/** "3 of 24 checks fail", when the last run worked and found something broken; else null. A list read without the app's
 *  spec goes by the row's own main metric. */
export function checksFailing(row?: Row | null): { failing: number; text: string } | null {
	if (!row || row.last_run_ok !== true || !(row.counts_failing ?? row.metric === "failing")) return null;
	const failing = whole(row.last_result?.failing), checks = whole(row.last_result?.checks);
	if (!failing) return null;
	const of = checks !== null && checks >= failing ? checks : null;
	return { failing, text: `${of === null ? failing : `${failing} of ${of}`} ${(of ?? failing) === 1 ? "check" : "checks"} ${failing === 1 ? "fails" : "fail"}` };
}

const money = (v: unknown): number | null => {
	const n = typeof v === "string" && /^\d{1,7}(\.\d+)?$/.test(v.trim()) ? Number(v) : v;
	return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};

/** "$3.20 of $20 in the last 24 h", from the workflow that compares the cost of a day with a limit (its input
 *  `cost_limit_usd`), when its last run recorded the cost. */
export function dayCost(w: { inputs: Record<string, unknown> }, row?: Pick<MeWorkflowRow, "last_result"> | null): { text: string; over: boolean } | null {
	const limit = money(w.inputs.cost_limit_usd), cost = money(row?.last_result?.cost_usd);
	if (limit === null || cost === null) return null;
	const $ = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
	return { text: `${$(cost)} of ${$(limit)} in the last 24 h`, over: cost > limit };
}
