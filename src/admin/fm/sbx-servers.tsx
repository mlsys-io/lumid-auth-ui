// "Sandbox servers at every site": every CPU and GPU server of the sbx fleet by site, with its slots and what is
// reserved on it. Data: api/sbxRoster.ts (read-only roster). Words and grouping: lib/sbx-roster-view.ts (tested).
// Until the roster is connected the panel says so in one line and the GPU machine table below it carries on alone.
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { getSbxRoster, type SbxRosterResult } from "../../api/sbxRoster";
import { groupBySite, totalLine, unavailableNote, type ChipKind, type ServerView } from "../../lib/sbx-roster-view";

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
			<td className="whitespace-nowrap py-1.5 pr-3 text-ink-700">
				{v.slotsText}
				<div className="text-micro text-ink-600">{v.liveText}</div>
			</td>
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

export default function SbxServers() {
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
	const nodes = res?.status === "ok" ? res.roster.nodes : null;
	const groups = useMemo(() => (nodes ? groupBySite(nodes) : []), [nodes]);

	if (!res) return <p className="text-caption text-ink-600" data-testid="sbx-roster-loading">Loading sandbox servers…</p>;
	if (res.status === "unavailable") {
		return <p className="text-caption text-ink-600" data-testid="sbx-roster-unavailable">{unavailableNote(res.reason)}</p>;
	}
	return (
		<div className="space-y-2" data-testid="sbx-roster">
			<p className="text-caption font-medium text-ink-800" data-testid="sbx-roster-total">{totalLine(res.roster.nodes)}</p>
			<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
				<table className="w-full min-w-[44rem] text-caption">
					<thead className="bg-ink-50 text-left text-micro uppercase text-ink-600">
						<tr>
							<th className="py-1.5 pl-3 pr-3 font-medium">Server</th><th className="py-1.5 pr-3 font-medium">Slots</th>
							<th className="py-1.5 pr-3 font-medium">Cores</th><th className="py-1.5 pr-3 font-medium">Memory</th>
							<th className="py-1.5 pr-3 font-medium">GPU cards</th>
						</tr>
					</thead>
					{groups.map((g) => (
						<tbody key={g.site} className="divide-y divide-ink-100 border-t border-ink-200" data-testid={`sbx-site-${g.site}`}>
							<tr className="bg-ink-50/40">
								<td colSpan={5} className="py-1 pl-3 pr-3 text-micro font-semibold uppercase tracking-wide text-ink-700">
									{g.label}
									<span className="ml-2 font-normal normal-case tracking-normal text-ink-600">{g.summary}</span>
								</td>
							</tr>
							{g.servers.map((v) => <ServerRow key={v.key} v={v} />)}
						</tbody>
					))}
					{!groups.length && <tbody><tr><td colSpan={5} className="px-3 py-4 text-center text-ink-600">No sandbox servers reported.</td></tr></tbody>}
				</table>
			</div>
		</div>
	);
}
