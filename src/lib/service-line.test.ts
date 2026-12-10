// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import {
	aboutDuration, appTitleOf, fieldLabel, canCancel, dailyUsedUp, limitsWords, lineEntryWords, mineSummary, myItemWords, numberField,
	itemsOfWorkflow, offeredBy, patchProblem, runLineWords, serviceState, serviceStatusLine, setupRows, typicalWords, youLine,
	forHowLong, heldWords, queueRowWords, queueByService, queueSummary, itemPlaceWords, versionLines, hasLine, platformLineState, platformLineWords,
	type MyServiceItem, type QueueItem, type ServiceDetail, type ServiceSummary, type VersionQueueRow,
} from "./service-line";
import { retryDelayMs, sandboxWaiting, sandboxWaitingWords } from "./sandbox-line";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

// GET /me/services on 2026-12-10, Backtest (trimmed).
const BACKTEST: ServiceSummary = {
	id: "quant-research.backtest", tier: "app", title: "Backtest", owner_app: "quant-research", executor: "lqt-backtest",
	capacity: 2, busy: 0, waiting: 0, paused: false,
	limits: { per_user_running: 1, per_user_daily: 50, per_user_line: 10 },
	default_setup: { fill_model: "AtLimitOrMid", window: "the market's own recorded tape" },
	you: { running: 0, waiting: 0, running_quota: 1, today: 1, daily_quota: 50 },
	can_manage: true,
};

check("durations in words", () => {
	eq(aboutDuration(27), "under a minute");
	eq(aboutDuration(360), "about 6 min");
	eq(aboutDuration(7200), "about 2 h");
	eq(aboutDuration(undefined), null);
	eq(aboutDuration(-1), null);
});

check("which services have a line", () => {
	eq(hasLine(BACKTEST), true);
	// GET /me/services on identity Phase 5: a Fleet GPU line carries its supply; Fleet itself is only linked.
	eq(hasLine({ id: "fleet-gpu.office", tier: "platform", title: "Fleet GPUs · office", executor: "fleet-gpu", capacity: 7, busy: 0, waiting: 0 }), true);
	eq(hasLine({ id: "fleet", tier: "platform", title: "Fleet" }), false);
	eq(offeredBy({ id: "fleet-gpu.home", tier: "platform", title: "Fleet GPUs · home", capacity: 5 }), null);
});

check("who offers it, by the app's name", () => {
	eq(appTitleOf("quant-research"), "Quant Research");
	eq(appTitleOf("mlsys-research"), "MLSys Research");
	eq(appTitleOf("quant-research-kol"), "Quant Research KOL");
	eq(offeredBy(BACKTEST), "from Quant Research");
	eq(offeredBy({ id: "fleet", tier: "platform", title: "Fleet" }), null);
});

check("free, busy, full and paused", () => {
	eq(serviceState(BACKTEST), "free");
	eq(serviceStatusLine(BACKTEST), "Free · 2 at a time");
	const busy = { ...BACKTEST, busy: 1 };
	eq(serviceState(busy), "busy");
	eq(serviceStatusLine(busy), "1 of 2 busy");
	const full = { ...BACKTEST, busy: 2, waiting: 3, eta_s: 360 };
	eq(serviceState(full), "full");
	eq(serviceStatusLine(full), "2 of 2 busy · 3 waiting · a new one waits about 6 min");
	eq(serviceStatusLine({ ...full, eta_s: undefined }), "2 of 2 busy · 3 waiting", "no ETA without samples");
	const paused = { ...full, paused: true, paused_reason: "upgrading the worker" };
	eq(serviceState(paused), "paused");
	eq(serviceStatusLine(paused), "Paused: upgrading the worker");
	eq(serviceStatusLine({ ...paused, paused_reason: undefined }), "Paused by its owner");
	eq(serviceStatusLine({ ...BACKTEST, capacity: 0 }), "Takes no new work (its capacity is 0)");
});

check("limits and your share", () => {
	eq(limitsWords(BACKTEST.limits), "1 at a time per person · 50 a day · up to 10 waiting");
	eq(limitsWords({ per_user_running: 4, per_user_daily: 0, per_user_line: 0 }), "4 at a time per person · no daily limit");
	eq(youLine(BACKTEST.you), "You: nothing running (up to 1 at a time) · 1 of 50 today");
	eq(youLine({ running: 1, waiting: 2, running_quota: 1 }), "You: 1 running of 1 at a time · 2 waiting");
	ok(!dailyUsedUp(BACKTEST.you), "1 of 50 is not used up");
	ok(dailyUsedUp({ running: 0, waiting: 0, running_quota: 1, today: 50, daily_quota: 50 }), "50 of 50 is used up");
	ok(!dailyUsedUp({ running: 0, waiting: 0, running_quota: 4 }), "no daily limit is never used up");
});

check("the line: yours named, others not", () => {
	eq(lineEntryWords({ admitted: true, arrived_at: "", who: "another person" }), { place: "Running", who: "another person" });
	eq(lineEntryWords({ admitted: false, arrived_at: "", position: 2, yours: true, app: "quant-research-kol", workflow: "kol_propose" }),
		{ place: "#2", who: "yours · quant-research-kol › kol_propose" });
	eq(lineEntryWords({ admitted: false, arrived_at: "", position: 1, yours: true }), { place: "#1", who: "yours" });
});

check("who may cancel a row", () => {
	ok(canCancel({ admitted: false, arrived_at: "", yours: true, key: "k" }, false), "your own");
	ok(canCancel({ admitted: false, arrived_at: "", key: "k" }, true), "a manager, anyone's");
	ok(!canCancel({ admitted: false, arrived_at: "", key: "k" }, false), "not someone else's");
	ok(!canCancel({ admitted: false, arrived_at: "", yours: true }, true), "no key, nothing to cancel");
});

check("your items say where they stand", () => {
	const line = { service: "quant-research.backtest", title: "Backtest", ahead: 2, capacity: 2, busy: 2, waiting: 3, admitted: false, position: 3 };
	const it: MyServiceItem = { key: "k", service: line.service, title: "Backtest", status: "queued", line, arrived_at: "" };
	eq(myItemWords(it), "#3 in line for Backtest");
	eq(myItemWords({ ...it, words: "#3 in line for Backtest · about 6 min" }), "#3 in line for Backtest · about 6 min", "identity's words win");
	eq(myItemWords({ ...it, words: "waiting for your earlier Backtest run to finish (#2 in line)" }),
		"Waiting for your earlier Backtest run to finish (#2 in line)", "as a sentence");
	eq(myItemWords({ ...it, line: { ...line, admitted: true } }), "Running on Backtest");
	eq(mineSummary([]), null);
	eq(mineSummary([it, { ...it, line: { ...line, admitted: true } }]), "Yours: 1 running · 1 waiting");
});

check("a run in flight finds its own items and says where they stand", () => {
	const line = { service: "mlsys-research.sandbox", title: "Sandbox measurement", ahead: 1, capacity: 1, busy: 1, waiting: 1, admitted: false, position: 2 };
	const mk = (run_id: string, admitted = false): MyServiceItem => ({ key: run_id, service: line.service, title: line.title, status: admitted ? "running" : "queued", run_id, line: { ...line, admitted }, arrived_at: "" });
	const items = [
		mk("scheduled:my-serving-lab:gpu_check:20261210T050000Z"),
		mk("scheduled:my-serving-lab:gpu_check_v2:20261210T050100Z"),
		mk("scheduled:other:gpu_check:20261210T050200Z"),
		mk(""),
	];
	eq(itemsOfWorkflow(items, "my-serving-lab", "gpu_check").map((i) => i.run_id), ["scheduled:my-serving-lab:gpu_check:20261210T050000Z"],
		"same app, same workflow only (gpu_check_v2 is another workflow)");
	eq(runLineWords([]), null);
	eq(runLineWords([{ ...mk("r"), words: "#2 in line for Sandbox measurement · about 4 min" }, mk("s", true)]),
		"#2 in line for Sandbox measurement · about 4 min · Running on Sandbox measurement", "waiting first");
});

check("a default setup as rows, never snake_case", () => {
	eq(setupRows(BACKTEST.default_setup), [
		{ label: "Fill model", value: "AtLimitOrMid" },
		{ label: "Window", value: "the market's own recorded tape" },
	]);
	eq(setupRows({ queue_timeout_s: 900, site: "office" }), [
		{ label: "Queue timeout seconds", value: "900" },
		{ label: "Site", value: "office" },
	]);
	eq(setupRows(undefined), []);
	eq(fieldLabel("window_secs"), "Window secs");
	eq(fieldLabel("strategy"), "Strategy");
});

check("a typical run needs three finished ones", () => {
	const d: ServiceDetail = { ...BACKTEST, typical_s: 27, recent: [{ status: "succeeded", seconds: 27, settled_at: "" }] };
	eq(typicalWords(d), "Too few finished runs (1) to say how long one takes");
	eq(typicalWords({ ...d, recent: [] }), null);
	const three = Array(3).fill({ status: "succeeded", seconds: 120, settled_at: "" });
	eq(typicalWords({ ...d, typical_s: 120, recent: three }), "Typical run: about 2 min (last 3)");
});

check("the limits form is checked as identity checks it", () => {
	eq(patchProblem({ capacity: 2, per_user_running: 1, per_user_daily: 50, per_user_line: 10 }), null);
	eq(patchProblem({ capacity: 0 }), null, "0 pauses intake without pausing");
	ok(/0 to 64/.test(patchProblem({ capacity: 65 }) ?? ""), "capacity too high");
	ok(/1 to 64/.test(patchProblem({ per_user_running: 0 }) ?? ""), "at least one at a time");
	ok(/whole number/.test(patchProblem({ per_user_daily: 1.5 }) ?? ""), "whole numbers");
	ok(/whole number/.test(patchProblem({ per_user_line: NaN }) ?? ""), "not a number");
	ok(/300/.test(patchProblem({ paused_reason: "x".repeat(301) }) ?? ""), "reason length");
	eq(numberField(""), undefined);
	eq(numberField(" 4 "), 4);
	ok(Number.isNaN(numberField("four") as number), "text is not a number");
});

// ── The queue (GET /me/services/queue) ──
const NOW = Date.parse("2026-12-10T10:00:00Z");
const Q_RUN: QueueItem = { service_id: "mlsys-research.sandbox_measure", service_title: "Sandbox measurement", offered_by_app: "mlsys-research",
	state: "running", since: "2026-12-10T09:56:00Z", mine: true, app: "my-serving-lab", workflow: "gpu_check", run_id: "scheduled:my-serving-lab:gpu_check:20261210T0955", key: "k1" };
const Q_OTHER: QueueItem = { service_id: "mlsys-research.sandbox_measure", service_title: "Sandbox measurement", offered_by_app: "mlsys-research",
	state: "waiting", position: 1, since: "2026-12-10T09:59:30Z", mine: false };
const Q_HELD: QueueItem = { service_id: "mlsys-research.sandbox_measure", service_title: "Sandbox measurement", offered_by_app: "mlsys-research",
	state: "waiting", position: 2, since: "2026-12-10T08:00:00Z", mine: true, held: "your_quota", app: "my-serving-lab", workflow: "gpu_check", key: "k2" };
const Q_PAUSED: QueueItem = { service_id: "quant-research.backtest", service_title: "Backtest", offered_by_app: "quant-research",
	state: "waiting", position: 1, since: "2026-12-10T09:30:00Z", mine: false, held: "paused", words: "#1 in line; paused: tape rebuild" };

check("how long a queue row has been there", () => {
	eq(forHowLong("2026-12-10T09:59:30Z", NOW), "for under a minute");
	eq(forHowLong("2026-12-10T09:56:00Z", NOW), "for 4 min");
	eq(forHowLong("2026-12-10T08:00:00Z", NOW), "for 2 h");
	eq(forHowLong("not a time", NOW), null);
});

check("why a row is held, in words", () => {
	eq(heldWords(Q_HELD), "waiting for your earlier one");
	eq(heldWords({ ...Q_HELD, mine: false }), "waiting for their earlier one");
	eq(heldWords(Q_PAUSED), "paused: tape rebuild");
	eq(heldWords({ ...Q_PAUSED, words: undefined }), "paused");
	eq(heldWords({ ...Q_PAUSED, held: "service_full" }), "service full");
	eq(heldWords(Q_OTHER), null);
});

check("a queue row: place, whose, since, held", () => {
	eq(queueRowWords(Q_RUN, NOW), { place: "Running", who: "Yours · My Serving Lab › GPU Check", since: "for 4 min", held: null });
	eq(queueRowWords(Q_OTHER, NOW), { place: "#1 in line", who: "Another person", since: "for under a minute", held: null });
	eq(queueRowWords(Q_HELD, NOW).held, "waiting for your earlier one");
	eq(queueRowWords({ ...Q_RUN, held: "paused" }, NOW).held, null, "a running row is never held");
	eq(queueRowWords({ ...Q_RUN, app: undefined, workflow: undefined }, NOW).who, "Yours");
});

check("the queue groups by service in server order, and sums up", () => {
	const g = queueByService([Q_RUN, Q_OTHER, Q_HELD, Q_PAUSED]);
	eq(g.map((x) => [x.title, x.from, x.items.length]), [["Sandbox measurement", "from MLSys Research", 3], ["Backtest", "from Quant Research", 1]]);
	eq(queueSummary([Q_RUN, Q_OTHER, Q_HELD, Q_PAUSED]), "1 running · 3 waiting · 2 yours");
	eq(queueSummary([Q_OTHER]), "0 running · 1 waiting");
	eq(queueSummary([]), "Nothing is waiting or running in a service's line right now.");
});

// ── An experiment's versions in a line ──
const mItem = (over: Partial<MyServiceItem>): MyServiceItem => ({
	key: "k", service: "mlsys-research.sandbox_measure", title: "Sandbox measurement", status: "waiting",
	app: "my-serving-lab", workflow: "gpu_check", run_id: "scheduled:my-serving-lab:gpu_check:20261210T0955",
	line: { service: "mlsys-research.sandbox_measure", title: "Sandbox measurement", position: 2, ahead: 1, capacity: 1, busy: 1, waiting: 2, admitted: false },
	arrived_at: "2026-12-10T09:55:00Z", ...over,
});
const qRow = (req: string, v: string, state = "running", exp = "mc"): VersionQueueRow => ({ req_id: req, loop: "gpu_check", experiment_id: exp, state, branch_label: v });

check("a measurement's place in words", () => {
	eq(itemPlaceWords(mItem({})), "#2 in line for Sandbox measurement");
	eq(itemPlaceWords(mItem({ line: { ...mItem({}).line, admitted: true } })), "running on Sandbox measurement");
});

check("versions in a line: by the run that asked, else the one live version, never a guess", () => {
	const run = (ts: string, v: string, study: string | null = "mc") => ({ loop: "gpu_check", ts, branch_label: v, args: study ? { study } : {} });
	const at = (ts: string) => `scheduled:my-serving-lab:gpu_check:${ts}`;
	const items = [mItem({ key: "a", run_id: at("T8") }), mItem({ key: "b", run_id: at("T16"), line: { ...mItem({}).line, admitted: true } })];
	const rows = [qRow("r8", "max_concurrency=8", "queued"), qRow("r16", "max_concurrency=16")];
	const runs = [run("T8", "max_concurrency=8"), run("T16", "max_concurrency=16")];
	eq([...versionLines(items, rows, "my-serving-lab", "mc", runs)], [
		["max_concurrency=8", "#2 in line for Sandbox measurement"], ["max_concurrency=16", "running on Sandbox measurement"]]);
	// Even with nothing in the app's queue (a run started with Run, not queued).
	eq(versionLines(items, [], "my-serving-lab", "mc", runs).size, 2);
	// A run of another experiment, or one naming none whose label isn't this experiment's, doesn't count.
	eq(versionLines(items, [], "my-serving-lab", "mc", [run("T8", "max_concurrency=8", "other")]).size, 0);
	eq(versionLines(items, [], "my-serving-lab", "mc", [run("T8", "max_concurrency=8", null)]).size, 0);
	eq([...versionLines(items, [], "my-serving-lab", "mc", [run("T8", "max_concurrency=8", null)], new Set(["max_concurrency=8"]))],
		[["max_concurrency=8", "#2 in line for Sandbox measurement"]]);
	// A listed run that belongs elsewhere is never re-assigned by the fallback.
	eq(versionLines([mItem({ run_id: at("T8") })], [qRow("r8", "max_concurrency=8")], "my-serving-lab", "mc", [run("T8", "x", "other")]).size, 0);
	// Its run not listed yet: one live version on the workflow → it is that version's.
	eq([...versionLines([mItem({})], [qRow("r8", "max_concurrency=8")], "my-serving-lab", "mc")], [["max_concurrency=8", "#2 in line for Sandbox measurement"]]);
	// Not listed and two live versions → said nowhere.
	eq(versionLines([mItem({})], rows, "my-serving-lab", "mc").size, 0);
	// Finished rows, other experiments and other workflows don't count.
	eq(versionLines([mItem({})], [qRow("r8", "max_concurrency=8", "done")], "my-serving-lab", "mc").size, 0);
	eq(versionLines([mItem({})], [qRow("r8", "max_concurrency=8", "running", "other")], "my-serving-lab", "mc").size, 0);
	eq(versionLines([mItem({ run_id: "scheduled:my-serving-lab:other_wf:x" })], [qRow("r8", "v")], "my-serving-lab", "mc").size, 0);
	// Not listed and the workflow's one live request is another experiment's → said nowhere.
	eq(versionLines([mItem({})], [qRow("r8", "v8"), qRow("r9", "w", "queued", "other")], "my-serving-lab", "mc").size, 0);
	// An experiment spanning two workflows: each item goes by its own workflow.
	const other = { ...qRow("r2", "v2"), loop: "stress" };
	eq([...versionLines([mItem({ run_id: "scheduled:my-serving-lab:stress:1" })], [qRow("r8", "v8"), other], "my-serving-lab", "mc")], [["v2", "#2 in line for Sandbox measurement"]]);
	// Several items of one run: waiting ones first.
	const two = [mItem({ key: "x", run_id: at("T8"), line: { ...mItem({}).line, admitted: true, title: "Simulator" } }), mItem({ key: "y", run_id: at("T8") })];
	eq(versionLines(two, [], "my-serving-lab", "mc", [run("T8", "v8")]).get("v8"), "#2 in line for Sandbox measurement · running on Simulator");
});

check("the LLM platform row's own line: busy, waiting, or nothing at all", () => {
	const llm = { id: "llm", tier: "platform" as const, title: "LLM" };
	eq(platformLineWords({ ...llm, line: { capacity: 144, busy: 131, waiting: 7 } }), "131 of 144 busy · 7 waiting");
	eq(platformLineWords({ ...llm, line: { capacity: 144, busy: 131, waiting: 0 } }), "131 of 144 busy");
	eq(platformLineWords({ ...llm, line: { capacity: 144, busy: 0, waiting: 0 } }), "Free · 144 at a time", "as an app service says it");
	eq(platformLineWords({ ...llm, line: { capacity: 144, busy: 144, waiting: 30 } }), "144 of 144 busy · 30 waiting");
	eq(platformLineWords(llm), null, "no line (unreachable): nothing extra");
	eq(platformLineWords({ ...llm, line: [] }), null, "a detail's line entries are not a platform line");
	eq(platformLineWords({ ...llm, line: { words: "pool busy" } }), "Pool busy", "identity's words only without numbers");
	eq(platformLineWords({ ...llm, line: { capacity: 0, busy: 0, waiting: 0 } }), null);
	eq(platformLineState({ ...llm, line: { capacity: 144, busy: 0, waiting: 0 } }), "free");
	eq(platformLineState({ ...llm, line: { capacity: 144, busy: 131, waiting: 7 } }), "busy");
	eq(platformLineState({ ...llm, line: { capacity: 144, busy: 144, waiting: 7 } }), "full");
	eq(platformLineState(llm), null);
	eq(hasLine({ ...llm, line: { capacity: 144, busy: 1, waiting: 0 } } as never), false, "it stays a linked card, not a line card");
});

check("a waiting GPU sandbox create: read, paced and said", () => {
	eq(sandboxWaiting({ name: "box", status: "running" }), null, "a created sandbox is not waiting");
	eq(sandboxWaiting(null), null, "nothing is not waiting");
	const w = sandboxWaiting({ status: "waiting", words: "#2 in line for GPU sandboxes · office", retry_after_s: 10, key: "sbx-1" });
	ok(w !== null && w.key === "sbx-1", "the 202 body is read");
	eq(retryDelayMs(w!), 10000);
	eq(retryDelayMs({ status: "waiting", retry_after_s: 1 }), 5000, "never faster than 5 s");
	eq(retryDelayMs({ status: "waiting", retry_after_s: 600 }), 30000, "never slower than 30 s");
	eq(retryDelayMs({ status: "waiting" }), 10000, "10 s when the site doesn't say");
	ok(sandboxWaitingWords(w!, "office").startsWith("#2 in line for GPU sandboxes · office. Keep this open"), "the line's own words first");
	ok(sandboxWaitingWords({ status: "waiting", line: { position: 3 } }, "home").startsWith("#3 in line for a GPU at home."), "a position alone");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ service-line: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
