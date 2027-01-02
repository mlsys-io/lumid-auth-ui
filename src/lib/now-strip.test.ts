// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts. Shapes: CLAUDE-CODE.md sections 12.3 and 12.10.
import type { MeExperiment, MeWorkflowRow } from "@/api/me";
import { appWords, NORMAL_WORDS } from "./app-labels";
import { checksFailing, countsFailing, dayCost } from "./last-result";
import { nowGroups } from "./now-strip";
import { failingWorkflows } from "./research-dashboard";
import { experimentStatus, isArchived, rowStatus, withWorkStatus } from "./research-map";
import { parseCloud, parseTerminals, parseWorkMap, terminalsByExperiment } from "./terminals";
import { rowSinceInstall } from "./this-install";
import { workflowTone } from "./tones";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const L = appWords({ workflow: { one: "Area", many: "Areas" }, experiment: { one: "Session", many: "Sessions" } });
const now = Date.now() / 1000;
const row = (over: Partial<MeWorkflowRow> = {}): MeWorkflowRow => ({
	slug: "w:infra", kind: "scheduled", name: "infra", trigger: "0 * * * *", enabled: true, tenant: true, last_run_ts: now - 1210, last_run_ok: true,
	metric: "failing", last_result: { failing: 3, checks: 24, skipped: 1, summary: "x" }, ...over,
});

check("a run that worked and found failing checks is failing, everywhere", () => {
	eq(rowStatus(row()), { text: "3 of 24 checks fail, 20m ago", tone: "failing" });
	eq(workflowTone(row()), "failing");
	eq(failingWorkflows(new Map([["infra", row()]]), (id) => id), [{ id: "infra", label: "infra", select: "wf:infra", cause: "3 of 24 checks fail" }]);
	eq(rowStatus(row({ last_result: { failing: 0, checks: 24 } })).tone, "ok");
	eq(rowStatus(row({ last_result: undefined })).tone, "ok", "before the server sends it");
	eq(rowStatus(row({ running: true })).tone, "running");
	eq(rowStatus(row({ last_run_ok: false })).text.startsWith("Last run failed"), true, "the run itself broke");
});
check("only a workflow that counts failures, by its spec or its main metric", () => {
	eq(checksFailing(row({ metric: "score" })), null);
	eq(checksFailing(row({ metric: "score", counts_failing: true }))?.failing, 3);
	eq(checksFailing(row({ counts_failing: false })), null);
	const wf = (name: string, better: string) => ({ feedback: [{ metrics: [{ name, better }] }] });
	eq([countsFailing(wf("failing", "lower")), countsFailing(wf("failing", "higher")), countsFailing(wf("score", "lower"))], [true, false, false]);
});
check("words for one, and values that are not whole numbers", () => {
	const say = (r: unknown) => checksFailing(row({ last_result: r as MeWorkflowRow["last_result"] }))?.text ?? null;
	eq([say({ failing: 1, checks: 1 }), say({ failing: 1, checks: 24 }), say({ failing: 2 }), say({ failing: 1 }), say({ failing: 5, checks: 2 })],
		["1 of 1 check fails", "1 of 24 checks fails", "2 checks fail", "1 check fails", "5 checks fail"]);
	for (const r of [null, "x", {}, { failing: "3" }, { failing: -1 }, { failing: 1.5 }, { failing: NaN }]) eq(say(r), null, JSON.stringify(r));
});
check("an earlier install's result is not this one's", () => {
	eq(rowSinceInstall(row(), Date.now() - 60_000).last_result, undefined);
});
check("the cost of a day, where a workflow compares it with a limit", () => {
	const ops = { inputs: { cost_limit_usd: "20" } };
	eq(dayCost(ops, row({ last_result: { cost_usd: 3.2 } })), { text: "$3.20 of $20 in the last 24 h", over: false });
	eq(dayCost(ops, row({ last_result: { cost_usd: 25 } }))?.over, true);
	eq([dayCost(ops, row()), dayCost({ inputs: {} }, row({ last_result: { cost_usd: 1 } })), dayCost({ inputs: { cost_limit_usd: "a lot" } }, row({ last_result: { cost_usd: 1 } }))], [null, null, null]);
});

const term = (id: string, state: string) => ({ terminal_id: `t-${id}`, name: `term ${id}`, ref: `experiment:w/${id}`, state });
const pr = (number: number, over: object = {}) => ({ repo: "acme/tools", number, state: "open", checks: "passing", url: "", ...over });
const delivery = (state: string, trial = false) => ({ state, trial, steps: [] });
const strip = (terminals: unknown[], work: Record<string, unknown>, failing = [] as ReturnType<typeof failingWorkflows>, words = L, cloud: unknown = null) => nowGroups({
	app: "w", sessions: ["a", "b", "c", "d", "e"].map((id) => ({ id, label: id.toUpperCase() })),
	terminals: terminalsByExperiment(parseTerminals({ terminals }), "w"), work: parseWorkMap({ work }), cloud: parseCloud({ session: cloud }), failing,
}, words);

check("the strip: groups in order, each session once, in the group that matters most", () => {
	const got = strip([term("b", "waiting"), term("c", "busy"), term("d", "idle"), term("a", "waiting")], {
		a: { prs: [pr(1, { delivery: delivery("waiting") })] }, c: { prs: [pr(3, { delivery: delivery("running") })] },
		e: { prs: [pr(4, { checks: "failing" }), pr(5, { checks: "failing" }), pr(6, { checks: "failing", state: "merged" })] },
	}, failingWorkflows(new Map([["infra", row()]]), () => "Infra"));
	eq(got.map((g) => [g.title, g.items.map((i) => [i.select, i.text])]), [
		["Ready for review", [["exp:a", "PR 1: waiting for your approval"]]],
		["Needs input", [["exp:b", "asks you something in term b"], ["exp:e", "PR 4, 5: checks failing"]]],
		["Working", [["exp:c", "PR 3: being delivered; works in term c"]]],
		["Failing areas", [["wf:infra", "3 of 24 checks fail"]]],
	]);
});
check("the strip: nothing to say, trial runs, closed pull requests, normal words", () => {
	eq(strip([term("a", "idle")], { a: { prs: [pr(1), pr(2, { delivery: delivery("waiting", true) }), pr(3, { state: "closed", checks: "failing" })] } }), []);
	eq(strip([], {}, [{ id: "x", label: "X", select: "wf:x" }], NORMAL_WORDS).map((g) => [g.title, g.items[0].text]), [["Failing workflows", "the last run failed"]]);
	eq(strip([], {}, [], L, { id: "c", ref: "experiment:w/b", state: "waiting" })[0].items[0].select, "exp:b");
});
check("an archived session says so", () => {
	const e = { id: "a", status: "archived", n_results: 0 } as unknown as MeExperiment;
	eq(isArchived(e), true);
	eq(isArchived({ status: "concluded" }), false);
	eq(experimentStatus(withWorkStatus([e], L, () => ({ tone: "idle", text: "Archived" }))[0], L), { tone: "idle", text: "Archived" });
	eq(experimentStatus(e).text, "Done — no clear winner", "an app without its own words reads as before");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ now strip: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
