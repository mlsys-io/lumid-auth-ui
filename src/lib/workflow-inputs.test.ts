// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { inputsNode, setMeasureInput } from "./workflow-graph";
import { dagPick, dagRanks, dagMeasureId, dagServiceId, nodeHover, stepCardTitle, workflowDag, DAG_DATA, DAG_INPUTS, DAG_ADD, DAG_MEASURE_NEW } from "./workflow-dag";
import { innerKnobs, inputChoices, inputOrigin, valueWords, type MeasureService } from "./measure-service";
import { dropArg, fixStepRefs, moveStage, placeLastAfter, removeStage, renameArg, wireOf, wireValue, type Stage } from "./service-steps";
import { addNode, afterMeasure, freeFileName, ancestors, askIsEmpty, askParts, asRunSummary, parentsReads, readParentsIfEmpty, changeKind, connect, disconnect, fixStepRefs as fixGraphRefs, graphProblems, isBranched, refsIn, removeNode, renameNode, setNeeds, settingsWords, sinks, toSpecNodes, topo, withNeeds } from "./step-graph";
import { chainStages, measureStepId } from "./app-spec";
import { runStepGraph } from "./run-graph";
import { inputNameProblem, inputsWords, kindOf, measurementInputs, readGraphInputs, runArgs, undeclaredReads, writeGraphInputs } from "./workflow-inputs";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

const UMBRELLA_CHECK = `# Umbrella check — drafted in the chat; edit freely.
ops:
  - id: city_qs
    op: LambdaOp
    inputs: [city]
  - id: geocode
    op: HttpFetchOp
    inputs: [city_qs]
  - id: summary
    op: LambdaOp
    inputs: [city, geocode, route.yes]
outputs:
  - {name: summary, ref: summary}
`;

check("a name steps read but nobody declared is found, with who reads it", () => {
	// route.yes would be a step's branch if a step were called route; none is.
	eq(undeclaredReads(UMBRELLA_CHECK), [{ name: "city", readBy: ["city_qs", "summary"] }, { name: "route.yes", readBy: ["summary"] }]);
	eq(undeclaredReads("ops:\n  - {id: route, op: RouterOp}\n  - {id: x, op: LambdaOp, inputs: [route.yes]}\n"), [], "a branch of a real step");
});

check("making it an input declares it above ops, keeping comments", () => {
	const t = writeGraphInputs(UMBRELLA_CHECK, [{ name: "city", kind: "text", value: "Singapore" }]);
	ok(t.startsWith("# Umbrella check"), "comment kept");
	ok(/^inputs:/m.test(t) && t.search(/^inputs:/m) < t.search(/^ops:/m), "inputs above ops");
	eq(readGraphInputs(t), [{ name: "city", kind: "text", value: "Singapore" }]);
	eq(undeclaredReads(t).map((u) => u.name), ["route.yes"]);
});

check("kinds come from the value", () => {
	eq(kindOf(["Singapore"]), "text");
	eq(kindOf(["3"]), "number");
	eq(kindOf(["a", "b"]), "list");
	eq(kindOf(["fetch:https://api.open-meteo.com/v1/forecast"]), "web");
	const t = writeGraphInputs("ops: []\n", [
		{ name: "cities", kind: "list", value: "Paris\nOslo" },
		{ name: "forecast", kind: "web", value: "https://x.test/f" },
	]);
	eq(readGraphInputs(t), [{ name: "cities", kind: "list", value: "Paris\nOslo" }, { name: "forecast", kind: "web", value: "https://x.test/f" }]);
	ok(t.includes("fetch:https://x.test/f"), "web stored as fetch:");
});

check("no inputs removes the block; a run sends what a person can set", () => {
	const t = writeGraphInputs("inputs:\n  city: [Paris]\nops: []\n", []);
	ok(!t.includes("inputs:"), "removed");
	eq(runArgs([{ name: "city", kind: "text", value: "Oslo" }, { name: "forecast", kind: "web", value: "https://x" }, { name: "cs", kind: "list", value: "a\nb" }]), { city: "Oslo", cs: ["a", "b"] });
	eq(inputsWords({ city: "Singapore", days: "3" }), "city=Singapore · days=3");
	eq(inputsWords({ a: "1", b: "2", c: "3", d: "4" }), "a=1 · b=2 · c=3 · +1 more");
	eq(inputsWords(undefined), "");
});

check("input names are checked", () => {
	eq(inputNameProblem("city"), null);
	ok(!!inputNameProblem("2city"), "leading digit");
	ok(!!inputNameProblem("city", ["city"]), "taken");
	ok(!!inputNameProblem(""), "empty");
});

check("a measurement's inputs are what a run or a setup can vary", () => {
	// My Serving Lab's Simulate: no steps, measured by the simulator.
	const fb = [
		{ module: "o/mlsys-research.simulate", inputs: { base: "baseline", overrides: {}, task: 9.2, workload: "development", seed: "{{ prev.seed }}" } },
		{ module: "o/mlsys-research.sandbox", inputs: { task: "9.1", overrides: { "serving.max_concurrency": 8 } } },
		{ step: "label", inputs: { ignored: 1 } },
	];
	eq(measurementInputs(fb), [
		{ name: "base", kind: "text", value: "baseline" },
		{ name: "overrides", kind: "text", value: "" },
		{ name: "task", kind: "number", value: "9.2" },
		{ name: "workload", kind: "text", value: "development" },
	]);
	eq(measurementInputs([{ module: "o/a.b", inputs: { overrides: { "serving.max_concurrency": 8 } } }])[0].value, '{"serving.max_concurrency":8}');
	eq(measurementInputs([]), []);
});

// The Inputs node (2026-12-08, operator: "would rather show/set the input parameters of the input node").
const SIM: MeasureService = { name: "o/mlsys-research.simulate", ref: "o/mlsys-research.simulate", title: "Simulate a design", about: "", by: "MLSys Research",
	inputs: [{ name: "task", label: "Task", words: "the exercise: 9.1, 9.2 or 9.3", start: 9.2 }, { name: "profile", label: "Profile", words: "the simulated GPU", start: "protocol-v1.21" }],
	metrics: [], knobs: [], reuse: "", stepsBefore: [] };
const HW: MeasureService = { ...SIM, name: "o/mlsys-research.hardware", ref: "o/mlsys-research.hardware", title: "Hardware", inputs: [{ name: "profile", label: "Profile", words: "the simulated GPU (hardware)", start: "protocol-v1.21" }] };
check("Inputs node of a measurement-only workflow: its values, what each is, who reads it", () => {
	const n = inputsNode({ feedback: [{ step: "simulate", module: "o/mlsys-research.simulate", inputs: { task: 9.2, profile: "protocol-v1.21", overrides: {} } }] }, [], [], [SIM]);
	eq(n.map((i) => i.name), ["task", "profile", "overrides"], "names");
	eq(n[0].value, "9.2", "value"); eq(n[0].about, "the exercise: 9.1, 9.2 or 9.3", "about");
	eq(n[0].readBy, ["Simulate a design"], "read by"); eq(n[2].value, "", "an empty object shows as its default");
});
check("Inputs node of service steps: the chain's inputs, read by the steps that wire them", () => {
	const n = inputsNode({ inputs: { profile: "protocol-v1.20" }, feedback: [{ step: "simulate", module: "o/mlsys-research.simulate", inputs: { task: 9.1 } }] },
		[{ use: "hardware", module: "o/mlsys-research.hardware", inputs: { profile: "{{ args.profile }}" } }], [], [SIM, HW]);
	eq(n.map((i) => [i.name, i.value]), [["profile", "protocol-v1.20"], ["task", "9.1"]], "names + values");
	eq(n[0].readBy, ["Hardware"], "profile read by"); eq(n[0].about, "the simulated GPU (hardware)", "about from the step");
});
check("Inputs node: a step graph's own inputs come first, web data is left out", () => {
	const n = inputsNode({ feedback: [] }, [], [{ name: "city", kind: "list", value: "SF\nLA" }, { name: "page", kind: "web", value: "https://x" }], [], "the step graph");
	eq(n.map((i) => [i.name, i.readBy]), [["city", ["the step graph"]]], "own only");
});
check("Setting a measurement input keeps its type; empty leaves it to the service", () => {
	eq(setMeasureInput({ task: 9.2 }, "task", "9.1", 9.2), { task: 9.1 }, "number stays a number");
	eq(setMeasureInput({ task: 9.2 }, "task", "9.", 9.2), { task: "9." }, "mid-typing is text");
	eq(setMeasureInput({ overrides: {} }, "overrides", '{"a": 1}'), { overrides: { a: 1 } }, "an object parses");
	eq(setMeasureInput({ task: 9.2, profile: "x" }, "task", "  "), { profile: "x" }, "empty removes it");
	eq(setMeasureInput({}, "task", "9.3", 9.2), { task: 9.3 }, "an unlisted input takes the service default's type");
});

// The workflow as one DAG (2026-12-08, operator: Data, Inputs, steps and the measurement are nodes).
check("workflow DAG: a blank workflow is Data + Inputs → Add a step → Measure each run", () => {
	const g = workflowDag({ data: [], inputs: [], measures: [], placeholders: true }, "TB");
	eq(g.nodes.map((n) => n.id), [DAG_DATA, DAG_INPUTS, DAG_ADD, DAG_MEASURE_NEW], "nodes");
	eq(g.edges.map((e) => e.id), [`${DAG_DATA}->${DAG_ADD}`, `${DAG_INPUTS}->${DAG_ADD}`, `${DAG_ADD}->${DAG_MEASURE_NEW}`], "edges");
	eq(dagRanks(g), 3, "three rows");
});
check("workflow DAG: service steps in order, the measurement last; the panel has no placeholders", () => {
	const g = workflowDag({ data: ["traces"], inputs: [{ name: "task", value: "9.2", kind: "number", readBy: [] }],
		services: [{ use: "workload", title: "Workload" }, { use: "hardware", title: "Hardware" }], measures: [{ step: "simulate", title: "Simulate a design" }] });
	eq(g.nodes.map((n) => n.label), ["Data", "Inputs", "Workload", "Hardware", "Simulate a design"], "labels");
	ok(g.edges.some((e) => e.source === "lumid:service:hardware" && e.target === "lumid:measure:simulate"), "last step feeds the measurement");
	eq(g.nodes[1].subtitle, "task 9.2", "inputs said on the node"); eq(dagRanks(g), 4, "four rows");
	eq(dagPick("lumid:service:hardware"), { k: "service", use: "hardware" }, "pick a step");
	eq(dagPick("lumid:measure:simulate"), { k: "measure", step: "simulate" }, "pick the measurement");
});
check("workflow DAG: a {module} step the feedback names wears the measurement badge (onboarding's analyze)", () => {
	const g = workflowDag({ data: [], inputs: [], measures: [], services: [
		{ use: "act", title: "act", role: "python" },
		{ use: "analyze", title: "analyze", role: "service", measurement: "grade_case" },
	] }, "TB");
	const act = g.nodes.find((n) => n.id === dagServiceId("act"))!;
	const analyze = g.nodes.find((n) => n.id === dagServiceId("analyze"))!;
	eq(act.badges, undefined, "a working step has no badge");
	eq(analyze.badges?.map((b) => b.kind), ["measurement"], "the measuring step says so");
	ok(/grade_case/.test(analyze.badges![0].title ?? ""), "its tooltip names the service");
});
check("workflow DAG: a drawn step graph keeps its ops and edges; its own input nodes fold into Inputs", () => {
	const drawn = { format: "lumilake", name: "x", direction: "LR", layout: "dagre", meta: {}, diagnostics: [],
		nodes: [{ id: "input:city", kind: { family: "io", role: "input" }, label: "city", params: {}, path: [], inputs: [], outputs: [] },
			{ id: "fetch", kind: { family: "lumilake-op", op: "HttpFetchOp" }, label: "fetch", params: {}, path: [], inputs: [], outputs: [] },
			{ id: "ask", kind: { family: "lumilake-op", op: "LLMChatOp" }, label: "ask", params: {}, path: [], inputs: [], outputs: [] }],
		edges: [{ id: "a", source: "input:city", target: "fetch", rel: "data" }, { id: "b", source: "fetch", target: "ask", rel: "data" }] } as never;
	const g = workflowDag({ data: [], inputs: [], drawn, measures: [], placeholders: true });
	eq(g.nodes.map((n) => n.id), [DAG_DATA, DAG_INPUTS, "fetch", "ask", DAG_MEASURE_NEW], "nodes");
	ok(g.edges.some((e) => e.source === DAG_INPUTS && e.target === "fetch") && g.edges.some((e) => e.source === "ask" && e.target === DAG_MEASURE_NEW), "entries and exits wired");
});


// ── editing a chain in place (2026-12-08) ──
const CHAIN: Stage[] = [
	{ use: "workload", module: "m/w", inputs: { task: "{{ args.task }}", workload: "{{ args.workload }}" } },
	{ use: "hardware", module: "m/h", inputs: { profile: "{{ args.profile }}" } },
	{ use: "compose", module: "m/c", inputs: { input_tokens_p99: "{{ steps.workload.input_tokens_p99 }}", base: "{{ args.base }}" } },
];
const FB = [{ step: "simulate", module: "m/s", metrics: [{ name: "goodput", better: "higher" as const }], inputs: { profile: "{{ args.profile }}", task: 9.2 } }];
check("renaming an input rewrites every reference to it, steps and measurement", () => {
	const r = renameArg(CHAIN, FB, "profile", "gpu");
	eq(r.stages[1].inputs.profile, "{{ args.gpu }}");
	eq(r.feedback[0].inputs?.profile, "{{ args.gpu }}");
	eq(r.stages[0].inputs.task, "{{ args.task }}", "others untouched");
});
check("removing an input drops what read it (their default applies) and says who", () => {
	const r = dropArg(CHAIN, FB, "profile");
	ok(!("profile" in r.stages[1].inputs), "hardware.profile dropped");
	ok(!("profile" in (r.feedback[0].inputs ?? {})), "simulate.profile dropped");
	eq(r.dropped, ["hardware.profile", "simulate.profile"]);
	eq(r.feedback[0].inputs?.task, 9.2, "a literal stays");
});
check("moving a step above the one it reads drops that reference", () => {
	const r = moveStage(CHAIN, "compose", -1);
	eq(r.stages.map((s) => s.use), ["workload", "compose", "hardware"]);
	eq(r.dropped, []);
	const r2 = moveStage(r.stages, "compose", -1);
	eq(r2.stages.map((s) => s.use), ["compose", "workload", "hardware"]);
	eq(r2.dropped, ["compose.input_tokens_p99"]);
	ok(!("input_tokens_p99" in r2.stages[0].inputs), "dropped");
	eq(r2.stages[0].inputs.base, "{{ args.base }}", "args stay");
});
check("removing a middle step: later steps that read it fall back to defaults", () => {
	const r = removeStage(CHAIN, "workload");
	eq(r.stages.map((s) => s.use), ["hardware", "compose"]);
	eq(r.dropped, ["compose.input_tokens_p99"]);
	eq(moveStage(CHAIN, "workload", -1).stages, CHAIN, "first can't go up");
	eq(fixStepRefs(CHAIN).dropped, [], "a valid chain is unchanged");
});
check("a step added at the end can be placed right after another", () => {
	const added: Stage[] = [...CHAIN, { use: "trace", module: "m/t", inputs: { n: "{{ steps.compose.requests_that_fit }}" } }];
	const r = placeLastAfter(added, "workload");
	eq(r.stages.map((s) => s.use), ["workload", "trace", "hardware", "compose"]);
	eq(r.dropped, ["trace.n"], "it can't read compose any more");
	eq(placeLastAfter(added, "compose").stages, added, "after the one before last = unchanged");
});
check("a wire reads back as its source and writes back the same", () => {
	eq(wireOf(undefined), { k: "default" });
	eq(wireOf("{{ args.task }}"), { k: "input", name: "task" });
	eq(wireOf("{{ steps.workload.input_tokens_p99 }}"), { k: "step", step: "workload", metric: "input_tokens_p99" });
	eq(wireOf(16), { k: "fixed", value: "16" });
	eq(wireValue({ k: "input", name: "task" }), "{{ args.task }}");
	eq(wireValue({ k: "fixed", value: "16" }, 8), 16);
	eq(wireValue({ k: "fixed", value: '{"a":1}' }), { a: 1 });
	eq(wireValue({ k: "fixed", value: "baseline" }), "baseline");
	eq(wireValue({ k: "default" }), undefined);
});

// ── The step graph (2026-12-09, lib/step-graph; LumidOS #217 runs it) ──
check("freeFileName: a second new code step never shares the first's draft file", () => {
	eq(freeFileName("kol_propose_code", []), "kol_propose_code");
	eq(freeFileName("kol_propose_code", ["kol_propose_code"]), "kol_propose_code_2");
	eq(freeFileName("kol_propose_code", ["kol_propose_code", "kol_propose_code_2"]), "kol_propose_code_3");
	eq(freeFileName("kol_propose_code", ["kol_propose_markets"]), "kol_propose_code");
});

const G = (): Stage[] => withNeeds([
	{ use: "workload", inputs: { task: "{{ args.task }}" }, module: "o/mlsys-research.workload" },
	{ use: "hardware", inputs: {}, module: "o/mlsys-research.hardware", needs: [] },
	{ use: "compose", inputs: { p99: "{{ steps.workload.input_tokens_p99 }}", mem: "{{ steps.hardware.gpu_memory_gib }}" }, module: "o/mlsys-research.compose", needs: ["workload", "hardware"] },
]);
check("graph: an old chain saves byte for byte (no needs written)", () => {
	const line: Stage[] = chainStages({ workflows: ["a", { use: "b", inputs: { x: 1 } }, { module: "o/app.sim" }] });
	eq(toSpecNodes(withNeeds(line), measureStepId), ["a", { use: "b", inputs: { x: 1 } }, { module: "o/app.sim" }]);
	ok(!isBranched(withNeeds(line)), "a line is not branched");
});
check("graph: needs written only where it isn't the node before", () => {
	const out = toSpecNodes(G(), measureStepId) as Array<Record<string, unknown>>;
	eq(out.map((o) => o.needs), [undefined, [], ["workload", "hardware"]]);
	ok(isBranched(G()), "fan-in is branched");
	eq(sinks(G()), ["compose"]);
});
check("graph: node forms and settings round-trip through the spec", () => {
	const nodes = [
		{ id: "explain", op: { op: "LLMChatOp", messages: [] }, needs: [], on_failure: "continue", inputs: { design: "{{ args.d }}" } },
		{ id: "tidy", python: "tidy_design", timeout_s: 60, retries: 2 },
		{ id: "stats", dag: "trace_stats", needs: ["explain", "tidy"] },
		{ use: "screen", needs: ["stats"] },
	];
	const st = chainStages({ workflows: nodes as never });
	eq(st.map((x) => x.use), ["explain", "tidy", "stats", "screen"]);
	eq(st[1], { use: "tidy", inputs: {}, python: "tidy_design", timeout_s: 60, retries: 2 });
	const back = toSpecNodes(withNeeds(st), measureStepId);
	// The first node's needs: [] is the line's own default, and screen runs after the one before: neither is written.
	eq(back, [{ id: "explain", op: { op: "LLMChatOp", messages: [] }, inputs: { design: "{{ args.d }}" }, on_failure: "continue" },
		{ id: "tidy", python: "tidy_design", timeout_s: 60, retries: 2 }, nodes[2], "screen"]);
	eq(graphProblems(withNeeds(st)), []);
});
check("graph: connect refuses a circle; disconnect drops a ref that no longer holds", () => {
	eq(connect(G(), "compose", "workload").error, "That would make the steps wait on each other in a circle.");
	const r = disconnect(G(), "hardware", "compose");
	eq(r.stages.find((x) => x.use === "compose")?.needs, ["workload"]);
	eq(r.dropped, ["compose.mem"]);
	const c = connect(r.stages, "hardware", "compose");
	eq(c.stages.find((x) => x.use === "compose")?.needs, ["workload", "hardware"]);
});
check("graph: add after a node, between two, or as a root; order follows", () => {
	const s = addNode(G(), { use: "explain", inputs: {}, op: { op: "LLMChatOp" } }, { parent: "compose" });
	eq(s.map((x) => x.use), ["workload", "hardware", "compose", "explain"]);
	const b = addNode(G(), { use: "check", inputs: {}, python: "check" }, { parent: "workload", before: "compose" });
	eq(b.find((x) => x.use === "compose")?.needs, ["hardware", "check"]);
	eq(b.map((x) => x.use), ["workload", "hardware", "check", "compose"]);
	ok(ancestors(b, "compose").has("workload"), "still downstream of workload");
	const r = addNode(G(), { use: "seed", inputs: {}, python: "seed" }, { parent: null });
	eq(r.find((x) => x.use === "seed")?.needs, []);
});
check("graph: remove keeps what followed joined to its parents", () => {
	const s = addNode(G(), { use: "check", inputs: {}, python: "check" }, { parent: "workload", before: "compose" });
	const r = removeNode(s, "check");
	eq(r.stages.find((x) => x.use === "compose")?.needs, ["hardware", "workload"]);
	const w = removeNode(G(), "workload");
	eq(w.stages.find((x) => x.use === "compose")?.needs, ["hardware"]);
	eq(w.dropped, ["compose.p99"]);
});
check("graph: change type keeps id, links and settings; use: drops the timeout", () => {
	const s = withNeeds([{ use: "x", inputs: { a: 1, b: 2 }, op: { op: "LLMChatOp" }, timeout_s: 30, retries: 1 }]);
	const r = changeKind(s, "x", { python: "x" }, (n) => n === "a");
	eq(r.stages[0], { use: "x", inputs: { a: 1 }, needs: [], retries: 1, timeout_s: 30, python: "x" });
	eq(r.dropped, ["x.b"]);
	const u = changeKind(s, "x", {});
	eq(u.stages[0].timeout_s, undefined);
	ok(u.dropped.includes("x.timeout"), "the timeout is said");
});
check("graph: set needs refuses a descendant; rename follows refs", () => {
	eq(setNeeds(G(), "workload", ["compose"]).error, "That would make the steps wait on each other in a circle.");
	const r = renameNode(G(), "workload", "wl");
	eq(r[2].needs, ["wl", "hardware"]);
	eq(r[2].inputs.p99, "{{ steps.wl.input_tokens_p99 }}");
});
check("graph: problems in words (prev on fan-in, not an ancestor, ranges, ops)", () => {
	const s = withNeeds([
		{ use: "a", inputs: {}, python: "a" },
		{ use: "b", inputs: { v: "{{ steps.a.n }}" }, python: "b", needs: [], timeout_s: 0 },
		{ use: "c", inputs: { v: "{{ prev.n }}" }, op: { op: "LambdaOp" }, needs: ["a", "b"], retries: 5 },
	]);
	const p = graphProblems(s);
	ok(p.some((x) => /b: v reads a, which doesn't run before it/.test(x)), p.join(" | "));
	ok(p.some((x) => /runs after 2 steps/.test(x)), "prev on fan-in");
	ok(p.some((x) => /1 to 3600/.test(x)), "timeout range");
	ok(p.some((x) => /0 to 3 times/.test(x)), "retries range");
	ok(p.some((x) => /LambdaOp can't run as a step/.test(x)), "lone op");
	ok(topo(withNeeds([{ use: "a", inputs: {}, needs: ["b"] }, { use: "b", inputs: {}, needs: ["a"] }])) === null, "circle has no order");
	eq(settingsWords({ use: "x", inputs: {}, retries: 1, timeout_s: 120, on_failure: "continue" }), "2 tries · 2 min · carries on if it fails");
});

// The scratch run of 2026-12-09 (steps-scratch8), rows as the runtime wrote them.
const RUN_ROWS = [
	{ loop: "a", status: "done", needs: [], metrics: { n: 2, text: "Say hello" }, outputs: { n: 2 } },
	{ loop: "bad", status: "failed", needs: [], attempts: 2, error: "RuntimeError: bad on purpose", metrics: {} },
	{ loop: "after_bad", status: "skipped", needs: ["bad"], reason: "bad failed", metrics: {} },
	{ loop: "c", status: "done", needs: ["a"], metrics: { double: 4.0 } },
	{ loop: "slow", status: "failed", needs: [], error: "commands/sg_slow.py took longer than 3s and was stopped", metrics: {} },
	{ loop: "hi", status: "done", needs: ["a"], metrics: {}, outputs: { result: "Hello there friend" } },
];
check("run graph: a branched run draws each node from its row", () => {
	const g = runStepGraph(RUN_ROWS)!;
	ok(!!g, "branched run gives a graph");
	eq(g.map((x) => x.status), ["succeeded", "failed", "skipped", "succeeded", "failed", "succeeded"]);
	eq(g[0].said, "n 2");
	ok(/2nd try$/.test(g[1].said ?? ""), g[1].said ?? "");
	eq(g[2].said, "skipped: bad failed");
	eq(g[2].needs, ["bad"]);
	eq(g[3].said, "double 4");
	eq(g[5].said, "“Hello there friend”");
	eq(g[4].said, "commands/sg_slow.py took longer than 3s and was stopped");
	eq(g[2].title, "After bad");
	const d = workflowDag({ data: [], inputs: [], measures: [], bare: true, services: g }, "TB");
	ok(!d.nodes.some((n) => n.id === DAG_DATA || n.id === DAG_INPUTS), "bare: no Data / Inputs");
	eq(d.edges.map((e) => e.id).sort(), ["lumid:service:a->lumid:service:c", "lumid:service:a->lumid:service:hi", "lumid:service:bad->lumid:service:after_bad"]);
});
check("run graph: a plain chain, a lone step or no rows draw nothing", () => {
	eq(runStepGraph([{ loop: "x", needs: [] }, { loop: "y", needs: ["x"] }]), null);
	eq(runStepGraph([{ loop: "x" }, { loop: "y" }]), null);
	eq(runStepGraph([{ loop: "x", needs: [] }]), null);
	eq(runStepGraph(undefined), null);
	eq(runStepGraph([{ loop: "m__steps", needs: [] }, { loop: "x", needs: [] }]), null);
});

// The MLSys services as they declare themselves on lum.id (2026-12-09).
const MS = (title: string, inputs: Record<string, string>, knobs: MeasureService["knobs"]): MeasureService => ({
	name: `o/mlsys-research.${title.toLowerCase()}`, ref: "", title, about: "", by: "MLSys Research", metrics: [], knobs, reuse: "",
	inputs: Object.entries(inputs).map(([name, words]) => ({ name, label: name, words, start: "" })),
} as unknown as MeasureService);
const K_HW = MS("Hardware", { profile: "the simulated GPU: protocol-v1.21 is an RTX 5080, protocol-v1.20 an RX 9070 XT, both 16 GiB (default protocol-v1.21)", task: "the exercise: 9.1, 9.2 or 9.3 (default 9.2)" },
	[{ name: "profile", title: "GPU", values: ["protocol-v1.21", "protocol-v1.20"], about: "protocol-v1.21 is an RTX 5080 (112.6 TFLOPS, 960 GB/s); protocol-v1.20 an RX 9070 XT (195 TFLOPS, 640 GB/s)" }]);
const K_WL = MS("Workload", { workload: "development, or one of the exercise's holdout workloads (default development)", task: "the exercise: 9.1, 9.2 or 9.3 (default 9.2)" },
	[{ name: "workload", title: "Workload", values: ["development", "short_prompt_distribution", "long_prompt_distribution"], about: "development is what you tune on; the two holdouts are mostly short or mostly long prompts (9.2)" }]);
const K_CP = MS("Compose a design", { base: "the template design to start from (default baseline)", task: "the exercise: 9.1, 9.2 or 9.3 (default 9.2)" }, []);
const K_SIM = MS("Simulate a design", { overrides: "a JSON object of decision -> value (default {})", task: "the exercise (default 9.2)" }, [
	{ name: "serving.max_concurrency", title: "Max concurrency", in: "overrides", values: [4, 8, 16, 32], about: "requests served at once" },
	{ name: "task", title: "Exercise", values: ["9.1", "9.2", "9.3"], about: "9.1 on-device assistant, 9.2 serving under an SLA, 9.3 a DAG on a cluster" },
]);
check("input choices: the values the services declare, each in its own words", () => {
	const all = [K_WL, K_HW, K_CP, K_SIM];
	eq(inputChoices("profile", all), [{ value: "protocol-v1.21", words: "RTX 5080 (112.6 TFLOPS, 960 GB/s)" }, { value: "protocol-v1.20", words: "RX 9070 XT (195 TFLOPS, 640 GB/s)" }]);
	eq(inputChoices("workload", all).map((c) => [c.value, c.words]), [["development", "what you tune on"], ["short_prompt_distribution", undefined], ["long_prompt_distribution", undefined]]);
	eq(inputChoices("task", all).map((c) => c.words), ["on-device assistant", "serving under an SLA", "DAG on a cluster"]);
	eq(inputChoices("base", all), []);
	eq(inputChoices("serving.max_concurrency", all), [], "a setting inside overrides is not an input of its own");
	eq(innerKnobs("overrides", all).map((k) => k.title), ["Max concurrency"]);
	eq(valueWords("x is y", "z"), undefined);
	// Whole values, balanced brackets, no bare joining words (MLSys gpu_run knobs, 2026-12-15).
	eq(valueWords("share of the GPU's memory vLLM may use (0.5 to 0.95)", 0.9, [0.7, 0.8, 0.9]), undefined, "0.9 is not the start of 0.95");
	eq(valueWords("the model served (llm-4b is downloaded on first use)", "llm-4b", ["llm-0.6b", "llm-1.7b", "llm-4b"]), "downloaded on first use");
	const gpuAbout = "RTX 5080 and RTX 5090 are at the office, RTX PRO 4000 at home (set site to match)";
	const cards = ["RTX 5080", "RTX 5090", "RTX PRO 4000"];
	eq(cards.map((c) => valueWords(gpuAbout, c, cards)), [undefined, "at the office", "at home (set site to match)"]);
});
check("input origin: the default and whose description says it", () => {
	eq(inputOrigin("base", [K_CP]), "Default baseline — from Compose a design's description of it.");
	eq(inputOrigin("task", [K_WL, K_HW, K_CP]), "Default 9.2 — from Workload, Hardware and Compose a design's description of it.");
	eq(inputOrigin("nothing", [K_WL]), undefined);
});


// ── steps after the measurement, and an Ask step that summarizes the run (2026-12-09) ──
const SUM_STAGES = (): Stage[] => [
	{ use: "workload", inputs: {}, module: "o/mlsys-research.workload", needs: [] },
	{ use: "hardware", inputs: {}, module: "o/mlsys-research.hardware", needs: ["workload"] },
	{ use: "ask", inputs: {}, op: { op: "LLMChatOp", messages: [{ role: "user", content: "" }] }, needs: ["hardware"] },
];
check("a new Ask step reads the steps it follows", () => {
	const s = SUM_STAGES();
	const t = (st: Stage) => ({ workload: "Workload", hardware: "Hardware" } as Record<string, string>)[st.use] ?? st.use;
	eq(parentsReads(s, "ask", t), "Hardware: {{ steps.hardware }}");
	const out = readParentsIfEmpty(s, "ask", t);
	const ask = out.find((x) => x.use === "ask")!;
	eq(askParts(ask), { what: "", reads: "Hardware: {{ steps.hardware }}" });
	eq((ask.op!.messages as Array<{ role: string; content: string }>), [{ role: "user", content: "prompt" }]);
	ok(!askIsEmpty(ask), "it has something to go on");
	eq(graphProblems(out, ["simulate"]), [], "saves");
	// Two parents, one of them the measurement (named by its own title).
	const both = setNeeds(s, "ask", ["workload", "simulate"]).stages;
	eq(parentsReads(both, "ask", t, (m) => (m === "simulate" ? "Simulate a design" : undefined)), "Workload: {{ steps.workload }}\nSimulate a design: {{ steps.simulate }}");
	// What the person wrote is never replaced.
	const written = out.map((x) => (x.use === "ask" ? { ...x, inputs: { prompt: "my own words" } } : x));
	eq(readParentsIfEmpty(written, "ask", t), written);
	// A first step follows nothing: nothing to read, nothing changed.
	const lone: Stage[] = [{ use: "ask", inputs: {}, op: { op: "LLMChatOp" } }];
	eq(readParentsIfEmpty(lone, "ask", t), lone);
});
check("summary: the operator's empty Ask step is said, and filling it makes a run summary after the measurement", () => {
	const s = SUM_STAGES();
	ok(askIsEmpty(s[2]), "an Ask with an empty message is empty");
	eq(graphProblems(s, ["simulate"]), ["ask: say what it should do."]);
	const t = (st: Stage) => ({ workload: "Workload", hardware: "Hardware" } as Record<string, string>)[st.use] ?? st.use;
	const out = asRunSummary(s, "ask", "Most goodput", { step: "simulate", title: "Simulate" }, t);
	const ask = out.find((x) => x.use === "ask")!;
	eq(ask.needs, ["simulate"]); eq(ask.on_failure, "continue");
	eq(askParts(ask).reads, "Goal: Most goodput\n\nWorkload: {{ steps.workload }}\nHardware: {{ steps.hardware }}\nSimulate: {{ steps.simulate }}");
	eq((ask.op!.messages as Array<{ role: string; content: string }>).map((m) => m.role), ["system", "user"]);
	eq((ask.op!.messages as Array<{ content: string }>)[1].content, "prompt");
	eq(graphProblems(out, ["simulate"]), []);
	ok(!askIsEmpty(ask), "filled");
	// It runs after the measurement: after every other step, and it may read them all.
	eq([...afterMeasure(out)], ["ask"]);
	eq([...ancestors(out, "ask")].sort(), ["hardware", "simulate", "workload"]);
	eq(sinks(out), ["hardware"]);
	eq(fixGraphRefs(out).dropped, []);
	// It saves needing the measurement; the rest of the chain is unchanged.
	const nodes = toSpecNodes(out, (m) => m.split(".").pop()!) as Array<Record<string, unknown>>;
	eq(nodes.map((n) => n.needs ?? null), [null, null, ["simulate"]]);
	eq(nodes[2].on_failure, "continue");
});
check("summary: a step needing an unknown id is said; a read of a later step inside text is said", () => {
	const s = SUM_STAGES();
	s[2] = { ...s[2], needs: ["simulat"], inputs: { prompt: "x" } };
	ok(graphProblems(s, ["simulate"]).some((p) => p.includes("runs after simulat, which is not a step")), "unknown parent said");
	const r: Stage[] = [
		{ use: "a", inputs: { p: "see {{ steps.b.n }} and {{ steps.b }}" }, python: "a", needs: [] },
		{ use: "b", inputs: {}, python: "b", needs: ["a"] },
	];
	eq(graphProblems(r), ["a: p reads b, which doesn't run before it."]);
	eq(refsIn("{{ steps.x }} / {{args.y}} {{ prev }}"), [["steps.x", undefined], ["args", "y"], ["prev", undefined]]);
	ok(graphProblems([{ use: "a", inputs: { p: "{{ prev }}" }, python: "a", needs: [] }]).some((p) => p.includes("say which one")), "bare prev said");
});
check("summary: a rename follows references inside text; topo puts the after-steps last", () => {
	const s: Stage[] = [
		{ use: "late", inputs: { p: "W {{ steps.workload }} n={{ steps.workload.n }}" }, python: "l", needs: ["simulate"] },
		{ use: "workload", inputs: {}, python: "w", needs: [] },
		{ use: "other", inputs: {}, python: "o", needs: [] },
	];
	eq(topo(s)!.map((x) => x.use), ["workload", "other", "late"]);
	eq(renameNode(s, "workload", "wl")[0].inputs.p, "W {{ steps.wl }} n={{ steps.wl.n }}");
});
check("summary: the DAG draws Measure → the step after it, and only the other steps feed the measurement", () => {
	const g = workflowDag({ data: [], inputs: [], services: [
		{ use: "workload", title: "Workload", needs: [] },
		{ use: "ask", title: "Ask", needs: ["simulate"], role: "op" },
	], measures: [{ step: "simulate", title: "Simulate" }] }, "TB");
	const es = g.edges.map((e) => `${e.source}->${e.target}`);
	ok(es.includes("lumid:service:workload->lumid:measure:simulate"), es.join(" "));
	ok(es.includes("lumid:measure:simulate->lumid:service:ask"), es.join(" "));
	ok(!es.includes("lumid:service:ask->lumid:measure:simulate"), "the summary doesn't feed the measurement");
	ok(!es.some((e) => e.endsWith("->lumid:service:ask") && e.startsWith("lumid:inputs")), "nor is it fed by Inputs");
});


check("a DAG node says more when hovered: a step's reads, settings and parents; inputs with values; what a measurement reports", () => {
	const g = workflowDag({ data: [], inputs: [{ name: "task", value: "9.2", kind: "number", readBy: ["Workload"] }, { name: "profile", value: "", kind: "text", readBy: [] }],
		services: [{ use: "workload", title: "Workload", said: "reads task", about: "Builds the request mix." }, { use: "hw", title: "Hardware", badge: "2 tries · 60 s" }],
		measures: [{ step: "simulate", title: "Simulate", metrics: ["TTFT p99", "Goodput"], gate: "TTFT p99 ≤ 700 ms" }] }, "TB");
	const of = (id: string) => nodeHover(g.nodes.find((n) => n.id === id)!)!;
	eq(of(dagServiceId("workload")).lines, [["", "Builds the request mix."], ["Reads", "task"], ["Runs after", "its inputs"]]);
	eq(of(dagServiceId("hw")).lines, [["Settings", "2 tries · 60 s"], ["Runs after", "Workload"]]);
	eq(of(DAG_INPUTS).lines, [["task", "9.2 · read by Workload"], ["profile", "its default"]]);
	eq(of(DAG_DATA).lines, [["", "None: its steps read only their inputs."]]);
	eq(of(dagMeasureId("simulate")).lines.slice(1), [["Reports", "TTFT p99, Goodput"], ["Goes on only if", "TTFT p99 ≤ 700 ms"]]);
	eq(nodeHover({ id: "op1", kind: { family: "lumid", role: "op" }, label: "Ask", subtitle: "a long prompt, whole", params: {}, path: [], inputs: [], outputs: [] }),
		{ title: "Ask", kind: "An op step", lines: [["", "a long prompt, whole"]] }, "any other node: label, kind, whole subtitle");
});


check("a measurement step named for its stage keeps that name; one named after its service keeps the service's", () => {
	eq(stepCardTitle("analyze", "grade_case", "Consulting case grader", "reads case, answer"),
		{ title: "Analyze", said: "Consulting case grader · reads case, answer" });
	eq(stepCardTitle("simulate", "simulate", "Simulate", "reads design"), { title: "Simulate", said: "reads design" });
	eq(stepCardTitle("simulate", "mlsys-research.simulate", "Simulate"), { title: "Simulate" }, "owner-qualified module id");
	eq(stepCardTitle("grade", undefined, "Grader"), { title: "Grader" }, "not a module");
	eq(stepCardTitle("final_check", "grade_x", "Grader"), { title: "Final check", said: "Grader" });
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ workflow-inputs: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
