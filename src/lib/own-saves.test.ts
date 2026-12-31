// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { OWN_PUSH_TTL_MS, commitOfResult, emptyOwnSaves, filesOfResult, isOwnPush, ownCommitFiles, sameCommit, saveEnded, saveStarted } from "./own-saves";
// What follows a Studio save on a git-backed install (2026-12-20 onboarding pass, item 6): the sync nobody announces,
// and the versions listed before the experiments list catches up.
import { emptyGit, headFromGitRead, reduceGit, settleSync, syncDetail, syncWords } from "./claude-code";
import { PENDING_VERSION_TTL_MS, notePending, pendingVersionsWords, prunePending, savedVersionsToast, withPendingVersions, type PendingStore } from "./pending-versions";
import { versionsOf, versionsToRun } from "./research-map";
import type { MeExperiment } from "@/api/me";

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
check("a save remembers the files it wrote, so a sync that names only them is its own echo", () => {
	const s = emptyOwnSaves();
	saveStarted(s, "onboarding");
	// app_file_write's result (2026-12-21: experiments/evolve_case.yaml, commit e4cf30b…).
	const data = { files: [{ path: "experiments/evolve_case.yaml" }, { path: "experiments/evolve_case.yaml" }], git: { sha: SHA } };
	saveEnded(s, "onboarding", commitOfResult(data), 1000, filesOfResult(data));
	ok(JSON.stringify(ownCommitFiles(s, "onboarding", SHA.slice(0, 8), 2000)) === JSON.stringify(["experiments/evolve_case.yaml"]), "its files, once each");
	ok(ownCommitFiles(s, "onboarding", OTHER, 2000) === null, "another commit");
	ok(ownCommitFiles(s, "onboarding", SHA, 1000 + OWN_PUSH_TTL_MS + 1) === null, "forgotten after the TTL");
	ok(JSON.stringify(filesOfResult({ split: ["a.yaml", "b.yaml"] })) === JSON.stringify(["a.yaml", "b.yaml"]), "a split save");
	ok(JSON.stringify(filesOfResult({ path: "x.yaml" })) === JSON.stringify(["x.yaml"]), "one path");
	ok(filesOfResult(null).length === 0 && filesOfResult({ files: [{}] }).length === 0, "none said");
	saveEnded(s, "mlsys", SHA, 1000);
	ok(ownCommitFiles(s, "mlsys", SHA, 1500) === null, "a save that said no files");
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

const push = { app: "onboarding", ref: "refs/heads/main", sha: SHA, pushed_at: "2026-12-20T12:10:00Z", client: "git", sync: "pending" as const };
check("a pending sync settles from GET /me/apps/:app/git, and only then re-reads", () => {
	const pending = reduceGit(emptyGit(), push);
	ok(pending.sync === "pending", "the push frame says pending");
	ok(syncWords("pending") === "updating your app…", "the badge says what is going on");
	ok(/saved in git/.test(syncDetail("pending") || "") && /installed app/.test(syncDetail("pending") || ""), "the tooltip says what is saved and what is still copying");
	const still = settleSync(pending, headFromGitRead({ ...push, sync: "pending" }));
	ok(still.state === pending && !still.refresh, "still pending: nothing changes");
	const done = settleSync(pending, headFromGitRead({ ...push, sync: "synced", tag: null }));
	ok(done.state.sync === "synced" && done.refresh, "synced: the badge clears and the page reads the copy again");
	ok(done.state.heads.main.sha === SHA && done.state.heads.main.client === "git", "the head kept");
	const conflict = settleSync(pending, headFromGitRead({ ...push, sync: "conflict" }));
	ok(conflict.state.sync === "conflict" && !conflict.refresh, "a conflict is said, nothing re-read");
	const older = settleSync(pending, headFromGitRead({ ...push, sha: OTHER, pushed_at: "2026-12-20T11:00:00Z", sync: "synced" }));
	ok(older.state === pending, "an older head never settles a newer push");
	ok(settleSync(reduceGit(emptyGit(), { ...push, sync: "synced" }), headFromGitRead(push)).refresh === false, "nothing pending: nothing to do");
	ok(headFromGitRead(null) === null && headFromGitRead({ app: "x" }) === null, "junk is no head");
});

const evolve = (over: Partial<MeExperiment> = {}): MeExperiment => ({
	id: "evolve_case", hypothesis: "", kind: "arms", status: "active", criteria_met: false, n_results: 6,
	arms: [{ id: "current", title: "As it is" }, { id: "structured", title: "Strict structure" }],
	variants: { current: { n: 3, mean: 77.07 }, structured: { n: 3, mean: 85.4 } }, ...over,
} as MeExperiment);
check("a saved version is listed at once, can't be run until the copy lands, and leaves when the list has it", () => {
	const store: PendingStore = new Map();
	notePending(store, "onboarding", "evolve_case", [{ id: "answer_first", title: "Answer first", inputs: { style: "Lead with the answer." } }], 1000);
	const e = withPendingVersions(evolve(), store, "onboarding", 2000);
	ok(JSON.stringify(e.pending_arms) === JSON.stringify(["answer_first"]), "named as pending");
	ok(versionsOf(e).some((v) => v.id === "answer_first" && v.tag === "not run yet"), "listed with the others at once");
	ok(!versionsToRun(e).ids.includes("answer_first"), "not offered to run before the install has it");
	ok(withPendingVersions(evolve(), store, "other", 2000).pending_arms === undefined, "another app's experiment is untouched");
	ok(/Saved: Answer first\. .*copying the change from git into your installed app/.test(pendingVersionsWords(["Answer first"]) || ""), pendingVersionsWords(["Answer first"]) || "");
	ok(pendingVersionsWords([]) === null, "nothing pending, nothing said");
	ok(/once lum\.id has copied the change/.test(savedVersionsToast(1)), "the toast says when it can run");
	ok(savedVersionsToast(1).includes("“Run the untried version”") && savedVersionsToast(3).includes("“Run the 3 untried versions”"), "the toast names the button as it reads");
	const listed = evolve({ arms: [...(evolve().arms || []), { id: "answer_first" }] });
	ok(withPendingVersions(listed, store, "onboarding", 3000) === listed, "the list has it: the same object");
	ok(prunePending(store, "onboarding", [listed], 3000) && store.size === 0, "and it is forgotten");
	notePending(store, "onboarding", "evolve_case", [{ id: "late" }], 0);
	ok(withPendingVersions(evolve(), store, "onboarding", PENDING_VERSION_TTL_MS + 1).pending_arms === undefined, "too old: not listed");
	ok(prunePending(store, "onboarding", [], PENDING_VERSION_TTL_MS + 1) && store.size === 0, "too old: forgotten");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ own-saves: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
