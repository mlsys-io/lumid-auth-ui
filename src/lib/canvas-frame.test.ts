// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { CONTROLS_ROOM, READABLE_ZOOM, TOP_PIN, verticalPaneHeight, verticalZoom } from "./canvas-frame";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

// The onboarding chains: Data + Inputs, then Observe → Hypothesize → Act → Analyze (5 ranks, ~468 px at zoom 1, 224 wide).
const chain = { width: 224, height: 468 };
const bottomAt = (W: number, H: number, bottom: number) => TOP_PIN + chain.height * verticalZoom(W, H, chain, bottom);

check("the panel's pane fits the whole chain above the zoom pill at zoom 1", () => {
	const H = verticalPaneHeight(5 * 94, CONTROLS_ROOM);
	eq1(verticalZoom(320, H, chain, CONTROLS_ROOM), 1, "zoom 1 at 1500 px (panel ~320 wide)");
	ok(bottomAt(320, H, CONTROLS_ROOM) <= H - CONTROLS_ROOM, "the last card ends above the pill");
	eq1(verticalZoom(300, H, chain, CONTROLS_ROOM), 1, "zoom 1 at 390 px (panel ~300 wide)");
});
check("a pane a little short shrinks the graph to clear the pill, never under readable", () => {
	const H = 484; // the old builtHeight (24 + 5 × 92)
	const z = verticalZoom(320, H, chain, CONTROLS_ROOM);
	ok(z < 1 && z >= READABLE_ZOOM, `shrinks to a readable zoom (got ${z})`);
	ok(bottomAt(320, H, CONTROLS_ROOM) <= H - CONTROLS_ROOM + 0.5, "and ends above the pill");
});
check("a pane far too short keeps the width fit and pans (no squinting)", () => {
	eq1(verticalZoom(320, 300, chain, CONTROLS_ROOM), 1, "zoom 1, the rest pans");
	eq1(verticalZoom(120, 300, chain, CONTROLS_ROOM), 0.6, "a narrow pane keeps its 0.6 floor");
});
check("no controls: no room kept", () => {
	eq1(verticalZoom(320, TOP_PIN + chain.height, chain, 0), 1, "fits exactly");
	ok(verticalPaneHeight(100, 0) === TOP_PIN + 100, "pane height without the pill");
});

function eq1(a: number, b: number, what: string) { if (Math.abs(a - b) > 1e-9) throw new Error(`${what}: expected ${b}, got ${a}`); }

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ canvas-frame: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
