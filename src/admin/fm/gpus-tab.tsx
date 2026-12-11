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
import { getGpuMap, SANDBOX_SITES, type AdminSandbox } from "../../api/sandboxes";
import { listWorkersForSite, type FmWorker } from "../../api/fm";
import { AMD_SITE } from "./amd-notice";
import { machineName } from "../../lib/fleet-view";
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
			<td className="py-1.5 pr-3">
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					<Cells n={n} />
					<span className="text-ink-600">{nodeSplit(n).join(" · ")}</span>
				</div>
			</td>
			<td className={cn("py-1.5 pr-3", n.ready === false ? "text-brick-700" : "text-ink-700")}>{nodeFree(n)}</td>
		</tr>
	);
}

type SiteState = { map: GpuMap | null; error: string | null };
export interface AdminBoxes { items: AdminSandbox[]; sites: { site: string; ok: boolean; error?: string | null }[] }

/** `show` picks one half for pages that place them apart (lum.id/code: machines on Overview, "Who has what" on
 *  Users / Keys, operator 2026-11-30); the Sandboxes page shows both. */
/** `compact` = embedded in another page (lum.id/code): headings in that page's style, no Refresh of its own (the map
 *  refreshes itself every 30 s). */
export default function GpusTab({ admin, show = "all", compact = false }: { admin?: AdminBoxes | null; show?: "all" | "machines" | "rentals"; compact?: boolean }) {
	const headCls = compact ? "text-sm font-medium text-ink-800" : "text-sm font-semibold text-ink-800";
	const [state, setState] = useState<Record<string, SiteState>>({});
	const [loading, setLoading] = useState(true);
	const [now, setNow] = useState(() => Date.now());
	// The AMD boxes are FlowMesh workers, not sandbox-control nodes, so they have no
	// /api/gpu-map — their split columns (whole / MIG / share) do not exist there at
	// all. Reading the worker registry is the only truthful source, and it is why they
	// get their own block instead of rows blended into the table above: a blended row
	// would imply an AMD box can be rented in slices, which it cannot.
	const [boxes, setBoxes] = useState<FmWorker[] | null>(null);
	const [boxErr, setBoxErr] = useState<string | null>(null);
	// amd is NOT in FEDERATOR_PUBLIC_READ_SITES (home,office), so the worker list is
	// admin-only. A non-admin gets 401/403 — hide the block rather than print "did not
	// answer" forever: a per-caller permission boundary is not an outage, and a
	// permanent red line trains people to ignore the one that is.
	const [boxDenied, setBoxDenied] = useState(false);
	const loadBoxes = useCallback(async () => {
		try {
			setBoxes(await listWorkersForSite(AMD_SITE));
			setBoxErr(null); setBoxDenied(false);
		} catch (e) {
			const code = (e as { response?: { status?: number } }).response?.status;
			setBoxDenied(code === 401 || code === 403);
			setBoxErr(code ? `HTTP ${code}` : "no answer");
		}
	}, []);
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
		void loadBoxes();
		const t = setInterval(() => { void load(); void loadBoxes(); }, 30_000);
		return () => clearInterval(t);
	}, [load, loadBoxes]);

	const maps = useMemo(() => SANDBOX_SITES.map((site) => ({ site, map: state[site]?.map ?? null })), [state]);
	const rows = useMemo(() => rentalRows(maps, admin?.items ?? [], SANDBOX_SITES), [maps, admin]);
	const policy = policyLine(maps);
	const unreadable = (admin?.sites ?? []).filter((x) => !x.ok);

	return (
		<div className="space-y-4" data-testid="fleet-gpus">
			{show !== "rentals" && <>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 max-w-3xl space-y-1">
					<h3 className={headCls}>GPUs at every site</h3>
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

			<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
				<table className="w-full min-w-[40rem] text-caption">
					<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
						<tr>
							<th className="py-1.5 pl-3 pr-3 font-medium">Machine</th><th className="py-1.5 pr-3 font-medium">GPUs</th>
							<th className="py-1.5 pr-3 font-medium">How it is split</th><th className="py-1.5 pr-3 font-medium">Free now</th>
						</tr>
					</thead>
					{SANDBOX_SITES.map((site) => {
						const st = state[site];
						return (
							<tbody key={site} className="divide-y divide-ink-100 border-t border-ink-200" data-testid={`gpu-site-${site}`}>
								<tr className="bg-ink-50/40">
									<td colSpan={4} className="py-1 pl-3 pr-3 text-micro font-semibold uppercase tracking-wide text-ink-700">
										{site}
										{st?.error && <span className="ml-2 font-normal normal-case tracking-normal text-brick-700">did not answer ({st.error})</span>}
										{!st && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">loading…</span>}
										{st?.map && !st.map.nodes.length && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">no GPU machines</span>}
									</td>
								</tr>
								{st?.map?.nodes.map((n) => <MachineRow key={n.node} n={n} />)}
							</tbody>
						);
					})}
				</table>
			</div>

			{/* AMD (FlowMesh) — a separate block, not more rows in the table above.
			    Those columns (whole card / MIG slice / KAI share / free) are
			    sandbox-control concepts; an AMD box is one machine with one unified
			    GPU and no rental model, so it can answer "is it free" and nothing
			    else. Blending rows upward would promise slicing these boxes do not do. */}
			{!boxDenied && <div className="overflow-x-auto rounded-lg border border-ink-200 bg-card" data-testid="gpu-amd">
				<table className="w-full min-w-[40rem] text-caption">
					<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
						<tr>
							<th className="py-1.5 pl-3 pr-3 font-medium">Machine</th><th className="py-1.5 pr-3 font-medium">GPUs</th>
							<th className="py-1.5 pr-3 font-medium">How it is split</th><th className="py-1.5 pr-3 font-medium">Free now</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-ink-100 border-t border-ink-200" data-testid={`gpu-site-${AMD_SITE}`}>
						<tr className="bg-ink-50/40">
							<td colSpan={4} className="py-1 pl-3 pr-3 text-micro font-semibold uppercase tracking-wide text-ink-700">
								{AMD_SITE}
								<span className="ml-2 font-normal normal-case tracking-normal text-ink-600">FlowMesh boxes — one session each, no slicing or sharing</span>
								{boxErr && <span className="ml-2 font-normal normal-case tracking-normal text-brick-700">did not answer ({boxErr})</span>}
								{!boxErr && !boxes && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">loading…</span>}
								{boxes && !boxes.length && <span className="ml-2 font-normal normal-case tracking-normal text-ink-600">no GPU machines</span>}
							</td>
						</tr>
						{(boxes ?? []).map((w) => {
							const alias = w.alias || w.node_alias || w.id;
							const dev = w.hardware?.gpu?.devices?.[0];
							const cards = w.hardware?.gpu?.devices?.length ?? 0;
							const free = String(w.status) === "IDLE";
							const memGb = dev?.memory_total_bytes ? Math.round(dev.memory_total_bytes / 1024 ** 3) : null;
							return (
								<tr key={w.id} className="align-top" data-testid={`gpu-node-${alias}`}>
									<td className="py-1.5 pl-3 pr-3">
										<span className="font-medium text-ink-900">{machineName(alias)}</span>
										{String(w.status) === "OFFLINE" && <span className="ml-1.5 rounded-full border border-brick-300 px-1.5 text-micro text-brick-700">offline</span>}
									</td>
									<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">
										{cards} × {shortCard(dev?.name ?? null)}{memGb ? ` · ${memGb} GB` : ""}
									</td>
									<td className="py-1.5 pr-3 text-ink-600">
										{/* One unified GPU, one session. Say so rather than leaving a dash
										    that could read as "not measured yet". */}
										not split — one session per box
									</td>
									<td className={cn("py-1.5 pr-3", free ? "text-lagoon-700" : "text-ink-700")}>
										{free ? "free" : String(w.status).toLowerCase()}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>}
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
			</div>}
		</div>
	);
}
