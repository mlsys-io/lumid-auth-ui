// The four reads behind every sandbox-usage number on /code and the Sandboxes page, each read ONCE per page and shared by
// every surface that shows it (one answer, one number): the sbx roster, every site's GPU map, the admin box list (admins)
// and your own sbx list. `useSbxUsage` hands them to lib/sbx-usage sbxUsage(), the one selector every view reads.
// Each read polls while anything on the page uses it and stops when nothing does.
//
// Every answer belongs to the person signed in when it was asked for. Logout does not reload the page, so these module
// caches would otherwise show user A's boxes to user B: each snapshot carries its owner, a hook draws only its own
// viewer's, an answer that lands after the viewer changed is dropped, and logout / session expiry / a user change empty
// every read (and the per-user remembered list and username with them).
import { useContext, useEffect, useMemo, useState } from "react";
import { AuthContext } from "../../hooks/useAuth";
import { getSbxRoster, type SbxRosterResult } from "../../api/sbxRoster";
import { getGpuMap, listAllSandboxesForSite, listSbxSandboxes, SANDBOX_SITES, SbxError, type AdminSandbox } from "../../api/sandboxes";
import { getMyUsername } from "../../api/username";
import { sbxUsage, type SbxUsage } from "../../lib/sbx-usage";
import type { GpuMap } from "../../lib/gpu-rental";
import { machineName } from "../../lib/fleet-view";
import { shortCard } from "../../lib/gpu-rental";
import { mineLoader, ownedRead, viewerStore, type MineList } from "../../lib/owned-read";

export type { MineList } from "../../lib/owned-read";
type Snap<T> = { data: T | null; loading: boolean; at: number };

// ---- who the answers belong to (lib/owned-read: tested) ----
/** The signed-in person (their lum.id id), or null when nobody is. Read without useAuth's throw, so a page outside an
 *  AuthProvider reads as nobody. */
function useViewer(): string | null {
	const ctx = useContext(AuthContext);
	return ctx?.user ? String(ctx.user.id) : null;
}
const viewer = viewerStore();
/** Drop every read's answer (and anything kept per person). */
export const clearSbxData = (next: string | null = null) => viewer.clear(next);
if (typeof window !== "undefined") {
	window.addEventListener("lumid:signed-out", () => viewer.clear(null));
	window.addEventListener("lumid:session-expired", () => viewer.clear(null));
}

/** A read shared by every subscriber on the page: one request in flight, one poll timer, one answer, for one person. */
function sharedRead<T>(load: () => Promise<T>, pollMs: number, onClear?: () => void) {
	const r = ownedRead<T>(viewer, load, onClear);
	let timer: ReturnType<typeof setInterval> | null = null;
	function use(enabled = true): Snap<T> & { reload: () => Promise<void> } {
		const v = useViewer();
		// A different person than the answers' owner empties them before anything is drawn (quietly: each hook below
		// hides an answer that is not its viewer's, and its effect asks again).
		if (enabled) viewer.take(v);
		const [s, setS] = useState(r.snap());
		useEffect(() => {
			if (!enabled) return;
			viewer.take(v);
			const off = r.subscribe(setS);
			const now = r.snap();
			setS(now);
			if (!timer) { void r.reload(); timer = setInterval(() => { void r.reload(); }, pollMs); }
			else if (now.owner !== v || !now.at) void r.reload();
			return () => {
				off();
				if (!r.subscribers() && timer) { clearInterval(timer); timer = null; }
			};
		}, [enabled, v]);
		// Never draw another person's answer, even for the one render before the effect above runs.
		const own = enabled && s.owner === v;
		return { data: own ? s.data : null, loading: own ? s.loading : enabled, at: own ? s.at : 0, reload: r.reload };
	}
	return { use, reload: r.reload, current: r.current };
}

// ---- the sbx roster ----
const roster = sharedRead<SbxRosterResult>(async () => {
	// Dev preview only (live-data preview): ?sbxfixture=1 draws the fixture roster. Not in the production bundle.
	if (import.meta.env.DEV && typeof location !== "undefined" && /[?&]sbxfixture=1/.test(location.search)) {
		const f = await import("../../lib/sbx-roster.fixtures");
		return { status: "ok", roster: { nodes: f.ROSTER_FIXTURE } };
	}
	return getSbxRoster();
}, 30_000);
/** The roster, refreshed every 30 s; null until it answers. */
export function useSbxRoster(): SbxRosterResult | null {
	return roster.use().data;
}

// ---- every site's GPU map ----
export type SiteState = { map: GpuMap | null; error: string | null };
const maps = sharedRead<Record<string, SiteState>>(async () => {
	const res = await Promise.all(SANDBOX_SITES.map(async (s) => {
		try { return [s, { map: await getGpuMap(s), error: null }] as const; }
		catch (e) {
			const code = (e as { response?: { status?: number } }).response?.status;
			return [s, { map: null, error: code ? `HTTP ${code}` : "no answer" }] as const;
		}
	}));
	return Object.fromEntries(res);
}, 30_000);
/** One read of every site's GPU map, shared by every surface on the page; polled every 30 s. */
export function useGpuMaps(): { state: Record<string, SiteState>; loading: boolean; at: number; reload: () => Promise<void> } {
	const s = maps.use();
	return { state: s.data ?? {}, loading: s.loading, at: s.at, reload: s.reload };
}

// ---- the admin box list (admins only) ----
export interface AdminBoxes { items: AdminSandbox[]; sites: { site: string; ok: boolean; error?: string | null }[] }
const admin = sharedRead<AdminBoxes>(async () => {
	const per = await Promise.all(SANDBOX_SITES.map(async (site) => {
		try { return { site, items: await listAllSandboxesForSite(site), error: null as string | null }; }
		catch (e) {
			const code = (e as { response?: { status?: number } }).response?.status;
			return { site, items: [] as AdminSandbox[], error: code === 403 ? "admins only" : code ? `HTTP ${code}` : "no answer" };
		}
	}));
	return { items: per.flatMap((p) => p.items), sites: per.map((p) => ({ site: p.site, ok: !p.error, error: p.error })) };
}, 30_000);
/** Every renter's boxes at every site; read only when `enabled` (an admin). */
export function useAdminBoxes(enabled: boolean) {
	return admin.use(enabled);
}
export const reloadAdminBoxes = () => admin.reload();

// ---- your own sbx sandboxes ----
// The last list and your username are kept per person and emptied with every read when the viewer changes, so a failed
// read re-serves only this person's last list, never the one before theirs.
const mineLoad = mineLoader(viewer, {
	username: async () => (await getMyUsername()).username ?? null,
	list: listSbxSandboxes,
	statusOf: (e) => (e instanceof SbxError ? e.status : null),
});
const mine = sharedRead<MineList>(mineLoad.load, 20_000, mineLoad.clear);
/** Your own sbx sandboxes (identity /me/sbx/sandboxes), re-read every 20 s and on `reload` after a create or delete. */
export function useMySbx(enabled = true) {
	return mine.use(enabled);
}
export const reloadMySbx = () => mine.reload();
/** Your list as last read (null when unread, or read for someone else). */
export const currentMySbx = (): MineList | null => mine.current();

/** sbx usage from the shared reads, through the ONE selector. `admin` = read the admin list (the page's viewer is an
 *  admin); `mine` = read your own sbx list (default on: your own GB10 / AMD 395 box that no site lists yet counts the
 *  same on /code and on the Sandboxes page). Two surfaces on one page that pass the same flags get the same numbers
 *  from the same answers. */
export function useSbxUsage(opts: { admin?: boolean; mine?: boolean } = {}): {
	usage: SbxUsage; roster: SbxRosterResult | null; nodes: ReturnType<typeof nodesOf>; models: Map<string, string>;
	maps: ReturnType<typeof useGpuMaps>; adminBoxes: AdminBoxes | null; mySbx: MineList | null;
} {
	const r = roster.use();
	const m = useGpuMaps();
	const a = admin.use(!!opts.admin);
	const withMine = opts.mine ?? true;
	const y = mine.use(withMine);
	const res = r.data;
	const nodes = nodesOf(res);
	const models = useMemo(() => {
		const out = new Map<string, string>();
		for (const s of Object.values(m.state)) for (const n of s.map?.nodes ?? []) if (n.product) out.set(machineName(n.node).toLowerCase(), shortCard(n.product));
		return out;
	}, [m.state]);
	const usage = useMemo(() => sbxUsage({
		nodes,
		maps: SANDBOX_SITES.map((site) => ({ site, map: m.state[site]?.map ?? null })),
		admin: opts.admin ? a.data?.items ?? [] : null,
		mine: withMine ? y.data?.list ?? [] : null,
		me: y.data?.me ?? null,
		models,
	}), [nodes, m.state, opts.admin, a.data, withMine, y.data, models]);
	return { usage, roster: res, nodes, models, maps: m, adminBoxes: opts.admin ? a.data : null, mySbx: withMine ? y.data : null };
}
function nodesOf(res: SbxRosterResult | null) {
	return res?.status === "ok" ? res.roster.nodes : null;
}
