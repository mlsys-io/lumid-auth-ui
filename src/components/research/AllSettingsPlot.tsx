/**
 * The goal landscape's "All settings" view (2026-12-14, operator approved "A + C" → C): every run of the workflow's
 * experiments as one line across a vertical axis per setting they vary, the goal's metric last (better at the top).
 * Colour = how good the run's number is, in the branch's hue (darker better); a simulated line is dashed beside a GPU
 * one. Drag along an axis to keep a range (the other lines fade; a click on the axis clears it); point at a line for
 * its run, click to open it — as the 3D plot's dots do. `ParallelCoordsPlot` (skill comparison) has a fixed row shape
 * and literal colours, so this is its own. Layout: `lib/goal-landscape layoutParallel` (tested).
 */
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { MeExperiment } from "@/api/me";
import { dimName, goodStep, inBrushes, layoutParallel, placeTitles, rampLines, tickNum, tickWords, BASE_TICK, type LandscapeGoal, type LandscapeRun, type ParBrush } from "@/lib/goal-landscape";
import { experimentLabel, versionLabel, humanId } from "@/lib/research-map";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { dirIdToSec, fmtAgo } from "@/lib/activity";
import { runPath } from "@/lib/run-routes";
import { measuredByWords } from "@/lib/measured-by";
import { cn } from "@/lib/utils";

const W = 360, H = 232;
const PAD = { l: 12, r: 36, b: 10 };
/** A title's character width in viewBox units (nano, medium weight), and a row of titles' height. */
const CHAR = 5.8, ROW = 12.5;
/** A tick's character width (nano, regular, tabular figures). */
const TICK_CHAR = 5.2;

/** Cut to `n` characters, with an ellipsis. */
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1))}…`);

export default function AllSettingsPlot({ app, loop, runs, exps, goal, branchFill }: { app: string; loop: string; runs: LandscapeRun[]; exps: MeExperiment[]; goal: LandscapeGoal; branchFill: string | null }) {
	const navigate = useNavigate();
	const P = useMemo(() => layoutParallel(runs, exps, goal), [runs, exps, goal]);
	/** Brushes by axis key, so one survives new runs arriving. */
	const [brush, setBrush] = useState<Record<string, ParBrush>>({});
	const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);
	const svgRef = useRef<SVGSVGElement | null>(null);
	const drag = useRef<{ i: number; t0: number; y0: number; moved: boolean } | null>(null);
	const ramp = useMemo(() => rampLines(branchFill), [branchFill]);
	const expOf = useMemo(() => new Map(exps.map((e) => [e.id, e])), [exps]);

	const { label: mLabel, unit } = humanMetric(goal.metric);
	const fmt = (v: number) => fmtMetricValue(v, unit, goal.metric);
	const n = P.axes.length;
	if (n < 2 || !P.lines.length) return <p className="text-caption text-ink-600">No runs with {mLabel} yet: run versions of an experiment to see them here.</p>;

	const step = (W - PAD.l - PAD.r) / (n - 1);
	const ax = (i: number) => PAD.l + i * step;
	// Titles: each axis's setting name, in as many rows (up to three) as they need not to overlap.
	const titles = P.axes.map((a) => (a.kind === "metric" ? `↑ ${mLabel}${unit ? ` (${unit})` : ""}` : dimName(a.key)));
	const placed = placeTitles(P.axes.map((_, i) => ax(i)), titles.map((t) => t.length * CHAR), W);
	const top = 14 + placed.rows * ROW;
	const yAt = (t: number) => top + (1 - t) * (H - top - PAD.b);
	const tOf = (y: number) => Math.max(0, Math.min(1, 1 - (y - top) / (H - top - PAD.b)));
	const toBox = (cx: number, cy: number) => {
		const r = svgRef.current?.getBoundingClientRect();
		return r && r.width ? { x: ((cx - r.left) / r.width) * W, y: ((cy - r.top) / r.height) * H } : { x: W / 2, y: H / 2 };
	};
	const brushes = P.axes.map((a) => brush[a.key] ?? null);
	const brushed = brushes.some(Boolean);
	const keep = P.lines.map((l) => inBrushes(l, brushes));
	const kept = keep.filter(Boolean).length;
	const runCount = (sel: boolean[]) => new Set(P.lines.filter((_, i) => sel[i]).map((l) => l.id)).size;
	const allRuns = runCount(P.lines.map(() => true));
	const keptRuns = runCount(keep);

	const tickRoom = Math.max(3, Math.floor((step - 8) / TICK_CHAR));
	const path = (ts: number[]) => ts.map((t, i) => `${i ? "L" : "M"}${ax(i).toFixed(1)},${yAt(t).toFixed(1)}`).join(" ");
	const order = P.lines.map((l, i) => ({ l, i })).sort((a, b) => Number(keep[a.i]) - Number(keep[b.i]) || a.l.good - b.l.good);
	const hov = hover ? P.lines.find((l) => l.key === hover.key) ?? null : null;
	const goalT = goal.line != null ? (() => { const a = P.axes[n - 1]; const lo = Math.min(...a.ticks.map((x) => Number(x.v))), hi = Math.max(...a.ticks.map((x) => Number(x.v)));
		if (!(hi > lo)) return null; const f = (v: number) => (a.log ? Math.log10(v) : v); const t = (f(goal.line!) - f(lo)) / (f(hi) - f(lo)); return goal.better === "lower" ? 1 - t : t; })() : null;
	// A run's settings in words: only those it changed (the rest ran at the workflow's own values).
	const changedWords = (settings: Record<string, string | number>) => {
		const set = P.axes.filter((a) => a.kind !== "metric" && settings[a.key] !== undefined).map((a) => { const v = settings[a.key]; return `${dimName(a.key)} ${typeof v === "number" ? tickNum(v) : v}`; });
		return set.length ? set.join(" · ") : "Every setting at its default";
	};

	return (
		<div className="space-y-1.5" data-landscape-all>
			<p className="mx-auto max-w-[26rem] text-micro text-ink-700" role="status" data-landscape-brush-words>
				{brushed
					? <>{keptRuns} of {allRuns} runs in the ranges you picked. <button type="button" onClick={() => setBrush({})} className="underline hover:text-ink-900" data-landscape-brush-clear>Clear</button></>
					: <>Drag along an axis to keep a range; click a line to open its run.</>}
			</p>
			<div className="relative mx-auto max-w-[26rem]">
				<svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none select-none" role="img"
					aria-label={`${allRuns} runs across ${n - 1} setting${n === 2 ? "" : "s"} and ${mLabel}${brushed ? `; ${keptRuns} in the ranges picked` : ""}`}
					onPointerMove={(ev) => {
						const d = drag.current; if (!d) return;
						const q = toBox(ev.clientX, ev.clientY);
						if (!d.moved && Math.abs(q.y - d.y0) < 3) return;
						d.moved = true;
						const key = P.axes[d.i].key;
						setBrush((b) => ({ ...b, [key]: [d.t0, tOf(q.y)] as const }));
					}}
					onPointerUp={() => {
						const d = drag.current; drag.current = null;
						if (d && !d.moved) { const key = P.axes[d.i].key; setBrush((b) => { const { [key]: _gone, ...rest } = b; return rest; }); }
					}}
					onPointerCancel={() => { drag.current = null; }}>
					{/* Lines first, under the axes: the ones outside a range faint, the best drawn last (on top). */}
					<g data-landscape-lines>
						{order.map(({ l, i }) => {
							const on = keep[i];
							const lit = hover?.key === l.key;
							return (
								<path key={l.key} d={path(l.ts)} fill="none" strokeLinejoin="round" strokeLinecap="round"
									className={cn(on ? ramp[goodStep(l.good, ramp.length)] : "stroke-ink-300", "pointer-events-none")}
									strokeWidth={lit ? 2.6 : on ? 1.4 : 1} strokeOpacity={hover && !lit ? 0.25 : on ? 0.9 : 0.4}
									strokeDasharray={P.mixed && l.by === "sim" ? "4 2.5" : undefined}
									data-landscape-line={on ? "in" : "out"} data-measured-by={l.by ?? undefined} />
							);
						})}
					</g>
					{/* Each line's wide, invisible twin takes the pointer: hover says its run, click opens it. */}
					<g>
						{order.filter(({ i }) => keep[i]).map(({ l }) => (
							<path key={l.key} d={path(l.ts)} fill="none" className="cursor-pointer stroke-transparent" strokeWidth={7} pointerEvents="stroke"
								onPointerEnter={(ev) => setHover({ key: l.key, ...toBox(ev.clientX, ev.clientY) })}
								onPointerMove={(ev) => { if (!drag.current) setHover({ key: l.key, ...toBox(ev.clientX, ev.clientY) }); }}
								onPointerLeave={() => setHover((h) => (h?.key === l.key ? null : h))}
								onClick={() => navigate(runPath(app, loop, l.id))} data-landscape-line-hit />
						))}
					</g>
					{P.axes.map((a, i) => {
						const x = ax(i), b = brushes[i];
						const ttl = placed.at[i];
						const ty = top - 9 - (placed.rows - 1 - ttl.row) * ROW;
						return (
							<g key={a.key} data-landscape-par-axis={a.key}>
								<line x1={x} y1={yAt(0)} x2={x} y2={yAt(1)} className={a.kind === "metric" ? "stroke-ink-700" : "stroke-ink-400"} strokeWidth={a.kind === "metric" ? 1.5 : 1} />
								{a.ticks.map((t, k) => (
									<g key={k}>
										<line x1={x - 2} y1={yAt(t.t)} x2={x + 2} y2={yAt(t.t)} className="stroke-ink-500" strokeWidth={1} />
										<text x={x + 4} y={yAt(t.t) + 3} className="fill-ink-600 stroke-card text-nano tabular-nums" strokeWidth={2.5} strokeLinejoin="round" style={{ paintOrder: "stroke" }}>
											{a.kind === "metric" ? tickNum(Number(t.v)) : cut(tickWords(t.v), tickRoom)}
										</text>
									</g>
								))}
								{a.kind === "metric" && goalT != null && (
									<g data-landscape-par-goal>
										<line x1={x - 6} y1={yAt(goalT)} x2={x + 6} y2={yAt(goalT)} className="stroke-gold-600" strokeWidth={2} />
										<text x={x - 8} y={yAt(goalT) + 3} textAnchor="end" className="fill-gold-800 stroke-card text-nano font-medium" strokeWidth={2.5} style={{ paintOrder: "stroke" }}>Goal</text>
									</g>
								)}
								{placed.rows > 1 && <line x1={x} y1={ty + 2} x2={x} y2={yAt(1) - 3} className="stroke-ink-300" strokeWidth={0.75} />}
								<text x={ttl.left} y={ty} className={cn("stroke-card text-nano font-medium", a.kind === "metric" ? "fill-ink-900" : "fill-ink-800")} strokeWidth={3} strokeLinejoin="round" style={{ paintOrder: "stroke" }} data-landscape-par-title={a.key}>
									<title>{a.kind === "metric" ? `${mLabel}, ${goal.better === "lower" ? "lower" : "higher"} is better (at the top)` : `${dimName(a.key)} (${a.key})${a.log ? ", on a log scale" : ""}`}</title>
									{cut(titles[i], Math.floor(ttl.width / CHAR))}
								</text>
								{b && <rect x={x - 5} y={yAt(Math.max(b[0], b[1]))} width={10} height={Math.max(2, yAt(Math.min(b[0], b[1])) - yAt(Math.max(b[0], b[1])))} rx={2} className="pointer-events-none fill-ink-900 stroke-ink-700" fillOpacity={0.12} strokeWidth={1} data-landscape-brush={a.key} />}
								{/* The axis's grip: drag along it to keep a range; a click clears it. */}
								<rect x={x - 7} y={yAt(1) - 4} width={14} height={yAt(0) - yAt(1) + 8} className="cursor-ns-resize fill-transparent"
									onPointerDown={(ev) => { ev.preventDefault(); (ev.currentTarget.ownerSVGElement ?? ev.currentTarget).setPointerCapture(ev.pointerId); const q = toBox(ev.clientX, ev.clientY); drag.current = { i, t0: tOf(q.y), y0: q.y, moved: false }; setHover(null); }}
									aria-hidden data-landscape-par-grip={a.key}>
									<title>{`Drag to keep a range of ${a.kind === "metric" ? mLabel : dimName(a.key)}`}</title>
								</rect>
							</g>
						);
					})}
				</svg>
				{hov && hover && (
					<div className="pointer-events-none absolute z-10 w-max max-w-[15rem] rounded-md border border-ink-200 bg-card px-2 py-1.5 text-micro text-ink-800 shadow-e2" data-landscape-par-tip
						style={{ left: `${Math.min(58, (hover.x / W) * 100)}%`, top: `${(hover.y / H) * 100}%`, transform: hover.y < H * 0.45 ? "translate(10px, 10px)" : "translate(10px, calc(-100% - 10px))" }}>
						<p className="font-medium text-ink-900">{expOf.get(hov.exp) ? versionLabel(expOf.get(hov.exp)!, hov.version) : humanId(hov.version)}</p>
						<p className="text-ink-600">{expOf.get(hov.exp) ? experimentLabel(expOf.get(hov.exp)!) : humanId(hov.exp)}</p>
						<p>{mLabel} <span className="font-mono tabular-nums text-ink-900">{fmt(hov.value)}</span></p>
						{P.mixed && <p className="text-ink-600">{measuredByWords(hov.by)}</p>}
						<p className="text-ink-600">{changedWords(hov.settings)}</p>
						<p className="text-ink-600">{(() => { const s = dirIdToSec(hov.id); return s ? fmtAgo(s) : hov.id; })()} · click to open the run</p>
					</div>
				)}
			</div>
			<div className="mx-auto max-w-[26rem] space-y-0.5 text-micro text-ink-700" data-landscape-par-legend>
				<p className="flex items-center gap-1.5">
					<svg viewBox="0 0 30 8" className="h-2 w-[1.875rem] flex-shrink-0" aria-hidden>
						{ramp.map((c, k) => <line key={c} x1={k * 6} y1={4} x2={k * 6 + 6} y2={4} className={c} strokeWidth={2.5} />)}
					</svg>
					<span>Darker lines score better on {mLabel}.{P.mixed ? " Dashed: simulated; solid: measured on a GPU." : ""}</span>
				</p>
				{P.without > 0 && <p className="text-ink-600">{P.without} run{P.without === 1 ? " doesn't" : "s don't"} report {mLabel}, so {P.without === 1 ? "it isn't" : "they aren't"} drawn.</p>}
			</div>
			<details className="text-micro text-ink-700">
				<summary className="cursor-pointer text-ink-600 hover:text-ink-900">As a table{brushed ? ` (${kept} in range)` : ""}</summary>
				<div className="mt-1 overflow-x-auto">
					<table className="w-full text-left" data-landscape-table="lines">
						<thead><tr className="text-ink-600">
							<th className="pr-2 font-normal">Version</th>
							{P.axes.filter((a) => a.kind !== "metric").map((a) => <th key={a.key} className="pr-2 font-normal">{dimName(a.key)}</th>)}
							<th className="font-normal">{mLabel}</th>
						</tr></thead>
						<tbody>
							{P.lines.filter((_, i) => keep[i]).sort((a, b) => b.good - a.good).map((l) => (
								<tr key={l.key}>
									<td className="max-w-[8rem] truncate pr-2">{expOf.get(l.exp) ? versionLabel(expOf.get(l.exp)!, l.version) : humanId(l.version)}</td>
									{P.axes.filter((a) => a.kind !== "metric").map((a) => <td key={a.key} className="pr-2 tabular-nums">{tickWords(l.settings[a.key] ?? BASE_TICK)}</td>)}
									<td className="font-mono tabular-nums">{fmt(l.value)}{P.mixed ? ` · ${l.by === "gpu" ? "GPU" : l.by === "sim" ? "simulated" : "—"}` : ""}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</details>
		</div>
	);
}
