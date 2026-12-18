// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
import { rowAfterEdit, suggestId, type VariantRow } from "./variant-form";
import { nodeIdFrom } from "./app-spec";
import { appNameFrom, newAppProblems } from "./new-app";
import { versionName } from "./compute";
import { placeHoverCard } from "./workflow-dag";
import { plainCause } from "./activity";
import { triageFailure } from "./failure-triage";
import { heightTicks } from "./goal-landscape";
import { rangeOf, valueProblem, limitProblem, knobRule } from "./form-checks";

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
// R16 (Tao 16, Yang 3): the knob's own words were "(9.2 and 9.3: 1 to 64; 9.1 is fixed at 1)" and the exercise
// numbers were read as the range, so 12 and 24 were refused with "must be 9.2 to 9.3".
check("exercise numbers in the description are labels, not a range", () => {
	const about = "requests served at once (9.2 and 9.3: 1 to 64; 9.1 is fixed at 1)";
	eq(rangeOf(about), { min: 1, max: 64 });
	eq(rangeOf("applies to exercises 9.2 to 9.3 only"), null);
	eq(rangeOf("exercises 9.2 to 9.3: range 1 to 64"), { min: 1, max: 64 });
	eq(rangeOf("tasks 9.2 and 9.3"), null);
	const t = (v: string) => valueProblem("Max concurrency", ["4", "8", "16", "32"], about, v);
	eq([t("12"), t("24"), t("1"), t("64")], [null, null, null, null]);
	eq(t("0"), "Max concurrency must be 1 to 64. 0 is outside that.");
	eq(t("65"), "Max concurrency must be 1 to 64. 65 is outside that.");
	eq(t("2.5"), "Max concurrency takes a whole number from 1 to 64. 2.5 isn't one.");
	eq(t("abc"), 'Max concurrency takes a number from 1 to 64. "abc" isn\'t one.');
});
check("a declared min/max/integer wins over the prose and the suggested values", () => {
	const rule = knobRule({ min: 1, max: 64, integer: true });
	const v = (t: string) => valueProblem("Max concurrency", ["4", "8"], "9.2 to 9.3", t, rule);
	eq([v("12"), v("24")], [null, null]);
	eq(v("0"), "Max concurrency must be 1 to 64. 0 is outside that.");
	eq(v("65"), "Max concurrency must be 1 to 64. 65 is outside that.");
	eq(v("1.5"), "Max concurrency takes a whole number from 1 to 64. 1.5 isn't one.");
	eq(knobRule({}), undefined);
	// Declared on a setting whose suggested values are not numbers: still a number.
	eq(valueProblem("Depth", [], undefined, "x", { min: 0, max: 3 }), 'Depth takes a number from 0 to 3. "x" isn\'t one.');
	eq(valueProblem("Depth", [], undefined, "2.5", { min: 0, max: 3 }), null);
	eq(valueProblem("Depth", [], undefined, "-1", { min: 0 }), "Depth must be at least 0. -1 is outside that.");
});
check("a strict setting takes only its listed values; a loose one still takes any text", () => {
	const models = ["llm-0.6b", "llm-1.7b", "llm-4b"];
	eq(valueProblem("Model", models, undefined, "abc", { strict: true }), 'Model takes one of llm-0.6b, llm-1.7b, llm-4b. "abc" isn\'t one.');
	eq(valueProblem("Model", models, undefined, "llm-4b", { strict: true }), null);
	eq(valueProblem("Model", models, undefined, "abc"), null);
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

check("a node's hover card stays inside the canvas, never over the form beside it", () => {
	const view = { w: 1400, h: 800 };
	// Canvas 0–700, the form 700–1400: a node near the canvas's right edge puts its card to its LEFT.
	const node = { left: 560, right: 640, top: 100, bottom: 140 };
	const p = placeHoverCard(node, { left: 0, right: 700 }, view, { w: 256 });
	eq(p.side, "left");
	eq(p.left + 256 <= 700, true);
	// No room either side: under it, clamped inside the canvas.
	const q = placeHoverCard({ left: 250, right: 330, top: 100, bottom: 140 }, { left: 0, right: 400 }, view, { w: 256 });
	eq(q.side, "below");
	eq(q.left + 256 <= 400 && q.left >= 8, true);
	// Room on the right inside the canvas: beside it, as before.
	eq(placeHoverCard({ left: 20, right: 100, top: 10, bottom: 50 }, { left: 0, right: 700 }, view, { w: 256 }).side, "right");
	// No canvas known: the viewport, as before.
	eq(placeHoverCard({ left: 20, right: 100, top: 10, bottom: 50 }, null, view, { w: 256 }).side, "right");
});

check("a failure reason keeps its key part when the run's answer asks for more room", () => {
	const reason = "Stage 5 (gpu_run) failed: the server rejected the request (GB10) because gpu_memory_utilization 0.7 is above the 0.5 this machine allows for a shared GPU";
	eq(plainCause(reason).endsWith("…"), true, plainCause(reason));
	eq(plainCause(reason, 400).includes("0.5 this machine allows"), true, plainCause(reason, 400));
	// The default stays short everywhere else, and one call never leaks its limit into the next.
	eq(plainCause(reason, 400) === plainCause(reason), false);
	eq(plainCause(reason).length <= 100, true);
});

check("Diagnose in chat names the run and quotes the whole error", () => {
	const err = `${"x".repeat(150)} the server rejected gpu_memory_utilization 0.7: the limit on GB10 is 0.5`;
	const ask = triageFailure(err, "lab", "gpu_run", "20261215T113235Z").cta!.ask!;
	eq(ask.includes("the limit on GB10 is 0.5"), true);
	eq(ask.includes("run 20261215T113235Z of gpu_run"), true, ask);
	eq(ask.includes("the last run"), false);
	eq(triageFailure(err, "lab", "gpu_run").cta!.ask!.includes("the latest run of gpu_run"), true);
});

check("the height axis never repeats one number; equal values give one tick", () => {
	eq(heightTicks(22.4, 22.4, "higher"), [{ t: 0.5, v: 22.4, text: "22.4" }]);
	eq(heightTicks(0, 30, "higher").map((x) => x.text), ["0", "10", "20", "30"]);
	eq(heightTicks(0, 30, "lower").map((x) => x.text), ["30", "20", "10", "0"]);
	// A span too small for the figures collapses to the distinct ones.
	eq(heightTicks(22.4, 22.4004, "higher").map((x) => x.text), ["22.4"]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ form-checks: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
