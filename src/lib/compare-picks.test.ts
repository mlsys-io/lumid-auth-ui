import { loadPicks, savePicks, startPicks } from "./compare-picks";

// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("ticks kept for an experiment come back when its panel is opened again", () => {
	savePicks("a1", "e1", ["c4", "c8"]);
	eq(loadPicks("a1", "e1"), ["c4", "c8"]);
	eq(startPicks("a1", "e1", undefined, () => true, 5), ["c4", "c8"]);
});
check("another experiment or another app does not see them", () => {
	savePicks("a1", "e1", ["c4"]);
	eq(loadPicks("a1", "e2"), []);
	eq(loadPicks("a2", "e1"), []);
});
check("the address wins when it names ticks", () => {
	savePicks("a1", "e1", ["old"]);
	eq(startPicks("a1", "e1", ["new1", "new2"], () => true, 5), ["new1", "new2"]);
});
check("a kept tick for a version that is gone is dropped, and the cap holds", () => {
	savePicks("a1", "e1", ["a", "gone", "b", "c"]);
	eq(startPicks("a1", "e1", undefined, (id) => id !== "gone", 2), ["a", "b"]);
});
check("an empty save forgets; storage that throws still works from memory", () => {
	savePicks("a1", "e9", ["x"]);
	savePicks("a1", "e9", []);
	eq(loadPicks("a1", "e9"), []);
	const real = (globalThis as { sessionStorage?: unknown }).sessionStorage;
	(globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
	try { savePicks("a1", "e10", ["m"]); eq(loadPicks("a1", "e10"), ["m"]); } finally { (globalThis as { sessionStorage?: unknown }).sessionStorage = real; }
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ compare-picks: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
