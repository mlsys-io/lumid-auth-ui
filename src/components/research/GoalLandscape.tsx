/**
 * The workflow panel's goal landscape: every run of its experiments as a point in 3D
 * (2026-12-13, operator: "the workflow panel needs to show a plotting of different
 * experiments, with different dimensions … like t-SNE … but should still have the
 * workflow goal in mind"; picked "Goal landscape", one point per run).
 *
 * Floor = the run's setup (PCA over every setting its experiments vary; similar
 * setups sit together). Height = the goal's metric, up is better. The gold plane =
 * the goal's line: points above it meet the goal. Colour = experiment (chart-1…8,
 * in order). Drag turns it; double-click puts it back; a point opens its run.
 * Layout and words: `lib/goal-landscape.ts` (tested).
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { MeExperiment } from "@/api/me";
import { keptRows, readRows } from "@/hooks/useExperimentRows";
import { branchShades, landscapeGoal, layoutLandscape, runsFromRows, type LandscapeGoalIn, type LandscapePoint, type LandscapeRun } from "@/lib/goal-landscape";
import { experimentLabel, versionLabel, humanId } from "@/lib/research-map";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { dirIdToSec, fmtAgo } from "@/lib/activity";
import { runPath } from "@/lib/run-routes";
import { cn } from "@/lib/utils";
import { useWorkflowColors } from "@/hooks/useWorkflowColors";

const FILL = ["fill-chart-1", "fill-chart-2", "fill-chart-3", "fill-chart-4", "fill-chart-5", "fill-chart-6", "fill-chart-7", "fill-chart-8"] as const;
const STROKE = ["stroke-chart-1", "stroke-chart-2", "stroke-chart-3", "stroke-chart-4", "stroke-chart-5", "stroke-chart-6", "stroke-chart-7", "stroke-chart-8"] as const;

const W = 360, H = 240, TALL = 1.25, EDGE = 1.15;
/** Room kept free round the box: tick labels on the left, the axis title above. */
const PAD = { l: 34, r: 8, t: 20, b: 6 };
const HOME_CAM = { yaw: 0.62, pitch: 0.4 };

type Cam = { yaw: number; pitch: number };
type Fit = { k: number; ox: number; oy: number };
/** Zoom and the view's shift, in viewBox units. */
type View = { z: number; px: number; py: number };
const HOME_VIEW: View = { z: 1, px: 0, py: 0 };
const Z_MAX = 5;
/** Zoom to `z` about the point `m`, so what is under the pointer stays under it. */
function zoomAt(v: View, z: number, m: { x: number; y: number }): View {
	const nz = Math.max(1, Math.min(Z_MAX, z));
	return panned({ z: nz, px: m.x - (m.x - v.px) * (nz / v.z), py: m.y - (m.y - v.py) * (nz / v.z) }, 0, 0);
}
/** Move the view by (dx, dy), never so far that the box leaves the frame. */
function panned(v: View, dx: number, dy: number): View {
	const lx = W * (0.35 + 0.5 * (v.z - 1)), ly = H * (0.35 + 0.5 * (v.z - 1));
	return { z: v.z, px: Math.max(-lx * v.z, Math.min(lx * v.z, v.px + dx)), py: Math.max(-ly * v.z, Math.min(ly * v.z, v.py + dy)) };
}
function projRaw(x: number, y: number, z: number, cam: Cam) {
	const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
	const x1 = x * cy - z * sy, z1 = x * sy + z * cy;
	const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
	// The camera sits above the floor looking down: a far floor point rises and shrinks on screen.
	const y2 = y * cp + z1 * sp, z2 = z1 * cp - y * sp;
	const s = 4.2 / (4.2 + z2);
	return { x: x1 * s, y: -y2 * s, s, depth: z2 };
}
/** Scale and place the box so it fits the frame at every turn of this tilt: turning never
 *  zooms it or pushes a wall or a label out of the frame. */
function fitFor(pitch: number): Fit {
	let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
	for (let i = 0; i < 24; i++) {
		const cam = { yaw: (i / 24) * Math.PI * 2, pitch };
		for (const [x, z] of [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]]) for (const y of [0, TALL]) {
			const q = projRaw(x, y, z, cam);
			x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
		}
	}
	const k = Math.min((W - PAD.l - PAD.r) / (x1 - x0), (H - PAD.t - PAD.b) / (y1 - y0));
	return { k, ox: PAD.l + (W - PAD.l - PAD.r - (x1 - x0) * k) / 2 - x0 * k, oy: PAD.t + (H - PAD.t - PAD.b - (y1 - y0) * k) / 2 - y0 * k };
}
function proj(x: number, y: number, z: number, cam: Cam, fit: Fit) {
	const q = projRaw(x, y, z, cam);
	return { x: fit.ox + q.x * fit.k, y: fit.oy + q.y * fit.k, s: q.s, depth: q.depth };
}
/** A tick's number: three figures at most, the unit said once in the axis title. */
function tickNum(v: number) {
	const a = Math.abs(v);
	const t = a >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
	return t.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** `branch` = the top workflow of the map branch this one hangs from: the dots wear that branch's hue, as on the map. */
export default function GoalLandscape({ app, loop, branch, goal, exps }: { app: string; loop: string; branch?: string; goal: LandscapeGoalIn | null | undefined; exps: MeExperiment[] }) {
	const navigate = useNavigate();
	const [runs, setRuns] = useState<LandscapeRun[] | null>(null);
	/** Experiments whose rows couldn't be read (after one retry): said, never silently left out. */
	const [missed, setMissed] = useState(0);
	const [attempt, setAttempt] = useState(0);
	const ids = exps.map((e) => e.id).join("\u0000");
	useEffect(() => {
		let live = true;
		// Rows read earlier this session draw at once; a fresh read replaces them.
		const kept = exps.map((e) => keptRows(app, e.id));
		setRuns(kept.every(Boolean) ? exps.flatMap((e, i) => runsFromRows(e, kept[i]!)) : null);
		const once = (id: string) => readRows(app, id);
		const read = (id: string) => once(id).catch(() => new Promise<void>((r) => setTimeout(r, 1500)).then(() => once(id)));
		Promise.all(exps.map((e, i) => read(e.id).then((rows) => ({ ok: true, runs: runsFromRows(e, rows) }))
			.catch(() => ({ ok: false, runs: kept[i] ? runsFromRows(e, kept[i]!) : [] as LandscapeRun[] }))))
			.then((all) => { if (!live) return; setRuns(all.flatMap((x) => x.runs)); setMissed(all.filter((x) => !x.ok).length); });
		return () => { live = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps -- `ids` stands for `exps`
	}, [app, ids, attempt]);
	// A goal said only in words stands on the metric its sentence names among the runs' numbers.
	const keys = useMemo(() => [...new Set((runs ?? []).flatMap((r) => Object.keys(r.metrics)))], [runs]);
	const g = useMemo(() => landscapeGoal(goal, exps, keys), [goal, exps, keys]);
	const L = useMemo(() => (g && runs ? layoutLandscape(runs, g) : null), [g, runs]);
	const [cam, setCam] = useState<Cam>(HOME_CAM);
	const fit0 = useMemo(() => fitFor(cam.pitch), [cam.pitch]);
	const [view, setView] = useState<View>(HOME_VIEW);
	const fit: Fit = { k: fit0.k * view.z, ox: fit0.ox * view.z + view.px, oy: fit0.oy * view.z + view.py };
	const svgRef = useRef<SVGSVGElement | null>(null);
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const pinch = useRef<{ d: number; view: View; mid: { x: number; y: number } } | null>(null);
	const atHome = view.z === 1 && view.px === 0 && view.py === 0 && cam.yaw === HOME_CAM.yaw && cam.pitch === HOME_CAM.pitch;
	/** A client point in viewBox units. */
	const toBox = (cx: number, cy: number) => {
		const r = svgRef.current?.getBoundingClientRect();
		return r && r.width ? { x: ((cx - r.left) / r.width) * W, y: ((cy - r.top) / r.height) * H } : { x: W / 2, y: H / 2 };
	};
	// Wheel zooms about the pointer. A React onWheel is passive and can't keep the panel from scrolling.
	useEffect(() => {
		const el = svgRef.current;
		if (!el) return;
		const onWheel = (ev: WheelEvent) => {
			ev.preventDefault();
			const r = el.getBoundingClientRect();
			const m = { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
			const dy = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaMode === 2 ? ev.deltaY * r.height : ev.deltaY;
			setView((v) => zoomAt(v, v.z * Math.exp(-Math.max(-240, Math.min(240, dy)) * 0.0022), m));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	});

	const drag = useRef<{ x: number; y: number; cam: Cam; view: View; move: boolean; moved: boolean } | null>(null);
	/** A drag that moved must not also open the run it started on (as on the research map). */
	const suppressClick = useRef(false);
	const [hover, setHover] = useState<string | null>(null);
	const shadowId = `gl-shadow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
	const expIdx = useMemo(() => new Map(exps.map((e, i) => [e.id, i])), [exps]);
	// The branch's hue, a shade per experiment (as the map paints the subtree); chart colours until the hue is known.
	const colorOf = useWorkflowColors();
	const branchFill = colorOf(app, branch ?? loop)?.fill ?? null;
	const shades = useMemo(() => branchShades(branchFill, exps.length), [branchFill, exps.length]);
	const shadeOf = (exp: string) => { const i = expIdx.get(exp) ?? 0; return shades?.[i] ?? { fill: FILL[i % 8], line: STROKE[i % 8] }; };
	const expOf = useMemo(() => new Map(exps.map((e) => [e.id, e])), [exps]);

	if (!g || !exps.length) return null;
	const { label: mLabel, unit } = humanMetric(g.metric);
	const fmt = (v: number) => fmtMetricValue(v, unit, g.metric);
	const lineWords = g.line != null ? `${mLabel} ${g.better === "lower" ? "≤" : "≥"} ${fmt(g.line)}` : null;
	if (runs === null) return <p className="text-caption text-ink-600" role="status">Reading its experiments&apos; runs…</p>;
	const missedLine = missed > 0 && (
		<p className="text-micro text-ember-700" data-landscape-missed>
			Couldn&apos;t read {missed} of its {exps.length} experiments just now, so their runs aren&apos;t shown.{" "}
			<button type="button" onClick={() => setAttempt((a) => a + 1)} className="underline hover:text-ink-900">Try again</button>
		</p>
	);
	if (!L || !L.points.length) return missed > 0 ? <>{missedLine}</> : <p className="text-caption text-ink-600">No runs with {mLabel} yet: run versions of an experiment to see them here.</p>;

	const at = (p: LandscapePoint) => proj(p.fx * EDGE * 0.85, p.h * TALL, p.fy * EDGE * 0.85, cam, fit);
	const XZ = [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]] as const;
	const corners = (y: number) => XZ.map(([x, z]) => proj(x, y, z, cam, fit));
	const poly = (pts: Array<{ x: number; y: number }>) => pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
	const floor = corners(0);
	const plane = L.lineH != null ? corners(L.lineH * TALL) : null;
	const grid = [-2, -1, 0, 1, 2].map((k) => (k * EDGE) / 3).flatMap((t) => [[proj(t, 0, -EDGE, cam, fit), proj(t, 0, EDGE, cam, fit)], [proj(-EDGE, 0, t, cam, fit), proj(EDGE, 0, t, cam, fit)]]);
	// Two walls stand on the floor's far edges (the ones meeting at its farthest corner),
	// with a level line at each tick, so a point's height reads against them.
	const farI = floor.reduce((bi, q, i) => (q.depth > floor[bi].depth ? i : bi), 0);
	const wallIs = [[(farI + 3) % 4, farI], [farI, (farI + 1) % 4]];
	const TICKS = [0, 1 / 3, 2 / 3, 1];
	const walls = wallIs.map(([a, b]) => ({
		key: `${a}${b}`,
		quad: [proj(XZ[a][0], 0, XZ[a][1], cam, fit), proj(XZ[b][0], 0, XZ[b][1], cam, fit), proj(XZ[b][0], TALL, XZ[b][1], cam, fit), proj(XZ[a][0], TALL, XZ[a][1], cam, fit)],
		levels: TICKS.slice(1).map((t) => [proj(XZ[a][0], t * TALL, XZ[a][1], cam, fit), proj(XZ[b][0], t * TALL, XZ[b][1], cam, fit)] as const),
	}));
	// The height axis is the wall corner farthest left on screen, clear of the points.
	const axisI = [wallIs[0][0], farI, wallIs[1][1]].sort((a, b) => floor[a].x - floor[b].x)[0];
	const axisAt = (t: number) => proj(XZ[axisI][0], t * TALL, XZ[axisI][1], cam, fit);
	const axisLo = axisAt(0), axisHi = axisAt(1);
	const pts = L.points.map((p) => ({ p, q: at(p), base: proj(p.fx * EDGE * 0.85, 0, p.fy * EDGE * 0.85, cam, fit) })).sort((a, b) => b.q.depth - a.q.depth);
	// Farther points are fainter, so the eye sorts them by depth.
	const dLo = Math.min(...pts.map((x) => x.q.depth)), dHi = Math.max(...pts.map((x) => x.q.depth));
	const nearness = (d: number) => (dHi - dLo < 1e-9 ? 1 : (dHi - d) / (dHi - dLo));
	const below = pts.filter((x) => L.lineH == null || x.p.h < L.lineH);
	const above = pts.filter((x) => L.lineH != null && x.p.h >= L.lineH);
	const best = L.points.find((p) => p.id === L.best) ?? null;
	const hov = hover ? pts.find((x) => x.p.id === hover) ?? null : null;
	const topValue = g.better === "lower" ? L.lo : L.hi, bottomValue = g.better === "lower" ? L.hi : L.lo;
	const tickValue = (t: number) => bottomValue + t * (topValue - bottomValue);
	const counts = exps.map((e) => ({ e, n: L.points.filter((p) => p.exp === e.id).length, met: L.points.filter((p) => p.exp === e.id && p.meets).length })).filter((c) => c.n);
	const met = L.points.filter((p) => p.meets).length;
	const meetWords = L.meetsBy === "line" ? `meet the goal (${lineWords})` : L.meetsBy === "constraints" ? "meet their constraints" : "";
	const dimWords = L.dims.map((d) => humanId(d.replace(/^.*\./, ""))).slice(0, 4).join(", ");

	const dot = ({ p, q, base }: (typeof pts)[number]) => {
		const r = Math.max(2.4, 3.7 * q.s) * Math.sqrt(view.z);
		return (
			<g key={p.id} className="cursor-pointer transition-opacity" opacity={hover && hover !== p.id ? 0.25 : 0.55 + 0.45 * nearness(q.depth)} onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover((h) => (h === p.id ? null : h))}
				onClick={() => { if (!suppressClick.current) navigate(runPath(app, loop, p.id)); }} data-landscape-point={p.meets ? "meets" : "misses"} data-exp={p.exp}>
				<line x1={base.x} y1={base.y} x2={q.x} y2={q.y} className="stroke-ink-400" strokeWidth={0.75} strokeDasharray="2 1.5" />
				<circle cx={base.x} cy={base.y} r={1.1} className="fill-ink-400" />
				{/* Filled meets, hollow misses — as the map's run dots say done and failed. */}
				{p.meets === false
					? <circle cx={q.x} cy={q.y} r={r - 0.4} className={cn("fill-card", shadeOf(p.exp).line)} strokeWidth={1.6} />
					: <circle cx={q.x} cy={q.y} r={r} className={cn(shadeOf(p.exp).fill, "stroke-card")} strokeWidth={1} />}
				<circle cx={q.x} cy={q.y} r={Math.max(9, r + 4)} className="fill-transparent" />
			</g>
		);
	};

	return (
		<div className="space-y-1.5" data-goal-landscape>
			<div className="relative mx-auto max-w-[26rem]">
				<svg viewBox={`0 0 ${W} ${H}`} className={cn("block w-full touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40", "cursor-grab active:cursor-grabbing")} role="img"
					aria-label={`${L.points.length} runs of ${counts.length} experiment${counts.length === 1 ? "" : "s"}, by setup and ${mLabel}${meetWords ? `; ${met} ${meetWords}` : ""}`}
					ref={svgRef}
					onPointerDown={(ev) => {
						pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
						if (pointers.current.size === 2) {
							const [a, b] = [...pointers.current.values()];
							pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, view, mid: toBox((a.x + b.x) / 2, (a.y + b.y) / 2) };
							drag.current = null;
							return;
						}
						// Like the research map: a drag moves it; right- or shift-drag turns and tilts it.
						drag.current = { x: ev.clientX, y: ev.clientY, cam, view, move: !(ev.shiftKey || ev.button === 2), moved: false };
					}}
					onPointerMove={(ev) => {
						if (!pointers.current.has(ev.pointerId)) return;
						pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
						const pz = pinch.current;
						if (pz && pointers.current.size >= 2) {
							const [a, b] = [...pointers.current.values()];
							const mid = toBox((a.x + b.x) / 2, (a.y + b.y) / 2);
							const z = zoomAt(pz.view, pz.view.z * (Math.hypot(a.x - b.x, a.y - b.y) / pz.d), pz.mid);
							setView(panned(z, mid.x - pz.mid.x, mid.y - pz.mid.y));
							return;
						}
						const d = drag.current; if (!d) return;
						if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
						if (!d.moved) { d.moved = true; (ev.currentTarget as Element).setPointerCapture(ev.pointerId); }
						if (d.move) {
							const r = svgRef.current?.getBoundingClientRect();
							const k = r && r.width ? W / r.width : 1;
							setView(panned(d.view, (ev.clientX - d.x) * k, (ev.clientY - d.y) * k));
							return;
						}
						setCam({ yaw: d.cam.yaw + (ev.clientX - d.x) * 0.006, pitch: Math.max(0.05, Math.min(1.35, d.cam.pitch + (ev.clientY - d.y) * 0.004)) });
					}}
					onPointerUp={(ev) => {
						pointers.current.delete(ev.pointerId);
						const wasPinch = !!pinch.current;
						if (pointers.current.size < 2) pinch.current = null;
						if (wasPinch || drag.current?.moved) { suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0); }
						drag.current = null;
					}}
					onPointerCancel={(ev) => { pointers.current.delete(ev.pointerId); pinch.current = null; drag.current = null; }}
					onContextMenu={(ev) => ev.preventDefault()}
					tabIndex={0}
					onKeyDown={(ev) => {
						const k = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[ev.key];
						if (k) {
							ev.preventDefault();
							if (ev.shiftKey) setCam((c) => ({ yaw: c.yaw + k[0] * 0.2, pitch: Math.max(0.05, Math.min(1.35, c.pitch + k[1] * 0.12)) }));
							else setView((v) => panned(v, -k[0] * 24, -k[1] * 24));
						} else if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); setView((v) => zoomAt(v, v.z * 1.2, { x: W / 2, y: H / 2 })); }
						else if (ev.key === "-") { ev.preventDefault(); setView((v) => zoomAt(v, v.z / 1.2, { x: W / 2, y: H / 2 })); }
						else if (ev.key === "0") { setCam(HOME_CAM); setView(HOME_VIEW); }
					}}
					onDoubleClick={() => { setCam(HOME_CAM); setView(HOME_VIEW); }}>
					<defs>
						<filter id={shadowId} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.6" /></filter>
					</defs>
					{walls.map((w) => (
						<g key={w.key} data-landscape-wall>
							<polygon points={poly(w.quad)} className="fill-ink-50 stroke-ink-200" strokeWidth={0.75} />
							{w.levels.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-ink-200" strokeWidth={0.75} strokeDasharray={i === w.levels.length - 1 ? undefined : "3 2"} />)}
						</g>
					))}
					<polygon points={poly(floor)} className="fill-ink-100 stroke-ink-300" strokeWidth={1} />
					{grid.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-ink-200" strokeWidth={0.75} />)}
					<line x1={axisLo.x} y1={axisLo.y} x2={axisHi.x} y2={axisHi.y} className="stroke-ink-400" strokeWidth={1} />
					{TICKS.map((t) => { const q = axisAt(t); return (
						<g key={t}>
							<line x1={q.x - 3} y1={q.y} x2={q.x} y2={q.y} className="stroke-ink-400" strokeWidth={1} />
							<text x={q.x - 5} y={q.y + 3} textAnchor="end" className="fill-ink-600 text-nano tabular-nums">{tickNum(tickValue(t))}</text>
						</g>
					); })}
					<text x={Math.max(4, axisHi.x - 30)} y={axisHi.y - 10} className="fill-ink-700 text-nano font-medium">↑ {mLabel}{unit ? ` (${unit})` : ""}</text>
					{/* Each run's shadow on the floor, under every point, softer and wider the higher it floats. */}
					<g filter={`url(#${shadowId})`} aria-hidden>
						{pts.map(({ p, q, base }) => { const r = Math.max(2.6, 4.2 * q.s) * (1 + 0.5 * p.h); return <ellipse key={p.id} cx={base.x} cy={base.y} rx={r} ry={r * 0.42} className="fill-ink-900" fillOpacity={0.16 - 0.06 * p.h} />; })}
					</g>
					{below.map(dot)}
					{plane && (
						<g data-goal-plane>
							<polygon points={poly(plane)} className="fill-gold-200 stroke-gold-500" fillOpacity={0.38} strokeWidth={1} strokeDasharray="4 3" />
							<text x={Math.min(...plane.map((q) => q.x)) + 4} y={plane.reduce((a, q) => (q.x < a.x ? q : a)).y - 4} className="fill-gold-800 text-nano font-medium">Goal: {lineWords}</text>
						</g>
					)}
					{above.map(dot)}
					{hov && (() => { const a = axisAt(hov.p.h); return (
						<g className="pointer-events-none" data-landscape-guide>
							<line x1={hov.q.x} y1={hov.q.y} x2={a.x} y2={a.y} className="stroke-ink-500" strokeWidth={0.75} strokeDasharray="3 2" />
							<line x1={hov.q.x} y1={hov.q.y} x2={hov.base.x} y2={hov.base.y} className="stroke-ink-700" strokeWidth={1} />
							<text x={a.x - 5} y={a.y + 3} textAnchor="end" className="fill-ink-900 stroke-card text-nano font-medium tabular-nums" strokeWidth={3} style={{ paintOrder: "stroke" }}>{tickNum(hov.p.value)}</text>
						</g>
					); })()}
					{best && !hov && (() => { const q = at(best); const left = q.x > W * 0.7; return <text x={left ? q.x - 7 : q.x + 7} y={q.y - 7} textAnchor={left ? "end" : "start"} className="pointer-events-none fill-ink-900 stroke-card text-nano font-medium" strokeWidth={3} strokeLinejoin="round" style={{ paintOrder: "stroke" }}>★ Best {fmt(best.value)}</text>; })()}
				</svg>
				<div className="absolute bottom-0 right-0 flex gap-1" data-landscape-zoom>
					{([
						["Zoom in", Plus, () => setView((v) => zoomAt(v, v.z * 1.4, { x: W / 2, y: H / 2 })), view.z >= Z_MAX],
						["Zoom out", Minus, () => setView((v) => zoomAt(v, v.z / 1.4, { x: W / 2, y: H / 2 })), view.z <= 1],
						["Back to the start", RotateCcw, () => { setCam(HOME_CAM); setView(HOME_VIEW); }, atHome],
					] as const).map(([label, Icon, act, off]) => (
						<button key={label} type="button" onClick={act} disabled={off} aria-label={label} title={label}
							className="grid h-5 w-5 place-items-center rounded border border-ink-200 bg-card/90 text-ink-700 hover:bg-ink-50 hover:text-ink-900 disabled:opacity-40">
							<Icon className="h-3 w-3" aria-hidden />
						</button>
					))}
				</div>
				{hov && (
					<div className="pointer-events-none absolute z-10 w-max max-w-[14rem] rounded-md border border-ink-200 bg-card px-2 py-1.5 text-micro text-ink-800 shadow-e2"
						style={{ left: `${Math.min(62, (hov.q.x / W) * 100)}%`, top: `${(hov.q.y / H) * 100}%`, transform: hov.q.y < H * 0.4 ? "translate(10px, 10px)" : "translate(10px, calc(-100% - 10px))" }}>
						<p className="font-medium text-ink-900">{versionLabel(expOf.get(hov.p.exp)!, hov.p.version)}</p>
						<p className="flex items-center gap-1 text-ink-600"><svg viewBox="0 0 8 8" className="h-2 w-2 flex-shrink-0" aria-hidden><circle cx="4" cy="4" r="4" className={shadeOf(hov.p.exp).fill} /></svg>{experimentLabel(expOf.get(hov.p.exp)!)}</p>
						<p>{mLabel} <span className="font-mono tabular-nums text-ink-900">{fmt(hov.p.value)}</span>{hov.p.meets === true ? (L.meetsBy === "constraints" ? " · meets its constraints" : " · meets the goal") : hov.p.meets === false ? (L.meetsBy === "constraints" ? " · misses its constraints" : " · misses the goal") : ""}</p>
						<p className="text-ink-600">{(() => { const s = dirIdToSec(hov.p.id); return s ? fmtAgo(s) : hov.p.id; })()} · click to open the run</p>
					</div>
				)}
			</div>
			<p className="text-micro text-ink-600">
				<span title={dimWords ? `Placed by ${dimWords}` : undefined}>A dot per run, in its branch&apos;s colour, a shade per experiment; alike setups sit together.</span>{L.meetsBy === "line" ? <> Above the gold plane meets the goal ({met} of {L.points.length}); hollow misses it.</> : L.meetsBy === "constraints" ? <> Filled meets its constraints ({met} of {L.points.length}); hollow misses them.</> : ""}{" "}
				<span className="text-ink-600">Drag to move · scroll or pinch to zoom · right-drag to turn · click a dot to open its run</span>
			</p>
			{missedLine}
			<details className="text-micro text-ink-700">
				<summary className="cursor-pointer text-ink-600 hover:text-ink-900">As a table</summary>
				<table className="mt-1 w-full text-left">
					<thead><tr className="text-ink-600"><th className="font-normal">Version</th><th className="font-normal">{mLabel}</th><th className="font-normal">Goal</th></tr></thead>
					<tbody>
						{[...L.points].sort((a, b) => b.h - a.h).map((p) => (
							<tr key={p.id}>
								<td className="truncate pr-2">{versionLabel(expOf.get(p.exp)!, p.version)}</td>
								<td className="font-mono tabular-nums">{fmt(p.value)}</td>
								<td>{p.meets === true ? "meets" : p.meets === false ? "misses" : "—"}</td>
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</div>
	);
}
