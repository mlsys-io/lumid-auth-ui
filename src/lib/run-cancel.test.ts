// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { cancelWords } from "./run-cancel";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${String(a)} !== ${String(b)}`); };

check("no request id cancels the whole workflow's run and says so", () => {
	const w = cancelWords(undefined, true);
	eq(w.armed, "Stop it?", "asks Stop it?");
	eq(w.title.includes("workflow's current run"), true, "title");
});
check("a waiting run is cancelled at once", () => {
	const w = cancelWords("rv:1", false);
	eq(w.done, "Cancelled this waiting run", "done");
	eq(w.title.includes("waiting"), true, "title");
});
check("a running run is stopping, not stopped; siblings go on; an in-flight step finishes", () => {
	const w = cancelWords("rv:1", true);
	eq(w.done, "Cancelling this run", "done");
	eq(w.detail.includes("other runs go on"), true, "siblings");
	eq(w.detail.includes("already measuring"), true, "in-flight step");
	eq(w.armed, "Cancel it?", "armed");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ run-cancel: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
