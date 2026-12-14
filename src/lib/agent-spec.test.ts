// agent-spec.test.ts — the app's agent (C1): read, edit with comments kept, versions as overrides.
import { agentSaveFiles, workflowAgentTag, agentMeasurement, fixerFor, modelChoices, resolvedAgent, readAgents, workflowAgents, agentTag, agentLine, modelWords, draftOf, agentChanges, draftProblems, saveAgent, versionOverrides, addAgentVersion, agentVersions, nextVersionId, versionTitleOf, cardIdFrom, agentExperimentId } from "./agent-spec";
import { readAppSpec } from "./app-spec";
import { workflowDag, dagPick, dagAgentId, dagMeasureId } from "./workflow-dag";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(v: unknown, what: string) { if (!v) throw new Error(what); }

const SPEC = `title: My Analyst Lab
# the agent people improve
agents:
  analyst:
    title: My analyst   # shown on the graph
    model: claude-sonnet-4-6
    prompt: agents/analyst/prompt.md
    cards: [agents/analyst/cards/structure.md, agents/analyst/cards/numbers.md]
    version: 3
workflows:
  - id: evaluate
    run: manual
    feedback:
      - step: evaluate
        module: owner/mbb-consultant.evaluate
        inputs: {agent: "{{ agents.analyst }}", scope: {split: first, n: 2}}
        metrics: [{name: coverage, better: higher}]
`;

check("reads the agent, its cards by name and its number", () => {
	const [a] = readAgents(SPEC);
	eq(a.id, "analyst"); eq(a.title, "My analyst"); eq(a.version, 3);
	eq(a.cards.map((c) => c.name), ["structure", "numbers"]);
	eq(readAgents("agents: {}\n"), []);
	eq(readAgents(": : bad"), [], "a spec that doesn't parse has no agents");
});

check("a workflow reads the agents its measurement names", () => {
	const wf = readAppSpec(SPEC).workflows[0];
	eq(workflowAgents(wf), ["analyst"]);
	eq(workflowAgents({ inputs: { x: "{{ agents.a }} and {{agents.b}}" }, steps: {}, feedback: [] }), ["a", "b"]);
});

check("its words: tag, line, model", () => {
	const [a] = readAgents(SPEC);
	eq(workflowAgentTag(readAppSpec(SPEC).workflows[0], readAgents(SPEC)), "Agent v3");
	eq(workflowAgentTag({ inputs: {}, steps: {}, feedback: [] }, readAgents(SPEC)), null);
	eq(agentTag(a), "Agent v3");
	eq(agentLine(a), "v3 · Claude Sonnet 4.6 · 2 cards");
	eq(modelWords("claude-haiku-4-5"), "Claude Haiku 4.5");
	eq(modelWords("qwen3"), "qwen3", "an unknown id is shown as it is");
});

const texts = { prompt: "You are an analyst.", cards: { structure: "Use a tree.", numbers: "Show the maths." } };

check("what changed, in words", () => {
	const [a] = readAgents(SPEC);
	const base = draftOf(a, texts);
	eq(agentChanges(base, base), []);
	const d = { ...base, model: "claude-haiku-4-5", cards: [{ name: "structure", text: "Use a tree.", from: "structure" }, { name: "profit", text: "Profit = revenue − cost." }] };
	eq(agentChanges(base, d), ["the model → Claude Haiku 4.5", "a new card profit", "card numbers removed"]);
});

check("a draft that can't be saved says why", () => {
	const [a] = readAgents(SPEC);
	const base = draftOf(a, texts);
	eq(draftProblems(base), []);
	eq(draftProblems({ ...base, prompt: " ", cards: [{ name: "x", text: "" }, { name: "x", text: "a" }] }), ["The prompt is empty.", "Two cards are called x.", "A card is empty — write it, or remove it."]);
});

check("saving the agent keeps the spec's comments and writes only changed files", () => {
	const [a] = readAgents(SPEC);
	const base = draftOf(a, texts);
	const d = { ...base, prompt: "You are a sharp analyst.", cards: [...base.cards, { name: "profit", text: "Profit = revenue − cost." }] };
	const r = saveAgent(SPEC, "analyst", base, d);
	ok(r.yaml.includes("# the agent people improve") && r.yaml.includes("# shown on the graph"), "comments kept");
	eq(r.files.map((f) => f.path), ["agents/analyst/prompt.md", "agents/analyst/cards/profit.md"]);
	eq(readAgents(r.yaml)[0].cards.map((c) => c.name), ["structure", "numbers", "profit"]);
	eq(readAgents(r.yaml)[0].version, 3, "the number moves only on Keep");
	eq(saveAgent(SPEC, "analyst", base, base).files, [], "nothing changed, nothing written");
	eq(agentSaveFiles(a, base, d), r.files, "the files are known before the spec is re-read");
});

check("a version carries only what differs; a removed card is null", () => {
	const [a] = readAgents(SPEC);
	const base = draftOf(a, texts);
	const d = { ...base, cards: [{ name: "structure", text: "Use a tree.", from: "structure" }, { name: "numbers", text: "Show every step of the maths.", from: "numbers" }] };
	const v = versionOverrides("analyst", "v4", base, d);
	eq(v.agent, { cards: { numbers: "agents/analyst/versions/v4/cards/numbers.md" } });
	eq(v.files.length, 1);
	const gone = versionOverrides("analyst", "v5", base, { ...base, model: "claude-haiku-4-5", cards: [base.cards[0]] });
	eq(gone.agent, { model: "claude-haiku-4-5", cards: { numbers: null } });
});

check("the first version makes the agent's experiment, with the agent itself first", () => {
	const y = addAgentVersion(SPEC, { agentId: "analyst", agentTitle: "My analyst", workflow: "evaluate", metric: { name: "coverage", better: "higher" }, version: { id: "v4", title: "Fix the maths", inputs: { agent: { cards: { numbers: "agents/analyst/versions/v4/cards/numbers.md" } } } } });
	const vs = agentVersions(y, "analyst");
	eq(vs.map((v) => v.id), ["agent", "v4"]);
	eq(vs[1].changes, ["card numbers"]);
	ok(y.includes(`id: ${agentExperimentId("analyst")}`), "experiment id");
	const y2 = addAgentVersion(y, { agentId: "analyst", agentTitle: "My analyst", workflow: "evaluate", version: { id: "v5", inputs: { agent: { model: "claude-haiku-4-5" } } } });
	eq(agentVersions(y2, "analyst").map((v) => v.id), ["agent", "v4", "v5"], "the second joins the same experiment");
	let threw = false; try { addAgentVersion(y2, { agentId: "analyst", agentTitle: "x", workflow: "evaluate", version: { id: "v5", inputs: {} } }); } catch { threw = true; }
	ok(threw, "a taken version id is refused");
});

check("ids: next version, card names", () => {
	eq(nextVersionId(["agent", "v2", "v3"]), "v4");
	eq(nextVersionId([]), "v2");
	eq(versionTitleOf("v3"), "Version 3"); eq(versionTitleOf("fix_x"), "fix_x");
	eq(cardIdFrom("Profit equation", ["profit_equation"]), "profit_equation_2");
	eq(cardIdFrom("3 checks", []), "card_3_checks");
});

check("the DAG draws the agent as a pill feeding the measurement, and a click names it", () => {
	const g = workflowDag({ data: [], inputs: [], measures: [{ step: "evaluate", title: "Evaluate" }], agents: [{ id: "analyst", title: "My analyst", line: "v3 · Claude Sonnet 4.6 · 2 cards", cards: ["structure", "numbers"] }] });
	const n = g.nodes.find((x) => x.id === dagAgentId("analyst"))!;
	eq(n.kind, { family: "lumid", role: "agent" }); eq(n.inputs, []);
	ok(g.edges.some((e) => e.source === dagAgentId("analyst") && e.target === dagMeasureId("evaluate")), "agent → measurement");
	eq(dagPick(dagAgentId("analyst")), { k: "agent", id: "analyst" });
	eq(workflowDag({ data: [], inputs: [], measures: [], bare: true, agents: [{ id: "a", title: "A", line: "" }] }).nodes.length, 0, "a bare graph draws no agent");
});

check("model choices keep the current one; the resolved agent carries its words", () => {
	eq(modelChoices("claude-sonnet-4-6", ["claude-sonnet-4-6", "claude-haiku-4-5"]).map((c) => c.label), ["Claude Sonnet 4.6", "Claude Haiku 4.5"]);
	eq(modelChoices("claude-opus-4-1").map((c) => c.value), ["claude-opus-4-1"]);
	const [a] = readAgents(SPEC);
	eq(resolvedAgent(a, texts).cards, [{ name: "structure", text: "Use a tree." }, { name: "numbers", text: "Show the maths." }]);
});

check("the measurement that grades the agent, and the fixer its app offers", () => {
	const fb = readAppSpec(SPEC).workflows[0].feedback;
	eq(agentMeasurement(fb, "analyst")?.step, "evaluate");
	eq(fixerFor("owner/mbb-consultant.evaluate", ["owner/mbb-consultant.evaluate", "owner/mbb-consultant.propose_fix"]), "owner/mbb-consultant.propose_fix");
	eq(fixerFor("owner/x.evaluate", ["owner/y.propose_fix"]), null);
	eq(fixerFor(undefined, []), null);
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ agent-spec: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
