// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
// Fixtures are trimmed copies of real lum.id cycles (2026-11-24).
import type { MeCycleStep, MeCycleDetail } from "@/api/me";
import { liveRunLine } from "@/lib/run-live";
import { stageNote, firstLineOf, stepOutputLines, jobOutputs, saidParts, runSaid, runMark, runStepsShown, gateReasonWords, stepFiltered, userStopped, humanMetric, fmtMetricValue, primaryMetricKey, runMetrics, stepFailed, stepLabel, stepLine, runAnswer, vsUsual, runOutputs, runLimits, measuredOn, measuredLine, runFiles,
	notRun, retryWords, retryAtSec, runEndSec, gateStop, gateMissing, stepHeld, runGate, gateBasis, gateWords, meetsOp, runExperiment, primaryHigherIsBetter, isMeasuredRun,
	isFlagKey, isCountKey, beforeAfter, notApplied, sameVersionRuns, likeRuns, argsKey, usualBasisWords } from "./run-answer";
import { RUN_NOT_MEASURED, RUN_GPU_ENERGY, RUN_GATE_STOPPED, RUN_CALIBRATE_TOO_FEW, RUN_PAGE_CONTEXT } from "@/dev/run-page-fixtures";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const harvest = {
	ok: false,
	steps: [{ step_id: "engine_command", ok: true, output: { module: "harvest_outbox", out: { ok: false, outcome: "backend_unavailable", error: 'HTTP 500: {"detail":"internal server error","request_id":"91a6"}' } } }],
	summary: {
		duration_s: 61.933, outcome: "backend_unavailable", ok: false,
		error: 'HTTP 500: {"detail":"internal server error","request_id":"91a6"}',
		metrics: { deployed: 0, new_results: 0, new_telemetries: 0, pending: 0, rejected: 0 },
	},
} as unknown as MeCycleDetail;

const simulate = {
	ok: true,
	steps: [{ step_id: "engine_command", ok: true, output: { module: "simulate", out: { ok: true, summary: "meets every performance constraint" } } }],
	summary: {
		duration_s: 4.199, outcome: "ran", ok: true,
		assets_used: { metric: { name: "goodput_tok_s", higher_is_better: true } },
		primary_metric: { name: "objective", value: 22.4 },
		metrics: {
			completion_rate: 1, config_hash: "6c78", decode_tok_s: 41.81, e2e_ms_p99: 5849, goodput_tok_s: 22.4,
			objective: 22.4, objective_metric: "goodput_tok_s", seed: 42, throughput_tok_s: 22.4, ttft_ms_p99: 709.7,
			vram_peak_gib: 12.49, summary: "meets every performance constraint", task: "9.2",
		},
	},
} as unknown as MeCycleDetail;

// A trimmed real simulate run's output shape (mlsys-research, 2026-11-25).
const limited = { ok: true, summary: {}, steps: [{ id: "simulate", output: { ok: true, out: {
	constraints: [
		{ metric: "ttft_ms_p99", op: "<=", value: 2000, observed: 1830.4, met: true },
		{ metric: "completion_rate", op: ">=", value: 0.99, observed: 0.97, met: false },
		{ metric: "tpot_ms_p99", op: "<=", observed: 41 },
	],
	holdouts_text: "1 of 2 met",
	fleet_job: "office:fm:wfl-1b318383-cd9c-4f7d-8d77-b6a3c59a1821",
	measured_on: "Simulator (RTX 5080 profile v1.21)",
} } }] } as unknown as MeCycleDetail;
check("limits: what the run was held to, in words, met or missed", () => {
	const L = runLimits(limited);
	eq(L.map((l) => [l.label, l.rule, l.met]), [["TTFT p99", "≤ 2,000 ms", true], ["Completion rate", "≥ 99%", false], ["TPOT p99", "no limit set", null]]);
	eq(runLimits(null), []);
});
check("a quant backtest: the P&L and the verdict sentence reach the answer, counters come after", () => {
	const poll = {
		ok: true,
		steps: [{ step_id: "engine_command", ok: true, output: { module: "backtest", out: { ok: true } } }],
		summary: {
			ok: true, duration_s: 34.5, primary_metric: { name: "real_tape", value: 1 },
			metrics: {
				all_axes_real: 1, backtests_open: 0, backtests_resolved: 1, experiment_rows: 2, prints_replayed: 1783,
				real_tape: 1, realized_pnl_ticks_per_lot: 3819.565, results_count: 1, results_real_tape: 1, tape_window_secs: 604800,
				replay_note: "replay=pg_tape, signals=recorded, settlement=resolved: recorded prices, recorded signals, realised payoff",
				result_summary: "Real on all three axes: traded 9,200 lots and made 35,140,000 ticks (+3,820 per lot) on KXHIGHDEN-26SEP28-T73.",
			},
		},
	} as unknown as MeCycleDetail;
	const tiles = runMetrics(poll, 6).map((m) => m.key);
	eq(tiles[0], "real_tape", "the declared primary leads");
	eq(tiles.includes("realized_pnl_ticks_per_lot"), true, "the P&L is not crowded out by counters");
	eq(tiles.indexOf("realized_pnl_ticks_per_lot") < tiles.indexOf("backtests_open") || !tiles.includes("backtests_open"), true);
	eq(runAnswer(poll).sentence.startsWith("Real on all three axes"), true, "the verdict sentence is the answer");
	eq(runOutputs(poll).text?.startsWith("replay=pg_tape"), true, "provenance goes to what it produced, not the answer");
});

check("measured line: the instrument in words, or why it was not measured", () => {
	eq(measuredLine({ measured_on: "NVIDIA GeForce RTX 5080 at office", status: "measured" }), { measured: true, text: "Measured on NVIDIA GeForce RTX 5080 at office" });
	eq(measuredLine({ status: "not_measured", measured_on: null, summary: "Not measured on a GPU: every RTX 5080 was busy." }), { measured: false, text: "Not measured on a GPU: every RTX 5080 was busy." });
	eq(measuredLine({ status: "not_measured", summary: "queued" }), { measured: false, text: "Not measured" });
	eq(measuredLine({ objective: 22.4 }), null);
	eq(measuredLine(null), null);
});
check("measured on, and outputs drop embedded ids and _text suffixes", () => {
	eq(measuredOn(limited), "Simulator (RTX 5080 profile v1.21)");
	const f = runOutputs(limited).fields;
	if (f.some((x) => /wfl-|1b318383/.test(x.value))) throw new Error("fleet job id leaked: " + JSON.stringify(f));
	eq(f.find((x) => x.label === "Holdouts")?.value, "1 of 2 met");
});
check("metric names: units and acronyms", () => {
	eq(humanMetric("goodput_tok_s"), { label: "Goodput", unit: "tok/s" });
	eq(humanMetric("ttft_ms_p99"), { label: "TTFT p99", unit: "ms" });
	eq(humanMetric("vram_peak_gib"), { label: "VRAM peak", unit: "GiB" });
	eq(humanMetric("backtests_resolved"), { label: "Backtests resolved", unit: "" });
	eq(humanMetric("realized_pnl_ticks"), { label: "Realized PnL", unit: "ticks" });
	eq(humanMetric("e2e_ms_p50"), { label: "E2E p50", unit: "ms" });
});
check("metric values read naturally", () => {
	eq(fmtMetricValue(22.4, "tok/s"), "22.4 tok/s");
	eq(fmtMetricValue(709.7, "ms"), "709.7 ms");
	eq(fmtMetricValue(1, "", "completion_rate"), "100%");
	eq(fmtMetricValue(0.853, "", "accuracy"), "85.3%");
	eq(fmtMetricValue(5849, "ms"), "5,849 ms");
});
check("primary metric: the declared one, not 'objective'", () => eq(primaryMetricKey(simulate), "goodput_tok_s"));
check("run metrics: primary first, no bookkeeping, no duplicate values", () => {
	const ks = runMetrics(simulate).map((m) => m.key);
	eq(ks[0], "goodput_tok_s");
	for (const bad of ["seed", "config_hash", "objective", "task", "throughput_tok_s"]) if (ks.includes(bad)) throw new Error(`kept ${bad}: ${ks}`);
	if (!ks.includes("ttft_ms_p99")) throw new Error(String(ks));
});
check("a clean exit with out.ok=false is a FAILED step", () => {
	eq(stepFailed(harvest.steps![0]), true);
	eq(stepFailed(simulate.steps![0]), false);
});
check("engine_command gets a human name", () => {
	eq(stepLabel(harvest.steps![0]), "Ran harvest outbox");
	eq(stepLabel({ step_id: "score_docs", ok: true } as never), "Score docs");
	eq(stepLabel({ step_id: "engine_command", ok: true } as never), "Ran the app's command");
});
check("step line: the reason, in words", () => {
	eq(stepLine(harvest.steps![0]), "Server error (HTTP 500)");
	eq(stepLine(simulate.steps![0]), "Meets every performance constraint");
});
check("answer: failed", () => eq(runAnswer(harvest), { tone: "failed", headline: "Failed after 1m 02s", sentence: "Server error (HTTP 500)", raw: 'HTTP 500: {"detail":"internal server error","request_id":"91a6"}' }));
check("answer: succeeded with its finding", () => eq(runAnswer(simulate), { tone: "ok", headline: "Succeeded in 4s", sentence: "Meets every performance constraint" }));
check("answer: a fast failure with no reason says so", () =>
	eq(runAnswer({ ok: false, steps: [], summary: {} } as unknown as MeCycleDetail, { durationS: 0.723 }).sentence, "No reason was recorded"));
check("answer: nothing loaded yet, list row says running", () => eq(runAnswer(null, { running: true }).tone, "running"));
check("answer: list says failed, detail not loaded — no invented reason", () => eq(runAnswer(null, { ok: false, durationS: 62 }), { tone: "failed", headline: "Failed after 1m 02s", sentence: "" }));
check("counts that contain 'rate' are not rates", () => eq(fmtMetricValue(1, "", "proposals_generated"), "1"));
check("equal counts without a unit both stay", () => {
	const d = { ok: true, summary: { metrics: { cases_total: 12, cases_passed: 12 } } } as unknown as MeCycleDetail;
	eq(runMetrics(d).map((m) => m.key), ["cases_total", "cases_passed"]);
});
check("a step-only error is the raw text triage sees", () => {
	const d = { ok: false, steps: [{ step_id: "analyst", ok: false, error: "ModuleNotFoundError: No module named 'skills.analyst'" }], summary: {} } as unknown as MeCycleDetail;
	const a = runAnswer(d);
	eq(a.raw, "ModuleNotFoundError: No module named 'skills.analyst'");
	eq(a.sentence, "App error: No module named 'skills.analyst'");
});
check("summary.step_errors is a reason too", () =>
	eq(runAnswer({ ok: false, steps: [], summary: { step_errors: [{ step: "x", error: "HTTP Error 503: Service Unavailable" }] } } as unknown as MeCycleDetail).sentence, "Service unavailable (HTTP 503)"));
check("outputs: the command's sentence and short results, not noise or shown metrics", () => {
	const d = { ok: true, steps: [{ step_id: "engine_command", ok: true, output: { module: "kol_poll", out: { ok: true,
		result_summary: "Real on all three axes: traded 9,200 lots and made 35,140,000 ticks (+3,820 per lot) on KXHIGHDEN-26SEP28-T73.",
		symbol: "KXHIGHDEN-26SEP28-T73", replay_verdict: "real", settlement: "resolved", presentable_as_performance: true,
		claim_id: "a44e5d46-c85a-40b8-a69f-5dc6358cd70f", backtests_resolved: 3 } } }],
		summary: { metrics: { backtests_resolved: 3 } }, memories_learned: [{ title: "Tape-covered symbols resolve real" }] } as unknown as MeCycleDetail;
	const o = runOutputs(d);
	if (!o.text?.startsWith("Real on all three axes")) throw new Error(String(o.text));
	eq(o.fields.map((f) => f.label), ["Symbol", "Replay verdict", "Settlement", "Presentable as performance"]);
	eq(o.memories, ["Tape-covered symbols resolve real"]);
});
check("vs usual", () => {
	eq(vsUsual(22.4, [20, 20, 20]), { text: "+12% vs usual", better: true });
	eq(vsUsual(700, [800, 800, 800], false), { text: "-12% vs usual", better: true });
	eq(vsUsual(1, [1, 2]), null);
	// 2026-12-21 pass: a profit of $7.22 against a usual −$17.04 read "+142% vs usual". Against a negative or zero
	// baseline, or a change over five times it, the difference is said in the metric's own unit.
	const usd = (v: number) => `$${v.toFixed(2)}`;
	eq(vsUsual(7.22, [-17.04, -17.04, -17.04], true, usd), { text: "+$24.26 vs usual", better: true });
	eq(vsUsual(-20, [-17.04, -17.04, -17.04], true, usd), { text: "−$2.96 vs usual", better: false });
	eq(vsUsual(5, [0, 0, 0], true, usd), { text: "+$5.00 vs usual", better: true });
	eq(vsUsual(70, [10, 10, 10], true, usd), { text: "+$60.00 vs usual", better: true }, "over 500%");
	eq(vsUsual(4, [0.5, 0.5, 0.5]), { text: "+3.5 vs usual", better: true }, "no unit: the plain number");
	eq(vsUsual(-17.04, [-17.04, -17.04, -17.04], true, usd), { text: "same as usual", better: true });
});
check("files: inlined documents and sidecars become files; results.json always", () => {
	const design = '{\n "schema": "mlab.v1",\n "id": "baseline",\n "infra": "rtx5080_x1",\n "rationale": "Explicit Qwen3/BF16 baseline on one card, nothing tuned yet."\n}';
	const d = { ok: true, files: { proposal: { try: "C16" } }, steps: [{ step_id: "engine_command", ok: true, output: { module: "simulate", out: { ok: true,
		metrics: { design_text: design, gpu: "rtx_5080", holdouts_text: "2 of 2 met" } } } }], summary: {} } as unknown as MeCycleDetail;
	const f = runFiles(d);
	eq(f.map((x) => x.name), ["proposal.json", "design.json", "results.json"]);
	eq(f[1].label, "Design");
	if (!f[1].content.includes('"schema": "mlab.v1"')) throw new Error("design not pretty JSON");
	eq(runFiles({ ok: true, steps: [], summary: {} } as unknown as MeCycleDetail), []);
});
check("files: a step's written answer (the run summary) comes first, in full", () => {
	const said = "- Workload: 12 requests\n- Simulate: 22.4 tok/s, under the SLA\n- Next: try 16 concurrent";
	const d = { ok: true, steps: [], summary: { stages: [
		{ loop: "workload", status: "done", outputs: { requests: 12 } },
		{ loop: "simulate", status: "done", metrics: { goodput: 22.4 } },
		{ loop: "summary", status: "done", outputs: { result: said } },
		{ loop: "ask", status: "done", outputs: { result: "   " } },
	] } } as unknown as MeCycleDetail;
	const f = runFiles(d);
	eq(f.map((x) => [x.name, x.label]), [["summary.txt", "Summary"]]);
	eq(f[0].said, true, "a step's answer in words is shown open, as text");
	eq(f[0].content, said);
});

// ── round 10 (2026-11-28): one verdict per run page ─────────────────────
const NOW = 1795865046.765 + 3600; // an hour after the refused run ended
check("a refused / not-measured run didn't run: not Succeeded, the app's reason, a retry time", () => {
	const a = runAnswer(RUN_NOT_MEASURED, { now: NOW });
	eq([a.tone, a.headline], ["not_run", "Didn't run"]);
	eq(a.sentence.startsWith("Not measured on a GPU: your daily budget of 12 GPU measurements is used"), true);
	if (!a.retry?.startsWith("Try again after ")) throw new Error(String(a.retry));
	if (!a.retry.endsWith("(in about 4 h)")) throw new Error(a.retry);
	eq(notRun(RUN_GPU_ENERGY), null);
	// The retry time is said in words, never as a "Retry after 18,000" tile.
	eq(runMetrics(RUN_NOT_MEASURED, 99).some((m) => m.key === "retry_after"), false);
	eq(notRun(simulate), null);
});
check("not run without the app's words, and the retry forms", () => {
	const d = { ok: true, ts: "20261128T000000Z", summary: { duration_s: 10, metrics: { status: "not_measured", retry_after: "2026-11-28T01:00:00Z" } }, steps: [] } as unknown as MeCycleDetail;
	const nr = notRun(d, Date.UTC(2026, 10, 28, 0, 30) / 1000)!;
	eq(nr.sentence, "It wasn't measured");
	eq(nr.retry, "Try again in about 30 min");
	eq(retryAtSec({ ...d, summary: { duration_s: 10, metrics: { status: "not_measured", retry_after: 600 } } } as unknown as MeCycleDetail), Date.UTC(2026, 10, 28) / 1000 + 610);
	eq(retryWords(100, 200), "You can try again now");
	eq(retryWords(10_000 + 7200, 10_000, () => "3:00 AM").startsWith("Try again after 3:00 AM"), true);
	eq(runAnswer({ ...d, ok: false } as unknown as MeCycleDetail).tone, "failed");
});
check("a gate stop is one verdict: Stopped after Simulate, the missed limit, the held step", () => {
	const a = runAnswer(RUN_GATE_STOPPED);
	eq(a.tone, "stopped");
	eq(a.headline, "Stopped after Simulate");
	eq(a.sentence, "Missed TTFT p99 (2,173.1 ms > 2,000 ms); Sandbox held (not run)");
	const g = gateStop(RUN_GATE_STOPPED)!;
	eq(g.held, ["Sandbox"]);
	eq(gateStop(RUN_GPU_ENERGY), null);
});
check("a held step neither failed nor succeeded", () => {
	const held = RUN_GATE_STOPPED.steps[1];
	eq([stepHeld(held), stepFailed(held), stepLine(held)], [true, false, "Held (not run)"]);
	eq(stepHeld(harvest.steps![0]), false);
});
check("limits: raw and calibrated side by side; which numbers the gate checks", () => {
	const L = runLimits(RUN_GATE_STOPPED);
	eq(L.map((l) => [l.label, l.observed, l.met, l.calibrated?.observed, l.calibrated?.met]), [["TTFT p99", "2,173.1 ms", false, "1,281 ms", true], ["Completion rate", "100%", true, "100%", true]]);
	const gate = runGate(RUN_GATE_STOPPED);
	eq(gate, "calibrated_meets_constraints >= 1");
	eq(gateBasis(gate), "calibrated");
	eq(gateBasis("meets_constraints >= 1"), "raw");
	eq(gateWords("calibrated_meets_constraints >= 1 and n >= 30"), "Calibrated meets constraints ≥ 1 and n ≥ 30");
	eq(runGate(simulate, "score >= 0.5"), "score >= 0.5");
	// Simulate's own results lacked the number its gate reads: say so.
	eq(gateMissing(RUN_GATE_STOPPED)?.words, "Simulate's results didn't include Calibrated meets constraints, so its gate couldn't pass");
	eq(gateMissing(RUN_GPU_ENERGY), null);
	eq([meetsOp(1, "<", 2), meetsOp(2, ">=", 2), meetsOp(1, "~", 2)], [true, true, null]);
});
check("the experiment's own metric leads, its limits are pinned next to it", () => {
	const e = runExperiment(RUN_GPU_ENERGY, RUN_PAGE_CONTEXT.experiments)!;
	eq(e.id, "serve_9_2_energy");
	eq(primaryMetricKey(RUN_GPU_ENERGY, e), "estimated_energy_j_per_tok");
	eq(primaryHigherIsBetter(RUN_GPU_ENERGY, e), false);
	const ms = runMetrics(RUN_GPU_ENERGY, 6, e);
	eq(ms.slice(0, 3).map((m) => m.key), ["estimated_energy_j_per_tok", "ttft_ms_p99", "completion_rate"]);
	// Measured on the GPU: the estimate's name, a measurement's label.
	eq([ms[0].label, ms[0].text], ["Energy", "0.366 J per token"]);
	// No experiment, or the experiment's metric wasn't recorded: the app's metric.
	eq(primaryMetricKey(RUN_GPU_ENERGY), "goodput_tok_s");
	eq(primaryMetricKey(RUN_NOT_MEASURED, runExperiment(RUN_NOT_MEASURED, RUN_PAGE_CONTEXT.experiments)), null);
	eq(runExperiment(RUN_GATE_STOPPED, RUN_PAGE_CONTEXT.experiments)?.id, "serve_9_2");
	eq(runExperiment(RUN_GPU_ENERGY, []), null);
});
check("units: J, W, per token, per request, GiB; estimated said unless measured", () => {
	eq(humanMetric("energy_j_per_tok"), { label: "Energy", unit: "J per token" });
	eq(humanMetric("energy_j_per_req_net"), { label: "Energy (net)", unit: "J per request" });
	eq(humanMetric("power_w_avg"), { label: "Power (average)", unit: "W" });
	eq(humanMetric("energy_j"), { label: "Energy", unit: "J" });
	eq(humanMetric("kv_peak_gib"), { label: "KV peak", unit: "GiB" });
	eq(humanMetric("estimated_energy_j_per_req"), { label: "Energy (estimated)", unit: "J per request" });
	eq(humanMetric("estimated_energy_j_per_req", { measured: true }), { label: "Energy", unit: "J per request" });
	eq(fmtMetricValue(40.98, "J per request"), "40.98 J per request");
	eq(isMeasuredRun(RUN_GPU_ENERGY), true);
	eq(isMeasuredRun(RUN_CALIBRATE_TOO_FEW), false);
});
check("flags read yes/no; counts get no 'vs usual'", () => {
	eq(fmtMetricValue(1, "", "calibrated_meets_constraints"), "yes");
	eq(fmtMetricValue(0, "", "meets_all_workloads"), "no");
	eq(fmtMetricValue(1, "", "same_gpu_as_simulated"), "yes");
	eq(fmtMetricValue(0, "", "holdouts_met"), "0");
	eq(fmtMetricValue(1.8502, "", "ratio_ttft_ms_p99"), "×1.85");
	eq(humanMetric("ratio_ttft_ms_p99"), { label: "TTFT p99 ratio", unit: "" });
	eq(humanMetric("ratio_decode_tok_s"), { label: "Decode ratio", unit: "" });
	eq([isCountKey("n_designs"), isCountKey("energy_n_models"), isCountKey("resamples_asked"), isCountKey("goodput_tok_s"), isCountKey("error_after_pct")], [true, true, true, false, false]);
	eq([isFlagKey("calibrated"), isFlagKey("calibrated_goodput_tok_s"), isFlagKey("meets_constraints")], [true, false, true]);
});
check("before → after: one line, better or worse, with the run's own status words", () => {
	const p = beforeAfter(RUN_CALIBRATE_TOO_FEW);
	eq(p.map((x) => [x.label, x.text, x.better]), [["Error", "64.8% → 136.4% (worse; not applied: 1 more design needed)", false]]);
	eq(notApplied(RUN_CALIBRATE_TOO_FEW), "not applied: 1 more design needed");
	const fitted = { ok: true, summary: { metrics: { status: "fitted", error_before_pct: 73.1, error_after_pct: 10.9 } }, steps: [] } as unknown as MeCycleDetail;
	eq(beforeAfter(fitted)[0].text, "73.1% → 10.9% (better)");
	eq(beforeAfter(simulate), []);
	// The pair is a line, not two tiles.
	const ks = runMetrics(RUN_CALIBRATE_TOO_FEW, 99).map((m) => m.key);
	eq(ks.includes("error_before_pct") || ks.includes("error_after_pct"), false);
});
check("vs usual reads the same version's runs", () => {
	const rows = [{ ts: "a", branch_label: "v1" }, { ts: "b", branch_label: "v2" }, { ts: "c" }];
	eq(sameVersionRuns(rows, "v1").map((r) => r.ts), ["a"]);
	eq(sameVersionRuns(rows, null).length, 3);
});
// 2026-12-20 onboarding pass: My case on NorthSun said "-85% vs usual" against six earlier runs on other cases.
check("vs usual compares like with like: version, code and inputs", () => {
	const rows = [
		{ ts: "6", args: { case: "NorthSun", question: "Q1" } },
		{ ts: "5", args: { question: "Q1", case: "NorthSun", style: "" } },
		{ ts: "4", args: { case: "PremierOil", question: "Q4" } },
		{ ts: "3" },
		{ ts: "2", args: { case: "NorthSun", question: "Q1" }, branch_label: "terse" },
		{ ts: "1", args: { case: "NorthSun", question: "Q1" }, git: { ref: "cc/my-first" } },
		{ ts: "0", args: { case: "NorthSun", question: "Q1" }, git: { ref: "refs/heads/main" } },
	];
	// Key order and empty inputs don't matter; another case, a version or a draft branch does. The run itself is out.
	eq(likeRuns(rows, rows[0]).map((r) => r.ts), ["5", "0"]);
	// A run that said no inputs compares only with runs that said none (or only empty ones).
	eq(likeRuns([...rows, { ts: "9", args: { style: "" } }], { ts: "x" }).map((r) => r.ts), ["3", "9"]);
	eq(likeRuns(rows, { ts: "y", args: { case: "NorthSun", question: "Q1" }, branch_label: "terse" }).map((r) => r.ts), ["2"]);
	// A run that said no inputs ran its file's own values: with its commit known, only runs of that commit compare
	// (2026-12-21 pass: a re-take's My case against the earlier copy's My case, made with another case).
	const noInputs = [{ ts: "a", git: { sha: "1111111aaaa" } }, { ts: "b", git: { sha: "2222222bbbb" } }, { ts: "c", git: { sha: "1111111" } }, { ts: "d" }];
	eq(likeRuns(noInputs, { ts: "x", git: { sha: "1111111aaaa" } }).map((r) => r.ts), ["a", "c"]);
	eq(likeRuns(noInputs, { ts: "x" }).map((r) => r.ts), ["a", "b", "c", "d"], "commit unknown: as before");
	eq(likeRuns([{ ts: "a", args: { case: "X" }, git: { sha: "2222222" } }], { ts: "x", args: { case: "X" }, git: { sha: "1111111" } }).map((r) => r.ts), ["a"], "with inputs, the inputs decide");
	eq([argsKey(undefined), argsKey({}), argsKey({ a: "" }), argsKey({ b: ["x", "y"], a: 1 }) === argsKey({ a: "1", b: ["x", "y"] })], [null, null, null, true]);
	eq([usualBasisWords(6, true), usualBasisWords(1, false)], ["this run against its last 6 runs with the same inputs", "this run against its last 1 run"]);
});
check("a gate that said no is a stop, not a success", () => {
	eq(gateReasonWords("filtered: sharpe_is_phase_mean 0.3349 < 0.5, trades 11 < 30"), "Sharpe is phase (average) 0.3349 < 0.5, trades 11 < 30");
	eq(gateReasonWords("dsr_p 0.15 >= 0.05 and oos_sharpe -0.45 <= 0"), "DSR p 0.15 >= 0.05 and OOS sharpe -0.45 <= 0");
	const d = { ok: true, summary: { filtered_at: "bar_backtest", reason: "sharpe_is_phase_mean 0.3349 < 0.5, trades 11 < 30",
		stages: [{ loop: "data_check", status: "done" }, { loop: "bar_backtest", status: "filtered", reason: "sharpe_is_phase_mean 0.3349 < 0.5, trades 11 < 30" }, { loop: "robustness", status: "skipped" }] },
		steps: [{ step_id: "bar_backtest", output_summary: "filtered: sharpe_is_phase_mean 0.3349 < 0.5, trades 11 < 30" }] } as unknown as MeCycleDetail;
	const a = runAnswer(d, { ok: true });
	eq([a.tone, a.headline, a.sentence], ["stopped", "Stopped at Bar backtest", "Didn't pass its gate: Sharpe is phase (average) 0.3349 < 0.5, trades 11 < 30; Robustness not run"]);
	const st = d.steps![0];
	eq([stepFiltered(st), stepLine(st)], [true, "Didn't pass its gate: Sharpe is phase (average) 0.3349 < 0.5, trades 11 < 30"]);
});
check("a step whose row only says done speaks from the run's stage row (My Serving Lab Ask, 2026-12-10)", () => {
	const stages = [
		{ loop: "simulate", status: "done", measured_on: "MLSys simulator 1.24.0 · task 9.2", outputs: { goodput_tok_s: 22.4 } },
		{ loop: "ask", status: "done", outputs: { result: "*   **Design Check:** The baseline fits 10 of 32 requests.\n*   **Next:** try chunked prefill." } },
	];
	const ask = { step_id: "ask", ok: true, output_summary: "done" } as unknown as MeCycleStep;
	const sim = { step_id: "simulate", ok: true, output_summary: "done" } as unknown as MeCycleStep;
	eq(stepLine(ask, stageNote(stages, "ask")), "Design Check: The baseline fits 10 of 32 requests.");
	eq(stepLine(sim, stageNote(stages, "simulate")), "MLSys simulator 1.24.0 · task 9.2");
	eq(stepLine(sim), "", "\"done\" alone says nothing the chip doesn't");
	eq(stageNote(stages, "nope"), {});
	eq(stageNote(undefined, "ask"), {});
	eq(firstLineOf("\n\n## Heading here\nmore"), "Heading here");
	eq(firstLineOf("x".repeat(200), 10), "xxxxxxxxx…");
});
check("a run stopped by hand is cancelled, not failed", () => {
	eq([userStopped("user_stopped"), userStopped("stopped by user"), userStopped("user stopped the server")], [true, true, false]);
	const a = runAnswer({ ok: false, summary: { error: "user_stopped" } } as unknown as MeCycleDetail, { ok: false, durationS: 166 });
	eq([a.tone, a.headline], ["cancelled", "Cancelled after 2m 46s"]);
});
check("when the run ended", () => {
	eq(runEndSec(RUN_NOT_MEASURED), 1795865046.765);
	eq(runEndSec({ ts: "20261128T000000Z", summary: { duration_s: 5 }, steps: [] } as unknown as MeCycleDetail), Date.UTC(2026, 10, 28) / 1000 + 5);
});

// The operator's umbrella run (2026-11-30): it succeeded but read "rows 1".
const UMBRELLA = {
	ok: true,
	steps: [
		{ step_id: "compute", ok: true, output: { rows: 1, job_id: "home:ll:req-1", outputs: {
			verdict: ['{"umbrella_needed": 1, "verdict_confidence": 1.0, "headline": "Yes - take an umbrella"}'],
			brief: ["Yes, bring an umbrella. High chance of showers."],
		} } },
		{ step_id: "promoted", ok: true },
	],
	summary: { metrics: { rows: 1, umbrella_needed: 1, verdict_confidence: 1 } },
} as unknown as MeCycleDetail;
check("what the run said: the line first, then the record; no 'rows' tile", () => {
	const said = runSaid(UMBRELLA);
	eq(said.map((p) => p.name), ["brief", "verdict"]);
	eq(said[0].text, "Yes, bring an umbrella. High chance of showers.");
	eq(said[1].fields?.find((f) => f.key === "headline")?.value, "Yes - take an umbrella");
	eq(said[1].fields?.find((f) => f.key === "verdict_confidence")?.value, "1");
	eq(runMetrics(UMBRELLA).some((m) => m.key === "rows"), false);
	eq(runSaid(null), []);
	eq(runSaid({ ok: true, steps: [{ step_id: "compute", ok: true, output: { rows: 3 } }] } as unknown as MeCycleDetail), []);
});
check("a kept run says so; its mark isn't a step", () => {
	eq(runMark(UMBRELLA), "kept");
	eq(runStepsShown(UMBRELLA.steps ?? []).map((s) => s.step_id), ["compute"]);
	eq(runMark({ steps: [{ step_id: "discarded" }] } as unknown as MeCycleDetail), "discarded");
	eq(runMark({ steps: [] } as unknown as MeCycleDetail), null);
});

check("a run in flight, in words", () => {
	eq(liveRunLine({ queued: true }), "Queued — it starts when the scheduler picks it up");
	eq(liveRunLine({}), "Starting — getting its steps ready");
	eq(liveRunLine({ job: { site: "home", status: "queued" } }), "Waiting for a machine on Home");
	const prog = { batch_progress: { overall_progress: { completed_nodes: 2, raw_nodes: 3, percentage: 66.7 } } };
	eq(liveRunLine({ job: { site: "home", status: "running" } }, { status: "running", site: "home", progress: prog }), "Running on Home · 2 of 3 steps done");
	eq(liveRunLine({ job: { site: "office" } }, { status: "running", progress: { "data probing": { completed: true }, execution: { completed: false } } }), "Running on Office · running the steps");
	eq(liveRunLine({ job: { site: "home", status: "succeeded" } }), "Finishing — saving what it found");
});

check("Try it reads a job result the same way", () => {
	const res = { id: "home:ll:req-1", outputs: { chat_histories: {}, outputs: { graph_0: { brief: ["Yes."], verdict: ['{"umbrella_needed": 1}'] } } } };
	eq(Object.keys(jobOutputs(res) ?? {}), ["brief", "verdict"]);
	eq(saidParts(jobOutputs(res)).map((p) => p.text ?? p.fields?.[0]?.value), ["Yes.", "1"]);
	eq(jobOutputs({ outputs: { graph_0: { x: ["1"] } } }), { x: ["1"] });
	eq(jobOutputs(null), undefined);
});

check("one line per step for the canvas", () => {
	const lines = stepOutputLines({ brief: ["Yes, bring an umbrella.\nMore."], verdict: ['{"umbrella_needed": 1, "rain_probability_pct": 76, "headline": "Yes"}'] });
	eq(lines.brief, "Yes, bring an umbrella.");
	eq(lines.verdict.split(" · ").length, 3);
	eq(stepOutputLines({ x: ["a".repeat(200)] }, 20).x.length, 20);
	eq(stepOutputLines(undefined), {});
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
