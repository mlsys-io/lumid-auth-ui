// RunningNow — THE running panel, the same on every Studio page that has the
// docked chat (app workspace, Data, Compute): Novix's live-work column, in
// Lumid's words. Top to bottom:
//
//   ⌄ Running                          [2]   (machines in the tooltip)
//   ┌ 21:09   17 min ago ┐ ┌ 21:12  3 min ago ┐
//   │ Backtest · Quant…  │ │ lumid-data job   │   ← tiles, 2 per row
//   │ backtesting…       │ │ Running…         │
//   │ ■■■■■□□□□□□□□□     │ │ ■■□□□□□□□□□□□□   │   ← two rows of squares:
//   │ ■■■■□□□□□□□□□□     │ │ □□□□□□□□□□□□□□   │     progress, one per step
//   └────────────────────┘ └──────────────────┘
//   ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐ ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐   ← dashed boxes = free slots
//   └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘ └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘     (the first says what starts next)
// Only what is running or waiting — finished runs live in Activity (the user:
// "no need to show 'done' in the right top panel", 2026-11-25).
//
// Global: every app's runs (the current app's first), lum.id/data jobs, and
// Research Fleet jobs (GET /me/fleet/jobs) still queued or running — each
// unfinished one confirmed with its own status read (lib/fleet-view.ts).
// Sources: runs feed + SSE (useRunsFeed), data jobs (15 s poll), the app's
// queue on app pages (GET /me/apps/:app/queue), machines (GET /me/compute).
// A source that isn't there is left out, never faked.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { RailHeading } from "@/components/rail/RailSection";
import { FormDialog } from "@/components/ui/form-dialog";
import { me, type InFlightRun } from "@/api/me";
import { WorkingDots, useLastRunSteps } from "@/components/activity/ActivityView";
import { appTitle } from "@/components/workflow/AppCard";
import { estimateSteps, type StepEstimate } from "@/lib/run-timeline";
import { runPath, runRowHref } from "@/lib/run-routes";
import { toCycleId } from "@/lib/cycle-id";
import { useCollapse } from "@/hooks/useCollapse";
import { useNowSec, useRunsFeed } from "@/components/activity/hooks";
import { fmtDuration, fmtTypical, groupActivity, isOverdue, progressOf, withoutJobs, type RunningItem } from "@/lib/activity";
import { capacityRows, machinesLine, queueItems, versionLabel, type ComputeCapacity, type QueueRow } from "@/lib/compute";
import { loopLabel } from "@/lib/workflow-names";
import { TONES } from "@/lib/tones";
import { cn } from "@/lib/utils";
import { dataJobs } from "@/api/dataJobs";
import { jobElapsedS, jobStatusLabel, type Job } from "@/lib/data-jobs";
import { fleet, type FleetJob } from "@/api/fleet";
import { asLiveSteps, liveGpuOf, liveStepsLine, liveWhereWords } from "@/lib/run-details";
import { liveRunLine, pressSeen, pressedRunsToShow, pressesToShow, queueTilesToShow, PRESS_HOLD_S, type LocalPress } from "@/lib/run-live";
import { fromCycleId } from "@/lib/cycle-id";
import { railAction, railFleetJobs, railToConfirm, type FleetFresh } from "@/lib/fleet-view";
import { useWorkflowColors } from "@/hooks/useWorkflowColors";
import { cancelWords } from "@/lib/run-cancel";

const FEED_DAYS = 1;
const JOBS_POLL_MS = 15_000;
const ACTIVE_JOB = new Set(["planned", "submitted", "running"]);

function useActiveJobs(enabled: boolean): Job[] {
	const [jobs, setJobs] = useState<Job[]>([]);
	useEffect(() => {
		if (!enabled) return;
		let live = true;
		const load = async () => {
			if (document.visibilityState === "hidden") return;
			try {
				const r = await dataJobs.jobs({ limit: 30 });
				if (live) setJobs((r.jobs ?? []).filter((j) => ACTIVE_JOB.has(j.status)));
			} catch {
				// Not reachable or not signed in for /data: show nothing rather than an
				// error in a corner of someone else's page.
				if (live) setJobs([]);
			}
		};
		load();
		const id = window.setInterval(load, JOBS_POLL_MS);
		return () => {
			live = false;
			window.clearInterval(id);
		};
	}, [enabled]);
	return jobs;
}

function useActiveFleetJobs(enabled: boolean): FleetJob[] {
	const [jobs, setJobs] = useState<FleetJob[]>([]);
	useEffect(() => {
		if (!enabled) return;
		let live = true;
		const load = async () => {
			if (document.visibilityState === "hidden") return;
			try {
				const listed = (await fleet.list({ limit: 30 })).jobs ?? [];
				// The list's statuses are identity's cache and can sit at "queued" for
				// hours after a job finished (2026-11-28: eleven GPU sandbox jobs
				// "Waiting at Office" 2 h after they ran). Ask each unfinished job
				// itself — the read also writes the status back — and leave out an
				// old one nobody could confirm (lib/fleet-view.ts).
				const fresh = new Map<string, FleetFresh>();
				await Promise.all(railToConfirm(listed).map(async (id) => {
					try { const s = await fleet.status(id); fresh.set(id, { status: s.status, terminal: s.terminal }); } catch { /* unconfirmed */ }
				}));
				if (live) setJobs(railFleetJobs(listed, fresh, Date.now() / 1000));
			} catch { if (live) setJobs([]); }
		};
		load();
		const id = window.setInterval(load, JOBS_POLL_MS);
		return () => { live = false; window.clearInterval(id); };
	}, [enabled]);
	return jobs;
}

function FleetTile({ job, now }: { job: FleetJob; now: number }) {
	const started = job.created_at ? Date.parse(job.created_at) / 1000 : now;
	const elapsed = Math.max(0, now - started);
	const running = job.status === "running";
	const action = railAction(job);
	return (
		<Tile to="/studio/manage/jobs" startedAt={started} now={now} live={running}
			label={`Research Fleet job ${job.name || job.id}: ${action}, ${fmtDuration(elapsed)}`}
			title={<>{job.name || job.labels?.experiment || job.id.slice(0, 12)}<span className="font-normal text-ink-600"> · fleet job</span></>}
			action={running ? <><span className="lumen-shine">{action}</span><WorkingDots /></> : <span>{action}</span>}
			cells={<ProgressCells p={null} elapsed={elapsed} late={false} />}
		/>
	);
}

function JobTile({ job, now }: { job: Job; now: number }) {
	const elapsed = jobElapsedS(job, now);
	const running = job.status === "running";
	const where = [job.runtime, job.site ? `at ${job.site}` : ""].filter(Boolean).join(" ");
	const startedAt = job.started_at ? Date.parse(String(job.started_at)) / 1000 : now - elapsed;
	return (
		<Tile
			to={`/studio/data-warehouse?tab=jobs&job=${encodeURIComponent(job.job_id)}`}
			label={`Data job ${job.name || job.app}: ${jobStatusLabel(job.status)}, ${fmtDuration(elapsed)}`}
			startedAt={startedAt} now={now} live={running}
			title={<>{job.name || job.app || "Data job"}<span className="text-ink-600 font-normal"> · data job</span></>}
			action={<><span className={running ? "lumen-shine" : ""}>{jobStatusLabel(job.status)}{where ? ` ${where}` : ""}</span>{running && <WorkingDots />}</>}
			cells={<ProgressCells p={null} elapsed={elapsed} late={false} />}
		/>
	);
}

/** A run the app's queue says is going but the runs feed doesn't list yet (it lists a
 *  scheduled run once it has a record — a long GPU run can be missing for minutes). */
function QueueRunTile({ app, row, now }: { app: string; row: QueueRow; now: number }) {
	const upd = typeof row.updated_at === "number" ? row.updated_at : row.updated_at ? Date.parse(String(row.updated_at)) / 1000 : NaN;
	const startedAt = Number.isFinite(upd) ? upd : now;
	// Its run page, live: the run page finds the run in flight nearest this time (2026-12-11, "click on the
	// running job box, nothing happens" — it linked to the app page the rail was already on).
	const sub = typeof row.submitted_at === "number" ? row.submitted_at : row.submitted_at ? Date.parse(String(row.submitted_at)) / 1000 : NaN;
	const pressedAt = Number.isFinite(sub) ? sub : startedAt;
	const elapsed = Math.max(0, now - startedAt);
	const version = versionLabel(row.branch_label || row.variant_id || null);
	const wfName = loopLabel("", row.loop);
	const waiting = row.state === "queued";
	const live = useLiveRun(waiting ? null : { app, workflow: row.loop, ts: toCycleId(Math.floor(pressedAt)) });
	return (
		<Tile to={runPath(app, row.loop, toCycleId(Math.floor(pressedAt)), { live: "1", version: row.branch_label || row.variant_id || undefined })} startedAt={waiting ? pressedAt : startedAt} now={now} live={!waiting} where={live.where}
			label={`${wfName}${version ? `, ${version}` : ""} — ${waiting ? "waiting its turn" : `running for ${fmtDuration(elapsed)}`}`}
			title={<>{wfName}{version && <span className="font-normal text-ink-600"> · {version}</span>}</>}
			action={waiting ? <span className="text-ink-700">Waiting its turn</span> : <><span className="lumen-shine">{live.step || "Running"}</span><WorkingDots /></>}
			cells={<ProgressCells p={null} elapsed={elapsed} late={false} />}
			stop={row.req_id ? { app, workflow: row.loop, reqId: String(row.req_id), running: !waiting } : undefined}
		/>
	);
}

/** This app's pressed runs not finished yet (identity /me/runs/in-flight): every 10 s, and at once (then 1, 3,
 *  6 and 10 s later) when a Run is pressed anywhere on the page — the runs feed lists a run only at its end, so
 *  a pressed run never showed here (2026-12-12, operator: "the running job box not appearing"). */
function usePressedRuns(app: string | undefined, enabled: boolean): InFlightRun[] {
	const [runs, setRuns] = useState<InFlightRun[]>([]);
	useEffect(() => {
		if (!app || !enabled) { setRuns([]); return; }
		let live = true, timer = 0;
		const bursts: number[] = [];
		const read = async () => {
			try { const r = await me.runsInFlight(app); if (live) setRuns(r.runs ?? []); } catch { /* keep the last answer */ }
		};
		const tick = async () => {
			if (!document.hidden) await read();
			if (live) timer = window.setTimeout(tick, 10_000);
		};
		const onPressed = (e: Event) => {
			const d = (e as CustomEvent<{ app?: string }>).detail;
			if (d?.app && d.app !== app) return;
			for (const ms of [0, 1000, 3000, 6000, 10_000]) bursts.push(window.setTimeout(() => { void read(); }, ms));
		};
		void tick();
		window.addEventListener("studio:run-pressed", onPressed);
		return () => { live = false; window.clearTimeout(timer); bursts.forEach((t) => window.clearTimeout(t)); window.removeEventListener("studio:run-pressed", onPressed); };
	}, [app, enabled]);
	return runs;
}

/** A pressed run the feed and the queue don't draw yet: queued, starting, then its live step and where. */
function PressedRunTile({ run, now }: { run: InFlightRun; now: number }) {
	const pressed = fromCycleId(run.ts);
	const startedAt = Number.isFinite(pressed) && pressed > 0 ? pressed : now;
	const elapsed = Math.max(0, now - startedAt);
	const wfName = loopLabel("", run.loop);
	const live = useLiveRun(run.queued ? null : { app: run.app, workflow: run.loop, ts: run.ts });
	const words = run.queued ? "Queued" : live.step || liveRunLine(run);
	return (
		<Tile to={runPath(run.app, run.loop, run.ts, { live: "1", version: run.branch_label || undefined, intent: run.intent_id })} startedAt={startedAt} now={now} live={!run.queued} where={live.where}
			label={`${wfName} — ${run.queued ? "queued" : "running"} for ${fmtDuration(elapsed)}`}
			title={<>{wfName}</>}
			action={run.queued ? <span>{words}</span> : <><span className="lumen-shine">{words}</span><WorkingDots /></>}
			cells={<ProgressCells p={null} elapsed={elapsed} late={false} />}
		/>
	);
}

/** A run in flight, live (2026-12-12, operator: "on what GPU? on what machine?", "what progress other than
 *  just 'running…'"): its step ("Step 2 of 2 · sandbox, running · 7 of 20 cases") and where its measurement
 *  runs ("Sandbox measurement · RTX 5080 · luyaomini3 · home"), from /me/runs/measurements every 10 s. */
function useLiveRun(q: { run_id: string } | { app: string; workflow: string; ts: string } | null): { step: string; where: string } {
	const [out, setOut] = useState({ step: "", where: "" });
	const key = q ? JSON.stringify(q) : "";
	useEffect(() => {
		if (!key) return;
		let stop = false, timer = 0;
		const tick = async () => {
			try {
				const r = await me.runMeasurements(JSON.parse(key));
				if (!stop) setOut({ step: liveStepsLine(asLiveSteps(r.steps), { gpu: liveGpuOf(r.items), now: Date.now() / 1000 }), where: liveWhereWords(r.items) });
			} catch { /* keep the last words; the next read may answer */ }
			if (!stop && document.visibilityState !== "hidden") timer = window.setTimeout(tick, 10_000);
			else if (!stop) timer = window.setTimeout(tick, 30_000);
		};
		void tick();
		return () => { stop = true; window.clearTimeout(timer); };
	}, [key]);
	return out;
}

// ── Tiles ────────────────────────────────────────────────────────────────
// Novix's running tile: start time + how long ago, a two-line title, the
// current action in italics (shining while live), and a strip of cells.

// Novix's progress: two rows of small squares, one per step (or per share of
// the usual time), done ones in mixed shades so it reads as work, not a bar.
const CELLS = 28;
const DONE_SHADE = ["bg-lagoon-300", "bg-lagoon-200", "bg-lagoon-400", "bg-lagoon-200", "bg-lagoon-300", "bg-lagoon-400", "bg-lagoon-200"];
const shade = (i: number) => DONE_SHADE[(i * 3 + (i >> 2)) % DONE_SHADE.length];
const CELL_GRID = "grid grid-cols-[repeat(14,minmax(0,1fr))] gap-[2px]";
// Tile height, shared by run tiles, "+N more" and free slots (was 118px; the
// panel read tall — squeezed 2026-11-26). Cells are fixed-height bars, not
// squares, so a wide rail doesn't grow them.
const TILE_H = "h-[116px]";
const CELL = "h-1.5 rounded-[2px]";
const hhmm = (sec: number) => new Date(sec * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
function minsAgo(sec: number, now: number): string {
	const m = Math.max(0, Math.round((now - sec) / 60));
	return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

function Tile({ to, label, startedAt, now, live, title, action, cells, late, bar, app, where, stop }: {
	/** Stop what this tile shows: the workflow's current run (identity POST …/workflows/:id/cancel). Asked twice, so a slip does not stop a run. */
	stop?: { app: string; workflow: string; reqId?: string; running?: boolean };
	to: string; label: string; startedAt: number; now: number; live: boolean;
	/** Where it runs now: the measurement, its GPU, machine and site, or its place in line. */
	where?: string;
	/** The app it belongs to, named on the tile's top line (2026-11-27: "running
	 *  jobs don't show which app"). */
	app?: string;
	title: React.ReactNode; action: React.ReactNode; cells: React.ReactNode; late?: boolean;
	/** The workflow's colour (as on its sidebar row and map branch). */
	bar?: string;
}) {
	return (
		<Link to={to} aria-label={label} data-tile="run"
			className={cn("group relative flex", TILE_H, "min-w-0 flex-col overflow-hidden rounded-lg border bg-card px-2.5 pb-2 pt-1.5 shadow-e1 transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-px hover:shadow-e2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
				late ? "border-ember-200" : "border-ink-200 hover:border-lagoon-300")}>
			{bar && <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", bar)} />}
			<div className="flex items-center gap-1.5 font-mono text-nano tabular-nums text-ink-600">
				<span className={cn("h-1.5 w-1.5 flex-shrink-0 rounded-full", late ? "bg-ember-500" : "bg-lagoon-500", live && "animate-lumen-breathe")} aria-hidden />
				{app ? <span className="min-w-0 truncate font-sans font-medium text-ink-800" title={app}>{app}</span> : <span className="text-ink-800">{hhmm(startedAt)}</span>}
				<span className="ml-auto flex-shrink-0 truncate" title={`Started ${hhmm(startedAt)}`}>{minsAgo(startedAt, now)}</span>
			</div>
			<div className="mt-0.5 line-clamp-2 text-caption font-medium leading-snug text-ink-900">{title}</div>
			<div className="mt-0.5 flex items-center gap-1.5">
				<div className="min-w-0 flex-1 truncate text-micro italic text-ink-600" title={typeof action === "string" ? action : undefined}>{action}</div>
				{stop && <StopButton app={stop.app} workflow={stop.workflow} reqId={stop.reqId} running={stop.running} />}
			</div>
			{where && <div className="truncate text-micro text-ink-700" title={where} data-tile-where>{where}</div>}
			<div className="mt-auto">{cells}</div>
		</Link>
	);
}

/** "Cancel" on a running tile: one run when the tile has a request id (waiting or running), else the WORKFLOW's
 *  current run. It says which (`cancelWords`) and asks twice. */
function StopButton({ app, workflow, reqId, running = false }: { app: string; workflow: string; reqId?: string; running?: boolean }) {
	const words = cancelWords(reqId, running);
	const [armed, setArmed] = useState(false);
	const [busy, setBusy] = useState(false);
	useEffect(() => { if (!armed) return; const t = window.setTimeout(() => setArmed(false), 4000); return () => window.clearTimeout(t); }, [armed]);
	const go = async (e: React.MouseEvent) => {
		e.preventDefault(); e.stopPropagation();
		if (!armed) { setArmed(true); return; }
		setBusy(true);
		try { await me.stopLoop(app, workflow, reqId); toast.success(words.done, { description: words.detail }); window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["runs"] } })); }
		catch (err) { toast.error("Couldn't cancel it", { description: String((err as Error)?.message ?? err).slice(0, 160) }); }
		finally { setBusy(false); setArmed(false); }
	};
	return (
		<button type="button" onClick={go} disabled={busy} data-tile-cancel title={words.title}
			className={cn("flex-shrink-0 rounded border px-1 text-nano not-italic", armed ? "border-brick-300 bg-brick-50 text-brick-700" : "border-ink-200 text-ink-700 hover:border-brick-300 hover:text-brick-700", busy && "opacity-50")}>
			{armed ? words.armed : words.button}
		</button>
	);
}

/** How far through its usual time, as cells: done, the current one breathing, the rest waiting.
 *  Without a usual time, one cell per minute so far. */
function ProgressCells({ p, elapsed, late }: { p: number | null; elapsed: number; late: boolean }) {
	const done = p != null ? Math.min(CELLS - 1, Math.floor(p * CELLS)) : Math.min(CELLS - 1, Math.floor(elapsed / 60));
	const tip = p != null ? `About ${Math.round(Math.min(1, p) * 100)}% of its usual time` : "One cell per minute so far";
	return (
		<div className={CELL_GRID} title={tip} aria-hidden>
			{Array.from({ length: CELLS }, (_, i) => (
				<span key={i} className={cn(CELL,
					i < done ? (late ? "bg-ember-200" : shade(i))
						: i === done ? (late ? "bg-ember-500 animate-lumen-breathe" : "bg-lagoon-500 animate-lumen-breathe")
							: "bg-ink-100")} />
			))}
		</div>
	);
}

/** The steps the last run took, as cells (when we have them). */
function StepCells({ est }: { est: StepEstimate }) {
	const steps = est.steps.slice(0, CELLS);
	return (
		<div className={CELL_GRID} aria-hidden>
			{steps.map((st, i) => (
				<span key={i} title={`${st.stage ? st.stage + " · " : ""}${st.name}`}
					className={cn(CELL, st.state === "done" ? shade(i) : st.state === "now" ? "bg-lagoon-500 animate-lumen-breathe" : "bg-ink-100")} />
			))}
		</div>
	);
}

function RunTile({ item, now }: { item: RunningItem; now: number; showApp?: boolean }) {
	const { run, wf } = item;
	const colorOf = useWorkflowColors();
	const startedAt = run.started_at || now;
	const elapsed = Math.max(0, now - startedAt);
	const p = progressOf(elapsed, wf.typicalS);
	const late = isOverdue(elapsed, wf.typicalS);
	const tpl = useLastRunSteps(wf);
	const est = tpl ? estimateSteps(tpl, elapsed, wf.loop) : null;
	const wfName = loopLabel(wf.name, wf.loop);
	const liveRun = useLiveRun(/^scheduled:/.test(run.run_id || "") ? { run_id: run.run_id } : { app: wf.app, workflow: wf.loop, ts: toCycleId(Math.floor(startedAt)) });
	const doing = liveRun.step || (est?.now && !est.beyond ? est.now.name : "Running");
	return (
		<Tile to={runRowHref(run.run_id)} startedAt={startedAt} now={now} live late={late} bar={colorOf(wf.app, wf.loop)?.bar} where={liveRun.where}
			stop={{ app: wf.app, workflow: wf.loop }}
			label={`${appTitle(wf.app)}, ${wfName} — running for ${fmtDuration(elapsed)}`}
			app={appTitle(wf.app)} title={wfName}
			action={late
				? <span className="not-italic text-ember-700">Longer than usual{wf.typicalS ? ` (${fmtTypical(wf.typicalS)})` : ""}</span>
				: <><span className="lumen-shine">{doing}</span><WorkingDots /></>}
			cells={est ? <StepCells est={est} /> : <ProgressCells p={p} elapsed={elapsed} late={late} />}
		/>
	);
}

/** Poll `fn`; with `pressedApp`, also read at once (then 1, 3, 6, 10 and 15 s later) when a Run of that app is
 *  pressed — the queue lists a press ~8 s after it, and a 10 s poll left the box empty for up to half a minute. */
function usePoll<T>(fn: () => Promise<T>, everyMs: number, key: string, enabled = true, pressedApp?: string): T | null {
	const [data, setData] = useState<T | null>(null);
	useEffect(() => {
		if (!enabled) { setData(null); return; }
		let live = true;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const bursts: number[] = [];
		const read = async () => { try { const d = await fn(); if (live) setData(d); } catch { /* left out */ } };
		const tick = async () => {
			if (!document.hidden) await read();
			if (live) timer = setTimeout(tick, everyMs);
		};
		const onPressed = (e: Event) => {
			const d = (e as CustomEvent<{ app?: string }>).detail;
			if (d?.app && d.app !== pressedApp) return;
			for (const ms of [0, 1000, 3000, 6000, 10_000, 15_000]) bursts.push(window.setTimeout(() => { void read(); }, ms));
		};
		tick();
		if (pressedApp) window.addEventListener("studio:run-pressed", onPressed);
		return () => {
			live = false; if (timer) clearTimeout(timer); bursts.forEach((t) => window.clearTimeout(t));
			if (pressedApp) window.removeEventListener("studio:run-pressed", onPressed);
		};
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, everyMs, enabled, pressedApp]);
	return data;
}

/** The Run presses this page saw for `app` in the last `PRESS_HOLD_S` (the event's own word, before lum.id lists
 *  anything). */
function useLocalPresses(app: string | undefined): [LocalPress[], (seen: (p: LocalPress) => boolean) => void] {
	const [presses, setPresses] = useState<LocalPress[]>([]);
	useEffect(() => {
		if (!app) { setPresses([]); return; }
		const onPressed = (e: Event) => {
			const d = (e as CustomEvent<{ app?: string; loop?: string; versions?: string[]; at?: number; intent?: string }>).detail;
			if (!d?.app || d.app !== app || !d.loop) return;
			const p: LocalPress = { app: d.app, loop: d.loop, versions: d.versions ?? [], at: d.at ?? Date.now() / 1000, ...(d.intent ? { intent: d.intent } : {}) };
			setPresses((xs) => [...xs.filter((x) => Date.now() / 1000 - x.at <= PRESS_HOLD_S), p]);
		};
		window.addEventListener("studio:run-pressed", onPressed);
		return () => window.removeEventListener("studio:run-pressed", onPressed);
	}, [app]);
	// A press lum.id has listed is done with for good: when the queue empties again it must not come back.
	const drop = useCallback((seen: (p: LocalPress) => boolean) => {
		setPresses((xs) => (xs.some(seen) ? xs.filter((x) => !seen(x)) : xs));
	}, []);
	return [presses, drop];
}

/** A press nothing on lum.id lists yet: "Starting", linked to the run page that finds it in flight. */
function LocalPressTile({ app, press, now }: { app: string; press: { loop: string; version: string | null; at: number; intent?: string }; now: number }) {
	const wfName = loopLabel("", press.loop);
	const version = press.version ? versionLabel(press.version) : "";
	return (
		<Tile to={runPath(app, press.loop, toCycleId(Math.floor(press.at)), { live: "1", intent: press.intent })} startedAt={press.at} now={now} live={false}
			label={`${wfName}${version ? `, ${version}` : ""} — starting`}
			title={<>{wfName}{version && <span className="font-normal text-ink-600"> · {version}</span>}</>}
			action={<><span className="text-ink-700">Starting</span><WorkingDots /></>}
			cells={<ProgressCells p={null} elapsed={0} late={false} />}
		/>
	);
}


export default function RunningNow({ app, runs = true, jobs = true, bare = false, onCount, onlyApp = false }: {
	app?: string; runs?: boolean; jobs?: boolean;
	/** Only `app`'s own runs and data jobs (the app's rail panel, 2026-12-11, operator: "this consolidated panel
	 *  should be specific to the selected app"). Fleet jobs name no app, so they are left out here. */
	onlyApp?: boolean;
	/** Inside the rail's tabbed panel (RailTop): no heading of its own, never folded. */
	bare?: boolean;
	/** Told how many things are running (0 when nothing), for a tab's count. */
	onCount?: (n: number) => void;
}) {
	const feed = useRunsFeed(FEED_DAYS);
	// Every app's running runs, the current app's first.
	const running = useMemo(() => {
		if (!runs || !feed.runs) return [];
		const all = groupActivity(withoutJobs(feed.runs), {}).running; // data jobs come from useActiveJobs
		if (app && onlyApp) return all.filter((it) => it.run.app === app);
		return app ? [...all.filter((it) => it.run.app === app), ...all.filter((it) => it.run.app !== app)] : all;
	}, [runs, feed.runs, app, onlyApp]);
	const allJobs = useActiveJobs(jobs);
	const activeJobs = useMemo(() => (app && onlyApp ? allJobs.filter((j) => j.app === app) : allJobs), [allJobs, app, onlyApp]);
	const fleetJobs = useActiveFleetJobs(jobs && !(app && onlyApp));
	const queue = usePoll(() => me.appQueue(app!), 10_000, `q:${app}`, !!app, app);
	const cap = usePoll(() => me.computeSummary(), 30_000, "compute");
	// On an app's own panel: queue requests that are running but not in the feed yet.
	const queueRunning = useMemo(() => {
		if (!(app && onlyApp) || !queue) return [];
		return queueTilesToShow(queue.rows as QueueRow[], running.map((it) => it.wf.loop));
	}, [app, onlyApp, queue, running]);
	// Pressed runs neither the feed nor the queue draws yet (the feed lists a run only at its end).
	const inFlight = usePressedRuns(app, !!(app && onlyApp && runs));
	const pressedRuns = useMemo(() => (app && onlyApp
		? pressedRunsToShow(inFlight, app, [...running.map((it) => it.wf.loop), ...queueRunning.map((r) => r.loop)])
		: []), [app, onlyApp, inFlight, running, queueRunning]);
	// Presses nothing on lum.id lists yet, drawn on the press's own word.
	const [presses, dropPresses] = useLocalPresses(app && onlyApp ? app : undefined);
	const nowTick = useNowSec(presses.length > 0);
	const seenWork = useMemo(() => {
		if (!(app && onlyApp) || !presses.length) return [];
		return [
			...((queue?.rows as QueueRow[] | undefined) ?? []).map((r) => ({ loop: r.loop, version: r.branch_label || r.variant_id || null, at: typeof r.submitted_at === "number" ? r.submitted_at : Date.parse(String(r.submitted_at ?? "")) / 1000 })),
			...inFlight.map((r) => ({ loop: r.loop, at: fromCycleId(r.ts) })),
			...running.map((it) => ({ loop: it.wf.loop, at: Number(it.run.started_at) })),
		];
	}, [app, onlyApp, presses.length, queue, inFlight, running]);
	useEffect(() => { if (seenWork.length) dropPresses((p) => pressSeen(p, seenWork)); }, [seenWork, dropPresses]);
	const localPresses = useMemo(() => (app && onlyApp ? pressesToShow(presses, app, nowTick, seenWork) : []),
		[app, onlyApp, presses, nowTick, seenWork]);
	const [allOpen, setAllOpen] = useState(false);
	const total = running.length + queueRunning.length + pressedRuns.length + localPresses.length + activeJobs.length + fleetJobs.length;
	const now = useNowSec(total > 0);
	const [runCollapsed, toggleRun] = useCollapse("studio-rail:running", false);
	// The tabbed rail panel shows "Running N" on its tab; tell it the count.
	useEffect(() => { onCount?.(total); }, [onCount, total]);

	// Nothing loaded yet: render nothing, so the rail doesn't flash a state the
	// first answer immediately contradicts.
	if (runs && feed.runs === null && activeJobs.length === 0 && fleetJobs.length === 0 && queueRunning.length === 0 && pressedRuns.length === 0 && localPresses.length === 0) return null;
	// Nothing running: no panel at all — the chat takes the rail ("if none
	// running, hide the running panel totally", 2026-11-27). It comes back the
	// moment a run or job starts.
	if (total === 0) return null;

	// Novix's grid: one box per running job, free slots as dashed boxes only to
	// finish a row — one job keeps its "the next run starts here" slot, two fill
	// the row with no empty row under it (2026-12-13, operator: "when two job
	// running, there is a 2nd line of boxes showing empty"), three get one; more
	// than four → a "+N" box.
	const room = Math.min(4, Math.max(2, total + (total % 2)));
	const overflow = total > room;
	const fit = overflow ? room - 1 : room;
	const shownRuns = running.slice(0, fit);
	const shownPressed = pressedRuns.slice(0, Math.max(0, fit - shownRuns.length));
	const shownLocal = localPresses.slice(0, Math.max(0, fit - shownRuns.length - shownPressed.length));
	const shownQueued = queueRunning.slice(0, Math.max(0, fit - shownRuns.length - shownPressed.length - shownLocal.length));
	const before = shownRuns.length + shownPressed.length + shownLocal.length + shownQueued.length;
	const shownJobs = activeJobs.slice(0, Math.max(0, fit - before));
	const shownFleet = fleetJobs.slice(0, Math.max(0, fit - before - shownJobs.length));
	const shown = before + shownJobs.length + shownFleet.length;
	const more = total - shown;
	const freeSlots = Math.max(0, room - shown - (overflow ? 1 : 0));
	// On an app's own panel the waiting versions have their own boxes, so the free slot doesn't name one again.
	const queuedTiles = app && onlyApp && queueRunning.some((r) => r.state === "queued");
	const next = queue && !queuedTiles ? queueItems(queue.rows as QueueRow[]).waiting : [];
	const machines = cap ? capacityRows(cap.capacity as ComputeCapacity[]) : [];
	const mLine = machinesLine(machines);
	const slotText = next[0]
		? <><span className="text-ink-600">Starts next{next.length > 1 ? ` (+${next.length - 1})` : ""}: </span><span className="font-medium text-ink-800">{loopLabel("", next[0].loop)}{next[0].version ? ` · ${versionLabel(next[0].version)}` : ""}</span></>
		: <span className="text-ink-600">{queuedTiles ? "Free — the next run starts here." : "Nothing waiting — the next run starts here."}</span>;

	return (
		<section aria-label="Running now" className={cn("space-y-1.5", bare ? "pt-0.5" : "py-1.5")} title={bare && mLine ? `Machines: ${mLine}` : undefined}>
			{!bare && <RailHeading label="Running" count={total} collapsed={runCollapsed} onToggle={toggleRun}
				title={mLine ? `Machines: ${mLine}` : undefined} />}
			{(bare || !runCollapsed) && (
				<div className="grid grid-cols-2 gap-2">
					{(() => {
						// One pressed run is drawn by up to four tiles in turn (Starting → Waiting its turn → its step → the
						// feed's run). Each sits in a box keyed by its workflow and its place among that workflow's boxes, so
						// the box rises once and its words change in place — a key per tile re-rose it at every stage
						// (2026-12-13, operator: "when hit run, the running job boxes appear very abrupt").
						const nth = new Map<string, number>();
						const slot = (loop: string) => { const n = nth.get(loop) ?? 0; nth.set(loop, n + 1); return `wf:${loop}:${n}`; };
						const box = (key: string, tile: React.ReactNode) => <div key={key} className="min-w-0 animate-lumen-rise">{tile}</div>;
						return <>
							{shownRuns.map((it) => box(slot(it.wf.loop), <RunTile item={it} now={now} showApp={!app || it.run.app !== app} />))}
							{shownPressed.map((r) => box(slot(r.loop), <PressedRunTile run={r} now={now} />))}
							{shownLocal.map((p) => box(slot(p.loop), <LocalPressTile app={app!} press={p} now={now} />))}
							{shownQueued.map((r) => box(slot(r.loop), <QueueRunTile app={app!} row={r} now={now} />))}
							{shownJobs.map((j) => box(`job:${j.job_id}`, <JobTile job={j} now={now} />))}
							{shownFleet.map((j) => box(`fleet:${j.id}`, <FleetTile job={j} now={now} />))}
						</>;
					})()}
					{overflow && (
						// Opens every run and job in one pop-up, then what waits in line (2026-12-14, operator: 'clicke "+13 more
						// running" should go to a job queue in pop up panel').
						<button type="button" data-more-running onClick={() => setAllOpen(true)} aria-label={`Show all ${total} running`}
							className={cn("lumen-press flex flex-col items-center justify-center gap-1 rounded-lg border border-ink-200 bg-muted/40 text-caption text-ink-700 hover:border-ink-300 hover:bg-ink-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40", TILE_H)}>
							<span className="font-mono text-title tabular-nums text-ink-900">+{more}</span>
							<span>more running</span>
						</button>
					)}
					{Array.from({ length: freeSlots }, (_, i) => (
						// The first free slot says what starts next (or that runs start here).
						<div key={`free${i}`} data-slot={i === 0 ? "next" : "free"}
							className={cn("flex flex-col justify-end rounded-lg border border-dashed border-ink-200 p-2.5 text-micro leading-snug animate-in fade-in duration-300", TILE_H)}>
							{i === 0 ? slotText : null}
						</div>
					))}
				</div>
			)}
			{allOpen && (() => {
				const tiles = new Set(queueRunning.map((r) => r.req_id));
				const waiting = queue ? queueItems(queue.rows as QueueRow[]).waiting.filter((w) => !tiles.has(w.key)) : [];
				return (
					<FormDialog size="xl" label="Running now" title={`Running now · ${total}`} onClose={() => setAllOpen(false)}
						description={app && onlyApp ? "This app's runs and jobs, then what waits in line. Open one to see it." : "Your runs and jobs, then what waits in line. Open one to see it."}>
						{/* A tile is a link: opening one closes the pop-up. */}
						<div data-all-running className="grid grid-cols-2 gap-2 sm:grid-cols-3" onClickCapture={(e) => { if ((e.target as HTMLElement).closest("a")) setAllOpen(false); }}>
							{running.map((it, i) => <div key={`r${i}`} className="min-w-0"><RunTile item={it} now={now} showApp={!app || it.run.app !== app} /></div>)}
							{pressedRuns.map((r, i) => <div key={`p${i}`} className="min-w-0"><PressedRunTile run={r} now={now} /></div>)}
							{localPresses.map((p, i) => <div key={`l${i}`} className="min-w-0"><LocalPressTile app={app!} press={p} now={now} /></div>)}
							{queueRunning.map((r) => <div key={`q${r.req_id}`} className="min-w-0"><QueueRunTile app={app!} row={r} now={now} /></div>)}
							{activeJobs.map((j) => <div key={`j${j.job_id}`} className="min-w-0"><JobTile job={j} now={now} /></div>)}
							{fleetJobs.map((j) => <div key={`f${j.id}`} className="min-w-0"><FleetTile job={j} now={now} /></div>)}
						</div>
						{waiting.length > 0 && (
							<section data-all-waiting aria-label="Waiting">
								<h3 className="eyebrow mb-1.5 text-ink-600">Waiting · {waiting.length}</h3>
								<ol className="divide-y divide-ink-100 rounded-lg border border-ink-200">
									{waiting.map((w) => (
										<li key={w.key} className="flex items-center gap-2 px-3 py-1.5 text-caption">
											<span className="w-8 flex-shrink-0 font-mono tabular-nums text-ink-600">{w.position ? `#${w.position}` : "·"}</span>
											<span className="min-w-0 flex-1 truncate text-ink-800">{loopLabel("", w.loop)}{w.version ? ` · ${versionLabel(w.version)}` : ""}</span>
											<span className="flex-shrink-0 text-ink-600">{w.line}</span>
											{/* Cancels this one waiting run; the workflow's other runs stay (identity v0.5.634). */}
											{app && <StopButton app={app} workflow={w.loop} reqId={w.key} />}
										</li>
									))}
								</ol>
							</section>
						)}
					</FormDialog>
				);
			})()}
		</section>
	);
}
