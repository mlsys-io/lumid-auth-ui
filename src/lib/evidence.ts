// evidence — an experiment's results as a grid: each version × each feedback
// step of the workflow that runs it.
//
// One shape for every research app (round 10, 2026-11-28). A step that
// declares a `gate` says passed / failed (with the reason in words); a step
// without one says what it measured. An app with one ungated step reads as a
// scoreboard; an app whose steps carry gates reads as a filter — same grid,
// no app-specific code. Nothing here knows what a step measures.
//
// Input is what the platform already serves: the spec's feedback steps and the
// experiment's ledger rows (`me.experiment(app, id).results`). A row names its
// step with `dims.stage` (+ `stage_index`, `passed`, `reason`) and may carry
// `metrics.cost_usd` / `metrics.duration_s`. An app whose rows name no step at
// all is measured by its one (first) step. Pure functions only; the words live
// here, tested, never inline.

import { parseDocument } from "yaml";
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import type { AppSpec, FeedbackMetric, FeedbackStep, GoalLimit } from "@/lib/app-spec";
import { experimentLoop, humanId } from "@/lib/research-map";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { gpuOfRow } from "@/lib/measured-by";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";

/** A feedback step as the grid needs it. */
export interface EvidenceStepSpec { step: string; gate?: string; service?: string; metrics: Array<Pick<FeedbackMetric, "name"> & Partial<Omit<FeedbackMetric, "name">>> }

/** A feedback step's gate, if it declares one. (`gate` is newer than
 *  FeedbackStep's type, so it is read defensively.) */
export function gateOf(step: FeedbackStep | EvidenceStepSpec): string | undefined {
	const g = (step as { gate?: unknown }).gate;
	return typeof g === "string" && g.trim() ? g.trim() : undefined;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** `{workflow id → {step → gate}}` straight from the spec's text — for a
 *  spec reader that drops the `gate` key. Never throws. */
export function gatesFromText(text: string): Record<string, Record<string, string>> {
	// One experiment after another asked for the same text (23 of them on Serving Lab's 520 KB spec: one 9 s blocking
	// task at 4x CPU, 2026-12-17): the last answer is kept per text. Callers only read it.
	if (gatesKept && gatesKept.text === text) return gatesKept.gates;
	const gates = gatesFromTextUncached(text);
	gatesKept = { text, gates };
	return gates;
}
let gatesKept: { text: string; gates: Record<string, Record<string, string>> } | null = null;

function gatesFromTextUncached(text: string): Record<string, Record<string, string>> {
	const out: Record<string, Record<string, string>> = {};
	if (!text || !text.includes("gate")) return out; // no `gate` key anywhere: nothing to read
	let d: unknown;
	try { d = parseDocument(text || "").toJS(); } catch { return out; }
	const o = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
	for (const w of [...arr(o.workflows), ...arr(o.loops)]) {
		if (!w || typeof w !== "object") continue;
		const wo = w as Record<string, unknown>;
		const id = String(wo.id ?? wo.name ?? "");
		for (const f of arr(wo.feedback)) {
			const fo = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
			if (id && typeof fo.step === "string" && typeof fo.gate === "string" && fo.gate.trim()) (out[id] ??= {})[fo.step] = fo.gate.trim();
		}
	}
	return out;
}

/** The feedback steps of the workflow that runs an experiment, in order, with
 *  their gates. Empty when the workflow declares none. */
export function experimentSteps(spec: AppSpec | null | undefined, e: MeExperiment, specText?: string): EvidenceStepSpec[] {
	const loop = experimentLoop(e);
	const wf = spec?.workflows.find((w) => w.id === loop);
	if (!wf?.feedback.length) return [];
	const fromText = specText ? gatesFromText(specText)[loop] ?? {} : {};
	return wf.feedback.map((f) => {
		const gate = gateOf(f) ?? fromText[f.step];
		// `service` rides along: the press prices a step with no rows yet from its instrument (lib/run-through).
		return { step: f.step, metrics: f.metrics, ...(gate ? { gate } : {}), ...(f.service ? { service: f.service } : {}) };
	});
}

/** The limits the experiment's workflow must stay within (its own goal's, else the app's). */
export function limitsOf(spec: AppSpec | null | undefined, e: MeExperiment): GoalLimit[] {
	const loop = experimentLoop(e);
	const wf = spec?.workflows.find((w) => w.id === loop);
	return wf?.goal?.limits?.length ? wf.goal.limits : spec?.goal?.limits ?? [];
}

const OP_WORDS: Record<GoalLimit["op"], string> = { "<=": "at most", "<": "under", ">=": "at least", ">": "over", "==": "exactly" };
/** "TTFT p99 at most 700 ms". */
export function limitWords(l: GoalLimit): string {
	const m = humanMetric(l.metric);
	return `${m.label} ${OP_WORDS[l.op]} ${fmtMetricValue(l.value, m.unit, l.metric)}`;
}
export const holds = (x: number, l: GoalLimit): boolean => l.op === "<=" ? x <= l.value : l.op === "<" ? x < l.value : l.op === ">=" ? x >= l.value : l.op === ">" ? x > l.value : x === l.value;

// ── words ────────────────────────────────────────────────────────────────

const OPS: Record<string, string> = { ">=": "≥", "<=": "≤", "==": "=", "!=": "≠" };
const KEYWORDS = new Set(["and", "or", "not", "true", "false", "in", "is"]);

/** "_is" closing a stat is in-sample ("sharpe_is" → "Sharpe in sample"), not the word "is". */
function inSampleName(name: string): string {
	return name.replace(/_is(?=_|$)/g, "_in_sample");
}

/** A gate or a reason in words: "score >= 0.5 and trades >= 30" →
 *  "Score ≥ 0.5 and trades ≥ 30"; names become labels, never snake_case. */
export function ruleInWords(expr: string): string {
	// An engine reason carries its numbers at full precision ("dsr_p 0.151779
	// >= 0.05"): three significant figures read as a number, not a log line.
	const t = (expr || "").trim().replace(/-?\d+\.\d{4,}/g, (x) => String(Number(Number(x).toPrecision(3))));
	if (!t) return "";
	let first = true;
	// "a - b" between two names is a difference: "a minus b".
	const out = t.replace(/(?<=[A-Za-z0-9_])\s+-\s+(?=[A-Za-z_])/g, " minus ").replace(/[A-Za-z_][A-Za-z0-9_.]*|>=|<=|==|!=/g, (tok) => {
		if (OPS[tok]) return OPS[tok];
		if (KEYWORDS.has(tok.toLowerCase()) || tok === "minus") { first = false; return tok.toLowerCase(); }
		// "_is" closing a stat is in-sample ("sharpe_is"), not the word "is".
		const label = humanMetric(inSampleName(tok)).label;
		// Keep an acronym's case ("SLA", "P99"); lower an ordinary word mid-sentence.
		const keep = first || /^[A-Z0-9]{2,}/.test(label);
		first = false;
		return keep ? label : label.charAt(0).toLowerCase() + label.slice(1);
	});
	return out.charAt(0).toUpperCase() + out.slice(1);
}

/** An engine's "why it didn't pass" in words. The chain engine writes each
 *  failed clause as `<expression> <value> <op> <bound>` — the fact that broke
 *  the rule ("sharpe_is - bench_sharpe_is -0.0277 < 0.1, trades 11 < 30").
 *  Read back as what it was and what it needed: "Sharpe in sample minus bench
 *  sharpe in sample −0.0277, needs ≥ 0.1; trades 11, needs ≥ 30". Anything else
 *  falls back to ruleInWords. */
const NEEDS: Record<string, string> = { "<": "≥", "<=": ">", ">": "≤", ">=": "<", "==": "≠", "!=": "=" };
export function reasonInWords(reason: string): string {
	const body = (reason || "").trim().replace(/^filtered:\s*/i, "");
	if (!body) return "";
	const clauses = body.split(/\s*[,;]\s*|\s+and\s+/);
	const re = /^(.+?)\s+(-?\d+(?:\.\d+)?(?:e-?\d+)?)\s*(<=|>=|==|!=|<|>)\s*(-?\d+(?:\.\d+)?)$/i;
	// Prose ("no data for SPY") stays as written; only a rule is reworded.
	if (!/(<=|>=|==|!=|<|>)/.test(body)) return body.charAt(0).toUpperCase() + body.slice(1);
	if (!clauses.every((c) => re.test(c))) return ruleInWords(body);
	return clauses.map((c, i) => {
		const [, lhs, v, op, bound] = c.match(re)!;
		const words = ruleInWords(lhs);
		const num = String(Number(Number(v).toPrecision(3))).replace(/^-/, "−");
		return `${i ? words.charAt(0).toLowerCase() + words.slice(1) : words} ${num}, needs ${NEEDS[op]} ${bound}`;
	}).join("; ");
}

/** A long label cut in the MIDDLE, so both the model and the setting stay
 *  readable: "0.6B · concurrency 12" not "0.6B · concurren…" ×4. */
export function middleEllipsis(s: string, max = 26): string {
	if (s.length <= max) return s;
	const head = Math.ceil((max - 1) / 2), tail = Math.floor((max - 1) / 2);
	return `${s.slice(0, head).trimEnd()}…${s.slice(s.length - tail).trimStart()}`;
}

/** Why each version stopped, in words, for the grid's foot: one line per
 *  version whose newest result at some step didn't pass. */
export function stopReasons(ev: Evidence, max = 6): string[] {
	const out: string[] = [];
	for (const v of ev.versions) {
		const row = ev.cells.get(v.id);
		if (!row) continue;
		for (const s of ev.steps) {
			const c = row.get(s.step);
			if (c?.state === "failed") { out.push(`${v.label} — ${s.label}: ${c.reason ?? "didn't pass"}`); break; }
		}
		if (out.length >= max) break;
	}
	return out;
}

/** "$3.20" · "<$0.01" · "$0" · "$1,204". */
export function usd(x: number): string {
	if (!Number.isFinite(x) || x <= 0) return "$0";
	if (x < 0.01) return "<$0.01";
	if (x >= 1000) return `$${Math.round(x).toLocaleString("en-US")}`;
	return `$${x.toFixed(2)}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ── the grid ─────────────────────────────────────────────────────────────

export type CellState = "passed" | "failed" | "measured" | "running" | "not run";

export interface EvidenceCell {
	state: CellState;
	/** The newest result's numbers. */
	metrics: Record<string, number>;
	/** The mean and count of every metric over this version's results at the step (reruns averaged): a goal limit is
	 *  judged on these, so a version is not "over" because ONE of four runs was. */
	means: Record<string, { mean: number; n: number }>;
	/** The step's key number for this version: the mean over its results. */
	value: number | null;
	/** Why it failed the gate, in words. */
	reason?: string;
	/** The card the newest result was measured on ("RTX 5080"), only when its own row says a GPU measured it. */
	gpu?: string;
	cost_usd: number;
	/** Results recorded at this step (reruns included). */
	n: number;
}

export interface EvidenceStep {
	step: string;
	/** The step in words ("Full run"). */
	label: string;
	gated: boolean;
	/** "Passes when score ≥ 0.5" — only for a gated step. */
	gateText?: string;
	/** The number its cells show, and how to read it. */
	metric: string;
	metricLabel: string;
	unit: string;
	higherIsBetter: boolean;
	runs: number;
	cost_usd: number;
	duration_s: number;
	n_passed?: number;
	n_failed?: number;
	/** A pass/fail check: gated, and every number it reported is 0 or 1
	 *  ("data_ok"). Its cells show the mark alone, and it never names a best. */
	flag?: boolean;
	/** The step's other declared metrics with a declared direction — what
	 *  decides when its key metric ties. */
	tieBreakers?: Array<{ name: string; label: string; unit: string; higherIsBetter: boolean }>;
}

export interface EvidenceNext { step: string; label: string; versions: string[]; labels: string[]; runs: number }

export interface Evidence {
	steps: EvidenceStep[];
	/** Versions in order (declared first, then any seen only in results). */
	versions: Array<{ id: string; label: string }>;
	cells: Map<string, Map<string, EvidenceCell>>;
	/** The best number at the furthest step anything (not failed) reached.
	 *  `tied`: every version showing that same number (incl. the best);
	 *  `decidedBy`: the metric that broke the tie, when one did. */
	best: { version: string; step: string; metric: string; value: number; tied?: string[]; decidedBy?: { name: string; label: string; unit: string; value: number } } | null;
	/** Versions that break a goal limit, with the reason in words
	 *  ("TTFT p99 1,398.5 ms; the limit is at most 700 ms"). Never ranked. */
	over: Map<string, string>;
	/** The limits in force, so a panel can say which ones nobody meets. */
	limits: GoalLimit[];
	/** Versions ready for the next step: they passed (or were measured at) step k
	 *  and have no result at k+1. Furthest step first. Nothing runs without a press. */
	next: EvidenceNext[];
	/** Results that name a step this workflow doesn't declare (not drawn). */
	unplaced: number;
	/** "E 06b c12 with no step" — which results weren't placed, and why. */
	unplacedNames: string[];
	/** No result rows were served: the numbers are the state's per-version means. */
	fromState: boolean;
	cost_usd: number;
}

/** Marks a stand-in row made from the state's per-version mean. */
const AGG = "__from_state";
const BOOKKEEPING = new Set(["cost_usd", "duration_s", "stage_passed"]);
const tsNum = (ts?: string): number => {
	if (!ts) return NaN;
	const n = Number(ts);
	if (Number.isFinite(n)) return n > 1e12 ? n / 1000 : n;
	return Date.parse(ts) / 1000;
};
const truthy = (v: unknown): boolean | null => {
	if (v == null || v === "") return null;
	const s = String(v).trim().toLowerCase();
	if (/^(1|true|yes|pass|passed)$/.test(s)) return true;
	if (/^(0|false|no|fail|failed|filtered)$/.test(s)) return false;
	return null;
};
/** Explicit dims.passed, else metrics.stage_passed; a row that says neither passed. */
function rowPassed(r: MeExperimentRow): boolean {
	const d = truthy(r.dims?.passed);
	if (d != null) return d;
	const m = r.metrics?.stage_passed;
	return typeof m === "number" ? m >= 1 : true;
}

export function evidenceOf(input: {
	steps: EvidenceStepSpec[];
	versions: Array<{ id: string; label?: string }>;
	rows: MeExperimentRow[];
	/** Versions with a run going or queued right now. */
	running?: Set<string>;
	/** The experiment's own metric: what an unnamed-step result is measured by. */
	metric?: string;
	higherIsBetter?: boolean;
	/** The workflow's own steps that aren't columns here (service steps before
	 *  its measurement): their results are shown on each run, not reported as
	 *  "naming no step this workflow has". */
	quietStages?: Set<string>;
	/** Per-version means the experiment state already holds (`e.variants`):
	 *  used, at the step that reports the metric, only when no result row is
	 *  served (identity returns rows only for the ledger it can read). */
	aggregates?: Record<string, { n: number; mean: number }>;
	/** The goal's limits. A version that breaks one is marked and never ranked. */
	limits?: GoalLimit[];
}): Evidence {
	const running = input.running ?? new Set<string>();
	// No feedback declared: the experiment's metric is the one step.
	const specSteps: EvidenceStepSpec[] = input.steps.length ? input.steps : [{ step: input.metric || "result", metrics: input.metric ? [{ name: input.metric }] : [] }];
	const idx = new Map(specSteps.map((s, i) => [s.step, i]));
	const staged = input.rows.some((r) => !!r.dims?.stage);
	// An app whose results name no step is measured by the step that reports its
	// metric (else the first). Once any result names a step, unnamed ones aren't guessed.
	const homeStep = Math.max(0, specSteps.findIndex((s) => !!input.metric && s.metrics.some((m) => m.name === input.metric)));
	let unplaced = 0;
	const unplacedNames: string[] = [];
	// A result that names no step, in an experiment whose others do (a version
	// run from its workflow directly, outside the chain): place it under the ONE
	// step whose declared metrics it reports. Was "not shown", which hid MLSys's
	// GPU results and left the winner simulator-only (2026-11-28 review).
	// When several steps declare some of its metrics (MLSys: Simulate and
	// Sandbox both report goodput, TTFT and meets_*), the metrics only ONE step
	// declares decide — a direct sandbox run reports energy_j_per_req, which
	// only Sandbox declares, so it belongs there (2026-11-28: its four GPU rows
	// read "No runs yet" under Sandbox while the panel showed them).
	const declaredBy = new Map<string, number[]>();
	specSteps.forEach((s, i) => { for (const m of s.metrics) declaredBy.set(m.name, [...(declaredBy.get(m.name) ?? []), i]); });
	const stepByMetric = (r: MeExperimentRow): number => {
		const keys = new Set(Object.keys(r.metrics || {}));
		const hits = specSteps.map((s, i) => (s.metrics.some((m) => keys.has(m.name)) ? i : -1)).filter((i) => i >= 0);
		if (hits.length === 1) return hits[0];
		if (hits.length < 2) return -1;
		const own = new Map<number, number>();
		for (const k of keys) { const by = declaredBy.get(k); if (by?.length === 1) own.set(by[0], (own.get(by[0]) ?? 0) + 1); }
		const ranked = [...own.entries()].sort((a, b) => b[1] - a[1]);
		return ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : -1;
	};
	const stepOf = (r: MeExperimentRow): number => {
		const st = r.dims?.stage;
		if (st) return idx.has(st) ? idx.get(st)! : -1;
		const k = Number(r.dims?.stage_index);
		if (Number.isInteger(k) && k >= 1 && k <= specSteps.length) return k - 1;
		return staged ? stepByMetric(r) : homeStep;
	};

	const rowsAt = new Map<string, MeExperimentRow[][]>();
	const sorted = [...input.rows].sort((a, b) => (tsNum(a.ts) || 0) - (tsNum(b.ts) || 0));
	for (const r of sorted) {
		if (!r.variant_id) continue;
		const k = stepOf(r);
		if (k < 0) {
			if (r.dims?.stage && input.quietStages?.has(String(r.dims.stage))) continue;
			unplaced++;
			const where = r.dims?.stage ? `at "${humanId(String(r.dims.stage))}"` : "with no step";
			const name = `${humanId(r.variant_id)} ${where}`;
			if (!unplacedNames.includes(name)) unplacedNames.push(name);
			continue;
		}
		const slots = rowsAt.get(r.variant_id) ?? specSteps.map(() => []);
		slots[k].push(r);
		rowsAt.set(r.variant_id, slots);
	}

	// No rows to place, but the state has each version's mean: one number per
	// version at the metric's step (never a pass/fail — no row says so).
	const fromState = !rowsAt.size && !!input.aggregates && !!input.metric;
	if (fromState) {
		for (const [v, a] of Object.entries(input.aggregates ?? {})) {
			if (!a || !(a.n > 0) || a.mean == null || !Number.isFinite(a.mean)) continue;
			const slots = specSteps.map(() => [] as MeExperimentRow[]);
			slots[homeStep] = Array.from({ length: a.n }, () => ({ ts: "", variant_id: v, metrics: { [input.metric!]: a.mean }, dims: { [AGG]: "1" } }));
			rowsAt.set(v, slots);
		}
	}
	const keyMetric = (s: EvidenceStepSpec, k: number): string => {
		if (input.metric && (s.metrics.some((m) => m.name === input.metric) || (!staged && k === homeStep))) return input.metric;
		if (s.metrics[0]?.name) return s.metrics[0].name;
		for (const slots of rowsAt.values()) for (const r of slots[k]) for (const key of Object.keys(r.metrics || {})) if (!BOOKKEEPING.has(key)) return key;
		return "";
	};
	const steps: EvidenceStep[] = specSteps.map((s, k) => {
		const metric = keyMetric(s, k);
		const declared = s.metrics.find((m) => m.name === metric);
		const h = metric ? humanMetric(inSampleName(metric)) : { label: "", unit: "" };
		const gate = gateOf(s);
		const higher = declared?.better ? declared.better !== "lower" : metric === input.metric ? input.higherIsBetter ?? true : true;
		const tieBreakers = s.metrics
			.filter((m) => m.name && m.name !== metric && (m.better === "higher" || m.better === "lower"))
			.map((m) => { const hm = humanMetric(inSampleName(m.name)); return { name: m.name, label: hm.label, unit: hm.unit, higherIsBetter: m.better !== "lower" }; });
		return {
			step: s.step, label: input.steps.length ? humanId(s.step) : h.label || "Result", gated: !!gate,
			...(gate ? { gateText: `Passes when ${ruleInWords(gate).replace(/^./, (c) => c.toLowerCase())}` } : {}),
			metric, metricLabel: h.label, unit: h.unit, higherIsBetter: higher,
			runs: 0, cost_usd: 0, duration_s: 0, ...(gate ? { n_passed: 0, n_failed: 0 } : {}),
			...(tieBreakers.length ? { tieBreakers } : {}),
		};
	});

	const declared = input.versions.map((v) => ({ id: v.id, label: v.label || humanId(v.id) }));
	const versions = [...declared, ...[...rowsAt.keys()].filter((id) => !declared.some((v) => v.id === id)).map((id) => ({ id, label: humanId(id) }))];

	const cells = new Map<string, Map<string, EvidenceCell>>();
	for (const v of versions) {
		const slots = rowsAt.get(v.id) ?? specSteps.map(() => []);
		const row = new Map<string, EvidenceCell>();
		let open = true; // reached: every step before passed or was measured
		specSteps.forEach((s, k) => {
			const rs = slots[k];
			const st = steps[k];
			const cost = rs.reduce((a, r) => a + (Number(r.metrics?.cost_usd) > 0 ? Number(r.metrics.cost_usd) : 0), 0);
			const dur = rs.reduce((a, r) => a + (Number(r.metrics?.duration_s) > 0 ? Number(r.metrics.duration_s) : 0), 0);
			st.runs += rs.length; st.cost_usd += cost; st.duration_s += dur;
			const vals = rs.map((r) => r.metrics?.[st.metric]).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
			const last = rs[rs.length - 1];
			let state: CellState;
			let reason: string | undefined;
			if (last) {
				const ok = rowPassed(last);
				state = last.dims?.[AGG] ? "measured" : st.gated ? (ok ? "passed" : "failed") : ok ? "measured" : "failed";
				if (state === "failed") reason = reasonInWords(String(last.dims?.reason ?? "")) || "Didn't pass — no reason recorded";
			} else {
				state = open && running.has(v.id) ? "running" : "not run";
			}
			if (st.gated && state === "passed") st.n_passed! += 1;
			if (st.gated && state === "failed") st.n_failed! += 1;
			if (state !== "passed" && state !== "measured") open = false;
			const sums: Record<string, { sum: number; n: number }> = {};
			for (const r of rs) for (const [key, x] of Object.entries(r.metrics ?? {})) {
				if (typeof x !== "number" || !Number.isFinite(x)) continue;
				const t = (sums[key] ??= { sum: 0, n: 0 });
				t.sum += x; t.n += 1;
			}
			const means = Object.fromEntries(Object.entries(sums).map(([key, t]) => [key, { mean: t.sum / t.n, n: t.n }]));
			row.set(s.step, {
				state, metrics: { ...(last?.metrics ?? {}) }, means, value: vals.length ? vals.reduce((a, x) => a + x, 0) / vals.length : null,
				...(reason ? { reason } : {}), ...(last && gpuOfRow(last) ? { gpu: gpuOfRow(last)! } : {}), cost_usd: cost, n: rs.length,
			});
		});
		cells.set(v.id, row);
	}
	// A gated step whose every number is 0 or 1 is a check ("data_ok"): "✓ 1"
	// said nothing, and "6 versions tie at Data ok 1" (cross_asset_trend,
	// 2026-11-29) blamed the metric for a pass/fail test doing its job.
	for (const st of steps) {
		if (!st.gated) continue;
		const vals = versions.map((v) => cells.get(v.id)!.get(st.step)!.value).filter((x): x is number => x != null);
		if (vals.length && vals.every((x) => x === 0 || x === 1)) st.flag = true;
	}

	// A version that breaks a goal limit is said so and left out of the ranking.
	// It reads the newest numbers at any step: a limit's metric (TTFT p99) is
	// often reported by a different step than the one the goal maximises.
	const limits = input.limits ?? [];
	const over = new Map<string, string>();
	for (const v of versions) {
		for (const l of limits) {
			let seen: number | null = null, runs = 1;
			for (let k = steps.length - 1; k >= 0 && seen == null; k--) {
				const cell = cells.get(v.id)!.get(steps[k].step)!;
				// The AVERAGE over the version's runs at the newest step that reports it (a single run: that run).
				const avg = cell.means?.[l.metric];
				const x = avg ? avg.mean : Number(cell.metrics?.[l.metric]);
				if (Number.isFinite(x)) { seen = x; runs = avg?.n ?? 1; }
			}
			if (seen == null || holds(seen, l)) continue;
			const m = humanMetric(l.metric);
			over.set(v.id, `${m.label} ${runs > 1 ? `averaged ${fmtMetricValue(seen, m.unit, l.metric)} over ${runs} runs` : fmtMetricValue(seen, m.unit, l.metric)}; the limit is ${limitWords(l)}`);
			break;
		}
	}

	let best: Evidence["best"] = null;
	for (let k = steps.length - 1; k >= 0 && !best; k--) {
		const st = steps[k];
		if (st.flag) continue;
		for (const v of versions) {
			const c = cells.get(v.id)!.get(st.step)!;
			if (c.value == null || c.state === "failed" || over.has(v.id)) continue;
			if (!best || (st.higherIsBetter ? c.value > best.value : c.value < best.value)) best = { version: v.id, step: st.step, metric: st.metric, value: c.value };
		}
	}
	// A tie is a tie as the reader sees it: the same number at the shown
	// precision (MLSys 9.2: 8 of 14 designs saturate at 22.4 tok/s, so "best"
	// was an arbitrary pick). The step's next declared metric decides, when one
	// separates them; otherwise the words say the metric can't tell them apart.
	if (best) {
		const b = best;
		const st = steps.find((x) => x.step === b.step)!;
		const shown = (x: number) => fmtMetricValue(x, st.unit, st.metric);
		const tied = versions.filter((v) => {
			const c = cells.get(v.id)!.get(b.step)!;
			return c.value != null && c.state !== "failed" && !over.has(v.id) && shown(c.value) === shown(b.value);
		}).map((v) => v.id);
		if (tied.length > 1) {
			b.tied = tied;
			// Each tie-break keeps only the versions that share the best value, and
			// the next one looks at those alone. (It used to go back to the whole
			// tie, so TPOT p99 chose among all 7 when three had tied on TTFT p99.)
			let pool = tied;
			for (const tb of st.tieBreakers ?? []) {
				const vals = pool
					.map((id) => ({ id, x: Number(cells.get(id)!.get(b.step)!.metrics?.[tb.name]) }))
					.filter((o) => Number.isFinite(o.x));
				if (vals.length < 2) continue;
				const pickBest = vals.reduce((a, o) => (tb.higherIsBetter ? (o.x > a.x ? o : a) : (o.x < a.x ? o : a)));
				const fmt = (x: number) => fmtMetricValue(x, tb.unit, tb.name);
				const level = vals.filter((o) => fmt(o.x) === fmt(pickBest.x)).map((o) => o.id);
				if (level.length > 1) { pool = level; continue; }
				b.version = pickBest.id;
				b.decidedBy = { name: tb.name, label: tb.label, unit: tb.unit, value: pickBest.x };
				break;
			}
			// Still level after every metric: tied, not a pick. The versions left
			// in the pool are the ones nothing could tell apart.
			if (!b.decidedBy) b.tied = pool;
		}
	}

	const next: EvidenceNext[] = [];
	for (let k = steps.length - 2; k >= 0; k--) {
		const ready = versions.filter((v) => {
			const c = cells.get(v.id)!;
			const here = c.get(steps[k].step)!.state;
			return (here === "passed" || here === "measured") && c.get(steps[k + 1].step)!.state === "not run";
		});
		if (ready.length) next.push({ step: steps[k + 1].step, label: steps[k + 1].label, versions: ready.map((v) => v.id), labels: ready.map((v) => v.label), runs: ready.length });
	}

	return { steps, versions, cells, best, over, limits, next, unplaced, unplacedNames, fromState, cost_usd: steps.reduce((a, s) => a + s.cost_usd, 0) };
}

// ── what the grid says ──────────────────────────────────────────────────

/** A cell's number as written: "1.42", "812 ms", "—". */
export function cellValue(c: EvidenceCell, s: EvidenceStep): string {
	if (s.flag) return "";
	return c.value == null ? "—" : fmtMetricValue(c.value, s.unit, s.metric);
}

/** A cell in a sentence (its tooltip and aria-label): "Full run: didn't pass —
 *  Score 0.21 < 0.5", "Sandbox: not run yet". */
export function cellWords(c: EvidenceCell, s: EvidenceStep): string {
	const num = c.value != null && s.metricLabel && !s.flag ? `${s.metricLabel} ${cellValue(c, s)}` : "";
	const runs = c.n > 1 ? ` (${c.n} results)` : "";
	switch (c.state) {
		case "passed": return `${s.label}: passed${num ? ` — ${num}` : ""}${runs}`;
		case "failed": return `${s.label}: didn't pass — ${c.reason}${runs}`;
		case "measured": return `${s.label}: ${num || "measured"}${runs}`;
		case "running": return `${s.label}: running now`;
		default: return `${s.label}: not run yet`;
	}
}

/** A step's footer: "12 runs · $0.40" — "results" when the numbers came
 *  from the state's means (a result isn't always its own run). */
export function stepFootWords(s: EvidenceStep, fromState = false, L: AppWords = NORMAL_WORDS): string {
	if (!s.runs) return fromState ? "No results yet" : `No ${L.many("run")} yet`;
	const parts = [fromState ? plural(s.runs, "result") : L.n(s.runs, "run")];
	if (s.cost_usd > 0) parts.push(usd(s.cost_usd));
	return parts.join(" · ");
}

/** "3 of 12 passed" for a gated step that has results; "" otherwise. */
export function stepPassWords(s: EvidenceStep): string {
	if (!s.gated) return "";
	const done = (s.n_passed ?? 0) + (s.n_failed ?? 0);
	return done ? `${s.n_passed} of ${done} passed` : "";
}

/** The one button: "Run the 3 ready versions through Sandbox (about 3 runs)". */
export function nextWords(n: EvidenceNext, L: AppWords = NORMAL_WORDS): string {
	const who = n.runs === 1 ? `Run ${n.labels[0]}` : `Run the ${n.runs} ready ${L.many("version")}`;
	return `${who} through ${n.label} (about ${L.n(n.runs, "run")})`;
}

/** Versions with a run going or queued for this experiment, from the app's queue. */
export function runningVersions(rows: Array<{ experiment_id?: string | null; state: string; variant_id?: string | null; branch_label?: string | null }>, experimentId: string): Set<string> {
	const out = new Set<string>();
	for (const r of rows) {
		if (r.experiment_id !== experimentId) continue;
		if (!/^(queued|pending|waiting|running|claimed|dispatched|started|in_progress)$/i.test(r.state || "")) continue;
		const v = r.variant_id || r.branch_label;
		if (v) out.add(v);
	}
	return out;
}

/** "Best so far: A — Held out score 0.7 at Stress test" (the step is named only
 *  when there is more than one). "" when nothing has a number yet. */
export function bestWords(ev: Evidence, L: AppWords = NORMAL_WORDS): string {
	const b = ev.best;
	if (!b) return "";
	const st = ev.steps.find((s) => s.step === b.step)!;
	const label = ev.versions.find((v) => v.id === b.version)?.label ?? humanId(b.version);
	const num = `${st.metricLabel} ${fmtMetricValue(b.value, st.unit, st.metric)}`;
	const at = ev.steps.length > 1 ? ` at ${st.label}` : "";
	const others = (b.tied?.length ?? 1) - 1;
	if (others > 0 && b.decidedBy) {
		return `Best so far: ${label} — ${num}${at}, tied with ${others} other${others === 1 ? "" : "s"}; `
			+ `${b.decidedBy.label} decides (${fmtMetricValue(b.decidedBy.value, b.decidedBy.unit, b.decidedBy.name)})`;
	}
	if (others > 0) {
		return `${others + 1} ${L.many("version")} tie at ${num}${at} — it can't tell them apart. Add a metric that can, or a harder test.`;
	}
	return `Best so far: ${label} — ${num}${at}`;
}

// ── One answer (the experiment panel, 2026-12-07, operator: "the experiment
// panel is still too complex" → "One answer only") ─────────────────────────

export interface AnswerRow { id: string; label: string; value: string; mark: "best" | "tied" | "over limit" | "failed" | "run failed" | "running" | "not run" | ""; why?: string;
	/** The value is from an earlier step than the answer's ("Simulate"): not ranked with the rest. */
	earlier?: string;
	/** The number at the answering step (not an earlier step's): what a long list is ranked by. */
	n?: number;
	/** The card its number at the answering step was measured on ("RTX 5080"): drawn as a small "Measured on" badge. */
	gpu?: string }
export interface Answer {
	/** The column of names: the shared setting ("Max concurrency"), else "Version". */
	header: string;
	/** The column of numbers ("Goodput"). */
	metricLabel: string;
	higherIsBetter: boolean;
	/** "8 leads — 22.4 tok/s"; "" before any result. */
	lead: string;
	/** "tied with 16 and 32; TPOT p99 decides (34.9 ms)". */
	why: string;
	rows: AnswerRow[];
	/** "12 runs · $0.02". */
	foot: string;
}

const andList = (xs: string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The experiment's answer in one line, and one row per version: its number at
 *  the step that answers, a star on the best, a cross where it stopped. Labels
 *  New experiment wrote ("Max concurrency = 8") shorten to the value under one
 *  header. `decided`: its success criteria are met ("wins", not "leads"). */
/** A failed run's reason, short: "at Simulate — non-continuous execution requires max_concurrency=1" from
 *  "Stage 5 (simulate) failed: the module exited with code 2: UNSUPPORTED…: HTTP 422: …: <the service's words>". */
export function runFailureWords(reason: string): string {
	const r = (reason || "").trim();
	const stage = /^Stage \d+ \(([^)]+)\) failed:\s*/.exec(r);
	const rest = stage ? r.slice(stage[0].length) : r;
	const last = rest.split(/:\s+/).map((x) => x.trim()).filter(Boolean).pop() ?? "";
	const words = last.length > 160 ? `${last.slice(0, 157)}…` : last;
	return [stage ? `at ${humanId(stage[1])}` : "", words].filter(Boolean).join(" — ");
}

/**
 * `runFailed`: versions whose latest run failed before recording a result, with
 * the run's reason (the runs feed; 2026-12-09, a version the simulator refused
 * showed only "—" and the panel went on to "compare them").
 */
export function answerOf(ev: Evidence, decided = false, runFailed?: ReadonlyMap<string, string>, L: AppWords = NORMAL_WORDS): Answer {
	const st = ev.steps.find((s) => s.step === ev.best?.step) ?? [...ev.steps].reverse().find((s) => !s.flag) ?? ev.steps[0];
	const pairs = ev.versions.map((v) => /^(.{1,32}?) = (.+)$/.exec(v.label));
	const shared = pairs.every((p) => p && p[1] === pairs[0]![1]) && pairs.length > 0;
	const short = new Map(ev.versions.map((v, i) => [v.id, shared ? pairs[i]![2] : v.label]));
	const rows: AnswerRow[] = ev.versions.map((v) => {
		const cells = ev.cells.get(v.id);
		const at = st ? cells?.get(st.step) : undefined;
		// Not at the answering step yet: its number at the furthest earlier step, named.
		const k = st ? ev.steps.indexOf(st) : -1;
		const prev = at?.value == null && k > 0
			? ev.steps.slice(0, k).reverse().map((s) => ({ s, c: cells?.get(s.step) })).find((x) => x.c?.value != null && !x.s.flag) : undefined;
		const value = at && st && at.value != null ? cellValue(at, st) : prev ? cellValue(prev.c!, prev.s) : "—";
		const failed = ev.steps.map((s) => ({ s, c: cells?.get(s.step) })).find((x) => x.c?.state === "failed");
		const running = ev.steps.some((s) => cells?.get(s.step)?.state === "running");
		const broke = value === "—" && !failed && !running ? runFailed?.get(v.id) : undefined;
		const overWhy = ev.over.get(v.id);
		const stillTied = !!ev.best && !ev.best.decidedBy && (ev.best.tied?.length ?? 0) > 1 && ev.best.tied!.includes(v.id);
		const mark: AnswerRow["mark"] = failed ? "failed" : running ? "running" : broke != null ? "run failed" : overWhy ? "over limit" : stillTied ? "tied" : ev.best?.version === v.id ? "best" : value === "—" ? "not run" : "";
		return { id: v.id, label: short.get(v.id) ?? v.label, value, mark, ...(!prev && at?.value != null ? { n: at.value } : {}), ...(prev ? { earlier: prev.s.label } : {}),
			...(!prev && at?.gpu ? { gpu: at.gpu } : {}),
			...(failed ? { why: `didn't pass ${failed.s.label}${failed.c?.reason ? ` — ${failed.c.reason}` : ""}` } : {}),
			...(broke != null ? { why: `its ${L.one("run")} failed ${runFailureWords(broke)}`.trim() } : {}),
			...(!failed && broke == null && overWhy ? { why: overWhy } : {}) };
	});
	let lead = "", why = "";
	const b = ev.best;
	if (b && st) {
		const num = fmtMetricValue(b.value, st.unit, st.metric);
		const others = (b.tied ?? [b.version]).filter((x) => x !== b.version);
		if (others.length && !b.decidedBy) {
			const all = b.tied ?? [b.version, ...others];
			lead = `${all.length} ${L.many("version")} tie at ${num}`;
			why = `${andList(all.map((x) => short.get(x) ?? humanId(x)))}; nothing tells them apart yet`;
		} else {
			lead = `${short.get(b.version) ?? humanId(b.version)} ${decided ? "wins" : "leads"} — ${num}`;
			if (others.length && b.decidedBy) {
				why = `tied with ${andList(others.map((x) => short.get(x) ?? humanId(x)))}; ${b.decidedBy.label} decides (${fmtMetricValue(b.decidedBy.value, b.decidedBy.unit, b.decidedBy.name)})`;
			}
		}
	}
	if (!b && ev.over.size) {
		lead = `No ${L.one("version")} is within the limit yet`;
		why = `${andList(ev.limits.map(limitWords))}; ${ev.over.size === 1 ? `1 ${L.one("version")} is` : `${ev.over.size} ${L.many("version")} are`} over it`;
	} else if (b && ev.over.size) {
		why = [why, `${ev.over.size === 1 ? `1 ${L.one("version")} is` : `${ev.over.size} ${L.many("version")} are`} over the limit and not ranked`].filter(Boolean).join("; ");
	}
	const runs = ev.steps.reduce((n, s) => n + s.runs, 0);
	const cost = ev.steps.reduce((n, s) => n + s.cost_usd, 0);
	const foot = !runs ? (ev.fromState ? "No results yet" : `No ${L.many("run")} yet`) : [ev.fromState ? plural(runs, "result") : L.n(runs, "run"), ...(cost > 0 ? [usd(cost)] : [])].join(" · ");
	const metricLabel = (st?.metricLabel || st?.label || "") + (ev.steps.length > 1 && st ? ` at ${st.label}` : "");
	return { header: shared ? pairs[0]![1] : L.One("version"), metricLabel, higherIsBetter: st?.higherIsBetter ?? true, lead, why, rows, foot };
}

/**
 * How far each version got, from its ledger rows, for a version that has no
 * result at the experiment's own metric yet (a gated chain records that only at
 * its last step). "no results yet" / "not run yet" sat beside a grid full of
 * its rows (round 10, 2026-11-28). The furthest declared step with a row wins;
 * its gate verdict says passed / stopped, an ungated step says measured.
 */
export function versionProgress(rows: MeExperimentRow[] | null | undefined, stepIds: string[]): Map<string, { text: string; tag: "stopped" | "passed" | "measured"; step: string }> {
	const out = new Map<string, { text: string; tag: "stopped" | "passed" | "measured"; step: string }>();
	const order = new Map(stepIds.map((s, i) => [s, i]));
	const best = new Map<string, { k: number; row: MeExperimentRow }>();
	for (const r of rows || []) {
		const v = r.variant_id;
		const st = r.dims?.stage;
		if (!v || !st || !order.has(st)) continue;
		const k = order.get(st)!;
		const cur = best.get(v);
		if (!cur || k > cur.k || (k === cur.k && String(r.ts) >= String(cur.row.ts))) best.set(v, { k, row: r });
	}
	for (const [v, { row }] of best) {
		const step = row.dims!.stage!;
		const label = humanId(step);
		const p = row.dims?.passed;
		const tag = p === "0" ? "stopped" : p === "1" ? "passed" : "measured";
		out.set(v, { step, tag, text: tag === "stopped" ? `Stopped at ${label}` : tag === "passed" ? `Passed ${label}` : `Measured at ${label}` });
	}
	return out;
}
