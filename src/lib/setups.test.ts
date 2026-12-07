import { setupChoices, setupArms, setupQuestion, typedValue, defaultJudgedOn } from "./setups";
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

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ setups: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
