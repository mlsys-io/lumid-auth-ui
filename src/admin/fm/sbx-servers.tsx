// The sbx fleet in one section, one roster read: SbxSection (summary line, site legend, every server as one flat grid of tiles colour-coded by site;
// a GPU box also shows its 8 GB slices). Data: api/sbxRoster.ts
// (read-only roster). Words and grouping: lib/sbx-roster-view.ts (tested).
// Until the roster is connected the section says so in one line and the GPU table carries on with the old map alone.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { getSbxRoster, type SbxRosterResult } from "../../api/sbxRoster";
import { whoHasWhatTitle } from "../../lib/sbx-usage";
import { flatServers, fleetWorkLine, gpuServers, runningWords, sbxRunning, siteLegend, siteSlot, totalUsageLine, unavailableNote, type ChipKind, type GpuServerView, type ServerView } from "../../lib/sbx-roster-view";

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
				<div className="mt-1" data-testid={`sbx-gpu-${g.host}`} title={`${g.slicesText} · ${g.splitText}`}>
					<div className="flex gap-0.5" aria-hidden>
						{g.cells.map((c) => <span key={c.key} title={c.title} className={cn("h-2.5 min-w-0 max-w-3 flex-1 rounded-sm", SLICE_CLS[c.kind])} />)}
					</div>
				</div>
			)}
		</div>
	);
}

/** One roster read, refreshed every 30 s, shared by the CPU panel and the GPU rows. */
export function useSbxRoster(): SbxRosterResult | null {
	const [res, setRes] = useState<SbxRosterResult | null>(null);
	useEffect(() => {
		let alive = true;
		const load = async () => {
			// Dev preview only (live-data preview): ?sbxfixture=1 draws the fixture roster. Not in the production bundle.
			if (import.meta.env.DEV && typeof location !== "undefined" && /[?&]sbxfixture=1/.test(location.search)) {
				const f = await import("../../lib/sbx-roster.fixtures");
				if (alive) setRes({ status: "ok", roster: { nodes: f.ROSTER_FIXTURE } });
				return;
			}
			const r = await getSbxRoster();
			if (alive) setRes(r);
		};
		void load();
		const t = setInterval(() => { void load(); }, 30_000);
		return () => { alive = false; clearInterval(t); };
	}, []);
	return res;
}

/** Sandbox servers, one section: a summary line (all sites, CPU and GPU together), a legend of site colours, then every
 *  server in ONE grid, ordered by site then name, each tile tagged top-right with its site. `others` = machines outside
 *  sandbox control, listed apart in the same tile shape.
 *  Running sbx sandboxes are ONE count (lib/sbx-roster-view sbxRunning): the roster's, plus `legacyBySite` = the whole
 *  GB10 / AMD 395 boxes sbx rents through an old site. The summary line, the legend and "Who has what" all say it. */
export function SbxSection({ res, models, others, extras, extraCount = 0, extraBySite, legacyBySite }: {
	res: SbxRosterResult | null; models?: Map<string, string>; others?: ReactNode;
	/** Servers a site runs but sbx rents out (GB10, Radeon 8060S): tiles in the same grid as every server, no heading of their own. */
	extras?: ReactNode; extraCount?: number;
	/** Those servers per site (the legend counts them with the site's own). */
	extraBySite?: Record<string, number>;
	/** sbx's boxes on them that hold a machine now, per site (lib/sbx-usage legacyBySite). */
	legacyBySite?: Record<string, number>;
}) {
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const flat = useMemo(() => (nodes ? flatServers(nodes) : []), [nodes]);
	const legend = useMemo(() => (nodes ? siteLegend(nodes, { servers: extraBySite, running: legacyBySite }) : []), [nodes, extraBySite, legacyBySite]);
	const running = useMemo(() => (nodes ? sbxRunning(nodes, legacyBySite) : null), [nodes, legacyBySite]);
	const gpus = useMemo(() => new Map(gpuServers(nodes ?? [], models).map((g) => [g.key, g])), [nodes, models]);

	if (!res) return <p className="text-caption text-ink-600" data-testid="sbx-roster-loading">Loading sandbox servers…</p>;
	if (res.status === "unavailable") {
		return <p className="text-caption text-ink-600" data-testid="sbx-roster-unavailable">{unavailableNote(res.reason)}</p>;
	}
	const count = flat.length + extraCount;
	return (
		<div className="space-y-2" data-testid="sbx-roster">
			<p className="text-caption font-medium text-ink-800" data-testid="sbx-roster-total">
				{count} {count === 1 ? "server" : "servers"} · {fleetWorkLine(res.roster.nodes)} · {totalUsageLine(res.roster.nodes, running?.legacy ?? 0)}
			</p>
			<p className="text-caption text-ink-700" data-testid="sbx-running-total" data-count={running?.total ?? 0}>
				Now: <span className="font-medium text-ink-900">{whoHasWhatTitle(running)}</span>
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
