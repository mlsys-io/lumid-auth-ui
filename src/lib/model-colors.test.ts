// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { assignSlots, nextSlot, type SlotMap } from "./model-colors";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
/** The rule this replaces: colour = position in the sorted list of what is visible now. */
const oldColour = (visible: string[], m: string, n = 8) => Math.max(0, [...visible].sort().indexOf(m)) % n;

check("old rule: a model appearing shifts the others (the bug)", () => {
	eq(oldColour(["b", "c"], "c"), 1);
	eq(oldColour(["a", "b", "c"], "c"), 2, "c changed colour because a showed up");
});
check("a model keeps its slot when another appears, goes idle, or the window changes", () => {
	let s: SlotMap = assignSlots({}, ["glm", "kimi", "qwen"], 8);
	const before = { ...s };
	s = assignSlots(s, ["kimi", "qwen"], 8);
	eq(s, before, "glm idle: nothing moves");
	s = assignSlots(s, ["aaa-new", "kimi", "qwen"], 8);
	eq([s.glm, s.kimi, s.qwen], [before.glm, before.kimi, before.qwen], "a new model does not move old ones");
	eq(s["aaa-new"], 3, "the new one takes the next free slot");
});
check("order of arrival does not matter within one load; no repeats up to 8 models", () => {
	const names = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"];
	const a = assignSlots({}, names, 8), b = assignSlots({}, [...names].reverse(), 8);
	eq(a, b);
	eq(new Set(Object.values(a)).size, 8, "all eight distinct");
});
check("past 8 models the least-shared slot is reused, nothing already assigned changes", () => {
	const eight = assignSlots({}, ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"], 8);
	const nine = assignSlots(eight, ["zz9"], 8);
	eq(nine.zz9, 0);
	eq(nextSlot(nine, 8), 1, "next goes to the next least-used slot");
	for (const k of Object.keys(eight)) eq(nine[k], eight[k], k);
});
check("same object back when nothing is new", () => {
	const s = assignSlots({}, ["a"], 8);
	eq(assignSlots(s, ["a"], 8) === s, true);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
