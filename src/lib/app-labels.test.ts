// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import type { MeExperiment } from "@/api/me";
import { appWords, article, experimentOn, NORMAL_WORDS, parseLabels, rememberLabels, knownWords } from "./app-labels";
import { readAppSpec } from "./app-spec";
import { batchProgress, buildResearchTree, experimentStatus, mapSummary, shortStatus, versionLabel, withVersionWords, withWorkStatus, type Proposal } from "./research-map";
import { ideasWords } from "./research-dashboard";
import { pressWords } from "./spend";
import { parseTerminals, parseWork, workStatus } from "./terminals";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const five = {
	workflow: { one: "Area", many: "Areas" }, experiment: { one: "Session", many: "Sessions" }, version: { one: "Attempt", many: "Attempts" },
	run: { one: "Check", many: "Checks" }, suggested: { one: "Finding", many: "Findings" },
};
const L = appWords(parseLabels(five));

check("the contract's example reads in every form", () => {
	eq([L.one("experiment"), L.many("experiment"), L.One("experiment"), L.Many("experiment")], ["session", "sessions", "Session", "Sessions"]);
	eq([L.a("workflow"), L.A("version"), L.a("experiment")], ["an area", "An attempt", "a session"]);
	eq([L.n(1, "run"), L.n(0, "run"), L.n(3, "run")], ["1 check", "0 checks", "3 checks"]);
	eq(experimentOn(L, "Sweep"), "New session on Sweep");
	eq([L.manys("experiment"), appWords({ experiment: { one: "Person", many: "People" } }).manys("experiment")], ["sessions'", "people's"]);
});
check("no labels: the normal words, and the one shared object", () => {
	eq([NORMAL_WORDS.a("experiment"), NORMAL_WORDS.n(2, "version"), NORMAL_WORDS.One("run"), NORMAL_WORDS.one("suggested")], ["an experiment", "2 versions", "Run", "idea"]);
	eq(NORMAL_WORDS.custom, false);
	eq(experimentOn(NORMAL_WORDS, "a workflow"), "Experiment on a workflow");
	rememberLabels("plain-app", undefined);
	eq(knownWords("plain-app") === NORMAL_WORDS, true);
	eq(readAppSpec("name: x\nloops: []\n").labels, undefined);
});
check("a missing or invalid label means the normal word", () => {
	const bad = parseLabels({
		workflow: { one: "Area" }, experiment: "Session", version: { one: "", many: "x" }, run: { one: "a".repeat(25), many: "b" }, suggested: { one: 5, many: ["x"] }, other: { one: "a", many: "b" },
	});
	eq(bad, {});
	for (const raw of [null, undefined, "x", 3, [], [five]]) eq(parseLabels(raw), {});
	eq(parseLabels({ run: { one: "a".repeat(24), many: " Checks " } }).run?.many, "Checks", "24 characters is fine; spaces round it go");
	eq(parseLabels({ run: { one: "Che\ncks", many: "x" }, version: { one: "a\u202Eb", many: "x" } }), {}, "line breaks and direction marks");
	eq(parseLabels({ run: { one: "<b>x</b>", many: "<b>x</b>" } }).run?.one, "<b>x</b>", "kept as text: React writes it as text");
	eq(appWords(parseLabels({ run: five.run })).one("version"), "version", "one label leaves the rest normal");
});
check("a or an, by sound", () => {
	const an = ["area", "hour", "SLA", "MCP call", "8-way test", "issue", "umbrella", "FAQ"], a = ["session", "unit", "user test", "URL", "one-off", "PR", "European run", "UI pass"];
	for (const w of an) eq(article(w), "an", w);
	for (const w of a) eq(article(w), "a", w);
});
check("an acronym or a brand spelling keeps its capitals mid-sentence", () => {
	const M = appWords(parseLabels({ version: { one: "PR", many: "PRs" }, run: { one: "QA check", many: "QA checks" }, workflow: { one: "iOS area", many: "iOS areas" } }));
	eq([M.n(2, "version"), M.a("run"), M.one("workflow")], ["2 PRs", "a QA check", "iOS area"]);
});
check("labels are read from ui.labels in the app's config", () => {
	eq(readAppSpec("name: x\nui:\n  labels:\n    run: {one: Check, many: Checks}\n    version: {one: 1}\nloops: []\n").labels, { run: { one: "Check", many: "Checks" } });
});

const exp = { id: "e1", kind: "arms", status: "active", hypothesis: "h", baseline: "current", n_results: 0, arms: [{ id: "current" }, { id: "b" }], variants: {}, loops: ["w"] } as unknown as MeExperiment;
const idea = { id: "try_it", hypothesis: "h" } as unknown as Proposal;
check("the map's sentences: the same with no labels, the app's words with them", () => {
	eq(mapSummary([exp], [idea], [{ id: "w" }] as never), "1 workflow · 1 experiment");
	eq(mapSummary([exp], [idea], [{ id: "w" }] as never, false, L), "1 area · 1 session · 1 finding");
	eq(mapSummary([], [], [{ id: "w" }] as never, true, L), "1 area · sessions didn't load");
	eq([ideasWords(1, NORMAL_WORDS), ideasWords(2, NORMAL_WORDS), ideasWords(2, L)], ["1 idea to try", "2 ideas to try", "2 findings"]);
	const words = JSON.stringify([experimentStatus(exp, L), batchProgress([], ["a", "b"], ["x", "y"], undefined, undefined, L), pressWords({ runs: 2, estimate: null, words: L } as never)]);
	eq(/\b(workflow|experiment|version|run)s?\b/i.exec(words.replace(/"(runs|total)":/g, "").replace(/\bRun (2|the)\b/g, "")), null, words);
});
check("the baseline's own name follows the label, and nothing sent with a run does", () => {
	eq(versionLabel(exp, "current"), "Current version");
	const [e] = withVersionWords([exp], L);
	eq(versionLabel(e, "current"), "Current attempt");
	eq(e.arms, exp.arms, "a run sends an arm's fields");
	eq(withVersionWords([exp], NORMAL_WORDS)[0] === exp, true);
});
check("the tree draws the suggestions it is given", () => {
	const tree = (p: Proposal[]) => buildResearchTree("a", [exp], p, [{ id: "w" }] as never, [], { otherNode: false }).nodes.filter((n) => n.kind === "suggested").length;
	eq([tree([]), tree([idea])], [0, 1]);
});

check("tracked work with no results stands where its terminal and pull requests stand", () => {
	const work = (...prs: Array<[string, string]>) => parseWork({ prs: prs.map(([state, checks], i) => ({ repo: "a/b", number: i + 1, state, checks })) })!;
	const on = (state: string) => parseTerminals({ terminals: [{ terminal_id: "t", state }] });
	const say = (t?: ReturnType<typeof on>, w?: ReturnType<typeof work>) => workStatus(t, w).text;
	eq([say(), say([], work()), say(on("idle")), say(on("waiting"), work(["open", "failing"]))], ["Not started yet", "Not started yet", "Open in a terminal", "Open in a terminal, needs you"]);
	eq([say(on("busy"), work(["open", "failing"])), say([], work(["open", "passing"])), say([], work(["open", "none"], ["open", "running"])), say([], work(["merged", "failing"])), say([], work(["closed", "none"]))],
		["Checks failing", "PR open", "2 PRs open", "PR merged", "PR closed"]);
	const blank = { ...exp, n_results: 0, variants: {}, arms: [] } as MeExperiment;
	const zeroes = [{ unfed: true }, { unrecorded: true, n_zero_reason: "no row" }, { starved: true, starved_reason: "failed 3 runs" }].map((z) => ({ ...blank, ...z }) as MeExperiment);
	const only = appWords(parseLabels({ experiment: five.experiment }));
	for (const e of withWorkStatus(zeroes, only, () => workStatus([], work(["open", "passing"])))) {
		eq([experimentStatus(e, only).text, shortStatus(e, only).text, !!e.unfed || !!e.starved || !!e.unrecorded, e.n_zero_reason ?? null], ["PR open", "PR open", false, null]);
	}
	const none = appWords(parseLabels({ workflow: five.workflow }));
	eq(withWorkStatus(zeroes, none, () => workStatus([], undefined)) === zeroes, true, "an app that doesn't name its experiments");
	eq(experimentStatus(zeroes[0]).text, "Can't start — no workflow runs it");
	const real = { ...blank, n_results: 4 } as MeExperiment;
	eq(withWorkStatus([real], only, () => workStatus([], undefined))[0] === real, true, "results of its own keep their words");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ app-labels: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
