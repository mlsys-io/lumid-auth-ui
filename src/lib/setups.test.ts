import { serviceKnobAdditions, withLabels, setupChoices, setupArms, setupGridArms, setupQuestion, typedValue, defaultJudgedOn } from "./setups";
import { gridAsksWords, gridDescription, gridLabel, gridPairs, gridWarning, GRID_CAP } from "./setup-grid";
import type { MeasureService } from "./measure-service";
import type { FeedbackStep } from "./app-spec";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const SIM = "a3f4/mlsys-research.simulate";
const svc: MeasureService = {
	name: SIM, ref: SIM, title: "Simulate a design", about: "", by: "MLSys Research", inputs: [], metrics: [], reuse: "", stepsBefore: [],
	knobs: [
		{ name: "serving.max_concurrency", title: "Max concurrency", in: "overrides", values: [4, 8, 16, 32], about: "requests served at once" },
		{ name: "task", title: "Exercise", values: ["9.1", "9.2"] },
	],
};
const fb: FeedbackStep[] = [{ step: "simulate", module: SIM, inputs: { task: 9.2, base: "baseline", overrides: { "deployments.model": "llm-0.6b" } }, metrics: [{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }] }];

check("the service's knobs come first, in words; an input a knob covers is not offered raw", () => {
	const c = setupChoices(fb, [svc], ["base", "overrides", "task", "workload"]);
	eq(c.map((x) => [x.key, x.title, x.input, x.path ?? null]), [
		["overrides.serving.max_concurrency", "Max concurrency", "overrides", "serving.max_concurrency"],
		["task", "Exercise", "task", null],
		["base", c[2].title, "base", null],
		["workload", c[3].title, "workload", null],
	]);
	eq(c[0].values, ["4", "8", "16", "32"]);
	eq(c[0].base, { "deployments.model": "llm-0.6b" }, "the measurement's own overrides stay under the knob");
	eq(setupChoices([], [], ["city"]).map((x) => x.key), ["city"], "no service: its own inputs");
});

check("a service step's knobs are offered after the measurement's, once each", () => {
	const HW = "a3f4/mlsys-research.hardware";
	const hw: MeasureService = { ...svc, name: HW, ref: HW, title: "Hardware", knobs: [
		{ name: "profile", title: "GPU", values: ["protocol-v1.21", "protocol-v1.20"] },
		{ name: "task", title: "Exercise", values: ["9.1"] },
	] };
	const c = setupChoices(fb, [svc, hw], ["task", "profile"], [{ module: HW, inputs: { profile: "{{ args.profile }}" } }, { inputs: {} }]);
	eq(c.map((x) => x.key), ["overrides.serving.max_concurrency", "task", "profile"]);
	eq(c[2].values, ["protocol-v1.21", "protocol-v1.20"]);
	eq(c[1].values, ["9.1", "9.2"], "the first service to name a knob says its values");
});

check("a version of a knob writes the object input as JSON, not path=value text", () => {
	const [c] = setupChoices(fb, [svc], []);
	eq(setupArms(c, ["4", " 8 ", "8", ""]), [
		{ id: "max_concurrency_4", description: "Max concurrency = 4", overrides: { "deployments.model": "llm-0.6b", "serving.max_concurrency": 4 } },
		{ id: "max_concurrency_8", description: "Max concurrency = 8", overrides: { "deployments.model": "llm-0.6b", "serving.max_concurrency": 8 } },
	]);
	eq(setupArms({ key: "city", title: "City", input: "city", values: [] }, ["Paris", "Oslo"]).map((a) => [a.id, a.city]), [["city_paris", "Paris"], ["city_oslo", "Oslo"]]);
	eq([typedValue("true"), typedValue("0.85"), typedValue("llm-1.7b")], [true, 0.85, "llm-1.7b"]);
});

check("the question and what it's judged on are written for the reader", () => {
	eq(setupQuestion("Max concurrency", "goodput_tok_s", "higher").startsWith("Which max concurrency gives the most "), true);
	eq(setupQuestion("Model", "ttft_ms_p99", "lower").startsWith("Which model gives the lowest "), true);
	eq(setupQuestion("GPU", "goodput_tok_s", "higher").startsWith("Which GPU gives the most "), true, "an acronym stays");
	eq(setupQuestion("GPU memory share", "goodput_tok_s", "higher").startsWith("Which GPU memory share gives "), true);
	eq([defaultJudgedOn("goodput_tok_s", fb), defaultJudgedOn(undefined, fb), defaultJudgedOn("", [])], ["goodput_tok_s", "goodput_tok_s", ""]);
});

// Two settings as a grid (2026-12-14, operator: "so as GPU runs, at least covering 2d parameters").
const svc2: MeasureService = { ...svc, knobs: [...svc.knobs, { name: "deployments.model", title: "Model", in: "overrides", values: ["llm-0.6b", "llm-1.7b"] }] };

check("two settings: one version per combination, the first setting the outer loop", () => {
	const c = setupChoices(fb, [svc2], []);
	const conc = c.find((x) => x.key === "overrides.serving.max_concurrency")!, model = c.find((x) => x.key === "overrides.deployments.model")!, task = c.find((x) => x.key === "task")!;
	const arms = setupGridArms(conc, ["8", "16", " 16 "], model, ["llm-0.6b", "llm-1.7b"]);
	eq(arms.map((a) => a.id), ["max_concurrency_8_model_llm_0_6b", "max_concurrency_8_model_llm_1_7b", "max_concurrency_16_model_llm_0_6b", "max_concurrency_16_model_llm_1_7b"]);
	eq(arms[1].overrides, { "deployments.model": "llm-1.7b", "serving.max_concurrency": 8 }, "two knobs in one object input share it; the model knob beats the measurement's own model");
	eq(arms[0].description, "Max concurrency = 8 · Model = llm-0.6b");
	// The other way round, the base of the second knob must not undo the first knob's value.
	eq(setupGridArms(model, ["llm-1.7b"], conc, ["4"])[0].overrides, { "deployments.model": "llm-1.7b", "serving.max_concurrency": 4 });
	// A knob in an object and a plain input: each in its own place.
	const mixed = setupGridArms(conc, ["4", "8"], task, ["9.1", "9.2"]);
	eq(mixed.length, 4);
	eq([mixed[3].task, mixed[3].overrides], ["9.2", { "deployments.model": "llm-0.6b", "serving.max_concurrency": 8 }]);
	eq(setupGridArms(conc, ["4", "8"], conc, ["16"]).map((a) => a.id), ["max_concurrency_4", "max_concurrency_8"], "the same setting twice is one setting");
});

check("a measurement named by the spec's alias still offers its service's knobs", () => {
	const aliased: FeedbackStep[] = [{ ...fb[0], module: "simulate" }];
	eq(setupChoices(aliased, [svc2], []).map((x) => x.key), ["overrides.serving.max_concurrency", "task", "overrides.deployments.model"]);
	const other: MeasureService = { ...svc2, name: "b7/other-app.simulate", ref: "b7/other-app.simulate" };
	eq(setupChoices(aliased, [svc2, other], ["task"]).map((x) => x.key), ["task"], "two services by that id: none guessed");
});

check("grid version ids stay unique when the slug is cut", () => {
	const long = { key: "a_very_long_setting_name_for_testing", title: "A", input: "a_very_long_setting_name_for_testing", values: [] };
	const other = { key: "another_long_setting_name", title: "B", input: "another_long_setting_name", values: [] };
	const ids = setupGridArms(long, ["x"], other, ["1", "2", "3"]).map((a) => a.id);
	eq(new Set(ids).size, 3);
	eq(ids.every((id) => id.length <= 40), true);
});

check("a grid version's words: kept as name = value pairs, read back as a short label", () => {
	const d = gridDescription([["Max concurrency", "8"], ["Model", "llm-0.6b"]]);
	eq(gridPairs(d), [["Max concurrency", "8"], ["Model", "llm-0.6b"]]);
	eq(gridLabel(gridPairs(d)!), "Max concurrency 8 · model llm-0.6b");
	eq(gridLabel([["GPU", "protocol-v1.21"], ["GPU memory share", "0.8"]]), "GPU protocol-v1.21 · GPU memory share 0.8", "acronyms stay");
	eq([gridPairs("Max concurrency = 8"), gridPairs("Batching = on, 32 at once"), gridPairs("one · two")], [null, null, null], "one setting or free text is not a grid");
	eq(gridAsksWords({ title: "Max concurrency", values: ["4", "8"] }, { title: "Model", values: ["llm-0.6b", "llm-1.7b"] }), "4 · 8 max concurrency × llm-0.6b · llm-1.7b model");
	eq(setupQuestion("Max concurrency", "goodput_tok_s", "higher", "Model").startsWith("Which max concurrency and model give the most "), true);
});

check("past twelve combinations the form says the count and what a pass costs", () => {
	eq(GRID_CAP, 12);
	eq(gridWarning(12), null);
	eq(gridWarning(16)?.startsWith("16 combinations is a lot: that's 16 versions, so running each once is 16 runs."), true);
});

check("two settings with one title are told apart by where each comes from", () => {
	const svc = (name: string, title: string, k: string): MeasureService => ({ name, ref: name, title, about: "", by: "", inputs: [], metrics: [], reuse: "", stepsBefore: [],
		knobs: [{ name: k, title: "GPU", values: ["a"], in: "overrides" }] as never });
	const fb = [{ module: "a.real", inputs: {}, metrics: [] }, { module: "a.sim", inputs: {}, metrics: [] }] as unknown as FeedbackStep[];
	const out = setupChoices(fb, [svc("a.real", "Run on a real GPU", "gpu"), svc("a.sim", "Compose a design", "profile")], []);
	eq(out.map((c) => c.label), ["GPU (Run on a real GPU)", "GPU (Compose a design)"]);
	eq(out.map((c) => c.title), ["GPU", "GPU"], "descriptions keep the plain title");
	eq(setupChoices(fb.slice(0, 1), [svc("a.real", "Run on a real GPU", "gpu")], []).map((c) => c.label), [undefined], "a unique title gets no label");
});

check("Add versions offers a service's knobs (not workflow inputs) the first version doesn't set", () => {
	const c = setupChoices(fb, [svc], ["base", "task"]);
	const add = serviceKnobAdditions(c, ["task"]);
	eq(add.map((a) => [a.key, a.path]), [["overrides.serving.max_concurrency", ["overrides", "serving.max_concurrency"]]]);
	eq(serviceKnobAdditions(c, ["task", "overrides.serving.max_concurrency"]), [], "already set");
	eq(serviceKnobAdditions(setupChoices([], [], ["base"]), []), [], "plain workflow inputs stay with the inputs list");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ setups: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
