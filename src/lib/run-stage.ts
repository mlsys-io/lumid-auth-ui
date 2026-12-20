// run-stage — what one stage of a finished run said, for the stage card (2026-12-20, newcomer pass: clicking a
// stage of a finished run showed nothing, though the guide says "Open the Act box. It shows the answer…").
//
// The run's record (me.cycleDetail) keeps each chain stage under summary.stages[]: its loop (the stage id), ok,
// duration_s, and what it handed on (`outputs`, else `metrics`). Pure, so it is unit-tested under node.

export interface StageOutput {
	stage: string;
	ok: boolean | null;
	tookS: number | null;
	/** One sentence: the stage's own result / why / summary, as it worded it. */
	summary: string;
	/** Its longest piece of text (an answer, a plan), when it has one worth reading in full. */
	text: { label: string; body: string } | null;
	/** Its short values: numbers and short words, labelled. */
	values: Array<{ label: string; value: string }>;
	/** Artifact ids it saved (a long answer, a patch, a chart). */
	artifacts: string[];
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

/** Keys that are plumbing, not results: the run's work folder and the like. */
const PLUMBING = new Set(["work", "work_dir", "cycle_dir", "ts", "run_id", "loop"]);
const SENTENCE_KEYS = ["result", "why", "summary"] as const;
const LONG_TEXT = 160;
const MAX_VALUES = 8;

/** "keypoints_covered" → "Keypoints covered"; "llm_usd" → "Model cost". */
export function valueLabel(key: string): string {
	if (key === "llm_usd") return "Model cost";
	if (key === "sandbox_runs") return "Sandbox runs";
	const words = key.replace(/_/g, " ").trim();
	return words ? words[0].toUpperCase() + words.slice(1) : key;
}

function valueWords(key: string, v: number | string): string {
	if (typeof v === "string") return v;
	if (/_usd$|^usd$|cost/.test(key)) return v > 0 && v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`;
	return Number.isInteger(v) ? v.toLocaleString("en-US") : String(Math.round(v * 100) / 100);
}

/** The stage record for `stage` (its loop or id), or null. */
export function stageRecord(detail: unknown, stage: string): Rec | null {
	const summary = isRec(detail) ? detail.summary : null;
	const stages = isRec(summary) && Array.isArray(summary.stages) ? summary.stages : [];
	for (const s of stages) if (isRec(s) && (s.loop === stage || s.id === stage)) return s;
	return null;
}

/** The stage a step dot / step row stands for: "2:act" → "act", "solve_case.act" → "act". */
export function stageOfStepId(stepId: string): string {
	return stepId.replace(/^\d+:/, "");
}

export function stageOutput(detail: unknown, stage: string): StageOutput | null {
	const tail = stage.split(/[.:/]/).pop() || stage;
	const rec = stageRecord(detail, stage) ?? (tail !== stage ? stageRecord(detail, tail) : null);
	if (!rec) return null;
	const out: Rec = isRec(rec.outputs) ? rec.outputs : isRec(rec.metrics) ? rec.metrics : {};
	const summary = SENTENCE_KEYS.map((k) => out[k]).find((v): v is string => typeof v === "string" && !!v.trim())
		?? (typeof rec.summary === "string" ? rec.summary : "");
	const artifacts: string[] = [];
	let text: StageOutput["text"] = null;
	const values: StageOutput["values"] = [];
	for (const [k, v] of Object.entries(out)) {
		if (PLUMBING.has(k) || (SENTENCE_KEYS as readonly string[]).includes(k)) continue;
		if (/artifact/i.test(k)) {
			for (const id of Array.isArray(v) ? v : [v]) if (typeof id === "string" && id.trim()) artifacts.push(id.trim());
			continue;
		}
		if (typeof v === "string") {
			const s = v.trim();
			if (!s) continue;
			if (s.length > LONG_TEXT || s.includes("\n")) { if (!text || s.length > text.body.length) text = { label: valueLabel(k), body: s }; }
			else values.push({ label: valueLabel(k), value: s });
		} else if (typeof v === "number" && Number.isFinite(v)) {
			values.push({ label: valueLabel(k), value: valueWords(k, v) });
		}
	}
	return {
		stage,
		ok: typeof rec.ok === "boolean" ? rec.ok : null,
		tookS: typeof rec.duration_s === "number" ? rec.duration_s : null,
		summary: summary.trim(),
		text,
		values: values.slice(0, MAX_VALUES),
		artifacts,
	};
}
