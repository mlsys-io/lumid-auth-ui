// The sbx fleet roster -- every sandbox SERVER (CPU and GPU) at every site, with its slots and what is committed.
// ONE file owns the wire names: change them here and nowhere else. Contract: lumid-broker docs/sbx/roster-api.md
// (`GET /api/sbx/roster`, "v": 1, read-only, capacity facts only).
//
// HOW IT IS REACHED. The broker endpoint is admin-only, takes the lum.id BRIDGE headers (never an Authorization
// header: it answers 403) and sends no CORS headers, so a browser cannot call it directly, and the `/sbx/*`
// sandbox-control client (src/api/sandboxes.ts) sends a bearer, which the roster refuses. Studio reaches every other
// backend through identity's `/me/*` (meRequest: the lm_session cookie), so the roster is read the same way, from
// ROSTER_ME_PATH, a thin identity proxy that adds the bridge headers (live since identity v0.5.681). A failed call
// makes the panel say "sbx roster unavailable" (status "unavailable"), never an error page.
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
	/** The card's model ("NVIDIA H200"), when the node's agent reports it (h0 / s0 have no k8s gpu-operator to say it);
	 *  "" from a broker that predates the field. */
	product: string;
	/** How many 8 GB slices the broker sells on this card (broker #120); 0 = not sent (worked out from its memory). */
	units: number;
	/** The most slice sandboxes the server runs on this card at once (8 on s0, 6 on h0); 0 = no cap, or not sent. */
	sliceCap: number;
}
export interface SbxGpu {
	free: number;
	driver: string;
	cards: SbxGpuCard[];
	/** 8 GiB-class slices the cards hold and how many are still unclaimed (ADR 0056); 0/0 from a broker that predates them. */
	slicesTotal: number;
	slicesFree: number;
}
/** One kind of sandbox on a server ("gvisor" | "firecracker") and what its sandboxes use now. */
export interface SbxRuntimeUse { runtime: string; vcpuUsed: number; memMibUsed: number; sandboxes: number }
export interface SbxNode {
	/** "home" | "office" | "nus" | "cloud" (anything else keeps its own name). */
	site: string;
	supplier: string;
	/** The provider's machine id (rms-onprem-nus-01ma…). Show `host`. */
	hostname: string;
	/** The operator's own name for a static server (luyao-c1, luyao0); the hostname for a cloud one. */
	host: string;
	zone: string;
	/** admitting | active | cordoned | draining | lost */
	state: string;
	heartbeatAgeS: number | null;
	/** "gvisor" | "firecracker" | "unknown" */
	runtime: string;
	/** What each kind of sandbox the server runs uses, its own kind first (lumid-broker #250). A broker that predates it: the
	 *  one kind with all of the use. Empty while the server has not reported its runtime. */
	runtimes: SbxRuntimeUse[];
	vcpuTotal: number;
	/** vcpuTotal x overbook: what may be committed. Equals vcpuTotal from a broker that predates it. */
	vcpuCap: number;
	/** Cores of the sandboxes running now (the warm pool is not use); falls back to vcpuCommitted from an old broker. */
	vcpuUsed: number;
	vcpuCommitted: number;
	memMibTotal: number;
	memMibCap: number;
	memMibUsed: number;
	memMibCommitted: number;
	/** What a new CPU sandbox may still take here, by the placer's own arithmetic (warm slots and the GPU reserve are
	 *  already out); null from a broker that predates it. */
	vcpuOpen: number | null;
	memMibOpen: number | null;
	/** Every account may use this server, not only a list (true from a broker that predates it). */
	openToAll: boolean;
	slotsFree: number;
	liveSandboxes: number;
	/** null = a CPU-only server. */
	gpu: SbxGpu | null;
	/** Who holds each live sandbox; null from a broker that predates it (then only the count is known). */
	sandboxes: SbxHeld[] | null;
}
/** One live sandbox and who holds it (the roster answers admins only). */
export interface SbxHeld {
	id: string;
	/** "acct_" + the lum.id user id without dashes for a person, a name such as "acct_lumid_chatbox" for a service. */
	accountId: string;
	/** The name its owner gave it ("" = none). */
	name: string;
	/** What a Lumid service runs it for, and the person it runs it for ("" = not said). */
	app: string;
	lumidSub: string;
	state: string;
	gpu: Raw | null;
	vcpu: number;
	memMib: number;
	/** Epoch ms; null = not said. */
	endAt: number | null;
}
/** Sandboxes that ever started: all time and the last 30 days, the GPU ones apart (absent on an older broker). */
export interface SbxSessions { total: number; last30d: number; gpuTotal: number; gpuLast30d: number }
export interface SbxRoster { nodes: SbxNode[]; sessions?: SbxSessions }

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
		const held = Array.isArray(n.sandboxes) ? n.sandboxes.flatMap((x): SbxHeld[] => {
			const b = rec(x);
			return b && str(b.id) ? [{
				id: str(b.id), accountId: str(b.account_id), name: str(b.name), app: str(b.app), lumidSub: str(b.lumid_sub), state: str(b.state),
				gpu: rec(b.gpu), vcpu: num(b.vcpu), memMib: num(b.mem_mib), endAt: Date.parse(str(b.end_at)) || null,
			}] : [];
		}) : null;
		const runtime = str(n.runtime) || "unknown";
		const vcpuUsed = typeof n.vcpu_used === "number" ? n.vcpu_used : num(n.vcpu_committed);
		const memMibUsed = typeof n.mem_mib_used === "number" ? n.mem_mib_used : num(n.mem_mib_committed);
		const runtimes = Array.isArray(n.runtimes) ? n.runtimes.flatMap((x): SbxRuntimeUse[] => {
			const k = rec(x);
			return k && str(k.runtime) ? [{ runtime: str(k.runtime), vcpuUsed: num(k.vcpu_used), memMibUsed: num(k.mem_mib_used), sandboxes: num(k.sandboxes) }] : [];
		}) : runtime === "unknown" ? [] : [{ runtime, vcpuUsed, memMibUsed, sandboxes: num(n.live_sandboxes) }];
		nodes.push({
			// A GPU-only supplier at a site (onprem-gpu-office) reads as that site (office); so do the GB10s, which stand there.
			site: str(n.site).toLowerCase().replace(/^gpu-/, "").replace(/^gb10$/, "office"),
			supplier: str(n.supplier),
			hostname: str(n.hostname),
			host: str(n.host) || str(n.hostname),
			zone: str(n.zone),
			state: str(n.state) || "active",
			heartbeatAgeS: typeof hb === "number" ? hb : null,
			runtime,
			runtimes,
			vcpuTotal: num(n.vcpu_total),
			vcpuCap: num(n.vcpu_cap) || num(n.vcpu_total),
			vcpuUsed,
			vcpuCommitted: num(n.vcpu_committed),
			memMibTotal: num(n.mem_mib_total),
			memMibCap: num(n.mem_mib_cap) || num(n.mem_mib_total),
			memMibUsed,
			memMibCommitted: num(n.mem_mib_committed),
			vcpuOpen: typeof n.vcpu_open === "number" ? n.vcpu_open : null,
			memMibOpen: typeof n.mem_mib_open === "number" ? n.mem_mib_open : null,
			openToAll: n.open_to_all !== false,
			slotsFree: num(n.slots_free),
			liveSandboxes: num(n.live_sandboxes),
			sandboxes: held,
			gpu: g ? {
				free: num(g.free),
				driver: str(g.driver),
				slicesTotal: num(g.slices_total),
				slicesFree: num(g.slices_free),
				cards: (Array.isArray(g.cards) ? g.cards : []).flatMap((c) => {
					const k = rec(c);
					return k ? [{ index: num(k.index), memoryMib: num(k.memory_mib), inUse: k.in_use === true, shared: k.shared === true, healthy: k.healthy !== false, product: str(k.product), units: num(k.units), sliceCap: num(k.slice_cap) }] : [];
				}),
			} : null,
		});
	}
	const ss = rec(r.sessions);
	return { nodes, ...(ss ? { sessions: { total: num(ss.total), last30d: num(ss.last_30d), gpuTotal: num(ss.gpu_total), gpuLast30d: num(ss.gpu_last_30d) } } : {}) };
}

/** Read the roster. Never throws: any failure is an "unavailable" result the panel says in one line.
 *  The route answers the roster itself ({"v":1,"nodes":[...]}), NOT identity's {"data":...} envelope, and meRequest
 *  returns `json.data ?? {}`: through it every read came back empty and the panel always said "unavailable" (found
 *  2026-12-20). So the body is read here, and either shape is accepted. */
export async function getSbxRoster(): Promise<SbxRosterResult> {
	try {
		const { ME_BASE } = await import("./me");
		const r = await fetch(`${ME_BASE}/api/v1/me${ROSTER_ME_PATH}`, { credentials: "include" });
		if (r.status === 401 || r.status === 403) return { status: "unavailable", reason: "forbidden" };
		if (r.status === 404) return { status: "unavailable", reason: "not-ready" };
		if (!r.ok) return { status: "unavailable", reason: "error" };
		const body = (await r.json()) as unknown;
		const inner = rec(body)?.data;
		const roster = parseRoster(rec(inner) && rec(body)?.v === undefined ? inner : body);
		return roster ? { status: "ok", roster } : { status: "unavailable", reason: "error" };
	} catch {
		return { status: "unavailable", reason: "error" };
	}
}
