// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { DROP_WORDS, conflictFileList, conflictSummary, localCommitList, queuedWords, type SyncConflict } from "./git-conflict";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const C: SyncConflict = {
	local_commits: [{ sha: "a1", subject: "studio: edit schedule" }, { sha: "b2", subject: "studio: edit prompt" }],
	conflict_files: ["workflows/w.yaml"], local_files: ["workflows/w.yaml", "notes/n.md"],
};

check("summary counts the changes and the shared files", () => {
	eq(conflictSummary(C), "Studio's copy has 2 changes made in Studio that git doesn't have; 1 of the files also changed on git.");
	eq(conflictSummary({ ...C, local_commits: [C.local_commits[0]], conflict_files: [] }), "Studio's copy has 1 change made in Studio that git doesn't have.");
});
check("summary falls back to edited files, the error, then a plain sentence", () => {
	eq(conflictSummary({ local_commits: [], conflict_files: [], local_files: ["a", "b"] }), "Studio's copy has 2 edited files in Studio that git doesn't have.");
	eq(conflictSummary({ error: "install is not a git working copy yet", local_commits: [], conflict_files: [], local_files: [] }), "install is not a git working copy yet");
	eq(conflictSummary(null), "Studio's copy and git have both changed.");
});
check("file list puts conflicting files first, once, and caps", () => {
	eq(conflictFileList(C), { shown: [{ path: "workflows/w.yaml", both: true }, { path: "notes/n.md", both: false }], more: 0 });
	const many: SyncConflict = { local_commits: [], conflict_files: [], local_files: Array.from({ length: 11 }, (_, i) => `f${i}`) };
	const r = conflictFileList(many, 8);
	eq([r.shown.length, r.more], [8, 3]);
	eq(conflictFileList(undefined), { shown: [], more: 0 });
});
check("commit list caps", () => {
	eq(localCommitList(C, 1), { shown: [C.local_commits[0]], more: 1 });
});
check("words say what is lost and what is kept", () => {
	eq(/backup/.test(DROP_WORDS) && /removed/.test(DROP_WORDS), true);
	eq(/matches? git|match git/.test(queuedWords(true)), true);
	eq(/try again/.test(queuedWords(false)), true);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ git-conflict: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
