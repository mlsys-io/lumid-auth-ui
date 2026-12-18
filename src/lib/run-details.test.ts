// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import {
	cleanLogMessage, cycleSeconds, resolveRun, everyNumber, asLiveSteps, finishedRunFor, liveRunNear, liveStepSeconds, liveGpuOf, liveStepsLine, liveStepWord, liveWhereWords, measuringWords, measurementCostWords, measurementsCostWords, logEntriesOf, stepProgressAge, stepProgressFraction, stepProgressWords, logTone, measurementName, measurementState, measurementTimes, mergeLog,
	runFacts, servedWords, measurementWhere, measurementReused, stageJobs, stageTimeline, usageTotals, type RunMeasurement,
} from "./run-details";
import { pressedRunsToShow, pressSeen, pressesToShow, queueTilesToShow, PRESS_HOLD_S } from "./run-live";
import { fromCycleId, toCycleId } from "./cycle-id";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

check("the rail shows a pressed run of this app until a feed or queue tile draws its workflow", () => {
	const r = (loop: string, ts: string, app = "mlsys-research") => ({ app, loop, ts });
	eq(pressedRunsToShow([r("simulate", "20261212T135300Z"), r("sandbox", "20261212T135400Z"), r("x", "20261212T135500Z", "other")], "mlsys-research", []).map((x) => x.loop),
		["sandbox", "simulate"], "newest first, this app only");
	eq(pressedRunsToShow([r("simulate", "20261212T135300Z")], "mlsys-research", ["simulate"]), [], "already drawn");
	eq(pressedRunsToShow(null, "a", []), [], "nothing");
	eq(pressedRunsToShow([r("w", "1"), r("w", "1")], "mlsys-research", []).length, 1, "one tile per press");
	eq(toCycleId(fromCycleId("20261212T135339Z")), "20261212T135339Z", "press time round-trips");
	ok(Number.isNaN(fromCycleId("nope")), "a bad id is no time");
});

check("a press shows at once, one tile per version, until lum.id lists it", () => {
	const p = { app: "lab", loop: "gpu_check", versions: ["v1", "v2"], at: 1000 };
	eq(pressesToShow([p], "lab", 1002, []).map((x) => x.version), ["v1", "v2"], "both versions at once");
	eq(pressesToShow([p], "other", 1002, []), [], "another app's press");
	eq(pressesToShow([p], "lab", 1000 + PRESS_HOLD_S + 1, []), [], "too old");
	eq(pressesToShow([p], "lab", 1010, [{ loop: "gpu_check", at: 995 }]).map((x) => x.version), ["v2"], "one unnamed row covers one version, not the batch (clock slack)");
	eq(pressesToShow([p], "lab", 1010, [{ loop: "gpu_check", at: 995, version: "v1" }, { loop: "gpu_check", at: 996, version: "v2" }]), [], "every version listed");
	eq(pressesToShow([p], "lab", 1010, [{ loop: "gpu_check", at: 995, version: "v2" }]).map((x) => x.version), ["v1"], "a named row covers exactly its version");
	eq(pressesToShow([p], "lab", 1010, [{ loop: "gpu_check", at: 900 }]).length, 2, "an older row is not this press");
	eq(pressesToShow([{ ...p, versions: [] }], "lab", 1001, []).map((x) => x.version), [null], "a plain Run: one tile");
	ok(pressSeen({ ...p, versions: [] }, [{ loop: "gpu_check", at: 1008 }]) && !pressSeen(p, [{ loop: "other", at: 1008 }]), "seen by its own workflow only");
	ok(!pressSeen(p, [{ loop: "gpu_check", at: 1008 }]), "a batch is seen only when all of it is listed");
	// 12 presses, the scheduler has listed 3 so far: the other 9 keep their boxes (they all vanished at the first row).
	const big = { app: "lab", loop: "gpu_check", versions: Array.from({ length: 12 }, (_, i) => `v${i}`), at: 1000 };
	eq(pressesToShow([big], "lab", 1005, [0, 1, 2].map((i) => ({ loop: "gpu_check", at: 1001, version: `v${i}` }))).length, 9, "no flicker while the queue fills");
});

check("a batch's runs share a press second: a version in the address picks its own run", () => {
	const cycles = [
		{ ts: "20261217T073249Z", in_flight: true, queued: true, branch_label: "a" },
		{ ts: "20261217T073249Z", in_flight: true, queued: true, branch_label: "b" },
		{ ts: "20261217T073251Z", branch_label: "c" },
	];
	const now = cycleSeconds("20261217T073300Z")!;
	eq(resolveRun("20261217T073249Z", cycles, now, "b"), { kind: "live", ts: "20261217T073249Z" });
	eq(resolveRun("20261217T073249Z", cycles, now, "c"), { kind: "run", ts: "20261217T073251Z" }, "its own finished run, not the first listed");
	eq(resolveRun("20261217T073249Z", cycles, now, "d"), { kind: "starting" }, "not listed yet: never another version's run");
	eq(resolveRun("20261217T073249Z", cycles, now, "d").kind === "live", false);
	eq(resolveRun("20261217T073249Z", cycles, now).kind, "live", "no version: as before");
});

check("queued versions get a box too, after the running ones", () => {
	const r = (loop: string, state: string, submitted_at = 0) => ({ loop, state, submitted_at, req_id: loop + state + submitted_at });
	eq(queueTilesToShow([r("b", "queued", 20), r("a", "running"), r("c", "queued", 10), r("d", "done")], []).map((x) => x.loop), ["a", "c", "b"]);
	eq(queueTilesToShow([r("a", "running"), r("a", "queued", 5)], ["a"]).map((x) => x.state), ["queued"], "a fed workflow's running row is drawn by the feed");
	eq(queueTilesToShow(null, []), [], "nothing");
});

check("a measurement is named by its service, else its instrument's last word", () => {
	eq(measurementName({ title: "Sandbox measurement", instrument: "x/mlsys-research.sandbox" }), "Sandbox measurement");
	eq(measurementName({ instrument: "a3f48236-ffe9/mlsys-research.compose" }), "Compose");
	eq(measurementName({ instrument: "mlsys-simulator" }), "Mlsys simulator");
	eq(measurementName({}), "A measurement");
});

check("where a run in flight is: the running measurement's GPU and machine, else its place in line", () => {
	const m = (x: Partial<RunMeasurement>): RunMeasurement => ({ key: "k", status: "running", title: "Sandbox measurement", ...x });
	eq(liveWhereWords([m({ placement: { site: "home", gpu: "RTX 5080", gpus: 1, machine: "luyaomini3" }, admitted_at: "x" })]),
		"Sandbox measurement · RTX 5080 · luyaomini3 · home");
	eq(liveWhereWords([m({ placement: { site: "office", gpu: "H200", gpus: 2 } })]), "Sandbox measurement · 2× H200 · office", "no machine for a user");
	eq(liveWhereWords([m({ status: "waiting", words: "#2 in line · about 4 min" })]), "Sandbox measurement: #2 in line · about 4 min");
	eq(liveWhereWords([m({ job_site: "home" })]), "Sandbox measurement · home");
	eq(liveWhereWords([m({ settled_at: "x", placement: { site: "home", gpu: "RTX 5080" } })]), "", "settled");
	eq(liveWhereWords(null), "");
});

check("state: waiting until admitted, then running, then done / failed", () => {
	eq(measurementState({ status: "queued", admitted_at: null }), "waiting");
	eq(measurementState({ status: "queued", admitted_at: "2026-12-11T07:00:00Z" }), "running");
	eq(measurementState({ status: "running" }), "running");
	eq(measurementState({ status: "succeeded" }), "done");
	eq(measurementState({ status: "failed" }), "failed");
	eq(measurementState({ status: "cancelled" }), "cancelled");
});

check("waited and ran, live and settled; a cached one did neither", () => {
	const base = Date.parse("2026-12-11T07:00:00Z") / 1000;
	const m: RunMeasurement = { key: "k", status: "succeeded", outcome: "fresh", asked_at: "2026-12-11T07:00:00Z", admitted_at: "2026-12-11T07:01:00Z", settled_at: "2026-12-11T07:11:00Z" };
	eq(measurementTimes(m, base + 9999), { waited: 60, ran: 600 });
	eq(measurementTimes({ ...m, status: "queued", admitted_at: null, settled_at: null }, base + 30), { waited: 30, ran: null });
	eq(measurementTimes({ ...m, status: "running", settled_at: null }, base + 90), { waited: 60, ran: 30 });
	// An older identity sent nothing for a reused one: dashes, never a made-up time.
	eq(measurementTimes({ ...m, outcome: "cached" }), { waited: null, ran: null });
	// Identity #303: a reused one waited 0 and shows the original's run time; a settled one uses identity's numbers
	// (a non-fleet worker's real start and end), whatever admitted_at says.
	eq(measurementTimes({ ...m, outcome: "cached", reused: true, waited_s: 0, ran_s: 8.441, measured_at: "2026-12-12T16:57:04Z" }), { waited: 0, ran: 8.441 });
	eq(measurementTimes({ ...m, outcome: "joined", reused: true, waited_s: 0, ran_s: 12 }), { waited: 0, ran: 12 });
	eq(measurementTimes({ ...m, waited_s: 2, ran_s: 9 }), { waited: 2, ran: 9 });
	// Live: still computed here, waiting until it really started (started_at, as identity counts it) when known.
	eq(measurementTimes({ ...m, status: "running", settled_at: null, started_at: "2026-12-11T07:02:00Z" }, base + 150), { waited: 120, ran: 30 });
	eq(servedWords("cached"), "from an earlier identical measurement");
	eq(servedWords("joined"), "joined an identical one already running");
	eq(servedWords(undefined), "");
});

check("where it ran: identity's words for any executor, else the fleet job's GPU and site", () => {
	eq(measurementWhere({ where: "LQT backtest worker · cloud", gpu_type: "", job_site: "" }), "LQT backtest worker · cloud");
	eq(measurementWhere({ gpu_type: "RTX 5080", job_site: "home" }), "RTX 5080 at home");
	eq(measurementWhere({}), "");
	eq(measurementReused({ outcome: "joined", reused: true }), true);
	eq(measurementReused({ outcome: "cached" }), true);
	eq(measurementReused({ outcome: "fresh" }), false);
});

check("usage totals leave cached measurements out", () => {
	const t = usageTotals([
		{ key: "a", status: "succeeded", outcome: "fresh", gpu_s: 600, cpu_s: 3, cost_usd: 0.02, tokens_in: 10, tokens_out: 5 },
		{ key: "b", status: "succeeded", outcome: "cached", gpu_s: 600 },
		{ key: "c", status: "succeeded", outcome: "fresh", cpu_s: 1.5 },
	]);
	eq(t, { gpu_s: 600, cpu_s: 4.5, cost_usd: 0.02, tokens: 15, measured: 2, cached: 1 });
});

check("a log line keeps the last frame of a progress bar; tones by level; merge by cursor", () => {
	eq(cleanLogMessage("\rFetching:  0%|  | 0/13\rFetching: 46%|##| 6/13\r"), "Fetching: 46%|##| 6/13");
	eq(cleanLogMessage("  plain  "), "plain");
	eq([logTone("ERROR"), logTone("warning"), logTone("INFO"), logTone("debug"), logTone(undefined)], ["error", "warn", "info", "debug", "info"]);
	const shown = [{ cursor: "1-0", message: "a" }, { cursor: "2-0", message: "b" }];
	eq(mergeLog(shown, [{ cursor: "2-0", message: "b" }, { cursor: "3-0", message: "c" }]).map((e) => e.message), ["a", "b", "c"]);
	eq(mergeLog(shown, [{ cursor: "3-0" }, { cursor: "4-0" }], 3).map((e) => e.cursor), ["2-0", "3-0", "4-0"]);
});

const STAGES = [
	{ loop: "workload", status: "done", started_at: 100, ended_at: 100.1, outputs: { workload: "development" } },
	{ loop: "gpu", status: "done", started_at: 100.4, ended_at: 735.6, outputs: {
		measured_on: "NVIDIA GeForce RTX 5080 at office", power_w_avg: 187.9, power_w_idle: 34.12, energy_j: 2137, energy_j_per_tok: 1.5904,
		vram_peak_gib: 12.47, kv_peak_gib: 3.491, image_tag: "v0.1.5", identity: { driver: "615.71.09", engine_args: ["--dtype", "bfloat16"] },
		fleet_jobs: { prepare: "office:fm:wfl-88af912e-a144", measure: "office:fm:wfl-10d335fa-5271", bogus: "nope" },
		api_key: "sk-should-not-show", output_tokens: 1344, design_text: "{\n \"schema\": 1\n}",
	} },
];

check("timeline from stage times; none with a single timed stage", () => {
	const t = stageTimeline(STAGES);
	eq(t.map((b) => [b.id, Math.round(b.start * 10) / 10, Math.round(b.end * 10) / 10]), [["workload", 0, 0.1], ["gpu", 0.4, 635.6]]);
	eq(stageTimeline([STAGES[0]]), []);
	eq(stageTimeline(null), []);
});

check("facts: where it ran and what it used, from outputs and the run summary", () => {
	const f = runFacts(STAGES, { duration_s: 637.855, peak_rss_gib: 0.094, memory_limit_gib: 3,
		cost: { calls: 1, total_tokens: 900, by_model: { "qwen3.8-27b": { calls: 1, input_tokens: 800, output_tokens: 100, cost_usd: 0 } } } });
	const by = Object.fromEntries(f.map((x) => [x.label, x.value]));
	eq(by["Ran for"], "10 min 38 s");
	eq(by["Run memory, peak"], "96 MiB of 3 GiB");
	eq(by["Model calls"], "qwen3.8-27b: 1 call, 900 tokens");
	eq(by["Measured on"], "NVIDIA GeForce RTX 5080 at office");
	eq(by["Power, average"], "187.9 W");
	eq(by["Energy per output token"], "1.590 J");
	eq(by["GPU memory, peak"], "12.47 GiB");
	eq(by["GPU driver"], "615.71.09");
	eq(by["Engine arguments"], "--dtype bfloat16");
	ok(f.find((x) => x.label === "Measured on")!.step === "gpu", "a fact names its step");
});

check("jobs from fleet_jobs; every number hides secrets and marks long values", () => {
	eq(stageJobs(STAGES), [{ step: "gpu", role: "prepare", id: "office:fm:wfl-88af912e-a144" }, { step: "gpu", role: "measure", id: "office:fm:wfl-10d335fa-5271" }]);
	const n = everyNumber(STAGES);
	eq(n.map((g) => g.step), ["workload", "gpu"]);
	const gpu = n[1].rows;
	ok(!gpu.some((r) => r.key === "api_key"), "api_key hidden");
	ok(gpu.some((r) => r.key === "output_tokens" && r.value === "1344"), "output_tokens is a number, not a secret");
	ok(gpu.find((r) => r.key === "design_text")!.long === true, "multi-line is long");
	eq(gpu.find((r) => r.key === "identity")!.value, JSON.stringify({ driver: "615.71.09", engine_args: ["--dtype", "bfloat16"] }));
});

check("log replies of every shape flatten to entries", () => {
	const fm = { entries: [{ cursor: "1-0", event: { ts: "2026-12-11T07:00:00Z", level: "INFO", logger: "worker", message: "hi", node_id: "n1" } }] };
	eq(logEntriesOf(fm), [{ cursor: "1-0", ts: "2026-12-11T07:00:00Z", level: "INFO", logger: "worker", message: "hi" }]);
	eq(logEntriesOf({ id: "x", logs: fm }).length, 1);
	eq(logEntriesOf({ entries: [{ cursor: "2", message: "flat", level: "WARN" }] })[0].message, "flat");
	eq(logEntriesOf(null), []);
	eq(logEntriesOf({ logs: "nope" }), []);
});

check("a run in flight becomes the earliest finished run after it, within 10 min", () => {
	eq(cycleSeconds("20261211T074641Z"), Date.UTC(2026, 11, 11, 7, 46, 41) / 1000);
	eq(cycleSeconds("nope"), null);
	const cycles = [
		{ ts: "20261211T074641Z", in_flight: true },
		{ ts: "20261211T074643Z" },
		{ ts: "20261211T075500Z" },
		{ ts: "20261211T070000Z" },
	];
	eq(finishedRunFor("20261211T074641Z", cycles), "20261211T074643Z");
	eq(finishedRunFor("20261211T074641Z", [{ ts: "20261211T074643Z", running: true }]), null);
	eq(finishedRunFor("20261211T074641Z", [{ ts: "20261211T080000Z" }]), null);
});

check("a running tile finds the run in flight nearest its time", () => {
	const cycles = [{ ts: "20261211T074641Z", in_flight: true }, { ts: "20261211T070000Z" }, { ts: "20261211T080500Z", running: true }];
	eq(liveRunNear("20261211T074700Z", cycles), "20261211T074641Z");
	eq(liveRunNear("20261211T080400Z", cycles), "20261211T080500Z");
	eq(liveRunNear("20261211T060000Z", cycles), null);
});

check("live steps: where the run is, in one line; how long each ran or has run", () => {
	const steps = asLiveSteps([
		{ id: "workload", status: "reused" },
		{ id: "simulate", status: "done", started_at: 10, ended_at: 13.5 },
		{ id: "gpu", status: "running", started_at: 20 },
		{ id: "ask", status: "pending" },
		{ id: "weird", status: "exploded" },
		"nope",
	]);
	eq(steps.map((s) => s.id), ["workload", "simulate", "gpu", "ask"]);
	eq(liveStepsLine(steps), "Step 3 of 4 · gpu, running");
	eq(liveStepSeconds(steps[1]), 3.5);
	eq(liveStepSeconds(steps[2], 80), 60);
	eq(liveStepSeconds(steps[3]), null);
	eq(liveStepsLine(asLiveSteps([{ id: "a", status: "done" }, { id: "b", status: "failed" }])), "b failed");
	eq(liveStepsLine(asLiveSteps([{ id: "a", status: "done" }, { id: "b", status: "done" }])), "All 2 steps reported done — the run is still finishing");
	eq(liveStepsLine(asLiveSteps([{ id: "a", status: "done" }, { id: "b", status: "done" }]), { finished: true }), "All 2 steps done");
	eq(liveStepsLine(asLiveSteps([{ id: "a", status: "done" }, { id: "b", status: "pending" }])), "1 of 2 steps done");
	eq(liveStepsLine([]), "");
	eq(liveStepWord("filtered"), "Stopped by its gate");
});

check("progress inside a step: words, a bar only with a total, its age", () => {
	eq(stepProgressWords({ done: 12, total: 40, unit: "inputs", text: "about 5 min left" }), "12 of 40 inputs · about 5 min left");
	eq(stepProgressWords({ done: 1, total: 5, unit: "steps", text: "propose · #2 in line for Fleet GPU" }), "Step 2 of 5 · propose · #2 in line for Fleet GPU");
	eq(stepProgressWords({ text: "#2 in line for Fleet GPU · office" }), "#2 in line for Fleet GPU · office");
	eq(stepProgressWords({ done: 2.5, unit: "GB" }), "2.5 GB");
	eq(stepProgressWords(undefined), "");
	eq(stepProgressFraction({ done: 12, total: 40 }), 0.3);
	eq(stepProgressFraction({ done: 50, total: 40 }), 1);
	eq(stepProgressFraction({ text: "waiting" }), null);
	eq(stepProgressFraction({ done: 3, total: 0 }), null);
	eq(stepProgressAge({ at: 100 }, 160), 60);
	eq(stepProgressAge({ text: "x" }, 160), null);
	const steps = asLiveSteps([
		{ id: "prepare", status: "done" },
		{ id: "score", status: "running", started_at: 20, progress: { done: 7, total: 20, unit: "cases" } },
	]);
	eq(liveStepsLine(steps), "Step 2 of 2 · score, running · 7 of 20 cases");
});

check("a run address opens the run it names, or the run a press became (the run panel)", () => {
	const now = cycleSeconds("20261213T020000Z")!;
	eq(resolveRun("20261213T014549Z", null, now), { kind: "reading" }, "list not read yet");
	const landed = [{ ts: "20261213T014728Z", ok: true }, { ts: "20261212T230000Z" }];
	eq(resolveRun("20261213T014549Z", landed, now), { kind: "run", ts: "20261213T014728Z" }, "the press became 014728Z");
	eq(resolveRun("20261213T014728Z", landed, now), { kind: "run", ts: "20261213T014728Z" }, "its own id");
	eq(resolveRun("20261213T014549Z", [{ ts: "20261213T014549Z", in_flight: true }, ...landed.slice(1)], now), { kind: "live", ts: "20261213T014549Z" }, "still in flight");
	eq(resolveRun("20261213T014549Z", [{ ts: "20261213T014553Z", in_flight: true, queued: true }], now), { kind: "live", ts: "20261213T014553Z" }, "a queued row a few seconds off");
	eq(resolveRun("20261213T014549Z", [{ ts: "20261213T014600Z", running: true }], now), { kind: "run", ts: "20261213T014600Z" }, "running under its own id");
	eq(resolveRun("20261213T015900Z", [{ ts: "20261212T230000Z" }], now), { kind: "starting" }, "pressed a minute ago, not listed yet");
	eq(resolveRun("20261201T000000Z", [{ ts: "20261212T230000Z" }], now), { kind: "lookup", ts: "20261201T000000Z" }, "older than the list");
	eq(resolveRun("nope", [], now), { kind: "lookup", ts: "nope" }, "not a time");
	eq(resolveRun("20261213T014549Z", [{ ts: "20261213T020500Z" }], now + 3600), { kind: "lookup", ts: "20261213T014549Z" }, "a later run 19 min after is not this press");
});

check("a model or graph step names its job on the row itself; each job once", () => {
	const jobs = stageJobs([
		{ id: "propose", status: "done", fleet_jobs: { job: "office:ll:abc123" }, outputs: { result: "{}" } },
		{ id: "simulate", outputs: { fleet_jobs: { measure: "home:fm:wf-9" } }, fleet_jobs: { measure: "home:fm:wf-9" } },
		{ id: "x", fleet_jobs: { job: "not a job id" } },
	]);
	eq(jobs, [{ step: "propose", role: "job", id: "office:ll:abc123" }, { step: "simulate", role: "measure", id: "home:fm:wf-9" }]);
});

check("service name: never the owner id, the GPU when known (R15 GPU run panel)", () => {
	const ask = "Asked a3f48236-ffe9-4fb9-9548-6e044d5cd9c7/mlsys-research.gpu_run to measure";
	eq(measuringWords(ask, "RTX 5080"), "Measuring on RTX 5080");
	eq(measuringWords(ask), "Measuring with gpu run");
	eq(measuringWords("Asked a3f48236-ffe9-4fb9-9548-6e044d5cd9c7 to measure"), "Measuring");
	eq(measuringWords("Measuring"), "Measuring");
	eq(measuringWords("Waiting in the service's line"), "Waiting in the service's line");
	eq(stepProgressWords({ text: ask }, { gpu: "GB10" }), "Measuring on GB10");
	eq(stepProgressWords({ done: 7, total: 20, unit: "cases", text: ask }), "7 of 20 cases \u00b7 Measuring with gpu run");
	const m = (x: Partial<RunMeasurement>): RunMeasurement => ({ key: "k", status: "running", title: "Run a design on a real GPU", ...x });
	eq(liveGpuOf([m({ placement: { site: "office", gpu: "GB10", gpus: 1 } })]), "GB10");
	eq(liveGpuOf([m({ placement: { site: "home", gpu: "H200", gpus: 2 } })]), "2\u00d7 H200");
	eq(liveGpuOf([m({})]), "");
	eq(liveGpuOf(null), "");
	const steps = [{ id: "gpu", status: "running", progress: { text: ask } }] as never;
	eq(liveStepsLine(steps, { gpu: "RTX 5080" }), "Step 1 of 1 \u00b7 gpu, running \u00b7 Measuring on RTX 5080");
});

check("cost cell says whether it was charged (R15 'does this cost me money?')", () => {
	eq(measurementCostWords({ cost_usd: 0.02, gpu_s: 600, gpu_type: "RTX 5080", outcome: "fresh" }), { text: "$0.0200", note: "not charged" });
	eq(measurementCostWords({ cost_usd: 0, outcome: "fresh" }), { text: "free", note: "nothing charged" });
	eq(measurementCostWords({ cost_usd: 0.5, outcome: "cached" }), { text: "free", note: "reused, nothing charged" });
	eq(measurementCostWords({ cost_usd: null }), { text: "\u2014", note: "" });
	// Money beyond device time, with model tokens: said as charged; without tokens the data does not say, so no claim.
	eq(measurementCostWords({ cost_usd: 1.2, tokens_in: 1000, tokens_out: 50 }), { text: "$1.2000", note: "charged (model calls)" });
	eq(measurementCostWords({ cost_usd: 1.2 }), { text: "$1.2000", note: "" });
	eq(measurementsCostWords([{ key: "a", status: "ok", cost_usd: 0.02, gpu_s: 600, gpu_type: "RTX 5080" }, { key: "b", status: "ok", outcome: "cached", cost_usd: 0.5 }]), "$0.02 (not charged)");
	eq(measurementsCostWords([{ key: "a", status: "ok" }]), "");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ run-details: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
