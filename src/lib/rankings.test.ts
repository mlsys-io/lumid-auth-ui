// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
// R15 bug 7 (one best version on every surface), bug 8 (failed versions), bug 13 (filters).
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import { evidenceOf, type EvidenceStepSpec } from "./evidence";
import { rankingOf, withRanking } from "./rankings";
import { bestOf, tiedOf, experimentStatus, versionsOf } from "./research-map";
import { bestResult, goalStanding, workflowTagLines } from "./research-dashboard";
import { limitBreach } from "./goal-limits";
import { progressPerSpend } from "./progress-per-spend";
import { buildEvolution } from "./evolution";
import { bestCellWords, experimentMatches, failedWords, runFacts, versionListStatus, workflowMatches } from "./research-list";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const SIM: EvidenceStepSpec[] = [{ step: "simulate", metrics: [
	{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }, { name: "tpot_ms_p99", better: "lower" },
] }];
let t = 0;
const row = (v: string, ttft: number, tpot: number): MeExperimentRow => ({
	ts: new Date(Date.UTC(2026, 11, 15, 0, t++)).toISOString(), variant_id: v,
	metrics: { goodput_tok_s: 22.4, ttft_ms_p99: ttft, tpot_ms_p99: tpot }, dims: {},
});
const rows = [row("c4", 1398.5, 10), row("c8", 560.1, 15), row("c16", 560.1, 15), row("c32", 560.1, 15)];
const versions = ["c4", "c8", "c16", "c32"].map((id) => ({ id, label: `Max concurrency = ${id.slice(1)}` }));
const LIMIT = [{ metric: "ttft_ms_p99", op: "<=" as const, value: 700 }];
// The server picks c16 (the tester's map card) and has no idea about the limit.
const exp = {
	id: "e1", title: "Concurrency", n_results: 4, criteria_met: false, best_variant: "c16", loops: ["sim"],
	metric: { name: "goodput_tok_s", higher_is_better: true },
	arms: versions.map((v) => ({ id: v.id, title: v.label })),
	variants: Object.fromEntries(["c4", "c8", "c16", "c32"].map((id) => [id, { n: 1, mean: 22.4, stdev: 0, last: 22.4 }])),
} as unknown as MeExperiment;

check("ranking from evidence: a tie is no best, over-limit is listed", () => {
	const r = rankingOf(evidenceOf({ steps: SIM, versions, rows, metric: "goodput_tok_s", limits: LIMIT }))!;
	eq(r.best, null);
	eq(r.tied, ["c8", "c16", "c32"]);
	eq(r.over, ["c4"]);
});
check("bestOf follows the evidence when laid over, the server otherwise", () => {
	eq(bestOf(exp), "c16");
	const e2 = withRanking(exp, rankingOf(evidenceOf({ steps: SIM, versions, rows, metric: "goodput_tok_s", limits: LIMIT })));
	eq(bestOf(e2), null);
	eq(tiedOf(e2), ["c8", "c16", "c32"]);
	const decided = withRanking(exp, rankingOf(evidenceOf({ steps: SIM, versions, rows: [row("c4", 1398.5, 10), row("c8", 560.1, 12), row("c16", 560.1, 15), row("c32", 560.1, 15)], metric: "goodput_tok_s", limits: LIMIT })));
	eq(bestOf(decided), "c8");
});
check("status, tags, card and List all say tied, never the server's one", () => {
	const e2 = withRanking(exp, rankingOf(evidenceOf({ steps: SIM, versions, rows, metric: "goodput_tok_s", limits: LIMIT })));
	eq(experimentStatus(e2).text, "Tied — 3 versions score the same so far");
	eq(versionsOf(e2).map((v) => v.tag), ["over limit", "tied", "tied", "tied"]);
	eq(bestResult(e2), null);
	eq((bestCellWords(e2) ?? "").startsWith("Tied: "), true, String(bestCellWords(e2)));
	// Without the evidence the server's pick would stand — the bug.
	eq(bestResult(exp)?.version, "c16");
});
check("how it evolved: the ranking replaces the server's best and the tie rule", () => {
	const pts = (arm: string, v: number) => ({ id: arm, points: [{ ts: new Date(Date.UTC(2026, 11, 15, 0, 1)).toISOString(), v }] });
	const series = ["c4", "c8", "c16", "c32"].map((a) => pts(a, 22.4));
	const tied = buildEvolution(series, { winner: "c16", ranking: { best: null, tied: ["c8", "c16", "c32"], over: ["c4"] } })!;
	eq(["c4", "c8", "c16", "c32"].map((a) => tied.chain.find((c) => c.arm === a)?.state), ["over limit", "tied", "tied", "tied"]);
	eq(tied.tie?.arms, ["c8", "c16", "c32"]);
	const one = buildEvolution(series, { ranking: { best: "c8", tied: [], over: ["c4"] } })!;
	eq(one.hero?.arm, "c8");
	eq(one.chain.find((c) => c.arm === "c4")?.state, "over limit");
});
check("a limit is judged on the AVERAGE of a version's runs, and says so", () => {
	// TTFT 666, 667, 711, 711 → 688.75: within 700, though two single runs are over.
	const four = [666, 667, 711, 711].map((x) => row("c8", x, 10));
	const ev = evidenceOf({ steps: SIM, versions: [{ id: "c8", label: "c8" }], rows: four, metric: "goodput_tok_s", limits: LIMIT });
	eq([...ev.over.keys()], [], "average under the limit is not over");
	const hot = [900, 800, 700, 1000].map((x) => row("c8", x, 10));
	const evHot = evidenceOf({ steps: SIM, versions: [{ id: "c8", label: "c8" }], rows: hot, metric: "goodput_tok_s", limits: LIMIT });
	eq(evHot.over.get("c8")?.includes("averaged"), true, String(evHot.over.get("c8")));
	eq(evHot.over.get("c8")?.includes("over 4 runs"), true);
});
check("the goal bar and the map tag never name an over-limit version Best", () => {
	// c4 has the highest goodput (51.2) but is over the limit; the valid leader reads 22.4.
	const e = { ...exp, variants: { c4: { n: 1, mean: 51.2, stdev: 0, last: 51.2 }, c8: { n: 1, mean: 22.4, stdev: 0, last: 22.4 }, c16: { n: 1, mean: 20, stdev: 0, last: 20 }, c32: { n: 1, mean: 18, stdev: 0, last: 18 } } } as unknown as MeExperiment;
	const ranked = withRanking(e, rankingOf(evidenceOf({ steps: SIM, versions, rows: [row("c4", 1398.5, 10), row("c8", 560.1, 12), row("c16", 560.1, 15), row("c32", 560.1, 15)], metric: "goodput_tok_s", limits: LIMIT })));
	const goal = { metric: "goodput_tok_s", better: "higher" as const, limits: LIMIT };
	eq(goalStanding(goal, [ranked])?.value, 22.4);
	eq(workflowTagLines(goal, [ranked]).best?.startsWith("Best 22.4"), true, String(workflowTagLines(goal, [ranked]).best));
	// Before the rows are read the server's answer stands — the bug this rule closes once they land.
	eq(goalStanding(goal, [e])?.value, 51.2);
});
check("compare and the spend chart: a number over a goal limit is flagged and never best so far", () => {
	eq(limitBreach(LIMIT, "ttft_ms_p99", 1158.4)?.value, 700);
	eq(limitBreach(LIMIT, "ttft_ms_p99", 689), null);
	eq(limitBreach(LIMIT, "goodput_tok_s", 1e9), null, "a limit on another metric says nothing");
	const rs = [row("c4", 1398.5, 10), row("c8", 560.1, 12)].map((r, i) => ({ ...r, metrics: { ...r.metrics, goodput_tok_s: i ? 22.4 : 51.2 } }));
	const free = progressPerSpend({ steps: SIM, rows: rs, metric: "goodput_tok_s", higherIsBetter: true });
	const held = progressPerSpend({ steps: SIM, rows: rs, metric: "goodput_tok_s", higherIsBetter: true, exclude: new Set(["c4"]) });
	eq([free?.best?.value, held?.best?.value, held?.best?.version], [51.2, 22.4, "c8"]);
});
check("runs feed: running now and failed per version", () => {
	const runs = [
		{ workflow_slug: "app:sim", app: "app", state: "failed" as const, version: "c4", reason: "Stage 2 (hardware) failed: nope", started_at: 10 },
		{ workflow_slug: "app:sim", app: "app", state: "running" as const, version: "c8", started_at: 20 },
		{ workflow_slug: "app:sim", app: "app", state: "failed" as const, version: "c16", reason: "x", started_at: 5 },
		{ workflow_slug: "app:sim", app: "app", state: "succeeded" as const, version: "c16", started_at: 6 },
	];
	const f = runFacts(runs, "app");
	eq([...f.versions], ["sim\u0000c8"]);
	eq([...f.failed.keys()], ["sim\u0000c4"]);
	eq(failedWords("Stage 2 (hardware) failed: nope"), "failed at Hardware — Nope");
	eq(failedWords("Stage 2 (hardware) failed"), "failed at Hardware");
	eq(failedWords(""), "failed");
	eq(versionListStatus("passed hardware", "running", "sim", "c4", f), { text: "failed at Hardware — Nope", tone: "failing", match: ["failing"] });
	eq(versionListStatus("done", "idle", "sim", "c8", f).match, ["running"]);
	eq(versionListStatus("leading", "ok", "sim", "c16", f).match, ["winning"]);
});
check("filters: Running is empty when nothing runs; Winning finds leading", () => {
	const none = runFacts([], "app");
	eq(workflowMatches("ok", false, true), ["all"]);
	eq(experimentMatches(exp, "running", ["c4", "c8"], none).includes("running"), false);
	eq(experimentMatches(exp, "running", ["c4"], none).includes("winning"), true); // it has a leader
	eq(workflowMatches("failing", false, true), ["failing"]);
	eq(workflowMatches("idle", true, true), ["running"]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ rankings: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;

check("which limit: a failed version's reason and an over-limit version's reason ride on the List row", () => {
	const none = runFacts([], "app");
	eq(versionListStatus("over limit", "failing", "sim", "c4", none).text, "over the limit");
	eq(versionListStatus("over limit", "failing", "sim", "c4", none, "latency averaged 689 ms over 4 runs; the limit is at most 700 ms").text,
		"over the limit — latency averaged 689 ms over 4 runs; the limit is at most 700 ms");
	// A reason that is not a "Stage N" line still reaches the row, in plain words (no raw dict or code).
	const t = failedWords("every arm failed: {'outcome': 'the service refused the design'}");
	eq(/the service refused the design/i.test(t) && !t.includes("{"), true);
});
