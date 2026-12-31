// The run page's step graph (2026-12-09, operator: "make the run page draw branches too").
// A run of a step graph (LumidOS #217) writes one row per node in summary.stages:
// {loop, status, needs, attempts?, reason?, error?, metrics, outputs?}. These rows are
// what ran, so the graph is drawn from them, not from the spec as it is now (the spec
// may have changed since the run). A plain chain keeps the step list alone: a graph is
// returned only when the run branched. Pure, tested in workflow-inputs.test.ts.

import type { WfStatus } from "@/workflow/model";
import { isBranched } from "@/lib/step-graph";
import { stepName } from "@/lib/run-timeline";
import { plainCause } from "@/lib/activity";

export interface RunGraphStep {
	use: string;
	title: string;
	status?: WfStatus;
	needs?: string[];
	/** One line: why it was skipped or failed, how many tries, its numbers or its answer. */
	said?: string;
}

/** summary.stages[].status → the canvas status. Shared with the workflow canvas (adapters/xpio.ts). */
export const STATUS: Record<string, WfStatus> = {
	done: "succeeded", reused: "succeeded", failed: "failed", skipped: "skipped",
	held: "skipped", filtered: "skipped", running: "running", waiting: "pending",
};

const num = (v: number) => (Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? String(Math.round(v)) : String(Number(v.toPrecision(3))));
const ordinal = (n: number) => (n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The steps of a branched run, from its summary.stages rows; null for a plain chain
 *  (or a run with fewer than two rows), where the step list already says it all. */
export function runStepGraph(rows: unknown): RunGraphStep[] | null {
	if (!Array.isArray(rows)) return null;
	const list = rows
		.filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
		.map((r) => ({ r, id: String(r.loop ?? r.step ?? "").trim() }))
		// A measurement's hidden helper (`<id>__steps`) is not a step of its own.
		.filter((x) => x.id && !x.id.endsWith("__steps"));
	if (list.length < 2) return null;
	const stages = list.map(({ r, id }) => ({
		use: id, inputs: {},
		...(Array.isArray(r.needs) ? { needs: (r.needs as unknown[]).map(String) } : {}),
	}));
	if (!isBranched(stages)) return null;
	return list.map(({ r, id }, i) => {
		const { status, said } = stageRowWords(r);
		return { use: id, title: stepName(id), status, needs: stages[i].needs, ...(said ? { said } : {}) };
	});
}

/** One summary.stages row → its status and one line in words (why it was skipped or failed, how many
 *  tries, its numbers or its answer). Used by the run page's step graph and the workflow canvas. */
export function stageRowWords(r: Record<string, unknown>): { status: WfStatus; said: string } {
	const s = String(r.status ?? "");
	const status = STATUS[s] ?? (r.ok === false ? "failed" : "succeeded");
	const tries = typeof r.attempts === "number" && r.attempts > 1 ? `${ordinal(r.attempts)} try` : "";
	const reason = typeof r.reason === "string" ? r.reason.trim() : "";
	// plainCause words a raw error ("Server error (HTTP 500)"); when it only changed the
	// case, the runner's own sentence is kept ("commands/x.py took longer than 3s…").
	const raw = typeof r.error === "string" ? r.error.split("\n")[0].trim() : "";
	const worded = raw ? plainCause(raw) : "";
	const error = worded.toLowerCase() === raw.toLowerCase() ? raw : worded;
	const metrics = r.metrics && typeof r.metrics === "object" ? (r.metrics as Record<string, unknown>) : {};
	const numbers = Object.entries(metrics).filter(([, v]) => typeof v === "number" && Number.isFinite(v)).slice(0, 2)
		.map(([k, v]) => `${k.replace(/_/g, " ")} ${num(v as number)}`).join(" · ");
	const out = r.outputs && typeof r.outputs === "object" ? (r.outputs as Record<string, unknown>).result : undefined;
	const answer = typeof out === "string" && out.trim() ? `“${cut(out.trim().replace(/\s+/g, " "), 48)}”` : "";
	const said = status === "skipped" ? (reason ? `skipped: ${reason}` : s === "held" ? "held (not run)" : "skipped")
		: status === "failed" ? [cut(error || "failed", 64), tries].filter(Boolean).join(" · ")
		: [numbers || answer, tries].filter(Boolean).join(" · ");
	return { status, said };
}
