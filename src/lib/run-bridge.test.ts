// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { runChanged, anyInFlight, RUN_CHANGE_SCOPES } from "./run-bridge";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("a new run or a state change refreshes; a progress tick does not", () => {
	eq(runChanged(undefined, { state: "running" }), true);
	eq(runChanged({ state: "queued" }, { state: "running" }), true);
	eq(runChanged({ state: "running" }, { state: "running" }), false);
	eq(runChanged({ state: "running" }, { state: "succeeded" }), true);
});
check("in flight: running or queued runs", () => {
	eq(anyInFlight([{ state: "succeeded" }, { state: "Running" }]), true);
	eq(anyInFlight([{ state: "succeeded" }, { state: "failed" }]), false);
	eq(anyInFlight(null), false);
});
check("the scopes cover experiments and workflow rows", () => {
	eq(RUN_CHANGE_SCOPES.includes("experiments") && RUN_CHANGE_SCOPES.includes("workflows"), true);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ run-bridge: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
