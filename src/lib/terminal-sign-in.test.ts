// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { cleanSignInCode, plainMachine } from "./terminal-sign-in";

function eq(actual: unknown, expected: unknown, what: string) {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const checks: { name: string; run: () => void }[] = [
	{ name: "sign-in code: however it is typed", run: () => {
		for (const v of ["BCDF-GHJK", "bcdf-ghjk", " bcdf ghjk ", "BCDFGHJK"]) eq(cleanSignInCode(v), "BCDF-GHJK", v);
	} },
	{ name: "sign-in code: anything else is none", run: () => {
		for (const v of [null, undefined, "", "BCDF", "BCDF-GHJA", "BCDF-GHJKL", "../../user", "BCDF%2FGHJK"]) eq(cleanSignInCode(v), null, String(v));
	} },
	{ name: "sign-in computer name: one plain line", run: () => {
		eq(plainMachine("box\u202e\n1"), "box1", "control characters");
		eq(plainMachine("x".repeat(99)).length, 60, "length");
		eq(plainMachine("  "), "a computer without a name", "empty");
		eq(plainMachine(7), "a computer without a name", "not text");
	} },
];
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ terminal-sign-in: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
