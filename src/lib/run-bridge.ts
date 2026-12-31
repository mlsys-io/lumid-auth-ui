// run-bridge — a run starting, moving or ending refreshes what is built from
// its results (R15 bug 6: "status does not refresh; the panel, map, List and
// sidebar contradict each other until a reload"). The runs feed is live over
// SSE, but the experiments, the workflow rows (latest run), the experiment
// rows and the usage read only on mount and on a `studio:data` event, which
// only a chat tool fired. This is the event a run's own state change fires.
// Pure parts tested in run-bridge.test.ts.

import type { DataScope } from "@/components/chat/effects";

/** The scopes a run change invalidates: experiments (per-version means, gates,
 *  best), workflows (latest run, "Hasn't run yet"), usage (cost). `runs` is
 *  left out on purpose: the feed that saw the change already has it. */
export const RUN_CHANGE_SCOPES: DataScope[] = ["experiments", "workflows", "loops"];

/** Does this stream event change anything the readers above show? A new run,
 *  or a run whose state moved. Progress ticks with the same state do not. */
export function runChanged(prev: { state?: string } | undefined, next: { state?: string }): boolean {
	return !prev || String(prev.state ?? "") !== String(next.state ?? "");
}

/** A run is still going (so a slow read must keep checking). */
export function anyInFlight(runs: ReadonlyArray<{ state?: string }> | null | undefined): boolean {
	return !!runs?.some((r) => /^(running|queued|pending|started|in_progress)$/i.test(String(r.state ?? "")));
}

/** Delays (ms) after a change at which the readers are asked again: at once
 *  (debounced), then twice more, because the server folds a finished run into
 *  the experiment's per-version means a few seconds after the run row closes. */
export const KICK_DELAYS = [600, 6000, 20000];

let last = 0;
/** Fire the refetch event, at most once per `minGap` ms. Returns whether it fired. */
export function kickStudioData(minGap = 2500, now = Date.now()): boolean {
	if (typeof window === "undefined" || now - last < minGap) return false;
	last = now;
	window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: RUN_CHANGE_SCOPES, tool: "runs-stream" } }));
	return true;
}

/** A run changed: refresh now and again shortly after (see KICK_DELAYS). */
export function runChangedKick(): void {
	if (typeof window === "undefined") return;
	KICK_DELAYS.forEach((ms, i) => window.setTimeout(() => { kickStudioData(i === 0 ? 1000 : 1500); }, ms));
}
