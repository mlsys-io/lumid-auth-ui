// The sbx fleet in two views, one roster read: SbxCpuPanel (CPU quota and use per site) and SbxServerCards (every server
// as a card; a GPU box also shows its 8 GB slices). Data: api/sbxRoster.ts
// (read-only roster). Words and grouping: lib/sbx-roster-view.ts (tested).
// Until the roster is connected the CPU panel says so in one line and the GPU table carries on with the old map alone.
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
		<div className="min-w-[7rem]">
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

/** One server, as little text as fits: name, what it is, cores in use, and for a GPU box its slices. */
export function ServerCard({ v, g }: { v: ServerView; g?: GpuServerView }) {
	return (
		<div className="rounded-lg border border-ink-200 bg-card p-2.5 text-caption" data-testid={`sbx-server-${v.hostname}`}>
			<div className="flex items-center gap-1.5">
				<span className={cn("h-2 w-2 shrink-0 rounded-full", DOT_CLS[v.stateTone])} title={v.stateWord} />
				<span className="min-w-0 truncate font-medium text-ink-900">{v.hostname}</span>
				{v.stateTone !== "ok" && <span className="ml-auto whitespace-nowrap text-micro text-ember-700">{v.stateWord}</span>}
			</div>
			<div className="mt-0.5 truncate text-ink-700" title={g?.cardsText}>{g ? g.cardsText : "CPU"}</div>
			<div className="mt-1.5"><Bar pct={v.vcpuPct} label={v.vcpuText.replace(" in use", "")} /></div>
			{g && (
				<div className="mt-1.5" data-testid={`sbx-gpu-${g.host}`}>
					<div className="flex flex-wrap gap-1" aria-hidden>
						{g.cells.map((c) => <span key={c.key} title={c.title} className={cn("h-3 w-3 rounded-sm", SLICE_CLS[c.kind])} />)}
					</div>
					<div className="mt-0.5 text-ink-700" title={g.splitText}>{g.slicesText}</div>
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

const th = "py-1.5 pr-3 font-medium";

/** CPU sandboxes: what each site offers and what is reserved, then every server by its own name. */
export function SbxCpuPanel({ res }: { res: SbxRosterResult | null }) {
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const usage = useMemo(() => (nodes ? siteUsage(nodes) : []), [nodes]);

	if (!res) return <p className="text-caption text-ink-600" data-testid="sbx-roster-loading">Loading sandbox servers…</p>;
	if (res.status === "unavailable") {
		return <p className="text-caption text-ink-600" data-testid="sbx-roster-unavailable">{unavailableNote(res.reason)}</p>;
	}
	return (
		<div className="space-y-2" data-testid="sbx-roster">
			<h4 className="text-micro font-semibold uppercase tracking-wide text-ink-700">
				CPU sandboxes <span className="font-normal normal-case tracking-normal text-ink-600">— quota and use at every site</span>
			</h4>
			<p className="text-caption font-medium text-ink-800" data-testid="sbx-roster-total">{totalUsageLine(res.roster.nodes)}</p>
			<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
				<table className="w-full min-w-[40rem] text-caption" data-testid="sbx-cpu-usage">
					<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
						<tr>
							<th className="py-1.5 pl-3 pr-3 font-medium">Site</th><th className={th}>Cores</th><th className={th}>Memory</th>
							<th className={th}>Sandboxes</th><th className={th}>Room for new ones</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-ink-100 border-t border-ink-200">
						{usage.map((u) => (
							<tr key={u.site} className="align-top" data-testid={`sbx-usage-${u.site}`}>
								<td className="py-1.5 pl-3 pr-3">
									<span className="font-medium text-ink-900">{u.label}</span>
									<div className="text-micro text-ink-600">{u.active} of {u.servers} {u.servers === 1 ? "server" : "servers"} taking work</div>
								</td>
								<td className="py-1.5 pr-3"><Bar pct={u.vcpuPct} label={u.vcpuText} /></td>
								<td className="py-1.5 pr-3"><Bar pct={u.memPct} label={u.memText} /></td>
								<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">{u.liveText}</td>
								<td className={cn("py-1.5 pr-3", u.room > 0 ? "text-ink-700" : "text-ember-700")}>{u.roomText}</td>
							</tr>
						))}
						{!usage.length && <tr><td colSpan={5} className="px-3 py-4 text-center text-ink-600">No sandbox servers reported.</td></tr>}
					</tbody>
				</table>
			</div>
		</div>
	);
}

/** Every sandbox server in cards, site by site; `others` = machines outside sandbox control, listed apart. */
export function SbxServerCards({ res, models, others }: { res: SbxRosterResult | null; models?: Map<string, string>; others?: ReactNode }) {
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const groups = useMemo(() => (nodes ? groupBySite(nodes) : []), [nodes]);
	const gpus = useMemo(() => new Map(gpuServers(nodes ?? [], models).map((g) => [g.key, g])), [nodes, models]);
	const count = groups.reduce((a, g) => a + g.servers.length, 0);
	if (!nodes) return null;
	return (
		<div className="space-y-3" data-testid="sbx-every-server">
			<h4 className="text-micro font-semibold uppercase tracking-wide text-ink-700">Every server <span className="font-normal normal-case tracking-normal text-ink-600">({count})</span></h4>
			{groups.map((g) => (
				<div key={g.site} data-testid={`sbx-site-${g.site}`}>
					<div className="mb-1 text-micro text-ink-600">{g.label}</div>
					<div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2">
						{g.servers.map((v) => <ServerCard key={v.key} v={v} g={gpus.get(v.key)} />)}
					</div>
				</div>
			))}
			{others}
		</div>
	);
}
