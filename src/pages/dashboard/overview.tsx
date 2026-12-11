import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
	Activity,
	Cpu,
	Layers,
	Loader2,
	Server,
	Users,
	Zap,
	LineChart,
	ShieldCheck,
	ChevronRight,
} from 'lucide-react';
import {
	type Cluster,
	type Node,
	type Worker,
} from '@/api/cluster';
import {
	listUsers,
	listAudit,
	type AdminUserRow,
	type AuditEntry,
} from '@/api/users';
import { listNodes as fmListNodes, listWorkers as fmListWorkers } from "../../api/fm";
import { fmNodesToNodes, fmWorkersToWorkers, sitesToClusters } from "./fm-adapter";
import { isSessionExpired } from '@/api/client';

// /studio/admin/ landing — operational snapshot for cluster owners.
// AppLayout already supplies the welcome chrome + sidebar nav, so this
// page is content-only: 4 headline tiles, a per-cluster breakdown,
// the GPU inventory roll-up, and the recent admin activity feed.

interface Snapshot {
	clusters: Cluster[] | null;
	nodes: Node[] | null;
	workers: Worker[] | null;
	users: { rows: AdminUserRow[]; total: number } | null;
	audit: AuditEntry[] | null;
}

export default function AdminOverview() {
	const [snap, setSnap] = useState<Snapshot>({
		clusters: null,
		nodes: null,
		workers: null,
		users: null,
		audit: null,
	});
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			// Fleet inventory comes from the LIVE federation (`/fm`), not the
			// lumid_cluster mirror these tiles used to read. The mirror is one
			// site, refreshed by a CronJob every 4 minutes; `/fm` is every site,
			// now. Users + audit still come from identity, which is their home.
			//
			// Read from the MERGED routes only. A per-site call carries the
			// caller's own token and is entitlement-scoped, so an ordinary admin
			// can get HTTP 200 with an empty array — which would render here as
			// "the fleet is down" with nothing to explain it.
			const [fnR, fwR, uR, aR] = await Promise.allSettled([
				fmListNodes(),
				fmListWorkers(),
				listUsers({ page_size: 200 }),
				listAudit({ page_size: 12 }),
			]);
			if (cancelled) return;
			for (const r of [fnR, fwR, uR, aR]) {
				if (r.status === 'rejected' && isSessionExpired(r.reason)) return;
			}
			// `sites[]` is the per-site reachability block from ?shape=full — the
			// only thing that distinguishes "this mesh is unreachable" from "this
			// mesh has no workers". Prefer the nodes fan-out's view, falling back
			// to the workers one if nodes failed outright.
			const siteStatuses =
				fnR.status === 'fulfilled'
					? fnR.value.sites
					: fwR.status === 'fulfilled'
						? fwR.value.sites
						: null;
			setSnap({
				clusters: siteStatuses ? sitesToClusters(siteStatuses) : null,
				nodes: fnR.status === 'fulfilled' ? fmNodesToNodes(fnR.value.items) : null,
				workers: fwR.status === 'fulfilled' ? fmWorkersToWorkers(fwR.value.items) : null,
				users:
					uR.status === 'fulfilled'
						? { rows: uR.value.users, total: uR.value.total }
						: null,
				audit: aR.status === 'fulfilled' ? aR.value.entries : null,
			});
			setLoading(false);
		})();
		return () => {
			cancelled = true;
		};
	}, []);

	return (
		<div className="space-y-6">
			<div className="flex items-center justify-between">
				{/* Page identity lives in the top strip (deriveMeta /dashboard fallback). */}
				<p className="text-xs text-muted-foreground">
					Live snapshot from cluster registry · refreshed on page load
				</p>
				{loading && (
					<Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
				)}
			</div>

			{/* Admin areas — quick links into each section group. Surfaces the
			    QuantArena / Lumid Market admin (otherwise reachable only by URL
			    after the shell merge). */}
			<section>
				<h2 className="text-xs font-semibold uppercase tracking-wide text-plum-700 mb-3 flex items-center gap-1.5">
					<ShieldCheck className="w-3 h-3" />
					Admin areas
				</h2>
				<div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
					<AreaLink to="/studio/admin/users"        icon={Users}     label="People & access" hint="Users, roles, invitations, audit" />
					<AreaLink to="/studio/research-fleet"     icon={Server}    label="Research Fleet"   hint="Sandboxes, storage, shared services and the API" />
					<AreaLink to="/studio/admin/competitions" icon={LineChart} label="Lumid Market admin" hint="Competitions, markets, templates, jobs" />
					<AreaLink to="/status/operations"         icon={Activity}  label="Operations status" hint="Stack health, resource + venue, bottomlines" />
					<AreaLink to="/code"                     icon={Zap}       label="Claude quota"      hint="Org Claude Code usage — 5h / 7d limits" />
				</div>
			</section>

			<section>
				<h2 className="text-xs font-semibold uppercase tracking-wide text-plum-700 mb-3 flex items-center gap-1.5">
					<Activity className="w-3 h-3" />
					Headline metrics
				</h2>
				<div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
					<ClusterStat data={snap.clusters} />
					<NodeStat data={snap.nodes} />
					<WorkerStat data={snap.workers} />
					<UserStat data={snap.users} />
				</div>
			</section>

			<div className="grid gap-6 lg:grid-cols-2">
				<ClusterBreakdown
					clusters={snap.clusters}
					nodes={snap.nodes}
					workers={snap.workers}
					loading={loading}
				/>
				<GpuInventory workers={snap.workers} loading={loading} />
			</div>

			<RecentActivity entries={snap.audit} loading={loading} />
		</div>
	);
}

// ─── Admin-area quick link ────────────────────────────────────────────

function AreaLink({
	to, icon: Icon, label, hint,
}: {
	to: string;
	icon: React.ComponentType<{ className?: string }>;
	label: string;
	hint: string;
}) {
	return (
		<Link
			to={to}
			className="group flex items-center gap-3 rounded-lg border bg-card px-4 py-3 hover:border-plum-300 hover:shadow-sm transition-colors"
		>
			<div className="w-9 h-9 shrink-0 rounded-lg bg-plum-50 text-plum-600 flex items-center justify-center">
				<Icon className="w-[18px] h-[18px]" />
			</div>
			<div className="min-w-0 flex-1">
				<div className="text-sm font-medium truncate">{label}</div>
				<div className="text-xs text-muted-foreground truncate">{hint}</div>
			</div>
			<ChevronRight className="w-4 h-4 shrink-0 text-ink-600 group-hover:text-plum-600" />
		</Link>
	);
}

// ─── Stat tiles ───────────────────────────────────────────────────────

function StatTile({
	icon: Icon,
	label,
	to,
	primary,
	primaryHint,
	secondary,
	tone = 'default',
}: {
	icon: React.ComponentType<{ className?: string }>;
	label: string;
	to: string;
	primary: React.ReactNode;
	primaryHint?: string;
	secondary: React.ReactNode;
	tone?: 'default' | 'good' | 'warn' | 'bad';
}) {
	const toneCls =
		tone === 'good'
			? 'border-l-gold-500'
			: tone === 'warn'
				? 'border-l-ember-500'
				: tone === 'bad'
					? 'border-l-brick-500'
					: 'border-l-plum-500';
	return (
		<Link
			to={to}
			className={`group block rounded-lg border border-ink-200 border-l-[3px] ${toneCls} bg-card p-3 hover:shadow-sm hover:border-plum-300 transition-all`}
		>
			<div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
				<Icon className="w-3.5 h-3.5" />
				{label}
			</div>
			<div className="text-h2 font-semibold leading-tight">{primary}</div>
			{primaryHint && (
				<div className="text-nano text-muted-foreground mt-0.5">{primaryHint}</div>
			)}
			<div className="text-xs text-muted-foreground mt-1.5 line-clamp-2">{secondary}</div>
		</Link>
	);
}

function ClusterStat({ data }: { data: Cluster[] | null }) {
	if (data === null) return <ErrorTile icon={Layers} label="Clusters" to="/studio/research-fleet/sandboxes#gpus" />;
	const active = data.filter((c) => c.status === 'active').length;
	const pending = data.filter((c) => c.status === 'pending').length;
	const disabled = data.filter((c) => c.status === 'disabled').length;
	const tone = data.length === 0 ? 'default' : active === 0 ? 'warn' : 'good';
	return (
		<StatTile
			icon={Layers}
			label="Clusters"
			to="/studio/research-fleet/sandboxes#gpus"
			primary={active}
			primaryHint={`of ${data.length} total`}
			secondary={
				pending + disabled === 0
					? 'All active'
					: [
							pending ? `${pending} pending` : '',
							disabled ? `${disabled} disabled` : '',
						]
							.filter(Boolean)
							.join(' · ')
			}
			tone={tone}
		/>
	);
}

function NodeStat({ data }: { data: Node[] | null }) {
	if (data === null) return <ErrorTile icon={Server} label="Nodes" to="/studio/research-fleet/sandboxes#gpus" />;
	const active = data.filter((n) => n.status === 'active').length;
	const draining = data.filter((n) => n.status === 'draining').length;
	const offline = data.filter((n) => n.status === 'offline').length;
	const stale = data.filter((n) => isStale(n.last_seen, 300)).length;
	const tone =
		data.length === 0
			? 'default'
			: offline > 0 || stale > active / 2
				? 'bad'
				: draining > 0 || stale > 0
					? 'warn'
					: 'good';
	return (
		<StatTile
			icon={Server}
			label="Nodes"
			to="/studio/research-fleet/sandboxes#gpus"
			primary={active}
			primaryHint={`of ${data.length} total`}
			secondary={
				offline + draining + stale === 0
					? 'All healthy'
					: [
							offline ? `${offline} offline` : '',
							draining ? `${draining} draining` : '',
							stale ? `${stale} stale (>5min)` : '',
						]
							.filter(Boolean)
							.join(' · ')
			}
			tone={tone}
		/>
	);
}

function WorkerStat({ data }: { data: Worker[] | null }) {
	if (data === null) return <ErrorTile icon={Cpu} label="Workers" to="/studio/research-fleet/sandboxes#gpus" />;
	const idle = data.filter((w) => w.status === 'idle').length;
	const busy = data.filter((w) => w.status === 'busy').length;
	const starting = data.filter((w) => w.status === 'starting').length;
	const lost = data.filter((w) => w.status === 'lost').length;
	const stopped = data.filter((w) => w.status === 'stopped').length;
	const live = idle + busy;
	const stale = data.filter(
		(w) => (w.status === 'idle' || w.status === 'busy') && isStale(w.last_heartbeat, 300),
	).length;
	const gpu = data.filter((w) => w.type === 'gpu').length;
	const tone =
		data.length === 0
			? 'default'
			: lost > 0 || (stale > 0 && stale === live)
				? 'bad'
				: starting > 0 || stale > 0
					? 'warn'
					: 'good';
	return (
		<StatTile
			icon={Cpu}
			label="Workers"
			to="/studio/research-fleet/sandboxes#gpus"
			primary={
				<>
					{live}
					<span className="text-read text-muted-foreground"> / {data.length}</span>
				</>
			}
			primaryHint={`${idle} idle · ${busy} busy${gpu ? ` · ${gpu} GPU` : ''}`}
			secondary={
				lost + starting + stopped + stale === 0
					? 'All heartbeating'
					: [
							lost ? `${lost} lost` : '',
							starting ? `${starting} starting` : '',
							stale ? `${stale} stale heartbeat` : '',
							stopped ? `${stopped} stopped` : '',
						]
							.filter(Boolean)
							.join(' · ')
			}
			tone={tone}
		/>
	);
}

function UserStat({
	data,
}: {
	data: { rows: AdminUserRow[]; total: number } | null;
}) {
	if (data === null) return <ErrorTile icon={Users} label="Users" to="/studio/admin/users" />;
	const admins = data.rows.filter((u) => u.role === 'admin').length;
	const superAdmins = data.rows.filter((u) => u.role === 'super_admin').length;
	const suspended = data.rows.filter((u) => u.status === 'suspended').length;
	const pending = data.rows.filter((u) => u.status === 'pending').length;
	const tone = suspended > 0 ? 'warn' : 'default';
	return (
		<StatTile
			icon={Users}
			label="Users"
			to="/studio/admin/users"
			primary={data.total}
			primaryHint={`${admins} admin · ${superAdmins} super_admin`}
			secondary={
				suspended > 0
					? `${suspended} suspended${pending ? ` · ${pending} pending` : ''}`
					: pending > 0
						? `${pending} pending verification`
						: 'No suspended accounts'
			}
			tone={tone}
		/>
	);
}

function ErrorTile({
	icon: Icon,
	label,
	to,
}: {
	icon: React.ComponentType<{ className?: string }>;
	label: string;
	to: string;
}) {
	return (
		<StatTile
			icon={Icon}
			label={label}
			to={to}
			primary={<span className="text-muted-foreground">—</span>}
			secondary="Couldn't load"
			tone="default"
		/>
	);
}

// ─── Per-cluster breakdown ────────────────────────────────────────────

function ClusterBreakdown({
	clusters,
	nodes,
	workers,
	loading,
}: {
	clusters: Cluster[] | null;
	nodes: Node[] | null;
	workers: Worker[] | null;
	loading: boolean;
}) {
	const rows = useMemo(() => {
		if (!clusters || !nodes || !workers) return [];
		return clusters.map((c) => {
			const cNodes = nodes.filter((n) => n.cluster_id === c.id);
			const cWorkers = workers.filter((w) => w.cluster_id === c.id);
			const live = cWorkers.filter((w) => w.status === 'idle' || w.status === 'busy').length;
			const lost = cWorkers.filter((w) => w.status === 'lost').length;
			const gpus = cWorkers.filter((w) => w.type === 'gpu').length;
			return { cluster: c, nodes: cNodes, workers: cWorkers, live, lost, gpus };
		});
	}, [clusters, nodes, workers]);

	return (
		<Panel
			title="Clusters"
			icon={Layers}
			loading={loading && (clusters === null || nodes === null || workers === null)}
			loadFailed={!loading && (clusters === null || nodes === null || workers === null)}
			empty={!loading && rows.length === 0 ? 'No clusters yet.' : undefined}
		>
			<table className="w-full text-xs">
				<thead className="text-nano uppercase text-muted-foreground">
					<tr className="border-b border-ink-100">
						<th className="text-left font-medium py-1.5 px-2">Name</th>
						<th className="text-left font-medium py-1.5 px-2">Status</th>
						<th className="text-right font-medium py-1.5 px-2">Nodes</th>
						<th className="text-right font-medium py-1.5 px-2">Workers</th>
						<th className="text-right font-medium py-1.5 px-2">GPU</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((r) => (
						<tr key={r.cluster.id} className="border-b border-ink-50 last:border-0 hover:bg-ink-50/50">
							<td className="py-1.5 px-2">
								<Link
									to={`/studio/admin/clusters/${r.cluster.id}`}
									className="font-medium hover:text-plum-600"
								>
									{r.cluster.name}
								</Link>
								{r.cluster.region && (
									<span className="text-nano text-muted-foreground ml-1.5">{r.cluster.region}</span>
								)}
							</td>
							<td className="py-1.5 px-2">
								<StatusPill status={r.cluster.status} />
							</td>
							<td className="py-1.5 px-2 text-right tabular-nums">
								{r.nodes.filter((n) => n.status === 'active').length}
								<span className="text-muted-foreground">/{r.nodes.length}</span>
							</td>
							<td className="py-1.5 px-2 text-right tabular-nums">
								{r.live}
								<span className="text-muted-foreground">/{r.workers.length}</span>
								{r.lost > 0 && (
									<span className="ml-1 text-brick-600 text-nano">+{r.lost} lost</span>
								)}
							</td>
							<td className="py-1.5 px-2 text-right tabular-nums">{r.gpus}</td>
						</tr>
					))}
				</tbody>
			</table>
		</Panel>
	);
}

function StatusPill({ status }: { status: string }) {
	const cls =
		status === 'active'
			? 'bg-gold-100 text-gold-700 border-gold-200'
			: status === 'pending'
				? 'bg-ember-100 text-ember-700 border-ember-200'
				: 'bg-ink-100 text-ink-600 border-ink-200';
	return (
		<span
			className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-nano border ${cls}`}
		>
			{status}
		</span>
	);
}

// ─── GPU inventory roll-up ────────────────────────────────────────────

function GpuInventory({
	workers,
	loading,
}: {
	workers: Worker[] | null;
	loading: boolean;
}) {
	const rows = useMemo(() => {
		if (!workers) return [];
		const m = new Map<string, { live: number; total: number }>();
		for (const w of workers) {
			if (w.type !== 'gpu') continue;
			const key = String(w.gpu_index != null ? `gpu#${w.gpu_index}` : 'gpu');
			void key;
			// We don't have model on Worker — group by gpu+role instead.
			const k = `${w.role} GPU`;
			const prev = m.get(k) || { live: 0, total: 0 };
			prev.total += 1;
			if (w.status === 'idle' || w.status === 'busy') prev.live += 1;
			m.set(k, prev);
		}
		return Array.from(m.entries()).sort((a, b) => b[1].total - a[1].total);
	}, [workers]);

	const cpuLive = useMemo(() => {
		if (!workers) return { live: 0, total: 0 };
		const cpu = workers.filter((w) => w.type === 'cpu');
		return {
			live: cpu.filter((w) => w.status === 'idle' || w.status === 'busy').length,
			total: cpu.length,
		};
	}, [workers]);

	return (
		<Panel
			title="Compute mix"
			icon={Cpu}
			loading={loading && workers === null}
			loadFailed={!loading && workers === null}
			empty={!loading && workers !== null && workers.length === 0 ? 'No workers enrolled.' : undefined}
		>
			<table className="w-full text-xs">
				<thead className="text-nano uppercase text-muted-foreground">
					<tr className="border-b border-ink-100">
						<th className="text-left font-medium py-1.5 px-2">Pool</th>
						<th className="text-right font-medium py-1.5 px-2">Live</th>
						<th className="text-right font-medium py-1.5 px-2">Total</th>
					</tr>
				</thead>
				<tbody>
					{cpuLive.total > 0 && (
						<tr className="border-b border-ink-50 hover:bg-ink-50/50">
							<td className="py-1.5 px-2">CPU</td>
							<td className="py-1.5 px-2 text-right tabular-nums">{cpuLive.live}</td>
							<td className="py-1.5 px-2 text-right tabular-nums text-muted-foreground">
								{cpuLive.total}
							</td>
						</tr>
					)}
					{rows.map(([k, v]) => (
						<tr key={k} className="border-b border-ink-50 last:border-0 hover:bg-ink-50/50">
							<td className="py-1.5 px-2 capitalize">{k}</td>
							<td className="py-1.5 px-2 text-right tabular-nums">{v.live}</td>
							<td className="py-1.5 px-2 text-right tabular-nums text-muted-foreground">
								{v.total}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</Panel>
	);
}

// ─── Recent admin activity ────────────────────────────────────────────

function RecentActivity({
	entries,
	loading,
}: {
	entries: AuditEntry[] | null;
	loading: boolean;
}) {
	return (
		<Panel
			title="Recent activity"
			icon={Zap}
			loading={loading && entries === null}
			loadFailed={!loading && entries === null}
			empty={
				!loading && entries !== null && entries.length === 0
					? 'No recent admin activity.'
					: undefined
			}
			rightAction={
				<Link
					to="/studio/admin/audit"
					className="text-nano text-muted-foreground hover:text-plum-600"
				>
					View all →
				</Link>
			}
		>
			<ul className="divide-y divide-ink-100">
				{entries?.map((e) => (
					<ActivityRow key={e.id} entry={e} />
				))}
			</ul>
		</Panel>
	);
}

function ActivityRow({ entry }: { entry: AuditEntry }) {
	const ok = !entry.status || (entry.status >= 200 && entry.status < 400);
	const dotCls = ok
		? 'bg-gold-400'
		: entry.status && entry.status >= 500
			? 'bg-brick-500'
			: 'bg-ember-500';
	const ago = relativeTime(entry.created_at);
	return (
		<li className="px-3 py-2 text-xs flex items-center gap-2.5 hover:bg-ink-50/60">
			<span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
			<span className="font-mono text-nano text-muted-foreground w-12 shrink-0">
				{entry.method || '—'}
			</span>
			<span className="font-mono text-micro truncate flex-1">
				{entry.path || entry.event}
			</span>
			{entry.status != null && (
				<span
					className={`text-nano font-mono shrink-0 ${ok ? 'text-ink-600' : 'text-brick-600'}`}
				>
					{entry.status}
				</span>
			)}
			<span
				className="text-nano text-muted-foreground w-10 text-right shrink-0"
				title={entry.created_at}
			>
				{ago}
			</span>
		</li>
	);
}

// ─── Panel + helpers ──────────────────────────────────────────────────

function Panel({
	title,
	icon: Icon,
	children,
	loading,
	loadFailed,
	empty,
	rightAction,
}: {
	title: string;
	icon: React.ComponentType<{ className?: string }>;
	children: React.ReactNode;
	loading?: boolean;
	loadFailed?: boolean;
	empty?: string;
	rightAction?: React.ReactNode;
}) {
	return (
		<div className="rounded-lg border border-ink-200 bg-card">
			<div className="px-3 py-2 border-b border-ink-100 flex items-center justify-between">
				<div className="text-xs font-medium text-ink-700 flex items-center gap-1.5">
					<Icon className="w-3 h-3 text-plum-600" />
					{title}
				</div>
				{rightAction}
			</div>
			{loading ? (
				<div className="px-3 py-6 text-xs text-muted-foreground flex items-center justify-center gap-2">
					<Loader2 className="w-3 h-3 animate-spin" />
					Loading…
				</div>
			) : loadFailed ? (
				<div className="px-3 py-6 text-xs text-muted-foreground text-center">
					Couldn't load.
				</div>
			) : empty ? (
				<div className="px-3 py-6 text-xs text-muted-foreground text-center">{empty}</div>
			) : (
				children
			)}
		</div>
	);
}

function isStale(ts: string | undefined | null, thresholdSec: number): boolean {
	if (!ts) return true;
	const t = new Date(ts).getTime();
	if (!Number.isFinite(t)) return true;
	return (Date.now() - t) / 1000 > thresholdSec;
}

function relativeTime(ts: string): string {
	const t = new Date(ts).getTime();
	if (!Number.isFinite(t)) return '—';
	const ageS = Math.max(0, Math.floor((Date.now() - t) / 1000));
	if (ageS < 60) return `${ageS}s`;
	if (ageS < 3600) return `${Math.floor(ageS / 60)}m`;
	if (ageS < 86400) return `${Math.floor(ageS / 3600)}h`;
	return `${Math.floor(ageS / 86400)}d`;
}
