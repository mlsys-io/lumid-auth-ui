// research-tree — where each node of the research graph sits on a flat,
// left-to-right map (components/research/ResearchTree.tsx draws it).
//
// Replaced the rotating 3D space (2026-11-29, operator: "not the spinning
// galaxy — a clear tree, displayed as if scrolling a map"). The graph is
// already a tree (lib/research-map buildResearchTree: every node but the app
// has one parent), so the layout is the classic tidy tree:
//   - a node's column is its depth (app → workflows → experiments → versions);
//   - leaves stack top to bottom in the order the graph lists them;
//   - a parent sits at the middle of its first and last child.
// Collapsed nodes are leaves whose children are counted, not drawn.
// Pure and tested; the component only turns positions into pixels.

import type { MapNode } from "./research-map";

export interface TreePos { x: number; y: number }
export interface TreeLayout {
	pos: Map<string, TreePos>;
	/** Ids drawn (not inside a collapsed node). */
	visible: Set<string>;
	/** For a collapsed node: how many children it hides. */
	hidden: Map<string, number>;
	/** Content size in px (positions are dot centres, labels extend right). */
	width: number;
	height: number;
}

/** Column step: a dot, its label (≤ 13rem) and air before the next column. */
export const TREE_COL = 280;
/** Room the label to the right of the last column needs. */
export const TREE_LABEL_W = 240;
export const TREE_PAD = 28;

/** Vertical room per node, by kind: a workflow carries a three-line panel. */
export function rowHeight(kind: MapNode["kind"]): number {
	switch (kind) {
		case "app": return 72;
		case "workflow": return 64;
		case "node": case "experiment": case "family": return 44;
		default: return 36;
	}
}

/** Children of each node, in the order the graph lists them; and the roots. */
export function childrenOf(nodes: MapNode[]): { kids: Map<string, string[]>; roots: string[] } {
	const ids = new Set(nodes.map((n) => n.id));
	const kids = new Map<string, string[]>();
	const roots: string[] = [];
	for (const n of nodes) {
		if (n.parent && ids.has(n.parent) && n.parent !== n.id) {
			const l = kids.get(n.parent);
			if (l) l.push(n.id); else kids.set(n.parent, [n.id]);
		} else roots.push(n.id);
	}
	return { kids, roots };
}

/** Nodes that start folded: an experiment (or family) with more than `max`
 *  versions under it — twelve near-identical rows bury the rest of the map. */
export function defaultCollapsed(nodes: MapNode[], max = 8): Set<string> {
	const { kids } = childrenOf(nodes);
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const out = new Set<string>();
	for (const [id, ks] of kids) {
		const k = byId.get(id)?.kind;
		if ((k === "experiment" || k === "family") && ks.length > max) out.add(id);
	}
	return out;
}

/** The ancestors of `id` (not itself), nearest first. */
export function ancestorsOf(nodes: MapNode[], id: string): string[] {
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const out: string[] = [];
	const seen = new Set<string>([id]);
	for (let cur = byId.get(id)?.parent; cur && !seen.has(cur); cur = byId.get(cur)?.parent) {
		out.push(cur); seen.add(cur);
	}
	return out;
}

export function layoutTree(nodes: MapNode[], collapsed: Set<string> = new Set(), rowH: (k: MapNode["kind"]) => number = rowHeight): TreeLayout {
	const { kids, roots } = childrenOf(nodes);
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const pos = new Map<string, TreePos>();
	const visible = new Set<string>();
	const hidden = new Map<string, number>();
	let cursor = TREE_PAD;
	let maxDepth = 0;
	// Iterative post-order (deep graphs must not blow the stack).
	const place = (rootId: string) => {
		const stack: Array<{ id: string; depth: number; done: boolean }> = [{ id: rootId, depth: 0, done: false }];
		const seen = new Set<string>();
		while (stack.length) {
			const top = stack.pop()!;
			const ks = kids.get(top.id) ?? [];
			const open = ks.length > 0 && !collapsed.has(top.id);
			if (!top.done) {
				if (seen.has(top.id)) continue;
				seen.add(top.id);
				visible.add(top.id);
				maxDepth = Math.max(maxDepth, top.depth);
				if (ks.length && collapsed.has(top.id)) hidden.set(top.id, ks.length);
				if (open) {
					stack.push({ ...top, done: true });
					for (let i = ks.length - 1; i >= 0; i--) stack.push({ id: ks[i], depth: top.depth + 1, done: false });
					continue;
				}
				// A leaf (or folded node) takes the next row.
				const h = rowH(byId.get(top.id)?.kind ?? "version");
				pos.set(top.id, { x: TREE_PAD + top.depth * TREE_COL, y: cursor + h / 2 });
				cursor += h;
				continue;
			}
			// Parent: the middle of its first and last drawn child.
			const placed = ks.map((k) => pos.get(k)).filter((p): p is TreePos => !!p);
			const y = placed.length ? (placed[0].y + placed[placed.length - 1].y) / 2 : cursor;
			pos.set(top.id, { x: TREE_PAD + top.depth * TREE_COL, y });
		}
	};
	for (const r of roots) place(r);
	return { pos, visible, hidden, width: TREE_PAD * 2 + maxDepth * TREE_COL + TREE_LABEL_W, height: cursor + TREE_PAD };
}

/** What the layout depends on: ids, parents and folds — not the objects, which
 *  every refresh rebuilds. Equal keys mean nothing moves. */
export function treeShapeKey(nodes: MapNode[], collapsed: Set<string>): string {
	return nodes.map((n) => `${n.id}<${n.parent ?? ""}`).join("|") + "#" + [...collapsed].sort().join(",");
}

export interface View { x: number; y: number; k: number }
export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 1.6;
export const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** The view that shows box (content px) inside a W×H viewport, never zoomed
 *  past `maxK`, centred. `insetRight` px on the right are covered (the panel). */
export function frameBox(box: { x0: number; y0: number; x1: number; y1: number }, W: number, H: number, insetRight = 0, maxK = 1, pad = 40): View {
	const w = Math.max(1, W - insetRight);
	const bw = Math.max(1, box.x1 - box.x0), bh = Math.max(1, box.y1 - box.y0);
	const k = clampZoom(Math.min(maxK, (w - pad * 2) / bw, (H - pad * 2) / bh));
	// Too big to fit even at the floor: start at its top-left, not its middle.
	const x = bw * k > w - pad * 2 ? pad - box.x0 * k : (w - bw * k) / 2 - box.x0 * k;
	const y = bh * k > H - pad * 2 ? pad - box.y0 * k : (H - bh * k) / 2 - box.y0 * k;
	return { x, y, k };
}

/** Where the map opens: at reading size (never below `minK`), the app on the
 *  left and its row in the middle. A tree that fits at that size is centred;
 *  a bigger one is entered from the app, like opening a map at your location
 *  rather than at the whole country. */
export function openingView(width: number, height: number, root: TreePos | undefined, W: number, H: number, insetRight = 0, minK = 0.9, pad = 32): View {
	const w = Math.max(1, W - insetRight);
	const fit = Math.min(1, (w - pad * 2) / Math.max(1, width), (H - pad * 2) / Math.max(1, height));
	const k = clampZoom(Math.max(minK, fit));
	const x = width * k <= w ? (w - width * k) / 2 : pad - (root ? (root.x - 24) * k : 0);
	let y = height * k <= H ? (H - height * k) / 2 : H / 2 - (root?.y ?? 0) * k;
	// Don't open on empty sky above the first row or below the last.
	if (height * k > H) y = Math.min(pad, Math.max(H - pad - height * k, y));
	return { x, y, k };
}

/** Glide to a picked node: its row in the middle, the node at a third of the
 *  free width (its parent stays in view on the left, its children on the
 *  right), at reading size. */
export function focusView(p: TreePos, v: View, W: number, H: number, insetRight = 0, minK = 0.9): View {
	const k = clampZoom(Math.max(v.k, minK));
	const w = Math.max(1, W - insetRight);
	return { k, x: w * 0.34 - p.x * k, y: H / 2 - p.y * k };
}

/** The content box around some nodes, with room for their labels. */
export function boxOf(ids: Iterable<string>, pos: Map<string, TreePos>): { x0: number; y0: number; x1: number; y1: number } | null {
	let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (const id of ids) {
		const p = pos.get(id);
		if (!p) continue;
		x0 = Math.min(x0, p.x - 24); x1 = Math.max(x1, p.x + TREE_LABEL_W);
		y0 = Math.min(y0, p.y - 30); y1 = Math.max(y1, p.y + 30);
	}
	return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

/** Zoom by `factor` keeping the content point under (cx, cy) still. */
export function zoomAt(v: View, factor: number, cx: number, cy: number): View {
	const k = clampZoom(v.k * factor);
	const f = k / v.k;
	return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
}

/** An edge from a parent's dot to a child's: a soft S, horizontal at both ends. */
export function edgePath(a: TreePos, b: TreePos, r = 10): string {
	const x1 = a.x + r, x2 = b.x - r;
	const c = Math.max(24, (x2 - x1) / 2);
	return `M ${x1} ${a.y} C ${x1 + c} ${a.y}, ${x2 - c} ${b.y}, ${x2} ${b.y}`;
}
