// Typing a data set as a table, and the chat's "Use in the form" blocks. Run by scripts/test-workflow.mjs.
import { blankTable, parseTable, tableProblem, tableText } from "./data-table";
import { classifyDraftPiece } from "./draft-bus";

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
