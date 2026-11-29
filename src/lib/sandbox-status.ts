// /code: the sandbox status card (2026-11-30, operator: "put sandbox status
// .../studio/research-fleet/sandboxes on lum.id/code"). One row per site, read from the
// same two calls the Sandboxes page uses — GET /api/admin/sandboxes (every renter's box)
// and GET /api/gpu-map (what is free) — so the two pages can never disagree.
// Tested by sandbox-status.test.ts.
import type { AdminSandbox } from "../api/sandboxes";
import type { GpuMap } from "./gpu-rental";

export type SiteTone = "ok" | "attention" | "failing";

export interface SiteStatus {
	site: string;
	running: number;
	starting: number;
	queued: number;
	broken: number;
	users: number;
	/** e.g. "2 of 7 whole GPUs free · 3 of 9 shares free"; "" when the site has no GPU map. */
	gpus: string;
	/** Machines that are down or closed to new boxes, in words. */
	machines: string[];
	tone: SiteTone;
	/** false = the box list did not load: the counts are unknown, not zero. */
	known: boolean;
	error?: string;
}

export interface BoxProblem {
	site: string;
	user: string;
	name: string;
	/** What is wrong, in the service's plainest words. */
	why: string;
}

/** A box is "not working" when the service says why (Failed, stuck pull, lost node) — the same rule as the Sandboxes page. */
export function isBroken(b: AdminSandbox): boolean {
	return Boolean(b.reason) || b.phase === "Failed";
}

function problemWhy(b: AdminSandbox): string {
	if (b.phase === "Queued") return `queued — ${b.waiting_for || "waiting for a GPU"}`;
	return b.hint || b.reason || b.phase;
}

function plural(n: number, one: string, many = `${one}s`): string {
	return `${n} ${n === 1 ? one : many}`;
}

/** "2 of 7 whole GPUs free · 1 of 4 MIG slices free · 3 of 9 shares free", over machines that are up and open. */
export function gpuLine(map: GpuMap | null | undefined): string {
	if (!map?.nodes?.length) return "";
	let wholeT = 0, wholeF = 0, sliceT = 0, sliceF = 0, shareT = 0, shareF = 0;
	for (const n of map.nodes) {
		const open = n.ready !== false && !n.cordoned;
		const plain = Math.max(0, n.whole.total - n.whole.kai_shared);
		wholeT += plain;
		if (open) wholeF += Math.max(0, plain - n.whole.taken); // whole.total is ADVERTISED cards: hidden ones are already out
		for (const s of n.slices) { sliceT += s.total; if (open) sliceF += Math.max(0, s.total - s.taken); }
		if (n.shares && n.whole.kai_shared) {
			const t = n.whole.kai_shared * n.shares.per_card;
			shareT += t;
			if (open) shareF += Math.max(0, t - n.shares.taken);
		}
	}
	const out: string[] = [];
	if (wholeT) out.push(`${wholeF} of ${wholeT} whole GPU${wholeT === 1 ? "" : "s"} free`);
	if (sliceT) out.push(`${sliceF} of ${sliceT} MIG slice${sliceT === 1 ? "" : "s"} free`);
	if (shareT) out.push(`${shareF} of ${shareT} share${shareT === 1 ? "" : "s"} free`);
	return out.join(" · ");
}

/** Machines a glance should flag: down (its boxes are lost) or closed (nothing new starts there). */
export function machineNotes(map: GpuMap | null | undefined): string[] {
	const out: string[] = [];
	for (const n of map?.nodes ?? []) {
		if (n.ready === false) out.push(`${n.node} is down`);
		else if (n.cordoned) out.push(`${n.node} is closed to new boxes`);
		if (n.reslice?.changing) out.push(`${n.node} is re-splitting its GPUs`);
	}
	return out;
}

export function siteStatus(
	site: string,
	boxes: AdminSandbox[] | null,
	map: GpuMap | null,
	error?: string,
): SiteStatus {
	const list = boxes ?? [];
	const broken = list.filter(isBroken).length;
	const running = list.filter((b) => b.phase === "Running" && !isBroken(b)).length;
	const queued = list.filter((b) => b.phase === "Queued" && !isBroken(b)).length;
	const starting = list.filter((b) => b.phase === "Pending" && !isBroken(b)).length;
	const users = new Set(list.map((b) => b.user)).size;
	const machines = machineNotes(map);
	const down = (map?.nodes ?? []).some((n) => n.ready === false);
	const tone: SiteTone = !boxes && !map ? "failing"
		: !boxes ? "attention"
		: broken || down ? "failing"
		: queued || machines.length || error ? "attention" : "ok";
	return { site, running, starting, queued, broken, users, gpus: gpuLine(map), machines, tone, known: boxes !== null, error };
}

/** "5 running · 1 starting · 2 queued · 1 not working · 4 people" — zero parts left out, except running. */
export function boxLine(s: SiteStatus): string {
	if (!s.known) return "boxes unknown";
	const parts = [`${s.running} running`];
	if (s.starting) parts.push(`${s.starting} starting`);
	if (s.queued) parts.push(`${s.queued} queued`);
	if (s.broken) parts.push(`${s.broken} not working`);
	if (s.users) parts.push(plural(s.users, "person", "people"));
	return parts.join(" · ");
}

/** Every box that needs a look — not working first, then queued — across all sites. */
export function boxProblems(bySite: Record<string, AdminSandbox[] | null>): BoxProblem[] {
	const broken: BoxProblem[] = [];
	const queued: BoxProblem[] = [];
	for (const [site, boxes] of Object.entries(bySite)) {
		for (const b of boxes ?? []) {
			const p = { site, user: b.user, name: b.name, why: problemWhy(b) };
			if (isBroken(b)) broken.push(p);
			else if (b.phase === "Queued") queued.push(p);
		}
	}
	return [...broken, ...queued];
}
