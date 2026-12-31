// Services (2026-12-10, operator-approved) — a tab of Research Fleet
// (/studio/research-fleet/services; /studio/services redirects). Two groups:
//   From apps — services a marketplace app offers (Backtest from Quant
//     Research; Simulator and Sandbox measurement from MLSys Research). Each
//     has ONE line: your quota first, then first come, first served. Its
//     owner and the operator change its limits, pause it, cancel items.
//   Lumid platform — the Fleet GPU lines per site (identity Phase 5) as service cards, then
//   Fleet, Data Warehouse, LLM: their own systems, linked.
// Above them, "Waiting and running now": every item in every app service's
// line, one row each (GET /me/services/queue) — yours with the run and
// Cancel, anyone else's as "another person". Read every 10 s while the tab is
// visible. Until identity serves the queue, "Yours, in a line now" stands in.
// Words come from lib/service-line.ts. A source that isn't there is left out.
// Under Lumid platform, "Your storage" (services 4a): each app's size from
// identity /me/storage (the scheduler measures them every few hours) with your
// quota (a warning only), and your files on machines per site from
// sandbox-control /api/storage. Words: lib/storage-words.ts, lib/storage-status.ts.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, ChevronDown, Pause, Play, SlidersHorizontal, X } from "lucide-react";
import { me } from "@/api/me";
import { getStorage, USER_SANDBOX_SITES } from "@/api/sandboxes";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { ServiceDetail } from "@/components/services/ServiceDetail";
import { CancelItemDialog, LimitsDialog, PauseDialog } from "@/components/services/ServiceControls";
import { StorageQuotaDialog } from "@/components/services/StorageQuotaDialog";
import { useAuth } from "@/hooks/useAuth";
import { TONES, type ToneKey } from "@/lib/tones";
import { gpuTodayLine } from "@/lib/research-usage";
import { plainCause } from "@/lib/activity";
import type { MeUsage } from "@/lib/spend";
import { appsSummary, asStorage, cleanupSummary, kindsLine, personalLine, quotaLine, type MeStorage } from "@/lib/storage-words";
import { formatBytes, usageLine, usageTone, type StorageUsage } from "@/lib/storage-status";
import { siteName } from "@/lib/fleet-view";
import {
	PLATFORM_LINKS, dailyUsedUp, hasLine, limitsWords, mineSummary, myItemWords, offeredBy, platformLineState, platformLineWords, queueByService,
	queueRowWords, queueSummary, serviceState, serviceStatusLine, youLine,
	type MyServiceItem, type PlatformServiceSummary, type QueueItem, type ServiceQueue, type ServiceState, type ServiceSummary, type ServicesList,
} from "@/lib/service-line";
import { cn } from "@/lib/utils";

const POLL_MS = 10_000;
const STATE_TONE: Record<ServiceState, ToneKey> = { free: "ok", busy: "running", full: "running", paused: "attention" };

export default function ServicesPage() {
	const [list, setList] = useState<ServicesList | null>(null);
	const [mine, setMine] = useState<MyServiceItem[]>([]);
	const [queue, setQueue] = useState<ServiceQueue | null>(null);
	const [usage, setUsage] = useState<MeUsage | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [tick, setTick] = useState(0);

	const load = useCallback(async () => {
		const [l, m, q] = await Promise.allSettled([me.services(), me.servicesMine(), me.servicesQueue()]);
		if (l.status === "fulfilled") { setList(l.value); setError(null); } else setError(l.reason);
		if (m.status === "fulfilled") setMine(m.value.items ?? []);
		if (q.status === "fulfilled") setQueue({ items: q.value?.items ?? [], as_of: q.value?.as_of });
	}, []);

	useEffect(() => {
		void load();
		// Today's GPU measurements across every app (the account cap): Fleet's quota line.
		me.usage(undefined, { since: new Date(Date.now() - 86_400_000).toISOString() }).then(setUsage).catch(() => {});
		const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
		return () => window.clearInterval(t);
	}, [load]);

	const changed = () => { setTick((n) => n + 1); void load(); };

	return (
		<div className="space-y-8 pb-10" data-page="services">
			{/* A tab of Research Fleet (2026-12-10): the page's header is Research Fleet's, so no title of its own. */}
			<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1" data-guide="services.page">
				<p className="min-w-0 flex-1 text-meta text-ink-700">Shared services your apps measure with. Each has a limited supply: your quota first, then first come, first served.</p>
				{mineSummary(mine) && <span className="text-meta font-medium text-ink-800" data-mine-summary>{mineSummary(mine)}</span>}
			</div>

			{error != null && !list ? (
				<ErrorState error={error} what="the services" onRetry={() => void load()} />
			) : !list ? (
				<div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
			) : (
				<>
					{!list.line_on && (
						<p className="rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-meta text-ember-700" role="status">
							The line is switched off: each measurement goes straight to its service, as before.
						</p>
					)}
					{queue
						? <QueueView items={queue.items} services={[...list.apps, ...list.platform.filter(hasLine)]} onChanged={changed} />
						: mine.length > 0 && <YourItems items={mine} services={[...list.apps, ...list.platform.filter(hasLine)]} onChanged={changed} />}

					<section className="space-y-3" aria-labelledby="svc-apps">
						<div>
							<h2 id="svc-apps" className="font-display text-h3 text-ink-900">From apps</h2>
							<p className="text-meta text-ink-600">Offered by apps in the Marketplace. Their owner and the operator set how many run at once.</p>
						</div>
						<ul className="space-y-3">
							{list.apps.map((s) => <AppServiceCard key={s.id} service={s} refreshKey={tick} onChanged={changed} />)}
						</ul>
					</section>

					<section className="space-y-3" aria-labelledby="svc-platform">
						<div>
							<h2 id="svc-platform" className="font-display text-h3 text-ink-900">Lumid platform</h2>
							<p className="text-meta text-ink-600">Run by Lumid. GPU jobs wait in one line per site, like the app services; the others keep their own systems. App services run on them.</p>
						</div>
						{list.platform.some(hasLine) && (
							<ul className="space-y-3">
								{list.platform.filter(hasLine).map((s) => <AppServiceCard key={s.id} service={s} refreshKey={tick} onChanged={changed} />)}
							</ul>
						)}
						<ul className="grid gap-3 sm:grid-cols-3">
							{list.platform.filter((s) => !hasLine(s)).map((s) => <PlatformCard key={s.id} service={s} usage={usage} />)}
						</ul>
						<YourStorage />
					</section>
				</>
			)}
		</div>
	);
}

function YourItems({ items, services, onChanged }: { items: MyServiceItem[]; services: ServiceSummary[]; onChanged: () => void }) {
	const [cancel, setCancel] = useState<MyServiceItem | null>(null);
	const svc = cancel ? services.find((s) => s.id === cancel.service) : undefined;
	return (
		<section className="space-y-2" aria-labelledby="svc-mine">
			<h2 id="svc-mine" className="eyebrow text-ink-600">Yours, in a line now</h2>
			<ul className="divide-y divide-ink-100 rounded-xl border border-ink-200 bg-card" data-your-items>
				{items.map((it) => (
					<li key={it.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
						<span className={cn("text-meta font-medium", it.line.admitted ? "text-lagoon-700" : "text-ink-900")}>{myItemWords(it)}</span>
						{(it.app || it.workflow) && (
							<span className="min-w-0 truncate text-caption text-ink-600">{[it.app, it.workflow].filter(Boolean).join(" › ")}</span>
						)}
						<span className="ml-auto flex items-center gap-2">
							{it.run_id && (
								<Link to={`/studio/runs/${encodeURIComponent(it.run_id)}`} className="text-caption font-medium text-gold-700 hover:underline">The run</Link>
							)}
							<Button variant="ghost" size="sm" className="h-7 px-2 text-caption" onClick={() => setCancel(it)}>
								<X className="h-3.5 w-3.5" aria-hidden />Cancel
							</Button>
						</span>
					</li>
				))}
			</ul>
			{cancel && (
				<CancelItemDialog service={svc ?? { id: cancel.service, tier: "app", title: cancel.title }} itemKey={cancel.key} yours
					onClose={() => setCancel(null)} onDone={onChanged} />
			)}
		</section>
	);
}

/** Every wait across the app services, always open: one row per item, grouped
 *  by service in identity's order (running first, then waiting by place). */
function QueueView({ items, services, onChanged }: { items: QueueItem[]; services: ServiceSummary[]; onChanged: () => void }) {
	const [cancel, setCancel] = useState<QueueItem | null>(null);
	const svc = cancel ? services.find((s) => s.id === cancel.service_id) : undefined;
	const now = Date.now();
	const groups = queueByService(items);
	return (
		<section className="space-y-2" aria-labelledby="svc-queue" data-queue>
			<div className="flex flex-wrap items-baseline gap-x-3">
				<h2 id="svc-queue" className="font-display text-h3 text-ink-900">Waiting and running now</h2>
				{items.length > 0 && <span className="text-meta text-ink-700" data-queue-summary>{queueSummary(items)}</span>}
			</div>
			{items.length === 0 ? (
				<p className="rounded-xl border border-dashed border-ink-200 px-4 py-3 text-meta text-ink-600" data-queue-empty>{queueSummary(items)}</p>
			) : (
				<div className="divide-y divide-ink-100 rounded-xl border border-ink-200 bg-card">
					{groups.map((g) => (
						<div key={g.id} className="px-4 py-2.5" data-queue-service={g.id}>
							<div className="flex flex-wrap items-baseline gap-x-2 pb-1">
								<h3 className="text-meta font-semibold text-ink-900">{g.title}</h3>
								{g.from && <span className="text-caption text-ink-600">{g.from}</span>}
							</div>
							<ul className="space-y-1">
								{g.items.map((it, i) => {
									const w = queueRowWords(it, now);
									return (
										<li key={it.key ?? `${g.id}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta" data-queue-row={it.state} data-mine={it.mine || undefined}>
											<span className={cn("w-24 flex-shrink-0 font-medium tabular-nums", it.state === "running" ? "text-lagoon-700" : "text-ink-900")}>{w.place}</span>
											<span className={cn("min-w-0 truncate", it.mine ? "font-medium text-ink-900" : "text-ink-600")}>{w.who}</span>
											{w.since && <span className="text-caption text-ink-600">{w.since}</span>}
											{w.held && <span className="text-caption font-medium text-ember-700" data-held>{w.held}</span>}
											{it.mine && (
												<span className="ml-auto flex items-center gap-2">
													{it.run_id && (
														<Link to={`/studio/runs/${encodeURIComponent(it.run_id)}`} className="text-caption font-medium text-gold-700 hover:underline">The run</Link>
													)}
													{it.key && (
														<Button variant="ghost" size="sm" className="h-7 px-2 text-caption" onClick={() => setCancel(it)}>
															<X className="h-3.5 w-3.5" aria-hidden />Cancel
														</Button>
													)}
												</span>
											)}
										</li>
									);
								})}
							</ul>
						</div>
					))}
				</div>
			)}
			{cancel?.key && (
				<CancelItemDialog service={svc ?? { id: cancel.service_id, tier: "app", title: cancel.service_title }} itemKey={cancel.key} yours
					onClose={() => setCancel(null)} onDone={onChanged} />
			)}
		</section>
	);
}

function AppServiceCard({ service: s, refreshKey, onChanged }: { service: ServiceSummary; refreshKey: number; onChanged: () => void }) {
	const [open, setOpen] = useState(false);
	const [dialog, setDialog] = useState<"limits" | "pause" | null>(null);
	const [resuming, setResuming] = useState(false);
	const [resumeError, setResumeError] = useState<string | null>(null);
	const state = serviceState(s);
	const tone = TONES[STATE_TONE[state]];
	const you = youLine(s.you);
	const limits = limitsWords(s.limits);

	const resume = async () => {
		setResuming(true); setResumeError(null);
		try { await me.patchService(s.id, { paused: false }); onChanged(); }
		catch (e) { setResumeError(plainCause(String((e as Error)?.message ?? e))); }
		finally { setResuming(false); }
	};

	return (
		<li className="rounded-xl border border-ink-200 bg-card shadow-e1" data-service={s.id} data-state={state}>
			<div className="flex flex-wrap items-start gap-3 px-4 py-3">
				<tone.Icon className={cn("mt-1 h-4 w-4 flex-shrink-0", tone.icon)} aria-hidden />
				<div className="min-w-0 flex-1 space-y-0.5">
					<div className="flex flex-wrap items-baseline gap-x-2">
						<h3 className="text-title font-semibold text-ink-900">{s.title}</h3>
						{offeredBy(s) && <span className="text-caption text-ink-600">{offeredBy(s)}</span>}
					</div>
					<p className={cn("text-meta font-medium", tone.text)} data-status-line>{serviceStatusLine(s)}</p>
					{you && <p className={cn("text-meta", dailyUsedUp(s.you) ? "text-ember-700" : "text-ink-700")}>{you}</p>}
					{limits && <p className="text-caption text-ink-600">{limits}</p>}
					{resumeError && <p className="text-caption text-brick-700" role="alert">Couldn't resume it: {resumeError}</p>}
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					{s.can_manage && (
						<>
							<Button variant="secondary" size="sm" onClick={() => setDialog("limits")}>
								<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Limits
							</Button>
							{s.paused ? (
								<Button variant="secondary" size="sm" disabled={resuming} onClick={() => void resume()}>
									<Play className="h-3.5 w-3.5" aria-hidden />Resume
								</Button>
							) : (
								<Button variant="secondary" size="sm" onClick={() => setDialog("pause")}>
									<Pause className="h-3.5 w-3.5" aria-hidden />Pause
								</Button>
							)}
						</>
					)}
					<Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
						{open ? "Hide the line" : "The line"}
						<ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} aria-hidden />
					</Button>
				</div>
			</div>
			{s.about && open && <p className="border-t border-ink-100 px-4 pt-3 text-meta text-ink-700">{s.about}</p>}
			{open && (
				<div className="px-4 pb-4 pt-3">
					<ServiceDetail service={s} refreshKey={refreshKey} onChanged={onChanged} />
				</div>
			)}
			{dialog === "limits" && <LimitsDialog service={s} onClose={() => setDialog(null)} onSaved={onChanged} />}
			{dialog === "pause" && <PauseDialog service={s} onClose={() => setDialog(null)} onSaved={onChanged} />}
		</li>
	);
}

function PlatformCard({ service: s, usage }: { service: PlatformServiceSummary; usage: MeUsage | null }) {
	const link = PLATFORM_LINKS[s.id];
	const quota = s.id === "fleet" ? gpuTodayLine(usage) : null;
	// Its own line, when identity can read it (the LLM pool, batch 2); nothing otherwise.
	const lineWords = platformLineWords(s);
	const lineState = platformLineState(s);
	const lineTone = lineState ? TONES[STATE_TONE[lineState]] : null;
	return (
		<li className="flex flex-col gap-2 rounded-xl border border-ink-200 bg-card px-4 py-3" data-platform={s.id}>
			<h3 className="text-body font-semibold text-ink-900">{s.title}</h3>
			{s.about && <p className="text-meta text-ink-700">{s.about}</p>}
			{lineWords && (
				<p className={cn("flex items-center gap-1.5 text-meta font-medium", lineTone?.text ?? "text-ink-700")} data-platform-line={lineState ?? undefined}>
					{lineTone && <lineTone.Icon className={cn("h-3.5 w-3.5 flex-shrink-0", lineTone.icon)} aria-hidden />}
					{lineWords}
				</p>
			)}
			{quota && <p className="text-caption text-ink-700">{quota}</p>}
			{link && (
				link.external
					? <a href={link.to} className="mt-auto inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline">{link.label}<ArrowUpRight className="h-3 w-3" aria-hidden /></a>
					: <Link to={link.to} className="mt-auto inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline">{link.label}<ArrowRight className="h-3 w-3" aria-hidden /></Link>
			)}
		</li>
	);
}

const USAGE_TONE = { ok: "text-ink-700", attention: "text-ember-700", failing: "text-brick-700" } as const;
const QUOTA_TONE: Record<"ok" | "near" | "over", string> = { ok: "text-ink-700", near: "text-ember-700", over: "text-brick-700" };

/** Your storage across the platform: each app Lumid runs for you, and your files on
 *  machines per site. Read once when the tab opens; a source that doesn't answer is left out. */
function YourStorage() {
	const [apps, setApps] = useState<MeStorage | null>(null);
	const [files, setFiles] = useState<Array<{ site: string; rows: StorageUsage[] }>>([]);
	const [settingQuota, setSettingQuota] = useState(false);
	const [reread, setReread] = useState(0);
	const { user } = useAuth();
	// The operator's "Set quota" (identity's admin route answers admins only; this only hides the button).
	const operator = user?.role === "admin" || user?.role === "super_admin";
	useEffect(() => {
		let live = true;
		me.storage().then((v) => { if (live) setApps(asStorage(v)); }).catch(() => {});
		Promise.allSettled(USER_SANDBOX_SITES.map(async (site) => ({ site, rows: ((await getStorage(site)).mine ?? []).filter((u) => u.used_bytes > 0) })))
			.then((res) => {
				if (!live) return;
				setFiles(res.flatMap((r) => (r.status === "fulfilled" && r.value.rows.length > 0 ? [r.value] : [])));
			});
		return () => { live = false; };
	}, [reread]);
	if (!apps && files.length === 0 && !operator) return null;
	const quota = quotaLine(apps?.quota, apps?.quota_source);
	const personal = personalLine(apps);
	return (
		<div className="space-y-2" data-your-storage>
			<div className="flex flex-wrap items-center gap-2">
				<h3 className="eyebrow flex-1 text-ink-600">Your storage</h3>
				{operator && (
					<Button variant="secondary" size="sm" onClick={() => setSettingQuota(true)} data-set-quota>
						<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Set quota
					</Button>
				)}
			</div>
			{settingQuota && <StorageQuotaDialog onClose={() => setSettingQuota(false)} onSaved={() => setReread((n) => n + 1)} />}
			<div className="grid gap-3 md:grid-cols-2">
				{apps && (
					<div className="min-w-0 space-y-2 rounded-xl border border-ink-200 bg-card px-4 py-3" data-storage-apps>
						<div className="space-y-0.5">
							<h4 className="text-body font-semibold text-ink-900">Apps</h4>
							<p className="text-meta text-ink-700">{appsSummary(apps)}</p>
							{quota && <p className={cn("text-meta font-medium", QUOTA_TONE[quota.level])} data-storage-quota={quota.level}>{quota.text}</p>}
						</div>
						{apps.apps.length > 0 && (
							<ul className="divide-y divide-ink-100">
								{apps.apps.slice(0, 8).map((a) => (
									<li key={a.app} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
										<Link to={`/studio/a/${encodeURIComponent(a.app)}/manage#storage`} className="min-w-0 truncate text-meta font-medium text-ink-900 hover:underline">{a.app}</Link>
										<span className="text-meta tabular-nums text-ink-800">{formatBytes(a.bytes)}</span>
										<span className="min-w-0 basis-full truncate text-caption text-ink-600 sm:basis-auto">{kindsLine(a)}</span>
									</li>
								))}
							</ul>
						)}
						{apps.apps.length > 8 && <p className="text-caption text-ink-600">and {apps.apps.length - 8} more</p>}
						{personal && <p className="text-caption text-ink-600">{personal}</p>}
						{cleanupSummary(apps.cleanup) && <p className="text-caption text-ink-600" data-storage-cleanup>{cleanupSummary(apps.cleanup)}</p>}
					</div>
				)}
				{files.length > 0 && (
					<div className="min-w-0 space-y-2 rounded-xl border border-ink-200 bg-card px-4 py-3" data-storage-files>
						<div className="space-y-0.5">
							<h4 className="text-body font-semibold text-ink-900">Files on machines</h4>
							<p className="text-meta text-ink-700">Your homes, sandbox homes and local disks, per site (empty ones left out).</p>
						</div>
						<ul className="space-y-2">
							{files.map((f) => (
								<li key={f.site} className="space-y-0.5">
									<p className="text-caption font-semibold text-ink-800">{siteName(f.site)}</p>
									<ul className="space-y-0.5">
										{f.rows.map((u, i) => (
											<li key={`${u.kind}-${u.machine}-${i}`} className={cn("text-meta", USAGE_TONE[usageTone(u.used_bytes, u.limit_bytes)])}>{usageLine(u)}</li>
										))}
									</ul>
								</li>
							))}
						</ul>
						<Link to="/studio/research-fleet/storage" className="inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline">Storage on each site<ArrowRight className="h-3 w-3" aria-hidden /></Link>
					</div>
				)}
			</div>
		</div>
	);
}
