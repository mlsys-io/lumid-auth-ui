// RunsMasterDetail — the Runs tab of the workflow page.
//
//   [ runs table (left) ] [ the selected run (right) ]
//
// Built because a reader could not get from an app to a run's steps (measured
// 2026-09-28 as a role=user reader): the run tree was a vertical v1…v22 chain in
// a narrow column, clicking a node showed nothing visible, the stage detail sat
// below the fold, and nothing below the workflow was in the URL. Here every row
// is a link to the run's own address, the run's steps are listed top-down on
// the right without scrolling, and the expanded step + its pane are in the URL
// (?step=<id>&pane=output|log) — see lib/run-routes.ts.
//
// Pure presentation: the host (WorkflowObservabilityPanel) owns the data calls
// (cycle list, cycle detail, trajectory) and the URL.

import { useRunContext, versionWords } from "@/hooks/useRunContext";
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AuthContext } from "@/hooks/useAuth";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, AlertTriangle, GitCompare, Loader2, Play, RefreshCw, ScrollText, FileJson, Layers, XCircle } from "lucide-react";
import { toast } from "sonner";
import { me, type MeCycleDetail, type MeCycleListItem, type MeCycleStep } from "@/api/me";
import AskAbout from "@/components/AskAbout";
import ClaudeCodeButton from "@/components/claude-code/ClaudeCodeButton";
import { refForRun } from "@/lib/claude-code";
import RunAnswerCard from "@/components/workflow/RunAnswerCard";
import RunTimeline from "@/components/workflow/RunTimeline";
import { timelineWorthShowing } from "@/lib/run-timeline";
import { runStepGraph } from "@/lib/run-graph";
import { dagRanks, dagServiceId, workflowDag } from "@/lib/workflow-dag";
import { stageNote, stepFailed, stepHeld, stepFiltered, stepLabel, stepLine, humanMetric, runAnswer, runSaid, runMark, runStepsShown, type RunSaidPart } from "@/lib/run-answer";
import { triageFailure } from "@/lib/failure-triage";
import StepInspectorPanel from "@/components/workflow/StepInspectorPanel";
import TrajectoryLogView from "@/components/workflow/TrajectoryLogView";
import RunOutputs from "@/components/workflow/RunOutputs";
import { cycleStatus, runStatus, runStatusTitle, RUN_STATUS_LABEL, RUN_STATUS_TONE, RUN_STATUSES, type RunStatus, type RunStatusInfo } from "@/lib/runStatus";
import { runPath, compareHref, type RunPane } from "@/lib/run-routes";
import { TONES } from "@/lib/tones";
import { inputsWords } from "@/lib/workflow-inputs";
import { DISCARD_HINT, KEEP_HINT } from "@/lib/run-words";
import { cn } from "@/lib/utils";
import { RunDetails } from "./RunDetails";
import { cycleSeconds } from "@/lib/run-details";

// xyflow lives in the canvas chunk: only a run that branched pays for it.
const WorkflowDagCanvas = lazy(() => import("@/components/research/WorkflowDagCanvas"));

// ── time ──────────────────────────────────────────────────────────────────
/** Cycle-dir id "20260928T075005Z" → Date (null when it is not one). */
export function runDate(ts?: string | null): Date | null {
	const m = String(ts || "").match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/);
	if (!m) return null;
	return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}
export function runLocalTime(ts?: string | null): string {
	const d = runDate(ts);
	return d ? d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : String(ts || "");
}
export function runAgo(ts?: string | null): string {
	const d = runDate(ts);
	if (!d) return "";
	const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
	if (s < 90) return "just now";
	const m = Math.round(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.round(m / 60);
	if (h < 48) return `${h}h ago`;
	return `${Math.round(h / 24)}d ago`;
}
export function fmtDur(s?: number | null): string {
	if (s == null || !Number.isFinite(s)) return "—";
	if (s < 1) return `${Math.round(s * 1000)}ms`;
	if (s < 90) return `${s < 10 ? s.toFixed(1) : Math.round(s)}s`;
	const m = Math.floor(s / 60), r = Math.round(s % 60);
	if (m < 60) return `${m}m ${r}s`;
	return `${Math.floor(m / 60)}h ${m % 60}m`;
}
function fmtNum(v: number): string {
	return Number.isInteger(v) ? String(v) : String(+v.toFixed(4));
}

// ── status chip ───────────────────────────────────────────────────────────
export function RunStatusChip({ info, className, compact }: { info: RunStatusInfo; className?: string; compact?: boolean }) {
	const t = TONES[RUN_STATUS_TONE[info.status]];
	if (compact) {
		return (
			<span title={runStatusTitle(info)} className={cn("inline-flex items-center gap-1 text-micro font-medium whitespace-nowrap", t.text, className)}>
				<span className={cn("w-1.5 h-1.5 rounded-full", t.dot, info.status === "running" && "running-pulse")} />
				{RUN_STATUS_LABEL[info.status]}
			</span>
		);
	}
	return (
		<span title={runStatusTitle(info)}
			className={cn("inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-micro font-medium whitespace-nowrap", t.bg, t.text, t.border, className)}>
			<span className={cn("w-1.5 h-1.5 rounded-full", t.dot, info.status === "running" && "running-pulse")} />
			{RUN_STATUS_LABEL[info.status]}{info.recovered ? " · recovered" : ""}
		</span>
	);
}

// ── runs table ────────────────────────────────────────────────────────────
export type RunRow = MeCycleListItem & { trigger?: string };

export function RunsTable({
	app, loop, cycles, scores, metricName, scoresError, scoresLoading, selectedId, outcome, arm, sortAsc,
	onFilter, carryQuery,
}: {
	app: string; loop: string;
	cycles: RunRow[] | null;
	/** cycle-dir id → the run's metric value (trajectory score / key_metric). */
	scores: Record<string, number>;
	metricName?: string;
	/** Why the score map is unavailable — set when the trajectory fetch FAILED. */
	scoresError?: string | null;
	/** The score map is still in flight (trajectory not back yet). */
	scoresLoading?: boolean;
	selectedId: string | null;
	outcome: RunStatus | "";
	arm: string;
	sortAsc: boolean;
	onFilter: (patch: { outcome?: string | null; arm?: string | null; sort?: string | null }) => void;
	/** Query params every row link carries so the table keeps its filters. */
	carryQuery: Record<string, string | undefined>;
}) {
	const navigate = useNavigate();
	const arms = useMemo(() => [...new Set((cycles || []).map((c) => c.branch_label).filter(Boolean) as string[])].sort(), [cycles]);
	const hasTrigger = (cycles || []).some((c) => c.trigger);
	const rows = useMemo(() => {
		const list = (cycles || []).filter((c) =>
			(!outcome || cycleStatus(c).status === outcome) && (!arm || c.branch_label === arm));
		list.sort((a, b) => (sortAsc ? 1 : -1) * (a.ts || "").localeCompare(b.ts || ""));
		return list;
	}, [cycles, outcome, arm, sortAsc]);

	const metricOf = (c: RunRow): number | undefined => {
		if (scores[c.ts] != null) return scores[c.ts];
		const km = c.key_metric;
		if (typeof km === "number") return km;
		if (km && typeof km === "object" && typeof km.value === "number") return km.value;
		return undefined;
	};

	// The Metric cell used one label — `no metric` — for three different
	// situations, and only one of them means the run was not measured:
	//
	//   · the score map did not load  → the platform may well have a value
	//   · the score map has no entry  → the run genuinely was not scored
	//   · it loaded and has the value → render it
	//
	// Reporting the first as the second is what made a working core test read
	// as unmeasured. Each state now names itself, and every one carries the
	// declared metric name in its tooltip.
	const metricCell = (c: RunRow, mv: number | undefined) => {
		// The row's own record outranks the loop-level name: when the run
		// stored `primary_metric`, that name is the one it was measured on.
		const km = c.key_metric;
		const rowName = km && typeof km === "object" && typeof km.name === "string" ? km.name : undefined;
		const named = rowName || metricName;
		const namedHint = named ? ` (${named})` : "";
		if (mv != null) {
			return (
				<span className="text-ink-800 font-medium" title={named ? `${named}: ${fmtNum(mv)}` : undefined}>
					{fmtNum(mv)}
				</span>
			);
		}
		// A failed run has no score because it failed — "not scored" beside
		// "Failed" read as a second, unexplained problem. A dash, and the why
		// is on the run's own page.
		if (c.ok === false) return <span className="text-nano text-ink-600" title="Failed runs aren't scored — open the run for the reason">—</span>;
		if (scoresLoading) {
			return <span className="text-nano text-ink-600" title={`Reading the run tree for the declared metric${namedHint}…`}>…</span>;
		}
		if (scoresError) {
			return (
				<span className="text-nano text-ember-600" title={`Couldn't load the run tree — ${scoresError}. This does not mean the run went unmeasured; reload to retry.`}>
					unavailable
				</span>
			);
		}
		return (
			<span className="text-nano text-ink-600" title={named ? `This run recorded no ${named} value.` : "This run recorded no metric value."}>
				not scored
			</span>
		);
	};
	// The column says WHAT it measures: "Goodput (tok/s)", not "Metric".
	const metricHead = (() => {
		if (!metricName) return "Metric";
		const { label, unit } = humanMetric(metricName);
		return unit ? `${label} (${unit})` : label;
	})();

	return (
		<div className="flex flex-col min-h-0 h-full rounded-xl border border-ink-200 bg-card overflow-hidden">
			<div className="flex items-center gap-2 px-3 py-2 border-b border-ink-100 flex-wrap">
				<h3 className="text-caption font-semibold text-ink-800">Runs</h3>
				<span className="text-micro text-ink-600 tabular-nums">{cycles ? `${rows.length}${rows.length !== cycles.length ? ` of ${cycles.length}` : ""}` : ""}</span>
				<label className="ml-auto inline-flex items-center gap-1 text-micro text-ink-600">
					<span className="sr-only">Filter by outcome</span>
					<select value={outcome} onChange={(e) => onFilter({ outcome: e.target.value || null })}
						className="text-micro bg-card border border-ink-200 rounded-md px-1 py-0.5 text-ink-700">
						<option value="">All outcomes</option>
						{RUN_STATUSES.map((s) => <option key={s} value={s}>{RUN_STATUS_LABEL[s]}</option>)}
					</select>
				</label>
				{arms.length > 0 && (
					<label className="inline-flex items-center gap-1 text-micro text-ink-600">
						<span className="sr-only">Filter by experiment</span>
						<select value={arm} onChange={(e) => onFilter({ arm: e.target.value || null })}
							className="text-micro bg-card border border-ink-200 rounded-md px-1 py-0.5 text-ink-700 max-w-[120px]">
							<option value="">All experiments</option>
							{arms.map((a) => <option key={a} value={a}>{a}</option>)}
							{arm && !arms.includes(arm) && <option value={arm}>{arm}</option>}
						</select>
					</label>
				)}
			</div>
			<div className="flex-1 min-h-0 overflow-auto">
				{cycles === null ? (
					<div className="flex items-center gap-2 text-micro text-ink-600 p-3"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading runs…</div>
				) : rows.length === 0 ? (
					<div className="text-micro text-ink-600 p-3">
						{cycles.length === 0 ? "No runs yet — run the workflow and its runs appear here." : "No runs match these filters."}
					</div>
				) : (
					<table className="w-full text-micro">
						<thead className="sticky top-0 bg-ink-50 z-10">
							<tr className="text-left text-ink-600 border-b border-ink-100">
								<th className="px-2 py-1.5 font-medium">
									<button type="button" onClick={() => onFilter({ sort: sortAsc ? null : "asc" })}
										className="inline-flex items-center gap-0.5 hover:text-ink-800" title="Sort by time">
										When {sortAsc ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
									</button>
								</th>
								<th className="px-1 py-1.5 font-medium">Outcome</th>
								<th className="px-1 py-1.5 font-medium text-right" title="Duration">Dur.</th>
								<th className="px-1 py-1.5 font-medium text-right max-w-[7rem] truncate" title={metricName ? `metric: ${metricName}` : undefined}>{metricHead}</th>
								<th className="px-1 py-1.5 font-medium">Experiment</th>
								{hasTrigger && <th className="px-1 py-1.5 font-medium">Trigger</th>}
							</tr>
						</thead>
						<tbody>
							{rows.map((c) => {
								const href = runPath(app, loop, c.ts, carryQuery);
								const sel = c.ts === selectedId;
								const mv = metricOf(c);
								return (
									<tr key={c.ts}
										onClick={(e) => { if ((e.target as HTMLElement).closest("a")) return; navigate(href); }}
										aria-selected={sel}
										className={cn("border-b border-ink-50 cursor-pointer transition-colors", sel ? "bg-gold-50/70" : "hover:bg-ink-50")}>
										<td className="px-2 py-1.5 whitespace-nowrap">
											<Link to={href} className={cn("block hover:underline", sel ? "text-ink-900 font-medium" : "text-ink-700")}
												aria-current={sel ? "page" : undefined}>
												{runLocalTime(c.ts)}
											</Link>
											<span className="block text-nano text-ink-600">{runAgo(c.ts)}</span>
										</td>
										<td className="px-1 py-1.5"><RunStatusChip info={cycleStatus(c)} compact /></td>
										<td className="px-1 py-1.5 text-right tabular-nums text-ink-600 whitespace-nowrap">{fmtDur(c.duration_s)}</td>
										<td className="px-1 py-1.5 text-right tabular-nums whitespace-nowrap">
											{metricCell(c, mv)}
										</td>
										<td className="px-1 py-1.5 text-ink-600 font-mono" title={[c.branch_label, inputsWords(c.args, 12)].filter(Boolean).join(" · ") || undefined}>
											<span className="block truncate max-w-[64px]">{c.branch_label || ""}</span>
											{c.args && <span className="block truncate max-w-[120px] text-nano text-ink-700" data-run-inputs-line>{inputsWords(c.args, 2)}</span>}
										</td>
										{hasTrigger && <td className="px-1 py-1.5 text-ink-600">{c.trigger || ""}</td>}
									</tr>
								);
							})}
						</tbody>
					</table>
				)}
			</div>
		</div>
	);
}

const StepMarkdown = lazy(() => import("@/components/app-surface/LumidMarkdown").then((m) => ({ default: m.LumidMarkdown })));

// ── the selected run ──────────────────────────────────────────────────────
/** One line that says what a step did, from whatever the step recorded. */
export function stepSummary(st: MeCycleStep): string {
	if (st.error) return String(st.error).split("\n")[0].slice(0, 160);
	if (st.output_summary) return st.output_summary.slice(0, 160);
	const out = st.output;
	if (out && typeof out === "object") {
		const keys = Object.keys(out);
		if (keys.length) return `output: ${keys.slice(0, 5).join(" · ")}${keys.length > 5 ? ` +${keys.length - 5}` : ""}`;
	}
	return st.ok === false ? "failed — no error recorded" : "no output recorded";
}


export function RunDetail({
	app, loop, runId, detail, loading, listRow, cycles, step, pane, compare,
	onQuery, onRerun, renderStages, liveHint,
}: {
	app: string; loop: string;
	runId: string | null;
	detail: MeCycleDetail | null;
	loading: boolean;
	listRow?: RunRow | null;
	cycles: RunRow[];
	step: string | null;
	pane: RunPane;
	compare: string | null;
	/** Patch the URL query of the run page (null deletes a key). */
	onQuery: (patch: Record<string, string | null>) => void;
	onRerun: () => void;
	/** No longer used here: the run page's actions are all in plain view (2026-12-01). */
	menu?: (x: number, y: number) => void;
	/** The five-stage view of this run (StageDetail, owned by the host). */
	renderStages?: (runId: string) => React.ReactNode;
	/** Opened from a running tile (?live=1): the run is in flight even before the runs list says so. */
	liveHint?: boolean;
}) {
	const runCtx = useRunContext(app);
	const authRole = useContext(AuthContext)?.user?.role;
	const isAdminRole = authRole === 'admin' || authRole === 'super_admin';
	const [showStages, setShowStages] = useState(false);
	// Keep / Run again from the page itself (2026-11-30: "I hit 'keep it', and no change thereafter").
	const [keptNow, setKeptNow] = useState<"kept" | "discarded" | null>(null);
	const [acting, setActing] = useState<null | "again" | "keep" | "discard">(null);
	// Discard asks once, in place (no menu to hide it in, 2026-12-01).
	const [confirmDiscard, setConfirmDiscard] = useState(false);
	const [picking, setPicking] = useState(false);
	const navigate = useNavigate();
	useEffect(() => { setKeptNow(null); setConfirmDiscard(false); setPicking(false); }, [runId]);
	// Columns by the card's own width (the chat rail and sidebar decide that,
	// not the window): Novix's job page when there's room —
	//   ≥1100  the answer | how it ran (steps, timeline) | what it produced
	//   ≥760   the run (answer over steps)               | what it produced
	//   else   one column
	const rootRef = useRef<HTMLDivElement>(null);
	const [cols, setCols] = useState<1 | 2 | 3>(1);
	useEffect(() => {
		const el = rootRef.current;
		if (!el) return;
		const ro = new ResizeObserver(([e]) => { const w = e.contentRect.width; setCols(w >= 1100 ? 3 : w >= 760 ? 2 : 1); });
		ro.observe(el);
		return () => ro.disconnect();
	// The card (and its ref) only exists once a run is picked; re-attach then.
	}, [!!runId]);
	const wide = cols > 1;
	const three = cols === 3;
	if (!runId) {
		return (
			<div className="rounded-xl border border-ink-200 bg-card p-4 text-caption text-ink-600">
				{cycles.length === 0 ? "This workflow has no runs yet." : "Pick a run to see what it did."}
			</div>
		);
	}
	const answer = runAnswer(detail, { ok: listRow?.ok, running: listRow?.running });
	// One verdict: the chip says what the answer card says (a run that didn't
	// run, or that a gate stopped, is not "Succeeded").
	const info = detail?.running || listRow?.running
		? runStatus("running")
		: cycleStatus({ ok: detail?.ok ?? listRow?.ok, running: false, raw: answer.skip ? answer.headline : undefined,
			outcome: answer.skip ? "skipped" : answer.tone === "not_run" || answer.tone === "stopped" || answer.tone === "cancelled" ? answer.tone : null });
	const failed = info.status === "failed";
	const chatCtaInCard = answer.tone === "failed" && !!triageFailure(answer.raw || answer.sentence, app, loop).cta?.ask;
	// The keep/discard marks are said in the header, not listed as steps.
	const steps = runStepsShown(detail?.steps || []);
	const said = runSaid(detail);
	const mark = keptNow ?? runMark(detail);
	const runAgain = async () => {
		setActing("again");
		try {
			// The same inputs this run had (2026-12-01): "Run again" means this run, again.
			await me.launchRun(app, loop, listRow?.args ? { args: listRow.args } : {});
			toast.success("Started — it shows under Runs as it goes.");
		} catch (e) {
			toast.error("Couldn't start it", { description: String((e as Error)?.message ?? e).slice(0, 200) });
		} finally { setActing(null); }
	};
	const keep = async () => {
		setActing("keep");
		try {
			await me.promoteRun(app, runId, undefined, loop);
			setKeptNow("kept");
			toast.success("Kept — marked as the run you chose.");
		} catch (e) {
			toast.error("Couldn't keep it", { description: String((e as Error)?.message ?? e).slice(0, 200) });
		} finally { setActing(null); }
	};
	const discard = async () => {
		setActing("discard");
		try {
			await me.discardRun(app, runId, undefined, loop);
			setKeptNow("discarded");
			toast.success("Discarded — what this run learned won't carry forward.");
		} catch (e) {
			toast.error("Couldn't discard it", { description: String((e as Error)?.message ?? e).slice(0, 200) });
		} finally { setActing(null); setConfirmDiscard(false); }
	};
	// Runs this one can be compared with: finished runs of the same workflow.
	const comparable = cycles.filter((c) => c.ts !== runId && !c.in_flight && !c.queued && !c.running).slice(0, 12);
	const duration = listRow?.duration_s ?? (typeof detail?.summary?.duration_s === "number" ? detail.summary.duration_s as number : undefined);
	// Which step is open. The URL wins (?step=<id>, or ?step=none after a
	// collapse); otherwise see defaultStep below.
	const stepIdOf = (st: MeCycleStep, i: number) => st.step_id || st.skill || `step ${i + 1}`;
	// The answer card now says what the run did / why it failed, so a lone
	// step no longer auto-opens its raw JSON; a FAILED step among several
	// still opens, since which one broke is the next question.
	// At three columns the answer has its own column, so a lone step opens in
	// the middle one — otherwise "how it ran" would be a single collapsed row.
	const defaultStep = steps.length > 1
		? (() => { const i = steps.findIndex((x) => stepFailed(x)); return i >= 0 ? stepIdOf(steps[i], i) : null; })()
		: three && steps.length === 1 ? stepIdOf(steps[0], 0) : null;
	const openStep = step === "none" ? null : (step ?? defaultStep);
	// A run that branched (a step graph, LumidOS #217) draws its steps as they ran:
	// each node from its own row, links from its needs (2026-12-09).
	const runStages = (detail?.summary as Record<string, unknown> | undefined)?.stages;
	const graphSteps = runStepGraph(runStages);
	const runGraph = graphSteps ? workflowDag({ data: [], inputs: [], measures: [], bare: true, services: graphSteps }, "TB") : null;
	const stepIds = new Set(steps.map((st, i) => stepIdOf(st, i)));
	// A node opens its step below only when the run listed that step by the same id.
	const graphClicks = !!graphSteps?.some((g) => stepIds.has(g.use));

	return (
		<div className="space-y-3 min-w-0">
		<div ref={rootRef} data-cols={cols} className={cn("rounded-xl border border-ink-200 bg-card min-w-0",
			three ? "grid grid-cols-[minmax(0,24rem)_minmax(0,1fr)_17rem]" : wide ? "grid grid-cols-[minmax(0,1fr)_17rem]" : "flex flex-col")}>
		{/* At three columns this wrapper steps aside (display: contents) so the
		    answer and the process become columns of their own. */}
		<div className={three ? "contents" : "flex flex-col min-w-0"}>
			{/* HEADER — outcome · time · duration · arm. */}
			<div className={cn("px-3 pt-3 pb-2 space-y-2 min-w-0", three ? "border-r border-ink-100 pb-3" : "border-b border-ink-100")}>
				<div className="flex items-center gap-2 flex-wrap">
					<RunStatusChip info={info} />
					<h2 className="text-body font-semibold text-ink-900">Run · {runLocalTime(runId)}</h2>
					<span className="text-micro text-ink-600">{runAgo(runId)}</span>
					<span className="text-micro text-ink-600 tabular-nums" title="duration">· {fmtDur(duration)}</span>
					{mark === "discarded" && <span className="rounded-full border border-ink-200 bg-ink-50 px-1.5 text-micro text-ink-700" title="Discarded: its memories and settings are not carried into the next runs; its numbers stay">Discarded</span>}
					{listRow?.args && (
						<span className="text-micro text-ink-700 bg-ink-50 border border-ink-200 rounded px-1.5 font-mono" title="The inputs this run had" data-run-inputs-line>{inputsWords(listRow.args, 6)}</span>
					)}
					{listRow?.branch_label && (
						<span className="text-micro text-ink-700 bg-ink-50 border border-ink-200 rounded px-1.5" title={`the version this run tried (${listRow.branch_label})`}>Version: {versionWords(runCtx, listRow.branch_label)}</span>
					)}
					{/* The raw id is in UTC and read as a second, different time beside the
					    local one (first-glance test) — an operator detail. */}
					{isAdminRole && <span className="ml-auto text-nano font-mono text-ink-600" title="run id (UTC)">{runId}</span>}
				</div>
				{/* ACTIONS (redesigned 2026-11-30, operator: the run page "is obscure …
				    especially the '...' menu"): what people do with a run, in plain
				    view — run it again, run it with a change, keep it, ask about it.
				    Since 2026-12-01 there is no ⋯: everything is in this row. */}
				<div className="flex items-center gap-1.5 flex-wrap">
					<button type="button" onClick={() => void runAgain()} disabled={acting !== null}
						className="inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg bg-gold-700 text-white hover:bg-gold-800 disabled:opacity-50"
						title="Run this workflow again as it is now">
						{acting === "again" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />} Run again
					</button>
					<button type="button" onClick={onRerun}
						className="inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg border border-ink-200 bg-card text-ink-800 hover:bg-ink-50"
						title="Start from this run and change something (nothing starts until you confirm)">
						<RefreshCw className="w-3 h-3" /> Run with changes…
					</button>
					{!failed && (mark === "kept" ? (
						<span className="inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg border border-gold-300 bg-gold-50 text-gold-800" data-kept>
							<Check className="w-3 h-3" /> Kept
						</span>
					) : (
						<button type="button" onClick={() => void keep()} disabled={acting !== null} data-keep
							className="inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg border border-ink-200 bg-card text-ink-800 hover:bg-ink-50 disabled:opacity-50"
							title={KEEP_HINT}>
							{acting === "keep" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Keep
						</button>
					))}
					{/* A failed run's answer card already offers "Diagnose in chat"; two
					    chat buttons for one question read as two different actions. */}
					<ClaudeCodeButton claudeRef={refForRun(app, loop, runId)} label="Open this run in Claude Code" className="h-7 w-7" />
					{!chatCtaInCard && <AskAbout
						label="Ask about this run"
						prompt={failed
							? `Why did the ${loop} run of ${runLocalTime(runId)} fail, and how do I fix it?`
							: `Explain what the ${loop} run of ${runLocalTime(runId)} did and what it found.`}
						context={{ app, loop, cycle: { app, loop, ts: runId } }}
						className="py-1"
					/>}
					{/* The ⋯ is gone (2026-12-01, operator: "pull the options out"):
					    the run log, Compare with… and Discard sit in the row. */}
					<button type="button" aria-pressed={pane === "log"} data-run-log
						onClick={() => onQuery(pane === "log" ? { pane: null } : { pane: "log", step: "none" })}
						className={cn("inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg border", pane === "log" ? "border-ink-900 bg-ink-900 text-white" : "border-ink-200 bg-card text-ink-800 hover:bg-ink-50")}
						title={pane === "log" ? "Back to the steps" : "Everything it printed, step by step"}>
						<ScrollText className="w-3 h-3" /> Run log
					</button>
					<button type="button" aria-expanded={picking} data-compare-with
						onClick={() => setPicking((v) => !v)}
						className="inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg border border-ink-200 bg-card text-ink-800 hover:bg-ink-50"
						title="Put this run side by side with another run of this workflow">
						<GitCompare className="w-3 h-3" /> Compare with…
					</button>
					{mark !== "discarded" && (confirmDiscard ? (
						<span className="ml-auto inline-flex items-center gap-1" data-discard-confirm>
							<span className="text-micro text-ink-700">What it learned won't carry forward.</span>
							<button type="button" onClick={() => void discard()} disabled={acting !== null}
								className="inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg bg-brick-700 text-white hover:bg-brick-800 disabled:opacity-50">
								{acting === "discard" ? <Loader2 className="w-3 h-3 animate-spin" /> : <XCircle className="w-3 h-3" />} Discard
							</button>
							<button type="button" onClick={() => setConfirmDiscard(false)} className="px-1.5 py-1 text-micro text-ink-600 hover:text-ink-900">Cancel</button>
						</span>
					) : (
						<button type="button" onClick={() => setConfirmDiscard(true)} data-discard
							className="ml-auto inline-flex items-center gap-1 px-2 py-1 text-micro rounded-lg border border-ink-200 bg-card text-brick-700 hover:bg-brick-50"
							title={DISCARD_HINT}>
							<XCircle className="w-3 h-3" /> Discard
						</button>
					))}
				</div>
				{picking && (
					<div role="dialog" aria-label="Compare this run with" className="rounded-lg border border-plum-200 bg-card p-2" data-compare-picker>
						<div className="mb-1.5 text-micro font-medium text-ink-800">Compare this run with…</div>
						{comparable.length ? (
							<div className="flex flex-wrap gap-1.5">
								{comparable.map((c) => (
									<button key={c.ts} type="button"
										onClick={() => navigate(compareHref(app, { runs: [{ loop, ts: runId }, { loop, ts: c.ts }] }))}
										className="inline-flex items-center gap-1 rounded-md border border-ink-200 px-2 py-1 text-micro text-ink-800 hover:bg-ink-50">
										<span aria-hidden className={c.ok === false ? "text-brick-700" : "text-gold-700"}>{c.ok === false ? "✕" : "✓"}</span>
										{runLocalTime(c.ts)}
									</button>
								))}
							</div>
						) : <p className="text-micro text-ink-600">This workflow has no other finished run yet.</p>}
					</div>
				)}
				{/* THE ANSWER — did it work, what did it find, or why not; the raw
				    error one click away. Replaces the "Outcome: <snake_case>" strip
				    and the generic failure card. */}
				<RunAnswerCard app={app} loop={loop} runId={runId} detail={detail} listRow={listRow} cycles={cycles} durationS={duration} />
				{said.length > 0 && <RunSaid parts={said} />}
			</div>

			{/* BODY — compare, the run log, or the step timeline. */}
			{/* ?compare=<ts> (old links) opens the Compare page for the two runs. */}
			{compare ? (
				<Navigate replace to={compareHref(app, { runs: [{ loop, ts: runId }, { loop, ts: compare }] })} />
			) : pane === "log" && !openStep ? (
				<div className="p-2 h-[520px] min-w-0">
					<TrajectoryLogView app={app} loop={loop} ts={runId} onBack={() => onQuery({ pane: null })} backLabel="Steps" />
				</div>
			) : (
				<div className="p-2 min-w-0">
					{runGraph && (
						<section aria-label="How the steps ran" className="pb-3 mb-2 border-b border-ink-100 space-y-1.5" data-run-graph>
							<div className="flex items-baseline gap-2 px-1">
								<h3 className="text-micro uppercase tracking-wide font-semibold text-ink-600">How the steps ran</h3>
								<span className="text-micro text-ink-600">{[`${graphSteps!.length} steps`, ...(["failed", "skipped"] as const).map((k) => { const n = graphSteps!.filter((g) => g.status === k).length; return n ? `${n} ${k}` : ""; })].filter(Boolean).join(" · ")}</span>
							</div>
							<Suspense fallback={<p className="px-1 text-caption text-ink-600">Drawing it…</p>}>
								<div className="overflow-hidden rounded-lg border border-ink-200">
									<WorkflowDagCanvas compact height={Math.min(460, 24 + dagRanks(runGraph) * 92)} graph={runGraph}
										selection={openStep ? dagServiceId(openStep) : null}
										onSelect={graphClicks ? (id) => {
											const use = id?.startsWith(dagServiceId("")) ? id.slice(dagServiceId("").length) : null;
											if (use && stepIds.has(use)) onQuery({ step: use, pane: "output" });
										} : undefined} />
								</div>
							</Suspense>
						</section>
					)}
					{/* The runner's own step timeline (events), when it reported one
					    worth more than the single command step listed below. */}
					{/* Only when it says more than the Steps list below: with two or more steps
					    it repeated them, each "done" (2026-12-10, My Serving Lab). */}
					{timelineWorthShowing(detail?.events) && steps.length < 2 && (
						<div className="pb-3 mb-2 border-b border-ink-100">
							<RunTimeline events={detail!.events!} app={loop} running={!!(detail?.running || listRow?.running)} />
						</div>
					)}
					<div className="flex items-center gap-2 px-1 pb-1.5">
						<h3 className="text-micro uppercase tracking-wide font-semibold text-ink-600">Steps</h3>
						<span className="text-micro text-ink-600">{steps.length ? `${steps.length} recorded` : ""}</span>
						{/* Run log is in the action row above (one button per action). */}
					</div>
					{loading && !detail ? (
						<div className="flex items-center gap-2 text-micro text-ink-600 px-1 py-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Reading the run…</div>
					) : steps.length === 0 && (listRow?.in_flight || listRow?.running) ? (
						<p className="text-micro text-ink-600 px-1 py-1">Its steps show here when the run ends. Until then, Run details below follows it as it goes.</p>
					) : steps.length === 0 ? (
						<div className="text-micro text-ink-600 px-1 py-1">
							{/* The scheduler's reason ("app not installed for this user") is
							    an operator detail: keep it in the tooltip, say it plainly. */}
							<span title={detail?.unavailable || undefined}>Step details aren't available for this run.</span> The <button type="button" className="underline" onClick={() => onQuery({ pane: "log", step: "none" })}>run log</button> has what it said.
						</div>
					) : (
						<>
						{(() => {
							// A step that reports it doesn't fit in memory (lib/fit-result): said above the steps, not only on its row.
							const misfit = steps.map((st, i) => ({ st, id: stepIdOf(st, i) })).map((x) => ({ ...x, fit: stageNote(runStages, x.id).fit })).find((x) => x.fit);
							return misfit ? (
								<p className="flex items-start gap-1.5 rounded-lg border border-ember-300 bg-ember-50 px-2 py-1.5 text-caption text-ember-700" role="alert" data-fit-warning>
									<AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
									<span><span className="font-medium">{stepLabel(misfit.st)}:</span> {misfit.fit}</span>
								</p>
							) : null;
						})()}
						<ol className="space-y-1">
							{steps.map((st, i) => {
								const id = stepIdOf(st, i);
								const open = openStep === id;
								const sInfo = stepHeld(st) ? runStatus("not_run") : stepFiltered(st) ? runStatus("gated") : stepFailed(st) ? runStatus("failed") : runStatus("succeeded");
								const note = stageNote(runStages, id);
								const line = stepLine(st, note);
								return (
									<li key={`${id}-${i}`} className={cn("rounded-lg border", open ? "border-gold-300" : "border-ink-200")}>
										<button type="button" aria-expanded={open}
											onClick={() => onQuery(open ? { step: "none", pane: null } : { step: id, pane: "output" })}
											className="w-full text-left flex items-center gap-2 px-2 py-1.5 hover:bg-ink-50 rounded-lg">
											{open ? <ChevronDown className="w-3.5 h-3.5 text-ink-600 flex-shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-ink-600 flex-shrink-0" />}
											<span className="text-nano text-ink-600 tabular-nums w-4 text-right flex-shrink-0">{i + 1}</span>
											<span className="text-caption font-medium text-ink-900 flex-shrink-0" title={id}>{stepLabel(st)}</span>
											<RunStatusChip info={sInfo} className="flex-shrink-0" />
											{st.duration_s != null && <span className="text-micro text-ink-600 tabular-nums flex-shrink-0">{fmtDur(st.duration_s)}</span>}
											<span className={cn("text-micro line-clamp-2 min-w-0 text-left", stepFailed(st) ? "text-brick-700" : stepHeld(st) || stepFiltered(st) || note.fit ? "text-ember-700" : "text-ink-600")} title={line}>{line}</span>
										</button>
										{open && (
											<div className="px-2 pb-2 space-y-1.5">
												<div role="tablist" aria-label="Step pane" className="flex items-center gap-1">
													<button type="button" role="tab" aria-selected={pane !== "log"} onClick={() => onQuery({ pane: "output" })}
														className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-micro", pane !== "log" ? "bg-ink-800 text-white" : "text-ink-600 hover:bg-ink-100")}>
														<FileJson className="w-3 h-3" /> Output
													</button>
													<button type="button" role="tab" aria-selected={pane === "log"} onClick={() => onQuery({ pane: "log" })}
														className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-micro", pane === "log" ? "bg-ink-800 text-white" : "text-ink-600 hover:bg-ink-100")}>
														<ScrollText className="w-3 h-3" /> Log
													</button>
												</div>
												{pane !== "log" && note.written && (
													// What a model step wrote, in full: its row carries no output of its own.
													<div className="rounded-lg border border-ink-100 bg-card px-3 py-2 text-caption text-ink-800" data-step-written>
														<Suspense fallback={<p className="whitespace-pre-wrap">{note.written}</p>}>
															<StepMarkdown source={note.written.length > 20_000 ? `${note.written.slice(0, 20_000)}\n…` : note.written} />
														</Suspense>
													</div>
												)}
												{pane === "log" ? (
													<div className="h-[420px]">
														<TrajectoryLogView app={app} loop={loop} ts={runId} onBack={() => onQuery({ pane: "output" })} backLabel="Output" />
													</div>
												) : (
													<StepInspectorPanel
														step={{ step_id: id, skill: st.skill && st.skill !== id ? st.skill : undefined, cycleStep: st }}
														app={app} loop={loop} ts={runId}
														defaultShowOutput closeLabel="Collapse step" embedded
														onClose={() => onQuery({ step: "none", pane: null })}
													/>
												)}
											</div>
										)}
									</li>
								);
							})}
						</ol>
						</>
					)}
					{/* The fleet jobs this run launched now live in the outputs column. */}
					{/* The five-stage view (observe → learn) of the same run — what
					    the run SENSED / PROPOSED / LEARNED, for runs whose substance
					    lives in the cycle summary rather than in step outputs. */}
					{renderStages && isAdminRole && <button type="button" onClick={() => setShowStages((v) => !v)}
						className="mt-2 inline-flex items-center gap-1 text-micro text-ink-600 hover:text-ink-800 px-1">
						<Layers className="w-3 h-3" /> {showStages ? "Hide" : "Show"} by stage (observe → learn)
					</button>}
					{showStages && renderStages && <div className="mt-1.5">{renderStages(runId)}</div>}
				</div>
			)}
		</div>
		{/* What it produced — beside the run when there is room, under it when not. */}
		<div className={cn("p-3", wide ? "border-l border-ink-100" : "border-t border-ink-100")}>
			<RunOutputs detail={detail} runRef={{ app, loop, ts: runId, trigger: listRow?.trigger }} onFullOutput={steps[0] ? () => onQuery({ step: stepIdOf(steps[0], 0), pane: "output" }) : undefined} />
		</div>
		</div>
		{/* Everything else the run and its services can say: what it used, its job logs, every number;
		    live while it runs (2026-12-11). */}
		<RunDetails app={app} loop={loop} runId={runId} detail={detail} cycles={cycles}
			live={!!(listRow?.in_flight || listRow?.running || detail?.running || (liveHint && !detail && Date.now() / 1000 - (cycleSeconds(runId) ?? 0) < 7200))} job={listRow?.job ?? null} />
		</div>
	);
}

/** What the run said (its outputs): the plain line first, as a quote; records as label/value rows. */
export function RunSaid({ parts }: { parts: RunSaidPart[] }) {
	return (
		<section aria-label="What it said" className="space-y-2 rounded-lg border border-ink-200 bg-card p-2.5" data-run-said>
			<h3 className="text-micro font-semibold uppercase tracking-wide text-ink-600">It said</h3>
			{parts.map((p) => p.text != null ? (
				<blockquote key={p.name} className="border-l-2 border-gold-400 pl-2.5 text-body text-ink-900">
					{p.text}
					<span className="ml-1.5 align-middle font-mono text-nano text-ink-600">{p.name}</span>
				</blockquote>
			) : (
				<div key={p.name} className="space-y-0.5">
					<div className="font-mono text-nano text-ink-600">{p.name}</div>
					<dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-2 gap-y-0.5 text-caption">
						{(p.fields ?? []).slice(0, 12).map((f) => (
							<div key={f.key} className="contents"><dt className="truncate text-ink-600" title={f.key}>{f.label}</dt><dd className="min-w-0 break-words text-ink-900">{f.value}</dd></div>
						))}
					</dl>
				</div>
			))}
		</section>
	);
}
