/**
 * The goal landscape: a workflow's experiment runs in 3D, with its goal in view
 * (2026-12-13, operator: "the workflow panel needs to show a plotting of different
 * experiments, with different dimensions … like t-SNE … but should still have the
 * workflow goal in mind"; picked "Goal landscape", one point per run).
 *
 * - The FLOOR places each run by its setup: every setting any of the workflow's
 *   experiments varies is a dimension (numbers scaled, choices one-hot), projected
 *   to 2D by metric MDS (SMACOF from a PCA start): distances between setups kept, so
 *   each experiment's setting runs out from the shared base in its own direction. Not
 *   t-SNE/UMAP: a workflow has tens of runs, where those are unstable (a new picture
 *   per seed); this is deterministic. Runs of one version share a setup, so they sit
 *   in a small spiral round it.
 * - The HEIGHT is the goal's metric, turned so UP IS BETTER (a lower-is-better TTFT
 *   puts its fastest runs highest).
 * - The PLANE is the goal's line (its target, else a limit on that metric): runs
 *   above it meet the goal.
 *
 * Pure and tested; drawing is `GoalLandscape.tsx`.
 */
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import type { GoalLimit } from "@/lib/app-spec";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import { limitsMeet } from "@/lib/goal-limits";
import { humanMetric } from "@/lib/run-answer";
import { measuredByWords, rowMeasuredBy, type MeasuredBy } from "@/lib/measured-by";
import { humanId } from "@/lib/research-map";

export interface LandscapeGoalIn {
	statement?: string; metric?: string; better?: "higher" | "lower";
	limits?: Array<{ metric: string; op: string; value: number }>; target?: number;
}

export interface LandscapeGoal {
	metric: string;
	better: "higher" | "lower";
	/** The goal's line on that metric (target, else a limit), or null when it names none. */
	line: number | null;
	/** ALL the goal's limits (on any metric): a run that breaks one does not meet the goal, whatever its height. */
	limits?: GoalLimit[];
}

export interface LandscapeRun {
	/** The run's dir id (`cycle_ts`), which opens its run panel. Unique only within one workflow and experiment: runs
	 *  started in the same second share it, so a key needs `exp` too (`runKey`). */
	id: string;
	exp: string;
	/** The workflow that ran it (its rows' `dims.chain`), when it differs from the one now holding its experiment: an
	 *  experiment moved between workflows keeps its runs, which still open under the workflow that ran them. */
	loop?: string;
	version: string;
	metrics: Record<string, number>;
	settings: Record<string, string | number>;
	/** The last step's gate said it passed (true), didn't (false), or didn't say (null). */
	passed: boolean | null;
	/** What each measurement in the run reported, by what measured it (`measured-by`): a GPU check run can carry a
	 *  simulated TTFT AND one measured on the GPU, and `metrics` keeps only the later. Absent when no row says. */
	measured?: Array<{ by: MeasuredBy; metrics: Record<string, number> }>;
	/** On a surface: what measured the value it stands at (null: not said). */
	by?: MeasuredBy | null;
}

export interface LandscapePoint extends LandscapeRun {
	/** Floor position, each in [-1, 1]. */
	fx: number; fy: number;
	/** Height in [0, 1]; up is better. */
	h: number;
	value: number;
	/** Meets the goal's line (null: the goal names no line). */
	meets: boolean | null;
}

export interface Landscape {
	goal: LandscapeGoal;
	points: LandscapePoint[];
	/** The plane's height in [0, 1], or null. */
	lineH: number | null;
	lo: number; hi: number;
	best: string | null;
	/** What "meets the goal" was judged by: the goal's line (and its limits too), else the goal's limits on the run's
	 *  own numbers, else the run's own constraints flag (`meets_constraints`, an app's own check) when the goal names
	 *  no limit the run measured, or nothing. */
	meetsBy: "line" | "limits" | "constraints" | null;
	/** The settings the floor is made of, in words order ("serving.max_concurrency", "gpu", …). */
	dims: string[];
}

/** The metric a goal's SENTENCE names, among the runs' own numbers: "Most goodput that meets the SLA" → goodput_tok_s
 *  (its label "Goodput" is in the sentence; the plainest key wins over measured_/simulated_ copies). Among several
 *  named, one the experiments themselves score (`prefer`) wins, then the one named FIRST: "Most goodput … on each
 *  GPU" is about goodput, not `gpu_s` (label "GPU", seconds) — which drew GPU check's plot as all zeros (2026-12-13). */
export function statementMetric(statement: string | undefined, keys: string[], prefer: string[] = []): string | null {
	const text = ` ${(statement || "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
	if (!text.trim()) return null;
	const hits = keys.flatMap((k) => {
		const label = humanMetric(k).label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
		const at = label.length >= 3 ? text.indexOf(` ${label} `) : -1;
		return at >= 0 ? [{ k, at }] : [];
	});
	const rank = (h: { k: string; at: number }) => (prefer.includes(h.k) ? 0 : 1);
	hits.sort((a, b) => rank(a) - rank(b) || a.at - b.at || a.k.length - b.k.length || a.k.localeCompare(b.k));
	return hits[0]?.k ?? null;
}

/** Which way a goal's sentence wants a metric: "most / highest / maximise" up, "least / lowest / minimise" down. */
function statementWay(statement: string | undefined): "higher" | "lower" | null {
	const t = (statement || "").toLowerCase();
	if (/\b(least|lowest|minimi[sz]e|fewest|smallest|cheapest|fastest)\b/.test(t)) return "lower";
	if (/\b(most|highest|maximi[sz]e|largest|more)\b/.test(t)) return "higher";
	return null;
}

/** The metric the landscape stands on, which way is better, and the goal's line on it. A goal that names a metric
 *  wins; else its first limit's; else the one its sentence names among the runs' numbers (`keys`); else the
 *  experiments' own metric. */
export function landscapeGoal(goal: LandscapeGoalIn | null | undefined, exps: MeExperiment[], keys: string[] = []): LandscapeGoal | null {
	const lim = goal?.limits ?? [];
	const expMetric = exps.map((e) => e.metric?.name || e.metric_name).find(Boolean) || "";
	const said = !goal?.metric && !lim.length ? statementMetric(goal?.statement, keys, exps.map((e) => e.metric?.name || e.metric_name || "").filter(Boolean)) : null;
	const metric = goal?.metric || lim[0]?.metric || said || expMetric;
	if (!metric) return null;
	const limOn = lim.find((l) => l.metric === metric);
	const expOn = exps.find((e) => (e.metric?.name || e.metric_name) === metric);
	const unitWay: "higher" | "lower" = /(^|_)(ms|s|cost|usd|energy|j)(_|$)/.test(metric) ? "lower" : "higher";
	const better: "higher" | "lower" = goal?.better
		?? (limOn ? (limOn.op.startsWith("<") ? "lower" : "higher") : undefined)
		?? (said ? statementWay(goal?.statement) ?? unitWay : undefined)
		?? (expOn ? ((expOn.metric?.higher_is_better ?? expOn.higher_is_better) === false ? "lower" : "higher") : unitWay);
	const line = goal?.metric === metric && goal.target != null && Number.isFinite(goal.target) ? goal.target
		: limOn && Number.isFinite(limOn.value) ? limOn.value : null;
	return { metric, better, line, ...(lim.length ? { limits: lim.map((l) => ({ metric: l.metric, op: l.op as GoalLimit["op"], value: l.value })) } : {}) };
}

/** One rule for "this run meets the goal", for the landscape and its meshes alike: the goal's line (when it has one)
 *  AND every goal limit the run measured; with neither, the run's own `meets_constraints` flag, if it carries one.
 *  `by` says which of the three decided, for the words ("meets the goal's limits" is not "passes its own check"). */
function meetsRule(goal: LandscapeGoal, line: number | null, better: "higher" | "lower", runs: LandscapeRun[]): {
	meets: (r: LandscapeRun, v: number) => boolean | null; by: "line" | "limits" | "constraints" | null;
} {
	const limOf = (r: LandscapeRun) => (goal.limits?.length ? limitsMeet(goal.limits, r.metrics) : null);
	const byLimits = line == null && runs.some((r) => limOf(r) != null);
	const byFlag = line == null && !byLimits && runs.some((r) => Number.isFinite(r.metrics.meets_constraints));
	const meets = (r: LandscapeRun, v: number): boolean | null => {
		const l = limOf(r);
		if (line != null) {
			const on = better === "lower" ? v <= line : v >= line;
			return l === false ? false : on;
		}
		if (l != null) return l;
		return byFlag && Number.isFinite(r.metrics.meets_constraints) ? r.metrics.meets_constraints >= 1 : null;
	};
	return { meets, by: line != null ? "line" : byLimits ? "limits" : byFlag ? "constraints" : null };
}

/** An arm's settings as flat key → value (numbers kept as numbers): `{overrides: {"serving.max_concurrency": 4}}` → `{"serving.max_concurrency": 4}`. */
export function armSettings(arm: Record<string, unknown> | undefined): Record<string, string | number> {
	const out: Record<string, string | number> = {};
	const put = (k: string, v: unknown) => {
		if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
		else if (typeof v === "string" || typeof v === "boolean") out[k] = String(v);
		else if (Array.isArray(v)) out[k] = v.map(String).join(",");
		else if (v && typeof v === "object") for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) put(k === "overrides" || k === "setup" || k === "inputs" ? k2 : `${k}.${k2}`, v2);
	};
	for (const [k, v] of Object.entries(arm || {})) {
		if (["id", "description", "about", "title", "arm", "label"].includes(k)) continue;
		put(k, v);
	}
	return out;
}

/** One experiment's runs from its result rows: a run writes a row per step, merged here (later steps win). `stages`
 *  (`measured-by stageSources`) says which steps the spec knows as the simulator or a GPU; each run keeps what each
 *  kind of measurement reported (`measured`), so the simulated and the GPU number of one run both stay. */
export function runsFromRows(e: MeExperiment, rows: MeExperimentRow[], stages: Record<string, MeasuredBy> = {}): LandscapeRun[] {
	const arms = new Map((e.arms ?? []).map((a) => [a.id, a as Record<string, unknown>]));
	const byRun = new Map<string, MeExperimentRow[]>();
	for (const r of rows) {
		const id = r.cycle_ts || r.ts;
		if (!id) continue;
		const list = byRun.get(id);
		if (list) list.push(r); else byRun.set(id, [r]);
	}
	const out: LandscapeRun[] = [];
	for (const [id, list] of byRun) {
		list.sort((a, b) => (Number(a.dims?.stage_index) || 0) - (Number(b.dims?.stage_index) || 0));
		const metrics: Record<string, number> = {};
		const bySource = new Map<MeasuredBy, Record<string, number>>();
		for (const r of list) {
			const by = rowMeasuredBy(r, stages);
			const own = by ? bySource.get(by) ?? {} : null;
			for (const [k, v] of Object.entries(r.metrics || {})) if (Number.isFinite(v)) { metrics[k] = v; if (own) own[k] = v; }
			if (by && own && Object.keys(own).length) bySource.set(by, own);
		}
		const last = list[list.length - 1];
		const p = last.dims?.passed;
		const version = list.find((r) => r.variant_id)?.variant_id || "";
		const chain = list.map((r) => r.dims?.chain).find((c): c is string => typeof c === "string" && c !== "");
		const measured = [...bySource.entries()].map(([by, m]) => ({ by, metrics: m }));
		out.push({ id, exp: e.id, ...(chain ? { loop: chain } : {}), version, metrics, settings: armSettings(arms.get(version)), passed: p === "1" ? true : p === "0" ? false : null, ...(measured.length ? { measured } : {}) });
	}
	return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Room at a plot's top-left for the 3D | All settings toggle, which floats there (2026-12-14, operator: "3d/all
 *  settings tag can be placed on top of the 3d plot" → "Overlay, plot's top-left"), in viewBox units. */
export const TOGGLE_ROOM = 26;

/** The toggle's room in viewBox units, from its drawn size in pixels. The plot's units scale with its width, so at
 *  390 px a unit is under a pixel and 26 units no longer cleared the 24 px toggle: the height title sat under it
 *  (2026-12-14, `qlab/r185.mjs`). Never less than `TOGGLE_ROOM` tall or 112 wide. */
export function toggleRoom(toggle: { w: number; h: number } | null, plotPx: number, w: number): { w: number; h: number } {
	if (!toggle || !(plotPx > 0) || !(toggle.h > 0)) return { w: 112, h: TOGGLE_ROOM };
	const k = w / plotPx;
	return { w: Math.max(112, Math.ceil(toggle.w * k + 2)), h: Math.max(TOGGLE_ROOM, Math.ceil(toggle.h * k + 2)) };
}

/** Which of one axis's tick labels to draw so no two sit closer than `gap` (their y, in plot units): the two ends
 *  first, then the rest bottom to top. Two GPU choices one step apart overlapped on a 390 px All settings view
 *  (2026-12-14, `qlab/r185.mjs`); the tick marks stay, only the words thin out. */
export function spacedTicks(ys: number[], gap = 9): Set<number> {
	const idx = ys.map((y, i) => ({ y, i })).sort((a, b) => b.y - a.y);
	const order = idx.length > 1 ? [idx[0], idx[idx.length - 1], ...idx.slice(1, -1)] : idx;
	const kept: number[] = []; const out = new Set<number>();
	for (const { y, i } of order) if (kept.every((k) => Math.abs(k - y) >= gap)) { kept.push(y); out.add(i); }
	return out;
}

/** A label slid sideways so its estimated box stays inside a plot `w` wide: a floor setting's name by a side wall
 *  ran off the edge at 390 px ("Chunked prefill tokens", 2026-12-14). */
export function keepInside<L extends PlotLabel>(l: L, w: number, charW = 5.6, edge = 3): L {
	const tw = l.text.length * charW;
	const left = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - tw : l.x - tw / 2;
	const shift = left < edge ? edge - left : left + tw > w - edge ? w - edge - (left + tw) : 0;
	return shift ? { ...l, x: l.x + shift } : l;
}

/** Where a hover card of `card` size goes beside a point, in px inside a plot box `box` (all in the same px): right of
 *  and below the point by default, flipped to its left when it would pass the right edge, above when it would pass
 *  the bottom, then clamped so the whole card stays inside the box (never up over the pickers above the plot). A card
 *  wider or taller than the box sticks to its top-left. (R15, 2026-12-16: the card ran off the panel's edge.) */
export function placeTip(pt: { x: number; y: number }, box: { w: number; h: number }, card: { w: number; h: number }, gap = 10, edge = 2): { left: number; top: number } {
	let left = pt.x + gap;
	if (left + card.w > box.w - edge) left = pt.x - gap - card.w;
	let top = pt.y + gap;
	if (top + card.h > box.h - edge) top = pt.y - gap - card.h;
	left = Math.max(edge, Math.min(left, box.w - card.w - edge));
	top = Math.max(edge, Math.min(top, box.h - card.h - edge));
	return { left, top };
}

/** A run's key: its id is a start time to the second, so two experiments' runs can share it (2026-12-14: with the
 *  workflows of My Serving Lab merged, React kept stale dots and stems when two keys collided). */
export const runKey = (r: { exp: string; id: string }) => `${r.exp}:${r.id}`;

/** The first two principal components of `X` (rows = runs), by power iteration — deterministic, signs fixed. */
function pca2(X: number[][]): Array<[number, number]> {
	const n = X.length, d = X[0]?.length ?? 0;
	if (!n || !d) return X.map(() => [0, 0]);
	const mean = Array.from({ length: d }, (_, j) => X.reduce((s, r) => s + r[j], 0) / n);
	const C = X.map((r) => r.map((v, j) => v - mean[j]));
	const cov = Array.from({ length: d }, (_, a) => Array.from({ length: d }, (_, b) => C.reduce((s, r) => s + r[a] * r[b], 0) / Math.max(1, n - 1)));
	const comps: number[][] = [];
	const M = cov.map((r) => r.slice());
	for (let c = 0; c < 2; c++) {
		let v = Array.from({ length: d }, (_, j) => 1 / Math.sqrt(d) + j * 1e-3);
		let lambda = 0;
		for (let it = 0; it < 200; it++) {
			const w = M.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
			const norm = Math.hypot(...w);
			if (norm < 1e-12) { lambda = 0; break; }
			v = w.map((x) => x / norm); lambda = norm;
		}
		if (lambda < 1e-9) { comps.push(new Array(d).fill(0)); continue; }
		// Fix the sign: the largest entry is positive, so the picture doesn't flip between renders.
		let big = 0; v.forEach((x, j) => { if (Math.abs(x) > Math.abs(v[big])) big = j; });
		if (v[big] < 0) v = v.map((x) => -x);
		comps.push(v);
		for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) M[a][b] -= lambda * v[a] * v[b];
	}
	return C.map((r) => [r.reduce((s, x, j) => s + x * comps[0][j], 0), r.reduce((s, x, j) => s + x * comps[1][j], 0)]);
}

/** Metric MDS (SMACOF, Guttman transform) from a starting layout: 2D positions whose distances match `D`. Unlike
 *  PCA, which keeps the two strongest directions and flattens the rest onto the centre, this lays settings that
 *  different experiments vary along different directions — each experiment an arm out from the shared base.
 *  Deterministic: the start is PCA plus a fixed nudge. */
function smacof(D: number[][], start: Array<[number, number]>, iters = 300): Array<[number, number]> {
	const n = D.length;
	let Y = start.map(([a, b], i) => [a + 1e-3 * Math.cos(i * 2.39996), b + 1e-3 * Math.sin(i * 2.39996)] as [number, number]);
	for (let it = 0; it < iters; it++) {
		const next = Y.map(() => [0, 0] as [number, number]);
		for (let i = 0; i < n; i++) {
			let bii = 0;
			for (let j = 0; j < n; j++) {
				if (i === j) continue;
				const d = Math.hypot(Y[i][0] - Y[j][0], Y[i][1] - Y[j][1]);
				const b = d > 1e-12 ? -D[i][j] / d : 0;
				bii -= b;
				next[i][0] += b * Y[j][0]; next[i][1] += b * Y[j][1];
			}
			next[i][0] = (next[i][0] + bii * Y[i][0]) / n; next[i][1] = (next[i][1] + bii * Y[i][1]) / n;
		}
		Y = next;
	}
	return Y;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Lay the runs out: floor by setup (PCA), height by the goal's metric (up = better), the goal's plane. */
export function layoutLandscape(runs: LandscapeRun[], goal: LandscapeGoal): Landscape {
	const usable = runs.filter((r) => Number.isFinite(r.metrics[goal.metric]));
	// Dimensions: each setting key; numbers scaled to [0, 1] (log when they span ≥ 8×), choices one-hot.
	const keys = [...new Set(usable.flatMap((r) => Object.keys(r.settings)))].sort();
	const cols: Array<(r: LandscapeRun) => number> = [];
	for (const k of keys) {
		const vals = usable.map((r) => r.settings[k]).filter((v) => v !== undefined);
		if (vals.length && vals.every((v) => typeof v === "number")) {
			const nums = vals as number[];
			const logIt = nums.every((x) => x > 0) && Math.max(...nums) / Math.min(...nums) >= 8;
			const f = (x: number) => (logIt ? Math.log2(x) : x);
			const lo = Math.min(...nums.map(f)), hi = Math.max(...nums.map(f));
			const mid = (lo + hi) / 2;
			cols.push((r) => { const v = r.settings[k]; return typeof v === "number" && hi > lo ? (f(v) - lo) / (hi - lo) : hi > lo ? (mid - lo) / (hi - lo) : 0; });
		} else {
			for (const c of [...new Set(vals.map(String))].sort()) cols.push((r) => (r.settings[k] !== undefined && String(r.settings[k]) === c ? 1 : 0));
		}
	}
	// Lay out each distinct SETUP once (runs of a version share one), then the runs round it.
	const vecs = usable.map((r) => cols.map((f) => f(r)));
	const setupKey = vecs.map((v) => v.map((x) => x.toFixed(4)).join(","));
	const setups = [...new Set(setupKey)];
	const setupVec = setups.map((k) => vecs[setupKey.indexOf(k)]);
	let setupPos = pca2(setupVec);
	if (setups.length > 2 && setups.length <= 400) {
		const D = setupVec.map((a) => setupVec.map((b) => Math.hypot(...a.map((x, j) => x - b[j]))));
		setupPos = smacof(D, setupPos);
	}
	const cx = setupPos.reduce((s, [a]) => s + a, 0) / Math.max(1, setupPos.length), cy = setupPos.reduce((s, [, b]) => s + b, 0) / Math.max(1, setupPos.length);
	setupPos = setupPos.map(([a, b]) => [a - cx, b - cy]);
	const proj = setupKey.map((k) => setupPos[setups.indexOf(k)]);
	const span = Math.max(1e-9, ...proj.flatMap(([a, b]) => [Math.abs(a), Math.abs(b)]));
	// Runs of one version share a setup: a small golden-angle spiral round it, in run order.
	const seen = new Map<string, number>();
	const values = usable.map((r) => r.metrics[goal.metric]);
	const all = goal.line != null ? [...values, goal.line] : values;
	const lo = all.length ? Math.min(...all) : 0, hi = all.length ? Math.max(...all) : 1;
	const up = (v: number) => (hi > lo ? (goal.better === "lower" ? (hi - v) / (hi - lo) : (v - lo) / (hi - lo)) : 0.5);
	// The goal's own limits decide who meets it; a run's own constraints flag only when the goal names no limit it measured.
	const { meets: meetsRun, by: meetsBy } = meetsRule(goal, goal.line, goal.better, usable);
	const points: LandscapePoint[] = usable.map((r, i) => {
		const key = `${r.exp}\u0000${r.version}`;
		const k = seen.get(key) ?? 0; seen.set(key, k + 1);
		const rad = k ? 0.07 * Math.sqrt(k) : 0;
		const [a, b] = proj[i];
		const value = r.metrics[goal.metric];
		return { ...r, fx: Math.max(-1.1, Math.min(1.1, (a / span) * 0.85 + rad * Math.cos(k * GOLDEN))), fy: Math.max(-1.1, Math.min(1.1, (b / span) * 0.85 + rad * Math.sin(k * GOLDEN))), h: up(value), value, meets: meetsRun(r, value) };
	});
	// The best is the highest run that meets the goal ("most goodput that meets the SLA"); with none meeting it, the highest.
	const pool = points.some((p) => p.meets) ? points.filter((p) => p.meets) : points;
	let best: LandscapePoint | null = null;
	for (const p of pool) if (!best || p.h > best.h) best = p;
	return { goal, points, lineH: goal.line != null ? up(goal.line) : null, lo, hi, best: best?.id ?? null,
		meetsBy, dims: keys };
}

/**
 * Meshes over the settings the user picks (2026-12-13, operator: "the experiments are optimizing one or two
 * dimensions, and the workflow is an aggregate of the experiments … let user pick one or two experiment dimensions
 * and show a mesh (or two, depending on if these dimension metrics are the same or not)"; "use two axes for these
 * dimensions, and the 3rd one for the one or two meshes"). The floor's axes ARE the picked settings, ticked at the
 * values runs tried; height is each experiment's own metric, up is better. Experiments that score the same metric
 * share one mesh; a second metric gets a second mesh on its own scale (more than two: the rest are named, not drawn).
 */
export const BASE_TICK = "default";

export interface DimOption {
	key: string;
	/** The experiments that vary it, in the workflow's order. */
	exps: string[];
	/** Runs of those experiments. */
	runs: number;
}

/** Each experiment's varied settings: keys whose value differs between its runs (a run without the key ran the workflow's own value). */
export function variedByExp(runs: LandscapeRun[]): Map<string, string[]> {
	const byExp = new Map<string, LandscapeRun[]>();
	for (const r of runs) byExp.set(r.exp, [...(byExp.get(r.exp) ?? []), r]);
	const out = new Map<string, string[]>();
	for (const [exp, list] of byExp) {
		const keys = [...new Set(list.flatMap((r) => Object.keys(r.settings)))].sort();
		out.set(exp, keys.filter((k) => new Set(list.map((r) => String(r.settings[k] ?? BASE_TICK))).size > 1));
	}
	return out;
}

/** The settings a user can put on an axis: every one an experiment varies, the most-run first. */
export function landscapeDims(exps: Array<{ id: string }>, runs: LandscapeRun[]): DimOption[] {
	const varied = variedByExp(runs);
	const order = new Map(exps.map((e, i) => [e.id, i]));
	const dims = new Map<string, DimOption>();
	for (const [exp, keys] of varied) for (const k of keys) {
		const d = dims.get(k) ?? { key: k, exps: [], runs: 0 };
		d.exps.push(exp); d.runs += runs.filter((r) => r.exp === exp).length;
		dims.set(k, d);
	}
	for (const d of dims.values()) d.exps.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
	return [...dims.values()].sort((a, b) => b.runs - a.runs || a.key.localeCompare(b.key));
}

/** The first pick: the settings of the most-run experiment (one or two), else the top one or two. Keeps a still-valid `kept`. */
export function defaultPick(dims: DimOption[], runs: LandscapeRun[], kept?: string[] | null): string[] {
	const have = new Set(dims.map((d) => d.key));
	const ok = (kept ?? []).filter((k) => have.has(k)).slice(0, 2);
	if (ok.length) return ok;
	const varied = variedByExp(runs);
	const n = new Map<string, number>();
	for (const r of runs) n.set(r.exp, (n.get(r.exp) ?? 0) + 1);
	const top = [...varied.entries()].filter(([, k]) => k.length).sort((a, b) => (n.get(b[0]) ?? 0) - (n.get(a[0]) ?? 0))[0];
	return top ? top[1].slice(0, 2) : dims.slice(0, 2).map((d) => d.key);
}

export interface MeshAxis { key: string; ticks: Array<string | number>; }
export interface MeshCell { i: number; j: number; value: number; n: number; h: number }
export interface Mesh {
	metric: string; better: "higher" | "lower";
	/** What measured its runs: the simulator, a GPU, or not said (null). */
	by: MeasuredBy | null;
	/** The experiments it is drawn from. */
	exps: string[];
	lo: number; hi: number;
	/** The goal's line, on the goal's metric only. */
	line: number | null; lineH: number | null;
	cells: MeshCell[];
	/** One per run, at its cell (a small spiral when several share it); fx/fy in [-1, 1], h on this mesh's scale. */
	points: LandscapePoint[];
	best: string | null;
	meetsBy: "line" | "limits" | "constraints" | null;
}
/** The third setting (2026-12-14, operator approved "A + C"): held at ONE of its values, chosen on a slider. */
export interface MeshSlice { key: string; value?: string | number | null }
export interface MeshPlot {
	x: MeshAxis; y: MeshAxis | null;
	/** The third setting: its values over every run drawn at any of them, the one shown (`at`), and how many runs stand
	 *  at each value (`runs`, by tick). Null when none is picked. */
	z: (MeshAxis & { at: string | number; runs: number[] }) | null;
	meshes: Mesh[];
	/** Surfaces of picked experiments not drawn (past two): their metric and what measured them. */
	dropped: Array<{ metric: string; by: MeasuredBy | null }>;
	/** The surfaces (drawn or not) come from more than one kind of measurement, so each says which. */
	mixed: boolean;
	/** Experiments with runs that vary none of the picked settings. */
	notShown: string[];
}

export function axisFor(key: string, runs: LandscapeRun[]): MeshAxis {
	const vals = [...new Set(runs.map((r) => r.settings[key] ?? BASE_TICK))];
	const base = vals.includes(BASE_TICK);
	const nums = vals.filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
	const strs = vals.filter((v): v is string => typeof v === "string" && v !== BASE_TICK).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
	return { key, ticks: [...(base ? [BASE_TICK] : []), ...nums, ...strs] };
}
const tickAt = (ax: MeshAxis, r: LandscapeRun) => ax.ticks.indexOf(r.settings[ax.key] ?? BASE_TICK);
const place = (i: number, n: number) => (n <= 1 ? 0 : -1 + (2 * i) / (n - 1));

/** The experiment's own metric and its way; one without a metric stands on the goal's. */
function expMetric(e: MeExperiment | undefined, goal: LandscapeGoal): { metric: string; better: "higher" | "lower" } {
	const m = e?.metric?.name || e?.metric_name || goal.metric;
	if (m === goal.metric) return { metric: m, better: goal.better };
	const hib = e?.metric?.higher_is_better ?? e?.higher_is_better;
	return { metric: m, better: hib === false ? "lower" : hib === true ? "higher" : /(^|_)(ms|s|cost|usd|energy|j)(_|$)/.test(m) ? "lower" : "higher" };
}

/** `slice` = the third setting and the value it is held at: only runs at that value draw (a run without the key stands
 *  at `BASE_TICK`), but the axes, the surfaces chosen and each surface's height scale are worked out over EVERY value,
 *  so nothing jumps and heights compare as the slider moves. No value, or one it never took: the value most runs stand at. */
export function layoutMeshes(runs: LandscapeRun[], exps: MeExperiment[], goal: LandscapeGoal, pick: string[], slice?: MeshSlice | null): MeshPlot | null {
	const keys = pick.filter(Boolean).slice(0, 2);
	if (!keys.length) return null;
	const third = slice?.key && !keys.includes(slice.key) ? slice.key : null;
	// The third setting counts as on the floor: a run changing it is this surface's, at its value.
	const onFloor = third ? [...keys, third] : keys;
	const varied = variedByExp(runs);
	const inPick = (exp: string) => (varied.get(exp) ?? []).some((k) => keys.includes(k));
	const byId = new Map(exps.map((e) => [e.id, e]));
	const withRuns = [...new Set(runs.map((r) => r.exp))];
	const picked = withRuns.filter(inPick);
	const notShown = withRuns.filter((e) => !inPick(e));
	// One experiment may hold every pair of settings (operator 2026-12-14: one experiment, any two settings picked).
	// Its runs that also change a setting off the floor aren't this surface's — they'd pile into the default row. So
	// where an experiment has runs changing only picked settings, only those draw; else (a 2-setting grid seen along
	// one of them) its runs that change a picked setting, averaged over the other, as before.
	const sets = (r: LandscapeRun) => (varied.get(r.exp) ?? []).filter((k) => r.settings[k] !== undefined);
	const offFloor = (r: LandscapeRun) => sets(r).some((k) => !onFloor.includes(k));
	const touches = (r: LandscapeRun) => sets(r).some((k) => keys.includes(k));
	const strictExp = new Set(runs.filter((r) => !offFloor(r) && touches(r)).map((r) => r.exp));
	const drawable = (r: LandscapeRun) => (strictExp.has(r.exp) ? !offFloor(r) : touches(r) || !offFloor(r));
	// Group the picked experiments' runs by the metric they score AND what measured it (2026-12-14: a simulated TTFT
	// and one measured on a GPU never share a surface); the goal's metric first, then the most-run.
	type Group = { metric: string; better: "higher" | "lower"; by: MeasuredBy | null; exps: string[]; runs: LandscapeRun[] };
	const groups = new Map<string, Group>();
	for (const r of runs) {
		if (!picked.includes(r.exp) || !drawable(r)) continue;
		const m = expMetric(byId.get(r.exp), goal);
		// Each measurement that reported the metric stands the run on its own surface; a run no row places stays as one.
		const said = (r.measured ?? []).filter((s) => Number.isFinite(s.metrics[m.metric]));
		const takes: LandscapeRun[] = said.length ? said.map((s) => ({ ...r, metrics: { ...r.metrics, ...s.metrics }, by: s.by }))
			: Number.isFinite(r.metrics[m.metric]) ? [{ ...r, by: null }] : [];
		for (const t of takes) {
			const key = `${m.metric}\u0000${t.by ?? ""}`;
			const g = groups.get(key) ?? { ...m, by: t.by ?? null, exps: [], runs: [] };
			if (!g.exps.includes(r.exp)) g.exps.push(r.exp);
			g.runs.push(t); groups.set(key, g);
		}
	}
	const order = new Map(picked.map((id, i) => [id, i]));
	for (const g of groups.values()) g.exps.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
	const srcRank = (b: MeasuredBy | null) => (b === "sim" ? 0 : b === null ? 1 : 2);
	const ordered = [...groups.values()]
		.sort((a, b) => Number(b.metric === goal.metric) - Number(a.metric === goal.metric) || b.runs.length - a.runs.length || a.metric.localeCompare(b.metric) || srcRank(a.by) - srcRank(b.by));
	// A metric measured both ways draws both its surfaces, first (operator: "separate plotting" — the simulator beside
	// the GPU is what a GPU grid is for): the earliest such metric in that order, so the goal's when it has both.
	const twin = ordered.find((g) => ordered.some((h) => h !== g && h.metric === g.metric))?.metric;
	if (twin) ordered.sort((a, b) => Number(b.metric === twin) - Number(a.metric === twin));
	const mixed = new Set(ordered.map((g) => g.by)).size > 1;
	const drawn = ordered.slice(0, 2);
	const dropped = ordered.slice(2).map((g) => ({ metric: g.metric, by: g.by }));
	const all = drawn.flatMap((g) => g.runs);
	if (!all.length) return { x: { key: keys[0], ticks: [] }, y: null, z: null, meshes: [], dropped, mixed, notShown };
	const x = axisFor(keys[0], all), y = keys[1] ? axisFor(keys[1], all) : null;
	let z: MeshPlot["z"] = null;
	if (third) {
		const ax = axisFor(third, all);
		const want = slice?.value;
		const ids = ax.ticks.map(() => new Set<string>());
		for (const r of all) ids[tickAt(ax, r)]?.add(r.id);
		const counts = ids.map((s) => s.size);
		const most = counts.reduce((bi, c, i) => (c > counts[bi] ? i : bi), 0);
		const at = ax.ticks.find((t) => want != null && String(t) === String(want)) ?? ax.ticks[most];
		z = { ...ax, at, runs: counts };
	}
	const atSlice = (r: LandscapeRun) => !z || String(r.settings[z.key] ?? BASE_TICK) === String(z.at);
	const meshes = drawn.map((g): Mesh => {
		const usable = g.runs.filter(atSlice);
		// Surfaces of ONE metric (simulated and on a GPU) share a scale, so their heights read against each other.
		const values = drawn.filter((h) => h.metric === g.metric).flatMap((h) => h.runs.map((r) => r.metrics[g.metric]));
		const line = g.metric === goal.metric ? goal.line : null;
		const span = line != null ? [...values, line] : values;
		const lo = Math.min(...span), hi = Math.max(...span);
		const up = (v: number) => (hi > lo ? (g.better === "lower" ? (hi - v) / (hi - lo) : (v - lo) / (hi - lo)) : 0.5);
		const { meets, by: meetsBy } = meetsRule(goal, line, g.better, g.runs);
		const cellRuns = new Map<string, LandscapeRun[]>();
		for (const r of usable) { const k = `${tickAt(x, r)},${y ? tickAt(y, r) : 0}`; cellRuns.set(k, [...(cellRuns.get(k) ?? []), r]); }
		const cells: MeshCell[] = [...cellRuns.entries()].map(([k, list]) => {
			const [i, j] = k.split(",").map(Number);
			const value = list.reduce((s, r) => s + r.metrics[g.metric], 0) / list.length;
			return { i, j, value, n: list.length, h: up(value) };
		}).sort((a, b) => a.i - b.i || a.j - b.j);
		const points: LandscapePoint[] = [];
		for (const list of cellRuns.values()) list.forEach((r, k) => {
			const i = tickAt(x, r), j = y ? tickAt(y, r) : 0;
			const rad = k ? 0.05 * Math.sqrt(k) : 0;
			const value = r.metrics[g.metric];
			points.push({ ...r, fx: place(i, x.ticks.length) + rad * Math.cos(k * GOLDEN), fy: place(j, y?.ticks.length ?? 1) + rad * Math.sin(k * GOLDEN), h: up(value), value, meets: meets(r, value) });
		});
		const pool = points.some((p) => p.meets) ? points.filter((p) => p.meets) : points;
		let best: LandscapePoint | null = null;
		for (const p of pool) if (!best || p.h > best.h) best = p;
		return { metric: g.metric, better: g.better, by: g.by, exps: g.exps, lo, hi, line, lineH: line != null ? up(line) : null, cells, points, best: best?.id ?? null,
			meetsBy };
	});
	return { x, y, z, meshes, dropped, mixed, notShown };
}

/** A surface's name in words: "TTFT p99", and when the plot mixes measurements, "TTFT p99, simulated". */
export function surfaceName(metric: string, by: MeasuredBy | null, mixed: boolean): string {
	const label = humanMetric(metric).label;
	return mixed ? `${label}, ${measuredByWords(by)}` : label;
}

/** A setting's name in words: "serving.chunked_prefill_tokens" → "Chunked prefill tokens". */
export const dimName = (key: string) => humanId(key.replace(/^.*\./, ""));

/** A tick's number: three figures at most, the unit said once in the axis title. */
export function tickNum(v: number): string {
	const a = Math.abs(v);
	const t = a >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
	return t.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** The height axis's ticks: four evenly spaced, but never one number four times. When every point has the same
 *  value (a simulator's goodput) the axis has no span: ONE tick at mid-height, where the points sit (R15 UI/UX 10:
 *  the Y axis read 22.4 / 22.4 / 22.4 / 22.4). Ticks whose words repeat are dropped, first kept. */
export function heightTicks(lo: number, hi: number, better: "higher" | "lower"): Array<{ t: number; v: number; text: string }> {
	if (!(hi > lo)) return Number.isFinite(lo) ? [{ t: 0.5, v: lo, text: tickNum(lo) }] : [];
	const top = better === "lower" ? lo : hi, bottom = better === "lower" ? hi : lo;
	const out: Array<{ t: number; v: number; text: string }> = [];
	for (const t of [0, 1 / 3, 2 / 3, 1]) {
		const v = bottom + t * (top - bottom), text = tickNum(v);
		if (!out.some((x) => x.text === text)) out.push({ t, v, text });
	}
	return out;
}

/** What a run that left a setting alone ran with, when the workflow doesn't say the value (2026-12-15, operator: "it is
 *  unclear what \"default\" is"): the setting wasn't set, so the workflow's own value (e.g. its design's) applied. */
export const UNSET_WORDS = "not set";

/** A setting value as a tick: numbers short, words cut, a setting left alone said so ("not set"). */
export function tickWords(v: string | number): string {
	if (v === BASE_TICK) return UNSET_WORDS;
	if (typeof v === "number") return tickNum(v);
	return v.length > 10 ? `${v.slice(0, 9)}…` : v;
}

/** The third setting's value in words: "Chunked prefill tokens = 1024", "Chunked prefill tokens not set (the workflow's own)". */
export function sliceWords(key: string, v: string | number): string {
	return v === BASE_TICK ? `${dimName(key)} ${UNSET_WORDS} (the workflow's own)` : `${dimName(key)} = ${String(v)}`;
}

/** The values a workflow itself sets, keyed as `armSettings` keys a version's: its inputs, then each step's and each
 *  measurement's fixed inputs (a `{{ … }}` reference is not a value). */
export function workflowSettings(wf: { inputs?: Record<string, unknown> | null; steps?: Array<{ inputs?: Record<string, unknown> | null }>; feedback?: Array<{ inputs?: Record<string, unknown> | null }> }): Record<string, string | number> {
	const out: Record<string, string | number> = {};
	const parse = (v: unknown) => { if (typeof v !== "string" || !/^\s*\{/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };
	for (const src of [...(wf.steps ?? []).map((s) => s.inputs), ...(wf.feedback ?? []).map((f) => f.inputs), wf.inputs]) {
		const flat = armSettings(Object.fromEntries(Object.entries(src ?? {}).map(([k, v]) => [k, parse(v)])));
		for (const [k, v] of Object.entries(flat)) if (!(typeof v === "string" && v.includes("{{"))) out[k] = v;
	}
	return out;
}

/** Runs with each setting a version left alone filled from what the workflow sets (`workflowSettings`): a run that kept
 *  the workflow's RTX 5080 stands at "RTX 5080", beside the versions that chose it, not at a separate "not set".
 *  Only keys some run sets are filled; a value the workflow doesn't say stays unset. */
export function withWorkflowSettings(runs: LandscapeRun[], base: Record<string, string | number>): LandscapeRun[] {
	const keys = new Set(runs.flatMap((r) => Object.keys(r.settings)));
	const fill = Object.entries(base).filter(([k]) => keys.has(k));
	if (!fill.length) return runs;
	return runs.map((r) => (fill.every(([k]) => k in r.settings) ? r : { ...r, settings: { ...Object.fromEntries(fill), ...r.settings } }));
}

/** The third setting kept from a browser's pick (its third entry): still a setting experiments vary, and not on the floor. */
export function keptThird(dims: DimOption[], pick: string[], kept?: string | null): string | null {
	return kept && !pick.includes(kept) && dims.some((d) => d.key === kept) ? kept : null;
}

/** A cell's floor place, each in [-1, 1]. */
export function cellPlace(plot: MeshPlot, i: number, j: number): [number, number] {
	return [place(i, plot.x.ticks.length), place(j, plot.y?.ticks.length ?? 1)];
}

/**
 * Which of a plot's labels to draw so none overlaps another (2026-12-13, operator: "optimize layout using playwright":
 * floor ticks sat on the height axis's lowest label at the corners). Greedy by priority (lower first): a label that
 * would touch one already kept is left out. Boxes are estimated from the text (`charW` per character, `h` tall, the
 * baseline at `y`), in the plot's own units.
 */
export interface PlotLabel { id: string; x: number; y: number; anchor: "start" | "middle" | "end"; text: string; prio: number }
export function declutter(labels: PlotLabel[], charW = 5.6, h = 10, gap = 1): Set<string> {
	const box = (l: PlotLabel) => {
		const w = l.text.length * charW;
		const left = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
		return { l: left - gap, r: left + w + gap, t: l.y - h * 0.8 - gap, b: l.y + h * 0.2 + gap };
	};
	const kept: Array<ReturnType<typeof box>> = [];
	const out = new Set<string>();
	for (const l of [...labels].sort((a, b) => a.prio - b.prio)) {
		const b = box(l);
		if (kept.some((k) => b.l < k.r && k.l < b.r && b.t < k.b && k.t < b.b)) continue;
		kept.push(b); out.add(l.id);
	}
	return out;
}

/** Literal classes [fill, outline, background, left border] per hue and step (Tailwind finds only literal names). */
const SHADE_CLASSES: Record<string, Record<number, readonly [string, string, string, string]>> = {
	lagoon: { 300: ["fill-lagoon-300", "stroke-lagoon-300", "bg-lagoon-300", "border-l-lagoon-300"], 400: ["fill-lagoon-400", "stroke-lagoon-400", "bg-lagoon-400", "border-l-lagoon-400"], 500: ["fill-lagoon-500", "stroke-lagoon-500", "bg-lagoon-500", "border-l-lagoon-500"], 600: ["fill-lagoon-600", "stroke-lagoon-600", "bg-lagoon-600", "border-l-lagoon-600"], 700: ["fill-lagoon-700", "stroke-lagoon-700", "bg-lagoon-700", "border-l-lagoon-700"], 800: ["fill-lagoon-800", "stroke-lagoon-800", "bg-lagoon-800", "border-l-lagoon-800"] },
	gold: { 300: ["fill-gold-300", "stroke-gold-300", "bg-gold-300", "border-l-gold-300"], 400: ["fill-gold-400", "stroke-gold-400", "bg-gold-400", "border-l-gold-400"], 500: ["fill-gold-500", "stroke-gold-500", "bg-gold-500", "border-l-gold-500"], 600: ["fill-gold-600", "stroke-gold-600", "bg-gold-600", "border-l-gold-600"], 700: ["fill-gold-700", "stroke-gold-700", "bg-gold-700", "border-l-gold-700"], 800: ["fill-gold-800", "stroke-gold-800", "bg-gold-800", "border-l-gold-800"] },
	plum: { 300: ["fill-plum-300", "stroke-plum-300", "bg-plum-300", "border-l-plum-300"], 400: ["fill-plum-400", "stroke-plum-400", "bg-plum-400", "border-l-plum-400"], 500: ["fill-plum-500", "stroke-plum-500", "bg-plum-500", "border-l-plum-500"], 600: ["fill-plum-600", "stroke-plum-600", "bg-plum-600", "border-l-plum-600"], 700: ["fill-plum-700", "stroke-plum-700", "bg-plum-700", "border-l-plum-700"], 800: ["fill-plum-800", "stroke-plum-800", "bg-plum-800", "border-l-plum-800"] },
	ink: { 300: ["fill-ink-300", "stroke-ink-300", "bg-ink-300", "border-l-ink-300"], 400: ["fill-ink-400", "stroke-ink-400", "bg-ink-400", "border-l-ink-400"], 500: ["fill-ink-500", "stroke-ink-500", "bg-ink-500", "border-l-ink-500"], 600: ["fill-ink-600", "stroke-ink-600", "bg-ink-600", "border-l-ink-600"], 700: ["fill-ink-700", "stroke-ink-700", "bg-ink-700", "border-l-ink-700"], 800: ["fill-ink-800", "stroke-ink-800", "bg-ink-800", "border-l-ink-800"] },
};
const SHADE_STEPS = [300, 400, 500, 600, 700, 800];

/**
 * The shades `n` experiments wear inside their branch's hue (2026-12-13, operator: "the color coding of the dots can
 * align with the selected workflow subtree?" — the map paints a branch one hue, from its top workflow). The first
 * experiment takes the branch's own step; each next one the step farthest from those taken (ties: the darker, which reads better on the floor), so neighbours differ
 * most. `fill` is the swatch's fill class (`fill-gold-500`); null = an unknown hue (the caller falls back).
 */
export interface Shade { fill: string; line: string; bar: string; border: string }
export function branchShades(fill: string | null | undefined, n: number): Shade[] | null {
	const m = /^fill-([a-z]+)-(\d+)$/.exec(fill ?? "");
	const table = m ? SHADE_CLASSES[m[1]] : undefined;
	if (!m || !table) return null;
	const base = Number(m[2]);
	const order: number[] = [SHADE_STEPS.reduce((a, s) => (Math.abs(s - base) < Math.abs(a - base) ? s : a), SHADE_STEPS[0])];
	const gap = (x: number) => Math.min(...order.map((o) => Math.abs(o - x)));
	while (order.length < SHADE_STEPS.length) order.push(SHADE_STEPS.filter((s) => !order.includes(s)).reduce((a, s) => (gap(s) >= gap(a) ? s : a)));
	return Array.from({ length: n }, (_, i) => { const [f, l, b, e] = table[order[i % order.length]]; return { fill: f, line: l, bar: b, border: e }; });
}

/** The hue a second surface wears beside each branch hue: far from it on the wheel, and never the goal plane's gold. */
const SECOND_HUE: Record<string, string> = { lagoon: "plum", gold: "lagoon", plum: "lagoon", ink: "lagoon" };

/**
 * The colours of two surfaces (2026-12-13, operator: "3d plot if two metrics, use 2 colors"): the first metric's surface
 * and its runs keep the branch's own colour, the second gets another hue (`SECOND_HUE`), so the two read apart at a
 * glance — shades of one hue didn't. One surface (or none): null, and each experiment keeps its shade.
 */
export function surfaceShades(fill: string | null | undefined, n: number): Shade[] | null {
	if (n < 2) return null;
	const m = /^fill-([a-z]+)-(\d+)$/.exec(fill ?? "");
	const hue = m && SHADE_CLASSES[m[1]] ? m[1] : "lagoon";
	const step = m && SHADE_CLASSES[m[1]] ? SHADE_STEPS.reduce((a, s) => (Math.abs(s - Number(m[2])) < Math.abs(a - Number(m[2])) ? s : a), SHADE_STEPS[0]) : 600;
	const pick = (h: string, st: number): Shade => { const [f, l, b, e] = SHADE_CLASSES[h][st]; return { fill: f, line: l, bar: b, border: e }; };
	return [pick(hue, step), pick(SECOND_HUE[hue] ?? "plum", 600)];
}

/**
 * The colours of a plot's surfaces (2026-12-14): as `surfaceShades`, but a surface measured on a GPU beside a simulated
 * one always wears the second hue, so "the GPU" is one colour wherever it is drawn. One surface: null.
 */
export function meshShades(fill: string | null | undefined, meshes: Array<{ by?: MeasuredBy | null }>): Shade[] | null {
	const two = surfaceShades(fill, meshes.length);
	if (!two) return null;
	return meshes[0]?.by === "gpu" && meshes[1]?.by !== "gpu" ? [two[1], two[0]] : two;
}

/**
 * Each experiment's place among its workflow's experiments (the workflow it runs: `dispatch.loop`, else its first
 * loop), in the app's list order — the index into `branchShades`. The map's experiment nodes and the workflow panel's
 * goal landscape both read it, so a node and its dots wear the same shade (2026-12-13, operator: "the graph nodes
 * color didn't change, need to align with the 3d plot color").
 */
export function experimentShadeSlots(exps: Array<{ id: string; dispatch?: { loop?: string } | null; loops?: string[] | null }>): Map<string, { i: number; n: number; loop: string }> {
	const byLoop = new Map<string, string[]>();
	for (const e of exps) { const l = e.dispatch?.loop || e.loops?.[0] || ""; byLoop.set(l, [...(byLoop.get(l) ?? []), e.id]); }
	const out = new Map<string, { i: number; n: number; loop: string }>();
	for (const [loop, ids] of byLoop) ids.forEach((id, i) => out.set(id, { i, n: ids.length, loop }));
	return out;
}

/**
 * Every run across every setting at once (2026-12-14, operator approved "A + C" → C: "All settings"): parallel
 * coordinates, one vertical axis per setting the experiments vary (`landscapeDims` order) and the goal's metric last.
 * A number axis is linear, or log when its values span more than 20×; a choice axis spaces its values evenly; a run
 * without the setting stands at "not set" (the bottom). The metric axis puts better at the top, as the 3D plot does.
 * A run measured both ways (simulated and on a GPU) is two lines, one per measurement. Positions are 0 (bottom) to 1.
 */
export interface ParTick { v: string | number; t: number }
export interface ParAxis {
	key: string;
	kind: "number" | "choice" | "metric";
	log: boolean;
	ticks: ParTick[];
	/** The metric axis only: which way is better (better is at the top). */
	better?: "higher" | "lower";
}
export interface ParLine {
	/** Unique per line: the run id, and what measured it. */
	key: string;
	id: string; exp: string; loop?: string; version: string; by: MeasuredBy | null;
	settings: Record<string, string | number>;
	value: number;
	/** Each axis's place, in `axes` order, 0 bottom → 1 top. */
	ts: number[];
	/** How good its number is among these runs: 0 worst → 1 best (its place on the metric axis). */
	good: number;
}
export interface ParallelPlot {
	axes: ParAxis[];
	lines: ParLine[];
	/** Both simulated and GPU lines are drawn, so each must say which it is. */
	mixed: boolean;
	/** Runs left out because they don't report the goal's metric. */
	without: number;
}

const PAR_BASE_GAP = 0.18;

/** Evenly thinned to at most `n` (keeping both ends). */
function thin<T>(xs: T[], n: number): T[] {
	if (xs.length <= n) return xs;
	return Array.from({ length: n }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (n - 1))]);
}

function numScale(nums: number[]) {
	const lo = Math.min(...nums), hi = Math.max(...nums);
	const log = lo > 0 && hi / lo > 20;
	const f = (v: number) => (log ? Math.log10(v) : v);
	const a = f(lo), b = f(hi);
	return { log, lo, hi, to: (v: number) => (b > a ? (f(v) - a) / (b - a) : 0.5), from: (t: number) => (log ? 10 ** (a + t * (b - a)) : a + t * (b - a)) };
}

export function layoutParallel(runs: LandscapeRun[], exps: Array<{ id: string }>, goal: LandscapeGoal): ParallelPlot {
	// One line per measurement that reported the goal's metric; a run no row places stays one line.
	const takes: LandscapeRun[] = [];
	let without = 0;
	for (const r of runs) {
		const said = (r.measured ?? []).filter((s) => Number.isFinite(s.metrics[goal.metric]));
		if (said.length) for (const s of said) takes.push({ ...r, metrics: { ...r.metrics, ...s.metrics }, by: s.by });
		else if (Number.isFinite(r.metrics[goal.metric])) takes.push({ ...r, by: null });
		else without++;
	}
	const keys = landscapeDims(exps, runs).map((d) => d.key);
	const place: Array<(r: LandscapeRun) => number> = [];
	const axes: ParAxis[] = keys.map((key) => {
		const vals = takes.map((r) => r.settings[key] ?? BASE_TICK);
		const base = vals.includes(BASE_TICK);
		const rest = [...new Set(vals.filter((v) => v !== BASE_TICK))];
		if (rest.length && rest.every((v) => typeof v === "number")) {
			const nums = (rest as number[]).sort((a, b) => a - b);
			const sc = numScale(nums);
			const at = (v: string | number) => (v === BASE_TICK || typeof v !== "number" ? 0 : base ? PAR_BASE_GAP + (1 - PAR_BASE_GAP) * sc.to(v) : sc.to(v));
			place.push((r) => at(r.settings[key] ?? BASE_TICK));
			return { key, kind: "number", log: sc.log, ticks: [...(base ? [BASE_TICK] : []), ...thin(nums, 6)].map((v) => ({ v, t: at(v) })) };
		}
		const cats = [...(base ? [BASE_TICK] : []), ...rest.map(String).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))];
		const at = (v: string | number) => { const i = cats.indexOf(String(v)); return cats.length <= 1 ? 0.5 : Math.max(0, i) / (cats.length - 1); };
		place.push((r) => at(r.settings[key] ?? BASE_TICK));
		return { key, kind: "choice", log: false, ticks: cats.map((v) => ({ v, t: at(v) })) };
	});
	const values = takes.map((r) => r.metrics[goal.metric]);
	const span = goal.line != null ? [...values, goal.line] : values;
	const sc = span.length ? numScale(span) : null;
	const up = (v: number) => (!sc ? 0.5 : goal.better === "lower" ? 1 - sc.to(v) : sc.to(v));
	if (sc) axes.push({ key: goal.metric, kind: "metric", log: sc.log, better: goal.better,
		ticks: [0, 1 / 3, 2 / 3, 1].map((t) => ({ v: sc.from(goal.better === "lower" ? 1 - t : t), t })) });
	const lines: ParLine[] = takes.map((r) => {
		const value = r.metrics[goal.metric];
		const good = up(value);
		return { key: `${runKey(r)}:${r.by ?? ""}`, id: r.id, exp: r.exp, ...(r.loop ? { loop: r.loop } : {}), version: r.version, by: r.by ?? null, settings: r.settings, value, ts: [...place.map((f) => f(r)), good], good };
	});
	return { axes: sc ? axes : [], lines, mixed: new Set(lines.map((l) => l.by)).size > 1, without };
}

/** A brush: the part of one axis kept, as [low, high] in 0..1 (either order). */
export type ParBrush = readonly [number, number];
/** Whether a line passes every brush (`brushes[i]` is axis i's, or null). A choice's value sits exactly on its tick, so
 *  the edges are kept with a little give. */
export function inBrushes(line: Pick<ParLine, "ts">, brushes: Array<ParBrush | null | undefined>): boolean {
	return brushes.every((b, i) => !b || (line.ts[i] >= Math.min(b[0], b[1]) - 1e-6 && line.ts[i] <= Math.max(b[0], b[1]) + 1e-6));
}

/** The colour step of a line by how good it is: 0 (worst, lightest) … steps-1 (best, darkest). */
export function goodStep(good: number, steps = 5): number {
	return Math.max(0, Math.min(steps - 1, Math.round(good * (steps - 1))));
}

/** A sequential ramp in the branch's hue, light (worst) to dark (best), as stroke classes; lagoon when the hue is unknown. */
export function rampLines(fill: string | null | undefined): string[] {
	const m = /^fill-([a-z]+)-(\d+)$/.exec(fill ?? "");
	const hue = m && SHADE_CLASSES[m[1]] ? m[1] : "lagoon";
	return [400, 500, 600, 700, 800].map((st) => SHADE_CLASSES[hue][st][1]);
}

/**
 * Where the axes' titles go so none overlaps another (2026-12-14: eight settings on a phone-wide plot ran their names
 * together). Each title starts at its own axis (so it reads as that axis's), kept inside [0, W]; in one row if they all
 * fit, else every second (or third) title a row higher. A title that still can't fit is cut to the room it has
 * (`width` below its own). `xs` = the axes' places, `widths` = each title's estimated width; returns per title its left
 * edge, row and width.
 */
export function placeTitles(xs: number[], widths: number[], W: number, maxRows = 3, gap = 4): { rows: number; at: Array<{ left: number; row: number; width: number }> } {
	const stride = xs.length > 1 ? xs[1] - xs[0] : W;
	for (let rows = 1; ; rows++) {
		const last = rows >= maxRows;
		const right = new Array(rows).fill(-Infinity);
		let fits = true;
		const at = xs.map((x, i) => {
			const row = i % rows;
			let width = last ? Math.min(widths[i], rows * stride - gap) : widths[i];
			let left = Math.max(1, Math.min(W - 1 - width, x - 3));
			if (left < right[row] + gap) { left = right[row] + gap; fits = false; }
			if (left + width > W - 1) { width = Math.max(0, W - 1 - left); fits = false; }
			if (width < widths[i]) fits = false;
			right[row] = left + width;
			return { left, row, width };
		});
		if (fits || last) return { rows, at };
	}
}

/** What the goal plot says when none of its experiments' runs has the number it plots. The workflow's own latest run
 *  (`lastScore`, the words its status line carries: "Profit $14.96") is named, so the panel's head and its body read
 *  the same runs: 2026-12-20 onboarding pass, "Profit $14.96" in the head sat over "No runs with Net realized yet",
 *  and "Score 81.2" over "No runs with Score yet" — the head reads the workflow's own runs, the plot only its
 *  experiments' versions. */
export function landscapeEmptyWords(metricLabel: string, lastScore?: string | null, L: AppWords = NORMAL_WORDS): string {
	const tail = `run ${L.many("version")} of ${L.a("experiment")} to see them here.`;
	if (!lastScore) return `No ${L.many("run")} with ${metricLabel} yet: ${tail}`;
	// The run's own number is named only when it is the number the plot shows: "none has a Net realized yet… Its own
	// latest run: Profit $7.22" named two metrics in one breath (2026-12-21 pass).
	if (!lastScore.toLowerCase().startsWith(`${metricLabel.toLowerCase()} `)) return `This plot shows its ${L.manys("experiment")} ${L.many("version")}, and none has a ${metricLabel} yet: ${tail}`;
	return `This plot shows its ${L.manys("experiment")} ${L.many("version")}, and none has a ${metricLabel} yet: ${tail} Its own latest ${L.one("run")}: ${lastScore}.`;
}
