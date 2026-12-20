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
export function pressedRunsToShow<T extends { app: string; loop: string; ts: string; branch_label?: string | null }>(
	runs: readonly T[] | null | undefined, app: string, shownLoops: Iterable<string>,
): T[] {
	const shown = new Set(shownLoops);
	const seen = new Set<string>();
	return [...(runs ?? [])]
		.filter((r) => r.app === app && !shown.has(r.loop))
		.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
		.filter((r) => { const k = `${r.loop}|${r.ts}|${r.branch_label ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** A Run press this page saw (`studio:run-pressed`), before lum.id lists anything for it. */
/** `intent`: the run request id Run answered with, when it did (followed by the run page before any time guess). */
export interface LocalPress { app: string; loop: string; versions: string[]; at: number; intent?: string }
/** Something lum.id lists for a workflow (a queue row, a pressed run, a feed run), and when it was asked for. */
export interface SeenWork { loop: string; at: number; /** The version it runs, when the listing says (a queue row's branch_label). */ version?: string | null }

/** How long a press stays drawn on its own word, with nothing on lum.id listing it yet. */
export const PRESS_HOLD_S = 90;

/** The presses the rail draws as "Starting" tiles: this app's, younger than `PRESS_HOLD_S`, that nothing lum.id
 *  lists yet (a row of that workflow asked for since the press, 10 s of clock slack), one tile per version
 *  (2026-12-12, operator: "after hit run, the running job boxes don't appear until I refresh the page" — the
 *  scheduler takes a queued press ~8 s later, and the box waited for the queue's next poll). */
/** Whether lum.id lists something for this press: a row of its workflow asked for since it (10 s of clock slack). */
export function unseenVersions(p: LocalPress, seen: readonly SeenWork[]): Array<string | null> {
	const rows = seen.filter((s) => s.loop === p.loop && Number.isFinite(s.at) && s.at >= p.at - 10);
	const vs: Array<string | null> = p.versions.length ? p.versions : [null];
	// A listing that names its version covers exactly that version; one that doesn't covers one more, in order.
	// Before this a single listed row hid the tile of EVERY version of the press, so a 12-version batch lost
	// its Running boxes for the seconds the scheduler took to list the rest (and Cancel clicks missed).
	const named = new Set(rows.map((s) => s.version).filter((v): v is string => !!v));
	const anon = rows.filter((s) => !s.version).length;
	return vs.filter((v) => !(v && named.has(v))).slice(anon);
}
export function pressSeen(p: LocalPress, seen: readonly SeenWork[]): boolean {
	return unseenVersions(p, seen).length === 0;
}

export function pressesToShow(
	presses: readonly LocalPress[], app: string, now: number, seen: readonly SeenWork[],
): Array<{ loop: string; version: string | null; at: number; intent?: string }> {
	const out: Array<{ loop: string; version: string | null; at: number; intent?: string }> = [];
	for (const p of presses) {
		if (p.app !== app || now - p.at > PRESS_HOLD_S) continue;
		for (const v of unseenVersions(p, seen)) out.push({ loop: p.loop, version: v, at: p.at, ...(p.intent ? { intent: p.intent } : {}) });
	}
	return out.sort((a, b) => b.at - a.at);
}

type QueueLike = { loop: string; state: string; submitted_at?: number | string | null };
const askedAt = (r: QueueLike) => typeof r.submitted_at === "number" ? r.submitted_at : r.submitted_at ? Date.parse(String(r.submitted_at)) / 1000 : 0;

/** The app's queue rows the rail draws as tiles: running ones whose workflow no feed tile draws, then the ones
 *  waiting their turn, oldest first (a queued version had no box at all until it started). */
export function queueTilesToShow<T extends QueueLike>(rows: readonly T[] | null | undefined, fedLoops: Iterable<string>): T[] {
	const fed = new Set(fedLoops);
	const all = [...(rows ?? [])];
	const running = all.filter((r) => r.state === "running" && !fed.has(r.loop));
	const waiting = all.filter((r) => r.state === "queued").sort((a, b) => askedAt(a) - askedAt(b));
	return [...running, ...waiting];
}
