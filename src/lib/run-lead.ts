// What a finished run says first (2026-12-20, fresh-user pass of the onboarding tutorial, #8 and #14):
// its score with the grader's one-sentence reason, and a check run's ✓ / ✗ lines. Both were two clicks deep
// (Details → "analyze.txt" / "report.txt"), under an ACT VS ANALYZE table about model cost.
//
// Pure functions over a cycle detail (MeCycleDetail): no React, no fetch. Tested in run-lead.test.ts.

import type { MeCycleDetail } from "@/api/me";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";

type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);

/** The run's stage rows (`summary.stages`), each with its id and outputs. */
function stageRows(d: MeCycleDetail | null): Array<{ id: string; outputs: Obj }> {
	const rows = objOf(d?.summary)?.stages;
	if (!Array.isArray(rows)) return [];
	return rows.flatMap((r) => {
		const o = objOf(r);
		if (!o) return [];
		const id = typeof o.loop === "string" ? o.loop : typeof o.id === "string" ? o.id : "";
		return id ? [{ id, outputs: objOf(o.outputs) ?? {} }] : [];
	});
}

/** Every place a run keeps its own fields: each stage's outputs (last first), the step's `out`, the summary's metrics. */
function fieldSources(d: MeCycleDetail | null): Obj[] {
	const out: Obj[] = [];
	for (const r of stageRows(d).reverse()) out.push(r.outputs);
	for (const st of d?.steps ?? []) {
		const o = objOf(st.output);
		const inner = objOf(o?.out);
		if (inner) out.push(inner);
	}
	const sm = objOf(d?.summary);
	for (const src of [objOf(sm?.metrics), objOf(sm?.command_engine)]) if (src) out.push(src);
	return out;
}

const firstSentence = (text: string, max = 280): string => {
	const t = text.trim().replace(/\s+/g, " ");
	return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

export interface RunReason {
	/** The stage that said it ("analyze"), when a stage row did. */
	stage?: string;
	/** The grader's own words: "Score 81.2: covered 2.5 of 4 keypoints; the final figure is right." */
	text: string;
}

/**
 * Why the run scored what it did, in the grader's own sentence. A grader (a measurement step) returns `why`, and
 * often the same words as `result` so the stage shows them; the stage that reports `primary` speaks first, else the
 * last stage with a `why`. A plain model step's `result` (an essay) is not a reason: only a stage that also
 * reports the primary number, or names its words `why`, counts.
 */
export function runReason(d: MeCycleDetail | null, primary?: string | null): RunReason | null {
	if (!d) return null;
	const rows = stageRows(d);
	const words = (o: Obj): string => {
		for (const k of ["why", "reason"]) if (typeof o[k] === "string" && (o[k] as string).trim()) return o[k] as string;
		return "";
	};
	const scored = primary ? [...rows].reverse().find((r) => typeof r.outputs[primary] === "number") : undefined;
	if (scored) {
		const w = words(scored.outputs) || (typeof scored.outputs.result === "string" ? scored.outputs.result : "");
		if (w.trim()) return { stage: scored.id, text: firstSentence(w) };
	}
	const withWhy = [...rows].reverse().find((r) => words(r.outputs).trim());
	if (withWhy) return { stage: withWhy.id, text: firstSentence(words(withWhy.outputs)) };
	// A one-step run keeps its fields in the step's `out` / the summary.
	for (const src of fieldSources(d)) {
		const w = words(src);
		if (w.trim()) return { text: firstSentence(w) };
	}
	return null;
}

export interface CheckLine { ok: boolean; text: string }

const MARK = /^\s*([✓✔☑✗✘✕✖☒×])\s*/;
const GOOD = /[✓✔☑]/;

/**
 * A run's check list: a text field whose lines are "✓ …" / "✗ …" (Check my setup's `report`). Shown on the run
 * page as a list instead of a "Report" file in Details. At least two marked lines, and most of the lines marked,
 * so a model's essay that happens to start a line with ✓ is not taken for one.
 */
export function runChecklist(d: MeCycleDetail | null): CheckLine[] {
	if (!d) return [];
	const candidates: string[] = [];
	for (const src of fieldSources(d)) for (const v of Object.values(src)) if (typeof v === "string" && v.includes("\n")) candidates.push(v);
	// A failed check run says its lines in the step's error (onboarding: Stopped("2 of 4 checks passed.\n✓ …")).
	for (const st of d.steps ?? []) if (typeof st.error === "string") candidates.push(st.error);
	for (const text of candidates) {
		const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
		const marked = lines.filter((l) => MARK.test(l));
		if (marked.length < 2 || marked.length * 2 < lines.length) continue;
		return marked.map((l) => { const m = l.match(MARK)!; return { ok: GOOD.test(m[1]), text: l.slice(m[0].length).trim() }; });
	}
	return [];
}

/** "3 of 4 checks passed" / "All 4 checks passed". */
export function checklistWords(lines: readonly CheckLine[]): string {
	const ok = lines.filter((l) => l.ok).length;
	return ok === lines.length ? `All ${lines.length} checks passed` : `${ok} of ${lines.length} checks passed`;
}

/**
 * Readable names a run gives its own numbers: `metric_labels: {pa1: "transition-state shapes"}` (or `labels`)
 * in any stage's outputs or the step's `out`. Keys are matched case-insensitively ("PA1" labels `pa1`).
 */
export function runMetricLabels(d: MeCycleDetail | null): Record<string, string> {
	const out: Record<string, string> = {};
	for (const src of fieldSources(d).reverse()) {
		for (const k of ["metric_labels", "labels", "metric_names"]) {
			const m = objOf(src[k]);
			if (!m) continue;
			for (const [key, v] of Object.entries(m)) if (typeof v === "string" && v.trim()) out[key.toLowerCase()] = v.trim();
		}
	}
	return out;
}

/** How many metric tiles show before "N more" (the rest open in place). */
export const METRIC_TILES_SHOWN = 6;

/** Split tiles into the shown ones and the rest; never hide just one (a "1 more" button is as tall as the tile). */
export function splitTiles<T>(all: readonly T[], shown = METRIC_TILES_SHOWN): { shown: T[]; more: T[] } {
	if (all.length <= shown + 1) return { shown: [...all], more: [] };
	return { shown: all.slice(0, shown), more: all.slice(shown) };
}

/** The newest finished run's headline number, for a workflow's status line (#9: the panel said "Latest run succeeded"
 *  and nothing about how it scored): "score 85.4", "Net realized ticks +12". Null without one, or when the newest
 *  finished run failed (its number, if any, is not the answer). Rows newest first, as the panel holds them. */
export function lastScoreWords(rows: ReadonlyArray<{ ok?: boolean; running?: boolean; in_flight?: boolean; key_metric?: { name?: string; value?: number } | number }>): string | null {
	const last = rows.find((c) => !c.running && !c.in_flight && c.ok !== undefined);
	if (!last || last.ok === false) return null;
	const km = last.key_metric;
	const value = typeof km === "number" ? km : typeof km?.value === "number" ? km.value : null;
	if (value == null || !Number.isFinite(value)) return null;
	const name = typeof km === "object" && km?.name ? km.name : "";
	if (!name) return `scored ${fmtMetricValue(value, "", "")}`;
	const h = humanMetric(name);
	return `${h.label} ${fmtMetricValue(value, h.unit, name)}`.trim();
}

/** A number that says what a run SPENT, not what it found: `llm` (the onboarding graders' model dollars), `cost`,
 *  `*_usd`, tokens, calls. Kept out of the result tiles (a bare "LLM 0.0074" had no unit or meaning); the run's
 *  cost line and Details → Every number still say it. */
export function isSpendKey(key: string): boolean {
	return /^(llm|cost|model_cost|spend|tokens|tokens_in|tokens_out|calls|llm_calls)$|_(usd|tokens|calls)$/i.test(key.trim());
}
