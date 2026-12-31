// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import { readAppSpec } from "./app-spec";
import { versionProgress, middleEllipsis, stopReasons, bestWords, cellValue, cellWords, reasonInWords, evidenceOf, experimentSteps, gatesFromText, nextWords, ruleInWords, runningVersions, stepFootWords, answerOf, runFailureWords, stepPassWords, usd, type EvidenceStepSpec } from "./evidence";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

let t = 0;
const row = (v: string, stage: string, i: number, passed: boolean, metrics: Record<string, number>, reason = ""): MeExperimentRow => ({
	ts: new Date(Date.UTC(2026, 10, 20, 0, t++)).toISOString(), variant_id: v,
	metrics: { ...metrics, stage_passed: passed ? 1 : 0 },
	dims: { stage: stage, stage_index: String(i), passed: passed ? "1" : "0", reason, chain: "screen" },
});

// Three gated steps (a screening chain).
const THREE: EvidenceStepSpec[] = [
	{ step: "quick_check", gate: "coverage_ok >= 1", metrics: [{ name: "coverage_ok" }] },
	{ step: "full_run", gate: "score >= 0.5 and trades >= 30", metrics: [{ name: "score" }, { name: "trades" }] },
	{ step: "stress_test", gate: "p_value < 0.05 and held_out_score > 0", metrics: [{ name: "held_out_score" }, { name: "p_value", better: "lower" }] },
];
const threeRows = (): MeExperimentRow[] => [
	row("a", "quick_check", 1, true, { coverage_ok: 1, cost_usd: 0.01, duration_s: 4 }),
	row("b", "quick_check", 1, true, { coverage_ok: 1, cost_usd: 0.01, duration_s: 4 }),
	row("c", "quick_check", 1, true, { coverage_ok: 1, cost_usd: 0.01 }),
	row("d", "quick_check", 1, false, { coverage_ok: 0, cost_usd: 0.01 }, "coverage_ok 0 < 1"),
	row("a", "full_run", 2, true, { score: 1.1, trades: 80, cost_usd: 0.2 }),
	row("b", "full_run", 2, false, { score: 0.21, trades: 64, cost_usd: 0.2 }, "score 0.21 < 0.5"),
	row("c", "full_run", 2, true, { score: 0.9, trades: 40, cost_usd: 0.2 }),
	row("a", "stress_test", 3, true, { held_out_score: 0.7, p_value: 0.01, cost_usd: 1.5 }),
];

check("three gated steps: pass, fail with a reason in words, not run", () => {
	const ev = evidenceOf({ steps: THREE, versions: ["a", "b", "c", "d", "e"].map((id) => ({ id })), rows: threeRows() });
	const st = (v: string, s: string) => ev.cells.get(v)!.get(s)!.state;
	eq(["a", "b", "c", "d", "e"].map((v) => THREE.map((s) => st(v, s.step))), [
		["passed", "passed", "passed"],
		["passed", "failed", "not run"],
		["passed", "passed", "not run"],
		["failed", "not run", "not run"],
		["not run", "not run", "not run"],
	]);
	eq(ev.cells.get("b")!.get("full_run")!.reason, "Score 0.21, needs ≥ 0.5");
	eq(ev.steps.map((s) => [s.label, s.runs, s.n_passed, s.n_failed]), [["Quick check", 4, 3, 1], ["Full run", 3, 2, 1], ["Stress test", 1, 1, 0]]);
	eq(ev.steps.map(stepPassWords), ["3 of 4 passed", "2 of 3 passed", "1 of 1 passed"]);
	eq(usd(ev.cost_usd), "$2.14");
	eq(stepFootWords(ev.steps[2]), "1 run · $1.50");
	eq(ev.steps[1].gateText, "Passes when score ≥ 0.5 and trades ≥ 30");
});
check("ready for the next step: passed k, nothing at k+1; failed never", () => {
	const ev = evidenceOf({ steps: THREE, versions: ["a", "b", "c", "d"].map((id) => ({ id })), rows: threeRows() });
	eq(ev.next.map((n) => [n.step, n.versions]), [["stress_test", ["c"]]]);
	eq(nextWords(ev.next[0]), "Run C through Stress test (about 1 run)");
	eq(nextWords({ ...ev.next[0], runs: 3, labels: ["A", "B", "C"] }), "Run the 3 ready versions through Stress test (about 3 runs)");
});
check("best is taken at the furthest step reached, never from a failed cell", () => {
	const ev = evidenceOf({ steps: THREE, versions: [{ id: "a" }, { id: "c" }], rows: threeRows() });
	eq(ev.best, { version: "a", step: "stress_test", metric: "held_out_score", value: 0.7 });
	eq(bestWords(ev), "Best so far: A — Held out score 0.7 at Stress test");
});
check("a rerun that passes replaces the earlier failure", () => {
	const rows = [...threeRows(), row("b", "full_run", 2, true, { score: 0.6, trades: 64, cost_usd: 0.2 })];
	const ev = evidenceOf({ steps: THREE, versions: [{ id: "b" }], rows });
	const c = ev.cells.get("b")!.get("full_run")!;
	eq([c.state, c.n, Math.round(c.value! * 1000) / 1000], ["passed", 2, 0.405]);
	eq(ev.next.map((n) => n.versions), [["b", "c"]]); // c: seen only in results, still listed
});
check("running marks the first step a version hasn't reached", () => {
	const ev = evidenceOf({ steps: THREE, versions: [{ id: "c" }, { id: "e" }], rows: threeRows(), running: new Set(["c", "e"]) });
	eq(THREE.map((s) => ev.cells.get("c")!.get(s.step)!.state), ["passed", "passed", "running"]);
	eq(THREE.map((s) => ev.cells.get("e")!.get(s.step)!.state), ["running", "not run", "not run"]);
	eq(cellWords(ev.cells.get("e")!.get("quick_check")!, ev.steps[0]), "Quick check: running now");
});
check("simulate → sandbox (gate on the first only): measured, then ready", () => {
	const steps: EvidenceStepSpec[] = [
		{ step: "simulate", gate: "goodput_tok_s >= 900", metrics: [{ name: "goodput_tok_s" }] },
		{ step: "sandbox", metrics: [{ name: "ttft_ms_p99", better: "lower" }] },
	];
	const rows = [
		row("x", "simulate", 1, true, { goodput_tok_s: 1200 }),
		row("y", "simulate", 1, false, { goodput_tok_s: 700 }, "goodput_tok_s 700 < 900"),
		row("z", "simulate", 1, true, { goodput_tok_s: 1000 }),
		row("x", "sandbox", 2, true, { ttft_ms_p99: 812 }),
	];
	const ev = evidenceOf({ steps, versions: [{ id: "x" }, { id: "y" }, { id: "z" }], rows });
	eq(["x", "y", "z"].map((v) => steps.map((s) => ev.cells.get(v)!.get(s.step)!.state)), [["passed", "measured"], ["failed", "not run"], ["passed", "not run"]]);
	eq(ev.cells.get("y")!.get("simulate")!.reason, "Goodput 700, needs ≥ 900");
	eq(ev.steps.map((s) => [s.gated, s.metric, s.higherIsBetter]), [[true, "goodput_tok_s", true], [false, "ttft_ms_p99", false]]);
	eq(cellWords(ev.cells.get("x")!.get("sandbox")!, ev.steps[1]), "Sandbox: TTFT p99 812 ms");
	eq(ev.best, { version: "x", step: "sandbox", metric: "ttft_ms_p99", value: 812 });
	eq(ev.next.map((n) => [n.label, n.versions]), [["Sandbox", ["z"]]]);
});
check("progress: how far a version got, before it has the experiment's own metric", () => {
	const rows = [
		{ ts: "1", variant_id: "a", metrics: {}, dims: { stage: "data_check", passed: "1" } },
		{ ts: "2", variant_id: "a", metrics: {}, dims: { stage: "bar_backtest", passed: "0" } },
		{ ts: "3", variant_id: "b", metrics: {}, dims: { stage: "data_check", passed: "1" } },
		{ ts: "4", variant_id: "b", metrics: {}, dims: { stage: "bar_backtest", passed: "1" } },
		{ ts: "5", variant_id: "c", metrics: {}, dims: { stage: "probe" } },
		{ ts: "6", variant_id: "d", metrics: {}, dims: { stage: "data_check" } },
	] as unknown as MeExperimentRow[];
	const p = versionProgress(rows, ["data_check", "bar_backtest", "robustness"]);
	eq([p.get("a")?.text, p.get("b")?.text, p.get("c"), p.get("d")?.text], ["Stopped at Bar backtest", "Passed Bar backtest", undefined, "Measured at Data check"]);
	eq(versionProgress(null, ["x"]).size, 0);
});
check("ties: the next declared metric decides, or the words say it can't", () => {
	const rows: MeExperimentRow[] = [
		{ ts: "2026-11-28T00:00:00Z", variant_id: "a", metrics: { goodput: 22.4, ttft_p99_ms: 250 } },
		{ ts: "2026-11-28T00:00:00Z", variant_id: "b", metrics: { goodput: 22.4, ttft_p99_ms: 180 } },
		{ ts: "2026-11-28T00:00:00Z", variant_id: "c", metrics: { goodput: 22.4, ttft_p99_ms: 300 } },
		{ ts: "2026-11-28T00:00:00Z", variant_id: "d", metrics: { goodput: 18.0, ttft_p99_ms: 90 } },
	];
	const steps = [{ step: "simulate", metrics: [{ name: "goodput", better: "higher" as const }, { name: "ttft_p99_ms", better: "lower" as const }] }];
	const ev = evidenceOf({ steps, versions: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], rows, metric: "goodput" });
	eq([ev.best?.version, ev.best?.tied, ev.best?.decidedBy?.name], ["b", ["a", "b", "c"], "ttft_p99_ms"]);
	eq(/tied with 2 others; .+ decides/.test(bestWords(ev)), true);
	// No declared direction for the other metric: it can't decide, so say so.
	const plain = evidenceOf({ steps: [{ step: "simulate", metrics: [{ name: "goodput", better: "higher" as const }, { name: "ttft_p99_ms" }] }], versions: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], rows, metric: "goodput" });
	eq(plain.best?.decidedBy, undefined);
	eq(bestWords(plain).startsWith("3 versions tie at "), true);
	eq(bestWords(plain).includes("can't tell them apart"), true);
});
check("no gates, one step, results naming no step: a scoreboard", () => {
	const rows: MeExperimentRow[] = [
		{ ts: "2026-11-20T00:00:00Z", variant_id: "small", metrics: { score: 0.6 } },
		{ ts: "2026-11-21T00:00:00Z", variant_id: "small", metrics: { score: 0.8 } },
		{ ts: "2026-11-21T00:00:00Z", variant_id: "large", metrics: { score: 0.9 } },
	];
	const ev = evidenceOf({ steps: [{ step: "judge", metrics: [{ name: "score" }] }], versions: [{ id: "small" }, { id: "large" }, { id: "tiny" }], rows, metric: "score" });
	eq(ev.steps.map((s) => [s.label, s.gated, s.runs]), [["Judge", false, 3]]);
	eq(["small", "large", "tiny"].map((v) => ev.cells.get(v)!.get("judge")!.state), ["measured", "measured", "not run"]);
	eq(Math.round(ev.cells.get("small")!.get("judge")!.value! * 100) / 100, 0.7);
	eq(ev.best?.version, "large");
	eq(bestWords(ev), "Best so far: Large — Score 0.9");
	eq(ev.next, []);
	// No feedback declared at all: the experiment's metric is the one column.
	const bare = evidenceOf({ steps: [], versions: [{ id: "small" }], rows, metric: "score", higherIsBetter: true });
	eq([bare.steps.length, bare.steps[0].label, bare.cells.get("large")!.get("score")!.state], [1, "Score", "measured"]);
	// No rows served, only the state's means: the same scoreboard, never a pass.
	const agg = evidenceOf({ steps: [{ step: "judge", gate: "score >= 0.75", metrics: [{ name: "score" }] }], versions: [{ id: "small" }, { id: "large" }, { id: "tiny" }], rows: [], metric: "score",
		aggregates: { small: { n: 2, mean: 0.7 }, large: { n: 1, mean: 0.9 }, tiny: { n: 0, mean: NaN } } });
	eq(["small", "large", "tiny"].map((v) => [agg.cells.get(v)!.get("judge")!.state, agg.cells.get(v)!.get("judge")!.value]), [["measured", 0.7], ["measured", 0.9], ["not run", null]]);
	eq([agg.steps[0].runs, agg.steps[0].n_passed, agg.best?.version, agg.fromState, stepFootWords(agg.steps[0], agg.fromState)], [3, 0, "large", true, "3 results"]);
});
check("once results name steps, an unnamed one goes only where its metrics say", () => {
	// `score` is reported by exactly one step (full_run): placed there, not guessed
	// elsewhere; a result naming a step the workflow lacks stays unplaced.
	const rows = [...threeRows(), { ts: "2026-11-22T00:00:00Z", variant_id: "a", metrics: { score: 9 } }, row("a", "elsewhere", 4, true, {})];
	const ev = evidenceOf({ steps: THREE, versions: [{ id: "a" }], rows });
	eq([ev.unplaced, ev.cells.get("a")!.get("quick_check")!.n], [1, 1]);
	const ambiguous = [...threeRows(), { ts: "2026-11-22T00:00:00Z", variant_id: "a", metrics: { nothing_declared: 1 } }];
	eq(evidenceOf({ steps: THREE, versions: [{ id: "a" }], rows: ambiguous }).unplaced, 1);
});
check("a stage-less row goes to the step only it reports metrics for", () => {
	// MLSys: Simulate and Sandbox share goodput/TTFT; only Sandbox declares the
	// measured energy, so a direct sandbox run's row belongs under Sandbox.
	const steps = [
		{ step: "simulate", metrics: [{ name: "goodput_tok_s" }, { name: "estimated_energy_j_per_req" }] },
		{ step: "sandbox", metrics: [{ name: "goodput_tok_s" }, { name: "energy_j_per_req" }] },
	];
	const staged = { ts: "2026-11-28T10:00:00Z", variant_id: "a", metrics: { goodput_tok_s: 20, estimated_energy_j_per_req: 80 }, dims: { stage: "simulate", stage_index: "1", passed: "1" } };
	const gpu = { ts: "2026-11-28T11:00:00Z", variant_id: "a", metrics: { goodput_tok_s: 22, energy_j_per_req: 75.31 }, dims: { gpu: "RTX 5080" } };
	const ev = evidenceOf({ steps, versions: [{ id: "a" }], rows: [staged, gpu] as never });
	eq([ev.unplaced, ev.cells.get("a")!.get("sandbox")!.n], [0, 1]);
	// Only shared metrics: still not guessed.
	const shared = { ts: "2026-11-28T12:00:00Z", variant_id: "a", metrics: { goodput_tok_s: 21 }, dims: {} };
	eq(evidenceOf({ steps, versions: [{ id: "a" }], rows: [staged, shared] as never }).unplaced, 1);
});
check("gates from the spec (read defensively) and from its text", () => {
	const text = `workflows:
- id: screen
  steps: {workflows: [quick_check, full_run]}
  feedback:
  - {step: quick_check, metrics: [{name: coverage_ok}], gate: "coverage_ok >= 1"}
  - {step: full_run, metrics: [{name: score}]}
- id: quick_check
- id: full_run
`;
	eq(gatesFromText(text), { screen: { quick_check: "coverage_ok >= 1" } });
	// The same text is parsed once: every experiment of a spec asks for it.
	eq(gatesFromText(text) === gatesFromText(text), true, "kept per text");
	eq(gatesFromText("workflows: []\n"), {});
	const e = { id: "search", loops: ["screen"], dispatch: { loop: "screen" } } as unknown as MeExperiment;
	eq(experimentSteps(readAppSpec(text), e, text).map((s) => [s.step, s.gate ?? null]), [["quick_check", "coverage_ok >= 1"], ["full_run", null]]);
	eq(experimentSteps(readAppSpec(text), { ...e, loops: ["quick_check"], dispatch: {} } as MeExperiment), []);
});
check("a failed gate reads as what it was and what it needed", () => {
	eq(reasonInWords("filtered: sharpe_is_phase_mean - bench_sharpe_is -0.0277 < 0.1, trades 11 < 30"),
		"Sharpe in sample phase (average) minus bench sharpe in sample −0.0277, needs ≥ 0.1; trades 11, needs ≥ 30");
	eq(reasonInWords("dsr_p 0.151779 >= 0.05"), "DSR p 0.152, needs < 0.05");
	const ev = evidenceOf({ steps: [{ step: "bar_backtest", gate: "sharpe_is >= 0.5", metrics: [{ name: "sharpe_is" }] }], versions: [{ id: "a" }], rows: [row("a", "bar_backtest", 1, true, { sharpe_is: 0.7 })] });
	eq(ev.steps[0].metricLabel, "Sharpe in sample");
	eq(reasonInWords("no data for SPY"), "No data for SPY");
	eq(reasonInWords(""), "");
});
check("a pass/fail check shows its mark alone and never names a best", () => {
	// Every version passes the data check and fails the backtest: no best, no "tie".
	const rows = ["a", "b", "c"].flatMap((v) => [
		row(v, "quick_check", 1, true, { coverage_ok: 1 }),
		row(v, "full_run", 2, false, { score: 0.4, trades: 12 }, "score 0.4 < 0.5"),
	]);
	const ev = evidenceOf({ steps: THREE, versions: ["a", "b", "c"].map((id) => ({ id })), rows });
	eq(ev.steps.map((s) => !!s.flag), [true, false, false]);
	eq(ev.best, null);
	eq(bestWords(ev), "");
	eq(cellValue(ev.cells.get("a")!.get("quick_check")!, ev.steps[0]), "");
	eq(cellWords(ev.cells.get("a")!.get("quick_check")!, ev.steps[0]), "Quick check: passed");
	eq(cellValue(ev.cells.get("a")!.get("full_run")!, ev.steps[1]), "0.4");
});
check("words: rules, money, the queue", () => {
	eq(ruleInWords("p_value < 0.05 and held_out_score > 0"), "P value < 0.05 and held out score > 0");
	eq(ruleInWords("sla_ok == 1"), "SLA ok = 1");
	eq([usd(0), usd(0.004), usd(3.2), usd(1204.4)], ["$0", "<$0.01", "$3.20", "$1,204"]);
	const q = [
		{ experiment_id: "s", state: "running", variant_id: "a" },
		{ experiment_id: "s", state: "queued", branch_label: "b" },
		{ experiment_id: "s", state: "done", variant_id: "c" },
		{ experiment_id: "other", state: "running", variant_id: "d" },
	];
	eq([...runningVersions(q, "s")], ["a", "b"]);
});

check("a result naming no step is placed by the metrics it reports; others are named", () => {
	const direct: MeExperimentRow = { ts: "2026-11-21T00:00:00Z", variant_id: "e_06b_c12", metrics: { held_out_score: 0.9, p_value: 0.01 }, dims: {} };
	const odd: MeExperimentRow = { ts: "2026-11-21T00:01:00Z", variant_id: "z", metrics: { other: 1 }, dims: { stage: "elsewhere" } };
	const ev = evidenceOf({ steps: THREE, versions: [{ id: "a" }], rows: [...threeRows(), direct, odd] });
	eq(ev.cells.get("e_06b_c12")?.get("stress_test")?.value, 0.9, "placed under the step that reports its metrics");
	eq(ev.unplaced, 1);
	eq(ev.unplacedNames, ['Z at "Elsewhere"']);
});

check("why versions stopped, in words; long labels cut in the middle", () => {
	const ev = evidenceOf({ steps: THREE, versions: ["a", "b", "c", "d"].map((id) => ({ id })), rows: threeRows() });
	const why = stopReasons(ev);
	eq(why.some((t) => t.startsWith("D — Quick check: ")), true);
	eq(middleEllipsis("0.6B · 80% memory · concurrency 12", 20), "0.6B · 80%…rrency 12");
	eq(middleEllipsis("short", 20), "short");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ evidence: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
check("a workflow's service steps aren't reported as results that name no step (2026-12-07)", () => {
	const rows = [...threeRows(), row("a", "workload", 1, true, { requests: 12 }), row("b", "hardware", 2, true, { gpu_memory_gib: 16 })];
	eq(evidenceOf({ steps: THREE, versions: [{ id: "a" }, { id: "b" }], rows }).unplaced, 2, "unknown stages are still reported");
	const quiet = evidenceOf({ steps: THREE, versions: [{ id: "a" }, { id: "b" }], rows, quietStages: new Set(["workload", "hardware"]) });
	eq(quiet.unplaced, 0);
	eq(quiet.cells.get("a")!.get("full_run")!.state, "passed", "the columns are unchanged");
});

check("one answer: the leader in one line, ties named with what decides, short labels under one header (2026-12-07)", () => {
	const SIM: EvidenceStepSpec[] = [{ step: "simulate", gate: "meets_constraints >= 1", metrics: [{ name: "goodput_tok_s", better: "higher" }, { name: "tpot_ms_p99", better: "lower" }, { name: "meets_constraints", better: "higher" }] }];
	const rows = [
		row("c8", "simulate", 1, true, { goodput_tok_s: 22.4, tpot_ms_p99: 34.9, meets_constraints: 1, cost_usd: 0.001 }),
		row("c16", "simulate", 1, true, { goodput_tok_s: 22.4, tpot_ms_p99: 41.2, meets_constraints: 1, cost_usd: 0.001 }),
		row("c32", "simulate", 1, true, { goodput_tok_s: 22.4, tpot_ms_p99: 52.0, meets_constraints: 1, cost_usd: 0.001 }),
		row("c4", "simulate", 1, false, { goodput_tok_s: 19.2, tpot_ms_p99: 30.1, meets_constraints: 0, cost_usd: 0.001 }, "meets_constraints 0 < 1"),
	];
	const versions = [["c16", "16"], ["c32", "32"], ["c8", "8"], ["c4", "4"]].map(([id, v]) => ({ id, label: `Max concurrency = ${v}` }));
	const a = answerOf(evidenceOf({ steps: SIM, versions, rows, metric: "goodput_tok_s" }));
	eq(a.header, "Max concurrency");
	eq(a.rows.map((r) => [r.label, r.mark]), [["16", ""], ["32", ""], ["8", "best"], ["4", "failed"]]);
	eq(a.lead.startsWith("8 leads — 22.4"), true, a.lead);
	eq(/^tied with 16 and 32; TPOT p99 decides/.test(a.why), true, a.why);
	eq(answerOf(evidenceOf({ steps: SIM, versions, rows, metric: "goodput_tok_s" }), true).lead.startsWith("8 wins"), true);
	eq(a.rows[3].why?.startsWith("didn't pass"), true);
	const mixed = answerOf(evidenceOf({ steps: SIM, versions: [{ id: "c8", label: "Fast" }, { id: "c4", label: "Max concurrency = 4" }], rows, metric: "goodput_tok_s" }));
	eq([mixed.header, mixed.rows[0].label], ["Version", "Fast"], "labels that don't share a setting stay whole");
	{
		const broke = answerOf(evidenceOf({ steps: SIM, versions: [...versions, { id: "off", label: "Max concurrency = off" }], rows, metric: "goodput_tok_s" }), false,
			new Map([["off", "Stage 5 (simulate) failed: the module exited with code 2: UNSUPPORTED_AGENT_CONFIGURATION: HTTP 422: UNSUPPORTED_AGENT_CONFIGURATION: strategy.serving: non-continuous execution requires max_concurrency=1"]]));
		const row = broke.rows.find((r) => r.id === "off")!;
		eq([row.mark, row.value], ["run failed", "—"], "a refused run is said, not a bare dash");
		eq(row.why, "its run failed at Simulate — non-continuous execution requires max_concurrency=1");
		eq(runFailureWords("Server error"), "Server error");
	}
	eq(answerOf(evidenceOf({ steps: SIM, versions, rows: [], metric: "goodput_tok_s" })).lead, "", "no results: no answer yet");
});

check("one answer on a two-step chain: a version not at the last step yet shows its earlier number, named; runs count every step", () => {
	const TWO: EvidenceStepSpec[] = [
		{ step: "simulate", gate: "meets_constraints >= 1", metrics: [{ name: "goodput_tok_s", better: "higher" }, { name: "meets_constraints", better: "higher" }] },
		{ step: "sandbox", metrics: [{ name: "goodput_tok_s", better: "higher" }] },
	];
	const rows = [
		row("a", "simulate", 1, true, { goodput_tok_s: 22.4, meets_constraints: 1 }), row("b", "simulate", 1, true, { goodput_tok_s: 21.0, meets_constraints: 1 }),
		row("a", "sandbox", 2, true, { goodput_tok_s: 20.1, cost_usd: 0.02 }),
	];
	const a = answerOf(evidenceOf({ steps: TWO, versions: [{ id: "a", label: "A" }, { id: "b", label: "B" }], rows, metric: "goodput_tok_s" }));
	eq(a.metricLabel.endsWith("at Sandbox"), true, a.metricLabel);
	eq(a.rows.map((r) => [r.label, r.earlier ?? null]), [["A", null], ["B", "Simulate"]]);
	eq(a.foot, "3 runs · $0.02");
});

// ── Round 15: goal limits and ties (2026-12-16, tester feedback items 2 and 7) ──
// The tester's case: seven versions tie on goodput. Concurrency 4 has the worst
// TTFT p99 (over the 700 ms limit); 8, 16 and 32 share the best TTFT p99.
const SIM: EvidenceStepSpec[] = [{ step: "simulate", metrics: [
	{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }, { name: "tpot_ms_p99", better: "lower" },
] }];
const simRow = (v: string, ttft: number, tpot: number, goodput = 22.4): MeExperimentRow => ({
	ts: new Date(Date.UTC(2026, 11, 15, 0, t++)).toISOString(), variant_id: v,
	metrics: { goodput_tok_s: goodput, ttft_ms_p99: ttft, tpot_ms_p99: tpot }, dims: {},
});
const simRows = (c8Tpot = 12): MeExperimentRow[] => [
	simRow("c4", 1398.5, 10), simRow("c8", 560.1, c8Tpot), simRow("c16", 560.1, 15), simRow("c32", 560.1, 15),
];
const simVersions = ["c4", "c8", "c16", "c32"].map((id) => ({ id, label: `Max concurrency = ${id.slice(1)}` }));
const LIMIT = [{ metric: "ttft_ms_p99", op: "<=" as const, value: 700 }];

check("a tie-break keeps only the versions level on it (c4's TPOT no longer wins a tie it lost on TTFT)", () => {
	const ev = evidenceOf({ steps: SIM, versions: simVersions, rows: simRows(), metric: "goodput_tok_s" });
	// TTFT p99 ties c8/c16/c32 (560.1); TPOT p99 then separates those three. c4's TPOT (10) is the lowest overall but c4 is out of that tie.
	eq([ev.best?.version, ev.best?.decidedBy?.name], ["c8", "tpot_ms_p99"]);
});
check("a version over a goal limit is marked and never ranked", () => {
	const ev = evidenceOf({ steps: SIM, versions: simVersions, rows: simRows(), metric: "goodput_tok_s", limits: LIMIT });
	eq([...ev.over.keys()], ["c4"]);
	eq(ev.over.get("c4")?.includes("1,398.5") || ev.over.get("c4")?.includes("1398.5"), true, String(ev.over.get("c4")));
	eq(ev.best?.version, "c8");
	const a = answerOf(ev);
	eq(a.rows.map((r) => [r.id, r.mark]), [["c4", "over limit"], ["c8", "best"], ["c16", ""], ["c32", ""]]);
	eq(a.rows[0].why?.includes("700"), true, String(a.rows[0].why));
	eq(a.why.includes("1 version is over the limit and not ranked"), true, a.why);
});
check("level on every metric: tied, listed, nobody starred", () => {
	const ev = evidenceOf({ steps: SIM, versions: simVersions, rows: simRows(15), metric: "goodput_tok_s", limits: LIMIT });
	eq(ev.best?.decidedBy ?? null, null);
	eq(ev.best?.tied, ["c8", "c16", "c32"]);
	const a = answerOf(ev);
	eq(a.rows.map((r) => r.mark), ["over limit", "tied", "tied", "tied"]);
	eq(a.lead.startsWith("3 versions tie at "), true, a.lead);
	eq(a.why.startsWith("8, 16 and 32; nothing tells them apart yet"), true, a.why);
});
check("no version within the limit: no best, and the panel says so", () => {
	const rows = [simRow("c4", 1398.5, 10), simRow("c8", 900, 12)];
	const ev = evidenceOf({ steps: SIM, versions: simVersions.slice(0, 2), rows, metric: "goodput_tok_s", limits: LIMIT });
	eq(ev.best, null);
	const a = answerOf(ev);
	eq(a.lead, "No version is within the limit yet");
	eq(a.rows.map((r) => r.mark), ["over limit", "over limit"]);
});
check("a limit whose number nobody reported judges nothing", () => {
	const rows = [{ ...simRow("c4", 1, 1), metrics: { goodput_tok_s: 22.4 } }, { ...simRow("c8", 1, 1), metrics: { goodput_tok_s: 20 } }];
	const ev = evidenceOf({ steps: SIM, versions: simVersions.slice(0, 2), rows, metric: "goodput_tok_s", limits: LIMIT });
	eq(ev.over.size, 0);
	eq(ev.best?.version, "c4");
});

export const caseCount = checks.length;
