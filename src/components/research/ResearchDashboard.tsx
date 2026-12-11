// ResearchDashboard — the top of the Research tab (round 9, 2026-11-27):
//
//   New best on KOL alpha: Musk lean wins with Sharpe 1.42 · 2 ideas to try
//   ┌ Best results ────────┐┌ Needs you ──────────┐┌ This week ───────────┐
//   │ KOL alpha  Musk lean ││ 2 ideas to try    › ││ 23 runs ●●●●○●●  2 failed│
//   │ Sharpe 1.42 ▁▂▃▅▇    ││ Backtest failing  › ││ $4.10 spent this month │
//   └──────────────────────┘└─────────────────────┘└────────────────────────┘
//
// One sentence on what changed, then three tiles. Each tile answers one
// question in words and opens the thing it names; any tile can be hidden from
// its own ⋯ (remembered per app in this browser; the ⋯ is always visible on a
// touch screen, which has no hover). Below 640 px the tiles fold into ONE line
// under the sentence: "112 GPU-min left · 2 need you · 1 failing".
//
// 2026-11-28: Best results names the step of every number ("75.3 J per request
// on the RTX 5080 · 86.5 simulated" — never their average); This week sums the
// usage the week's step rows carry ("9 CPU-h · $0.04 notional this week") and
// keeps the budget line where the app has one.
//
// 2026-11-29 (operator: "customizability and informativeness; at the creation
// stage it's unclear what should be the goal … but this should not be
// abruptive"):
//   - a GOAL tile leads: the app's goal (spec `goal:`), the best result on its
//     metric anywhere in the app, and how far that is from the target. With no
//     goal it is one quiet line you may ignore; editing happens in place.
//   - the tiles are the app's own: `dashboard:` in the spec keeps which tiles
//     show and in what order, plus "metric" tiles pinned to one experiment.
//     "Customize" opens a small panel under the headline — never a dialog.
//   - Best results lists the next leaders with their values; Needs you says why
//     an idea is offered and roughly what it costs; This week's budget can't
//     say less was used than the week's own rows show.

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronUp, CircleDot, Lightbulb, Pencil, SlidersHorizontal, Sparkles, Target, X } from "lucide-react";
import { me, type MeExperiment, type MeExperimentRow, type MeWorkflowRow } from "@/api/me";
import type { Proposal } from "@/lib/research-map";
import { humanId } from "@/lib/research-map";
import { agoWords } from "@/lib/progress-dots";
import { bestResults, bestSoFar, bestTileLines, dollars, failingWorkflows, goalStanding, goalTermsWords, phoneSummary, researchHeadline, weekSummary, type BestResult } from "@/lib/research-dashboard";
import { useRunsFeed } from "@/components/activity/hooks";
import { groupActivity } from "@/lib/activity";
import { cn } from "@/lib/utils";
import { useAppUsage } from "@/components/research/SpendLine";
import { instrumentName } from "@/lib/measure";
import { budgetLeftWords, budgetMeter, specServices, usageLine, weekSpend, weekSpendWords, type MeUsage } from "@/lib/spend";
import { useAppGraph } from "@/hooks/useAppGraph";
import { useCollapse } from "@/hooks/useCollapse";
import { createPortal } from "react-dom";
import { usePortalTarget } from "@/hooks/usePortalTarget";
import { RAIL_TAB_ASIDE_ID, RAIL_TILE_TABS_ID, RailTab, RailTabCount } from "@/components/rail/RailSection";
import { setRailTab, useRailSummaryShown, useRailTab } from "@/lib/rail-top";
import { goalChatPrompt } from "@/lib/variant-form";
import { experimentSteps } from "@/lib/evidence";
import { lastStepPoints, seriesFromRows, versionStepWords } from "@/lib/evolution";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { DEFAULT_TILES, setDashboard, setGoal, type AppGoal, type AppSpec, type DashTile, type GoalLimit, type SpecWorkflow } from "@/lib/app-spec";
import { experimentLabel } from "@/lib/research-map";
import DataCard from "@/components/research/DataCard";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AskChatLink, Field, FormDialog, FormFooter, fieldCls } from "@/components/ui/form-dialog";

type TileId = "goal" | "best" | "needs" | "week" | "metric" | "data";
const TILE_TITLE: Record<TileId, string> = { goal: "Goal", best: "Best results", needs: "Needs you", week: "This week", metric: "Metric", data: "Data" };
const tileKey = (t: DashTile) => (t.tile === "metric" ? `metric:${t.experiment}:${t.metric ?? ""}` : t.tile);

const seenKey = (app: string) => `research-leaders-seen:${app}`;
function readSeen(app: string): Record<string, string> | undefined {
	try { const v = localStorage.getItem(seenKey(app)); return v ? JSON.parse(v) : undefined; } catch { return undefined; }
}

export default function ResearchDashboard({ app, exps, pending, rows, label, onSelect, inRail = false }: {
	app: string;
	/** Drawn as the chat rail's Summary section (2026-12-11): the rail's heading, tiles two to a row. */
	inRail?: boolean;
	exps: MeExperiment[];
	pending: Proposal[];
	rows: Map<string, MeWorkflowRow>;
	/** A workflow id in words. */
	label: (id: string) => string;
	/** Select a graph id ("exp:…", "wf:…", "sug:…") — opens it in the side panel. */
	onSelect: (id: string) => void;
}) {
	const graph = useAppGraph(app);
	const spec = graph.graph?.spec ?? null;
	const editable = !!graph.graph?.editable;
	// The tiles as saved in the app (or the default set), kept locally while a
	// save is in flight so nothing jumps back and forth.
	const saved = spec?.dashboard ?? DEFAULT_TILES;
	const [draft, setDraft] = useState<DashTile[] | null>(null);
	const tilesNow = draft ?? saved;
	const [customizing, setCustomizing] = useState(false);
	// A save is applied by the scheduler a few seconds later (identity queues it),
	// so the new layout is held here until the spec shows it — the tiles never
	// snap back to the old order and then jump again.
	const saveTiles = async (next: DashTile[]) => {
		setDraft(next);
		try { await graph.save((t) => setDashboard(t, next)); }
		catch (e) { setDraft(null); toast.error("Couldn't save the tiles", { description: String((e as Error)?.message ?? e) }); }
	};
	const savedKey = saved.map(tileKey).join("|");
	useEffect(() => {
		if (!draft) return;
		if (draft.map(tileKey).join("|") === savedKey) { setDraft(null); return; }
		const t = window.setTimeout(() => setDraft(null), 90_000);
		return () => window.clearTimeout(t);
	}, [draft, savedKey]);

	const best = useMemo(() => bestResults(exps), [exps]);
	// Why each failing workflow failed — the run feed's latest reason, with the
	// step for a chain (one shared, cached feed; WeekTile reads the same).
	const { runs } = useRunsFeed(7);
	const causes = useMemo(() => {
		const m = new Map<string, string>();
		if (runs) for (const w of groupActivity(runs, { app }).failing) if (w.failing) m.set(w.loop, w.failing.cause);
		return m;
	}, [runs, app]);
	const failing = useMemo(() => failingWorkflows(rows, label, causes), [rows, label, causes]);
	// "New" means new since this browser last looked: read the leaders seen at
	// the previous visit, then remember today's.
	const [seen] = useState(() => readSeen(app));
	useEffect(() => {
		if (!exps.length) return;
		const now: Record<string, string> = {};
		for (const b of best) now[b.select.slice(4)] = b.leader;
		try { localStorage.setItem(seenKey(app), JSON.stringify(now)); } catch { /* private mode */ }
	}, [app, best, exps.length]);
	const headline = researchHeadline({ exps, ideas: pending.length, firstIdea: pending[0] ? `sug:${pending[0].id}` : undefined, seen });

	const usage = useAppUsage(app);
	const instruments = useMemo(() => specServices(spec), [spec]);
	const tiles = tilesNow;
	const phone = phoneSummary({ left: budgetLeftWords(budgetMeter(usage, undefined, { instruments })), needs: pending.length, failing: failing.length });
	// The tiles hide as ONE row (2026-12-03, operator: "the top 4 boxes should be
	// hidable as a whole, not individually"), not one ⋯ per tile. A reader's
	// preference, kept in this browser for every app — not saved into the app
	// (Customize is what changes which tiles an app has, for everyone).
	const [tilesHidden, toggleTiles] = useCollapse("research-tiles-hidden", false);
	// In the rail, Customize goes to the end of the tab row (RailTop).
	const tabAside = usePortalTarget(RAIL_TAB_ASIDE_ID, inRail);
	const tileTabs = usePortalTarget(RAIL_TILE_TABS_ID, inRail);
	const railTab = useRailTab();
	const summaryShown = useRailSummaryShown();
	// In the rail (two to a row) the tiles that hold lists — goals, best results, a pinned
	// metric — take the whole row, or their values get cut off.
	const wide = (t: DashTile) => inRail && (t.tile === "goal" || t.tile === "best" || t.tile === "metric");
	const tileGrid = (cls: string) => (
		<div id="research-tiles" className={cls}>
			{tiles.map((t) => <div key={tileKey(t)} className={cn("flex min-w-0 flex-col [&>*]:flex-1", wide(t) && "col-span-2")}>{tileOf(t)}</div>)}
		</div>
	);
	const tileOf = (t: DashTile) => {
				const k = tileKey(t);
				// Goals live on workflows (2026-11-30); an older app-level goal still shows until then.
				if (t.tile === "goal") return spec?.workflows.some((w) => w.goal)
					? <WorkflowGoalsTile key={k} workflows={spec.workflows} exps={exps} onSelect={onSelect} compact={inRail} />
					: <GoalTile key={k} app={app} goal={spec?.goal ?? null} exps={exps} editable={editable} onSelect={onSelect} />;
				if (t.tile === "best") return <BestTile key={k} app={app} best={best} spec={spec} onSelect={onSelect} compact={inRail} />;
				if (t.tile === "needs") return <NeedsTile key={k} pending={pending} failing={failing} onSelect={onSelect} />;
				if (t.tile === "week") return <WeekTile key={k} app={app} exps={exps} rows={rows} usage={usage} instruments={instruments} />;
				if (t.tile === "data") return <Tile key={k} id="data"><DataCard app={app} editable={editable} frame="tile" /></Tile>;
				if (t.tile !== "metric") return null;
				const e = exps.find((x) => x.id === t.experiment);
				const b = best.filter((x) => x.select === `exp:${t.experiment}`);
				return <BestTile key={k} app={app} best={b} spec={spec} onSelect={onSelect} title={e ? experimentLabel(e) : t.experiment} pinned compact={inRail} />;
	};
	if (inRail) {
		// The rail panel's middle tabs are this app's tiles, one each, in the app's order
		// (2026-12-11, "you may use tabs to organize"); the chosen one shows alone, frameless.
		// Goals and Best results are not tabs here (2026-12-11, operator: "Goals and Best results no need to put on
		// right top panel — for each workflow show that in the graph node tag"): each workflow's node on the map
		// says its goal and best result. The cards above the map (rail closed, phone) keep them.
		const railable = tiles.filter((t) => t.tile !== "goal" && t.tile !== "best");
		if (!editable && railable.length === 0) return null;
		const tabOf = (t: DashTile) => {
			if (t.tile === "metric") { const e = exps.find((x) => x.id === t.experiment); return e ? experimentLabel(e) : t.experiment ?? "Metric"; }
			if (t.tile === "goal") return spec?.workflows.filter((w) => w.goal).length === 1 ? "Goal" : "Goals";
			return TILE_TITLE[t.tile as TileId] ?? t.tile;
		};
		const needsN = pending.length + failing.length;
		// Needs you rides inside This week when the app shows both (2026-12-11, operator: '"needs you"
		// merge with "this week"'): one tab, at the earlier of the two places, named This week with the
		// needs count; what needs you comes first, then the week. A kept "tile:needs" opens it.
		const merged = railable.some((t) => t.tile === "needs") && railable.some((t) => t.tile === "week");
		const railTiles = merged ? (() => {
			const at = railable.findIndex((t) => t.tile === "needs" || t.tile === "week");
			const rest = railable.filter((t) => t.tile !== "needs" && t.tile !== "week");
			return [...rest.slice(0, at), railable.find((t) => t.tile === "week")!, ...rest.slice(at)];
		})() : railable;
		const kept = merged && railTab === "tile:needs" ? "tile:week" : railTab;
		const activeKey = railTiles.some((t) => `tile:${tileKey(t)}` === kept) ? kept!.slice(5) : railTiles[0] ? tileKey(railTiles[0]) : null;
		const active = railTiles.find((t) => tileKey(t) === activeKey) ?? null;
		const showsNeeds = (t: DashTile) => t.tile === "needs" || (merged && t.tile === "week");
		// The week's counts ride on its tab, not on a line under it (2026-12-11, operator: '"this week" chip merge
		// with "112 runs 8 failed"'): "This week · 112 runs · 8 failed"; WeekTile drops that line in the rail.
		const wk = runs ? weekSummary(app, runs, rows) : null;
		return (
			<section aria-label={active ? tabOf(active) : "Summary"} className="space-y-1.5" data-rail-summary>
				{tileTabs && createPortal(<>{railTiles.map((t) => (
					<RailTab key={tileKey(t)} tab={`tile:${tileKey(t)}`} active={summaryShown && tileKey(t) === activeKey} onClick={() => setRailTab(`tile:${tileKey(t)}`)}>
						<span className="max-w-[9rem] truncate">{tabOf(t)}</span>
						{t.tile === "week" && wk && (
							<span className="-ml-0.5 font-normal tabular-nums" data-rail-week-counts>
								<span className="text-ink-600">· {wk.runs} run{wk.runs === 1 ? "" : "s"}</span>
								{wk.failed > 0 && <span className="text-brick-700"> · {wk.failed} failed</span>}
							</span>
						)}
						{showsNeeds(t) && needsN > 0 && <RailTabCount n={needsN} />}
					</RailTab>
				))}</>, tileTabs)}
				{/* Customize sits at the right end of the rail's tab row, not on a line of its own. */}
				{editable && tabAside && createPortal(
					<button type="button" onClick={() => setCustomizing((v) => !v)} aria-expanded={customizing} data-rail-customize
						title={customizing ? "Done customizing" : "Customize: which tabs show"} aria-label={customizing ? "Done customizing" : "Customize which tabs show"}
						className={cn("grid h-6 w-6 place-items-center rounded-md transition-colors", customizing ? "bg-ink-100 text-ink-900" : "text-ink-500 hover:bg-ink-50 hover:text-ink-900")}>
						<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
					</button>, tabAside)}
				{customizing && <CustomizeTiles tiles={tilesNow} exps={exps} onChange={(t) => void saveTiles(t)} onClose={() => setCustomizing(false)} />}
				{active && (
					<TileBare.Provider value={true}>
						{merged && active.tile === "week" && needsN > 0 && (
							<div className="mb-2 border-b border-ink-100 pb-2" data-rail-needs>
								<NeedsTile pending={pending} failing={failing} onSelect={onSelect} />
							</div>
						)}
						{tileOf(active)}
					</TileBare.Provider>
				)}
			</section>
		);
	}
	return (
		<div className="space-y-2">
			{(headline || editable || tiles.length > 0) && (
				<div className="flex items-baseline gap-2 px-0.5">
					{headline && (
						<button type="button" onClick={() => headline.select && onSelect(headline.select)} disabled={!headline.select} title={headline.text}
							className={cn("min-w-0 truncate text-left text-body font-medium",
								headline.tone === "ok" ? "text-gold-800" : headline.tone === "failing" ? "text-brick-700" : "text-ink-900",
								headline.select && "hover:underline")}>
							{headline.tone === "ok" && <Sparkles className="mr-1.5 inline h-4 w-4 -translate-y-px text-gold-600" aria-hidden />}
							{headline.text}
						</button>
					)}
					<span className="ml-auto flex flex-shrink-0 items-baseline gap-3">
						{editable && !tilesHidden && (
							<button type="button" onClick={() => setCustomizing((v) => !v)} aria-expanded={customizing}
								className="hidden whitespace-nowrap text-micro text-ink-600 hover:text-ink-900 hover:underline sm:inline">
								{customizing ? "Done" : "Customize"}
							</button>
						)}
						{tiles.length > 0 && (
							<button type="button" onClick={() => { setCustomizing(false); toggleTiles(); }} aria-expanded={!tilesHidden} aria-controls="research-tiles"
								className="inline-flex items-center gap-0.5 whitespace-nowrap text-micro text-ink-600 hover:text-ink-900 hover:underline">
								{tilesHidden ? <><ChevronDown className="h-3 w-3" aria-hidden />Show summary</> : <><ChevronUp className="h-3 w-3" aria-hidden />Hide summary</>}
							</button>
						)}
					</span>
				</div>
			)}
			{!tilesHidden && customizing && <CustomizeTiles tiles={tilesNow} exps={exps} onChange={(t) => void saveTiles(t)} onClose={() => setCustomizing(false)} />}
			{/* Phone: the three tiles in one line (they need more room than 390 px). */}
			{!tilesHidden && <p className="px-0.5 text-caption text-ink-700 sm:hidden" data-testid="research-phone-summary">{phone}</p>}
			{!tilesHidden && tiles.length > 0 && tileGrid(cn("hidden gap-2 sm:grid", tiles.length >= 4 ? "sm:grid-cols-2 xl:grid-cols-4" : tiles.length === 3 ? "sm:grid-cols-3" : tiles.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-1"))}
		</div>
	);
}

// Inside a rail tab the tab names the tile: no frame and no heading of its own.
const TileBare = createContext(false);

function Tile({ id, title, children }: { id: TileId; title?: string; children: React.ReactNode }) {
	const name = title ?? TILE_TITLE[id];
	const bare = useContext(TileBare);
	if (bare) return <section aria-label={name} className="min-w-0 px-0.5">{children}</section>;
	return (
		<section aria-label={name} className="relative min-w-0 rounded-xl border border-ink-200 bg-card px-3 pb-2.5 pt-2 shadow-e1 animate-in fade-in duration-200">
			<h3 className="eyebrow truncate">{name}</h3>
			<div className="mt-1">{children}</div>
		</section>
	);
}

/** The best value so far, run by run, from zero (honest axis). */
function BestLine({ values, higherIsBetter }: { values: number[]; higherIsBetter: boolean }) {
	const pts = bestSoFar(values, higherIsBetter);
	if (pts.length < 2) return null;
	const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts);
	const span = hi - lo || 1;
	const W = 96, H = 22;
	const d = pts.map((v, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * W).toFixed(1)},${(H - ((v - lo) / span) * H).toFixed(1)}`).join(" ");
	return (
		<svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="flex-shrink-0 overflow-visible" role="img" aria-label={`Best so far over ${pts.length} results, from ${lo === 0 ? "zero" : lo}`}>
			<line x1={0} x2={W} y1={H - ((0 - lo) / span) * H} y2={H - ((0 - lo) / span) * H} className="stroke-ink-200" strokeWidth={1} />
			<path d={d} fill="none" className="stroke-gold-600" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
		</svg>
	);
}

function BestTile({ app, best, spec, onSelect, title, pinned, compact }: { app: string; best: BestResult[]; spec: AppSpec | null; onSelect: (id: string) => void; title?: string; pinned?: boolean;
	/** In the chat rail (2026-12-11, operator: "best results and goals should compress"): one line per experiment, no chart. */
	compact?: boolean }) {
	const top = best[0];
	const [series, setSeries] = useState<number[] | null>(null);
	// The leader's number per step, named: "75.3 J per request on the RTX 5080 · 86.5 simulated".
	const [stepWords, setStepWords] = useState<string | null>(null);
	useEffect(() => {
		setSeries(null); setStepWords(null);
		if (!top || compact) return;
		let live = true;
		const id = top.select.slice(4);
		me.experiment(app, id).then((d) => {
			const vid = top.version || d.best_variant;
			const metric = d.metric?.name || d.metric_name || "";
			const rows = d.results || [];
			if (metric && vid && rows.length) {
				const steps = experimentSteps(spec, d);
				const { unit } = humanMetric(metric);
				const words = versionStepWords(rows, vid, metric, (v) => fmtMetricValue(v, unit, metric), (v) => fmtMetricValue(v, "", metric), steps);
				const all = seriesFromRows(rows, metric, steps);
				const mine = all.series.find((x) => x.id === vid);
				if (live) {
					setStepWords(words || null);
					if (mine) setSeries(lastStepPoints(mine.points, all.steps).points.map((p) => p.v));
				}
				return;
			}
			const s = d.series?.find((x) => x.variant_id === vid) ?? d.series?.[0];
			if (live && s) setSeries(s.points.map((p) => p.v));
		}).catch(() => {});
		return () => { live = false; };
	}, [app, top?.select, top, spec, compact]);
	// Metric name + value; a yes/no metric is words alone ("meets constraints").
	const lines = top ? bestTileLines(top, stepWords) : { value: "" };
	if (compact) {
		const shown = pinned ? best.slice(0, 1) : best.slice(0, 4);
		return (
			<Tile id={pinned ? "metric" : "best"} title={title}>
				{!top ? <p className="text-micro text-ink-600">No leader yet — an experiment needs results from two versions.</p> : (
					<ul className="-mx-1.5" data-best-compact>
						{shown.map((b, i) => (
							<li key={b.select}>
								<button type="button" onClick={() => onSelect(b.select)} title={`${b.experiment}: ${b.leader} ${b.standing}, ${b.valueText}`}
									className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
									<span className={cn("min-w-0 flex-1 truncate", i === 0 ? "font-medium text-ink-900" : "text-ink-800")}>{b.experiment}</span>
									<span className="min-w-0 max-w-[45%] truncate text-micro text-ink-600">
										{b.standing === "winning" && <CheckCircle2 className="mr-0.5 inline h-3 w-3 -translate-y-px text-gold-700" aria-label="wins" />}
										{b.leader}
									</span>
									<span className={cn("flex-shrink-0 font-mono text-micro tabular-nums", i === 0 ? "font-semibold text-ink-900" : "text-ink-800")}>{b.valueText}</span>
								</button>
							</li>
						))}
						{!pinned && best.length > 4 && <li className="px-1.5 pt-0.5 text-micro text-ink-600">+{best.length - 4} more in the list view</li>}
					</ul>
				)}
			</Tile>
		);
	}
	return (
		<Tile id={pinned ? "metric" : "best"} title={title}>
			{!top ? (
				<p className="text-caption text-ink-600">No leader yet — an experiment needs results from at least two versions.</p>
			) : (
				<button type="button" onClick={() => onSelect(top.select)} className="block w-full text-left">
					<div className="truncate text-caption text-ink-700">{top.experiment}</div>
					<div className="flex items-end gap-2">
						<div className="min-w-0 flex-1">
							<div className="flex items-baseline gap-1.5">
								{/* top.leader is versionLabel(e, id) (lib/research-dashboard bestResult): the panel's name for it. */}
								<span className="truncate text-meta font-semibold text-ink-900">{top.leader}</span>
								<span className={cn("flex-shrink-0 text-micro", top.standing === "winning" ? "text-gold-700" : "text-ink-600")}>
									{top.standing === "winning" ? <><CheckCircle2 className="mr-0.5 inline h-3 w-3 -translate-y-px" aria-hidden />wins</> : top.standing === "didn't pass a step" ? `didn't pass ${top.stoppedAt ?? "a step"}` : top.standing}
								</span>
							</div>
							{lines.metric && <div className="truncate text-micro text-ink-700">{lines.metric}</div>}
							<div className={cn("truncate text-caption text-ink-800", lines.metric && "font-mono tabular-nums")} title={lines.value}>{lines.value}</div>
						</div>
						{series && <BestLine values={series} higherIsBetter={top.higherIsBetter} />}
					</div>
				</button>
			)}
			{/* The next leaders, each with its number (was "+3 more: a, b"). */}
			{!pinned && best.length > 1 && (
				<ul className="mt-1 space-y-0.5 border-t border-ink-100 pt-1">
					{best.slice(1, 4).map((b) => (
						<li key={b.select}>
							<button type="button" onClick={() => onSelect(b.select)} className="flex w-full items-baseline gap-1.5 rounded px-0.5 text-left text-micro hover:bg-ink-50">
								<span className="min-w-0 truncate text-ink-800">{b.experiment}</span>
								<span className="ml-auto flex-shrink-0 truncate font-mono tabular-nums text-ink-700" title={`${b.leader}: ${b.valueText}`}>{b.leader} · {b.valueText}</span>
							</button>
						</li>
					))}
					{best.length > 4 && <li className="px-0.5 text-nano text-ink-600">+{best.length - 4} more in the list view</li>}
				</ul>
			)}
		</Tile>
	);
}

function NeedsTile({ pending, failing, onSelect }: { pending: Proposal[]; failing: Array<{ label: string; select: string; cause?: string }>; onSelect: (id: string) => void }) {
	const row = "flex w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-caption hover:bg-ink-50";
	return (
		<Tile id="needs">
			{!pending.length && !failing.length ? (
				<p className="flex items-center gap-1.5 text-caption text-ink-700"><CheckCircle2 className="h-3.5 w-3.5 text-gold-600" aria-hidden />Nothing needs you right now.</p>
			) : (
				<div className="-mx-1 space-y-0.5">
					{pending.length > 0 && (
						<button type="button" onClick={() => onSelect(`sug:${pending[0].id}`)} className={cn(row, "items-start")} title={pending[0].hypothesis}>
							<Lightbulb className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ember-600" aria-hidden />
							<span className="min-w-0">
								<span className="block truncate"><span className="font-medium text-ink-900">{pending.length} idea{pending.length === 1 ? "" : "s"} to try</span><span className="text-ink-600"> — {humanId(pending[0].id)}</span></span>
								{/* Why it's offered and roughly what it costs, before you open it. */}
								{(pending[0].hypothesis || pending[0].est_runs) && (
									<span className="block truncate text-micro text-ink-600">
										{[pending[0].hypothesis, pending[0].est_runs ? `about ${pending[0].est_runs} run${pending[0].est_runs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}
									</span>
								)}
							</span>
							<span className="ml-auto text-ink-600">›</span>
						</button>
					)}
					{failing.slice(0, pending.length ? 1 : 2).map((f) => (
						<button key={f.select} type="button" onClick={() => onSelect(f.select)} className={cn(row, f.cause && "items-start")} title={f.cause}>
							<AlertTriangle className={cn("h-3.5 w-3.5 flex-shrink-0 text-brick-600", f.cause && "mt-0.5")} aria-hidden />
							<span className="min-w-0">
								<span className="block truncate text-ink-900">{f.label} <span className="text-brick-700">is failing</span></span>
								{f.cause && <span className="block truncate text-micro text-brick-700">{f.cause}</span>}
							</span>
							<span className="ml-auto text-ink-600">›</span>
						</button>
					))}
					{failing.length > (pending.length ? 1 : 2) && <div className="px-1 text-micro text-ink-600">+{failing.length - (pending.length ? 1 : 2)} more failing</div>}
				</div>
			)}
		</Tile>
	);
}

/** The ledger rows of the experiments that moved in the last 7 days (at most
 *  12 reads), for the week's metered usage. null while reading. */
function useWeekRows(app: string, exps: MeExperiment[]): MeExperimentRow[] | null {
	const ids = useMemo(() => {
		const cut = Date.now() - 7 * 86_400_000;
		return exps.filter((e) => !e.updated_at || Date.parse(e.updated_at) >= cut).sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "")).slice(0, 12).map((e) => e.id).join(",");
	}, [exps]);
	const [rows, setRows] = useState<MeExperimentRow[] | null>(null);
	useEffect(() => {
		let live = true;
		const list = ids ? ids.split(",") : [];
		Promise.allSettled(list.map((id) => me.experiment(app, id)))
			.then((rs) => { if (live) setRows(rs.flatMap((r) => (r.status === "fulfilled" ? r.value.results || [] : []))); });
		return () => { live = false; };
	}, [app, ids]);
	return rows;
}

const RUN_DOT_WORDS = { done: "Succeeded", failed: "Failed", running: "Running", skipped: "Skipped" } as const;

function WeekTile({ app, exps, rows, usage, instruments }: { app: string; exps: MeExperiment[]; rows: Map<string, MeWorkflowRow>; usage: MeUsage | null; instruments: string[] }) {
	// What the week's step rows used (each row carries its own metered usage),
	// then the budget line where the app declares one. The old cents field only
	// knew LLM spend and said "No spend recorded" over rows that carried cost.
	const weekRows = useWeekRows(app, exps);
	const weekUse = weekRows ? weekSpend(weekRows) : null;
	const week = weekUse ? weekSpendWords(weekUse) : null;
	// The budget can't have used less than this week's own rows show (the usage
	// meter and the rows are two records; MLSys read "8 GPU-min this week" over
	// "0 of 168 GPU-min used").
	const atLeast = weekUse ? { gpu_s: weekUse.gpu_s, cpu_s: weekUse.cpu_s, cost_usd: weekUse.cost_usd } : undefined;
	const meter = budgetMeter(usage, undefined, { instruments, atLeast });
	const budget = meter ? usageLine(usage, (n) => instrumentName(n).replace(/^the /, ""), { instruments, atLeast }) : null;
	const spend = week || budget ? null : usageLine(usage, (n) => instrumentName(n).replace(/^the /, ""), { instruments });
	const { runs } = useRunsFeed(7);
	const w = weekSummary(app, runs, rows);
	// In the rail the counts are on the tab itself (see the rail's tabs), so the tile starts at the dots.
	const countsOnTab = useContext(TileBare);
	return (
		<Tile id="week">
			<div className="block w-full space-y-1 text-left">
				{!countsOnTab && <div className="flex items-baseline gap-1.5 text-caption">
					<span className="font-semibold text-ink-900">{runs === null ? "…" : `${w.runs} run${w.runs === 1 ? "" : "s"}`}</span>
					{w.running > 0 && <span className="text-lagoon-700"><CircleDot className="mr-0.5 inline h-3 w-3 -translate-y-px" aria-hidden />{w.running} running</span>}
					{w.failed > 0 && (w.lastFailed
						? <Link to={`/studio/runs/${encodeURIComponent(w.lastFailed)}`} title="Open the newest failed run" className="text-brick-700 hover:underline" data-week-failed>{w.failed} failed</Link>
						: <span className="text-brick-700">{w.failed} failed</span>)}
				</div>}
				{w.dots.length > 0 && (
					// A dot is a run; each opens its run page (2026-12-11, operator: "'this week' nodes are not clickable").
					<div className="flex min-w-0 flex-wrap items-center gap-1" aria-label={`The last ${w.dots.length} runs`}>
						{w.dots.map((d) => {
							const words = `${RUN_DOT_WORDS[d.state]} · ${rows.get(d.loop)?.title || humanId(d.loop)} · ${agoWords(d.at)}`;
							return (
								<Link key={d.id} to={`/studio/runs/${encodeURIComponent(d.id)}`} title={words} aria-label={words} data-week-dot={d.state}
									className="group -m-0.5 rounded p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
									<span className={cn("block h-2.5 w-2.5 rounded-sm transition-transform group-hover:scale-125",
										d.state === "done" ? "bg-gold-500" : d.state === "failed" ? "bg-brick-500" : d.state === "running" ? "bg-lagoon-500 animate-lumen-breathe" : "border border-ink-300")} />
								</Link>
							);
						})}
					</div>
				)}
				{week && <div className="text-micro text-ink-800" data-testid="week-spend">{week}</div>}
				{budget && <div className="text-micro text-ink-700">{budget}</div>}
				{!week && !budget && <div className="text-micro text-ink-700">{spend ?? (w.spendCents ? `${dollars(w.spendCents)} spent this month` : weekRows === null ? "…" : "No spend recorded this month")}</div>}
			</div>
		</Tile>
	);
}

// ── the goal ──────────────────────────────────────────────────────────────

/** The app's goal: what it is trying to find out, the best result on its metric
 *  so far, and how far that is from the target. Never in the way: without a
 *  goal it is one quiet line; editing opens in place, and the chat is only
 *  offered (pre-filled, you press send). */
/** Each workflow's goal and how close it is (goals live on workflows since 2026-11-30). */
function WorkflowGoalsTile({ workflows, exps, onSelect, compact }: { workflows: SpecWorkflow[]; exps: MeExperiment[]; onSelect: (id: string) => void;
	/** In the chat rail: one line per goal, its workflow on the right, the standing in the tooltip. */
	compact?: boolean }) {
	const withGoal = workflows.filter((w) => w.goal);
	if (compact) return (
		<Tile id="goal" title={withGoal.length > 1 ? "Goals" : "Goal"}>
			<ul className="-mx-1.5" data-goals-compact>
				{withGoal.slice(0, 4).map((w) => {
					const st = goalStanding(w.goal, exps.filter((e) => (e.loops ?? []).includes(w.id)));
					const standing = st ? `${st.valueText} ${st.reached ? "· target reached" : "best so far"}` : w.goal!.metric ? `no ${w.goal!.metric} yet` : "";
					return (
						<li key={w.id}>
							<button type="button" onClick={() => onSelect(`wf:${w.id}`)} title={`${w.goal!.statement} — ${w.title || w.id}${standing ? ` · ${standing}` : ""}`}
								className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
								<Target className="h-3 w-3 flex-shrink-0 translate-y-0.5 text-ember-700" aria-hidden />
								<span className="min-w-0 flex-1 truncate text-ink-900">{w.goal!.statement}</span>
								<span className="max-w-[35%] flex-shrink-0 truncate text-micro text-ink-600">{w.title || w.id}</span>
							</button>
						</li>
					);
				})}
				{withGoal.length > 4 && <li className="px-1.5 pt-0.5 text-micro text-ink-600">+{withGoal.length - 4} more — open a workflow to see its goal</li>}
			</ul>
		</Tile>
	);
	return (
		<Tile id="goal" title={withGoal.length > 1 ? "Goals" : "Goal"}>
			<ul className="space-y-1.5">
				{withGoal.slice(0, 3).map((w) => {
					const st = goalStanding(w.goal, exps.filter((e) => (e.loops ?? []).includes(w.id)));
					return (
						<li key={w.id}>
							<button type="button" onClick={() => onSelect(`wf:${w.id}`)} className="block w-full rounded px-0.5 text-left hover:bg-ink-50">
								<span className="flex items-start gap-1.5">
									<Target className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ember-700" aria-hidden />
									<span className="min-w-0">
										<span className="block text-caption font-medium leading-snug text-ink-900">{w.goal!.statement}</span>
										<span className="block truncate text-micro text-ink-600">{w.title || w.id}{st ? ` · ${st.valueText} ${st.reached ? "· target reached" : "best so far"}` : w.goal!.metric ? ` · no ${w.goal!.metric} yet` : ""}</span>
									</span>
								</span>
							</button>
						</li>
					);
				})}
			</ul>
			{withGoal.length > 3 && <p className="mt-1 text-micro text-ink-600">+{withGoal.length - 3} more — open a workflow to see its goal</p>}
		</Tile>
	);
}

export function GoalTile({ app, goal: goalProp, exps, editable, onSelect, bare, plain, addClass }: {
	app: string; goal: AppGoal | null; exps: MeExperiment[]; editable: boolean;
	onSelect?: (id: string) => void;
	/** A bordered card without the tile's heading. */
	bare?: boolean;
	/** No frame at all (inside a setup step). */
	plain?: boolean;
	/** The "Add a goal" button's look (a setup step colours it with its own hue). */
	addClass?: string;
}) {
	const graph = useAppGraph(app);
	const [editing, setEditing] = useState(false);
	// What was just saved, shown until the spec (applied a few seconds later by
	// the scheduler) catches up — so saving never flickers back to the old goal.
	const [held, setHeld] = useState<{ goal: AppGoal | null } | null>(null);
	const specKey = JSON.stringify(goalProp ?? null);
	useEffect(() => {
		if (!held) return;
		if (JSON.stringify(held.goal) === specKey) { setHeld(null); return; }
		const t = window.setTimeout(() => setHeld(null), 90_000);
		return () => window.clearTimeout(t);
	}, [held, specKey]);
	const goal = held ? held.goal : goalProp;
	const standing = useMemo(() => goalStanding(goal, exps), [goal, exps]);
	// The names to offer: what this app's workflows report (their Feedback) and what its experiments compare on.
	const wfMetrics = graph.graph?.spec.workflows.flatMap((w) => w.feedback.flatMap((f) => f.metrics.map((m) => m.name))) ?? [];
	const metrics = useMemo(() => [...new Set([...wfMetrics, ...exps.map((e) => e.metric?.name || e.metric_name || "")].filter(Boolean))], [exps, wfMetrics.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
	const save = async (g: AppGoal | null) => {
		try { await graph.save((t) => setGoal(t, g)); setHeld({ goal: g }); setEditing(false); }
		catch (e) { toast.error("Couldn't save the goal", { description: String((e as Error)?.message ?? e) }); }
	};
	const askChat = () => window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
		prompt: goalChatPrompt(goal?.statement),
		context: { app },
	} }));
	// Setting or editing the goal is a pop-up (operator, 2026-11-30: "add a goal
	// should also be pop up panel"), the same as adding data.
	// One button opens the pop-up; asking the chat is an option inside it (operator,
	// 2026-11-30: "Ask the chat to help — move it to 'add a goal'").
	const dialog = editing && <GoalDialog goal={goal} metrics={metrics} onSave={save} onClose={() => setEditing(false)} onAskChat={() => { setEditing(false); askChat(); }} />;
	const body = !goal ? (
		<div className="space-y-1">
			<p className="text-caption text-ink-700">What is this app trying to find out? A goal lets every result say how close it gets.</p>
			{editable && (
				<button type="button" onClick={() => setEditing(true)} data-setup-action="goal"
					className={addClass ?? "inline-flex items-center gap-1 text-micro font-medium text-plum-700 hover:underline"}>
					<Target className="h-3.5 w-3.5" aria-hidden />Add a goal
				</button>
			)}
		</div>
	) : (
		<div className="space-y-1">
			<div className="flex items-start gap-1.5">
				<Target className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-plum-600" aria-hidden />
				<p className="min-w-0 text-caption font-medium leading-snug text-ink-900">{goal.statement}</p>
				{editable && <button type="button" onClick={() => setEditing(true)} aria-label="Edit the goal" className="ml-auto flex-shrink-0 rounded p-0.5 text-ink-600 hover:bg-ink-100 hover:text-ink-900"><Pencil className="h-3 w-3" /></button>}
			</div>
			{goal.metric ? (
				<>
					<div className="truncate text-micro text-ink-700" title={goalTermsWords(goal)}>{goalTermsWords(goal)}</div>
					{standing ? (
						<button type="button" onClick={() => onSelect?.(standing.select)} className="block w-full text-left">
							<div className="flex items-baseline gap-1.5">
								<span className="font-mono text-meta font-semibold tabular-nums text-ink-900">{standing.valueText}</span>
								<span className={cn("text-micro", standing.reached ? "text-gold-700" : "text-ink-600")}>
									{standing.reached === true ? "target reached" : standing.reached === false ? "best so far" : "best so far"}
								</span>
							</div>
							<div className="truncate text-micro text-ink-600">{standing.from} · {standing.tried} version{standing.tried === 1 ? "" : "s"} measured</div>
							{standing.progress != null && (
								<div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink-100" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(standing.progress * 100)} aria-label="Toward the target">
									<div className={cn("h-full rounded-full transition-[width] duration-500", standing.reached ? "bg-gold-600" : "bg-plum-500")} style={{ width: `${Math.round(standing.progress * 100)}%` }} />
								</div>
							)}
						</button>
					) : (
						<p className="text-micro text-ink-600">No result on this metric yet — it appears here after the first run that measures it.</p>
					)}
				</>
			) : editable ? (
				<button type="button" onClick={() => setEditing(true)} className="text-micro font-medium text-plum-700 hover:underline">Make it measurable</button>
			) : null}
		</div>
	);
	if (plain) return <>{body}{dialog}</>;
	if (bare) return <><div className="rounded-xl border border-ink-200 bg-card px-3 py-2.5 shadow-e1">{body}</div>{dialog}</>;
	return <><Tile id="goal">{body}</Tile>{dialog}</>;
}

const inputCls = "w-full rounded-md border border-ink-200 bg-card px-2 py-1 text-caption text-ink-900 placeholder:text-ink-500 focus:border-plum-400 focus:outline-none focus:ring-2 focus:ring-plum-400/20";

/** The goal pop-up, in the one form format (components/ui/form-dialog). */
function GoalDialog({ goal, metrics, onSave, onClose, onAskChat }: { goal: AppGoal | null; metrics: string[]; onSave: (g: AppGoal | null) => Promise<void>; onClose: () => void; onAskChat: () => void }) {
	const [statement, setStatement] = useState(goal?.statement ?? "");
	const [metric, setMetric] = useState(goal?.metric ?? "");
	const [better, setBetter] = useState<"higher" | "lower">(goal?.better ?? "higher");
	const [target, setTarget] = useState(goal?.target != null ? String(goal.target) : "");
	const lim0 = goal?.limits?.[0];
	const [limMetric, setLimMetric] = useState(lim0?.metric ?? "");
	const [limOp, setLimOp] = useState<GoalLimit["op"]>(lim0?.op ?? "<=");
	const [limValue, setLimValue] = useState(lim0 ? String(lim0.value) : "");
	const [busy, setBusy] = useState(false);
	const listId = useMemo(() => `goal-metrics-${Math.random().toString(36).slice(2, 8)}`, []);
	const run = async (g: AppGoal | null) => { setBusy(true); try { await onSave(g); } finally { setBusy(false); } };
	const submit = () => {
		if (!statement.trim() || busy) return;
		const g: AppGoal = { statement: statement.trim() };
		if (metric.trim()) { g.metric = metric.trim(); g.better = better; }
		if (target.trim() && Number.isFinite(Number(target))) g.target = Number(target);
		const extra = (goal?.limits ?? []).slice(1);
		if (limMetric.trim() && Number.isFinite(Number(limValue)) && limValue.trim()) g.limits = [{ metric: limMetric.trim(), op: limOp, value: Number(limValue) }, ...extra];
		else if (extra.length) g.limits = extra;
		void run(g);
	};
	return (
		<FormDialog title={goal ? "Your goal" : "Add a goal"} busy={busy} onClose={onClose} onSubmit={submit}
			description="What is this app trying to find out? Say it in a sentence. Make it measurable and every result says how close it gets — or leave that to the chat."
			footer={<FormFooter busy={busy} onCancel={onClose} submit action="Save goal" busyAction="Saving…" actionDisabled={!statement.trim()}
				left={goal && <Button type="button" variant="ghost" size="sm" className="text-brick-700 hover:bg-brick-50" disabled={busy} onClick={() => void run(null)}>Remove goal</Button>} />}>
			<datalist id={listId}>{metrics.map((m) => <option key={m} value={m} />)}</datalist>
			<Field label="What are you trying to find out?" htmlFor={`${listId}-s`}>
				<textarea id={`${listId}-s`} autoFocus rows={3} value={statement} onChange={(e) => setStatement(e.target.value)} maxLength={300}
					placeholder="e.g. Find the serving design with the most goodput that keeps TTFT p99 under 2 s" className={cn(fieldCls, "resize-y")} />
			</Field>
			<Field label="Make it measurable" optional htmlFor={`${listId}-m`}
				hint={metrics.length
					? <>A number each run reports, which way is better, and a target. Your workflows report: <span className="font-mono">{metrics.slice(0, 6).join(", ")}</span>.</>
					: "A number each run reports — a workflow's Feedback names them (the MLSys simulator, for one, reports goodput_tok_s and ttft_ms_p99). Not sure yet? Leave it: once a workflow has metrics, they're offered here."}>
				<div className="flex items-center gap-2">
					<input id={`${listId}-m`} list={listId} value={metric} onChange={(e) => setMetric(e.target.value)} placeholder={metrics[0] ? `metric, e.g. ${metrics[0]}` : "metric (from a workflow's feedback)"} className={cn(fieldCls, "font-mono")} />
					<select value={better} onChange={(e) => setBetter(e.target.value as "higher" | "lower")} className={cn(fieldCls, "w-auto")} aria-label="Which way is better">
						<option value="higher">higher is better</option><option value="lower">lower is better</option>
					</select>
					<input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="decimal" placeholder="target" className={cn(fieldCls, "w-24")} aria-label="Target (optional)" />
				</div>
			</Field>
			<Field label="A limit it must stay within" optional htmlFor={`${listId}-l`} hint="A result that breaks it doesn't count, however good it is.">
				<div className="flex items-center gap-2">
					<input id={`${listId}-l`} list={listId} value={limMetric} onChange={(e) => setLimMetric(e.target.value)} placeholder={metrics[1] ? `metric, e.g. ${metrics[1]}` : "metric"} className={cn(fieldCls, "font-mono")} />
					<select value={limOp} onChange={(e) => setLimOp(e.target.value as GoalLimit["op"])} className={cn(fieldCls, "w-auto")} aria-label="Limit">
						<option value="<=">≤</option><option value=">=">≥</option><option value="<">&lt;</option><option value=">">&gt;</option>
					</select>
					<input value={limValue} onChange={(e) => setLimValue(e.target.value)} inputMode="decimal" placeholder="value" className={cn(fieldCls, "w-24")} aria-label="Limit value" />
				</div>
			</Field>
			<AskChatLink onClick={onAskChat}>{goal ? "or ask the chat to make it measurable" : "or ask the chat to help — it asks what you're after and proposes a goal for you to approve"}</AskChatLink>
		</FormDialog>
	);
}

// ── customizing the tiles ─────────────────────────────────────────────────

/** A small panel under the headline (not a dialog): which tiles show, their
 *  order, and metric tiles pinned to an experiment. Every change saves to the
 *  app's spec at once; the tiles below follow without a reload. */
function CustomizeTiles({ tiles, exps, onChange, onClose }: { tiles: DashTile[]; exps: MeExperiment[]; onChange: (t: DashTile[]) => void; onClose: () => void }) {
	const fixed: Array<"goal" | "best" | "needs" | "week" | "data"> = ["goal", "best", "needs", "week", "data"];
	const has = (k: string) => tiles.some((t) => tileKey(t) === k);
	const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= tiles.length) return; const n = [...tiles]; [n[i], n[j]] = [n[j], n[i]]; onChange(n); };
	const toggle = (k: "goal" | "best" | "needs" | "week" | "data") => onChange(has(k) ? tiles.filter((t) => tileKey(t) !== k) : [...tiles, { tile: k }]);
	const [pin, setPin] = useState("");
	const name = (t: DashTile) => (t.tile === "metric" ? `${exps.find((e) => e.id === t.experiment) ? experimentLabel(exps.find((e) => e.id === t.experiment)!) : t.experiment}${t.metric ? ` · ${humanMetric(t.metric).label}` : ""}` : TILE_TITLE[t.tile]);
	return (
		<div className="rounded-xl border border-ink-200 bg-card p-2.5 shadow-e1 animate-in fade-in slide-in-from-top-1 duration-200" role="region" aria-label="Customize the tiles">
			<div className="flex items-center">
				<span className="text-micro text-ink-600">Saved with the app, for everyone who opens it.</span>
				<button type="button" onClick={onClose} aria-label="Close" className="ml-auto rounded p-0.5 text-ink-600 hover:bg-ink-100 hover:text-ink-900"><X className="h-3.5 w-3.5" /></button>
			</div>
			<div className="mt-2 grid gap-3 sm:grid-cols-2">
				<ol className="space-y-0.5">
					{tiles.map((t, i) => (
						<li key={tileKey(t)} className="flex items-center gap-1 rounded-md px-1 py-0.5 text-caption text-ink-800 hover:bg-ink-50">
							<span className="w-4 text-micro tabular-nums text-ink-600">{i + 1}</span>
							<span className="min-w-0 truncate">{name(t)}</span>
							<span className="ml-auto flex items-center">
								<button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${name(t)} earlier`} className="rounded p-0.5 text-ink-600 hover:bg-ink-100 disabled:opacity-30"><ArrowUp className="h-3 w-3" /></button>
								<button type="button" onClick={() => move(i, 1)} disabled={i === tiles.length - 1} aria-label={`Move ${name(t)} later`} className="rounded p-0.5 text-ink-600 hover:bg-ink-100 disabled:opacity-30"><ArrowDown className="h-3 w-3" /></button>
								<button type="button" onClick={() => onChange(tiles.filter((x) => tileKey(x) !== tileKey(t)))} aria-label={`Remove ${name(t)}`} className="rounded p-0.5 text-ink-600 hover:bg-ink-100 hover:text-brick-700"><X className="h-3 w-3" /></button>
							</span>
						</li>
					))}
					{!tiles.length && <li className="px-1 text-micro text-ink-600">No tiles — the page starts with the research space.</li>}
				</ol>
				<div className="space-y-2">
					<div className="flex flex-wrap gap-1">
						{fixed.filter((k) => !has(k)).map((k) => (
							<button key={k} type="button" onClick={() => toggle(k)} className="rounded-md border border-dashed border-ink-300 px-1.5 py-0.5 text-micro text-ink-700 hover:border-plum-400 hover:text-plum-800">+ {TILE_TITLE[k]}</button>
						))}
					</div>
					{exps.length > 0 && (
						<div className="flex items-center gap-1.5">
							<select value={pin} onChange={(e) => setPin(e.target.value)} className={cn(inputCls, "min-w-0")} aria-label="Pin an experiment's best result">
								<option value="">Pin an experiment's best result…</option>
								{exps.map((e) => <option key={e.id} value={e.id}>{experimentLabel(e)}</option>)}
							</select>
							<button type="button" disabled={!pin} onClick={() => { const e = exps.find((x) => x.id === pin); if (!e) return; const t: DashTile = { tile: "metric", experiment: e.id, metric: e.metric?.name || e.metric_name || undefined }; if (!has(tileKey(t))) onChange([...tiles, t]); setPin(""); }}
								className="flex-shrink-0 rounded-md bg-ink-900 px-2 py-1 text-micro font-medium text-white hover:bg-ink-800 disabled:opacity-40">Add</button>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
