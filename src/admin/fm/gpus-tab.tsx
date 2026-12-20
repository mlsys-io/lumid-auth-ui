// The GPU half of the Sandboxes page: every GPU machine at every site, how its cards are split (whole / MIG slices /
// KAI shares), and ONE list of who has what, with when each rental is due. For every signed-in user (operator
// 2026-11-29: "the fleet page shows clearly the sharing and slicing status for all rentals, to all users"); an admin's
// list also carries every CPU box and the renter's email, so it replaces the old per-machine tables AND the separate
// "All sandboxes" table (operator: "consolidate and optimize this page", "not showing due").
// Data: sandbox-control GET /api/gpu-map per site (+ /api/admin/sandboxes for admins). Words: lib/gpu-rental.ts (tested).
import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SbxCpuPanel, SbxGpuRows, useSbxRoster } from "./sbx-servers";
import { gpuServers } from "../../lib/sbx-roster-view";
import { getGpuMap, SANDBOX_SITES, type AdminSandbox } from "../../api/sandboxes";
import { machineName } from "../../lib/fleet-view";
import { listTasksForSite, listWorkers, type FmTask, type FmWorker } from "../../api/fm";
import { onWorkerFor, whoIs, workerJobRows } from "../../lib/worker-jobs";
import { fetchAdminUsers } from "../../api/super-admin";
import {
	RENTAL_KIND_WORD, dueIn, nodeFree, nodeSplit, policyLine, rentalRows, shortCard,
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

/** A site whose machines rent differently says so on its own row. AMD (2026-12-15): each box is one Radeon 8060S APU
 *  rented whole -- the card, the machine's memory (GPU and CPU share it) and its cores -- and its FlowMesh worker stops
 *  while a sandbox holds it. */
const SITE_NOTE: Record<string, string> = {
	amd: "AMD lab · each box rented whole: GPU and CPU share its memory",
};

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

function MachineRow({ n }: { n: GpuMapNode }) {
	return (
		<tr className="align-top" data-testid={`gpu-node-${n.node}`}>
			<td className="py-1.5 pl-3 pr-3">
				<span className="font-medium text-ink-900">{machineName(n.node)}</span>
				{n.ready === false && <span className="ml-1.5 rounded-full border border-brick-300 px-1.5 text-micro text-brick-700">offline</span>}
				{n.ready !== false && n.cordoned && <span className="ml-1.5 rounded-full border border-ember-300 px-1.5 text-micro text-ember-700">not taking new work</span>}
				{n.reslice?.changing && <span className="ml-1.5 rounded-full border border-ember-300 px-1.5 text-micro text-ember-700">re-slicing now</span>}
			</td>
			<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">
				{n.cards} × {shortCard(n.product)}{n.memory_gb ? ` · ${n.memory_gb} GB` : ""}
			</td>
			<td className="py-1.5 pr-3 text-ink-600" title="not reported by this site's map">—</td>
			<td className="py-1.5 pr-3">
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					<Cells n={n} />
					<span className="text-ink-600">{nodeSplit(n).join(" · ")}</span>
				</div>
			</td>
		</tr>
	);
}

type SiteState = { map: GpuMap | null; error: string | null };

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
	const [state, setState] = useState<Record<string, SiteState>>({});
	const sbxRes = useSbxRoster();
	// The roster names no card model; sandbox-control's GPU map does (nvidia.com/gpu.product), by machine name.
	const gpuModels = useMemo(() => {
		const m = new Map<string, string>();
		for (const s of Object.values(state)) for (const n of s.map?.nodes ?? []) if (n.product) m.set(machineName(n.node).toLowerCase(), shortCard(n.product));
		return m;
	}, [state]);
	const sbxGpuHosts = useMemo(
		() => new Set(sbxRes?.status === "ok" ? gpuServers(sbxRes.roster.nodes).map((v) => v.host.toLowerCase()) : []), [sbxRes]);
	const [loading, setLoading] = useState(true);
	const [now, setNow] = useState(() => Date.now());
	const load = useCallback(async () => {
		setLoading(true);
		const res = await Promise.all(SANDBOX_SITES.map(async (s) => {
			try { return [s, { map: await getGpuMap(s), error: null }] as const; }
			catch (e) {
				const code = (e as { response?: { status?: number } }).response?.status;
				return [s, { map: null, error: code ? `HTTP ${code}` : "no answer" }] as const;
			}
		}));
		setState(Object.fromEntries(res)); setLoading(false); setNow(Date.now());
	}, []);
	useEffect(() => {
		void load();
		const t = setInterval(() => { void load(); }, 30_000);
		return () => clearInterval(t);
	}, [load]);

	const maps = useMemo(() => SANDBOX_SITES.map((site) => ({ site, map: state[site]?.map ?? null })), [state]);
	const rows = useMemo(() => rentalRows(maps, admin?.items ?? [], SANDBOX_SITES), [maps, admin]);
	const fmJobs = useWorkerJobs(!!admin && show !== "machines");
	const directory = useUserDirectory(!!admin && show !== "machines");
	const jobs = useMemo(() => (fmJobs ? workerJobRows(fmJobs.tasks, fmJobs.workers, SANDBOX_SITES) : null), [fmJobs]);
	const policy = policyLine(maps);
	const unreadable = (admin?.sites ?? []).filter((x) => !x.ok);

	return (
		<div className="space-y-4" data-testid="fleet-gpus">
			{show !== "rentals" && <>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 max-w-3xl space-y-1">
					<h3 className={headCls}>Sandbox servers at every site</h3>
					<p className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-700">
						<Swatch cls="bg-plum-500" label="rented whole" />
						<Swatch cls="bg-gold-500" label="share taken" />
						<Swatch cls="bg-lagoon-500" label="MIG slice taken" />
						<Swatch cls="border border-ink-300 bg-card" label="free" />
						<Swatch cls="bg-brick-300" label="busy outside Kubernetes" />
					</p>
					{policy && <p className="text-caption text-ink-600">{policy}</p>}
				</div>
				{!compact && (
					<Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
						<RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} aria-hidden /> Refresh
					</Button>
				)}
			</div>

			<SbxCpuPanel res={sbxRes} />

			<h4 className={cn(headCls, "pt-1")}>GPU machines <span className="font-normal text-ink-600">— each card is rented whole or cut into 8 GB slices; what is free now</span></h4>
			<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
				<table className="w-full min-w-[40rem] text-caption">
					<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
						<tr>
							<th className="py-1.5 pl-3 pr-3 font-medium">Machine</th><th className="py-1.5 pr-3 font-medium">GPU</th>
							<th className="py-1.5 pr-3 font-medium">CPU cores</th><th className="py-1.5 pr-3 font-medium">Slots</th>
						</tr>
					</thead>
					<SbxGpuRows res={sbxRes} cols={4} models={gpuModels} />
					{SANDBOX_SITES.map((site) => {
						const st = state[site];
						// A machine the sandbox fleet owns shows above, cut into slices; its old map row (k8s MIG/KAI) would only repeat it.
						const mapNodes = st?.map?.nodes.filter((n) => !sbxGpuHosts.has(machineName(n.node).toLowerCase())) ?? [];
						return (
							<tbody key={site} className="divide-y divide-ink-100 border-t border-ink-200" data-testid={`gpu-site-${site}`}>
								<tr className="bg-ink-50/40">
									<td colSpan={4} className="py-1 pl-3 pr-3 text-micro font-semibold uppercase tracking-wide text-ink-700">
										{site}
										{SITE_NOTE[site] && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">{SITE_NOTE[site]}</span>}
										{st?.error && <span className="ml-2 font-normal normal-case tracking-normal text-brick-700">did not answer ({st.error})</span>}
										{!st && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">loading…</span>}
										{st?.map && !mapNodes.length && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">no GPU machines</span>}
									</td>
								</tr>
								{mapNodes.map((n) => <MachineRow key={n.node} n={n} />)}
							</tbody>
						);
					})}
				</table>
			</div>

			</>}

			{show !== "machines" && <div data-testid="gpu-rentals">
				<div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
					<h3 className={headCls}>
						Who has what <span className="font-normal text-ink-600">— {rows.length} {rows.length === 1 ? "rental" : "rentals"}
							{admin ? ", every GPU and CPU sandbox (admin view)" : ", every GPU rental at every site"}</span>
					</h3>
					{unreadable.length > 0 && (
						<span className="text-caption text-ember-700">
							{unreadable.map((x) => <span key={x.site} className="ml-2" title={x.error ?? undefined}>{x.site}: CPU boxes unreadable</span>)}
						</span>
					)}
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
							{rows.map((r) => (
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
							{!rows.length && (
								<tr><td colSpan={8} className="px-3 py-4 text-center text-ink-600">{loading ? "Loading…" : "Nothing is rented right now."}</td></tr>
							)}
						</tbody>
					</table>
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
