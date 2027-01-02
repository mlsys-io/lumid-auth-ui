// Space3D — the research map as a 3D space (Novix's look, Lumid's cards).
//
// Geometry lives in lib/space3d.ts (tested). This component draws it: cards
// are real DOM (crisp text, buttons, Lumen styles), edges are SVG lines, and
// ONE requestAnimationFrame loop writes their positions straight to the DOM —
// React renders the cards once per data/selection change, never per frame.
//
// Since 2026-11-29 the space is a TREE on a table (lib/space3d layoutSpace):
// the app on the left, workflows, experiments and versions in columns to the
// right, siblings spread into the table's depth, each floating over its own
// shadow. Operator: "should be 3D, with shadow, like before … the leafs and
// nodes should move, sink and flow … just in a more tree-style structure"; and
// before that, "not spinning … as if scrolling a map".
//
// Motion, and what each means:
//   - nothing turns on its own; the space opens on the app and its workflows
//     (not the whole tree) and holds still until you move it;
//   - drag (or two fingers) moves it like a map; the wheel or a pinch zooms;
//     right-drag or shift-drag tilts and turns it;
//   - every node floats on a spring: it bobs gently (its shadow gathers and
//     spreads as it sinks and rises), lags a move and settles; edges flex;
//   - picking a node glides the camera to its path beside the panel and dims
//     the rest; the path's edges flow;
//   - on first view per session the nodes appear in creation order.
// Reduced motion: no glide (the camera jumps), no flow, no growth, no drifting
// dust.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { idleRepos, type MapEdge, type MapNode } from "@/lib/research-map";
import {
	AUTO_ROTATE_IDLE_MS, AUTO_ROTATE_RAD_PER_MS, DISTANCE, FOCAL, hash01, branchWidth, branchRoute3D, elbowRoute3D, midpointAlong, planRoutes, polylinePath, roundCorners, taperedRoute, TREE_X, TREE_Z, HOME, HOME_FLAT, PITCH_LIMIT, depthCue, dustField, homeLabelRoom, keepRightRoom, keepSideRoom, easeInOutCubic, frameCamera, layoutSpace, nearestYaw, project, sceneFloor, stepCameraSpring, turnHull, ZERO_VEL, type CameraVel,
	mapHintWords, type Camera, BOB_UNITS, SWAY_UNITS, BoxGrid, declutterLabels, placeFallbacks, driftEnvelope, labelBox, labelRank, settleLabel, type Box, type LabelItem, type LabelMemory, type LabelMetrics,
} from "@/lib/space3d";
import { ancestorsOf, childrenOf, defaultCollapsed, TREE_COL, rowHeight } from "@/lib/research-tree";
import { cn } from "@/lib/utils";
import { RUN_LEAF_PATH, runDotCloud, type DotPlace } from "@/lib/run-dots";
import { MouseHelp } from "@/components/research/MapHelp";
import type { AppWords } from "@/lib/app-labels";


export interface Space3DProps {
	nodes: MapNode[];
	edges: MapEdge[];
	/** The card for one node; Space3D positions it. Shown for the selected path and the hovered node. */
	renderCard?: (n: MapNode, state: { selected: boolean; dim: boolean }) => ReactNode;
	/** The compact form everywhere else: a dot with its name (Novix draws its space as dots). */
	renderDot?: (n: MapNode) => ReactNode;
	/** Words for screen readers and the hover title: "KOL alpha — can't compare yet". */
	describe: (n: MapNode) => string;
	selected: string | null;
	/** `shift`: the click held ⇧ (the graph's "compare with" gesture). */
	onSelect: (id: string | null, shift?: boolean) => void;
	/** The pointer has settled on a node (before any click): warm what its panel will ask for. */
	onWarm?: (id: string) => void;
	/** A node drawn as selected on behalf of something inside it (a family,
	 *  while one of its versions is open): clicking it opens it rather than
	 *  clearing the selection. */
	reselect?: string | null;
	/** Ids on the selected path (lit); null when nothing is selected. */
	lit: Set<string> | null;
	/** First view this session: cards appear in creation order. */
	grow: boolean;
	/** Order cards appear in (index per id) when growing. */
	order?: Map<string, number>;
	height: number;
	/** Evidence around a node: one faint particle per result (log-scaled,
	 *  capped), coloured like the node's state — how much a version has been
	 *  measured, seen at a glance. */
	evidence?: (n: MapNode) => { count: number; className: string; dots?: Array<{ className: string; live?: boolean; hollow?: boolean }> } | null;
	/** Pixels at the foot covered by something docked over the space (the
	 *  approval card): the camera frames the space above it. */
	insetBottom?: number;
	/** Pixels covered on the right (the detail panel): framing keeps clear of it. */
	insetRight?: number;
	/** A plain edge's stroke class (e.g. the colour of the workflow behind a branch). */
	edgeClass?: (e: MapEdge) => string | undefined;
	/** Whether hovering this node opens its full card (default yes). */
	hoverCard?: (n: MapNode) => boolean;
	/** A help control beside the mouse one (the research map's "what's on the
	 *  graph" key). */
	/** Flat, left-to-right view (the Tree option); remount (key) to switch. */
	flat?: boolean;
	legend?: ReactNode;
	/** The app's own words, for the map's help (lib/app-labels). */
	words?: AppWords;
	/** A control that sits first in the corner controls (the map's Tilted | Flat chip). */
	extraControls?: ReactNode;
}

const HINT_KEY = "space3d_hint_seen_v1";
/** The old first-view entrance (each node fading in by creation order) — off:
 *  the layer-by-layer unfold replaced it (2026-11-29). */
const fadeByOrder = false;
/** How big dots, labels and lines draw for a box this size: 1 at 900×560,
 *  growing with the box's area (square root) between 0.9 and 1.35 — a fixed
 *  pixel size read tiny on a big screen and crowded on a small one. */
const uiScale = (W: number, H: number) => Math.max(0.9, Math.min(1.35, Math.sqrt((W * H) / (900 * 560))));
/** Arcs per floor ring (each fades with its own depth) and spokes on the floor. */
const RING_SEGMENTS = 18;
/** Pieces per cross line on the table (so its far end fades). */
const SPOKES = 24;

// Framing for the whole space: dots are small, so the margin only has to
// leave room for a label to the right of the outermost dot.
// top: room for the labels above the highest dots; bottom: the floor's band.
// minZoom: a big app's whole space still fits (dots + labels read small; cards show on hover).
// minZoom 0.6: the angled view (HOME yaw) stacks a tall first ring; let it fit.
const HOME_BOX = { top: 64, bottom: 0.86, margin: 80, maxZoom: 1.25, minZoom: 0.6 };
const boxAbove = (box: { top: number; bottom: number; margin: number; maxZoom?: number; minZoom?: number }, H: number, inset: number, right = 0) => ({
	...box, right,
	bottom: inset > 0 ? Math.min(H * (box.bottom <= 1 ? box.bottom : box.bottom / H), H - inset - 20) : box.bottom,
});

// A gentle spring: overshoots ~6% and settles (selection flies in, lands).

// The stage canvas's colours, read once from palette classes on a hidden probe
// (no hex here: palette.json stays the source). Cached once the CSS has applied.
type StageColors = { floorCore: string; floorMid: string; floorEdge: string; shadowCore: string; shadowEdge: string; ink300: string; plum300: string };
let stageColorCache: StageColors | null = null;
function withAlpha(color: string, a: number): string {
	const m = /rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/.exec(color);
	if (!m) return "rgba(0, 0, 0, 0)";
	return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${(a * (m[4] === undefined ? 1 : Number(m[4]))).toFixed(3)})`;
}
function stageColors(probe: SVGSVGElement | null): StageColors {
	if (stageColorCache) return stageColorCache;
	const k = probe?.children;
	const none = "rgba(0, 0, 0, 0)";
	if (!k || k.length < 7) return { floorCore: none, floorMid: none, floorEdge: none, shadowCore: none, shadowEdge: none, ink300: none, plum300: none };
	const stop = (i: number) => { const cs = getComputedStyle(k[i]); return withAlpha(cs.stopColor, parseFloat(cs.stopOpacity || "1")); };
	const stroke = (i: number) => withAlpha(getComputedStyle(k[i]).stroke, 1);
	const c = { floorCore: stop(0), floorMid: stop(1), floorEdge: stop(2), shadowCore: stop(3), shadowEdge: stop(4), ink300: stroke(5), plum300: stroke(6) };
	// Only remember real colours (a probe read before the stylesheet applied is all black/none).
	if (c.ink300 !== none && c.ink300 !== "rgba(0, 0, 0, 1.000)") stageColorCache = c;
	return c;
}

// Write-if-changed for the frame loop: ~900 attribute writes a frame, a quarter
// of them unchanged, and every SVG geometry write is a style recalculation.
const lastWrite = new WeakMap<Element, Record<string, string>>();
function setA(el: Element, name: string, v: string) {
	let m = lastWrite.get(el); if (!m) { m = {}; lastWrite.set(el, m); }
	if (m[name] !== v) { m[name] = v; el.setAttribute(name, v); }
}
function setS(el: HTMLElement | SVGElement, prop: "opacity" | "transform" | "zIndex" | "filter" | "visibility" | "pointerEvents", v: string) {
	let m = lastWrite.get(el); if (!m) { m = {}; lastWrite.set(el, m); }
	const k = "style:" + prop;
	if (m[k] !== v) { m[k] = v; el.style[prop] = v; }
}

// `?mapperf=1` shows a small frame meter bottom-left: how often the map draws, what our own draw costs, and the gaps
// between frames. Draw ms small but gaps long = the browser's compositing / GPU, not this code. Off unless asked for.
let perfBox: HTMLDivElement | null = null;
// The address is rewritten after load (selection, redirects), so `?mapperf=1` is remembered in this browser
// (localStorage "map-perf"); `?mapperf=0` clears it.
function mapPerfOn(): boolean {
	try {
		if (typeof location === "undefined") return false;
		const m = /[?&]mapperf=([01])/.exec(location.search);
		if (m) { if (m[1] === "1") localStorage.setItem("map-perf", "1"); else localStorage.removeItem("map-perf"); return m[1] === "1"; }
		return localStorage.getItem("map-perf") === "1";
	} catch { return false; }
}
let mapPerfCache = false, mapPerfAt = -1e9;
function mapPerf(t: number): boolean {
	if (t - mapPerfAt > 1000) { mapPerfAt = t; mapPerfCache = mapPerfOn(); if (!mapPerfCache && perfBox) { perfBox.remove(); perfBox = null; } }
	return mapPerfCache;
}
const perfRing: Array<{ t: number; gap: number; draw: number }> = [];
let perfLast = 0, perfShown = 0, perfFrozen = false;
function perfSample(t: number, drawMs: number) {
	perfRing.push({ t, gap: perfLast ? t - perfLast : 0, draw: drawMs });
	perfLast = t;
	// Ten seconds kept: the last second gives the live line, all ten the peak line (one reading catches a stutter).
	while (perfRing.length && t - perfRing[0].t > 10000) perfRing.shift();
	if (t - perfShown < 500) return;
	perfShown = t;
	if (!perfBox) {
		perfBox = document.createElement("div");
		perfBox.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:99999;padding:6px 8px;border-radius:6px;background:rgba(20,20,20,.88);color:white;font:11px/1.4 ui-monospace,monospace;cursor:pointer;user-select:text;white-space:pre";
		perfBox.title = "Click to freeze the numbers (so you can select and copy them); click again to resume";
		perfBox.addEventListener("click", () => { perfFrozen = !perfFrozen; if (perfBox) perfBox.style.outline = perfFrozen ? "2px solid gold" : ""; });
		document.body.appendChild(perfBox);
	}
	if (perfFrozen) return;
	const last = perfRing.filter((r) => t - r.t <= 1000);
	const gaps = last.map((r) => r.gap).filter((g) => g > 0).sort((a, b) => a - b);
	const draws = last.map((r) => r.draw).sort((a, b) => a - b);
	const q = (a: number[], f: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * f))] : 0);
	const peakGap = Math.max(0, ...perfRing.map((r) => r.gap)), peakDraw = Math.max(0, ...perfRing.map((r) => r.draw));
	perfBox.textContent = `map ${last.length} fps · draw p50 ${q(draws, 0.5).toFixed(1)} max ${q(draws, 1).toFixed(1)} ms\ngap p50 ${q(gaps, 0.5).toFixed(0)} max ${q(gaps, 1).toFixed(0)} ms\nlast 10 s: gap max ${peakGap.toFixed(0)} ms · draw max ${peakDraw.toFixed(1)} ms\ndpr ${window.devicePixelRatio} · ${window.innerWidth}x${window.innerHeight} · click = freeze`;
}

// Sink and float: the period range (the bob's height is BOB_UNITS, in lib/space3d —
// labels reserve the band a dot drifts through).
const CANVAS_MAX_PIXELS = 2.5e6;
const BOB_MS = 5200, BOB_SPREAD_MS = 1800;
// A mouse left still this long over empty space counts as idle (the space turns).
const POINTER_REST_MS = 3000;

export default function Space3D({ nodes, edges, renderCard, renderDot, describe, selected, onSelect, onWarm, reselect, lit, grow, order, height, evidence, insetBottom = 0, insetRight = 0, edgeClass, hoverCard, legend, words, extraControls, flat = false }: Space3DProps) {
	const HOME_CAM = flat ? HOME_FLAT : HOME;
	const insetRef = useRef(insetBottom);
	insetRef.current = insetBottom;
	const rightRef = useRef(insetRight);
	rightRef.current = insetRight;
	// While the space is being moved (not turned): the cursor says so.
	const [panning, setPanning] = useState(false);
	const [parkedUi, setParkedUi] = useState(false);
	const [hint, setHint] = useState(() => { try { return !sessionStorage.getItem(HINT_KEY); } catch { return true; } });
	// The node under the pointer (or keyboard focus) opens into its full card.
	const [hovered, setHovered] = useState<string | null>(null);
	const boxRef = useRef<HTMLDivElement>(null);
	const cardEls = useRef(new Map<string, HTMLElement>());
	const edgeEls = useRef(new Map<string, SVGPathElement>());
	const haloEls = useRef(new Map<string, SVGPathElement>());
	// Flow (2026-11-29, operator: "show flow-like motion from parent to leaf
	// nodes"): a stream of light along every edge, parent → child.
	const streamEls = useRef(new Map<string, SVGPathElement>());
	// A branch's fill colour, read once per class from its stroke colour (the
	// palette classes set stroke; a tapered branch is a filled shape).
	const fillOf = useRef(new Map<string, string>());
	const foldAmt = useRef(new Map<string, number>());
	// Every node rides a damped spring toward where the camera puts it: the
	// space lags a touch behind a drag, overshoots and settles; a new node
	// springs out of its parent.
	const springs = useRef(new Map<string, { x: number; y: number; vx: number; vy: number }>());
	const labelEls = useRef(new Map<string, SVGTextElement>());
	// Each dot's label element, its offset from the dot's centre and its
	// unscaled size — measured once per data/selection change, not per frame.
	// `mc`: a panel's name line alone (its fallback when the panel can't fit).
	const dotLabels = useRef(new Map<string, { el: HTMLElement; m: LabelMetrics; mc?: LabelMetrics }>());
	const compactState = useRef(new Map<string, LabelMemory>());
	// Whether each dot's label is showing, and since when it has wanted the
	// other state (labels change only after ~0.5 s, so they don't blink).
	const labelState = useRef(new Map<string, LabelMemory>());
	// Areas no label may sit under: the controls corner and the how-to hint
	// (2026-11-28: the top row of names was clipped under the hint line).
	const controlsEl = useRef<HTMLDivElement>(null);
	const hintEl = useRef<HTMLDivElement>(null);
	const reserved = useRef<Box[]>([]);
	const measureReserved = () => {
		const out: Box[] = [];
		for (const el of [controlsEl.current, hintEl.current]) {
			if (el && el.offsetWidth) out.push([el.offsetLeft - 4, el.offsetTop - 4, el.offsetLeft + el.offsetWidth + 4, el.offsetTop + el.offsetHeight + 4]);
		}
		reserved.current = out;
	};
	// The layout follows the tree's SHAPE (ids, parents, depths), not the array:
	// every background refresh rebuilds `nodes`, and re-laying out on identity
	// re-framed the camera, un-parked a zoomed reader and replayed the fly home
	// mid-turn (2026-11-26: "rotate a while and then change a lot").
	const shapeKey = nodes.map((n) => `${n.id}<${n.parent ?? ""}@${n.depth}`).join("|");
	const shapeNodes = useRef(nodes);
	if (shapeNodes.current !== nodes && shapeKey !== shapeNodes.current.map((n) => `${n.id}<${n.parent ?? ""}@${n.depth}`).join("|")) shapeNodes.current = nodes;
	// Folds (2026-11-29, operator: "design folding and unfolding effects, with
	// motion, in different layers of the nodes"). Big experiments start folded;
	// your own folds win; the selected node's ancestors are always open.
	const [userFold, setUserFold] = useState<Map<string, boolean>>(() => new Map());
	const kidsOf = useMemo(() => childrenOf(nodes).kids, [shapeKey]); // eslint-disable-line react-hooks/exhaustive-deps
	// The "+" leaf: never hidden by its parent's fold (it isn't a real child).
	const addIds = useMemo(() => new Set(nodes.filter((n) => n.kind === "add").map((n) => n.id)), [shapeKey]); // eslint-disable-line react-hooks/exhaustive-deps
	// First view this session (operator, 2026-11-29: "when showing on the first
	// glance, can gradually unfold by layer"): the tree starts as the app alone
	// and opens one layer at a time — workflows, then experiments, then versions
	// — through the same spring-out as an unfold. `intro` is the deepest layer
	// shown so far; Infinity once it has finished (or when not growing).
	// Once per app per browser session, marked seen only when the unfold has
	// finished (a remount while data loads must not skip it).
	const introKey = `space3d_intro:${nodes.find((n) => n.depth === 0)?.id ?? ""}`;
	const [intro, setIntro] = useState(() => {
		try { return sessionStorage.getItem(introKey) ? Number.POSITIVE_INFINITY : 0; } catch { return Number.POSITIVE_INFINITY; }
	});
	const maxDepth = useMemo(() => nodes.reduce((m, n) => Math.max(m, n.depth), 0), [shapeKey]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (!Number.isFinite(intro)) return;
		const t = window.setTimeout(() => setIntro((d) => {
			if (d + 1 <= maxDepth) return d + 1;
			try { sessionStorage.setItem(introKey, "1"); } catch { /* private mode */ }
			return Number.POSITIVE_INFINITY;
		}), intro === 0 ? 600 : 1000);
		return () => window.clearTimeout(t);
	}, [intro, maxDepth, introKey]);
	const collapsed = useMemo(() => {
		const c = defaultCollapsed(shapeNodes.current);
		for (const [id, f] of userFold) { if (f) c.add(id); else c.delete(id); }
		if (selected) for (const a of ancestorsOf(shapeNodes.current, selected)) c.delete(a);
		// The "+" leaf (withAddLeaf) never opens a fold: selecting must leave the
		// structure as it stands (2026-12-07). It is placed outside the tree
		// layout (layoutSpace) and stays shown under a folded parent.
		// Still opening: everything at the current layer stays folded for now.
		if (Number.isFinite(intro)) for (const n of shapeNodes.current) if (n.depth >= intro && (kidsOf.get(n.id)?.length ?? 0) > 0) c.add(n.id);
		return c;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [shapeKey, userFold, selected, intro]);
	const foldKey = [...collapsed].sort().join(",");
	// What is hidden under a fold (and how many layers below the fold it sits).
	const hiddenDepth = useMemo(() => {
		const out = new Map<string, number>();
		const walk = (id: string, d: number) => { for (const k of kidsOf.get(id) ?? []) { if (addIds.has(k)) continue; out.set(k, d); walk(k, d + 1); } };
		for (const id of collapsed) walk(id, 1);
		return out;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [foldKey, kidsOf]);
	const hiddenRef = useRef(hiddenDepth);
	hiddenRef.current = hiddenDepth;
	const toggleFold = (id: string) => setUserFold((m) => new Map(m).set(id, !collapsed.has(id)));
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const pos = useMemo(() => layoutSpace(shapeNodes.current, collapsed), [shapeKey, foldKey]);
	// How each link runs (planned on the tree's shape, the "+" leaves after the
	// rest, so selecting never reshapes another link).
	const routePlans = useMemo(() => planRoutes(edges.filter((e) => !e.cross), pos, 0.35 * TREE_COL * TREE_X, addIds), [edges, pos, addIds]);
	// The tree as it will stand once the first-view unfold has finished: the
	// camera frames it and the floor is laid for it from the start, so neither
	// moves while layers open (the map shook at every layer — 2026-11-30).
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const finalPos = useMemo(() => {
		if (!Number.isFinite(intro)) return pos;
		const c = defaultCollapsed(shapeNodes.current);
		for (const [id, f] of userFold) { if (f) c.add(id); else c.delete(id); }
		if (selected) for (const a of ancestorsOf(shapeNodes.current, selected)) c.delete(a);
		return layoutSpace(shapeNodes.current, c);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [shapeKey, Number.isFinite(intro) ? "intro" : foldKey, userFold, selected]);
	const depthOf = useMemo(() => new Map(nodes.map((n) => [n.id, n.depth])), [nodes]);
	// A node's place among its siblings (the order they leave the parent in).
	const siblingIdx = useMemo(() => {
		const m = new Map<string, number>();
		for (const ks of kidsOf.values()) ks.forEach((k, i) => m.set(k, i));
		return m;
	}, [kidsOf]);
	// The app's x on the table (the floor draws no lane under it).
	const rootX = useRef<number | null>(null);
	rootX.current = (() => { const r = nodes.find((n) => n.depth === 0); return r ? pos.get(r.id)?.x ?? null : null; })();
	// Nodes on the mind map's left side carry their names on their left.
	const leftSide = useMemo(() => {
		const root = nodes.find((n) => n.depth === 0);
		const rx = root ? pos.get(root.id)?.x ?? 0 : 0;
		return new Set(nodes.filter((n) => n.depth > 0 && (pos.get(n.id)?.x ?? 0) < rx - 40).map((n) => n.id));
	}, [nodes, pos]);
	// A fixed order for label priority among equals (see declutter).
	const nodeIndex = useMemo(() => new Map(nodes.map((n, i) => [n.id, i])), [nodes]);
	// Particles: fixed offsets per node (seeded by its id, so they don't jump
	// between renders), log-scaled to the node's result count, at most 28.
	// With `dots` (an experiment's runs, 2026-12-11: "the more runs, the more small dots
	// around the experiment node" → "too regular — put them in 3d space, scattered"), one
	// dot per entry sits in a seeded 3D cloud round its node (lib/run-dots runDotCloud:
	// above and below the table, near and far) and drifts on its own clock; perspective
	// sizes and fades it. Dots sit in the SVG under every node dot and label, so they
	// never cover a name or another node.
	const particles = useMemo(() => {
		const out: Array<{ node: string; dx: number; dy: number; dz: number; className: string; cloud?: DotPlace; live?: boolean; hollow?: boolean }> = [];
		if (!evidence) return out;
		for (const n of nodes) {
			const ev = evidence(n);
			if (!ev || ev.count <= 0) continue;
			if (ev.dots) {
				const cloud = runDotCloud(n.id, ev.dots.length);
				ev.dots.forEach((d, j) => {
					const c = cloud[j];
					out.push({ node: n.id, dx: c.dx, dy: c.dy, dz: c.dz, className: d.className, live: d.live, hollow: d.hollow, cloud: c });
				});
				continue;
			}
			const k = Math.min(28, Math.round(4 * Math.log2(ev.count + 1)));
			let h = 2166136261;
			for (let i = 0; i < n.id.length; i++) h = Math.imul(h ^ n.id.charCodeAt(i), 16777619);
			const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
			for (let j = 0; j < k; j++) {
				const r = 16 + rnd() * 30, th = rnd() * 2 * Math.PI, ph = Math.acos(2 * rnd() - 1);
				out.push({ node: n.id, dx: r * Math.sin(ph) * Math.cos(th), dy: r * Math.cos(ph) * 0.7, dz: r * Math.sin(ph) * Math.sin(th), className: ev.className });
			}
		}
		return out;
	}, [nodes, evidence]);
	const particleEls = useRef<Array<SVGGraphicsElement | null>>([]);
	// The stage: floor, its rings and spokes, shadows, stems, dust.
	const floor = useMemo(() => sceneFloor(finalPos), [finalPos]);
	const dust = useMemo(() => dustField(Math.min(90, Math.round(floor.rim / 9)), floor.rim * 1.15, -floor.y - 120, floor.y), [floor]);
	// What the whole-space view frames: the NODES through a whole turn. Framing
	// their floor shadows too centred the view between the nodes and the near
	// edge of an empty floor, so the space sat crowded at the top with the lower
	// half bare (2026-11-26, "should be more balanced"). HOME_BOX leaves the
	// bottom band for the floor instead.
	// The tree grows to the right, so the app opens near the LEFT edge and the
	// branches fill the width (2026-11-29: "root is too right, leaving left area
	// empty"). Shifts a framed camera so the app's dot sits ~a tenth in.
	const openOnApp = (cam: Camera, W: number, H: number): Camera => {
		const root = nodes.find((n) => n.depth === 0);
		const p = root ? pos.get(root.id) : undefined;
		if (!p) return cam;
		const at = project(p, cam, W, H);
		// Growing both ways (a mind map), the app sits in the middle; one way, at the left.
		const twoSided = [...pos.values()].some((q) => q.x < p.x - 40);
		const wantX = twoSided ? (W - rightRef.current) / 2 : Math.max(70, W * 0.08);
		// Angled (HOME's yaw): branches fan both above and below the app, so keep the
		// frame's own vertical centring — only move the app to the left.
		// …but never open with the app itself off the top or bottom.
		const dy = Math.abs(cam.yaw) < 0.1 ? H * 0.52 - at.y : at.y < 90 ? 90 - at.y : at.y > H * 0.7 ? H * 0.7 - at.y : 0;
		const moved = { ...cam, focusX: cam.focusX + (wantX - at.x), focusY: cam.focusY + dy };
		// Moving the app to the left edge moved every card with it: keep the last one's label inside the box.
		return keepSideRoom(moved, hullPts, hullLinks, W, H, W - rightRef.current - homeLabelRoom(W));
	};
	// Where the space opens (and "back to the start" returns): the app and its
	// workflows at reading size — not the whole tree (operator, 2026-11-29).
	const hullPts = useMemo(() => {
		const quiet = idleRepos(nodes), near = nodes.filter((n) => n.depth <= 2), work = near.filter((n) => !quiet.has(n.id));
		const ids = new Set((work.length > 1 ? work : near).map((n) => n.id));
		const pts = [...ids].map((id) => finalPos.get(id)).filter(Boolean) as NonNullable<ReturnType<typeof finalPos.get>>[];
		const all = pts.length ? pts : [...finalPos.values()];
		// The dots are framed, their cards hang below them: leave room under the lowest row (a workflow's card is
		// three lines) or the last card opens cut off with blank space beneath (round 2, "Override check").
		if (!all.length) return all;
		const low = all.reduce((a, b) => (b.z > a.z ? b : a));
		return [...all, { ...low, z: low.z + rowHeight("workflow") * TREE_Z * 0.6 }];
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [finalPos]);
	// The corners of those links: an angled link reaches further left than either of its dots.
	const hullLinks = useMemo(() => {
		const near = new Set(nodes.filter((n) => n.depth <= 2).map((n) => n.id));
		const plans = planRoutes(edges.filter((e) => !e.cross && !e.quiet), finalPos, 0.35 * TREE_COL * TREE_X, addIds);
		return edges.flatMap((e) => {
			const a = finalPos.get(e.source), b = finalPos.get(e.target), plan = plans.get(e.id);
			return a && b && plan && near.has(e.source) && near.has(e.target) ? branchRoute3D(a, b, plan) : [];
		});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [finalPos]);
	const stageEl = useRef<HTMLCanvasElement>(null);
	const colorProbe = useRef<SVGSVGElement>(null);
	const uid = useId().replace(/:/g, "");
	// Each node drifts a little on its own phase (the space breathes).
	const phase = useMemo(() => {
		const m = new Map<string, number>();
		shapeNodes.current.forEach((n, i) => m.set(n.id, (i * 2.399963) % (2 * Math.PI)));
		return m;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [shapeKey]);
	// Sink and float (2026-11-26): each dot keeps its own drift clock, which
	// eases to a stop while the dot is hovered or selected — what you point at
	// decelerates where it is (no jump under the pointer); the rest keep breathing.
	const bobClock = useRef(new Map<string, { c: number; v: number }>());
	const hoveredRef = useRef<string | null>(null);
	hoveredRef.current = hovered;
	// Hover intent (2026-11-26, "hover still causes lots of flickering"): a dot
	// that opens its card on hover changes size under the pointer, and a nearby
	// dot then caught the pointer, took the hover, and the two swapped back and
	// forth (measured: 5 swaps in 3 s on a version dot). Now a node that takes
	// the hover keeps it from its neighbours for a moment, and leaving clears it
	// only after a short grace — re-entering cancels.
	const hoverLeaveTimer = useRef<number | undefined>(undefined);
	const hoverLockUntil = useRef(0);
	// A node entered while another held the lock: it takes over when the lock
	// expires, if the pointer is still on it (no second pointerenter will come).
	const hoverPending = useRef<string | null>(null);
	const hoverPendingTimer = useRef<number | undefined>(undefined);
	const enterNode = (id: string) => {
		const now = performance.now();
		if (hoveredRef.current && hoveredRef.current !== id && now < hoverLockUntil.current) {
			hoverPending.current = id;
			window.clearTimeout(hoverPendingTimer.current);
			hoverPendingTimer.current = window.setTimeout(() => {
				if (hoverPending.current === id) { hoverPending.current = null; enterNode(id); }
			}, hoverLockUntil.current - now + 10);
			return;
		}
		window.clearTimeout(hoverLeaveTimer.current);
		if (hoveredRef.current !== id) { hoverLockUntil.current = now + 300; setHovered(id); onWarm?.(id); }
	};
	const leaveNode = (id: string) => {
		if (hoverPending.current === id) hoverPending.current = null;
		window.clearTimeout(hoverLeaveTimer.current);
		hoverLeaveTimer.current = window.setTimeout(() => setHovered((h) => (h === id ? null : h)), 180);
	};
	useEffect(() => () => { window.clearTimeout(hoverLeaveTimer.current); window.clearTimeout(hoverPendingTimer.current); }, []);
	// The research space moves regardless of the system's reduce-motion setting
	// (operator decision 2026-11-27: "disable reduce motion switch"). A laptop set
	// to reduce motion saw a still map with missing labels while the same page
	// turned on a phone. The rest of Studio still honours the setting. The
	// reduced paths below stay (always false here) so this is one line to undo.
	const reduced = false;

	// Mutable scene state, read by the frame loop.
	const s = useRef({
		W: 0, H: 0,
		cam: { ...HOME_CAM } as Camera,
		// Large camera moves (fly-to, fly back, Show everything, zoom buttons,
		// arrow keys) settle on a SPRING toward camTarget (2026-11-26, "large
		// motion needs spring"); direct manipulation clears it and moves 1:1.
		camTarget: null as null | Camera,
		camVel: { ...ZERO_VEL } as CameraVel,
		// The wheel's zoom goal and the point it zooms about: the camera glides
		// there (2026-12-09, operator: "graph zoom in and out animation bad" —
		// each notch jumped 20%). More notches move the goal, not the camera.
		zoomGoal: null as null | { zoom: number; x: number; y: number },
		// The camera the node springs were last placed for (see draw()).
		springCam: null as null | Camera,
		lastInput: 0, hover: false, lastPointerMove: 0, rampT: 0, lastT: 0, lastDrawAt: 0, lastDeclutterAt: 0, leafFade: 1, dt: 16,
		// Parked: the reader zoomed in or moved the space to look at something, so
		// it holds still (no idle turning) until Show everything or a zoom back out
		// to the overview (2026-11-26: "when zoom can show more, not rotate").
		parked: false, homeZoom: 0,
		// What the "Paused" chip last showed, and whether a dot holds KEYBOARD
		// focus (a mouse click's focus must not pause the space — it stuck the
		// turning until you clicked elsewhere, 2026-11-27 "sometimes the graph
		// stops rotation").
		parkedShown: false, kbFocus: false,
		drag: null as null | { x: number; y: number; yaw: number; pitch: number; fx: number; fy: number; pan: boolean; moved: boolean },
		// Touch: every finger down, and the two-finger gesture (move + pinch) when there are two.
		pointers: new Map<number, { x: number; y: number }>(),
		pinch: null as null | { mx: number; my: number; dist: number; fx: number; fy: number; zoom: number },
		bornAt: 0, raf: 0, framed: false,
	});
	const [, force] = useState(0);
	const kick = useRef<() => void>(() => {});

	// Size: the box's own width, the height we were given.
	useLayoutEffect(() => {
		const el = boxRef.current;
		if (!el) return;
		const ro = new ResizeObserver(([e]) => {
			const { width, height: h } = e.contentRect;
			// Only a real size change re-frames (observe() reports the current size once).
			if (s.current.framed && Math.abs(width - s.current.W) < 1 && Math.abs(h - s.current.H) < 1) return;
			s.current.W = width; s.current.H = h;
			// Labels re-wrap and the corners move with the box: measure them again.
			dotLabels.current.clear();
			measureReserved();
			// Every size change re-frames (not only the first): enlarging or
			// shrinking the window left the space at the old zoom, off-centre and
			// at the wrong ratio (user, 2026-11-25). Instant — no fly on resize.
			if (s.current.W) {
				s.current.cam = aim.current(s.current.framed ? s.current.cam : HOME_CAM, s.current.W, s.current.H);
				s.current.camTarget = null; s.current.camVel = { ...ZERO_VEL };
				s.current.parked = false; // a re-frame is a fresh view
				s.current.framed = true;
			}
			kick.current();
		});
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	// Where the camera should be for what is selected (or the whole space) at
	// size W×H — used by the fly-to and by every resize. Rebuilt each render, so
	// it always sees the current selection.
	const aim = useRef<(cam: Camera, W: number, H: number) => Camera>(() => HOME_CAM);
	aim.current = (cam, W, H) => {
		// Beside the panel the camera follows the END of the path — the picked
		// node and what hangs off it; the app may sit off the left edge, its edge
		// leading in (Novix's camera follows the path the same way).
		const side = rightRef.current > 0;
		const sideIds = lit && side ? [...lit].filter((id) => nodes.find((n) => n.id === id)?.depth !== 0) : null;
		const pts = (sideIds?.length ? sideIds : lit ? [...lit] : []).map((id) => pos.get(id)).filter(Boolean) as NonNullable<ReturnType<typeof pos.get>>[];
		// Turn so the selected branch faces the viewer, a little to the right —
		// its column reads front-on — then frame the path.
		const sel = selected ? pos.get(selected) : undefined;
		// The tree keeps its orientation (it reads left to right); only the frame moves.
		void sel;
		const facing = { ...cam };
		return lit && pts.length
			// Beside the panel: room for the labels right of the outermost dots.
			? frameCamera(pts, facing, W, H, boxAbove({ top: 56, bottom: 0.9, margin: side ? 70 : 110 }, H, insetRef.current, side ? rightRef.current + 110 : 0))
			: (() => {
				const home = openOnApp(frameCamera(hullPts, { ...cam }, W, H, boxAbove(HOME_BOX, H, insetRef.current, rightRef.current + homeLabelRoom(W))), W, H);
				s.current.homeZoom = home.zoom; // the overview's zoom: zooming back to it un-parks
				return home;
			})();
	};

	// Fly to the selected path, or back to the whole space.
	const first = useRef(true);
	// By content: the parent rebuilds the Set on every data refresh.
	const litKey = lit ? [...lit].sort().join("|") : "";
	const prevLit = useRef(litKey);
	useEffect(() => {
		const st = s.current;
		// Read the size now: the height may have just changed with this selection.
		if (boxRef.current) { st.W = boxRef.current.clientWidth; st.H = boxRef.current.clientHeight; }
		if (!st.W) return;
		if (first.current) { first.current = false; prevLit.current = litKey; return; }
		const selectionChanged = prevLit.current !== litKey;
		prevLit.current = litKey;
		// A reader who zoomed in or moved keeps their view when only the data or
		// the frame around it changed; a new selection (or deselect) always flies.
		if (st.parked && !selectionChanged) return;
		const to = aim.current(st.cam, st.W, st.H);
		if (!lit) st.parked = false;
		if (reduced) st.cam = to; else springTo(to);
		st.lastInput = performance.now();
		kick.current();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [litKey, pos, reduced, selected, insetRight, insetBottom, height, hullPts]);

	// The frame loop.
	useEffect(() => {
		const st = s.current;
		// Once per mount: re-running this effect (hover, selection) must not replay the growth.
		if (!st.bornAt) st.bornAt = performance.now();
		// Each dot's current bob (-1 sunk … +1 floated), read by its shadow, and
		// its screen offset, taken back out before labels are placed.
		const bobs = new Map<string, number>();
		const bobOff = new Map<string, [number, number]>();
		// Each node's drawn scale this frame (read by the label pass).
		const sizeOf = new Map<string, number>();
		// How unfolded each node is (0 tucked into its parent … 1 out), eased per
		// frame. Layers move one after another: folding, the deepest go first and
		// the layer under the fold last; unfolding, the first layer comes out first
		// and each deeper one follows (staggered time constants).
		const shown = foldAmt.current;
		// When each waiting node may leave its parent (its turn in the layer).
		const revealAt = new Map<string, number>();
		// Text may differ from the last data (counts, "running now"): measure afresh.
		dotLabels.current.clear();
		const frame = (t: number) => {
			st.raf = 0;
			// Only the ambient drift is moving (nothing touched for 1.2 s, no pointer over the map, no zoom or growth in
			// flight): a 5 s bob looks the same at 20 fps, and the frame (~900 attribute writes and the label pass) costs
			// half as much. The frame work competes with React's on every node click (2026-12-17, My Serving Lab: 1.1 s of
			// a 5 s window at 4x CPU).
			if (t - st.lastDrawAt < 44 && t - st.lastInput > 1200 && !st.hover && !st.drag && !st.pinch && !st.zoomGoal && !st.camTarget && !st.rampT
				&& !(grow && !reduced && t - st.bornAt < 2600) && !document.hidden) { st.raf = requestAnimationFrame(frame); return; }
			st.lastDrawAt = t;
			const dt = Math.min(50, t - (st.lastT || t));
			st.lastT = t;
			st.dt = dt || 16;
			let moving = false;
			if (st.zoomGoal) {
				const g = st.zoomGoal, c = st.cam;
				// About 100 ms to settle; exact on the last frame.
				const a = 1 - Math.exp(-st.dt / 45);
				const close = Math.abs(Math.log(g.zoom / c.zoom)) < 0.002;
				const zoom = close ? g.zoom : c.zoom * Math.pow(g.zoom / c.zoom, a), k = zoom / c.zoom;
				st.cam = { ...c, zoom, focusX: g.x - st.W / 2 - (g.x - st.W / 2 - c.focusX) * k, focusY: g.y - st.H / 2 - (g.y - st.H / 2 - c.focusY) * k };
				if (close) st.zoomGoal = null; else moving = true;
			}
			if (st.camTarget) {
				const r = stepCameraSpring(st.cam, st.camVel, st.camTarget, st.dt / 1000);
				st.cam = r.cam; st.camVel = r.vel;
				if (r.done) st.camTarget = null; else moving = true;
			}
			// Holds still while the pointer is MOVING over the space, or resting on a
			// dot: turning under an aiming pointer slid every dot away from what you
			// aimed at (user, 2026-11-25). A pointer left still over empty space is
			// idle, like a phone with no pointer at all — before, a laptop whose
			// mouse sat on the map never turned while the phone did (2026-11-26).
			const pointerBusy = st.hover && t - st.lastPointerMove < POINTER_REST_MS;
			// A hovered dot pauses only while the pointer is really over the space
			// (a card swapped under it can skip its pointerleave and leave the hover
			// stuck), or while it holds keyboard focus.
			const hoverHolds = !!hoveredRef.current && (st.hover || st.kbFocus);
			// The tree never turns on its own (operator, 2026-11-29: "not spinning").
			const wantTurn = false && !reduced && !st.parked && !st.drag && !st.camTarget && !pointerBusy && !hoverHolds && !lit && t - st.lastInput > AUTO_ROTATE_IDLE_MS;
			if (st.parked !== st.parkedShown) { st.parkedShown = st.parked; setParkedUi(st.parked); }
			// Test hook: whether the space is turning on its own right now.
			const turning = st.rampT > 0 ? "1" : "0";
			if (boxRef.current && boxRef.current.dataset.turning !== turning) boxRef.current.dataset.turning = turning;
			st.rampT = Math.max(0, Math.min(1, st.rampT + (wantTurn ? 1 : -1) * (dt / 400)));
			if (st.rampT > 0) { st.cam = { ...st.cam, yaw: st.cam.yaw + AUTO_ROTATE_RAD_PER_MS * dt * easeInOutCubic(st.rampT) }; moving = true; }
			if (wantTurn && st.rampT < 1) moving = true;
			const growing = grow && !reduced && t - st.bornAt < 2600;
			const perfOnNow = mapPerf(t);
			const d0 = perfOnNow ? performance.now() : 0;
			draw(t);
			if (perfOnNow) perfSample(t, performance.now() - d0);
			// The drift keeps the loop alive whenever motion is allowed.
			if ((moving || growing || wantTurn || !reduced) && !document.hidden) st.raf = requestAnimationFrame(frame);
		};
		// The floor and what stands on it, painted on ONE canvas (2026-11-26,
		// "optimise speed"): as ~400 SVG elements it cost a style recalculation of
		// each one every frame (2.4 ms a frame here, ~10 ms on a 4× slower CPU).
		// Everything is drawn in world space and fades with distance (fog), so it
		// turns with the space and gives the eye a ground to read depth against.
		const SEG = RING_SEGMENTS;
		const drawStage = (t: number, world: Map<string, { x: number; y: number; z: number }>, proj: Map<string, ReturnType<typeof project>>) => {
			const { W, H, cam } = st;
			const cv = stageEl.current;
			const g = cv?.getContext("2d");
			if (!cv || !g) return;
			const C = stageColors(colorProbe.current);
			// The floor is soft light and faint lines: past ~2.5 megapixels of backing store a retina window's canvas costs
			// more to hand to the compositor each frame (~29 ms at 6 MP, software raster) than the extra sharpness is worth
			// (2026-12-17, operator: "camera transition is lagging"). Never below 1 device pixel per CSS pixel.
			const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1, Math.sqrt(CANVAS_MAX_PIXELS / Math.max(1, W * H))));
			const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
			if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
			g.setTransform(dpr, 0, 0, dpr, 0, 0);
			g.clearRect(0, 0, W, H);
			const fy = floor.y;
			const at = (r: number, a: number) => project({ x: r * Math.cos(a), y: fy, z: r * Math.sin(a) }, cam, W, H);
			const fog = (sc: number) => depthCue(sc, cam.zoom).near;
			// The table: the tree's extent, filled with a soft pool of light that
			// fades at its edges, a faint lane under each column of the tree and
			// cross lines every so often — ground to read depth (and the map's
			// grain) against. Lines are drawn in pieces so the far ones fade.
			const B = floor.box;
			const P = (x: number, z: number) => project({ x, y: fy, z }, cam, W, H);
			{
				const cs = [P(B.x0, B.z0), P(B.x1, B.z0), P(B.x1, B.z1), P(B.x0, B.z1)];
				if (cs.every((q) => q.visible)) {
					g.beginPath();
					cs.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
					g.closePath();
					const xs = cs.map((q) => q.x), ys = cs.map((q) => q.y);
					const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
					const rx = Math.max(1, (x1 - x0) / 2), ry = Math.max(1, (y1 - y0) / 2);
					g.save();
					g.translate((x0 + x1) / 2, (y0 + y1) / 2); g.scale(rx, ry);
					const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
					grad.addColorStop(0, C.floorCore); grad.addColorStop(0.6, C.floorMid); grad.addColorStop(1, C.floorEdge);
					g.fillStyle = grad; g.fill();
					g.restore();
				}
			}
			const seg = (xa: number, za: number, xb: number, zb: number, pieces: number, alpha: number) => {
				for (let k = 0; k < pieces; k++) {
					const p = P(xa + ((xb - xa) * k) / pieces, za + ((zb - za) * k) / pieces);
					const q = P(xa + ((xb - xa) * (k + 1)) / pieces, za + ((zb - za) * (k + 1)) / pieces);
					if (!p.visible || !q.visible) continue;
					g.globalAlpha = alpha * (0.3 + 0.7 * fog((p.scale + q.scale) / 2));
					g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
				}
			};
			// Lanes under the workflow / experiment / version columns — not under the
			// app, where a lone line through the root read as an edge.
			g.strokeStyle = C.plum300; g.lineWidth = 1;
			const appX = rootX.current;
			for (const x of floor.lanes) if (appX == null || Math.abs(x - appX) > 60) seg(x, B.z0, x, B.z1, SEG, 0.45);
			g.strokeStyle = C.ink300; g.lineWidth = 0.6;
			for (let z = Math.ceil(B.z0 / 240) * 240; z <= B.z1; z += 240) seg(B.x0, z, B.x1, z, SPOKES, 0.3);
			// Shadows and stems. They follow each node's spring (the node lags
			// its target while the space moves; its shadow lags with it).
			const base = FOCAL / DISTANCE;
			const squash = Math.max(0.14, Math.abs(Math.sin(cam.pitch)));
			const shadowGrad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
			shadowGrad.addColorStop(0, C.shadowCore); shadowGrad.addColorStop(1, C.shadowEdge);
			g.setLineDash([2, 3]); g.lineWidth = 0.9; g.strokeStyle = C.plum300;
			for (const n of nodes) {
				const w = world.get(n.id), now = proj.get(n.id);
				if (!w || !now) continue;
				const f = project({ x: w.x, y: fy, z: w.z }, cam, W, H);
				const tgt = project(w, cam, W, H);
				const ox = now.x - tgt.x, oy = now.y - tgt.y;
				const fx = f.x + ox * 0.5, fyS = f.y + oy * 0.5;
				const dim = !!lit && !lit.has(n.id);
				const born = fadeByOrder && grow && !reduced ? Math.max(0, Math.min(1, (t - st.bornAt - (order?.get(n.id) ?? 0) * 70) / 380)) : 1;
				if (f.visible) {
					const R = (n.depth === 0 ? 22 : n.kind === "version" ? 8 : 13) * (f.scale / base) * uiScale(W, H);
					// Higher above the floor → a wider, fainter shadow; and as a dot
					// floats up its shadow spreads and pales, as it sinks the shadow
					// gathers and darkens (the bob read on the floor).
					const lift = Math.max(0, Math.min(1, (fy - w.y) / 420));
					const b = bobs.get(n.id) ?? 0;
					const spread = (1 + 0.5 * lift) * (1 + 0.16 * b);
					const op = (dim ? 0.08 : 0.35 + 0.45 * fog(f.scale)) * (1 - 0.45 * lift) * (1 - 0.25 * b) * born * (foldAmt.current.get(n.id) ?? 1);
					if (op > 0.003 && R > 0) {
						g.save();
						g.translate(fx, fyS); g.scale(R * spread, R * spread * squash);
						g.globalAlpha = op; g.fillStyle = shadowGrad;
						g.beginPath(); g.arc(0, 0, 1, 0, 2 * Math.PI); g.fill();
						g.restore();
					}
				}
				// Stems only for the app and its experiments: the ring you read height
				// on. Workflows and suggestion columns would bundle into dashed poles.
				if ((n.depth === 0 || n.kind === "experiment") && f.visible && now.visible && (foldAmt.current.get(n.id) ?? 1) > 0.5) {
					g.globalAlpha = (dim ? 0.04 : lit?.has(n.id) ? 0.7 : 0.18 + 0.4 * fog(now.scale)) * born;
					g.beginPath(); g.moveTo(now.x, now.y); g.lineTo(fx, fyS); g.stroke();
				}
			}
			g.setLineDash([]);
			// Dust: rises slowly and wraps; near motes larger and brighter.
			const span = fy - (-fy - 120);
			g.fillStyle = C.plum300;
			for (const m of dust) {
				const y = reduced ? m.y : fy - ((((fy - m.y) + t * 0.006 * m.speed) % span) + span) % span;
				const q = project({ x: m.x, y, z: m.z }, cam, W, H);
				if (!q.visible) continue;
				const near = fog(q.scale);
				// Fade in at the floor and out near the top, so motes never pop.
				const edge = Math.min(1, (fy - y) / 80, (y + fy + 120) / 80);
				const op = (0.12 + 0.4 * near) * Math.max(0, edge) * (lit ? 0.5 : 1);
				if (op <= 0.003) continue;
				// Motes are specks, not dots ("particles too big", user 2026-11-25): ≤1.4px radius.
				const rr = Math.min(1.4, Math.max(0.4, 0.6 * m.size * (q.scale / base) * (0.7 + 0.6 * near) * uiScale(W, H)));
				g.globalAlpha = op;
				g.beginPath(); g.arc(q.x, q.y, rr, 0, 2 * Math.PI); g.fill();
			}
			g.globalAlpha = 1;
		};
		const draw = (t: number) => {
			const { W, H, cam } = st;
			const ui = uiScale(W, H);
			if (!W) return;
			// While the camera moves (a glide, a zoom, a drag, a pinch) the frame does less (2026-12-17, operator: "any
			// simplification during motion?" → "1, 2, 3"): what is off screen is not written, a link's flowing light waits,
			// and the run leaves fade out and back in once it settles. Everything is drawn in full the frame it stops.
			const motion = !!(st.camTarget || st.zoomGoal || st.drag || st.pinch);
			{
				const want = motion ? 0 : 1, diff = want - st.leafFade;
				st.leafFade = Math.abs(diff) < 0.01 ? want : st.leafFade + diff * Math.min(1, st.dt / (motion ? 110 : 260));
			}
			const offScreen = (x: number, y: number, mx: number, my: number) => x < -mx || x > W + mx || y < -my || y > H + my;
			const proj = new Map<string, ReturnType<typeof project>>();
			const world = new Map<string, { x: number; y: number; z: number }>();
			for (const [id, p] of pos) {
				// Drift: each dot sinks and floats on its own 5–7 s period (a soft
				// second harmonic keeps it from reading as a metronome) with a little
				// sway; never the app. Its shadow answers below.
				const ph = phase.get(id) ?? 0;
				const on = !reduced && !(p.x === 0 && p.z === 0);
				let clk = bobClock.current.get(id);
				if (!clk) { clk = { c: t, v: 1 }; bobClock.current.set(id, clk); }
				const still = id === hoveredRef.current || id === selected;
				clk.v += ((still ? 0 : 1) - clk.v) * Math.min(1, st.dt / 320);
				clk.c += st.dt * clk.v;
				const c = clk.c;
				const period = BOB_MS + BOB_SPREAD_MS * (ph / (2 * Math.PI));
				const bob = on ? 0.82 * Math.sin((c / period) * 2 * Math.PI + ph) + 0.18 * Math.sin((c / period) * 4.6 * Math.PI + ph * 2.3) : 0;
				const sway = on ? SWAY_UNITS : 0;
				// World y grows downward: a positive bob lifts the dot.
				const q = { x: p.x + sway * Math.sin(c / 4300 + ph), y: p.y - BOB_UNITS * bob, z: p.z + sway * Math.cos(c / 4700 + ph) };
				bobs.set(id, bob);
				world.set(id, q);
				const pq = project(q, cam, W, H);
				proj.set(id, pq);
				// The bob's on-screen offset: labels are placed from the REST point,
				// so sinking and floating never decides which label shows.
				if (on) { const r0 = project({ ...q, y: p.y }, cam, W, H); bobOff.set(id, [pq.x - r0.x, pq.y - r0.y]); } else bobOff.delete(id);
			}
			// Springs (screen space). Stiffer near the app, looser further out.
			// They animate what the LAYOUT does (a node springing out of its parent,
			// a fold), never the camera: a zoom, pan or turn carries every spring by
			// exactly the camera's change at its node, so the tree moves as one
			// piece. Before (2026-12-09, "zoom in and out animation bad"), each node
			// chased its new spot at its own stiffness and the tree stretched ~5%
			// on every wheel notch, still creeping a second later.
			const sec = Math.min(0.033, st.dt / 1000);
			const camWas = st.springCam;
			const camMoved = !!camWas && camWas !== cam;
			st.springCam = cam;
			for (const n of nodes) {
				const p = proj.get(n.id);
				if (!p) continue;
				if (camMoved) {
					const w = world.get(n.id), sp0 = springs.current.get(n.id);
					if (w && sp0) { const was = project(w, camWas!, W, H); sp0.x += p.x - was.x; sp0.y += p.y - was.y; }
				}
				let tx = p.x, ty = p.y;
				// Not revealed yet (waiting its turn in the layer): it stays tucked in
				// its parent rather than flying out with the rest.
				if ((shown.get(n.id) ?? 1) < 0.03 && n.parent) {
					const ps = springs.current.get(n.parent);
					if (ps) { tx = ps.x; ty = ps.y; }
				}
				// Hovering a node changes THAT node only (2026-11-26): neighbours no
				// longer lean toward it — other nodes moving under the pointer read as
				// the whole space reacting.
				let sp = springs.current.get(n.id);
				if (!sp) {
					// Born at its parent's spot (or its own when there is none / no motion).
					const from = !reduced && n.parent ? springs.current.get(n.parent) ?? proj.get(n.parent) : undefined;
					sp = { x: from ? from.x : tx, y: from ? from.y : ty, vx: 0, vy: 0 };
					springs.current.set(n.id, sp);
				}
				if (reduced) { sp.x = tx; sp.y = ty; sp.vx = sp.vy = 0; }
				else {
					// Calmer than before (2026-11-30: the unfold felt "too fast and
					// unnatural"): softer and better damped — a node glides out of its
					// parent and settles with a hint of give, no wobble.
					const k = n.depth <= 0 ? 170 : n.depth === 1 ? 120 : 85;
					const c = 2 * 0.82 * Math.sqrt(k);
					sp.vx += (k * (tx - sp.x) - c * sp.vx) * sec;
					sp.vy += (k * (ty - sp.y) - c * sp.vy) * sec;
					sp.x += sp.vx * sec; sp.y += sp.vy * sec;
				}
				proj.set(n.id, { ...p, x: sp.x, y: sp.y });
			}
			for (const n of nodes) {
				const hd = hiddenRef.current.get(n.id);
				let want = hd ? 0 : 1;
				let cur = shown.get(n.id);
				if (cur == null) cur = want;
				// Siblings leave their parent one after another (~70 ms apart, at most
				// ~0.8 s for a big family), not all at once.
				if (want === 1 && cur < 0.5 && !reduced) {
					let at = revealAt.get(n.id);
					if (at == null) { at = t + Math.min(800, (siblingIdx.get(n.id) ?? 0) * 70); revealAt.set(n.id, at); }
					if (t < at) want = 0;
				} else if (want === 0) revealAt.delete(n.id);
				if (reduced) cur = want;
				else {
					const layer = hd ?? (n.depth || 1);
					// Out: deeper layers lag (each ~110 ms behind). In: deeper layers lead.
					const tau = want > cur ? 320 + 40 * Math.min(4, layer) : 140 + 80 * Math.max(0, 4 - Math.min(4, layer));
					cur += (want - cur) * Math.min(1, st.dt / tau);
					if (Math.abs(want - cur) < 0.002) cur = want;
				}
				shown.set(n.id, cur);
			}
			drawStage(t, world, proj);
			for (const n of nodes) {
				const el = cardEls.current.get(n.id);
				const p = proj.get(n.id);
				if (!el || !p) continue;
				// Off screen by more than a panel's reach: nothing to see, so nothing is written until it comes back.
				if (motion && offScreen(p.x, p.y, 420, 320)) continue;
				const cue = depthCue(p.scale, cam.zoom);
				const dim = !!lit && !lit.has(n.id);
				const born = fadeByOrder && grow && !reduced ? Math.max(0, Math.min(1, (t - st.bornAt - (order?.get(n.id) ?? 0) * 70) / 380)) : 1;
				// The selected card comes forward larger (Novix grows the picked label);
				// everything off its path all but disappears.
				const pick = n.id === selected ? 1.15 : 1;
				// One size per kind (DOT_SIZE): depth moves a dot by ~5% at most, and the
				// box size never scales it (2026-11-27: "some dots are too big, some too
				// small"). Open cards keep a little more depth.
				const floor = el.dataset.full !== undefined ? 0.85 : 0.95;
				const size = Math.max(floor, Math.min(1, (p.scale / (FOCAL / DISTANCE)) * 0.9)) * pick;
				const out = shown.get(n.id) ?? 1;
				const drawn = size * (0.9 + 0.1 * born) * (0.35 + 0.65 * out);
				sizeOf.set(n.id, drawn);
				setS(el, "transform", `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%) scale(${drawn.toFixed(3)})`);
				// A node showing a panel stays solid: the depth fade made the panel
				// see-through, and links read through its text (2026-12-07).
				const solid = dotLabels.current.get(n.id)?.el.classList.contains("space3d-panel") && dotLabels.current.get(n.id)?.el.dataset.label === "shown";
				setS(el, "opacity", String(((dim ? 0.42 : lit ? Math.max(0.9, cue.alpha) : solid ? Math.max(0.97, cue.alpha) : cue.alpha) * born * out).toFixed(3)));
				// Tucked away under a fold: not a target.
				setS(el, "pointerEvents", out < 0.5 ? "none" : "auto");
				// The hovered node sits above every other open card: its card must never
				// have another node's dot on top of it, or that dot takes the pointer.
				// Nearer above farther — always a POSITIVE z: with the long camera
				// (DISTANCE 2900+) "3000 − depth" went negative for far nodes, which then
				// sat under the map's own background — no name on hover, no click (the
				// top of Quant's map, 2026-11-29).
				const back = Math.max(1, Math.min(4400, Math.round(3000 + (DISTANCE - p.depth) / 2)));
				setS(el, "zIndex", String(n.id === selected ? 6000 : n.id === hoveredRef.current ? 5800 : lit?.has(n.id) ? 5000 : el.dataset.full !== undefined ? 5500 : n.depth === 1 && n.kind === "experiment" ? 4500 : back));
				// (First-ring experiments carry an overview panel: it sits above plain
				// dots, so a version dot never lands on its text.)
				// No blur: it read as low contrast; off-path nodes just recede (18%).
				setS(el, "filter", "none");
				setS(el, "visibility", p.visible && out > 0.01 ? "visible" : "hidden");
			}
			// Labels are placed from each node's REST point (the bob is taken back out), so while only the ambient drift
			// moves them the placement can't change: redo it every ~130 ms, and every frame in the 1.2 s after any input,
			// selection or data change (2026-12-17: ~25% of the frame at idle).
			// Moving (a glide, a drag, hover): at most every 30 ms, so every other frame at 60 fps and every frame when frames
			// are slow already; resting: every ~130 ms.
			const busy = t - st.lastInput < 1200 || st.hover || st.drag || st.pinch || st.zoomGoal || st.camTarget;
			if (t - st.lastDeclutterAt > (busy ? 30 : 130)) { st.lastDeclutterAt = t; declutter(proj, t); }
			for (const e of edges) {
				const ln = edgeEls.current.get(e.id);
				const a = proj.get(e.source), b = proj.get(e.target);
				if (!ln || !a || !b) continue;
				// Both ends off the same side of the window: the link can't cross it.
				if (motion && ((a.x < -120 && b.x < -120) || (a.x > W + 120 && b.x > W + 120) || (a.y < -120 && b.y < -120) || (a.y > H + 120 && b.y > H + 120))) continue;
				// A tree branch at right angles, flat on the table (2026-12-07, operator:
				// "90 degree angles" → "need some perspective" → "just do flat"): each run
				// follows the table's columns or rows at the parent's height, projected,
				// so the links keep the table's perspective and never drop. Siblings turn
				// at the same place, so they share one trunk. The corners hang off the
				// parent's (sprung) dot as one rigid piece, so a pan or zoom can't shear
				// them; only the last run stretches to meet the child.
				// Since 2026-12-08 the runs vary (lib/space3d planRoutes): staggered
				// turns, and the outermost child may leave sideways or loop back
				// behind its parent; every corner is a soft arc of its own radius.
				const wa = world.get(e.source), wb = world.get(e.target);
				let route: Array<{ x: number; y: number }> = [a, b];
				const plan = routePlans.get(e.id);
				if (wa && wb && !e.cross) {
					const pts = plan ? branchRoute3D(wa, wb, plan) : elbowRoute3D(wa, wb, 0.2 * TREE_COL * TREE_X);
					const pa = project(wa, cam, W, H);
					route = pts.map((p, i) => {
						if (i === 0) return a;
						if (i === pts.length - 1) return b;
						const q = project(p, cam, W, H);
						return { x: a.x + (q.x - pa.x), y: a.y + (q.y - pa.y) };
					});
					// Children of one lane share their first corner: its radius is capped
					// by the lane's shortest sideways run (the same for each of them), so
					// their arcs coincide instead of fanning into near-misses.
					let r = (12 + 18 * (plan?.radius ?? 0.5)) * ui;
					if (plan?.kind === "elbow" && plan.shareDz > 0 && pts.length > 2) {
						const c = pts[1], q0 = project(c, cam, W, H), q1 = project({ ...c, z: c.z + Math.sign(wb.z - wa.z) * plan.shareDz }, cam, W, H);
						r = Math.min(r, 0.45 * Math.hypot(q1.x - q0.x, q1.y - q0.y));
					}
					route = roundCorners(route, r);
				}
				const d = polylinePath(route);
				const mid = midpointAlong(route), mx = mid.x, my = mid.y;
				const onPath = !!lit && lit.has(e.source) && lit.has(e.target);
				// The branch itself: a tapered, filled shape (thick at the parent, thin
				// at the child, each layer out thinner) in the branch's colour; dashed
				// links (suggestions) stay hairlines.
				if (!e.dashed) {
					const near = depthCue(Math.min(a.scale, b.scale), cam.zoom).near;
					const w0 = branchWidth(depthOf.get(e.source) ?? 1) * (e.quiet ? 0.35 : 1) * ui * (0.75 + 0.35 * near) * (onPath ? 1.2 : 1);
					setA(ln, "d", taperedRoute(route, w0, Math.max(1, w0 * 0.3)));
					const cls = ln.getAttribute("class") || "";
					let fill = fillOf.current.get(cls);
					// Read with no inline stroke (we set it to "none" below).
					if (!fill) { ln.style.stroke = ""; fill = getComputedStyle(ln).stroke || "currentColor"; fillOf.current.set(cls, fill); }
					if (ln.style.fill !== fill) { ln.style.fill = fill; ln.style.stroke = "none"; }
				} else setA(ln, "d", d);
				const born = fadeByOrder && grow && !reduced ? Math.max(0, Math.min(1, (t - st.bornAt - (order?.get(e.target) ?? 0) * 70 + 120) / 380)) : 1;
				const cue = depthCue(Math.min(a.scale, b.scale), cam.zoom);
				const out = Math.min(shown.get(e.target) ?? 1, shown.get(e.source) ?? 1);
				setS(ln, "opacity", String(((lit ? (onPath ? 1 : e.cross ? 0.1 : 0.3) : e.cross ? 0.45 : 0.55 + 0.4 * cue.near) * born * out).toFixed(3)));
				const sm = streamEls.current.get(e.id);
				// The flow runs down the branch's centre (on the selected path too).
				if (sm && motion && !onPath) setS(sm, "opacity", "0");
				else if (sm) { setA(sm, "d", d); setS(sm, "opacity", String(((lit ? (onPath ? 0.95 : 0.12) : 0.55 + 0.4 * cue.near) * born * out).toFixed(3))); sm.style.strokeWidth = ((1.4 + 0.7 * cue.near) * ui).toFixed(2); }
				if (e.dashed) ln.style.strokeWidth = ((onPath ? 2 : 1.1 + 0.6 * cue.near) * ui).toFixed(2);
				const halo = haloEls.current.get(e.id);
				if (halo) { setA(halo, "d", d); setS(halo, "opacity", String((0.55 * born).toFixed(3))); }
				const lb = labelEls.current.get(e.id);
				// The route's midpoint (by length) carries the label.
				if (lb) { setA(lb, "x", mx.toFixed(1)); setA(lb, "y", (my - 6).toFixed(1)); }
			}
			// The run leaves (about 180 transform writes a frame) fade out while the camera moves and back in when it settles;
			// fully faded, they are not touched at all.
			if (!(motion && st.leafFade === 0)) particles.forEach((pt, i) => {
				const c = particleEls.current[i];
				const w = world.get(pt.node);
				if (!c || !w) return;
				// A run dot wanders round its place on its own clock (three axes, three rates).
				const cl = pt.cloud;
				const off = cl ? {
					dx: cl.dx + cl.amp * Math.sin(t / cl.period + cl.phase),
					dy: cl.dy + cl.amp * 0.7 * Math.sin(t / (cl.period * 1.31) + cl.phase * 2),
					dz: cl.dz + cl.amp * Math.cos(t / (cl.period * 0.87) + cl.phase),
				} : pt;
				const q0 = project({ x: w.x + off.dx, y: w.y + off.dy, z: w.z + off.dz }, cam, W, H);
				// Ride the node's spring: offset by how far the node lags its target.
				const tgt = project(w, cam, W, H), now = proj.get(pt.node);
				const q = now ? { ...q0, x: q0.x + (now.x - tgt.x), y: q0.y + (now.y - tgt.y) } : q0;
				const cue = depthCue(q.scale, cam.zoom);
				const dimP = !!lit && !lit.has(pt.node);
				const bornP = fadeByOrder && grow && !reduced ? Math.max(0, Math.min(1, (t - st.bornAt - (order?.get(pt.node) ?? 0) * 70 - 300) / 500)) : 1;
				if (cl) {
					// A run is a small leaf: nearer ones larger and stronger, farther ones smaller and fainter (its
					// own depth, not its node's); each lies at its own angle and sways as it drifts; a live one
					// breathes; a failed one is an outline.
					const base = Math.min(5, Math.max(1.5, 3.2 * ui * q.scale / (FOCAL / DISTANCE)));
					const s = base * (pt.live ? 1 + 0.3 * (0.5 + 0.5 * Math.sin(t / 380 + cl.phase)) : 1);
					const a = (cl.tilt + (reduced ? 0 : cl.sway * Math.sin(t / (cl.period * 0.6) + cl.phase))) * 180 / Math.PI;
					setA(c, "transform", `translate(${q.x.toFixed(1)} ${q.y.toFixed(1)}) rotate(${a.toFixed(1)}) scale(${s.toFixed(2)})`);
					setS(c, "opacity", String((q.visible ? (dimP ? 0.06 : 0.35 + 0.55 * cue.near) * bornP * st.leafFade : 0).toFixed(3)));
					return;
				}
				setA(c, "cx", q.x.toFixed(1)); setA(c, "cy", q.y.toFixed(1));
				setA(c, "r", Math.min(1.6, Math.max(0.5, 0.9 * ui * q.scale / (FOCAL / DISTANCE))).toFixed(2));
				setS(c, "opacity", String((q.visible ? (dimP ? 0.03 : 0.16 + 0.38 * cue.near) * bornP : 0).toFixed(3)));
			});
		};
		// Labels never overprint (2026-11-28): each label's box — at its node's
		// REST point, grown by the band the node bobs through — is claimed most
		// important first (lib/space3d: labelRank, declutterLabels); a label that
		// would cross one already placed draws as a bare dot until hovered or
		// selected. Before, the boxes were shrunk to a thin core and decided at
		// the rest point only, so two neighbours bobbing out of phase overprinted.
		// The hovered node is NOT ranked up (hovering must not hide another's
		// label); its own hidden label peeks over the rest instead.
		type Item = LabelItem & { id: string; lab: { el: HTMLElement; m: LabelMetrics; mc?: LabelMetrics } | null; off: boolean; at: [number, number, number, number, number] };
		// The name-only fallbacks, one per panel node (see placeFallbacks).
		const compactItems = new Map<string, LabelItem & { id: string }>();
		const fallbacks: Array<LabelItem & { id: string }> = [];
		const compactShown = new Set<string>();
		const items = new Map<string, Item>();
		const list: Item[] = [];
		const grid = new BoxGrid();
		const env = { x: 0, y: 0 };
		const measure = (el: HTMLElement) => {
			const le = el.querySelector<HTMLElement>(".space3d-label");
			if (!le) return null;
			// A panel showing as its name alone ("compact") hides every line but the
			// first; measured like that it claimed one line and then drew the whole
			// panel over its neighbours (2026-12-14, qlab r184: two panels overlapping
			// after a refresh re-measured them). Measure the whole panel.
			const compactNow = le.dataset.label === "compact";
			if (compactNow) le.dataset.label = "hidden";
			const host = le.offsetParent as HTMLElement | null;
			const m: LabelMetrics = { dx: le.offsetLeft - (host?.offsetWidth ?? 0) / 2, dy: le.offsetTop - (host?.offsetHeight ?? 0) / 2, w: le.offsetWidth, h: le.offsetHeight };
			// A panel's fallback is its first line (the name), top-aligned where the
			// panel starts, so its box is the name's own size.
			const first = le.classList.contains("space3d-panel") ? le.firstElementChild as HTMLElement | null : null;
			// With a margin for its soft backing (3 px spread) and the keep-shrink of a
			// shown label, so a name never tucks under a neighbouring panel.
			const mc: LabelMetrics | undefined = first ? { dx: m.dx - 4, dy: m.dy - 5, w: first.offsetWidth + 16, h: first.offsetHeight + 12 } : undefined;
			if (compactNow) le.dataset.label = "compact";
			return { el: le, m, mc };
		};
		// Every drawn dot is claimed before any label (2026-12-07, operator: "optimize
		// the graph visual"): a name or panel that would cover ANOTHER node's dot
		// gives way exactly as it does for another name — dots sat on panel text
		// ("Forward test", "14 versions"). Only the dot's core is claimed, so a
		// node's own label, which starts just right of its dot, is never blocked.
		const dotPool: Box[] = [];
		const claims: Box[] = [];
		// Twice a second, a label whose text changed since it was measured (a
		// panel's counts arrive after the map: "Collecting results: 4 so far") is
		// measured again — its old box let a grown panel cover its neighbours.
		let sizeCheckAt = 0;
		const declutter = (proj: Map<string, ReturnType<typeof project>>, t: number) => {
			const cam0 = st.cam;
			const checkSizes = t - sizeCheckAt > 500;
			if (checkSizes) sizeCheckAt = t;
			list.length = 0;
			claims.length = 0;
			for (const r of reserved.current) claims.push(r);
			let nDots = 0;
			for (const n of nodes) {
				const pb = proj.get(n.id), el = cardEls.current.get(n.id);
				if (!pb?.visible || !el || (shown.get(n.id) ?? 1) < 0.5) continue;
				const o = bobOff.get(n.id);
				const x = o ? pb.x - o[0] : pb.x, y = o ? pb.y - o[1] : pb.y;
				const size = sizeOf.get(n.id) ?? 1;
				if (el.dataset.full === undefined) {
					const r = (el.offsetWidth / 2) * size * 0.7;
					const b = dotPool[nDots] ?? (dotPool[nDots] = [0, 0, 0, 0]);
					b[0] = x - r; b[1] = y - r; b[2] = x + r; b[3] = y + r;
					claims.push(b); nDots++;
				}
				let it = items.get(n.id);
				if (!it) {
					let mem = labelState.current.get(n.id);
					if (!mem) { mem = { shown: false, since: 0 }; labelState.current.set(n.id, mem); }
					it = { id: n.id, rank: 6, order: 0, box: [0, 0, 0, 0], mem, eligible: true, lab: null, off: false, at: [0, 0, 1, 0, 0] };
					items.set(n.id, it);
				}
				it.order = nodeIndex.get(n.id) ?? 0;
				// The selected workflow's "Add a workflow" leaf counts as on its path: it is the next thing to press
				// there, and the guide rings it (graph.add_workflow). Off the lit path its name was hidden, and the ring
				// circled an empty space (2026-12-20).
				const addHere = n.kind === "add" && !!selected && n.parent === selected;
				it.rank = labelRank(n.kind, n.depth, { selected: n.id === selected, onPath: !!lit?.has(n.id) || addHere });
				it.fixed = false; it.now = false; it.off = false; it.lab = null;
				if (el.dataset.full !== undefined) {
					// A card opened by HOVER sits on top (z) over an opaque face and
					// claims nothing: labels under it stay put, so the rest of the space
					// does not change under the pointer. Selected / path cards claim
					// their box; labels under those give way.
					if (n.id === hoveredRef.current && n.id !== selected && !lit?.has(n.id)) continue;
					const w = el.offsetWidth * size, h = el.offsetHeight * size;
					it.box[0] = x - w / 2; it.box[1] = y - h / 2; it.box[2] = x + w / 2; it.box[3] = y + h / 2;
					it.fixed = true;
					list.push(it);
					continue;
				}
				let lab = dotLabels.current.get(n.id);
				if (lab && checkSizes && lab.el.dataset.label !== "compact" && (lab.el.offsetWidth !== lab.m.w || lab.el.offsetHeight !== lab.m.h)) lab = undefined;
				if (!lab || !lab.m.w) {
					const got = measure(el);
					if (!got) continue;
					lab = got;
					dotLabels.current.set(n.id, lab);
				}
				// Versions are labelled too, but the ones at the back of the space
				// drop their label (depth of field) unless their experiment is in play.
				const inPlay = lit?.has(n.id) || (n.parent && selected === n.parent);
				const quiet = n.kind === "version" && !inPlay && depthCue(pb.scale, cam0.zoom).near < 0.35;
				const off = !!lit && !lit.has(n.id) && !addHere;
				// Always RIGHT of the dot — a label never changes side (moving to the
				// other side when blocked read as constant flipping).
				labelBox(it.box, x, y, lab.m, size, driftEnvelope(pb.scale, cam0.pitch, !!o, env));
				it.at[0] = x; it.at[1] = y; it.at[2] = size; it.at[3] = env.x; it.at[4] = env.y;
				it.eligible = !(quiet || off) && lab.m.w > 0;
				// Dimmed by a selection: at once. Under reduced motion nothing moves to
				// blink against, and the loop stops after a still frame — a delayed
				// change would never be applied (2026-11-27), so decide at once there.
				it.now = off || reduced;
				it.off = off;
				it.lab = lab;
				list.push(it);
			}
			declutterLabels(list, t, grid, claims);
			fallbacks.length = 0;
			for (const it of list) {
				if (!it.lab?.mc) continue;
				let mem = compactState.current.get(it.id);
				if (!mem) { mem = { shown: false, since: 0 }; compactState.current.set(it.id, mem); }
				let c = compactItems.get(it.id);
				if (!c) { c = { id: it.id, rank: 6, order: 0, box: [0, 0, 0, 0], mem, eligible: true }; compactItems.set(it.id, c); }
				// Only while the full panel is out; the moment it fits again, the
				// name-only form goes at once (never both).
				if (it.mem.shown) { settleLabel(mem, false, t, true); continue; }
				c.rank = it.rank; c.order = it.order; c.now = it.now; c.eligible = it.eligible;
				env.x = it.at[3]; env.y = it.at[4];
				labelBox(c.box, it.at[0], it.at[1], it.lab.mc, it.at[2], env);
				fallbacks.push(c);
			}
			placeFallbacks(fallbacks, t, grid);
			compactShown.clear();
			for (const c of fallbacks) if (c.mem.shown) compactShown.add(c.id);
			for (const it of list) {
				if (!it.lab) continue;
				const shown = it.mem.shown;
				// A name that lost its place still reads under the pointer: it peeks
				// on a card-coloured backing (claiming nothing). A panel that lost its
				// place but whose name fits shows the name alone ("compact"); hovering
				// it shows the whole panel.
				const compact = !shown && compactShown.has(it.id);
				const peek = !shown && !it.off && it.id === hoveredRef.current;
				setS(it.lab.el, "opacity", shown || compact || peek ? "" : "0");
				setA(it.lab.el, "data-label", shown ? "shown" : peek ? "peek" : compact ? "compact" : "hidden");
				// A shown label or panel is part of its node (hover/click); a hidden
				// one must not catch the pointer meant for what lies under it.
				setS(it.lab.el, "pointerEvents", (shown || compact) && !it.off ? "auto" : "none");
			}
		};
		kick.current = () => { if (!st.raf) st.raf = requestAnimationFrame(frame); };
		const onVis = () => { if (!document.hidden) kick.current(); };
		document.addEventListener("visibilitychange", onVis);
		// Replace any frame already queued: effects declared above this one (the
		// fly-to) run first in a commit and kick with the PREVIOUS loop, whose
		// closure holds the old selection — the dimming then lagged one click
		// behind (selecting dimmed nothing; closing dimmed everything).
		cancelAnimationFrame(st.raf); st.raf = 0;
		kick.current();
		return () => { cancelAnimationFrame(st.raf); st.raf = 0; document.removeEventListener("visibilitychange", onVis); };
	}, [pos, routePlans, nodes, nodeIndex, edges, lit, grow, reduced, order, selected, particles, phase, floor, dust]);

	// ── input ──────────────────────────────────────────────────────────────
	const touch = () => { s.current.lastInput = performance.now(); s.current.camTarget = null; s.current.zoomGoal = null; s.current.camVel = { ...ZERO_VEL }; kick.current(); };
	// Spring the camera toward `to` (yaw the short way round); keeps the
	// current velocity, so a second press while moving blends rather than jerks.
	function springTo(to: Camera) {
		const st = s.current;
		st.zoomGoal = null;
		st.camTarget = { ...to, yaw: nearestYaw(st.cam.yaw, to.yaw) };
		st.lastInput = performance.now();
		kick.current();
	}
	// Buttons and keys move by a step: spring to it, from wherever the camera is
	// already heading.
	const stepTo = (f: (c: Camera) => Camera) => {
		const st = s.current;
		const base = st.camTarget ?? st.cam;
		if (reduced) { st.cam = f(base); touch(); return; }
		springTo(f(base));
	};
	// Arrow keys: a sprung step, not a jump.
	const turn = (dyaw: number, dpitch: number) =>
		stepTo((c) => ({ ...c, yaw: c.yaw + dyaw, pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, c.pitch + dpitch)) }));
	// Zoom about a point on screen (the cursor; the centre for keys and buttons):
	// what's under it stays under it. The floor is below the overview's own
	// minZoom, so zooming out from a big app's overview never snaps inward.
	const zoomBy = (f: number, at?: { x: number; y: number }) => {
		const st = s.current, c = st.cam;
		const zoom = Math.max(0.25, Math.min(2.6, c.zoom * f)), k = zoom / c.zoom;
		const px = at?.x ?? st.W / 2, py = at?.y ?? st.H / 2;
		st.cam = { ...c, zoom, focusX: px - st.W / 2 - (px - st.W / 2 - c.focusX) * k, focusY: py - st.H / 2 - (py - st.H / 2 - c.focusY) * k };
		// In: hold still to read. Back out to the overview's zoom: turn again.
		if (f > 1) st.parked = true;
		else if (st.homeZoom && zoom <= st.homeZoom * 1.02) st.parked = false;
		touch();
	};
	// The wheel: move the zoom GOAL about the cursor; the frame loop glides the
	// camera there (reduced motion: at once).
	const wheelZoom = (f: number, at: { x: number; y: number }) => {
		const st = s.current;
		if (reduced) { zoomBy(f, at); return; }
		const from = st.zoomGoal?.zoom ?? st.cam.zoom;
		const zoom = Math.max(0.25, Math.min(2.6, from * f));
		st.camTarget = null; st.camVel = { ...ZERO_VEL };
		st.zoomGoal = { zoom, x: at.x, y: at.y };
		if (f > 1) st.parked = true;
		else if (st.homeZoom && zoom <= st.homeZoom * 1.02) st.parked = false;
		st.lastInput = performance.now();
		kick.current();
	};
	// Shift+arrows: a sprung move.
	const panStep = (dx: number, dy: number) => { s.current.parked = true; stepTo((c) => ({ ...c, focusX: c.focusX + dx, focusY: c.focusY + dy })); };
	// Zoom buttons and +/- keys: a sprung zoom about the centre.
	const zoomStep = (f: number) => {
		const st = s.current;
		if (f > 1) st.parked = true;
		stepTo((c) => {
			const zoom = Math.max(0.25, Math.min(2.6, c.zoom * f)), k = zoom / c.zoom;
			if (f < 1 && st.homeZoom && zoom <= st.homeZoom * 1.02) st.parked = false;
			return { ...c, zoom, focusX: c.focusX * k, focusY: c.focusY * k };
		});
	};
	const local = (e: { clientX: number; clientY: number }) => {
		const r = boxRef.current?.getBoundingClientRect();
		return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
	};
	const reset = () => {
		const st = s.current;
		const to = openOnApp(frameCamera(hullPts, HOME_CAM, st.W, st.H, boxAbove(HOME_BOX, st.H, insetRef.current, rightRef.current + homeLabelRoom(st.W))), st.W, st.H);
		st.homeZoom = to.zoom;
		st.parked = false;
		if (reduced) st.cam = to; else springTo(to);
		st.lastInput = performance.now();
		onSelect(null);
		kick.current();
	};
	// A node that appears while the detail panel is open (a version just made, a suggestion) must not land under the
	// panel: pan just far enough left to keep it inside the visible box. Only for nodes new since the last render, so
	// a camera the user placed is never fought.
	const seenIds = useRef<Set<string> | null>(null);
	useEffect(() => {
		const prev = seenIds.current;
		seenIds.current = new Set(nodes.map((n) => n.id));
		const st = s.current;
		if (!prev || !st.framed || !st.W || rightRef.current <= 0) return;
		const fresh = nodes.filter((n) => !prev.has(n.id)).map((n) => pos.get(n.id)).filter(Boolean) as NonNullable<ReturnType<typeof pos.get>>[];
		if (fresh.length) stepTo((c) => keepRightRoom(c, fresh, st.W, st.H, st.W - rightRef.current - homeLabelRoom(st.W)));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [nodes, pos]);
	// Drag turns the space; shift-drag, the right or middle button, or two
	// fingers move it (two fingers also pinch to zoom).
	const startPinch = () => {
		const st = s.current, [a, b] = [...st.pointers.values()];
		st.pinch = { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), fx: st.cam.focusX, fy: st.cam.focusY, zoom: st.cam.zoom };
	};
	const onPointerDown = (e: React.PointerEvent) => {
		if (e.button > 2) return;
		if (hint) { setHint(false); try { sessionStorage.setItem(HINT_KEY, "1"); } catch { /* private mode */ } }
		const st = s.current;
		if (e.pointerType === "touch") {
			st.pointers.set(e.pointerId, local(e));
			if (st.pointers.size === 2) {
				// The second finger turns a turn into a move: drop the drag, keep the click suppressed.
				if (st.drag) st.drag.moved = true;
				st.drag = null;
				(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
				startPinch();
				return;
			}
			if (st.pointers.size > 2) return;
		}
		const c = st.cam;
		// Drag moves the tree like a map; right-drag or shift-drag tilts and turns it.
		st.drag = { x: e.clientX, y: e.clientY, yaw: c.yaw, pitch: c.pitch, fx: c.focusX, fy: c.focusY, pan: !(e.button === 2 || e.shiftKey), moved: false };
	};
	const onPointerMove = (e: React.PointerEvent) => {
		const st = s.current;
		if (e.pointerType === "mouse") st.lastPointerMove = performance.now();
		if (st.pointers.has(e.pointerId)) st.pointers.set(e.pointerId, local(e));
		if (st.pinch && st.pointers.size >= 2) {
			const [a, b] = [...st.pointers.values()], p = st.pinch;
			const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
			const zoom = Math.max(0.25, Math.min(2.6, p.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / p.dist))), k = zoom / p.zoom;
			// Moved by the midpoint, scaled about it.
			st.cam = { ...st.cam, zoom, focusX: mx - st.W / 2 - (p.mx - st.W / 2 - p.fx) * k, focusY: my - st.H / 2 - (p.my - st.H / 2 - p.fy) * k };
			st.parked = true;
			touch();
			return;
		}
		const d = st.drag;
		if (!d) return;
		const dx = e.clientX - d.x, dy = e.clientY - d.y;
		if (!d.moved && Math.hypot(dx, dy) < 5) return;
		if (!d.moved) { d.moved = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setPanning(d.pan); }
		if (d.pan) st.parked = true;
		st.cam = d.pan
			? { ...st.cam, focusX: d.fx + dx, focusY: d.fy + dy }
			: { ...st.cam, yaw: d.yaw + dx * 0.006, pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, d.pitch + dy * 0.004)) };
		touch();
	};
	const endDrag = (e?: React.PointerEvent) => {
		const st = s.current;
		if (e) st.pointers.delete(e.pointerId);
		if (st.pinch) {
			if (st.pointers.size < 2) {
				st.pinch = null;
				suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0);
			}
			touch();
			return;
		}
		setPanning(false);
		const d = st.drag;
		st.drag = null;
		// A drag that moved must not also click the card it started on.
		if (d?.moved) { suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0); }
		touch();
	};
	const suppressClick = useRef(false);
	useEffect(() => {
		const el = boxRef.current;
		if (!el) return;
		// The wheel zooms about the cursor, with or without ctrl (2026-11-27:
		// "mouse wheel, when not pressing ctrl, should be zoom"); a trackpad pinch
		// arrives as ctrl+wheel and zooms too. Moving: drag with both buttons, the
		// right button or shift, or two fingers on a touch screen.
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * s.current.H : e.deltaY;
			wheelZoom(Math.exp(-Math.max(-240, Math.min(240, dy)) * 0.0022), local(e));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	});
	const onKeyDown = (e: React.KeyboardEvent) => {
		if (e.target !== e.currentTarget) return; // cards handle their own keys
		const k = e.key;
		// Arrows move the map; shift + arrows tilt and turn it.
		if (!e.shiftKey && k.startsWith("Arrow")) panStep(k === "ArrowLeft" ? 80 : k === "ArrowRight" ? -80 : 0, k === "ArrowUp" ? 80 : k === "ArrowDown" ? -80 : 0);
		else if (k === "ArrowLeft") turn(-0.2, 0); else if (k === "ArrowRight") turn(0.2, 0);
		else if (k === "ArrowUp") turn(0, -0.12); else if (k === "ArrowDown") turn(0, 0.12);
		else if (k === "+" || k === "=") zoomStep(1.2); else if (k === "-") zoomStep(1 / 1.2);
		else if (k === "0") reset(); else if (k === "Escape") onSelect(null);
		else return;
		e.preventDefault();
	};

	// The reserved corners change with the hint and the "Paused" chip.
	// The how-to line sits left of the corner controls, or under them when they leave it too little room (2026-12-20,
	// 390 px phone: the controls row with "Tilted / Flat" is ~280 px wide and the line ran under it — it reserved a
	// fixed 160 px). Measured, so extra controls and their labels move it too.
	const [hintPlace, setHintPlace] = useState<{ right: number } | { top: number }>({ right: 160 });
	useLayoutEffect(() => {
		const ctl = controlsEl.current, box = ctl?.parentElement;
		if (!hint || !ctl || !box || typeof ResizeObserver === "undefined") return;
		const place = () => {
			const right = ctl.offsetWidth + 16;
			const next = box.clientWidth - right - 8 >= 200 ? { right } : { top: ctl.offsetTop + ctl.offsetHeight + 6 };
			setHintPlace((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
		};
		place();
		const ro = new ResizeObserver(place);
		ro.observe(ctl); ro.observe(box);
		return () => ro.disconnect();
	}, [hint]);
	useLayoutEffect(() => { measureReserved(); kick.current(); }, [hint, parkedUi, hintPlace]);

	// Re-render cards when selection changes (their content shows it).
	useEffect(() => { force((x) => x + 1); }, [selected]);

	return (
		<div
			ref={boxRef}
			role="group"
			aria-label="Research map, a tree in 3D. Drag or drag two fingers to move it; scroll the mouse wheel or pinch to zoom; right-drag or shift-drag to tilt it. Arrow keys move it, shift plus arrows tilt it."
			tabIndex={0}
			onKeyDown={onKeyDown}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
			// Right-drag moves the space; it must not open the browser menu.
			onContextMenu={(e) => e.preventDefault()}
			onPointerEnter={() => { s.current.hover = true; s.current.lastPointerMove = performance.now(); }}
			onPointerLeave={() => { s.current.hover = false; s.current.lastInput = performance.now(); kick.current(); }}
			onClick={(e) => { if (e.target === e.currentTarget && !suppressClick.current) onSelect(null); }}
			className={`space3d relative overflow-hidden rounded-xl border border-ink-200 select-none touch-none ${panning ? "cursor-move" : "cursor-default active:cursor-move"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}
			style={{ height }}
		>
			<canvas ref={stageEl} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden />
			{/* Palette probe: the stage canvas reads its colours from these classes once. */}
			<svg ref={colorProbe} className="absolute w-0 h-0 overflow-hidden" aria-hidden>
				<stop className="space3d-floor-core" /><stop className="space3d-floor-mid" /><stop className="space3d-floor-edge" />
				<stop className="space3d-shadow-core" /><stop className="space3d-shadow-edge" />
				<path className="stroke-ink-400" /><path className="stroke-plum-300" />
			</svg>
			<svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden>
				{edges.map((e) => {
					// The "+" leaf's edge (withAddLeaf, "add:<parent>") is a faint dashed
					// line even on the selected path: it offers a place, it is not a
					// branch, and the path's bright flow would make it the loudest
					// line on screen (2026-12-03: "the '+' node should be dimming").
					const leaf = e.target.startsWith("add:");
					const onPath = !leaf && !!lit && lit.has(e.source) && lit.has(e.target);
					return (
						<g key={e.id}>
							{onPath && !e.cross && (
								<path ref={(el) => { if (el) haloEls.current.set(e.id, el); else haloEls.current.delete(e.id); }}
									className="stroke-plum-200" fill="none" strokeWidth={6} strokeLinecap="round" />
							)}
							<path
								ref={(el) => { if (el) edgeEls.current.set(e.id, el); else edgeEls.current.delete(e.id); }}
								className={cn(leaf ? "stroke-ink-300 space3d-edge-dashed opacity-60" : onPath && !e.cross ? "stroke-plum-600 space3d-edge-flow" : e.dashed ? "stroke-ink-500 space3d-edge-dashed" : (edgeClass?.(e) ?? "stroke-plum-400"))}
								fill="none"
								strokeWidth={onPath ? 1.75 : 1}
								strokeLinecap="round"
							/>
							{/* The stream: light flowing parent → child, one wave after another
							    down the tree (delayed by the child's depth). */}
							{!e.dashed && (
								<path ref={(el) => { if (el) streamEls.current.set(e.id, el); else streamEls.current.delete(e.id); }}
									className={cn("space3d-edge-stream", edgeClass?.(e) ?? "stroke-plum-300")} fill="none" strokeLinecap="round"
									data-edge={e.id} data-source={e.source} data-route={routePlans.get(e.id)?.kind}
									style={{ opacity: 0, animationDelay: `${-((depthOf.get(e.target) ?? 1) * 0.45).toFixed(2)}s` }} />
							)}
							{onPath && e.label && (
								<text ref={(el) => { if (el) labelEls.current.set(e.id, el); else labelEls.current.delete(e.id); }}
									textAnchor="middle" className="fill-ink-700 text-nano font-medium">{e.label}</text>
							)}
						</g>
					);
				})}
				{particles.map((pt, i) => pt.cloud ? (
					<path key={`${pt.node}:${i}`} ref={(el) => { particleEls.current[i] = el; }} d={RUN_LEAF_PATH} className={pt.className}
						vectorEffect={pt.hollow ? "non-scaling-stroke" : undefined} strokeWidth={pt.hollow ? 0.9 : undefined} style={{ opacity: 0 }} />
				) : (
					<circle key={`${pt.node}:${i}`} ref={(el) => { particleEls.current[i] = el; }} className={pt.className} style={{ opacity: 0 }} />
				))}
			</svg>
			{nodes.map((n) => {
				const sel = selected === n.id;
				const dim = !!lit && !lit.has(n.id);
				// Only the selected node (and the one under the pointer) opens into a
				// card: the rest of its path stays as lit dots — the detail panel says
				// the rest, and a column of cards on a short path piled up.
				// With the detail panel open (insetRight) even the selected node stays a
				// dot, its label a bordered pill (Novix's picked label).
				// Hover opens a node's card only where the dot has nothing more to
				// show; a node with an overview panel stays put and lights up instead
				// (swapping the panel for a card moved what was under the pointer).
				const full = !!renderCard && (!renderDot || (hovered === n.id && (hoverCard?.(n) ?? true)) || (n.id === selected && !insetRight));
				return (
					<div
						key={n.id}
						ref={(el) => { if (el) cardEls.current.set(n.id, el); else cardEls.current.delete(n.id); }}
						data-kind={n.kind}
						data-dim={dim ? "" : undefined}
						data-full={full ? "" : undefined}
						data-side={leftSide.has(n.id) ? "left" : undefined}
						className="absolute left-0 top-0 will-change-transform"
						style={{ opacity: 0 }}
						onPointerEnter={() => enterNode(n.id)}
						onPointerLeave={() => leaveNode(n.id)}
					>
						<button
							type="button"
							aria-pressed={sel}
							aria-label={describe(n)}
							onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) { s.current.kbFocus = true; setHovered(n.id); } }}
							onBlur={() => { s.current.kbFocus = false; setHovered((h) => (h === n.id ? null : h)); }}
							onClick={(e) => { e.stopPropagation(); if (suppressClick.current) return; onSelect(sel && !e.shiftKey && n.id !== reselect ? null : n.id, e.shiftKey); }}
							className="block text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-plum-400 rounded-xl"
						>
							{/* Both stay in the DOM and only their visibility flips: swapping the
							    element under the pointer between press and release (hover opens the
							    card) swallowed the click — on touch, every tap. */}
							{renderDot && <span className={full ? "hidden" : "block"}>{renderDot(n)}</span>}
							<span className={full ? "block space3d-card-in" : "hidden"}>{full && renderCard ? renderCard(n, { selected: sel, dim }) : null}</span>
						</button>
						{/* Fold / unfold what hangs off this node: "+N" while folded, "−" on hover. */}
						{n.depth > 0 && (kidsOf.get(n.id)?.some((x) => !x.startsWith("add:")) ?? false) && (() => {
							// The "+" leaf is not something to fold away, and not counted.
							const k = kidsOf.get(n.id)!.filter((x) => !x.startsWith("add:")).length;
							const folded = collapsed.has(n.id);
							return (
								<button type="button" data-map-control=""
									onPointerDown={(e) => e.stopPropagation()}
									onClick={(e) => { e.stopPropagation(); toggleFold(n.id); }}
									aria-expanded={!folded}
									aria-label={folded ? `Unfold the ${k} under it` : `Fold the ${k} under it`}
									title={folded ? `Unfold the ${k} under it` : "Fold what's under it"}
									className={cn(
										"absolute left-1/2 top-full -translate-x-1/2 mt-0.5 h-4 min-w-[1rem] rounded-full border px-1 text-nano font-medium leading-none tabular-nums transition-colors",
										folded ? "border-plum-300 bg-plum-50 text-plum-800 hover:bg-plum-100" : "space3d-fold-open border-ink-200 bg-card text-ink-600 hover:text-ink-900",
									)}>
									{folded ? `+${k}` : "−"}
								</button>
							);
						})()}
					</div>
				);
			})}
			<div ref={controlsEl} className="absolute right-2 top-2 flex items-center gap-1 z-[6000]" onPointerDown={(e) => e.stopPropagation()}>
				{extraControls}
				<CtlButton label="Zoom in" onClick={() => zoomStep(1.2)}><Plus className="w-3.5 h-3.5" /></CtlButton>
				<CtlButton label="Zoom out" onClick={() => zoomStep(1 / 1.2)}><Minus className="w-3.5 h-3.5" /></CtlButton>
				<CtlButton label="Back to the start" onClick={reset}><RotateCcw className="w-3.5 h-3.5" /></CtlButton>
				{legend}
				<MouseHelp words={words} />
			</div>
			{/* How to use it — until the first time you do. */}
			{/* On a card-coloured backing, and no label sits under it (reserved). */}
			{hint && (
				<div ref={hintEl} style={"right" in hintPlace ? { right: hintPlace.right, top: 8 } : { right: 8, top: hintPlace.top }} data-map-hint
					className="absolute left-2 z-[6000] w-fit rounded-md bg-card/90 px-1.5 py-0.5 text-nano text-ink-600 pointer-events-none transition-opacity">
					{mapHintWords(coarsePointer())}
				</div>
			)}
		</div>
	);
}

/** A touch screen (no hover, a finger for a pointer): the hint says touch gestures there. */
function coarsePointer(): boolean {
	try { return window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches; } catch { return false; }
}

function CtlButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
	return (
		<button type="button" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(); }}
			className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-ink-200 bg-card/90 text-ink-700 hover:text-ink-900 hover:border-ink-300 shadow-e1">
			{children}
		</button>
	);
}
