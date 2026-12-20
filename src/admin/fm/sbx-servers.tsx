// The sbx fleet in two views, one roster read: SbxCpuPanel (CPU quota and use per site, then every server by name) and
// SbxGpuRows (the GPU machines table rows: each card cut into 8 GB slices, free and taken). Data: api/sbxRoster.ts
// (read-only roster). Words and grouping: lib/sbx-roster-view.ts (tested).
// Until the roster is connected the CPU panel says so in one line and the GPU table carries on with the old map alone.
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { getSbxRoster, type SbxRosterResult } from "../../api/sbxRoster";
import { fleetTotals, gpuServers, gpuTotalLine, groupBySite, siteUsage, totalLine, unavailableNote, type ChipKind, type GpuServerView, type ServerView } from "../../lib/sbx-roster-view";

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

function ServerRow({ v }: { v: ServerView }) {
	return (
		<tr className="align-top" data-testid={`sbx-server-${v.hostname}`}>
			<td className="py-1.5 pl-3 pr-3">
				<span className="font-medium text-ink-900">{v.hostname}</span>
				<span className={cn("ml-1.5 rounded-full border px-1.5 text-micro", v.kind === "GPU" ? "border-plum-300 bg-plum-50 text-plum-700" : "border-ink-300 bg-card text-ink-700")}>{v.kind}</span>
				<div className="mt-0.5">
					<span className={cn("rounded-full border px-1.5 text-micro", STATE_TONE[v.stateTone])}>{v.stateWord}</span>
					{v.runtime && <span className="ml-1.5 text-micro text-ink-600">{v.runtime}</span>}
				</div>
			</td>
			<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">{v.liveText}</td>
			<td className="py-1.5 pr-3"><Bar pct={v.vcpuPct} label={v.vcpuText} /></td>
			<td className="py-1.5 pr-3"><Bar pct={v.memPct} label={v.memText} /></td>
			<td className="py-1.5 pr-3">
				{v.chips.length > 0 && (
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
						<span className="flex flex-wrap gap-1" aria-hidden>
							{v.chips.map((c) => <span key={c.key} title={c.title} className={cn("h-3 w-3 rounded-sm", CHIP_CLS[c.kind])} />)}
						</span>
						<span className="text-ink-700">{v.cardsText}</span>
					</div>
				)}
			</td>
		</tr>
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

/** The headline: the whole fleet's CPU sandbox cap and use, and its GPU sandbox cap and use. */
export function SbxTotals({ res }: { res: SbxRosterResult | null }) {
	const tot = useMemo(() => (res?.status === "ok" ? fleetTotals(res.roster.nodes) : null), [res]);
	if (!tot) return null;
	const Card = ({ title, pct, lines, id }: { title: string; pct: number; lines: string[]; id: string }) => (
		<div className="rounded-lg border border-ink-200 bg-card p-3" data-testid={id}>
			<div className="text-micro font-semibold uppercase tracking-wide text-ink-700">{title}</div>
			<div className="mt-1.5"><Bar pct={pct} label={lines[0]} /></div>
			{lines.slice(1).map((l) => <div key={l} className="mt-0.5 text-caption text-ink-700">{l}</div>)}
		</div>
	);
	return (
		<div className="grid gap-3 sm:grid-cols-2" data-testid="sbx-totals">
			<Card id="sbx-total-cpu" title={`CPU sandboxes · ${tot.cpu.servers} servers`} pct={tot.cpu.pct}
				lines={[tot.cpu.coresText, tot.cpu.memText, tot.cpu.runningText]} />
			{tot.gpu && (
				<Card id="sbx-total-gpu" title={`GPU sandboxes · ${tot.gpu.servers} servers`} pct={tot.gpu.pct}
					lines={[tot.gpu.slicesText, tot.gpu.cardsText, tot.gpu.runningText]} />
			)}
		</div>
	);
}

/** CPU sandboxes: what each site offers and what is reserved, then every server by its own name. */
export function SbxCpuPanel({ res }: { res: SbxRosterResult | null }) {
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const groups = useMemo(() => (nodes ? groupBySite(nodes) : []), [nodes]);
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
			<p className="text-caption font-medium text-ink-800" data-testid="sbx-roster-total">{totalLine(res.roster.nodes)}</p>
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
			<details className="group" open={groups.reduce((a, g) => a + g.servers.length, 0) <= 12}>
				<summary className="cursor-pointer text-caption text-ink-700">Every server ({groups.reduce((a, g) => a + g.servers.length, 0)})</summary>
				<div className="mt-2 overflow-x-auto rounded-lg border border-ink-200 bg-card">
					<table className="w-full min-w-[44rem] text-caption">
						<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
							<tr>
								<th className="py-1.5 pl-3 pr-3 font-medium">Server</th><th className={th}>Sandboxes</th>
								<th className={th}>Cores</th><th className={th}>Memory</th><th className={th}>GPU cards</th>
							</tr>
						</thead>
						{groups.map((g) => (
							<tbody key={g.site} className="divide-y divide-ink-100 border-t border-ink-200" data-testid={`sbx-site-${g.site}`}>
								<tr className="bg-ink-50/40">
									<td colSpan={5} className="py-1 pl-3 pr-3 text-micro font-semibold uppercase tracking-wide text-ink-700">
										{g.label}
										<span className="ml-2 font-normal normal-case tracking-normal text-ink-600">{g.nodes.length} {g.nodes.length === 1 ? "server" : "servers"}</span>
									</td>
								</tr>
								{g.servers.map((v) => <ServerRow key={v.key} v={v} />)}
							</tbody>
						))}
					</table>
				</div>
			</details>
		</div>
	);
}

const SLICE_CLS: Record<"free" | "taken" | "down", string> = {
	free: "border border-lagoon-300 bg-lagoon-50",
	taken: "bg-lagoon-500",
	down: "bg-brick-300",
};

/** The GPU machines table rows for the sbx fleet: one tbody per site, one row per server, each card cut into 8 GB slices. */
export function SbxGpuRows({ res, cols }: { res: SbxRosterResult | null; cols: number }) {
	const views = useMemo(() => (res?.status === "ok" ? gpuServers(res.roster.nodes) : []), [res]);
	const bySite = useMemo(() => {
		const m = new Map<string, GpuServerView[]>();
		for (const v of views) m.set(v.site, [...(m.get(v.site) ?? []), v]);
		return [...m.entries()];
	}, [views]);
	if (!views.length) return null;
	return (
		<>
			{bySite.map(([site, list]) => (
				<tbody key={`sbx-${site}`} className="divide-y divide-ink-100 border-t border-ink-200" data-testid={`sbx-gpu-site-${site}`}>
					<tr className="bg-ink-50/40">
						<td colSpan={cols} className="py-1 pl-3 pr-3 text-micro font-semibold uppercase tracking-wide text-ink-700">
							{list[0].siteLabel}
							<span className="ml-2 font-normal normal-case tracking-normal text-ink-600">{gpuTotalLine(list)}</span>
						</td>
					</tr>
					{list.map((v) => (
						<tr key={v.key} className="align-top" data-testid={`sbx-gpu-${v.host}`}>
							<td className="py-1.5 pl-3 pr-3">
								<span className="font-medium text-ink-900">{v.host}</span>
								<div className="mt-0.5"><span className={cn("rounded-full border px-1.5 text-micro", STATE_TONE[v.stateTone])}>{v.stateWord}</span></div>
							</td>
							<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">{v.cardsText}</td>
							<td className="py-1.5 pr-3">
								<div className="flex flex-wrap gap-1" aria-hidden>
									{v.cells.map((c) => <span key={c.key} title={c.title} className={cn("h-3 w-3 rounded-sm", SLICE_CLS[c.kind])} />)}
								</div>
								<div className="mt-1 text-micro text-ink-600">{v.splitText}</div>
								<div className="text-micro text-ink-600">{v.vcpuText} · {v.memText}</div>
							</td>
							<td className="py-1.5 pr-3 text-ink-700">
								<div>{v.slicesText}</div>
								<div className="text-micro text-ink-600">{v.wholeText} · {v.liveText}</div>
							</td>
						</tr>
					))}
				</tbody>
			))}
		</>
	);
}
