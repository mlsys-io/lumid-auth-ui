// Typing a data set as a table, and the chat's "Use in the form" blocks. Run by scripts/test-workflow.mjs.
import { blankTable, parseTable, tableProblem, tableText } from "./data-table";
import { classifyDraftPiece } from "./draft-bus";
import { syncDataSteps } from "./variant-form";
import { inferCompute } from "./compute-infer";
import { triageFailure } from "./failure-triage";
import { parse as parseYaml } from "yaml";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}

check("a CSV round-trips through the table, quotes and all", () => {
	const t = parseTable("x.csv", 'task,objective,limit_ms\n9.1,"max goodput, low ttft",2000\n');
	eq(t, { cols: ["task", "objective", "limit_ms"], rows: [["9.1", "max goodput, low ttft", "2000"]] });
	eq(tableText("x.csv", t!), 'task,objective,limit_ms\n9.1,"max goodput, low ttft",2000\n');
});
check("JSON lists become tables; numbers stay numbers; blank rows drop", () => {
	const t = parseTable("x.json", '[{"task":"9.1","limit_ms":2000}]')!;
	eq(t, { cols: ["task", "limit_ms"], rows: [["9.1", "2000"]] });
	eq(JSON.parse(tableText("x.json", { cols: t.cols, rows: [...t.rows, ["", ""]] })), [{ task: 9.1, limit_ms: 2000 }]);
	eq(tableText("x.jsonl", { cols: ["a"], rows: [["1"], ["x"]] }), '{"a":1}\n{"a":"x"}\n');
});
check("nested JSON stays text; an empty file is a blank table", () => {
	eq(parseTable("x.json", '[{"a":{"b":1}}]'), null);
	eq(parseTable("x.json", '{"a":1}'), null);
	eq(parseTable("x.json", "[]"), blankTable());
	eq(parseTable("x.csv", ""), blankTable());
});
check("columns need names, and different ones", () => {
	eq(tableProblem(blankTable()), "Name at least one column.");
	eq(tableProblem({ cols: ["a", ""], rows: [] }), "Every column needs a name (or remove the empty one).");
	eq(tableProblem({ cols: ["a", "a"], rows: [] }), 'Two columns are called "a".');
	eq(tableProblem({ cols: ["a", "b"], rows: [] }), null);
});
check("chat blocks: python → code, a steps file → steps, the workflow's fields → fields", () => {
	eq(classifyDraftPiece("import json\ndef run(): pass", "python").kind, "code");
	eq(classifyDraftPiece("ops:\n  - id: load\n    op: read_table\n", "yaml").kind, "steps");
	const f = classifyDraftPiece("title: Simulate\ndata: [exercises]\nfeedback:\n  - step: simulate\n    metrics:\n      - {name: goodput_tok_s, better: higher}\n      - {name: ttft_ms_p99, better: lower}\n", "yaml");
	eq(f, { kind: "fields", fields: { title: "Simulate", data: ["exercises"], feedback: [{ step: "simulate", metrics: [{ name: "goodput_tok_s", better: "higher" }, { name: "ttft_ms_p99", better: "lower" }] }] } });
	const bare = classifyDraftPiece("feedback:\n  - {name: acc, better: higher}\n", "yaml");
	eq(bare, { kind: "fields", fields: { feedback: [{ step: "score", metrics: [{ name: "acc", better: "higher" }] }] } });
	eq(classifyDraftPiece("- a\n- b", "yaml").kind, "unknown");
});

check("picked data becomes start steps; unpicking removes only what it added", () => {
	const ids = (t: string) => ((parseYaml(t) as { ops: Array<{ id: string; op: string }> }).ops ?? []).map((o) => `${o.id}:${o.op}`);
	const base = "# steps\nops:\n  - id: decide\n    op: LLMChatOp\n";
	const a = syncDataSteps(base, [
		{ id: "exercises", source: "path:data/sets/exercises.csv", rows: [{ task: 9.1 }] },
		{ id: "kol-tweets", source: "warehouse:lumid-data/kol.tweets" },
	], []);
	eq(ids(a.text), ["exercises:DataOp", "kol_tweets:DataRetrievalOp", "decide:LLMChatOp"]);
	eq(a.added, ["exercises", "kol_tweets"]);
	eq(a.text.includes("# steps"), true, "comments kept");
	eq(a.text.includes("SELECT * FROM kol.tweets LIMIT 1000"), true);
	eq((parseYaml(a.text) as { ops: Array<{ data?: unknown[] }> }).ops[0].data, ['{"task":9.1}'], "DataOp rows are JSON strings (Lumilake takes list[str])");
	const tpl = (t: string) => ((parseYaml(t) as { ops: Array<{ data_spec: { template: string } }> }).ops[0].data_spec.template);
	eq(tpl(syncDataSteps("ops: []\n", [{ id: "kol", source: "warehouse:lumid-data/kol.*" }], []).text).includes("table_schema = 'kol'"), true, "schema wildcard lists its tables");
	eq(tpl(syncDataSteps("ops: []\n", [{ id: "all", source: "warehouse:lumid-data/*" }], []).text).includes("information_schema.tables ORDER BY 1, 2"), true, "whole warehouse lists everything");
	const b = syncDataSteps(a.text, [{ id: "exercises", source: "path:data/sets/exercises.csv" }], a.added);
	eq(ids(b.text), ["exercises:DataOp", "decide:LLMChatOp"]);
	eq(b.added, ["exercises"]);
	// a step the person (or the chat) already wrote with that id is left alone, and never removed
	const own = "ops:\n  - id: exercises\n    op: LambdaOp\n";
	const c = syncDataSteps(own, [{ id: "exercises" }], []);
	eq(ids(c.text), ["exercises:LambdaOp"]);
	eq(ids(syncDataSteps(c.text, [], c.added).text), ["exercises:LambdaOp"]);
});

check("Auto compute: model steps need no GPU, GPU Python gets one, FlowMesh keeps its ask", () => {
	eq(inferCompute("ops:\n  - {id: a, op: LambdaOp, code: 'def f(i): return 1'}\n  - {id: b, op: LLMChatOp}\n", "steps").gpu, "");
	eq(inferCompute("ops:\n  - {id: a, op: LambdaOp, code: 'def f(i): return 1'}\n  - {id: b, op: LLMChatOp}\n", "steps").why.includes("1 model step served"), true);
	eq(inferCompute("ops:\n  - id: t\n    op: LambdaOp\n    code: |\n      import torch\n      def f(i): return torch.zeros(1)\n", "steps").gpu, "24Gi");
	eq(inferCompute("from vllm import LLM\nLLM('Qwen/Qwen2.5-14B')", "code").gpu, "48Gi");
	eq(inferCompute("tasks:\n  - id: train\n    resources: {hardware: {gpu: {memory: 80Gi}}}\n", "steps"), { gpu: "80Gi", why: "its FlowMesh step train asks for a GPU" });
	eq(inferCompute("ops: []\n", "steps").why, "no steps yet");
});

check("failure triage: a refused credential is not a model hiccup", () => {
	const pat = "ComputeError: no PAT-shaped credential found. Lumilake needs an lm_pat_live_* token; set but not PAT-shaped: ['LUMID_PAT', 'LUMID_LLM_GATEWAY_TOKEN'].";
	eq(triageFailure(pat).kind, "auth");
	eq(triageFailure("upstream returned 401 Unauthorized").kind, "auth");
	eq(triageFailure("LLM gateway returned 503").kind, "llm_backend");
	eq(triageFailure("http.client.IncompleteRead(0 bytes read)").kind, "llm_backend");
	eq(triageFailure("KeyError: 'LUMID_LLM_MODEL'").kind === "llm_backend", false, "a variable name is not an LLM failure");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`FAIL data-table: ${c.name}\n  ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
