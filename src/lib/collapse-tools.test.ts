// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { collapseRepeatedTools } from "./collapse-tools";
import type { Block, ToolCall } from "@/components/chat/types";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown) {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const tool = (id: string, name: string, extra: Partial<ToolCall> = {}): Block => ({ kind: "tool", id, tool: { id, name, ok: true, ...extra } });
const text = (id: string): Block => ({ kind: "text", id, text: "x", done: true });
const yes = () => true;
const shape = (bs: Block[]) => bs.map((b) => (b.kind === "tool" ? `${b.tool.name}×${b.tool.repeat ?? 1}` : b.kind));

check("sixteen calls of two tools show as two rows with counts", () => {
	const bs = [...[1, 2, 3, 4].map((i) => tool(`c${i}`, "data_catalog")), ...Array.from({ length: 12 }, (_, i) => tool(`q${i}`, "data_query"))];
	eq(shape(collapseRepeatedTools(bs, yes)), ["data_catalog×4", "data_query×12"]);
});
check("only adjacent calls merge; text between keeps them apart", () => {
	eq(shape(collapseRepeatedTools([tool("a", "t"), text("m"), tool("b", "t")], yes)), ["t×1", "text", "t×1"]);
});
check("a failed call, a pending one, and one awaiting approval never merge", () => {
	eq(shape(collapseRepeatedTools([tool("a", "t"), tool("b", "t", { ok: false })], yes)), ["t×1", "t×1"]);
	eq(shape(collapseRepeatedTools([tool("a", "t"), tool("b", "t", { pending: true })], yes)), ["t×1", "t×1"]);
	eq(shape(collapseRepeatedTools([tool("a", "t"), tool("b", "t", { approvalRequired: true })], yes)), ["t×1", "t×1"]);
});
check("different summaries stay separate", () => {
	eq(shape(collapseRepeatedTools([tool("a", "t", { summary: "one" }), tool("b", "t", { summary: "two" })], yes)), ["t×1", "t×1"]);
});
check("canMerge can keep rich views and cards separate", () => {
	eq(shape(collapseRepeatedTools([tool("a", "Bash"), tool("b", "Bash")], (t) => t.name !== "Bash")), ["Bash×1", "Bash×1"]);
});
check("the first call's block is kept, and a sub-agent's children collapse too", () => {
	const out = collapseRepeatedTools([tool("a", "t"), tool("b", "t")], yes);
	eq(out[0].id, "a");
	const sub: Block = { kind: "subagent", id: "s", children: [tool("x", "u"), tool("y", "u")] } as unknown as Block;
	const r = collapseRepeatedTools([sub], yes)[0];
	eq(r.kind === "subagent" ? shape(r.children) : null, ["u×2"]);
});
check("does not change its input", () => {
	const bs = [tool("a", "t"), tool("b", "t")];
	collapseRepeatedTools(bs, yes);
	eq(shape(bs), ["t×1", "t×1"]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ collapse-tools: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
