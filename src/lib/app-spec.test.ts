import { parse as parseYaml } from "yaml";
import { readShape } from "./workflow-shape";
import { experimentsBlocking } from "./workflow-delete-words";
// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { readAppSpec, setGoal, setWorkflowGoal, setDashboard, DEFAULT_TILES, addData, dataIdFrom, updateData, removeData, addWorkflows, setWorkflowNode, addNode, renameNode, moveNode, removeNode, setFeedback, removeExperiment, nodeIdFrom, chainStages, addVersions, parseNewVersions, versionInputs, versionIds, versionTemplate, specEntryLine } from "./app-spec";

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

const V2 = `# MLSys Research — the simple scheme
name: mlsys-research
title: MLSys Research
compute: {site: office}
workflows:
  - id: simulate          # the simulator
    title: Simulate
    run: manual
    steps: {python: simulate}
    inputs: {task: "9.2"}
    feedback:
      - step: simulator
        metrics: [{name: objective, better: higher, target: 1}]
  - id: coach
    helper: true
    steps: {python: coach}
nodes:
  - {id: real_gpu, title: On a real GPU, parent: simulate}
`;
const LEGACY = `name: quant-research
display_name: Quant Research
loops:
- name: backtest
  schedule: 5 */2 * * *
  engine: {type: command, module: backtest, site: home}
  metrics: {primary: real_tape_rate}
- name: send_universe_refresh_fast
  scope: operator
  schedule: '*/10 * * * *'
- name: kol_score_fleet
  schedule: '@trigger'
  engine: {type: lumilake, workflow: kol_score, hardware: {gpu_memory: 16Gi}}
`;


const EXP = `name: quant-research
workflows:
  - id: data_check
    steps: {python: data_check}
    inputs: {spec: "@baseline:m", min_coverage: "90"}
  - id: bar_backtest
    steps: {python: bar_backtest}
    inputs: {spec: "@baseline:m", eval_start: "2021-01-04"}
  - id: screen
    steps: {workflows: [data_check, bar_backtest]}
experiments:
  - id: strategy_search   # the funnel
    workflow: screen
    versions:
      - id: baseline_m
        about: momentum
        inputs: {spec: {signal: "lag(ret_231, 21)"}}
  - id: old_style
    workflow: screen
    arms: [{id: a}]
`;
check("data: a new app's empty list takes its first entry as a block; entries read back in full", () => {
	const base = "name: lab\n# keep\ndata: []\nworkflows: []\n";
	const out = addData(base, { id: "mlsys_exercises", source: "path:data/sets/mlsys_exercises.json", description: "The three exercises", copied_from: "mlsys-research/data/seed/templates.json" });
	eq(/data:\s*\[/.test(out), false, "block list");
	eq(readAppSpec(out).dataEntries, [{ id: "mlsys_exercises", source: "path:data/sets/mlsys_exercises.json", description: "The three exercises", copied_from: "mlsys-research/data/seed/templates.json" }], "full entry");
	eq(readAppSpec(out).data, ["mlsys_exercises"], "ids too");
	eq(out.includes("# keep"), true, "comments kept");
	throws(() => addData(out, { id: "mlsys_exercises" }), /already/);
	throws(() => addData(base, { id: "Bad Id" }), /can't be a data id/);
	eq(dataIdFrom("MLSys exercises (v1.21)", ["mlsys_exercises_v1_21"]), "mlsys_exercises_v1_21_2", "unique id from a name");
	eq(readAppSpec("data: [cases_v1, {id: x, source: 'repo:a/b'}]\n").dataEntries, [{ id: "cases_v1" }, { id: "x", source: "repo:a/b" }], "short and long forms");
});

check("data: an entry's description can change, a short entry grows a map, and an entry can go", () => {
	const t = "data:\n  - id: a\n    source: path:data/sets/a.json\n  - b\n";
	const t2 = updateData(t, "a", { description: "Exercises" });
	eq(readAppSpec(t2).dataEntries[0], { id: "a", source: "path:data/sets/a.json", description: "Exercises" }, "described");
	eq(readAppSpec(updateData(t2, "a", { description: "" })).dataEntries[0], { id: "a", source: "path:data/sets/a.json" }, "cleared");
	eq(readAppSpec(updateData(t, "b", { description: "Short form" })).dataEntries[1], { id: "b", description: "Short form" }, "short form becomes a map");
	eq(readAppSpec(removeData(t, "a")).dataEntries, [{ id: "b" }], "removed");
	throws(() => removeData(t, "zzz"), /no data called/);
});

check("goal: a sentence first, then made measurable; round-trips; removable", () => {
	const base = "name: lab\n# keep me\nworkflows: []\n";
	eq(readAppSpec(base).goal, null, "no goal yet");
	const g1 = setGoal(base, { statement: "Find the fastest serving design" });
	eq(readAppSpec(g1).goal, { statement: "Find the fastest serving design" }, "sentence only");
	const g2 = setGoal(g1, { statement: "Most goodput within TTFT", metric: "goodput_tok_s", better: "higher", limits: [{ metric: "ttft_ms_p99", op: "<=", value: 2000 }], target: 25 });
	eq(readAppSpec(g2).goal, { statement: "Most goodput within TTFT", metric: "goodput_tok_s", better: "higher", limits: [{ metric: "ttft_ms_p99", op: "<=", value: 2000 }], target: 25 }, "measurable");
	eq(g2.includes("# keep me"), true, "comments kept");
	eq(readAppSpec(setGoal(g2, null)).goal, null, "removed");
	eq(readAppSpec("goal: just words\n").goal, { statement: "just words" }, "a bare string is a statement");
	eq(readAppSpec("goal: {statement: x, limits: [{metric: m, op: '~', value: 1}, {metric: n, value: nope}]}\n").goal, { statement: "x" }, "bad limits dropped");
});

check("goal on a workflow: written by addWorkflows, read back, changed and removed", () => {
	const starter = "name: x\nworkflows: []\n";
	const out = addWorkflows(starter, [{ id: "umbrella", steps: { dag: "workflows/umbrella.yaml" },
		goal: { statement: "Do I need an umbrella in Singapore today?", metric: "rain_prob", better: "lower", limits: [{ metric: "rain_prob", op: "<=", value: 1 }] } }]);
	const g = readAppSpec(out).workflows[0].goal;
	eq(g?.statement, "Do I need an umbrella in Singapore today?");
	eq([g?.metric, g?.better, g?.limits?.[0]?.op], ["rain_prob", "lower", "<="]);
	eq(readAppSpec(out).goal, null, "the app itself gets no goal");
	const changed = setWorkflowGoal(out, "umbrella", { statement: "Umbrella or not" });
	eq(readAppSpec(changed).workflows[0].goal?.statement, "Umbrella or not");
	eq(readAppSpec(setWorkflowGoal(changed, "umbrella", null)).workflows[0].goal, undefined);
	throws(() => setWorkflowGoal(out, "nope", null), /no workflow/);
});
check("dashboard: default when unset; saved order and pinned metric tiles round-trip; junk dropped", () => {
	eq(readAppSpec("name: a\n").dashboard, null, "unset");
	const out = setDashboard("name: a\n", [{ tile: "week" }, { tile: "metric", experiment: "serve_9_2", metric: "goodput_tok_s" }, { tile: "goal" }]);
	eq(readAppSpec(out).dashboard, [{ tile: "week" }, { tile: "metric", experiment: "serve_9_2", metric: "goodput_tok_s" }, { tile: "goal" }], "round-trip");
	eq(readAppSpec("dashboard: [best, nonsense, {tile: metric}]\n").dashboard, [{ tile: "best" }], "junk dropped");
	eq(DEFAULT_TILES.map((t) => t.tile), ["goal", "best", "needs", "week"], "default order");
});

check("a new app's `workflows: []` opens as a block list on the first add", () => {
	const starter = "name: my-lab\ntitle: My Lab\nworkflows: []\nexperiments: []\n";
	const out = addWorkflows(starter, [{ id: "simulate", steps: { python: "simulate" } }]);
	eq(/workflows:\s*\[/.test(out), false, `not a flow list: ${out}`);
	eq(/workflows:\n\s*- id: simulate/.test(out), true, "a block entry");
	eq(readAppSpec(out).workflows.map((w) => w.id), ["simulate"], "reads back");
	eq(/experiments: \[\]/.test(out), true, "other empty lists untouched");
});

check("versions: a chain's inputs are every stage's", () => {
	eq(versionInputs(readAppSpec(EXP), "screen").sort(), ["eval_start", "min_coverage", "spec"]);
	eq(versionIds(EXP, "strategy_search"), ["baseline_m"]);
	eq(versionIds(EXP, "old_style"), ["a"]);
});
check("versions: the template is the first version, renamed", () => {
	const t = versionTemplate(EXP, "strategy_search");
	const r = parseNewVersions(t, ["baseline_m"], ["spec"]);
	eq([r.problems, r.versions.map((v) => v.id), r.versions[0].inputs], [[], ["baseline_m_2"], { spec: { signal: "lag(ret_231, 21)" } }]);
});
check("versions: parse says every problem in words", () => {
	const r = parseNewVersions(`- {id: mom_6_1, about: six-month, inputs: {spec: {signal: x}}}
- {id: baseline_m, inputs: {spec: {}}}
- {id: Bad Id}
- {id: typo, inputs: {spce: {}}}
- {id: flat, spec: {}}`, ["baseline_m"], ["spec", "eval_start"]);
	eq(r.versions.map((v) => v.id), ["mom_6_1"]);
	eq(r.problems.length, 4);
	eq(/already a version/.test(r.problems[0]) && /lower-case/.test(r.problems[1]) && /spce isn't an input/.test(r.problems[2]) && /under inputs/.test(r.problems[3]), true);
	eq(parseNewVersions("{id: one, inputs: {spec: {}}}", [], ["spec"]).versions.length, 1);
	eq(parseNewVersions("", [], []).problems.length, 1);
	eq(/valid YAML/.test(parseNewVersions("- {id: [", [], []).problems[0]), true);
});
check("versions: a title (the name people read) is kept and written", () => {
	const r = parseNewVersions("- {id: mom_6_1, title: Six-month momentum, about: x, inputs: {spec: {}}}", [], ["spec"]);
	eq([r.problems, r.versions[0].title], [[], "Six-month momentum"]);
	const out = addVersions(EXP, "strategy_search", r.versions);
	eq(/- id: mom_6_1\n\s+title: Six-month momentum\n\s+about: x/.test(out), true);
});
check("versions: added after the last one, comments kept", () => {
	const out = addVersions(EXP, "strategy_search", [{ id: "mom_6_1", about: "six-month", inputs: { spec: { signal: "lag(ret_105, 21)" } } }]);
	eq(out.includes("# the funnel"), true);
	eq(versionIds(out, "strategy_search"), ["baseline_m", "mom_6_1"]);
	throws(() => addVersions(out, "strategy_search", [{ id: "mom_6_1", inputs: {} }]), /already a version/);
	throws(() => addVersions(EXP, "old_style", [{ id: "a", inputs: {} }]), /already a version/);
	throws(() => addVersions(EXP, "old_style", [{ id: "b", inputs: { id: "x" } }]), /can't be a setting/);
	throws(() => addVersions(EXP, "nope", [{ id: "b", inputs: {} }]), /no experiment/);
});

check("versions: added to an experiment that lists arms (what New experiment writes), in the entries' own shape", () => {
	const src = "experiments:\n  - id: made_here\n    workflow: simulate\n    arms:\n      - id: task_4\n        description: Task = 4\n        task: \"4\"\n";
	const out = addVersions(src, "made_here", [{ id: "task_64", title: "Task 64", about: "bigger", inputs: { task: "64" } }]);
	eq(versionIds(out, "made_here"), ["task_4", "task_64"]);
	eq(/\n\s+- id: task_64\n\s+title: Task 64\n\s+description: bigger\n\s+task: "?64"?/.test(out), true, out);
	eq(out.includes("versions:"), false, "no second list is started");
});

check("reads the simple scheme", () => {
	const sp = readAppSpec(V2);
	eq(sp.title, "MLSys Research");
	eq(sp.workflows.map((w) => w.id), ["simulate", "coach"]);
	const sim = sp.workflows[0];
	eq([sim.title, sim.run, sim.steps, sim.legacy], ["Simulate", "manual", { python: "simulate" }, false]);
	eq(sim.feedback, [{ step: "simulator", metrics: [{ name: "objective", better: "higher", target: 1 }] }]);
	eq(sp.workflows[1].helper, true);
	eq(sp.nodes, [{ id: "real_gpu", title: "On a real GPU", parent: "simulate" }]);
});
check("reads the older loops scheme into the same shape", () => {
	const sp = readAppSpec(LEGACY);
	eq(sp.title, "Quant Research");
	const [bt, ref, kol] = sp.workflows;
	eq([bt.id, bt.run, bt.steps, bt.compute, bt.primary, bt.legacy], ["backtest", "5 */2 * * *", { python: "backtest" }, { site: "home" }, "real_tape_rate", true]);
	eq(ref.helper, true); // scope: operator is housekeeping
	eq([kol.run, kol.steps, kol.compute], ["manual", { dag: "kol_score" }, { gpu: "16Gi" }]);
});
check("never throws on junk", () => { eq(readAppSpec("::: [").workflows, []); eq(readAppSpec("").nodes, []); });

check("add a variant in a new node: run manual, comments kept", () => {
	const out = addWorkflows(V2, [{ id: "sandbox", parent: "simulate", node: "sandbox_node", steps: { python: "sandbox" }, compute: { site: "home", gpu: "24Gi" },
		feedback: [{ step: "simulator", metrics: [{ name: "objective", better: "higher" }] }, { step: "sandbox", metrics: [{ name: "ttft_p99_ms", better: "lower" }] }] }],
		{ id: "sandbox_node", title: "Sandbox", parent: "simulate" });
	if (!out.includes("# the simulator") || !out.includes("# MLSys Research")) throw new Error("comments lost");
	const sp = readAppSpec(out);
	const sb = sp.workflows.find((w) => w.id === "sandbox")!;
	eq([sb.parent, sb.node, sb.run, sb.compute, sb.feedback.length], ["simulate", "sandbox_node", "manual", { site: "home", gpu: "24Gi" }, 2]);
	eq(sp.nodes.map((n) => n.id), ["real_gpu", "sandbox_node"]);
});
check("add refuses bad ids, duplicates and unknown parents", () => {
	throws(() => addWorkflows(V2, [{ id: "Bad Id", steps: {} }]), /can't be a workflow id/);
	throws(() => addWorkflows(V2, [{ id: "simulate", steps: {} }]), /already a workflow/);
	throws(() => addWorkflows(V2, [{ id: "x", parent: "ghost", steps: {} }]), /no workflow "ghost"/);
});
check("add works on an older spec too (lands under workflows:)", () => {
	const out = addWorkflows(LEGACY, [{ id: "backtest_short", parent: "backtest", steps: { python: "backtest" } }]);
	eq(readAppSpec(out).workflows.map((w) => w.id), ["backtest", "send_universe_refresh_fast", "kol_score_fleet", "backtest_short"]);
});
check("move into a node, back out, and on an older loop", () => {
	let out = setWorkflowNode(V2, "coach", "real_gpu");
	eq(readAppSpec(out).workflows[1].node, "real_gpu");
	out = setWorkflowNode(out, "coach", null);
	eq(readAppSpec(out).workflows[1].node, undefined);
	throws(() => setWorkflowNode(V2, "coach", "ghost"), /No node/);
	const leg = addNode(LEGACY, "Sweeps", "backtest");
	eq(readAppSpec(setWorkflowNode(leg.text, "kol_score_fleet", leg.id)).workflows[2].node, "sweeps");
});
check("nodes: add (unique id), rename, move (no cycles), remove (members move up)", () => {
	eq(nodeIdFrom("On a real GPU", ["on_a_real_gpu"]), "on_a_real_gpu_2");
	eq(nodeIdFrom("GPU GPU serving: SLO-aware autoscaling deployment", []), "gpu_serving_slo_aware_autoscaling", "cut between words, a doubled word once");
	eq(nodeIdFrom("x".repeat(60), []).length, 40, "one long word is still cut");
	eq(nodeIdFrom("top 1 1", []), "top_1_1", "repeated numbers stay");
	eq(nodeIdFrom("!!", []), "node");
	const a = addNode(V2, "Tuned", "real_gpu");
	let out = renameNode(a.text, "real_gpu", "Sandbox");
	eq(readAppSpec(out).nodes.find((n) => n.id === "real_gpu")?.title, "Sandbox");
	throws(() => moveNode(out, "real_gpu", a.id), /inside itself/);
	out = setWorkflowNode(out, "coach", a.id);
	out = removeNode(out, a.id);
	const sp = readAppSpec(out);
	eq(sp.nodes.map((n) => n.id), ["real_gpu"]);
	eq(sp.workflows.find((w) => w.id === "coach")?.node, "real_gpu"); // moved up to the removed node's parent node
	out = removeNode(out, "real_gpu");
	eq(readAppSpec(out).workflows.find((w) => w.id === "coach")?.node, undefined); // parent was a workflow: directly under it
});
check("feedback edits replace the steps", () => {
	const out = setFeedback(V2, "simulate", [{ step: "simulator", metrics: [{ name: "objective", better: "higher", target: 2 }] }, { step: "sandbox", metrics: [{ name: "ttft_p99_ms", better: "lower" }] }]);
	const fb = readAppSpec(out).workflows[0].feedback;
	eq([fb.length, fb[0].metrics[0].target, fb[1].metrics[0].better], [2, 2, "lower"]);
	eq(readAppSpec(setFeedback(V2, "simulate", [])).workflows[0].feedback, []);
});

check("feedback gates: read, written, and edited in place with comments kept", () => {
	const text = V2.replace(`      - step: simulator
        metrics: [{name: objective, better: higher, target: 1}]`, `      - step: simulator   # cheap first
        metrics: [{name: objective, better: higher, target: 1}]
        gate: " objective >= 1 "
      - {step: sandbox, metrics: [{name: ttft_p99_ms, better: lower}], gate: ""}`);
	const fb = readAppSpec(text).workflows[0].feedback;
	eq(fb.map((f) => f.gate), ["objective >= 1", undefined], "gates read (trimmed; empty is none)");
	// Change one gate, add one, keep the step's comment and the metrics' flow style.
	let out = setFeedback(text, "simulate", [{ ...fb[0], gate: "objective >= 2" }, { ...fb[1], gate: "ttft_p99_ms < 2000" }]);
	eq(readAppSpec(out).workflows[0].feedback.map((f) => f.gate), ["objective >= 2", "ttft_p99_ms < 2000"]);
	if (!/- step: simulator +# cheap first/.test(out)) throw new Error(`step comment lost:\n${out}`);
	if (!/metrics: \[ ?\{ ?name: objective, better: higher, target: 1 ?\} ?\]/.test(out)) throw new Error(`metrics style lost:\n${out}`);
	if (!out.includes("# the simulator")) throw new Error("workflow comment lost");
	// Clearing a gate removes the key; a dropped step goes; a new step is written whole.
	out = setFeedback(out, "simulate", [{ ...fb[0], gate: "" }, { step: "holdout", metrics: [{ name: "score", better: "higher" }], gate: "score > 0" }]);
	const after = readAppSpec(out).workflows[0].feedback;
	eq(after.map((f) => [f.step, f.gate ?? null]), [["simulator", null], ["holdout", "score > 0"]]);
	if (/gate: objective/.test(out)) throw new Error("cleared gate still written");
	// A new workflow carries its gates.
	const added = addWorkflows(V2, [{ id: "screen", steps: { workflows: ["simulate"] }, feedback: [{ step: "simulate", metrics: [{ name: "objective", better: "higher" }], gate: "objective > 0" }] }]);
	eq(readAppSpec(added).workflows.find((w) => w.id === "screen")?.feedback[0].gate, "objective > 0");
});

check("chains: reads steps.workflows (ids and {use, inputs})", () => {
	const text = V2.replace("nodes:", `  - id: chain_x
    steps:
      workflows:
        - simulate
        - {use: coach, inputs: {days: 7}}
        - {inputs: {lost: 1}}   # no workflow named: dropped
nodes:`);
	const w = readAppSpec(text).workflows.find((x) => x.id === "chain_x")!;
	eq(w.steps, { workflows: ["simulate", { use: "coach", inputs: { days: 7 } }] });
	eq(chainStages(w.steps), [{ use: "simulate", inputs: {} }, { use: "coach", inputs: { days: 7 } }]);
	eq(w.run, "manual");
});
check("chains: addWorkflows writes steps.workflows, run manual, comments kept", () => {
	const out = addWorkflows(V2, [{
		id: "sim_then_coach", title: "Simulate, then coach",
		steps: { workflows: ["simulate", { use: "coach", inputs: { days: 7 } }, { use: "simulate", inputs: {} }] },
		feedback: [{ step: "simulator", metrics: [{ name: "objective", better: "higher" }] }],
	}]);
	if (!out.includes("# the simulator") || !out.includes("# MLSys Research")) throw new Error("comments lost");
	const w = readAppSpec(out).workflows.find((x) => x.id === "sim_then_coach")!;
	// A stage with no changed inputs is written as its bare id.
	eq([w.run, w.steps, w.feedback.length], ["manual", { workflows: ["simulate", { use: "coach", inputs: { days: 7 } }, "simulate"] }, 1]);
	if (!/workflows:\n\s+- simulate\n\s+- use: coach\n\s+inputs:\n\s+days: 7/.test(out)) throw new Error(`unexpected YAML:\n${out}`);
});
check("chains: refuses an unknown stage, itself, and an empty chain", () => {
	throws(() => addWorkflows(V2, [{ id: "c", steps: { workflows: ["ghost"] } }]), /no workflow "ghost" to chain/);
	throws(() => addWorkflows(V2, [{ id: "c", steps: { workflows: ["simulate", "c"] } }]), /stage of itself/);
	throws(() => addWorkflows(V2, [{ id: "c", steps: { workflows: [] } }]), /at least one step/);
	// A stage may be a workflow added earlier in the same batch.
	const out = addWorkflows(V2, [{ id: "a", steps: { python: "a" } }, { id: "c", steps: { workflows: ["a", "simulate"] } }]);
	eq(readAppSpec(out).workflows.find((x) => x.id === "c")!.steps, { workflows: ["a", "simulate"] });
});

check("specEntryLine finds a workflow's entry in either scheme", () => {
	const spec = [
		"name: mbb",            // 1
		"loops:",               // 2
		"  - name: interview",  // 3
		"    schedule: manual", // 4
		"  - description: scores a case", // 5
		"    name: case_eval    # older apps put the key second", // 6
		"workflows:",           // 7
		"  - id: \"simulate\"",  // 8
		"    run: manual",      // 9
	].join("\n");
	eq(specEntryLine(spec, "interview"), 3);
	eq(specEntryLine(spec, "case_eval"), 5, "the list item that holds it");
	eq(specEntryLine(spec, "simulate"), 8, "quoted id");
	eq(specEntryLine(spec, "mbb"), 1, "a top-level name is still a line, never a crash");
	eq(specEntryLine(spec, "ghost"), null);
	eq(specEntryLine(spec, ""), null);
	eq(specEntryLine(spec, "inter"), null, "no prefix match");
	eq(specEntryLine("loops:\n  - name: a.b\n", "a.b"), 2, "dots are literal");
	eq(specEntryLine("loops:\n  - name: axb\n", "a.b"), null);
});

check("a service step: steps.module and its inputs are read, and the shape says module", () => {
	const text = "name: lab\nworkflows:\n- id: simulate\n  run: manual\n  steps:\n    module: owner/mlsys-research.simulate\n    inputs: {task: '9.2', overrides: {serving.max_concurrency: 16}}\n  feedback:\n  - step: measure\n    service: owner/mlsys-research.simulate\n    metrics: [{name: goodput_tok_s, better: higher}]\n";
	const wf = readAppSpec(text).workflows[0];
	eq(wf.steps, { module: "owner/mlsys-research.simulate", inputs: { task: "9.2", overrides: { "serving.max_concurrency": 16 } } });
	eq(wf.feedback[0].service, "owner/mlsys-research.simulate");
	eq(readShape(wf).kind, "module");
});

check("the spec reader keeps op / Python / graph steps and every step's settings (GPU check's Ask step, 2026-12-09)", () => {
	const text = `workflows:
  - id: gpu_check
    steps:
      workflows:
        - module: o/mlsys-research.workload
          inputs: {task: "{{ args.task }}"}
        - {module: o/mlsys-research.hardware, needs: [], retries: 1, timeout_s: 60}
        - id: ask
          op: {op: LLMChatOp, messages: [{role: user, content: ""}], config: {model: qwen3.8-27b}}
          needs: [simulate]
          on_failure: continue
        - {id: tidy, python: tidy, needs: [workload]}
        - {id: stats, dag: trace_stats}
        - {use: other, on_failure: skip}
`;
	const w = readAppSpec(text).workflows[0];
	const st = chainStages(w.steps);
	eq(st.map((x) => x.use), ["workload", "hardware", "ask", "tidy", "stats", "other"]);
	eq(st[1].needs, []); eq(st[1].retries, 1); eq(st[1].timeout_s, 60);
	eq(st[2].op, { op: "LLMChatOp", messages: [{ role: "user", content: "" }], config: { model: "qwen3.8-27b" } });
	eq(st[2].needs, ["simulate"]); eq(st[2].on_failure, "continue");
	eq(st[3].python, "tidy"); eq(st[4].dag, "trace_stats"); eq(st[5].on_failure, "skip");
	eq(st[0].needs ?? null, null, "an old chain node stays without needs");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ app-spec: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
check("setFeedback writes and edits a measurement (module + inputs) in place", () => {
	const m = { step: "simulate", metrics: [{ name: "goodput_tok_s", better: "higher" as const }], gate: "meets_constraints >= 1", module: "owner/mlsys-research.simulate", inputs: { task: "9.2", seed: "{{ prev.seed }}" } };
	const out = setFeedback(V2, "simulate", [m]);
	const fb = readAppSpec(out).workflows.find((w) => w.id === "simulate")!.feedback;
	if (JSON.stringify(fb) !== JSON.stringify([m])) throw new Error(JSON.stringify(fb));
	const out2 = setFeedback(out, "simulate", [{ ...m, inputs: { task: "9.1" } }]);
	const fb2 = readAppSpec(out2).workflows.find((w) => w.id === "simulate")!.feedback[0];
	if (JSON.stringify(fb2.inputs) !== JSON.stringify({ task: "9.1" }) || fb2.module !== m.module) throw new Error(JSON.stringify(fb2));
	const out3 = setFeedback(out2, "simulate", [{ step: "simulate", metrics: m.metrics }]);
	if (/module:|inputs:\s*\{?\s*task/.test(out3.split("feedback:")[1] ?? "")) throw new Error("a step that no longer measures keeps no module or inputs");
	// No `step:` written: named after the service.
	const bare = readAppSpec("name: x\nworkflows:\n- id: w\n  steps: {}\n  feedback:\n  - module: o/a.trace_stats\n    metrics: []\n").workflows[0].feedback[0];
	if (bare.step !== "trace_stats" || bare.module !== "o/a.trace_stats") throw new Error(JSON.stringify(bare));
});

check("removeExperiment takes one experiment out of the spec, by id (2026-12-07)", () => {
	const text = "workflows:\n- id: sim\n  steps: {}\nexperiments:\n# the GPU question\n- id: gpu\n  workflow: sim\n- id: batch\n  workflow: sim\n";
	const out = removeExperiment(text, "gpu");
	eq((parseYaml(out).experiments as Array<{ id: string }>).map((e) => e.id), ["batch"]);
	eq(readAppSpec(out).workflows.map((w) => w.id), ["sim"], "the workflow stays");
	let threw = false; try { removeExperiment(text, "nope"); } catch { threw = true; }
	eq(threw, true, "an unknown id is an error, not a silent no-op");
});

check("a workflow delete refused for its experiments names them, so Studio can ask once more", () => {
	eq(experimentsBlocking(new Error("Experiment 'new_workflow_profile_kk8y' runs on this workflow; archive or move it first (or delete with ?force=1 to drop it too)")), ["new_workflow_profile_kk8y"]);
	eq(experimentsBlocking(new Error("Experiments 'a', 'b' run on this workflow; archive or move it first")), ["a", "b"]);
	eq(experimentsBlocking(new Error("Chain 'x' runs this workflow as a stage")), null);
});

export const caseCount = checks.length;
