// "Who is running what on each FlowMesh worker" (lum.id/code, Who has what; operator 2026-12-16). Pure words and
// grouping, tested in worker-jobs.test.ts. A job is on a worker while its task is DISPATCHED (assigned, not finished);
// the registry's own BUSY flag is the cross-check: a per-site task read carries the caller's token and can answer an
// empty 200, so a BUSY worker with no visible job is said, never drawn as idle.
import type { FmTask, FmWorker } from "../api/fm";
import { machineName } from "./fleet-view";

export interface WorkerJobRow {
	key: string;
	site: string;
	/** The worker's machine, in the fleet's words. */
	worker: string;
	/** The submitter as FlowMesh recorded it (an id or email), null when unrecorded. */
	who: string | null;
	/** What it is running: the task's own name, else its type. */
	job: string;
	/** Epoch ms the worker took it, null when unreported. */
	since: number | null;
}

/** Workers the registry calls BUSY while no DISPATCHED task names them, per site: "busy, jobs not visible to you". */
export interface HiddenBusy { site: string; worker: string }

function ms(sec: number | null | undefined): number | null {
	return sec == null || !Number.isFinite(sec) || sec <= 0 ? null : sec * 1000;
}

export function workerLabel(w: FmWorker | undefined, id: string): string {
	return machineName(w?.node_alias || w?.alias || id);
}

export function jobName(t: FmTask): string {
	const n = t.local_name || t.graph_node_name || t.task?.metadata?.name || t.task_type || t.task_id;
	return n.length > 64 ? `${n.slice(0, 61)}…` : n;
}

export function workerJobRows(
	tasks: FmTask[], workers: FmWorker[], siteOrder: string[],
): { rows: WorkerJobRow[]; hiddenBusy: HiddenBusy[] } {
	const byId = new Map(workers.map((w) => [`${w.site ?? ""}/${w.id}`, w]));
	const rows: WorkerJobRow[] = [];
	const named = new Set<string>();
	for (const t of tasks) {
		if (t.status !== "DISPATCHED" || !t.assigned_worker) continue;
		const site = t.site ?? "";
		const w = byId.get(`${site}/${t.assigned_worker}`);
		named.add(`${site}/${t.assigned_worker}`);
		rows.push({
			key: `${site}/${t.task_id}`, site, worker: workerLabel(w, t.assigned_worker),
			who: t.owner_id || t.task?.metadata?.owner || null, job: jobName(t),
			since: ms(t.started_ts ?? t.dispatched_ts),
		});
	}
	const rank = (s: string) => { const i = siteOrder.indexOf(s); return i < 0 ? siteOrder.length : i; };
	rows.sort((a, b) => rank(a.site) - rank(b.site) || a.worker.localeCompare(b.worker) || (a.since ?? 0) - (b.since ?? 0));
	const hiddenBusy = workers
		.filter((w) => w.status === "BUSY" && !named.has(`${w.site ?? ""}/${w.id}`))
		.map((w) => ({ site: w.site ?? "", worker: workerLabel(w, w.id) }))
		.sort((a, b) => rank(a.site) - rank(b.site) || a.worker.localeCompare(b.worker));
	return { rows, hiddenBusy };
}

/** A submitter as the person they are: an email stands for itself, a user id becomes that user's email (and name), an
 *  unknown id stays as recorded. `users` is the admin user list (id, email, name). */
export function whoIs(who: string | null, users: ReadonlyMap<string, { email: string; name?: string }>): { text: string; sub: string | null } | null {
	if (!who) return null;
	if (who.includes("@")) return { text: who, sub: null };
	const u = users.get(who);
	if (!u) return { text: who, sub: null };
	return u.name && u.name !== u.email ? { text: u.name, sub: u.email } : { text: u.email, sub: null };
}

/** "12 min", "3 h 5 min": how long a job has been on its worker. */
export function onWorkerFor(since: number | null, now: number = Date.now()): string {
	if (since == null) return "—";
	const mins = Math.max(0, Math.floor((now - since) / 60_000));
	if (mins < 1) return "under a minute";
	if (mins < 60) return `${mins} min`;
	const h = Math.floor(mins / 60);
	return `${h} h${mins % 60 ? ` ${mins % 60} min` : ""}`;
}
