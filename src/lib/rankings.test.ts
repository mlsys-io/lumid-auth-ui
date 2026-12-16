// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
// R15 bug 7 (one best version on every surface), bug 8 (failed versions), bug 13 (filters).
import type { MeExperiment, MeExperimentRow } from "@/api/me";
import { evidenceOf, type EvidenceStepSpec } from "./evidence";
import { rankingOf, withRanking } from "./rankings";
import { bestOf, tiedOf, experimentStatus, versionsOf } from "./research-map";
import { bestResult } from "./research-dashboard";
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
	eq(failedWords("Stage 2 (hardware) failed: nope"), "failed at Hardware");
	eq(versionListStatus("passed hardware", "running", "sim", "c4", f), { text: "failed at Hardware", tone: "failing", match: ["failing"] });
	eq(versionListStatus("trying", "running", "sim", "c8", f).match, ["running"]);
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
