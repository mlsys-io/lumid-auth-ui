// WorkflowObservabilityPanel — the per-workflow DETAIL CARD of the
// master–detail workflows page (AppOverview renders the list; this is the
// right-hand card for the selected workflow).
//
// Reads top-down: header (workflow · schedule chip · Run now / Stop · ⋯) →
// runs (clickable, newest first; click opens the per-run stage inspector)
// → goal trends → schedule (preset picker, cron only under Advanced) →
// insights (one sentence + deltas) → suggested improvements.
//
// HONESTY RULE: run state comes from the TENANT cycles list only. The
// wf.last_run_* fields can carry operator-scoped scheduler state for
// shared apps ("Healthy · ran 2d ago" next to an empty runs list) — when
// the cycles list is empty this card says "Not run yet", full stop.

import { appActivityAcrossLakes } from "@/api/dataLake";
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
	Play, Loader2, Save, AlertCircle, AlertTriangle, CheckCircle2, CircleDashed, Target, ChevronLeft, ChevronRight, ChevronDown, Database, Pencil, Square, FileText, BarChart3, Brain, Scale, GitBranch,
} from "lucide-react";
import { toast } from "sonner";
import apiClient from "@/api/client";
import { me, MeApiError, patchLoopApplied, type MeLatestOutput, type MeWorkflowRow, type MeCycleDetail, type LoopDefinition, type MeDatasetRef } from "@/api/me";
import { appTitle, type AppIdentity } from "@/components/workflow/AppCard";
import { RunsTable, RunDetail, runLocalTime, type RunRow } from "@/components/workflow/RunsMasterDetail";
import { workflowPath, runPath, canonicalRunId, compareHref, type RunPane } from "@/lib/run-routes";
import { liveRunNear } from "@/lib/run-details";
import { cycleStatus, type RunStatus } from "@/lib/runStatus";
import { type LoopStageKey } from "@/components/workflow/LoopOrbit";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { parseSchedule } from "@/lib/schedule";
import { loopLabel } from "@/lib/workflow-names";
import ErrorBoundary from "@/components/ErrorBoundary";
import { toCycleId } from "@/lib/cycle-id";
import TrajectoryGraph, { type TrajectoryVersion, type RunOutcomes } from "@/components/workflow/TrajectoryGraph";
import { fetchTrajectory, type Trajectory } from "@/api/trajectory";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";
import { usePortalTarget } from "@/hooks/usePortalTarget";
import MetricsView from "@/components/workflow/MetricsView";
import CaseContentViewer from "@/components/workflow/CaseContentViewer";
import TrajectoryLogView from "@/components/workflow/TrajectoryLogView";
import RunContextMenu, { type RunMenuActions, type RunMenuTarget } from "@/components/workflow/RunContextMenu";
import NextRunComposer from "@/components/workflow/NextRunComposer";
import { useWorkflowPress } from "@/components/research/PressCost";
import RunHistoryGrid from "@/components/workflow/RunHistoryGrid";
import ScheduleChip, { type WfActionDetail } from "@/components/workflow/ScheduleChip";
import { reportDispatchFailure } from "@/components/app-surface/directives";
import { workflowStatusLine, dirIdToSec, fmtDuration, fmtTypical, isOverdue, groupActivity, failingSentence, fmtSince } from "@/lib/activity";
import { useNowSec, readRunsCache, RUNS_CAP } from "@/components/activity/hooks";
import { WorkingDots } from "@/components/activity/ActivityView";
import { StatusDot } from "@/components/ui/status-badge";
import { L, VIEW_LABELS } from "@/components/workflow/labels";
import type { MeExperiment } from "@/api/me";
// Datasets the workflow works on — heavy (table/preview), so lazy-load it and
// only mount when the Data tab is opened.
const DatasetExplorer = lazy(() => import("@/components/workflow/DatasetExplorer"));
const WarehouseActivity = lazy(() => import("@/components/workflow/WarehouseActivity"));
const CasebookPanel = lazy(() => import("@/components/workflow/CasebookPanel"));
const ExperimentsPanel = lazy(() => import("@/components/experiments/ExperimentsPanel"));
const PromoteToExperiment = lazy(() => import("@/components/experiments/PromoteToExperiment"));
// Edit an analyst/judge prompt IN the right canvas (not a route push), so
// clicking a prompt in the Assets rail keeps the user in the workflow panel.
const EmbeddedPromptEditor = lazy(() => import("@/components/app-surface/AppPromptsEditor").then((m) => ({ default: m.EmbeddedPromptEditor })));
// Browse a memory bank IN the right canvas (not a route), like prompts.
const EmbeddedAgentBank = lazy(() => import("@/pages/studio/knowledge").then((m) => ({ default: m.EmbeddedAgentBank })));
import {
	ReviewQueue, OffersPanel,
	type CycleSummary,
} from "@/pages/studio/inspector";
import { cn } from "@/lib/utils";
import { useAppGraph } from "@/hooks/useAppGraph";
import { useRunWithInputs } from "@/components/research/RunWithInputs";
import { AuthContext } from "@/hooks/useAuth";

// The workflow page's tabs (?tab=). Runs is the default and is not written to
// the URL; the others are views of the workflow as a whole.
export type WorkflowTab = "runs" | "experiments" | "lineage" | "data";

export interface LoopHealth {
	app: string;
	loop: string;
	/** The caller's own copy (an admin also gets everybody else's). */
	mine?: boolean;
	schedule?: string;
	enabled?: boolean;
	last_run_ts?: number;
	consecutive_failures?: number;
	status?: string; // never | ok | failing | stale | manual
	// Per-step errors from the last failed run (server sends these in
	// /me/loops/health already; the type lagged the payload).
	last_errors?: Array<{ step?: string; skill?: string; error: string }>;
}



// Cache the latest-cycle summary per (app:loop) for instant re-open.
const cycleCache = new Map<string, { ts: string | null; summary: CycleSummary | null }>();

// ── View-stack (WS-3) ──────────────────────────────────────────────────
// Replaces the flat focus booleans (logFocus/caseDataFocus/metricsFocus/
// caseFocus/compareSel) with ONE push/pop stack so Back returns to the
// PREVIOUS view, not always the run tree. The base view of each mode is
// implicit (empty stack); pushing opens a sub-view, popping goes back one.
type ViewKind = "log" | "metrics" | "case" | "caseData" | "compare" | "prompt" | "memory";
interface ViewFrame {
	kind: ViewKind;
	// The version (run ts) the view is pinned to (the "as of" chip).
	version?: TrajectoryVersion | null;
	// case targets carry id + label.
	caseId?: string;
	caseLabel?: string;
	// compare carries the two selected ts.
	compareSel?: string[];
	// prompt targets carry the file name + a pretty label.
	promptName?: string;
	promptLabel?: string;
	// memory targets carry the agent (bank) id.
	agentId?: string;
}
type NavAction =
	| { type: "push"; frame: ViewFrame }
	| { type: "pop" }
	| { type: "reset" }                       // back to the mode's base view
	| { type: "setCompare"; sel: string[] };  // toggle compare set (replaces top compare frame)

function navReducer(stack: ViewFrame[], action: NavAction): ViewFrame[] {
	switch (action.type) {
		case "push": return [...stack, action.frame];
		case "pop": return stack.slice(0, -1);
		case "reset": return [];
		case "setCompare": {
			// Keep a single compare frame at the top reflecting the selection;
			// drop it when fewer than 2 are selected.
			const base = stack.filter((f) => f.kind !== "compare");
			return action.sel.length === 2 ? [...base, { kind: "compare", compareSel: action.sel }] : base;
		}
		default: return stack;
	}
}

// RunningNow — the header while a run is going: "Running 1m 20s · usually
// ~51s", ember once it is clearly overdue, and Stop beside it. Clicking the
// pill opens the live session (as the old "Running… show logs" chip did).
function RunningNow({ startedSec, typicalS, busy, onStop, onOpen }: {
	startedSec: number | null; typicalS?: number; busy: boolean; onStop: () => void; onOpen: () => void;
}) {
	const now = useNowSec(startedSec != null);
	const elapsed = startedSec != null ? Math.max(0, now - startedSec) : null;
	const late = elapsed != null && isOverdue(elapsed, typicalS);
	return (
		<span className="inline-flex items-center gap-1.5 flex-shrink-0">
			<button type="button" onClick={onOpen} title="Open the running session"
				className={cn("inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-caption transition-colors",
					late ? "border-ember-200 bg-ember-50 hover:bg-ember-100" : "border-lagoon-200 bg-lagoon-50 hover:bg-lagoon-100")}>
				<StatusDot tone={late ? "attention" : "running"} pulse />
				<span className={cn("font-medium hidden sm:inline", late ? "text-ember-700" : "lumen-shine")}>{late ? "Taking longer" : "Running"}</span>
				{!late && <span className="hidden sm:inline-flex"><WorkingDots /></span>}
				{elapsed != null && <span className="font-mono tabular-nums text-ink-700">{fmtDuration(elapsed)}</span>}
				{typicalS && <span className="text-ink-600 hidden md:inline">· usually {fmtTypical(typicalS)}</span>}
			</button>
			<button type="button" onClick={onStop} disabled={busy} title="Cancel this run at its next step" aria-label="Cancel the run"
				className="inline-flex items-center gap-1.5 h-8 px-2.5 text-caption font-medium rounded-lg border border-brick-200 bg-card text-brick-700 hover:bg-brick-50 lumen-press disabled:opacity-50 transition-colors">
				{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}<span className="hidden sm:inline">Cancel run</span>
			</button>
		</span>
	);
}

export default function WorkflowObservabilityPanel({
	app, loop, wf, loopHealth, onChanged, runId: routeRunId, canDelete, onDelete, identity,
}: {
	app: string;
	loop: string;
	wf: MeWorkflowRow;
	loopHealth?: LoopHealth;
	onChanged?: () => void;
	// App version/publish state (for the Tune tab's versioning header).
	identity?: AppIdentity;
	// The run this page is ABOUT — the :runId of /studio/apps/:app/w/:loop/r/:runId
	// (lib/run-routes.ts). null on the workflow page: the latest run is shown.
	runId?: string | null;
	// Per-loop delete (tenant apps, >1 loop) — lives in the card header now
	// that the master list rows are minimal.
	canDelete?: boolean;
	onDelete?: () => void;
}) {
	const authRole = useContext(AuthContext)?.user?.role;
	const isAdminRole = authRole === 'admin' || authRole === 'super_admin';

	// ── Controls (run-now / pause-resume / edit cron) ──────────────
	const [busy, setBusy] = useState<null | "run" | "toggle" | "save">(null);
	// wf.trigger is the loop's cron, read from the *tenant* app (me_workflows
	// reads tenantAppsDir); loopsHealth is operator-scoped so it's only a
	// fallback. Seed from the tenant-correct value first.
	// Current recurring cadence (seed) — passed to the Plan-next-run composer,
	// which now owns the schedule editor (the panel's popover was removed).
	const schedSeed = wf.trigger || loopHealth?.schedule || "";

	// (Per-workflow model picker removed — the model is chosen per run in the
	// Plan-next composer's Config overrides, which is where it actually matters.)

	// Run now = one click, no dialog: the workflow runs as configured. Running
	// it WITH a change (a branch, a version, a case subset, a fan-out) is the
	// composer, under the app menu's "Run with changes…".
	// Run asks for the workflow's inputs when it has any (RunWithInputs); the
	// spec comes from the app-graph cache the research map already holds.
	const specWf = useAppGraph(app).graph?.spec.workflows.find((w) => w.id === loop);
	const runInputs = useRunWithInputs(app, specWf, specWf?.title || loop);
	const runNow = () => runInputs.start(async (args) => {
		setBusy("run");
		try {
			const launched = await me.launchRun(app, loop, args ? { args } : {});
			toast.success("Started — it shows in Runs in a moment.");
			// 202 = identity accepted it, not that the scheduler could start it;
			// this reports the scheduler's own reason if the dispatch dies.
			void reportDispatchFailure(String(launched?.job_id ?? ""), loop);
			setOptimisticRun(true);
			window.setTimeout(() => setOptimisticRun(false), 120_000);
		} catch (e) {
			toast.error(`Couldn't start it: ${e instanceof MeApiError ? e.message : String(e)}`);
		} finally { setBusy(null); }
	});
	// A Run now that spends GPU time or real money says what it will spend and
	// waits for a second press; one that doesn't stays one click (review #5).
	const press = useWorkflowPress(app, loop, 1, `Run ${loopLabel(wf.name, loop)} once`);
	const [confirmRun, setConfirmRun] = useState(false);
	const stopRun = async () => {
		setBusy("run");
		try {
			await me.stopLoop(app, loop);
			setOptimisticRun(false);
			toast.success("Stopping — the run will halt at its next step.");
		} catch (e) {
			toast.error(`Failed: ${e instanceof MeApiError ? e.message : String(e)}`);
		} finally { setBusy(null); }
	};

	// ── Latest cycle (for observe gate + review queue + offers) ────
	// Seed from cache so re-opening a workflow shows its cycle instantly.
	const cacheKey = `${app}:${loop}`;
	const cached0 = cycleCache.get(cacheKey);
	const [cycleTs, setCycleTs] = useState<string | null>(cached0?.ts ?? null);
	// null = still loading; [] = confirmed zero tenant runs.
	const [cycleList, setCycleList] = useState<RunRow[] | null>(null);
	// ── The page's URL state ─────────────────────────────────────────
	// Everything a reader can point at lives in the address: which run
	// (:runId), which step is expanded and its pane (?step=&pane=), the compare
	// partner (?compare=), the workflow tab (?tab=) and the runs-table filters
	// (?outcome=&arm=&sort=). It used to be React state, so none of it survived
	// a reload or could be linked (measured 2026-09-28).
	const navigate = useNavigate();
	const [search, setSearch] = useSearchParams();
	const runIdParam = routeRunId ? toCycleId(routeRunId) : null;
	// Unix seconds in the URL (the run store's form) → the cycle-dir id.
	useEffect(() => {
		const canon = routeRunId ? canonicalRunId(routeRunId) : null;
		if (canon) navigate(runPath(app, loop, canon, Object.fromEntries(search.entries())), { replace: true });
	}, [routeRunId, app, loop, search, navigate]);
	const qTab = (search.get("tab") || "runs") as WorkflowTab;
	const runsAsList = search.get("runs") === "list";
	const qStep = search.get("step");
	const qPane: RunPane = search.get("pane") === "log" ? "log" : "output";
	const qCompare = search.get("compare") ? toCycleId(search.get("compare")) : null;
	const qOutcome = (search.get("outcome") || "") as RunStatus | "";
	const qArm = search.get("arm") || "";
	const qSortAsc = search.get("sort") === "asc";
	// Patch the query in place (a filter / pane change is not a new page).
	const patchQuery = useCallback((patch: Record<string, string | null | undefined>, push = false) => {
		const sp = new URLSearchParams(search);
		for (const [k, v] of Object.entries(patch)) { if (v == null || v === "") sp.delete(k); else sp.set(k, v); }
		setSearch(sp, { replace: !push });
	}, [search, setSearch]);
	// The anchor every run-scoped view reads (lineage selection, log default).
	const anchorTs = runIdParam;
	const [summary, setSummary] = useState<CycleSummary | null>(cached0?.summary ?? null);
	const [cycleFiles, setCycleFiles] = useState<Record<string, unknown>>({});
	// DB-backed fallback. cycleFiles comes from cycleDetail, which reads the
	// cycle dir off identity's disk — and identity mounts no tenant volume, so
	// it is empty for every app and every user. Without this the Outputs tier
	// below could never render anything at all.
	const [dbOutputs, setDbOutputs] = useState<Record<string, unknown> | null>(null);
	// Separate from dbOutputs: `outputs` is the cycle's ARTIFACT and feeds the
	// Outputs tier, `events` is what the run SAID. Folding them would render an
	// offer as an artifact key.
	const [dbEvents, setDbEvents] = useState<MeLatestOutput["events"]>(null);
	const [dbOutputTs, setDbOutputTs] = useState<string | null>(null);
	// Live running/event state — distinct from one-shot load motion.
	const [optimisticRun, setOptimisticRun] = useState(false);
	const [justRan, setJustRan] = useState(false);
	const prevTsRef = useRef<string | null>(null);
	// Canvas (n8n-style node view): the loop's declared structure +
	// the selected run's per-step overlay + the click-a-node inspector.
	const [definition, setDefinition] = useState<LoopDefinition | null>(null);
	// The run page's optional five-stage view (StageDetail): which stage, and
	// its free-text ask box.
	const [stageKey, setStageKey] = useState<LoopStageKey>("observe");
	const [stageQ, setStageQ] = useState("");
	const [canvasCycle, setCanvasCycle] = useState<MeCycleDetail | null>(null);
	// ── Mode + view stack (WS-1/WS-3) ─────────────────────────────────
	// The three disentangled concerns. Observe = default. Tune is a thin tab
	// that links out to the prompt + config editors (their own routes).
	// Hoist the run controls onto the workflow-selector line (top strip).
	const wfControlsTarget = usePortalTarget("topstrip-wf-controls", true);
	// The view stack within the current mode. Empty = the mode's base view
	// (Observe: run tree + cases; Improve: run tree + compare). Back pops.
	const [stack, dispatchNav] = useReducer(navReducer, []);
	const top = stack[stack.length - 1] as ViewFrame | undefined;
	// Switching mode clears the sub-view stack so each mode opens clean.

	// The version the casebook + sub-views are pinned to (the "as of" chip). It
	// lives on the top frame; the rail reads the deepest version on the stack.
	const stackVersion = (() => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].version) return stack[i].version!; return null; })();
	const [pinnedVersion, setPinnedVersion] = useState<TrajectoryVersion | null>(null);
	const version = stackVersion || pinnedVersion;

	// Derived view selectors (replace the old booleans; sub-view JSX unchanged).
	const logFocus = top?.kind === "log";
	const metricsFocus = top?.kind === "metrics";
	const caseFocus = top?.kind === "case" ? { id: top.caseId!, label: top.caseLabel! } : null;
	const caseDataFocus = top?.kind === "caseData" ? { id: top.caseId!, label: top.caseLabel! } : null;
	const promptFocus = top?.kind === "prompt" ? { name: top.promptName!, label: top.promptLabel! } : null;
	const memoryFocus = top?.kind === "memory" ? { agentId: top.agentId! } : null;
	// The in-progress compare selection (run ts's). MUST be its own state: it was
	// previously derived from a stack frame that only existed at length 2, so the
	// FIRST pick was never stored and you could never reach two → Compare was dead.
	const [compareSel, setCompareSel] = useState<string[]>([]);

	// Navigation helpers — push a sub-view, pop back one, reset to base.
	const back = useCallback(() => dispatchNav({ type: "pop" }), []);
	// The right-canvas asset/detail viewers (case data, prompt, memory, metrics,
	// log, compare) are each ONE level off the run tree — so their Back returns
	// straight to the run tree, never to an intermediate frame ("previous page").
	const backToTree = useCallback(() => dispatchNav({ type: "reset" }), []);
	const openLog = useCallback((v?: TrajectoryVersion | null) => dispatchNav({ type: "push", frame: { kind: "log", version: v } }), []);
	const openMetrics = useCallback(() => dispatchNav({ type: "push", frame: { kind: "metrics", version } }), [version]);
	const openCaseData = useCallback((c: { id: string; label: string }) => dispatchNav({ type: "push", frame: { kind: "caseData", caseId: c.id, caseLabel: c.label, version } }), [version]);
	// Open a prompt in the right canvas (no version pin — prompts aren't "as of"
	// a run; they're the current editable instructions). A prompt is a top-level
	// tuning view, not a sub-view of a run, so it REPLACES the stack (reset →
	// push) rather than nesting — that's why it needs no breadcrumb/Back bar.
	// Clicking the already-open prompt toggles it closed (back to the run tree).
	const openPrompt = useCallback((name: string, label: string) => {
		if (top?.kind === "prompt" && top.promptName === name) { dispatchNav({ type: "reset" }); return; }
		dispatchNav({ type: "reset" });
		dispatchNav({ type: "push", frame: { kind: "prompt", promptName: name, promptLabel: label } });
	}, [top]);
	// Open a memory bank in the right canvas — same toggle behavior as prompts.
	const openAgent = useCallback((agentId: string) => {
		if (top?.kind === "memory" && top.agentId === agentId) { dispatchNav({ type: "reset" }); return; }
		dispatchNav({ type: "reset" });
		dispatchNav({ type: "push", frame: { kind: "memory", agentId } });
	}, [top]);
	const pinVersion = useCallback((v: TrajectoryVersion | null) => setPinnedVersion(v), []);
	// Toggle a run into the 2-slot compare set; 2 → a compare frame renders.
	const toggleCompare = useCallback((ts: string) => {
		setCompareSel((cur) => cur.includes(ts) ? cur.filter((t) => t !== ts) : [...cur, ts].slice(-5));
	}, []);
	// State for the WS-5 branch-with-intention dialog (run ts + label).
	const [branchFor, setBranchFor] = useState<{ ts?: string; label: string } | null>(null);
	// #17 — right-click menu opened on a CASEBOOK case row (the tree owns its
	// own menu internally; this is for the Data-assets rows).
	const [caseMenu, setCaseMenu] = useState<{ x: number; y: number; target: RunMenuTarget } | null>(null);
	useEffect(() => {
		if (!caseMenu) return;
		const h = () => setCaseMenu(null);
		const k = (e: KeyboardEvent) => { if (e.key === "Escape") setCaseMenu(null); };
		window.addEventListener("click", h);
		window.addEventListener("keydown", k);
		return () => { window.removeEventListener("click", h); window.removeEventListener("keydown", k); };
	}, [caseMenu]);
	// Size the Pipeline canvas / Data list to fill the screen: measure the
	// fill wrapper's top and stretch it to the bottom of the viewport. The
	// studio shell scrolls (flex-1 overflow-y-auto), so the wrapper is
	// fixed-height and its content scrolls inside.
	const fillRef = useRef<HTMLDivElement | null>(null);
	const headerRef = useRef<HTMLDivElement | null>(null);
	const [fillH, setFillH] = useState(480);
	useEffect(() => {
		const measure = () => {
			const el = fillRef.current;
			if (!el) return;
			const top = el.getBoundingClientRect().top;
			// Stretch the panels to fill from here to the viewport bottom, clearing
			// only the scroll column's bottom padding (page wrapper py-5 = 20px).
			// The goal row now sits ABOVE this row, so the columns own no extra
			// vertical chrome — using ~20px maximizes height without a scrollbar.
			setFillH(Math.max(420, Math.round(window.innerHeight - top - 20)));
		};
		measure();
		const raf = requestAnimationFrame(measure); // re-measure after layout settles
		window.addEventListener("resize", measure);
		// The header grows AFTER mount (version dots load, action buttons wrap),
		// which pushes the grid down; without re-measuring, the stale fixed height
		// overruns and the header box overlaps the data/agent panel. Observe the
		// header so the grid is always sized to the space BELOW the current header.
		const ro = new ResizeObserver(() => measure());
		if (headerRef.current) ro.observe(headerRef.current);
		return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", measure); ro.disconnect(); };
	}, [qTab, summary, wf.goal]);

	// force=true refetches the latest cycle's detail even when the newest ts is
	// unchanged (used after acting on a review, where the same cycle's summary
	// changed). Steady-state polls pass force=false and skip the heavy detail
	// fetch when no new run has landed.
	const loadLatestCycle = useCallback(async (force = false) => {
		try {
			// Use the cycle DIR ids (compact, e.g. 20260601T190000Z) from
			// /me/cycles — NOT me.today()'s journal-event ts, which is logged
			// minutes after the cycle and doesn't match the dir MeCycleDetail
			// looks up. Mismatch was the "cycle not found" + empty offers bug.
			const list = await apiClient.get(
				`/api/v1/me/cycles?app=${encodeURIComponent(app)}&loop=${encodeURIComponent(loop)}&limit=50`,
			);
			const cycles = (list.data?.data?.cycles ?? []) as RunRow[];
			cycles.sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));
			setCycleList(cycles.slice(0, 50));
			const ts = cycles[0]?.ts;
			if (!ts) { setCycleTs(null); setSummary(null); cycleCache.set(cacheKey, { ts: null, summary: null }); return; }
			// A newer cycle than last poll → a run just landed: flash it.
			const changed = prevTsRef.current !== null && ts !== prevTsRef.current;
			if (changed) {
				setOptimisticRun(false);
				setJustRan(true);
				window.setTimeout(() => setJustRan(false), 2600);
			}
			const firstSeen = prevTsRef.current !== ts;
			prevTsRef.current = ts;
			setCycleTs(ts);
			// Steady state: latest cycle hasn't changed and nothing forced a
			// refresh → skip the large detail payload (keep the current summary).
			if (!firstSeen && !force) return;
			// Through me.cycleDetail so the run page's own read of the same run
			// shares this request (each costs ~4 s on a cloud install).
			const detail = (await me.cycleDetail(app, loop, ts).catch(() => null)) as MeCycleDetail | null;
			if (!detail) return;
			const sum = (detail?.summary ?? {}) as CycleSummary;
			setSummary(sum);
			setCycleFiles((detail?.files ?? {}) as Record<string, unknown>);
			cycleCache.set(cacheKey, { ts, summary: sum });
			// canvasCycle (the selected run's detail) is owned by the selection
			// effect below, keyed on the selected run — not set here. A failed
			// run's error is on the run itself now (RunDetail), not a page banner.
		} catch {
			/* keep any cached summary on transient error */
		}
	}, [app, loop, cacheKey]);

	// Poll while the panel is open so the loop visibly advances — new runs,
	// fresh offers, resolved approvals appear without a manual refresh. Pause
	// when the tab is hidden so a backgrounded panel isn't hammering the API.
	useEffect(() => {
		loadLatestCycle();
		const id = window.setInterval(() => {
			if (document.visibilityState !== "hidden") loadLatestCycle();
		}, 20_000);
		return () => window.clearInterval(id);
	}, [loadLatestCycle]);


	// Canvas structure — the loop declaration verbatim (steps[] or
	// engine + skills_invoked[]). One fetch per loop.
	useEffect(() => {
		let live = true;
		setDefinition(null);
		me.workflowDetail(`${app}:${loop}`)
			.then((r) => { if (live) setDefinition((r.definition || null) as LoopDefinition | null); })
			.catch(() => { /* no declaration → canvas hides itself */ });
		return () => { live = false; };
	}, [app, loop]);

	// The SELECTED run: the one the URL names, else the newest run that passes
	// the table's filters (so /w/:loop?arm=x opens x's latest run), else the
	// newest run. One detail fetch per selection change.
	const defaultRunTs = useMemo(() => {
		const list = cycleList ?? [];
		const match = list.find((c) => (!qOutcome || cycleStatus(c).status === qOutcome) && (!qArm || c.branch_label === qArm));
		return match?.ts ?? (qOutcome || qArm ? null : list[0]?.ts ?? cycleTs) ?? null;
	}, [cycleList, qOutcome, qArm, cycleTs]);
	const overlayTs = runIdParam || defaultRunTs;
	const [detailLoading, setDetailLoading] = useState(false);
	// Which run `canvasCycle` belongs to — so switching runs never shows the
	// previous run's steps under the new run's header while the fetch is out.
	const [canvasFor, setCanvasFor] = useState<string | null>(null);
	// The run id in the address that lum.id says doesn't exist (404). A made-up
	// or mistyped id rendered as a run — a "Skipped" chip, a live Re-run… and a
	// skeleton that never resolved (sweep 2, 2026-11-28).
	const [missingRun, setMissingRun] = useState<string | null>(null);
	useEffect(() => {
		if (!overlayTs) { setCanvasCycle(null); setCanvasFor(null); return; }
		let live = true;
		setDetailLoading(true);
		setMissingRun(null);
		// me.cycleDetail normalises the id (unix seconds → cycle-dir id).
		me.cycleDetail(app, loop, overlayTs)
			.then((d) => { if (live) { setCanvasCycle(d); setCanvasFor(overlayTs); setDetailLoading(false); } })
			.catch((e) => {
				if (!live) return;
				setCanvasCycle(null); setCanvasFor(overlayTs); setDetailLoading(false);
				if ((e as { status?: number })?.status === 404) setMissingRun(overlayTs);
			});
		return () => { live = false; };
	}, [app, loop, overlayTs]);

	// The run tree — for the table's metric column and to decide whether the
	// Lineage tab has anything to show (a loop only branches when some run has
	// more than one child). One shared fetch (fetchTrajectory dedupes in flight).
	const [traj, setTraj] = useState<Trajectory | null>(null);
	// Why the run tree is missing, when it is. Collapsing the failure into
	// `traj = null` made "the fetch failed" and "this loop has no scored runs"
	// render identically — the Runs table said `no metric` for both, which
	// reads as "the run was not measured" even for a run the backend had
	// already scored. Keep the reason so the table can name it.
	const [trajError, setTrajError] = useState<string | null>(null);
	const loadTraj = useCallback(() => {
		let live = true;
		fetchTrajectory(app, loop)
			.then((t) => { if (live) { setTraj(t); setTrajError(null); } })
			.catch((e: unknown) => {
				if (!live) return;
				setTraj(null);
				setTrajError(e instanceof Error && e.message ? e.message : "couldn't load the run tree");
			});
		return () => { live = false; };
	}, [app, loop]);
	useEffect(() => loadTraj(), [loadTraj]);
	useStudioRefetch(["runs", "cycles"], loadTraj);
	const runScores = useMemo(() => {
		const m: Record<string, number> = {};
		for (const n of traj?.nodes ?? []) {
			const id = toCycleId(n.cycle_ts || n.run_ts);
			if (id && typeof n.score === "number" && n.scored !== false) m[id] = n.score;
		}
		return m;
	}, [traj]);
	const branches = useMemo(() => {
		const kids = new Map<string, number>();
		for (const n of traj?.nodes ?? []) if (n.parent_id) kids.set(n.parent_id, (kids.get(n.parent_id) ?? 0) + 1);
		return [...kids.values()].some((k) => k > 1);
	}, [traj]);

	// #15 — the experiment attached to THIS loop, for the goal metric badge.
	// Match generically: an experiment whose loops[] includes this loop; if the
	// app has exactly one experiment, use it. No app-specific names.
	const [loopExp, setLoopExp] = useState<MeExperiment | null>(null);
	useEffect(() => {
		let live = true;
		setLoopExp(null);
		me.experiments(app)
			.then(({ experiments }) => {
				if (!live) return;
				const list = experiments || [];
				const attached = list.filter((e) => e.loops?.includes(loop));
				// ATTACHED ONLY. The `list.length === 1` fallback attached a
				// single-experiment app's experiment to EVERY loop, so an
				// unrelated plain workflow rendered another loop's "Metric &
				// arms" — and, because PromoteToExperiment only renders when
				// loopExp is null, lost its promote form. A second experiment
				// could therefore never be created from the UI at all, which is
				// exactly how analyst_local_gpu relates to judge_panel_parity:
				// both feed case_eval, and only chat could have made the second.
				setLoopExp(attached[0] ?? null);
			})
			.catch(() => { /* no metric badge */ });
		return () => { live = false; };
	}, [app, loop]);

	const reviewQueue = Array.isArray(summary?.review_queue) ? summary!.review_queue! : [];
	// OFFERS NOW REACH HERE. They were computed once per cycle — "criteria met,
	// conclude or promote the winner" — written to the cycle dir, and every
	// renderer read that dir off a volume the API service does not mount. So the
	// one proactive signal the platform produces was delivered nowhere, and this
	// array was always empty. The run store carries them now; `dbOffers` is that
	// path, and `summary.offers` still wins where the disk IS readable.
	const dbOffers = dbEvents?.offers ?? [];
	const offers = Array.isArray(summary?.offers) && summary!.offers!.length
		? summary!.offers!
		: dbOffers;
	// Honesty: a run can report ok:true yet have per-step errors. Surface that
	// instead of painting a clean "Healthy".
	const stepErrs = Array.isArray(summary?.step_errors) ? summary!.step_errors!.length : 0;

	const enabled = wf.enabled !== false;
	// The agent repo path (owner/app) for the Agent card's name link. We don't get
	// the app's own repo owner directly, so derive it from a mounted dataset repo
	// (same owner). Best-effort: falls back to a plain name when unavailable.
	const agentRepo = (() => {
		const owner = (wf.datasets_detail || []).map((d) => d.repo).find(Boolean)?.split("/")[0];
		return owner ? `${owner}/${app}` : undefined;
	})();
	// Outcome + duration per run (cycle-dir id → row) for the run tree / version
	// dots on loops that record no per-run score.
	// Keyed on a content signature, not the array: the 20s poll replaces
	// cycleList every time, and an identity change here would rebuild every
	// run-tree node even when nothing moved.
	const outcomesSig = JSON.stringify((cycleList ?? []).map((c) => [c.ts, c.ok, c.running, c.duration_s]));
	const runOutcomes = useMemo<RunOutcomes>(() => {
		const m: RunOutcomes = {};
		for (const [ts, ok, running, duration_s] of JSON.parse(outcomesSig) as Array<[string, boolean | undefined, boolean | undefined, number | undefined]>)
			if (ts) m[ts] = { ok: ok ?? undefined, running: running ?? undefined, duration_s: duration_s ?? undefined };
		return m;
	}, [outcomesSig]);
	const tenantHasRuns = (cycleList?.length ?? 0) > 0;
	useEffect(() => {
		let cancelled = false;
		if (!app) return;
		// The endpoint takes the BARE loop name. `wf.slug` is qualified
		// ("quant-research:forward_test"), which the server answers with 400
		// "invalid loop" — and the catch below read that as "no artifact", so
		// every app's Outputs tier said "recorded no result artifact" (found
		// 2026-09-25 on mbb-consultant and quant-research).
		const slug = wf?.slug ?? "";
		const bareLoop = slug.startsWith(`${app}:`) ? slug.slice(app.length + 1) : slug;
		me.latestOutput(app, bareLoop || undefined)
			.then((d) => {
				if (cancelled) return;
				setDbOutputs((d?.outputs ?? null) as Record<string, unknown> | null);
				setDbEvents(d?.events ?? null);
				setDbOutputTs(d?.run_ts ? String(d.run_ts) : null);
			})
			.catch(() => { /* absent output is a normal state, not an error */ });
		return () => { cancelled = true; };
	}, [app, wf?.slug]);
	const liveRunning = (cycleList ?? []).some((c) => c.running);
	const running = optimisticRun || liveRunning;
	// For the header's "Running 1m 20s · usually ~51s": when the live run
	// started (its cycle dir-id), and this workflow's typical successful run.
	const runningSince = dirIdToSec((cycleList ?? []).find((c) => c.running)?.ts) ?? null;
	const typicalS = useMemo(() => {
		const ds = (cycleList ?? []).filter((c) => c.ok && (c.duration_s ?? 0) > 0).map((c) => c.duration_s as number).sort((a, b) => a - b);
		return ds.length >= 2 ? ds[Math.floor(ds.length / 2)] : undefined;
	}, [cycleList]);
	// "Is it working?" in one sentence — replaces the "Needs attention" chip.
	const ownLine = cycleList ? workflowStatusLine(cycleList) : null;
	// Activity reads further back (/me/runs, 7 days) than this page's newest 50
	// runs. When this session already has that feed, a failing streak is said
	// in Activity's own words — "90 failed" there and "the last 50" here read
	// as two different facts (first-glance test, 2026-11-25).
	const statusLine = useMemo(() => {
		if (!ownLine || ownLine.tone !== "failing") return ownLine;
		const feed = readRunsCache(7);
		if (!feed?.runs?.length) return ownLine;
		const wfAct = groupActivity(feed.runs, { app }).apps[0]?.workflows.find((w) => w.loop === loop);
		if (!wfAct?.failing) return ownLine;
		const capped = feed.runs.length >= RUNS_CAP;
		const oldest = Math.min(...feed.runs.map((r) => r.started_at || Infinity));
		const span = capped && isFinite(oldest) ? `since ${fmtSince(oldest)}` : "in the last 7 days";
		return { ...ownLine, text: failingSentence(wfAct.failing, span) };
	}, [ownLine?.text, ownLine?.tone, app, loop]); // eslint-disable-line react-hooks/exhaustive-deps
	// Tell the chat's floating session box which workflow is selected + whether
	// it's running, so an open box re-binds to its live run or closes (never
	// shows a stale workflow's run). Re-fires when `running` flips.
	useEffect(() => {
		window.dispatchEvent(new CustomEvent("studio:workflow-selected", { detail: { app, loop, running, hasExperiment: !!loopExp } }));
	}, [app, loop, running, loopExp]);


	// #17 — the shared context-menu action set. Wires the items that have a
	// destination already (view data / log / explain score / annotate / compare)
	// through the existing swap-state focuses + chat bus; the runtime ops live in
	// RunContextMenu itself (me.ts). One object, reused by the lineage tree AND
	// the casebook case rows so the menu behaves identically everywhere.
	const menuActions: RunMenuActions = {
		app, loop,
		// Focus a run: pin it as the version the left casebook + right panels read.
		// Focus a run: open its page (it is an address now, not a pinned state).
		focusRun: (ts: string) => {
			pinVersion({ runTs: ts, cycleTs: ts, label: cycleDate(ts) || ts });
			navigate(runPath(app, loop, ts));
		},
		// View data: a case → its raw JSON + provenance (CaseContentViewer); a run
		// → pin that run's version and show the data it's scored on (MetricsView).
		viewData: (t: RunMenuTarget) => {
			if (t.kind === "case" && t.caseId) { openCaseData({ id: t.caseId, label: t.label }); }
			else if (t.ts) { pinVersion({ runTs: t.ts, cycleTs: t.ts, label: cycleDate(t.ts) || t.ts }); openMetrics(); }
		},
		// View run log at a run ts.
		viewLog: (ts?: string) => { openLog(ts ? { runTs: ts, cycleTs: ts, label: cycleDate(ts) || ts } : undefined); },
		// Explain score: a case → its per-question provenance (CaseContentViewer);
		// a run → the metric charts (MetricsView) for context.
		explainScore: (t: RunMenuTarget) => {
			if (t.kind === "case" && t.caseId) openCaseData({ id: t.caseId, label: t.label });
			else openMetrics();
		},
		// Branch WITH INTENTION (WS-5) — opens the dialog.
		branchWithIntent: (ts: string, label: string) => setBranchFor({ ts, label }),
	};

	// "Is it working?" — one sentence beside the breadcrumb, in words, with an
	// icon so it never depends on colour: "Failing since 22 Nov · 90 runs in
	// a row", "Last run succeeded 12m ago · took 51s". Running and paused are
	// said by the header controls (the running pill, the schedule chip).
	const statusChip = statusLine ? (
		<span className={cn("inline-flex items-center gap-1.5 text-caption min-w-0", justRan && "value-pop")} role="status">
			{statusLine.tone === "failing" ? <AlertTriangle className="w-3.5 h-3.5 text-brick-600 flex-shrink-0" aria-hidden />
				: statusLine.tone === "ok" ? <CheckCircle2 className="w-3.5 h-3.5 text-gold-600 flex-shrink-0" aria-hidden />
				: <CircleDashed className="w-3.5 h-3.5 text-ink-500 flex-shrink-0" aria-hidden />}
			<span className={statusLine.tone === "failing" ? "text-brick-700" : "text-ink-700"}>{statusLine.text}</span>
			{statusLine.tone === "ok" && stepErrs > 0 && (
				<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-ember-200 bg-ember-50 text-ember-700 text-micro font-medium" title="The last run completed but some steps errored">
					<AlertCircle className="w-3 h-3" />{stepErrs} step error{stepErrs === 1 ? "" : "s"}
				</span>
			)}
		</span>
	) : null;

	// The app menu (⋯, apps.tsx) holds this workflow's rarer actions; it
	// reaches the panel by event because the panel owns their state.
	useEffect(() => {
		const h = (e: Event) => {
			const d = (e as CustomEvent<WfActionDetail>).detail;
			if (d?.loop !== loop) return;
			if (d.action === "plan") setBranchFor({ label: "next run" });
			if (d.action === "experiment") navigate(workflowPath(app, loop, { tab: "experiments" }));
		};
		window.addEventListener("studio:wf-action", h);
		return () => window.removeEventListener("studio:wf-action", h);
	}, [app, loop, navigate]);

	// The run page's "Change this run" menu — the same RunContextMenu (and its
	// two-step confirm for Promote / Discard) the lineage tree uses, with the
	// observe items pointed at this page's own panes.
	const [runMenu, setRunMenu] = useState<{ x: number; y: number } | null>(null);
	useEffect(() => {
		if (!runMenu) return;
		const h = () => setRunMenu(null);
		const k = (e: KeyboardEvent) => { if (e.key === "Escape") setRunMenu(null); };
		window.addEventListener("click", h);
		window.addEventListener("keydown", k);
		return () => { window.removeEventListener("click", h); window.removeEventListener("keydown", k); };
	}, [runMenu]);
	const runPageActions: RunMenuActions = {
		app, loop,
		viewLog: (ts?: string) => navigate(runPath(app, loop, ts || overlayTs || "", { pane: "log" })),
		branchWithIntent: (ts: string, label: string) => setBranchFor({ ts, label }),
	};

	const appLabel = identity?.label || appTitle(app);
	const wfLabel = loopLabel(wf.name, loop);
	const selectedRow = (cycleList ?? []).find((c) => c.ts === overlayTs) ?? null;
	// Query every runs-table link carries, so filters survive picking a run.
	const carryQuery = { outcome: qOutcome || undefined, arm: qArm || undefined, sort: qSortAsc ? "asc" : undefined };
	// Tabs are addresses too. Runs keeps the page you are on (a run stays
	// selected); the others are views of the WORKFLOW, so they open on it.
	const tabHref = (t: WorkflowTab) => t === "runs"
		? (runIdParam ? runPath(app, loop, runIdParam, carryQuery) : workflowPath(app, loop, carryQuery))
		: workflowPath(app, loop, { tab: t });
	// Tabs answer questions this workflow actually has. "Study"/"Measurement"
	// and "Lineage" were shown on every workflow — mostly empty ("a straight
	// line"), and nobody could say what they were for. Now:
	//   Runs · Data                      always
	//   Experiment                       only when an experiment runs here
	//   Changes tried                    only when runs actually branched
	// The tab routes stay valid (old links, and ⋯ → "Start an experiment…"
	// opens ?tab=experiments to offer one) — only the tab bar hides them.
	const TABS: Array<{ key: WorkflowTab; label: string }> = [
		{ key: "runs", label: "Runs" },
		...(loopExp || qTab === "experiments" ? [{ key: "experiments" as const, label: loopExp ? "Experiment" : "Start an experiment" }] : []),
		...(branches || qTab === "lineage" ? [{ key: "lineage" as const, label: "Changes tried" }] : []),
		{ key: "data", label: "Data" },
	];

	// The canvas views pushed from the lineage tree / data rail (log, compare,
	// metrics, a case, a prompt, a memory bank). `base` is what shows when
	// nothing is pushed.
	const canvas = (base: React.ReactNode) => (
		logFocus ? (
			<TrajectoryLogView app={app} loop={loop} ts={version?.runTs || version?.cycleTs || anchorTs || undefined} onBack={backToTree} backLabel="Back" />
		) : promptFocus ? (
			<Suspense fallback={<div className="flex items-center gap-2 text-xs text-ink-600 p-4"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading prompt…</div>}>
				<EmbeddedPromptEditor app={app} name={promptFocus.name} onBack={backToTree} onChangedSource={onChanged} />
			</Suspense>
		) : memoryFocus ? (
			<Suspense fallback={<div className="flex items-center gap-2 text-xs text-ink-600 p-4"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading memories…</div>}>
				<EmbeddedAgentBank agentId={memoryFocus.agentId} onBack={backToTree} />
			</Suspense>
		) : caseDataFocus ? (
			<CaseContentViewer app={app} loop={loop} expId={loopExp?.id} caseId={caseDataFocus.id} caseLabel={caseDataFocus.label} atTs={version?.runTs || version?.cycleTs} onBack={backToTree} />
		) : metricsFocus ? (
			<MetricsView app={app} loop={loop} atTs={version?.runTs || version?.cycleTs} onBack={backToTree} />
		) : base
	);

	// Re-run… on a run opens IN that run's pane (Cancel returns to the run),
	// never as a popup over it (operator, 2026-11-28). Other entry points
	// (the chat's "plan", the graph's branch) have no pane and keep the popup.
	const rerunInPane = !!branchFor?.ts && branchFor.ts === overlayTs;
	const composerEl = branchFor ? (
		<NextRunComposer app={app} loop={loop} isExperiment={!!loopExp} fromTs={branchFor.ts} fromLabel={branchFor.label} schedule={schedSeed} inline={rerunInPane}
			onClose={() => setBranchFor(null)} onLaunched={() => { setOptimisticRun(true); window.setTimeout(() => setOptimisticRun(false), 120_000); }} onChanged={onChanged} />
	) : null;
	// ?live=1 (a running tile): the run may not be listed yet, or is listed a few seconds off; never "no run".
	const qLive = search.get("live") === "1";
	useEffect(() => {
		if (!qLive || !runIdParam || selectedRow || !cycleList) return;
		const near = liveRunNear(runIdParam, cycleList);
		if (near && near !== runIdParam) navigate(runPath(app, loop, near, { live: "1" }), { replace: true });
	}, [qLive, runIdParam, selectedRow, cycleList, app, loop, navigate]);
	const runIsMissing = !!runIdParam && missingRun === overlayTs && !selectedRow && !qLive;
	// A run in flight has no record yet, and lum.id answers an unknown run id with the workflow's latest run
	// (stamped with the asked id) — so never show a record under a run still in flight (2026-12-11).
	const inFlightSel = !!selectedRow?.in_flight || (qLive && !selectedRow);
	// The selected run — shared by the grid layout and the list layout.
	const runDetailEl = runIsMissing ? (
		<div role="status" className="rounded-xl border border-ink-200 bg-card px-5 py-6 text-center" data-run-missing>
			<p className="text-body font-medium text-ink-900">There&apos;s no run with the id <code className="font-mono text-meta">{runIdParam}</code> in {loopLabel("", loop)}.</p>
			<p className="mt-1 text-caption text-ink-600">It may have been mistyped, or it belongs to another workflow.</p>
			<div className="mt-3 flex justify-center gap-2 text-caption">
				<Link to={workflowPath(app, loop)} className="rounded-md border border-ink-200 px-3 py-1.5 text-ink-800 hover:bg-ink-50">See its runs</Link>
				{defaultRunTs && <Link to={runPath(app, loop, defaultRunTs)} className="rounded-md border border-ink-200 px-3 py-1.5 text-ink-800 hover:bg-ink-50">Open the latest run</Link>}
			</div>
		</div>
	) : rerunInPane ? composerEl : (
		<RunDetail app={app} loop={loop} runId={overlayTs} detail={canvasFor === overlayTs && !inFlightSel ? canvasCycle : null}
			loading={detailLoading} listRow={selectedRow} cycles={cycleList ?? []} liveHint={qLive}
			step={qStep} pane={qPane} compare={qCompare}
			onQuery={(p) => {
				// On the workflow page the run is implicit; any run-scoped
				// state makes it explicit, so the URL names the run it is about.
				if (!runIdParam && overlayTs) {
					const sp = new URLSearchParams(search);
					for (const [k, v] of Object.entries(p)) { if (v == null || v === "") sp.delete(k); else sp.set(k, v); }
					navigate(runPath(app, loop, overlayTs, Object.fromEntries(sp.entries())));
				} else patchQuery(p);
			}}
			onRerun={() => overlayTs && setBranchFor({ ts: overlayTs, label: `run ${runLocalTime(overlayTs)}` })}
			menu={(x, y) => window.setTimeout(() => setRunMenu({ x, y }), 0)}
			renderStages={(ts) => (
				<StageDetail app={app} loop={loop} stage={stageKey} initialTs={ts} onStageChange={setStageKey} q={stageQ} setQ={setStageQ} onClose={() => setStageKey("observe")} />
			)}
		/>
	);
	return (
		<ErrorBoundary resetKey={`${app}:${loop}`}>
		<div className="space-y-3 animate-in fade-in duration-300">
			{/* RUN CONTROLS — hoisted onto the workflow-selector line (top strip).
			    Three questions, one control each: when does it run (schedule chip),
			    run it now (or: it is running — for how long — Stop), and the app
			    menu (⋯, owned by apps.tsx) for everything else. The version dots,
			    "+N" and Pull/Publish icons that sat here are gone: the dots were an
			    unlabelled copy of the runs list and Pull/Publish already live in ⋯. */}
			{(() => {
				const controls = (
					<div className="flex items-center gap-1.5 flex-shrink-0">
						{runInputs.dialog}
						<ScheduleChip app={app} loop={loop} trigger={wf.trigger || loopHealth?.schedule || ""} enabled={enabled} onChanged={onChanged} />
						{running ? (
							<RunningNow startedSec={runningSince} typicalS={typicalS} busy={busy === "run"} onStop={stopRun}
								onOpen={() => window.dispatchEvent(new CustomEvent("studio:open-session", { detail: { app, loop, ts: "latest" } }))} />
						) : (
							<Popover open={confirmRun} onOpenChange={setConfirmRun}>
								<PopoverTrigger asChild>
									<button onClick={(e) => { if (press?.spends) return; e.preventDefault(); void runNow(); }} disabled={!!busy}
										title={press?.text ?? "Run this workflow now, as it is configured"} aria-label="Run now"
										className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 text-caption font-medium rounded-lg bg-gold-700 text-white hover:bg-gold-800 lumen-press disabled:opacity-50 transition-colors shadow-e1 flex-shrink-0">
										{busy === "run" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
										<span className="hidden sm:inline">Run now</span>
									</button>
								</PopoverTrigger>
								{press?.spends && (
									<PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] space-y-2 p-3" data-testid="run-now-cost">
										<p className={cn("text-caption", press.blocked ? "text-brick-700" : "text-ink-800")}>{press.text}</p>
										<div className="flex items-center gap-2">
											<button type="button" disabled={press.blocked || !!busy} onClick={() => { setConfirmRun(false); void runNow(); }}
												className="inline-flex items-center gap-1.5 h-7 px-2.5 text-caption font-medium rounded-lg bg-gold-700 text-white hover:bg-gold-800 disabled:opacity-50">
												<Play className="w-3.5 h-3.5" /> Run it
											</button>
											<button type="button" onClick={() => setConfirmRun(false)} className="h-7 px-2.5 text-caption rounded-lg border border-ink-200 bg-card hover:bg-ink-50">Cancel</button>
										</div>
									</PopoverContent>
								)}
							</Popover>
						)}
					</div>
				);
				return wfControlsTarget ? createPortal(controls, wfControlsTarget) : <div className="flex flex-wrap items-center gap-2">{controls}</div>;
			})()}

			{/* BREADCRUMB + TABS. The breadcrumb is real links — App › Workflow ›
			    Run — so the way back is visible on the page, not only in history. */}
			<div ref={headerRef} className="space-y-1.5">
				<div className="flex items-center gap-2 flex-wrap min-w-0">
					<nav aria-label="Breadcrumb" className="min-w-0">
						<ol className="flex items-center gap-1 text-caption text-ink-600 flex-wrap">
							<li><Link to={`/studio/apps/${encodeURIComponent(app)}`} className="hover:text-ink-900 hover:underline">{appLabel}</Link></li>
							<li aria-hidden><ChevronRight className="w-3 h-3" /></li>
							<li>
								<Link to={workflowPath(app, loop)} aria-current={runIdParam ? undefined : "page"}
									className={cn("hover:underline", runIdParam ? "hover:text-ink-900" : "text-ink-900 font-medium")}>{wfLabel}</Link>
							</li>
							{runIdParam && (
								<>
									<li aria-hidden><ChevronRight className="w-3 h-3" /></li>
									<li><Link to={runPath(app, loop, runIdParam)} aria-current="page" className="text-ink-900 font-medium hover:underline">Run {runLocalTime(runIdParam)}</Link></li>
								</>
							)}
						</ol>
					</nav>
					{statusChip}
				</div>
				<div role="tablist" aria-label="Workflow views" className="flex items-center gap-1 border-b border-ink-200">
					{TABS.map((t) => {
						const active = qTab === t.key;
						return (
							<Link key={t.key} to={tabHref(t.key)} role="tab" aria-selected={active}
								className={cn("px-2.5 py-1.5 text-caption -mb-px border-b-2 transition-colors",
									active ? "border-gold-500 text-ink-900 font-medium" : "border-transparent text-ink-600 hover:text-ink-800")}>
								{t.label}{t.key === "runs" && cycleList ? <span className="ml-1 text-nano text-ink-600 tabular-nums">{cycleList.length}</span> : null}
							</Link>
						);
					})}
				</div>
			</div>

			{/* ── RUNS (default) — master–detail: the runs table left, the selected
			    run's step timeline right, both above the fold at 1440×900. ── */}
			{/* RUNS — the history grid on top and the run below at full width
			    (answer · steps · what it produced), Novix's job page in Lumid's
			    terms. The filterable list is ?runs=list. */}
			{qTab === "runs" && !runsAsList && (
				<div className="space-y-3 min-w-0">
					<RunHistoryGrid app={app} loop={loop} cycles={cycleList ?? []} selectedId={overlayTs} onList={() => patchQuery({ runs: "list" })} />
					{runDetailEl}
				</div>
			)}
			{qTab === "runs" && runsAsList && (
				<button type="button" onClick={() => patchQuery({ runs: null })} className="text-micro text-ink-700 hover:text-ink-900 underline decoration-dotted">Show runs as a grid</button>
			)}
			{qTab === "runs" && runsAsList && (
				<div ref={fillRef} className="flex flex-wrap-reverse gap-3 items-end min-w-0">
					{/* wrap-REVERSE: side by side when both fit; when they cannot (a 1280px
				    screen with the chat rail open leaves ~576px), the RUN goes on top and
				    the table below — with plain wrap the whole runs table sat above the
				    run and its step output started ~1000px down (persona J8, 2026-09-29).
				    Under wrap-reverse the cross axis flips, so items-end aligns tops. */}
					<div className="flex-[0_0_320px] min-w-0 max-w-full 2xl:flex-[0_0_400px] flex flex-col" style={{ height: Math.min(fillH, 40 + 38 * Math.max(3, (cycleList?.length ?? 3)) + 40) }}>
						<RunsTable app={app} loop={loop} cycles={cycleList} scores={runScores} metricName={traj?.metric || wf.metric}
							scoresError={trajError} scoresLoading={traj === null && trajError === null}
							selectedId={overlayTs} outcome={qOutcome} arm={qArm} sortAsc={qSortAsc}
							onFilter={(p) => patchQuery(p)} carryQuery={carryQuery} />
					</div>
					{/* The table is a fixed 320px (400px on very wide screens) and the run
					    takes the rest: with both at flex-basis 350px the run's step output
					    sat in ~350px beside the chat rail. Below 700px they stack. */}
					<div className="flex-[1_1_380px] min-w-0">
						{runDetailEl}
					</div>
				</div>
			)}

			{/* ── EXPERIMENTS — the goal, the metric & arms this loop feeds, and
			    what it last produced. ── */}
			{qTab === "experiments" && (
				<div className="space-y-4">
					<GoalHeader goal={wf.goal} app={app} loop={loop} onSaved={onChanged} />
					{/* METRIC & ARMS, or the offer to create one. A loop with a metric and
					    a dataset is an experiment; its arms belong on the workflow that
					    owns them. Without one, promotion is offered here — that is where
					    "did this change help?" is asked. */}
					<section className="space-y-1.5">
						<div className="text-micro uppercase tracking-wide font-semibold text-ink-600">
							{loopExp ? "Experiment" : "Measurement"}
						</div>
						<Suspense fallback={null}>
							{loopExp
								? <ExperimentsPanel app={app} loop={loop} />
								: <PromoteToExperiment app={app} loop={loop} onCreated={() => loadLatestCycle(true)} />}
						</Suspense>
					</section>
					{/* OUTPUTS — what the loop last PRODUCED, at loop level. */}
					<OutputsTier
						files={Object.keys(cycleFiles).length ? cycleFiles : (dbOutputs ?? {})}
						ts={Object.keys(cycleFiles).length ? cycleTs : dbOutputTs}
						hasRuns={tenantHasRuns || dbOutputs != null}
					/>
				</div>
			)}

			{/* ── LINEAGE — the run tree, only when the loop actually branches. A
			    straight chain drawn as a graph was a v1…v22 column that said less
			    than the Runs table. ── */}
			{qTab === "lineage" && (
				traj === null ? (
					<div className="flex items-center gap-2 text-xs text-ink-600 p-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading the run tree…</div>
				) : !branches && compareSel.length < 2 && !logFocus && !metricsFocus ? (
					<div className="rounded-xl border border-dashed border-ink-200 bg-ink-50/60 px-4 py-6 text-caption text-ink-600">
						This workflow&apos;s runs form a straight line — see <Link to={tabHref("runs")} className="text-gold-700 hover:underline">Runs</Link>.
					</div>
				) : (
					<div ref={fillRef} style={{ height: fillH }} className="rounded-xl border border-ink-200 bg-card overflow-hidden relative min-w-0">
						{compareSel.length >= 1 && (
							<div className="absolute bottom-2 left-2 z-20 inline-flex items-center gap-2 text-micro rounded-full px-2.5 py-1 border bg-lagoon-50 border-lagoon-200 text-lagoon-700 shadow-sm">
								{compareSel.length === 1
									? "1 run picked — pick another run’s ⋯ → “Compare with…”"
									: <Link to={compareHref(app, { runs: compareSel.map((ts) => ({ loop, ts })) })} className="font-medium underline">Compare {compareSel.length} runs</Link>}
								<button onClick={() => setCompareSel([])} className="text-lagoon-600 hover:text-lagoon-800 underline">clear</button>
							</div>
						)}
						{canvas(
							<TrajectoryGraph app={app} loop={loop} definition={definition} onSelectVersion={pinVersion} running={running}
								mode="improve"
								onShowLog={(ts) => openLog({ runTs: ts, cycleTs: ts, label: cycleDate(ts) || ts })}
								actions={menuActions}
								outcomes={runOutcomes} selectTs={overlayTs}
								selectedForCompare={compareSel} onToggleCompare={toggleCompare} />,
						)}
					</div>
				)
			)}

			{/* ── DATA — what this workflow reads, and the eval-set it's scored on.
			    2026-12-03 (operator: "the data page … is not useful"). It used to be a
			    permanent two-pane rail: a Data|Memory tab strip, a version bar, and a
			    case browser whose right-hand pane was empty until you clicked something
			    ("Pick a case … to open it here") — four pieces of chrome around a
			    workflow that, in the common case, mounts one static dataset and no
			    casebook at all. Now it is ONE column that leads with what the run
			    actually touched (its dataset, its warehouse tables) and shows the
			    casebook only where there is one. Memory banks and prompts are a
			    separate, quieter line — they are not "data" and they lived behind a tab
			    nobody could tell apart from the Data tab. ── */}
			{qTab === "data" && (
				// No measured fill height here: the old rail drew two panes that had to
				// agree on a height (`fillH`, still used by the runs tab), and reusing it
				// left a 480 px block of blank scroll under a two-row tab.
				<div className="min-w-0 w-full overflow-y-auto">
					{/* Two columns on a wide screen — what it reads beside what it's scored
					    on — and one under 1024 px, where two 400 px columns would be a
					    squeeze. Each column is its own scroll-free stack. */}
					<div className="grid gap-4 lg:grid-cols-2 items-start">
						{/* 1 · The data it reads: the mounted dataset, versioned. */}
						<section className="space-y-2">
							<h3 className="eyebrow">What it reads</h3>
							<DatasetVersionBar datasets={wf.datasets_detail} scopeTo={wf.dataset_id} fallbackRefs={(definition?.datasets?.length ? definition.datasets : wf.datasets) || []} />
							<Suspense fallback={null}>
								<WarehouseActivity what="workflow" loadKey={`${app}:${loop}`} load={() => appActivityAcrossLakes(app, loop)} />
							</Suspense>
						</section>
						{/* 2 · The eval-set it's scored on, where the workflow has a casebook.
						    A case opens in place under its row instead of filling a second
						    empty pane that said "pick a case" before you had picked one. */}
						<section className="space-y-2">
							<h3 className="eyebrow">What it's scored on</h3>
							<Suspense fallback={<div className="flex items-center gap-2 text-xs text-ink-600 p-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading data…</div>}>
								<CasebookPanel app={app} loop={loop} atTs={version?.runTs || version?.cycleTs}
									onSelectCase={(c) => openCaseData(c)} selectedCaseId={caseFocus?.id || caseDataFocus?.id}
									onViewData={(c) => openCaseData(c)}
									onContextMenuCase={(c, e) => { e.preventDefault(); setCaseMenu({ x: e.clientX, y: e.clientY, target: { kind: "case", caseId: c.id, label: c.label } }); }}
									showMetrics={false} />
							</Suspense>
							{caseDataFocus && (
								<div className="rounded-xl border border-ink-200 bg-card p-3">
									<CaseContentViewer app={app} loop={loop} expId={loopExp?.id} caseId={caseDataFocus.id} caseLabel={caseDataFocus.label}
										atTs={version?.runTs || version?.cycleTs} onBack={backToTree} />
								</div>
							)}
						</section>
						{/* 3 · What the workflow remembers: memory banks + prompts, kept but
						    never in the way. Spans both columns: it is about the workflow,
						    not about either of the two things above it. */}
						<details className="rounded-xl border border-ink-200 bg-card px-3 py-2 lg:col-span-2">
							<summary className="cursor-pointer text-caption font-medium text-ink-800">Memory banks and prompts</summary>
							<div className="space-y-3 pt-2">
								<Foldable title="Memory banks" defaultOpen>
									<AgentsRailContent agents={wf.memory_agents || []} onOpenAgent={openAgent} selectedAgent={memoryFocus?.agentId} hideHeader />
								</Foldable>
								<Foldable title="Prompts" defaultOpen>
									<PromptsTuneCard app={app} onOpenPrompt={openPrompt} selectedPrompt={promptFocus?.name} />
								</Foldable>
								<Link to={`/studio/a/${encodeURIComponent(app)}/config`} className="block text-micro text-gold-700 hover:underline">Open app config (xpcloud.yaml) →</Link>
							</div>
						</details>
					</div>
				</div>
			)}
			{/* A sub-view (a case opened, a prompt, a memory bank, metrics) is the
			    whole tab: it replaces the one-column Data view rather than filling a
			    second pane beside it. */}
			{qTab === "data" && (logFocus || promptFocus || memoryFocus || caseDataFocus || metricsFocus) && (
				<div className="min-w-0 w-full rounded-xl border border-ink-200 bg-card p-3">
					{canvas(null)}
				</div>
			)}

			{/* The visible ⋯ / right-click menu for a casebook case row. */}
			{caseMenu && createPortal(
				<RunContextMenu
					x={caseMenu.x} y={caseMenu.y} target={caseMenu.target} actions={menuActions}
					selectedForCompare={compareSel} onToggleCompare={toggleCompare}
					onClose={() => setCaseMenu(null)}
				/>,
				document.body,
			)}
			{/* "Change this run" on the run page. */}
			{runMenu && overlayTs && createPortal(
				<RunContextMenu
					x={runMenu.x} y={runMenu.y}
					target={{ kind: "run", ts: overlayTs, label: `Run ${runLocalTime(overlayTs)}` }}
					actions={runPageActions}
					selectedForCompare={compareSel} onToggleCompare={toggleCompare}
					onClose={() => setRunMenu(null)}
					onAfterRuntimeOp={() => loadLatestCycle(true)}
					mode="page"
				/>,
				document.body,
			)}

			{/* WS-5 — branch-with-intention dialog (also the run page's Re-run…). */}
			{branchFor && !rerunInPane && composerEl}

		</div>
		</ErrorBoundary>
	);
}

// Per-stage one-liners for the clickable orbit drill-down.
const STAGE_INFO: Record<LoopStageKey, { label: string; role: string }> = {
	observe: { label: "Observe", role: "what the workflow sensed at the start of this run" },
	hypothesize: { label: "Hypothesize", role: "the plan it formed from what it observed" },
	act: { label: "Act", role: "what it did — and what it held for your approval" },
	analyze: { label: "Analyze", role: "how it's performing over time" },
	learn: { label: "Learn", role: "what it banked to do better next run" },
};

// Stage drill-down + free-text query, opened by clicking an orbit node.
// snake_case goal slugs ("maximize_paper_realized_alpha") → readable prose.
function humanizeGoal(s: string): string {
	const t = s.replace(/_/g, " ").trim();
	return t ? t[0].toUpperCase() + t.slice(1) : t;
}

// (Goal-box KPIs removed — metrics live in the run tree / Metrics view, not the
// goal box. The goal box now shows only the objective + the run-state chip.)

// Foldable — a collapsible section (chevron + title) used inside the Agents tab
// so Memory banks / Prompts can be folded away.
function Foldable({ title, defaultOpen, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
	const [open, setOpen] = useState(defaultOpen ?? true);
	return (
		<div>
			<button type="button" onClick={() => setOpen((o) => !o)}
				className="w-full flex items-center gap-1 text-micro uppercase tracking-wide text-ink-600 font-semibold py-1 hover:text-ink-600 transition-colors">
				<ChevronDown className={cn("w-3 h-3 transition-transform", !open && "-rotate-90")} /> {title}
			</button>
			{open && <div>{children}</div>}
		</div>
	);
}

// AssetVersionRow — the SHARED git card used by BOTH the dataset and the agent
// version bars, so they are layout-identical: [git] · label · name(link) ·
// version chip (rendered verbatim — caller formats the prefix). `asOf` shows a
// small muted "as of …" hint. No action button (publish lives in the app toolbar).
function AssetVersionRow({ label, name, href, version, title, asOf }: {
	label: string; name: string; href?: string; version?: string; title?: string; asOf?: string;
}) {
	return (
		<div title={title} className="flex items-center gap-2 flex-wrap rounded-xl border border-ink-200 bg-card px-3 py-2">
			<GitBranch className="w-3.5 h-3.5 text-ink-600 flex-shrink-0" />
			<span className="text-caption text-ink-600">{label}</span>
			{href ? (
				<a href={href} target="_blank" rel="noreferrer" className="text-caption font-mono font-semibold text-gold-700 hover:underline truncate max-w-[12rem]" title={name}>{name}</a>
			) : (
				<span className="text-caption font-mono font-semibold text-ink-800 truncate max-w-[12rem]" title={name}>{name}</span>
			)}
			{version ? (
				<span className="text-micro uppercase tracking-wide rounded-full px-1.5 py-0.5 border text-ink-600 bg-card border-ink-200 font-mono">{version}</span>
			) : (
				<span className="text-micro uppercase tracking-wide rounded-full px-1.5 py-0.5 border text-ink-600 bg-ink-50 border-ink-200">versioned</span>
			)}
			{asOf && <span className="ml-auto text-micro text-ink-600 truncate" title={`as of ${asOf}`}>as of {asOf}</span>}
		</div>
	);
}

// DatasetVersionBar — the Data tab's version header. Each mounted dataset is its
// OWN independently-versioned xpio dataset repo (distinct from the agent repo),
// so show repo + version with a link out. Falls back to listing loop-level
// dataset refs when the app declares no top-level dataset repos.
//
// `scopeTo` narrows the app's mounted repos to the ONE this loop actually runs
// over. `datasets_detail` is app-level — every repo the bundle mounts — so the
// backtest loop advertised both `tape_covered_v1` (its own subject set) and
// `musk_tweets_v1` (kol_strategy's), on the one panel built to say what a run
// was measured over. If the named dataset isn't among the mounted repos we show
// them all rather than nothing: an unmatched id means the mount list is the
// better answer, not that there is no data.
function DatasetVersionBar({ datasets, fallbackRefs, scopeTo }: { datasets?: MeDatasetRef[]; fallbackRefs?: string[]; scopeTo?: string }) {
	const all = (datasets || []).filter((d) => d.repo || d.id || d.table);
	const scoped = scopeTo
		? all.filter((d) => {
			const repo = d.repo || d.id || "";
			return repo === scopeTo || repo.split("/").pop() === scopeTo || d.id === scopeTo;
		})
		: [];
	const list = scoped.length > 0 ? scoped : all;
	if (list.length === 0) {
		const refs = (fallbackRefs || []).filter(Boolean);
		if (refs.length === 0) {
			return <div className="rounded-xl border border-ink-200 bg-card px-3 py-2 text-micro text-ink-600">No mounted dataset repo — this workflow reads live / external data.</div>;
		}
		return (
			<div className="rounded-xl border border-ink-200 bg-card px-3 py-2">
				<div className="flex items-center gap-1.5 text-caption text-ink-600"><Database className="w-3.5 h-3.5 text-ink-600" /> Data sources</div>
				<div className="flex flex-wrap gap-1.5 mt-1.5">
					{refs.map((d) => (<span key={d} className="text-micro text-ink-600 bg-ink-50 border border-ink-200 rounded px-1.5 py-0.5 font-mono truncate max-w-[12rem]" title={d}>{d}</span>))}
				</div>
			</div>
		);
	}
	return (
		<div className="space-y-1">
			{list.map((d, i) => {
				if (d.table) {
					return <AssetVersionRow key={i} label="Table" name={d.table} title={`A Data Warehouse table it reads: ${d.table}`} />;
				}
				const repo = d.repo || d.id || "";
				const name = repo.split("/").pop() || repo;
				return (
					<AssetVersionRow key={i} label="Dataset" name={name}
						href={d.repo ? `https://xp.io/${d.repo}` : undefined} version={d.version ? `v${d.version}` : undefined} title={`Dataset repo: ${repo}`} />
				);
			})}
		</div>
	);
}

// AgentsRailContent — the app's knowledge agents (memory banks), now living in
// the assets rail. Each bank is git-backed + cloud-synced; click to browse it.
function AgentsRailContent({ agents, onOpenAgent, selectedAgent, hideHeader }: {
	agents: string[];
	// When provided, a bank opens IN the right canvas (toggle) instead of
	// navigating to /studio/knowledge/:agent.
	onOpenAgent?: (agentId: string) => void;
	selectedAgent?: string;
	// Suppress the internal "Memory banks" label when a Foldable already titles it.
	hideHeader?: boolean;
}) {
	if (!agents.length) return <div className="text-micro text-ink-600 italic py-1">No memories configured.</div>;
	return (
		<div className="space-y-1 pt-1">
			{!hideHeader && <div className="text-micro uppercase tracking-wide text-ink-600 font-semibold mb-1">Memory banks</div>}
			{agents.map((a) => {
				// No per-row "versioned" pill — the top bar owns versioning for the
				// whole bundle; per-row badges are reserved for provenance.
				const inner = <><Brain className="w-3.5 h-3.5 text-ink-600 flex-shrink-0" /> <span className="truncate">{a}</span></>;
				return onOpenAgent ? (
					<button key={a} type="button" onClick={() => onOpenAgent(a)}
						title={selectedAgent === a ? "Click to close" : `Browse the "${a}" memory bank`}
						className={cn("w-full flex items-center gap-1.5 text-caption text-left rounded px-1 -mx-1 transition-colors",
							selectedAgent === a ? "text-gold-800 bg-gold-50" : "text-ink-600 hover:text-gold-700 hover:bg-gold-50/40")}>
						{inner}
					</button>
				) : (
					<Link key={a} to={`/studio/knowledge/${encodeURIComponent(a)}`}
						title={`Browse the "${a}" memory bank`}
						className="flex items-center gap-1.5 text-caption text-ink-600 hover:text-gold-700 transition-colors">
						{inner}
					</Link>
				);
			})}
		</div>
	);
}

// TuneVersionBar — the Agent tab's git card: the AGENT repo (the app itself,
// kind: agent) with its version. Same layout as the dataset card (AssetVersionRow):
// label · name(link) · version chip, no button. Publish lives in the app toolbar.
function TuneVersionBar({ app, identity, repo, selectedAgentVersion, restingAgentVersion, asOf }: {
	app: string; identity?: AppIdentity; repo?: string;
	// When a run-tree node is selected, show THAT node's (fixed) agent version;
	// at rest show the agent's CURRENT version (latest bank state) — same scale as
	// the node chips. App semver is only a last-resort fallback. Agent evolves.
	selectedAgentVersion?: string; restingAgentVersion?: string; asOf?: string;
}) {
	const version = selectedAgentVersion || restingAgentVersion || (identity?.version ? `v${identity.version}` : undefined);
	return (
		<AssetVersionRow label="App" name={app}
			href={repo ? `https://xp.io/${repo}` : undefined}
			version={version}
			asOf={selectedAgentVersion ? asOf : undefined}
			title={selectedAgentVersion
				? "The app at the selected run — what it had learned and kept by then."
				: "The app's repo — its memory and prompts, versioned in xp.io."} />
	);
}

// PromptsTuneCard — the discoverable entry to the agent prompts (Tune). Shows
// the analyst & judge prompts this app runs on, grouped, with a local/shared
// tag each, so it's self-evident WHERE the agent instructions live and that
// they're editable. The whole card links to the full prompt editor.
function PromptsTuneCard({ app, onOpenPrompt, selectedPrompt }: {
	app: string;
	// When provided, a prompt row opens IN the panel's right canvas (view-stack
	// push) instead of navigating to the full /prompts route.
	onOpenPrompt?: (name: string, label: string) => void;
	selectedPrompt?: string;
}) {
	const [prompts, setPrompts] = useState<{ name: string; source?: string; editable?: boolean }[] | null>(null);
	const [err, setErr] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		me.appPrompts(app)
			.then((r) => { if (live) setPrompts(r.prompts || []); })
			.catch((e) => { if (live) setErr(e instanceof MeApiError ? e.message : String(e)); });
		return () => { live = false; };
	}, [app]);

	const pretty = (n: string) => n.replace(/\.md$/, "").replace(/^analyst_skill_/, "").replace(/^analyst_/, "").replace(/^judge_/, "").replace(/_/g, " ").trim() || n;
	const isLocal = (s?: string) => (s || "").startsWith("local");
	const groupRow = (title: string, Icon: typeof FileText, items: { name: string; source?: string }[]) => (
		<div className="min-w-0">
			<div className="flex items-center gap-1.5 text-micro font-semibold uppercase tracking-wide text-ink-600 mb-1">
				<Icon className="w-3.5 h-3.5 text-gold-600" /> {title} <span className="text-ink-600 font-normal normal-case">· {items.length}</span>
			</div>
			<div className="space-y-0.5">
				{items.map((p) => {
					const label = pretty(p.name);
					const badge = (
						<span className={cn("ml-auto flex-shrink-0 text-nano uppercase tracking-wide rounded-full px-1.5 py-0.5 border",
							isLocal(p.source) ? "text-gold-700 bg-gold-50 border-gold-200" : "text-ink-600 bg-ink-50 border-ink-200")}
							title={isLocal(p.source) ? "local override — editable in your bundle" : "shared (read-only) — editing creates a local override"}>
							{isLocal(p.source) ? "local" : "shared"}
						</span>
					);
					// In-panel: open the editor in the right canvas (no navigation).
					return onOpenPrompt ? (
						<button key={p.name} type="button" onClick={() => onOpenPrompt(p.name, label)}
							title={selectedPrompt === p.name ? "Click to close" : "Open prompt"}
							className={cn("w-full flex items-center gap-1.5 text-caption text-left rounded px-1 -mx-1 transition-colors",
								selectedPrompt === p.name ? "text-gold-800 bg-gold-50" : "text-ink-600 hover:text-gold-700 hover:bg-gold-50/40")}>
							<span className="truncate">{label}</span>
							{badge}
						</button>
					) : (
						<Link key={p.name} to={`/studio/a/${encodeURIComponent(app)}/prompts?p=${encodeURIComponent(p.name)}`}
							className="flex items-center gap-1.5 text-caption text-ink-600 hover:text-gold-700 transition-colors group">
							<span className="truncate">{label}</span>
							{badge}
						</Link>
					);
				})}
				{items.length === 0 && <div className="text-micro text-ink-600 italic">none</div>}
			</div>
		</div>
	);

	const analyst = (prompts || []).filter((p) => p.name.startsWith("analyst"));
	const judge = (prompts || []).filter((p) => p.name.startsWith("judge"));
	const other = (prompts || []).filter((p) => !p.name.startsWith("analyst") && !p.name.startsWith("judge"));

	// Bare content (no own card/title) — it lives inside the rail's "Prompts &
	// tuning" group, which already titles + boxes it.
	return (
		<div className="pt-1">
			{err ? (
				<div className="text-caption text-brick-600">Couldn't load prompts: {err}</div>
			) : prompts === null ? (
				<div className="flex items-center gap-2 text-xs text-ink-600"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading prompts…</div>
			) : prompts.length === 0 ? (
				<div className="text-caption text-ink-600 italic">This app declares no editable prompts.</div>
			) : (
				<div className="space-y-3">
					{groupRow("Analyst", Brain, analyst)}
					{groupRow("Judge", Scale, judge)}
					{other.length > 0 && groupRow("Other", FileText, other)}
					<Link to={`/studio/a/${encodeURIComponent(app)}/prompts`} className="block text-micro text-gold-700 hover:underline">Open full prompt editor →</Link>
				</div>
			)}
		</div>
	);
}

// GoalHeader — the loop's objective as a full-width bar near the top of the
// panel (per workflow). Trends were removed per request; the goal text + live
// KPI chips show inline, editing happens in a popover (pencil). Saving PATCHes
// the goal into the tenant's .user-overrides.yaml (merged over the declared
// xpcloud.yaml goal).
function GoalHeader({ goal, app, loop, onSaved }: { goal?: { primary: string; tracked?: string[] }; app?: string; loop?: string; onSaved?: () => void }) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState(goal?.primary || "");
	const [saving, setSaving] = useState(false);
	// Optimistic value shown immediately after save, until the parent refetch
	// lands the new goal on the `goal` prop (avoids a flash of the old goal).
	const [optimistic, setOptimistic] = useState<string | null>(null);
	const shown = optimistic ?? goal?.primary;
	// Re-seed the draft + clear the optimistic value when the persisted goal
	// changes (poll/refresh) and the editor is closed.
	useEffect(() => { if (!open) { setDraft(goal?.primary || ""); setOptimistic(null); } }, [goal?.primary, open]);

	const save = async () => {
		if (!app || !loop) return;
		setSaving(true);
		try {
			const next = draft.trim();
			await patchLoopApplied(app, loop, { goal: next });
			setOptimistic(next);
			toast.success(next ? "Goal updated" : "Goal cleared");
			setOpen(false);
			onSaved?.();
		} catch (e) {
			toast.error(`Failed: ${e instanceof MeApiError ? e.message : String(e)}`);
		} finally { setSaving(false); }
	};

	const editor = (
		<PopoverContent align="end" className="w-80 space-y-2">
			<div className="text-micro uppercase tracking-wide text-gold-700/70 font-semibold">Goal</div>
			<textarea
				value={draft}
				onChange={(e) => setDraft(e.target.value)}
				rows={3}
				autoFocus
				maxLength={280}
				placeholder="What is this workflow trying to achieve?"
				onKeyDown={(e) => {
					if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
					if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
				}}
				className="w-full text-meta text-ink-800 leading-snug rounded-lg border border-gold-200 bg-card px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-gold-300 resize-none"
			/>
			<div className="flex items-center gap-2">
				<button type="button" onClick={save} disabled={saving}
					className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-gold-700 text-white hover:bg-gold-800 disabled:opacity-50">
					{saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />} Save
				</button>
				<button type="button" onClick={() => setOpen(false)} disabled={saving}
					className="px-2.5 py-1 text-xs rounded-lg border border-ink-200 bg-card hover:bg-ink-50 disabled:opacity-50">Cancel</button>
				<span className="text-micro text-ink-600 hidden sm:inline">⌘↵ to save</span>
			</div>
		</PopoverContent>
	);

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<div className="rounded-xl border border-gold-200/70 bg-gradient-to-br from-gold-50/80 to-white px-3 py-2.5 flex items-center gap-2 flex-wrap">
				<Target className="w-4 h-4 text-gold-600 flex-shrink-0" />
				<span className="text-micro uppercase tracking-wide text-gold-700/70 font-semibold flex-shrink-0" title={(goal?.tracked || []).join(" · ")}>Aiming for</span>
				{shown ? (
					<>
						<PopoverTrigger asChild>
							<button type="button" title="Edit goal" className="text-meta text-ink-800 font-medium leading-snug text-left hover:text-gold-800 transition-colors">{humanizeGoal(shown)}</button>
						</PopoverTrigger>
						<PopoverTrigger asChild>
							<button type="button" title="Edit goal" className="text-gold-700/50 hover:text-gold-700 transition-colors flex-shrink-0">
								<Pencil className="w-3 h-3" />
							</button>
						</PopoverTrigger>
					</>
				) : (
					<PopoverTrigger asChild>
						<button type="button" className="text-meta text-gold-700/80 hover:text-gold-700 font-medium transition-colors flex-shrink-0 min-h-[24px] inline-flex items-center">+ Say what this should achieve</button>
					</PopoverTrigger>
				)}
			</div>
			{editor}
		</Popover>
	);
}

// dir-id "20260603T060039Z" → readable local time
function cycleDate(ts?: string): string {
	if (!ts) return "";
	const m = ts.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
	if (!m) return ts;
	return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]))
		.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function fmtVal(v: unknown): string {
	if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(+v.toFixed(4));
	if (typeof v === "boolean") return v ? "yes" : "no";
	if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? "" : "s"}`;
	if (v && typeof v === "object") return JSON.stringify(v).slice(0, 80);
	return String(v).slice(0, 100);
}

// Compact key:value card for a plain object (one level; nested → JSON snippet).
// OutputsTier — the latest run's final artifact, at loop level.
//
// `result` / `results` is the same key StageBody renders per-stage; hoisting it
// here answers "what did this produce?" without a three-click drill. The run
// timestamp is shown next to it on purpose: an output with no date reads as
// current, and this one can be arbitrarily old if the loop has not run.
function OutputsTier({ files, ts, hasRuns }:
	{ files: Record<string, unknown>; ts: string | null; hasRuns: boolean }) {
	const result = (files?.result ?? files?.results) as unknown;
	// Render whatever the run ACTUALLY produced, not a fixed wish-list.
	// Measured 2026-09-13 across every cycle dir in the estate: the only
	// sidecars anyone writes are observations.json and proposal.json — 344 of
	// each, and zero result.json. A hardcoded list of result/report/verdict/
	// scorecard/analysis/summary_md therefore declared "no result artifact" for
	// every app that has ever run, while the artifact sat right there. The
	// preferred keys stay FIRST so the common case reads the same; anything
	// else the cycle wrote follows, instead of being silently dropped.
	const preferred = ["report", "verdict", "scorecard", "analysis", "summary_md"];
	const extras: Array<[string, unknown]> = [];
	for (const k of preferred) {
		if (files?.[k] != null) extras.push([k, files[k]]);
	}
	for (const k of Object.keys(files ?? {})) {
		if (k === "result" || k === "results" || preferred.includes(k)) continue;
		if (files[k] != null) extras.push([k, files[k]]);
	}
	const empty = result == null && extras.length === 0;
	return (
		<section className="space-y-1.5">
			<div className="flex items-baseline gap-2">
				<div className="text-micro uppercase tracking-wide font-semibold text-ink-600">Outputs</div>
				{ts && <span className="text-nano text-ink-600" title="the run this output came from">from run {ts}</span>}
			</div>
			{empty ? (
				<div className="text-micro text-ink-600 rounded-lg border border-ink-200 bg-ink-50/60 px-3 py-2">
					{hasRuns
						? "This workflow's last run saved no result file. Open a run to see what each step did."
						: "No runs yet — run the workflow and its output appears here."}
				</div>
			) : (
				<div className="space-y-2">
					{result != null && <KVCard title="Result" obj={result} />}
					{extras.map(([k, v]) => <KVCard key={k} title={k} obj={v} />)}
				</div>
			)}
		</section>
	);
}

function KVCard({ title, obj }: { title: string; obj: unknown }) {
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
	const entries = Object.entries(obj as Record<string, unknown>)
		.filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
		.slice(0, 10);
	if (!entries.length) return null;
	return (
		<div className="rounded-lg bg-card border border-ink-200/70 p-2">
			<div className="text-micro uppercase tracking-wide text-ink-600 font-semibold mb-1">{title}</div>
			<div className="space-y-0.5">
				{entries.map(([k, v]) => (
					<div key={k} className="flex gap-2 text-micro">
						<span className="text-ink-600 flex-shrink-0">{k.replace(/_/g, " ")}</span>
						<span className="text-ink-700 font-mono truncate ml-auto text-right" title={typeof v === "object" ? JSON.stringify(v) : String(v)}>{fmtVal(v)}</span>
					</div>
				))}
			</div>
		</div>
	);
}

function StageNote({ tone, children }: { tone: "ok" | "hold"; children: React.ReactNode }) {
	return <div className={cn("text-micro leading-snug", tone === "ok" ? "text-gold-700" : "text-gold-700")}>{children}</div>;
}

function StageProse({ label, text }: { label: string; text: string }) {
	return (
		<div>
			<div className="text-micro uppercase tracking-wide text-ink-600 font-semibold mb-0.5">{label}</div>
			<div className="text-micro text-ink-700 leading-snug whitespace-pre-wrap">{text.slice(0, 600)}</div>
		</div>
	);
}

// StageBody — the real artifact for one stage of one cycle. Pulls from the
// cycle summary (cycle.json), the sidecar files (observations/proposal/…),
// and any per-stage steps.
function StageBody({ stage, detail }: { stage: LoopStageKey; detail: MeCycleDetail }) {
	/* eslint-disable @typescript-eslint/no-explicit-any */
	const s: any = detail.summary || {};
	const files: any = detail.files || {};
	const steps = (detail.steps || []).filter((st) => st.stage === stage);
	const blocks: React.ReactNode[] = [];

	switch (stage) {
		case "observe":
			if (files.observations) blocks.push(<KVCard key="o" title="What it sensed" obj={files.observations} />);
			if (s.observe_gate) blocks.push(<StageNote key="g" tone={s.observe_gate.passed ? "ok" : "hold"}>{s.observe_gate.passed ? "Proceeded" : "Held"} — {s.observe_gate.reason || "evaluated the latest signals"}</StageNote>);
			if (Array.isArray(s.observe_keys) && s.observe_keys.length)
				blocks.push(<div key="k" className="flex flex-wrap gap-1">{s.observe_keys.slice(0, 12).map((it: unknown, i: number) => <span key={i} className="text-micro text-ink-600 bg-card border border-ink-200 rounded-full px-1.5 py-0.5">{String(it)}</span>)}</div>);
			break;
		case "hypothesize": {
			if (files.proposal) {
				const p = files.proposal;
				if (p.config) blocks.push(<KVCard key="c" title="Proposed configuration" obj={p.config} />);
				if (p.reasoning) blocks.push(<StageProse key="r" label="Reasoning" text={String(p.reasoning)} />);
				if (!p.config && !p.reasoning) blocks.push(<KVCard key="p" title="Proposal" obj={p} />);
			}
			const decs: any[] = Array.isArray(s.decisions) ? s.decisions : [];
			const prop = decs.map((d) => d?.proposal).find((p) => p?.symbol);
			if (prop) {
				blocks.push(<KVCard key="d" title="Proposed trade" obj={prop} />);
				if (prop.reasoning) blocks.push(<StageProse key="dr" label="Reasoning" text={String(prop.reasoning)} />);
			}
			break;
		}
		case "act": {
			const rq: any[] = Array.isArray(s.review_queue) ? s.review_queue : [];
			if (rq.length) blocks.push(<StageNote key="rq" tone="hold">{rq.length} action{rq.length === 1 ? "" : "s"} held for your approval.</StageNote>);
			if (files.result || files.results) blocks.push(<KVCard key="res" title="Result" obj={files.result || files.results} />);
			break;
		}
		case "analyze":
			if (s.metrics) blocks.push(<KVCard key="m" title="Metrics" obj={s.metrics} />);
			if (files.patterns) blocks.push(<KVCard key="pat" title="Patterns" obj={files.patterns} />);
			if (files.analysis) blocks.push(<KVCard key="an" title="Analysis" obj={files.analysis} />);
			break;
		case "learn": {
			const offers: any[] = Array.isArray(s.offers) ? s.offers : [];
			if (offers.length) blocks.push(<div key="of" className="space-y-0.5">{offers.slice(0, 4).map((o, i) => <div key={i} className="text-micro text-ink-700 flex gap-1"><span className="text-plum-600">•</span><span title={o.detail}>{o.title}</span></div>)}</div>);
			const pushed = s.auto_publish?.memories ? Object.values(s.auto_publish.memories as Record<string, { pushed?: number }>).reduce((n, v) => n + (v?.pushed || 0), 0) : 0;
			if (pushed > 0) blocks.push(<StageNote key="mp" tone="ok">Compounded {pushed} new memor{pushed === 1 ? "y" : "ies"} into your knowledge graph.</StageNote>);
			if (files.improvement?.mutations_proposed) blocks.push(<StageNote key="imp" tone="ok">Proposed a self-improvement{Array.isArray(files.improvement.mutates) ? ` to its ${files.improvement.mutates.join(", ")} logic` : ""} — queued as a PR.</StageNote>);
			if (!offers.length && !pushed && !files.improvement?.mutations_proposed)
				blocks.push(<div key="lk" className="text-micro text-ink-600">Nothing new to bank this run. It compounds into your <Link to="/studio/knowledge" className="text-gold-700 hover:underline">knowledge</Link> as it learns.</div>);
			break;
		}
	}

	if (steps.length) blocks.push(
		<ul key="steps" className="space-y-1 pt-0.5">
			{steps.map((st) => (
				<li key={st.step_id} className="text-micro flex items-start gap-1.5">
					<span className={cn("mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0", st.ok === false ? "bg-brick-500" : "bg-gold-400")} />
					<span className="text-ink-600"><span className="font-medium text-ink-700">{st.skill || st.step_id}</span>{st.output_summary ? ` — ${st.output_summary}` : ""}{st.error ? ` · ${st.error.split("\n")[0]}` : ""}</span>
				</li>
			))}
		</ul>,
	);

	if (!blocks.length) {
		// "Nothing recorded" and "could not be read" mean opposite things: one
		// is the run's answer, the other is ours. identity says which in
		// `unavailable` (me_cycle_read_intent.go) — render it, not the former.
		if (detail.unavailable && !(detail.steps || []).length)
			return <div className="text-micro text-ember-700" role="status" title={detail.unavailable}>{detail.unavailable}</div>;
		return <div className="text-micro text-ink-600 italic">{STAGE_INFO[stage].role} — nothing recorded for this stage in this run.</div>;
	}
	return <div className="space-y-2">{blocks}</div>;
}

// RunFlow — n8n-style read-only node chain of the run's ACTUAL steps.
// Each node = one executed step (skill), colored by outcome, connected
// left-to-right; clicking a node jumps the inspector to that step's stage.
// Runs without step records (some Pattern-B verbs) fall back to the
// 5-stage chip switcher rendered by the caller.
function RunFlow({ steps, active, onPick }: {
	steps: Array<{ step_id?: string; skill?: string; stage?: string; ok?: boolean; duration_s?: number }>;
	active: LoopStageKey;
	onPick?: (k: LoopStageKey) => void;
}) {
	if (!steps.length) return null;
	return (
		<div className="overflow-x-auto pb-1 -mx-1 px-1">
			<div className="flex items-center w-max min-w-full py-1.5">
				{steps.map((st, i) => {
					const stg = (st.stage || "") as LoopStageKey;
					const isActive = stg === active;
					const tone = st.ok === false
						? "border-brick-300 bg-brick-50 text-brick-700"
						: "border-gold-200 bg-card text-ink-700";
					return (
						<div key={`${st.step_id || st.skill || i}`} className="flex items-center">
							{i > 0 && <span className={cn("h-px w-5 flex-shrink-0", st.ok === false ? "bg-brick-200" : "bg-ink-200")} />}
							<button
								type="button"
								onClick={() => stg && onPick?.(stg)}
								title={`${st.skill || st.step_id}${typeof st.duration_s === "number" ? ` · ${Math.round(st.duration_s)}s` : ""}${st.ok === false ? " · failed" : ""}`}
								className={cn(
									"flex-shrink-0 rounded-lg border px-2 py-1 text-micro leading-tight max-w-[110px] truncate transition-colors",
									tone,
									isActive && "ring-2 ring-gold-400/60",
									!stg && "cursor-default",
								)}
							>
								<span className={cn("inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle", st.ok === false ? "bg-brick-500" : "bg-gold-400")} />
								{st.skill || st.step_id || `step ${i + 1}`}
							</button>
						</div>
					);
				})}
			</div>
		</div>
	);
}

function StageDetail({
	app, loop, stage, q, setQ, onClose, initialTs, onStageChange,
}: {
	app: string; loop: string; stage: LoopStageKey;
	q: string; setQ: (v: string) => void; onClose: () => void;
	initialTs?: string;
	onStageChange?: (k: LoopStageKey) => void;
}) {
	const info = STAGE_INFO[stage];
	const [cycles, setCycles] = useState<Array<{ ts: string }> | null>(null);
	const [idx, setIdx] = useState(0);
	const [detail, setDetail] = useState<MeCycleDetail | null>(null);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		let live = true;
		apiClient.get(`/api/v1/me/cycles?app=${encodeURIComponent(app)}&loop=${encodeURIComponent(loop)}&limit=20`)
			.then((r) => {
				const cs = ((r.data?.data?.cycles ?? []) as Array<{ ts: string }>)
					.filter((c) => c.ts).sort((a, b) => b.ts.localeCompare(a.ts));
				if (live) {
					setCycles(cs);
					// Honor a deep-link cycle anchor; else default to newest.
					const at = initialTs ? cs.findIndex((c) => c.ts === initialTs) : -1;
					setIdx(at >= 0 ? at : 0);
				}
			})
			.catch(() => { if (live) setCycles([]); });
		return () => { live = false; };
	}, [app, loop, initialTs]);

	const ts = cycles?.[idx]?.ts;
	useEffect(() => {
		if (!ts) { setDetail(null); return; }
		let live = true; setLoading(true);
		me.cycleDetail(app, loop, ts)
			.then((d) => { if (live) { setDetail(d); setLoading(false); } })
			.catch(() => { if (live) setLoading(false); });
		return () => { live = false; };
	}, [app, loop, ts]);

	const total = cycles?.length ?? 0;
	const ask = (e: React.FormEvent) => {
		e.preventDefault();
		const t = q.trim();
		if (!t) return;
		window.dispatchEvent(new CustomEvent("studio:ask", {
			detail: {
				prompt: `On ${app} / ${loop} — the ${info.label} stage${ts ? ` (run ${cycleDate(ts)})` : ""}: ${t}`,
				context: { app, loop, ...(ts ? { cycle: { app, loop, ts } } : {}) },
			},
		}));
		setQ("");
	};

	return (
		<div className="rounded-xl border border-gold-200/70 bg-gold-50/30 p-3 animate-in fade-in slide-in-from-top-1 duration-300">
			<div className="flex items-center justify-between gap-2">
				<div className="min-w-0">
					<div className="text-meta font-medium text-gold-900">{info.label}</div>
					<div className="text-micro text-ink-600">{info.role}</div>
				</div>
				<div className="flex items-center gap-1.5 flex-shrink-0">
					{total > 0 && (
						<div className="flex items-center gap-1">
							<button type="button" disabled={idx >= total - 1} onClick={() => setIdx((i) => Math.min(total - 1, i + 1))}
								className="p-0.5 rounded disabled:opacity-30 enabled:hover:bg-gold-100 text-gold-700" title="older run"><ChevronLeft className="w-3.5 h-3.5" /></button>
							<span className="text-micro text-ink-600 tabular-nums whitespace-nowrap" title={ts}>{cycleDate(ts)} · {idx + 1}/{total}</span>
							<button type="button" disabled={idx <= 0} onClick={() => setIdx((i) => Math.max(0, i - 1))}
								className="p-0.5 rounded disabled:opacity-30 enabled:hover:bg-gold-100 text-gold-700" title="newer run"><ChevronRight className="w-3.5 h-3.5" /></button>
						</div>
					)}
					<button onClick={onClose} className="text-micro text-ink-600 hover:text-ink-700 ml-1">close</button>
				</div>
			</div>

			{/* The run as a node chain (n8n-style) — real executed steps when
			    recorded; else a 5-stage chip switcher so stages stay navigable. */}
			{detail?.steps?.length ? (
				<div className="mt-1.5">
					<RunFlow steps={detail.steps} active={stage} onPick={(k) => onStageChange?.(k)} />
				</div>
			) : (
				<div className="mt-1.5 flex flex-wrap gap-1">
					{(Object.keys(STAGE_INFO) as LoopStageKey[]).map((k) => (
						<button key={k} type="button" onClick={() => onStageChange?.(k)}
							className={cn(
								"px-2 py-0.5 rounded-full text-micro border transition-colors",
								k === stage
									? "bg-gold-700 text-white border-gold-600"
									: "bg-card text-ink-600 border-ink-200 hover:border-gold-300 hover:text-gold-700",
							)}>
							{STAGE_INFO[k].label}
						</button>
					))}
				</div>
			)}

			<div className="mt-2 min-h-[36px]">
				{loading && !detail ? (
					<div className="flex items-center gap-2 text-micro text-ink-600 py-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />reading the run…</div>
				) : !detail ? (
					<div className="text-xs text-ink-600 italic py-1">No run recorded yet for this workflow.</div>
				) : (
					<StageBody stage={stage} detail={detail} />
				)}
			</div>

			<form onSubmit={ask} className="mt-2.5 flex items-center gap-2">
				<input
					value={q}
					onChange={(e) => setQ(e.target.value)}
					placeholder={`Ask the AI about the ${info.label.toLowerCase()} stage…`}
					className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/40"
				/>
				<button type="submit" className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-gold-700 text-white hover:bg-gold-800">Ask</button>
			</form>
		</div>
	);
}

function Section({
	icon: Icon, title, children, delay = 0,
}: {
	icon: React.ComponentType<{ className?: string }>;
	title: string;
	children: React.ReactNode;
	delay?: number;
}) {
	return (
		<section className="animate-in fade-in slide-in-from-top-1 duration-300" style={{ animationDelay: `${delay}ms`, animationFillMode: "both" }}>
			<div className="flex items-center gap-1.5 mb-2">
				<Icon className="w-3.5 h-3.5 text-ink-600" />
				<h4 className="text-micro font-semibold tracking-[0.08em] uppercase text-ink-600">{title}</h4>
			</div>
			{children}
		</section>
	);
}
