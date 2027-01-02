// research-tree — the tidy tree the 3D research map lays on its table
// (lib/space3d layoutSpace; 2026-11-29, operator: "a clear tree structure …
// not spinning", then "3D, with shadow, like before"). The graph is already a
// tree (lib/research-map buildResearchTree: every node but the app has one
// parent), so the layout is the classic tidy tree:
//   - a node's column is its depth (app → workflows → experiments → versions);
//   - leaves stack top to bottom in the order the graph lists them;
//   - a parent sits at the middle of its first and last child.
// Folded (collapsed) nodes are leaves whose children are counted, not laid out.
// With `grown` (what the 3D map uses since 2026-12-14) a parent with MANY
// children grows them like a frond instead of a comb — see `frondOf`.
// Pure and tested.

import type { MapNode } from "./research-map";

export interface TreePos { x: number; y: number }
export interface TreeLayout {
	pos: Map<string, TreePos>;
	/** Ids drawn (not inside a collapsed node). */
	visible: Set<string>;
	/** For a collapsed node: how many children it hides. */
	hidden: Map<string, number>;
	/** Grown: for a shoot of a frond, how fully formed that frond is (0–1). */
	frond: Map<string, number>;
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
		case "repo": return 56;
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

/** A stable number in [0, 1) for an id (FNV-1a, then a mixer); `salt` picks
 *  an independent stream, so x/y/z jitter aren't correlated. */
export function hash01(id: string, salt = 0): number {
	let h = 2166136261 ^ Math.imul(salt + 1, 0x9e3779b1);
	for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
	h = Math.imul(h ^ (h >>> 15), 2246822507);
	h = Math.imul(h ^ (h >>> 13), 3266489909);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ── Fronds (2026-12-14, operator: "when many branches, the research graph tree
// looks too balanced, use your imagination") ─────────────────────────────────
// A tidy tree fans many children out as an even comb, the parent dead centre.
// A crowded parent now grows them like a FROND on a stem: the parent sits off
// centre (seeded per parent, so one side is long and the other short) on the
// row of its LEADER child, which carries the stem straight on and reaches
// furthest; shoots step back the further they sit along the stem from the
// leader (the long side tapers to short tips), and sit wider apart near the
// leader and closer at the tips. A shoot that carries more (more under it)
// reaches a little further. The shape fades in with the count: up to
// FROND_FROM - 1 children the classic tidy layout is untouched (calm), and the
// full frond shows from FROND_FULL children. Only rows are ADDED (never taken),
// and a parent stays inside its own band of rows, so subtrees never interleave.

/** Children from which a parent starts to grow a frond, and the count at which
 *  the frond is fully formed. */
export const FROND_FROM = 5;
export const FROND_FULL = 10;
/** Leader reach, tip pull-back and vigour, in columns (scaled by strength). */
const FROND_LEAD = 0.14, FROND_TIP = 0.5, FROND_VIGOUR = 0.1;
/** Extra air between neighbouring shoots, in rows: most beside the leader. */
const FROND_AIR = 0.45, FROND_AIR_JIT = 0.12;

export interface Frond {
	/** 0 (a tidy comb) … 1 (a full frond). */
	strength: number;
	/** The child on the parent's row: the stem carries on into it. */
	leader: number;
	/** Per child: how much longer (+) or shorter (−) its link is, in columns. */
	reach: number[];
	/** Per child: extra air above it (before it), in rows (0 for the first). */
	air: number[];
}

/**
 * How a parent with `n` children grows them. `weight[i]` is how much child i
 * carries (e.g. how many nodes hang under it); `low` puts the stem's base (the
 * parent) in the upper part, so the long side grows below it; `lean` (0–1)
 * scales how far off centre the parent sits. Deterministic:
 * seeded by the parent's id and the children's ids.
 */
export function frondOf(parent: string, kidIds: readonly string[], weight: readonly number[] = [], low: boolean = hash01(parent, 21) < 0.5, lean = 1): Frond {
	const n = kidIds.length;
	const strength = Math.max(0, Math.min(1, (n - (FROND_FROM - 1)) / (FROND_FULL - (FROND_FROM - 1))));
	if (strength === 0) return { strength, leader: (n - 1) / 2, reach: kidIds.map(() => 0), air: kidIds.map(() => 0) };
	// The stem's base: a quarter to two fifths along, on a seeded side.
	const t0 = 0.18 + 0.12 * hash01(parent, 22);
	const t = 0.5 + ((low ? t0 : 1 - t0) - 0.5) * strength * lean;
	const leader = Math.round(t * (n - 1));
	// Along the stem, measured by the LONGER side: the short side never tapers
	// fully, so the two sides differ in length and in shape.
	const long = Math.max(leader, n - 1 - leader, 1);
	const vig = kidIds.map((_, i) => Math.log1p(Math.max(0, weight[i] ?? 0)));
	const vmax = Math.max(...vig, 0);
	const vn = vig.map((x) => (vmax > 0 ? x / vmax : 0));
	const vmean = vn.reduce((a, b) => a + b, 0) / n;
	const reach = kidIds.map((_, i) => {
		const d = Math.abs(i - leader) / long;
		return strength * (FROND_LEAD - FROND_TIP * Math.pow(d, 1.4) + FROND_VIGOUR * (vn[i] - vmean));
	});
	const air = kidIds.map((id, i) => {
		if (i === 0) return 0;
		const d = Math.min(1, Math.abs(i - 0.5 - leader) / long);
		return strength * (FROND_AIR * Math.pow(1 - d, 1.5) + FROND_AIR_JIT * hash01(id, 23));
	});
	return { strength, leader, reach, air };
}

export function layoutTree(nodes: MapNode[], collapsed: Set<string> = new Set(), rowH: (k: MapNode["kind"]) => number = rowHeight, grown = false): TreeLayout {
	const { kids, roots } = childrenOf(nodes);
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const pos = new Map<string, TreePos>();
	const visible = new Set<string>();
	const hidden = new Map<string, number>();
	let cursor = TREE_PAD;
	let maxX = TREE_PAD;
	// Grown: how much hangs under each node (folds don't change a frond's shape,
	// so opening or folding one shoot never re-grows its siblings).
	const under = new Map<string, number>();
	if (grown) {
		const order: string[] = [];
		const seen = new Set<string>();
		for (const r of roots) {
			const st = [r];
			while (st.length) { const id = st.pop()!; if (seen.has(id)) continue; seen.add(id); order.push(id); for (const k of kids.get(id) ?? []) st.push(k); }
		}
		for (let i = order.length - 1; i >= 0; i--) {
			const id = order[i];
			under.set(id, (kids.get(id) ?? []).reduce((s, k) => s + 1 + (under.get(k) ?? 0), 0));
		}
	}
	const fronds = new Map<string, Frond>();
	const frond = new Map<string, number>();
	// Iterative post-order (deep graphs must not blow the stack).
	const place = (rootId: string) => {
		const xOf = new Map<string, number>([[rootId, TREE_PAD]]);
		const stack: Array<{ id: string; depth: number; done: boolean; air: number; index: number; parent?: string }> = [{ id: rootId, depth: 0, done: false, air: 0, index: 0 }];
		const seen = new Set<string>();
		while (stack.length) {
			const top = stack.pop()!;
			const ks = kids.get(top.id) ?? [];
			const open = ks.length > 0 && !collapsed.has(top.id);
			const x = xOf.get(top.id) ?? TREE_PAD + top.depth * TREE_COL;
			if (!top.done) {
				if (seen.has(top.id)) continue;
				seen.add(top.id);
				visible.add(top.id);
				maxX = Math.max(maxX, x);
				// A frond's air goes above the shoot's whole subtree.
				cursor += top.air;
				if (ks.length && collapsed.has(top.id)) hidden.set(top.id, ks.length);
				if (open) {
					stack.push({ ...top, done: true });
					// Neighbouring fronds grow opposite ways, like alternate leaves on a
					// stem: the side follows the parent's place among its siblings
					// (seeded per grandparent), so two crowded workflows side by side
					// never repeat one shape. The app itself leans only a little: the
					// camera opens with the app pinned at the left edge, and a fully
					// lopsided app frond ran its long side off the top or bottom of the
					// box (Quant Research, 14 workflows) — its shoots still vary.
					const f = grown ? frondOf(top.id, ks, ks.map((k) => under.get(k) ?? 0), (top.index + (top.parent ? Math.floor(hash01(top.parent, 21) * 2) : 0)) % 2 === 0, top.depth === 0 ? 0.2 : 1) : undefined;
					if (f && f.strength > 0) { fronds.set(top.id, f); for (const k of ks) frond.set(k, f.strength); }
					// A repository's name and state are longer than an area's: its sessions stand further out, or their dots
					// take the place of its words.
					const gap = byId.get(top.id)?.kind === "repo" ? 1.3 : 1;
					for (let i = ks.length - 1; i >= 0; i--) {
						if (!xOf.has(ks[i])) xOf.set(ks[i], x + TREE_COL * (gap + (f?.reach[i] ?? 0)));
						stack.push({ id: ks[i], depth: top.depth + 1, done: false, air: (f?.air[i] ?? 0) * rowH(byId.get(ks[i])?.kind ?? "version"), index: i, parent: top.id });
					}
					continue;
				}
				// A leaf (or folded node) takes the next row.
				const h = rowH(byId.get(top.id)?.kind ?? "version");
				pos.set(top.id, { x, y: cursor + h / 2 });
				cursor += h;
				continue;
			}
			// Parent: the middle of its first and last drawn child — or, grown as a
			// frond, on its leader's row.
			const placed = ks.map((k) => pos.get(k)).filter((p): p is TreePos => !!p);
			const f = fronds.get(top.id);
			const lead = f ? pos.get(ks[f.leader]) : undefined;
			const y = lead ? lead.y : placed.length ? (placed[0].y + placed[placed.length - 1].y) / 2 : cursor;
			pos.set(top.id, { x, y });
		}
	};
	for (const r of roots) place(r);
	return { pos, visible, hidden, frond, width: maxX + TREE_PAD + TREE_LABEL_W, height: cursor + TREE_PAD };
}

/** What the layout depends on: ids, parents and folds — not the objects, which
 *  every refresh rebuilds. Equal keys mean nothing moves. */
export function treeShapeKey(nodes: MapNode[], collapsed: Set<string>): string {
	return nodes.map((n) => `${n.id}<${n.parent ?? ""}`).join("|") + "#" + [...collapsed].sort().join(",");
}
