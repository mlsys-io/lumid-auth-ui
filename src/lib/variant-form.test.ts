// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { readAppSpec, addWorkflows } from "./app-spec";
import {
	idProblem, suggestId, inputRowsFrom, inputValue, inputsFrom, dagPath, codePath, cleanFeedback,
	buildVariants, describePrompt, saveErrorWords, type VariantForm,
	buildChain, chainRowFor, chainStageFrom, chainFeedback, chainable, chainEnabled, passesOn, passesOnRow, measureRowFor, measurementFor, BLANK_CODE, BLANK_DAG, dagIsEmpty,
	newWorkflowName, createsSentence, createdToast, newWorkflowChatPrompt, definitionLines,
	experimentNeedsData, experimentMetricChoices, experimentChatPrompt, nextRunsChatPrompt, goalChatPrompt, HANDOFF_NO_SEARCH, draftSnapshotText, legacyEditWords, legacyEditChatPrompt } from "./variant-form";
import { RETIRED_TERMS } from "./glossary";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function throws(fn: () => unknown, re: RegExp) {
	try { fn(); } catch (e) { if (re.test(String((e as Error).message))) return; throw new Error(`wrong error: ${(e as Error).message}`); }
	throw new Error("expected an error");
}

const SPEC = `name: mlsys-research
workflows:
  - id: simulate
    run: manual
    steps: {python: simulate}
    inputs: {task: "9.2", rounds: 3, fast: true, grid: [1, 2]}
    data: [kernels]
    compute: {site: office}
    feedback:
      - step: simulator
        metrics: [{name: objective, better: higher, target: 1}]
  - id: graph
    run: "0 * * * *"
    steps: {dag: graph}
nodes:
  - {id: real_gpu, title: On a real GPU, parent: simulate}
`;
const spec = readAppSpec(SPEC);
const sim = spec.workflows[0];
const base = (over: Partial<VariantForm> = {}): VariantForm => ({
	change: "same",
	rows: [{ id: "simulate_fast", title: "Fast", inputs: inputRowsFrom(sim.inputs) }],
	data: sim.data, compute: sim.compute, feedback: sim.feedback,
	placement: { mode: "under" },
	...over,
});

check("ids follow addWorkflows' rule", () => {
	eq(idProblem("ok_1", []), null);
	eq(!!idProblem("", []), true);
	eq(!!idProblem("Bad-Id", []), true);
	eq(!!idProblem("1x", []), true);
	eq(!!idProblem("x".repeat(49), []), true);
	eq(idProblem("simulate", ["simulate"]), `There is already a workflow called "simulate"`);
	eq(idProblem("a", [], ["a"]), "Two versions here have the same id");
});
check("suggested ids are free and valid", () => {
	eq(suggestId("simulate", ["simulate"]), "simulate_variant");
	eq(suggestId("simulate", ["simulate_variant"]), "simulate_variant_2");
	eq(suggestId("", []), "new_workflow");
	eq(idProblem(suggestId("x".repeat(60), []), []), null);
});
check("inputs keep the parent's types", () => {
	eq(inputRowsFrom(sim.inputs), [{ key: "task", value: "9.2" }, { key: "rounds", value: "3" }, { key: "fast", value: "true" }, { key: "grid", value: "[1,2]" }]);
	eq(inputValue("9.3", "9.2"), "9.3");
	eq(inputValue("5", 3), 5);
	eq(inputValue("no", true), false);
	eq(inputValue("[3]", [1]), [3]);
	throws(() => inputValue("abc", 3), /not a number/);
	throws(() => inputValue("maybe", true), /true or false/);
	eq(inputValue("4", undefined), 4); // new input: YAML
	eq(inputValue("hello", undefined), "hello");
	eq(inputsFrom([{ key: " task ", value: "10" }, { key: "", value: "x" }], sim.inputs), { task: "10" });
	throws(() => inputsFrom([{ key: "a", value: "1" }, { key: "a", value: "2" }]), /listed twice/);
	throws(() => inputsFrom([{ key: "rounds", value: "many" }], sim.inputs), /Input "rounds"/);
});
check("definition file paths", () => {
	eq([dagPath("graph"), dagPath("graph.yaml"), dagPath("workflows/graph"), dagPath("./workflows/g.yml")], ["workflows/graph.yaml", "workflows/graph.yaml", "workflows/graph.yaml", "workflows/g.yml"]);
	eq([codePath("simulate"), codePath("commands/simulate.py")], ["commands/simulate.py", "commands/simulate.py"]);
});
check("feedback drops blanks, keeps a step with no metrics", () => {
	eq(cleanFeedback([{ step: " sandbox ", metrics: [{ name: "", better: "higher" }, { name: "ttft", better: "lower", target: NaN }] }, { step: "", metrics: [] }, { step: "judge", metrics: [] }]),
		[{ step: "sandbox", metrics: [{ name: "ttft", better: "lower" }] }, { step: "judge", metrics: [] }]);
	// What measures a step, and its pass rule, are kept (trimmed); blank ones are not written.
	eq(cleanFeedback([{ step: "measure", metrics: [], service: " owner/mlsys-research.simulate ", gate: " meets_constraints >= 1 " }, { step: "x", metrics: [], service: " ", gate: "" }]),
		[{ step: "measure", metrics: [], service: "owner/mlsys-research.simulate", gate: "meets_constraints >= 1" }, { step: "x", metrics: [] }]);
});
check("same steps: reuses the parent's steps, no file, run manual", () => {
	const b = buildVariants(base({ rows: [{ id: "simulate_fast", title: " Fast ", inputs: [{ key: "task", value: "9.3" }] }] }), spec, sim);
	eq(b.files, []);
	eq(b.node, undefined);
	eq(b.entries[0], { id: "simulate_fast", title: "Fast", parent: "simulate", steps: { python: "simulate" }, inputs: { task: "9.3" }, data: ["kernels"], compute: { site: "office" }, feedback: sim.feedback });
	const w = readAppSpec(addWorkflows(SPEC, b.entries, b.node)).workflows.find((x) => x.id === "simulate_fast");
	eq([w?.run, w?.parent, w?.inputs.task], ["manual", "simulate", "9.3"]);
});
check("edited steps: one DAG file named after the first variant, shared", () => {
	const one = "ops:\n  - id: a\n    op: LambdaOp\n";
	const b = buildVariants(base({ change: "steps", dagText: one, rows: [{ id: "a", title: "", inputs: [] }, { id: "b", title: "", inputs: [] }] }), spec, sim);
	eq(b.files, [{ path: "workflows/a.yaml", content: one }]);
	eq(b.entries.map((e) => e.steps), [{ dag: "a" }, { dag: "a" }]);
	eq(b.ids, ["a", "b"]);
	// Nothing drawn is never saved as the steps (the operator's Simulate, 2026-12-06: Lumilake 422).
	throws(() => buildVariants(base({ change: "steps", dagText: " " }), spec, sim), /Draw at least one step/);
	throws(() => buildVariants(base({ change: "steps", dagText: BLANK_DAG }), spec, sim), /Draw at least one step/);
});
check("edited code: commands/<id>.py", () => {
	const b = buildVariants(base({ change: "code", codeText: "print(1)\n" }), spec, sim);
	eq([b.files[0].path, b.entries[0].steps], ["commands/simulate_fast.py", { python: "simulate_fast" }]);
});
check("placement: new node, existing node, under the parent", () => {
	const n = buildVariants(base({ placement: { mode: "new", title: "Faster sims" } }), spec, sim);
	eq(n.node, { id: "faster_sims", title: "Faster sims", parent: "simulate" });
	eq(n.entries[0].node, "faster_sims");
	const out = readAppSpec(addWorkflows(SPEC, n.entries, n.node));
	eq([out.nodes.length, out.workflows.find((w) => w.id === "simulate_fast")?.node], [2, "faster_sims"]);
	eq(buildVariants(base({ placement: { mode: "into", node: "real_gpu" } }), spec, sim).entries[0].node, "real_gpu");
	throws(() => buildVariants(base({ placement: { mode: "into", node: "nope" } }), spec, sim), /no node "nope"/);
	throws(() => buildVariants(base({ placement: { mode: "new", title: "  " } }), spec, sim), /name/);
	// a node title that collides with a workflow id gets a suffix
	eq(buildVariants(base({ placement: { mode: "new", title: "Graph" } }), spec, sim).node?.id, "graph_2");
});
check("rejects bad and duplicate ids before saving", () => {
	throws(() => buildVariants(base({ rows: [{ id: "simulate", title: "", inputs: [] }] }), spec, sim), /already a workflow/);
	throws(() => buildVariants(base({ rows: [{ id: "x", title: "", inputs: [] }, { id: "x", title: "", inputs: [] }] }), spec, sim), /same id/);
	throws(() => buildVariants(base({ rows: [] }), spec, sim), /at least one/);
});
check("a new workflow with no parent needs steps or code, and no new node", () => {
	throws(() => buildVariants(base(), spec), /needs steps or code/);
	throws(() => buildVariants(base({ change: "code", codeText: "x", placement: { mode: "new", title: "N" } }), spec), /goes under a workflow/);
	const b = buildVariants(base({ change: "code", codeText: "x", rows: [{ id: "fresh", title: "", inputs: [{ key: "n", value: "2" }] }], data: [], compute: {}, feedback: [] }), spec);
	eq(b.entries[0], { id: "fresh", steps: { python: "fresh" }, inputs: { n: 2 }, data: [], compute: {}, feedback: [] });
});
check("describe prompt carries the definition and names the tool that drafts it", () => {
	// 2026-12-03: "stage it as a proposal" named no tool that could do it; the
	// chat searched the sandbox for ~60 steps and died. It must say draft_workflow.
	const p = describePrompt("mlsys-research", "use 2x rounds", sim);
	for (const want of ["\"simulate\"", "commands/simulate.py", "\"rounds\":3", "kernels", "site office", "objective, better higher, aiming for 1", "use 2x rounds", "draft_workflow", "parent: \"simulate\"", "agent_get", "Start nothing", "don't search the filesystem"]) {
		if (!p.includes(want)) throw new Error(`prompt lacks ${want}`);
	}
	if (p.includes("stage it as a proposal")) throw new Error("names no tool");
	const n = describePrompt("app", "");
	if (!n.includes("new workflow") || !n.includes("draft_workflow") || !n.includes("Start nothing")) throw new Error("no-parent prompt");
});
check("a chat draft's parent makes the new workflow a variant", () => {
	// What the canvas does with draft_workflow's `parent`: the steps it drafted,
	// created under that workflow, at the top level (no new node).
	const b = buildVariants(base({ change: "steps", dagText: "ops:\n  - id: look\n", rows: [{ id: "sunglasses", title: "Sunglasses check", inputs: [] }], data: [], compute: {}, feedback: [], placement: { mode: "under" } }), spec, sim);
	eq([b.entries[0].id, b.entries[0].parent, b.entries[0].steps, b.node], ["sunglasses", "simulate", { dag: "sunglasses" }, undefined]);
});
check("save errors in words", () => {
	eq(saveErrorWords({ status: 409, message: "conflict" }), "The spec changed — try again.");
	eq(saveErrorWords(Object.assign(new Error("nope"), { status: 403 })).startsWith("Only the app's owner"), true);
	eq(saveErrorWords(Object.assign(new Error("x"), { status: 502 })), "The server couldn't save it (HTTP 502) — try again.");
	eq(saveErrorWords(new Error("There is already a workflow called \"a\"")), "There is already a workflow called \"a\"");
});

check("a request that got no answer is said in words", () => {
	eq(saveErrorWords(new TypeError("Failed to fetch")), "Couldn't reach lum.id, so nothing was saved — try again in a moment.");
});

// ── a new workflow, and chains ──

check("new workflow words: name, the sentence before saving, the toast, the chat prompt", () => {
	eq(newWorkflowName("strategy_run"), "Strategy run");
	eq(newWorkflowName("strategy_run", "  Strategy pipeline "), "Strategy pipeline");
	eq(createsSentence("Strategy pipeline", "Quant Research"), "Creates \u2018Strategy pipeline\u2019 in Quant Research. It runs only when you press Run.");
	eq(createdToast("Strategy pipeline"), "Created Strategy pipeline \u2014 run it when you're ready");
	const p = newWorkflowChatPrompt("Quant Research");
	if (/how often|schedule|cron/i.test(p)) throw new Error(`the prompt asks about a schedule: ${p}`);
	if (!/only when I press Run/.test(p)) throw new Error("the prompt doesn't say it runs only when pressed");
});
check("chain stages: unchanged inputs write the bare id; changed ones only the change", () => {
	eq(chainable(spec).map((w) => w.id), ["simulate", "graph"]);
	const row = chainRowFor(sim);
	eq(chainStageFrom(row, sim), "simulate");
	const changed = { ...row, inputs: row.inputs.map((r) => (r.key === "rounds" ? { ...r, value: "7" } : r)).concat([{ key: "days", value: "7" }]) };
	eq(chainStageFrom(changed, sim), { use: "simulate", inputs: { rounds: 7, days: 7 } });
	// A removed input falls back to the workflow's own value: no override.
	eq(chainStageFrom({ ...row, inputs: row.inputs.filter((r) => r.key !== "task") }, sim), "simulate");
});
check("chain: buildChain → addWorkflows writes steps.workflows, run manual, feedback from the last stage", () => {
	const stages = [{ ...chainRowFor(sim), inputs: [{ key: "rounds", value: "5" }] }, chainRowFor(spec.workflows[1]), chainRowFor(sim)];
	eq(chainFeedback(spec, stages).map((f) => f.step), ["simulator"]);
	eq(chainFeedback(spec, stages.slice(0, 2)), []);
	const built = buildChain({ id: "sim_chain", title: "Simulate twice", stages, feedback: chainFeedback(spec, stages), placement: { mode: "into", node: "real_gpu" } }, spec);
	eq(built.files, []);
	const w = readAppSpec(addWorkflows(SPEC, built.entries, built.node)).workflows.find((x) => x.id === "sim_chain")!;
	eq([w.run, w.node, w.title, w.steps], ["manual", "real_gpu", "Simulate twice", { workflows: [{ use: "simulate", inputs: { rounds: 5 } }, "graph", "simulate"] }]);
	eq(w.feedback[0].metrics[0], { name: "objective", better: "higher", target: 1 });
	if (!/steps, in order: simulate → graph → simulate/.test(definitionLines(w)[0])) throw new Error(definitionLines(w)[0]);
});
check("chain: refuses an empty chain, a taken id, a bad input, a vanished workflow", () => {
	const ok = { id: "c", title: "", stages: [chainRowFor(sim)], feedback: [], placement: { mode: "under" as const } };
	throws(() => buildChain({ ...ok, stages: [] }, spec), /Add the first step/);
	throws(() => buildChain({ ...ok, id: "simulate" }, spec), /already a workflow/);
	throws(() => buildChain({ ...ok, stages: [{ use: "simulate", inputs: [{ key: "rounds", value: "many" }] }] }, spec), /Step 1 \(Simulate\): Input "rounds": "many" is not a number/);
	throws(() => buildChain({ ...ok, stages: [{ use: "gone", inputs: [] }] }, spec), /no workflow "gone" any more/);
});
check("chain: what passes on, and when the builder is offered", () => {
	const graph = spec.workflows[1];
	eq(passesOn(sim, graph, 2), { line: "Step 2 can use step 1's results (Objective) as prev_objective", inputs: ["prev_objective"], uses: [] });
	const reads = { ...graph, inputs: { prev_objective: 0, prev_other: 1, window: 3 } };
	eq(passesOn(sim, reads, 3).uses, ["prev_objective"]);
	eq(passesOn(graph, sim, 2), { line: "Step 2 runs after step 1 and can read its results", inputs: [], uses: [] });
	eq([chainEnabled(spec, false), chainEnabled(spec, true)], [false, true]);
	const withChain = readAppSpec(SPEC.replace("nodes:", "  - id: c\n    steps: {workflows: [simulate]}\nnodes:"));
	eq(chainEnabled(withChain, false), true);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ variant-form: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
check("new experiment: a step graph needs no data; metrics come from feedback, then the last run", () => {
	eq([experimentNeedsData("dag"), experimentNeedsData("python"), experimentNeedsData("chain")], [false, true, true]);
	eq(experimentNeedsData("chain", [{ module: "o/mlsys-research.workload" }, { module: "o/mlsys-research.hardware" }]), false, "a chain of service steps");
	eq(experimentNeedsData("chain", [{ module: "o/mlsys-research.workload" }, {}]), true, "a chain with a workflow stage");
	eq(experimentNeedsData("chain", [{ module: "o/mlsys-research.workload" }, { op: { op: "LLMChatOp" } }, { python: "commands/x.py" }]), false, "services + an LLM op + Python name their own inputs");
	const m = experimentMetricChoices([{ name: "score", better: "higher" }], { score: 0.4, umbrella_needed: true, confidence: 0.82, verdict: "YES", args: { city: "x" }, _t: 1, bad: Number.NaN });
	eq(m.map((x) => `${x.name}:${x.from}`), ["score:feedback", "umbrella_needed:last run", "confidence:last run"]);
	eq(experimentMetricChoices([], null), []);
});
check("new experiment in chat names the tools and says when nothing can vary yet", () => {
	const p = experimentChatPrompt({ app: "run-view-scratch", workflow: "umbrella", label: "Umbrella check", inputs: [], question: "Should I bring an umbrella in several cities?", vary: "city", values: ["singapore", "johor bahru"], stepsFile: "workflows/umbrella.yaml" });
	for (const want of ["\"umbrella\"", "city — values: singapore, johor bahru", "no inputs today", "steps are in workflows/umbrella.yaml", "rather than starting over", "draft_workflow", "parent: \"umbrella\"", "{name}", "stage_proposals", "Start nothing", "don't search the filesystem", "read its last run first"]) {
		if (!p.includes(want)) throw new Error(`prompt lacks ${want}`);
	}
	if (!experimentChatPrompt({ app: "a", workflow: "w", label: "W", inputs: ["n"] }).includes("vary these inputs today: n")) throw new Error("inputs line");
});

check("every chat handoff names the tool that does it, and says not to search", () => {
	// The contract (2026-12-03, "harden the chatbox as a control plane"): a
	// handoff that asked for something "to approve" without naming a tool sent
	// a chat grepping the sandbox ~60 times until it died. Each handoff either
	// names draft_workflow / stage_proposals, or says the person types it in.
	const handoffs: Record<string, string> = {
		variant: describePrompt("lab", "check sunglasses", sim),
		newFromDescribe: describePrompt("lab", "a daily brief"),
		newWorkflow: newWorkflowChatPrompt("Lab"),
		nextRuns: nextRunsChatPrompt("Lab"),
		goalNew: goalChatPrompt(null),
		goalMeasurable: goalChatPrompt("Tell me whether to bring an umbrella"),
		experiment: experimentChatPrompt({ app: "lab", workflow: "umbrella", label: "Umbrella check", inputs: [] }),
	};
	for (const [name, p] of Object.entries(handoffs)) {
		if (!p.includes(HANDOFF_NO_SEARCH)) throw new Error(`${name}: doesn't say not to search`);
		if (/stage it as a proposal/i.test(p)) throw new Error(`${name}: asks for a proposal no tool makes`);
		const names = /draft_workflow|stage_proposals/.test(p);
		const advice = /fill in .* myself|type .* myself/.test(p);
		if (!names && !advice) throw new Error(`${name}: names no tool and isn't advice`);
	}
	if (!handoffs.nextRuns.includes("stage_proposals") || !handoffs.nextRuns.includes("draft_workflow")) throw new Error("next runs: both tools");
	if (/app_config|edit the app/.test(handoffs.goalMeasurable)) throw new Error("goal: must not ask for a file edit");
});

check("the open canvas is said first: editing a saved workflow is a change to it", () => {
	const d = { id: "umbrella", title: "Umbrella check", how: "steps", stepsText: "ops: []", data: [], compute: {}, metrics: [] };
	const edit = draftSnapshotText(d, { mode: "edit", id: "umbrella", title: "Umbrella check" });
	if (!edit.startsWith("open: Edit workflow — the SAVED workflow \"umbrella\" (Umbrella check)") || !edit.includes("set no parent")) throw new Error(edit.split("\n")[0]);
	if (!draftSnapshotText(d).startsWith("open: New workflow — not saved yet.")) throw new Error("new");
	if (!draftSnapshotText(d, { mode: "variant", of: "umbrella" }).startsWith("open: New workflow — a new version of \"umbrella\"")) throw new Error("variant");
});

check("an older-format workflow's Edit says why it edits as text, and the chat asks first", () => {
	const w = legacyEditWords("Interview");
	if (!w.startsWith("Interview is written in the app's older format") || !/as text, or ask the chat/.test(w)) throw new Error(w);
	const p = legacyEditChatPrompt("Interview", "interview");
	for (const must of [/"Interview"/, /entry "interview"/, /older loops: format/, /for my approval/, /Don't run it/]) if (!must.test(p)) throw new Error(`missing ${must}: ${p}`);
	for (const retired of Object.keys(RETIRED_TERMS)) if (new RegExp(`\\b${retired}\\b`, "i").test(w)) throw new Error(`retired word ${retired}`);
});

check("a measure step: a service as one step of a workflow, with its own feedback", () => {
	const svc = { ref: "owner/mlsys-research.simulate", title: "Simulate a design", by: "MLSys Research",
		inputs: [{ name: "task", start: "9.2" }, { name: "overrides", start: {} }, { name: "base", start: "" }],
		metrics: [{ name: "goodput_tok_s", better: "higher" as const }, { name: "meets_constraints", better: "higher" as const }] };
	const a = measureRowFor(svc, []);
	eq([a.use, a.module, a.inputs], ["simulate", "owner/mlsys-research.simulate", [{ key: "task", value: "9.2" }, { key: "overrides", value: "{}" }]], "starting inputs, blank ones left out");
	const b = measureRowFor(svc, [a]);
	eq(b.use, "simulate_2", "a second one gets its own id");
	eq(chainStageFrom({ ...a, inputs: [{ key: "task", value: "9.1" }, { key: "max_concurrency", value: "{{ prev.max_concurrency }}" }] }),
		{ module: "owner/mlsys-research.simulate", inputs: { task: "9.1", max_concurrency: "{{ prev.max_concurrency }}" } }, "default id not written");
	eq(chainStageFrom(b), { module: "owner/mlsys-research.simulate", id: "simulate_2", inputs: { task: "9.2", overrides: {} } });
	// Feedback: one step per measurement (where its gate goes), then the last workflow's.
	const fb = chainFeedback(spec, [chainRowFor(sim), a]);
	eq(fb[0], { step: "simulate", service: "owner/mlsys-research.simulate", metrics: svc.metrics });
	// A workflow of measure steps only is fine; two measure steps can't share an id.
	const built = buildChain({ id: "screen", title: "Screen", stages: [a], feedback: fb, placement: { mode: "under" } }, spec);
	eq(built.entries[0].steps, { workflows: [{ module: "owner/mlsys-research.simulate", inputs: { task: "9.2", overrides: {} } }] });
	eq(built.entries[0].feedback?.[0].service, "owner/mlsys-research.simulate", "the service survives into the spec");
	throws(() => buildChain({ id: "screen", title: "", stages: [a, { ...b, use: "simulate" }], feedback: [], placement: { mode: "under" } }, spec), /both called "simulate"/);
	// What passes on, in words: a measure step's results are its service's metrics.
	const sb = { ...b, inputs: [{ key: "task", value: "{{ prev.goodput_tok_s }}" }] };
	eq(passesOnRow(a, sb, 2, spec), { line: "Step 2 can use step 1's results in an input: {{ prev.goodput_tok_s }}, {{ prev.meets_constraints }}",
		inputs: ["{{ prev.goodput_tok_s }}", "{{ prev.meets_constraints }}"], uses: ["{{ prev.goodput_tok_s }}"] });
	eq(passesOnRow(a, chainRowFor(sim), 2, spec).inputs, ["prev_goodput_tok_s", "prev_meets_constraints"]);
	eq(passesOnRow(chainRowFor(sim), a, 2, spec).inputs, ["{{ prev.objective }}"]);
	const w = readAppSpec(addWorkflows(SPEC, built.entries)).workflows.find((x) => x.id === "screen")!;
	eq(w.steps.workflows, [{ module: "owner/mlsys-research.simulate", inputs: { task: "9.2", overrides: {} } }], "read back as written");
});

check("Measure with a service: a measurement in Feedback, after the steps — or the whole run when there are none", () => {
	const svc = { ref: "owner/mlsys-research.simulate", inputs: [{ name: "task", start: "9.2" }, { name: "base", start: "" }], metrics: [{ name: "goodput_tok_s", better: "higher" as const }] };
	const m = measurementFor(svc, []);
	eq(m, { step: "simulate", module: "owner/mlsys-research.simulate", inputs: { task: "9.2" }, metrics: [{ name: "goodput_tok_s", better: "higher" }] }, "the service's defaults, blank ones left out");
	eq(measurementFor(svc, [m]).step, "simulate_2", "a second one gets its own name");
	const fb = cleanFeedback([{ ...m, inputs: { task: "9.2" }, gate: " meets_constraints >= 1 " }]);
	eq(fb[0], { step: "simulate", metrics: [{ name: "goodput_tok_s", better: "higher" }], gate: "meets_constraints >= 1", module: "owner/mlsys-research.simulate", inputs: { task: "9.2" } }, "the service and its inputs survive a save");
	// No steps drawn + a measurement: the workflow is the measurement (no file, `steps: {}`).
	const none = buildVariants({ change: "steps", dagText: "ops: []\n", rows: [{ id: "sim_it", title: "Simulate", inputs: [] }], data: [], compute: {}, feedback: fb, placement: { mode: "under" } }, spec);
	eq([none.entries[0].steps, none.files], [{}, []]);
	const w = readAppSpec(addWorkflows(SPEC, none.entries)).workflows.find((x) => x.id === "sim_it")!;
	eq(w.feedback[0], fb[0], "read back as written");
	// Without a measurement, empty steps are still refused.
	throws(() => buildVariants({ change: "steps", dagText: " ", rows: [{ id: "x", title: "", inputs: [] }], data: [], compute: {}, feedback: [], placement: { mode: "under" } }, spec), /Draw at least one step/);
	// A version of a workflow: an empty graph + its measurement is no steps too.
	eq(buildVariants(base({ change: "steps", dagText: BLANK_DAG, feedback: fb }), spec, sim).entries[0].steps, {});
});

check("an empty step graph is judged like the runtime's dag_is_empty", () => {
	eq([dagIsEmpty("ops: []\n"), dagIsEmpty(BLANK_DAG), dagIsEmpty(""), dagIsEmpty("# nothing\n"), dagIsEmpty("ops:\n")], [true, true, true, true, true]);
	eq([dagIsEmpty("ops:\n  - id: a\n"), dagIsEmpty("apiVersion: flowmesh/v1\nspec: {}\n"), dagIsEmpty("ops: [")], [false, false, false], "a FlowMesh file or one that doesn't parse is not judged");
});

check("a new Python step defines run(): the runner calls it, and it fails without one", () => {
	if (!/^def run\(\*\*inputs\) -> dict:$/m.test(BLANK_CODE)) throw new Error(BLANK_CODE);
	if (/^print\(/m.test(BLANK_CODE)) throw new Error("nothing runs at import");
});

export const caseCount = checks.length;
