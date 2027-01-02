// space3d — the geometry behind the 3D research map. Pure and tested; the
// component (components/research/Space3D.tsx) only draws what this computes.
//
// The look follows Novix's exploration space (studied 2026-11-25; their code
// is not copied, the technique is): a yaw/pitch camera with perspective, depth
// cues — far nodes fade and shrink, near ones come forward — shadows on a floor,
// and nodes that float, bob and settle on springs.
//
// Since 2026-11-29 the space is a TREE laid on that floor, read like a map on a
// table (operator: "a clear tree structure … not spinning"; then "should be 3D,
// with shadow, like before … the previous graph is still valid, just in a more
// tree-style structure"): the app on the left, each depth a column to the right
// (lib/research-tree's tidy layout), siblings spread into the depth of the
// table. The camera looks down at it and never turns on its own.

import { idleRepos, type MapNode } from "./research-map";
import { hash01, layoutTree, rowHeight, TREE_COL } from "./research-tree";

export type Vec3 = { x: number; y: number; z: number };
export interface Camera { yaw: number; pitch: number; zoom: number; focusX: number; focusY: number }
export interface Projected { x: number; y: number; scale: number; depth: number; visible: boolean }

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Perspective: focal length and camera distance, in layout units. */
// Long focal length, far camera: a tree is long, and strong perspective blew
// its near rows up and shrank its far ones (same base scale as before, 0.69).
// Flatter still (2026-11-29): far rows of a big tree were squeezed so tight their
// names collided; base scale unchanged (0.69).
export const FOCAL = 2800;
export const DISTANCE = 4060;
// Looked at from a little higher than eye level (−0.45 rad ≈ 26°): the ring
// of experiments opens into a disc instead of a flat band, so the space uses
// the box's height, not only its width.
// The tree reads left to right on a table seen from above and in front — turned
// a little (yaw +0.45 ≈ 26°) so it rises from the app at the lower left toward
// the upper right (2026-11-30: −0.45 read right to left): an angled look down
// that fills the box's height as well as its width (operator, 2026-11-30: "the
// default view … can be an angled look down, to fully leverage the display area").
/** Room kept at the right of the opening frame for the labels and cards that hang off the outermost dots (round 15:
 *  "the workflow and experiment cards on the right are clipped, drag to see them"): the dots were framed, their cards not. */
export function homeLabelRoom(W: number): number {
	return Math.round(Math.max(0, Math.min(250, W * 0.34))); // the widest card, an experiment's with a long name, ends 245 px right of its dot
}

/** The camera with its outermost point no further right than `limit` (the map's width less the chat rail and the room a
 *  label needs): shifted left while the leftmost point keeps `left` px, else zoomed out just enough (never under `minZoom`).
 *  Round 15 (S2 visual check, 1280×720): framing the dots and THEN moving the app to the left edge pushed the last
 *  experiment's label off the right edge. */
export function keepRightRoom(cam: Camera, pts: Vec3[], W: number, H: number, limit: number, left = 24, minZoom = 0.5): Camera {
	if (!pts.length || !W || !H) return cam;
	const xs = (c: Camera) => { const q = pts.map((p) => project(p, c, W, H).x); return [Math.min(...q), Math.max(...q)] as const; };
	const [lo, hi] = xs(cam);
	if (hi <= limit) return cam;
	const over = hi - limit;
	if (over <= lo - left) return { ...cam, focusX: cam.focusX - over };
	const k = (limit - left) / Math.max(1, hi - lo);
	const z = Math.max(minZoom, cam.zoom * Math.min(1, k));
	const zoomed = { ...cam, zoom: z };
	const [lo2] = xs(zoomed);
	return { ...zoomed, focusX: zoomed.focusX + (left - lo2) };
}

/** The camera with both sides kept: first the leftmost point no nearer the left edge than `left`, then the rightmost one
 *  inside `limit` (see keepRightRoom). Seen at an angle, a link that runs up the table also runs LEFT of the app it starts
 *  from, so an app near the left edge had its upper links cut off (2026-12-31, Workspace at 1500 px). Where both sides do
 *  not fit (a phone, a huge app) the cards at the right matter more than `links`, and only the right side is kept. */
export function keepSideRoom(cam: Camera, pts: Vec3[], links: Vec3[], W: number, H: number, limit: number, left = 24, minZoom = 0.5): Camera {
	const all = [...pts, ...links];
	if (!all.length || !W || !H) return cam;
	const xs = (c: Camera) => all.map((p) => project(p, c, W, H).x);
	const lo = Math.min(...xs(cam));
	const both = keepRightRoom(lo < left ? { ...cam, focusX: cam.focusX + (left - lo) } : cam, all, W, H, limit, left, minZoom);
	return Math.max(...xs(both)) <= limit + 1 ? both : keepRightRoom(cam, pts, W, H, limit, left, minZoom);
}

export const HOME: Camera = { yaw: 0.45, pitch: -0.85, zoom: 1, focusX: 0, focusY: 0 };
/** The flat view (the "Tree" option): straight on, looking almost straight down, so columns run left to right, rows
 *  top to bottom and links are plain elbows. Same layout and cards as HOME, no diagonal. */
export const HOME_FLAT: Camera = { yaw: 0, pitch: -1.1, zoom: 1, focusX: 0, focusY: 0 };

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a.x, a.y, a.z) || 1; return v(a.x / l, a.y / l, a.z / l); };
const cross = (a: Vec3, b: Vec3): Vec3 => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const scale = (a: Vec3, s: number): Vec3 => v(a.x * s, a.y * s, a.z * s);
const add = (...xs: Vec3[]): Vec3 => xs.reduce((s, a) => v(s.x + a.x, s.y + a.y, s.z + a.z), v(0, 0, 0));

/**
 * `count` unit directions spread evenly over a cone of half-angle `half`
 * around `axis` (golden-angle spiral on the cap). One child sits on the axis.
 * (Novix's placement for dot nodes; kept for deep subtrees.)
 */
export function coneDirections(axis: Vec3, count: number, half: number): Vec3[] {
	const ax = norm(axis);
	if (count <= 0) return [];
	if (count === 1) return [ax];
	const helper = Math.abs(ax.y) < 0.9 ? v(0, 1, 0) : v(1, 0, 0);
	const u = norm(cross(helper, ax));
	const w = cross(ax, u);
	const cosHalf = Math.cos(half);
	const out: Vec3[] = [];
	for (let i = 0; i < count; i++) {
		const t = (i + 0.5) / count;
		const cosT = 1 - t * (1 - cosHalf);
		const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
		const phi = i * GOLDEN;
		out.push(norm(add(scale(ax, cosT), scale(u, sinT * Math.cos(phi)), scale(w, sinT * Math.sin(phi)))));
	}
	return out;
}

/** Vertical gap between stacked sibling cards, and the step outward per depth. */
export const ROW = 68;
export const STEP = 200;
/** Arc between neighbouring leaves on one orbit, in layout units. */
export const LEAF_GAP = 80;
/** Share of its slice a branch spreads its children over (the rest is a gutter). */
export const SLICE_FILL = 0.92;
/** Radius of the first ring: wide enough that neighbouring branches don't touch. */
export function firstRing(n: number): number { return Math.max(200, n * 48); }

/**
 * Positions for a research tree. Dot-node spaces (Novix) spread children on
 * cones; readable CARDS need rows, so: the app at the origin, experiments on
 * a horizontal ring around it, and each experiment's children stacked in a
 * column further out along the same bearing (deeper levels further still).
 * Turning the space brings each branch to the front in turn.
 */
/** A stable number in [0, 1) for an id (lives in research-tree, which seeds
 *  the fronds with it). */
export { hash01 };
const jit = (id: string, salt: number) => hash01(id, salt) - 0.5;

/** Layout px → space units: across (columns) and into the table (rows; the
 *  pitch foreshortens depth, so rows are spread further than columns). */
export const TREE_X = 1.45;
export const TREE_Z = 1.6;
/** How high each kind floats above its row (negative y is up). ONE height for
 *  every node (2026-12-08, operator: "some links still sink lower"): kinds used
 *  to float at -78 (app) … -18 (versions) plus a seeded ±8, so every link into
 *  a lower child sloped down even though its corners lay flat. Only the bob
 *  (a few units, in Space3D) moves a dot off this plane now. */
const FLOAT = -48;
const LIFT: Record<MapNode["kind"], number> = { app: FLOAT, workflow: FLOAT, node: FLOAT, experiment: FLOAT, family: FLOAT, suggested: FLOAT, version: FLOAT, add: FLOAT, repo: FLOAT };

/** Folded nodes (`collapsed`) keep their place; what is under them is laid out
 *  AT them (the nearest drawn ancestor), so a fold animates by springing the
 *  children home and an unfold by springing them back out. */
/** From this many first-level branches the tree would grow to BOTH sides of
 *  the app (a mind map). Tried on Quant Research 2026-11-29 and turned down by
 *  the operator ("two sided not good … root on the left"): off. The tree
 *  always grows to the right of the app; big trees stay short by folding. */
export const TWO_SIDED_FROM = Number.POSITIVE_INFINITY;

/** Which side of the app each first-level branch grows on: greedy by height
 *  (the taller side gets the next branch on the other), order kept within a
 *  side. Left = true. */
export function splitSides(nodes: MapNode[], collapsed: Set<string>): Map<string, boolean> {
	const out = new Map<string, boolean>();
	const root = nodes.find((n) => n.depth === 0) ?? nodes.find((n) => !n.parent);
	if (!root) return out;
	const first = nodes.filter((n) => n.parent === root.id);
	if (first.length < TWO_SIDED_FROM) return out;
	const byParent = new Map<string, MapNode[]>();
	for (const n of nodes) if (n.parent) byParent.set(n.parent, [...(byParent.get(n.parent) ?? []), n]);
	const sub = (id: string): MapNode[] => { const o: MapNode[] = []; const st = [id]; while (st.length) { const c = st.pop()!; for (const k of byParent.get(c) ?? []) { o.push(k); st.push(k.id); } } return o; };
	let right = 0, left = 0;
	for (const b of first) {
		const h = layoutTree([{ ...b, parent: undefined }, ...sub(b.id)], collapsed).height;
		if (left < right) { out.set(b.id, true); left += h; } else { out.set(b.id, false); right += h; }
	}
	return out;
}

/**
 * The space's layout, with the "+" leaf (kind "add", withAddLeaf) kept OUT of
 * it (2026-12-07, operator: "when click on a node, the children visual changes
 * (due to the '+' node). keep existing structure unchanged"). Laid out as a
 * real last child, the leaf re-spaced its siblings and re-centred its parent on
 * every selection. Now the tree is laid out without it, and the leaf takes a
 * free spot in the child column: a row below the last shown child, else a row
 * above the first; with no child shown (none, or folded) it sits level with the
 * parent one column out. Nothing else moves.
 */
export function layoutSpace(nodes: MapNode[], collapsed: Set<string> = new Set()): Map<string, Vec3> {
	const adds = nodes.filter((n) => n.kind === "add");
	if (!adds.length) return layoutTreeSpace(nodes, collapsed);
	const rest = nodes.filter((n) => n.kind !== "add");
	const pos = layoutTreeSpace(rest, collapsed);
	const byId = new Map(rest.map((n) => [n.id, n]));
	const hidden = (n: MapNode): boolean => {
		for (let a = n.parent ? byId.get(n.parent) : undefined; a; a = a.parent ? byId.get(a.parent) : undefined) if (collapsed.has(a.id)) return true;
		return false;
	};
	const shown = rest.filter((n) => !hidden(n) && pos.has(n.id));
	const col = TREE_COL * TREE_X, row = rowHeight("experiment") * TREE_Z;
	const clear = (x: number, z: number) => shown.every((n) => { const q = pos.get(n.id)!; return Math.abs(q.x - x) >= col * 0.5 || Math.abs(q.z - z) >= row * 0.8; });
	for (const a of adds) {
		const p = a.parent ? pos.get(a.parent) : undefined;
		if (!p) { pos.set(a.id, v(0, LIFT.add, 0)); continue; }
		const kids = collapsed.has(a.parent!) ? [] : shown.filter((n) => n.parent === a.parent).map((n) => pos.get(n.id)!);
		// What hangs under the parent (shown): the + leaf goes past all of it, so
		// it never lands among a child's own children (its link crossed theirs).
		const under = new Set<string>([a.parent!]);
		for (const n of shown) { for (let q = n.parent; q; q = byId.get(q)?.parent) if (q === a.parent) { under.add(n.id); break; } }
		const sub = kids.length ? shown.filter((n) => n.id !== a.parent && under.has(n.id)).map((n) => pos.get(n.id)!.z) : [];
		const spots: Array<[number, number]> = [];
		if (kids.length) {
			const x = kids.reduce((t, q) => t + q.x, 0) / kids.length;
			spots.push([x, Math.max(...sub) + row], [x, Math.min(...sub) - row]);
		}
		const dir = kids.length ? Math.sign(kids[0].x - p.x) || 1 : 1;
		spots.push([p.x + dir * col, p.z]);
		// Prefer a spot that stays in the parent's own band of rows: one past its
		// last child but in the NEXT branch's rows drew its link across that
		// branch's links (found 2026-12-14 by the layout-wide no-crossing test).
		const inBand = (sz: number) => shown.every((n) => {
			if (under.has(n.id)) return true;
			const q = pos.get(n.id)!;
			if (dir * (q.x - p.x) <= col * 0.3) return true;
			const lo = Math.min(p.z, sz) - row * 0.8, hi = Math.max(p.z, sz) + row * 0.8;
			return q.z <= lo || q.z >= hi;
		});
		const [x, z] = spots.find(([sx, sz]) => clear(sx, sz) && inBand(sz)) ?? spots.find(([sx, sz]) => clear(sx, sz)) ?? spots[0];
		pos.set(a.id, v(x, LIFT.add, z));
	}
	return pos;
}

/** Repositories nobody works on now stand on a shelf under the tree, three to a row. As a row each they pushed the
 *  ones with work off the screen (25 repositories, 5 of them busy). A few stay in the tree. */
const SHELF_FROM = 5, SHELF_COLS = 3;
function layoutTreeSpace(nodes: MapNode[], collapsed: Set<string>): Map<string, Vec3> {
	const quiet = idleRepos(nodes), idle = nodes.filter((n) => quiet.has(n.id));
	if (idle.length < SHELF_FROM) return layoutGrownTree(nodes, collapsed);
	const pos = layoutGrownTree(nodes.filter((n) => !quiet.has(n.id)), collapsed);
	const row = rowHeight("repo") * TREE_Z, rows = Math.ceil(idle.length / SHELF_COLS);
	const top = pos.size > 1 ? Math.max(...[...pos.values()].map((p) => p.z)) + row * 1.2 : -((rows - 1) / 2) * row;
	idle.forEach((n, i) => pos.set(n.id, v((0.8 + (i % SHELF_COLS) * 0.85) * TREE_COL * TREE_X, LIFT.repo, top + Math.floor(i / SHELF_COLS) * row)));
	return pos;
}

function layoutGrownTree(nodes: MapNode[], collapsed: Set<string>): Map<string, Vec3> {
	const pos = new Map<string, Vec3>();
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const root = nodes.find((n) => n.depth === 0) ?? nodes.find((n) => !n.parent);
	const sides = splitSides(nodes, collapsed);
	// Which first-level branch each node hangs from (its side follows it).
	const branchOf = (n: MapNode): string | undefined => {
		let cur: MapNode | undefined = n;
		while (cur && cur.parent && cur.parent !== root?.id) cur = byId.get(cur.parent);
		return cur && cur.parent === root?.id ? cur.id : undefined;
	};
	// Lay each side out as its own tidy tree (with the app as its root), then put
	// the app at the origin: the right side grows right, the left side mirrored.
	const groups: Array<{ left: boolean; nodes: MapNode[] }> = sides.size
		? [false, true].map((left) => ({ left, nodes: nodes.filter((n) => n === root || sides.get(branchOf(n) ?? "") === left) }))
		: [{ left: false, nodes }];
	for (const g of groups) {
		// Grown: a crowded parent's children grow as a frond, not a comb
		// (research-tree frondOf, 2026-12-14).
		const t = layoutTree(g.nodes, collapsed, rowHeight, true);
		const r = root ? t.pos.get(root.id) : undefined;
		let x0 = Infinity, y0 = Infinity, y1 = -Infinity;
		for (const p of t.pos.values()) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
		if (!Number.isFinite(x0)) continue;
		// The app at the origin, always: the tree grows around a fixed root. Centring
		// on the extent moved everything whenever a layer opened or folded (the
		// first-view unfold shook the whole map — 2026-11-30).
		const ox = r?.x ?? x0;
		const oz = r?.y ?? (y0 + y1) / 2;
		const dir = g.left ? -1 : 1;
		for (const n of g.nodes) {
			if (n === root && g.left) continue; // placed by the right side
			const p = t.pos.get(n.id);
			if (!p) continue;
			// A little seeded height per node: neighbours float at different heights,
			// so a row reads as things hovering, not a printed list. Columns wander a
			// little (a hand-drawn tree, not a spreadsheet): up to ±12% of a column.
			// A frond's shoots wander less: their lengths already vary, and on top
			// of that the noise blurred the frond's curve.
			const wx = n.depth === 0 ? 0 : jit(n.id, 8) * 0.24 * TREE_COL * TREE_X * (1 - 0.7 * (t.frond.get(n.id) ?? 0));
			// Some branches reach further out than others (2026-11-29: "some branches
			// can stretch outer"): about half the first-level branches lengthen by up
			// to 35%, seeded by the branch so it never moves between visits.
			const br = branchOf(n);
			const stretch = br ? 1 + Math.max(0, hash01(br, 13) - 0.5) * 0.7 : 1;
			pos.set(n.id, v(dir * (p.x - ox) * TREE_X * stretch + wx, LIFT[n.kind] ?? FLOAT, (p.y - oz) * TREE_Z + (n.depth === 0 ? 0 : jit(n.id, 9) * 10)));
		}
	}
	// Hidden under a fold: at the nearest drawn ancestor (a little lower, so it
	// sinks into it).
	for (const n of nodes) {
		if (pos.has(n.id)) continue;
		let a = n.parent ? byId.get(n.parent) : undefined;
		while (a && !pos.has(a.id)) a = a.parent ? byId.get(a.parent) : undefined;
		const at = a ? pos.get(a.id)! : v(0, 0, 0);
		pos.set(n.id, v(at.x, at.y + 18, at.z));
	}
	return pos;
}

/**
 * The stage under a laid-out space: a floor below the lowest node, the floor's
 * rings (one under each depth's orbit, plus an inner and an outer rim), and
 * the radius the floor fades out at.
 */
export interface SceneFloor {
	/** The floor's height (below the lowest node). */
	y: number;
	/** The table: the tree's extent plus a margin, in space units. */
	box: { x0: number; x1: number; z0: number; z1: number };
	/** One lane under each column of the tree (its x). */
	lanes: number[];
	/** Half the table's diagonal: how far dust and fog reach. */
	rim: number;
}

export function sceneFloor(pos: Map<string, Vec3>): SceneFloor {
	let maxY = 0, x0 = 0, x1 = 0, z0 = 0, z1 = 0;
	const xs: number[] = [];
	for (const p of pos.values()) {
		maxY = Math.max(maxY, p.y);
		x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
		xs.push(p.x);
	}
	// Columns: cluster the nodes' x (a column is one depth of the tree).
	xs.sort((a, b) => a - b);
	const lanes: number[] = [];
	for (const x of xs) if (!lanes.length || x - lanes[lanes.length - 1] > STEP * 0.5) lanes.push(x);
	// The table reaches well past the tree on every side, so its rim is never on
	// screen — a rim beside the app read as a stray edge (2026-11-29: "very left
	// there is an edge"); the light pool still fades out towards it.
	const box = { x0: x0 - 1600, x1: x1 + 1600, z0: z0 - 1400, z1: z1 + 1400 };
	return { y: Math.max(0, maxY) + 110, box, lanes, rim: Math.max(260, Math.hypot(box.x1 - box.x0, box.z1 - box.z0) / 2) };
}

/** Motes of dust in a cylinder around the space (seeded): they turn with it,
 *  so near motes sweep past far ones — parallax even with nothing selected. */
export function dustField(count: number, radius: number, top: number, bottom: number, seed = "dust"): Array<Vec3 & { size: number; speed: number }> {
	const out: Array<Vec3 & { size: number; speed: number }> = [];
	for (let i = 0; i < count; i++) {
		const id = `${seed}:${i}`;
		const r = radius * Math.sqrt(hash01(id, 1)), a = hash01(id, 2) * 2 * Math.PI;
		out.push({ x: r * Math.cos(a), z: r * Math.sin(a), y: top + (bottom - top) * hash01(id, 3), size: 0.6 + hash01(id, 4), speed: 0.4 + hash01(id, 5) });
	}
	return out;
}

/** Rotate by the camera (yaw about Y, then pitch about X) and project. */
export function project(p: Vec3, cam: Camera, W: number, H: number): Projected {
	const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
	const x1 = p.x * cy + p.z * sy;
	const z1 = -p.x * sy + p.z * cy;
	const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
	const y2 = p.y * cp - z1 * sp;
	const z2 = p.y * sp + z1 * cp;
	const depth = DISTANCE - z2; // larger = farther
	const visible = depth > 60;
	const s = visible ? (FOCAL / depth) * cam.zoom : 0;
	return { x: W / 2 + x1 * s + cam.focusX, y: H / 2 + y2 * s + cam.focusY, scale: s, depth, visible };
}

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Depth cues from a projected scale: how opaque and how large a card draws.
 * `near` is 0 at the far edge of the scene and 1 at the near edge.
 */
export function depthCue(scaleNow: number, zoom: number): { near: number; alpha: number; size: number } {
	const base = FOCAL / DISTANCE;
	const rel = scaleNow / (base * (zoom || 1)); // ~0.65 far … ~1.5 near
	const near = clamp01((rel - 0.7) / (1.4 - 0.7));
	// Far nodes stay readable (operator 2026-11-27: "contrast is too low"):
	// depth fades a node to 72% at most, never to a ghost.
	return { near, alpha: lerp(0.72, 1, near), size: lerp(0.78, 1.06, near) };
}

/**
 * The camera that frames `points` inside the box [margin, W-margin] ×
 * [top, bottom] at the current yaw/pitch — used to follow a selected path.
 */
export function frameCamera(points: Vec3[], cam: Camera, W: number, H: number, box: { top: number; bottom: number; margin: number; right?: number; maxZoom?: number; minZoom?: number } = { top: 56, bottom: 0.92, margin: 70 }): Camera {
	if (!points.length || !W || !H) return cam;
	const base = { ...cam, zoom: 1, focusX: 0, focusY: 0 };
	const ps = points.map((p) => project(p, base, W, H));
	const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
	const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
	const bottom = box.bottom <= 1 ? H * box.bottom : box.bottom;
	// `right`: pixels covered on the right (a panel over the space) — frame in what's left.
	const right = box.right ?? 0;
	const availW = W - 2 * box.margin - right, availH = bottom - box.top;
	const spanW = Math.max(1, maxX - minX), spanH = Math.max(1, maxY - minY);
	// maxZoom: a small app's whole space may fill the box (overview); a path keeps 1.6.
	const zoom = Math.max(box.minZoom ?? 0.55, Math.min(box.maxZoom ?? 1.6, Math.min(availW / spanW, availH / spanH)));
	const cx = (minX + maxX) / 2 - W / 2, cyy = (minY + maxY) / 2 - H / 2;
	return { ...cam, zoom, focusX: (W - right) / 2 - (W / 2 + cx * zoom), focusY: (box.top + bottom) / 2 - (H / 2 + cyy * zoom) };
}

/** The points as they sit at every eighth of a turn — frame these and the
 *  idle rotation never carries a node out of the box (or leaves it half empty). */
export function turnHull(points: Vec3[]): Vec3[] {
	const out: Vec3[] = [];
	for (let k = 0; k < 8; k++) {
		const a = (k / 8) * 2 * Math.PI, c = Math.cos(a), sn = Math.sin(a);
		for (const p of points) out.push({ x: p.x * c + p.z * sn, y: p.y, z: -p.x * sn + p.z * c });
	}
	return out;
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Interpolate cameras; yaw goes the short way round. */
export function mixCamera(a: Camera, b: Camera, t: number): Camera {
	let dy = b.yaw - a.yaw;
	while (dy > Math.PI) dy -= 2 * Math.PI;
	while (dy < -Math.PI) dy += 2 * Math.PI;
	return {
		yaw: a.yaw + dy * t, pitch: lerp(a.pitch, b.pitch, t), zoom: lerp(a.zoom, b.zoom, t),
		focusX: lerp(a.focusX, b.focusX, t), focusY: lerp(a.focusY, b.focusY, t),
	};
}

/** Camera velocity, per component, in units per second. */
export interface CameraVel { yaw: number; pitch: number; zoom: number; focusX: number; focusY: number }
export const ZERO_VEL: CameraVel = { yaw: 0, pitch: 0, zoom: 0, focusX: 0, focusY: 0 };

/** The camera's spring (2026-11-26, "large motion needs spring"): stiffness
 *  (1/s²) and damping ratio. Slightly underdamped — a large move overshoots a
 *  hair and settles, like the node springs — and settles in ~0.8 s. (2026-12-17: k 220 / zeta 0.9 was tried and
 *  was too fast; the operator asked for this pace back.) */
export const CAM_SPRING = { k: 60, zeta: 0.82 };

/** The target yaw as the equivalent angle nearest the current one, so a fly
 *  takes the short way round however many turns the space has made. */
export function nearestYaw(from: number, to: number): number {
	let d = (to - from) % (2 * Math.PI);
	if (d > Math.PI) d -= 2 * Math.PI;
	if (d < -Math.PI) d += 2 * Math.PI;
	return from + d;
}

/** One step of the camera spring toward `target` over `dt` seconds
 *  (semi-implicit Euler, sub-stepped so a slow frame cannot blow it up).
 *  `done` once every component is within a hair and at rest — then it snaps. */
export function stepCameraSpring(cam: Camera, vel: CameraVel, target: Camera, dt: number,
	spring: { k: number; zeta: number } = CAM_SPRING): { cam: Camera; vel: CameraVel; done: boolean } {
	const c = 2 * spring.zeta * Math.sqrt(spring.k);
	const keys = ["yaw", "pitch", "zoom", "focusX", "focusY"] as const;
	const next = { ...cam }, v = { ...vel };
	const steps = Math.max(1, Math.ceil(Math.min(dt, 0.1) / (1 / 120)));
	const h = Math.min(dt, 0.1) / steps;
	for (let i = 0; i < steps; i++) {
		for (const key of keys) {
			const a = spring.k * (target[key] - next[key]) - c * v[key];
			v[key] += a * h;
			next[key] += v[key] * h;
		}
	}
	const eps: Record<(typeof keys)[number], number> = { yaw: 1e-4, pitch: 1e-4, zoom: 1e-4, focusX: 0.25, focusY: 0.25 };
	const done = keys.every((key) => Math.abs(target[key] - next[key]) < eps[key] && Math.abs(v[key]) < eps[key] * 10);
	return done ? { cam: { ...target }, vel: { ...ZERO_VEL }, done } : { cam: next, vel: v, done };
}

/** One turn a minute, after 1.5 s without interaction — slow enough to read,
 *  fast enough to see it is alive (Novix's 86 s read as standing still). */
export const AUTO_ROTATE_RAD_PER_MS = (2 * Math.PI) / 60_000;
export const AUTO_ROTATE_IDLE_MS = 1500;
export const PITCH_LIMIT = 1.1;

// ── Labels that never overprint (2026-11-28) ─────────────────────────────
// Every dot carries its name to its right. Where two names would cross, the
// more important one keeps its label and the other draws as a bare dot until
// it is hovered or selected. The component runs this inside its frame loop,
// so it allocates nothing per frame beyond what a caller reuses.

/** Drift every dot makes on its own (Space3D's sink-and-float): world units
 *  up and down, and the small sideways sway. A label reserves the whole band
 *  its node drifts through, so two neighbours bobbing out of phase can never
 *  slide onto each other — deciding from the rest point alone let them. */
export const BOB_UNITS = 11;
export const SWAY_UNITS = 2;

/** Screen pixels a node's label can drift from its rest point, either way:
 *  `x` from the sway, `y` from the bob (seen through the camera's pitch). */
export function driftEnvelope(scale: number, pitch: number, drifts = true, out: { x: number; y: number } = { x: 0, y: 0 }): { x: number; y: number } {
	out.x = drifts ? SWAY_UNITS * scale : 0;
	out.y = drifts ? BOB_UNITS * Math.abs(Math.cos(pitch)) * scale : 0;
	return out;
}

/** Whose label wins a crossing, lower first: the selected node, the rest of
 *  its path, the app, its workflows (and the nodes that group them),
 *  experiments, suggestions, versions last. */
export function labelRank(kind: MapNode["kind"], depth: number, state: { selected?: boolean; onPath?: boolean } = {}): number {
	if (state.selected) return 0;
	if (state.onPath) return 1;
	if (depth === 0 || kind === "app") return 2;
	if (kind === "workflow" || kind === "node" || kind === "repo") return 3;
	if (kind === "experiment") return 4;
	if (kind === "suggested" || kind === "add") return 5;
	return 6;
}

/** Screen box: x0, y0, x1, y1. */
export type Box = [number, number, number, number];
export const boxesOverlap = (a: Box, b: Box): boolean => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** A label as measured once, unscaled: its offset from the node's centre
 *  (`dx`, `dy` to its top-left corner) and its size. */
export interface LabelMetrics { dx: number; dy: number; w: number; h: number }

/**
 * The box a label occupies for a node resting at (cx, cy) drawn at `size`,
 * grown by the drift envelope — written into `out` (no allocation).
 */
export function labelBox(out: Box, cx: number, cy: number, m: LabelMetrics, size: number, env: { x: number; y: number }): Box {
	out[0] = cx + m.dx * size - env.x;
	out[1] = cy + m.dy * size - env.y;
	out[2] = cx + (m.dx + m.w) * size + env.x;
	out[3] = cy + (m.dy + m.h) * size + env.y;
	return out;
}

/** Spatial hysteresis, px per side: a showing label tolerates this much
 *  overlap before it gives way; a hidden one needs this much clearance to
 *  come back. Between the two it keeps its state (no blinking at the edge). */
export const LABEL_KEEP = 1;
export const LABEL_CLEAR = 2;

/** The box a label tests and claims: shrunk a hair if it is showing, grown
 *  if it is hidden — written into `out`. */
export function labelCore(out: Box, box: Box, shown: boolean): Box {
	const g = shown ? LABEL_KEEP : -LABEL_CLEAR;
	out[0] = box[0] + g; out[1] = box[1] + g; out[2] = box[2] - g; out[3] = box[3] - g;
	return out;
}

/**
 * Placed boxes in a coarse grid, so testing a label touches only the boxes
 * in the cells it covers (n labels: ~n log n for the sort, ~n for the pass,
 * not n²). `reset()` keeps its buckets for the next frame.
 */
export class BoxGrid {
	private cells = new Map<number, number[]>();
	private live: number[][] = [];
	private boxes: number[] = [];
	constructor(private readonly cell = 64) {}
	reset(): void {
		for (const b of this.live) b.length = 0;
		this.live.length = 0;
		this.boxes.length = 0;
	}
	get size(): number { return this.boxes.length / 4; }
	private static key(i: number, j: number): number { return (i + 32768) * 65536 + (j + 32768); }
	/** Whether `b` overlaps any box added so far. */
	hits(b: Box): boolean {
		if (!(b[2] > b[0] && b[3] > b[1])) return false;
		const c = this.cell, B = this.boxes;
		const i0 = Math.floor(b[0] / c), j0 = Math.floor(b[1] / c), i1 = Math.floor((b[2] - 1e-6) / c), j1 = Math.floor((b[3] - 1e-6) / c);
		for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
			const list = this.cells.get(BoxGrid.key(i, j));
			if (!list) continue;
			for (const k of list) {
				const o = k * 4;
				if (b[0] < B[o + 2] && b[2] > B[o] && b[1] < B[o + 3] && b[3] > B[o + 1]) return true;
			}
		}
		return false;
	}
	add(b: Box): void {
		if (!(b[2] > b[0] && b[3] > b[1])) return;
		const k = this.boxes.length / 4;
		this.boxes.push(b[0], b[1], b[2], b[3]);
		const c = this.cell;
		const i0 = Math.floor(b[0] / c), j0 = Math.floor(b[1] / c), i1 = Math.floor((b[2] - 1e-6) / c), j1 = Math.floor((b[3] - 1e-6) / c);
		for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
			const key = BoxGrid.key(i, j);
			let list = this.cells.get(key);
			if (!list) { list = []; this.cells.set(key, list); }
			if (!list.length) this.live.push(list);
			list.push(k);
		}
	}
}

/** Whether a label is showing, and since when it has wanted the other state. */
export interface LabelMemory { shown: boolean; since: number }
/** Labels change only once the wish has held this long (ms): slower to hide
 *  than to show, so a brief crossing while the space turns leaves it alone. */
export const LABEL_SHOW_MS = 500;
export const LABEL_HIDE_MS = 700;

/** Timed hysteresis: move `mem` toward `want` at time `t`. `now` applies it
 *  at once (dimmed by a selection, or nothing moves to blink against). */
export function settleLabel(mem: LabelMemory, want: boolean, t: number, now = false): void {
	if (want === mem.shown) { mem.since = 0; return; }
	if (now) { mem.shown = want; mem.since = 0; return; }
	if (!mem.since) mem.since = t;
	if (t - mem.since > (want ? LABEL_SHOW_MS : LABEL_HIDE_MS)) { mem.shown = want; mem.since = 0; }
}

/** One label (or open card) in a declutter pass. The caller keeps these
 *  between frames and refreshes the fields. */
export interface LabelItem {
	rank: number;
	/** A fixed order among equals (the node's index). */
	order: number;
	/** The box it would occupy (drift included). */
	box: Box;
	mem: LabelMemory;
	/** An open card: claims its box, never hides. */
	fixed?: boolean;
	/** May it show at all? (false: at the back of the space, or dimmed.) */
	eligible: boolean;
	/** Change at once rather than after the timed hysteresis. */
	now?: boolean;
	/** Scratch for the core box (reused). */
	core?: Box;
}

/** Most important first; among equals a label already showing keeps its
 *  place, then a fixed order (sorting by depth made neighbours swap as the
 *  space turned — labels blinked, 2026-11-25). */
export function labelOrder(a: LabelItem, b: LabelItem): number {
	return Number(!a.fixed) - Number(!b.fixed) || a.rank - b.rank || Number(!a.mem.shown) - Number(!b.mem.shown) || a.order - b.order;
}

/**
 * Decide which labels show: `items` are sorted in place, then each claims its
 * box unless a more important one (or a reserved area such as the controls)
 * already holds it. Updates every item's `mem`. `reserved` boxes go in first.
 */
export function declutterLabels(items: LabelItem[], t: number, grid: BoxGrid, reserved: readonly Box[] = []): void {
	grid.reset();
	for (const r of reserved) grid.add(r);
	items.sort(labelOrder);
	for (const it of items) {
		if (it.fixed) { grid.add(it.box); continue; }
		const core = labelCore(it.core ?? (it.core = [0, 0, 0, 0]), it.box, it.mem.shown);
		const want = it.eligible && !grid.hits(core);
		settleLabel(it.mem, want, t, !!it.now);
		if (it.mem.shown) grid.add(core);
	}
}

/**
 * A second, smaller chance for labels that lost their place (2026-12-07,
 * operator: "optimize the graph visual"): an overview panel that would cover a
 * dot or a name falls back to its NAME alone (its first line, unboxed), placed
 * in what the first pass left free — only if even that collides does the node
 * draw as a bare dot. Same order, hysteresis and claiming as the first pass.
 */
export function placeFallbacks(items: LabelItem[], t: number, grid: BoxGrid): void {
	items.sort(labelOrder);
	for (const it of items) {
		const core = labelCore(it.core ?? (it.core = [0, 0, 0, 0]), it.box, it.mem.shown);
		const want = it.eligible && !grid.hits(core);
		settleLabel(it.mem, want, t, !!it.now);
		if (it.mem.shown) grid.add(core);
	}
}

// ── tapered branches ──────────────────────────────────────────────────────

type P2 = { x: number; y: number };
/**
 * A link's route at right angles, lying FLAT on the table (2026-12-07,
 * operator: "90 degree angles" → "need some perspective" → "some angles are
 * going downwards — just do flat"). Out of the parent along the tree's columns
 * (x), across the table to the child's row (z), then along x into the child —
 * all at the parent's height, so no run ever drops or climbs (the step down to
 * the child's height read as links falling, and it changed length as the dots
 * floated). The last run meets the child wherever it floats; the slope that
 * leaves is a few units over a column's length, i.e. flat. Projected, the runs
 * keep the table's perspective. The turn sits `reach` from the parent, never
 * past half the run, so siblings share one trunk. Zero-length runs dropped.
 */
export function elbowRoute3D(a: Vec3, b: Vec3, reach: number): Vec3[] {
	const dx = b.x - a.x;
	const xe = a.x + Math.sign(dx || 1) * Math.min(Math.abs(dx) / 2, reach);
	const pts: Vec3[] = [a, v(xe, a.y, a.z), v(xe, a.y, b.z), b];
	return pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z) > 0.05);
}

/**
 * How each link runs, planned once per tree shape (2026-12-08, operator: "graph
 * with all parallel spawn looks boring" → rounded elbows; "some can go non 90
 * degree (180, 270)"). Per parent, the children on each side of its row are
 * taken nearest first and shared among up to TURN_LANES lanes; the nearest
 * lane turns latest and each farther one earlier — a staircase of turns, and no
 * two links of a parent cross. Children in one lane turn at one place with one
 * corner radius, so they read as one trunk that splits; staggering every child
 * a few pixels apart drew a bundle of near-parallel, overlapping curves
 * (2026-12-08, operator: "some curves overlap"). The OUTERMOST child on a side may
 * leave differently (seeded per parent and side):
 *  - "side": straight out sideways (heading 90°/270°), then along its row;
 *  - "hook": sideways a little, BACK behind the parent (heading 180°), across,
 *    then forward — a switchback, like a metro line looping round a station.
 * A child within half a row of the parent's row is "straight" (along the trunk,
 * stepping just before the child), or "direct" — one line — when no sibling
 * turns off the trunk.
 * Both stay in the parent's own band of rows and behind its first turn, so they
 * cross nothing. `skip` (the "+" leaves) is planned after the rest: it follows
 * the outermost real child on its side, so it never changes another link.
 * `radius` is a 0–1 seed for the corner arcs (see roundCorners).
 */
export type RoutePlan = { kind: "elbow" | "side" | "hook" | "straight" | "direct"; turn: number; lift: number; back: number; radius: number; shareDz: number };
/** At most this many turn lanes per side of a parent: closer than a lane apart,
 *  staggered turns read as a bundle of near-parallel, overlapping curves. */
export const TURN_LANES = 3;
export function planRoutes(edges: ReadonlyArray<{ id: string; source: string; target: string }>, pos: ReadonlyMap<string, Vec3>, reach: number, skip: ReadonlySet<string> = new Set()): Map<string, RoutePlan> {
	const out = new Map<string, RoutePlan>();
	// Less than half a row off the parent's row counts as the same row: a child
	// a few units off (row heights differ by kind) is not a "side", and a
	// switchback squeezed into that gap drew a knot (2026-12-08, operator: "from
	// On a real GPU to Sandbox, very weird curve").
	const row = rowHeight("experiment") * TREE_Z;
	const sideOf = (dz: number) => (Math.abs(dz) < row * 0.5 ? 0 : Math.sign(dz));
	const bySource = new Map<string, Array<{ id: string; b: Vec3; dz: number; dx: number; skip: boolean }>>();
	for (const e of edges) {
		const a = pos.get(e.source), b = pos.get(e.target);
		if (!a || !b) continue;
		const list = bySource.get(e.source) ?? [];
		list.push({ id: e.id, b, dz: b.z - a.z, dx: b.x - a.x, skip: skip.has(e.target) });
		bySource.set(e.source, list);
	}
	for (const [source, kids] of bySource) {
		// ONE span for every turn of a parent: half its SHORTEST real link, at
		// most `reach`. Children reach different lengths (fronds, 2026-12-14), and
		// a per-child span split a lane's shared turn and could set a far sibling's
		// turn past a short one's switchback; capped by the shortest, every turn
		// sits before every child (and before any child's hook behind it).
		const span = Math.min(reach, ...kids.filter((c) => !c.skip).map((c) => Math.abs(c.dx) / 2));
		for (const s of [-1, 1]) {
			const side = kids.filter((k) => !k.skip && sideOf(k.dz) === s).sort((p, q) => Math.abs(p.dz) - Math.abs(q.dz));
			const n = side.length;
			let lanes = side;
			// Only a child at least a row out leaves sideways or loops back:
			// closer, the shape has no room and reads as a knot.
			const last = side[n - 1];
			if (last && Math.abs(last.dz) >= row * 0.9) {
				const pick = hash01(`${source}|${s}`, 11);
				const base = { turn: 0, lift: 0, back: 0, radius: hash01(last.id, 5), shareDz: 0 };
				if (pick < 0.3) { out.set(last.id, { ...base, kind: "side" }); lanes = side.slice(0, -1); }
				else if (pick < 0.55) {
					out.set(last.id, { ...base, kind: "hook", lift: Math.abs(last.dz) * (0.22 + 0.16 * hash01(last.id, 13)), back: reach * (0.28 + 0.2 * hash01(last.id, 17)) });
					lanes = side.slice(0, -1);
				}
			}
			// The rest share a few lanes, nearest first: the nearest lane turns
			// latest, each farther one earlier (so nothing crosses), a lane's
			// children turn at ONE place with ONE corner radius — a single trunk
			// that splits, not a bundle of near-misses.
			const m = lanes.length, k = Math.min(m, TURN_LANES);
			const laneOf = (i: number) => Math.floor((i * k) / Math.max(1, m));
			lanes.forEach((c, i) => {
				const lane = laneOf(i);
				const first = lanes[lanes.findIndex((_, q) => laneOf(q) === lane)];
				const f = (k > 1 ? 0.95 - lane * (0.6 / (k - 1)) : 0.75) + (hash01(`${source}|${s}|${lane}`, 3) - 0.5) * 0.1;
				out.set(c.id, { kind: "elbow", turn: span * f, lift: 0, back: 0, radius: hash01(`${source}|${s}|${lane}`, 5), shareDz: Math.abs(first.dz) });
			});
			// The "+" leaf follows the outermost real child (same corners).
			const outer = last ? out.get(last.id) : undefined;
			for (const c of kids) {
				if (!c.skip || sideOf(c.dz) !== s) continue;
				// With no real child on its side it leaves sideways at the parent: a
				// turn out along the trunk crossed a near-row sibling's slanted line.
				out.set(c.id, outer && Math.abs(c.dz) > Math.abs(last.dz) ? { ...outer } : { kind: "side", turn: 0, lift: 0, back: 0, radius: hash01(c.id, 5), shareDz: 0 });
			}
		}
		// On the parent's row (or within half a row of it): along the trunk, with
		// any small step made just before the child, past every sibling's turn.
		// With no sibling turning off the trunk there is nothing to pass: one
		// straight line into the child — a step squeezed into a few units of
		// height drew a "weird hiccup angle" (2026-12-08, operator: My Serving
		// Lab → GPU check). The "+" leaf doesn't count, so selecting reshapes nothing.
		const turning = kids.some((c) => !c.skip && out.has(c.id) && out.get(c.id)!.kind !== "straight");
		for (const c of kids) if (!out.has(c.id)) out.set(c.id, { kind: turning || c.skip ? "straight" : "direct", turn: 0, lift: 0, back: 0, radius: hash01(c.id, 5), shareDz: 0 });
	}
	return out;
}

/** A link's route by its plan: flat at the parent's height (see elbowRoute3D). */
export function branchRoute3D(a: Vec3, b: Vec3, plan: RoutePlan): Vec3[] {
	const fwd = Math.sign(b.x - a.x || 1);
	let pts: Vec3[];
	if (plan.kind === "hook") {
		const z1 = a.z + Math.sign(b.z - a.z) * plan.lift, xb = a.x - fwd * plan.back;
		pts = [a, v(a.x, a.y, z1), v(xb, a.y, z1), v(xb, a.y, b.z), b];
	} else if (plan.kind === "direct") {
		pts = [a, b];
	} else if (plan.kind === "straight") {
		const xj = b.x - fwd * Math.abs(b.x - a.x) * 0.15;
		pts = [a, v(xj, a.y, a.z), v(xj, a.y, b.z), b];
	} else {
		const xe = a.x + fwd * Math.min(Math.abs(b.x - a.x) / 2, plan.kind === "side" ? 0 : plan.turn);
		pts = [a, v(xe, a.y, a.z), v(xe, a.y, b.z), b];
	}
	return pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z) > 0.05);
}

/**
 * Soft corners (screen space): each corner of a route becomes a quadratic arc
 * of radius up to `r`, never eating more than half of a run shared with
 * another corner (or more than 60% of the last run, so a link still arrives
 * straight). Ends stay where they are; straight-through points are kept.
 */
export function roundCorners(pts: P2[], r: number, steps = 6): P2[] {
	if (pts.length < 3 || r <= 0) return pts;
	const out: P2[] = [pts[0]];
	// No point within half a pixel of the last: an arc that starts where a run
	// (or the arc before it) ends left zero-length steps, and the flowing dashes
	// drew mitred spikes there that flickered like arrowheads (2026-12-08).
	const push = (q: P2) => { const l = out[out.length - 1]; if (Math.hypot(q.x - l.x, q.y - l.y) >= 0.5) out.push(q); };
	for (let i = 1; i < pts.length - 1; i++) {
		const p = pts[i], a = pts[i - 1], b = pts[i + 1];
		const lin = Math.hypot(p.x - a.x, p.y - a.y), lout = Math.hypot(b.x - p.x, b.y - p.y);
		if (lin < 1e-6 || lout < 1e-6) continue;
		const ui = { x: (p.x - a.x) / lin, y: (p.y - a.y) / lin }, uo = { x: (b.x - p.x) / lout, y: (b.y - p.y) / lout };
		if (Math.abs(ui.x * uo.y - ui.y * uo.x) < 0.02 && ui.x * uo.x + ui.y * uo.y > 0) { push(p); continue; }
		const rr = Math.min(r, i === 1 ? lin : lin / 2, i === pts.length - 2 ? lout * 0.6 : lout / 2);
		const s = { x: p.x - ui.x * rr, y: p.y - ui.y * rr }, e = { x: p.x + uo.x * rr, y: p.y + uo.y * rr };
		for (let k = 0; k <= steps; k++) {
			const t = k / steps, u = 1 - t;
			push({ x: u * u * s.x + 2 * u * t * p.x + t * t * e.x, y: u * u * s.y + 2 * u * t * p.y + t * t * e.y });
		}
	}
	const end = pts[pts.length - 1], last = out[out.length - 1];
	if (Math.hypot(end.x - last.x, end.y - last.y) < 0.5 && out.length > 1) out[out.length - 1] = end; else out.push(end);
	return out;
}

/** The route as an SVG path (the halo and the flow of light ride it). */
export function polylinePath(pts: P2[]): string {
	return pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

/** The point halfway along the route, by length (where a link's label sits). */
export function midpointAlong(pts: P2[]): P2 {
	const seg = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
	let left = seg.reduce((x, y) => x + y, 0) / 2;
	for (let i = 0; i < seg.length; i++) {
		if (left <= seg[i] && seg[i] > 0) {
			const t = left / seg[i];
			return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
		}
		left -= seg[i];
	}
	return pts[pts.length - 1];
}

/**
 * A branch as a filled shape along a route of straight runs, `w0` wide where it
 * leaves its parent and `w1` where it reaches the child (2026-11-30, operator:
 * "the links need to be designed more carefully"). Tapered edges are the
 * clearest way to show which end is the parent (Holten & van Wijk 2009) — no
 * arrowheads. Siblings start at the same point, so their thick roots read as
 * one trunk that splits. Corners are mitred, so a right-angle turn stays
 * square. Returns an SVG path (closed outline), in screen pixels.
 */
export function taperedRoute(route: P2[], w0: number, w1: number, perRun = 6): string {
	// Each run cut into pieces so the eased taper reads along it.
	const pts: P2[] = [route[0]];
	for (let i = 1; i < route.length; i++) {
		// Long runs in up to perRun pieces; an arc's short steps stay whole.
		const pieces = Math.max(1, Math.min(perRun, Math.ceil(Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y) / 12)));
		for (let k = 1; k <= pieces; k++) {
			const t = k / pieces;
			pts.push({ x: route[i - 1].x + (route[i].x - route[i - 1].x) * t, y: route[i - 1].y + (route[i].y - route[i - 1].y) * t });
		}
	}
	if (pts.length < 2) pts.push({ x: pts[0].x + 0.01, y: pts[0].y });
	const len = [0];
	for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
	const total = len[len.length - 1] || 1;
	const normal = (p: P2, q: P2) => {
		const x = q.x - p.x, y = q.y - p.y, l = Math.hypot(x, y) || 1;
		return { x: -y / l, y: x / l };
	};
	const left: string[] = [], right: string[] = [];
	for (let i = 0; i < pts.length; i++) {
		const nIn = i > 0 ? normal(pts[i - 1], pts[i]) : normal(pts[0], pts[1]);
		const nOut = i < pts.length - 1 ? normal(pts[i], pts[i + 1]) : nIn;
		// The mitre: along the two normals' bisector, long enough that each side
		// keeps its width (√2 × at a right angle).
		let mx = nIn.x + nOut.x, my = nIn.y + nOut.y;
		const ml = Math.hypot(mx, my) || 1;
		mx /= ml; my /= ml;
		const cos = Math.max(0.5, mx * nIn.x + my * nIn.y);
		// Ease the taper: most of the narrowing happens early, like a real branch.
		const t = len[i] / total;
		const hw = (w1 + (w0 - w1) * Math.pow(1 - t, 1.6)) / 2 / cos;
		left.push(`${(pts[i].x + mx * hw).toFixed(1)},${(pts[i].y + my * hw).toFixed(1)}`);
		right.push(`${(pts[i].x - mx * hw).toFixed(1)},${(pts[i].y - my * hw).toFixed(1)}`);
	}
	return `M${left.join(" L")} L${right.reverse().join(" L")} Z`;
}

/** How wide a branch starts, by its parent's depth: the app's branches are the
 *  trunk, each layer out thinner. */
export function branchWidth(parentDepth: number): number {
	return [7, 4.6, 3.2, 2.4][Math.max(0, Math.min(3, parentDepth))];
}

/** The map's one-line how-to, for the pointer in hand. A touch screen has no right button and no wheel: one finger
 *  moves the map, two pinch to zoom, and the Tilted / Flat switch tilts it (2026-12-20: a phone was told to
 *  "right-drag to tilt"). */
export function mapHintWords(touch: boolean): string {
	return touch
		? "Drag to move · pinch to zoom · Tilted or Flat to tilt · tap a dot to open it"
		: "Drag to move · scroll or pinch to zoom · right-drag to tilt · click a dot to open it";
}
