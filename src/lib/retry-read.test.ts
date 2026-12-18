// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
import { nextDelay, RETRY_DELAYS_MS } from "./retry-read";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// R16 (Xinyi 4): one failed read of the services' settings left the form with no knobs until a reload.
check("a failed read is tried again, a little later each time, then given up", () => {
	eq(RETRY_DELAYS_MS.length >= 2, true, "at least two more tries");
	eq(nextDelay(1), RETRY_DELAYS_MS[0]);
	eq(nextDelay(2), RETRY_DELAYS_MS[1]);
	eq(nextDelay(RETRY_DELAYS_MS.length), RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
	eq(nextDelay(RETRY_DELAYS_MS.length + 1), null);
	eq(nextDelay(0), null, "nothing failed yet");
});
check("each wait is longer than the last", () => {
	eq(RETRY_DELAYS_MS.every((d, i) => i === 0 || d > RETRY_DELAYS_MS[i - 1]), true);
});
check("a custom schedule is followed", () => {
	eq(nextDelay(1, [10]), 10);
	eq(nextDelay(2, [10]), null);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ retry-read: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
