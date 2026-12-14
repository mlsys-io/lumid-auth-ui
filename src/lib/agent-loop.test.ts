// agent-loop.test.ts — one pass of improving an agent: cost and waiting, a proposed fix, compare, grow; and the
// one-form New app from a template.
import { asCompareReply, tokensWords, usdWords, costLine, estimateLine, waitWords, llmLineWords, asProposedFix, fixHeading, lineDiff, fixVersionId, fixVersionTitle, compareWords, compareVerdict, verdictWords, compareCostWords, compareRefusalWords, keptWords, compareRunWords } from "./agent-loop";
import { scopeEstimate, splitWords, scopeOf, scopeChoices, scopeWords, widerScope, withScope, typeChoices, metricGroups, groupsOn, withGroup } from "./agent-grow";
import { asTemplates, templateFieldsShown, templateDefaults, templateProblems, templateBody, templateAppName, templateEffort } from "./app-template";
import type { MeasureService } from "./measure-service";
import type { MyServiceItem } from "./service-line";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("cost in words", () => {
	eq(tokensWords(41_200), "41k tokens"); eq(tokensWords(1500), "1.5k tokens"); eq(tokensWords(820), "820 tokens"); eq(tokensWords(2_300_000), "2.3M tokens");
	eq(usdWords(0.31), "$0.31"); eq(usdWords(0), "free"); eq(usdWords(0.004), "under $0.01");
	eq(costLine({ cost_usd: 0.31, tokens: 41_000 }), "$0.31 · 41k tokens");
	eq(costLine({ cost_usd: 0.1, tokens_in: 900, tokens_out: 300, reused: 4 }), "$0.10 · 1.2k tokens · 4 reused free");
	eq(estimateLine({ cost_usd: 0.3, from_runs: 3 }, "First 2 cases"), "About $0.30 for first 2 cases, from 3 earlier runs");
	eq(estimateLine(null), "");
});

const item = (pos: number | undefined, admitted: boolean, eta?: number): MyServiceItem => ({ key: String(pos), service: "pooled-llm", title: "LLM", status: admitted ? "running" : "waiting", arrived_at: "", line: { service: "pooled-llm", title: "LLM", position: pos, ahead: 0, capacity: 4, busy: 4, waiting: 2, admitted, eta_s: eta } });

check("waiting for the LLM, in words", () => {
	eq(waitWords(38), "about 40 s"); eq(waitWords(240), "about 4 min");
	eq(llmLineWords([item(2, false, 40)]), "#2 in line for the LLM · about 40 s");
	eq(llmLineWords([item(3, false), item(2, false, 40), item(undefined, true)]), "#2 in line for the LLM · about 40 s · 2 calls waiting · 1 running");
	eq(llmLineWords([item(undefined, true)]), "1 call to the LLM running now");
	eq(llmLineWords([{ ...item(1, false), service: "backtest", title: "Backtest", line: { ...item(1, false).line, title: "Backtest" } }]), null, "another service's line");
});

check("a proposed fix: read, headed, diffed", () => {
	const f = asProposedFix({ card: "numbers", new_card: false, text: "Show the maths.\nState the profit equation.", previous: "Show the maths.", why: "2 questions missed it", warnings: [], draft: true })!;
	eq(fixHeading(f), "A change to the card numbers");
	eq(fixHeading({ card: "next_step", new_card: true }), "A new card: next_step");
	eq(lineDiff(f.previous, f.text), [{ kind: "same", text: "Show the maths." }, { kind: "add", text: "State the profit equation." }]);
	eq(asProposedFix({ card: "", text: "x" }), null);
	eq(asProposedFix({ value: { card: "c", text: "t" } })!.card, "c", "inside a measure reply's value");
	const long = Array.from({ length: 10 }, (_, i) => `l${i}`).join("\n");
	const d = lineDiff(long, long.replace("l9", "L9"));
	eq(d[0], { kind: "fold", n: 7 }, "long unchanged runs fold");
	eq(fixVersionId("missed the profit equation", ["fix_profit_equation"]), "fix_profit_equation_2");
	eq(fixVersionTitle({ card: "structure", new_card: false }), "Fixed structure card");
	eq(fixVersionTitle({ card: "numbers", new_card: true }), "New card: numbers");
});

const R = { n: 17, delta_points: 6.2, low: 1.0, high: 11.4, better: 14, worse: 3, a: { cost_usd: 0, reused: 17, questions: 17 }, b: { cost_usd: 0.31, tokens: 41000 } };

check("compare in words", () => {
	eq(compareWords(R), "+6.2 points, likely between +1.0 and +11.4 · 14 better, 3 worse");
	eq(compareWords({ n: 6, delta: -0.05, ci: [-0.1, 0.02] }), "−5.0 points, likely between −10.0 and +2.0", "a 0–1 delta reads as points");
	eq(compareVerdict(R), "better");
	eq(compareVerdict({ n: 6, delta: -0.05, ci: [-0.1, 0.02] }), "tied");
	eq(verdictWords({ n: 6, delta_points: -3, low: -5, high: -1 }, "v3"), "v3 is worse than the agent.");
	eq(compareCostWords(R, "v3"), "The agent: free, its answers reused · v3: $0.31 · 41k tokens");
	eq(keptWords("My analyst", "v3", 4), "Kept v3 — My analyst is now v4.");
	eq(compareRunWords("v3", "First 2 cases"), "Runs the agent and v3 on first 2 cases, with the same judge. Answers the agent already gave are reused for free — you pay only for v3's.");
});

check("identity's compare reply reads the same (scores 0–1 → points; a withheld range says why)", () => {
	const r = asCompareReply({ paired_delta: 0.062, ci_low: 0.01, ci_high: 0.114, wins: 14, losses: 3, ties: 2, n_pairs: 19, cases: 8, cost_a: 0, cost_b: 0.31, only_a: 0, only_b: 1 });
	eq(compareWords(r), "+6.2 points, likely between +1.0 and +11.4 · 14 better, 3 worse");
	eq(compareVerdict(r), "better");
	eq(compareCostWords(r, "v3"), "The agent: free · v3: $0.31");
	eq(compareCostWords(asCompareReply({ paired_delta: 0.06, wins: 5, losses: 1, ties: 0, n_pairs: 6, cases: 2, cost_a: { cost_usd: 0, tokens: 0, reused: 6 }, cost_b: { cost_usd: 0.24, tokens: 39000 } }), "v3"), "The agent: free, its answers reused · v3: $0.24 · 39k tokens");
	const w = asCompareReply({ paired_delta: 0.05, ci_low: null, ci_high: null, wins: 3, losses: 1, ties: 2, n_pairs: 6, cases: 2, ci_withheld: true, ci_reason: "Under 5 cases the range is not worked out." });
	eq(compareWords(w), "+5.0 points · 3 better, 1 worse · no range yet: Under 5 cases the range is not worked out");
	eq(verdictWords(w, "v3"), "Too few cases to tell v3 and the agent apart — widen the scope, then compare again.");
});

check("a compare refusal says what to do", () => {
	const e409 = Object.assign(new Error("These runs used different judges (3f9a… vs 7b21…); run both again"), { status: 409 });
	eq(compareRefusalWords(e409), "These runs used different judges (3f9a… vs 7b21…); run both again");
	eq(compareRefusalWords(Object.assign(new Error("Conflict"), { status: 409 })), "These two runs were judged differently, so their scores can't be compared. Run both again.");
});

const SVC: MeasureService = {
	name: "o/x.evaluate", ref: "o/x.evaluate", title: "Evaluate", about: "", by: "X", reuse: "", stepsBefore: [], inputs: [],
	metrics: [{ name: "coverage", better: "higher" }, { name: "coverage_framework", better: "higher" }, { name: "coverage_quantitative", better: "higher" }, { name: "cost_per_answer", better: "lower" }, { name: "tokens_per_answer", better: "lower" }],
	knobs: [{ name: "split", title: "Split", in: "scope", values: ["first", "screen", "dev", "all", "holdout"], about: "first — 2 cases; screen — 8 cases; dev — 20 cases; all — every case; holdout — 12 cases, scores only" }, { name: "types", title: "Types", in: "scope", values: ["framework", "quantitative"] }],
};

check("scope: from the service's knobs, widened one rung at a time", () => {
	const fb = { step: "evaluate", module: "o/x.evaluate", inputs: { scope: { split: "first", n: 2 } }, metrics: [{ name: "coverage", better: "higher" as const }] };
	eq(scopeOf(fb), { split: "first", n: 2 });
	eq(scopeOf(undefined), { split: "first", n: 2 });
	eq(scopeChoices(SVC).map((c) => c.words), ["First 2 cases — 2 cases", "Screen — 8 cases", "Dev — 20 cases", "All cases — every case", "Holdout — 12 cases, scores only"]);
	eq(scopeChoices(undefined).map((c) => c.words), ["First 2 cases", "Screen", "Dev", "All cases"]);
	// S1's own words (2026-12-14): another value's name inside the words ("the first time") must not cut them.
	const s1 = "first: 2 cases · about 2–3 min · about $0.25 the first time; screen: 8 cases · about 9 min · about $0.80 the first time; dev: 20 cases · about 25 min";
	eq(splitWords(s1, "screen", ["first", "screen", "dev"]), "8 cases · about 9 min · about $0.80 the first time");
	eq(splitWords(s1, "dev", ["first", "screen", "dev"]), "20 cases · about 25 min");
	const svc1 = { ...SVC, estimate: { cost_usd: 0.25, from_runs: 3 }, knobs: [{ name: "split", title: "Split", in: "scope", values: ["first", "screen", "dev"], about: s1 }] };
	eq(scopeEstimate(svc1, { split: "screen" }), "Screen: about 9 min · about $0.80 the first time");
	eq(scopeEstimate(svc1, { split: "dev" }), "", "no price named for dev, and the service's one estimate is for the first rung");
	eq(scopeEstimate({ ...SVC, estimate: { cost_usd: 0.25, from_runs: 3 } }, { split: "first", n: 2 }), "About $0.25 for first 2 cases, from 3 earlier runs");
	eq(widerScope({ split: "first", n: 2 }, SVC), { split: "screen" });
	eq(widerScope({ split: "all" }, SVC), null, "the holdout is never the next rung");
	eq(withScope(fb, { split: "dev", types: ["framework"] }).inputs, { scope: { split: "dev", types: ["framework"] } });
	eq(typeChoices(SVC), ["framework", "quantitative"]);
	eq(scopeWords({ split: "dev", types: ["framework"] }), "Dev · framework only");
});

check("numbers: grouped from the service's metrics", () => {
	const g = metricGroups(SVC, "coverage");
	eq(g.map((x) => x.id), ["per_type", "cost", "tokens"]);
	const fb = { step: "evaluate", metrics: [{ name: "coverage", better: "higher" as const }] };
	eq([...groupsOn(fb, g)], []);
	const on = withGroup(fb, g[1], true);
	eq(on.metrics.map((m) => m.name), ["coverage", "cost_per_answer"]);
	eq([...groupsOn(on, g)], ["cost"]);
	eq(withGroup(on, g[1], false).metrics.map((m) => m.name), ["coverage"]);
});

const TPL = { templates: [{
	id: "analyst", app: "mbb-consultant", owner: "o", title: "Analyst agent on a dataset", about: "…", fields: [
		{ name: "title", label: "Name", default: "My Analyst Lab" },
		{ name: "data", label: "Data", default: "mbb-casebook", choices: [{ value: "mbb-casebook", label: "MBB Casebook Cases" }] },
		{ name: "agents.analyst.title", label: "Agent name", default: "My analyst" },
		{ name: "agents.analyst.model", label: "Model", default: "claude-sonnet-4-6", choices: ["claude-sonnet-4-6", "claude-haiku-4-5"] },
		{ name: "agents.analyst.prompt", label: "Prompt", default: "You are a consultant.\nBe concise." },
	],
}, { id: "", app: "x" }] };

check("a template's one form: ≤4 fields on show, the prompt under More, every default prefilled", () => {
	const [t] = asTemplates(TPL);
	eq(asTemplates(TPL).length, 1, "a malformed template is left out");
	const { main, more } = templateFieldsShown(t);
	eq(main.map((f) => f.name), ["title", "data", "agents.analyst.title", "agents.analyst.model"]);
	eq(more.map((f) => f.name), ["agents.analyst.prompt"]);
	eq(t.fields[3].choices.map((c) => c.label), ["Claude Sonnet 4.6", "Claude Haiku 4.5"]);
	eq(templateEffort(t), { shown: 4, mustType: 0 });
	const v = templateDefaults(t);
	const name = templateAppName(t, v, []);
	eq(name, "my-analyst-lab");
	eq(templateProblems(t, v, name, []), []);
	eq(templateProblems(t, { ...v, "agents.analyst.model": "qwen" }, name, []), ["Model: pick one of the choices."]);
	eq(templateBody(t, v, name), { name: "my-analyst-lab", title: "My Analyst Lab", template: { app: "mbb-consultant", owner: "o", id: "analyst" },
		fields: { title: "My Analyst Lab", data: "mbb-casebook", "agents.analyst.title": "My analyst", "agents.analyst.model": "claude-sonnet-4-6", "agents.analyst.prompt": "You are a consultant.\nBe concise." } });
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ agent-loop: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
