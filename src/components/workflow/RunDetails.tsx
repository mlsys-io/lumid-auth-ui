// RunDetails — everything a run's record and its services can say, during the run and after it
// (2026-12-11, operator: "is there a way to view running details (during and after the run)" →
// "it must be as detailed as possible. see what logs/results/resource usage can be shown").
//
// Under the run page's answer, one card with three tabs:
//   What it used — while it runs: how long, its current fleet job; then each step on a timeline, each
//                  service it asked for (waited, ran, GPU/CPU seconds, cost, where, served fresh or
//                  from an earlier identical measurement), and where it ran (GPU, power, energy, memory
//                  peaks, driver, engine arguments, images; the run's own memory peak and model calls).
//   Logs         — each fleet job's log (a measurement's, a stage's prepare/measure jobs, the job
//                  running now), refreshed every few seconds while the run goes.
//   Every number — every output of every step, searchable.
// Words and numbers come from lib/run-details (tested).

import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Search } from "lucide-react";
import { me, type MeCycleDetail } from "@/api/me";
import { fleet, type FleetJobStatus } from "@/api/fleet";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/segmented";
import { liveRunLine } from "@/lib/run-live";
import { runPath } from "@/lib/run-routes";
import { toCycleId } from "@/lib/cycle-id";
import { useMeasureServices } from "@/hooks/useMeasureServices";
import { fetchCycleConversation, type CycleLogRow } from "@/api/trajectory";
import { LogRow } from "@/components/workflow/TrajectoryLogView";
import {
	asLiveSteps, cleanLogMessage, cycleSeconds, everyNumber, finishedRunFor, liveStepSeconds, liveGpuOf, liveStepsLine, liveStepWord,
	stepProgressAge, stepProgressFraction, stepProgressWords,
	logEntriesOf, logTone, measurementCostWords, measurementName, measurementsCostWords, measurementVersionWords,
	measurementReused, measurementState, measurementTimes, measurementWhere, mergeLog, runFacts, servedWords, stageJobs, stageTimeline, usageTotals,
	type LiveStep, type LiveStepStatus, type StepProgress, type MeasurementState, type RunLogEntry, type RunMeasurement,
} from "@/lib/run-details";

type Tab = "used" | "logs" | "numbers";
const LIVE_MS = 5000;

function dur(s: number | null | undefined): string {
	if (s == null || !Number.isFinite(s)) return "—";
	if (s < 1) return `${Math.round(s * 1000)} ms`;
	if (s < 90) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
	const m = Math.floor(s / 60), r = Math.round(s % 60);
	if (m < 60) return `${m} min ${r} s`;
	return `${Math.floor(m / 60)} h ${m % 60} min`;
}
/** A time of day; with its date when it isn't today. */
const clock = (iso?: string | null) => {
	if (!iso) return "";
	const d = new Date(iso);
	if (!Number.isFinite(d.getTime())) return "";
	const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
	return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${t}`;
};

const STATE_WORDS: Record<MeasurementState, string> = { waiting: "Waiting", running: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled" };
const STATE_TONE: Record<MeasurementState, { dot: string; text: string }> = {
	waiting: { dot: "bg-ember-500", text: "text-ember-700" },
	running: { dot: "bg-lagoon-500 running-pulse", text: "text-lagoon-700" },
	done: { dot: "bg-gold-500", text: "text-gold-700" },
	failed: { dot: "bg-brick-500", text: "text-brick-700" },
	cancelled: { dot: "bg-ink-400", text: "text-ink-700" },
};
const BAR_TONE = (status: string) => /fail|error/i.test(status) ? "bg-brick-500" : /skip|held|gated/i.test(status) ? "bg-ember-400" : /run/i.test(status) ? "bg-lagoon-500" : "bg-gold-500";

/** Run fn now and every `ms` while `on`, and while the tab is visible. */
function usePoll(fn: () => void, ms: number, on: boolean, deps: unknown[]) {
	const ref = useRef(fn);
	ref.current = fn;
	useEffect(() => {
		ref.current();
		if (!on) return;
		const t = window.setInterval(() => { if (document.visibilityState === "visible") ref.current(); }, ms);
		return () => window.clearInterval(t);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [on, ms, ...deps]);
}

export function RunDetails({ app, loop, runId, detail, live, job, cycles }: {
	app: string; loop: string; runId: string;
	detail: MeCycleDetail | null;
	/** The run is still going (in flight, or running). */
	live: boolean;
	/** The fleet job the run is on now (the runs list's in-flight row). */
	job?: { id: string; site?: string; status?: string } | null;
	cycles: Array<{ ts: string; in_flight?: boolean; running?: boolean; queued?: boolean }>;
}) {
	const navigate = useNavigate();
	const [tab, setTab] = useState<Tab>("used");
	const [logPick, setLogPick] = useState<string | null>(null);
	const [ms, setMs] = useState<RunMeasurement[] | null>(null);
	const [msError, setMsError] = useState<string | null>(null);
	const [liveJob, setLiveJob] = useState<FleetJobStatus | null>(null);
	// The run's steps as they go (LumidOS pushes them; identity serves them with the measurements).
	const [liveSteps, setLiveSteps] = useState<LiveStep[]>([]);
	const [now, setNow] = useState(() => Date.now() / 1000);

	useEffect(() => { setMs(null); setMsError(null); setLiveJob(null); setLiveSteps([]); }, [runId]);

	// Measurements: by the run's own id once it has one; by the time Run now was pressed while it runs.
	usePoll(() => {
		const q = live ? { app, workflow: loop, ts: runId } : { run_id: `scheduled:${app}:${loop}:${runId}` };
		me.runMeasurements(q).then((r) => { setMs(r.items || []); setLiveSteps(live ? asLiveSteps(r.steps) : []); setMsError(null); })
			.catch((e) => setMsError((e as Error)?.message || "couldn't read them"));
	}, LIVE_MS, live, [app, loop, runId]);

	// The fleet job it's on now.
	usePoll(() => {
		if (!live || !job?.id) return;
		fleet.status(job.id).then(setLiveJob).catch(() => undefined);
	}, LIVE_MS, live && !!job?.id, [job?.id]);

	// A clock for "running for".
	useEffect(() => {
		if (!live) return;
		const t = window.setInterval(() => setNow(Date.now() / 1000), 1000);
		return () => window.clearInterval(t);
	}, [live]);

	// A run in flight is listed at the time Run now was pressed; once it finishes, open the run itself.
	useEffect(() => {
		if (!live) return;
		const done = finishedRunFor(runId, cycles);
		if (done && done !== runId) navigate(runPath(app, loop, done), { replace: true });
	}, [live, runId, cycles, app, loop, navigate]);

	// The app's services by their own titles (a grader is "Consulting case grader", not "Grade case").
	const services = useMeasureServices(app, !!ms?.length);
	const titles = useMemo(() => new Map(services.map((x) => [x.name, x.title])), [services]);
	const stages = (detail?.summary as Record<string, unknown> | undefined)?.stages;
	const summary = (detail?.summary as Record<string, unknown> | undefined) ?? null;
	const timeline = useMemo(() => stageTimeline(stages), [stages]);
	const facts = useMemo(() => runFacts(stages, summary), [stages, summary]);
	const numbers = useMemo(() => everyNumber(stages), [stages]);

	// Every log there is: each measurement's job, each stage's fleet jobs, the job running now.
	const sources = useMemo(() => {
		const out: LogSource[] = [];
		const seen = new Set<string>();
		// The run's own log first (2026-12-13, operator: "the kol propose runs also has no logs"): each step's row,
		// what a Python step printed and each model turn (LumidOS #237). A run with no fleet job had nothing here.
		if (!live) out.push({ id: "run", label: "This run", own: true });
		if (live && job?.id) { out.push({ id: `job:${job.id}`, label: "Running now", jobId: job.id }); seen.add(job.id); }
		for (const m of ms || []) if (m.has_log) out.push({ id: `m:${m.key}`, label: measurementName(m, titles), key: m.key, live: measurementState(m) === "running" || measurementState(m) === "waiting" });
		for (const j of stageJobs(stages)) if (!seen.has(j.id)) { seen.add(j.id); out.push({ id: `job:${j.id}`, label: `${j.step} · ${j.role}`, jobId: j.id }); }
		return out;
	}, [ms, stages, live, job?.id, titles]);

	const started = cycleSeconds(runId);
	const totals = ms ? usageTotals(ms) : null;
	const hasUsed = live || timeline.length > 0 || (ms && ms.length > 0) || facts.length > 0;

	return (
		<section aria-label="Run details" data-run-details className="rounded-xl border border-ink-200 bg-card min-w-0">
			<div className="flex items-center gap-2 flex-wrap px-3 pt-3 pb-2 border-b border-ink-100">
				<h3 className="text-caption font-semibold text-ink-900">Run details</h3>
				{live && started != null && (
					<span className="inline-flex items-center gap-1 text-micro text-lagoon-700" data-run-live>
						<span className="w-1.5 h-1.5 rounded-full bg-lagoon-500 running-pulse" />
						Running for {dur(Math.max(0, now - started))} · refreshes every {LIVE_MS / 1000} s
					</span>
				)}
				<Segmented<Tab> size="sm" className="ml-auto" aria-label="Run details"
					value={tab} onChange={setTab}
					options={[
						{ value: "used", label: "What it used" },
						{ value: "logs", label: "Logs", count: sources.length || undefined },
						{ value: "numbers", label: "Every number", count: numbers.reduce((n, g) => n + g.rows.length, 0) || undefined },
					]} />
			</div>

			{tab === "used" && (
				<div className="p-3 space-y-4">
					{live && (
						<div className="rounded-lg border border-lagoon-200 bg-lagoon-50 px-3 py-2 space-y-0.5" data-run-live-job>
							{/* With steps reported, the headline is the step; the fleet job's own count is of its tasks. */}
							<p className="text-caption text-ink-900">{liveSteps.length ? liveStepsLine(liveSteps, { gpu: liveGpuOf(ms), now }) : liveRunLine({ job: job ?? null }, liveJob)}</p>
							{job?.id && <p className="text-micro text-ink-700">Its fleet job now: <span className="font-mono">{job.id}</span>{liveSteps.length ? ` · ${liveRunLine({ job }, liveJob).replace(/ steps done$/, " tasks done")}` : liveJob?.native_status ? ` · ${liveJob.native_status}` : ""}</p>}
							{!liveSteps.length && <p className="text-micro text-ink-700">Its steps show here as they start and end; the services it asks for and their logs too.</p>}
						</div>
					)}

					{live && liveSteps.length > 0 && <LiveSteps steps={liveSteps} now={now} gpu={liveGpuOf(ms)} />}

					{timeline.length > 0 && <Timeline bars={timeline} />}

					<div className="space-y-1.5" data-run-services>
						<div className="flex items-baseline gap-2 flex-wrap">
							<h4 className="text-micro uppercase tracking-wide font-semibold text-ink-600">Services it asked for</h4>
							{totals && (totals.measured + totals.cached) > 0 && (
								<span className="text-micro text-ink-700" data-run-usage-total>
									{[
										totals.gpu_s ? `${dur(totals.gpu_s)} of GPU` : "",
										totals.cpu_s ? `${dur(totals.cpu_s)} of CPU` : "",
										measurementsCostWords(ms ?? []),
										totals.tokens ? `${totals.tokens.toLocaleString()} tokens` : "",
										totals.cached ? `${totals.cached} from earlier identical measurements` : "",
									].filter(Boolean).join(" · ") || "nothing metered"}
								</span>
							)}
						</div>
						{ms == null && !msError ? (
							<p className="flex items-center gap-1.5 text-micro text-ink-600"><Loader2 className="w-3 h-3 animate-spin" /> Reading them…</p>
						) : msError ? (
							<p className="text-micro text-ink-600">Couldn't read them ({msError}).</p>
						) : ms!.length === 0 ? (
							<p className="text-micro text-ink-600">{live ? "None yet. A step that measures with a service shows here once it asks." : "This run asked no shared service; its steps ran on its own."}</p>
						) : (
							<MeasurementsTable items={ms!} now={now} titles={titles} onLog={(key) => { setLogPick(`m:${key}`); setTab("logs"); }} />
						)}
					</div>

					{facts.length > 0 && <Facts facts={facts} />}

					{!hasUsed && <p className="text-micro text-ink-600">This run recorded nothing more than its steps above.</p>}
				</div>
			)}

			{tab === "logs" && <Logs app={app} loop={loop} runId={runId} sources={sources} live={live} pick={logPick} onPick={setLogPick} />}

			{tab === "numbers" && <Numbers groups={numbers} live={live} />}
		</section>
	);
}

interface LogSource { id: string; label: string; key?: string; jobId?: string; live?: boolean; own?: boolean }

const LIVE_TONE: Record<LiveStepStatus, { dot: string; text: string }> = {
	pending: { dot: "bg-ink-300", text: "text-ink-600" },
	running: { dot: "bg-lagoon-500 running-pulse", text: "text-lagoon-700" },
	done: { dot: "bg-gold-500", text: "text-gold-700" },
	reused: { dot: "bg-gold-300", text: "text-gold-700" },
	filtered: { dot: "bg-ember-500", text: "text-ember-700" },
	held: { dot: "bg-ink-400", text: "text-ink-700" },
	skipped: { dot: "bg-ink-400", text: "text-ink-700" },
	failed: { dot: "bg-brick-500", text: "text-brick-700" },
};

/** The run's steps as they go: one row each, the running one counting up. */
function LiveSteps({ steps, now, gpu }: { steps: LiveStep[]; now: number; gpu?: string }) {
	return (
		<div className="space-y-1.5" data-run-live-steps>
			<div className="flex items-baseline gap-2">
				<h4 className="text-micro uppercase tracking-wide font-semibold text-ink-600">Its steps, as they go</h4>
				<span className="text-micro text-ink-700">{liveStepsLine(steps, { gpu })}</span>
			</div>
			<ol className="rounded-lg border border-ink-200 divide-y divide-ink-100">
				{steps.map((s, i) => {
					const t = liveStepSeconds(s, now);
					const note = s.status === "failed" || s.status === "skipped" || s.status === "filtered" ? s.reason : s.measured_on || s.said;
					const nums = s.metrics ? Object.entries(s.metrics).slice(0, 3).map(([k, v]) => `${k} ${+v.toFixed(3)}`).join(" · ") : "";
					return (
						<li key={`${s.id}-${i}`} className={cn("grid grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-2 px-2 py-1.5 items-start", s.status === "running" && "bg-lagoon-50")} data-live-step={s.status}>
							<span className="text-nano text-ink-600 tabular-nums text-right pt-0.5">{i + 1}</span>
							<div className="min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="text-caption font-medium text-ink-900">{s.id}</span>
									<span className={cn("inline-flex items-center gap-1 text-micro font-medium", LIVE_TONE[s.status].text)}>
										<span className={cn("w-1.5 h-1.5 rounded-full", LIVE_TONE[s.status].dot)} />{liveStepWord(s.status)}
									</span>
									{s.attempts && s.attempts > 1 ? <span className="text-micro text-ink-600">try {s.attempts}</span> : null}
								</div>
								{s.status === "running" && s.progress && <StepProgressLine p={s.progress} now={now} gpu={gpu} />}
								{(note || nums) && <p className={cn("text-micro break-words", s.status === "failed" ? "text-brick-700" : "text-ink-600")}>{[note, nums].filter(Boolean).join(" · ")}</p>}
							</div>
							<span className="text-micro text-ink-700 tabular-nums pt-0.5">{t != null ? dur(t) : ""}</span>
						</li>
					);
				})}
			</ol>
		</div>
	);
}

/** How far the running step is: a bar when it gave a total, its words, and how old they are when not fresh. */
function StepProgressLine({ p, now, gpu }: { p: StepProgress; now: number; gpu?: string }) {
	const words = stepProgressWords(p, { gpu });
	const frac = stepProgressFraction(p);
	const age = stepProgressAge(p, now);
	if (!words && frac == null) return null;
	return (
		<div className="mt-1 space-y-1" data-live-step-progress>
			{frac != null && (
				<div className="h-1.5 w-full max-w-xs rounded-full bg-ink-100 overflow-hidden" role="progressbar"
					aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)} aria-label={words || "Progress"}>
					<div className="h-full rounded-full bg-lagoon-500 transition-[width] duration-500" style={{ width: `${Math.max(2, frac * 100)}%` }} />
				</div>
			)}
			<p className="text-micro text-ink-700 break-words">
				{words}
				{age != null && age >= 60 && <span className="text-ink-600"> · said {dur(age)} ago</span>}
			</p>
		</div>
	);
}

function Timeline({ bars }: { bars: ReturnType<typeof stageTimeline> }) {
	const total = Math.max(...bars.map((b) => b.end), 0.001);
	return (
		<div className="space-y-1.5" data-run-timeline>
			<div className="flex items-baseline gap-2">
				<h4 className="text-micro uppercase tracking-wide font-semibold text-ink-600">When each step ran</h4>
				<span className="text-micro text-ink-600">{dur(total)} from the first step's start to the last one's end</span>
			</div>
			<ol className="space-y-1">
				{bars.map((b) => {
					const left = (b.start / total) * 100, width = Math.max(0.6, ((b.end - b.start) / total) * 100);
					return (
						<li key={b.id} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_4.5rem] items-center gap-2">
							<span className="text-micro text-ink-800 truncate" title={b.id}>{b.id}</span>
							<span className="relative h-2.5 rounded-full bg-ink-50">
								<span className={cn("absolute top-0 h-2.5 rounded-full", BAR_TONE(b.status))}
									style={{ left: `${Math.min(left, 99.4)}%`, width: `${Math.min(width, 100 - Math.min(left, 99.4))}%` }}
									title={`${b.id}: ${dur(b.end - b.start)}, starting ${dur(b.start)} in${b.status ? ` · ${b.status}` : ""}`} />
							</span>
							<span className="text-micro text-ink-700 tabular-nums text-right">{dur(b.end - b.start)}</span>
						</li>
					);
				})}
			</ol>
		</div>
	);
}

function MeasurementsTable({ items, now, titles, onLog }: { items: RunMeasurement[]; now: number; titles?: ReadonlyMap<string, string>; onLog: (key: string) => void }) {
	return (
		<div className="scrollbar-x-visible overflow-x-auto rounded-lg border border-ink-200">
			<table className="w-full text-micro">
				<thead className="bg-ink-50 text-ink-700">
					<tr className="text-left">
						{["Service", "State", "Waited", "Ran", "GPU", "CPU", "Cost", "Where", ""].map((h, i) => (
							<th key={i} className={cn("px-2 py-1 font-medium whitespace-nowrap", i >= 2 && i <= 6 && "text-right")}>{h}</th>
						))}
					</tr>
				</thead>
				<tbody>
					{items.map((m) => {
						const st = measurementState(m);
						const t = measurementTimes(m, now);
						const served = servedWords(m.outcome);
						const where = measurementWhere(m);
						const cached = measurementReused(m);
						const ranAt = m.measured_at || m.settled_at;
						return (
							<tr key={m.key} className="border-t border-ink-100 align-top" data-run-measurement={st}>
								<td className="px-2 py-1.5 min-w-[9rem]">
									<div className="text-ink-900 font-medium" title={[m.instrument, m.version].filter(Boolean).join(" · ")}>{measurementName(m, titles)}</div>
									<div className="text-ink-600">{[measurementVersionWords(m.version), cached && ranAt ? `${served || "reused"}, ${clock(ranAt)}` : served, m.asked_at ? `asked ${clock(m.asked_at)}` : ""].filter(Boolean).join(" · ")}</div>
									{st === "waiting" && m.words && <div className="text-ember-700">{m.words}</div>}
									{m.error && <div className="text-brick-700 break-words">{m.error}</div>}
								</td>
								<td className="px-2 py-1.5 whitespace-nowrap">
									<span className={cn("inline-flex items-center gap-1 font-medium", STATE_TONE[st].text)}>
										<span className={cn("w-1.5 h-1.5 rounded-full", STATE_TONE[st].dot)} />{STATE_WORDS[st]}
									</span>
								</td>
								<td className="px-2 py-1.5 text-right tabular-nums text-ink-800">{t.waited === 0 ? "none" : t.waited != null ? dur(t.waited) : "—"}</td>
								<td className={cn("px-2 py-1.5 text-right tabular-nums", cached ? "text-ink-600" : "text-ink-800")} title={cached && t.ran != null ? `the earlier measurement ran this long${ranAt ? `, at ${clock(ranAt)}` : ""}` : undefined}>{t.ran != null ? dur(t.ran) : "—"}</td>
								<td className={cn("px-2 py-1.5 text-right tabular-nums", cached ? "text-ink-600" : "text-ink-800")} title={cached ? "used by the earlier measurement, not this run" : undefined}>{m.gpu_s === 0 ? "none" : m.gpu_s != null ? dur(m.gpu_s) : "—"}</td>
								<td className={cn("px-2 py-1.5 text-right tabular-nums", cached ? "text-ink-600" : "text-ink-800")} title={cached ? "used by the earlier measurement, not this run" : m.cpu_s == null && m.settled_at ? "this service doesn't report its CPU time" : undefined}>{m.cpu_s === 0 ? "none" : m.cpu_s != null ? dur(m.cpu_s) : "—"}</td>
								<td className="px-2 py-1.5 text-right tabular-nums text-ink-800" title={m.saved_usd ? `reused, so this run paid nothing; the earlier one cost $${m.saved_usd.toFixed(4)}` : m.tokens_in || m.tokens_out ? `${(m.tokens_in || 0).toLocaleString()} in · ${(m.tokens_out || 0).toLocaleString()} out` : undefined}>
									{(() => { const c = measurementCostWords(m); return <>{c.text}{c.note && <span className="block text-nano text-ink-600" data-cost-note>{c.note}</span>}</>; })()}
								</td>
								<td className="px-2 py-1.5 text-ink-800 whitespace-nowrap">{where || "—"}</td>
								<td className="px-2 py-1.5 text-right">
									{m.has_log && <button type="button" className="underline text-ink-700 hover:text-ink-900" onClick={() => onLog(m.key)}>Log</button>}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

function Facts({ facts }: { facts: ReturnType<typeof runFacts> }) {
	const steps = new Set(facts.map((f) => f.step).filter(Boolean));
	return (
		<div className="space-y-1.5" data-run-facts>
			<h4 className="text-micro uppercase tracking-wide font-semibold text-ink-600">Where it ran, and what it took</h4>
			<dl className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-1.5">
				{facts.map((f, i) => (
					<div key={`${f.label}-${f.step}-${i}`} className="min-w-0">
						<dt className="text-micro text-ink-600">{f.label}{f.step && steps.size > 1 ? ` · ${f.step}` : ""}</dt>
						<dd className={cn("text-caption text-ink-900 break-words", /Engine|Image|driver/i.test(f.label) && "font-mono text-micro")}>{f.value}</dd>
					</div>
				))}
			</dl>
		</div>
	);
}

/** The run's own log: its steps, what they printed, its model turns — read once (the run has ended). */
function OwnLog({ app, loop, runId }: { app: string; loop: string; runId: string }) {
	const [got, setGot] = useState<{ rows: CycleLogRow[]; why: string } | null>(null);
	useEffect(() => {
		let live = true;
		setGot(null);
		fetchCycleConversation(app, loop, toCycleId(runId) || runId)
			.then((r) => { if (live) setGot({ rows: r.rows, why: r.unavailable || "" }); })
			.catch(() => { if (live) setGot({ rows: [], why: "Couldn't read this run's log." }); });
		return () => { live = false; };
	}, [app, loop, runId]);
	if (got == null) return <p className="p-2 flex items-center gap-1.5 text-micro text-ink-600"><Loader2 className="w-3 h-3 animate-spin" /> Reading it…</p>;
	if (!got.rows.length) return <p className="p-2 text-micro text-ink-600">{got.why || "This run kept no log of its own. What it found is in its answer and Every number."}</p>;
	return (
		<ul className="max-h-[28rem] overflow-auto space-y-1.5" data-run-own-log>
			{got.rows.map((r, i) => <LogRow key={`${r.ts}-${i}`} r={r} />)}
		</ul>
	);
}

function Logs({ app, loop, runId, sources, live, pick, onPick }: { app: string; loop: string; runId: string; sources: LogSource[]; live: boolean; pick: string | null; onPick: (id: string) => void }) {
	const src = sources.find((s) => s.id === pick) ?? sources[0] ?? null;
	const [lines, setLines] = useState<RunLogEntry[] | null>(null);
	const [note, setNote] = useState<string>("");
	const [err, setErr] = useState<string | null>(null);
	const boxRef = useRef<HTMLDivElement>(null);
	const stick = useRef(true);
	useEffect(() => { setLines(null); setErr(null); setNote(""); stick.current = true; }, [src?.id]);
	const following = !!src && (live || !!src.live);
	usePoll(() => {
		if (!src || src.own) return;
		const got = src.key
			? me.runMeasurementLogs(src.key, 500).then((r) => {
				setNote([r.site ? `at ${r.site}` : "", r.status || "", r.archived ? "from the archive" : ""].filter(Boolean).join(" · "));
				return logEntriesOf(r);
			})
			: fleet.logs(src.jobId!).then((r) => logEntriesOf(r));
		got.then((fresh) => { setLines((shown) => mergeLog(shown || [], fresh)); setErr(null); })
			.catch((e) => setErr((e as Error)?.message || "couldn't read it"));
	}, LIVE_MS, following, [src?.id]);
	useEffect(() => {
		const el = boxRef.current;
		if (el && stick.current) el.scrollTop = el.scrollHeight;
	}, [lines]);

	if (!sources.length) {
		return <p className="p-3 text-micro text-ink-600">No job log yet: one shows here once a step starts a job on the fleet, and the run's own log once it ends.</p>;
	}
	return (
		<div className="p-3 space-y-2" data-run-logs>
			<div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="Which log">
				{sources.map((s) => (
					<button key={s.id} type="button" role="tab" aria-selected={s.id === src?.id} onClick={() => onPick(s.id)}
						className={cn("px-2 py-0.5 rounded-md text-micro border", s.id === src?.id ? "bg-ink-800 text-white border-ink-800" : "border-ink-200 text-ink-700 hover:bg-ink-50")}>
						{s.label}
					</button>
				))}
			</div>
			{src?.own ? <OwnLog app={app} loop={loop} runId={runId} /> : <>
			<p className="text-micro text-ink-600">
				{src?.jobId ? <span className="font-mono">{src.jobId}</span> : null}
				{[src?.jobId ? "" : note, lines ? `${lines.length} line${lines.length === 1 ? "" : "s"} (the newest 500 at most)` : "", following ? `refreshes every ${LIVE_MS / 1000} s` : ""].filter(Boolean).map((x, i) => <span key={i}>{(i || src?.jobId) ? " · " : ""}{x}</span>)}
			</p>
			<div ref={boxRef} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
				className="max-h-[28rem] overflow-auto rounded-lg border border-ink-200 bg-ink-50 font-mono text-micro leading-relaxed" data-run-log-lines>
				{err ? <p className="p-2 text-ink-700">Couldn't read this log ({err}).</p>
					: lines == null ? <p className="p-2 flex items-center gap-1.5 text-ink-600"><Loader2 className="w-3 h-3 animate-spin" /> Reading it…</p>
					: lines.length === 0 ? <p className="p-2 text-ink-600">Nothing logged yet.</p>
					: (
						<ol className="py-1">
							{lines.map((l, i) => {
								const tone = logTone(l.level);
								return (
									<li key={l.cursor || i} className={cn("px-2 grid grid-cols-[auto_3rem_minmax(0,1fr)] gap-2", tone === "error" && "bg-brick-50")}>
										<span className="text-ink-600 tabular-nums">{clock(l.ts)}</span>
										<span className={cn(tone === "error" ? "text-brick-700" : tone === "warn" ? "text-ember-700" : "text-ink-600")}>{(l.level || "").toLowerCase()}</span>
										<span className="text-ink-900 whitespace-pre-wrap break-words" title={[l.logger, l.task_id, l.stream].filter(Boolean).join(" · ") || undefined}>{cleanLogMessage(l.message)}</span>
									</li>
								);
							})}
						</ol>
					)}
			</div>
			</>}
		</div>
	);
}

function Numbers({ groups, live }: { groups: ReturnType<typeof everyNumber>; live: boolean }) {
	const [q, setQ] = useState("");
	const needle = q.trim().toLowerCase();
	if (!groups.length) {
		return <p className="p-3 text-micro text-ink-600">{live ? "Its steps report their numbers when the run ends." : "Its steps reported no numbers."}</p>;
	}
	return (
		<div className="p-3 space-y-3" data-run-numbers>
			<label className="flex items-center gap-1.5 rounded-md border border-ink-200 px-2 py-1 max-w-sm">
				<Search className="w-3.5 h-3.5 text-ink-600" />
				<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a number, e.g. ttft or power"
					className="w-full bg-transparent text-caption text-ink-900 outline-none placeholder:text-ink-500" aria-label="Find a number" />
			</label>
			{groups.map((g) => {
				const rows = needle ? g.rows.filter((r) => r.key.toLowerCase().includes(needle) || (!r.long && r.value.toLowerCase().includes(needle))) : g.rows;
				if (!rows.length) return null;
				return (
					<div key={g.step} className="space-y-1">
						<h4 className="text-micro uppercase tracking-wide font-semibold text-ink-600">{g.step} <span className="normal-case font-normal">· {rows.length} of {g.rows.length}</span></h4>
						<div className="overflow-x-auto rounded-lg border border-ink-200">
							<table className="w-full text-micro">
								<tbody>
									{rows.map((r) => (
										<tr key={r.key} className="border-t border-ink-100 first:border-t-0 align-top">
											<td className="px-2 py-1 font-mono text-ink-700 whitespace-nowrap w-0">{r.key}</td>
											<td className="px-2 py-1 font-mono text-ink-900 break-all">
												{r.long ? (
													<details>
														<summary className="cursor-pointer text-ink-700">{r.value.length.toLocaleString()} characters</summary>
														<pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap">{r.value}</pre>
													</details>
												) : r.value}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				);
			})}
		</div>
	);
}
