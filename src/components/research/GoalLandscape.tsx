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
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { MeExperiment } from "@/api/me";
import { readRows } from "@/hooks/useExperimentRows";
import { landscapeGoal, layoutLandscape, runsFromRows, type LandscapeGoalIn, type LandscapePoint, type LandscapeRun } from "@/lib/goal-landscape";
import { experimentLabel, versionLabel, humanId } from "@/lib/research-map";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { dirIdToSec, fmtAgo } from "@/lib/activity";
import { runPath } from "@/lib/run-routes";
import { cn } from "@/lib/utils";

const FILL = ["fill-chart-1", "fill-chart-2", "fill-chart-3", "fill-chart-4", "fill-chart-5", "fill-chart-6", "fill-chart-7", "fill-chart-8"] as const;
const BG = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5", "bg-chart-6", "bg-chart-7", "bg-chart-8"] as const;

const W = 360, H = 250, TALL = 0.95, EDGE = 1.15;
const HOME_CAM = { yaw: 0.62, pitch: 0.5 };

type Cam = { yaw: number; pitch: number };
function proj(x: number, y: number, z: number, cam: Cam) {
	const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
	const x1 = x * cy - z * sy, z1 = x * sy + z * cy;
	const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
	const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
	const s = 4.2 / (4.2 + z2);
	return { x: W / 2 + 14 + x1 * s * 90, y: H * 0.66 - y2 * s * 90, s, depth: z2 };
}

export default function GoalLandscape({ app, loop, goal, exps }: { app: string; loop: string; goal: LandscapeGoalIn | null | undefined; exps: MeExperiment[] }) {
	const navigate = useNavigate();
	const [runs, setRuns] = useState<LandscapeRun[] | null>(null);
	const ids = exps.map((e) => e.id).join("\u0000");
	useEffect(() => {
		let live = true;
		setRuns(null);
		Promise.all(exps.map((e) => readRows(app, e.id).then((rows) => runsFromRows(e, rows)).catch(() => [] as LandscapeRun[])))
			.then((all) => { if (live) setRuns(all.flat()); });
		return () => { live = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps -- `ids` stands for `exps`
	}, [app, ids]);
	// A goal said only in words stands on the metric its sentence names among the runs' numbers.
	const keys = useMemo(() => [...new Set((runs ?? []).flatMap((r) => Object.keys(r.metrics)))], [runs]);
	const g = useMemo(() => landscapeGoal(goal, exps, keys), [goal, exps, keys]);
	const L = useMemo(() => (g && runs ? layoutLandscape(runs, g) : null), [g, runs]);
	const [cam, setCam] = useState<Cam>(HOME_CAM);
	const drag = useRef<{ x: number; y: number; cam: Cam } | null>(null);
	const [hover, setHover] = useState<string | null>(null);
	const expIdx = useMemo(() => new Map(exps.map((e, i) => [e.id, i % 8])), [exps]);
	const expOf = useMemo(() => new Map(exps.map((e) => [e.id, e])), [exps]);

	if (!g || !exps.length) return null;
	const { label: mLabel, unit } = humanMetric(g.metric);
	const fmt = (v: number) => fmtMetricValue(v, unit, g.metric);
	const lineWords = g.line != null ? `${mLabel} ${g.better === "lower" ? "≤" : "≥"} ${fmt(g.line)}` : null;
	if (runs === null) return <p className="text-caption text-ink-600" role="status">Reading its experiments&apos; runs…</p>;
	if (!L || !L.points.length) return <p className="text-caption text-ink-600">No runs with {mLabel} yet: run versions of an experiment to see them here.</p>;

	const at = (p: LandscapePoint) => proj(p.fx * EDGE * 0.85, p.h * TALL, p.fy * EDGE * 0.85, cam);
	const corners = (y: number) => [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]].map(([x, z]) => proj(x, y, z, cam));
	const poly = (pts: Array<{ x: number; y: number }>) => pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
	const floor = corners(0);
	const plane = L.lineH != null ? corners(L.lineH * TALL) : null;
	const grid = [-EDGE / 2, 0, EDGE / 2].flatMap((t) => [[proj(t, 0, -EDGE, cam), proj(t, 0, EDGE, cam)], [proj(-EDGE, 0, t, cam), proj(EDGE, 0, t, cam)]]);
	// The height axis stands at the floor's leftmost corner, clear of the points.
	const back = [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]].map(([x, z]) => ({ x, z, sx: proj(x, 0, z, cam).x })).sort((a, b) => a.sx - b.sx)[0];
	const axisLo = proj(back.x, 0, back.z, cam), axisHi = proj(back.x, TALL, back.z, cam);
	const pts = L.points.map((p) => ({ p, q: at(p), base: proj(p.fx * EDGE * 0.85, 0, p.fy * EDGE * 0.85, cam) })).sort((a, b) => b.q.depth - a.q.depth);
	const below = pts.filter((x) => L.lineH == null || x.p.h < L.lineH);
	const above = pts.filter((x) => L.lineH != null && x.p.h >= L.lineH);
	const best = L.points.find((p) => p.id === L.best) ?? null;
	const hov = hover ? pts.find((x) => x.p.id === hover) ?? null : null;
	const topValue = g.better === "lower" ? L.lo : L.hi, bottomValue = g.better === "lower" ? L.hi : L.lo;
	const counts = exps.map((e) => ({ e, n: L.points.filter((p) => p.exp === e.id).length, met: L.points.filter((p) => p.exp === e.id && p.meets).length })).filter((c) => c.n);
	const met = L.points.filter((p) => p.meets).length;
	const meetWords = L.meetsBy === "line" ? `meet the goal (${lineWords})` : L.meetsBy === "constraints" ? "meet their constraints" : "";
	const dimWords = L.dims.map((d) => humanId(d.replace(/^.*\./, ""))).slice(0, 4).join(", ");

	const dot = ({ p, q, base }: (typeof pts)[number]) => {
		const r = Math.max(2.6, 4.2 * q.s);
		return (
			<g key={p.id} className="cursor-pointer" onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover((h) => (h === p.id ? null : h))}
				onClick={() => navigate(runPath(app, loop, p.id))} data-landscape-point={p.meets ? "meets" : "misses"}>
				<line x1={base.x} y1={base.y} x2={q.x} y2={q.y} className="stroke-ink-300" strokeWidth={0.75} />
				<ellipse cx={base.x} cy={base.y} rx={r * 0.8} ry={r * 0.35} className="fill-ink-200" />
				{p.meets && <circle cx={q.x} cy={q.y} r={r + 2.2} className="fill-none stroke-gold-600" strokeWidth={1.5} />}
				<circle cx={q.x} cy={q.y} r={r} className={cn(FILL[expIdx.get(p.exp) ?? 0], "stroke-card")} strokeWidth={1.5} />
				<circle cx={q.x} cy={q.y} r={Math.max(9, r + 4)} className="fill-transparent" />
			</g>
		);
	};

	return (
		<div className="space-y-1.5" data-goal-landscape>
			<div className="relative mx-auto max-w-[26rem]">
				<svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none select-none" role="img"
					aria-label={`${L.points.length} runs of ${counts.length} experiment${counts.length === 1 ? "" : "s"}, by setup and ${mLabel}${meetWords ? `; ${met} ${meetWords}` : ""}`}
					onPointerDown={(ev) => { (ev.currentTarget as Element).setPointerCapture(ev.pointerId); drag.current = { x: ev.clientX, y: ev.clientY, cam }; }}
					onPointerMove={(ev) => {
						const d = drag.current; if (!d) return;
						setCam({ yaw: d.cam.yaw + (ev.clientX - d.x) * 0.01, pitch: Math.max(0.05, Math.min(1.35, d.cam.pitch + (ev.clientY - d.y) * 0.008)) });
					}}
					onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
					onDoubleClick={() => setCam(HOME_CAM)}>
					<polygon points={poly(floor)} className="fill-ink-50 stroke-ink-200" strokeWidth={1} />
					{grid.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-ink-100" strokeWidth={0.75} />)}
					<line x1={axisLo.x} y1={axisLo.y} x2={axisHi.x} y2={axisHi.y} className="stroke-ink-300" strokeWidth={1} />
					<text x={axisHi.x - 2} y={axisHi.y - 6} className="fill-ink-700 text-nano">↑ {fmt(topValue)} · better</text>
					<text x={axisLo.x - 2} y={axisLo.y + 12} className="fill-ink-600 text-nano">{fmt(bottomValue)}</text>
					{below.map(dot)}
					{plane && (
						<g data-goal-plane>
							<polygon points={poly(plane)} className="fill-gold-200 stroke-gold-500" fillOpacity={0.38} strokeWidth={1} strokeDasharray="4 3" />
							<text x={Math.min(...plane.map((q) => q.x)) + 4} y={plane.reduce((a, q) => (q.x < a.x ? q : a)).y - 4} className="fill-gold-800 text-nano font-medium">Goal: {lineWords}</text>
						</g>
					)}
					{above.map(dot)}
					{best && (() => { const q = at(best); return <text x={q.x + 7} y={q.y - 7} className="pointer-events-none fill-ink-900 stroke-card text-nano font-medium" strokeWidth={3} strokeLinejoin="round" style={{ paintOrder: "stroke" }}>★ Best {fmt(best.value)}{L.meetsBy && best.meets ? (L.meetsBy === "constraints" ? " meeting them" : "") : ""}</text>; })()}
				</svg>
				{hov && (
					<div className="pointer-events-none absolute z-10 max-w-[15rem] rounded-md border border-ink-200 bg-card px-2 py-1.5 text-micro text-ink-800 shadow-e2"
						style={{ left: `${Math.min(70, (hov.q.x / W) * 100)}%`, top: `${Math.max(0, (hov.q.y / H) * 100 - 6)}%`, transform: "translate(8px, -100%)" }}>
						<p className="font-medium text-ink-900">{versionLabel(expOf.get(hov.p.exp)!, hov.p.version)}</p>
						<p className="text-ink-600">{experimentLabel(expOf.get(hov.p.exp)!)}</p>
						<p className="font-mono tabular-nums">{mLabel} {fmt(hov.p.value)}{hov.p.meets === true ? (L.meetsBy === "constraints" ? " · meets its constraints" : " · meets the goal") : hov.p.meets === false ? (L.meetsBy === "constraints" ? " · misses its constraints" : " · misses the goal") : ""}</p>
						<p className="text-ink-600">{(() => { const s = dirIdToSec(hov.p.id); return s ? fmtAgo(s) : hov.p.id; })()} · click to open the run</p>
					</div>
				)}
			</div>
			<ul className="flex flex-wrap gap-x-3 gap-y-1 text-micro text-ink-700" aria-label="Experiments">
				{counts.map(({ e, n, met: m }) => (
					<li key={e.id} className="inline-flex items-center gap-1.5">
						<span className={cn("h-2 w-2 rounded-full", BG[expIdx.get(e.id) ?? 0])} aria-hidden />
						<span className="text-ink-800">{experimentLabel(e)}</span>
						<span className="text-ink-600">{n} run{n === 1 ? "" : "s"}{L.meetsBy ? ` · ${m} meet` : ""}</span>
					</li>
				))}
			</ul>
			<p className="text-micro text-ink-600">
				Up is better {mLabel}{L.meetsBy === "line" ? <>; above the gold plane meets the goal ({met} of {L.points.length})</> : L.meetsBy === "constraints" ? <>; a gold ring meets its constraints, the SLA ({met} of {L.points.length})</> : ""}. Runs with alike setups sit together{dimWords ? ` (${dimWords})` : ""}. Drag to turn.
			</p>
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
