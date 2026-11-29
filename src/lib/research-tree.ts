// research-tree — the tidy tree the 3D research map lays on its table
// (lib/space3d layoutSpace; 2026-11-29, operator: "a clear tree structure …
// not spinning", then "3D, with shadow, like before"). The graph is already a
// tree (lib/research-map buildResearchTree: every node but the app has one
// parent), so the layout is the classic tidy tree:
//   - a node's column is its depth (app → workflows → experiments → versions);
//   - leaves stack top to bottom in the order the graph lists them;
//   - a parent sits at the middle of its first and last child.
// Folded (collapsed) nodes are leaves whose children are counted, not laid out.
// Pure and tested.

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
		// Two-line names (a version's value and tag under its name) need ~46 px
		// on the table, or neighbours' labels collide and one is hidden.
		// A workflow carries a three-line overview panel (~50 px on screen).
		case "app": return 80;
		case "workflow": return 96;
		case "node": case "experiment": case "family": return 54;
		default: return 48;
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
	// A big tree starts with its experiments folded (more than 3 versions):
	// the first view is the app's workflows and experiments, not a wall of
	// leaves (Quant Research: 74 nodes read "very high and cluttered").
	if (nodes.length > 50) max = Math.min(max, 3);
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
