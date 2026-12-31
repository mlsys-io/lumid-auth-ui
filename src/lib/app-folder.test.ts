// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { agoWords, crumbsOf, diffCounts, diffLines, joinPath, sizeWords, sortEntries, statusWords, viaWords } from "./app-folder";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("folders first, then files A→Z, case-insensitive", () => {
	const out = sortEntries([
		{ name: "README.md", type: "blob" }, { name: "workflows", type: "tree" }, { name: ".xpcloud.yaml", type: "blob" },
		{ name: "commands", type: "tree" }, { name: "a.txt", type: "blob" },
	]);
	eq(out.map((e) => e.name), ["commands", "workflows", ".xpcloud.yaml", "a.txt", "README.md"]);
});
check("sortEntries does not mutate its input", () => {
	const src = [{ name: "b", type: "blob" as const }, { name: "a", type: "tree" as const }];
	sortEntries(src);
	eq(src.map((e) => e.name), ["b", "a"]);
});
check("breadcrumbs and join", () => {
	eq(crumbsOf(""), []);
	eq(crumbsOf("workflows/sub"), [{ label: "workflows", path: "workflows" }, { label: "sub", path: "workflows/sub" }]);
	eq(joinPath("", "a"), "a");
	eq(joinPath("w", "a.yaml"), "w/a.yaml");
});
check("size words", () => {
	eq(sizeWords(0), ""); eq(sizeWords(12), "12 B"); eq(sizeWords(1536), "1.5 KB"); eq(sizeWords(20 * 1024), "20 KB"); eq(sizeWords(3 * 1024 * 1024), "3.0 MB");
});
check("ago words", () => {
	const now = 1_800_000_000;
	eq(agoWords(now - 5, now), "just now"); eq(agoWords(now - 180, now), "3 min ago"); eq(agoWords(now - 7200, now), "2 h ago");
	eq(agoWords(now - 3 * 86400, now), "3 d ago"); eq(agoWords(now - 30 * 86400, now), "2026-12-16");
});
check("via words: Studio and Claude Code are named, plain pushes are not", () => {
	eq(viaWords({ subject: "studio: imported local edits", author: "x" }), "edited in Studio");
	eq(viaWords({ subject: "cc: tune schedule", author: "x" }), "via Claude Code");
	eq(viaWords({ subject: "fix", author: "Claude Code" }), "via Claude Code");
	eq(viaWords({ subject: "fix typo", author: "Ann" }), "");
});
check("status words", () => { eq(statusWords("A"), "added"); eq(statusWords("M"), "changed"); eq(statusWords("D"), "removed"); eq(statusWords("R100"), "renamed"); eq(statusWords("?"), "?"); });
check("diff lines classify and count", () => {
	const patch = "diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n ctx\n-old\n+new\n+more\n";
	eq(diffLines(patch).map((l) => l.kind), ["meta", "meta", "meta", "meta", "hunk", "ctx", "del", "add", "add"]);
	eq(diffCounts(patch), { added: 2, removed: 1 });
	eq(diffLines(""), []);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ app-folder: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
