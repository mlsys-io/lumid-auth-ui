// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { hideHostPaths, specVersion, updateResultWords, updateWords } from "./app-update";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown) {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("reads the spec's version", () => {
	eq(specVersion("name: x\nversion: 0.4.0\n"), "0.4.0");
	eq(specVersion("version: '1.2.3' # pinned"), "1.2.3");
	eq(specVersion("name: x"), "");
});

check("says what the update did", () => {
	eq(updateWords({ sha: "a", yaml: "version: 0.3.11" }, { sha: "b", yaml: "version: 0.4.0" }, false), { text: "Updated to v0.4.0 (was v0.3.11) — your edits were kept", changed: true });
	eq(updateWords({ sha: "a", yaml: "version: 0.4.0" }, { sha: "a", yaml: "version: 0.4.0" }, true).changed, false);
	eq(updateWords({ sha: "a", yaml: "version: 0.4.0" }, { sha: "a", yaml: "version: 0.4.0" }, false).text, "You already have the latest version (v0.4.0)");
});

check("the update's plan in words: the person's files kept, never the host path or 'removed'", () => {
	// The live result of 2026-12-21 (coordinator): no snapshot, so five untouched files were "conflicts", and the
	// student's own workflow was "removed_upstream".
	const data = {
		plan: { added: [], updated: ["commands/tweets_act.py"], kept_user_edit: ["experiments/evolve_case.yaml"],
			conflicts: ["commands/tweets_act.py", "guide/lumid-101.yaml", "ui/start.md", "tests/test_guide.py", ".xpcloud.yaml"],
			removed_upstream: ["workflows/my_case.yaml"], carried_user_spec: ["loop:my_case"] },
		backup_dir: "/home/someone/.tenants/abc/.xp/agents/onboarding/.app-update-backup/20261221T112000",
		next: "Resolved 5 conflict(s) by writing upstream and backing up your edits to /home/someone/.tenants/abc/…",
	};
	const w = updateResultWords(data)!;
	if (!w.includes("Your changes, kept: experiments/evolve_case.yaml.")) throw new Error(w);
	if (!w.includes("Your own file, kept: workflows/my_case.yaml.")) throw new Error(w);
	if (!w.includes("Your own workflows and experiments, kept: my_case.")) throw new Error(w);
	if (!/5 files \(commands\/tweets_act\.py, guide\/lumid-101\.yaml, ui\/start\.md, tests\/test_guide\.py and 1 more\)/.test(w)) throw new Error(w);
	if (/\/home|tenants|backup|Resolved|removed/i.test(w)) throw new Error(`leaks: ${w}`);
	eq(updateResultWords({ plan: { added: [], updated: [], conflicts: [], removed_upstream: [] } }), "Nothing new to bring in.");
	eq(updateResultWords({ ok: true }), null);
	eq(updateResultWords(null), null);
	eq(updateWords({ sha: "a", yaml: "version: 0.2.0" }, { sha: "b", yaml: "version: 0.2.1" }, false, "It changed 1 file.").text, "Updated to v0.2.1 (was v0.2.0). It changed 1 file.");
	eq(hideHostPaths("can't write /home/luyao/.tenants/x/.xp/agents/onboarding/a.py: denied"), "can't write a folder on lum.id: denied");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ app-update: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
