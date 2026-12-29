// RunPanel — one run, as a panel over the research map (2026-12-13, operator: "the run page … make it a pop up
// panel on the graph" → "the run page also must be redesigned to simplify").
//
//   ← Run                                         ✕
//   GPU run                              [Ask]
//   ● Succeeded · 2 h ago · took 1m 3s · version 8
//   ─────────────────────────────────────────────
//   (in flight) Running · Step 2 of 3 · sandbox …   Cancel
//   its steps (dots)
//   the answer (RunAnswerCard), what it said
//   [Run again] [Keep] [Discard]
//   ▸ Details — what it used · logs · every number · what it produced
//
// What went from the old run page: the runs table (the workflow panel lists them), its tabs, "Run with
// changes…", "Compare with…" (tick runs in the workflow panel to compare), the five-stage view and the
// three columns. The address is still the run's (`/w/:loop/r/:runId`), so links, reloads and Back keep
// working. An address may be the time Run now was pressed: `resolveRun` opens the run that press became.

import { useAppWords } from "@/hooks/useAppWords";
import { useEffect, useMemo, useRef, useState } from "react";
import ClaudeCodeButton from "@/components/claude-code/ClaudeCodeButton";
import { refForRun } from "@/lib/claude-code";
import { AlertTriangle, Check, ChevronRight, Loader2, MessagesSquare, Play, XCircle } from "lucide-react";
import { toast } from "sonner";
import { me, type MeCycleDetail } from "@/api/me";
import { fleet } from "@/api/fleet";
import { PanelShell, useCycles } from "@/components/research/WorkflowPanel";
import { RunSteps, StepProgress } from "@/components/research/ProgressDots";
import RunAnswerCard from "@/components/workflow/RunAnswerCard";
import RunOutputs from "@/components/workflow/RunOutputs";
import { RunDetails } from "@/components/workflow/RunDetails";
import { RunSaid, RunStatusChip } from "@/components/workflow/RunsMasterDetail";
import { useCollapse } from "@/hooks/useCollapse";
import { useRunContext, versionWords } from "@/hooks/useRunContext";
import { fmtAgo, fmtDuration, dirIdToSec } from "@/lib/activity";
import { stepsFromCycle } from "@/lib/progress-dots";
import { stageOfStepId, stageOutput } from "@/lib/run-stage";
import { StageOutputCard } from "@/components/research/StageOutputCard";
import { guideSignal } from "@/components/guide/useGuide";
import { asLiveSteps, cycleSeconds, liveGpuOf, liveStepsLine, resolveRun, runIdTs, type LiveStep } from "@/lib/run-details";
import { liveRunLine, siteWords, type LiveJob } from "@/lib/run-live";
import { runAnswer, runFiles, runFitWarning, runMark, runOutputs, runSaid } from "@/lib/run-answer";
import { cycleStatus, runStatus } from "@/lib/runStatus";
import { inputsWords } from "@/lib/workflow-inputs";
import { discardHint, keepHint, runningOnWords } from "@/lib/run-words";
import { cn } from "@/lib/utils";

const ask = (prompt: string, context: Record<string, unknown>) =>
	window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt, context } }));

export default function RunPanel({ app, loop, runId, version, intent, title, onClose, onBack, backLabel, onResolved, style }: {
	app: string; loop: string; runId: string;
	/** The version a press was for (?version=): runs pressed in one second share a time. */
	version?: string | null;
	/** The press's own run request id (?intent=, what Run answered): followed before any guess by time. */
	intent?: string | null;
	/** The workflow's name. */
	title: string;
	onClose: () => void;
	/** Back to the workflow's panel (when the map draws it). */
	onBack?: () => void; backLabel?: string;
	/** The address named a press; this is the run it is now (replace the address). */
	onResolved: (ts: string, live: boolean) => void;
	style?: React.CSSProperties;
}) {
	const L = useAppWords(app);
	const { cycles: current, earlier, reload, watch } = useCycles(app, loop);
	// A run of an earlier install still opens (from the runs list's fold); RunAnswerCard compares like with like.
	const cycles = useMemo(() => (current ? [...current, ...earlier] : null), [current, earlier]);
	const [now, setNow] = useState(() => Date.now() / 1000);
	// The run's own id once the runner has named it (/me/runs/measurements `run_id`, read while it is live).
	const [runTs, setRunTs] = useState<string | null>(null);
	useEffect(() => { setRunTs(null); }, [runId, intent]);
	const res = resolveRun(runId, cycles, now, version, { intent, runTs });
	const ts = res.kind === "run" || res.kind === "live" || res.kind === "lookup" ? res.ts : null;
	const row = ts ? cycles?.find((c) => c.ts === ts) ?? null : null;

	// The address follows the run: a press opens the run it became.
	useEffect(() => {
		if (ts && ts !== runId) onResolved(ts, res.kind === "live");
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ts, runId, res.kind]);
	// Just pressed and not listed yet: keep reading the list (and the clock that says how long ago).
	useEffect(() => {
		if (res.kind !== "starting" && res.kind !== "live") return;
		watch();
		const t = window.setInterval(() => setNow(Date.now() / 1000), 5000);
		return () => window.clearInterval(t);
	}, [res.kind, watch]);

	// The run's record — only once it has one (a run in flight has none, and must never show another's).
	const live = res.kind === "live" || res.kind === "starting" || !!row?.running;
	// A live run that ends: everything built from runs (the map's numbers, the workflow's score) reads again.
	const wasLive = useRef(live);
	useEffect(() => {
		if (wasLive.current && !live) window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["experiments", "runs", "cycles", "workflows"] } }));
		wasLive.current = live;
	}, [live]);
	const [detail, setDetail] = useState<MeCycleDetail | null | false>(null);
	const readFor = res.kind === "run" || res.kind === "lookup" ? ts : null;
	useEffect(() => {
		setDetail(null);
		if (!readFor) return;
		let on = true;
		me.cycleDetail(app, loop, readFor).then((d) => { if (on) setDetail(d); }).catch(() => { if (on) setDetail(false); });
		return () => { on = false; };
	// A running run is read again when it ends.
	}, [app, loop, readFor, row?.running]);

	const shownTs = ts ?? runId;
	const sec = dirIdToSec(shownTs);
	const d = detail || null;
	const answer = runAnswer(d, { ok: row?.ok, running: row?.running });
	const info = live ? runStatus("running")
		: cycleStatus({ ok: d?.ok ?? row?.ok, running: false, raw: answer.skip ? answer.headline : undefined,
			outcome: answer.skip ? "skipped" : answer.tone === "not_run" || answer.tone === "stopped" || answer.tone === "cancelled" ? answer.tone : null });
	const runCtx = useRunContext(app);
	const duration = row?.duration_s ?? (typeof d?.summary?.duration_s === "number" ? d.summary.duration_s as number : undefined);
	const what = row?.branch_label ? versionWords(runCtx, row.branch_label) : row?.args ? inputsWords(row.args, 4) : "";
	const missing = res.kind === "lookup" && detail === false;

	const sub = (
		<div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-micro text-ink-600" data-run-head>
			{res.kind === "starting" ? <span className="font-medium text-lagoon-700">{sec != null && now - sec >= 30 ? "Running" : "Starting"}</span>
				: res.kind === "reading" ? <span>Reading…</span>
				: missing ? <span className="text-ink-700">No such {L.one("run")}</span>
				: <RunStatusChip info={res.kind === "live" && row?.queued ? { status: "queued", raw: "" } : info} />}
			{sec != null && <span>{live ? "pressed " : ""}{fmtAgo(sec)}</span>}
			{!live && duration ? <span>· took {fmtDuration(duration)}</span> : null}
			{runMark(d) === "kept" && <span className="text-gold-700">· kept</span>}
			{runMark(d) === "discarded" && <span>· discarded</span>}
			{what && <span className="basis-full truncate text-ink-700" title={row?.args ? inputsWords(row.args, 12) : what} data-run-what>{what}</span>}
		</div>
	);
	const actions = (<>
		<button type="button" title={`Ask the chat why this ${L.one("run")} went the way it did (it pre-fills the chat; you press send)`} data-guide="run.why" data-guide-workflow={loop}
			onClick={() => ask(info.status === "failed"
				? `Why did the ${title} run of ${fmtWhen(shownTs)} fail, and how do I fix it?`
				: `Explain what the ${title} run of ${fmtWhen(shownTs)} did and what it found.`, { app, loop, cycle: { app, loop, ts: shownTs } })}
			className="inline-flex h-6 items-center gap-1 rounded-md border border-ink-200 px-1.5 text-micro font-medium text-ink-800 hover:bg-ink-100 hover:text-ink-900"><MessagesSquare className="h-3.5 w-3.5" aria-hidden />Ask why</button>
		<ClaudeCodeButton claudeRef={refForRun(app, loop, shownTs)} label={`Open this ${L.one("run")} in Claude Code`} className="h-6 w-6" />
	</>);

	return (
		<PanelShell kicker={L.One("run")} title={title} sub={sub} label={`${L.One("run")} of ${title}`} onClose={onClose} onBack={onBack} backLabel={backLabel} actions={actions} style={style}>
			<div className="scrollbar-hide min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3" data-run-panel={shownTs}>
				{res.kind === "reading" ? <div className="h-24 lumen-skeleton rounded-lg" role="status" aria-label={`Reading the ${L.one("run")}`} />
					: missing ? <MissingRun app={app} loop={title} runId={runId} />
					: live ? <LiveRun app={app} loop={loop} ts={ts ?? runId} row={row} starting={res.kind === "starting"} elapsed={sec != null ? now - sec : null} onRunTs={setRunTs} onChanged={() => { void reload(); }} />
					: <DoneRun app={app} loop={loop} ts={shownTs} detail={detail} row={row} cycles={cycles ?? []} answerFailed={info.status === "failed"} onChanged={() => { void reload(); }} />}
				{/* Everything else, one fold: what it used, its logs, every number, what it produced. Open while it runs. */}
				{res.kind !== "reading" && !missing && (
					<RunMore live={live} produced={!live && d ? <Produced detail={d} app={app} loop={loop} ts={shownTs} /> : null}>
						<RunDetails app={app} loop={loop} runId={ts ?? runId} detail={d} cycles={cycles ?? []} live={live} job={row?.job ?? null} />
					</RunMore>
				)}
			</div>
		</PanelShell>
	);
}

function fmtWhen(ts: string): string {
	const s = cycleSeconds(ts);
	return s ? new Date(s * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ts;
}

function MissingRun({ app, loop, runId }: { app: string; loop: string; runId: string }) {
	const L = useAppWords(app);
	return (
		<div role="status" className="space-y-1 rounded-lg border border-ink-200 px-3 py-3 text-caption" data-run-missing>
			<p className="font-medium text-ink-900">There&apos;s no {L.one("run")} <code className="font-mono text-micro">{runId}</code> in {loop}.</p>
			<p className="text-ink-600">It may have been mistyped, or removed. Its {L.one("workflow")} lists the {L.many("run")} it has.</p>
		</div>
	);
}

/** Pressed and not finished: where it is now, and Cancel. Its steps as they go are in Details, open.
 *  `ts` may be the press time (an in-flight row), which is NOT the run's folder: the runner names the run seconds
 *  later. The run's own id comes from /me/runs/measurements (`run_id`), and only that is ever read as a run. */
function LiveRun({ app, loop, ts, row, starting, elapsed, onRunTs, onChanged }: {
	app: string; loop: string; ts: string | null;
	row: { queued?: boolean; in_flight?: boolean; job?: { id?: string; site?: string; status?: string } | null; running?: boolean } | null;
	starting: boolean; elapsed?: number | null; onRunTs?: (ts: string) => void; onChanged: () => void;
}) {
	const L = useAppWords(app);
	const [job, setJob] = useState<LiveJob | null>(null);
	const [steps, setSteps] = useState<{ list: LiveStep[]; gpu?: string } | null>(null);
	const [ownTs, setOwnTs] = useState<string | null>(null);
	const [clock, setClock] = useState(() => Date.now() / 1000);
	const [busy, setBusy] = useState(false);
	const jobId = row?.job?.id;
	useEffect(() => {
		if (!jobId) { setJob(null); return; }
		let on = true;
		const read = () => fleet.status(jobId).then((j) => { if (on) setJob({ status: j.status, site: j.site, progress: j.progress }); }).catch(() => {});
		void read();
		const t = window.setInterval(read, 5000);
		return () => { on = false; window.clearInterval(t); };
	}, [jobId]);
	useEffect(() => { setOwnTs(null); setSteps(null); }, [ts]);
	useEffect(() => {
		if (!ts || row?.queued) { setSteps(null); return; }
		let on = true;
		const read = () => {
			if (document.visibilityState !== "visible") return;
			me.runMeasurements({ app, workflow: loop, ts }).then((r) => {
				if (!on) return;
				setSteps({ list: asLiveSteps(r.steps), gpu: liveGpuOf(r.items) });
				const own = runIdTs(r.run_id);
				if (own) { setOwnTs(own); onRunTs?.(own); }
			}).catch(() => {});
		};
		read();
		const t = window.setInterval(read, 10_000);
		return () => { on = false; window.clearInterval(t); };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, loop, ts, row?.queued]);
	// The running step's time counts up between reads.
	useEffect(() => {
		const t = window.setInterval(() => setClock(Date.now() / 1000), 1000);
		return () => window.clearInterval(t);
	}, []);
	const stepLine = steps ? liveStepsLine(steps.list, { gpu: steps.gpu, now: clock }) : "";
	const cancel = async () => {
		setBusy(true);
		try { await me.stopLoop(app, loop); toast.success(`Cancelling the ${L.one("run")}`, { description: "It stops at its next step." }); onChanged(); }
		catch (e) { toast.error("Couldn't cancel it", { description: String((e as Error).message || e) }); }
		finally { setBusy(false); }
	};
	const words = starting ? (elapsed != null && elapsed >= 30 ? runningOnWords(siteWords(row?.job?.site), elapsed) : "Starting…") : row ? liveRunLine(row, job) : "";
	// The run's folder, read for its step dots only when the list has it as a run (a running row, not a press): a run
	// still going may have no record yet, and the press time never is one.
	const folder = row?.running && !row.in_flight ? (ownTs ?? ts) : null;
	return (
		<div className="space-y-2" data-run-live data-run-own={ownTs ?? ""}>
			<div className="flex items-start gap-2 rounded-lg border border-lagoon-200 bg-lagoon-50/40 px-2.5 py-2 text-caption">
				<span className="mt-1 h-2 w-2 flex-shrink-0 rounded-[2px] bg-lagoon-500 animate-lumen-breathe" aria-hidden />
				{/* Where the run is now. Its steps' own line wins over the generic "Starting…" once the runner reports. */}
				<p className="min-w-0 flex-1 text-ink-800" role="status">{stepLine ? <span className="font-medium text-lagoon-700" data-run-step-line>{stepLine}</span> : words}</p>
				{!starting && (
					<button type="button" onClick={cancel} disabled={busy}
						className="flex-shrink-0 rounded-md border border-ink-200 bg-card px-1.5 py-0.5 text-micro text-ink-800 hover:border-brick-300 hover:text-brick-700 disabled:opacity-50">Cancel</button>
				)}
			</div>
			{folder && !stepLine && <RunSteps app={app} loop={loop} ts={folder} running />}
		</div>
	);
}

/** Finished: its steps, the answer, what it said, and what to do with it. */
function DoneRun({ app, loop, ts, detail, row, cycles, answerFailed, onChanged }: {
	app: string; loop: string; ts: string;
	detail: MeCycleDetail | null | false;
	row: (import("@/api/me").MeCycleListItem) | null;
	cycles: import("@/api/me").MeCycleListItem[];
	answerFailed: boolean;
	onChanged: () => void;
}) {
	const L = useAppWords(app);
	const [acting, setActing] = useState<null | "again" | "keep" | "discard">(null);
	const [marked, setMarked] = useState<"kept" | "discarded" | null>(null);
	const [confirmDiscard, setConfirmDiscard] = useState(false);
	const [pickedStep, setPickedStep] = useState<string | null>(null);
	useEffect(() => { setMarked(null); setConfirmDiscard(false); setPickedStep(null); }, [ts]);
	const d = detail || null;
	const steps = useMemo(() => (d ? stepsFromCycle(d, { app }) : []), [d, app]);
	const picked = pickedStep ? steps.find((s) => s.id === pickedStep) ?? null : null;
	const pickStep = (id: string) => {
		setPickedStep((cur) => (cur === id ? null : id));
		guideSignal({ kind: "stage_seen", app, workflow: loop });
	};
	const said = runSaid(d);
	const fit = useMemo(() => runFitWarning(d), [d]);
	// The step estimates; a run that then finished on a real card is not a contradiction, so say which is which.
	const ranAnyway = !!d && runAnswer(d).tone === "ok";
	const mark = marked ?? runMark(d);
	const act = async (what: "again" | "keep" | "discard") => {
		setActing(what);
		try {
			if (what === "again") {
				// "Run again" means this run, again: the same inputs (2026-12-01).
				await me.launchRun(app, loop, row?.args ? { args: row.args } : {});
				toast.success("Started — it shows in Running as it goes.");
			} else if (what === "keep") {
				await me.promoteRun(app, ts, undefined, loop); setMarked("kept");
				toast.success(`Kept — marked as the ${L.one("run")} you chose.`);
			} else {
				await me.discardRun(app, ts, undefined, loop); setMarked("discarded");
				toast.success(`Discarded — what this ${L.one("run")} learned won't carry forward.`);
			}
			onChanged();
		} catch (e) {
			toast.error(what === "again" ? "Couldn't start it" : what === "keep" ? "Couldn't keep it" : "Couldn't discard it", { description: String((e as Error)?.message ?? e).slice(0, 200) });
		} finally { setActing(null); setConfirmDiscard(false); }
	};
	// The runs list already says how it went; the run's record (its steps, numbers, what it said) fills in when it
	// comes — it can take a while, so the answer never waits on it.
	return (
		<div className="space-y-3" data-run-done data-run-record={detail === null ? "reading" : detail === false ? "none" : "read"}>
			{steps.length > 1 && <StepProgress steps={steps} onPick={pickStep} pickedId={pickedStep} />}
			{picked && (
				<StageOutputCard title={picked.label} out={stageOutput(d, stageOfStepId(picked.id))} onClose={() => setPickedStep(null)} />
			)}
			{fit && (
				<p className="flex items-start gap-1.5 rounded-lg border border-ember-300 bg-ember-50 px-2 py-1.5 text-caption text-ember-700" role="alert" data-fit-warning>
					<AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
					<span><span className="font-medium">{fit.stage}{ranAnyway ? "'s estimate" : ""}:</span> {ranAnyway ? `${fit.words.charAt(0).toLowerCase()}${fit.words.slice(1).replace(/\.$/, "")}. The ${L.one("run")} finished anyway.` : fit.words}</span>
				</p>
			)}
			{detail === false
				? <p className="text-caption text-ink-600">This {L.one("run")}&apos;s details aren&apos;t kept here — only its outcome{row?.duration_s ? ` and time (${fmtDuration(row.duration_s)})` : ""}.</p>
				: <div data-guide="run.result" data-guide-workflow={loop}><RunAnswerCard app={app} loop={loop} runId={ts} detail={d} listRow={row} cycles={cycles} durationS={row?.duration_s} /></div>}
			{detail === null && <p className="text-micro text-ink-600" role="status">Reading its steps and numbers…</p>}
			{said.length > 0 && <RunSaid parts={said} />}
			<div className="flex flex-wrap items-center gap-1.5" data-run-actions>
				<button type="button" onClick={() => void act("again")} disabled={acting !== null} title={`Run this ${L.one("workflow")} again with the same inputs`}
					className="inline-flex items-center gap-1 rounded-lg bg-gold-700 px-2 py-1 text-micro font-medium text-white hover:bg-gold-800 disabled:opacity-50">
					{acting === "again" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} Run again
				</button>
				{!answerFailed && (mark === "kept" ? (
					<span className="inline-flex items-center gap-1 rounded-lg border border-gold-300 bg-gold-50 px-2 py-1 text-micro text-gold-800" data-kept><Check className="h-3 w-3" /> Kept</span>
				) : (
					<button type="button" onClick={() => void act("keep")} disabled={acting !== null} data-keep title={keepHint(L)}
						className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-card px-2 py-1 text-micro text-ink-800 hover:bg-ink-50 disabled:opacity-50">
						{acting === "keep" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />} Keep
					</button>
				))}
				{mark !== "discarded" && (confirmDiscard ? (
					<span className="ml-auto inline-flex items-center gap-1" data-discard-confirm>
						<span className="text-micro text-ink-700">Its learning won&apos;t carry forward.</span>
						<button type="button" onClick={() => void act("discard")} disabled={acting !== null}
							className="inline-flex items-center gap-1 rounded-lg bg-brick-700 px-2 py-1 text-micro text-white hover:bg-brick-800 disabled:opacity-50">
							{acting === "discard" ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />} Discard
						</button>
						<button type="button" onClick={() => setConfirmDiscard(false)} className="px-1 py-1 text-micro text-ink-600 hover:text-ink-900">Cancel</button>
					</span>
				) : (
					<button type="button" onClick={() => setConfirmDiscard(true)} data-discard title={discardHint(L)}
						className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-micro text-brick-700 hover:bg-brick-50">
						<XCircle className="h-3 w-3" /> Discard
					</button>
				))}
			</div>
		</div>
	);
}

/** What it produced — only when it produced something beyond the answer. */
function Produced({ detail, app, loop, ts }: { detail: MeCycleDetail; app: string; loop: string; ts: string }) {
	const o = runOutputs(detail);
	const has = runFiles(detail).length > 0 || !!o.text || o.fields.length > 0 || o.memories.length > 0 || (detail.compute_jobs ?? []).length > 0;
	return has ? <RunOutputs detail={detail} runRef={{ app, loop, ts }} /> : null;
}

/** The one fold. Open by default while the run is going (its steps and logs are the news), shut once it's done
 *  (remembered per browser). */
function RunMore({ live, produced, children }: { live: boolean; produced: React.ReactNode; children: React.ReactNode }) {
	const [shut, toggle] = useCollapse("run-panel:details", true);
	const open = live || !shut;
	return (
		<section className="border-t border-ink-100" data-fold="run-details">
			{!live && (
				<button type="button" onClick={toggle} aria-expanded={open}
					className="flex w-full items-center gap-1.5 py-2 text-left text-caption font-medium text-ink-800 hover:text-ink-900">
					<ChevronRight className={cn("h-3.5 w-3.5 flex-shrink-0 text-ink-600 transition-transform", open && "rotate-90")} aria-hidden />
					<span>Details</span>
					<span className="ml-auto truncate text-micro font-normal text-ink-600">what it used · logs · every number</span>
				</button>
			)}
			{open && <div className={cn("space-y-3", live ? "pt-3" : "pb-1")}>{produced}{children}</div>}
		</section>
	);
}
