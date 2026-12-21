// goal-landscape.test.ts — the workflow panel's 3D plot: runs placed by setup, raised by the goal.
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import { stageSources, rowMeasuredBy, serviceMeasuredBy, measuredByWords } from "./measured-by";
import { landscapeEmptyWords, armSettings, BASE_TICK, declutter, inBrushes, placeTitles, goodStep, keptThird, layoutParallel, rampLines, runKey, sliceWords, tickWords, branchShades, surfaceShades, meshShades, surfaceName, defaultPick, experimentShadeSlots, landscapeDims, landscapeGoal, layoutLandscape, layoutMeshes, runsFromRows, statementMetric, workflowSettings, withWorkflowSettings, keepInside, placeTip, spacedTicks, toggleRoom, TOGGLE_ROOM, type LandscapeRun } from "./goal-landscape";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const conc = { id: "conc", metric: { name: "ttft_ms_p99", higher_is_better: false },
	arms: [{ id: "c8", overrides: { "serving.max_concurrency": 8 } }, { id: "c32", overrides: { "serving.max_concurrency": 32 } }] } as unknown as MeExperiment;
const card = { id: "card", metric: { name: "ttft_ms_p99", higher_is_better: false },
	arms: [{ id: "a", gpu: "RTX 5080", site: "office" }, { id: "b", gpu: "RTX PRO 4000", site: "home" }] } as unknown as MeExperiment;
const row = (cycle: string, v: string, stage: number, metrics: Record<string, number>, passed = "1") =>
	({ ts: cycle, cycle_ts: cycle, variant_id: v, metrics, dims: { stage_index: String(stage), passed } }) as MeExperimentRow;

check("the goal's metric, direction and line", () => {
	eq(landscapeGoal({ statement: "s", metric: "goodput", better: "higher", target: 25 }, [conc]), { metric: "goodput", better: "higher", line: 25 });
	eq(landscapeGoal({ statement: "s", limits: [{ metric: "ttft_ms_p99", op: "<=", value: 700 }] }, [conc]), { metric: "ttft_ms_p99", better: "lower", line: 700, limits: [{ metric: "ttft_ms_p99", op: "<=", value: 700 }] }, "a limit gives metric, way and line (and is kept)");
	eq(landscapeGoal(null, [conc]), { metric: "ttft_ms_p99", better: "lower", line: null }, "no goal: the experiments' metric");
	eq(landscapeGoal(null, []), null);
});

check("the goal's limits decide who meets it, whatever the run's own flag says (3D hover)", () => {
	// Goal metric goodput, limit on ANOTHER metric; r1 is the highest but breaks the limit while its own flag says yes.
	const goal = { metric: "goodput", better: "higher" as const, line: null, limits: [{ metric: "latency", op: "<=" as const, value: 700 }] };
	const runs = runsFromRows(conc, [row("r1", "c8", 2, { goodput: 22, latency: 900, meets_constraints: 1 }), row("r2", "c32", 2, { goodput: 20, latency: 600, meets_constraints: 0 }), row("r3", "c8", 2, { goodput: 5 })]);
	const L = layoutLandscape(runs, goal);
	eq(L.meetsBy, "limits");
	eq(L.points.map((p) => [p.id, p.meets]), [["r1", false], ["r2", true], ["r3", null]]);
	eq(L.best, "r2", "the best is the highest within the limits");
	// Without a limit the run measured, the run's own flag still speaks (and is called that).
	eq(layoutLandscape(runs.slice(2), { ...goal, limits: [{ metric: "other", op: "<=", value: 1 }] }).meetsBy, null);
});

check("a goal said in words stands on the metric it names", () => {
	const keys = ["measured_goodput_tok_s", "goodput_tok_s", "simulated_goodput_tok_s", "ttft_ms_p99", "throughput_tok_s"];
	eq(statementMetric("Most goodput that meets the SLA on each GPU", keys), "goodput_tok_s", "the plainest key");
	eq(statementMetric("Tell me whether I need an umbrella", keys), null);
	// GPU check (2026-12-13): "each GPU" also names gpu_s (label "GPU", in seconds, 0 on every run).
	const gk = ["gpu_s", "gpus", "gpu_memory_gib", "goodput_tok_s", "measured_goodput_tok_s", "ttft_ms_p99"];
	eq(statementMetric("Most goodput that meets the SLA on each GPU", gk), "goodput_tok_s", "the metric named first");
	eq(statementMetric("On each GPU, most goodput", gk, ["goodput_tok_s"]), "goodput_tok_s", "one the experiments score wins");
	eq(landscapeGoal({ statement: "Most goodput that meets the SLA" }, [conc], keys), { metric: "goodput_tok_s", better: "higher", line: null });
	eq(landscapeGoal({ statement: "Lowest TTFT p99 on the 5080" }, [conc], keys), { metric: "ttft_ms_p99", better: "lower", line: null });
	eq(landscapeGoal({ statement: "An umbrella each morning" }, [conc], keys), { metric: "ttft_ms_p99", better: "lower", line: null }, "names none: the experiments' metric");
});

check("an arm's settings, flat", () => {
	eq(armSettings({ id: "c8", description: "x", overrides: { "serving.max_concurrency": 8 } }), { "serving.max_concurrency": 8 });
	eq(armSettings({ id: "a", gpu: "RTX 5080", site: "office" }), { gpu: "RTX 5080", site: "office" });
});

check("a run's step rows merge into one point", () => {
	const runs = runsFromRows(conc, [row("r1", "c8", 1, { requests: 10 }), row("r1", "c8", 2, { ttft_ms_p99: 640 }, "1"), row("r2", "c32", 2, { ttft_ms_p99: 900 }, "0")]);
	eq(runs.map((r) => [r.id, r.version, r.metrics.ttft_ms_p99, r.passed, r.settings["serving.max_concurrency"]]), [["r1", "c8", 640, true, 8], ["r2", "c32", 900, false, 32]]);
});

check("two experiments' runs started in the same second stay apart, and open under the workflow that ran them", () => {
	// My Serving Lab 2026-12-14: home and office GPU runs merged into one workflow shared start seconds; keyed by the
	// run id alone, React kept stale dots and stems on every view change.
	const chained = (cycle: string, v: string, chain: string) =>
		({ ...row(cycle, v, 2, { ttft_ms_p99: 700 }), dims: { stage_index: "2", passed: "1", chain } }) as MeExperimentRow;
	const a = runsFromRows(conc, [chained("20261214T091235Z", "c8", "gpu_run")]);
	const b = runsFromRows(card, [chained("20261214T091235Z", "b", "gpu_run_home")]);
	eq(a[0].id, b[0].id, "same id");
	eq(runKey(a[0]) === runKey(b[0]), false, "different keys");
	eq([a[0].loop, b[0].loop], ["gpu_run", "gpu_run_home"], "each keeps the workflow that ran it");
	eq("loop" in runsFromRows(conc, [row("r1", "c8", 2, { ttft_ms_p99: 1 })])[0], false, "no chain on the rows: none");
	const P = layoutParallel([...a, ...b], [conc, card], { metric: "ttft_ms_p99", better: "lower", line: null });
	eq(new Set(P.lines.map((l) => l.key)).size, P.lines.length, "parallel lines' keys unique");
	eq(P.lines.map((l) => l.loop).sort(), ["gpu_run", "gpu_run_home"], "parallel lines open their own workflow's run");
});

check("up is better, the plane at the goal's line, the best on top", () => {
	const goal = { metric: "ttft_ms_p99", better: "lower" as const, line: 700 };
	const runs = [
		...runsFromRows(conc, [row("r1", "c8", 2, { ttft_ms_p99: 600 }), row("r2", "c32", 2, { ttft_ms_p99: 900 }), row("r3", "c8", 2, { ttft_ms_p99: 650 })]),
		...runsFromRows(card, [row("r4", "a", 2, { ttft_ms_p99: 800 }), row("r5", "b", 2, { requests: 3 })]),
	];
	const L = layoutLandscape(runs, goal);
	eq(L.points.length, 4, "a run without the goal's metric is left out");
	const by = Object.fromEntries(L.points.map((p) => [p.id, p]));
	eq([by.r1.h, by.r2.h], [1, 0], "fastest highest, slowest lowest");
	eq([by.r1.meets, by.r2.meets, by.r4.meets], [true, false, false]);
	eq(L.lineH != null && L.lineH > by.r4.h && L.lineH < by.r1.h, true, "the plane sits between them");
	eq(L.best, "r1");
	eq(L.dims, ["gpu", "serving.max_concurrency", "site"]);
	eq(L.points.every((p) => Math.abs(p.fx) <= 1.1 && Math.abs(p.fy) <= 1.1), true, "on the floor");
	eq(Math.hypot(by.r1.fx - by.r3.fx, by.r1.fy - by.r3.fy) < 0.2, true, "runs of one version sit together");
	eq(Math.hypot(by.r1.fx - by.r4.fx, by.r1.fy - by.r4.fy) > 0.3, true, "different setups sit apart");
	eq(JSON.stringify(layoutLandscape(runs, goal)), JSON.stringify(L), "the same runs draw the same picture");
});

check("experiments that vary different settings spread apart, not onto the centre", () => {
	const mk = (id: string, arms: Array<Record<string, unknown>>) => ({ id, metric: { name: "m" }, arms }) as unknown as MeExperiment;
	const exps = [
		mk("conc", [{ id: "c4", overrides: { conc: 4 } }, { id: "c32", overrides: { conc: 32 } }]),
		mk("card", [{ id: "a", gpu: "A" }, { id: "b", gpu: "B" }]),
		mk("model", [{ id: "s", model: "small" }, { id: "l", model: "large" }]),
		mk("batch", [{ id: "on", batching: "on" }, { id: "off", batching: "off" }]),
	];
	const runs = exps.flatMap((e, i) => runsFromRows(e, (e.arms ?? []).map((a, k) => row(`r${i}${k}`, a.id, 1, { m: 10 + i + k }))));
	const L = layoutLandscape(runs, { metric: "m", better: "higher", line: null });
	const P = L.points.map((p) => [p.fx, p.fy]);
	let closest = Infinity;
	for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) closest = Math.min(closest, Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]));
	eq(closest > 0.15, true, `every setup has its own place (closest pair ${closest.toFixed(3)})`);
});

check("no line: a run's own constraints say whether it meets the goal; the best meets it", () => {
	const runs = runsFromRows(conc, [row("r1", "c8", 2, { goodput: 22, meets_constraints: 0 }), row("r2", "c32", 2, { goodput: 20, meets_constraints: 1 }), row("r3", "c8", 2, { goodput: 5 })]);
	const L = layoutLandscape(runs, { metric: "goodput", better: "higher", line: null });
	eq(L.meetsBy, "constraints");
	eq(L.points.map((p) => [p.id, p.meets]), [["r1", false], ["r2", true], ["r3", null]]);
	eq(L.best, "r2", "the highest that meets it, not the highest");
	eq(layoutLandscape(runsFromRows(conc, [row("x", "c8", 2, { goodput: 3 })]), { metric: "goodput", better: "higher", line: null }).meetsBy, null);
});

check("dots wear their branch's hue, a shade per experiment", () => {
	eq(branchShades("fill-gold-500", 4)?.map((x) => x.fill), ["fill-gold-500", "fill-gold-800", "fill-gold-300", "fill-gold-700"], "base first, then the farthest steps");
	eq(branchShades("fill-lagoon-700", 2), [{ fill: "fill-lagoon-700", line: "stroke-lagoon-700", bar: "bg-lagoon-700", border: "border-l-lagoon-700" }, { fill: "fill-lagoon-300", line: "stroke-lagoon-300", bar: "bg-lagoon-300", border: "border-l-lagoon-300" }]);
	eq(branchShades("fill-plum-500", 8)?.length, 8, "more experiments than steps cycle");
	eq(branchShades(null, 2), null, "unknown colour: the caller falls back");
	eq(surfaceShades("fill-gold-500", 2)?.map((x) => x.fill), ["fill-gold-500", "fill-lagoon-600"], "two surfaces: the branch's colour, then another hue");
	eq(surfaceShades("fill-lagoon-700", 2)?.map((x) => x.line), ["stroke-lagoon-700", "stroke-plum-600"]);
	eq(surfaceShades(null, 2)?.map((x) => x.fill), ["fill-lagoon-600", "fill-plum-600"], "unknown branch colour: two hues still");
	eq(surfaceShades("fill-plum-500", 1), null, "one surface keeps the experiments' shades");
	eq(branchShades("fill-chart-1", 2), null);
});

check("an experiment's shade slot is its place among its workflow's experiments", () => {
	const s = experimentShadeSlots([{ id: "a", dispatch: { loop: "w1" } }, { id: "b", loops: ["w2"] }, { id: "c", dispatch: { loop: "w1" }, loops: ["w2"] }]);
	eq(s.get("a"), { i: 0, n: 2, loop: "w1" });
	eq(s.get("c"), { i: 1, n: 2, loop: "w1" }, "dispatch.loop wins over loops");
	eq(s.get("b"), { i: 0, n: 1, loop: "w2" });
});

export const caseCount = checks.length;

// Meshes over picked settings (2026-12-13): two axes = the settings, height = each experiment's metric.
const lr = (id: string, exp: string, settings: Record<string, string | number>, metrics: Record<string, number>): LandscapeRun =>
	({ id, exp, version: id, settings, metrics, passed: null });
const grid = { id: "grid", metric: { name: "goodput_tok_s", higher_is_better: true } } as unknown as MeExperiment;
const batch = { id: "batch", metric: { name: "goodput_tok_s", higher_is_better: true } } as unknown as MeExperiment;
const lat = { id: "lat", metric: { name: "ttft_ms_p99", higher_is_better: false } } as unknown as MeExperiment;
const gRuns = [
	lr("1", "grid", { conc: 4, gpu: "5080" }, { goodput_tok_s: 10 }), lr("2", "grid", { conc: 8, gpu: "5080" }, { goodput_tok_s: 14 }),
	lr("3", "grid", { conc: 4, gpu: "PRO" }, { goodput_tok_s: 12 }), lr("4", "grid", { conc: 8, gpu: "PRO" }, { goodput_tok_s: 20 }),
	lr("5", "grid", { conc: 8, gpu: "PRO" }, { goodput_tok_s: 18 }),
	lr("6", "batch", { batch: 16 }, { goodput_tok_s: 11 }), lr("7", "batch", { batch: 64 }, { goodput_tok_s: 13 }),
	lr("8", "lat", { conc: 4 }, { ttft_ms_p99: 300 }), lr("9", "lat", { conc: 16 }, { ttft_ms_p99: 900 }),
];
const goodGoal = { metric: "goodput_tok_s", better: "higher" as const, line: 15 };

check("the settings experiments vary, most-run first; the first pick is the most-run experiment's", () => {
	const dims = landscapeDims([grid, batch, lat], gRuns);
	eq(dims.map((d) => [d.key, d.exps]), [["conc", ["grid", "lat"]], ["gpu", ["grid"]], ["batch", ["batch"]]]);
	eq(defaultPick(dims, gRuns), ["conc", "gpu"]);
	eq(defaultPick(dims, gRuns, ["batch", "gone"]), ["batch"], "a kept pick that still exists");
});

check("two settings, one metric: one mesh over the grid, a cell = the mean of its runs", () => {
	const p = layoutMeshes(gRuns.filter((r) => r.exp === "grid"), [grid], goodGoal, ["conc", "gpu"])!;
	eq([p.x.ticks, p.y?.ticks], [[4, 8], ["5080", "PRO"]]);
	eq(p.meshes.length, 1);
	const m = p.meshes[0];
	eq(m.cells.map((c) => [c.i, c.j, c.value, c.n]), [[0, 0, 10, 1], [0, 1, 12, 1], [1, 0, 14, 1], [1, 1, 19, 2]]);
	eq([m.lo, m.hi, m.lineH], [10, 20, 0.5], "the goal's line on its scale");
	eq(m.points.find((q) => q.id === "1")!.fx, -1);
	eq(m.best, "4", "the highest that meets the goal");
});

check("settings from experiments that score different metrics: two meshes, each on its own scale, the goal's first", () => {
	const p = layoutMeshes(gRuns, [grid, batch, lat], goodGoal, ["conc"])!;
	eq(p.meshes.map((m) => [m.metric, m.exps]), [["goodput_tok_s", ["grid"]], ["ttft_ms_p99", ["lat"]]]);
	eq(p.x.ticks, [4, 8, 16]);
	const t = p.meshes[1];
	eq([t.better, t.line, t.cells.map((c) => [c.i, c.h])], ["lower", null, [[0, 1], [2, 0]]], "lower is better: the fast one up");
	eq(p.notShown, ["batch"], "an experiment varying neither is said");
});

check("a run without the setting ran the workflow's own value: the default tick", () => {
	const p = layoutMeshes(gRuns, [grid, batch, lat], goodGoal, ["batch", "conc"])!;
	eq(p.x.ticks, [BASE_TICK, 16, 64]);
	eq(p.y?.ticks, [BASE_TICK, 4, 8, 16]);
	eq(layoutMeshes(gRuns, [grid], goodGoal, []), null);
});

check("an axis's tick words keep a line apart, ends first (2026-12-14, two GPU choices overlapped at 390 px)", () => {
	eq([...spacedTicks([200, 195, 150, 100, 96, 20])].sort(), [0, 2, 3, 5]);
	eq([...spacedTicks([100])], [0]);
	eq([...spacedTicks([50, 46])].sort(), [0], "two close: the lower end wins");
});
check("the toggle's room grows when the plot is drawn small, and a name stays inside (2026-12-14, r185 at 390 px)", () => {
	// 24 px toggle: at 420 px wide (a unit > a pixel) the floor of 26 units holds; at 300 px a unit is 1.2 px.
	eq(toggleRoom({ w: 120, h: 24 }, 420, 360), { w: 112, h: TOGGLE_ROOM });
	eq(toggleRoom({ w: 120, h: 24 }, 300, 360), { w: 146, h: 31 });
	eq(toggleRoom(null, 300, 360), { w: 112, h: TOGGLE_ROOM }, "not measured yet");
	eq(toggleRoom({ w: 0, h: 0 }, 300, 360), { w: 112, h: TOGGLE_ROOM }, "hidden");
	const name = { id: "yname", x: 30, y: 200, anchor: "middle" as const, text: "Chunked prefill tokens", prio: 1.5 };
	const moved = keepInside(name, 360);
	eq(moved.x - (name.text.length * 5.6) / 2 >= 3, true, "its left edge is inside");
	eq(keepInside({ ...name, x: 180 }, 360).x, 180, "a name already inside stays put");
	eq(keepInside({ ...name, x: 350, anchor: "start" }, 360).x <= 360 - 3 - name.text.length * 5.6, true, "right edge too");
});

check("labels that would overlap: the lower priority one is left out", () => {
	const kept = declutter([
		{ id: "tick32", x: 300, y: 200, anchor: "middle", text: "32", prio: 2 },
		{ id: "h0", x: 302, y: 202, anchor: "start", text: "1.53", prio: 4 },
		{ id: "h1", x: 302, y: 100, anchor: "start", text: "0.57", prio: 1 },
		{ id: "far", x: 20, y: 200, anchor: "end", text: "llm-4b", prio: 2 },
	]);
	eq([...kept].sort(), ["far", "h1", "tick32"]);
});

// Simulated and measured runs never share a surface (2026-12-14, operator: "based on what two parameters/runs are
// selected; separate plotting").
check("what measured a row: its own words first, then the spec's service for its step", () => {
	const SIM = "a3f4/mlsys-research.simulate";
	eq([serviceMeasuredBy(SIM), serviceMeasuredBy("simulate"), serviceMeasuredBy("o/mlsys-research.sandbox_measure"), serviceMeasuredBy("o/mlsys-research.hardware"), serviceMeasuredBy(undefined)],
		["sim", "sim", "gpu", null, null]);
	eq(serviceMeasuredBy("o/mlsys-research.gpu_run"), "gpu", "MLSys Research 0.11's GPU service");
	const stages = stageSources({ feedback: [{ step: "simulate", module: "simulate" }], stages: [{ use: "workload", module: "o/mlsys-research.workload" }, { use: "gpu" }] });
	eq(stages, { simulate: "sim" }, "a Python step's kind isn't guessed from its name");
	const r = (dims: Record<string, string>, metrics: Record<string, number> = {}) => ({ dims, metrics });
	eq(rowMeasuredBy(r({ stage: "simulate" }), stages), "sim");
	eq(rowMeasuredBy(r({ stage: "gpu" }, { gpu_measured: 1, ttft_ms_p99: 660 }), stages), "gpu", "GPU check's GPU step");
	eq(rowMeasuredBy(r({ stage: "gpu" }, { gpu_measured: 0 }), stages), null, "the GPU step that measured nothing");
	eq(rowMeasuredBy(r({ measured_on: "Simulated RTX 5080 (mlsys-simulator v0.1.3)", gpu: "RTX 5080" })), "sim", "a simulated card is still simulated");
	eq(rowMeasuredBy(r({ measured_on: "NVIDIA GeForce RTX 5080 at office" })), "gpu");
	eq(rowMeasuredBy(r({ stage: "workload" }), stages), null, "a step that measures nothing says nothing");
	eq([measuredByWords("gpu"), measuredByWords("sim"), measuredByWords(null)], ["measured on a GPU", "simulated", "not said how it was measured"]);
});

const simGpuExp = { id: "pc", metric: { name: "ttft_ms_p99", higher_is_better: false },
	arms: [{ id: "c4", overrides: { "serving.max_concurrency": 4 } }, { id: "c8", overrides: { "serving.max_concurrency": 8 } }] } as unknown as MeExperiment;
const srow = (cycle: string, v: string, stage: string, i: number, metrics: Record<string, number>) =>
	({ ts: cycle, cycle_ts: cycle, variant_id: v, metrics, dims: { stage, stage_index: String(i), passed: "1" } }) as MeExperimentRow;
const simGpuRows = [
	srow("r1", "c4", "workload", 1, { requests: 12 }), srow("r1", "c4", "simulate", 2, { ttft_ms_p99: 900 }),
	srow("r2", "c8", "workload", 1, { requests: 12 }), srow("r2", "c8", "simulate", 2, { ttft_ms_p99: 700 }), srow("r2", "c8", "gpu", 3, { gpu_measured: 1, ttft_ms_p99: 650 }),
	srow("r3", "c4", "simulate", 2, { ttft_ms_p99: 900 }), srow("r3", "c4", "gpu", 3, { gpu_measured: 1, ttft_ms_p99: 1500 }),
	srow("r4", "c8", "simulate", 2, { ttft_ms_p99: 700 }), srow("r4", "c8", "gpu", 3, { gpu_measured: 0 }),
];
const simStages = { simulate: "sim" as const };

check("a run keeps what each measurement reported: the simulated and the GPU number both", () => {
	const runs = runsFromRows(simGpuExp, simGpuRows, simStages);
	const r2 = runs.find((r) => r.id === "r2")!;
	eq(r2.metrics.ttft_ms_p99, 650, "the merged numbers still take the later step");
	eq(r2.measured, [{ by: "sim", metrics: { ttft_ms_p99: 700 } }, { by: "gpu", metrics: { gpu_measured: 1, ttft_ms_p99: 650 } }]);
	eq(runs.find((r) => r.id === "r4")!.measured, [{ by: "sim", metrics: { ttft_ms_p99: 700 } }], "a GPU step that measured nothing adds nothing");
	eq(runsFromRows(simGpuExp, simGpuRows).find((r) => r.id === "r1")!.measured, undefined, "no stages, no words: nothing said");
});

check("one metric, simulated and on a GPU: two surfaces on one scale, never averaged", () => {
	const runs = runsFromRows(simGpuExp, simGpuRows, simStages);
	const p = layoutMeshes(runs, [simGpuExp], { metric: "ttft_ms_p99", better: "lower", line: null }, ["serving.max_concurrency"])!;
	eq(p.meshes.map((m) => [m.metric, m.by, m.cells.map((c) => [c.i, c.value, c.n])]), [
		["ttft_ms_p99", "sim", [[0, 900, 2], [1, 700, 2]]],
		["ttft_ms_p99", "gpu", [[0, 1500, 1], [1, 650, 1]]],
	]);
	eq(p.mixed, true);
	eq(p.meshes.map((m) => [m.lo, m.hi]), [[650, 1500], [650, 1500]], "one metric, one scale");
	eq(p.meshes[1].points.map((q) => [q.id, q.by, q.value]).sort(), [["r2", "gpu", 650], ["r3", "gpu", 1500]]);
	eq(surfaceName("ttft_ms_p99", "gpu", true), "TTFT p99, measured on a GPU");
	eq(surfaceName("ttft_ms_p99", "sim", false), "TTFT p99", "one kind of measurement: no words added");
});

check("one kind of measurement: nothing changes", () => {
	const p = layoutMeshes(gRuns.filter((r) => r.exp === "grid").map((r) => ({ ...r, measured: [{ by: "gpu" as const, metrics: r.metrics }] })), [grid], goodGoal, ["conc", "gpu"])!;
	eq([p.meshes.length, p.mixed, p.meshes[0].by], [1, false, "gpu"]);
	eq(p.meshes[0].cells.map((c) => [c.i, c.j, c.value, c.n]), [[0, 0, 10, 1], [0, 1, 12, 1], [1, 0, 14, 1], [1, 1, 19, 2]]);
});

check("the first metric's two measurements draw before another metric; the rest are named with their measurement", () => {
	const lat2 = { ...lat, id: "lat2" } as MeExperiment;
	const runs: LandscapeRun[] = [
		...gRuns.filter((r) => r.exp === "grid" || r.exp === "lat").map((r) => ({ ...r, measured: [{ by: "sim" as const, metrics: r.metrics }] })),
		{ ...lr("g1", "grid", { conc: 4, gpu: "5080" }, { goodput_tok_s: 9 }), measured: [{ by: "gpu" as const, metrics: { goodput_tok_s: 9 } }] },
	];
	const p = layoutMeshes(runs, [grid, lat, lat2], goodGoal, ["conc"])!;
	eq(p.meshes.map((m) => [m.metric, m.by]), [["goodput_tok_s", "sim"], ["goodput_tok_s", "gpu"]]);
	eq(p.dropped, [{ metric: "ttft_ms_p99", by: "sim" }]);
	// No goal metric among them: the most-run first, then ITS other measurement (not the next most-run metric).
	const q = layoutMeshes(runs, [grid, lat, lat2], { metric: "cost_usd", better: "lower", line: null }, ["conc"])!;
	eq([...q.meshes.map((m) => [m.metric, m.by]), ...q.dropped.map((d) => [d.metric, d.by])], [["goodput_tok_s", "sim"], ["goodput_tok_s", "gpu"], ["ttft_ms_p99", "sim"]]);
	// The goal's metric measured one way only: the metric measured both ways is drawn, the goal's is named.
	const onlyLat = [...runs.filter((r) => r.id !== "g1"), { ...lr("l1", "lat", { conc: 4 }, { ttft_ms_p99: 250 }), measured: [{ by: "gpu" as const, metrics: { ttft_ms_p99: 250 } }] }];
	const t = layoutMeshes(onlyLat, [grid, lat], goodGoal, ["conc"])!;
	eq([...t.meshes.map((m) => [m.metric, m.by]), ...t.dropped.map((d) => [d.metric, d.by])], [["ttft_ms_p99", "sim"], ["ttft_ms_p99", "gpu"], ["goodput_tok_s", "sim"]]);
});

check("one experiment of every pair: a pick draws only the runs that change nothing else", () => {
	const pairs = { id: "pairs", metric: { name: "goodput_tok_s", higher_is_better: true } } as unknown as MeExperiment;
	const runs = [
		lr("p1", "pairs", { conc: 4, gpu: "5080" }, { goodput_tok_s: 10 }), lr("p2", "pairs", { conc: 8, gpu: "PRO" }, { goodput_tok_s: 20 }),
		lr("p3", "pairs", { conc: 4, batch: 16 }, { goodput_tok_s: 99 }), lr("p4", "pairs", { gpu: "PRO", batch: 64 }, { goodput_tok_s: 99 }),
		lr("p0", "pairs", {}, { goodput_tok_s: 12 }),
	];
	const p = layoutMeshes(runs, [pairs], goodGoal, ["conc", "gpu"])!;
	eq(p.meshes[0].points.map((q) => q.id).sort(), ["p0", "p1", "p2"], "the batch pairs stay off the conc × gpu floor");
	eq([p.x.ticks, p.y?.ticks], [[BASE_TICK, 4, 8], [BASE_TICK, "5080", "PRO"]]);
	const one = layoutMeshes(runs, [pairs], goodGoal, ["batch"])!;
	eq(one.meshes[0].points.map((q) => q.id).sort(), ["p0", "p3", "p4"], "one setting: the runs that change it, and the default");
});

check("a GPU surface beside a simulated one always wears the second colour", () => {
	eq(meshShades("fill-gold-500", [{ by: "sim" }, { by: "gpu" }])?.map((x) => x.fill), ["fill-gold-500", "fill-lagoon-600"]);
	eq(meshShades("fill-gold-500", [{ by: "gpu" }, { by: "sim" }])?.map((x) => x.fill), ["fill-lagoon-600", "fill-gold-500"]);
	eq(meshShades("fill-gold-500", [{ by: "gpu" }, { by: "gpu" }])?.map((x) => x.fill), ["fill-gold-500", "fill-lagoon-600"], "two metrics on a GPU: as before");
	eq(meshShades("fill-gold-500", [{ by: "gpu" }]), null);
});

// A third setting held at one value, chosen on a slider (2026-12-14, operator approved "A + C").
const tri = { id: "tri", metric: { name: "goodput_tok_s", higher_is_better: true } } as unknown as MeExperiment;
const triRuns: LandscapeRun[] = [];
{
	let n = 0;
	for (const conc of [4, 16]) for (const pre of [512, 2048]) for (const mem of [0.8, 0.9]) triRuns.push(lr(`t${n++}`, "tri", { conc, pre, mem }, { goodput_tok_s: conc + pre / 512 + (mem === 0.9 ? 100 : 0) }));
	triRuns.push(lr("tm", "tri", { mem: 0.9 }, { goodput_tok_s: 50 }), lr("t0b", "tri", {}, { goodput_tok_s: 7 }));
}

check("a third setting: only the runs at the slider's value draw, on one fixed height scale", () => {
	const a = layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"], { key: "mem", value: 0.8 })!;
	const b = layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"], { key: "mem", value: 0.9 })!;
	eq([a.z?.key, a.z?.ticks, a.z?.at, a.z?.runs], ["mem", [BASE_TICK, 0.8, 0.9], 0.8, [1, 4, 5]]);
	eq(a.meshes[0].points.map((q) => q.id).sort(), ["t0", "t2", "t4", "t6"], "the 0.8 runs only");
	eq(b.meshes[0].points.map((q) => q.id).sort(), ["t1", "t3", "t5", "t7", "tm"], "a run changing only the third setting draws at its value");
	eq([a.meshes[0].lo, a.meshes[0].hi], [5, 120], "the scale spans every value of the third setting");
	eq([b.meshes[0].lo, b.meshes[0].hi], [a.meshes[0].lo, a.meshes[0].hi], "and doesn't move as the slider does");
	eq([a.x.ticks, a.y?.ticks], [b.x.ticks, b.y?.ticks], "nor do the floor's axes");
	eq(a.meshes[0].points.every((q) => q.h < 0.2), true, "the low value's runs sit low against the high one's");
	const d = layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"], { key: "mem", value: BASE_TICK })!;
	eq(d.meshes[0].points.map((q) => q.id), ["t0b"], "a run without the setting stands at default");
	eq(layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"], { key: "mem", value: 0.5 })!.z?.at, 0.9, "a value it never took: the one most runs stand at");
	eq(layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"], { key: "mem" })!.z?.at, 0.9, "and so is the first shown");
	eq(layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"], { key: "conc", value: 4 })!.z, null, "a floor setting is not a third");
	const none = layoutMeshes(triRuns, [tri], goodGoal, ["conc", "pre"])!;
	eq([none.z, none.meshes[0].points.length], [null, 9], "no third setting: the runs that change a floor setting (and the default), averaged over it as before");
});

check("a third setting on one experiment of every pair: its pairs with a floor setting draw, the rest stay off", () => {
	const pairs = { id: "pairs", metric: { name: "goodput_tok_s", higher_is_better: true } } as unknown as MeExperiment;
	const runs = [
		lr("p1", "pairs", { conc: 4, gpu: "5080" }, { goodput_tok_s: 10 }), lr("p2", "pairs", { conc: 8, batch: 16 }, { goodput_tok_s: 20 }),
		lr("p3", "pairs", { gpu: "PRO", batch: 64 }, { goodput_tok_s: 30 }), lr("p0", "pairs", {}, { goodput_tok_s: 12 }),
	];
	const p = layoutMeshes(runs, [pairs], goodGoal, ["conc"], { key: "batch", value: 16 })!;
	eq(p.meshes[0].points.map((q) => q.id), ["p2"], "conc × batch at batch 16; the gpu pairs are off the floor");
	eq(layoutMeshes(runs, [pairs], goodGoal, ["conc"], { key: "batch", value: BASE_TICK })!.meshes[0].points.map((q) => q.id).sort(), ["p0"]);
});

check("the third setting's words, and a kept third that still fits", () => {
	eq(sliceWords("serving.chunked_prefill_tokens", 1024), "Chunked prefill tokens = 1024");
	eq(sliceWords("mem", BASE_TICK), "Mem not set (the workflow's own)");
	eq(tickWords(BASE_TICK), "not set");
	eq(tickWords(0.9), "0.9");
	const dims = landscapeDims([tri], triRuns);
	eq(keptThird(dims, ["conc", "pre"], "mem"), "mem");
	eq(keptThird(dims, ["conc", "mem"], "mem"), null, "on the floor now");
	eq(keptThird(dims, ["conc"], "gone"), null);
});

check("all settings: an axis per varied setting, the metric last; log past 20×, choices even, default at the bottom", () => {
	const mk = (id: string) => ({ id, metric: { name: "goodput_tok_s", higher_is_better: true } }) as unknown as MeExperiment;
	const runs = [
		lr("a", "e1", { conc: 1, model: "s" }, { goodput_tok_s: 10 }), lr("b", "e1", { conc: 64, model: "l" }, { goodput_tok_s: 30 }),
		lr("c", "e1", { conc: 8, model: "m" }, { goodput_tok_s: 20 }), lr("d", "e2", { batch: 16 }, { goodput_tok_s: 15 }),
		lr("e", "e2", { batch: 32 }, { goodput_tok_s: 25 }), lr("x", "e2", { batch: 32 }, { ttft: 3 }),
	];
	const p = layoutParallel(runs, [mk("e1"), mk("e2")], { metric: "goodput_tok_s", better: "higher", line: null });
	eq(p.axes.map((a) => [a.key, a.kind, a.log]), [["batch", "number", false], ["conc", "number", true], ["model", "choice", false], ["goodput_tok_s", "metric", false]]);
	eq(p.without, 1, "a run without the goal's number is left out, and counted");
	const by = Object.fromEntries(p.lines.map((l) => [l.id, l]));
	const r = (x: number) => Math.round(x * 1000) / 1000;
	eq(by.c.ts.map(r)[1], r(0.18 + 0.82 * Math.log10(8) / Math.log10(64)), "conc 1..64 on a log axis, above the default");
	eq(by.d.ts.map(r).slice(1, 3), [0, 0], "e2 left conc and model at default: the bottom");
	eq([by.d.ts[0], by.e.ts[0], by.a.ts[0]], [0.18, 1, 0], "e1 left batch at default");
	eq(p.axes[2].ticks.map((t) => [t.v, r(t.t)]), [[BASE_TICK, 0], ["l", 0.333], ["m", 0.667], ["s", 1]]);
	eq([by.b.good, by.a.good, by.b.ts[3]], [1, 0, 1], "the best at the top of the metric axis");
	eq(p.mixed, false);
	const lower = layoutParallel(runs, [mk("e1"), mk("e2")], { metric: "goodput_tok_s", better: "lower", line: null });
	eq([lower.lines.find((l) => l.id === "a")!.good, lower.axes[3].ticks[3].v], [1, 10], "lower is better: the smallest on top");
});

check("all settings: simulated and GPU numbers of one run are two lines", () => {
	const runs = runsFromRows(simGpuExp, simGpuRows, simStages);
	const p = layoutParallel(runs, [simGpuExp], { metric: "ttft_ms_p99", better: "lower", line: null });
	eq(p.lines.map((l) => [l.id, l.by, l.value]), [["r1", "sim", 900], ["r2", "sim", 700], ["r2", "gpu", 650], ["r3", "sim", 900], ["r3", "gpu", 1500], ["r4", "sim", 700]]);
	eq([p.mixed, new Set(p.lines.map((l) => l.key)).size], [true, 6], "each line its own key");
});

check("brushing keeps the lines inside every range; colour steps by how good", () => {
	const l = { ts: [0.2, 0.5, 1] };
	eq(inBrushes(l, []), true);
	eq(inBrushes(l, [[0.1, 0.3], null, [0.9, 1]]), true);
	eq(inBrushes(l, [[0.3, 0.1]]), true, "either order");
	eq(inBrushes(l, [null, [0.6, 0.9]]), false);
	eq(inBrushes({ ts: [0.5] }, [[0.5, 0.5]]), true, "a value on the edge");
	eq([goodStep(0), goodStep(0.49), goodStep(1), goodStep(2)], [0, 2, 4, 4]);
	eq(rampLines("fill-gold-500"), ["stroke-gold-400", "stroke-gold-500", "stroke-gold-600", "stroke-gold-700", "stroke-gold-800"]);
	eq(rampLines(null)[0], "stroke-lagoon-400");
});

check("axis titles: each starts at its axis; one row when they fit, else rows that never overlap, cut as a last resort", () => {
	const one = placeTitles([10, 110, 210, 310], [40, 40, 40, 40], 360);
	eq([one.rows, one.at.map((a) => a.left)], [1, [7, 107, 207, 307]], "at its axis");
	eq(placeTitles([10, 340], [40, 40], 360).at[1].left, 319, "the last kept inside the plot");
	const two = placeTitles([10, 60, 110, 160, 210], [80, 80, 80, 80, 80], 360);
	eq([two.rows, two.at.map((a) => a.row), two.at.map((a) => a.left)], [2, [0, 1, 0, 1, 0], [7, 57, 107, 157, 207]]);
	const many = placeTitles([10, 55, 100, 145, 190, 235, 280, 325], new Array(8).fill(160), 360);
	eq(many.rows, 3, "no more than three rows");
	for (const r of [0, 1, 2]) {
		const row = many.at.filter((a) => a.row === r);
		for (let i = 1; i < row.length; i++) eq(row[i].left >= row[i - 1].left + row[i - 1].width, true, `row ${r}: no overlap`);
	}
	eq(many.at.every((a) => a.left >= 0 && a.left + a.width <= 360 && a.width <= 135), true, "inside the plot, cut to the room");
});

check("the live case: eight axes at 62 units, real titles; no two titles in a row touch", () => {
	const names = ["Model", "GPU memory utilization", "Chunked prefill tokens", "Max concurrency", "Base", "Tensor parallel", "Quantization", "↑ Goodput (tok/s)"];
	const xs = names.map((_, i) => 12 + i * 62);
	const p = placeTitles(xs, names.map((t) => t.length * 6.4), 12 + 36 + 7 * 62);
	for (let r = 0; r < p.rows; r++) {
		const row = p.at.filter((a) => a.row === r);
		for (let i = 1; i < row.length; i++) eq(row[i].left >= row[i - 1].left + row[i - 1].width + 3, true, `row ${r}: a gap between titles`);
	}
	eq(p.rows <= 3, true);
});

check("hover card placement: beside the point, flipped at an edge, always inside the box", () => {
	const box = { w: 330, h: 220 }, card = { w: 160, h: 70 };
	const inside = (r: { left: number; top: number }) => r.left >= 0 && r.top >= 0 && r.left + card.w <= box.w && r.top + card.h <= box.h;
	eq(placeTip({ x: 40, y: 30 }, box, card), { left: 50, top: 40 }, "right and below by default");
	eq(placeTip({ x: 300, y: 30 }, box, card).left, 300 - 10 - 160, "flips to the left of a point near the right edge");
	eq(placeTip({ x: 100, y: 200 }, box, card).top, 200 - 10 - 70, "above a point near the bottom");
	for (const [x, y] of [[0, 0], [330, 0], [0, 220], [330, 220], [165, 110], [320, 215]]) eq(inside(placeTip({ x, y }, box, card)), true, `inside at ${x},${y}`);
	eq(placeTip({ x: 10, y: 10 }, { w: 100, h: 50 }, card), { left: 2, top: 2 }, "a card bigger than the box sticks to its corner");
});

check("an empty plot names the workflow's own latest run, so head and body agree", () => {
	eq(landscapeEmptyWords("Score"), "No runs with Score yet: run versions of an experiment to see them here.");
	eq(landscapeEmptyWords("Score", "Score 68.8"),
		"This plot shows its experiments' versions, and none has a Score yet: run versions of an experiment to see them here. Its own latest run: Score 68.8.");
	// 2026-12-21 pass: "none has a Net realized yet… Profit $7.22" named two metrics; another metric's number is left out.
	eq(landscapeEmptyWords("Net realized", "Profit $14.96"),
		"This plot shows its experiments' versions, and none has a Net realized yet: run versions of an experiment to see them here.");
});
check("a setting a version left alone stands at the workflow's own value", () => {
	// My Serving Lab's shape: inputs, chain steps reading {{ args.x }}, a measurement with overrides as a JSON string.
	const wf = {
		inputs: { gpu: "RTX 5080", site: "office", overrides: {} },
		steps: [{ inputs: { profile: "{{ args.profile }}", task: 9.2 } }],
		feedback: [{ inputs: { overrides: '{"serving.max_concurrency": 16}', base: "baseline" } }],
	};
	eq(workflowSettings(wf), { task: 9.2, "serving.max_concurrency": 16, base: "baseline", gpu: "RTX 5080", site: "office" }, "references skipped, JSON read");
	const runs = [lr("a", "card", { gpu: "RTX PRO 4000", site: "home" }, { goodput_tok_s: 1 }), lr("b", "card", {}, { goodput_tok_s: 2 }), lr("c", "conc", { "serving.prefill": 64 }, { goodput_tok_s: 3 })];
	const out = withWorkflowSettings(runs, workflowSettings(wf));
	eq(out.map((r) => r.settings), [{ gpu: "RTX PRO 4000", site: "home" }, { gpu: "RTX 5080", site: "office" }, { gpu: "RTX 5080", site: "office", "serving.prefill": 64 }],
		"only keys some run sets are filled; a version's own value wins");
	eq(withWorkflowSettings(runs, { other: 1 }), runs, "nothing to fill: the same list");
	eq(withWorkflowSettings(runs.slice(1, 2), {})[0].settings, {}, "a value the workflow doesn't say stays not set");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ goal-landscape: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
