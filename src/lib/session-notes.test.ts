// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts. Shape: CLAUDE-CODE.md section 12.2.
import { lastCheckWords, parseSessionNotes, secondsWords } from "./session-notes";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const SHA = "1".repeat(40);
const LAST = `last_check: {commit: "${SHA}", branch: fix/x, at: 2026-12-31T10:32:05.123Z, results: [{name: unit tests, status: passed, seconds: 27}, {name: types, status: "not run", seconds: 0}]}\n`;
const file = (head = "", body = "## Goal\n- Stop the restarts\n## Decisions\n## Done\n- a\n- b\n## Next\n- Measure\n## Open questions\n") =>
	`---\nexperiment: fix-mcp\nworkflow: mcp\nclaude_sessions:\n  - {id: 5001f223-9017-41e3-b221-f17298aac3d0, machine: box, project_dir: /p, last_used: 2026-12-29T10:00:00Z}\nrepos: []\n${head}updated_at: 2026-12-31T10:32:05Z\n---\n${body}`;

check("sections in the panel's order, empty ones left out", () => {
	const n = parseSessionNotes(file())!;
	eq(n.sections, [{ name: "Goal", lines: ["Stop the restarts"] }, { name: "Next", lines: ["Measure"] }, { name: "Done", lines: ["a", "b"] }]);
	eq([n.savedAt, n.lastCheck], ["2026-12-31T10:32:05Z", null]);
	eq(parseSessionNotes(file().replace(/\n/g, "\r\n"))!.sections.length, 3, "Windows line ends");
});
check("the last check", () => {
	const c = parseSessionNotes(file(LAST))!.lastCheck!;
	eq(c, { commit: SHA, branch: "fix/x", at: "2026-12-31T10:32:05.123Z", results: [{ name: "unit tests", status: "passed", seconds: 27 }, { name: "types", status: "not run", seconds: 0 }] });
	eq(lastCheckWords(c), { text: "1 of 2 passed", tone: "idle" });
	const of = (...s: Array<"passed" | "failed" | "not run">) => lastCheckWords({ ...c, results: s.map((status) => ({ name: "a", status, seconds: 1 })) });
	eq([of("passed"), of("passed", "passed"), of("failed"), of("passed", "failed"), of("not run")].map((w) => `${w.text}|${w.tone}`), ["Passed|ok", "All passed|ok", "Failed|failing", "1 of 2 passed|failing", "Did not run|idle"]);
	eq([27.4, 160].map(secondsWords), ["27s", "2m 40s"]);
});
check("what isn't a notes file, or a check of another shape, is nothing and no error", () => {
	for (const s of ["", "<!doctype html><html></html>", "---\n: [\n---\n", "---\n[]\n---\n", "---\nfoo: 1\n---\n## Goal\n- x\n", `---\nexperiment: a\n---\n${"x".repeat(200_000)}`]) eq(parseSessionNotes(s), null, s.slice(0, 30));
	for (const l of ["last_check: {of: later}\n", "last_check: 5\n", `last_check: {commit: "${SHA}", at: never, results: []}\n`, `last_check: {commit: "${SHA}", at: 2026-12-31T10:32:05Z, results: [{name: a, status: maybe}]}\n`]) eq(parseSessionNotes(file(l))!.lastCheck, null, l);
});
check("plain text only, and capped", () => {
	const n = parseSessionNotes(file("", `## Goal\n- a\u202eb\u0007c\n- ${"y".repeat(900)}\n## Done\n${Array.from({ length: 30 }, (_, i) => `- step ${i}`).join("\n")}\n`))!;
	eq(n.sections[0].lines[0], "abc");
	eq(n.sections[0].lines[1].length, 400);
	eq([n.sections[1].lines.length, n.sections[1].lines.at(-1)], [20, "step 29"]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ session-notes: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
