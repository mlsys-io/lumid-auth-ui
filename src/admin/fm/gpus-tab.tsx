// Research Fleet → GPUs: every GPU machine at every site, how its cards are split (whole / MIG slices / KAI
// shares) and every rental on them — for every signed-in user (operator 2026-11-29: "the fleet page shows clearly
// the sharing and slicing status for all rentals, to all users"). Data: sandbox-control GET /api/gpu-map per site.
// Words come from lib/gpu-rental.ts (tested).
import { useCallback, useEffect, useState } from "react";
import { Cpu, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getGpuMap, SANDBOX_SITES } from "../../api/sandboxes";
import { machineName } from "../../lib/fleet-view";
import {
	RENTAL_KIND_WORD, dedicatedRule, nodeFree, nodeSplit, shortCard,
	type GpuMap, type GpuMapNode, type GpuMapRental,
} from "../../lib/gpu-rental";

const KIND_TONE: Record<GpuMapRental["kind"], string> = {
	dedicated: "border-plum-300 bg-plum-50 text-plum-700",
	share: "border-gold-300 bg-gold-50 text-gold-700",
	slice: "border-lagoon-300 bg-lagoon-50 text-lagoon-700",
	system: "border-ink-300 bg-ink-50 text-ink-700",
};

function clock(sec: number): string {
	const d = new Date(sec * 1000);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** One cell per unit of the machine: whole cards, then the shares or slices they are cut into. Legend below. */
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

function MachineRow({ n }: { n: GpuMapNode }) {
	return (
		<li className="py-3" data-testid={`gpu-node-${n.node}`}>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<div className="flex flex-wrap items-baseline gap-2">
					<span className="font-medium text-ink-900">{machineName(n.node)}</span>
					<span className="text-meta text-ink-700">
						{n.cards} × {shortCard(n.product)}{n.memory_gb ? ` · ${n.memory_gb} GB` : ""}
					</span>
					{n.ready === false && (
						<span className="rounded-full border border-brick-300 px-2 text-micro text-brick-700">offline</span>
					)}
					{n.ready !== false && n.cordoned && (
						<span className="rounded-full border border-ember-300 px-2 text-micro text-ember-700">not taking new work</span>
					)}
					{n.reslice?.changing && (
						<span className="rounded-full border border-ember-300 px-2 text-micro text-ember-700">re-slicing now</span>
					)}
				</div>
				<span className={cn("text-caption", n.ready === false ? "text-brick-700" : "text-ink-600")}>{nodeFree(n)}</span>
			</div>
			<div className="mt-1.5 flex flex-wrap items-center gap-3">
				<Cells n={n} />
				<span className="text-caption text-ink-700">{nodeSplit(n).join(" · ")}</span>
			</div>
			{n.rentals.length > 0 && (
				<div className="mt-2 overflow-x-auto">
					<table className="w-full min-w-[36rem] text-caption">
						<thead className="text-left text-micro uppercase text-ink-600">
							<tr>
								<th className="py-1 pr-3 font-medium">Who</th><th className="py-1 pr-3 font-medium">Sandbox</th>
								<th className="py-1 pr-3 font-medium">Kind</th><th className="py-1 pr-3 font-medium">Size</th>
								<th className="py-1 pr-3 font-medium">State</th><th className="py-1 pr-3 font-medium">GPU use, last hour</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-ink-100">
							{n.rentals.map((r, i) => (
								<tr key={`${r.sandbox}-${i}`}>
									<td className="py-1 pr-3 text-ink-900">{r.user ?? "—"}</td>
									<td className="py-1 pr-3 font-mono text-ink-700">{r.sandbox}</td>
									<td className="py-1 pr-3">
										<span className={cn("rounded-full border px-2 text-micro", KIND_TONE[r.kind])}>{RENTAL_KIND_WORD[r.kind]}</span>
									</td>
									<td className="py-1 pr-3 text-ink-700">{r.what}</td>
									<td className="py-1 pr-3 text-ink-700">{r.phase}</td>
									<td className={cn("py-1 pr-3", r.stop_at ? "text-ember-700" : "text-ink-700")}>
										{r.kind !== "dedicated" ? "not limited" : r.gpu_use_avg == null ? "measuring"
											: `${Math.round(r.gpu_use_avg)}%${r.stop_at ? ` — stops ${clock(r.stop_at)}` : ""}`}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</li>
	);
}

function SiteSection({ site, map, error }: { site: string; map: GpuMap | null; error: string | null }) {
	return (
		<section className="rounded-lg border border-ink-200 bg-card p-4" data-testid={`gpu-site-${site}`}>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h3 className="text-title font-medium capitalize text-ink-900">{site}</h3>
				{map && (
					<span className="max-w-2xl text-caption text-ink-600">
						Dedicated: {dedicatedRule(map.policy.dedicated_evict).replace(/^The whole card is yours — /, "").replace(/^The whole card is yours /, "")}
						{map.policy.share_gb ? ` Shares: ~${map.policy.share_gb} GB pieces of a card, never stopped for low use.` : ""}
					</span>
				)}
			</div>
			{error && <p className="mt-2 text-caption text-brick-700">This site did not answer ({error}).</p>}
			{!error && !map && <p className="mt-2 text-caption text-ink-600">Loading…</p>}
			{map && (map.nodes.length
				? <ul className="divide-y divide-ink-100">{map.nodes.map((n) => <MachineRow key={n.node} n={n} />)}</ul>
				: <p className="mt-2 text-caption text-ink-600">No GPU machines.</p>)}
		</section>
	);
}

export default function GpusTab() {
	const [state, setState] = useState<Record<string, { map: GpuMap | null; error: string | null }>>({});
	const [loading, setLoading] = useState(true);
	const load = useCallback(async () => {
		setLoading(true);
		const res = await Promise.all(SANDBOX_SITES.map(async (s) => {
			try { return [s, { map: await getGpuMap(s), error: null }] as const; }
			catch (e) {
				const code = (e as { response?: { status?: number } }).response?.status;
				return [s, { map: null, error: code ? `HTTP ${code}` : "no answer" }] as const;
			}
		}));
		setState(Object.fromEntries(res)); setLoading(false);
	}, []);
	useEffect(() => {
		void load();
		const t = setInterval(() => void load(), 30_000);
		return () => clearInterval(t);
	}, [load]);
	return (
		<div className="space-y-4" data-testid="fleet-gpus">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="max-w-3xl text-meta text-ink-700">
					<Cpu className="mr-1 inline h-4 w-4 align-text-bottom text-ink-600" aria-hidden />
					Every GPU and who has it. A card is rented <b>whole</b> (dedicated), cut into <b>MIG slices</b> (NUS H100s),
					or split into <b>shares</b> (office). Each square below is a card, a slice or a share:{" "}
					<span className="inline-block h-2.5 w-2.5 rounded-sm bg-plum-500 align-middle" /> rented whole,{" "}
					<span className="inline-block h-2.5 w-2.5 rounded-sm bg-gold-500 align-middle" /> share taken,{" "}
					<span className="inline-block h-2.5 w-2.5 rounded-sm bg-lagoon-500 align-middle" /> slice taken,{" "}
					<span className="inline-block h-2.5 w-2.5 rounded-sm border border-ink-300 bg-card align-middle" /> free,{" "}
					<span className="inline-block h-2.5 w-2.5 rounded-sm bg-brick-300 align-middle" /> busy outside Kubernetes.
				</p>
				<Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
					<RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} aria-hidden /> Refresh
				</Button>
			</div>
			{SANDBOX_SITES.map((s) => <SiteSection key={s} site={s} map={state[s]?.map ?? null} error={state[s]?.error ?? null} />)}
		</div>
	);
}
