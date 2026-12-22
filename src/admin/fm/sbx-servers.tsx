// The sbx fleet in one section, one roster read: SbxSection (summary line, site legend, every server as one flat grid of tiles colour-coded by site;
// a GPU box also shows its 8 GB slices). Data: api/sbxRoster.ts
// (read-only roster). Words and grouping: lib/sbx-roster-view.ts (tested).
// Until the roster is connected the section says so in one line and the GPU table carries on with the old map alone.
import { Fragment, useMemo, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { SbxRosterResult } from "../../api/sbxRoster";
import { olderRunningWords, whoHasWhatTitle, type SbxUsage } from "../../lib/sbx-usage";
import { cpuPools, flatServers, fleetWorkLine, gpuServers, runningWords, serverCountWords, siteSlot, totalUsageLine, unavailableNote, type ChipKind, type CpuPool, type GpuServerView, type ServerView, type SliceCell } from "../../lib/sbx-roster-view";

const STATE_TONE: Record<ServerView["stateTone"], string> = {
	ok: "border-gold-300 bg-gold-50 text-gold-700",
	warn: "border-ember-300 bg-ember-50 text-ember-700",
	bad: "border-brick-300 bg-brick-50 text-brick-700",
};
const CHIP_CLS: Record<ChipKind, string> = {
	free: "border border-ink-300 bg-card",
	whole: "bg-plum-500",
	slice: "bg-lagoon-500",
	down: "bg-brick-300",
};

// Site colours: chart-1..8 tints, written out so Tailwind sees each class. Text stays ink-700+ on the faint tint (>= 4.5:1);
// the site name in the tile's top-right corner and in the legend carries the meaning, colour only helps.
export const SITE_TILE = ["border-chart-1/60 bg-chart-1/10", "border-chart-2/60 bg-chart-2/10", "border-chart-3/60 bg-chart-3/10", "border-chart-4/60 bg-chart-4/10",
	"border-chart-5/60 bg-chart-5/10", "border-chart-6/60 bg-chart-6/10", "border-chart-7/60 bg-chart-7/10", "border-chart-8/60 bg-chart-8/10"] as const;
export const SITE_TAG = ["bg-chart-1/25", "bg-chart-2/25", "bg-chart-3/25", "bg-chart-4/25", "bg-chart-5/25", "bg-chart-6/25", "bg-chart-7/25", "bg-chart-8/25"] as const;
const SITE_DOT = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5", "bg-chart-6", "bg-chart-7", "bg-chart-8"] as const;

/** The site name, top-right of a tile, on the site's colour. */
export function SiteTag({ site, label }: { site: string; label: string }) {
	return <span className={cn("ml-auto max-w-[45%] shrink-0 truncate rounded px-1 text-nano font-medium text-ink-900", SITE_TAG[siteSlot(site)])} data-testid={`sbx-site-tag-${site}`}>{label}</span>;
}
export const siteTileCls = (site: string) => SITE_TILE[siteSlot(site)];

/** A thin bar: how much of a server's cores or memory is reserved. Text beside it says the same in words. */
function Bar({ pct, label }: { pct: number; label: string }) {
	return (
		<div className="min-w-[5rem]">
			<div className="h-1.5 overflow-hidden rounded-full bg-ink-100" role="img" aria-label={`${label} (${pct}%)`}>
				<div className={cn("h-full rounded-full", pct >= 90 ? "bg-ember-500" : "bg-ink-500")} style={{ width: `${pct}%` }} />
			</div>
			<div className="mt-0.5 whitespace-nowrap text-micro text-ink-700">{label}</div>
		</div>
	);
}

const SLICE_CLS: Record<"free" | "taken" | "down", string> = {
	free: "border border-lagoon-300 bg-lagoon-50",
	taken: "bg-lagoon-500",
	down: "bg-brick-300",
};
const DOT_CLS: Record<ServerView["stateTone"], string> = { ok: "bg-gold-500", warn: "bg-ember-500", bad: "bg-brick-500" };

/** One 8 GB slice of a card. */
function SliceDot({ c }: { c: SliceCell }) {
	return <span title={c.title} className={cn("h-2.5 min-w-0 max-w-3 flex-1 rounded-sm", SLICE_CLS[c.kind])} />;
}

/** One server, as little text as fits: name and cluster, what it is, cores in use, and for a GPU box its slices. */
export function ServerCard({ v, g, site, siteLabel }: { v: ServerView; g?: GpuServerView; site: string; siteLabel: string }) {
	const vcpu = v.vcpuText.replace(" in use", "");
	return (
		<div className={cn("rounded-md border p-1.5 text-micro", siteTileCls(site))} data-testid={`sbx-server-${v.hostname}`} data-site={site}>
			<div className="flex items-center gap-1.5">
				<span className={cn("h-2 w-2 shrink-0 rounded-full", DOT_CLS[v.stateTone])} title={v.stateWord} />
				<span className="min-w-0 truncate font-medium text-ink-900">{v.hostname}</span>
				<SiteTag site={site} label={siteLabel} />
			</div>
			<div className="mt-0.5 truncate text-ink-700" title={g?.cardsText}>{g ? g.cardsText : `CPU · ${vcpu}`}</div>
			{v.stateTone !== "ok" && <div className="truncate text-ember-700">{v.stateWord}</div>}
			<div className="mt-1"><Bar pct={v.vcpuPct} label={g ? vcpu : ""} /></div>
			{g && (
				<div className="mt-1" data-testid={`sbx-gpu-${g.host}`} data-lines={g.layout.lines} title={`${g.slicesText} · ${g.splitText}`}>
					{!g.layout.grouped ? (
						<div className="flex gap-0.5" aria-hidden>
							{g.cells.map((c) => <SliceDot key={c.key} c={c} />)}
						</div>
					) : (
						// Too many dots for one row (s0: 4 x 17): the cards wrap, each card's dots kept together (lib sliceLayout).
						<div className="grid gap-x-1 gap-y-0.5" style={{ gridTemplateColumns: `repeat(${g.layout.perLine}, minmax(0, 1fr))` }} aria-hidden>
							{g.layout.cards.map((k) => (
								<div key={k.card} className="flex min-w-0 gap-px overflow-hidden" data-testid="sbx-gpu-card" data-card={k.card}>
									{k.cells.map((c) => <SliceDot key={c.key} c={c} />)}
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

const POOL_CLS: Record<CpuPool["kind"], { dot: string; track: string }> = {
	gvisor: { dot: "bg-lagoon-500", track: "bg-lagoon-100" },
	microvm: { dot: "bg-plum-500", track: "bg-plum-100" },
};

/** CPU in use on gVisor servers and on microVM servers: two bars on one line, a rule between them, one colour each. */
export function CpuPoolBars({ pools }: { pools: CpuPool[] }) {
	if (!pools.length) return null;
	return (
		<div className="flex items-stretch gap-3" data-testid="sbx-cpu-pools">
			{pools.map((p, i) => (
				<Fragment key={p.kind}>
					{i > 0 && <span className="w-px shrink-0 bg-ink-300" aria-hidden />}
					<div className="min-w-0 flex-1 text-micro text-ink-700" title={p.title} data-testid={`sbx-pool-${p.kind}`}>
						<div className="flex flex-wrap items-center gap-x-1.5">
							<span className={cn("h-2.5 w-2.5 shrink-0 rounded-sm", POOL_CLS[p.kind].dot)} aria-hidden />
							<span className="font-medium text-ink-900">{p.label}</span>
							<span>{p.servers} {p.servers === 1 ? "server" : "servers"}</span>
							<span className="sm:ml-auto">{p.vcpuText} · {p.memText}</span>
						</div>
						<div className={cn("mt-1 h-2 overflow-hidden rounded-full", POOL_CLS[p.kind].track)} role="img" aria-label={`${p.title} (${p.pct}%)`}>
							<div className={cn("h-full rounded-full", POOL_CLS[p.kind].dot)} style={{ width: `${p.pct}%` }} />
						</div>
					</div>
				</Fragment>
			))}
		</div>
	);
}

/** One roster read, refreshed every 30 s, shared by every surface on the page (sbx-data.ts). */
export { useSbxRoster } from "./sbx-data";

/** Sandbox servers, one section: a summary line (all sites, CPU and GPU together), a legend of site colours, then every
 *  server in ONE grid, ordered by site then name, each tile tagged top-right with its site. `others` = machines outside
 *  sandbox control, listed apart in the same tile shape.
 *  Running sbx sandboxes are ONE count, read off `usage` (lib/sbx-usage sbxUsage: the roster's, plus the whole GB10 / AMD 395
 *  boxes sbx rents through an old site, from the GPU maps, the admin list and your own sbx list). The summary line, the
 *  legend, the /code summary bar and "Who has what" all read that same object. */
export function SbxSection({ res, models, others, extras, usage }: {
	res: SbxRosterResult | null; models?: Map<string, string>; others?: ReactNode;
	/** Servers a site runs but sbx rents out (GB10, Radeon 8060S): tiles in the same grid as every server, no heading of their own. */
	extras?: ReactNode;
	/** THE usage (lib/sbx-usage sbxUsage): the running count, the legend and the whole-machine servers all come from it. */
	usage: SbxUsage;
}) {
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const flat = useMemo(() => (nodes ? flatServers(nodes) : []), [nodes]);
	const pools = useMemo(() => cpuPools(nodes ?? []), [nodes]);
	const legend = usage.legend;
	const running = usage.running;
	const extraCount = usage.wholeMachines.length;
	const gpus = useMemo(() => new Map(gpuServers(nodes ?? [], models).map((g) => [g.key, g])), [nodes, models]);

	if (!res) return <p className="text-caption text-ink-600" data-testid="sbx-roster-loading">Loading sandbox servers…</p>;
	if (res.status === "unavailable") {
		return <p className="text-caption text-ink-600" data-testid="sbx-roster-unavailable">{unavailableNote(res.reason)}</p>;
	}
	const count = flat.length + extraCount;
	return (
		<div className="space-y-2" data-testid="sbx-roster">
			<p className="text-caption font-medium text-ink-800" data-testid="sbx-roster-total">
				{serverCountWords(res.roster.nodes, extraCount)} · {fleetWorkLine(res.roster.nodes)} · {totalUsageLine(res.roster.nodes, running?.legacy ?? 0)}
			</p>
			<CpuPoolBars pools={pools} />
			<p className="text-caption text-ink-700" data-testid="sbx-running-total" data-count={running?.total ?? 0}>
				Now: <span className="font-medium text-ink-900">{whoHasWhatTitle(running)}</span>{olderRunningWords(usage) && ` ${olderRunningWords(usage)}`}
			</p>
			{legend.length > 0 && (
				<ul className="flex flex-wrap gap-x-3 gap-y-1 text-micro text-ink-800" data-testid="sbx-site-legend">
					{legend.map((l) => (
						<li key={l.site} className="inline-flex items-center gap-1.5" title={l.title} data-testid={`sbx-usage-${l.site}`}>
							<span className={cn("h-2.5 w-2.5 rounded-sm", SITE_DOT[l.slot])} aria-hidden />
							<span className="font-medium">{l.label}</span>
							<span className="text-ink-600">{l.servers}</span>
							<span className="text-ink-600" data-testid={`sbx-running-${l.site}`} data-count={l.running}>· {runningWords(l.running)}</span>
						</li>
					))}
				</ul>
			)}
			<div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-1" data-testid="sbx-every-server">
				{flat.map((f) => <ServerCard key={f.view.key} v={f.view} g={gpus.get(f.view.key)} site={f.site} siteLabel={f.label} />)}
				{extras}
				{!count && <p className="col-span-full text-caption text-ink-600">No sandbox servers reported.</p>}
			</div>
			{others}
		</div>
	);
}
