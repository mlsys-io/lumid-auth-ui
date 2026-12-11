// run-dots — the small dots around an experiment on the research map, one per run
// (2026-12-11, operator: "each experiment, the more runs, the more small dots around
// the experiment node. We had visual effects like the before" — the before was the
// faint evidence particles of 2026-11-25, #256). Pure, tested (run-dots.test.ts).
//
// A run belongs to an experiment when it ran one of the experiment's workflows with
// one of its versions (the runs feed names the version, not the experiment). Done
// counts the experiment's recorded results too, so runs older than the feed's window
// still show; failed and running come from the feed alone.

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

export function experimentRunDots(e: ExpLike, runs: MeRunRow[] | null, app: string, cap = RUN_DOTS_MAX): RunDots {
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
	const words = total === 0 ? "no runs yet" : `${total} run${total === 1 ? "" : "s"}${parts.length ? `: ${parts.join(", ")}` : ""}`;
	return { dots, total, done, failed, live, words };
}
