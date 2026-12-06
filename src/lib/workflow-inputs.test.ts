// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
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

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ workflow-inputs: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
