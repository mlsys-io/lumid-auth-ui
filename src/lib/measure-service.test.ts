import { measureServices, serviceFeedback, serviceInputValue, serviceInputText, serviceMetricWords, makeServiceChatPrompt, serviceRefWords, reportsChips, calledWithWords, measurementSummaries, stageMeasuredOn } from "./measure-service";
import type { ModuleListItem } from "./modules";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what ? what + ": " : ""}expected ${e}, got ${a}`);
}

const listing: ModuleListItem[] = [
	{ name: "mlsys-simulator", kind: "instrument", about: "raw payloads" },
	{ name: "owner-1/mlsys-research.simulate", kind: "module", public: true, owner: "owner-1", app: "mlsys-research", app_title: "MLSys Research",
		title: "Simulate a design", about: "One serving design on the simulator.", share: "global",
		inputs: { task: "exercise id (default 9.2)", overrides: "a JSON object of path -> value" },
		metrics: [{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }] },
	{ name: "my-lab.trace_stats", kind: "module", inputs: { trace: "rows of requests" } },
	{ name: "other/app.private", kind: "module", owner: "other", public: false },
	{ name: "my-lab.broken", kind: "module", refused: "image not pinned" },
];

check("services: own modules first, then public ones; instruments, private and refused left out", () => {
	const s = measureServices("my-lab", listing);
	eq(s.map((x) => x.name), ["my-lab.trace_stats", "owner-1/mlsys-research.simulate"]);
	eq(s[0].ref, "trace_stats", "own: the id");
	eq(s[0].by, "this app");
	eq(s[1].ref, "owner-1/mlsys-research.simulate", "public: the full name");
	eq(s[1].by, "MLSys Research");
	eq(s[1].inputs.map((i) => [i.name, i.start]), [["task", 9.2], ["overrides", {}]]);
	eq(s[1].reuse.startsWith("Results are shared"), true);
	eq(measureServices("my-lab", null), []);
});

check("Simulate offered on a Lumid executor (kind service) is still a service to measure with", () => {
	const exec: ModuleListItem[] = [
		{ name: "mlsys-simulator", kind: "instrument" },
		{ name: "owner-1/mlsys-research.simulate", kind: "service", executor: "mlsys-simulator", setup: { job: "design" }, public: true, owner: "owner-1",
			app: "mlsys-research", app_title: "MLSys Research", title: "Simulate a design", share: "global", inputs: { task: "exercise id (default 9.2)" },
			metrics: [{ name: "goodput_tok_s", better: "higher" }] },
		{ name: "owner-1/mlsys-research.broken", kind: "service", public: true, owner: "owner-1", refused: "no such executor" },
	];
	const s = measureServices("my-lab", exec);
	eq(s.map((x) => [x.name, x.ref, x.by]), [["owner-1/mlsys-research.simulate", "owner-1/mlsys-research.simulate", "MLSys Research"]]);
	eq(serviceFeedback(s[0])[0].metrics, [{ name: "goodput_tok_s", better: "higher" }]);
	eq(measureServices("mlsys-research", [{ name: "mlsys-research.simulate", kind: "service", executor: "mlsys-simulator" }]).map((x) => [x.ref, x.by]), [["simulate", "this app"]], "the app's own service");
});

check("feedback comes from the service's declared metrics, never invented", () => {
	const [, sim] = measureServices("my-lab", listing);
	eq(serviceFeedback(sim), [{ step: "measure", service: "owner-1/mlsys-research.simulate", metrics: [{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }] }]);
	eq(serviceFeedback(measureServices("my-lab", listing)[0]), [], "no declared metrics → no feedback");
});

check("input fields: numbers stay numbers, JSON parses, empty is left out", () => {
	eq(serviceInputValue("9.1", 9.2), { value: 9.1 });
	eq(serviceInputValue("9.1", ""), { value: "9.1" }, "a text input keeps text");
	eq(serviceInputValue('{"serving.max_concurrency": 16}', {}), { value: { "serving.max_concurrency": 16 } });
	eq(serviceInputValue("{nope", {}).problem !== undefined, true);
	eq(serviceInputValue("   ", 0), {});
	eq(serviceInputValue("true", false), { value: true });
	eq(serviceInputText({}), "{}");
	eq(serviceInputText(""), "");
	eq(serviceInputText(9.2), "9.2");
});

check("the metrics in words", () => {
	eq(serviceMetricWords([{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }]),
		"Reports goodput_tok_s (higher is better) and ttft_ms_p99 (lower is better).");
	eq(serviceMetricWords([]).startsWith("It declares no metrics"), true);
});

check("ask the chat to register a service: what it measures, the base image, proposes for approval, runs nothing", () => {
	const p = makeServiceChatPrompt("My Serving Lab");
	for (const must of [/My Serving Lab/, /Ask me what it should measure/, /pinned by digest/, /metrics it reports/, /for my approval/, /Don't run anything/, /sha256:[0-9a-f]{64}/, /512 characters/]) if (!must.test(p)) throw new Error(`missing ${must}`);
	const q = makeServiceChatPrompt("My Serving Lab", { what: " the $ cost per 1k tokens from a GPU's hourly price and its tok/s ", metrics: [{ name: "usd_per_1k_tok", better: "lower" }, { name: " ", better: "higher" }] });
	if (!q.startsWith("Help me register a service for My Serving Lab: the $ cost per 1k tokens")) throw new Error(q.slice(0, 80));
	if (/Ask me what it should measure/.test(q)) throw new Error("a described service is not asked about again");
	if (!q.includes("It reports usd_per_1k_tok (lower is better).")) throw new Error("metrics");
	if (makeServiceChatPrompt("Lab", { what: "Counts tokens." }).includes("tokens..")) throw new Error("one full stop, not two");
});

check("a service's name in words never shows the owner's account id", () => {
	eq(serviceRefWords("a3f48236-ffe9-4fb9-9548-6e044d5cd9c7/mlsys-research.simulate"), "simulate, from mlsys-research");
	eq(serviceRefWords("my-lab.trace_stats"), "trace_stats, from my-lab");
	eq(serviceRefWords("mlsys-simulator"), "mlsys-simulator");
});

check("a measurement in words: what it reports (read-only), what it's called with", () => {
	eq(reportsChips([{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }, { name: " ", better: "higher" }]).map((c) => [c.label, c.better]),
		[["Goodput", "higher"], ["TTFT p99", "lower"]]);
	eq(calledWithWords({ task: 9.2, base: "baseline", overrides: {} }), "task 9.2 · base baseline · overrides —");
	eq(calledWithWords({ overrides: "serving.max_concurrency=8", seed: "" }), "overrides serving.max_concurrency=8 · seed —");
	// The panel's "Measured by" (operator: "where can I view the measurement? and its parameters?").
	eq(measurementSummaries([{ module: "a3f4/mlsys-research.simulate", inputs: { task: 9.2, workload: "development" }, gate: " meets_constraints >= 1 " }, { gate: "plain only" }]),
		[{ module: "a3f4/mlsys-research.simulate", by: serviceRefWords("a3f4/mlsys-research.simulate"), calledWith: "task 9.2 · workload development", gate: "meets_constraints >= 1" }]);
	eq(stageMeasuredOn({ stages: [{ loop: "x__steps" }, { loop: "simulate", measured_on: "MLSys simulator 1.24.0 · task 9.2" }] }), "MLSys simulator 1.24.0 · task 9.2");
	eq([stageMeasuredOn(null), stageMeasuredOn({ stages: "no" })], [null, null]);
	eq(calledWithWords({}), "the service's defaults");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ measure-service: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
