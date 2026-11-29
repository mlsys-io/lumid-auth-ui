// A sandbox that is not working says why. Run by scripts/test-workflow.mjs via
// src/workflow/workflow.test.ts (the repo has no standalone test runner).
import { sandboxDetail, sandboxToShell, type Sandbox } from "./sandboxes";
import { ago, containerLine, endedLine, extendChoices, imageLine, saveDefaults, sizeWords } from "../lib/sandbox-life";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (actual !== expected) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const base: Sandbox = { name: "dev", pod: "sbx-bob-dev", phase: "Running", gpu: 1 };

check("healthy sandbox keeps the pod name as its detail", () => eq(sandboxDetail(base), "sbx-bob-dev"));

check("Queued still reports what it waits for", () =>
	eq(sandboxDetail({ ...base, phase: "Queued", gpus_free: "0/4", waiting_for: "Insufficient nvidia.com/gpu" }),
		"0/4 GPUs free. Insufficient nvidia.com/gpu"));

check("Failed sandbox shows the reason and the plain-language hint (2026-10-12 report)", () => {
	const d = sandboxDetail({ ...base, phase: "Failed", reason: "StartError", message: "nvml error: driver/library version mismatch", hint: "The GPU driver on that machine is out of sync" });
	eq(d, "StartError - The GPU driver on that machine is out of sync");
});

check("no hint -> the raw message is shown instead", () =>
	eq(sandboxDetail({ ...base, phase: "Failed", reason: "Error", message: "exit 1" }), "Error - exit 1"));

check("shell row carries the detail and the full sandbox for the disclosure", () => {
	const s: Sandbox = { ...base, phase: "Failed", reason: "OOMKilled", hint: "ran out of memory", events: [{ reason: "Failed", message: "m", count: 1, at: "2026-10-12T05:00:00Z" }] };
	const r = sandboxToShell(s);
	eq(r.state, "Failed");
	eq(r.detail, "OOMKilled - ran out of memory");
	eq(r.sandbox?.events?.length, 1);
});

check("extend choices: inside the box's maximum, and only longer than it already lasts", () => {
	const now = 1_000_000_000_000, ttl = { cpu_max_hours: 48, gpu_max_hours: 24 };
	eq(JSON.stringify(extendChoices(false, ttl, now + 3 * 3_600_000, now)), JSON.stringify([4, 8, 12, 24, 48]));
	eq(JSON.stringify(extendChoices(true, ttl, now + 3 * 3_600_000, now)), JSON.stringify([4, 8, 12, 24]));
	eq(JSON.stringify(extendChoices(true, ttl, now + 30 * 3_600_000, now)), JSON.stringify([]));
});
check("an ended box in a line, with the last state when the reason does not already say it", () => {
	const now = 1_000_000_000_000;
	eq(endedLine({ name: "dev", ended_at: (now - 3 * 3_600_000) / 1000, why: "reached its time limit", by: "expiry" }, now),
		"dev — reached its time limit · 3 h ago");
	eq(endedLine({ name: "g", ended_at: now / 1000, why: "you deleted it", by: "owner", last_state: { reason: "OOMKilled" } }, now),
		"g — you deleted it · just now (last state: OOMKilled)");
	eq(ago(now - 3 * 86_400_000, now), "3 days ago");
});
check("a container in a line: now, before the last restart, restarts; setup steps named as such", () => {
	eq(containerLine({ name: "sandbox", init: false, ready: true, restarts: 2, now: { state: "running" },
		before: { state: "ended", reason: "OOMKilled", exit_code: 137 } }), "sandbox: running · before: ended: OOMKilled, exit 137 · restarted 2×");
	eq(containerLine({ name: "init-scratch", init: true, ready: false, restarts: 0,
		now: { state: "waiting", reason: "ImagePullBackOff" } }), "setup step init-scratch: waiting: ImagePullBackOff");
});

check("saved images in words, and save defaults", () => {
	const now = Date.parse("2026-11-29T13:00:00Z");
	eq(imageLine({ repo: "my-env", tags: ["v1", "latest"], size: 2.34e9, pushed_at: "2026-11-29T10:00:00Z" }, now),
		"my-env:v1 (+1 tags) · 2.3 GB · saved 3 h ago");
	eq(sizeWords(812e6), "812 MB");
	eq(sizeWords(null), "size unknown");
	eq(JSON.stringify(saveDefaults("MLE_a", new Date(2026, 10, 29))), JSON.stringify({ image: "mle-a", tag: "20261129" }));
	eq(saveDefaults("2fast", new Date(2026, 10, 29)).image, "fast");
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
