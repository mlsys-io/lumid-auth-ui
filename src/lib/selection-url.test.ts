// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
import { selectionQuery, selectionFromQuery, picksFromQuery, experimentHref, compareBackHref } from "./selection-url";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("the open experiment or version is an address and back", () => {
	eq(selectionQuery("exp:e1"), { exp: "e1", version: null });
	eq(selectionQuery("ver:e1:c4"), { exp: "e1", version: "c4" });
	eq(selectionQuery("wf:sim"), { exp: null, version: null });
	eq(selectionQuery(null), { exp: null, version: null });
	eq(selectionFromQuery("e1", null), "exp:e1");
	eq(selectionFromQuery("e1", "c4"), "ver:e1:c4");
	eq(selectionFromQuery(null), null);
	eq(experimentHref("my-lab", "e 1", "c4"), "/studio/apps/my-lab?exp=e%201&version=c4");
});
check("ticks round-trip through the address", () => {
	eq(picksFromQuery("e1:a,e1:b"), [{ exp: "e1", version: "a" }, { exp: "e1", version: "b" }]);
	eq(picksFromQuery(""), []);
	eq(picksFromQuery("junk,:x,y:"), []);
});
check("Compare's back link returns to the experiment with its ticks", () => {
	const v = (exp: string, version: string) => ({ kind: "version" as const, exp, version });
	eq(compareBackHref("lab", [v("e1", "a"), v("e1", "b")]), "/studio/apps/lab?exp=e1&pick=e1:a,e1:b");
	eq(compareBackHref("lab", [v("e1", "a"), v("e2", "b")]), "/studio/apps/lab?view=list&pick=e1:a,e2:b");
	eq(compareBackHref("lab", [{ kind: "run", loop: "sim", ts: "1" }]), "/studio/apps/lab");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ selection-url: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
