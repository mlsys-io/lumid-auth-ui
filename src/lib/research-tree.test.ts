// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { ancestorsOf, childrenOf, defaultCollapsed, FROND_FROM, frondOf, layoutTree, rowHeight, treeShapeKey, TREE_COL } from "./research-tree";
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


// Fronds (2026-12-14, operator: "when many branches, the research graph tree looks too balanced").
const crowd = (n: number, id = "wf:big", versions = true): MapNode[] => [
	{ id: "app:f", kind: "app", depth: 0, ref: "f" },
	{ id, kind: "workflow", depth: 1, ref: "big", parent: "app:f" },
	...Array.from({ length: n }, (_, i) => ({ id: `exp:${id}:${i}`, kind: "experiment" as const, depth: 2, ref: `e${i}`, parent: id })),
	// A few experiments carry versions (they reach a little further).
	...Array.from({ length: versions ? n : 0 }, (_, i) => i).filter((i) => i % 4 === 1).flatMap((i) => Array.from({ length: 1 + (i % 3) }, (_, j) => ({ id: `ver:${id}:${i}:${j}`, kind: "version" as const, depth: 3, ref: `v${j}`, parent: `exp:${id}:${i}` }))),
];

check("a few children stay a calm, tidy comb: grown or not, the same places", () => {
	for (let n = 1; n < FROND_FROM; n++) {
		const t = crowd(n), a = layoutTree(t), b = layoutTree(t, new Set(), rowHeight, true);
		for (const [id, p] of a.pos) { const q = b.pos.get(id)!; ok(p.x === q.x && p.y === q.y, `${n} children: ${id} unchanged`); }
		const f = frondOf("wf:big", t.filter((x) => x.parent === "wf:big").map((x) => x.id));
		ok(f.strength === 0 && f.reach.every((r) => r === 0) && f.air.every((r) => r === 0), `${n} children: no frond`);
	}
	ok(layoutTree(tree, new Set(), rowHeight, true).pos.get("exp:e1")!.x === layoutTree(tree).pos.get("exp:e1")!.x, "the small sample tree is untouched");
});

check("many children grow as a frond: off-centre parent on its leader's row, shoots of varied length and spacing", () => {
	for (const [n, id] of [[20, "wf:big"], [12, "wf:other"], [16, "wf:third"]] as const) {
		const t = crowd(n, id);
		const l = layoutTree(t, new Set(), rowHeight, true);
		const ks = Array.from({ length: n }, (_, i) => l.pos.get(`exp:${id}:${i}`)!);
		const p = l.pos.get(id)!;
		// Order kept, and never closer than a row (air is only ever added).
		for (let i = 1; i < n; i++) ok(ks[i].y - ks[i - 1].y >= rowHeight("experiment") - 1e-9, `${id}: row ${i} at least a row below ${i - 1}`);
		// Not a mirror image: the parent is off the middle, on one child's row.
		const mid = (ks[0].y + ks[n - 1].y) / 2, span = ks[n - 1].y - ks[0].y;
		ok(Math.abs(p.y - mid) > 0.12 * span, `${id}: parent off centre (${(Math.abs(p.y - mid) / span).toFixed(2)} of the span)`);
		const lead = ks.findIndex((k) => Math.abs(k.y - p.y) < 1e-9);
		ok(lead > 0 && lead < n - 1, `${id}: parent on an inner child's row (${lead})`);
		const above = ks.filter((k) => k.y < p.y).length, below = ks.filter((k) => k.y > p.y).length;
		ok(Math.abs(above - below) >= 3, `${id}: one side longer (${above} above, ${below} below)`);
		// Shoots vary in length: the leader reaches far, the long side's tip falls back.
		const dx = ks.map((k) => (k.x - p.x) / TREE_COL);
		ok(Math.max(...dx) - Math.min(...dx) > 0.2, `${id}: lengths vary (${Math.min(...dx).toFixed(2)}…${Math.max(...dx).toFixed(2)})`);
		ok(dx.every((d) => d > 0.5 && d < 1.25), `${id}: every shoot still more than half a column out`);
		const tip = above > below ? 0 : n - 1;
		ok(dx[lead] > dx[tip] + 0.15, `${id}: the leader reaches further than the long side's tip`);
		// Spacing varies: widest by the leader, tight at the tips (measured on
		// leaves alone, so a shoot's own versions don't count as air).
		const bare = layoutTree(crowd(n, id, false), new Set(), rowHeight, true);
		const ys = Array.from({ length: n }, (_, i) => bare.pos.get(`exp:${id}:${i}`)!.y);
		const gaps = ys.slice(1).map((y, i) => y - ys[i]);
		ok(Math.max(...gaps) > 1.25 * Math.min(...gaps), `${id}: spacing varies (${Math.min(...gaps).toFixed(0)}…${Math.max(...gaps).toFixed(0)})`);
		const nearLead = Math.max(gaps[lead - 1] ?? 0, gaps[lead] ?? 0), atTip = tip === 0 ? gaps[0] : gaps[gaps.length - 1];
		ok(nearLead > atTip, `${id}: wider by the leader than at the tip`);
		// A grandchild column follows its own shoot (the whole branch is shorter or longer).
		const g = l.pos.get(`ver:${id}:1:0`)!, e = l.pos.get(`exp:${id}:1`)!;
		ok(Math.abs(g.x - e.x - TREE_COL) <= 0.35 * TREE_COL, `${id}: versions a column past their experiment`);
	}
	// Seeded per parent: two crowded parents don't grow the same frond.
	const a = frondOf("wf:big", Array.from({ length: 20 }, (_, i) => `k${i}`)), b = frondOf("wf:other", Array.from({ length: 20 }, (_, i) => `k${i}`));
	ok(a.leader !== b.leader || a.air.some((x, i) => Math.abs(x - b.air[i]) > 1e-6), "different parents, different fronds");
});

check("neighbouring fronds grow opposite ways (alternate leaves)", () => {
	const two: MapNode[] = [
		{ id: "app:t", kind: "app", depth: 0, ref: "t" },
		...[0, 1, 2].map((w) => ({ id: `wf:${w}`, kind: "workflow" as const, depth: 1, ref: `w${w}`, parent: "app:t" })),
		...[0, 1, 2].flatMap((w) => Array.from({ length: 12 }, (_, i) => ({ id: `exp:${w}:${i}`, kind: "experiment" as const, depth: 2, ref: `e${i}`, parent: `wf:${w}` }))),
	];
	const l = layoutTree(two, new Set(), rowHeight, true);
	const longBelow = (w: number) => { const p = l.pos.get(`wf:${w}`)!.y; const ys = Array.from({ length: 12 }, (_, i) => l.pos.get(`exp:${w}:${i}`)!.y); return ys.filter((y) => y > p).length > ys.filter((y) => y < p).length; };
	ok(longBelow(0) !== longBelow(1) && longBelow(1) !== longBelow(2), `alternating (${[0, 1, 2].map(longBelow)})`);
});

check("fronds are deterministic and don't re-grow when a shoot folds", () => {
	const t = crowd(18);
	const a = layoutTree(t, new Set(), rowHeight, true), b = layoutTree(t.map((n) => ({ ...n })), new Set(), rowHeight, true);
	for (const [id, p] of a.pos) { const q = b.pos.get(id)!; ok(p.x === q.x && p.y === q.y, `${id} stable`); }
	const folded = layoutTree(t, new Set(["exp:wf:big:5"]), rowHeight, true);
	for (let i = 0; i < 18; i++) ok(folded.pos.get(`exp:wf:big:${i}`)!.x === a.pos.get(`exp:wf:big:${i}`)!.x, `shoot ${i} keeps its length when a sibling folds`);
	ok(a.width >= Math.max(...[...a.pos.values()].map((p) => p.x)) + 200, "width covers the furthest dot and its label");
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
