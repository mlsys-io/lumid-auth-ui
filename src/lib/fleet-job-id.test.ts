import { fleetJobState, fleetSiteOf, fleetWaitingWords, isFleetId, toolResultJob } from "./fleet-job-id";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what ? what + ": " : ""}expected ${e}, got ${a}`);
}

const LINE = "home:fm:line-0123456789abcdef0123456789abcdef";

check("fleet ids are told from native ones by their <site>:<fm|ll>: prefix", () => {
	eq(isFleetId("office:ll:req-abc"), true);
	eq(isFleetId(LINE), true, "a job still waiting in line");
	eq(isFleetId("req-abc123"), false, "a native Lumilake id keeps the old route");
	eq(isFleetId("office:xx:req-abc"), false);
	eq(isFleetId(undefined), false);
	eq(fleetSiteOf("office:ll:req-abc"), "office");
	eq(fleetSiteOf("req-abc"), null);
});

check("while it waits in line it says where; after, nothing", () => {
	eq(fleetWaitingWords({ id: LINE, waiting: true, words: "#2 in line for Fleet GPUs · home" }), "#2 in line for Fleet GPUs · home");
	eq(fleetWaitingWords({ id: LINE, waiting: true, line: { position: 3, ahead: 2 } }), "#3 in line for Fleet GPUs · home");
	eq(fleetWaitingWords({ id: LINE, waiting: true }), "Waiting in line for Fleet GPUs · home");
	eq(fleetWaitingWords({ id: LINE, waiting: false, words: "#2 in line" }), null);
	eq(fleetWaitingWords(null), null);
});

check("a fleet view in the job panels' words", () => {
	eq(fleetJobState({ id: LINE, status: "queued", terminal: false, waiting: true, words: "#2 in line for Fleet GPUs · home" }),
		{ status: "waiting", terminal: false, waiting: "#2 in line for Fleet GPUs · home" });
	eq(fleetJobState({ id: "office:ll:req-a", status: "running", terminal: false }), { status: "running", terminal: false, waiting: null });
	eq(fleetJobState({ id: "office:ll:req-a", status: "succeeded", terminal: true }).status, "completed");
	eq(fleetJobState({ id: "office:ll:req-a", status: "canceled", terminal: true }).status, "cancelled");
	eq(fleetJobState({ id: "office:ll:req-a", status: "failed", terminal: true }), { status: "failed", terminal: true, waiting: null });
});

check("the job a compute tool's result names, with its site", () => {
	eq(toolResultJob({ job_id: "office:ll:req-abc", site: "office" }), { job_id: "office:ll:req-abc", site: "office" });
	eq(toolResultJob({ job_id: "office:ll:req-abc" }), { job_id: "office:ll:req-abc", site: "office" }, "the site from the id");
	eq(toolResultJob({ workflow_id: LINE, status: "queued", waiting: true }), { job_id: LINE, site: "home" }, "run_workflow / submit_workflow");
	eq(toolResultJob({ job_id: "req-abc", site: "cloud" }), { job_id: "req-abc", site: "cloud" }, "an older tool: native id + site");
	eq(toolResultJob({ job_id: "req-abc" }), { job_id: "req-abc" }, "no site, no guess");
	eq(toolResultJob({ workflow_id: "wf-native-1" }), {}, "a native FlowMesh workflow id is not a compute job");
	eq(toolResultJob(undefined), {});
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ fleet-job-id: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
