// The sbx fleet in one section, one roster read: SbxSection (summary line, per-site quota and use, every server as a tile;
// a GPU box also shows its 8 GB slices). Data: api/sbxRoster.ts
// (read-only roster). Words and grouping: lib/sbx-roster-view.ts (tested).
// Until the roster is connected the section says so in one line and the GPU table carries on with the old map alone.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { getSbxRoster, type SbxRosterResult } from "../../api/sbxRoster";
import { gpuServers, groupBySite, siteUsage, totalUsageLine, unavailableNote, type ChipKind, type GpuServerView, type ServerView } from "../../lib/sbx-roster-view";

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
export function ServerCard({ v, g }: { v: ServerView; g?: GpuServerView }) {
	const vcpu = v.vcpuText.replace(" in use", "");
	return (
		<div className="rounded-md border border-ink-200 bg-card p-1.5 text-micro" data-testid={`sbx-server-${v.hostname}`}>
			<div className="flex items-center gap-1.5">
				<span className={cn("h-2 w-2 shrink-0 rounded-full", DOT_CLS[v.stateTone])} title={v.stateWord} />
				<span className="min-w-0 truncate font-medium text-ink-900">{v.hostname}</span>
				{v.stateTone !== "ok" && <span className="ml-auto shrink-0 whitespace-nowrap text-ember-700">{v.stateWord}</span>}
			</div>
			<div className="mt-0.5 truncate text-ink-700" title={g?.cardsText}>{g ? g.cardsText : `CPU · ${vcpu}`}</div>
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

/** Sandbox servers, one section: a summary line (CPU and GPU together), then each site with its own cores, memory,
 *  running count and room for new ones, then that site's servers as tiles. `others` = machines outside sandbox
 *  control, listed apart in the same tile shape. */
export function SbxSection({ res, models, others }: { res: SbxRosterResult | null; models?: Map<string, string>; others?: ReactNode }) {
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const groups = useMemo(() => (nodes ? groupBySite(nodes) : []), [nodes]);
	const usage = useMemo(() => new Map((nodes ? siteUsage(nodes) : []).map((u) => [u.site, u])), [nodes]);
	const gpus = useMemo(() => new Map(gpuServers(nodes ?? [], models).map((g) => [g.key, g])), [nodes, models]);

	if (!res) return <p className="text-caption text-ink-600" data-testid="sbx-roster-loading">Loading sandbox servers…</p>;
	if (res.status === "unavailable") {
		return <p className="text-caption text-ink-600" data-testid="sbx-roster-unavailable">{unavailableNote(res.reason)}</p>;
	}
	const count = groups.reduce((a, g) => a + g.servers.length, 0);
	return (
		<div className="space-y-2" data-testid="sbx-roster">
			<p className="text-caption font-medium text-ink-800" data-testid="sbx-roster-total">
				{count} {count === 1 ? "server" : "servers"} · {totalUsageLine(res.roster.nodes)}
			</p>
			<div className="space-y-2.5" data-testid="sbx-every-server">
				{groups.map((g) => {
					const u = usage.get(g.site);
					return (
						<div key={g.site} data-testid={`sbx-usage-${g.site}`}>
							{u && (
								<div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-micro">
									<span className="font-medium text-ink-900">{u.label}</span>
									<span className="text-ink-600" title={`${u.active} of ${u.servers} ${u.servers === 1 ? "server" : "servers"} taking work`}>{u.active}/{u.servers} taking work</span>
									<span className="text-ink-700">{u.vcpuText}</span>
									<span className="text-ink-700">{u.memText}</span>
									<span className="whitespace-nowrap text-ink-700">{u.liveText}</span>
									<span className={u.room > 0 ? "text-ink-700" : "text-ember-700"}>{u.roomText}</span>
								</div>
							)}
							<div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-1">
								{g.servers.map((v) => <ServerCard key={v.key} v={v} g={gpus.get(v.key)} />)}
							</div>
						</div>
					);
				})}
				{!groups.length && <p className="text-caption text-ink-600">No sandbox servers reported.</p>}
			</div>
			{others}
		</div>
	);
}
