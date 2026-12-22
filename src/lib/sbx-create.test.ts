// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { sbxConnect, sbxCreateBody, sbxIsLive, sbxNameProblem, sbxShells, sbxStateWord, sbxSummary, skippedWords } from "./sbx-create";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("create body: the gateway's own shape, so ctl enter sbx/NAME finds it", () => {
	eq(sbxCreateBody({ user: "alice", name: " dev ", size: "c4m8", idleHours: 1, gpu: "none", folders: true }), {
		size: "c4m8", class: "interactive", timeout_s: 3600, auto_pause: true,
		metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "alice", "lumid.class": "interactive" },
		idempotency_key: "ssh-alice-dev",
		mounts: [{ volume: "datasets", optional: true }, { volume: "models", optional: true }, { volume: "home", optional: true }],
	});
	const g = sbxCreateBody({ user: "alice", name: "gpu", size: "c2m4", idleHours: 4, gpu: "slice2", folders: false });
	eq([g.gpu, g.auto_pause, g.mounts, g.timeout_s], [{ slices: 2 }, undefined, undefined, 14400], "a GPU box never auto-pauses; no folders asked");
	eq(sbxCreateBody({ user: "a", name: "x", size: "c2m4", idleHours: 1, gpu: "card1", folders: false }).gpu, { count: 1 });
});
check("names: the gateway's rule, said in words", () => {
	eq([sbxNameProblem("dev"), sbxNameProblem("a-1")], [null, null]);
	eq(sbxNameProblem(""), "Give it a name.");
	eq(sbxNameProblem("Dev"), "A lowercase letter first, then lowercase letters, digits and '-'.");
	eq(sbxNameProblem("1dev") !== null, true);
	eq(sbxNameProblem("a".repeat(21)), "At most 20 characters.");
});
check("summary and connect", () => {
	eq(sbxConnect("dev"), "ssh -t -p 8443 gw@lum.id 'ctl enter sbx/dev'");
	eq(sbxSummary({ size: "c2m4", idleHours: 1, gpu: "none", folders: true }).startsWith("A sandbox with 2 vCPU and 4 GiB, with /datasets, /models and your home; it pauses after 1 h"), true);
	eq(sbxSummary({ size: "c8m16", idleHours: 8, gpu: "slice1", folders: false }).includes("and 1 slice of GPU; it stops after 8 h"), true);
	eq(skippedWords([{ volume: "models", reason: "not_granted" }, { volume: "x", reason: "odd" }]), ["models: not granted to your account", "x: not mounted"]);
	eq(skippedWords(null), []);
});
check("list rows: own sbx boxes, legacy ones left to their site, API-made ones without a connect command", () => {
	const rows = sbxShells([
		{ id: "sbx_1", state: "running", vcpu: 2, mem_mib: 4096, end_at: "2026-12-22T10:00:00Z", metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "alice" } },
		{ id: "sbx_2", state: "paused", metadata: { "lumid.ssh.name": "old", "lumid.ssh.user": "alice" } },
		{ id: "sbx_3", state: "running", ssh: { site: "office", name: "sbx-0123456789abcdef" } },
		{ id: "sbx_4", state: "creating", size: "c2m4", metadata: { purpose: "ci" } },
	], "alice");
	eq(rows.map((r) => [r.key, r.site, r.kind, r.name, r.state, r.connect, r.sbxId]), [
		["sbx:sbx_1", "sbx", "sbx", "dev", "Running", "ssh -t -p 8443 gw@lum.id 'ctl enter sbx/dev'", "sbx_1"],
		["sbx:sbx_2", "sbx", "sbx", "old", "Paused", "ssh -t -p 8443 gw@lum.id 'ctl enter sbx/old'", "sbx_2"],
		["sbx:sbx_4", "sbx", "sbx", "sbx_4", "Pending", null, "sbx_4"],
	]);
	eq(rows[0].expiresAt, Date.parse("2026-12-22T10:00:00Z"));
	eq(rows[0].detail, "2 vCPU · 4 GiB");
	eq(rows[1].detail, "paused, wakes when you connect");
	eq(rows[2].detail, "c2m4 · made through the API");
	eq(sbxShells([{ id: "x", metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "bob" } }], "alice")[0].connect, null, "another username's label: the gateway would not find it");
});
check("states", () => {
	eq(["running", "paused", "creating", "killed", "failed", undefined].map(sbxStateWord), ["Running", "Paused", "Pending", "Ended", "Failed", "Unknown"]);
	eq(["Running", "Paused", "Pending", "Ended"].map(sbxIsLive), [true, true, true, false]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
