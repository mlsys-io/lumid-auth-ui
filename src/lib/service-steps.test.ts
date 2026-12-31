import { addServiceStep, addServiceSteps, andWords, suggestedSteps, stepsStillNeeded, stepFacts, wireWords, stageInputSource } from "./service-steps";
import type { MeasureService } from "./measure-service";
import type { FeedbackStep } from "./app-spec";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const svc = (id: string, inputs: Array<[string, unknown]>, metrics: string[], title = id): MeasureService => ({
	name: `a3f4/mlsys-research.${id}`, ref: `a3f4/mlsys-research.${id}`, title, about: "", by: "MLSys Research", reuse: "", knobs: [], stepsBefore: [],
	inputs: inputs.map(([name, start]) => ({ name, label: name, words: "", start })),
	metrics: metrics.map((name) => ({ name, better: "higher" as const })),
});
const WORKLOAD = svc("workload", [["task", 9.2], ["workload", "development"]], ["requests", "input_tokens_p99", "output_tokens_p99"], "Workload");
const HARDWARE = svc("hardware", [["task", 9.2], ["profile", "protocol-v1.21"]], ["gpu_memory_gib", "gpus"], "Hardware");
const COMPOSE = svc("compose", [["task", 9.2], ["base", "baseline"], ["overrides", {}], ["profile", "protocol-v1.21"], ["input_tokens_p99", undefined], ["output_tokens_p99", undefined]], ["fits_memory", "requests_that_fit"], "Compose");
const SIMULATE = svc("simulate", [["task", 9.2], ["base", "baseline"], ["overrides", {}], ["workload", "development"], ["profile", "protocol-v1.21"]], ["goodput_tok_s"], "Simulate");
const ALL = [WORKLOAD, HARDWARE, COMPOSE, SIMULATE];
const fb: FeedbackStep[] = [{ step: "simulate", module: SIMULATE.ref, inputs: { task: 9.2, base: "baseline", overrides: { "deployments.model": "llm-0.6b" }, workload: "development" }, metrics: [{ name: "goodput_tok_s", better: "higher" }] }];

check("the first step lifts its inputs into the workflow's, so an experiment varies them once", () => {
	const a = addServiceStep({ stages: [], inputs: [], feedback: fb }, WORKLOAD, ALL);
	eq(a.stages, [{ use: "workload", inputs: { task: "{{ args.task }}", workload: "{{ args.workload }}" }, module: WORKLOAD.ref }]);
	eq(a.inputs, [{ name: "task", value: "9.2" }, { name: "workload", value: "development" }], "defaults from the measurement");
	eq(a.feedback, null, "the measurement already takes both");
	eq(a.wires.map(wireWords), ["Task ← the workflow's input", "Workload ← the workflow's input"]);
});

check("a later step reads an earlier step's numbers by name; an input with no default is left out", () => {
	let cur = { stages: [] as ReturnType<typeof addServiceStep>["stages"], inputs: [] as Array<{ name: string; value: string }>, feedback: fb };
	for (const s of [WORKLOAD, HARDWARE]) { const a = addServiceStep(cur, s, ALL); cur = { ...cur, stages: a.stages, inputs: a.inputs, feedback: a.feedback ?? cur.feedback }; }
	eq(cur.inputs.map((i) => i.name), ["task", "workload", "profile"]);
	eq(cur.feedback[0].inputs?.profile, "protocol-v1.21", "the measurement now takes the profile, so a version's card reaches it");
	const c = addServiceStep(cur, COMPOSE, ALL);
	eq(c.stages[2].inputs, { task: "{{ args.task }}", base: "{{ args.base }}", overrides: "{{ args.overrides }}", profile: "{{ args.profile }}",
		input_tokens_p99: "{{ steps.workload.input_tokens_p99 }}", output_tokens_p99: "{{ steps.workload.output_tokens_p99 }}" });
	eq(c.inputs.find((i) => i.name === "overrides")?.value, JSON.stringify({ "deployments.model": "llm-0.6b" }), "compose sizes the design the measurement measures");
	eq(c.wires.filter((w) => w.from === "step").map(wireWords), ["Input tokens p99 ← Workload", "Output tokens p99 ← Workload"]);
	eq(addServiceStep({ stages: [], inputs: [], feedback: [] }, COMPOSE, ALL).stages[0].inputs.input_tokens_p99, undefined, "no earlier step, no default: the service's own");
});

check("the same service twice gets its own id; a workflow input already there is reused, not re-added", () => {
	const a = addServiceStep({ stages: [{ use: "workload", inputs: {}, module: WORKLOAD.ref }], inputs: [{ name: "task", value: "9.3" }, { name: "workload", value: "x" }], feedback: [] }, WORKLOAD, ALL);
	eq(a.stages[1].use, "workload_2");
	eq(a.inputs, [{ name: "task", value: "9.3" }, { name: "workload", value: "x" }]);
	eq([stageInputSource("{{ steps.w.x }}"), stageInputSource("{{args.x}}"), stageInputSource(8)], ["step", "input", "fixed"]);
});

check("a run's step strip: the service's first numbers, its own sentence, and steps not reached yet", () => {
	const stages = [{ use: "workload", inputs: {}, module: WORKLOAD.ref }, { use: "hardware", inputs: {}, module: HARDWARE.ref }, { use: "simulate", inputs: {}, module: SIMULATE.ref }];
	const rows = [
		{ loop: "workload", status: "done", metrics: { arrival_span_s: 3, input_tokens_p99: 8192, requests: 12, output_tokens_p99: 256, short_share: 0.5 }, measured_on: "development trace of task 9.2" },
		{ loop: "hardware", status: "reused", metrics: { gpus: 1, gpu_memory_gib: 16 } },
	];
	const f = stepFacts(stages, rows, ALL);
	eq(f.map((x) => [x.id, x.title, x.status]), [["workload", "Workload", "done"], ["hardware", "Hardware", "reused"], ["simulate", "Simulate", "waiting"]]);
	eq(f[0].numbers.map((n) => n.name), ["requests", "input_tokens_p99", "output_tokens_p99"]);
	eq(f[0].measuredOn, "development trace of task 9.2");
	eq(f[1].numbers.map((n) => n.name), ["gpu_memory_gib", "gpus"]);
	eq(stepFacts(stages, null, ALL).every((x) => x.status === "waiting"), true);
});

// "Step 3 too complex" (operator 2026-12-07): the measurement names its steps, one click adds them.
const SIM_SUGGESTS = { ...SIMULATE, stepsBefore: [WORKLOAD.name, HARDWARE.name, COMPOSE.name, "a3f4/mlsys-research.gone"] };
const WITH = [WORKLOAD, HARDWARE, COMPOSE, SIM_SUGGESTS];

check("a measurement's suggested steps: all of them on a bare workflow, only the missing ones after", () => {
	const none = suggestedSteps(fb, [], WITH);
	eq(none?.steps.map((s) => s.title), ["Workload", "Hardware", "Compose"], "an unknown name is skipped");
	eq(none?.missing.map((s) => s.title), ["Workload", "Hardware", "Compose"]);
	const one = suggestedSteps(fb, [{ use: "workload", inputs: {}, module: WORKLOAD.ref }], WITH);
	eq(one?.missing.map((s) => s.title), ["Hardware", "Compose"]);
	eq(suggestedSteps(fb, [{ use: "w", inputs: {}, module: WORKLOAD.ref }, { use: "h", inputs: {}, module: HARDWARE.ref }, { use: "c", inputs: {}, module: COMPOSE.ref }], WITH), null, "all there");
	eq(suggestedSteps(fb, [], ALL), null, "a service that suggests none");
	eq(andWords(["Hardware", "Compose"]), "Hardware and Compose");
	eq(andWords(["A", "B", "C"]), "A, B and C");
});

check("adding the suggested steps at once wires them as one by one would", () => {
	const all = addServiceSteps({ stages: [], inputs: [], feedback: fb }, [WORKLOAD, HARDWARE, COMPOSE], WITH);
	let cur = { stages: [] as ReturnType<typeof addServiceStep>["stages"], inputs: [] as Array<{ name: string; value: string }>, feedback: fb };
	for (const s of [WORKLOAD, HARDWARE, COMPOSE]) { const a = addServiceStep(cur, s, WITH); cur = { ...cur, stages: a.stages, inputs: a.inputs, feedback: a.feedback ?? cur.feedback }; }
	eq(all.stages, cur.stages);
	eq(all.inputs, cur.inputs);
	eq(all.feedback, cur.feedback, "the measurement takes the profile, so a GPU version reaches it");
	eq(all.stages[2].inputs.input_tokens_p99, "{{ steps.workload.input_tokens_p99 }}");
});

check("a measurement that needs steps is not created alone; a measurement with none is", () => {
	const needy = { ...SIMULATE, stepsBefore: [WORKLOAD.name, HARDWARE.name, COMPOSE.name] };
	const all = [WORKLOAD, HARDWARE, COMPOSE, needy];
	eq(stepsStillNeeded(fb, [], all), "its steps (Workload → Hardware → Compose)");
	eq(stepsStillNeeded(fb, [{ use: "workload", inputs: {}, module: WORKLOAD.ref }], all), null, "once one step is there the rest are offered, not required");
	eq(stepsStillNeeded(fb, [], ALL), null, "no steps_before declared");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ service-steps: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
