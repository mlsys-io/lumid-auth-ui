// The GPU half of the Sandboxes page: every GPU machine at every site, how its cards are split (whole / MIG slices /
// KAI shares), and ONE list of who has what, with when each rental is due. For every signed-in user (operator
// 2026-11-29: "the fleet page shows clearly the sharing and slicing status for all rentals, to all users"); an admin's
// list also carries every CPU box and the renter's email, so it replaces the old per-machine tables AND the separate
// "All sandboxes" table (operator: "consolidate and optimize this page", "not showing due").
// Data: sandbox-control GET /api/gpu-map per site (+ /api/admin/sandboxes for admins). Words: lib/gpu-rental.ts (tested).
//
// USAGE IS ONE COUNT (2026-12-22, operator: "the ui need to align in usage"). "Who has what" lists sbx sandboxes from the
// roster the server grid counts (one row per server with sandboxes; the roster names no owners) plus the whole GB10 /
// AMD 395 boxes sbx rents through an old site. sandbox-control's own boxes are OLD SSH boxes: a separate list, "Old SSH
// boxes (being retired)", never counted as sbx usage. A machine the sbx roster lists is drawn once, as its sbx tile,
// even while its agent reports no GPU yet. Words: lib/sbx-usage.ts, lib/sbx-roster-view.ts (both tested).
import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SbxSection, SiteTag, siteTileCls, useSbxRoster } from "./sbx-servers";
import { rosterHosts, sbxRunning } from "../../lib/sbx-roster-view";
import { legacyBySite, oldBoxesNote, oldBoxesTitle, splitRentals, whoHasWhatRows, whoHasWhatTitle, type UsageRow } from "../../lib/sbx-usage";
import { getGpuMap, SANDBOX_SITES, type AdminSandbox } from "../../api/sandboxes";
import { machineName, siteName } from "../../lib/fleet-view";
import { listTasksForSite, listWorkers, type FmTask, type FmWorker } from "../../api/fm";
import { onWorkerFor, whoIs, workerJobRows } from "../../lib/worker-jobs";
import { fetchAdminUsers } from "../../api/super-admin";
import {
	RENTAL_KIND_WORD, dueIn, nodeFree, nodeSplit, rentalRows, shortCard,
	type GpuMap, type GpuMapNode, type RentalRow,
} from "../../lib/gpu-rental";

const KIND_TONE: Record<RentalRow["kind"], string> = {
	dedicated: "border-plum-300 bg-plum-50 text-plum-700",
	share: "border-gold-300 bg-gold-50 text-gold-700",
	slice: "border-lagoon-300 bg-lagoon-50 text-lagoon-700",
	system: "border-ink-300 bg-ink-50 text-ink-700",
	cpu: "border-ink-300 bg-card text-ink-700",
};
const KIND_WORD: Record<RentalRow["kind"], string> = { ...RENTAL_KIND_WORD, cpu: "CPU" };
const USAGE_TONE: Record<UsageRow["kind"], string> = {
	CPU: KIND_TONE.cpu, GPU: KIND_TONE.slice, "Whole GB10": KIND_TONE.dedicated, "Whole AMD 395": KIND_TONE.dedicated,
};

/** A site whose machines rent differently says so on its own row. AMD (2026-12-15): each box is one Radeon 8060S APU
 *  rented whole -- the card, the machine's memory (GPU and CPU share it) and its cores -- and its FlowMesh worker stops
 *  while a sandbox holds it. */

/** One cell per unit of the machine: whole cards, then the shares or slices they are cut into. Legend in the header. */
function Cells({ n }: { n: GpuMapNode }) {
	const cells: { cls: string; title: string }[] = [];
	const plain = Math.max(0, n.whole.total - n.whole.kai_shared);
	for (let i = 0; i < plain; i++) {
		const taken = i < n.whole.taken;
		cells.push({ cls: taken ? "bg-plum-500" : "border border-ink-300 bg-card", title: taken ? "whole card, rented" : "whole card, free" });
	}
	if (n.shares && n.whole.kai_shared) {
		const total = n.whole.kai_shared * n.shares.per_card;
		for (let i = 0; i < total; i++) {
			cells.push({ cls: i < n.shares.taken ? "bg-gold-500" : "border border-gold-300 bg-gold-50", title: i < n.shares.taken ? "share, taken" : "share, free" });
		}
	}
	for (const s of n.slices) {
		for (let i = 0; i < s.total; i++) {
			cells.push({ cls: i < s.taken ? "bg-lagoon-500" : "border border-lagoon-300 bg-lagoon-50", title: `MIG ${s.slice}, ${i < s.taken ? "taken" : "free"}` });
		}
	}
	for (let i = 0; i < n.hidden; i++) cells.push({ cls: "bg-brick-300", title: "busy outside Kubernetes" });
	return (
		<div className={cn("flex flex-wrap gap-1", n.ready === false && "opacity-40 grayscale")} aria-hidden>
			{cells.map((c, i) => <span key={i} title={c.title} className={cn("h-3 w-3 rounded-sm", c.cls)} />)}
		</div>
	);
}

function Swatch({ cls, label }: { cls: string; label: string }) {
	return <span className="whitespace-nowrap"><span className={cn("mr-1 inline-block h-2.5 w-2.5 rounded-sm align-middle", cls)} />{label}</span>;
}

function MachineCard({ n, site }: { n: GpuMapNode; site: string }) {
	const off = n.ready === false;
	return (
		<div className={cn("rounded-md border p-1.5 text-micro", siteTileCls(site))} data-testid={`gpu-node-${n.node}`}>
			<div className="flex items-center gap-1.5">
				<span className={cn("h-2 w-2 shrink-0 rounded-full", off ? "bg-brick-500" : n.cordoned || n.reslice?.changing ? "bg-ember-500" : "bg-gold-500")} />
				<span className="min-w-0 truncate font-medium text-ink-900">{machineName(n.node)}</span>
				<SiteTag site={site} label={siteName(site) || site} />
			</div>
			<div className="mt-0.5 truncate text-ink-700">{n.cards} × {shortCard(n.product)}{n.memory_gb ? ` · ${n.memory_gb} GB` : ""}</div>
			<div className="mt-1"><Cells n={n} /></div>
			<div className="mt-0.5 text-ink-700">
				{off ? "offline" : n.reslice?.changing ? "re-slicing now" : n.cordoned ? "not taking new work" : nodeSplit(n).join(" · ")}
			</div>
		</div>
	);
}

type SiteState = { map: GpuMap | null; error: string | null };

// ONE read of every site's GPU map, shared by every mounted GpusTab and the /code summary (the same numbers on one page
// come from the same answer). Polled every 30 s while anything is mounted.
type MapsSnap = { state: Record<string, SiteState>; loading: boolean; at: number };
let mapsSnap: MapsSnap = { state: {}, loading: true, at: 0 };
const mapsSubs = new Set<(s: MapsSnap) => void>();
let mapsTimer: ReturnType<typeof setInterval> | null = null;
let mapsInFlight: Promise<void> | null = null;
function publishMaps(next: MapsSnap) { mapsSnap = next; for (const f of mapsSubs) f(next); }
function loadMaps(): Promise<void> {
	if (mapsInFlight) return mapsInFlight;
	publishMaps({ ...mapsSnap, loading: true });
	mapsInFlight = (async () => {
		const res = await Promise.all(SANDBOX_SITES.map(async (s) => {
			try { return [s, { map: await getGpuMap(s), error: null }] as const; }
			catch (e) {
				const code = (e as { response?: { status?: number } }).response?.status;
				return [s, { map: null, error: code ? `HTTP ${code}` : "no answer" }] as const;
			}
		}));
		publishMaps({ state: Object.fromEntries(res), loading: false, at: Date.now() });
	})().finally(() => { mapsInFlight = null; });
	return mapsInFlight;
}
export function useGpuMaps(): MapsSnap & { reload: () => Promise<void> } {
	const [snap, setSnap] = useState(mapsSnap);
	useEffect(() => {
		mapsSubs.add(setSnap);
		if (!mapsTimer) { void loadMaps(); mapsTimer = setInterval(() => { void loadMaps(); }, 30_000); }
		else setSnap(mapsSnap);
		return () => {
			mapsSubs.delete(setSnap);
			if (!mapsSubs.size && mapsTimer) { clearInterval(mapsTimer); mapsTimer = null; }
		};
	}, []);
	return { ...snap, reload: loadMaps };
}

/** sbx usage from the two reads every surface shares: the roster (running per server) and the GPU maps (sbx's GB10 /
 *  AMD 395 boxes at old sites). `running` is null until the roster answers. */
export function useSbxUsage() {
	const roster = useSbxRoster();
	const maps = useGpuMaps();
	const nodes = roster?.status === "ok" ? roster.roster.nodes : null;
	const legacy = useMemo(() => {
		const rows = rentalRows(SANDBOX_SITES.map((site) => ({ site, map: maps.state[site]?.map ?? null })), [], SANDBOX_SITES);
		return legacyBySite(splitRentals(rows).sbx);
	}, [maps.state]);
	const running = useMemo(() => (nodes ? sbxRunning(nodes, legacy) : null), [nodes, legacy]);
	return { roster, nodes, running, legacy };
}

/** user id -> email + name, for naming a job's submitter. Read once, all pages (an unreadable list leaves ids as recorded). */
function useUserDirectory(enabled: boolean) {
	const [users, setUsers] = useState<Map<string, { email: string; name?: string }>>(() => new Map());
	useEffect(() => {
		if (!enabled) return;
		let alive = true;
		(async () => {
			const m = new Map<string, { email: string; name?: string }>();
			try {
				for (let page = 1; page <= 25; page++) {
					const r = await fetchAdminUsers(page, 200);
					for (const u of r.users) m.set(u.id, { email: u.email, name: u.name });
					if (m.size >= r.total || !r.users.length) break;
				}
			} catch { /* ids stay as recorded */ }
			if (alive) setUsers(m);
		})();
		return () => { alive = false; };
	}, [enabled]);
	return users;
}

/** FlowMesh jobs on workers, for an admin (operator 2026-12-16: "who is running flowmesh jobs on each worker"). Workers
 *  come from the merged registry (sees every site, and which are BUSY); jobs are each site's DISPATCHED tasks, read
 *  per site, so a site that answers empty or not at all is said instead of drawn idle. */
function useWorkerJobs(enabled: boolean) {
	const [data, setData] = useState<{ tasks: FmTask[]; workers: FmWorker[]; errors: string[] } | null>(null);
	useEffect(() => {
		if (!enabled) return;
		let alive = true;
		const load = async () => {
			try {
				const w = await listWorkers();
				const sites = [...new Set(w.items.map((x) => x.site).filter((x): x is string => !!x))];
				const errors = w.sites.filter((x) => !x.ok).map((x) => `${x.site}: workers unreadable`);
				const per = await Promise.all(sites.map(async (site) => {
					try { return { tasks: await listTasksForSite(site, { status: "DISPATCHED" }), error: null }; }
					catch (e) {
						const code = (e as { response?: { status?: number } }).response?.status;
						return { tasks: [] as FmTask[], error: `${site}: jobs unreadable${code ? ` (HTTP ${code})` : ""}` };
					}
				}));
				if (alive) setData({ tasks: per.flatMap((p) => p.tasks), workers: w.items, errors: [...errors, ...per.flatMap((p) => (p.error ? [p.error] : []))] });
			} catch { if (alive) setData({ tasks: [], workers: [], errors: ["FlowMesh did not answer"] }); }
		};
		void load();
		const t = setInterval(() => { void load(); }, 30_000);
		return () => { alive = false; clearInterval(t); };
	}, [enabled]);
	return data;
}
export interface AdminBoxes { items: AdminSandbox[]; sites: { site: string; ok: boolean; error?: string | null }[] }

/** `show` picks one half for pages that place them apart (lum.id/code: machines on Overview, "Who has what" on
 *  Users / Keys, operator 2026-11-30); the Sandboxes page shows both. */
/** `compact` = embedded in another page (lum.id/code): headings in that page's style, no Refresh of its own (the map
 *  refreshes itself every 30 s). */
export default function GpusTab({ admin, show = "all", compact = false }: { admin?: AdminBoxes | null; show?: "all" | "machines" | "rentals"; compact?: boolean }) {
	const headCls = compact ? "text-sm font-medium text-ink-800" : "text-sm font-semibold text-ink-800";
	const { state, loading, reload: load, at } = useGpuMaps();
	const sbxRes = useSbxRoster();
	// The roster names no card model; sandbox-control's GPU map does (nvidia.com/gpu.product), by machine name.
	const gpuModels = useMemo(() => {
		const m = new Map<string, string>();
		for (const s of Object.values(state)) for (const n of s.map?.nodes ?? []) if (n.product) m.set(machineName(n.node).toLowerCase(), shortCard(n.product));
		return m;
	}, [state]);
	const nodes = sbxRes?.status === "ok" ? sbxRes.roster.nodes : null;
	// Every name a roster server goes by, GPU or not: h0 / s0 join the roster while their agent is still CPU-only, and
	// they must not show again under "Not in sandbox control" (coordinator 2026-12-22: never shown twice).
	const sbxHosts = useMemo(() => rosterHosts(nodes ?? []), [nodes]);
	const now = at || Date.now();

	const maps = useMemo(() => SANDBOX_SITES.map((site) => ({ site, map: state[site]?.map ?? null })), [state]);
	const rows = useMemo(() => rentalRows(maps, admin?.items ?? [], SANDBOX_SITES), [maps, admin]);
	const { sbx: sbxRows, old: oldRows } = useMemo(() => splitRentals(rows), [rows]);
	const legacy = useMemo(() => legacyBySite(sbxRows), [sbxRows]);
	const running = useMemo(() => (nodes ? sbxRunning(nodes, legacy) : null), [nodes, legacy]);
	const usage = useMemo(() => whoHasWhatRows(nodes, sbxRows, gpuModels), [nodes, sbxRows, gpuModels]);
	const fmJobs = useWorkerJobs(!!admin && show !== "machines");
	const directory = useUserDirectory(!!admin && show !== "machines");
	const jobs = useMemo(() => (fmJobs ? workerJobRows(fmJobs.tasks, fmJobs.workers, SANDBOX_SITES) : null), [fmJobs]);
	const unreadable = (admin?.sites ?? []).filter((x) => !x.ok);
	const rest = useMemo(() => SANDBOX_SITES.flatMap((site) => (state[site]?.map?.nodes ?? [])
		.filter((n) => !sbxHosts.has(machineName(n.node).toLowerCase()) && !sbxHosts.has(n.node.toLowerCase())).map((n) => ({ site, n }))), [state, sbxHosts]);
	const viaApi = useMemo(() => rest.filter(({ n }) => /GB10|8060S/i.test(n.product ?? "")), [rest]);
	const viaApiBySite = useMemo(() => {
		const m: Record<string, number> = {};
		for (const { site } of viaApi) m[site] = (m[site] ?? 0) + 1;
		return m;
	}, [viaApi]);
	const outside = useMemo(() => rest.filter((x) => !viaApi.includes(x)), [rest, viaApi]);

	return (
		<div className="space-y-4" data-testid="fleet-gpus">
			{show !== "rentals" && <>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 max-w-3xl space-y-1">
					<h3 className={headCls}>Sandbox servers at every site <span className="font-normal text-ink-600">— CPU and GPU, quota and use</span></h3>
					<p className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-700">
						<span className="font-medium text-ink-800">vGPU instances</span>
						<Swatch cls="bg-plum-500" label="rented whole" />
						<Swatch cls="bg-gold-500" label="share taken" />
						<Swatch cls="bg-lagoon-500" label="MIG slice taken" />
						<Swatch cls="border border-ink-300 bg-card" label="free" />
						<Swatch cls="bg-brick-300" label="busy outside Kubernetes" />
					</p>
				</div>
				{!compact && (
					<Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
						<RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} aria-hidden /> Refresh
					</Button>
				)}
			</div>

				<SbxSection res={sbxRes} models={gpuModels}
					// GB10 and Radeon 8060S machines are created, billed and killed through the sandbox API now (their own site runs the box):
					// they sit in the same grid as every other server, no heading of their own (operator 2026-12-22).
					extraCount={viaApi.length} extraBySite={viaApiBySite} legacyBySite={legacy}
					extras={viaApi.map(({ site, n }) => <MachineCard key={`${site}/${n.node}`} n={n} site={site} />)}
					others={(() => {
					// Machines sandbox control doesn't run (old k8s MIG / KAI maps): listed apart, same card shape.
					const bad = SANDBOX_SITES.filter((site) => state[site]?.error);
					if (!outside.length && !bad.length) return null;
					return (
						<div data-testid="gpu-other-machines">
							{outside.length > 0 && (<>
							<div className="mb-1 text-micro text-ink-600">Not in sandbox control</div>
							<div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-1">
								{outside.map(({ site, n }) => <MachineCard key={`${site}/${n.node}`} n={n} site={site} />)}
							</div></>)}
							{bad.map((site) => <p key={site} className="mt-1 text-micro text-brick-700">{site}: did not answer ({state[site]?.error})</p>)}
						</div>
					);
				})()} />

			</>}

			{show !== "machines" && <div data-testid="gpu-rentals">
				<div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
					<h3 className={headCls} data-testid="who-has-what-title" data-count={running?.total ?? ""}>
						Who has what <span className="font-normal text-ink-600">— sbx sandboxes, {whoHasWhatTitle(running)}</span>
					</h3>
				</div>
				<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
					<table className="w-full min-w-[48rem] text-caption">
						<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
							<tr>
								<th className="py-1.5 pl-3 pr-3 font-medium">Who</th><th className="py-1.5 pr-3 font-medium">Sandbox</th>
								<th className="py-1.5 pr-3 font-medium">Where</th><th className="py-1.5 pr-3 font-medium">Kind</th>
								<th className="py-1.5 pr-3 font-medium">Size</th><th className="py-1.5 pr-3 font-medium">State</th>
								<th className="py-1.5 pr-3 font-medium">GPU use, last hour</th><th className="py-1.5 pr-3 font-medium">Due</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-ink-100">
							{usage.map((r) => (
								<tr key={r.key} className="align-top" data-testid="sbx-usage-row" data-source={r.source} data-count={r.count}>
									<td className="py-1.5 pl-3 pr-3">
										{r.who
											? <><div className="text-ink-900">{r.who}</div>{r.email && <div className="text-micro text-ink-600">{r.email}</div>}</>
											: <span className="text-ink-600" title="The sbx roster counts sandboxes per server; it names no owners.">not listed by sbx</span>}
									</td>
									<td className={cn("py-1.5 pr-3 text-ink-700", r.source === "legacy" && "font-mono")}>{r.sandbox}</td>
									<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">
										{siteName(r.site) || r.site}{r.machine ? ` · ${machineName(r.machine)}` : " · waiting for a machine"}
									</td>
									<td className="py-1.5 pr-3">
										<span className={cn("whitespace-nowrap rounded-full border px-2 text-micro", USAGE_TONE[r.kind])}>{r.kind}</span>
									</td>
									<td className="py-1.5 pr-3 text-ink-700">{r.what}</td>
									<td className="py-1.5 pr-3 text-ink-700">{r.state}</td>
									<td className={cn("py-1.5 pr-3", r.useWarn ? "text-ember-700" : "text-ink-700")}>{r.use}</td>
									<td className={cn("whitespace-nowrap py-1.5 pr-3", r.due != null && r.due - now < 3600_000 ? "text-ember-700" : "text-ink-700")}
										title={r.due != null ? new Date(r.due).toLocaleString() : "no due time reported"}>
										{r.due != null ? dueIn(r.due, now) : "—"}
									</td>
								</tr>
							))}
							{!usage.length && (
								<tr><td colSpan={8} className="px-3 py-4 text-center text-ink-600">
									{!sbxRes || loading ? "Loading…" : running ? "No sbx sandbox is running right now." : whoHasWhatTitle(null)}
								</td></tr>
							)}
						</tbody>
					</table>
				</div>

				<div className="mt-5" data-testid="old-ssh-boxes">
					<div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
						<h3 className={headCls} data-testid="old-ssh-boxes-title" data-count={oldRows.length}>{oldBoxesTitle(oldRows.length)}</h3>
						{unreadable.length > 0 && (
							<span className="text-caption text-ember-700">
								{unreadable.map((x) => <span key={x.site} className="ml-2" title={x.error ?? undefined}>{x.site}: CPU boxes unreadable</span>)}
							</span>
						)}
					</div>
					<p className="mb-2 max-w-3xl text-caption text-ink-600">{oldBoxesNote(!!admin)}</p>
					{oldRows.length > 0 && (
					<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
						<table className="w-full min-w-[48rem] text-caption">
							<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
								<tr>
									<th className="py-1.5 pl-3 pr-3 font-medium">Who</th><th className="py-1.5 pr-3 font-medium">Sandbox</th>
									<th className="py-1.5 pr-3 font-medium">Where</th><th className="py-1.5 pr-3 font-medium">Kind</th>
									<th className="py-1.5 pr-3 font-medium">Size</th><th className="py-1.5 pr-3 font-medium">State</th>
									<th className="py-1.5 pr-3 font-medium">GPU use, last hour</th><th className="py-1.5 pr-3 font-medium">Due</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-ink-100">
								{oldRows.map((r) => (
									<tr key={r.key} className="align-top" data-testid="gpu-rental-row">
										<td className="py-1.5 pl-3 pr-3">
											<div className="text-ink-900">{r.user ?? "—"}</div>
											{r.email && <div className="text-micro text-ink-600">{r.email}</div>}
										</td>
										<td className="py-1.5 pr-3 font-mono text-ink-700">{r.sandbox}</td>
										<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">
											{r.site}{r.machine ? ` · ${machineName(r.machine)}` : " · waiting for a machine"}
										</td>
										<td className="py-1.5 pr-3">
											<span className={cn("rounded-full border px-2 text-micro", KIND_TONE[r.kind])}>{KIND_WORD[r.kind]}</span>
										</td>
										<td className="py-1.5 pr-3 text-ink-700">{r.what}</td>
										<td className="py-1.5 pr-3 text-ink-700">{r.phase}</td>
										<td className={cn("py-1.5 pr-3", r.useWarn ? "text-ember-700" : "text-ink-700")}>{r.use}</td>
										<td className={cn("whitespace-nowrap py-1.5 pr-3", r.due != null && r.due - now < 3600_000 ? "text-ember-700" : "text-ink-700")}
											title={r.due != null ? new Date(r.due).toLocaleString() : "no due time reported"} data-testid="gpu-rental-due">
											{dueIn(r.due, now)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					)}
				</div>
				{admin && (
					<div className="mt-5" data-testid="fm-worker-jobs">
						<div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
							<h3 className={headCls}>
								FlowMesh jobs on workers <span className="font-normal text-ink-600">— {jobs ? `${jobs.rows.length} running` : "loading…"}</span>
							</h3>
							{fmJobs && fmJobs.errors.length > 0 && (
								<span className="text-caption text-ember-700">{fmJobs.errors.map((e) => <span key={e} className="ml-2">{e}</span>)}</span>
							)}
						</div>
						<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
							<table className="w-full min-w-[40rem] text-caption">
								<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
									<tr>
										<th className="py-1.5 pl-3 pr-3 font-medium">Worker</th><th className="py-1.5 pr-3 font-medium">Who</th>
										<th className="py-1.5 pr-3 font-medium">Job</th><th className="py-1.5 pr-3 font-medium">On the worker for</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-ink-100">
									{jobs?.rows.map((r) => (
										<tr key={r.key} className="align-top" data-testid="fm-worker-job-row">
											<td className="whitespace-nowrap py-1.5 pl-3 pr-3 text-ink-700">{r.site} · {r.worker}</td>
											<td className="py-1.5 pr-3">
												{(() => { const w = whoIs(r.who, directory); return w
													? <><div className="text-ink-900">{w.text}</div>{w.sub && <div className="text-micro text-ink-600">{w.sub}</div>}</>
													: <span className="text-ink-600">not recorded</span>; })()}
											</td>
											<td className="py-1.5 pr-3 font-mono text-ink-700">{r.job}</td>
											<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">{onWorkerFor(r.since, now)}</td>
										</tr>
									))}
									{jobs?.hiddenBusy.map((h) => (
										<tr key={`${h.site}/${h.worker}`} data-testid="fm-worker-busy-hidden">
											<td className="whitespace-nowrap py-1.5 pl-3 pr-3 text-ink-700">{h.site} · {h.worker}</td>
											<td colSpan={3} className="py-1.5 pr-3 text-ink-600">Busy, but its job is not visible to this login</td>
										</tr>
									))}
									{jobs && !jobs.rows.length && !jobs.hiddenBusy.length && (
										<tr><td colSpan={4} className="px-3 py-4 text-center text-ink-600">No FlowMesh job is running on a worker right now.</td></tr>
									)}
								</tbody>
							</table>
						</div>
					</div>
				)}
			</div>}
		</div>
	);
}
