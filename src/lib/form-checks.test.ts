// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
import { rowAfterEdit, suggestId, type VariantRow } from "./variant-form";
import { nodeIdFrom } from "./app-spec";
import { appNameFrom, newAppProblems } from "./new-app";
import { versionName } from "./compute";
import { rangeOf, valueProblem, limitProblem } from "./form-checks";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("a stated range is read", () => {
	eq(rangeOf("Max concurrent requests, range 1 to 64"), { min: 1, max: 64 });
	eq(rangeOf("1..64"), { min: 1, max: 64 });
	eq(rangeOf("between 0.1 and 0.95"), { min: 0.1, max: 0.95 });
	eq(rangeOf("protocol-v1.21 is an RTX 5080"), null);
	eq(rangeOf(undefined), null);
});
check("abc and 999 are refused with the allowed range; 12 is fine", () => {
	const about = "How many requests at once (range 1 to 64)";
	eq(valueProblem("Max concurrency", ["4", "8"], about, "abc"), 'Max concurrency takes a number from 1 to 64. "abc" isn\'t one.');
	eq(valueProblem("Max concurrency", ["4", "8"], about, "999"), "Max concurrency must be 1 to 64. 999 is outside that.");
	eq(valueProblem("Max concurrency", ["4", "8"], about, "2.5"), "Max concurrency takes a whole number from 1 to 64. 2.5 isn't one.");
	eq(valueProblem("Max concurrency", ["4", "8"], about, "12"), null);
});
check("text settings take anything; numeric ones with no range still take only numbers", () => {
	eq(valueProblem("Model", ["llm-0.6b", "llm-1.7b"], undefined, "llm-4b"), null);
	eq(valueProblem("Batch", ["4", "8"], undefined, "x")?.startsWith("Batch takes a number"), true);
	eq(valueProblem("Batch", ["4", "8"], undefined, ""), null);
});
check("a limit must be a number, said in a whole sentence", () => {
	eq(limitProblem("ttft_ms_p99", "abc"), 'A limit is a number, like 700. "abc" isn\'t one.');
	eq(limitProblem("ttft_ms_p99", ""), "Give the limit a number, like 700.");
	eq(limitProblem("ttft_ms_p99", "700"), null);
	eq(limitProblem("", ""), null);
	eq(limitProblem("", "5"), "Pick which number the limit is on.");
});

check("an id typed by hand is never changed by the title (Id simulate, then Title Simulate a serving design)", () => {
	const auto = (t: string) => (t.trim() ? nodeIdFrom(t, []).slice(0, 48) : suggestId("", []));
	let row: VariantRow = { id: "new_workflow", title: "", inputs: [] };
	row = rowAfterEdit(row, { ...row, id: "simulate" }, auto, true);
	for (const title of "Simulate a serving design".split("").map((_, i, a) => a.slice(0, i + 1).join(""))) row = rowAfterEdit(row, { ...row, title }, auto, true);
	eq(row.id, "simulate");
	eq(row.title, "Simulate a serving design");
});
check("with no hand-edited id the id still follows the title", () => {
	const auto = (t: string) => (t.trim() ? nodeIdFrom(t, []).slice(0, 48) : suggestId("", []));
	let row: VariantRow = { id: "new_workflow", title: "", inputs: [] };
	for (const title of ["S", "Si", "Sim"]) row = rowAfterEdit(row, { ...row, title }, auto, true);
	eq(row.id, "sim");
	// Clearing the id by hand and typing another one stops following.
	row = rowAfterEdit(row, { ...row, id: "my_sim" }, auto, true);
	row = rowAfterEdit(row, { ...row, title: "Sim two" }, auto, true);
	eq(row.id, "my_sim");
	// A version of a parent (follow = false) never follows.
	eq(rowAfterEdit({ id: "x_variant", title: "", inputs: [] }, { id: "x_variant", title: "T", inputs: [] }, auto, false).id, "x_variant");
});

check("a title in Chinese still gets a valid id; a blank one is asked for in words", () => {
	const id = appNameFrom("大模型推理实验室");
	eq(/^app-[a-z0-9]{6}$/.test(id), true, id);
	eq(appNameFrom("大模型推理实验室"), id);
	eq(appNameFrom("另一个标题") === id, false);
	eq(newAppProblems({ title: "大模型推理实验室", name: id, summary: "" }), []);
	eq(appNameFrom("LLM Serving Lab"), "llm-serving-lab");
	eq(appNameFrom("   "), "");
	eq(newAppProblems({ title: "x", name: "", summary: "" })[0], "Type an id: 3–64 lowercase letters, digits and hyphens, like my-lab.");
});

check("run card names keep their decimals and hyphens before a number", () => {
	eq(versionName("llm_0_6b"), "Llm 0.6B");
	eq(versionName("llm-0.6b"), "Llm-0.6B");
	eq(versionName("gb10_0_7"), "Gb10 0.7");
	eq(versionName("0.7"), "0.7");
	eq(versionName("RTX 5080 0.7"), "RTX 5080 0.7");
	eq(versionName("max_concurrency_4"), "Max concurrency 4");
	eq(versionName("llm_1_7b"), "Llm 1.7B");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ form-checks: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
