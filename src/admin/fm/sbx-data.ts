// The four reads behind every sandbox-usage number on /code and the Sandboxes page, each read ONCE per page and shared by
// every surface that shows it (one answer, one number): the sbx roster, every site's GPU map, the admin box list (admins)
// and your own sbx list. `useSbxUsage` hands them to lib/sbx-usage sbxUsage(), the one selector every view reads.
// Each read polls while anything on the page uses it and stops when nothing does.
import { useEffect, useMemo, useState } from "react";
import { getSbxRoster, type SbxRosterResult } from "../../api/sbxRoster";
import { getGpuMap, listAllSandboxesForSite, listSbxSandboxes, SANDBOX_SITES, SbxError, type AdminSandbox } from "../../api/sandboxes";
import { getMyUsername } from "../../api/username";
import { sbxUsage, type SbxUsage } from "../../lib/sbx-usage";
import type { GpuMap } from "../../lib/gpu-rental";
import type { SbxSandbox } from "../../lib/legacy-gpu";
import { machineName } from "../../lib/fleet-view";
import { shortCard } from "../../lib/gpu-rental";

type Snap<T> = { data: T | null; loading: boolean; at: number };

/** A read shared by every subscriber on the page: one request in flight, one poll timer, one answer. */
function sharedRead<T>(load: () => Promise<T>, pollMs: number) {
	let snap: Snap<T> = { data: null, loading: true, at: 0 };
	const subs = new Set<(s: Snap<T>) => void>();
	let timer: ReturnType<typeof setInterval> | null = null;
	let inFlight: Promise<void> | null = null;
	const publish = (next: Snap<T>) => { snap = next; for (const f of subs) f(next); };
	const reload = (): Promise<void> => {
		if (inFlight) return inFlight;
		publish({ ...snap, loading: true });
		inFlight = (async () => {
			const data = await load();
			publish({ data, loading: false, at: Date.now() });
		})().finally(() => { inFlight = null; });
		return inFlight;
	};
	function use(enabled = true): Snap<T> & { reload: () => Promise<void> } {
		const [s, setS] = useState(snap);
		useEffect(() => {
			if (!enabled) return;
			subs.add(setS);
			if (!timer) { void reload(); timer = setInterval(() => { void reload(); }, pollMs); }
			else setS(snap);
			return () => {
				subs.delete(setS);
				if (!subs.size && timer) { clearInterval(timer); timer = null; }
			};
		}, [enabled]);
		return { ...(enabled ? s : { data: null, loading: false, at: 0 }), reload };
	}
	return { use, reload };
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
export interface MineList { list: SbxSandbox[]; error: { status: number | null } | null; me: string | null }
let lastMine: SbxSandbox[] = [];
let me: string | null | undefined;
const mine = sharedRead<MineList>(async () => {
	if (me === undefined) { try { me = (await getMyUsername()).username ?? null; } catch { me = null; } }
	try {
		lastMine = await listSbxSandboxes();
		return { list: lastMine, error: null, me: me ?? null };
	} catch (e) {
		// Keep the last answer: a failed read is said, never drawn as "no sandboxes".
		return { list: lastMine, error: { status: e instanceof SbxError ? e.status : null }, me: me ?? null };
	}
}, 20_000);
/** Your own sbx sandboxes (identity /me/sbx/sandboxes), re-read every 20 s and on `reload` after a create or delete. */
export function useMySbx(enabled = true) {
	return mine.use(enabled);
}
export const reloadMySbx = () => mine.reload();

/** sbx usage from the shared reads, through the ONE selector. `admin` = read the admin list (the page's viewer is an
 *  admin); `mine` = read your own sbx list (the Sandboxes page). Two surfaces on one page that pass the same flags get
 *  the same numbers from the same answers. */
export function useSbxUsage(opts: { admin?: boolean; mine?: boolean } = {}): {
	usage: SbxUsage; roster: SbxRosterResult | null; nodes: ReturnType<typeof nodesOf>; models: Map<string, string>;
	maps: ReturnType<typeof useGpuMaps>; adminBoxes: AdminBoxes | null; mySbx: MineList | null;
} {
	const r = roster.use();
	const m = useGpuMaps();
	const a = admin.use(!!opts.admin);
	const y = mine.use(!!opts.mine);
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
		mine: opts.mine ? y.data?.list ?? [] : null,
		me: y.data?.me ?? null,
		models,
	}), [nodes, m.state, opts.admin, a.data, opts.mine, y.data, models]);
	return { usage, roster: res, nodes, models, maps: m, adminBoxes: opts.admin ? a.data : null, mySbx: opts.mine ? y.data : null };
}
function nodesOf(res: SbxRosterResult | null) {
	return res?.status === "ok" ? res.roster.nodes : null;
}
