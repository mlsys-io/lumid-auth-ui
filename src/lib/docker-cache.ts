// NUS persistent Docker (sandbox-control 2026-11-30): a Docker box's /var/lib/docker is the user's kept store on that
// machine (one box at a time, capped, removed after a stretch unused), and pulls go through the site's mirror.
// Words for the Sandboxes page; GET/DELETE /api/docker-cache. Tested by docker-cache.test.ts.
import { formatBytes, usageTone } from "./storage-status";
import { machineName } from "./fleet-view";

export interface DockerCacheEntry { machine: string; used_bytes: number; limit_bytes: number }
export interface DockerCacheInfo {
	enabled: boolean;
	mirror?: string | null;
	cap_gb?: number;
	idle_days?: number;
	machines?: string[];
	/** The box using the cache right now; a second Docker box meanwhile starts with an empty store. */
	in_use_by?: string | null;
	/** Machines whose cache is being deleted right now. */
	clearing?: string[];
	caches: DockerCacheEntry[];
	updated?: string | null;
}

/** "h0: 81 GB of 300 GB" (+ "full" / "nearly full"). */
export function cacheLine(c: DockerCacheEntry): string {
	const base = `${machineName(c.machine)}: ${formatBytes(c.used_bytes)} of ${formatBytes(c.limit_bytes)}`;
	const t = usageTone(c.used_bytes, c.limit_bytes);
	return t === "failing" ? `${base} — full: pulls and builds fail until you clear it or prune inside a box`
		: t === "attention" ? `${base} — nearly full` : base;
}

/** The one-paragraph rule, from the site's own numbers. */
export function cacheRules(i: { cap_gb?: number; idle_days?: number; machines?: string[] } | null | undefined): string {
	const where = (i?.machines ?? []).map(machineName).join(" and ") || "the machine";
	return `A Docker box keeps its images, containers and build cache in your Docker cache on ${where} — up to `
		+ `${i?.cap_gb ?? 300} GB per machine — so the next Docker box there starts warm. One box at a time uses it; `
		+ `a cache nobody used for ${i?.idle_days ?? 30} days is deleted.`;
}

/** The line under the Docker choice when creating a box: what this box will get. */
export function createHint(i: DockerCacheInfo | null | undefined): string | null {
	if (!i?.enabled) return null;
	if (i.in_use_by) return `Your Docker cache is in use by '${i.in_use_by}', so this box would start with an empty image store.`;
	const warm = i.caches.filter((c) => c.used_bytes > 0).map((c) => machineName(c.machine));
	return warm.length ? `Starts with your Docker cache (${warm.join(", ")} has one).`
		: "Starts empty and keeps what you pull and build for the next Docker box.";
}

/** Whether the Clear button can be offered for this machine, and if not why. */
export function clearBlock(i: DockerCacheInfo, machine: string): string | null {
	if (i.in_use_by) return `in use by '${i.in_use_by}' — delete that box first`;
	if ((i.clearing ?? []).includes(machine)) return "being cleared";
	return null;
}
