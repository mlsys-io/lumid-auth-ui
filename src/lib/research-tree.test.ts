// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { ancestorsOf, childrenOf, defaultCollapsed, layoutTree, treeShapeKey, TREE_COL } from "./research-tree";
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
