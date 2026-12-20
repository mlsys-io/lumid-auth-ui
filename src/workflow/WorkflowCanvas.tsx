// WorkflowCanvas — one canvas for every dialect.
//
// Controlled and stateless with respect to the graph: it renders what it is
// given and reports intent. Increment 1 ships the read-only modes (view / run /
// showcase); `edit` lands with the inspector and brings onEdit with it.
//
// Modes, spelled out so nobody has to guess:
//
//                    view      edit      run       showcase
//   draggable        no        yes       no        no
//   connectable      no        yes       no        no
//   zoomOnScroll     NO        yes       NO        no
//   panOnDrag        yes       yes       yes       no
//   minimap          >12       yes       >12       no
//   controls         yes       yes       yes       no
//
// zoomOnScroll is off in view/run on purpose. A canvas embedded in a scrolling
// page that eats the wheel is the worst default React Flow has; edit mode is
// full-bleed, so there it owns the wheel.

import { useEffect, useMemo, useRef, useState } from "react";
import {
	Background, BackgroundVariant, MiniMap, ReactFlow, ReactFlowProvider,
	type Connection, type Edge, type Node, type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { WfNodeCard, type WfCardData } from "./nodes/WfNodeCard";
import { WfEdge } from "./nodes/WfEdge";
import { StageBand, StageLabel } from "./nodes/StageBand";
import { CanvasControls, DiagnosticsStrip } from "./nodes/CanvasChrome";
import { CONTROLS_ROOM, READABLE_ZOOM, TOP_PIN, verticalZoom } from "@/lib/canvas-frame";
import { NodeHoverCard, type HoverAt } from "./nodes/NodeHoverCard";
import { isPill, layoutGraph, layoutKey, LAYOUT_GEOMETRY } from "./layout";
import { applyOverlay, type WfEdit, type WfNode, type WfOverlay, type WfRun, type WorkflowGraph } from "./model";
import { ACCENT, CANVAS_DOT, EDGE_LABEL, accentOf, edgeDash, edgeStroke, edgeWidth } from "./theme";

export type CanvasMode = "view" | "edit" | "run" | "showcase";

export interface WorkflowCanvasProps {
	graph: WorkflowGraph;
	/** Run state, keyed by node id. Applied on top of the parsed graph. */
	overlay?: WfOverlay;
	mode?: CanvasMode;
	density?: "comfortable" | "compact";
	/** Explicit height; otherwise derived from the laid-out content. */
	height?: number | string;
	selection?: string | null;
	onSelectionChange?: (id: string | null) => void;
	onNodeDoubleClick?: (node: WfNode) => void;
	chrome?: { minimap?: boolean; controls?: boolean; background?: boolean; diagnostics?: boolean };
	className?: string;
	emptyState?: React.ReactNode;
	/**
	 * Edit mode only. The canvas NEVER mutates anything itself — it reports
	 * intent and the caller applies it to the document, which is what keeps the
	 * document the single source of truth.
	 */
	onEdit?: (edit: WfEdit) => void;
	/** Adapter-supplied. False for xpio, whose contract has no drawable edge. */
	canConnect?: boolean;
	/** Edit mode: "+" on an edge inserts a step there; "+" after the last step adds the next. */
	onInsertBetween?: (edgeId: string) => void;
	onAppend?: (nodeId: string) => void;
	/** What each step did on a run shown on the canvas (Try it): summary / error / duration. */
	runs?: Record<string, WfRun>;
	/** Dim what isn't next to the selected node (default). Off where a click
	 *  only opens a panel — fading the rest read as "those are disabled". */
	focusDim?: boolean;
	/** Clicking the selected node again deselects it (default). Off in an editor,
	 *  where a second click on the node being edited closed its panel. */
	toggleSelect?: boolean;
}

/** A step of a Studio workflow's own graph (lib/workflow-dag), not Data/Inputs/Measure. */
const isStudioStep = (n: WfNode) => n.kind.family === "lumid" && ["service", "op", "python", "graph", "workflow", "steps"].includes(n.kind.role);

const nodeTypes = { wf: WfNodeCard, band: StageBand, bandlabel: StageLabel };
const edgeTypes = { wf: WfEdge };

function WorkflowCanvasInner({
	graph, overlay, mode = "view", density = "comfortable", height: heightProp,
	selection, onSelectionChange, onNodeDoubleClick, chrome, className, emptyState,
	onEdit, canConnect = false, onInsertBetween, onAppend, runs, focusDim = true, toggleSelect = true,
}: WorkflowCanvasProps) {
	const showcase = mode === "showcase";
	const editing = mode === "edit";
	const rf = useRef<ReactFlowInstance | null>(null);
	const wrap = useRef<HTMLDivElement | null>(null);
	// The node under the mouse and where it sits on screen: a card says what it is (NodeHoverCard).
	const [hoverAt, setHoverAt] = useState<HoverAt | null>(null);
	useEffect(() => {
		if (!hoverAt) return;
		const clear = () => setHoverAt(null);
		window.addEventListener("scroll", clear, true); window.addEventListener("wheel", clear, { passive: true });
		return () => { window.removeEventListener("scroll", clear, true); window.removeEventListener("wheel", clear); };
	}, [hoverAt]);
	const selectionRef = useRef(selection);
	selectionRef.current = selection;
	// Focus-by-dimming keys off SELECTION, not hover.
	//
	// It was hover, and that made the canvas flicker: every mouse move across the
	// graph changed the neighbourhood, which re-animated every node's opacity.
	// Measured while sweeping the cursor over three nodes — 27 distinct opacity
	// states and 24 of 70 samples caught mid-fade. The feature is worth keeping;
	// driving it from a pointer that moves continuously was not.
	//
	// Selection changes only on click, so the graph settles and stays settled.

	const g = useMemo(() => {
		const withStatus = applyOverlay(graph, overlay);
		if (!runs) return withStatus;
		return { ...withStatus, nodes: withStatus.nodes.map((n) => (runs[n.id] ? { ...n, run: { ...n.run, ...runs[n.id] } } : n)) };
	}, [graph, overlay, runs]);
	// A run is on the canvas: steps it hasn't reached are dimmed (Dify's 70%).
	const runShown = g.nodes.some((n) => n.status && n.status !== "pending" && n.status !== "declared");
	const hasOutgoing = useMemo(() => new Set(g.edges.filter((e) => e.rel === "data").map((e) => e.source)), [g.edges]);
	const vertical = g.direction === "TB";
	// The zoom pill sits over the canvas's bottom-left corner: a top-down graph is framed to end above it
	// (2026-12-20: it covered the onboarding chains' last stage, Analyze, at 1500 and 390 px).
	const bottomRoom = (chrome?.controls ?? !showcase) ? CONTROLS_ROOM : 0;

	// The memo key MUST be structural. Keying on the graph object re-runs dagre
	// whenever a parameter changes and slides nodes out from under the cursor.
	const key = layoutKey(g, { density });
	const laid = useMemo(
		() => layoutGraph(g, { density }),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[key],
	);

	const neighbourhood = useMemo(() => {
		if (!selection || !focusDim) return null;
		const keep = new Set<string>([selection]);
		for (const e of g.edges) {
			if (e.source === selection) keep.add(e.target);
			if (e.target === selection) keep.add(e.source);
		}
		return keep;
	}, [selection, g.edges, focusDim]);

	const nodes = useMemo<Node[]>(() => {
		const out: Node[] = [];

		// Bands first, so they land behind. zIndex is a NODE PROPERTY in v12 —
		// putting it in `style` is unreliable and fights the selection layer.
		for (const b of laid.bands) {
			out.push({
				id: `band:${b.key}`,
				type: "band",
				position: { x: b.x, y: b.y },
				data: { stage: b.key, label: b.label, width: b.width, height: b.height },
				draggable: false, selectable: false, zIndex: -1,
			});
			out.push({
				id: `bandlabel:${b.key}`,
				type: "bandlabel",
				position: { x: 2, y: b.y + b.height / 2 - 8 },
				data: { stage: b.key, label: b.label, width: LAYOUT_GEOMETRY.GUTTER },
				draggable: false, selectable: false, zIndex: 0,
			});
		}

		for (const n of g.nodes) {
			const p = laid.positions.get(n.id);
			if (!p) continue;
			out.push({
				id: n.id,
				type: "wf",
				position: { x: p.x, y: p.y },
				selected: selection === n.id,
				draggable: editing,
				connectable: editing && canConnect,
				selectable: !showcase,
				zIndex: 1,
				data: {
					node: n,
					density,
					...(g.meta?.tight && density === "compact" ? { width: p.width, wrap: true, pill: isPill(n) } : {}),
					direction: g.direction,
					dimmed: neighbourhood ? !neighbourhood.has(n.id) : false,
					interactive: !showcase,
					notReached: runShown && (!n.status || n.status === "pending"),
					// A Studio workflow step takes a "+" even with a child: it adds a branch (n8n's "what's next?").
					onAppend: editing && onAppend && n.outputs.length > 0 && (isStudioStep(n) || !hasOutgoing.has(n.id)) && !n.synthetic ? onAppend : undefined,
				} satisfies WfCardData,
			});
		}
		return out;
	}, [g.nodes, g.direction, laid, density, selection, showcase, neighbourhood, editing, canConnect, runShown, hasOutgoing, onAppend]);

	const edges = useMemo<Edge[]>(
		() => g.edges.map((e) => {
			const dim = neighbourhood ? !(neighbourhood.has(e.source) && neighbourhood.has(e.target)) : false;
			const stroke = edgeStroke(e.rel, e.status);
			return {
				id: e.id,
				source: e.source,
				target: e.target,
				// Soft curves with a "+" at the middle to insert a step (direction B,
				// 2026-11-30); low curvature keeps a fan-out tidy.
				type: "wf",
				data: {
					onInsert: editing && onInsertBetween && e.rel === "data" ? onInsertBetween : undefined,
					sourceLabel: g.nodes.find((x) => x.id === e.source)?.label,
					targetLabel: g.nodes.find((x) => x.id === e.target)?.label,
				},
				// Animate ONLY the in-edges of a running node. Animating the whole
				// graph says "everything is moving"; this points at where the run is.
				animated: e.status === "running",
				style: {
					stroke,
					strokeWidth: edgeWidth(e.rel, e.status),
					strokeDasharray: edgeDash(e.rel),
					opacity: dim ? 0.25 : 1,
					transition: "opacity 140ms ease",
				},
				label: e.label,
				labelStyle: { fontSize: 9, fill: EDGE_LABEL },
				labelBgStyle: { fill: "white", fillOpacity: 0.85 },
				labelBgPadding: [4, 2] as [number, number],
				labelBgBorderRadius: 4,
				// An `attach` edge is a plug-in relation, not flow — keep it under
				// the node layer so it reads as wiring rather than a pipeline.
				zIndex: e.rel === "attach" ? 0 : 1,
			};
		}),
		[g.edges, g.nodes, neighbourhood, editing, onInsertBetween],
	);

	// Refit when the canvas itself changes size. Without this, opening the
	// inspector narrows the pane and the right-hand nodes slide underneath it —
	// the graph looks truncated at exactly the moment the user asked to inspect
	// it. Debounced, because a drag-resize fires this continuously.
	useEffect(() => {
		const el = wrap.current;
		if (!el || showcase) return;
		let t: ReturnType<typeof setTimeout> | undefined;
		let first = true;
		const obs = new ResizeObserver(() => {
			// The observer fires once on attach; that pass is the initial layout,
			// which onInit has already framed.
			if (first) { first = false; return; }
			if (t) clearTimeout(t);
			t = setTimeout(() => {
				if (rf.current && wrap.current) frameGraph(rf.current, wrap.current, vertical, selectionRef.current, 200, bottomRoom);
			}, 120);
		});
		obs.observe(el);
		return () => { if (t) clearTimeout(t); obs.disconnect(); };
	}, [showcase, vertical, bottomRoom]);

	// Editing: a step added or removed re-frames the graph, so a new branch is
	// never left outside a narrow pane (2026-12-09, the step-graph editor).
	const stepCount = g.nodes.length;
	const counted = useRef(stepCount);
	useEffect(() => {
		if (!editing || counted.current === stepCount) return;
		counted.current = stepCount;
		const t = setTimeout(() => { if (rf.current && wrap.current) frameGraph(rf.current, wrap.current, vertical, selectionRef.current, 200, bottomRoom); }, 150);
		return () => clearTimeout(t);
	}, [editing, stepCount, vertical, bottomRoom]);

	// The selected step stays in view: a step added at the end, or picked in a
	// narrow pane beside the panel, is panned to (zoom kept) when it is off-screen.
	useEffect(() => {
		if (!selection || showcase) return;
		const t = setTimeout(() => {
			const inst = rf.current, el = wrap.current;
			const n = inst?.getInternalNode?.(selection);
			if (!inst || !el || !n) return;
			const { x, y, zoom } = inst.getViewport();
			const w = (n.measured?.width ?? 224), h = (n.measured?.height ?? 64);
			const px = n.internals.positionAbsolute.x * zoom + x, py = n.internals.positionAbsolute.y * zoom + y;
			const W = el.clientWidth, H = el.clientHeight;
			const inside = px >= 0 && py >= 0 && px + w * zoom <= W && py + h * zoom <= H;
			if (!inside) inst.setCenter(n.internals.positionAbsolute.x + w / 2, n.internals.positionAbsolute.y + h / 2, { zoom, duration: 250 });
		}, 400); // after the panel-open refit (120 ms debounce + 200 ms ease)
		return () => clearTimeout(t);
	}, [selection, showcase, g.nodes.length]);

	if (!g.nodes.length) return emptyState ?? null;

	const showMinimap = chrome?.minimap ?? (!showcase && g.nodes.length > 12);
	const showControls = chrome?.controls ?? !showcase;
	const showBackground = chrome?.background ?? true;
	const showDiagnostics = chrome?.diagnostics ?? (!showcase && g.diagnostics.length > 0);

	// Height tracks the laid-out content so fitView (capped at zoom 1) renders
	// nodes at native font size; long pipelines pan instead of shrinking.
	const height = heightProp ?? (showcase ? 200 : Math.min(Math.max(220, laid.contentH + 24), 760));

	return (
		<div ref={wrap} className={className ?? "rounded-xl border border-ink-200 bg-card"} style={{ height }}>
			<ReactFlow
				nodes={nodes}
				edges={edges}
				nodeTypes={nodeTypes}
				edgeTypes={edgeTypes}
				onInit={(i) => {
					rf.current = i;
					if (showcase) return;
					// Frame once every node has been MEASURED (up to ~20 frames): before that the bounds hold only the
					// nodes' top-left corners, so a top-down graph was centred half a node too far right and its widest
					// row (Data + Inputs) ran off the panel's right edge (2026-12-20, onboarding pass #8, the Act box).
					let tries = 0;
					const frame = () => {
						const ns = i.getNodes();
						if (ns.some((n) => !n.measured?.width) && tries++ < 20) { requestAnimationFrame(frame); return; }
						// A tall pipeline must be pinned to the TOP: fitView centres
						// both axes, which hides the first steps. Fit for the
						// horizontal centring and zoom, then override y.
						if (wrap.current) frameGraph(i, wrap.current, vertical, selectionRef.current, undefined, bottomRoom);
					};
					requestAnimationFrame(frame);
				}}
				fitView={showcase}
				// No zoom wall: zoom out far enough to see a big graph whole, in close
				// enough to read a node (React Flow's default stops at 0.5×–2×).
				minZoom={0.1}
				maxZoom={2.5}
				fitViewOptions={{ padding: showcase ? 0.1 : 0.12, maxZoom: 1, minZoom: showcase ? 0.2 : 0.4 }}
				proOptions={{ hideAttribution: true }}
				nodesDraggable={editing}
				nodesConnectable={editing && canConnect}
				elementsSelectable={!showcase}
				// THE WHEEL BELONGS TO THE PAGE. This was zoomOnScroll={editing},
				// justified as "edit mode is full-bleed so it owns the wheel" — but
				// the editor is a fixed-height box inside a scrolling page, so
				// scrolling past it rescaled the graph under the cursor and the page
				// never moved. That reads as the canvas flickering.
				//
				// preventScrolling={false} hands the wheel back; ctrl/cmd+wheel still
				// zooms, as does the controls pill, which is where zoom belongs for
				// an embedded canvas.
				zoomOnScroll={false}
				preventScrolling={false}
				// preventScrolling is only honoured on ONE of React Flow's two wheel
				// paths. With panOnScroll it installs createPanOnScrollHandler, which
				// never reads preventScrolling and always calls preventDefault +
				// stopImmediatePropagation — so view/run canvases ate the wheel and
				// the page under them would not scroll. Hence panOnScroll={false}
				// below: every mode now takes the zoom-on-scroll path, where
				// preventScrolling={false} returns without preventDefault.
				zoomOnDoubleClick={!showcase}
				// NEVER true: see the preventScrolling note above. Two-finger panning
				// is not worth a canvas that traps the page scroll. Pan by dragging
				// the pane; zoom with ctrl/cmd+wheel or the controls pill.
				panOnScroll={false}
				panOnDrag={!showcase}
				deleteKeyCode={editing ? ["Backspace", "Delete"] : null}
				onConnect={editing && canConnect && onEdit ? (c: Connection) => {
					if (!c.source || !c.target) return;
					onEdit({ t: "connect", source: c.source, target: c.target });
				} : undefined}
				onNodesDelete={editing && onEdit ? (deleted) => {
					for (const n of deleted) if (n.type === "wf") onEdit({ t: "removeNode", id: n.id });
				} : undefined}
				onEdgesDelete={editing && onEdit ? (deleted) => {
					for (const e of deleted) onEdit({ t: "disconnect", edge: e.id });
				} : undefined}
				onNodeClick={showcase ? undefined : (_e, n) => {
					if (n.type !== "wf") return;
					onSelectionChange?.(toggleSelect && selection === n.id ? null : n.id);
				}}
				onNodeDoubleClick={showcase ? undefined : (_e, n) => {
					const found = g.nodes.find((x) => x.id === n.id);
					if (found) onNodeDoubleClick?.(found);
				}}
				onPaneClick={showcase ? undefined : () => onSelectionChange?.(null)}
				onNodeMouseEnter={(_e, n) => {
					if (n.type !== "wf") return;
					const found = g.nodes.find((x) => x.id === n.id);
					const el = wrap.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`);
					if (found && el) setHoverAt({ node: found, rect: el.getBoundingClientRect(), bounds: wrap.current?.getBoundingClientRect() });
				}}
				onNodeMouseLeave={(_e, n) => setHoverAt((h) => (h?.node.id === n.id ? null : h))}
				onNodeDragStart={() => setHoverAt(null)}
				onMoveStart={() => setHoverAt(null)}
			>
				{showBackground && (
					<Background variant={BackgroundVariant.Dots} gap={16} size={1} color={CANVAS_DOT} />
				)}
				{/* Faint dots only (direction B, 2026-11-30): the graph-paper grid
				    competed with the cards. */}
				{showMinimap && (
					<MiniMap
						pannable
						zoomable
						className="!rounded-lg !border !border-ink-200 !bg-card/80 !backdrop-blur"
						maskColor="rgba(15, 23, 42, 0.06)"
						nodeColor={(n) => {
							const found = g.nodes.find((x) => x.id === n.id);
							return found ? ACCENT[accentOf(found.kind)] : "transparent";
						}}
					/>
				)}
				{showControls && <CanvasControls />}
				{showDiagnostics && <DiagnosticsStrip diagnostics={g.diagnostics} />}
			</ReactFlow>
			{hoverAt && <NodeHoverCard at={hoverAt} />}
		</div>
	);
}

/**
 * The provider is mounted here rather than by every caller, so `useReactFlow`
 * works inside the controls pill without each surface remembering to wrap.
 */
/**
 * Frame the graph so its steps can be READ (2026-12-01, seen live: beside the
 * step panel a 5-step pipeline fitted at 0.45× and no label was legible).
 * Fit the whole graph when that keeps zoom ≥ READABLE_ZOOM; otherwise hold that
 * zoom and frame the selected step, or the pipeline's start, and let the rest
 * pan — a map you move, not a picture you squint at. Vertical graphs keep
 * zoom 1 pinned to the top, as before.
 */
function frameGraph(inst: ReactFlowInstance, el: HTMLElement, vertical: boolean, selection: string | null | undefined, duration?: number, bottom = 0) {
	const opts = duration ? { duration } : undefined;
	if (vertical) {
		// Pinned to the TOP, centred, at the zoom that fits its width (never
		// under 0.6 — two branches side by side fit the editor's pane beside its
		// panel): a top-down pipeline wider than a narrow pane was cut at both
		// sides at a fixed 1×, and a short one floated mid-pane.
		const all = inst.getNodes();
		if (!all.length) return;
		const b = inst.getNodesBounds(all);
		const W = el.clientWidth;
		const z = verticalZoom(W, el.clientHeight, b, bottom);
		inst.setViewport({ x: W / 2 - (b.x + b.width / 2) * z, y: TOP_PIN - b.y * z, zoom: z }, opts);
		return;
	}
	const all = inst.getNodes();
	if (!all.length) return;
	const b = inst.getNodesBounds(all);
	const W = el.clientWidth, H = el.clientHeight, pad = 0.12;
	const fitZoom = Math.min(1, (W * (1 - 2 * pad)) / Math.max(1, b.width), (H * (1 - 2 * pad)) / Math.max(1, b.height));
	if (fitZoom >= READABLE_ZOOM) { inst.fitView({ padding: pad, minZoom: READABLE_ZOOM, maxZoom: 1, ...opts }); return; }
	const z = READABLE_ZOOM;
	const sel = selection ? inst.getInternalNode(selection) : undefined;
	const x = sel
		? W / 2 - (sel.internals.positionAbsolute.x + (sel.measured?.width ?? 224) / 2) * z
		: 24 - b.x * z;
	const y = b.height * z > H ? 16 - b.y * z : H / 2 - (b.y + b.height / 2) * z;
	inst.setViewport({ x, y, zoom: z }, opts);
}

export default function WorkflowCanvas(props: WorkflowCanvasProps) {
	return (
		<ReactFlowProvider>
			<WorkflowCanvasInner {...props} />
		</ReactFlowProvider>
	);
}
