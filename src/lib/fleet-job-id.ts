// fleet-job-id — a job the chat's compute tools started, as identity's Research
// Fleet names it (services batch 2, LumidOS #228). `run_lumilake_job`,
// `submit_workflow` and `run_workflow` now go through /me/fleet/jobs and return
// FLEET ids, `<site>:<fm|ll>:<native or line-<32 hex>>` ("office:ll:req-abc",
// "home:fm:line-0123…"; a `line-` id is a job still waiting in its site's GPU
// line, before it has a native id). A fleet id is read with
// GET /me/fleet/jobs/<id>?view=status; an id without ':' is a native Lumilake id
// and keeps the old /me/compute/jobs/<site>/<id> route. Pure and tested.

export type FleetViewStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

/** GET /me/fleet/jobs/<id>?view=status (identity fleetJobView). */
export interface FleetJobView {
	id: string;
	status: FleetViewStatus | string;
	terminal: boolean;
	/** Still waiting its turn in the site's GPU line. */
	waiting?: boolean;
	line?: { position?: number; ahead?: number; capacity?: number; busy?: number };
	/** Identity's words for where it stands ("#2 in line for Fleet GPUs · office"). */
	words?: string;
}

const FLEET_ID_RE = /^([A-Za-z0-9][A-Za-z0-9_-]*):(fm|ll):(\S+)$/;

/** Whether an id is a fleet id (it has the `<site>:<fm|ll>:` prefix). */
export function isFleetId(id: unknown): id is string {
	return typeof id === "string" && FLEET_ID_RE.test(id.trim());
}

/** The site a fleet id names, or null for any other id. */
export function fleetSiteOf(id: unknown): string | null {
	if (typeof id !== "string") return null;
	const m = FLEET_ID_RE.exec(id.trim());
	return m ? m[1] : null;
}

/** While it waits in line: identity's words, else its place, else that it waits. null once it isn't waiting. */
export function fleetWaitingWords(v: Pick<FleetJobView, "waiting" | "words" | "line" | "id"> | null | undefined): string | null {
	if (!v?.waiting) return null;
	const w = v.words?.trim();
	if (w) return w.charAt(0).toUpperCase() + w.slice(1);
	const site = fleetSiteOf(v.id);
	const pos = v.line?.position;
	if (typeof pos === "number" && pos > 0) return `#${pos} in line for Fleet GPUs${site ? ` · ${site}` : ""}`;
	return `Waiting in line for Fleet GPUs${site ? ` · ${site}` : ""}`;
}

// Fleet statuses in the words the job panels already use (Lumilake's).
const AS_JOB_STATUS: Record<string, string> = { succeeded: "completed", canceled: "cancelled", queued: "pending" };

/** A fleet view as the job panels read a compute job: status (waiting while in
 *  line), the server's `terminal`, and the waiting words. */
export function fleetJobState(v: FleetJobView): { status: string; terminal: boolean; waiting: string | null } {
	const waiting = fleetWaitingWords(v);
	const status = waiting ? "waiting" : AS_JOB_STATUS[String(v.status)] ?? String(v.status || "unknown");
	return { status, terminal: !!v.terminal, waiting };
}

/** The job a compute tool's result names, and its site: `job_id`, else a fleet
 *  id in `workflow_id` / `id` (run_workflow, submit_workflow). A fleet id
 *  carries its own site when the result names none. */
export function toolResultJob(res: Record<string, unknown> | null | undefined): { job_id?: string; site?: string } {
	if (!res) return {};
	const jobId = typeof res.job_id === "string" && res.job_id ? res.job_id
		: isFleetId(res.workflow_id) ? res.workflow_id
		: isFleetId(res.id) ? res.id
		: undefined;
	const site = typeof res.site === "string" && res.site ? res.site : fleetSiteOf(jobId) ?? undefined;
	return { ...(jobId ? { job_id: jobId } : {}), ...(site ? { site } : {}) };
}
