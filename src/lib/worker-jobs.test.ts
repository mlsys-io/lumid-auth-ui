// Who is running what on each FlowMesh worker. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { onWorkerFor, whoIs, workerJobRows } from "./worker-jobs";
import type { FmTask, FmWorker } from "../api/fm";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}

const W = (id: string, site: string, status: FmWorker["status"], alias?: string): FmWorker =>
	({ id, site, status, node_id: `n-${id}`, node_alias: alias });
const T = (id: string, site: string, worker: string | null, status: FmTask["status"], extra: Partial<FmTask> = {}): FmTask =>
	({ task_id: id, workflow_id: "wf", status, assigned_worker: worker, site, submitted_at: "", submitted_ts: 1, attempts: 1, max_attempts: 3, ...extra });

check("only DISPATCHED tasks on a worker are listed, by site order, then machine", () => {
	const { rows } = workerJobRows([
		T("a", "office", "w2", "DISPATCHED", { owner_id: "bo@x", local_name: "train", started_ts: 100 }),
		T("b", "home", "w1", "DISPATCHED", { owner_id: "al@x", task_type: "ssh", started_ts: 50 }),
		T("c", "home", "w1", "DONE", { owner_id: "al@x" }),
		T("d", "home", null, "PENDING"),
	], [W("w1", "home", "BUSY", "luyaomini1"), W("w2", "office", "BUSY", "luyao1")], ["home", "office"]);
	eq(rows.map((r) => [r.site, r.worker, r.who, r.job]), [["home", "luyaomini1", "al@x", "ssh"], ["office", "luyao1", "bo@x", "train"]]);
	eq(rows[0].since, 50_000);
});

check("owner falls back to the task's own metadata, else null", () => {
	const { rows } = workerJobRows([
		T("a", "home", "w1", "DISPATCHED", { task: { metadata: { owner: "meta@x", name: "n1" } } }),
		T("b", "home", "w1", "DISPATCHED"),
	], [W("w1", "home", "BUSY")], ["home"]);
	eq(rows.map((r) => [r.who, r.job]), [["meta@x", "n1"], [null, "b"]]);
});

check("a BUSY worker with no visible job is reported, not drawn idle", () => {
	const { rows, hiddenBusy } = workerJobRows(
		[T("a", "home", "w1", "DISPATCHED", { owner_id: "al@x" })],
		[W("w1", "home", "BUSY", "m1"), W("w2", "home", "BUSY", "m2"), W("w3", "home", "IDLE", "m3")], ["home"]);
	eq(rows.length, 1);
	eq(hiddenBusy, [{ site: "home", worker: "m2" }]);
});

check("same worker id at two sites is not confused", () => {
	const { rows, hiddenBusy } = workerJobRows(
		[T("a", "home", "w1", "DISPATCHED")], [W("w1", "home", "BUSY", "h"), W("w1", "office", "BUSY", "o")], ["home", "office"]);
	eq(rows.map((r) => r.worker), ["h"]);
	eq(hiddenBusy, [{ site: "office", worker: "o" }]);
});

check("who: an email stands, a user id becomes the user, an unknown id stays", () => {
	const users = new Map([["u1", { email: "al@x.com", name: "Al" }], ["u2", { email: "bo@x.com" }]]);
	eq(whoIs(null, users), null);
	eq(whoIs("cy@x.com", users), { text: "cy@x.com", sub: null });
	eq(whoIs("u1", users), { text: "Al", sub: "al@x.com" });
	eq(whoIs("u2", users), { text: "bo@x.com", sub: null });
	eq(whoIs("zzz", users), { text: "zzz", sub: null });
});

check("how long on the worker, in words", () => {
	const now = 10_000_000;
	eq(onWorkerFor(null, now), "—");
	eq(onWorkerFor(now - 20_000, now), "under a minute");
	eq(onWorkerFor(now - 12 * 60_000, now), "12 min");
	eq(onWorkerFor(now - 185 * 60_000, now), "3 h 5 min");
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
