// The sbx fleet roster -- every sandbox SERVER (CPU and GPU) at every site, with its slots and what is committed.
// ONE file owns the wire names: change them here and nowhere else. Contract: lumid-broker docs/sbx/roster-api.md
// (`GET /api/sbx/roster`, "v": 1, read-only, capacity facts only).
//
// HOW IT IS REACHED. The broker endpoint is admin-only, takes the lum.id BRIDGE headers (never an Authorization
// header: it answers 403) and sends no CORS headers, so a browser cannot call it directly, and the `/sbx/*`
// sandbox-control client (src/api/sandboxes.ts) sends a bearer, which the roster refuses. Studio reaches every other
// backend through identity's `/me/*` (meRequest: the lm_session cookie), so the roster is read the same way, from
// ROSTER_ME_PATH, a thin identity proxy that adds the bridge headers. THAT PROXY IS NOT BUILT YET: until it is, the
// call fails and the panel says "sbx roster unavailable" (status "unavailable"), never an error page.
//
// This module is pure at import time (meRequest is loaded on first fetch) so the node test bundle can import it.

/** Where Studio reads the roster: identity's /api/v1/me prefix + this path. The ONE place to repoint it. */
export const ROSTER_ME_PATH = "/fleet/sbx-roster";

/** The roster's own version; a different "v" is read as unavailable rather than guessed at. */
export const ROSTER_VERSION = 1;

export interface SbxGpuCard {
	index: number;
	memoryMib: number;
	/** Something is running on it. */
	inUse: boolean;
	/** The card is cut up (a slice or share), not rented whole. */
	shared: boolean;
	healthy: boolean;
}
export interface SbxGpu { free: number; driver: string; cards: SbxGpuCard[] }
export interface SbxNode {
	/** "home" | "office" | "nus" | "cloud" (anything else keeps its own name). */
	site: string;
	supplier: string;
	hostname: string;
	zone: string;
	/** admitting | active | cordoned | draining | lost */
	state: string;
	heartbeatAgeS: number | null;
	/** "gvisor" | "firecracker" | "unknown" */
	runtime: string;
	vcpuTotal: number;
	vcpuCommitted: number;
	memMibTotal: number;
	memMibCommitted: number;
	slotsFree: number;
	liveSandboxes: number;
	/** null = a CPU-only server. */
	gpu: SbxGpu | null;
}
export interface SbxRoster { nodes: SbxNode[] }

export type SbxRosterResult =
	| { status: "ok"; roster: SbxRoster }
	| { status: "unavailable"; reason: "forbidden" | "not-ready" | "error" };

type Raw = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);

/** The wire JSON -> SbxRoster, or null when it is not a v1 roster. Every wire field name appears here, once. */
export function parseRoster(raw: unknown): SbxRoster | null {
	const r = rec(raw);
	if (!r || r.v !== ROSTER_VERSION || !Array.isArray(r.nodes)) return null;
	const nodes: SbxNode[] = [];
	for (const item of r.nodes) {
		const n = rec(item);
		if (!n || !str(n.hostname)) continue;
		const g = rec(n.gpu);
		const hb = n.heartbeat_age_s;
		nodes.push({
			site: str(n.site).toLowerCase(),
			supplier: str(n.supplier),
			hostname: str(n.hostname),
			zone: str(n.zone),
			state: str(n.state) || "active",
			heartbeatAgeS: typeof hb === "number" ? hb : null,
			runtime: str(n.runtime) || "unknown",
			vcpuTotal: num(n.vcpu_total),
			vcpuCommitted: num(n.vcpu_committed),
			memMibTotal: num(n.mem_mib_total),
			memMibCommitted: num(n.mem_mib_committed),
			slotsFree: num(n.slots_free),
			liveSandboxes: num(n.live_sandboxes),
			gpu: g ? {
				free: num(g.free),
				driver: str(g.driver),
				cards: (Array.isArray(g.cards) ? g.cards : []).flatMap((c) => {
					const k = rec(c);
					return k ? [{ index: num(k.index), memoryMib: num(k.memory_mib), inUse: k.in_use === true, shared: k.shared === true, healthy: k.healthy !== false }] : [];
				}),
			} : null,
		});
	}
	return { nodes };
}

/** Read the roster. Never throws: any failure is an "unavailable" result the panel says in one line. */
export async function getSbxRoster(): Promise<SbxRosterResult> {
	try {
		const { meRequest } = await import("./me");
		const raw = await meRequest<unknown>("GET", ROSTER_ME_PATH);
		const roster = parseRoster(raw);
		return roster ? { status: "ok", roster } : { status: "unavailable", reason: "error" };
	} catch (e) {
		const code = (e as { status?: number; response?: { status?: number } }).status ?? (e as { response?: { status?: number } }).response?.status;
		if (code === 401 || code === 403) return { status: "unavailable", reason: "forbidden" };
		if (code === 404) return { status: "unavailable", reason: "not-ready" };
		return { status: "unavailable", reason: "error" };
	}
}
