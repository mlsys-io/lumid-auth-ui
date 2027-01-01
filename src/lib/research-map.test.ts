// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
// Fixtures are trimmed copies of real lum.id experiments (2026-11-24).
import type { MeExperiment, MeWorkflowRow } from "@/api/me";
import { rowVersionFailure, feedVersionFailure } from "./version-failure";
import { workflowTone } from "./tones";
import { scheduleProblem } from "./schedule-problem";
import { failingWorkflows } from "./research-dashboard";
import { appPages, pageHref } from "./app-pages";
import { workflowPress, experimentSettings, versionLabel, roundOver, humanId, inSentence, experimentStatus, versionsOf, nextStepWords, tiedAtTop, criteriaInWords, buildResearchTree, pathTo, mapSummary, comparabilityNote, suggestionParent, experimentLoop, versionsToRun, versionsToPress, triedVersions, settingRows, experimentLabel, proposalCheck, proposalCases, proposalLabel, shortStatus, batchProgress, type Proposal, ideaCostWords, rowStatus, withAddLeaf, addLeafId, runsOfExperiment, workflowCount, workflowCountWords } from "./research-map";
import { childrenOf, layoutTree } from "./research-tree";
import { TAXONOMY, TAXONOMY_EXAMPLE } from "./research-taxonomy";
import { RETIRED_TERMS } from "./glossary";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const kol = {
	id: "kol_alpha", kind: "arms", status: "active", hypothesis: "h", n_results: 728, criteria_met: false,
	comparable: false, instruments: 18, baseline: { arm: "current" }, min_samples: 10,
	metric: { name: "realized_pnl_ticks", higher_is_better: true },
	arms: [{ id: "current" }, { id: "musk_v1", description: "keyword lean" }, { id: "musk_llm_scored" }],
	variants: { current: { n: 357, mean: 121610.64 }, musk_llm_scored: { n: 184, mean: 70619.57 }, musk_v1: { n: 187, mean: 17125.67 } },
} as unknown as MeExperiment;
const won = { id: "readability_lift", kind: "arms", status: "active", hypothesis: "h", n_results: 60, criteria_met: true, comparable: true,
	best_variant: "plain_style", baseline: { arm: "current" }, min_samples: 20, metric: { name: "readability_score" },
	arms: [{ id: "current" }, { id: "plain_style" }], variants: { current: { n: 30, mean: 0.61 }, plain_style: { n: 30, mean: 0.72 } } } as unknown as MeExperiment;
const fresh = { id: "analyst_local_gpu", kind: "arms", status: "active", hypothesis: "h", n_results: 0, criteria_met: false,
	arms: [{ id: "a" }, { id: "b" }], variants: {} } as unknown as MeExperiment;

check("a workflow the scheduler will not run never reads healthy", () => {
	const ok = { slug: "ws:bugs", kind: "scheduled", name: "bugs", trigger: "0 14 * * *", enabled: true, tenant: true, last_run_ts: Date.now() / 1000 - 600, last_run_ok: true } as MeWorkflowRow;
	const why = "commands/bugs.py import failed — No module named 'sdk'";
	const refused = { ...ok, schedule_problem: "rejected", schedule_problem_reason: why };
	eq(scheduleProblem(ok), null);
	eq(workflowTone(ok), "ok");
	eq(scheduleProblem(refused)?.short, "not scheduled");
	eq(scheduleProblem(refused)?.reason, why);
	eq(workflowTone(refused), "failing");
	eq(rowStatus(refused).tone, "failing");
	eq(rowStatus({ ...refused, last_run_ts: 0 }).tone, "failing"); // never ran: the case that was missed
	eq(failingWorkflows(new Map([["bugs", refused]]), (id) => id)[0]?.cause, "Lumid couldn't load it");
	eq(failingWorkflows(new Map([["bugs", refused]]), (id) => id)[0]?.off, true);
	// on demand: nothing was scheduled, it just can't run
	eq(scheduleProblem({ ...refused, trigger: "@trigger" })?.short, "can't run");
	eq(scheduleProblem({ ...refused, trigger: "manual" })?.short, "can't run");
	eq(scheduleProblem({ ...refused, schedule_problem: "stopped" })?.short, "stopped");
	// its owner paused it: that is not a problem
	const paused = { ...refused, enabled: false };
	eq(scheduleProblem(paused), null);
	eq(workflowTone(paused), "ok");
	eq(failingWorkflows(new Map([["bugs", paused]]), (id) => id).length, 0);
});

check("a failure on one version is that version's, not the workflow's", () => {
	const base = { slug: "screen", kind: "scheduled", name: "screen", trigger: "manual", enabled: true, tenant: true, last_run_ts: Date.now() / 1000 - 600 } as MeWorkflowRow;
	// failed on a version after a run that worked → the version's result
	const vf = { ...base, last_run_ok: false, last_run_version: "mom_lowvol_rev_t500", run_spark: "oo_ox" };
	eq(rowVersionFailure(vf), "mom_lowvol_rev_t500");
	eq(rowStatus(vf).tone, "attention");
	eq(rowStatus(vf).text.startsWith("Mom lowvol rev t500 failed"), true);
	eq(workflowTone(vf), "attention");
	eq(failingWorkflows(new Map([["screen", vf]]), (id) => id).length, 0);
	// two failures in a row → the workflow is broken, whatever versions they ran
	const broken = { ...vf, run_spark: "oxx" };
	eq(rowVersionFailure(broken), null);
	eq(rowStatus(broken).tone, "failing");
	eq(failingWorkflows(new Map([["screen", broken]]), (id) => id).length, 1);
	// a cloud install: no spark, the store's prev_run_ok decides
	eq(rowVersionFailure({ ...vf, run_spark: undefined, prev_run_ok: true }), "mom_lowvol_rev_t500");
	eq(rowVersionFailure({ ...vf, run_spark: undefined, prev_run_ok: false }), null);
	eq(rowVersionFailure({ ...vf, run_spark: undefined }), null);
	// a plain run that failed stays the workflow's
	eq(rowVersionFailure({ ...base, last_run_ok: false, run_spark: "ox" }), null);
	// the run feed: same rule, newest first
	const run = (state: string, version?: string) => ({ state, version, run_id: state + (version || ""), reason: "stopped: used more than 6 GiB" });
	eq(feedVersionFailure([run("failed", "v1"), run("succeeded")])?.version, "v1");
	eq(feedVersionFailure([run("failed", "v1"), run("failed", "v2")]), null);
	eq(feedVersionFailure([run("failed")]), null);
});
check("an experiment's runs: its own, and unnamed runs of its versions", () => {
	const e = { id: "conc", arms: [{ id: "c8" }, { id: "c16" }] } as unknown as MeExperiment;
	const runs = [
		{ ts: "1", branch_label: "c8", args: { study: "conc" } },
		{ ts: "2", branch_label: "c8", args: { study: "other" } },
		{ ts: "3", branch_label: "c16", args: null },
		{ ts: "4", branch_label: null, args: { city: "SF" } },
		{ ts: "5", branch_label: "c32", args: {} },
	];
	eq(runsOfExperiment(runs, e).map((r) => r.ts), ["1", "3"], "named here, or unnamed and one of its versions");
});
check("a version name two experiments share does not claim an unnamed run", () => {
	const mk = (id: string, arms: string[]) => ({ id, arms: arms.map((a) => ({ id: a })), dispatch: { loop: "gpu" } }) as unknown as MeExperiment;
	const old = mk("old", ["c8", "c16"]), fresh = mk("fresh", ["c8", "c64"]);
	const runs = [
		{ ts: "1", branch_label: "c8", args: {} },
		{ ts: "2", branch_label: "c64", args: {} },
		{ ts: "3", branch_label: "c8", args: { study: "fresh" } },
	];
	eq(runsOfExperiment(runs, fresh, [old, fresh]).map((r) => r.ts), ["2", "3"], "c8 is shared: only the run that names it, plus its own c64");
	eq(runsOfExperiment(runs, fresh).map((r) => r.ts), ["1", "2", "3"], "no siblings: as before");
});

check("a failed experiments read is said, never counted as 0", () => {
	const wf = [{ id: "screen" }] as unknown as Parameters<typeof mapSummary>[2];
	eq(mapSummary([], [], wf, true), "1 workflow · experiments didn't load");
	eq(mapSummary([], [], wf), "1 workflow");
});
check("the root dot and the status line count workflows the same way (a copy is a workflow)", () => {
	const wfs = [{ id: "check_setup" }, { id: "solve_case" }, { id: "tweet_signal" }, { id: "speed_up_polar" }, { id: "reaction_mechanism" },
		{ id: "my_case", parent: "solve_case" }, { id: "grade", helper: true }] as unknown as NonNullable<Parameters<typeof mapSummary>[2]>;
	eq(workflowCount(wfs), 6);
	eq(workflowCountWords(wfs), "6 workflows");
	eq(mapSummary([], [], wfs).startsWith(workflowCountWords(wfs)), true, "header and root agree");
	eq(workflowCountWords([{ helper: false }]), "1 workflow");
});
check("an idea with no versions says its cost is not yet a promise", () => {
	eq(ideaCostWords(40, 0, "Backtest"), "about 40 runs of Backtest, once it has versions — it names none yet");
	eq(ideaCostWords(40, 3, "Backtest"), "about 40 runs of Backtest");
	eq(ideaCostWords(undefined, 0), "not estimated — it names no versions yet");
	eq(ideaCostWords(undefined, 2), "not estimated");
});
check("ids read as words", () => { eq(humanId("gpu_gpu_serving"), "GPU serving", "a doubled word is said once"); eq(humanId("kol_alpha"), "KOL alpha"); eq(humanId("musk_llm_scored"), "Musk LLM scored"); });
check("ids keep their decimals", () => {
	eq(humanId("llm_1_7b").includes("1.7B"), true);
	eq(humanId("util_0_95").includes("0.95"), true);
	eq(humanId("llm_0_6b").includes("0.6B"), true);
	eq(humanId("run_2026_11_28").includes("2026.11"), false);
	eq(humanId("mom_6_1").includes("6.1"), false);
	eq(humanId("qwen3_8b").includes("3.8"), false);
	eq(humanId("baseline_momentum_12_1").includes("12.1"), false);
	eq(humanId("llm_0_6b"), "LLM 0.6B");
	eq(humanId("llm_4b"), "LLM 4B");
	eq(humanId("qwen3_8b").endsWith("8B"), true);
	eq(humanId("web_crawl").includes("B"), false);
});
check("status: not comparable, in words", () => eq(experimentStatus(kol), { tone: "attention", text: "Can't compare yet — the versions ran under 18 different setups" }));
check("status: confirmed winner", () => eq(experimentStatus(won), { tone: "ok", text: "Winning: Plain style" }));
check("status: never ran / starved / unfed", () => {
	eq(experimentStatus(fresh).text, "Not started yet");
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "backtest failed its last 5 run(s): HTTP 500" } as MeExperiment).tone, "failing");
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "backtest failed its last 5 run(s): HTTP 500" } as MeExperiment).text.startsWith("Stuck — Backtest failed its last 5 runs: "), true);
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "screen failed its last 1 run(s)" } as MeExperiment).text, "Stuck — Screen failed its last run");
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "something failed oddly" } as MeExperiment).text, "Stuck — the workflow that runs it is failing");
	// Never ran, or waits to be dispatched: not started, not failing.
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "no run of screen has been recorded yet" } as MeExperiment), { tone: "idle", text: "Not started yet — none of its versions has run" });
	// Rows from earlier steps, none carrying the metric yet: under way, not "not started".
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "no run of screen has been recorded yet", n_rows_total: 16, metric: { name: "oos_sharpe" } } as MeExperiment), { tone: "running", text: "Under way — 16 results so far, none with OOS sharpe yet" });
	eq(experimentStatus({ ...fresh, n_rows_total: 1 } as MeExperiment).text, "Under way — 1 result so far, none with the experiment's own number yet");
	eq(experimentStatus({ ...fresh, starved: true, starved_reason: "it runs only when dispatched, and nothing has dispatched it yet" } as MeExperiment).tone, "idle");
	eq(experimentStatus({ ...fresh, unfed: true } as MeExperiment).text, "Can't start — no workflow runs it");
});
check("versions: tags and lines", () => {
	const v = versionsOf(kol);
	eq(v.map((x) => x.label), ["Current version", "Musk v1", "Musk LLM scored"]);
	eq(v[0].tag, "current"); eq(v[1].tag, "done");
	eq(v[0].line, "357 results · avg 121,610.6 ticks");
	eq(v[1].description, "keyword lean");
	const w = versionsOf(won);
	eq(w.find((x) => x.id === "plain_style")?.tag, "winning");
	eq(versionsOf(fresh).map((x) => x.tag), ["not run yet", "not run yet"]);
});
check("a version New experiment set up reads as its setting, not its id (2026-12-07)", () => {
	const gpu = { ...fresh, arms: [{ id: "profile_protocol_v1_21", description: "GPU = protocol-v1.21" }, { id: "plain", description: "a longer sentence about what this version changes, not a setting" }] } as MeExperiment;
	eq(versionsOf(gpu).map((x) => x.label), ["protocol-v1.21 \u00b7 GPU", "Plain"]);
	// versions of one experiment differ in their first words, so a cut cell still tells them apart (R16 Tao UI/UX 5)
	const shares = { ...fresh, arms: ["0.5", "0.7", "0.8", "0.9"].map((v) => ({ id: `g_${v}`, description: `GPU memory share = ${v}` })) } as MeExperiment;
	eq(versionsOf(shares).map((x) => x.label), ["0.5 \u00b7 GPU memory share", "0.7 \u00b7 GPU memory share", "0.8 \u00b7 GPU memory share", "0.9 \u00b7 GPU memory share"]);
	eq(new Set(versionsOf(shares).map((x) => x.label.slice(0, 8))).size, 4, "the first 8 characters differ");
});
check("a big grid's versions are read once per experiment, and stay right (2026-12-14, phone list froze)", () => {
	const arms = Array.from({ length: 600 }, (_, i) => ({ id: `g${i}`, description: `Max concurrency = ${i} \u00b7 Model = llm-0.6b`, ...(i === 7 ? { title: "Seven" } : {}) }));
	const big = { ...fresh, arms } as MeExperiment;
	const t0 = Date.now();
	const a = versionsOf(big);
	eq(a.length, 600);
	eq(a[7].label, "Seven");
	eq(a[8].label, "8 \u00b7 llm-0.6b");
	eq(versionsOf(big) === a, true, "the same list for the same experiment");
	if (Date.now() - t0 > 2000) throw new Error(`versionsOf took ${Date.now() - t0} ms for 600 versions`);
	// A new object (a refetch) is read afresh; asking with tried runs is never served from the cache.
	const again = { ...big, arms: arms.slice(0, 2) } as MeExperiment;
	eq(versionsOf(again).length, 2);
	eq(versionsOf(big, ["g1"])[1].tag, "ran, no score");
	eq(versionsOf(big)[1].tag, "not run yet");
});
check("not comparable: nobody is 'leading'", () => {
	const v = versionsOf({ ...kol, best_variant: "current" } as MeExperiment);
	if (v.some((x) => x.tag === "leading" || x.tag === "winning")) throw new Error(JSON.stringify(v.map((x) => x.tag)));
});
check("done-when in words", () => {
	eq(criteriaInWords("best_n >= 20 and baseline_n >= 20 and delta_pp > 10"), "The best and the current version each have 20+ results, and the best is ahead by more than 10 percentage points");
	eq(criteriaInWords("best_n >= 10 and baseline_n >= 10 and delta > 0"), "The best and the current version each have 10+ results, and the best beats the current one");
	eq(criteriaInWords("custom_thing(x) > 3"), "custom_thing(x) > 3");
	eq(criteriaInWords(""), "");
});
const props: Proposal[] = [{ id: "symbol_over_signal", hypothesis: "h", est_runs: 40 }, { id: "kol_alpha", hypothesis: "dup" }];
// The quant app as it reads (trimmed): 4 research workflows, helpers that fold.
const qrWfs = [
	{ id: "backtest" }, { id: "backtest_poll", parent: "backtest", helper: true },
	{ id: "kol_strategy" }, { id: "kol_poll", parent: "kol_strategy", helper: true },
	{ id: "harvest_outbox", helper: true }, { id: "analyze", helper: true },
	{ id: "short_window", parent: "backtest", node: "windows" }, { id: "long_window", parent: "backtest", node: "windows" },
	{ id: "short_window_2", parent: "short_window" },
];
const qrNodes = [{ id: "windows", title: "Window sweeps", parent: "backtest" }];
const kolOnLoop = { ...kol, dispatch: { loop: "kol_strategy" }, loops: ["kol_strategy", "kol_poll"] } as unknown as MeExperiment;
check("tree: app → workflows → experiments (→ versions, for the list); suggestions on their workflow", () => {
	const t = buildResearchTree("quant-research", [kolOnLoop, won], [{ id: "symbol_over_signal", hypothesis: "h", dispatch_loop: "kol_strategy" }, { id: "kol_alpha", hypothesis: "dup" }], qrWfs, qrNodes, { versions: true });
	// The graph draws an experiment as one node: its versions are its settings.
	eq(buildResearchTree("quant-research", [kolOnLoop, won], [], qrWfs, qrNodes).nodes.filter((n) => n.kind === "version").length, 0, "graph: no version leaves");
	eq(t.nodes.filter((n) => n.kind === "workflow" && n.depth === 1).map((n) => n.ref), ["backtest", "kol_strategy"]);
	eq(t.nodes.find((n) => n.id === "exp:kol_alpha")?.parent, "wf:kol_strategy");
	eq(t.nodes.find((n) => n.id === "exp:kol_alpha")?.depth, 2);
	eq(t.nodes.find((n) => n.id === "ver:kol_alpha:musk_v1")?.depth, 3);
	eq(t.nodes.find((n) => n.id === "exp:readability_lift")?.parent, "app:quant-research"); // its workflow isn't drawn
	eq(t.nodes.filter((n) => n.kind === "suggested").map((n) => [n.ref, n.parent]), [["symbol_over_signal", "wf:kol_strategy"]]);
	eq(t.edges.find((e) => e.target === "sug:symbol_over_signal")?.dashed, true);
});
check("tree: helpers fold; parentless helpers gather in Other workflows", () => {
	const t = buildResearchTree("q", [], [], qrWfs, qrNodes);
	eq(t.nodes.some((n) => n.ref === "backtest_poll" || n.ref === "kol_poll"), false);
	eq(t.nodes.find((n) => n.id === "node:__other")?.depth, 1);
	eq(t.nodes.some((n) => n.ref === "harvest_outbox"), false);
});
check("tree: a folder holds the workflows moved into it; copies nest; no edge says 'version'", () => {
	const t = buildResearchTree("q", [], [], qrWfs, qrNodes);
	const at = (id: string) => { const n = t.nodes.find((x) => x.id === id)!; return [n.parent, n.depth]; };
	eq(at("node:windows"), ["wf:backtest", 2]);
	eq(at("wf:short_window"), ["node:windows", 3]);
	eq(at("wf:long_window"), ["node:windows", 3]);
	eq(at("wf:short_window_2"), ["wf:short_window", 4]);
	eq(t.edges.find((e) => e.target === "wf:short_window_2")?.label, undefined);
});
check("tree: cycles and unknown parents fall back to the app", () => {
	const t = buildResearchTree("q", [], [], [{ id: "a" }, { id: "b", parent: "ghost" }], [{ id: "n1", title: "N1", parent: "n2" }, { id: "n2", title: "N2", parent: "n1" }]);
	eq(t.nodes.find((n) => n.id === "wf:b")?.parent, "app:q");
	for (const id of ["node:n1", "node:n2"]) if (!(t.nodes.find((n) => n.id === id)!.depth >= 1)) throw new Error(id);
});
check("path: root to a version, and an experiment lights its versions", () => {
	const t = buildResearchTree("qr", [kolOnLoop], [], [{ id: "kol_strategy" }], [], { versions: true });
	eq([...pathTo(t.nodes, "ver:kol_alpha:musk_v1")].sort(), ["app:qr", "exp:kol_alpha", "ver:kol_alpha:musk_v1", "wf:kol_strategy"]);
	eq(pathTo(t.nodes, "exp:kol_alpha").size, 6); // app, workflow, experiment, 3 versions
});
check("comparability note says what differed and what to do", () => {
	eq(comparabilityNote({ ...kol, compare_within: ["harness_version"] } as MeExperiment), "They differ in harness version, so a gap between them may come from the setup rather than the version. To compare them, run every version under the same setup.");
	eq(comparabilityNote(won), null);
});
check("status: enough results but no leader is 'too close to call'", () => {
	const doc = { id: "readability_lift", kind: "arms", status: "active", hypothesis: "h", n_results: 209, criteria_met: false, comparable: true,
		min_samples: 12, arms: [{ id: "current" }, { id: "rewritten" }], variants: { current: { n: 108, mean: 3.13 }, rewritten: { n: 101, mean: 3.13 } } } as unknown as MeExperiment;
	eq(experimentStatus(doc).text, "Enough results — too close to call so far");
});
check("a suggestion's closest experiment (2 of loop/dataset/metric)", () => {
	const e1 = { ...kol, id: "kol_alpha", dispatch: { loop: "kol_strategy" }, loops: ["kol_strategy"], dataset_id: "musk_tweets_v1" } as unknown as MeExperiment;
	const e2 = { ...won, id: "backtest_evidence", dispatch: { loop: "backtest" }, dataset_id: "tape_covered_v1", metric: { name: "real_tape" } } as unknown as MeExperiment;
	eq(suggestionParent({ id: "s1", dispatch_loop: "backtest", dataset_id: "tape_covered_v1" }, [e1, e2]), "backtest_evidence");
	eq(suggestionParent({ id: "s2", dispatch_loop: "backtest" }, [e1, e2]), null);
});
check("runs started by hand, no version run: say so, not 'records no results'", () => {
	eq(experimentStatus({ ...fresh, unrecorded: true } as MeExperiment).text, "None of its versions has run yet");
	eq(experimentStatus({ ...fresh, arms: [], unrecorded: true } as unknown as MeExperiment).text, "Its workflow runs but records no results");
});
check("which versions a Run button starts, and from which workflow", () => {
	eq(versionsToRun(fresh), { ids: ["a", "b"], untried: true });
	eq(versionsToRun(kol), { ids: ["current", "musk_v1", "musk_llm_scored"], untried: false });
	// Measured centrally for everyone: nothing for this install to run.
	eq(versionsToRun({ ...kol, shared: true } as MeExperiment), { ids: [], untried: false });
	// A version stopped at its first gate ran: it is not "untried".
	eq(versionsToRun(fresh, triedVersions([{ variant_id: "a" }, { variant_id: "a" }])), { ids: ["b"], untried: true });
	eq(versionsToRun(fresh, ["a", "b"]), { ids: ["a", "b"], untried: false });
	// Versions already in line are not offered again (a reload forgot the batch).
	eq(versionsToPress(fresh, [], new Set(["a"])), { ids: ["b"], untried: true, going: 1 });
	eq(versionsToPress(fresh, [], new Set(["a", "b"])), { ids: [], untried: true, going: 2 });
	eq(versionsToPress(fresh, ["a", "b"], new Set(["b", "zz"])), { ids: ["a"], untried: false, going: 1 });
	eq(versionsToPress(fresh, [], new Set()), { ids: ["a", "b"], untried: true, going: 0 });
	eq(versionsToRun({ ...kol, variants: { current: { n: 3, mean: 1 } } } as unknown as MeExperiment), { ids: ["musk_v1", "musk_llm_scored"], untried: true });
	eq(experimentLoop({ ...kol, dispatch: { loop: "kol_poll" }, loops: ["kol_strategy", "kol_poll"] } as unknown as MeExperiment), "kol_poll");
	eq(experimentLoop({ ...kol, dispatch: { loop: "other" }, loops: ["kol_strategy"] } as unknown as MeExperiment), "kol_strategy");
});
check("an experiment's settings, said on its one node", () => {
	const mc = { id: "mc", kind: "arms", arms: [8, 16, 32].map((c) => ({ id: `max_concurrency_${c}`, description: `Max concurrency = ${c}` })),
		variants: { max_concurrency_16: { n: 3, mean: 22.4 }, max_concurrency_8: { n: 3, mean: 12 } }, best_variant: "max_concurrency_16", comparable: true } as unknown as MeExperiment;
	const s = experimentSettings(mc);
	eq(s.setting, "Max concurrency");
	eq(s.values.map((v) => [v.text, v.tag]), [["8", "done"], ["16", "leading"], ["32", "not run yet"]]);
	// Versions that don't share one setting keep their own labels.
	eq(experimentSettings({ id: "x", kind: "arms", arms: [{ id: "a" }, { id: "b_two" }] } as unknown as MeExperiment), { setting: null, values: [
		{ id: "a", text: "A", tag: "not run yet" }, { id: "b_two", text: "B two", tag: "not run yet" }] });
});
check("a grid of two settings (2026-12-14): the node says both, each version its pair", () => {
	const arms = [4, 8].flatMap((c) => ["llm-0.6b", "llm-1.7b"].map((m) => ({ id: `c${c}_${m}`, description: `Max concurrency = ${c} · Model = ${m}` })));
	const g = { id: "g", kind: "arms", arms, variants: { "c8_llm-0.6b": { n: 2, mean: 20 } }, best_variant: "c8_llm-0.6b", comparable: true } as unknown as MeExperiment;
	const s = experimentSettings(g);
	eq([s.setting, s.grid], ["Max concurrency × model", true]);
	eq(s.values.map((v) => [v.text, v.tag]), [["4 × llm-0.6b", "not run yet"], ["4 × llm-1.7b", "not run yet"], ["8 × llm-0.6b", "leading"], ["8 × llm-1.7b", "not run yet"]]);
	eq(versionLabel(g, "c8_llm-1.7b"), "8 · llm-1.7b");
});
check("summary line counts only versions that actually ran", () => {
	eq(mapSummary([kol, won], props), "2 experiments · 5 versions tried · 1 suggested");
	eq(mapSummary([fresh], []), "1 experiment · 2 versions, none tried yet");
	eq(mapSummary([kol, fresh], []), "2 experiments · 3 of 5 versions tried");
	eq(mapSummary([kolOnLoop], [], qrWfs), "5 workflows · 1 experiment", "a copy is a workflow; versions live in their experiment");
	eq(mapSummary([], [], qrWfs.filter((w) => !w.parent)), "2 workflows", "no zero counts");
});

check("proposal check in words", () => {
	eq(proposalCheck({ id: "a", verdict: "will_collect" } as Proposal)?.tone, "ok");
	eq(proposalCheck({ id: "a", verdict: "will_be_invisible", verdict_reason: "no metric named real_tape" } as Proposal)?.text, "It would run but record nothing: no metric named real_tape");
	eq(proposalCheck({ id: "a", verdict: "unchecked", verdict_reason: "sandboxed turn" } as Proposal)?.text, "Not checked yet whether it would record results.");
	eq(proposalCheck({ id: "a" } as Proposal), null);
});

check("app pages always lead with the home", () => {
	// Research is always the first tab; an app's own home is an ordinary tab after it.
	eq(appPages([{ surface: "strategies", label: "Strategies" }, { surface: "data", label: "Data" }]).map((t) => t.label), ["Research", "Strategies", "Data"]);
	eq(appPages([{ surface: "home", label: "Work" }, { surface: "workflows" }]).map((t) => t.label), ["Research", "Work", "workflows"]);
	eq(appPages([{ surface: "home" }]).map((t) => `${t.label}:${t.home}`), ["Research:true", "Overview:false"]);
	eq(appPages([], true).map((t) => t.surface), ["research", "home"]);
	eq(appPages([], false).map((t) => t.surface), ["research"]);
	eq(appPages([{ surface: "data", label: "Data" }], true).map((t) => t.label), ["Research", "Data"]);
	eq(appPages([{ surface: "home", label: "Work" }], true).map((t) => t.label), ["Research", "Work"]);
	eq(pageHref("m", appPages([], true)[1], true), "/studio/apps/m?surface=home");
	eq(pageHref("quant-research", appPages([])[0], true), "/studio/apps/quant-research");
	eq(pageHref("q", { surface: "data", label: "Data", home: false }, true), "/studio/apps/q?surface=data");
});

check("settings: an object input reads as key: value rows, meta fields aren't settings", () => {
	eq(settingRows({ id: "v", about: "x", title: "T", overrides: { "deployments.model": "llm-0.6b", "serving.max_concurrency": 16 }, task: "9.2", tags: ["a", "b"] }),
		[["Overrides · deployments.model", "llm-0.6b"], ["Overrides · serving.max_concurrency", "16"], ["Task", "9.2"], ["Tags", "a, b"]]);
	eq(settingRows(undefined), []);
});
check("a version's title wins over its id", () => {
	const e = { id: "x", arms: [{ id: "serve_9_2_c16", title: "9.2 at c16" }, { id: "mom_6_1" }], variants: {} } as unknown as MeExperiment;
	eq(versionsOf(e).map((v) => v.label), ["9.2 at c16", "Mom 6 1"]);
});

check("an experiment's title wins over its id", () => {
	eq(experimentLabel({ id: "serve_9_2", title: "Serve 9.2" }), "Serve 9.2");
	eq(experimentLabel({ id: "strategy_search" }), "Strategy search");
	eq(experimentLabel({ id: "x_y", title: "  " }), "X y");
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
check("batchProgress reads a queued batch back in words", () => {
	const rows = [
		{ req_id: "a:0", state: "done", branch_label: "llm_1_7b" },
		{ req_id: "b:0", state: "running", branch_label: "llm_0_6b" },
	];
	const p = batchProgress(rows, ["a", "b", "c"], ["1.7B", "0.6B", "4B"]);
	eq(p.runs.map((r) => r.state).join(","), "done,running,waiting");
	eq(p.text, "Running 1 of 3 · 1 waiting · 1 done");
	eq(p.finished, false);
	const q = batchProgress([{ req_id: "a:0", state: "done" }, { req_id: "b:0", state: "failed", last_error: "no GPU" }], ["a", "b"], ["x", "y"]);
	eq(q.finished, true);
	eq(q.text, "1 finished, 1 failed: no GPU");
	eq(batchProgress([], ["a"], ["x"]).text, "1 run queued — waiting for a free machine");
	// The queue names its rows eq_…; the batch is found by experiment + version + time.
	const byRows = [
		{ req_id: "eq_1", state: "done", experiment_id: "kol", branch_label: "musk_v1", submitted_at: 1000 },
		{ req_id: "eq_2", state: "running", experiment_id: "kol", branch_label: "current", submitted_at: 1001 },
		{ req_id: "eq_0", state: "done", experiment_id: "kol", branch_label: "current", submitted_at: 100 },
	];
	const r = batchProgress(byRows, ["u1", "u2"], ["Musk v1", "Current"], { experiment: "kol", versions: ["musk_v1", "current"], sentAt: 999 });
	eq(r.runs.map((x) => x.state), ["done", "running"]);
	eq(r.text, "Running 1 of 2 · 1 done");
	eq(batchProgress([{ req_id: "a:0", state: "done" }], ["a"], ["x"]).text, "All 1 run finished — results added.");
});

check("batchProgress: cancelled is not failed, failed is not finished, and a state never goes back", () => {
	const c = batchProgress([{ req_id: "a:0", state: "done" }, { req_id: "b:0", state: "cancelled" }], ["a", "b"], ["x", "y"]);
	eq([c.done, c.failed, c.cancelled, c.finished], [1, 0, 1, true]);
	eq(c.text, "1 finished, 1 cancelled.");
	eq(c.runs.map((r) => r.state), ["done", "cancelled"]);
	eq(batchProgress([{ req_id: "a:0", state: "canceled" }], ["a"], ["x"]).text, "The run was cancelled.");
	// A run that finished but carries an error is a failure, not "All 2 runs finished".
	const f = batchProgress([{ req_id: "a:0", state: "done" }, { req_id: "b:0", state: "done", last_error: "no GPU" }], ["a", "b"], ["x", "y"]);
	eq(f.text, "1 finished, 1 failed: no GPU");
	eq(batchProgress([{ req_id: "a:0", state: "done" }, { req_id: "b:0", state: "failed" }, { req_id: "c:0", state: "cancelled" }], ["a", "b", "c"], ["x", "y", "z"]).text, "1 finished, 1 failed, 1 cancelled.");
	// A row dropping out of the queue between polls must not move a finished run back to waiting.
	const first = batchProgress([{ req_id: "a:0", state: "done" }, { req_id: "b:0", state: "running" }], ["a", "b", "c"], ["x", "y", "z"]);
	const prev = first.runs.map((r) => r.state);
	const next = batchProgress([{ req_id: "b:0", state: "done" }], ["a", "b", "c"], ["x", "y", "z"], undefined, prev);
	eq(next.runs.map((r) => r.state), ["done", "done", "waiting"]);
	eq(next.done, 2);
});

check("batchProgress: a second press never matches the first press's finished rows", () => {
	const old = [
		{ req_id: "eq_1", state: "done", experiment_id: "e", branch_label: "a", submitted_at: 1000 },
		{ req_id: "eq_2", state: "done", experiment_id: "e", branch_label: "b", submitted_at: 1001 },
	];
	// Pressed again 20 s after they finished: the old window (120 s) matched them and said "All 2 runs finished".
	const by = { experiment: "e", versions: ["a", "b"], sentAt: 1020, before: old.map((r) => r.req_id) };
	const p = batchProgress(old, ["u1", "u2"], ["a", "b"], by);
	eq([p.finished, p.runs.map((r) => r.state)], [false, ["waiting", "waiting"]]);
	// Without the snapshot the tighter window alone still refuses rows from before the press.
	eq(batchProgress(old, ["u1", "u2"], ["a", "b"], { ...by, before: undefined }).finished, false);
	const now = [...old, { req_id: "eq_3", state: "running", experiment_id: "e", branch_label: "a", submitted_at: 1021 }];
	eq(batchProgress(now, ["u1", "u2"], ["a", "b"], by).runs.map((r) => r.state), ["running", "waiting"]);
});

check("shortStatus keeps the first clause", () => {
	const e = { id: "kol_alpha", n_results: 10, comparable: false, instruments: 18 } as unknown as MeExperiment;
	eq(shortStatus(e).text, "Can't compare yet");
	const won = { id: "x", status: "concluded", best_variant: "musk_v1", criteria_met: true, n_results: 5 } as unknown as MeExperiment;
	eq(shortStatus(won).text, `${humanId("musk_v1")} won`);
});

check("gated chains: nothing leads when the best failed its step; stopped versions say so", () => {
	const e = { id: "fs", metric: { name: "oos_sharpe" }, n_results: 3, best_variant: "q", best_failed_gate: true, best_stopped_at: "robustness",
		arms: [{ id: "q" }, { id: "p" }, { id: "v" }],
		variants: { q: { n: 1, mean: 0.42 }, p: { n: 1, mean: -0.45 } },
		gate_progress: { q: { reached: "robustness", index: 3, passed: false }, p: { reached: "robustness", index: 3, passed: false }, v: { reached: "bar_backtest", index: 2, passed: false } } } as unknown as MeExperiment;
	eq(experimentStatus(e), { tone: "attention", text: "No version passed every step — the furthest stopped at Robustness" });
	const tags = Object.fromEntries(versionsOf(e).map((v) => [v.id, v.tag]));
	eq(tags, { q: "stopped at Robustness", p: "stopped at Robustness", v: "stopped at Bar backtest" });
	eq(nextStepWords(e, ["data_check", "bar_backtest", "robustness"]),
		"This round is over: none of the 3 versions passed every step. Next: add new versions — each one counts as another try.");
});

check("gated chains: the next move is said in words", () => {
	const steps = ["data_check", "bar_backtest", "robustness"];
	const held = { id: "x", arms: [{ id: "a" }, { id: "b" }, { id: "c" }],
		gate_progress: { a: { reached: "bar_backtest", index: 2, passed: true }, b: { reached: "bar_backtest", index: 2, passed: true }, c: { reached: "bar_backtest", index: 2, passed: false } } } as unknown as MeExperiment;
	eq(nextStepWords(held, steps), "Next: 2 versions passed Bar backtest — run them through Robustness.");
	// Ran but scored nothing is not "untried" (the Run button said "once more").
	const ran = { id: "x", arms: [{ id: "a" }, { id: "b" }], variants: { a: { n: 1, mean: 1 } }, metric: { name: "goodput" } } as unknown as MeExperiment;
	eq([humanId("profit_gpa"), humanId("oos_sharpe"), humanId("dsr_p")], ["Profit GPA", "OOS sharpe", "DSR p"]);
	eq([inSentence("OOS sharpe"), inSentence("Goodput"), inSentence("PnL"), inSentence("TTFT p99")], ["OOS sharpe", "goodput", "PnL", "TTFT p99"]);
	{
		const gp = (a: boolean, b: boolean) => ({ id: "r", arms: [{ id: "a" }, { id: "b" }], gate_progress: { a: { reached: "x", index: 1, passed: a }, b: { reached: "y", index: 2, passed: b } } }) as unknown as MeExperiment;
		eq([roundOver(gp(false, false)), roundOver(gp(true, false)), roundOver({ id: "u", arms: [{ id: "a" }] } as unknown as MeExperiment)], [true, false, false]);
		const untried = { id: "r", arms: [{ id: "a" }, { id: "c" }], gate_progress: { a: { reached: "x", index: 1, passed: false } } } as unknown as MeExperiment;
		eq(roundOver(untried), false);
	}
	eq(workflowPress([]).versions, false);
	{
		const w = workflowPress([{ id: "strategy_search" }, { id: "long_history", title: "Long history" }]);
		eq([w.versions, w.label, w.found], [true, "Run", "Results land in its experiments (Strategy search, Long history): a run counts only as one of their versions."]);
		eq(workflowPress([{ id: "a" }]).label, "Run");
	}
	eq(nextStepWords(ran, ["simulate"]), "Next: run the 1 untried version — the cheap steps first.");
	eq(nextStepWords(ran, ["simulate"], ["a", "b"]), "Next: 1 version ran but recorded no goodput — open it to see why before running it again.");
	eq(versionsOf(ran, ["b"]).find((v) => v.id === "b")?.tag, "ran, no score");
	eq(versionsOf(ran).find((v) => v.id === "b")?.tag, "not run yet");
	const untried = { id: "y", arms: [{ id: "a" }, { id: "b" }] } as unknown as MeExperiment;
	eq(nextStepWords(untried, steps), "Next: run the 2 untried versions — the cheap steps first.");
	const done = { id: "z", arms: [{ id: "a" }], gate_progress: { a: { reached: "robustness", index: 3, passed: true } } } as unknown as MeExperiment;
	eq(nextStepWords(done, steps).startsWith("1 version passed every step."), true);
	eq(nextStepWords(done, steps).includes("compare them"), false, "one passed: nothing to compare yet");
	// Two or more passed, in the experiment panel: the answer table offers Compare, so no sentence says to.
	const twoDone = { ...done, arms: [{ id: "a" }, { id: "b" }], gate_progress: { a: { passed: true, reached: steps[steps.length - 1] }, b: { passed: true, reached: steps[steps.length - 1] } } } as unknown as typeof done;
	eq(nextStepWords(twoDone, steps).includes("compare them"), true);
	eq(nextStepWords(twoDone, steps, [], [], { compareInline: true }), "");
	const halfBroken = { id: "h", arms: [{ id: "a" }, { id: "b" }], gate_progress: { a: { reached: "robustness", index: 3, passed: true } } } as unknown as MeExperiment;
	eq(nextStepWords(halfBroken, steps, [], ["b"]), "1 version passed every step; 1 version failed to run — the table says why. Next: change or remove it.");
	eq(nextStepWords(halfBroken, steps), "1 version passed every step. Next: run the 1 untried version, so there is something to compare it with.");
	const brokeLate = { id: "l", arms: [{ id: "a" }, { id: "b" }], gate_progress: { a: { reached: "robustness", index: 3, passed: true }, b: { reached: "bar_backtest", index: 2, passed: true } } } as unknown as MeExperiment;
	eq(nextStepWords(brokeLate, steps, [], ["b"]).includes("1 version failed to run"), true, "a run that failed after passing early steps");
	eq(nextStepWords(untried, []), "");
});

check("gated chains: when another version passed where the top one failed, say so", () => {
	const e = { id: "fs", metric: { name: "oos_sharpe" }, n_results: 2, best_variant: "q", best_failed_gate: true, best_stopped_at: "robustness",
		variants: { q: { n: 1, mean: 0.9 }, p: { n: 1, mean: 0.3 } },
		gate_progress: { q: { reached: "robustness", index: 3, passed: false }, p: { reached: "robustness", index: 3, passed: true } } } as unknown as MeExperiment;
	eq(experimentStatus(e), { tone: "running", text: "The top result didn't pass Robustness — 1 other version did" });
});

check("ties: equal top means read 'Tied', not 'leads'", () => {
	const e = { id: "t", metric: { name: "goodput_tok_s" }, n_results: 3, best_variant: "c16",
		variants: { c32: { n: 1, mean: 22.4 }, c16: { n: 1, mean: 22.4 }, c8: { n: 1, mean: 22.4 } } } as unknown as MeExperiment;
	eq(tiedAtTop(e).length, 3);
	eq(experimentStatus(e), { tone: "running", text: "Tied — 3 versions score the same so far" });
	eq(versionsOf(e).map((v) => v.tag), ["tied", "tied", "tied"]);
	const lead = { ...e, variants: { c32: { n: 1, mean: 22.4 }, c16: { n: 1, mean: 23.0 } } } as unknown as MeExperiment;
	eq(tiedAtTop(lead), []);
});

check("settings: nested keys read as words with their unit", () => {
	eq(settingRows({ spec: { universe: "top_n_dollar_volume:500", costs: { bps: 1, half_spread_bps: 2 } } }),
		[["Spec · universe", "top_n_dollar_volume:500"], ["Costs · bps", "1"], ["Costs · half spread (bps)", "2"]]);
});

check("the + leaf: one layer under the selected node, its last child, on a dashed edge", () => {
	const t = buildResearchTree("lab", [], [], [{ id: "a" }, { id: "b", parent: "a" }, { id: "c" }]);
	const out = withAddLeaf(t, "wf:a");
	const leaf = out.nodes.find((n) => n.id === addLeafId("wf:a"))!;
	eq([leaf.kind, leaf.parent, leaf.depth], ["add", "wf:a", 2], "leaf");
	eq(childrenOf(out.nodes).kids.get("wf:a"), ["wf:b", "add:wf:a"], "last child");
	eq(out.edges.find((e) => e.target === leaf.id)?.dashed, true, "dashed edge");
	// The rows above the leaf keep their places; only what is below it moves.
	const before = layoutTree(t.nodes).pos, after = layoutTree(out.nodes).pos;
	eq(after.get("wf:b"), before.get("wf:b"), "sibling above stays");
	eq(t.nodes.length, out.nodes.length - 1, "input untouched");
	// Nothing selected, an unknown id, or a leaf itself: no leaf.
	eq(withAddLeaf(t, null), t, "none");
	eq(withAddLeaf(t, "wf:zzz"), t, "unknown");
	eq(withAddLeaf(out, leaf.id), out, "no leaf under a leaf");
});

check("a suggestion is called by its title, and a failed check says that it fails", () => {
	eq(proposalLabel({ id: "flaky-login" }), humanId("flaky-login"), "no title: its id in words");
	eq(proposalLabel({ id: "a", title: " Try a larger batch. " }), "Try a larger batch", "a planner's title as it is");
	eq(proposalLabel({ id: "a", seat: "triage", metric_name: "fail_last_run", title: "The last run succeeds" }), "Fails: The last run succeeds", "a check: what should be true, and isn't");
	eq(proposalLabel({ id: "a", seat: "triage", metric_name: "reports", title: "The page is blank" }), "The page is blank", "a person's report");
});

check("a finding is measured on its own check; other suggestions say it themselves", () => {
	eq(proposalCases({ id: "a", seat: "triage" }), ["a"]);
	eq(proposalCases({ id: "a", seat: "triage", dataset_id: "d" }), undefined);
	eq(proposalCases({ id: "a", seat: "advocate" }), undefined);
});

check("the key is four words, says which ones run, and uses no retired word", () => {
	eq(TAXONOMY.map((t) => t.id), ["workflow", "experiment", "run"], "three words: version lives inside an experiment");
	eq(TAXONOMY.filter((t) => t.runnable).map((t) => t.id), ["workflow", "experiment"], "a press runs a workflow, or an experiment's values");
	for (const t of [...TAXONOMY.map((x) => `${x.term} ${x.what} ${x.runs}`), ...TAXONOMY_EXAMPLE.map((r) => r.text)]) {
		for (const retired of Object.keys(RETIRED_TERMS)) {
			if (new RegExp(`\\b${retired}\\b`, "i").test(t)) throw new Error(`"${t}" uses the retired word "${retired}"`);
		}
	}
	// The example is one tree: it starts at a workflow and never skips a level.
	eq(TAXONOMY_EXAMPLE[0], { depth: 0, text: "Umbrella check", kind: "workflow" });
	TAXONOMY_EXAMPLE.forEach((r, i) => { if (i && r.depth > TAXONOMY_EXAMPLE[i - 1].depth + 1) throw new Error(`skips a level at ${r.text}`); });
});

export const caseCount = checks.length;

