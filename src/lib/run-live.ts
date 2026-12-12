// run-live — a run that is still going, in words (2026-11-30).
//
// Operator: "running jobs don't show in 'runs' in workflow … there is no way to
// view running progress anywhere". Identity now lists a pressed run while it is
// queued or running (`in_flight`, with the fleet job it submitted); the job's
// status says how far it is. Lumilake reports job-level progress only: five
// lifecycle phases and `batch_progress.overall_progress` (nodes done of total,
// a percentage) — never which op is running, so this never names one.

const SITE_WORDS: Record<string, string> = { home: "Home", office: "Office", nus: "NUS" };
export const siteWords = (s?: string) => (s ? SITE_WORDS[s] ?? s : "");

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The phases Lumilake reports, in order, and what each means to a person. */
const PHASES: Array<[string, string]> = [
	["queuing", "waiting for a machine"],
	["query parsing", "reading the steps"],
	["data probing", "looking at the data"],
	["execution", "running the steps"],
	["outputs", "saving what it found"],
];

export interface LiveJob { status?: string; site?: string; progress?: Record<string, unknown> }

/** One line for a run in flight: queued, or running — and how far, when the job says. */
export function liveRunLine(row: { queued?: boolean; job?: { site?: string; status?: string } | null }, job?: LiveJob | null): string {
	if (row.queued) return "Queued — it starts when the scheduler picks it up";
	const where = siteWords(job?.site || row.job?.site);
	const on = where ? ` on ${where}` : "";
	const status = job?.status || row.job?.status || "";
	if (!row.job && !job) return "Starting — getting its steps ready";
	if (status === "queued") return `Waiting for a machine${on}`;
	if (status === "succeeded") return "Finishing — saving what it found";
	if (status === "failed") return `Its job failed${on} — the run is wrapping up`;
	if (status === "canceled") return "Cancelled — the run is wrapping up";
	const p = obj(job?.progress);
	const overall = obj(obj(p?.batch_progress)?.overall_progress);
	const done = num(overall?.completed_nodes), total = num(overall?.raw_nodes) ?? num(overall?.total_nodes);
	if (done != null && total) return `Running${on} · ${Math.min(done, total)} of ${total} steps done`;
	const pct = num(overall?.percentage);
	if (pct != null) return `Running${on} · ${Math.round(pct)}%`;
	for (const [key, words] of PHASES) {
		const ph = obj(p?.[key]);
		if (ph && ph.completed === false) return `Running${on} · ${words}`;
	}
	return `Running${on}`;
}

/** The pressed runs (identity /me/runs/in-flight) the rail's Running box shows as their own tile: those of
 *  this app whose workflow isn't drawn already by a feed or queue tile, newest first (2026-12-12, operator:
 *  "the running job box not appearing" — a pressed run reached the feed only at its end). */
export function pressedRunsToShow<T extends { app: string; loop: string; ts: string }>(
	runs: readonly T[] | null | undefined, app: string, shownLoops: Iterable<string>,
): T[] {
	const shown = new Set(shownLoops);
	const seen = new Set<string>();
	return [...(runs ?? [])]
		.filter((r) => r.app === app && !shown.has(r.loop))
		.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
		.filter((r) => { const k = `${r.loop}|${r.ts}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
