// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import type { MeRunRow } from "@/api/me";
import { CLOUD_R_MAX, CLOUD_R_MIN, experimentRunDots, RUN_DOTS_MAX, runDotCloud, runDotLook } from "./run-dots";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
const row = (id: string, slug: string, version: string | undefined, state: MeRunRow["state"]) =>
	({ run_id: id, workflow_slug: slug, kind: "scheduled", name: id, app: "lab", state, started_at: 1, version }) as MeRunRow;
const exp = { id: "e1", n_results: 0, loops: ["gpu_run"], variants: { v8: { n: 0 } as never, v16: { n: 0 } as never } };

check("run dots: one per run of the experiment's workflow and versions, live then failed then done", () => {
	const runs = [row("1", "lab:gpu_run", "v8", "succeeded"), row("2", "lab:gpu_run", "v16", "failed"), row("3", "lab:gpu_run", "v8", "running"),
		row("4", "lab:other", "v8", "succeeded"), row("5", "lab:gpu_run", "v99", "succeeded"), row("6", "zz:gpu_run", "v8", "succeeded"),
		{ ...row("6b", "gpu_run", "v8", "succeeded"), app: "zz" }, row("7", "lab:gpu_run", undefined, "succeeded")];
	const d = experimentRunDots(exp, runs, "lab");
	eq(d.dots, ["live", "failed", "done"]);
	eq(d.words, "3 runs: 1 done, 1 failed, 1 running");
});
check("run dots: recorded results count as done when the feed's window is shorter", () => {
	const d = experimentRunDots({ ...exp, n_results: 5 }, [row("1", "lab:gpu_run", "v8", "succeeded")], "lab");
	eq([d.done, d.total, d.dots.length], [5, 5, 5]);
	eq(experimentRunDots({ ...exp, n_results: 0 }, null, "lab").words, "no runs yet");
	eq(experimentRunDots({ ...exp, n_results: 1 }, null, "lab").words, "1 run: 1 done");
});
check("run dots: past the cap the ring stays full, each kind keeps its share, the words keep the count", () => {
	const runs = [row("f", "lab:gpu_run", "v8", "failed"), row("l", "lab:gpu_run", "v16", "queued")];
	const d = experimentRunDots({ ...exp, n_results: 98 }, runs, "lab");
	eq(d.dots.length, RUN_DOTS_MAX);
	eq([d.dots.filter((x) => x === "live").length, d.dots.filter((x) => x === "failed").length], [1, 1]);
	eq(d.words, "100 runs: 98 done, 1 failed, 1 running");
});
check("run dots: declared arms count as versions; a run named by its app alone matches", () => {
	const e = { id: "e2", n_results: 0, loops: ["sim"], arms: [{ id: "a1" }] as never };
	eq(experimentRunDots(e, [{ ...row("1", "sim", "a1", "succeeded"), app: "lab" }], "lab").dots, ["done"]);
});

check("run dots: a scattered 3D cloud — stable per node, inside the shell, above and below the table, no ring", () => {
	const a = runDotCloud("exp:e1", 24), b = runDotCloud("exp:e1", 24);
	eq(a, b, "same seed, same places");
	if (JSON.stringify(runDotCloud("exp:e2", 24)) === JSON.stringify(a)) throw new Error("another node got the same cloud");
	const r = a.map((p) => Math.hypot(p.dx, p.dy / 0.6, p.dz));
	if (r.some((x) => x < CLOUD_R_MIN - 1e-6 || x > CLOUD_R_MAX + 1e-6)) throw new Error(`radius out of the shell: ${r.map((x) => x.toFixed(1))}`);
	if (!a.some((p) => p.dy > 4) || !a.some((p) => p.dy < -4)) throw new Error("not above AND below the table");
	// Not a ring: the flat distances spread out (two rings would give two values).
	const flat = a.map((p) => Math.round(Math.hypot(p.dx, p.dz)));
	if (new Set(flat).size < 12) throw new Error(`too regular: ${flat}`);
	// Each drifts on its own clock.
	if (new Set(a.map((p) => Math.round(p.period / 100))).size < 8) throw new Error("drift periods in step");
	// Leaves lie every which way and sway a little (never a full turn).
	if (new Set(a.map((p) => Math.round(p.tilt * 4))).size < 10) throw new Error("leaves all point one way");
	if (a.some((p) => p.sway <= 0 || p.sway > 0.5)) throw new Error("sway out of range");
	eq(runDotCloud("x", 0), []);
	eq(runDotCloud("x", 5).length, 5);
});
check("run dots: what a run did shows without colour — failed hollow, running breathes, done filled", () => {
	eq([runDotLook("done"), runDotLook("failed"), runDotLook("live")],
		[{ hollow: false, breathe: false }, { hollow: true, breathe: false }, { hollow: false, breathe: true }]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ run-dots: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
