// Round 15 (stream S2): tester-doc UX words and features, as pure functions. Run by scripts/test-workflow.mjs.
import { sideStats, compareSides, compareVerdict, compareHeadline, isTiny, type SideInput } from "./compare";
import { calmRows, splitRows, focusMetrics, simVsReal, deviationWords, compareCsv, compareMarkdown, exportName } from "./compare-view";
import { meanWords, metricsToCompare, type CompareSide } from "./compare-sides";
import { exerciseIn, exerciseOfRun, goalLimitRows, goalLimitsHeadline, limitMetricKeys, meetsLimitsWords, ownLimitsLabel, ownLimitsTitle } from "./goal-limits";
import { KEEP_HINT, DISCARD_HINT, metricExplain, runningOnWords, placeWords } from "./run-words";
import { choiceForPath, cutAtWord, experimentId, experimentNameWords, versionNameExample, type SetupChoice } from "./setups";
import { inputChangeWords, inputChanges } from "./input-diff";
import { fitOf } from "./fit-result";
import { gpuOfRow } from "./measured-by";
import { runFitWarning, stageNote, stepLine } from "./run-answer";
import { capsFromApi, defaultPicks, estimateWords, fleetOptions, gpuOfArm, refusedVersions, refusedWords, unionValues, withFleetValues } from "./gpu-check";
import { columnChoices, meetsLimits, sortSiblings, versionNumbers, cellWords } from "./version-columns";
import { groupByOffer, searchServices } from "./app-services";
import { homeLabelRoom, keepRightRoom, keepSideRoom, project } from "./space3d";
import { gridPairs, gridValues } from "./setup-grid";
import { dollarWords } from "./spend";
import { versionsOf } from "./research-map";
import { runFacts, versionListStatus } from "./research-list";
import type { MeExperiment } from "@/api/me";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const side = (letter: string, name: string, values: Record<string, number[]>, extra: Partial<CompareSide> = {}): CompareSide =>
	({ key: `v:e:${name}`, letter, name, label: `${letter} (${name})`, sub: "", values, settings: [], ...extra });

// ── Compare ──────────────────────────────────────────────────────────────
check("float dust is no spread and no 'too few runs' for a simulator", () => {
	const s = sideStats([22.4, 22.4, 22.4].map((x) => x + 4e-15 * (x === 22.4 ? 1 : 0)))!;
	eq(s.sd, 0);
	eq(meanWords("goodput_tok_s", sideStats([22.4, 22.4000000000001, 22.4]))!.includes("±"), false);
	const sim: SideInput[] = [{ label: "A", values: { goodput_tok_s: [22.4] }, deterministic: true }, { label: "B", values: { goodput_tok_s: [30] }, deterministic: true }];
	const c = compareSides(sim, ["goodput_tok_s"]);
	eq(c.headline.text.includes("Too few"), false);
	eq(c.headline.text.toLowerCase().includes("too few"), false);
	eq(c.headline.tone, "ok");
	// a real GPU with one run each still says so
	const gpu = compareSides([{ label: "A", values: { x: [1] } }, { label: "B", values: { x: [2] } }], ["x"]);
	eq(gpu.headline.text.includes("too few runs"), true);
});
check("16.58 vs 16.58 is the same: no worse, no best", () => {
	eq(isTiny(16.58, 16.5800001), true);
	eq(isTiny(16.58, 17.5), false);
	const sides = [side("A", "a", { ms: [16.58, 16.58, 16.58] }), side("B", "b", { ms: [16.5800000001, 16.58, 16.58] })];
	const c = compareSides(sides, ["ms"]);
	const rows = calmRows(sides, c.rows);
	eq(rows[0].best, null);
	eq(rows[0].cells.map((x) => x.best), [false, false]);
	eq(rows[0].cells[1].delta, 0);
	eq(compareVerdict("ms", sideStats([16.58, 16.58, 16.58]), sideStats([16.5801, 16.58, 16.58]), "lower", { a: "A", b: "B" }).text, "The same on ms (3 vs 3 runs)");
	eq(compareHeadline(rows[0], ["A", "B"], 0).text, "ms is the same on every side (16.6)");
});
check("a cache saving is never ranked; the goal's metrics come first", () => {
	const sides = [side("A", "a", { saved_cpu_s: [8], ttft_ms_p99: [1000], goodput_tok_s: [22] }), side("B", "b", { saved_cpu_s: [2], ttft_ms_p99: [500], goodput_tok_s: [22] })];
	const rows = calmRows(sides, compareSides(sides, ["saved_cpu_s", "goodput_tok_s", "ttft_ms_p99"]).rows);
	eq(rows.map((r) => [r.metric, r.best, r.unranked]), [["saved_cpu_s", null, true], ["goodput_tok_s", null, true], ["ttft_ms_p99", 1, false]]);
	eq(focusMetrics({ metric: "goodput_tok_s", limits: [{ metric: "ttft_ms_p99", op: "<=", value: 700 }] }), ["goodput_tok_s", "ttft_ms_p99"]);
	const sp = splitRows(rows, ["goodput_tok_s", "ttft_ms_p99"]);
	eq([sp.first.map((r) => r.metric), sp.rest.map((r) => r.metric)], [["goodput_tok_s", "ttft_ms_p99"], ["saved_cpu_s"]]);
	const none = splitRows(rows, []);
	eq([none.first.length, none.rest.length], [3, 0]);
});
check("simulator beside a real GPU: deviation table, no best, $0 is not a win", () => {
	const sim = side("A", "sim", { ttft_ms_p99: [1158.4], decode_tok_s: [60.6], goodput_tok_s: [22.4], cost_usd: [0] }, { measuredBy: "sim", settings: [["Changes: Max concurrency", "32"]] });
	const real = side("B", "real", { ttft_ms_p99: [666.2], decode_tok_s: [109.2], goodput_tok_s: [22.4], cost_usd: [0.02] }, { measuredBy: "gpu", settings: [["Changes: Max concurrency", "32"]] });
	const rows = calmRows([sim, real], compareSides([sim, real], ["ttft_ms_p99", "decode_tok_s", "goodput_tok_s", "cost_usd"]).rows);
	eq(rows.every((r) => r.best === null && r.unranked), true);
	const sr = simVsReal([sim, real], ["ttft_ms_p99", "decode_tok_s", "goodput_tok_s", "cost_usd"])!;
	eq(sr.sameDesign, true);
	eq(sr.rows.map((r) => [r.label, r.deviation]), [["TTFT p99", "+74%"], ["Decode", "−45%"], ["Goodput", "0%"]]);
	eq(simVsReal([sim, sim], ["goodput_tok_s"]), null);
	eq(deviationWords(35.85, 17.94).text, "+100%");
	eq(deviationWords(1, 0).text, "—");
});
check("copy and download text: CSV quotes, Markdown table, file name", () => {
	const sides = [side("A", "a, b", { goodput_tok_s: [22.4, 22.4] }), side("B", "b", { goodput_tok_s: [30, 30] })];
	const rows = compareSides(sides, [{ name: "goodput_tok_s", label: "Goodput" }]).rows;
	const csv = compareCsv(sides, rows, 0);
	eq(csv.split("\r\n")[0], 'Metric,Better,"A (baseline): a, b",B: b');
	eq(csv.split("\r\n")[1], "Goodput,higher,22.4 tok/s,30 tok/s · +7.6 tok/s (+34%) · best");
	const md = compareMarkdown(sides, rows, 0, "T");
	eq(md.split("\n").slice(0, 3), ["# T", "", "| Metric | Better | A (baseline): a, b | B: b |"]);
	eq(exportName("versions", 3, "csv", new Date("2026-12-16T10:00:00Z")), "compare-3-versions-2026-12-16.csv");
});

// ── run panel words ──────────────────────────────────────────────────────
check("goal limits: TTFT 1,158.4 ms against 700 ms is over, and says whose limit", () => {
	const lim = [{ metric: "ttft_ms_p99", op: "<=" as const, value: 700 }, { metric: "completion_rate", op: ">=" as const, value: 0.99 }];
	const rows = goalLimitRows(lim, { ttft_ms_p99: 1158.4, completion_rate: 1 });
	eq(rows.map((r) => [r.label, r.rule, r.observed, r.met]), [["TTFT p99", "\u2264 700 ms", "1,158.4 ms", false], ["Completion rate", "\u2265 99%", "100%", true]]);
	eq(goalLimitsHeadline(rows)!.tone, "over");
	eq(goalLimitsHeadline(rows)!.text, "Over your goal's limit: TTFT p99 1,158.4 ms (needs \u2264 700 ms)");
	eq(goalLimitsHeadline(goalLimitRows(lim, { ttft_ms_p99: 560.1, completion_rate: 1 }))!.tone, "ok");
	eq(goalLimitsHeadline(goalLimitRows(lim, {}))!.tone, "unknown");
	eq(goalLimitsHeadline([]), null);
	eq(limitMetricKeys(lim), ["ttft_ms_p99", "completion_rate"]);
	eq(ownLimitsLabel("meets_constraints"), "Meets the exercise's own limits");
	eq(ownLimitsLabel("goodput_tok_s"), null);
});
check("hover words: keep, discard, metric names, running on, place, state, money", () => {
	eq(KEEP_HINT.includes("Nothing is changed or deleted"), true);
	eq(/carr|start from|memor/i.test(KEEP_HINT + DISCARD_HINT), false, "no claim the platform does not make");
	eq(DISCARD_HINT.includes("Nothing is deleted"), true);
	eq(metricExplain("critical_path_s")!.startsWith("The longest chain"), true);
	eq(metricExplain("makespan")!.startsWith("The time from"), true);
	eq(metricExplain("capacity_x")!.includes("load"), true);
	eq(metricExplain("goodput_tok_s"), undefined);
	eq(runningOnWords("RTX 5080", 240), "Running on RTX 5080, 4 min so far");
	eq(runningOnWords(null, 3), "Running");
	eq(placeWords(true, undefined, "GB10", "Run a design on a real GPU"), "Running on GB10");
	eq(placeWords(true, undefined, null, "Run a design on a real GPU"), "Running \u2014 Run a design on a real GPU");
	eq(placeWords(false, 2, "GB10", "x"), "#2 in line for GB10");
	eq(dollarWords(0.02, 0.02), "$0.02 (not charged)");
	eq(dollarWords(1.52, 0.03), "$1.52 ($0.03 of it notional)");
});

// ── version names, experiment names ──────────────────────────────────────
check("a grid version is named by what changed", () => {
	eq(gridValues(gridPairs("Max concurrency = 4 \u00b7 Model = llm-0.6b")!), "4 \u00b7 llm-0.6b");
});
check("experiment ids: cut at a word, no random letters, a number only when taken, the reader's name wins", () => {
	eq(cutAtWord("simulate_serving_max_concurrency_deployment", 40), "simulate_serving_max_concurrency");
	eq(cutAtWord("abcdefghijkl", 5), "abcde");
	const id = experimentId({ workflow: "simulate_serving_design", settings: ["max_concurrency"] });
	eq(id, "simulate_serving_design_max_concurrency");
	eq(/[a-z]{4}$/.test(experimentId({ workflow: "w", settings: ["serving.max_concurrency", "model"] })), true);
	eq(experimentId({ workflow: "w", settings: ["a"], taken: ["w_a", "w_a_2"] }), "w_a_3");
	eq(experimentId({ name: "Max concurrency on GB10!", workflow: "w", settings: ["a"] }), "max_concurrency_on_gb10");
	eq(experimentId({ workflow: "simulate_serving_design", settings: ["max_concurrency", "model"] }).length <= 44, true);
	eq(experimentNameWords("max_concurrency_on_gb10"), "Max concurrency on gb10");
});
check("Add versions names a setting as New experiment does, and examples are its own", () => {
	const choices: SetupChoice[] = [{ key: "overrides.serving.max_concurrency", title: "Max concurrency", input: "overrides", path: "serving.max_concurrency", values: ["4", "8", "64"] }, { key: "gpu", title: "GPU", input: "gpu", values: ["RTX 5080"] }];
	eq(choiceForPath(["overrides", "serving.max_concurrency"], choices)?.title, "Max concurrency");
	eq(choiceForPath(["gpu"], choices)?.title, "GPU");
	eq(choiceForPath(["seed"], choices), undefined);
	eq(versionNameExample(choices), "e.g. Max concurrency 64");
	eq(versionNameExample([]), "A short name for this version");
});

// ── GPU pickers and the pre-submit check ─────────────────────────────────
check("GPU and site pickers list what the fleet offers beyond the service's few", () => {
	const cap = [
		{ site: "office", kind: "NVIDIA GeForce RTX 5080", total: 2, busy: 0, idle: 2 }, { site: "office", kind: "NVIDIA GB10", total: 4, busy: 1, idle: 3 },
		{ site: "amd", kind: "AMD Radeon 8060S", total: 3, busy: 0, idle: 3 }, { site: "home", kind: "CPU", total: 20, busy: 0, idle: 20 },
	];
	eq(fleetOptions(cap), { gpus: ["RTX 5080", "GB10", "AMD Radeon 8060S"], sites: ["office", "amd"] });
	eq(unionValues(["RTX 5080", "RTX 5090"], ["rtx5080", "GB10"]), ["RTX 5080", "RTX 5090", "GB10"]);
	const ch: SetupChoice[] = [{ key: "gpu", title: "GPU", input: "gpu", values: ["RTX 5080", "RTX 5090", "RTX PRO 4000"] }, { key: "site", title: "Site", input: "site", values: ["office", "home"] }, { key: "x", title: "X", input: "x", values: ["1"] }];
	const out = withFleetValues(ch, cap);
	eq(out[0].values, ["RTX 5080", "RTX 5090", "RTX PRO 4000", "GB10", "AMD Radeon 8060S"]);
	eq(out[1].values, ["office", "home", "amd"]);
	eq(out[2].values, ["1"]);
	eq(withFleetValues(ch, null), ch);
});
check("pre-submit: GB10 refuses 0.7 / 0.8 / 0.9 memory use; others do not", () => {
	const arms = ["0.5", "0.7", "0.8", "0.9"].map((v) => ({ id: `g_${v}`, description: `GPU memory share = ${v}`, gpu: "GB10", gpu_memory_utilization: Number(v) }));
	const r = refusedVersions(arms);
	eq(r.map((x) => x.share), [0.7, 0.8, 0.9]);
	eq(refusedWords(r), "GB10 allows at most 0.5 memory use, so 3 versions (0.7, 0.8, 0.9) would be refused when run.");
	eq(refusedVersions(arms.map((a) => ({ ...a, gpu: "RTX 5080" }))), []);
	eq(refusedVersions([{ id: "a", overrides: { serving: { gpu_memory_utilization: 0.9 } } }], "GB10").length, 1, "a fixed GPU counts");
	eq(refusedWords([]), null);
	eq(gpuOfArm({ id: "a", gpu: " GB10 " }), "GB10");
	eq(gpuOfArm({ id: "a", seed: 1 }), null);
});
check("pre-submit: the API's limit overrides the table; a failed read keeps the fallback", () => {
	const arms = [{ id: "a", gpu: "GB10", gpu_memory_utilization: 0.6 }, { id: "b", gpu: "RTX 5080", gpu_memory_utilization: 0.97 }];
	eq(refusedVersions(arms, "", capsFromApi(null)).map((x) => x.id), ["a"]);
	const caps = capsFromApi([{ gpu: "GB10", max_memory_share: 0.7 }, { gpu: "RTX 5080", max_memory_share: 0.95 }]);
	eq(refusedVersions(arms, "", caps).map((x) => x.id), ["b"]);
	eq(refusedVersions(arms, "", capsFromApi([{ gpu: "GB10", max_memory_share: null }])).map((x) => x.id), ["a"]);
});
check("a version with a result is \"done\", never \"trying\"; a run going says \"running now\"", () => {
	// MLSys sla_concurrency (R15 live): C32/C16 tie at 22.4, C8 also has 1 result at 22.4 but is not in the tie, C4 has none.
	const e = { id: "sla", kind: "arms", metric: { name: "goodput_tok_s", higher_is_better: true },
		arms: ["c32", "c16", "c8", "c4"].map((id) => ({ id })),
		variants: { c32: { n: 1, mean: 22.4 }, c16: { n: 1, mean: 22.4 }, c8: { n: 1, mean: 21 } }, best_variant: "c32", comparable: true } as unknown as MeExperiment;
	const tags = Object.fromEntries(versionsOf(e).map((v) => [v.id, v.tag]));
	eq(tags.c8, "done");
	eq(tags.c4, "not run yet");
	eq(Object.values(tags).includes("trying"), false, "no version is trying");
	const idle = runFacts([], "app");
	eq(versionListStatus("done", "idle", "sim", "c8", idle), { text: "done", tone: "idle", match: ["all"] });
	const going = runFacts([{ workflow_slug: "app:sim", state: "running", version: "c8", app: "app" }] as never, "app");
	eq(versionListStatus("done", "idle", "sim", "c8", going), { text: "running now", tone: "running", match: ["running"] });
	eq(versionListStatus("not run yet", "idle", "sim", "c4", going), { text: "not run yet", tone: "idle", match: ["idle"] });
});
check("meets constraints: says whose limits, only from an exercise an input carries", () => {
	eq(exerciseIn({ id: "a", task: "9.2" }), "9.2");
	eq(exerciseIn({ inputs: { task: 9.1 } }), "9.1");
	eq(exerciseIn({ task: "serving" }), null, "a word is not an exercise");
	eq(exerciseIn({ id: "task_4", description: "Task = 4" }), null, "never read from a name");
	eq(exerciseOfRun({ args: { task: "9.2" }, metrics: {} }), "9.2");
	eq(exerciseOfRun({ metrics: { expanded_args: { task: "9.1" } } }), "9.1");
	eq(exerciseOfRun({ metrics: {} }), null);
	eq(meetsLimitsWords(["9.2", "9.2"])?.label, "Meets exercise 9.2 limits");
	eq(meetsLimitsWords(["9.2", "9.1"])?.label, "Meets each exercise's limits");
	eq(meetsLimitsWords(["9.2", null]), null, "one that names none: nothing is claimed");
	eq(meetsLimitsWords([]), null);
	const goal = [{ metric: "ttft_ms_p99", op: "<=" as const, value: 700 }];
	eq(meetsLimitsWords(["9.2"], goal)?.title, "The limits exercise 9.2 sets, checked by the measuring service itself. Your goal's limits are separate: TTFT p99 \u2264 700 ms.");
	eq(ownLimitsLabel("meets_constraints", "9.2"), "Meets exercise 9.2 limits");
	eq(ownLimitsLabel("meets_constraints", null), "Meets the exercise's own limits");
	eq(ownLimitsLabel("goodput_tok_s", "9.2"), null);
	eq(ownLimitsTitle("meets_constraints", null), "The limits the measuring service applies itself, not your goal's");
	eq(ownLimitsTitle("goodput_tok_s", "9.2"), undefined);
});
check("meets constraints: the Compare view names the exercise when every side does", () => {
	const side = (letter: string, exercise: string | null): CompareSide => ({ key: letter, letter, name: letter, sub: "", settings: [], values: { meets_constraints: [1], goodput_tok_s: [20] }, primary: "goodput_tok_s", exercise }) as unknown as CompareSide;
	const label = (sides: CompareSide[]) => metricsToCompare(sides).find((m) => m.name === "meets_constraints")?.label;
	eq(label([side("A", "9.2"), side("B", "9.2")]), "Meets exercise 9.2 limits");
	eq(label([side("A", "9.2"), side("B", "9.1")]), "Meets each exercise's limits");
	eq(label([side("A", "9.2"), side("B", null)]), "Meets constraints");
});
check("estimate: from the service's line only when it says", () => {
	eq(estimateWords({ typical_s: 240, waiting: 2, busy: 1, capacity: 1 }, 3), "about 4 min a run \u00b7 3 versions in about 12 min at best \u00b7 2 waiting ahead of you");
	eq(estimateWords({ busy: 0, capacity: 2 }, 3), "free now");
	eq(estimateWords({}, 3), null);
	eq(estimateWords(null, 3), null);
});

// ── the List: columns, sort, filter ──────────────────────────────────────
check("List columns: a version's number, the limits filter, sort inside an experiment", () => {
	const rows = [
		{ ts: "1", variant_id: "a", metrics: { goodput_tok_s: 22, ttft_ms_p99: 560 } }, { ts: "2", variant_id: "b", metrics: { goodput_tok_s: 22, ttft_ms_p99: 1398.5 } },
		{ ts: "3", variant_id: "b", metrics: { goodput_tok_s: 22, ttft_ms_p99: 1398.5 }, dims: { discarded: "1" } }, { ts: "4", variant_id: "c", metrics: { goodput_tok_s: 22 } },
	];
	const n = versionNumbers(rows as never);
	eq(n.get("a")!.ttft_ms_p99, 560);
	eq(n.get("b")!.ttft_ms_p99, 1398.5);
	const lim = [{ metric: "ttft_ms_p99", op: "<=" as const, value: 700 }];
	eq([meetsLimits(n.get("a"), lim), meetsLimits(n.get("b"), lim), meetsLimits(n.get("c"), lim), meetsLimits(undefined, lim)], [true, false, null, null]);
	eq(columnChoices(n.values(), lim).map((c) => c.label), ["TTFT p99", "Goodput"]);
	eq(cellWords("ttft_ms_p99", 1398.5), "1,399 ms");
	eq(cellWords("ttft_ms_p99", undefined), "\u2014");
	const list = [{ id: "e", k: "x" }, { id: "b", k: "v", p: "e", v: 3 }, { id: "a", k: "v", p: "e", v: 1 }, { id: "c", k: "v", p: "e" }, { id: "f", k: "x" }, { id: "z", k: "v", p: "f", v: 9 }];
	const sorted = sortSiblings(list, (r) => r.p, (r) => r.k === "v", (r) => (r as { v?: number }).v, "asc");
	eq(sorted.map((r) => r.id), ["e", "a", "b", "c", "f", "z"]);
	eq(sortSiblings(list, (r) => r.p, (r) => r.k === "v", (r) => (r as { v?: number }).v, "desc").map((r) => r.id), ["e", "b", "a", "c", "f", "z"]);
});

// ── Measure with a service: the search and the order of Add a step ───────
check("service chooser: apps already used first, then by name; search takes every word", () => {
	const svc = [{ title: "Simulate", about: "a design", by: "MLSys Research", name: "m.simulate" }, { title: "Judge", about: "", by: "MBB Consultant", name: "b.judge" }, { title: "Mine", by: "this app", name: "a.mine" }];
	eq(groupByOffer(svc, "X").map((g) => g.key), ["own", "from:MBB Consultant", "from:MLSys Research"]);
	eq(groupByOffer(svc, "X", ["MLSys Research"]).map((g) => g.key), ["own", "from:MLSys Research", "from:MBB Consultant"]);
	eq(searchServices(svc, "mlsys sim").map((s) => s.title), ["Simulate"]);
	eq(searchServices(svc, "  ").length, 3);
	eq(searchServices(svc, "nothing").length, 0);
});

// ── the map opens with its cards in view ─────────────────────────────────
check("the map's first frame keeps room at the right for labels", () => {
	eq(homeLabelRoom(1000), 250);
	eq(homeLabelRoom(555), 189);
	eq(homeLabelRoom(0), 0);
	// 1280x720 with the chat rail open: the map is ~555 px wide; the last experiment's label must stay inside.
	for (const W of [555, 900, 1100]) {
		const H = 580, right = 0;
		const pts = [{ x: 0, y: 0, z: 0 }, { x: 260, y: 0, z: 40 }, { x: 520, y: 0, z: -120 }, { x: 800, y: 0, z: 200 }];
		const cam = { yaw: 0.45, pitch: -0.85, zoom: 1.1, focusX: 260, focusY: 0 };
		const limit = W - right - homeLabelRoom(W);
		const out = keepRightRoom(cam, pts, W, H, limit);
		const xs = pts.map((p) => project(p, out, W, H).x);
		if (Math.max(...xs) > limit + 0.5) throw new Error(`W=${W}: right edge ${Math.max(...xs)} past ${limit}`);
		if (Math.min(...xs) < 23.5) throw new Error(`W=${W}: left edge ${Math.min(...xs)} off the box`);
	}
	const fine = { yaw: 0, pitch: -0.5, zoom: 1, focusX: 0, focusY: 0 };
	eq(keepRightRoom(fine, [{ x: 0, y: 0, z: 0 }], 600, 400, 500), fine, "inside: untouched");
});

check("a link that runs left of the app is not cut off at the left edge", () => {
	const H = 800;
	for (const W of [390, 775, 1100]) {
		// The app near the left edge; its link to the top row turns far up the table, which the angle draws to the left.
		const pts = [{ x: 0, y: 0, z: 0 }, { x: 40, y: 0, z: -700 }, { x: 300, y: 0, z: -700 }, { x: 300, y: 0, z: 400 }];
		const cam = { yaw: 0.45, pitch: -0.85, zoom: 1, focusX: 0, focusY: 0 };
		const at = project(pts[0], cam, W, H).x, limit = W - homeLabelRoom(W);
		const placed = { ...cam, focusX: 70 - at };
		if (project(pts[1], placed, W, H).x > 0) throw new Error("the case is not one");
		const xs = pts.map((p) => project(p, keepSideRoom(placed, [pts[0], pts[2], pts[3]], [pts[1]], W, H, limit), W, H).x);
		if (W > 390 && Math.min(...xs) < 23.5) throw new Error(`W=${W}: left edge ${Math.min(...xs)}`);
		if (Math.max(...xs.filter((_, i) => i !== 1)) > limit + 1.5 && W > 390) throw new Error(`W=${W}: right edge ${Math.max(...xs)} past ${limit}`);
	}
});

// ── H3 defaults, H5 diff (round 16) ──────────────────────────────────────
check("a GPU setting starts with one GPU, the fleet's biggest; other settings keep their first six", () => {
	const cap = [
		{ site: "office", kind: "NVIDIA GeForce RTX 5080", total: 6, busy: 0, idle: 6 }, { site: "office", kind: "NVIDIA GB10", total: 4, busy: 1, idle: 3 },
		{ site: "amd", kind: "AMD Radeon 8060S", total: 3, busy: 0, idle: 3 },
	];
	const gpu = { input: "gpu", values: ["RTX 5080", "RTX 5090", "GB10", "Radeon 8060S"] };
	eq(defaultPicks(gpu, cap), ["RTX 5080"]);
	eq(defaultPicks({ input: "gpu", values: ["GB10", "RTX 5080"] }, cap), ["RTX 5080"], "most of, not first");
	eq(defaultPicks(gpu, null), ["RTX 5080"], "no fleet read: the service's first");
	eq(defaultPicks({ input: "overrides", path: "serving.max_concurrency", values: ["1", "2", "3", "4", "5", "6", "7"] }, cap), ["1", "2", "3", "4", "5", "6"]);
	eq(defaultPicks({ input: "gpu", values: ["only"] }, cap), ["only"]);
});
check("one card under two names is listed once", () => {
	eq(unionValues(["Radeon 8060S"], ["AMD Radeon 8060S", "GB10"]), ["Radeon 8060S", "GB10"]);
	eq(unionValues(["RTX 5080"], ["NVIDIA GeForce RTX 5080"]), ["RTX 5080"]);
});
check("a derived workflow says what it changes against its parent", () => {
	const parent = { task: "9.2", overrides: { "deployments.model": "llm-1.7b", "serving.max_concurrency": 32 } };
	const own = { task: "9.2", overrides: { "deployments.model": "llm-0.6b", "serving.max_concurrency": 32 }, extra: true };
	const c = inputChanges(parent, own);
	eq(c.map((x) => x.path), ["overrides.deployments.model", "extra"]);
	eq(inputChangeWords(c), "Model llm-1.7b → llm-0.6b · Extra → true");
	eq(inputChangeWords(inputChanges(parent, parent)), null);
	eq(inputChangeWords(inputChanges({ a: 1 }, { a: 2, b: 3, c: 4, d: 5 }), 2), "A 1 → 2 · B → 3 · +2 more");
	eq(inputChanges({ a: 1 }, { a: 1 }, () => "x"), []);
	eq(inputChanges({ n: 1 }, { n: 2 }, (p) => (p === "n" ? "Max concurrency" : undefined))[0].label, "Max concurrency");
});

check("Add a column: metrics that read alike are told apart by unit, then by name", () => {
	const n = [{ capacity_tok_s: 1, capacity_req_s: 2, energy_j_per_tok: 3, energy_j_per_req: 4, goodput_tok_s: 5 }];
	const labels = columnChoices(n).map((c) => c.label);
	eq(new Set(labels).size, labels.length, "no label twice");
	eq(labels.includes("Goodput"), true, "a unique label is left alone");
});

// ── H6: "doesn't fit" and "Measured on" ──────────────────────────────
check("a step that doesn't fit says so, with its numbers; one that fits or says nothing stays quiet", () => {
	eq(fitOf({ goodput_tok_s: 20 }), null);
	eq(fitOf({ fits_memory: 1 }), { fits: true, words: "" });
	eq(fitOf({ fits_memory: false })?.fits, false);
	eq(fitOf({ fits_memory: 0 })?.words, "Doesn't fit in GPU memory");
	eq(fitOf({ fits_memory: 0, kv_needed_gib: 31.2, usable_gib: 24, requests_that_fit: 12, max_concurrency: 32 })?.words,
		"Doesn't fit in GPU memory: it needs 31.2 GiB of cache and 24 GiB is usable; 12 requests fill the memory, but max concurrency is 32");
	eq(fitOf({ fits_memory: 0, requests_that_fit: 12, max_concurrency: 8 })?.words, "Doesn't fit in GPU memory", "no 'but' when the design asks for no more than fits");
	eq(fitOf({ fits_memory: 0, requests_that_fit: 1, max_concurrency: 4 })?.words, "Doesn't fit in GPU memory: 1 request fills the memory, but max concurrency is 4");
	eq(fitOf({ fits_memory: "0" })?.fits, false, "numbers as text");
});
check("a step row carries its fit words from the run's own stage row, and the step line shows them", () => {
	const stages = [{ loop: "compose", outputs: { fits_memory: 0, requests_that_fit: 12, max_concurrency: 32 } }, { loop: "hardware", outputs: { gpu_memory_gib: 24 } }];
	eq(stageNote(stages, "compose").fit, "Doesn't fit in GPU memory: 12 requests fill the memory, but max concurrency is 32");
	eq(stageNote(stages, "hardware").fit, undefined);
	eq(stageNote([{ loop: "compose", outputs: { fits_memory: 1 } }], "compose").fit, undefined, "a fit is no warning");
	const ok = { output_summary: "done" } as never;
	eq(stepLine(ok, stageNote(stages, "compose")), "Doesn't fit in GPU memory: 12 requests fill the memory, but max concurrency is 32");
	eq(stepLine(ok, stageNote(stages, "hardware")), "");
});
check("the live run panel's warning comes from the run's stages, and a run that fits has none", () => {
	const bad = { summary: { stages: [{ loop: "hardware", outputs: {} }, { loop: "compose", outputs: { fits_memory: 0, requests_that_fit: 12, max_concurrency: 32 } }] } } as never;
	eq(runFitWarning(bad)?.stage, "Compose");
	eq(runFitWarning(bad)?.words, "Doesn't fit in GPU memory: 12 requests fill the memory, but max concurrency is 32");
	eq(runFitWarning({ summary: { stages: [{ loop: "compose", outputs: { fits_memory: 1 } }] } } as never), null);
	eq(runFitWarning(null), null);
});
check("'Measured on' names the card only for a row measured on a GPU, never for a simulated one or by a step's name", () => {
	eq(gpuOfRow({ metrics: {}, dims: { measured_on: "NVIDIA GeForce RTX 5080 at office" } } as never), "RTX 5080");
	eq(gpuOfRow({ metrics: { gpu_measured: 1 }, dims: { gpu: "GB10" } } as never), "GB10");
	eq(gpuOfRow({ metrics: {}, dims: { measured_on: "Simulated RTX 5080 (protocol-v1.21)" } } as never), null, "simulated");
	eq(gpuOfRow({ metrics: { gpu_measured: 0 }, dims: { gpu: "RTX 5080" } } as never), null, "the GPU step ran and measured nothing");
	eq(gpuOfRow({ metrics: {}, dims: { stage: "sandbox" } } as never), null, "a step's name says nothing");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ r15-ux: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
