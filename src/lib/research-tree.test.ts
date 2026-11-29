// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { ancestorsOf, boxOf, childrenOf, defaultCollapsed, edgePath, focusView, frameBox, layoutTree, openingView, treeShapeKey, zoomAt, TREE_COL, MIN_ZOOM } from "./research-tree";
import type { MapNode } from "./research-map";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

const tree: MapNode[] = [
	{ id: "app:a", kind: "app", depth: 0, ref: "a" },
	{ id: "wf:sim", kind: "workflow", depth: 1, ref: "sim", parent: "app:a" },
	{ id: "wf:gpu", kind: "workflow", depth: 1, ref: "gpu", parent: "app:a" },
	...["e1", "e2"].map((e) => ({ id: `exp:${e}`, kind: "experiment" as const, depth: 2, ref: e, parent: "wf:sim" })),
	...["v1", "v2", "v3"].map((v) => ({ id: `ver:e1:${v}`, kind: "version" as const, depth: 3, ref: v, parent: "exp:e1" })),
];

check("columns are depth, left to right", () => {
	const l = layoutTree(tree);
	ok(l.pos.get("app:a")!.x < l.pos.get("wf:sim")!.x, "app left of workflows");
	ok(l.pos.get("wf:sim")!.x === l.pos.get("wf:gpu")!.x, "same column for siblings");
	ok(l.pos.get("ver:e1:v1")!.x - l.pos.get("exp:e1")!.x === TREE_COL, "one column per level");
});

check("leaves stack in graph order without overlapping; parents centre on their children", () => {
	const l = layoutTree(tree);
	const ys = ["ver:e1:v1", "ver:e1:v2", "ver:e1:v3", "exp:e2", "wf:gpu"].map((id) => l.pos.get(id)!.y);
	for (let i = 1; i < ys.length; i++) ok(ys[i] > ys[i - 1] + 20, `row ${i} below row ${i - 1} with room`);
	const e1 = l.pos.get("exp:e1")!.y;
	ok(Math.abs(e1 - (l.pos.get("ver:e1:v1")!.y + l.pos.get("ver:e1:v3")!.y) / 2) < 1e-9, "experiment centred on its versions");
	const app = l.pos.get("app:a")!.y;
	ok(Math.abs(app - (l.pos.get("wf:sim")!.y + l.pos.get("wf:gpu")!.y) / 2) < 1e-9, "app centred on its workflows");
	ok(l.height > ys[ys.length - 1], "height covers the last row");
});

check("a folded node hides its children and counts them", () => {
	const l = layoutTree(tree, new Set(["exp:e1"]));
	ok(!l.visible.has("ver:e1:v1") && !l.pos.has("ver:e1:v1"), "versions not drawn");
	ok(l.hidden.get("exp:e1") === 3, "three hidden");
	ok(l.visible.has("exp:e2"), "siblings still drawn");
	ok(l.height < layoutTree(tree).height, "the map gets shorter");
});

check("experiments with many versions start folded; small ones open", () => {
	const many: MapNode[] = [...tree, ...Array.from({ length: 9 }, (_, i) => ({ id: `ver:e2:x${i}`, kind: "version" as const, depth: 3, ref: `x${i}`, parent: "exp:e2" }))];
	const c = defaultCollapsed(many);
	ok(c.has("exp:e2") && !c.has("exp:e1"), "only the 9-version experiment folds");
});

check("orphans become roots; a self-parent or cycle does not loop forever", () => {
	const odd: MapNode[] = [
		{ id: "a", kind: "app", depth: 0, ref: "a" },
		{ id: "x", kind: "workflow", depth: 1, ref: "x", parent: "missing" },
		{ id: "y", kind: "workflow", depth: 1, ref: "y", parent: "y" },
	];
	const { roots } = childrenOf(odd);
	ok(roots.length === 3, "three roots");
	const l = layoutTree(odd);
	ok(l.visible.size === 3, "all drawn");
	ok(ancestorsOf([{ id: "p", kind: "node", depth: 1, ref: "p", parent: "q" }, { id: "q", kind: "node", depth: 1, ref: "q", parent: "p" }], "p").length === 1, "cycle stops");
});

check("shape key ignores object identity, changes with structure and folds", () => {
	const copy = tree.map((n) => ({ ...n }));
	ok(treeShapeKey(tree, new Set()) === treeShapeKey(copy, new Set()), "same shape, same key");
	ok(treeShapeKey(tree, new Set(["exp:e1"])) !== treeShapeKey(tree, new Set()), "folds change it");
	ok(treeShapeKey(tree.slice(0, -1), new Set()) !== treeShapeKey(tree, new Set()), "a removed node changes it");
});

check("ancestors are the path to the app, nearest first", () => {
	ok(ancestorsOf(tree, "ver:e1:v2").join(",") === "exp:e1,wf:sim,app:a", "path");
});

check("framing: fits and centres a small box; a huge box starts at its top-left at the zoom floor", () => {
	const v = frameBox({ x0: 0, y0: 0, x1: 200, y1: 100 }, 1000, 600);
	ok(v.k === 1, "never zooms past 1");
	ok(Math.abs(v.x - 400) < 1e-9 && Math.abs(v.y - 250) < 1e-9, "centred");
	const big = frameBox({ x0: 0, y0: 0, x1: 10000, y1: 9000 }, 1000, 600);
	ok(big.k === MIN_ZOOM, "floor zoom");
	ok(big.x === 40 && big.y === 40, "top-left");
	const withPanel = frameBox({ x0: 0, y0: 0, x1: 200, y1: 100 }, 1000, 600, 400);
	ok(withPanel.x + 200 * withPanel.k <= 600, "keeps clear of the panel");
});

check("the map opens at reading size: a small tree centred, a big one entered at the app", () => {
	const small = openingView(600, 300, { x: 28, y: 150 }, 1200, 700);
	ok(small.k === 1, "small tree at full size");
	ok(Math.abs(small.x - 300) < 1e-9 && Math.abs(small.y - 200) < 1e-9, "centred");
	const big = openingView(1700, 3000, { x: 28, y: 1500 }, 1200, 700);
	ok(big.k === 0.9, "never shrunk below reading size");
	ok(Math.abs(big.x - (32 - 4 * 0.9)) < 1e-9, "the app at the left edge");
	ok(Math.abs(big.y - (350 - 1500 * 0.9)) < 1e-9, "the app's row in the middle");
	const top = openingView(1700, 3000, { x: 28, y: 100 }, 1200, 700);
	ok(top.y <= 32 && top.y >= 700 - 32 - 3000 * 0.9, "no empty sky above the first row");
});

check("focusing a node puts it a third in, its row in the middle, clear of the panel", () => {
	const f = focusView({ x: 900, y: 800 }, { x: 0, y: 0, k: 0.5 }, 1200, 700, 400);
	ok(f.k === 0.9, "back to reading size");
	ok(Math.abs(f.x + 900 * 0.9 - 800 * 0.34) < 1e-9, "a third of the free width");
	ok(Math.abs(f.y + 800 * 0.9 - 350) < 1e-9, "middle row");
});

check("zoom keeps the point under the cursor still", () => {
	const v = { x: 10, y: 20, k: 1 };
	const z = zoomAt(v, 1.25, 300, 200);
	const before = { x: (300 - v.x) / v.k, y: (200 - v.y) / v.k };
	const after = { x: (300 - z.x) / z.k, y: (200 - z.y) / z.k };
	ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9, "fixed point");
});

check("box of nodes includes label room; edges run right from the parent", () => {
	const l = layoutTree(tree);
	const b = boxOf(["exp:e1", "ver:e1:v3"], l.pos)!;
	ok(b.x1 > l.pos.get("ver:e1:v3")!.x + 100, "label room");
	ok(boxOf(["nope"], l.pos) === null, "nothing → null");
	ok(edgePath({ x: 0, y: 0 }, { x: 280, y: 50 }).startsWith("M 10 0 C"), "starts at the parent's dot edge");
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
