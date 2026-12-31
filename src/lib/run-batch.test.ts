// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
// The run-page and experiment-panel batch of 2026-12-20 (onboarding fresh-user pass #5–#9, #14 and the network errors).
import type { MeCycleDetail, MeExperiment } from "@/api/me";
import { activityLakes, type LakeInstance } from "@/api/dataLake";
import { experimentListLabel, experimentRunsEmptyWords, experimentVerdict, needsDetailRead, servedExperiment, servedFromRuns, triedFromDetail, unsureWords, variantsFromSeries } from "./experiment-verdict";
import { versionsOf, experimentStatus } from "./research-map";
import { checklistWords, isSpendKey, lastScoreWords, runChecklist, runMetricLabels, runReason, splitTiles } from "./run-lead";
import { liveStepsLine, liveWaitWords, measurementName, measurementVersionWords, resolveRun, runIdTs, type LiveStep } from "./run-details";
import { humanMetric } from "./run-answer";
import { stagesAgreement } from "./run-agreement";
import { STREAM_HEALTHY_MS, streamRetryDelayMs } from "./stream-retry";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }
function eq<T>(a: T, b: T, what: string) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

// ── #6 the run id Run answers with ───────────────────────────────────────────

check("runIdTs takes the folder from a scheduled run id, nothing else", () => {
	eq(runIdTs("scheduled:onboarding:solve_case:20261220T053022Z"), "20261220T053022Z", "plain");
	eq(runIdTs("scheduled:onboarding:solve_case:20261220T053022Z-2"), "20261220T053022Z-2", "suffixed");
	eq(runIdTs("cmd:abc123"), null, "a command's id");
	eq(runIdTs("6f1c2b8e-1d2a-4c55-9a8e-1b2c3d4e5f60"), null, "an intent uuid");
	eq(runIdTs(null), null, "nothing");
});
check("resolveRun follows the run's own id, then the press's intent, before guessing by time", () => {
	const now = Date.UTC(2026, 11, 20, 5, 31) / 1000;
	// Pressed 053019Z; the runner made 053022Z; an older run sits 2 s before the press.
	const cycles = [
		{ ts: "20261220T053017Z" },
		{ ts: "20261220T053022Z", running: true, intent_id: "int-1" },
	];
	eq(resolveRun("20261220T053019Z", cycles, now, null, { runTs: "20261220T053022Z" }), { kind: "run", ts: "20261220T053022Z" }, "runTs");
	eq(resolveRun("20261220T053019Z", cycles, now, null, { intent: "int-1" }), { kind: "live", ts: "20261220T053022Z" }, "intent → its in-flight row");
	const inFlight = [{ ts: "20261220T053019Z", in_flight: true, intent_id: "int-2" }];
	eq(resolveRun("20261220T053019Z", inFlight, now, null, { intent: "int-2" }), { kind: "live", ts: "20261220T053019Z" }, "intent on the in-flight row");
	// An intent no row carries yet falls through to the old rules (here: pressed a minute ago → starting).
	eq(resolveRun("20261220T053019Z", [], now, null, { intent: "int-9" }), { kind: "starting" }, "unknown intent");
});

// ── #7 waiting for a GPU: the elapsed time and the latest progress line ─────

check("liveWaitWords", () => {
	eq(liveWaitWords(45), "45 s", "seconds");
	eq(liveWaitWords(450), "7 min 30 s", "minutes and seconds");
	eq(liveWaitWords(3600 + 300), "1 h 5 min", "hours");
});
check("liveStepsLine says how long the running step has run, and how old its words are", () => {
	const steps: LiveStep[] = [
		{ id: "observe", status: "done" }, { id: "hypothesize", status: "done" },
		{ id: "act", status: "running", started_at: 1000, progress: { text: "asking lum.id for a GPU sandbox", at: 1000 } } as LiveStep,
		{ id: "analyze", status: "pending" },
	];
	eq(liveStepsLine(steps, { now: 1450 }), "Step 3 of 4 · act, running 7 min 30 s · asking lum.id for a GPU sandbox (said 7 min 30 s ago)", "with now");
	eq(liveStepsLine(steps, { now: 1030 }), "Step 3 of 4 · act, running 30 s · asking lum.id for a GPU sandbox", "fresh words: no 'said'");
	eq(liveStepsLine(steps), "Step 3 of 4 · act, running · asking lum.id for a GPU sandbox", "without now: as before");
});

// ── #8 the run result: names, the reason first, every number ────────────────

check("a command service's version is its number, and its name comes from the app's listing", () => {
	eq(measurementVersionWords("onboarding@0.2.35"), "v0.2.35", "app@version: its number, never \"vonboarding@…\"");
	eq(measurementVersionWords("sha256:abcdef0123456789abcdef"), "", "a digest says nothing");
	const titles = new Map([["onboarding.grade_case", "Consulting case grader"]]);
	eq(measurementName({ service: "onboarding.grade_case" }, titles), "Consulting case grader", "from the listing");
	eq(measurementName({ service: "onboarding.grade_case" }), "Grade case", "without one: the id in words");
});
const detail = (stages: Array<{ loop: string; outputs: Record<string, unknown> }>, steps: unknown[] = []) =>
	({ summary: { stages }, steps } as unknown as MeCycleDetail);
check("runReason: the grader's sentence from the stage that reports the score", () => {
	const d = detail([
		{ loop: "act", outputs: { result: "A long essay about retrofitting.", llm: 0.002 } },
		{ loop: "analyze", outputs: { score: 81.2, why: "Covered 2.5 of 4 keypoints; the final figure is right." } },
	]);
	eq(runReason(d, "score"), { stage: "analyze", text: "Covered 2.5 of 4 keypoints; the final figure is right." }, "analyze speaks");
	eq(runReason(detail([{ loop: "act", outputs: { result: "An essay." } }]), "score"), null, "an essay is not a reason");
});
check("runChecklist reads ✓ / ✗ lines, and a failed check's error", () => {
	const d = detail([{ loop: "check", outputs: { report: "✓ Python 3.12\n✓ lum.id reachable\n✗ No GPU sandbox\n", checks_passed: 2, checks_total: 3 } }]);
	const lines = runChecklist(d);
	eq(lines.map((l) => l.ok), [true, true, false], "marks");
	eq(lines[2].text, "No GPU sandbox", "text without its mark");
	eq(checklistWords(lines), "2 of 3 checks passed", "words");
	const failed = detail([], [{ error: "1 of 2 checks passed.\n✓ token\n✗ git" }]);
	eq(runChecklist(failed).length, 2, "from the step's error");
	eq(runChecklist(detail([{ loop: "act", outputs: { result: "Intro\n✓ one thing\nmore prose\nand more\nand more" } }])), [], "an essay with one ✓ is not a list");
});
check("every metric tile: PA1–PA6 all shown, labels when the grader gives them", () => {
	eq(splitTiles([1, 2, 3, 4, 5, 6, 7]).more.length, 0, "seven tiles: never hide just one");
	eq(splitTiles([1, 2, 3, 4, 5, 6, 7, 8, 9]).more.length, 3, "nine: six shown, three more");
	eq(humanMetric("pa6").label, "PA6", "pa6 reads PA6");
	eq(runMetricLabels(detail([{ loop: "grade", outputs: { metric_labels: { PA1: "Transition state" } } }])), { pa1: "Transition state" }, "labels, keys lowered");
});
check("ACT VS ANALYZE no longer compares model spend", () => {
	const d = detail([
		{ loop: "act", outputs: { llm: 0.0022, llm_usd: 0.0022, tokens: 900 } },
		{ loop: "analyze", outputs: { llm: 0.0074, llm_usd: 0.0074, tokens: 2000 } },
	]);
	eq(stagesAgreement(d), null, "only spend in common → no table");
});

// ── #9 the last run's score on the workflow panel ───────────────────────────

check("lastScoreWords: the newest finished run's number, never a failed one's", () => {
	eq(lastScoreWords([{ running: true }, { ok: true, key_metric: { name: "score", value: 81.2 } }]), `${humanMetric("score").label} 81.2`, "skips the running row");
	eq(lastScoreWords([{ ok: false, key_metric: 3 }, { ok: true, key_metric: 81.2 }]), null, "newest failed");
	eq(lastScoreWords([{ ok: true }]), null, "no number");
});

// ── network: the runs stream and the LQT-only activity lake ─────────────────

check("the runs stream backs off 2 s → 60 s, with jitter", () => {
	eq(streamRetryDelayMs(0, 0), 2000, "first retry");
	eq(streamRetryDelayMs(3, 0), 16000, "fourth");
	eq(streamRetryDelayMs(30, 0), 60000, "capped");
	eq(streamRetryDelayMs(0, 1), 2400, "at most a fifth more");
	ok(STREAM_HEALTHY_MS >= 10_000, "a healthy stream is one that stayed open a while");
});
check("activity is read from lumid.trade only for an LQT app, and never again after a refusal", () => {
	const inst = [{ id: "findata", basePath: "/findata" }, { id: "lqt", basePath: "https://lumid.trade" }] as LakeInstance[];
	eq(activityLakes("onboarding", inst, new Set()).map((i) => i.id), ["findata"], "not for onboarding");
	eq(activityLakes("lqt-arb", inst, new Set()).map((i) => i.id), ["findata", "lqt"], "for an LQT app");
	eq(activityLakes("lqt", inst, new Set(["lqt"])).map((i) => i.id), ["findata"], "refused once → skipped");
	eq(activityLakes(undefined, inst, new Set()).map((i) => i.id), ["findata"], "no app → same origin only");
});

// ── #5 the experiment's verdict and every version ───────────────────────────

const exp = (over: Partial<MeExperiment> = {}): MeExperiment => ({
	id: "evolve_case", hypothesis: "", kind: "arms", status: "active", criteria_met: false, n_results: 0,
	metric: { name: "score", higher_is_better: true },
	arms: [{ id: "current", title: "As it is" }, { id: "structured", title: "Strict structure" }, { id: "answer_first", title: "Answer first" }],
	baseline: "current",
	...over,
} as MeExperiment);
const label = (id: string) => ({ current: "As it is", structured: "Strict structure", answer_first: "Answer first" } as Record<string, string>)[id] ?? id;
const fmt = (v: number) => v.toFixed(1);

check("servedExperiment counts versions from the curve when the list counts none", () => {
	const e = exp({ starved: true, starved_reason: "no run of solve_case has been recorded yet" } as Partial<MeExperiment>);
	const d = { series: [
		{ variant_id: "structured", points: [{ v: 85.4 }, { v: 84 }, { v: 86 }] },
		{ variant_id: "current", points: [{ v: 77.07 }, { v: 79 }, { v: 80 }] },
		{ variant_id: "other_exp_arm", points: [{ v: 1 }] },
		{ variant_id: "current", points: [{ v: 50 }], arm_inferred: true },
	] };
	const s = servedExperiment(e, d);
	eq(s.n_results, 6, "six results");
	eq(Object.keys(s.variants || {}).sort(), ["current", "structured"], "only its own declared versions, never a guessed one");
	ok(!/None of its versions/.test(experimentStatus(s).text), `status no longer says none ran (got "${experimentStatus(s).text}")`);
	const vs = versionsOf(s);
	eq(vs.map((v) => v.id), ["current", "structured", "answer_first"], "every declared version listed");
	eq(vs.find((v) => v.id === "answer_first")?.tag, "not run yet", "the untried one says so");
	ok(["current", "structured"].every((id) => triedFromDetail(d).includes(id)) && !triedFromDetail(d).includes("current_guess"), "tried from the curve");
	ok(servedExperiment(e, null) === e && servedExperiment(e, { series: [] }) === e, "nothing new → the same object");
});
check("counted from its runs: panel, map node and Library say one thing (onboarding evolve_case, 2026-12-20)", () => {
	const e = exp({ unrecorded: true, n_zero_reason: "solve_case ran successfully but recorded no result row" } as Partial<MeExperiment>);
	ok(needsDetailRead(e), "a row counting nothing is read again from its detail");
	eq(experimentListLabel(e), "no results yet", "never the bare word pending");
	const s = servedExperiment(e, { series: [
		{ variant_id: "structured", points: [{ v: 87.5 }, { v: 87.5 }, { v: 81.2 }] },
		{ variant_id: "current", points: [{ v: 75 }, { v: 75 }, { v: 81.2 }] },
	] });
	ok(s.counted_from_runs === true && !s.n_zero_reason && !s.unrecorded, "marked as counted from its runs, the zero's reason dropped");
	ok(!needsDetailRead(s), "served once is enough");
	eq(experimentListLabel(s), "6 results", "the Library counts what the panel counts");
	const v = experimentVerdict(s, { label, fmt, metricLabel: "Score" })!;
	eq(v.head, "Strict structure is ahead of As it is", "panel head");
	ok(v.detail.includes("3 and 3 results, counted from its runs"), v.detail);
	ok(!/once each version has results/.test(v.detail), `never says results are missing beside 3 and 3: ${v.detail}`);
	const st = experimentStatus(s);
	eq(st.text, "Strict structure is ahead so far — not compared yet", "map node and panel status agree with the verdict");
	ok(!/too close to call|Collecting|None of its versions/.test(st.text), st.text);
	ok(!needsDetailRead(exp({ shared: true } as Partial<MeExperiment>)), "a shared experiment is said as served");
	ok(!needsDetailRead(exp({ n_results: 2 })), "a row with results needs nothing more");
});
check("counted from the panel's own runs list: never 'none has run' beside ITS RUNS · 6 (2026-12-21 pass, shot 68)", () => {
	const e = exp();
	const runs = [
		{ ok: true, branch_label: "structured", key_metric: { name: "score", value: 85 } },
		{ ok: true, branch_label: "structured", key_metric: 87 },
		{ ok: true, branch_label: "current", key_metric: { name: "score", value: 75 } },
		{ ok: false, branch_label: "current", key_metric: 10 },
		{ ok: true, branch_label: "current", running: true, key_metric: 99 },
		{ ok: true, branch_label: "elsewhere", key_metric: 50 },
		{ ok: true, branch_label: "current", key_metric: { name: "other_metric", value: 1 } },
	].map((r, i) => ({ ts: `2026122${i}T100000Z`, ...r }));
	const s = servedFromRuns(e, runs);
	ok(s.counted_from_runs === true, "marked");
	eq(s.n_results, 3, "only finished, succeeded runs of declared versions with the metric");
	eq(s.variants?.structured?.n, 2, "structured n");
	eq(s.variants?.structured?.mean, 86, "structured mean");
	eq(s.variants?.current?.n, 1, "current n");
	ok(!/None of its versions/.test(experimentStatus(s).text), experimentStatus(s).text);
	ok(servedFromRuns(e, []) === e && servedFromRuns(e, null) === e, "no runs: the same object");
	const counted = exp({ n_results: 4 });
	ok(servedFromRuns(counted, runs) === counted, "the server's count wins when it has one");
	ok(servedFromRuns(e, [{ ts: "20261221T100000Z", ok: true, branch_label: "current" }]) === e, "runs with no number change nothing");
});
check("no range yet: the reason never contradicts the counts", () => {
	ok(/at least two results of each/.test(unsureWords({}, 1, 3)), "one result");
	eq(unsureWords({}, 3, 3), "lum.id hasn't worked out how sure that is yet.", "enough results, no range from the server");
	ok(/counted straight from its runs/.test(unsureWords({ counted_from_runs: true }, 3, 3)) && !/summary/.test(unsureWords({ counted_from_runs: true }, 3, 3)), "counted from runs, in plain words");
});
check("servedExperiment takes the detail's state when it counts at least as many", () => {
	const e = exp({ n_results: 2 });
	const s = servedExperiment(e, { state: { n_results: 6, variants: { current: { n: 3, mean: 78 }, structured: { n: 3, mean: 85 } }, best_variant: null, not_separable_from: ["current"], baseline: "current" } });
	eq(s.n_results, 6, "state wins");
	eq(s.baseline, "current", "the declaration's baseline kept");
	eq(servedExperiment(exp({ n_results: 9 }), { state: { n_results: 6 } }).n_results, 9, "an older state does not win");
});
check("variantsFromSeries: raw points vs running means", () => {
	eq(variantsFromSeries([{ variant_id: "a", points: [{ v: 1 }, { v: 3 }] }]).a.mean, 2, "raw: mean of points");
	eq(variantsFromSeries([{ variant_id: "a", points: [{ v: 1, n: 1 }, { v: 2.5, n: 4 }] }], true).a, { n: 4, mean: 2.5, last: 2.5 }, "running mean: the last point");
});
const twoArms = { current: { n: 6, mean: 78.1 }, structured: { n: 6, mean: 81.3 } };
check("verdict: the range includes zero → can't tell apart yet, with the difference and its range", () => {
	const v = experimentVerdict(exp({ n_results: 12, variants: twoArms, not_separable_from: ["current"], pairwise: [
		{ a: "current", b: "structured", delta: -3.2, se: 2, ci95: [-7.4, 1.0], paired: true, n_pairs: 6, separated: false, n_for_80pct_power: 24 },
	] } as Partial<MeExperiment>), { label, fmt, metricLabel: "Score" })!;
	eq(v.head, "Can't tell apart yet", "head");
	eq(v.leader, "structured", "the higher mean leads");
	eq(v.rival, "current", "against the baseline");
	eq(v.range, [-1.0, 7.4], "the pair flipped to leader − rival");
	ok(v.separated === false, "not separated");
	ok(v.detail.includes("Strict structure scores +3.2 over As it is on Score (95% range −1.0 to +7.4, 6 paired results)"), v.detail);
	ok(v.detail.includes("About 24 paired results"), "how many would settle it");
	ok(!/not separable|separable winner/i.test(v.head + v.detail), "glossary words only");
});
check("verdict: the range clears zero → ahead, and winning once the rule is met", () => {
	const pair = { a: "structured", b: "current", delta: 7.4, se: 2, ci95: [2.1, 12.7] as [number, number], paired: true, n_pairs: 10, separated: true };
	const ahead = experimentVerdict(exp({ n_results: 20, variants: twoArms, best_variant: "structured", pairwise: [pair] } as Partial<MeExperiment>), { label, fmt })!;
	eq(ahead.head, "Strict structure is ahead", "ahead");
	ok(ahead.detail.includes("isn't met yet"), "says the rule is not met");
	const won = experimentVerdict(exp({ n_results: 20, variants: twoArms, best_variant: "structured", criteria_met: true, pairwise: [pair] } as Partial<MeExperiment>), { label, fmt })!;
	eq(won.head, "Winning: Strict structure", "winning");
	eq(won.tone, "ok", "gold");
});
check("verdict: lower is better flips who leads", () => {
	const v = experimentVerdict(exp({ n_results: 4, higher_is_better: false, metric: { name: "ttft_ms", higher_is_better: false }, variants: { current: { n: 2, mean: 700 }, structured: { n: 2, mean: 650 } } }), { label, fmt })!;
	eq(v.leader, "structured", "650 ms leads 700 ms");
	eq(v.head, "Strict structure is ahead of As it is", "a sentence, not \"X leads Y\"");
	eq(v.separated, null, "no range yet");
	ok(v.detail.includes("hasn't worked out how sure"), v.detail);
});
check("verdict: names the version the ranking table names", () => {
	const variants = { a: { n: 3, mean: 10 }, b: { n: 3, mean: 10 }, c: { n: 3, mean: 12 } };
	const l = (id: string) => id.toUpperCase();
	const arms = [{ id: "a" }, { id: "b" }, { id: "c" }];
	const ranked = { best: "b", tied: ["a"], over: ["c"], decidedBy: { name: "cost", label: "Cost", unit: "$", arm: "b", value: 1 } };
	const v = experimentVerdict(exp({ arms, n_results: 9, variants, ranked } as Partial<MeExperiment>), { label: l, fmt })!;
	eq(v.head, "B is ahead on Cost", "the tie is decided by the next metric; c is over the limit");
	eq(experimentVerdict(exp({ arms, baseline: undefined, n_results: 6, variants: { a: variants.a, b: variants.b } } as Partial<MeExperiment>), { label: l, fmt })!.head, "A and B are tied", "an undecided tie");
	eq(experimentVerdict(exp({ arms, n_results: 9, variants, ranked: { best: null, tied: [], over: ["a", "b", "c"] } } as Partial<MeExperiment>), { label: l, fmt })!.leader, "c", "all over: still says who leads");
	eq(experimentVerdict(exp({ arms, n_results: 9, variants, ranked: { best: "a", tied: [], over: ["b", "c"] } } as Partial<MeExperiment>), { label: l, fmt })!.head, "Only A is within your goal's limit", "one left");
});
check("verdict: one version, measured differently, nothing", () => {
	eq(experimentVerdict(exp({ n_results: 3, variants: { current: { n: 3, mean: 78 } } }), { label, fmt })?.head, "Only As it is has results so far", "one");
	eq(experimentVerdict(exp({ n_results: 4, comparable: false, variants: twoArms }), { label, fmt })?.head, "Can't compare yet", "incomparable");
	eq(experimentVerdict(exp(), { label, fmt }), null, "nothing ran");
	eq(experimentVerdict(exp({ n_results: 4, variants: { ...twoArms, undeclared: { n: 9, mean: 99 } } }), { label, fmt })?.leader, "structured", "an undeclared group never leads");
});

check("Its runs never contradicts the table's results", () => {
	eq(experimentRunsEmptyWords({ results: 6, more: false }), "Its 6 results are listed in the table above.", "results counted");
	eq(experimentRunsEmptyWords({ results: 1 }), "Its 1 result is listed in the table above.", "one");
	eq(experimentRunsEmptyWords({ results: 0, scanned: 100, more: true }), "None of the workflow's latest 100 runs are of this experiment.", "older runs to read");
	eq(experimentRunsEmptyWords({ results: 0 }), "No runs of this experiment yet.", "truly none");
});
check("spend is not a result tile", () => {
	for (const k of ["llm", "LLM", "llm_usd", "cost_usd", "cost", "tokens", "llm_calls", "prompt_tokens"]) ok(isSpendKey(k), `${k} is spend`);
	for (const k of ["score", "keypoint_score", "pa1", "net_realized_ticks", "llm_judge_score", "calls_correct"]) ok(!isSpendKey(k), `${k} is a result`);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ run-batch: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
