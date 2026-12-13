// goal-landscape.test.ts — the workflow panel's 3D plot: runs placed by setup, raised by the goal.
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import { armSettings, branchShades, experimentShadeSlots, landscapeGoal, layoutLandscape, runsFromRows, statementMetric } from "./goal-landscape";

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
	eq(landscapeGoal({ statement: "s", limits: [{ metric: "ttft_ms_p99", op: "<=", value: 700 }] }, [conc]), { metric: "ttft_ms_p99", better: "lower", line: 700 }, "a limit gives metric, way and line");
	eq(landscapeGoal(null, [conc]), { metric: "ttft_ms_p99", better: "lower", line: null }, "no goal: the experiments' metric");
	eq(landscapeGoal(null, []), null);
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
	eq(branchShades("fill-chart-1", 2), null);
});

check("an experiment's shade slot is its place among its workflow's experiments", () => {
	const s = experimentShadeSlots([{ id: "a", dispatch: { loop: "w1" } }, { id: "b", loops: ["w2"] }, { id: "c", dispatch: { loop: "w1" }, loops: ["w2"] }]);
	eq(s.get("a"), { i: 0, n: 2, loop: "w1" });
	eq(s.get("c"), { i: 1, n: 2, loop: "w1" }, "dispatch.loop wins over loops");
	eq(s.get("b"), { i: 0, n: 1, loop: "w2" });
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ goal-landscape: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
