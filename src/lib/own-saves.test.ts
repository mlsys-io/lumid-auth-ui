// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { OWN_PUSH_TTL_MS, commitOfResult, emptyOwnSaves, isOwnPush, sameCommit, saveEnded, saveStarted } from "./own-saves";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

const SHA = "6ec595d3a1b2c3d4e5f60718293a4b5c6d7e8f90";
const OTHER = "1234567890abcdef1234567890abcdef12345678";

check("a push while the app has a save in flight is the person's own", () => {
	const s = emptyOwnSaves();
	saveStarted(s, "onboarding");
	ok(isOwnPush(s, "onboarding", OTHER, 0), "in flight → own, whatever the sha");
	ok(!isOwnPush(s, "mlsys", OTHER, 0), "another app's push is not");
});
check("after the save, only the commit it answered with is own", () => {
	const s = emptyOwnSaves();
	saveStarted(s, "onboarding");
	saveEnded(s, "onboarding", SHA, 1000);
	ok(isOwnPush(s, "onboarding", SHA, 2000), "the save's own commit");
	ok(isOwnPush(s, "onboarding", SHA.slice(0, 7), 2000), "the same commit, short");
	ok(!isOwnPush(s, "onboarding", OTHER, 2000), "someone else's push after it still warns");
});
check("a save that pushed nothing leaves later pushes alone", () => {
	const s = emptyOwnSaves();
	saveStarted(s, "onboarding");
	saveEnded(s, "onboarding", null, 1000);
	ok(!isOwnPush(s, "onboarding", SHA, 1500), "no commit remembered");
	ok(s.inFlight.size === 0 && s.commits.size === 0, "nothing kept");
});
check("two saves at once: in flight until both end", () => {
	const s = emptyOwnSaves();
	saveStarted(s, "a"); saveStarted(s, "a");
	saveEnded(s, "a", null, 0);
	ok(isOwnPush(s, "a", OTHER, 0), "one still in flight");
	saveEnded(s, "a", null, 0);
	ok(!isOwnPush(s, "a", OTHER, 0), "both ended");
	saveEnded(s, "a", null, 0);
	ok(!s.inFlight.has("a"), "an extra end never goes negative");
});
check("a remembered commit expires", () => {
	const s = emptyOwnSaves();
	saveEnded(s, "a", SHA, 0);
	ok(isOwnPush(s, "a", SHA, OWN_PUSH_TTL_MS - 1), "within the window");
	ok(!isOwnPush(s, "a", SHA, OWN_PUSH_TTL_MS), "past it");
});
check("sameCommit needs 7+ characters and a prefix match", () => {
	ok(sameCommit(SHA, SHA.toUpperCase()), "case-insensitive");
	ok(!sameCommit(SHA, SHA.slice(0, 6)), "too short to tell");
	ok(!sameCommit(SHA, OTHER), "different commits");
});
check("commitOfResult reads data.git.sha only", () => {
	ok(commitOfResult({ ok: true, split: ["workflows/x.yaml"], sha: "merged", git: { sha: SHA, pushed: true } }) === SHA, "the pushed commit");
	ok(commitOfResult({ ok: true, sha: "merged" }) === null, "a spec sha is not a commit");
	ok(commitOfResult(undefined) === null, "no result");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ own-saves: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
