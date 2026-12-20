// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { mapHintWords } from "./space3d";
import { TREE_X, TREE_Z, TURN_LANES, branchRoute3D, branchWidth, elbowRoute3D, planRoutes, roundCorners, midpointAlong, polylinePath, taperedRoute, coneDirections, layoutSpace, project, depthCue, frameCamera, mixCamera, sceneFloor, dustField, hash01, HOME, HOME_FLAT, stepCameraSpring, nearestYaw, ZERO_VEL,
	BOB_UNITS, BoxGrid, LABEL_HIDE_MS, LABEL_KEEP, LABEL_SHOW_MS, boxesOverlap, declutterLabels, driftEnvelope, labelBox, labelRank, placeFallbacks, settleLabel, type Box, type LabelItem, type Vec3 } from "./space3d";
import type { MapNode } from "./research-map";
import { TREE_COL, rowHeight } from "./research-tree";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

check("cone directions are unit vectors inside the cone, distinct", () => {
	const ax = { x: 0, y: 0, z: 1 };
	const ds = coneDirections(ax, 7, 0.5);
	ok(ds.length === 7, "count");
	for (const d of ds) {
		ok(near(Math.hypot(d.x, d.y, d.z), 1, 1e-9), "unit");
		ok(Math.acos(Math.max(-1, Math.min(1, d.z))) <= 0.5 + 1e-9, "inside the cone");
	}
	const keys = new Set(ds.map((d) => `${d.x.toFixed(4)},${d.y.toFixed(4)},${d.z.toFixed(4)}`));
	ok(keys.size === 7, "distinct");
	ok(coneDirections(ax, 1, 0.5)[0].z === 1, "one child sits on the axis");
});

const tree: MapNode[] = [
	{ id: "app:a", kind: "app", depth: 0, ref: "a" },
	...["e1", "e2", "e3"].map((e) => ({ id: `exp:${e}`, kind: "experiment" as const, depth: 1, ref: e, parent: "app:a" })),
	...["v1", "v2", "v3", "v4"].map((v) => ({ id: `ver:e1:${v}`, kind: "version" as const, depth: 2, ref: v, parent: "exp:e1" })),
];

check("layout: a tree on the table — app on the left, each depth a column further right, nothing touching", () => {
	const pos = layoutSpace(tree);
	const x = (id: string) => pos.get(id)!.x;
	ok(x("app:a") < x("exp:e1") && x("exp:e1") < x("ver:e1:v1"), "columns run left to right by depth");
	// Columns wander a little (±12%) and some branches reach further (≤35%): never a full column apart.
	const col = TREE_COL * TREE_X;
	ok(Math.abs(x("exp:e1") - x("exp:e2")) < col * 0.6 && Math.abs(x("exp:e2") - x("exp:e3")) < col * 0.6, "siblings share a column, give or take");
	ok(x("ver:e1:v1") - x("exp:e1") > col * 0.7, "the next column is clearly further right");
	const zs = ["v1", "v2", "v3", "v4"].map((v) => pos.get(`ver:e1:${v}`)!.z);
	for (let i = 1; i < zs.length; i++) ok(zs[i] > zs[i - 1] + 40, "siblings spread into the table, in order");
	const pts = [...pos.values()];
	for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
		ok(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y, pts[i].z - pts[j].z) > 40, "nodes apart");
	}
});

check("the layout is organic but stable: same ids, same places; every node floats at one height (links lie flat)", () => {
	const a = layoutSpace(tree), b = layoutSpace(tree);
	for (const [id, p] of a) { const q = b.get(id)!; ok(p.x === q.x && p.y === q.y && p.z === q.z, `${id} stable`); }
	const ys = new Set([...a.values()].map((p) => p.y.toFixed(3)));
	ok(ys.size === 1, `one height for every node (${[...ys].join(", ")})`);
});

check("the floor is a table under every node, with a lane under each column", () => {
	const pos = layoutSpace(tree);
	const f = sceneFloor(pos);
	ok([...pos.values()].every((p) => p.y < f.y - 60), "floor below all");
	ok(f.lanes.length >= 3, `a lane under every column (${f.lanes.map((r) => r.toFixed(0)).join(",")})`);
	ok([...pos.values()].every((p) => p.x > f.box.x0 && p.x < f.box.x1 && p.z > f.box.z0 && p.z < f.box.z1), "every node over the table");
	const d = dustField(40, 500, -200, 200);
	ok(d.length === 40 && d.every((m) => Math.hypot(m.x, m.z) <= 500 && m.y >= -200 && m.y <= 200), "dust inside its cylinder");
	ok(hash01("x", 1) !== hash01("x", 2) && hash01("x", 1) === hash01("x", 1), "hash streams differ, and are stable");
});

check("versions hang off their own experiment: the next column, spread around its row", () => {
	const pos = layoutSpace(tree);
	const e1 = pos.get("exp:e1")!, e2 = pos.get("exp:e2")!;
	const vz = ["v1", "v2", "v3", "v4"].map((v) => pos.get(`ver:e1:${v}`)!.z);
	ok(Math.min(...vz) < e1.z && e1.z < Math.max(...vz), "e1 sits in the middle of its versions");
	ok(Math.max(...vz) < e2.z, "e2's row comes after all of e1's versions");
});

check("the app sits at the origin and stays there as layers fold and unfold", () => {
	const pos = layoutSpace(tree);
	const app = pos.get("app:a")!;
	ok(Math.abs(app.x) < 1e-6 && Math.abs(app.z) < 1e-6, "app at the origin");
	const folded = layoutSpace(tree, new Set(["exp:e1"]));
	const app2 = folded.get("app:a")!;
	ok(Math.abs(app2.x) < 1e-6 && Math.abs(app2.z) < 1e-6, "still at the origin with a fold");
	ok(Math.abs(folded.get("exp:e1")!.x - pos.get("exp:e1")!.x) < 1e-6, "a node's column doesn't move when something folds");
});

check("many workflows still grow to the right of the app (no mind map), the app leftmost", () => {
	const t: MapNode[] = [
		{ id: "app:q", kind: "app", depth: 0, ref: "q" },
		...Array.from({ length: 10 }, (_, i) => ({ id: `wf:${i}`, kind: "workflow" as const, depth: 1, ref: `w${i}`, parent: "app:q" })),
		...Array.from({ length: 20 }, (_, i) => ({ id: `exp:${i}`, kind: "experiment" as const, depth: 2, ref: `e${i}`, parent: `wf:${i % 10}` })),
	];
	const pos = layoutSpace(t);
	const ax = pos.get("app:q")!.x;
	ok([...pos.values()].every((p) => p.x >= ax - 1), "nothing left of the app");
	for (let i = 0; i < 20; i++) ok(pos.get(`exp:${i}`)!.x > pos.get(`wf:${i % 10}`)!.x, `exp:${i} right of its workflow`);
});

check("links run at right angles flat on the table: no run climbs or drops; siblings share the turn", () => {
	const a = { x: 0, y: -56, z: 0 };
	const r1 = elbowRoute3D(a, { x: 400, y: -40, z: 120 }, 80), r2 = elbowRoute3D(a, { x: 420, y: -40, z: -90 }, 80);
	ok(r1.length === 4 && r1[1].x === 80 && r1[2].z === 120, `x, then z, then into the child (${JSON.stringify(r1)})`);
	ok(r2[1].x === r1[1].x && r2[1].z === r1[1].z, "siblings turn at the same place (one trunk)");
	ok(r1.slice(1, -1).every((p) => p.y === a.y), "the corners sit at the parent's height");
	ok(r1.slice(1).every((p, i) => Math.abs(p.y - r1[i].y) < 0.1 * Math.hypot(p.x - r1[i].x, p.z - r1[i].z) || p.y === r1[i].y), "no run is steep (no drop to the child's height)");
	ok(elbowRoute3D(a, { x: 100, y: -40, z: 50 }, 80)[1].x === 50, "a short run turns halfway, never past it");
	ok(elbowRoute3D(a, { x: -300, y: -40, z: 50 }, 80)[1].x === -80, "a leftward child turns leftward");
	ok(elbowRoute3D(a, { x: 300, y: -56, z: 0 }, 80).length === 3, "same row and height: no zero-length runs");
	// Projected, the runs are not all level/upright on screen: perspective shows.
	const cam = { ...HOME };
	const scr = r1.map((p) => project(p, cam, 1000, 700));
	ok(scr.slice(1).some((q, i) => Math.abs(q.x - scr[i].x) > 0.5 && Math.abs(q.y - scr[i].y) > 0.5), "seen from the home camera, a run slants with the table");
	const m = midpointAlong([{ x: 0, y: 0 }, { x: 34, y: 0 }, { x: 34, y: 100 }, { x: 200, y: 100 }]);
	ok(Math.abs(m.x - 50) < 0.01 && Math.abs(m.y - 100) < 0.01, `label halfway along by length (${m.x}, ${m.y})`);
	ok(polylinePath([{ x: 0, y: 0 }, { x: 1, y: 2 }]) === "M0.0,0.0 L1.0,2.0", "path text");
});

check("links vary but never cross: staggered turns, outermost may go sideways or loop back (180°)", () => {
	// Proper crossings between two segments on the table (x, z); shared ends and
	// collinear overlaps (a shared trunk) don't count.
	type S = [Vec3, Vec3];
	const crosses = ([p, q]: S, [r, t]: S) => {
		const o = (a: Vec3, b: Vec3, c: Vec3) => Math.sign(Math.round(((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) * 1000));
		const o1 = o(p, q, r), o2 = o(p, q, t), o3 = o(r, t, p), o4 = o(r, t, q);
		return o1 * o2 < 0 && o3 * o4 < 0;
	};
	const kinds = new Set<string>();
	const reach = 0.35 * TREE_COL * TREE_X;
	for (let seed = 0; seed < 60; seed++) {
		const n = 1 + (seed % 7), src = `exp:${seed}`;
		const pos = new Map<string, Vec3>([[src, { x: 0, y: -48, z: 0 }]]);
		const edges: Array<{ id: string; source: string; target: string }> = [];
		for (let i = 0; i < n; i++) {
			const id = `v:${seed}:${i}`;
			pos.set(id, { x: TREE_COL * TREE_X, y: -48, z: (i - (n - 1) / 2) * 110 });
			edges.push({ id: `e:${id}`, source: src, target: id });
		}
		// The "+" leaf one row past the last child.
		pos.set(`add:${seed}`, { x: TREE_COL * TREE_X, y: -48, z: ((n - 1) / 2 + 1) * 110 });
		const withAdd = [...edges, { id: `e:add:${seed}`, source: src, target: `add:${seed}` }];
		const plans = planRoutes(withAdd, pos, reach, new Set([`add:${seed}`]));
		const bare = planRoutes(edges, pos, reach);
		for (const e of edges) ok(JSON.stringify(plans.get(e.id)) === JSON.stringify(bare.get(e.id)), `the + leaf changes no other link (${e.id})`);
		const routes = withAdd.map((e) => { const r = branchRoute3D(pos.get(src)!, pos.get(e.target)!, plans.get(e.id)!); kinds.add(plans.get(e.id)!.kind); return r; });
		for (const r of routes) ok(r.every((p) => p.y === -48), "every run flat");
		const segs = routes.map((r) => r.slice(1).map((p, i) => [r[i], p] as S));
		for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++)
			for (const s1 of segs[i]) for (const s2 of segs[j]) ok(!crosses(s1, s2), `${withAdd[i].id} crosses ${withAdd[j].id}`);
		// One side's elbows turn earlier the farther out they go.
		const lower = edges.filter((e) => pos.get(e.target)!.z > 1).map((e) => plans.get(e.id)!).filter((pl) => pl.kind === "elbow");
		for (let i = 1; i < lower.length; i++) ok(lower[i].turn <= lower[i - 1].turn, `farther never turns later (seed ${seed})`);
		// Lanes: at most TURN_LANES turn places per side, well apart, and one corner
		// radius per place — no bundle of near-parallel curves.
		const span = Math.min(TREE_COL * TREE_X / 2, reach);
		const turns = [...new Set(lower.map((pl) => pl.turn))].sort((p, q) => p - q);
		ok(turns.length <= TURN_LANES, `at most ${TURN_LANES} lanes (${turns.length})`);
		for (let i = 1; i < turns.length; i++) ok(turns[i] - turns[i - 1] >= 0.18 * span, `lanes well apart (seed ${seed}: ${(turns[i] - turns[i - 1]).toFixed(1)})`);
		for (const t of turns) ok(new Set(lower.filter((pl) => pl.turn === t).map((pl) => `${pl.radius}|${pl.shareDz}`)).size === 1, "one lane, one corner");
	}
	ok(kinds.has("elbow") && kinds.has("side") && kinds.has("hook"), `all three shapes appear (${[...kinds]})`);
	// A child a few units off its parent's row (row heights differ by kind) is the
	// same row: no sideways exit, no switchback knot.
	for (let k = 0; k < 40; k++) {
		const pos = new Map<string, Vec3>([[`f:${k}`, { x: 0, y: -48, z: 0 }], [`c:${k}`, { x: TREE_COL * TREE_X, y: -48, z: (k % 2 ? 1 : -1) * (4 + k) }]]);
		const pl = planRoutes([{ id: `e:${k}`, source: `f:${k}`, target: `c:${k}` }], pos, reach).get(`e:${k}`)!;
		ok(pl.kind === "direct", `a lone near-row child is one straight line (dz ${4 + k}: ${pl.kind})`);
		ok(branchRoute3D(pos.get(`f:${k}`)!, pos.get(`c:${k}`)!, pl).length === 2, "no hiccup: two points");
	}
	// Beside a sibling that turns off the trunk, it steps just before the child (passing the turn).
	{
		const pos = new Map<string, Vec3>([["f", { x: 0, y: -48, z: 0 }], ["near", { x: TREE_COL * TREE_X, y: -48, z: 6 }], ["far", { x: TREE_COL * TREE_X, y: -48, z: 2 * rowHeight("experiment") * TREE_Z }]]);
		const pl = planRoutes([{ id: "e1", source: "f", target: "near" }, { id: "e2", source: "f", target: "far" }], pos, reach);
		ok(pl.get("e1")!.kind === "straight", `near-row child beside a turning sibling steps late (${pl.get("e1")!.kind})`);
	}
	const hook = branchRoute3D({ x: 0, y: 0, z: 0 }, { x: 300, y: 0, z: 200 }, { kind: "hook", turn: 0, lift: 60, back: 40, radius: 0.5, shareDz: 0 });
	ok(hook.some((p, i) => i > 0 && p.x < hook[i - 1].x), "a hook runs back behind its parent (heading 180°)");
	ok(hook[1].x === 0 && hook[1].z === 60, "a hook leaves sideways first (heading 90°)");
});

check("soft corners: arcs within the radius, ends kept, straight points kept", () => {
	const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }];
	const r = roundCorners(pts, 20);
	ok(r[0] === pts[0] && r[r.length - 1] === pts[3], "ends unchanged");
	ok(!r.some((p) => (p.x === 100 && p.y === 0) || (p.x === 100 && p.y === 100)), "the sharp corners are gone");
	ok(r.every((p) => Math.min(Math.hypot(p.x - 100, p.y), Math.hypot(p.x - 100, p.y - 100), p.y === 0 && p.x <= 80 ? 0 : 1e9, p.y === 100 && p.x >= 120 ? 0 : 1e9) <= 20.001), "every new point within r of a corner");
	const tight = roundCorners([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 10 }], 50);
	ok(tight.every((p) => p.x >= 0 && p.x <= 20 && p.y >= 0 && p.y <= 10), "a short run caps the radius");
	ok(roundCorners([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }], 20).length === 3, "a straight-through point is kept as is");
	// Arcs that meet (or start at the route's start) leave no zero-length steps:
	// those drew flickering spikes under the flowing dashes.
	for (const q of [r, tight, roundCorners([{ x: 0, y: 0 }, { x: 0, y: 30 }, { x: -20, y: 30 }, { x: -20, y: 90 }, { x: 200, y: 90 }], 40)])
		ok(q.every((p, i) => i === 0 || Math.hypot(p.x - q[i - 1].x, p.y - q[i - 1].y) >= 0.5), "no zero-length steps");
});

// Fronds (2026-12-14, operator: "when many branches, the research graph tree looks too balanced"):
// whole seeded trees, crowded at every level, laid out and routed exactly as Space3D does.
function grownTree(seed: number): MapNode[] {
	const r = (k: number) => hash01(`tree:${seed}`, k);
	const out: MapNode[] = [{ id: `app:${seed}`, kind: "app", depth: 0, ref: "a" }];
	const wfs = 1 + Math.floor(r(1) * 9);
	for (let w = 0; w < wfs; w++) {
		const wid = `wf:${seed}:${w}`;
		out.push({ id: wid, kind: "workflow", depth: 1, ref: wid, parent: `app:${seed}` });
		const exps = Math.floor(hash01(wid, 2) * (w === 0 ? 22 : 9));
		for (let e = 0; e < exps; e++) {
			const eid = `exp:${seed}:${w}:${e}`;
			out.push({ id: eid, kind: "experiment", depth: 2, ref: eid, parent: wid });
			const vs = hash01(eid, 3) < 0.25 ? Math.floor(hash01(eid, 4) * 12) : 0;
			for (let v = 0; v < vs; v++) out.push({ id: `ver:${eid}:${v}`, kind: "version", depth: 3, ref: `v${v}`, parent: eid });
		}
	}
	return out;
}

check("grown trees: no two links cross ANYWHERE (across parents and depths), nodes stay apart, the + leaf moves nothing", () => {
	type S = [Vec3, Vec3];
	// A proper crossing, more than 2 units (well under a pixel) from every end: a
	// trunk that leaves its jittered row a hair off level touches the shared
	// trunk beside it — the two coincide on screen, they don't cross.
	const crosses = ([p, q]: S, [r, t]: S) => {
		const dx1 = q.x - p.x, dz1 = q.z - p.z, dx2 = t.x - r.x, dz2 = t.z - r.z;
		const den = dx1 * dz2 - dz1 * dx2;
		if (Math.abs(den) < 1e-9) return false;
		const u = ((r.x - p.x) * dz2 - (r.z - p.z) * dx2) / den, w = ((r.x - p.x) * dz1 - (r.z - p.z) * dx1) / den;
		const l1 = Math.hypot(dx1, dz1), l2 = Math.hypot(dx2, dz2);
		return u * l1 > 2 && (1 - u) * l1 > 2 && w * l2 > 2 && (1 - w) * l2 > 2;
	};
	const reach = 0.35 * TREE_COL * TREE_X;
	let crowded = 0;
	for (let seed = 0; seed < 40; seed++) {
		const nodes = grownTree(seed);
		const fold = new Set(seed % 3 ? [] : nodes.filter((n) => n.kind === "experiment" && hash01(n.id, 9) < 0.3).map((n) => n.id));
		const hiddenBy = (n: MapNode) => !!n.parent && fold.has(n.parent);
		const shown = nodes.filter((n) => !hiddenBy(n));
		// The + leaf under the biggest workflow (selected), as Space3D adds it.
		const big = `wf:${seed}:0`;
		const add: MapNode = { id: `add:${big}`, kind: "add", depth: 2, ref: big, parent: big };
		const pos = layoutSpace([...nodes, add], fold), bare = layoutSpace(nodes, fold);
		for (const n of nodes) { const a = pos.get(n.id)!, b = bare.get(n.id)!; ok(a.x === b.x && a.z === b.z, `seed ${seed}: + moved ${n.id}`); }
		const edges = [...shown, add].filter((n) => n.parent).map((n) => ({ id: `e:${n.id}`, source: n.parent!, target: n.id }));
		const plans = planRoutes(edges, pos, reach, new Set([add.id]));
		const segs = edges.map((e) => { const r = branchRoute3D(pos.get(e.source)!, pos.get(e.target)!, plans.get(e.id)!); return r.slice(1).map((p, i) => [r[i], p] as S); });
		for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++)
			for (const s1 of segs[i]) for (const s2 of segs[j]) ok(!crosses(s1, s2), `seed ${seed}: ${edges[i].id} crosses ${edges[j].id}`);
		const pts = [...shown, add].map((n) => pos.get(n.id)!);
		for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) ok(Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z) > 60, `seed ${seed}: nodes ${i}, ${j} apart`);
		if (nodes.filter((n) => n.parent === big).length >= 10) crowded++;
	}
	ok(crowded >= 5, `enough crowded workflows tried (${crowded})`);
});

check("grown trees: many children are not a mirror image; few stay a calm comb", () => {
	let tried = 0;
	for (let seed = 0; seed < 20; seed++) {
	const nodes = grownTree(seed).filter((n) => n.depth < 3);
	const pos = layoutSpace(nodes);
	for (const wf of nodes.filter((n) => n.kind === "workflow")) {
		const kids = nodes.filter((n) => n.parent === wf.id).map((n) => pos.get(n.id)!);
		if (kids.length < 10) continue;
		tried++;
		const p = pos.get(wf.id)!;
		const up = kids.filter((k) => k.z < p.z - 10).length, down = kids.filter((k) => k.z > p.z + 10).length;
		ok(Math.abs(up - down) >= 3, `${wf.id}: lopsided (${up} vs ${down})`);
		const xs = kids.map((k) => k.x - p.x);
		ok(Math.max(...xs) - Math.min(...xs) > 0.25 * TREE_COL * TREE_X, `${wf.id}: shoots of varied length`);
	}
	}
	ok(tried >= 3, `crowded workflows checked (${tried})`);
	// Three children: centred on the middle one, as before.
	const small: MapNode[] = [{ id: "a", kind: "app", depth: 0, ref: "a" }, { id: "w", kind: "workflow", depth: 1, ref: "w", parent: "a" },
		...[0, 1, 2].map((i) => ({ id: `e${i}`, kind: "experiment" as const, depth: 2, ref: `e${i}`, parent: "w" }))];
	const sp = layoutSpace(small);
	ok(Math.abs(sp.get("w")!.z - (sp.get("e0")!.z + sp.get("e2")!.z) / 2) < 12, "three children: the parent in their middle");
});

check("the + leaf never moves the tree: same places with or without it, clear of every node, beside a fold", () => {
	const base: MapNode[] = [
		{ id: "app", kind: "app", depth: 0, ref: "a" },
		...[0, 1, 2].map((i) => ({ id: `wf:${i}`, kind: "workflow" as const, depth: 1, ref: `w${i}`, parent: "app" })),
		...[0, 1, 2].map((i) => ({ id: `exp:${i}`, kind: "experiment" as const, depth: 2, ref: `e${i}`, parent: "wf:1" })),
		{ id: "exp:9", kind: "experiment", depth: 2, ref: "e9", parent: "wf:2" },
	];
	for (const [parent, folded] of [["wf:1", false], ["wf:1", true], ["app", false], ["wf:0", false]] as const) {
		const fold = new Set(folded ? [parent] : []);
		const without = layoutSpace(base, fold);
		const add: MapNode = { id: `add:${parent}`, kind: "add", depth: 2, ref: parent, parent };
		const withLeaf = layoutSpace([...base, add], fold);
		for (const n of base) {
			const a = without.get(n.id)!, b = withLeaf.get(n.id)!;
			ok(a.x === b.x && a.y === b.y && a.z === b.z, `${n.id} unmoved when + hangs off ${parent}${folded ? " (folded)" : ""}`);
		}
		const leaf = withLeaf.get(add.id)!;
		const hiddenUnder = (id: string) => folded && base.find((n) => n.id === id)?.parent === parent;
		const near = base.filter((n) => !hiddenUnder(n.id)).filter((n) => { const q = withLeaf.get(n.id)!; return Math.abs(q.x - leaf.x) < TREE_COL * TREE_X * 0.5 && Math.abs(q.z - leaf.z) < 54 * 1.6 * 0.8; });
		ok(near.length === 0, `+ under ${parent}${folded ? " (folded)" : ""} lands clear (${near.map((n) => n.id).join(",")})`);
		ok(leaf.x > withLeaf.get(parent)!.x, `+ under ${parent} is a column out`);
	}
});

check("tapered route: a closed outline, wide at the parent, narrow at the child, square at the turns", () => {
	const d = taperedRoute([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 100 }, { x: 150, y: 100 }], 8, 2, 4);
	ok(d.startsWith("M") && d.endsWith("Z"), "closed path");
	const pts = d.replace(/[MZ]/g, "").split(" L").map((q) => q.trim().split(",").map(Number));
	ok(pts.length === 26, `two sides of 13 points (${pts.length})`);
	const widthAt = (i: number) => Math.hypot(pts[i][0] - pts[pts.length - 1 - i][0], pts[i][1] - pts[pts.length - 1 - i][1]);
	ok(Math.abs(widthAt(0) - 8) < 0.2 && Math.abs(widthAt(12) - 2) < 0.2, `8 at the parent, 2 at the child (${widthAt(0).toFixed(2)}, ${widthAt(12).toFixed(2)})`);
	// The first corner (index 4) is mitred: its two sides sit diagonally off the corner point.
	ok(Math.abs(Math.abs(pts[4][0] - 50) - Math.abs(pts[4][1])) < 0.2 && Math.abs(pts[4][0] - 50) > 0.5, `mitred corner (${pts[4]})`);
	ok(branchWidth(0) > branchWidth(1) && branchWidth(1) > branchWidth(2) && branchWidth(9) === branchWidth(3), "thinner each layer out");
});

check("the camera spring settles on its target, overshoots only a hair, and stops", () => {
	const from = { yaw: 0, pitch: -0.45, zoom: 0.5, focusX: 0, focusY: 0 };
	const to = { yaw: 1.2, pitch: -0.18, zoom: 1.4, focusX: -220, focusY: 80 };
	let cam = from, vel = { ...ZERO_VEL }, t = 0, done = false, maxZoom = 0, maxStep = 0;
	while (!done && t < 5) {
		const prev = cam;
		({ cam, vel, done } = stepCameraSpring(cam, vel, to, 1 / 60));
		t += 1 / 60;
		maxZoom = Math.max(maxZoom, cam.zoom);
		maxStep = Math.max(maxStep, Math.hypot(cam.focusX - prev.focusX, cam.focusY - prev.focusY));
	}
	ok(done && t < 2, `settles (${t.toFixed(2)} s)`);
	ok(near(cam.zoom, to.zoom) && near(cam.focusX, to.focusX) && near(cam.yaw, to.yaw), "lands exactly on the target");
	ok(maxZoom < to.zoom + (to.zoom - from.zoom) * 0.08, `overshoot under 8% (${(maxZoom - to.zoom).toFixed(3)})`);
	ok(maxStep < 25, `no single 60 fps frame moves the view more than 25 px (${maxStep.toFixed(1)})`);
	// A slow frame (a hidden tab coming back) cannot blow it up.
	const big = stepCameraSpring(from, { ...ZERO_VEL }, to, 2);
	ok(Number.isFinite(big.cam.focusX) && Math.abs(big.cam.focusX) < 400, "a 2 s frame stays bounded");
});

check("a fly takes the short way round, however many turns were made", () => {
	ok(near(nearestYaw(10 * Math.PI + 0.1, 0.2), 10 * Math.PI + 0.2), "same turn");
	ok(near(nearestYaw(0.1, 2 * Math.PI - 0.1), -0.1), "across zero, backwards");
	ok(Math.abs(nearestYaw(3, -3) - 3) <= Math.PI, "never more than half a turn");
});

check("projection: origin lands at the centre; nearer is larger", () => {
	const p = project({ x: 0, y: 0, z: 0 }, HOME, 800, 600);
	ok(near(p.x, 400) && near(p.y, 300), "centre");
	const cam = { ...HOME, yaw: 0, pitch: 0 };
	const nearP = project({ x: 0, y: 0, z: 200 }, cam, 800, 600), farP = project({ x: 0, y: 0, z: -200 }, cam, 800, 600);
	ok(nearP.scale > farP.scale, "near is larger");
	ok(depthCue(nearP.scale, 1).alpha > depthCue(farP.scale, 1).alpha, "near is more opaque");
	ok(depthCue(farP.scale, 1).alpha >= 0.32 && depthCue(nearP.scale, 1).alpha <= 1, "alpha bounds");
});

check("flat view (Tree option): columns run left to right, rows top to bottom, no diagonal", () => {
	const a = project({ x: 0, y: 0, z: 0 }, HOME_FLAT, 800, 600);
	const right = project({ x: 300, y: 0, z: 0 }, HOME_FLAT, 800, 600);
	const down = project({ x: 0, y: 0, z: 200 }, HOME_FLAT, 800, 600);
	ok(right.x > a.x + 50 && near(right.y, a.y, 1.5), "a deeper column is to the right on the same line");
	ok(down.y > a.y + 50 && near(down.x, a.x, 1.5), "a lower row is straight below");
});

check("framing a path puts every point of it inside the box", () => {
	const pos = layoutSpace(tree);
	const path = ["app:a", "exp:e1", "ver:e1:v4"].map((id) => pos.get(id)!);
	const W = 900, H = 560;
	const cam = frameCamera(path, HOME, W, H);
	for (const p of path) {
		const q = project(p, cam, W, H);
		ok(q.x >= 60 && q.x <= W - 60 && q.y >= 46 && q.y <= H * 0.92 + 10, `inside: ${q.x.toFixed(0)},${q.y.toFixed(0)}`);
	}
});

check("camera mix takes the short way round", () => {
	const a = { ...HOME, yaw: 3.0 }, b = { ...HOME, yaw: -3.0 };
	const m = mixCamera(a, b, 0.5);
	ok(Math.abs(Math.abs(m.yaw) - Math.PI) < 0.05, `yaw ${m.yaw}`);
});

// ── labels that never overprint ──────────────────────────────────────────

check("label rank: selected > its path > app > workflow/node > experiment > suggestion > version", () => {
	const r = [
		labelRank("version", 2, { selected: true }),
		labelRank("version", 2, { onPath: true }),
		labelRank("app", 0),
		labelRank("workflow", 1),
		labelRank("experiment", 2),
		labelRank("suggested", 2),
		labelRank("version", 3),
	];
	for (let i = 1; i < r.length; i++) ok(r[i - 1] < r[i], `rank ${i - 1} before ${i}: ${r.join(",")}`);
	ok(labelRank("node", 1) === labelRank("workflow", 1), "a node groups workflows: same rank");
});

check("drift envelope: the bob band through the pitch, nothing for the app", () => {
	const e = driftEnvelope(0.7, -0.45);
	ok(near(e.y, BOB_UNITS * Math.cos(0.45) * 0.7), `y ${e.y}`);
	ok(e.x > 0 && e.x < e.y, "sway is smaller than the bob");
	const z = driftEnvelope(0.7, -0.45, false);
	ok(z.x === 0 && z.y === 0, "a still node reserves no band");
	const out = { x: 9, y: 9 };
	ok(driftEnvelope(1, 0, true, out) === out, "writes into the caller's object");
});

check("label box: offset and size scale with the node, grown by the envelope", () => {
	const b: Box = [0, 0, 0, 0];
	labelBox(b, 100, 50, { dx: 10, dy: -7, w: 80, h: 14 }, 2, { x: 1, y: 5 });
	ok(near(b[0], 119) && near(b[1], 31) && near(b[2], 281) && near(b[3], 69), `box ${b.join(",")}`);
});

check("box grid agrees with a brute-force overlap test", () => {
	const g = new BoxGrid(48);
	const placed: Box[] = [];
	const rnd = (i: number, k: number) => hash01(`grid:${i}`, k);
	for (let i = 0; i < 120; i++) {
		const x = -200 + rnd(i, 1) * 1200, y = -100 + rnd(i, 2) * 700;
		const b: Box = [x, y, x + 4 + rnd(i, 3) * 160, y + 4 + rnd(i, 4) * 40];
		const brute = placed.some((q) => boxesOverlap(b, q));
		ok(g.hits(b) === brute, `box ${i}: grid ${g.hits(b)} vs brute ${brute}`);
		if (rnd(i, 5) < 0.6) { g.add(b); placed.push(b); }
	}
	g.reset();
	ok(g.size === 0 && !g.hits([0, 0, 1e4, 1e4]), "reset empties it");
	ok(!g.hits([5, 5, 5, 20]), "an empty box hits nothing");
});

const item = (rank: number, order: number, box: Box, shown = false, extra: Partial<LabelItem> = {}): LabelItem =>
	({ rank, order, box, mem: { shown, since: 0 }, eligible: true, ...extra });

check("declutter: the more important label keeps its place, whatever the input order", () => {
	const g = new BoxGrid();
	const ver = item(6, 0, [100, 100, 200, 114], true);
	const exp = item(4, 1, [150, 105, 260, 119], true);
	declutterLabels([ver, exp], 1, g);
	ok(ver.mem.shown && exp.mem.shown, "nothing changes at once (no blinking)");
	declutterLabels([ver, exp], 1 + LABEL_HIDE_MS + 10, g);
	ok(!ver.mem.shown && exp.mem.shown, "the version gave way to the experiment");
	// Two hidden ones: only the winner appears, after the show delay.
	const a = item(5, 3, [0, 0, 50, 12]), b = item(5, 2, [10, 4, 60, 16]);
	declutterLabels([a, b], 1, g);
	ok(!a.mem.shown && !b.mem.shown, "not yet");
	declutterLabels([a, b], 2 + LABEL_SHOW_MS, g);
	ok(b.mem.shown && !a.mem.shown, "equal rank: the fixed order decides");
});

check("declutter: a label already showing keeps its place against an equal", () => {
	const g = new BoxGrid();
	const old = item(6, 9, [0, 0, 80, 14], true), fresh = item(6, 1, [20, 2, 100, 16]);
	for (const t of [1, 400, 900, 1600]) declutterLabels([fresh, old], t, g);
	ok(old.mem.shown && !fresh.mem.shown, "the showing one stays; the newcomer waits");
});

check("declutter: spatial hysteresis — a hair of overlap keeps, a hair of clearance is not enough", () => {
	const g = new BoxGrid();
	const top = item(4, 0, [0, 0, 100, 14], true);
	const under = item(6, 1, [0, 14 - LABEL_KEEP, 100, 28 - LABEL_KEEP], true);
	for (const t of [1, 2000]) declutterLabels([top, under], t, g);
	ok(top.mem.shown && under.mem.shown, "touching by ≤ the keep margin: both stay");
	// A hidden one must clear the showing label by LABEL_CLEAR − LABEL_KEEP.
	const hid = item(6, 1, [0, 14.5, 100, 28.5], false);
	for (const t of [1, 2000]) declutterLabels([top, hid], t, g);
	ok(!hid.mem.shown, "half a pixel clear is not clear enough to come back");
	const far = item(6, 2, [0, 20, 100, 34], false);
	for (const t of [1, 2000]) declutterLabels([top, far], t, g);
	ok(far.mem.shown, "clear by more than the margin: it comes back");
});

check("declutter: reserved corners, open cards and dimmed labels", () => {
	const g = new BoxGrid();
	const hint: Box = [0, 0, 400, 24];
	const under = item(2, 0, [100, 10, 180, 24], true);
	const card = item(6, 1, [300, 100, 500, 200], false, { fixed: true });
	const atCard = item(3, 2, [450, 150, 520, 164], true);
	const dim = item(4, 3, [700, 300, 760, 314], true, { eligible: false, now: true });
	for (const t of [1, 2000]) declutterLabels([dim, atCard, card, under], t, g, [hint]);
	ok(!under.mem.shown, "no label under the hint line");
	ok(!atCard.mem.shown, "an open card claims its box over any label");
	ok(!dim.mem.shown, "dimmed by a selection");
	const dim2 = item(4, 3, [700, 300, 760, 314], true, { eligible: false, now: true });
	declutterLabels([dim2], 1, g);
	ok(!dim2.mem.shown, "dimming applies at once");
});

check("a dot claimed first blocks another's panel; the panel falls back to its name where that fits", () => {
	const g = new BoxGrid();
	const mk = (box: Box, rank = 3): LabelItem => ({ rank, order: 0, box, mem: { shown: false, since: 0 }, eligible: true, now: true });
	// A dot of ANOTHER node at (130, 40), claimed before any label.
	const dot: Box = [126, 36, 134, 44];
	const panel = mk([100, 20, 260, 70]);
	declutterLabels([panel], 1, g, [dot]);
	ok(!panel.mem.shown, "the full panel would cover the dot: it gives way");
	const name = mk([100, 20, 200, 34]);
	placeFallbacks([name], 1, g);
	ok(name.mem.shown, "its name line alone clears the dot: shown");
	const g2 = new BoxGrid();
	const p2 = mk([100, 20, 260, 70]);
	declutterLabels([p2], 1, g2, [[110, 24, 118, 32]]);
	const n2 = mk([100, 20, 200, 34]);
	placeFallbacks([n2], 1, g2);
	ok(!p2.mem.shown && !n2.mem.shown, "a dot under the name too: a bare dot");
});

check("settleLabel: slower to hide than to show; a wish that lapses resets", () => {
	const m = { shown: false, since: 0 };
	settleLabel(m, true, 100); settleLabel(m, true, 100 + LABEL_SHOW_MS - 1);
	ok(!m.shown, "not before the show delay");
	settleLabel(m, false, 700);
	ok(m.since === 0, "the wish lapsed");
	settleLabel(m, true, 1000); settleLabel(m, true, 1001 + LABEL_SHOW_MS);
	ok(m.shown, "shown after the delay");
	settleLabel(m, false, 2000); settleLabel(m, false, 2001 + LABEL_SHOW_MS);
	ok(m.shown, "hiding waits longer");
	settleLabel(m, false, 2001 + LABEL_HIDE_MS);
	ok(!m.shown, "hidden after the hide delay");
});

check("a fan of 20 bobbing labels: once settled, no two shown names cross at any phase", () => {
	// Quant Research's "Long history": 20 versions fanned below the experiment,
	// rest points 9–15px apart, every dot bobbing out of phase.
	const g = new BoxGrid();
	const scale = 0.7, pitch = HOME.pitch;
	const env = driftEnvelope(scale, pitch);
	const m = { dx: 8, dy: -8, w: 130, h: 16 };
	const rest = Array.from({ length: 20 }, (_, i) => ({ x: 300 + i * 22 + hash01(`fan${i}`, 1) * 30, y: 200 + i * 11 + hash01(`fan${i}`, 2) * 4, ph: i * 2.399963 }));
	const items = rest.map((r, i) => item(6, i, labelBox([0, 0, 0, 0], r.x, r.y, m, 1, env), true));
	// The pass alongside an experiment label sitting in the middle of the fan.
	const expLabel = item(4, 99, labelBox([0, 0, 0, 0], 420, 300, m, 1, driftEnvelope(scale, pitch)), false);
	for (let t = 1; t < 4000; t += 100) declutterLabels([...items, expLabel], t, g);
	const shown = items.filter((x) => x.mem.shown);
	ok(expLabel.mem.shown, "the experiment's name wins its spot");
	ok(shown.length >= 4 && shown.length < 20, `some versions keep their names (${shown.length})`);
	const all = [...rest.map((r, i) => ({ r, on: items[i].mem.shown })), { r: { x: 420, y: 300, ph: 0.5 }, on: true }].filter((x) => x.on);
	for (let k = 0; k < 24; k++) {
		const th = (k / 24) * 2 * Math.PI;
		const boxes = all.map(({ r }) => labelBox([0, 0, 0, 0], r.x, r.y - env.y * Math.sin(th + r.ph), m, 1, { x: 0, y: 0 }));
		for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
			const a = boxes[i], b = boxes[j];
			const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
			ok(!(ox > 2 * LABEL_KEEP && oy > 2 * LABEL_KEEP), `labels ${i},${j} overprint at phase ${k}: ${ox.toFixed(1)}×${oy.toFixed(1)}`);
		}
	}
});

check("map hint: a touch screen is told touch gestures, never right-drag or click", () => {
	const t = mapHintWords(true), m = mapHintWords(false);
	ok(!/right-drag|click|scroll/.test(t) && /pinch/.test(t) && /tap a dot/.test(t), t);
	ok(/right-drag to tilt/.test(m) && /click a dot/.test(m), m);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
