/**
 * The workflow panel's goal landscape: every run of its experiments as a point in 3D
 * (2026-12-13, operator: "the workflow panel needs to show a plotting of different
 * experiments, with different dimensions … like t-SNE … but should still have the
 * workflow goal in mind"; picked "Goal landscape", one point per run).
 *
 * The floor's two axes are the settings the user picks (one or two of those its
 * experiments vary; the most-run experiment's by default, kept per browser), ticked
 * at the values runs tried. Height = each experiment's own metric, up is better: one
 * mesh per metric, at most two, each on its own scale (operator, same day: "let user
 * pick one or two experiment dimensions and show a mesh (or two …)"). A workflow whose
 * experiments vary no setting keeps the earlier cloud (floor = setups by MDS). The
 * gold plane = the goal's line. Colour = the experiment's shade of its branch's hue; with two metrics, one colour per
 * surface (its runs and its height axis too).
 * Layout and words: `lib/goal-landscape.ts` (tested).
 */
import { useAppWords } from "@/hooks/useAppWords";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { PlotMouseHelp } from "@/components/research/MapHelp";
import type { MeExperiment } from "@/api/me";
import { keptRows, readRows } from "@/hooks/useExperimentRows";
import { landscapeEmptyWords, BASE_TICK, branchShades, meshShades, surfaceName, cellPlace, declutter, defaultPick, dimName, keptThird, landscapeDims, landscapeGoal, layoutLandscape, layoutMeshes, keepInside, placeTip, runKey, runsFromRows, TOGGLE_ROOM, toggleRoom, sliceWords, axisFor, tickNum, tickWords, heightTicks, withWorkflowSettings, type DimOption, type LandscapeGoalIn, type PlotLabel, type LandscapePoint, type LandscapeRun, type Mesh } from "@/lib/goal-landscape";
import AllSettingsPlot from "@/components/research/AllSettingsPlot";
import { Segmented } from "@/components/ui/segmented";
import { experimentLabel, versionLabel, humanId } from "@/lib/research-map";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";
import { dirIdToSec, fmtAgo } from "@/lib/activity";
import { runPath } from "@/lib/run-routes";
import { cn } from "@/lib/utils";
import { useWorkflowColors } from "@/hooks/useWorkflowColors";
import { measuredByShort, measuredByWords, type MeasuredBy } from "@/lib/measured-by";

const FILL = ["fill-chart-1", "fill-chart-2", "fill-chart-3", "fill-chart-4", "fill-chart-5", "fill-chart-6", "fill-chart-7", "fill-chart-8"] as const;
const STROKE = ["stroke-chart-1", "stroke-chart-2", "stroke-chart-3", "stroke-chart-4", "stroke-chart-5", "stroke-chart-6", "stroke-chart-7", "stroke-chart-8"] as const;

const W = 360, H = 240, TALL = 1.25, EDGE = 1.15;
/** Room kept free round the box: tick labels on the left (and the right for a second mesh), the axis title above,
 *  the floor's tick labels below. */
type Pad = { l: number; r: number; t: number; b: number };
const PAD: Pad = { l: 34, r: 8, t: 20 + TOGGLE_ROOM, b: 6 };
const PAD_MESH: Pad = { l: 34, r: 10, t: 20 + TOGGLE_ROOM, b: 16 };
const PAD_TWO: Pad = { l: 34, r: 34, t: 20 + TOGGLE_ROOM, b: 16 };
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
function fitFor(pitch: number, pad: Pad = PAD): Fit {
	let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
	for (let i = 0; i < 24; i++) {
		const cam = { yaw: (i / 24) * Math.PI * 2, pitch };
		for (const [x, z] of [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]]) for (const y of [0, TALL]) {
			const q = projRaw(x, y, z, cam);
			x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
		}
	}
	const k = Math.min((W - pad.l - pad.r) / (x1 - x0), (H - pad.t - pad.b) / (y1 - y0));
	return { k, ox: pad.l + (W - pad.l - pad.r - (x1 - x0) * k) / 2 - x0 * k, oy: pad.t + (H - pad.t - pad.b - (y1 - y0) * k) / 2 - y0 * k };
}
function proj(x: number, y: number, z: number, cam: Cam, fit: Fit) {
	const q = projRaw(x, y, z, cam);
	return { x: fit.ox + q.x * fit.k, y: fit.oy + q.y * fit.k, s: q.s, depth: q.depth };
}
/** Past this many values the third setting is a slider; up to it, one button per value. */
const STEPPED_MAX = 8;
type PlotKind = "3d" | "all";
const VIEW_KEY = "goal-landscape:view";
/** How many experiments' rows the plot reads at once. */
const READ_AT_ONCE = 6;

/** `branch` = the top workflow of the map branch this one hangs from: the dots wear that branch's hue, as on the map.
 *  `stages` = the workflow's steps the spec knows as the simulator or a GPU (`measured-by stageSources`): simulated and
 *  GPU numbers never share a surface (2026-12-14). */
/** What a point's hover says about the goal, by what judged it (never "meets its constraints" for a run over the goal's limits). */
function meetsHover(by: "line" | "limits" | "constraints" | null, meets: boolean): string {
	if (by === "limits") return meets ? "within the goal's limits" : "over the goal's limits";
	if (by === "constraints") return meets ? "passes the app's own check" : "fails the app's own check";
	return meets ? "meets the goal" : "misses the goal";
}

export default function GoalLandscape({ app, loop, branch, goal, exps, stages, settings, lastScore }: { app: string; loop: string; branch?: string; goal: LandscapeGoalIn | null | undefined; exps: MeExperiment[]; stages?: Record<string, MeasuredBy>;
	/** The workflow's own newest finished run's number, as its status line says it (`lastScoreWords`): an empty plot
	 *  names it, so the panel's head and this body read the same runs. */
	lastScore?: string | null;
	/** What the workflow itself sets (`workflowSettings`): a version that left a setting alone ran with it. */
	settings?: Record<string, string | number> }) {
	const appW = useAppWords(app);
	const navigate = useNavigate();
	const [readRuns, setRuns] = useState<LandscapeRun[] | null>(null);
	const settingsKey = JSON.stringify(settings ?? {});
	// A setting a version left alone stands at the workflow's own value where the workflow says it (2026-12-15,
	// operator: "it is unclear what \"default\" is"); only a value the workflow doesn't say is "not set".
	// eslint-disable-next-line react-hooks/exhaustive-deps -- `settingsKey` stands for `settings`
	const runs = useMemo(() => (readRuns && settings ? withWorkflowSettings(readRuns, settings) : readRuns), [readRuns, settingsKey]);
	/** Experiments whose rows couldn't be read (after one retry): said, never silently left out. */
	const [missed, setMissed] = useState(0);
	const [attempt, setAttempt] = useState(0);
	const ids = exps.map((e) => e.id).join("\u0000");
	const stagesKey = JSON.stringify(stages ?? {});
	useEffect(() => {
		let live = true;
		// Rows read earlier this session draw at once; a fresh read replaces them.
		const kept = exps.map((e) => keptRows(app, e.id));
		setRuns(kept.every(Boolean) ? exps.flatMap((e, i) => runsFromRows(e, kept[i]!, stages)) : null);
		const once = (id: string) => readRows(app, id);
		const read = (id: string) => once(id).catch(() => new Promise<void>((r) => setTimeout(r, 1500)).then(() => once(id)));
		// At most READ_AT_ONCE reads in flight (2026-12-17, "serving lab app load slow": a workflow with 48 experiments
		// sent 48 reads at once, each a 3 s identity request on a loaded node); results keep the experiments' order.
		const one = (e: MeExperiment, i: number) => read(e.id).then((rows) => ({ ok: true, runs: runsFromRows(e, rows, stages) }))
			.catch(() => ({ ok: false, runs: kept[i] ? runsFromRows(e, kept[i]!, stages) : [] as LandscapeRun[] }));
		const done: Array<{ ok: boolean; runs: LandscapeRun[] }> = new Array(exps.length);
		let next = 0;
		const worker = async () => { while (live && next < exps.length) { const i = next++; done[i] = await one(exps[i], i); } };
		Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, exps.length) }, worker)).then(() => done)
			.then((all) => { if (!live) return; setRuns(all.flatMap((x) => x.runs)); setMissed(all.filter((x) => !x.ok).length); });
		return () => { live = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps -- `ids` stands for `exps`, `stagesKey` for `stages`
	}, [app, ids, attempt, stagesKey]);
	// A goal said only in words stands on the metric its sentence names among the runs' numbers.
	const keys = useMemo(() => [...new Set((runs ?? []).flatMap((r) => Object.keys(r.metrics)))], [runs]);
	const g = useMemo(() => landscapeGoal(goal, exps, keys), [goal, exps, keys]);
	// The settings on the floor: picked by the user (kept per browser), else the most-run experiment's.
	const dims = useMemo(() => (runs ? landscapeDims(exps, runs) : []), [exps, runs]);
	const pickKey = `goal-landscape:pick:${app}:${loop}`;
	// Kept as [first, second, held]: the floor's two (an empty second = nothing else) and the setting held at one value.
	const [kept, setKept] = useState<string[] | null>(() => { try { const v = JSON.parse(localStorage.getItem(pickKey) || "null"); return Array.isArray(v) ? v.map(String) : null; } catch { return null; } });
	const pick = useMemo(() => (runs ? defaultPick(dims, runs, kept?.slice(0, 2).filter(Boolean)) : []), [dims, runs, kept]);
	// The settings off the floor that the drawn experiments also vary. Their runs would stack in one cell, so the plot
	// holds one of them at a value (2026-12-15, operator: "the third setting is confusing" — it was a "Third setting"
	// pick of any setting, "none" by default, so the floor mixed values unsaid). It is held at once, at the value most
	// runs have; "All" mixes its values, averaged per cell.
	const floorExps = useMemo(() => new Set(dims.filter((d) => pick.includes(d.key)).flatMap((d) => d.exps)), [dims, pick]);
	const offFloor = useMemo(() => dims.filter((d) => !pick.includes(d.key) && d.exps.some((e) => floorExps.has(e))), [dims, floorExps]);
	const held = useMemo(() => keptThird(offFloor, pick, kept?.[2]) ?? offFloor[0]?.key ?? null, [offFloor, pick, kept]);
	const setPick = (next: string[], z: string | null = held) => {
		const p = next.filter(Boolean);
		const keep = z && !p.includes(z) ? [p[0] ?? "", p[1] ?? "", z] : p;
		setKept(keep); try { localStorage.setItem(pickKey, JSON.stringify(keep)); } catch { /* a convenience only */ }
	};
	// The held setting's value: per view, back to the most-run value when the setting changes. `all` = every value.
	const [slice, setSlice] = useState<{ key: string; value: string | number | null; all?: boolean } | null>(null);
	const sliceHere = slice && slice.key === held ? slice : null;
	const third = held && !sliceHere?.all ? held : null;
	const sliceAt = sliceHere && !sliceHere.all ? sliceHere.value : null;
	const M = useMemo(() => (g && runs && pick.length ? layoutMeshes(runs, exps, g, pick, third ? { key: third, value: sliceAt } : null) : null), [g, runs, exps, pick, third, sliceAt]);
	const [plotKind, setPlotKindState] = useState<PlotKind>(() => { try { return localStorage.getItem(VIEW_KEY) === "all" ? "all" : "3d"; } catch { return "3d"; } });
	const setPlotKind = (k: PlotKind) => { setPlotKindState(k); try { localStorage.setItem(VIEW_KEY, k); } catch { /* a convenience only */ } };
	const meshMode = !!M && M.meshes.length > 0;
	// The flat layout (a PCA over every run's settings: ~1 s for Serving Lab's 6000 runs) is only drawn when there is no
	// mesh, so a mesh view never pays for it (2026-12-17, "serving lab app load slow").
	const L = useMemo(() => (!meshMode && g && runs ? layoutLandscape(runs, g) : null), [meshMode, g, runs]);
	// The toggle's corner in viewBox units, measured: a unit shrinks below a pixel on a phone.
	const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
	const [toggleEl, setToggleEl] = useState<HTMLDivElement | null>(null);
	const [room, setRoom] = useState({ w: 112, h: TOGGLE_ROOM });
	useEffect(() => {
		if (!svgEl || !toggleEl || typeof ResizeObserver === "undefined") return;
		const read = () => { const next = toggleRoom({ w: toggleEl.offsetWidth, h: toggleEl.offsetHeight }, svgEl.getBoundingClientRect().width, W); setRoom((r) => (r.w === next.w && r.h === next.h ? r : next)); };
		read();
		const ro = new ResizeObserver(read); ro.observe(svgEl); ro.observe(toggleEl);
		return () => ro.disconnect();
	}, [svgEl, toggleEl]);
	const basePad = !meshMode ? PAD : M!.meshes.length > 1 ? PAD_TWO : PAD_MESH;
	const pad = useMemo(() => (room.h === TOGGLE_ROOM ? basePad : { ...basePad, t: basePad.t - TOGGLE_ROOM + room.h }), [basePad, room.h]);
	const [cam, setCam] = useState<Cam>(HOME_CAM);
	// A drag or wheel sets the camera at most once a frame (2026-12-15, operator: "3d plot can optimize speed?"): a
	// pointer fires several moves a frame, and each re-drew every run.
	const frame = useRef<{ id: number | null; run: (() => void) | null }>({ id: null, run: null });
	const perFrame = useCallback((run: () => void) => {
		const f = frame.current;
		f.run = run;
		if (f.id != null) return;
		f.id = requestAnimationFrame(() => { f.id = null; const go = f.run; f.run = null; go?.(); });
	}, []);
	useEffect(() => () => { if (frame.current.id != null) cancelAnimationFrame(frame.current.id); }, []);
	/** True while a drag turns or moves the plot: dots drop their hover fades, which would restart every frame. */
	const [moving, setMoving] = useState(false);
	const fit0 = useMemo(() => fitFor(cam.pitch, pad), [cam.pitch, pad]);
	const [view, setView] = useState<View>(HOME_VIEW);
	const fit: Fit = { k: fit0.k * view.z, ox: fit0.ox * view.z + view.px, oy: fit0.oy * view.z + view.py };
	const svgRef = useRef<SVGSVGElement | null>(null);
	const svgRefCb = useCallback((el: SVGSVGElement | null) => { svgRef.current = el; setSvgEl(el); }, []);
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const pinch = useRef<{ d: number; view: View; mid: { x: number; y: number } } | null>(null);
	const atHome = view.z === 1 && view.px === 0 && view.py === 0 && cam.yaw === HOME_CAM.yaw && cam.pitch === HOME_CAM.pitch;
	/** A client point in viewBox units. */
	const toBox = (cx: number, cy: number) => {
		const r = svgRef.current?.getBoundingClientRect();
		return r && r.width ? { x: ((cx - r.left) / r.width) * W, y: ((cy - r.top) / r.height) * H } : { x: W / 2, y: H / 2 };
	};
	// Wheel zooms about the pointer, a frame's notches taken together. A React onWheel is passive and can't keep the
	// panel from scrolling.
	const wheel = useRef(1);
	useEffect(() => {
		const el = svgRef.current;
		if (!el) return;
		const onWheel = (ev: WheelEvent) => {
			// At the start view a plain wheel scrolls the panel (round 15: the plot took every notch, so the panel could not
			// be scrolled with the pointer over it); Ctrl or ⌘ (a pinch sends it too), or an already zoomed-in plot, zooms.
			if (!(ev.ctrlKey || ev.metaKey || view.z > 1.001)) return;
			ev.preventDefault();
			const r = el.getBoundingClientRect();
			const m = { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
			const dy = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaMode === 2 ? ev.deltaY * r.height : ev.deltaY;
			wheel.current *= Math.exp(-Math.max(-240, Math.min(240, dy)) * 0.0022);
			perFrame(() => { const k = wheel.current; wheel.current = 1; setView((v) => zoomAt(v, v.z * k, m)); });
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	});

	const drag = useRef<{ x: number; y: number; cam: Cam; view: View; move: boolean; moved: boolean } | null>(null);
	/** A drag that moved must not also open the run it started on (as on the research map). */
	const suppressClick = useRef(false);
	const [hover, setHover] = useState<string | null>(null);
	const [tableOpen, setTableOpen] = useState(false);
	const shadowId = `gl-shadow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
	const expIdx = useMemo(() => new Map(exps.map((e, i) => [e.id, i])), [exps]);
	// The branch's hue, a shade per experiment (as the map paints the subtree); chart colours until the hue is known.
	const colorOf = useWorkflowColors();
	const branchFill = colorOf(app, branch ?? loop)?.fill ?? null;
	const shades = useMemo(() => branchShades(branchFill, exps.length), [branchFill, exps.length]);
	const shadeOf = (exp: string) => { const i = expIdx.get(exp) ?? 0; return shades?.[i] ?? { fill: FILL[i % 8], line: STROKE[i % 8] }; };
	// Two surfaces (two metrics, or one metric simulated and measured on a GPU): two colours, one per surface, its runs
	// wearing it too — a GPU surface beside a simulated one always the second; else a shade per experiment.
	const twoSurfaces = useMemo(() => meshShades(branchFill, M?.meshes ?? []), [branchFill, M]);
	const mixed = !!M?.mixed;
	const runShade = (exp: string, li: number) => twoSurfaces?.[li] ?? shadeOf(exp);
	const expOf = useMemo(() => new Map(exps.map((e) => [e.id, e])), [exps]);
	// The plot rises into the space its placeholder held, once, when its runs arrive (2026-12-14, operator: "the 3d plot
	// pop up abruptly"). Not on a view switch or a slider move: only after the wait was shown.
	const waiting = runs === null;
	const [rise, setRise] = useState(false);
	useEffect(() => { if (waiting) setRise(true); }, [waiting]);
	const riseClass = rise ? "animate-lumen-rise [animation-duration:420ms]" : undefined;
	const risen = () => setRise(false);

	// The hover card is measured, then placed beside its point inside the plot box (flips at an edge; never over the
	// pickers). Declared before any early return; the hovered point comes through a ref set during render.
	const boxRef = useRef<HTMLDivElement | null>(null);
	const tipRef = useRef<HTMLDivElement | null>(null);
	const hovRef = useRef<{ q: { x: number; y: number } } | null>(null);
	const [tipAt, setTipAt] = useState<{ left: number; top: number } | null>(null);
	useLayoutEffect(() => {
		const box = boxRef.current, tip = tipRef.current, h = hovRef.current;
		if (!hover || !h || !box || !tip) { setTipAt(null); return; }
		const r = box.getBoundingClientRect();
		setTipAt(placeTip({ x: (h.q.x / W) * r.width, y: (h.q.y / H) * r.height }, { w: r.width, h: r.height }, { w: tip.offsetWidth, h: tip.offsetHeight }));
	}, [hover]);

	if (!exps.length) return null;
	// While its runs are read, hold the plot's place (the picker row and the 3:2 plot) so nothing below jumps.
	if (waiting) return (
		<div className="space-y-1.5" role="status" data-landscape-waiting>
			<div className="mx-auto h-7 lumen-skeleton" aria-hidden />
			<div className="relative mx-auto aspect-[3/2] lumen-skeleton">
				<p className="absolute inset-0 flex items-center justify-center text-caption text-ink-600">Reading its {appW.manys("experiment")} {appW.many("run")}…</p>
			</div>
		</div>
	);
	if (!g) return null;
	const { label: mLabel, unit } = humanMetric(g.metric);
	const fmt = (v: number) => fmtMetricValue(v, unit, g.metric);
	const lineWords = g.line != null ? `${mLabel} ${g.better === "lower" ? "≤" : "≥"} ${fmt(g.line)}` : null;
	const missedLine = missed > 0 && (
		<p className="text-micro text-ember-700" data-landscape-missed>
			Couldn&apos;t read {missed} of its {exps.length} {appW.many("experiment")} just now, so their {appW.many("run")} aren&apos;t shown.{" "}
			<button type="button" onClick={() => setAttempt((a) => a + 1)} className="underline hover:text-ink-900">Try again</button>
		</p>
	);
	// 3D, or every run across every setting at once (parallel coordinates) — offered once some setting varies.
	const viewToggle = dims.length > 0 && (
		<div className="flex items-center" data-landscape-view>
			<Segmented<PlotKind> size="sm" className="h-6 bg-card/90 text-micro shadow-e1" aria-label={`How to show the ${appW.many("run")}`} value={plotKind} onChange={setPlotKind}
				options={[{ value: "3d", label: "3D", title: "The settings you pick on the floor, the number as height" }, { value: "all", label: "All settings", title: `Every ${appW.one("run")} as a line across every setting` }]} />
		</div>
	);
	if (plotKind === "all" && dims.length > 0) return (
		<div className={cn("space-y-1.5", riseClass)} onAnimationEnd={(e) => { if (e.target === e.currentTarget) risen(); }} data-goal-landscape>
			<AllSettingsPlot app={app} loop={loop} runs={runs} exps={exps} goal={g} branchFill={branchFill} corner={viewToggle || null} lastScore={lastScore} words={appW} />
			{missedLine}
		</div>
	);
	if (!meshMode && (!L || !L.points.length)) return missed > 0 ? <>{viewToggle}{missedLine}</> : <>{viewToggle}<p className="text-caption text-ink-600" data-landscape-empty>{landscapeEmptyWords(mLabel, lastScore, appW)}</p></>;

	// What stands on the floor: the picked settings' meshes (one per metric), else the cloud of setups (`L`).
	type Layer = Pick<Mesh, "metric" | "better" | "by" | "lo" | "hi" | "line" | "lineH" | "best" | "meetsBy" | "points"> & { exps: string[] };
	const layers: Layer[] = meshMode ? M!.meshes
		: [{ metric: g.metric, better: g.better, by: null, lo: L!.lo, hi: L!.hi, line: g.line, lineH: L!.lineH, best: L!.best, meetsBy: L!.meetsBy, points: L!.points, exps: exps.map((e) => e.id) }];
	const words = layers.map((ly) => { const h = humanMetric(ly.metric); return { ...h, fmt: (v: number) => fmtMetricValue(v, h.unit, ly.metric) }; });
	const at = (p: LandscapePoint) => proj(p.fx * EDGE * 0.85, p.h * TALL, p.fy * EDGE * 0.85, cam, fit);
	const floorAt = (fx: number, fy: number) => proj(fx * EDGE * 0.85, 0, fy * EDGE * 0.85, cam, fit);
	const XZ = [[-EDGE, -EDGE], [EDGE, -EDGE], [EDGE, EDGE], [-EDGE, EDGE]] as const;
	const corners = (y: number) => XZ.map(([x, z]) => proj(x, y, z, cam, fit));
	const poly = (pts: Array<{ x: number; y: number }>) => pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
	const floor = corners(0);
	const planeI = layers.findIndex((ly) => ly.lineH != null);
	const planeLayer = planeI >= 0 ? layers[planeI] : null;
	const plane = planeLayer ? corners(planeLayer.lineH! * TALL) : null;
	const planeWords = planeLayer && planeLayer.line != null ? `${words[planeI].label} ${planeLayer.better === "lower" ? "≤" : "≥"} ${words[planeI].fmt(planeLayer.line)}` : lineWords;
	// Floor: the settings' ticks (mesh), else an even grid. Tick labels run along the edges nearer the viewer.
	const P = M?.x.ticks.length ?? 0, Q = M?.y?.ticks.length ?? 1;
	const xs = meshMode ? M!.x.ticks.map((_, i) => cellPlace(M!, i, 0)[0]) : [];
	const ys = meshMode && M!.y ? M!.y.ticks.map((_, j) => cellPlace(M!, 0, j)[1]) : [];
	const nearZ = proj(0, 0, EDGE, cam, fit).depth < proj(0, 0, -EDGE, cam, fit).depth ? 1 : -1;
	const nearX = proj(EDGE, 0, 0, cam, fit).depth < proj(-EDGE, 0, 0, cam, fit).depth ? 1 : -1;
	const grid = meshMode
		? [...xs.map((x) => [floorAt(x, -1 / 0.85), floorAt(x, 1 / 0.85)]), ...ys.map((y) => [floorAt(-1 / 0.85, y), floorAt(1 / 0.85, y)])]
		: [-2, -1, 0, 1, 2].map((k) => (k * EDGE) / 3).flatMap((t) => [[proj(t, 0, -EDGE, cam, fit), proj(t, 0, EDGE, cam, fit)], [proj(-EDGE, 0, t, cam, fit), proj(EDGE, 0, t, cam, fit)]]);
	const xTicks = meshMode ? M!.x.ticks.map((v, i) => ({ v, q: proj(xs[i] * EDGE * 0.85, 0, nearZ * EDGE * 1.14, cam, fit) })) : [];
	const yTicks = meshMode && M!.y ? M!.y.ticks.map((v, j) => ({ v, q: proj(nearX * EDGE * 1.14, 0, ys[j] * EDGE * 0.85, cam, fit) })) : [];
	const xName = meshMode ? proj(0, 0, nearZ * EDGE * 1.45, cam, fit) : null;
	const yName = meshMode && M!.y ? proj(nearX * EDGE * 1.45, 0, 0, cam, fit) : null;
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
	// Height axes on the wall corners: the first layer's farthest left on screen, a second's farthest right.
	const wallCorners = [wallIs[0][0], farI, wallIs[1][1]].sort((a, b) => floor[a].x - floor[b].x);
	const axisCorner = [wallCorners[0], wallCorners[wallCorners.length - 1]];
	const axisAt = (t: number, li = 0) => { const c = axisCorner[li] ?? axisCorner[0]; return proj(XZ[c][0], t * TALL, XZ[c][1], cam, fit); };
	const hTicks = (li = 0) => { const ly = layers[li]; return heightTicks(ly.lo, ly.hi, ly.better); };
	const pts = layers.flatMap((ly, li) => ly.points.map((p) => ({ p, li, q: at(p), base: floorAt(p.fx, p.fy) }))).sort((a, b) => b.q.depth - a.q.depth);
	// Farther points are fainter, so the eye sorts them by depth.
	const dLo = Math.min(...pts.map((x) => x.q.depth)), dHi = Math.max(...pts.map((x) => x.q.depth));
	const nearness = (d: number) => (dHi - dLo < 1e-9 ? 1 : (dHi - d) / (dHi - dLo));
	const isAbove = (x: (typeof pts)[number]) => planeLayer != null && x.li === planeI && x.p.h >= planeLayer.lineH!;
	const below = pts.filter((x) => !isAbove(x));
	const above = pts.filter(isAbove);
	const best = layers[0].points.find((p) => p.id === layers[0].best) ?? null;
	const hov = hover ? pts.find((x) => `${x.li}:${runKey(x.p)}` === hover) ?? null : null;
	hovRef.current = hov;
	const allPoints = layers.flatMap((ly) => ly.points);
	const counts = exps.map((e) => ({ e, n: allPoints.filter((p) => p.exp === e.id).length })).filter((c) => c.n);
	const met = layers[0].points.filter((p) => p.meets).length;
	const meetWords = layers[0].meetsBy === "line" ? `meet the goal (${planeWords})` : layers[0].meetsBy === "limits" ? "stay within the goal's limits" : layers[0].meetsBy === "constraints" ? "pass the app's own check" : "";
	const expName = (id: string) => (expOf.get(id) ? experimentLabel(expOf.get(id)!) : humanId(id));
	const dimOption = (d: DimOption) => `${dimName(d.key)} (${d.exps.map(expName).join(", ")})`;
	// The held setting: its name (a pick when the drawn experiments vary more than one more), then All and one button
	// per value up to STEPPED_MAX, else All and a slider; arrows step either.
	const Z = meshMode ? M!.z : null;
	const heldDim = held ? offFloor.find((d) => d.key === held) ?? null : null;
	// The runs on the floor, by their value of the held setting (a run of an experiment that doesn't vary it: "not set",
	// or the workflow's own value).
	const heldRuns = heldDim && runs ? runs.filter((r) => floorExps.has(r.exp)) : [];
	const HA = heldDim ? axisFor(heldDim.key, heldRuns) : null;
	const heldN = (t: string | number) => heldRuns.filter((r) => String(r.settings[heldDim!.key] ?? BASE_TICK) === String(t)).length;
	// What the plot draws at a value, where it says (`Z.runs`); else the runs there.
	const shownN = (t: string | number) => { const i = Z ? Z.ticks.findIndex((x) => String(x) === String(t)) : -1; return Z && i >= 0 ? Z.runs[i] : heldN(t); };
	const zi = HA && Z ? Math.max(0, HA.ticks.findIndex((t) => String(t) === String(Z.at))) : 0;
	const setZ = (i: number) => { if (HA && HA.ticks[i] !== undefined) setSlice({ key: HA.key, value: HA.ticks[i] }); };
	const setAll = () => { if (held) setSlice({ key: held, value: null, all: true }); };
	const sliceEmpty = !!Z && M!.meshes.every((m) => !m.points.length);
	const runsWord = (n: number) => appW.n(n, "run");
	const allTitle = `Every value of ${held ? dimName(held) : ""} together, averaged per cell · ${runsWord(heldRuns.length)}`;
	const thirdRow = meshMode && HA && HA.ticks.length > 1 && (
		<div className="mx-auto text-micro text-ink-700" data-landscape-third>
			<div className="flex min-w-0 flex-nowrap items-center gap-1.5" title={`${appW.Many("run")} also differ in ${dimName(HA.key)}: the plot shows them at one of its values, or at All of them averaged per cell`}>
				<span className="flex-shrink-0">At</span>
				{offFloor.length > 1 ? (
					<select value={HA.key} onChange={(ev) => setPick(pick, ev.target.value)} aria-label="The setting shown one value at a time"
						className="min-w-0 max-w-[8rem] flex-shrink truncate rounded border border-ink-200 bg-card px-1 py-0.5 text-micro text-ink-900" data-landscape-pick-z>
						{offFloor.map((d) => <option key={d.key} value={d.key} title={dimOption(d)}>{dimName(d.key)}</option>)}
					</select>
				) : <span className="min-w-0 max-w-[8rem] flex-shrink truncate text-ink-900" data-landscape-held-name>{dimName(HA.key)}</span>}
				<span className="sr-only" aria-live="polite" data-landscape-slice-words>{Z ? `${sliceWords(Z.key, Z.at)} · ${runsWord(shownN(Z.at))}` : allTitle}</span>
				{HA.ticks.length <= STEPPED_MAX ? (
					<div className="min-w-0 flex-1 overflow-x-auto" data-landscape-slice="stepped">
						<Segmented<string> size="sm" className="h-6 whitespace-nowrap" aria-label={`${dimName(HA.key)}: one value, or all`} value={Z ? String(Z.at) : "\u0000all"}
							onChange={(v) => (v === "\u0000all" ? setAll() : setZ(HA.ticks.findIndex((t) => String(t) === v)))}
							options={[{ value: "\u0000all", label: "All", title: allTitle },
								...HA.ticks.map((t) => ({ value: String(t), label: tickWords(t), title: `${sliceWords(HA.key, t)} · ${runsWord(shownN(t))}` }))]} />
					</div>
				) : (
					<div className="flex min-w-0 flex-1 items-center gap-2 text-ink-600" data-landscape-slice="slider">
						<button type="button" onClick={setAll} aria-pressed={!Z} title={allTitle}
							className={cn("rounded border px-1.5 py-0.5", Z ? "border-ink-200 bg-card text-ink-700 hover:bg-ink-50" : "border-ink-800 bg-ink-800 text-card")}>All</button>
						<input type="range" min={0} max={HA.ticks.length - 1} step={1} value={zi} onChange={(ev) => setZ(Number(ev.target.value))}
							aria-label={`${dimName(HA.key)}, one value at a time`} aria-valuetext={Z ? sliceWords(Z.key, Z.at) : "All"} className={cn("min-w-0 flex-1 accent-ink-800", !Z && "opacity-50")} />
						<span className="min-w-[2.5rem] tabular-nums text-ink-900">{Z ? tickWords(Z.at) : "all"}</span>
					</div>
				)}
			</div>
			{sliceEmpty && <p className="mt-0.5 text-ink-600">No {appW.many("run")} at this value.</p>}
		</div>
	);

	// Every text label, placed by priority so none overlaps another (`declutter`): the height titles, then the upper
	// height ticks, the settings' names, the floor's values, the best run, and last the height ticks at the floor (the
	// ones a floor value meets at a corner).
	const titleOf = (li: number) => `↑ ${words[li].label}${words[li].unit ? ` (${words[li].unit})` : ""}${mixed ? ` · ${measuredByShort(layers[li].by)}` : ""}`;
	const bestQ = best && !hover ? at(best) : null;
	const plotLabels: Array<PlotLabel & { cls: string; halo?: boolean; tag?: string }> = [
		...layers.slice(0, 2).flatMap((_, li) => {
			const right = li === 1, hi = axisAt(1, li);
			return [
				{ id: `title${li}`, x: layers.length > 1 ? (right ? W - 4 : 4) : Math.max(4, hi.x - 30), y: layers.length > 1 ? 12 + room.h : hi.y - 10, anchor: (right ? "end" : "start") as PlotLabel["anchor"], text: titleOf(li), prio: 0, cls: "fill-ink-700 font-medium" },
				...hTicks(li).map(({ t, text }) => { const q = axisAt(t, li); return { id: `h${li}:${t}`, x: right ? q.x + 5 : q.x - 5, y: q.y + 3, anchor: (right ? "start" : "end") as PlotLabel["anchor"], text, prio: t === 0 ? 5 : 1, cls: "fill-ink-600 tabular-nums" }; }),
			];
		}),
		...xTicks.map(({ v, q }, i) => ({ id: `x${i}`, x: q.x, y: q.y + 3, anchor: "middle" as const, text: tickWords(v), prio: 2, cls: "fill-ink-600 tabular-nums", tag: "x" })),
		...yTicks.map(({ v, q }, i) => ({ id: `y${i}`, x: q.x, y: q.y + 3, anchor: "middle" as const, text: tickWords(v), prio: 2, cls: "fill-ink-600 tabular-nums", tag: "y" })),
		...(xName ? [keepInside({ id: "xname", x: xName.x, y: xName.y + 3, anchor: "middle" as const, text: dimName(M!.x.key), prio: 1.5, cls: "fill-ink-800 font-medium", halo: true }, W)] : []),
		...(yName ? [keepInside({ id: "yname", x: yName.x, y: yName.y + 3, anchor: "middle" as const, text: dimName(M!.y!.key), prio: 1.5, cls: "fill-ink-800 font-medium", halo: true }, W)] : []),
		...(bestQ ? [{ id: "best", x: bestQ.x > W * 0.7 ? bestQ.x - 7 : bestQ.x + 7, y: bestQ.y - 7, anchor: (bestQ.x > W * 0.7 ? "end" : "start") as PlotLabel["anchor"], text: `★ Best ${words[0].fmt(best!.value)}`, prio: 4, cls: "pointer-events-none fill-ink-900 font-medium", halo: true }] : []),
	];
	// The toggle's corner, claimed first so no label lands under it (never drawn).
	const reserve: PlotLabel[] = Array.from({ length: Math.ceil((room.h - 2) / 8) }, (_, k) => ({ id: `reserve${k}`, x: 0, y: 6 + k * 8, anchor: "start" as const, text: "x".repeat(Math.ceil(room.w / 5.6)), prio: -1 }));
	const shown = declutter([...reserve, ...plotLabels]);

	// Each mesh: the cells' averages joined — a surface over a full grid, a line with a curtain down to the floor
	// along one setting (or where only a row or column was tried).
	const meshShapes = !meshMode ? [] : M!.meshes.map((m, li) => {
		const cell = new Map(m.cells.map((c) => [`${c.i},${c.j}`, c]));
		const V = (i: number, j: number) => { const c = cell.get(`${i},${j}`)!; const [fx, fy] = cellPlace(M!, i, j); return proj(fx * EDGE * 0.85, c.h * TALL, fy * EDGE * 0.85, cam, fit); };
		const F = (i: number, j: number) => { const [fx, fy] = cellPlace(M!, i, j); return floorAt(fx, fy); };
		const has = (i: number, j: number) => cell.has(`${i},${j}`);
		const fills: Array<{ pts: Array<{ x: number; y: number; depth: number }>; curtain: boolean }> = [];
		const wires: Array<[{ x: number; y: number }, { x: number; y: number }]> = [];
		if (Q <= 1) {
			const row = m.cells.map((c) => c.i).sort((a, b) => a - b);
			for (let k = 0; k + 1 < row.length; k++) {
				const a = row[k], b = row[k + 1];
				fills.push({ pts: [V(a, 0), V(b, 0), F(b, 0), F(a, 0)], curtain: true });
				wires.push([V(a, 0), V(b, 0)]);
			}
		} else {
			for (let i = 0; i < P; i++) for (let j = 0; j < Q; j++) {
				if (!has(i, j)) continue;
				if (i + 1 < P && has(i + 1, j)) wires.push([V(i, j), V(i + 1, j)]);
				if (j + 1 < Q && has(i, j + 1)) wires.push([V(i, j), V(i, j + 1)]);
				if (i + 1 < P && j + 1 < Q && has(i + 1, j) && has(i, j + 1) && has(i + 1, j + 1)) fills.push({ pts: [V(i, j), V(i + 1, j), V(i + 1, j + 1), V(i, j + 1)], curtain: false });
			}
		}
		fills.sort((a, b) => b.pts.reduce((s, q) => s + q.depth, 0) - a.pts.reduce((s, q) => s + q.depth, 0));
		return { li, shade: twoSurfaces?.[li] ?? shadeOf(m.exps[0]), fills, wires, lone: m.cells.length === 1 };
	});

	const dot = ({ p, li, q, base }: (typeof pts)[number]) => {
		const r = Math.max(2.4, 3.7 * q.s) * Math.sqrt(view.z) * (meshMode ? 0.8 : 1);
		const hk = `${li}:${runKey(p)}`;
		return (
			<g key={hk} className={cn("cursor-pointer", !moving && "transition-opacity")} opacity={hover && hover !== hk ? 0.25 : 0.55 + 0.45 * nearness(q.depth)}
				onPointerEnter={moving ? undefined : () => setHover(hk)} onPointerLeave={() => setHover((h) => (h === hk ? null : h))}
				onClick={() => { if (!suppressClick.current) navigate(runPath(app, p.loop || loop, p.id)); }} data-landscape-point={p.meets ? "meets" : "misses"} data-exp={p.exp} data-measured-by={p.by ?? undefined}>
				<line x1={base.x} y1={base.y} x2={q.x} y2={q.y} className="stroke-ink-400" strokeWidth={0.75} strokeDasharray="2 1.5" />
				<circle cx={base.x} cy={base.y} r={1.1} className="fill-ink-400" />
				{/* Filled meets, hollow misses — as the map's run dots say done and failed. */}
				{p.meets === false
					? <circle cx={q.x} cy={q.y} r={r - 0.4} className={cn("fill-card", runShade(p.exp, li).line)} strokeWidth={1.6} />
					: <circle cx={q.x} cy={q.y} r={r} className={cn(runShade(p.exp, li).fill, "stroke-card")} strokeWidth={1} />}
				<circle cx={q.x} cy={q.y} r={Math.max(9, r + 4)} className="fill-transparent" />
			</g>
		);
	};

	return (
		<div className={cn("space-y-1.5", riseClass)} onAnimationEnd={(e) => { if (e.target === e.currentTarget) risen(); }} data-goal-landscape>
			<div className="mx-auto flex items-center gap-2">
				{dims.length > 0 && (
					<div className="flex min-w-0 flex-nowrap items-center gap-x-1.5 whitespace-nowrap text-micro text-ink-700" data-landscape-pick>
						<span className="flex-shrink-0">Across</span>
						<select value={pick[0] ?? ""} onChange={(ev) => setPick([ev.target.value, ...(pick[1] && pick[1] !== ev.target.value ? [pick[1]] : [])], held === ev.target.value ? null : held)} aria-label="The first setting on the floor"
							title={dims.find((d) => d.key === pick[0]) ? dimOption(dims.find((d) => d.key === pick[0])!) : undefined}
							className="min-w-0 max-w-[7.25rem] truncate rounded border border-ink-200 bg-card px-1 py-0.5 text-micro text-ink-900" data-landscape-pick-x>
							{dims.map((d) => <option key={d.key} value={d.key} title={dimOption(d)}>{dimName(d.key)}</option>)}
						</select>
						{dims.length > 1 && (<>
							<span className="flex-shrink-0">and</span>
							<select value={pick[1] ?? ""} onChange={(ev) => setPick([pick[0], ev.target.value], held === ev.target.value ? null : held)} aria-label="The second setting on the floor"
								title={dims.find((d) => d.key === pick[1]) ? dimOption(dims.find((d) => d.key === pick[1])!) : undefined}
								className="min-w-0 max-w-[7.25rem] truncate rounded border border-ink-200 bg-card px-1 py-0.5 text-micro text-ink-900" data-landscape-pick-y>
								<option value="">nothing else</option>
								{dims.filter((d) => d.key !== pick[0]).map((d) => <option key={d.key} value={d.key} title={dimOption(d)}>{dimName(d.key)}</option>)}
							</select>
						</>)}
					</div>
				)}
						<div className="ml-auto flex flex-shrink-0 gap-1" data-landscape-zoom>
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
						<PlotMouseHelp words={appW} metric={words.map((w) => w.label).join(" / ")} meshes={meshMode} className="grid h-5 w-5 place-items-center rounded border border-ink-200 bg-card/90 text-ink-700 hover:bg-ink-50 hover:text-ink-900" />
					</div>
			</div>
			{thirdRow}
			<div ref={boxRef} className="relative mx-auto">
				{viewToggle && <div ref={setToggleEl} className="absolute left-0 top-0 z-10">{viewToggle}</div>}
				<svg viewBox={`0 0 ${W} ${H}`} className={cn("block w-full touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40", "cursor-default active:cursor-move")} role="img"
					aria-label={meshMode
						? `${allPoints.length} ${appW.many("run")} of ${appW.n(counts.length, "experiment")} across ${dimName(M!.x.key)}${M!.y ? ` and ${dimName(M!.y.key)}` : ""}; height ${words.map((w) => w.label).join(" and ")}${meetWords ? `; ${met} ${meetWords}` : ""}`
						: `${allPoints.length} ${appW.many("run")} of ${appW.n(counts.length, "experiment")}, by ${appW.one("version")} and ${mLabel}${meetWords ? `; ${met} ${meetWords}` : ""}`}
					ref={svgRefCb}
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
							perFrame(() => setView(panned(z, mid.x - pz.mid.x, mid.y - pz.mid.y)));
							return;
						}
						const d = drag.current; if (!d) return;
						if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
						if (!d.moved) { d.moved = true; (ev.currentTarget as Element).setPointerCapture(ev.pointerId); setMoving(true); setHover(null); }
						const cx = ev.clientX, cy = ev.clientY;
						if (d.move) {
							const r = svgRef.current?.getBoundingClientRect();
							const k = r && r.width ? W / r.width : 1;
							perFrame(() => setView(panned(d.view, (cx - d.x) * k, (cy - d.y) * k)));
							return;
						}
						perFrame(() => setCam({ yaw: d.cam.yaw + (cx - d.x) * 0.006, pitch: Math.max(0.05, Math.min(1.35, d.cam.pitch + (cy - d.y) * 0.004)) }));
					}}
					onPointerUp={(ev) => {
						pointers.current.delete(ev.pointerId);
						const wasPinch = !!pinch.current;
						if (pointers.current.size < 2) pinch.current = null;
						if (wasPinch || drag.current?.moved) { suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0); }
						drag.current = null;
						setMoving(false);
					}}
					onPointerCancel={(ev) => { pointers.current.delete(ev.pointerId); pinch.current = null; drag.current = null; setMoving(false); }}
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
						{/* A soft-edged shadow as a gradient: a blur filter over every run re-rasterised the whole layer each frame. */}
						<radialGradient id={shadowId} className="text-ink-900"><stop offset="0.35" stopColor="currentColor" /><stop offset="1" stopColor="currentColor" stopOpacity={0} /></radialGradient>
					</defs>
					{walls.map((w) => (
						<g key={w.key} data-landscape-wall>
							<polygon points={poly(w.quad)} className="fill-ink-50 stroke-ink-200" strokeWidth={0.75} />
							{w.levels.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-ink-200" strokeWidth={0.75} strokeDasharray={i === w.levels.length - 1 ? undefined : "3 2"} />)}
						</g>
					))}
					<polygon points={poly(floor)} className="fill-ink-100 stroke-ink-300" strokeWidth={1} />
					{grid.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-ink-200" strokeWidth={0.75} />)}
					{layers.slice(0, 2).map((ly, li) => {
						const lo = axisAt(0, li), hi = axisAt(1, li), right = li === 1;
						return (
							<g key={li} data-landscape-axis={li}>
								<line x1={lo.x} y1={lo.y} x2={hi.x} y2={hi.y} className={twoSurfaces?.[li].line ?? "stroke-ink-400"} strokeWidth={twoSurfaces ? 2 : 1} data-landscape-axis-colour={twoSurfaces?.[li].line} />
								{hTicks(li).map(({ t }) => { const q = axisAt(t, li); return (
									<g key={t}>
										<line x1={right ? q.x : q.x - 3} y1={q.y} x2={right ? q.x + 3 : q.x} y2={q.y} className="stroke-ink-400" strokeWidth={1} />
									</g>
								); })}
							</g>
						);
					})}
					{/* Each run's shadow on the floor, under every point, softer and wider the higher it floats. */}
					<g aria-hidden>
						{pts.map(({ p, li, q, base }) => { const r = Math.max(2.6, 4.2 * q.s) * (1 + 0.5 * p.h) + 1.6; return <ellipse key={`${li}:${runKey(p)}`} cx={base.x} cy={base.y} rx={r} ry={r * 0.42} fill={`url(#${shadowId})`} fillOpacity={0.2 - 0.08 * p.h} />; })}
					</g>
					{meshShapes.map((m) => (
						<g key={m.li} className="pointer-events-none" data-landscape-mesh={m.li} opacity={hover ? 0.45 : 1}>
							{m.fills.map((f, i) => <polygon key={i} points={poly(f.pts)} className={cn(m.shade.fill, m.shade.line)} fillOpacity={f.curtain ? 0.14 : 0.24} strokeOpacity={0.35} strokeWidth={0.5} />)}
							{m.wires.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={m.shade.line} strokeWidth={1.6} strokeLinecap="round" />)}
						</g>
					))}
					{below.map(dot)}
					{plane && (
						<g data-goal-plane>
							<polygon points={poly(plane)} className="fill-gold-200 stroke-gold-500" fillOpacity={0.38} strokeWidth={1} strokeDasharray="4 3" />
							<text x={Math.min(...plane.map((q) => q.x)) + 4} y={plane.reduce((a, q) => (q.x < a.x ? q : a)).y - 4} className="fill-gold-800 text-nano font-medium">Goal: {planeWords}</text>
						</g>
					)}
					{above.map(dot)}
					{hov && (() => { const a = axisAt(hov.p.h, Math.min(hov.li, 1)); const right = hov.li === 1; return (
						<g className="pointer-events-none" data-landscape-guide>
							<line x1={hov.q.x} y1={hov.q.y} x2={a.x} y2={a.y} className="stroke-ink-500" strokeWidth={0.75} strokeDasharray="3 2" />
							<line x1={hov.q.x} y1={hov.q.y} x2={hov.base.x} y2={hov.base.y} className="stroke-ink-700" strokeWidth={1} />
							<text x={right ? a.x + 5 : a.x - 5} y={a.y + 3} textAnchor={right ? "start" : "end"} className="fill-ink-900 stroke-card text-nano font-medium tabular-nums" strokeWidth={3} style={{ paintOrder: "stroke" }}>{tickNum(hov.p.value)}</text>
						</g>
					); })()}
					{plotLabels.filter((l) => shown.has(l.id)).map((l) => (
						<text key={l.id} x={l.x} y={l.y} textAnchor={l.anchor} className={cn("text-nano", l.cls, l.halo && "stroke-card")} strokeWidth={l.halo ? 3 : undefined} strokeLinejoin="round"
							style={l.halo ? { paintOrder: "stroke" } : undefined} data-landscape-xtick={l.tag === "x" ? "" : undefined} data-landscape-ytick={l.tag === "y" ? "" : undefined} data-landscape-label={l.id}>{l.text}</text>
					))}
				</svg>
				{hov && (
					<div ref={tipRef} className="pointer-events-none absolute z-10 w-max max-w-[min(14rem,calc(100%-4px))] rounded-md border border-ink-200 bg-card px-2 py-1.5 text-micro text-ink-800 shadow-e2" data-landscape-tip
						style={{ left: tipAt?.left ?? 0, top: tipAt?.top ?? 0, visibility: tipAt ? "visible" : "hidden" }}>
						<p className="font-medium text-ink-900">{versionLabel(expOf.get(hov.p.exp)!, hov.p.version)}</p>
						<p className="flex items-center gap-1 text-ink-600"><svg viewBox="0 0 8 8" className="h-2 w-2 flex-shrink-0" aria-hidden><circle cx="4" cy="4" r="4" className={runShade(hov.p.exp, hov.li).fill} /></svg>{experimentLabel(expOf.get(hov.p.exp)!)}</p>
						<p>{words[hov.li].label} <span className="font-mono tabular-nums text-ink-900">{words[hov.li].fmt(hov.p.value)}</span>{hov.p.meets != null ? ` · ${meetsHover(layers[hov.li].meetsBy, hov.p.meets)}` : ""}</p>
						{mixed && <p className="text-ink-600" data-landscape-tip-by>{measuredByWords(hov.p.by)}</p>}
						{meshMode && <p className="text-ink-600">{[M!.x.key, M!.y?.key, held].filter(Boolean).map((k) => `${dimName(k!)} ${tickWords(hov.p.settings[k!] ?? BASE_TICK)}`).join(" · ")}</p>}
						<p className="text-ink-600">{(() => { const s = dirIdToSec(hov.p.id); return s ? fmtAgo(s) : hov.p.id; })()} · click to open the {appW.one("run")}</p>
					</div>
				)}
			</div>
			{meshMode && (
				<div className="mx-auto space-y-0.5 text-micro text-ink-700" data-landscape-legend>
					{M!.meshes.map((m, li) => (
						<p key={li} className="flex items-start gap-1.5" data-landscape-legend-by={m.by ?? undefined}>
							<svg viewBox="0 0 12 8" className="mt-0.5 h-2 w-3 flex-shrink-0" aria-hidden><line x1="0" y1="4" x2="12" y2="4" className={meshShapes[li].shade.line} strokeWidth={2.5} /></svg>
							{/* The axis titles already say the unit and which way is better (↑); the legend only ties a colour to
							    its experiments (2026-12-14, operator: "many text are repetitive"). */}
							{(() => { const names = [...new Set(m.exps.map(expName))]; return (
								<span className="min-w-0" title={names.join("\n")}>{surfaceName(m.metric, m.by, mixed)} · {names.length === 1 ? names[0] : `${names.length} ${appW.many("experiment")}`}</span>
							); })()}
						</p>
					))}
				</div>
			)}
			{missedLine}
			<details className="text-micro text-ink-700" onToggle={(ev) => setTableOpen((ev.currentTarget as HTMLDetailsElement).open)}>
				<summary className="cursor-pointer text-ink-600 hover:text-ink-900">As a table</summary>
				{/* Its rows are drawn only while open: hundreds of hidden rows were re-drawn on every turn. */}
				{!tableOpen ? null : meshMode ? (
					<table className="mt-1 w-full text-left" data-landscape-table="cells">
						{Z && <caption className="text-left text-ink-600">At {sliceWords(Z.key, Z.at)}</caption>}
						<thead><tr className="text-ink-600">
							<th className="font-normal">{dimName(M!.x.key)}</th>
							{M!.y && <th className="font-normal">{dimName(M!.y.key)}</th>}
							<th className="font-normal">Number</th><th className="font-normal">Average</th><th className="font-normal">{appW.Many("run")}</th>
						</tr></thead>
						<tbody>
							{M!.meshes.flatMap((m, li) => m.cells.map((c) => (
								<tr key={`${li}:${c.i},${c.j}`}>
									<td className="pr-2 tabular-nums">{tickWords(M!.x.ticks[c.i])}</td>
									{M!.y && <td className="pr-2 tabular-nums">{tickWords(M!.y.ticks[c.j])}</td>}
									<td className="pr-2">{surfaceName(M!.meshes[li].metric, M!.meshes[li].by, mixed)}</td>
									<td className="pr-2 font-mono tabular-nums">{words[li].fmt(c.value)}</td>
									<td className="tabular-nums">{c.n}</td>
								</tr>
							)))}
						</tbody>
					</table>
				) : (
					<table className="mt-1 w-full text-left">
						<thead><tr className="text-ink-600"><th className="font-normal">{appW.One("version")}</th><th className="font-normal">{mLabel}</th><th className="font-normal">Goal</th></tr></thead>
						<tbody>
							{[...L!.points].sort((a, b) => b.h - a.h).map((p) => (
								<tr key={runKey(p)}>
									<td className="truncate pr-2">{versionLabel(expOf.get(p.exp)!, p.version)}</td>
									<td className="font-mono tabular-nums">{fmt(p.value)}</td>
									<td>{p.meets === true ? "meets" : p.meets === false ? "misses" : "—"}</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</details>
		</div>
	);
}
