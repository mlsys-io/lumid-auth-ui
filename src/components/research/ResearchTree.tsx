// ResearchTree — the research graph as a flat tree you move around like a map
// (2026-11-29, operator: "not the spinning galaxy research graph. It should be
// a clear tree structure, displayed as if scrolling a map, not spinning").
//
// The app sits on the left; workflows, then their experiments, then versions
// run in columns to the right (lib/research-tree: tidy-tree layout, tested).
// Nothing moves on its own: no turning, no drift, no springs.
//   - drag, or scroll / two-finger swipe, to move; ⌘/ctrl + scroll or pinch to
//     zoom; +/−, arrows, 0 and Esc on the keyboard; zoom and "show everything"
//     buttons;
//   - picking a node glides the map just enough to show its path beside the
//     panel, dims the rest and lights the path's edges;
//   - an experiment with many versions starts folded ("+12"); any node with
//     children folds or opens from the small button under its dot.
// Nodes are the same dots and labels the 3D space drew (ResearchMap renderDot),
// with the same hooks: .space3d root, [data-kind], [data-dim], aria-pressed,
// aria-label from describe — the e2e suites and CSS keep working.
//
// Pan and zoom write ONE transform to the layer directly (a ref, not state), so
// moving the map never re-renders the nodes.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LocateFixed, Maximize2, Minus, Plus } from "lucide-react";
import type { MapEdge, MapNode } from "@/lib/research-map";
import {
	ancestorsOf, childrenOf, defaultCollapsed, edgePath, focusView, frameBox, layoutTree, openingView, treeShapeKey, zoomAt,
	type View,
} from "@/lib/research-tree";
import { cn } from "@/lib/utils";

export interface ResearchTreeProps {
	nodes: MapNode[];
	edges: MapEdge[];
	/** The node: a dot with its name (ResearchMap). */
	renderDot: (n: MapNode) => ReactNode;
	/** Words for screen readers and the hover title. */
	describe: (n: MapNode) => string;
	/** A plain edge's stroke class (the colour of the workflow behind a branch). */
	edgeClass?: (e: MapEdge) => string | undefined;
	selected: string | null;
	/** `shift`: the click held ⇧ (the graph's "compare with" gesture). */
	onSelect: (id: string | null, shift?: boolean) => void;
	/** Drawn as selected on behalf of something inside it (a family while one
	 *  of its versions is open): clicking it opens it rather than clearing. */
	reselect?: string | null;
	/** Ids on the selected path; null when nothing is selected. */
	lit: Set<string> | null;
	/** First view this session: nodes appear in creation order. */
	grow: boolean;
	order?: Map<string, number>;
	height: number;
	/** Pixels covered on the right by the detail panel. */
	insetRight?: number;
}

const HINT_KEY = "research_tree_hint_seen_v1";
const DRAG_PX = 4;
const GLIDE = "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)";

export default function ResearchTree({ nodes, edges, renderDot, describe, edgeClass, selected, onSelect, reselect, lit, grow, order, height, insetRight = 0 }: ResearchTreeProps) {
	const box = useRef<HTMLDivElement>(null);
	const layer = useRef<HTMLDivElement>(null);
	const view = useRef<View>({ x: 0, y: 0, k: 1 });
	const size = useRef({ W: 0, H: 0 });
	// Moved or zoomed by hand: a refresh or resize must not snap it back.
	const parked = useRef(false);
	const suppressClick = useRef(false);
	const [hint, setHint] = useState(() => { try { return !sessionStorage.getItem(HINT_KEY); } catch { return false; } });
	const dismissHint = () => { if (!hint) return; setHint(false); try { sessionStorage.setItem(HINT_KEY, "1"); } catch { /* fine */ } };

	// ── folds ───────────────────────────────────────────────────────────────
	// The user's own folds win; otherwise big experiments start folded. The
	// selected node's ancestors are always open (you can't select what's hidden).
	const [userFold, setUserFold] = useState<Map<string, boolean>>(() => new Map());
	const kids = useMemo(() => childrenOf(nodes).kids, [nodes]);
	const collapsed = useMemo(() => {
		const c = defaultCollapsed(nodes);
		for (const [id, folded] of userFold) { if (folded) c.add(id); else c.delete(id); }
		if (selected) for (const a of ancestorsOf(nodes, selected)) c.delete(a);
		return c;
	}, [nodes, userFold, selected]);
	const toggleFold = useCallback((id: string) => {
		setUserFold((m) => new Map(m).set(id, !collapsed.has(id)));
	}, [collapsed]);

	// ── layout (keyed on shape: a refresh that changes nothing moves nothing) ──
	const shape = treeShapeKey(nodes, collapsed);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const lay = useMemo(() => layoutTree(nodes, collapsed), [shape]);

	// ── the view ────────────────────────────────────────────────────────────
	const apply = useCallback((v: View, glide = false) => {
		view.current = v;
		const el = layer.current;
		if (el) {
			el.style.transition = glide ? GLIDE : "none";
			el.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
		}
		const b = box.current;
		if (b) {
			// The dot grid moves with the map, so it reads as ground, not glass.
			b.style.setProperty("--grid-x", `${v.x}px`);
			b.style.setProperty("--grid-y", `${v.y}px`);
			b.style.setProperty("--grid-s", `${26 * v.k}px`);
		}
	}, []);
	// "Show everything": the whole tree, however small it gets.
	const showAll = useCallback((glide = false) => {
		const { W, H } = size.current;
		if (!W || !H) return;
		apply(frameBox({ x0: 0, y0: 0, x1: lay.width, y1: lay.height }, W, H, insetRight, 1), glide);
		parked.current = true;
	}, [apply, lay, insetRight]);
	// Where the map opens (and returns to on resize until moved): reading size,
	// from the app.
	const rootId = nodes.find((n) => n.kind === "app")?.id ?? nodes[0]?.id;
	const showStart = useCallback((glide = false) => {
		const { W, H } = size.current;
		if (!W || !H) return;
		apply(openingView(lay.width, lay.height, rootId ? lay.pos.get(rootId) : undefined, W, H, insetRight), glide);
		parked.current = false;
	}, [apply, lay, insetRight, rootId]);

	// Size: measure, and on the first measure (or while not parked) show everything.
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		const measure = () => {
			const r = el.getBoundingClientRect();
			const first = !size.current.W;
			size.current = { W: r.width, H: r.height };
			if (first || !parked.current) showStart(false);
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [showStart]);

	// Picking a node: glide just enough to show its path beside the panel.
	// Only a change of selection (or of the panel's width) moves the map.
	const litKey = lit ? [...lit].sort().join(",") : "";
	useEffect(() => {
		if (!selected) return;
		const { W, H } = size.current;
		if (!W || !H) return;
		const sel = lay.pos.get(selected);
		if (!sel) return;
		const v = view.current;
		// Already comfortably in view at reading size, clear of the panel? Leave the map be.
		const sx = v.x + sel.x * v.k, sy = v.y + sel.y * v.k;
		if (v.k >= 0.85 && sx > 60 && sx < (W - insetRight) * 0.6 && sy > 80 && sy < H - 80) return;
		apply(focusView(sel, v, W, H, insetRight), true);
		parked.current = true;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [selected, litKey, insetRight, shape]);

	// Wheel: move; with ⌘/ctrl (and trackpad pinch, which arrives as ctrl) zoom.
	useEffect(() => {
		const el = box.current;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			dismissHint();
			parked.current = true;
			const v = view.current;
			if (e.ctrlKey || e.metaKey) {
				const r = el.getBoundingClientRect();
				apply(zoomAt(v, Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top));
			} else {
				const line = e.deltaMode === 1 ? 16 : 1;
				apply({ ...v, x: v.x - e.deltaX * line, y: v.y - e.deltaY * line });
			}
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [apply, hint]);

	// Drag to move; two fingers to move and pinch.
	const pointers = useRef(new Map<number, { x: number; y: number }>());
	const drag = useRef<{ moved: boolean; sx: number; sy: number; pinch?: { d: number; cx: number; cy: number } } | null>(null);
	const onPointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0 && e.pointerType === "mouse") return;
		if ((e.target as HTMLElement).closest("[data-map-control]")) return;
		pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		drag.current = { moved: false, sx: e.clientX, sy: e.clientY };
		dismissHint();
	};
	const onPointerMove = (e: React.PointerEvent) => {
		const prev = pointers.current.get(e.pointerId);
		if (!prev || !drag.current) return;
		pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const pts = [...pointers.current.values()];
		const v = view.current;
		if (pts.length >= 2) {
			const [a, b] = pts;
			const d = Math.hypot(a.x - b.x, a.y - b.y);
			const r = box.current!.getBoundingClientRect();
			const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
			const p = drag.current.pinch;
			if (p) {
				const z = zoomAt(v, d / p.d, cx, cy);
				apply({ ...z, x: z.x + cx - p.cx, y: z.y + cy - p.cy });
			}
			drag.current.pinch = { d, cx, cy };
			drag.current.moved = true;
			parked.current = true;
			return;
		}
		if (!drag.current.moved && Math.hypot(e.clientX - drag.current.sx, e.clientY - drag.current.sy) < DRAG_PX) return;
		if (!drag.current.moved) {
			drag.current.moved = true;
			box.current?.setPointerCapture(e.pointerId);
		}
		parked.current = true;
		apply({ ...v, x: v.x + e.clientX - prev.x, y: v.y + e.clientY - prev.y });
	};
	const onPointerUp = (e: React.PointerEvent) => {
		pointers.current.delete(e.pointerId);
		if (drag.current?.moved) {
			// The click that ends a drag must not also select or deselect.
			suppressClick.current = true;
			window.setTimeout(() => { suppressClick.current = false; }, 0);
		}
		if (pointers.current.size === 0) drag.current = null;
		else if (drag.current) drag.current.pinch = undefined;
	};

	const zoomStep = (f: number) => {
		const { W, H } = size.current;
		parked.current = true;
		apply(zoomAt(view.current, f, (W - insetRight) / 2, H / 2), true);
	};
	const onKeyDown = (e: React.KeyboardEvent) => {
		const v = view.current;
		const step = e.shiftKey ? 240 : 80;
		const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
		if (moves[e.key] && e.target === e.currentTarget) {
			e.preventDefault();
			parked.current = true;
			apply({ ...v, x: v.x + moves[e.key][0], y: v.y + moves[e.key][1] }, true);
		} else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomStep(1.2); }
		else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomStep(1 / 1.2); }
		else if (e.key === "0") { e.preventDefault(); onSelect(null); showStart(true); }
		else if (e.key === "Escape" && selected) { onSelect(null); }
	};

	// Edges between drawn nodes; the path's own on top.
	const drawn = useMemo(() => edges.filter((e) => lay.visible.has(e.source) && lay.visible.has(e.target)), [edges, lay]);

	return (
		<div
			ref={box}
			tabIndex={0}
			role="group"
			aria-label="Research map. Drag or scroll to move, ctrl or command and scroll to zoom."
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onKeyDown={onKeyDown}
			onContextMenu={(e) => e.preventDefault()}
			onClick={(e) => {
				if (suppressClick.current) return;
				if (!(e.target as HTMLElement).closest("[data-kind],[data-map-control]")) onSelect(null);
			}}
			className="space3d research-tree relative overflow-hidden rounded-xl border border-ink-200 select-none touch-none cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
			style={{ height }}
		>
			<div ref={layer} className="research-tree-layer absolute left-0 top-0 origin-top-left" style={{ width: lay.width, height: lay.height }}>
				<svg className="absolute inset-0 overflow-visible pointer-events-none" width={lay.width} height={lay.height} aria-hidden>
					{drawn.map((e) => {
						const a = lay.pos.get(e.source), b = lay.pos.get(e.target);
						if (!a || !b) return null;
						const onPath = !!lit && lit.has(e.source) && lit.has(e.target);
						const d = edgePath(a, b);
						return (
							<g key={e.id} className={cn(lit && !onPath && "opacity-40")}>
								{onPath && <path d={d} className="stroke-plum-200" fill="none" strokeWidth={6} strokeLinecap="round" />}
								<path d={d} fill="none" strokeLinecap="round" strokeWidth={onPath ? 1.75 : 1.25}
									className={cn(onPath ? "stroke-plum-600 space3d-edge-flow" : e.dashed ? "stroke-ink-400 space3d-edge-dashed" : (edgeClass?.(e) ?? "stroke-plum-300"))} />
								{onPath && e.label && (
									<text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} textAnchor="middle" className="fill-ink-700 text-nano font-medium research-edge-label">{e.label}</text>
								)}
							</g>
						);
					})}
				</svg>
				{nodes.map((n) => {
					const p = lay.pos.get(n.id);
					if (!p) return null;
					const sel = selected === n.id;
					const dim = !!lit && !lit.has(n.id);
					const nKids = kids.get(n.id)?.length ?? 0;
					const folded = lay.hidden.get(n.id);
					const delay = grow ? Math.min(1400, (order?.get(n.id) ?? 0) * 35) : 0;
					return (
						<div
							key={n.id}
							data-kind={n.kind}
							data-dim={dim ? "" : undefined}
							className={cn("group absolute", grow && "research-tree-in")}
							style={{ left: p.x, top: p.y, transform: "translate(-50%, -50%)", animationDelay: grow ? `${delay}ms` : undefined }}
						>
							<button
								type="button"
								aria-pressed={sel}
								aria-label={describe(n)}
								title={describe(n)}
								onClick={(e) => {
									e.stopPropagation();
									if (suppressClick.current) return;
									onSelect(sel && !e.shiftKey && n.id !== reselect ? null : n.id, e.shiftKey);
								}}
								className="block text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-plum-400 rounded-xl"
							>
								{renderDot(n)}
							</button>
							{nKids > 0 && n.kind !== "app" && (
								<button
									type="button"
									data-map-control=""
									onClick={(e) => { e.stopPropagation(); toggleFold(n.id); }}
									aria-expanded={!folded}
									aria-label={folded ? `Show the ${folded} under it` : "Fold what's under it"}
									title={folded ? `Show the ${folded} under it` : "Fold"}
									className={cn(
										"absolute left-1/2 top-full -translate-x-1/2 mt-0.5 h-4 min-w-[1rem] rounded-full border px-1 text-nano font-medium leading-none tabular-nums",
										folded
											? "border-plum-300 bg-plum-50 text-plum-800 hover:bg-plum-100"
											: "border-ink-200 bg-card text-ink-600 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-ink-900",
									)}
								>
									{folded ? `+${folded}` : "−"}
								</button>
							)}
						</div>
					);
				})}
			</div>
			<div data-map-control="" className="absolute right-2 top-2 z-10 flex items-center gap-1">
				<CtlButton label="Zoom in" onClick={() => zoomStep(1.2)}><Plus className="w-3.5 h-3.5" /></CtlButton>
				<CtlButton label="Zoom out" onClick={() => zoomStep(1 / 1.2)}><Minus className="w-3.5 h-3.5" /></CtlButton>
				<CtlButton label="Back to the start" onClick={() => showStart(true)}><LocateFixed className="w-3.5 h-3.5" /></CtlButton>
				<CtlButton label="Show everything" onClick={() => showAll(true)}><Maximize2 className="w-3.5 h-3.5" /></CtlButton>
			</div>
			{hint && (
				<div className="absolute left-2 top-2 z-10 w-fit max-w-[calc(100%-8rem)] rounded-md bg-card/90 px-1.5 py-0.5 text-nano text-ink-600 pointer-events-none">
					Drag or scroll to move · {isMac() ? "⌘" : "Ctrl"} + scroll or pinch to zoom · click a dot to open it
				</div>
			)}
		</div>
	);
}

function isMac() {
	return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

function CtlButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
	return (
		<button type="button" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(); }}
			className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-ink-200 bg-card/90 text-ink-700 hover:text-ink-900 hover:border-ink-300 shadow-e1">
			{children}
		</button>
	);
}

