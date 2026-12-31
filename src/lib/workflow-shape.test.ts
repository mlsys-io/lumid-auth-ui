// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { parse } from "yaml";
import { readAppSpec } from "./app-spec";
import { addNode, withNeeds, type Stage } from "./step-graph";
import { moveStage, moveWords, removeStage } from "./service-steps";
import { OWN_FILE_WORDS, emptyStepGraph, isWorkflowFile, ownFileRefusal, readShape, setWorkflowShape, setWorkflowTitle, shapeChanged, shapeProblems, shapeSavedWords, stepsFile, type WorkflowShape } from "./workflow-shape";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }
function throws(fn: () => unknown, re: RegExp) {
	try { fn(); } catch (e) { if (re.test(String((e as Error).message))) return; throw new Error(`wrong error: ${(e as Error).message}`); }
	throw new Error("expected an error");
}

// MLSys's own shape: a Python workflow with flow-style maps and comments, a
// chain of two, and an app-level budget the editor must never touch.
const SPEC = `name: mlsys-research
compute: {site: office, budget: {gpu_minutes: 168, per: total}}
datasets:
- {id: traces, repo: x/traces}
- {id: holdouts, repo: x/holdouts}
workflows:
- id: simulate
  title: Simulate
  run: manual
  steps: {python: simulate}
  # Each run's memory cap.
  compute: {memory: 512Mi}
  inputs: {task: '', base: '', seed: '42'}
  data: [traces]
  knowledge_agent: mlsys-notes
- id: sandbox
  steps: {python: sandbox}
- id: screen
  title: Screen
  run: '@trigger'
  steps:
    workflows: [simulate, {use: sandbox, inputs: {site: office}}]   # cheap first
- id: graph
  steps: {dag: workflows/graph.yaml}
`;

const spec = readAppSpec(SPEC);
const wf = (id: string) => spec.workflows.find((w) => w.id === id)!;
const y = (t: string) => parse(t) as { workflows: Array<Record<string, unknown>>; compute: unknown };
const entry = (t: string, id: string) => y(t).workflows.find((w) => w.id === id)!;

check("reads a Python workflow's whole shape, memory included", () => {
	const s = readShape(wf("simulate"));
	eq(s.kind, "python"); eq(s.python, "simulate"); eq(s.memory, "512Mi"); eq(s.data, ["traces"]);
	eq(s.inputs, [{ name: "task", value: "" }, { name: "base", value: "" }, { name: "seed", value: "42" }]);
	eq(s.run, "manual");
	eq(stepsFile(s), "commands/simulate.py");
});

check("reads a chain's stages with the inputs each was written with", () => {
	const s = readShape(wf("screen"));
	eq(s.kind, "chain");
	eq(s.stages, [{ use: "simulate", inputs: {} }, { use: "sandbox", inputs: { site: "office" } }]);
	eq(stepsFile(s), null);
	eq(stepsFile(readShape(wf("graph"))), "workflows/graph.yaml");
});

check("an unchanged form hands the spec text back untouched", () => {
	for (const id of ["simulate", "screen", "graph", "sandbox"]) eq(setWorkflowShape(SPEC, id, readShape(wf(id))), SPEC, id);
});

check("Edit keeps each input's type: 9.2 stays a number, {} an object, text stays text (2026-12-09)", () => {
	const text = "workflows:\n  - id: gpu_check\n    run: manual\n    inputs:\n      task: 9.2\n      base: baseline\n      label: \"7\"\n    steps: {}\n";
	const s = readShape(readAppSpec(text).workflows[0]);
	const out = setWorkflowShape(text, "gpu_check", { ...s, inputs: [...s.inputs, { name: "overrides", value: "{}" }, { name: "seed", value: "{{ args.seed }}" }] });
	eq(parse(out).workflows[0].inputs, { task: 9.2, base: "baseline", label: "7", overrides: {}, seed: "{{ args.seed }}" });
});

check("no steps (a measurement is the run): the empty step graph is dropped", () => {
	const out = setWorkflowShape(SPEC, "graph", { ...readShape(wf("graph")), kind: "none" });
	const g = readAppSpec(out).workflows.find((w) => w.id === "graph")!;
	eq([g.steps.dag, readShape(g).kind], [undefined, "none"]);
});

check("reordering a chain keeps each stage's inputs and the comment", () => {
	const s = readShape(wf("screen"));
	const out = setWorkflowShape(SPEC, "screen", { ...s, stages: [s.stages[1], s.stages[0]] });
	eq((entry(out, "screen").steps as { workflows: unknown }).workflows, [{ use: "sandbox", inputs: { site: "office" } }, "simulate"]);
	ok(out.includes("# Each run's memory cap."), "other comments kept");
	eq(entry(out, "screen").run, "@trigger", "a manual run keeps the way it was written");
});

check("data, inputs, site and memory change; the app budget and unknown keys don't", () => {
	const s = readShape(wf("simulate"));
	const out = setWorkflowShape(SPEC, "simulate", { ...s, data: ["traces", "holdouts"], inputs: [...s.inputs.filter((i) => i.name !== "base"), { name: "workloads", value: "dev" }], site: "home", memory: "1Gi" });
	const e = entry(out, "simulate");
	eq(e.data, ["traces", "holdouts"]);
	eq(e.inputs, { task: "", seed: "42", workloads: "dev" });
	eq(e.compute, { memory: "1Gi", site: "home" });
	eq(e.knowledge_agent, "mlsys-notes");
	eq(y(out).compute, { site: "office", budget: { gpu_minutes: 168, per: "total" } });
	ok(out.includes("# Each run's memory cap."), "comment above compute kept");
});

check("clearing site and memory removes compute; clearing data removes it", () => {
	const s = readShape(wf("simulate"));
	const e = entry(setWorkflowShape(SPEC, "simulate", { ...s, memory: "", data: [] }), "simulate");
	ok(!("compute" in e), "empty compute removed");
	ok(!("data" in e), "empty data removed");
});

check("a schedule and a renamed Python module are written", () => {
	const s = readShape(wf("sandbox"));
	const e = entry(setWorkflowShape(SPEC, "sandbox", { ...s, python: "sandbox_v2", run: "0 6 * * *" }), "sandbox");
	eq(e.steps, { python: "sandbox_v2" }); eq(e.run, "0 6 * * *");
});

check("problems say what to fix, in words", () => {
	const s = readShape(wf("screen"));
	eq(shapeProblems(s, spec, "screen"), []);
	ok(shapeProblems({ ...s, stages: [] }, spec, "screen")[0].includes("at least one stage"), "empty chain");
	ok(shapeProblems({ ...s, stages: [{ use: "screen", inputs: {} }] }, spec, "screen")[0].includes("can't run itself"), "self");
	ok(shapeProblems({ ...s, stages: [{ use: "nope", inputs: {} }] }, spec, "screen")[0].includes('no workflow "nope"'), "unknown");
	const p = readShape(wf("simulate"));
	ok(shapeProblems({ ...p, run: "every day" }, spec, "simulate")[0].includes("five cron fields"), "bad cron");
	eq(shapeProblems({ ...p, run: "*/15 * * * *" }, spec, "simulate"), []);
	ok(shapeProblems({ ...p, memory: "lots" }, spec, "simulate")[0].includes("512Mi"), "bad memory");
	ok(shapeProblems({ ...p, inputs: [{ name: "a", value: "" }, { name: "a", value: "1" }] }, spec, "simulate")[0].includes("twice"), "dup input");
	ok(shapeProblems({ ...p, python: "sim-ulate" }, spec, "simulate")[0].includes("module name"), "bad module");
	ok(shapeProblems({ ...s, stages: [{ use: "simulate", inputs: {} }, { use: "screen", inputs: {} }] }, spec, "graph").some((x) => x.includes("itself a chain")), "nested chain");
});

check("changed and saved words follow the edit", () => {
	const s = readShape(wf("simulate"));
	ok(!shapeChanged(s, { ...s, inputs: [...s.inputs, { name: " ", value: "" }] }), "a blank input row is no change");
	const after: WorkflowShape = { ...s, data: ["holdouts"], run: "0 6 * * *" };
	ok(shapeChanged(s, after), "changed");
	eq(shapeSavedWords(s, after, false), "Saved its data and when it starts. It applies from the next run.");
	eq(shapeSavedWords(s, s, true), "Saved its steps file. It applies from the next run.");
});

check("the older loops form is refused with where to change it", () => {
	const legacy = "name: x\nloops:\n- name: old\n  engine: {type: command, module: old}\n";
	const w = readAppSpec(legacy).workflows[0];
	throws(() => setWorkflowShape(legacy, "old", readShape(w)), /older format/);
	throws(() => setWorkflowShape(SPEC, "missing", readShape(wf("simulate"))), /No workflow "missing"/);
});

// Edit uses the New workflow canvas (2026-11-30); its Name tab sets the title only.
check("setWorkflowTitle sets, keeps and clears one workflow's title", () => {
	const t = "workflows:\n  - id: umbrella # the morning check\n    steps: {dag: umbrella}\n";
	const a = setWorkflowTitle(t, "umbrella", "Umbrella check");
	eq((parse(a) as { workflows: Array<{ title?: string }> }).workflows[0].title, "Umbrella check");
	ok(a.includes("# the morning check"), "comments kept");
	eq(setWorkflowTitle(a, "umbrella", "Umbrella check"), a, "unchanged title → same text");
	eq((parse(setWorkflowTitle(a, "umbrella", " ")) as { workflows: Array<{ title?: string }> }).workflows[0].title, undefined, "blank clears it");
	throws(() => setWorkflowTitle(t, "nope", "x"), /No workflow "nope"/);
});

// Layout v2 (2026-12-20): workflows/<id>.yaml can be the workflow itself, not its step graph.
// Edit read that path as the step graph of a chain, and Save would write a graph over the file.
const OWN_FILE = `# yaml-language-server: $schema=https://xp.io/schemas/app.v2.json
id: solve_case
title: "1. Solve a consulting case"
run: manual
inputs: {case: PremierOil, style: ""}
steps:
  workflows:
  - id: observe
    python: case_observe
    inputs: {case: "{{ args.case }}"}
  - id: act
    python: case_act
    timeout_s: 900
`;
check("isWorkflowFile: a layout-v2 workflow's own file, never a step graph", () => {
	ok(isWorkflowFile(OWN_FILE), "the v2 workflow file");
	ok(isWorkflowFile("title: Check\nrun: manual\n"), "a run and no steps");
	ok(isWorkflowFile("steps: {python: check}\n"), "steps as a mapping");
	ok(!isWorkflowFile("# The steps of this workflow. Add one with + Add.\nops: []\n"), "the blank step graph");
	ok(!isWorkflowFile("steps:\n- id: a\n  op: echo\n"), "a step graph's steps are a list");
	ok(!isWorkflowFile("apiVersion: lumid/v1\nkind: Workflow\nspec: {stages: {}}\n"), "a FlowMesh graph");
	ok(!isWorkflowFile("nodes: []\nrun: manual\n"), "graph keys win");
	ok(!isWorkflowFile("x: [unclosed\n") && !isWorkflowFile("") && !isWorkflowFile("- a\n"), "not a mapping");
	ok(/own file/.test(OWN_FILE_WORDS) && /Claude Code or git/.test(OWN_FILE_WORDS), "the reason in words");
});
check("setWorkflowShape steps:false saves inputs and data but leaves the steps as written", () => {
	// The merged spec Studio edits: the workflow inline, as the scheduler echoes it.
	const merged = "name: onboarding\nworkflows:\n- id: solve_case\n  title: Solve\n  run: manual\n  inputs: {case: PremierOil, style: ''}\n  steps:\n    workflows:\n    - id: observe\n      python: case_observe\n    - id: act\n      python: case_act\n      timeout_s: 900\n";
	const w = readAppSpec(merged).workflows[0];
	const before = readShape(w);
	const shape: WorkflowShape = { ...before, kind: "dag", dag: "solve_case", stages: [], inputs: [{ name: "case", value: "DieselTruck" }, { name: "style", value: "" }], data: ["seed"] };
	const out = setWorkflowShape(merged, "solve_case", shape, { steps: false });
	const o = parse(out) as { workflows: Array<Record<string, unknown>> };
	eq(o.workflows[0].steps, (parse(merged) as { workflows: Array<Record<string, unknown>> }).workflows[0].steps, "steps untouched");
	eq((o.workflows[0].inputs as Record<string, unknown>).case, "DieselTruck", "inputs saved");
	eq(o.workflows[0].data, ["seed"], "data saved");
	// Without the option the same shape would point the workflow's steps at a graph of its own name.
	eq(((parse(setWorkflowShape(merged, "solve_case", shape)) as { workflows: Array<{ steps: Record<string, unknown> }> }).workflows[0].steps).dag, "solve_case");
});

// Layout v2, editable (2026-12-20, after #716 made it read-only): a v2 chain's stages are edited on the canvas and
// saved INSIDE the merged spec the scheduler echoes (yaml.safe_dump of header + workflows/*.yaml, as onboarding's is);
// the scheduler writes the changed workflow back into its own file (LumidOS #289). Stages here are onboarding's real
// shapes: Python nodes with ids, a measurement {module} last, flow-style inputs, a helper workflow beside them.
const MERGED = `name: onboarding
kind: agent
version: 0.2.34
modules:
- id: grade_case
  command: commands/grade_case.py:run
workflows:
- id: check_setup
  title: 0. Check my setup
  run: manual
  steps:
    python: check_setup
- id: solve_case
  title: 1. Solve a consulting case
  run: manual
  inputs:
    case: PremierOil
    question: Q4
    style: ''
  steps:
    workflows:
    - id: observe
      python: case_observe
      inputs: {case: '{{ args.case }}', question: '{{ args.question }}'}
    - id: hypothesize
      python: case_hypothesize
      inputs:
        work: '{{ steps.observe.work }}'
        style: '{{ args.style }}'
    - id: act
      python: case_act
      inputs:
        work: '{{ steps.observe.work }}'
      timeout_s: 900
    - id: analyze
      module: grade_case
      inputs:
        case: '{{ steps.observe.case }}'
        answer: '{{ steps.act.answer }}'
  feedback:
  - step: analyze
    metrics:
    - name: score
      better: higher
- id: bring_your_task
  title: Check a task of your own
  helper: true
  inputs:
    spec_json: ''
  steps:
    python: bring_your_task
workflow_order:
- check_setup
- solve_case
`;
type Doc = { workflows: Array<Record<string, unknown> & { id: string; steps: { workflows?: unknown[] } }> } & Record<string, unknown>;
const solve = () => readAppSpec(MERGED).workflows.find((w) => w.id === "solve_case")!;
// What Edit holds (stages with explicit needs, VariantSheet) and what Save sends (setWorkflowShape on the merged spec).
const editorStages = () => withNeeds(readShape(solve()).stages);
const saveStages = (stages: Stage[]) => setWorkflowShape(MERGED, "solve_case", { ...readShape(solve()), kind: "chain", stages });
const ids = (t: string) => ((parse(t) as Doc).workflows.find((w) => w.id === "solve_case")!.steps.workflows ?? []).map((x) => (typeof x === "string" ? x : (x as { id?: string; use?: string }).id ?? (x as { use?: string }).use));
// Every part of the spec but workflows[solve_case].steps is as it was.
function onlyStepsChanged(out: string) {
	const a = parse(MERGED) as Doc, b = parse(out) as Doc;
	const strip = (d: Doc) => ({ ...d, workflows: d.workflows.map((w) => (w.id === "solve_case" ? { ...w, steps: null } : w)) });
	eq(strip(b), strip(a), "everything but solve_case.steps");
}

check("v2 chain: unedited, Edit → spec hands the merged text back byte for byte", () => {
	const shape = readShape(solve());
	eq(shape.kind, "chain");
	eq(shape.stages.map((x) => x.use), ["observe", "hypothesize", "act", "analyze"]);
	eq(setWorkflowShape(MERGED, "solve_case", shape), MERGED, "as read");
	eq(saveStages(editorStages()), MERGED, "through the editor's form (explicit needs)");
	eq(stepsFile(shape), null, "a chain names no steps file, so Save writes none");
});
check("v2 chain: reorder changes only steps.workflows, and only by moving nodes", () => {
	const r = moveStage(editorStages(), "hypothesize", 1);
	eq(r.error, undefined); eq(r.dropped, [], "act reads observe only, so nothing is dropped");
	const out = saveStages(r.stages);
	eq(ids(out), ["observe", "act", "hypothesize", "analyze"]);
	onlyStepsChanged(out);
	ok(/inputs: \{ ?case: '\{\{ args\.case \}\}', question: '\{\{ args\.question \}\}' ?\}/.test(out), "an unmoved node keeps its flow style");
	ok(!/needs:/.test(out), "a line writes no needs");
	// Moved back: the same text again.
	eq(saveStages(moveStage(r.stages, "hypothesize", -1).stages), MERGED, "moved back = untouched");
});
// 2026-12-20 onboarding pass (shot 72): Act moved above Hypothesize with no word, since no reference broke.
check("v2 chain: a move says the new order and what the moved step may no longer see", () => {
	const st = editorStages();
	const up = moveWords(st, "act", -1, moveStage(st, "act", -1));
	eq(up, { text: "Act now runs before Hypothesize.", detail: "Both read work from Observe: if Hypothesize adds to it, Act won't see that now. Undo puts it back.", warn: true });
	// Moving Hypothesize down is the same move, said the same way.
	eq(moveWords(st, "hypothesize", 1, moveStage(st, "hypothesize", 1)), up);
	// A reference the move breaks: Analyze reads Act's answer.
	const r = moveStage(st, "analyze", -1);
	eq(r.dropped, ["analyze.answer"]);
	eq(moveWords(st, "analyze", -1, r)?.detail, "Analyze read answer from Act, which now runs after it, so answer uses its own default. Undo puts it back.");
	// Nothing shared, nothing broken: the order alone, no warning.
	const plain = withNeeds([{ use: "a", inputs: {} }, { use: "b", inputs: { x: "{{ args.x }}" } }]);
	eq(moveWords(plain, "b", -1, moveStage(plain, "b", -1)), { text: "B now runs before A.", detail: "Undo puts it back.", warn: false });
	// No move: an edge, or a refusal the caller says.
	eq([moveWords(st, "observe", -1, { dropped: [] }), moveWords(st, "act", -1, { dropped: [], error: "branch" })], [null, null]);
});
check("v2 chain: remove a stage, add a helper workflow as a stage, change a stage's inputs", () => {
	const rm = removeStage(editorStages(), "hypothesize");
	eq(rm.dropped, []);
	const out1 = saveStages(rm.stages);
	eq(ids(out1), ["observe", "act", "analyze"]); onlyStepsChanged(out1);

	const added = addNode(editorStages(), { use: "bring_your_task", inputs: {} }, { parent: "act", before: "analyze" });
	const out2 = saveStages(added);
	eq(ids(out2), ["observe", "hypothesize", "act", "bring_your_task", "analyze"]); onlyStepsChanged(out2);
	const nodes = (parse(out2) as Doc).workflows.find((w) => w.id === "solve_case")!.steps.workflows!;
	eq(nodes[3], "bring_your_task", "an existing workflow as a stage is its id");
	eq((nodes[4] as { needs?: unknown }).needs, undefined, "the line stays a line: no needs written");

	const wired = editorStages().map((x) => (x.use === "act" ? { ...x, inputs: { ...x.inputs, style: "{{ args.style }}" } } : x));
	const out3 = saveStages(wired);
	onlyStepsChanged(out3);
	eq(((parse(out3) as Doc).workflows.find((w) => w.id === "solve_case")!.steps.workflows![2] as { inputs: unknown }).inputs,
		{ work: "{{ steps.observe.work }}", style: "{{ args.style }}" });
	eq(ids(out3), ["observe", "hypothesize", "act", "analyze"]);
});
check("v2 chain: a move that would break a read drops it and says so; a branched graph refuses in words", () => {
	const r = moveStage(editorStages(), "observe", 1);
	eq(r.stages.map((x) => x.use), ["hypothesize", "observe", "act", "analyze"]);
	eq(r.dropped, ["hypothesize.work"]);
	const branched = editorStages().map((x) => (x.use === "act" ? { ...x, needs: ["observe"] } : x));
	const b = moveStage(branched, "analyze", -1);
	ok(!!b.error && /runs after/.test(b.error), "refused, in words");
	eq(b.stages, branched, "unchanged");
});
check("v2: Save never writes a file over a workflow's own file (ownFileRefusal)", () => {
	const wfIds = readAppSpec(MERGED).workflows.map((w) => w.id);
	const go = (kind: Parameters<typeof ownFileRefusal>[0]["kind"], paths: string[]) => ownFileRefusal({ wfId: "solve_case", kind, files: paths.map((path) => ({ path })), workflowIds: wfIds });
	eq(go("chain", []), null, "a chain's stages go in the spec");
	eq(go("chain", ["commands/solve_case_code.py", "workflows/solve_case_graph.yaml"]), null, "a new node's own files may go");
	eq(go("dag", []), OWN_FILE_WORDS, "a whole-workflow step graph would be workflows/solve_case.yaml");
	for (const p of ["workflows/solve_case.yaml", "./workflows/solve_case.yml", "workflows/check_setup.yaml", "workflows/bring_your_task.yaml"]) eq(go("chain", [p]), OWN_FILE_WORDS, p);
	ok(/^[^.]*\.$/.test(OWN_FILE_WORDS) || OWN_FILE_WORDS.split(". ").length === 1, "one sentence");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ workflow-shape: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
check("a workflow of steps keeps its measure steps through the shape editor", () => {
	const text = "name: lab\nworkflows:\n- id: prepare\n  steps: {python: prepare}\n- id: screen\n  steps:\n    workflows:\n    - prepare\n    - {module: owner/mlsys-research.simulate, inputs: {task: '9.2'}}\n    - {module: owner/mlsys-research.simulate, id: sim_b}\n";
	const w = readAppSpec(text).workflows.find((x) => x.id === "screen")!;
	const shape = readShape(w);
	eq(shape.stages.map((s) => [s.use, s.module ?? null]), [["prepare", null], ["simulate", "owner/mlsys-research.simulate"], ["sim_b", "owner/mlsys-research.simulate"]]);
	eq(shapeProblems(shape, readAppSpec(text), "screen"), [], "a measure step is not a missing workflow");
	const out = setWorkflowShape(text, "screen", { ...shape, stages: shape.stages.map((s) => (s.use === "simulate" ? { ...s, inputs: { task: "9.1" } } : s)) });
	eq(readAppSpec(out).workflows.find((x) => x.id === "screen")!.steps.workflows,
		["prepare", { module: "owner/mlsys-research.simulate", inputs: { task: "9.1" } }, { module: "owner/mlsys-research.simulate", id: "sim_b" }]);
});

check("an empty step graph takes service steps, and becoming a chain drops it", () => {
	eq([emptyStepGraph("# The steps of this workflow.\nops: []\n"), emptyStepGraph(""), emptyStepGraph("ops:\n- id: a\n  type: python\n"), emptyStepGraph("apiVersion: flowmesh/v1\nspec: {tasks: [{name: a}]}\n"), emptyStepGraph("ops: [")],
		[true, true, false, false, false]);
	const out = setWorkflowShape(SPEC, "graph", { ...readShape(wf("graph")), kind: "chain", stages: [{ use: "workload", inputs: { task: "{{ args.task }}" }, module: "o/mlsys-research.workload" }] });
	const g = readAppSpec(out).workflows.find((w) => w.id === "graph")!;
	eq(/steps:\s*\{/.test(out.slice(out.indexOf("id: graph"))), false, "the stages are written as a block, not on one line");
	eq([g.steps.dag, readShape(g).kind, g.steps.workflows], [undefined, "chain", [{ module: "o/mlsys-research.workload", inputs: { task: "{{ args.task }}" } }]]);
});

export const caseCount = checks.length;
