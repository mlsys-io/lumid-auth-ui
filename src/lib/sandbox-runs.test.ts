// Run through src/workflow/workflow.test.ts (the repo has no standalone test runner).
import { costWords, durationWords, siteName, gpuWordsOfRun, partOfWords, sizeWordsOfRun, startedByWords, stateWords, typeWordsOfRun, type SandboxRun } from "./sandbox-runs";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown) {
	if (actual !== expected) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const base: SandboxRun = {
	id: "sbx_1", created_at: "2026-12-24T00:00:00Z", started_at: null, ended_at: null, state: "killed", outcome: "ok",
	who: "", started_by: "job", template: "python", vcpu: 2, mem_mib: 4096, gpu_cards: 0, seconds: 0, cost_micro: 0,
};

check("a small cost is not shown as nothing", () => {
	eq(costWords(0), "$0");
	eq(costWords(1200), "<$0.01");
	eq(costWords(1234560000), "$1,234.56");
});
check("durations", () => {
	eq(durationWords(0), "—");
	eq(durationWords(42), "42 s");
	eq(durationWords(3725), "1 h 2 m");
});
check("size is CPU and memory; type and card are their own column", () => {
	eq(sizeWordsOfRun(base), "2 vCPU · 4 GiB");
	eq(typeWordsOfRun(base), "CPU");
	eq(gpuWordsOfRun(base), "");
	const half = { ...base, gpu_cards: 0.5, gpu_model: "NVIDIA RTX 4090" };
	eq(typeWordsOfRun(half), "GPU");
	eq(gpuWordsOfRun(half), "0.50 × RTX 4090");
	eq(gpuWordsOfRun({ ...base, gpu_cards: 2 }), "2 cards");
});
check("a job shows its exit code, others how they ended", () => {
	eq(stateWords({ ...base, job_status: "failed", exit_code: 7, outcome: "failed" }), "failed · exit 7");
	eq(stateWords({ ...base, end_reason: "api_kill" }), "ended");
	eq(stateWords({ ...base, outcome: "failed", end_reason: "no_capacity" }), "failed: no capacity");
	eq(stateWords({ ...base, outcome: "waiting", end_reason: "no_capacity", tries: 133, wait_seconds: 8192 }), "waited for room: 133 tries over 2 h 16 m");
	eq(stateWords({ ...base, outcome: "waiting", end_reason: "no_capacity", tries: 1 }), "no room");
});
check("a run says the stack or the sandbox it belongs to", () => {
	eq(partOfWords(base), "");
	eq(partOfWords({ ...base, beside_of: "abcdefgh12345678" }), "beside …12345678");
	eq(partOfWords({ ...base, stack: "task-07", beside_of: "abcdefgh12345678" }), "stack task-07");
});
check("unknown kinds and sites are shown as they are", () => {
	eq(startedByWords("new_kind"), "new_kind");
	eq(siteName(""), "Not placed");
	eq(siteName("nus"), "NUS");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try {
			c.run();
		} catch (e) {
			failed++;
			console.error(`✗ sandbox runs: ${c.name}: ${(e as Error).message}`);
		}
	}
	return failed;
}
