// run-dots — the small dots around an experiment on the research map, one per run
// (2026-12-11, operator: "each experiment, the more runs, the more small dots around
// the experiment node. We had visual effects like the before" — the before was the
// faint evidence particles of 2026-11-25, #256). Pure, tested (run-dots.test.ts).
//
// A run belongs to an experiment when it ran one of the experiment's workflows with
// one of its versions (the runs feed names the version, not the experiment). Done
// counts the experiment's recorded results too, so runs older than the feed's window
// still show; failed and running come from the feed alone.

import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import type { MeExperiment, MeRunRow } from "@/api/me";

export type RunDot = "live" | "failed" | "done";
export interface RunDots { dots: RunDot[]; total: number; done: number; failed: number; live: number; words: string }

/** The most dots drawn around one experiment; past it the ring stays full and the words say the count. */
export const RUN_DOTS_MAX = 24;

type ExpLike = Pick<MeExperiment, "id" | "n_results"> & Partial<Pick<MeExperiment, "loops" | "variants" | "arms" | "dispatch">>;

/** Which workflow a feed row ran, for this app ("" when it is another app's). */
function loopOf(r: MeRunRow, app: string): string {
	if (r.workflow_slug.startsWith(`${app}:`)) return r.workflow_slug.slice(app.length + 1);
	return r.app === app ? r.workflow_slug : "";
}

export function experimentRunDots(e: ExpLike, runs: MeRunRow[] | null, app: string, cap = RUN_DOTS_MAX, L: AppWords = NORMAL_WORDS): RunDots {
	const loops = new Set([...(e.loops ?? []), e.dispatch?.loop].filter((x): x is string => !!x));
	const versions = new Set([...Object.keys(e.variants ?? {}), ...(e.arms ?? []).map((a) => a.id)]);
	let ok = 0, failed = 0, live = 0;
	for (const r of runs ?? []) {
		if (!r.version || !versions.has(r.version) || !loops.has(loopOf(r, app))) continue;
		if (r.state === "running" || r.state === "queued") live++;
		else if (r.state === "failed") failed++;
		else if (r.state === "succeeded") ok++;
	}
	const done = Math.max(ok, e.n_results || 0);
	const total = done + failed + live;
	// Past the cap each kind keeps its share; a kind that is there keeps at least one dot.
	const share = (n: number) => (total <= cap ? n : n > 0 ? Math.max(1, Math.round((n / total) * cap)) : 0);
	let nl = share(live), nf = share(failed), nd = share(done);
	while (nl + nf + nd > cap) { if (nd > 1) nd--; else if (nf > 1) nf--; else nl--; }
	const dots: RunDot[] = [...Array(nl).fill("live"), ...Array(nf).fill("failed"), ...Array(nd).fill("done")];
	const parts = [done && `${done} done`, failed && `${failed} failed`, live && `${live} running`].filter(Boolean);
	const words = total === 0 ? `no ${L.many("run")} yet` : `${L.n(total, "run")}${parts.length ? `: ${parts.join(", ")}` : ""}`;
	return { dots, total, done, failed, live, words };
}

// ── where each dot sits: a scattered 3D cloud (2026-12-11, operator: "the dots are too regular — put them in
// 3d space, scattered") ──────────────────────────────────────────────────────────────────────────────

/** One dot's place around its node, in map units (x across, y up off the table, z into it), and its drift:
 *  each dot wanders by `amp` on its own `period` (ms) from its own `phase`, never in step with the others.
 *  Each is drawn as a small leaf (2026-12-11, operator: "dots too big; make them look like leafs"): it rests
 *  at its own angle `tilt` (radians) and sways by up to `sway` either side as it drifts. */
export interface DotPlace { dx: number; dy: number; dz: number; amp: number; period: number; phase: number; tilt: number; sway: number }

/** A leaf, tip to tip along x from -1 to 1, about 0.5 wide (a fuller belly behind the middle, a finer tip in
 *  front) — drawn scaled to a few pixels, so no veins. */
export const RUN_LEAF_PATH = "M-1 0C-0.55-0.62 0.35-0.5 1 0C0.35 0.5-0.55 0.62-1 0Z";

/** The cloud's shell: no dot nearer the node than `R_MIN` (it would sit on the node's own dot), none past `R_MAX`. */
export const CLOUD_R_MIN = 15;
export const CLOUD_R_MAX = 42;

/** A small seeded generator (stable per node id, so a dot never jumps between renders). */
function seeded(seed: string): () => number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
	return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** `n` places scattered through a shell around the node: azimuth on a golden-angle walk jittered (so they spread
 *  without clumping and without a visible ring), radius between R_MIN and R_MAX (denser near the node), height
 *  above and below the table (a flattened sphere — the cloud is wider than tall, so it reads as lying round the node). */
export function runDotCloud(seed: string, n: number): DotPlace[] {
	const rnd = seeded(seed);
	const start = rnd() * 2 * Math.PI;
	const out: DotPlace[] = [];
	for (let j = 0; j < n; j++) {
		const th = start + j * 2.399963 + (rnd() - 0.5) * 0.9;
		const r = CLOUD_R_MIN + (CLOUD_R_MAX - CLOUD_R_MIN) * Math.sqrt(rnd());
		// Elevation: uniform on the sphere (acos), squashed to 0.6 of the width.
		const el = Math.asin(2 * rnd() - 1);
		const flat = r * Math.cos(el);
		out.push({
			dx: flat * Math.cos(th),
			dy: r * Math.sin(el) * 0.6,
			dz: flat * Math.sin(th),
			amp: 2 + rnd() * 3,
			period: 2600 + rnd() * 3400,
			phase: rnd() * 2 * Math.PI,
			tilt: rnd() * 2 * Math.PI,
			sway: 0.15 + rnd() * 0.25,
		});
	}
	return out;
}

/** How a leaf shows what its run did, beyond colour (every leaf wears its experiment's colour): done is filled,
 *  failed is an outline, running is filled and breathes. */
export function runDotLook(kind: RunDot): { hollow: boolean; breathe: boolean } {
	return { hollow: kind === "failed", breathe: kind === "live" };
}
