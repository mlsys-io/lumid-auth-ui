/**
 * The goal landscape's "All settings" view (2026-12-14, operator approved "A + C" → C): every run of the workflow's
 * experiments as one line across a vertical axis per setting they vary, the goal's metric last (better at the top).
 * Colour = how good the run's number is, in the branch's hue (darker better); a simulated line is dashed beside a GPU
 * one. Drag along an axis to keep a range (the other lines fade; a click on the axis clears it); point at a line for
 * its run, click to open it — as the 3D plot's dots do. `ParallelCoordsPlot` (skill comparison) has a fixed row shape
 * and literal colours, so this is its own. Layout: `lib/goal-landscape layoutParallel` (tested).
 */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { MeExperiment } from "@/api/me";
import { landscapeEmptyWords, dimName, goodStep, inBrushes, layoutParallel, placeTitles, rampLines, spacedTicks, tickNum, tickWords, BASE_TICK, TOGGLE_ROOM, type LandscapeGoal, type LandscapeRun, type ParBrush } from "@/lib/goal-landscape";
import { experimentLabel, versionLabel, humanId } from "@/lib/research-map";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { dirIdToSec, fmtAgo } from "@/lib/activity";
import { runPath } from "@/lib/run-routes";
import { measuredByWords } from "@/lib/measured-by";
import { cn } from "@/lib/utils";

const W0 = 360, H = 232;
const PAD = { l: 12, r: 36, b: 10 };
/** Room one axis gets at least, in viewBox units; past about five axes the plot is wider than a narrow panel and scrolls
 *  sideways inside its own box (R15: 8 axes in 330 px cut every tick and title to "llm - …"). */
const AXIS_ROOM = 62;
/** A title's character width in viewBox units (nano, medium weight), and a row of titles' height. */
const CHAR = 6.4, ROW = 14;
/** A tick's character width (nano, regular, tabular figures). */
const TICK_CHAR = 6.5;
/** A tick word sits ABOVE its tick: a line leaving the axis flat at the tick runs under the word, 4 units clear of its
 *  baseline, and a steeper one is hidden under the word's backing, which is 4 units wider than the glyphs on every side
 *  (R15 live check 2026-12-16: words centred on the tick had every line running into them). */
const TICK_UP = 4, TEXT_H = 11, PAD_W = 6;
// The text box of an 11px word reaches ASC above and DESC below its baseline; the page-colour backing adds PAD_W of margin to every side of that box, so a line is cut at least PAD_W away from any word (R15 live check: 0 px).
const ASC = 11, DESC = 3;
// Width of an 11px word, by letter shape (digits are tabular, so all 6.4): the old flat per-letter width left 1-2 px
// of backing after "GB10" and "home" but 10 after "llm-0.6b" (measured live, R15).
const wordW = (w: string) => [...w].reduce((n, c) => n + ("il.,':;|".includes(c) ? 4.2 : "-".includes(c) ? 4.5 : "mwMW".includes(c) ? 10.5 : /[A-Z]/.test(c) ? 7.8 : 6.4), 1);
const backY = (base: number) => base - ASC - PAD_W, backH = ASC + DESC + 2 * PAD_W;
/** Room above the top tick for its word, under the titles. */
const WORD_ROOM = TICK_UP + ASC + DESC + 2 * PAD_W - 5; // titles end (backing included) where the top tick word backing begins

/** Cut to `n` characters, with an ellipsis. */
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1))}…`);

export default function AllSettingsPlot({ app, loop, runs, exps, goal, branchFill, corner = null, lastScore, words: L = NORMAL_WORDS }: { app: string; loop: string; runs: LandscapeRun[]; exps: MeExperiment[]; goal: LandscapeGoal; branchFill: string | null;
	/** The workflow's own latest run's number (GoalLandscape's `lastScore`), named when nothing here has the metric. */
	lastScore?: string | null;
	/** The app's own words (`ui.labels`). */
	words?: AppWords;
	/** Floats at the plot's top-left (the 3D | All settings toggle); the axis titles start below it. */
	corner?: ReactNode }) {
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
	if (n < 2 || !P.lines.length) return <p className="text-caption text-ink-600" data-landscape-empty>{landscapeEmptyWords(mLabel, lastScore, L)}</p>;

	// Wide enough for its axes; one unit is one pixel once it outgrows the panel, so the 11 px text stays 11 px.
	const W = Math.max(W0, PAD.l + PAD.r + (n - 1) * AXIS_ROOM);
	const scrolls = W > W0;
	const step = (W - PAD.l - PAD.r) / (n - 1);
	const ax = (i: number) => PAD.l + i * step;
	// Titles: each axis's setting name, in as many rows (up to three) as they need not to overlap.
	const titles = P.axes.map((a) => (a.kind === "metric" ? `↑ ${mLabel}${unit ? ` (${unit})` : ""}` : dimName(a.key)));
	const placed = placeTitles(P.axes.map((_, i) => ax(i)), titles.map((t) => t.length * CHAR), W, 3, 12);
	const top = 14 + (corner ? TOGGLE_ROOM : 0) + placed.rows * ROW + WORD_ROOM;
	const yAt = (t: number) => top + (1 - t) * (H - top - PAD.b);
	/** The ticks whose words are drawn on each axis (far enough apart to read). */
	const drawn = P.axes.map((a) => spacedTicks(a.ticks.map((t) => yAt(t.t))));
	const tickWord = (a: (typeof P.axes)[number], v: string | number) => (a.kind === "metric" ? tickNum(Number(v)) : cut(tickWords(v), tickRoom));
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

	return (
		<div className="space-y-1.5" data-landscape-all>
			{/* One fixed line above the plot says the hovered run (2026-12-14, operator: "mouse hover one line, not
			    obvious"): a floating card covered the very line and its axis values. Two lines tall at all times, so
			    nothing moves as the pointer comes and goes. */}
			<div className="mx-auto min-h-[2.25rem] max-w-[26rem] text-micro text-ink-700" role="status" data-landscape-brush-words>
				{hov ? (
					<div data-landscape-par-tip>
						<p className="truncate"><span className="font-medium text-ink-900">{expOf.get(hov.exp) ? versionLabel(expOf.get(hov.exp)!, hov.version) : humanId(hov.version)}</span>
							<span className="text-ink-600"> · {expOf.get(hov.exp) ? experimentLabel(expOf.get(hov.exp)!) : humanId(hov.exp)}</span></p>
						<p className="truncate">{mLabel} <span className="font-mono tabular-nums text-ink-900">{fmt(hov.value)}</span>
							<span className="text-ink-600">{P.mixed ? ` · ${measuredByWords(hov.by)}` : ""} · {(() => { const s = dirIdToSec(hov.id); return s ? fmtAgo(s) : hov.id; })()} · click to open the {L.one("run")}</span></p>
					</div>
				) : brushed
					? <p>{keptRuns} of {allRuns} {L.many("run")} in the ranges you picked. <button type="button" onClick={() => setBrush({})} className="underline hover:text-ink-900" data-landscape-brush-clear>Clear</button></p>
					: <p>Point at a line to see its {L.one("run")}, click to open it; drag along an axis to keep a range.</p>}
			</div>
			<div className="relative mx-auto max-w-[26rem]">
				{corner && <div className="absolute left-0 top-0 z-10">{corner}</div>}
				<div className={cn(scrolls && "scrollbar-x-visible overflow-x-auto")} data-landscape-par-scroll={scrolls ? "" : undefined}>
				<svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={scrolls ? { minWidth: W } : undefined} className={cn("block w-full select-none", scrolls ? "touch-pan-x" : "touch-none")} role="img"
					aria-label={`${allRuns} ${L.many("run")} across ${n - 1} setting${n === 2 ? "" : "s"} and ${mLabel}${brushed ? `; ${keptRuns} in the ranges picked` : ""}`}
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
									strokeWidth={on ? 1.4 : 1} strokeOpacity={hover && !lit ? 0.12 : on ? 0.9 : 0.4}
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
								onClick={() => navigate(runPath(app, l.loop || loop, l.id))} data-landscape-line-hit />
						))}
					</g>
					{P.axes.map((a, i) => {
						const x = ax(i), b = brushes[i];
						const ttl = placed.at[i];
						const ty = top - WORD_ROOM - 5 - (placed.rows - 1 - ttl.row) * ROW;
						return (
							<g key={a.key} data-landscape-par-axis={a.key}>
								<line x1={x} y1={yAt(0)} x2={x} y2={yAt(1)} className={a.kind === "metric" ? "stroke-ink-700" : "stroke-ink-400"} strokeWidth={a.kind === "metric" ? 1.5 : 1} />
								{a.ticks.map((t, k) => <line key={k} x1={x - 2} y1={yAt(t.t)} x2={x + 2} y2={yAt(t.t)} className="stroke-ink-500" strokeWidth={1} />)}
								{a.kind === "metric" && goalT != null && (
									<g data-landscape-par-goal>
										<line x1={x - 6} y1={yAt(goalT)} x2={x + 6} y2={yAt(goalT)} className="stroke-gold-600" strokeWidth={2} />
										<text x={x - 8} y={yAt(goalT) + 3} textAnchor="end" className="fill-gold-800 stroke-card text-micro font-medium" strokeWidth={3.5} style={{ paintOrder: "stroke" }}>Goal</text>
									</g>
								)}
								{placed.rows > 1 && <line x1={x} y1={ty + 2} x2={x} y2={yAt(1) - 3} className="stroke-ink-300" strokeWidth={0.75} />}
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
					{/* The hovered run (2026-12-14, operator: "mouse hover one line, not obvious"): dark ink on a card-coloured halo, UNDER the words. */}
					{hov && (
						<g className="pointer-events-none" data-landscape-line-lit-path>
							<path d={path(hov.ts)} fill="none" className="stroke-card" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
							<path d={path(hov.ts)} fill="none" className="stroke-ink-900" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
								strokeDasharray={P.mixed && hov.by === "sim" ? "4 2.5" : undefined} />
						</g>
					)}
					{/* Tick words and axis titles, last, each on a solid page-colour backing: the lines fan out from an axis
					    straight through the words beside it, and a stroke halo alone let them show through (R15 live check,
					    2026-12-16: "llm-4b", "512", "not set" crossed; a neighbour's connector ran through a title). */}
					<g className="pointer-events-none" data-landscape-par-text>
						{/* Painted in passes over the whole set (R15 live check: one axis's title backing clipped the bottom of the previous
						    title's text when each axis drew its backing and text together): every backing first, then every word. */}
						{(() => {
							const items = P.axes.map((a, i) => {
								const x = ax(i);
								const ttl = placed.at[i];
								const ty = top - WORD_ROOM - 5 - (placed.rows - 1 - ttl.row) * ROW;
								const title = cut(titles[i], Math.floor(ttl.width / CHAR));
								const words = a.ticks.flatMap((t, k) => (drawn[i].has(k) ? [{ k, t, word: tickWord(a, t.v) }] : []));
								return { a, i, x, ttl, ty, title, words };
							});
							return (
								<>
									<g data-landscape-par-backs>
										{items.map(({ a, x, ttl, ty, title, words }) => (
											<g key={a.key}>
												{words.map(({ k, t, word }) => <rect key={k} x={x + 2} y={backY(yAt(t.t) - TICK_UP)} width={wordW(word) + 2 * PAD_W} height={backH} rx={3} className="fill-card" data-landscape-par-back />)}
												<rect x={ttl.left - PAD_W} y={backY(ty)} width={title.length * CHAR + 2 * PAD_W} height={backH} rx={3} className="fill-card" data-landscape-par-back />
											</g>
										))}
									</g>
									<g data-landscape-par-words>
										{items.map(({ a, x, ttl, ty, title, words }) => (
											<g key={a.key}>
												{words.map(({ k, t, word }) => (
													<text key={k} x={x + 2 + PAD_W} y={yAt(t.t) - TICK_UP} className="fill-ink-700 text-micro tabular-nums">
														<title>{a.kind === "metric" ? tickNum(Number(t.v)) : tickWords(t.v)}</title>
														{word}
													</text>
												))}
												<text x={ttl.left} y={ty} className={cn("text-micro font-medium", a.kind === "metric" ? "fill-ink-900" : "fill-ink-800")} data-landscape-par-title={a.key}>
													<title>{a.kind === "metric" ? `${mLabel}, ${goal.better === "lower" ? "lower" : "higher"} is better (at the top)` : `${dimName(a.key)} (${a.key})${a.log ? ", on a log scale" : ""}`}</title>
													{title}
												</text>
											</g>
										))}
									</g>
								</>
							);
						})()}
					</g>
					{/* The hovered run's emphasised words and dots, on top of everything: the line itself is drawn UNDER the text layer
					    (so its halo never covers a neighbour's word), these words redraw their own tick in place. */}
					{hov && (
						<g className="pointer-events-none" data-landscape-line-lit>
							{(() => {
								const es = P.axes.map((a, i) => {
									const x = ax(i), y = yAt(hov.ts[i]);
									const value = a.kind === "metric" ? hov.value : hov.settings[a.key] ?? BASE_TICK;
									// The value is usually a tick whose word is already drawn: say it again IN PLACE, darker, on the same
									// backing, so the words never double (R15 live check: bold copies sat offset over the real ones).
									const k = a.kind === "metric" ? -1 : a.ticks.findIndex((t) => String(t.v) === String(value));
									const inPlace = k >= 0 && drawn[i].has(k);
									const left = i === n - 1;
									const word = a.kind === "metric" ? fmt(hov.value) : cut(tickWords(value), tickRoom + 2);
									const w = wordW(word) + 2 * PAD_W;
									const tx = inPlace ? x + 2 + PAD_W : left ? x - 2 - PAD_W : x + 2 + PAD_W;
									const rx = inPlace ? x + 2 : left ? x - 2 - w : x + 2;
									const by = (inPlace ? yAt(a.ticks[k].t) : y) - TICK_UP;
									return { a, x, y, word, w, tx, rx, by, inPlace, left };
								});
								return (
									<>
										{es.map((e) => <rect key={e.a.key} x={e.rx} y={backY(e.by)} width={e.w} height={backH} rx={3} className="fill-card" data-landscape-par-back />)}
										{es.map((e) => <text key={e.a.key} x={e.tx} y={e.by} textAnchor={!e.inPlace && e.left ? "end" : "start"} className="fill-ink-900 text-micro font-semibold tabular-nums">{e.word}</text>)}
										{es.map((e) => <circle key={e.a.key} cx={e.x} cy={e.y} r={2.8} className="fill-ink-900 stroke-card" strokeWidth={1.2} />)}
									</>
								);
							})()}
						</g>
					)}
				</svg>
				</div>
			</div>
			<div className="mx-auto max-w-[26rem] space-y-0.5 text-micro text-ink-700" data-landscape-par-legend>
				<p className="flex items-center gap-1.5">
					<svg viewBox="0 0 30 8" className="h-2 w-[1.875rem] flex-shrink-0" aria-hidden>
						{ramp.map((c, k) => <line key={c} x1={k * 6} y1={4} x2={k * 6 + 6} y2={4} className={c} strokeWidth={2.5} />)}
					</svg>
					<span>Darker lines score better on {mLabel}.{P.mixed ? " Dashed: simulated; solid: measured on a GPU." : ""}</span>
				</p>
				{P.without > 0 && <p className="text-ink-600">{L.n(P.without, "run")} {P.without === 1 ? "doesn't" : "don't"} report {mLabel}, so {P.without === 1 ? "it isn't" : "they aren't"} drawn.</p>}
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
