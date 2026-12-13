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
import { humanMetric } from "@/lib/run-answer";

export interface LandscapeGoalIn {
	statement?: string; metric?: string; better?: "higher" | "lower";
	limits?: Array<{ metric: string; op: string; value: number }>; target?: number;
}

export interface LandscapeGoal {
	metric: string;
	better: "higher" | "lower";
	/** The goal's line on that metric (target, else a limit), or null when it names none. */
	line: number | null;
}

export interface LandscapeRun {
	/** The run's dir id (`cycle_ts`), which opens its run panel. */
	id: string;
	exp: string;
	version: string;
	metrics: Record<string, number>;
	settings: Record<string, string | number>;
	/** The last step's gate said it passed (true), didn't (false), or didn't say (null). */
	passed: boolean | null;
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
	/** What "meets the goal" was judged by: the goal's line, the run's own constraints (`meets_constraints`, an
	 *  app's SLA check) when the goal has no line, or nothing. */
	meetsBy: "line" | "constraints" | null;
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
	return { metric, better, line };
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

/** One experiment's runs from its result rows: a run writes a row per step, merged here (later steps win). */
export function runsFromRows(e: MeExperiment, rows: MeExperimentRow[]): LandscapeRun[] {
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
		for (const r of list) for (const [k, v] of Object.entries(r.metrics || {})) if (Number.isFinite(v)) metrics[k] = v;
		const last = list[list.length - 1];
		const p = last.dims?.passed;
		const version = list.find((r) => r.variant_id)?.variant_id || "";
		out.push({ id, exp: e.id, version, metrics, settings: armSettings(arms.get(version)), passed: p === "1" ? true : p === "0" ? false : null });
	}
	return out.sort((a, b) => a.id.localeCompare(b.id));
}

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
	// No line on the goal's metric: a run that checked its own constraints (the SLA) says whether it meets them.
	const byConstraints = goal.line == null && usable.some((r) => Number.isFinite(r.metrics.meets_constraints));
	const meetsRun = (r: LandscapeRun, v: number): boolean | null => (goal.line != null ? (goal.better === "lower" ? v <= goal.line : v >= goal.line)
		: byConstraints && Number.isFinite(r.metrics.meets_constraints) ? r.metrics.meets_constraints >= 1 : null);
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
		meetsBy: goal.line != null ? "line" : byConstraints ? "constraints" : null, dims: keys };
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
