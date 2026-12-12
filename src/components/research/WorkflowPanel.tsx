// WorkflowPanel — the research graph's pop-up panel for a workflow (and for a
// child node), docked at the right of the graph. Everything about a workflow
// happens here, so the app needs no other tabs (user, 2026-11-25: "some
// functions can be embedded into the graph UIUX, including the pop up panel"):
//
//   header    name · one status line · Run · Ask · ⋯ (Try setups, Make a
//             variant, Open its page, Pause, Delete)
//   Summary   five lines — asks · found · measured on · cost · built from —
//             then its last runs as dots and what's under it
//   Runs      its runs, live first; a row opens its answer in place
//   Steps     the workflow drawn as a graph (data → steps → feedback, or a
//             chain's stages), then what it's made of and its feedback (editable)
//   (Compare  A against B, only while a B is picked on the graph)
//
// Round 9 (2026-11-27, "the pop up panel needs scrubbing and simplification"):
// empty rows are hidden, never "—"; the five-button footer became the header.
// Every run starts from a button press here (manual dispatch, for this stage).

import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePanelEnter } from "@/hooks/usePanelEnter";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, ChevronDown, FlaskConical, GitBranch, MessagesSquare, Pencil, Play, Plus, Scale, Target, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { me, type MeCycleDetail, type MeCycleListItem, type MeExperiment, type MeWorkflowRow } from "@/api/me";
import type { AppSpec, FeedbackStep, SpecNode, SpecWorkflow } from "@/lib/app-spec";
import { addNode, removeNode, renameNode, setWorkflowNode, addWorkflows } from "@/lib/app-spec";
import { compareVerdict, runMetricValues, sideStats, type SideStats } from "@/lib/compare";
import { workflowStatusLine, fmtAgo, fmtDuration, dirIdToSec } from "@/lib/activity";
import { versionsOf, experimentLabel, shortStatus, workflowPress } from "@/lib/research-map";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { humanMetric, fmtMetricValue, measuredLine, runSaid } from "@/lib/run-answer";
import { instrumentName } from "@/lib/measure";
import { measurementSummaries, stageMeasuredOn } from "@/lib/measure-service";
import { stepFacts, type StepFacts } from "@/lib/service-steps";
import { isBranched, settingsWords, stageKind, stepReadsWords } from "@/lib/step-graph";
import { opLabel } from "@/components/research/StepNodePanel";
import { useMeasureServices } from "@/hooks/useMeasureServices";
import { useRunLine } from "@/hooks/useRunLine";
import { asLiveSteps, liveStepsLine } from "@/lib/run-details";
import { runLineWords } from "@/lib/service-line";
import { chainStages } from "@/lib/app-spec";

const mLabel = (name: string) => humanMetric(name).label;
/** A metric value with its unit, the way the run page writes it. */
// fmtMetricValue writes the unit itself; adding it again doubled it.
const mVal = (name: string, v: number) => fmtMetricValue(v, humanMetric(name).unit, name);
import { compareHref, runPath } from "@/lib/run-routes";
import { RunSteps, StepProgress } from "@/components/research/ProgressDots";
import { stepsFromCycle } from "@/lib/progress-dots";
import { loopLabel } from "@/lib/workflow-names";
import { appTitle } from "@/components/workflow/AppCard";
import RunAnswerCard from "@/components/workflow/RunAnswerCard";
import WorkflowInsights from "@/components/workflow/WorkflowInsights";
// A panel's own forms (New variant, New experiment) open IN the panel, with
// Back — never as a popup over it (operator, 2026-11-28).
const VariantSheetBody = lazy(() => import("@/components/research/VariantSheet").then((m) => ({ default: m.VariantSheetBody })));
const TrySetupsBody = lazy(() => import("@/components/research/TrySetups").then((m) => ({ default: m.TrySetupsBody })));
const WorkflowShapeEditor = lazy(() => import("@/components/research/WorkflowShapeEditor"));
import { Segmented } from "@/components/ui/segmented";
import { emptyStepGraph, readShape, stepsFile } from "@/lib/workflow-shape";
import { liveRunLine, type LiveJob } from "@/lib/run-live";
import { fleet } from "@/api/fleet";
import { openEditWorkflow, useServiceStepsRequests, type EditTab } from "@/components/research/new-workflow";
import { Button } from "@/components/ui/button";
import { AskChatLink } from "@/components/ui/form-dialog";
import { legacyEditWords, legacyEditChatPrompt } from "@/lib/variant-form";
import { useRunWithInputs } from "@/components/research/RunWithInputs";
import { inputsNode } from "@/lib/workflow-graph";
import { dagRanks, workflowDag } from "@/lib/workflow-dag";
import type { WfStatus } from "@/workflow/model";
const WorkflowDagCanvas = lazy(() => import("@/components/research/WorkflowDagCanvas"));
import { readGraphInputs, type WfInput } from "@/lib/workflow-inputs";
import { inputsWords } from "@/lib/workflow-inputs";
import { cn } from "@/lib/utils";

/** The panel shows one page (what it found, then its runs); Compare joins it
 *  only while a B is picked. ("runs" / "feedback" were tabs until 2026-12-03.) */
export type PanelView = "overview" | "compare";

/** What a graph selection names as a side of a comparison. */
export interface CompareSide { kind: "workflow" | "version"; id: string; label: string; exp?: MeExperiment }

export const wfLabel = (w: SpecWorkflow) => w.title || loopLabel("", w.id);
const ask = (prompt: string, context: Record<string, unknown>) =>
	window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt, context } }));

// ── data ──────────────────────────────────────────────────────────────────

const cyclesCache = new Map<string, { at: number; cycles: MeCycleListItem[] }>();
/** A workflow's recent runs (newest first); polls every 5 s while one is running. */
export function useCycles(app: string, loop: string | null, limit = 40) {
	const key = `${app}:${loop}:${limit}`;
	const [cycles, setCycles] = useState<MeCycleListItem[] | null>(() => (loop ? cyclesCache.get(key)?.cycles ?? null : null));
	// The workflow on screen now: a late answer for another one is cached, not shown.
	const onScreen = useRef(key);
	onScreen.current = key;
	const load = useCallback(async () => {
		if (!loop) return;
		try {
			const r = await me.cyclesList(app, loop, limit);
			const c = (r.cycles || []).slice().sort((a, b) => (dirIdToSec(b.ts) ?? 0) - (dirIdToSec(a.ts) ?? 0));
			cyclesCache.set(key, { at: Date.now(), cycles: c });
			if (onScreen.current === key) setCycles(c);
		} catch { if (onScreen.current === key) setCycles((cur) => cur ?? []); }
	}, [app, loop, key, limit]);
	useEffect(() => { setCycles(loop ? cyclesCache.get(key)?.cycles ?? null : null); void load(); }, [key, loop, load]);
	const running = !!cycles?.some((c) => c.running);
	// After Run is pressed, watch for a while even before the run shows up: the
	// list used to be read once 1.5 s after the press, and a run that took longer
	// to appear was never seen until the page was reloaded (2026-11-30).
	const [watchUntil, setWatchUntil] = useState(0);
	const watching = running || watchUntil > Date.now();
	useEffect(() => {
		if (!watching) return;
		const t = window.setInterval(() => { void load(); if (!running && watchUntil <= Date.now()) setWatchUntil(0); }, 4000);
		return () => window.clearInterval(t);
	}, [watching, running, watchUntil, load]);
	const watch = useCallback(() => { setWatchUntil(Date.now() + 90_000); void load(); }, [load]);
	return { cycles, reload: load, watch };
}

/** The run's value for `metric` from the list row (its headline metric). */
export function keyValue(c: MeCycleListItem, metric?: string): number | null {
	const km = c.key_metric;
	if (typeof km === "number") return Number.isFinite(km) ? km : null;
	if (km && typeof km.value === "number" && (!metric || !km.name || km.name === metric)) return km.value;
	return null;
}

const detailCache = new Map<string, MeCycleDetail>();
function useLatestDetail(app: string, loop: string, cycles: MeCycleListItem[] | null) {
	// The newest run that MEASURED something (list rows carry key_metric when it
	// did): a poll with nothing to resolve is still a run, and used to blank the
	// feedback block although the run before it had a P&L.
	const done = cycles?.filter((c) => !c.running && !c.in_flight && c.ok !== undefined) ?? [];
	const last = done.find((c) => c.key_metric != null) ?? done[0];
	const [d, setD] = useState<MeCycleDetail | null>(null);
	useEffect(() => {
		if (!last) { setD(null); return; }
		const k = `${app}:${loop}:${last.ts}`;
		const hit = detailCache.get(k);
		if (hit) { setD(hit); return; }
		let live = true;
		me.cycleDetail(app, loop, last.ts).then((x) => { detailCache.set(k, x); if (live) setD(x); }).catch(() => {});
		return () => { live = false; };
	}, [app, loop, last?.ts, last]);
	return d;
}


const RunLog = lazy(() => import("@/components/workflow/TrajectoryLogView"));

// ── shell ─────────────────────────────────────────────────────────────────

export function PanelShell({ kicker, title, sub, onClose, onBack, backLabel, children, foot, actions, label, style, page = false }: {
	kicker: string; title: string; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode; foot?: React.ReactNode; label: string; style?: React.CSSProperties;
	/** A view inside the panel (a form): Back returns to the panel, and Esc does too. */
	onBack?: () => void; backLabel?: string;
	/** The panel's verbs, beside its title (Run · Ask · ⋯). */
	actions?: React.ReactNode;
	/** The workflow's own page: the same panel, full width, in the flow. */
	page?: boolean;
}) {
	const enter = usePanelEnter();
	useEffect(() => {
		// A page has nothing to close, but a form in it still goes Back on Esc.
		if (page && !onBack) return;
		// Esc in an open menu or list closes only that (it used to close the panel too).
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape" || ev.defaultPrevented || document.querySelector('[role="menu"], [role="listbox"]')) return;
			(onBack ?? onClose)();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose, onBack, page]);
	return (
		<div role={page ? "region" : "dialog"} aria-label={label} style={style}
			className={page
				// One height for every tab (2026-11-30: "the three tabs don't have same
				// height"): on its own page the panel used to shrink to each tab's content.
				? "flex h-[calc(100vh-11rem)] min-h-[28rem] w-full flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e1"
				: cn("absolute right-3 top-12 z-[6100] flex w-[22rem] max-w-[48%] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 2xl:w-[26rem]", enter)}>
			<div className="space-y-1 border-b border-ink-100 px-3.5 pb-2.5 pt-3">
				<div className="flex items-center gap-2">
					{onBack && (
						<button type="button" onClick={onBack} aria-label={backLabel ?? "Back"} title={`${backLabel ?? "Back"} (Esc)`}
							className="-ml-1 inline-flex h-6 items-center gap-1 rounded-md px-1 text-caption text-ink-700 hover:bg-ink-100 hover:text-ink-900">
							<ArrowLeft className="h-3.5 w-3.5" />
						</button>
					)}
					{page && !onBack && (
						// The workflow's own page: the way back to the app's graph (2026-12-09,
						// operator: "this view has no way to go back to the graph" — only the app
						// name in the strip led there, and it doesn't read as a way back).
						<button type="button" onClick={onClose} data-back-to-graph
							className="-ml-1 inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-caption text-ink-700 hover:bg-ink-100 hover:text-ink-900">
							<ArrowLeft className="h-3.5 w-3.5" /> Graph
						</button>
					)}
					<span className="eyebrow text-plum-700">{kicker}</span>
					{!page && (
						<button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)"
							className="ml-auto -mr-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100 hover:text-ink-900">
							<X className="h-3.5 w-3.5" />
						</button>
					)}
				</div>
				<div className="flex items-start gap-2">
					<div className="min-w-0 flex-1 text-title font-semibold leading-snug text-ink-900">{title}</div>
					{actions && <div className="flex flex-shrink-0 items-center gap-1">{actions}</div>}
				</div>
				{sub}
			</div>
			{children}
			{foot && <div className="flex flex-wrap items-center gap-1.5 border-t border-ink-100 bg-muted/30 px-3 py-2">{foot}</div>}
		</div>
	);
}

// ── workflow panel ────────────────────────────────────────────────────────

export default function WorkflowPanel({ app, wf, spec, row, exps, view, onView, compareWith, onPickCompare, onSelect, save, editable, onClose, style, page = false, onForm }: {
	app: string;
	wf: SpecWorkflow;
	spec: AppSpec;
	row?: MeWorkflowRow;
	exps: MeExperiment[];
	view: PanelView;
	onView: (v: PanelView) => void;
	/** B, when the reader picked one on the graph. */
	compareWith: CompareSide | null;
	/** Start picking B on the graph (the next click). */
	onPickCompare: () => void;
	/** Unused: New variant and New experiment open in this panel (kept so callers compile). */
	onMakeVariant?: () => void;
	onTrySetups?: () => void;
	onSelect: (graphId: string) => void;
	save: (edit: (t: string) => string, files?: Array<{ path: string; content: string }>) => Promise<unknown>;
	editable: boolean;
	onClose: () => void;
	style?: React.CSSProperties;
	/** Rendered as the workflow's own page (full width) rather than over the graph. */
	page?: boolean;
	/** Told when a form takes the panel, so the map widens it. */
	onForm?: (open: boolean) => void;
}) {
	const [limit, setLimit] = useState(40);
	const { cycles, reload, watch } = useCycles(app, wf.id, limit);
	// A form shown in this panel in place of its tabs (Back returns).
	const [form, setForm] = useState<null | "variant" | "setups" | "edit" | "edit-text">(null);
	// The canvas asked for service steps: this panel's editor, opened on the chooser.
	const [chooseFirst, setChooseFirst] = useState(false);
	useEffect(() => { setForm(null); }, [wf.id]);
	// After the reset above: effects run in order, and a request taken on mount must win.
	useServiceStepsRequests(app, wf.id, () => { setChooseFirst(true); setForm("edit"); });
	useEffect(() => { onForm?.(!page && form !== null); }, [page, form, onForm]);
	useEffect(() => () => onForm?.(false), [onForm]);
	const onMakeVariant = () => setForm("variant");
	const onTrySetups = () => setForm("setups");
	// null = still reading: never say "Hasn't run yet" about a list we haven't read.
	const status = useMemo(() => (cycles === null
		? { tone: "none" as const, text: "Reading its runs…" }
		: workflowStatusLine(cycles.map((c) => ({ ts: c.ts, ok: c.ok, running: c.running, duration_s: c.duration_s })))), [cycles]);
	const running = !!cycles?.some((c) => c.running) || !!row?.running;
	const [busy, setBusy] = useState(false);
	// Run asks for the workflow's inputs when it has any (RunWithInputs).
	const runInputs = useRunWithInputs(app, wf, wfLabel(wf));
	const runNow = () => runInputs.start(async (args) => {
		setBusy(true);
		try {
			await me.launchRun(app, wf.id, args ? { args } : {});
			toast.success(`${wfLabel(wf)} started`, { description: "It shows under Runs as it goes." });
			onView("overview");
			watch();
		} catch (e) {
			toast.error(`Couldn't start ${wfLabel(wf)}`, { description: String((e as Error).message || e) });
		} finally { setBusy(false); }
	});
	const variants = spec.workflows.filter((w) => w.parent === wf.id && !w.helper);
	const helpers = spec.workflows.filter((w) => w.parent === wf.id && w.helper);
	const ownExps = exps.filter((e) => (e.dispatch?.loop || e.loops?.[0]) === wf.id);
	const press = workflowPress(ownExps);
	const toneCls = status.tone === "ok" ? "text-gold-700" : status.tone === "failing" ? "text-brick-700" : "text-ink-600";
	const scheduledAny = wf.run !== "manual";
	// Edit: a step graph or Python workflow edits in the New workflow canvas (same
	// tabs, opened on `tab`); a chain or skills list — and the standalone page,
	// which has no canvas — edit here, in the panel, with Back (the Setup tab that
	// used to hold this editor went, 2026-12-03).
	const onEdit = (tab?: EditTab) => {
		// Written in the older `loops:` format: the editors read the current
		// scheme only, so it edits as text (its YAML entry) or through the chat.
		// It used to have no Edit at all once the Setup tab went (2026-12-05,
		// operator: "the edit button disappeared in the node pop up panel" — MBB's
		// Interview and Case eval).
		if (wf.legacy) { setForm("edit-text"); return; }
		const k = readShape(wf).kind;
		// Every step graph — services, ops, Python, other workflows — edits in the same
		// workflow DAG (2026-12-08 services; 2026-12-09 any node, lib/step-graph).
		if (!page && (k === "dag" || k === "python" || k === "none" || k === "chain")) { openEditWorkflow(app, wf.id, tab); return; }
		setForm("edit");
	};
	const deleteWf = async () => {
		const { deleteWorkflow } = await import("@/lib/delete-workflow");
		await deleteWorkflow(app, appTitle(app), wf.id, wfLabel(wf));
	};
	const iconBtn = "inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-700 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-40";
	const iconBtnBrick = "inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-700 hover:bg-brick-50 hover:text-brick-700 disabled:opacity-40";
	const sub = (
		<div className="space-y-2">
			<div className={cn("flex items-center gap-1.5 text-caption font-medium", running ? "text-lagoon-700" : toneCls)}>
				<span className={cn("h-1.5 w-1.5 rounded-full", running ? "bg-lagoon-500 animate-lumen-breathe" : status.tone === "ok" ? "bg-gold-500" : status.tone === "failing" ? "bg-brick-500" : "bg-ink-400")} />
				{running ? "Running now" : status.text}
			</div>
			{/* Two verbs (2026-12-09, operator: "the workflow panel - still need to simplify
			    and text and layout"): Run ▾ — the press that counts (its experiments'
			    versions, or one run) with the rarer presses in its menu — and New ▾ (an
			    experiment or a version). Four verbs used to wrap over three lines and cut
			    "Run versions of…". Edit · Delete · Ask stay beside the title (2026-12-03). */}
			<div className="flex flex-wrap items-center gap-1.5" data-wf-verbs>
				{press.versions || (editable && scheduledAny) ? (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button size="sm" variant="accent" disabled={busy} data-run-menu>
								<Play className="h-3.5 w-3.5" />{running ? "Running…" : press.versions ? press.label : "Run"}<ChevronDown className="h-3.5 w-3.5 opacity-80" aria-hidden />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" className="w-72">
							{press.versions && <>
								<p className="px-2 pb-1 pt-1.5 text-micro text-ink-600">Run the versions of an experiment</p>
								{ownExps.map((e) => (
									<DropdownMenuItem key={e.id} onSelect={() => onSelect(`exp:${e.id}`)} className="flex flex-col items-start gap-0">
										<span className="text-caption text-ink-900">{experimentLabel(e)}</span>
										<span className="text-micro text-ink-600">{shortStatus(e).text}</span>
									</DropdownMenuItem>
								))}
								<DropdownMenuSeparator />
							</>}
							<DropdownMenuItem onSelect={() => runNow()} disabled={busy || running} className="flex flex-col items-start gap-0" aria-label={`${press.plainLabel}: ${wfLabel(wf)}`}>
								<span className="text-caption text-ink-900">{press.versions ? press.plainLabel : "Run it now"}</span>
								<span className="text-micro text-ink-600">{press.plainTitle}</span>
							</DropdownMenuItem>
							{editable && scheduledAny && <ScheduleItem app={app} wf={wf} row={row} />}
						</DropdownMenuContent>
					</DropdownMenu>
				) : (
					<Button size="sm" variant="accent" onClick={runNow} disabled={busy || running} aria-label={`Run: ${wfLabel(wf)}`} title={press.plainTitle}>
						<Play className="h-3.5 w-3.5" />{running ? "Running…" : "Run"}
					</Button>
				)}
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button size="sm" variant="secondary" disabled={!editable} title={editable ? "A new experiment or a new version of this workflow" : "Install your own copy to change it"} data-new-menu>
							<Plus className="h-3.5 w-3.5" />New<ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-72">
						<DropdownMenuItem onSelect={onTrySetups} className="flex items-start gap-2">
							<FlaskConical className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-plum-600" aria-hidden />
							<span className="flex flex-col"><span className="text-caption text-ink-900">Experiment</span><span className="text-micro text-ink-600">Try values of one setting; each value is a version, compared on one number</span></span>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={onMakeVariant} className="flex items-start gap-2">
							<GitBranch className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-plum-600" aria-hidden />
							<span className="flex flex-col"><span className="text-caption text-ink-900">Version of this workflow</span><span className="text-micro text-ink-600">A copy with its steps, data, compute or measurement changed</span></span>
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</div>
	);
	if (form === "edit-text") {
		const back = () => setForm(null);
		const yamlHref = `/studio/a/${encodeURIComponent(app)}/config?focus=${encodeURIComponent(wf.id)}&back=${encodeURIComponent(`/studio/apps/${encodeURIComponent(app)}`)}`;
		const ask = () => window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
			prompt: legacyEditChatPrompt(wfLabel(wf), wf.id),
			context: { app, loop: wf.id },
		} }));
		return (
			<PanelShell kicker="Edit workflow" title={wfLabel(wf)} onClose={onClose} onBack={back} backLabel={`Back to ${wfLabel(wf)}`}
				label={`Edit ${wfLabel(wf)}`} style={style} page={page}
				sub={<p className="text-caption text-ink-600">{legacyEditWords(wfLabel(wf))}</p>}>
				<div className="space-y-3 px-3.5 py-3" data-edit-text>
					<Button asChild size="sm" variant="accent">
						<Link to={yamlHref}><Pencil className="h-3.5 w-3.5" />Edit its YAML</Link>
					</Button>
					<p className="text-micro text-ink-600">Opens the app's spec on this workflow's entry. Saving checks the YAML first.</p>
					<AskChatLink onClick={ask}>Ask the chat to change it</AskChatLink>
				</div>
			</PanelShell>
		);
	}
	if (form === "edit") {
		const back = () => { setForm(null); setChooseFirst(false); };
		const wider = !page && style ? { ...style, width: Math.max(Number(style.width) || 0, 600) } : style;
		return (
			<PanelShell kicker="Edit workflow" title={wfLabel(wf)} onClose={onClose} onBack={back} backLabel={`Back to ${wfLabel(wf)}`}
				label={`Edit ${wfLabel(wf)}`} style={wider} page={page}
				sub={<p className="text-caption text-ink-600">Its steps, data, inputs and where it runs. Nothing runs until you press Run.</p>}>
				<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3">
					<Suspense fallback={<div className="h-56 rounded-lg lumen-skeleton" role="status" aria-label="Opening the editor" />}>
						<WorkflowShapeEditor app={app} wf={wf} spec={spec} save={save} onDone={back} startChoosing={chooseFirst} />
					</Suspense>
				</div>
			</PanelShell>
		);
	}
	if (form) {
		const back = () => setForm(null);
		const wider = !page && style ? { ...style, width: Math.max(Number(style.width) || 0, 600) } : style;
		const isVariant = form === "variant";
		return (
			<PanelShell kicker={isVariant ? "New version" : "New experiment"} title={wfLabel(wf)} onClose={onClose} onBack={back} backLabel={`Back to ${wfLabel(wf)}`}
				label={`${isVariant ? "New version of" : "New experiment on"} ${wfLabel(wf)}`} style={wider} page={page}
				sub={<p className="text-caption text-ink-600">{isVariant
					? "A new version of this workflow — change its steps, data, compute or feedback. It runs only when you start it."
					: "Change one setting: each value you pick becomes a version, compared on one number. Nothing runs until you press Run."}</p>}>
				<Suspense fallback={<div className="m-3 h-40 rounded-lg lumen-skeleton" role="status" aria-label="Opening the form" />}>
					{isVariant
						? <div className="flex min-h-0 flex-1 flex-col"><VariantSheetBody app={app} parent={wf} spec={spec} save={save} onClose={back} onCreated={(ids) => { back(); if (ids[0]) onSelect(`wf:${ids[0]}`); }} /></div>
						: <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3"><TrySetupsBody app={app} wf={wf} spec={spec} onCreated={(id) => { back(); onSelect(`exp:${id}`); }} /></div>}
				</Suspense>
			</PanelShell>
		);
	}
	const askAbout = () => ask(`How is ${wfLabel(wf)} in ${appTitle(app)} doing, and what should it try next? Look at its recent runs and their metrics first; cite run ids. Suggest the next runs, but start nothing.`, { app, workflow: wf.id });
	// Compare is a tab only while a B is picked (⇧-click on the graph).
	// "Setup" shows the workflow the way New workflow / Edit build it (Goal · Data · Steps · Compute · Name).
	// One page — what it found, then its runs (2026-12-03, operator: "setup should
	// go. Summary and runs should combine"). Tabs appear only while comparing.
	const comparing = view === "compare" || !!compareWith;
	const tabs = [{ value: "overview", label: "Summary" }, { value: "compare", label: "Compare" }];
	const shown: PanelView = view === "compare" && comparing ? "compare" : "overview";
	return (
		<PanelShell kicker={wf.parent ? "Version" : "Workflow"} title={wfLabel(wf)} sub={sub} onClose={onClose} label={`Workflow: ${wfLabel(wf)}`} style={style} page={page}
			actions={<>
				{runInputs.dialog}
				{/* Edit · Delete · Ask, icon-only beside the title (2026-12-03, operator:
				    "edit and delete can go left to the chat button, and no label"). Edit
				    sits with the chat button, Delete a step apart in brick. */}
				{editable && (
					<button type="button" onClick={() => onEdit()} aria-label="Edit this workflow" title="Change its goal, steps, data, inputs or compute" className={iconBtn} data-edit-workflow>
						<Pencil className="h-4 w-4" />
					</button>
				)}
				{editable && (
					<button type="button" onClick={() => void deleteWf()} aria-label="Delete this workflow" title="Delete this workflow (asks first)" className={iconBtnBrick}>
						<Trash2 className="h-4 w-4" />
					</button>
				)}
				<button type="button" onClick={askAbout} aria-label="Ask about it" title="Ask the chat how it's doing and what to try next"
					className={iconBtn}>
					<MessagesSquare className="h-4 w-4" />
				</button>
			</>}>
			{/* Underline tabs, not a segmented pill: this is navigation between
			    views of one workflow, and the pill row cost a third line of chrome
			    in the pop-up (2026-12-03, "the panel should be simplified"). */}
			{comparing && <div role="tablist" aria-label="Panel view" className="flex items-center gap-0.5 border-b border-ink-100 px-2.5">
				{tabs.map((t) => (
					<button key={t.value} type="button" role="tab" aria-selected={shown === t.value}
						onClick={() => onView(t.value as PanelView)}
						className={cn("-mb-px border-b-2 px-2 py-1.5 text-caption font-medium transition-colors",
							shown === t.value ? "border-ink-800 text-ink-900" : "border-transparent text-ink-600 hover:text-ink-900")}>
						{t.label}
					</button>
				))}
			</div>}
			<div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3", page && "md:px-5 md:py-4")}>
				{shown === "overview" && (
					<div className="space-y-4">
						<OverviewView app={app} wf={wf} spec={spec} row={row} cycles={cycles} variants={variants} exps={ownExps} onSelect={onSelect}
							onEditGoal={editable && !wf.legacy ? () => onEdit("feedback") : undefined}
							onEditSteps={editable && !wf.legacy ? () => onEdit("how") : undefined} />
						<section aria-label="Runs" className="space-y-1.5 border-t border-ink-100 pt-3">
							<h3 className="eyebrow">Runs</h3>
							<RunsView app={app} wf={wf} cycles={cycles} canMore={(cycles?.length ?? 0) >= limit} onMore={() => setLimit((l) => l + 40)} onChanged={() => void reload()} />
						</section>
					</div>
				)}
				{shown === "compare" && <CompareView app={app} a={{ kind: "workflow", id: wf.id, label: wfLabel(wf) }} b={compareWith} wf={wf} spec={spec} onPick={onPickCompare} />}
			</div>
		</PanelShell>
	);
}

// ── Run ▾ : Pause / Resume (only where a schedule exists) ─────────────────

/** Pause or resume the schedule, as an item of the Run menu (2026-12-09). */
function ScheduleItem({ app, wf, row }: { app: string; wf: SpecWorkflow; row?: MeWorkflowRow }) {
	const paused = row?.enabled === false;
	const toggle = async () => {
		try {
			await me.patchLoop(app, wf.id, { enabled: paused });
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["workflows", "loops"] } }));
			toast.success(paused ? `${wfLabel(wf)} runs on its schedule again` : `${wfLabel(wf)} paused — it runs only when you press Run`);
		} catch (e) { toast.error("Couldn't change it", { description: String((e as Error).message || e) }); }
	};
	return (
		<DropdownMenuItem onSelect={() => void toggle()} className="flex flex-col items-start gap-0">
			<span className="text-caption text-ink-900">{paused ? "Resume its schedule" : "Pause its schedule"}</span>
			<span className="text-micro text-ink-600">{paused ? "It runs on its schedule again" : "It runs only when you press Run"}</span>
		</DropdownMenuItem>
	);
}

// ── Summary ───────────────────────────────────────────────────────────────

function metricLine(name: string, v: unknown, target?: number, better?: "higher" | "lower") {
	const val = typeof v === "number" ? v : Number(v);
	const has = v != null && Number.isFinite(val);
	const met = has && target != null ? (better === "lower" ? val <= target : val >= target) : null;
	return { has, label: mLabel(name), value: has ? mVal(name, val) : "", target: target != null ? mVal(name, target) : null, met };
}

/** The declared feedback metrics, or the legacy primary metric. */
function feedbackSteps(wf: SpecWorkflow): FeedbackStep[] {
	return wf.feedback.length ? wf.feedback : wf.primary ? [{ step: "result", metrics: [{ name: wf.primary, better: "higher" as const }] }] : [];
}


function OverviewView({ app, wf, spec, row, cycles, variants, exps, onSelect, onEditGoal, onEditSteps }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; row?: MeWorkflowRow; cycles: MeCycleListItem[] | null;
	variants: SpecWorkflow[]; exps: MeExperiment[]; onSelect: (id: string) => void;
	/** Open Edit on the goal (absent when the workflow can't be changed here). */
	onEditGoal?: () => void;
	/** Open Edit on its steps (absent when it can't be changed here). */
	onEditSteps?: () => void;
}) {
	const latestDetail = useLatestDetail(app, wf.id, cycles);
	const latest = (latestDetail?.summary?.metrics as Record<string, unknown> | undefined) ?? null;
	const stageOn = stageMeasuredOn(latestDetail?.summary);
	const measured = measuredLine(latest) ?? (stageOn ? { measured: true, text: stageOn } : null);
	// What measures it, called with what (the measurement's parameters).
	const measures = measurementSummaries(wf.feedback);
	// A finished run whose detail is still loading is not "no results".
	const loadingLatest = !latestDetail && (cycles ?? []).some((c) => !c.running && !c.in_flight && c.ok !== undefined);
	const found = feedbackSteps(wf).flatMap((st) => st.metrics.map((m) => ({ m, l: metricLine(m.name, latest?.[m.name], m.target, m.better) }))).filter((x) => x.l.has);
	const parent = wf.parent ? spec.workflows.find((w) => w.id === wf.parent) : undefined;
	const cost = row?.cost_cents_mtd ? `$${(row.cost_cents_mtd / 100).toFixed(2)} this month` : null;
	// A workflow a service measures (or whose steps are services) shows how it's built.
	const strip = wf.feedback.some((f) => f.module?.trim()) || chainStages(wf.steps).some((x) => x.module);
	const goal = wf.goal?.statement;
	// No metrics, but the run said something (2026-12-01: Summary read "recorded
	// no results" beside an umbrella answer): say what it said.
	const saidNow = found.length ? [] : runSaid(latestDetail);
	const ownExpsHere = exps.filter((e) => (e.dispatch?.loop || e.loops?.[0]) === wf.id);
	const results = found.length ? (
		// The numbers as a grid of small tiles: name over value (2026-12-09 — the
		// label column of a two-column list left the values a narrow strip).
		<div className="grid grid-cols-2 gap-1.5" data-found>
			{found.slice(0, 6).map(({ m, l }) => (
				<div key={m.name} className="min-w-0 rounded-md border border-ink-100 bg-muted/40 px-2 py-1.5">
					<div className="truncate text-micro text-ink-600" title={l.label}>{l.label}</div>
					<div className="font-mono text-body tabular-nums text-ink-900">{l.value}</div>
					{l.target && <div className={cn("text-nano", l.met === true ? "text-gold-700" : l.met === false ? "text-brick-700" : "text-ink-600")}>{l.met === true ? "meets" : l.met === false ? "misses" : "aim"} {m.better === "lower" ? "≤" : "≥"} {l.target}</div>}
				</div>
			))}
		</div>
	) : saidNow.length ? (
		<div className="space-y-1 text-caption" data-summary-said>
			{saidNow.slice(0, 2).map((p) => (
				<p key={p.name} className="text-ink-900">
					{p.text != null ? <>&ldquo;{p.text.split("\n")[0].slice(0, 160)}&rdquo;</> : (p.fields ?? []).slice(0, 3).map((f) => `${f.label} ${f.value}`).join(" · ")}
					<span className="ml-1 font-mono text-nano text-ink-600">{p.name}</span>
				</p>
			))}
		</div>
	) : (
		<p className="text-caption text-ink-600">{cycles === null || loadingLatest ? "Reading its runs…"
			: cycles.length === 0 ? (workflowPress(ownExpsHere).versions ? "No results yet: run versions of its experiment to get the first." : "No results yet: press Run to get the first.")
			: workflowPress(ownExpsHere).found}</p>
	);
	const under = exps.length && variants.length ? "Experiments and versions" : exps.length ? (exps.length === 1 ? "Its experiment" : "Its experiments") : "Its versions";
	return (
		<div className="space-y-4">
			{/* What it asks and what it aims for, as plain text — no label column. */}
			{(wf.about || goal || onEditGoal) && (
				<div className="space-y-1.5 text-caption" data-wf-about>
					{wf.about && <p className="line-clamp-3 leading-relaxed text-ink-800" title={wf.about}>{wf.about}</p>}
					{goal ? (
						<p className="flex items-start gap-1.5 text-ink-900" data-wf-goal><Target className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gold-700" aria-label="Goal" /><span className="line-clamp-2" title={goal}>{goal}</span></p>
					) : onEditGoal ? (
						<button type="button" onClick={onEditGoal} className="inline-flex items-center gap-1.5 text-ink-600 hover:text-ink-900 hover:underline" data-wf-goal><Target className="h-3.5 w-3.5" aria-hidden />Add a goal</button>
					) : null}
				</div>
			)}
			{/* What it found leads: the answer before how it's built (Novix: answer first). */}
			<section aria-label="Latest results" className="space-y-1.5">
				<h3 className="eyebrow">Latest results</h3>
				{results}
				{!strip && measured && <p className={cn("text-micro", measured.measured ? "text-ink-600" : "text-ember-700")}>Measured on {measured.text.replace(/^Measured on:?\s*/i, "")}</p>}
				{!strip && measures.map((m) => (
					<p key={m.by + m.calledWith} className="text-micro text-ink-600" data-measured-by>
						Measured by <span className="text-ink-800" title={m.module}>{m.by}</span>
						{m.calledWith && <> with <span className="font-mono text-ink-700" title="What it's called with — Edit to change">{m.calledWith}</span></>}
						{m.gate && <> · goes on only if <span className="font-mono">{m.gate}</span></>}
					</p>
				))}
				{(cost || parent) && (
					<p className="text-micro text-ink-600">
						{cost}{cost && parent ? " · " : ""}
						{parent && <button type="button" onClick={() => onSelect(`wf:${parent.id}`)} className="hover:text-ink-900 hover:underline">a version of {wfLabel(parent)}</button>}
					</p>
				)}
			</section>
			{strip && <StepStrip app={app} wf={wf} detail={latestDetail} onEdit={onEditSteps} />}
			{(exps.length > 0 || variants.length > 0) && (
				<section aria-label={under} className="space-y-1">
					<h3 className="eyebrow">{under}</h3>
					{exps.map((e) => (
						<button key={e.id} type="button" onClick={() => onSelect(`exp:${e.id}`)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
							<span className="h-2 w-2 flex-shrink-0 rounded-full bg-plum-500" /><span className="min-w-0 truncate text-ink-900">{experimentLabel(e)}</span>
							<span className="ml-auto flex-shrink-0 text-micro text-ink-600">{versionsOf(e).length} versions</span>
						</button>
					))}
					{variants.map((v) => (
						<button key={v.id} type="button" onClick={() => onSelect(`wf:${v.id}`)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
							<GitBranch className="h-3 w-3 flex-shrink-0 text-plum-600" /><span className="min-w-0 truncate text-ink-900">{wfLabel(v)}</span>
							<span className="ml-auto flex-shrink-0 text-micro text-ink-600">version</span>
						</button>
					))}
				</section>
			)}
			{row && <WorkflowInsights slug={row.slug} knownRuns={cycles?.length ?? 0} />}
		</div>
	);
}

// ── Steps: the workflow as a graph ────────────────────────────────────────


/** How the workflow is built — ONE graph, top to bottom: its Inputs node (what
 *  every run starts from: each value, what it is, which step reads it), its
 *  steps, then the measurement last, each with what it said on the latest run.
 *  Read-only, with Edit as its one action (2026-12-08, operator: "How it's
 *  built - simplify that, only go to edit"; "Force everything into a workflow,
 *  even with only measurement … input node connected to a simulator node").
 *  Adding steps lives in Edit → Steps. Drawn for any workflow a service
 *  measures, or whose steps are services. */
const DAG_STATUS: Record<StepFacts["status"], WfStatus | undefined> = { done: "succeeded", reused: "succeeded", failed: "failed", held: "skipped", filtered: "skipped", skipped: "skipped", waiting: undefined };

export function StepStrip({ app, wf, detail, onEdit }: { app: string; wf: SpecWorkflow; detail: MeCycleDetail | null; onEdit?: () => void }) {
	const stages = chainStages(wf.steps);
	const measures = wf.feedback.filter((f) => f.module?.trim()).map((f) => ({ use: f.step, inputs: f.inputs ?? {}, module: f.module }));
	// Drawn node by node: any service / op / Python / graph step, or branches. A plain
	// line of other workflows stays one card ("2 workflows: a → b").
	const serviceSteps = stages.some((s) => stageKind(s) !== "workflow") || isBranched(stages);
	const shown = serviceSteps || measures.length > 0;
	const services = useMeasureServices(app, shown);
	// A step graph's file, read once: drawn or empty, and the inputs it declares.
	const kind = readShape(wf).kind;
	const dagPath = kind === "dag" && !serviceSteps ? stepsFile({ kind, python: "", dag: wf.steps.dag ?? "" }) : null;
	const [graph, setGraph] = useState<{ drawn: boolean; inputs: WfInput[] } | null>(null);
	useEffect(() => {
		if (!dagPath || !shown) return;
		let live = true;
		me.appFile(app, dagPath)
			.then((r) => { if (live) setGraph({ drawn: !emptyStepGraph(r.content), inputs: emptyStepGraph(r.content) ? [] : readGraphInputs(r.content) }); })
			.catch(() => { if (live) setGraph({ drawn: false, inputs: [] }); });
		return () => { live = false; };
	}, [app, dagPath, shown]);
	const ownInputs: WfInput[] = kind === "python"
		? Object.entries(wf.inputs ?? {}).map(([name, v]) => ({ name, kind: "text" as const, value: v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v) }))
		: graph?.inputs ?? [];
	const node = useMemo(() => inputsNode(wf, stages, ownInputs, services, kind === "python" ? "the Python step" : "the step graph"),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[wf, services, graph, kind]);
	if (!shown) return null;
	// The workflow as it is NOW (2026-12-09, operator: "I don't care how it's built on the
	// latest run, I care about current DAG"): each step with what it reads and its
	// settings, the measurement with how many numbers it reports. The latest numbers are
	// the panel's Latest results; the run page draws how a run went.
	const stepCards = serviceSteps ? stepFacts(stages, undefined, services) : [];
	const measureCards = stepFacts(measures, undefined, services).map((f) => {
		const n = wf.feedback.find((x) => x.step === f.id)?.metrics.length ?? 0;
		return { id: f.id, title: f.title, said: n ? `measures each run · ${n} number${n === 1 ? "" : "s"}` : "measures each run" };
	});
	// Its own steps as one card; none (or an empty graph) draws no card: Inputs
	// connects straight to the measurement.
	const own = serviceSteps ? null
		: kind === "python" ? { title: "Python step", words: `commands/${wf.steps.python}.py` }
		: kind === "dag" && graph?.drawn ? { title: "Step graph", words: "its own steps, drawn on the canvas" }
		: kind === "chain" ? { title: `${stages.length} workflow${stages.length === 1 ? "" : "s"}`, words: stages.map((x) => loopLabel("", x.use)).join(" → ") }
		: kind === "skills" ? { title: "Skills", words: (wf.steps.skills ?? []).join(", ") }
		: kind === "module" ? { title: "A service", words: wf.steps.module ?? "" }
		: null;
	const builtGraph = workflowDag({
						data: wf.data ?? [],
						inputs: node,
						services: stepCards.map((f, i) => ({ use: f.id, title: f.title, needs: stages[i]?.needs, role: stages[i] ? stageKind(stages[i]) : undefined,
							said: stages[i] ? stepReadsWords(stages[i], opLabel(String(stages[i].op?.op ?? ""))) : undefined,
							badge: (stages[i] && settingsWords(stages[i])) || undefined })),
						own,
						measures: measureCards.map((f) => ({ step: f.id, title: f.title, said: f.said })),
					}, "TB");
	const builtHeight = 24 + dagRanks(builtGraph) * 92; // a step card is 78 tall, a rank gap 34 — fitView shrinks it a little
	return (
		<section aria-label="How it's built" className="space-y-1.5" data-step-strip>
			<div className="flex items-center gap-2">
				<h3 className="eyebrow">How it&apos;s built</h3>
				{onEdit && (
					<button type="button" onClick={onEdit} data-edit-steps title="Change its inputs, steps or measurement"
						className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-micro font-medium text-ink-700 hover:bg-ink-100 hover:text-ink-900">
						<Pencil className="h-3 w-3" aria-hidden />Edit
					</button>
				)}
			</div>
			{/* The same DAG as Edit, small and read-only (2026-12-08, operator picked it), as
			    the workflow is now — not painted with the latest run (2026-12-09). */}
			<Suspense fallback={<p className="text-caption text-ink-600">Drawing it…</p>}>
				<div className="overflow-hidden rounded-lg border border-ink-200" data-built-dag>
					<WorkflowDagCanvas compact height={builtHeight} graph={builtGraph} />
				</div>
			</Suspense>
		</section>
	);
}




// ── Setup: what it's made of + its feedback ───────────────────────────────







// ── Runs ──────────────────────────────────────────────────────────────────

/** A run pressed but not finished (identity's in-flight row): what it is doing
 *  now, from its fleet job's status, read every 4 s while it shows. */
function InFlightRun({ app, workflow, row, onCancel, cancelling, lineWords, href }: { app: string; workflow: string; row: MeCycleListItem; onCancel: () => void; cancelling: boolean; lineWords?: string | null; href: string }) {
	const [job, setJob] = useState<LiveJob | null>(null);
	// Where it is, step by step (LumidOS pushes its steps as they go; 2026-12-11).
	const [stepLine, setStepLine] = useState("");
	useEffect(() => {
		if (row.queued) { setStepLine(""); return; }
		let live = true;
		const read = () => {
			if (document.visibilityState !== "visible") return;
			me.runMeasurements({ app, workflow, ts: row.ts })
				.then((r) => { if (live) setStepLine(liveStepsLine(asLiveSteps(r.steps))); }).catch(() => {});
		};
		read();
		const t = window.setInterval(read, 10_000);
		return () => { live = false; window.clearInterval(t); };
	}, [app, workflow, row.ts, row.queued]);
	const jobId = row.job?.id;
	useEffect(() => {
		if (!jobId) { setJob(null); return; }
		let live = true;
		const read = () => fleet.status(jobId).then((j) => { if (live) setJob({ status: j.status, site: j.site, progress: j.progress }); }).catch(() => {});
		void read();
		const t = window.setInterval(read, 4000);
		return () => { live = false; window.clearInterval(t); };
	}, [jobId]);
	const sec = dirIdToSec(row.ts);
	return (
		<li className="rounded-lg border border-lagoon-200 bg-lagoon-50/40" data-run-in-flight>
			<div className="flex items-center gap-2 px-2 py-1.5 text-caption">
				<span className="h-2 w-2 flex-shrink-0 rounded-[2px] bg-lagoon-500 animate-lumen-breathe" aria-hidden />
				<span className="font-medium text-lagoon-700">{row.queued ? "Queued" : "Running"}</span>
				<span className="whitespace-nowrap text-ink-600">{sec ? `pressed ${fmtAgo(sec)}` : ""}</span>
				{/* Its run page, live: services, job logs, what it used (2026-12-11). */}
				<Link to={href} className="ml-auto flex-shrink-0 text-micro text-lagoon-700 underline-offset-2 hover:underline" data-run-in-flight-details>Details</Link>
				<button type="button" onClick={onCancel} disabled={cancelling}
					className="flex-shrink-0 rounded-md border border-ink-200 px-1.5 py-0.5 text-micro text-ink-800 hover:border-brick-300 hover:text-brick-700 disabled:opacity-50">Cancel</button>
			</div>
			<p className="border-t border-lagoon-100 px-2.5 py-1.5 text-micro text-ink-800" role="status">{stepLine ? <span data-run-step-line>{stepLine} · </span> : null}{liveRunLine(row, job)}</p>
			{/* Where its measurement stands in a shared service's line (Services, 2026-12-10). */}
			{lineWords && (
				<p className="border-t border-lagoon-100 px-2.5 py-1.5 text-micro text-ink-800" data-run-line>
					{lineWords} · <Link to="/studio/research-fleet/services" className="text-lagoon-700 underline-offset-2 hover:underline">Services</Link>
				</p>
			)}
		</li>
	);
}

// What tells a run apart: its version, else the inputs it ran with ("city=Singapore").
const runWhat = (c: MeCycleListItem): string => c.branch_label || (c.args ? inputsWords(c.args) : "");

export function RunsView({ app, wf, cycles, canMore, onMore, onChanged, empty }: {
	app: string; wf: SpecWorkflow; cycles: MeCycleListItem[] | null;
	canMore: boolean; onMore: () => void; onChanged: () => void;
	/** What to say with no runs (default "No runs yet. Press Run to start one."). */
	empty?: string;
}) {
	// Where this workflow's in-flight runs wait in a service's line.
	const lineItems = useRunLine(app, wf.id, !!cycles?.some((c) => c.in_flight));
	const lineWords = runLineWords(lineItems);
	const [open, setOpen] = useState<string | null>(null);
	// The open run's log — its stage events and model exchanges — shown in place
	// (2026-12-10, operator: "the version panel should show more details, like logs,
	// agent traces, and other observabilities").
	const [logOf, setLogOf] = useState<string | null>(null);
	// null = reading; false = this run's detail can't be read here (some
	// workflows keep only the run's row, not its folder).
	const [detail, setDetail] = useState<MeCycleDetail | null | false>(null);
	const [picked, setPicked] = useState<string[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	const autoOpen = open === "" ? null : open ?? cycles?.find((c) => c.running && !c.in_flight)?.ts ?? null;
	useEffect(() => {
		if (!autoOpen) { setDetail(null); return; }
		let live = true;
		setDetail(null);
		me.cycleDetail(app, wf.id, autoOpen).then((d) => { if (live) setDetail(d); }).catch(() => { if (live) setDetail(false); });
		return () => { live = false; };
	}, [app, wf.id, autoOpen]);
	if (cycles === null) return <p className="text-caption text-ink-600" role="status">Reading its runs…</p>;
	if (!cycles.length) return <p className="text-caption text-ink-600">{empty ?? "No runs yet. Press Run to start one."}</p>;
	const ordered = [...cycles.filter((c) => c.running), ...cycles.filter((c) => !c.running)];
	const inFlight = ordered.filter((c) => c.in_flight);
	const done = ordered.filter((c) => !c.in_flight);
	// The open run; a running one opens by itself so its steps show ("" = closed on purpose).
	const shownTs = open === "" ? null : open ?? done.find((c) => c.running)?.ts ?? null;
	const shown = done.find((c) => c.ts === shownTs) ?? null;
	const pick = (ts: string) => setPicked((p) => (p.includes(ts) ? p.filter((x) => x !== ts) : p.length >= 5 ? p : [...p, ts]));
	const cancel = async () => {
		setBusy("cancel");
		try { await me.stopLoop(app, wf.id); toast.success(`Cancelling ${wfLabel(wf)}'s run`, { description: "It stops at its next step." }); onChanged(); }
		catch (e) { toast.error("Couldn't cancel it", { description: String((e as Error).message || e) }); }
		finally { setBusy(null); }
	};
	const mark = async (ts: string, verdict: "keep" | "discard") => {
		setBusy(ts);
		try {
			if (verdict === "keep") await me.promoteRun(app, ts, undefined, wf.id); else await me.discardRun(app, ts, undefined, wf.id);
			toast.success(verdict === "keep" ? "Kept — what this run learned carries forward" : "Discarded — what this run learned is dropped");
			onChanged();
		} catch (e) { toast.error("Couldn't mark it", { description: String((e as Error).message || e) }); }
		finally { setBusy(null); }
	};
	return (
		<div className="space-y-2">
			{inFlight.length > 0 && <ul className="space-y-1" aria-label="Pressed, not finished">
				{inFlight.map((c, i) => <InFlightRun key={`live-${c.ts}`} app={app} workflow={wf.id} row={c} onCancel={cancel} cancelling={busy === "cancel"} lineWords={i === 0 ? lineWords : null} href={runPath(app, wf.id, c.ts, { live: "1" })} />)}
			</ul>}
			{/* Small boxes, one per run (2026-12-12, operator: "the workflow panel, runs section, can
			    consolidate — maybe into small boxes"): status, what it ran with, its number, when. The open
			    run's answer, steps, log and actions show once, under the boxes. */}
			<ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1" aria-label={`Runs of ${wfLabel(wf)}`}>
				{done.map((c) => {
					const sec = dirIdToSec(c.ts);
					const v = keyValue(c);
					const label = c.running ? "Running" : c.ok ? "Succeeded" : c.ok === false ? "Failed" : "Ended";
					const what = runWhat(c);
					const isOpen = shownTs === c.ts;
					const isPicked = picked.includes(c.ts);
					const when = sec ? fmtAgo(sec) : c.ts;
					return (
						<li key={c.ts} className="group/run relative min-w-0">
							<button type="button" onClick={(ev) => (ev.shiftKey && !c.running ? pick(c.ts) : setOpen(isOpen ? "" : c.ts))} aria-expanded={isOpen}
								aria-label={`${label}${what ? ` · ${what}` : ""} · ${when}`}
								title={[`${label}${what ? ` · ${c.args && !c.branch_label ? inputsWords(c.args, 12) : what}` : ""}`,
									`${when}${c.duration_s ? ` · took ${fmtDuration(c.duration_s)}` : ""}`,
									c.reused ? "Reused an identical earlier measurement" : "",
									c.running ? "" : "Shift-click to pick it for Compare"].filter(Boolean).join("\n")}
								className={cn("flex h-full w-full min-w-0 flex-col gap-px rounded-md border px-1.5 py-1 text-left transition-colors",
									isOpen ? "border-plum-400 bg-plum-50" : isPicked ? "border-plum-300" : c.running ? "border-lagoon-300 bg-lagoon-50" : "border-ink-100 hover:border-ink-300 hover:bg-ink-50")}
								data-run-row data-run-box={c.running ? "running" : c.ok ? "ok" : c.ok === false ? "failed" : "ended"}>
								<span className="flex min-w-0 items-center gap-1 pr-2.5">
									<span className={cn("h-2 w-2 flex-shrink-0 rounded-[2px]", c.running ? "bg-lagoon-500 animate-lumen-breathe" : c.ok ? "bg-gold-500" : c.ok === false ? "bg-brick-500" : "bg-ink-300")} aria-hidden />
									<span className={cn("min-w-0 truncate text-caption", c.running ? "text-lagoon-700" : c.ok === false ? "text-brick-700" : "text-ink-900", c.args && !c.branch_label && "font-mono text-micro")} data-run-inputs-line={c.args ? "" : undefined}>{what || label}</span>
								</span>
								<span className="flex min-w-0 items-baseline gap-1 text-micro text-ink-600">
									{v != null && <span className="flex-shrink-0 font-mono tabular-nums text-ink-800">{mVal(typeof c.key_metric === "object" ? c.key_metric?.name ?? "" : "", v)}</span>}
									<span className="min-w-0 truncate">{c.running ? "running" : c.ok === false ? `failed ${when}` : when}{c.reused ? " · reused" : ""}</span>
								</span>
							</button>
							{!c.running && (
								<input type="checkbox" checked={isPicked} onChange={() => pick(c.ts)} aria-label={`Compare the run from ${when}`}
									className={cn("absolute right-1 top-1 h-3 w-3 cursor-pointer accent-plum-700", !isPicked && "opacity-0 focus:opacity-100 group-hover/run:opacity-100")} />
							)}
						</li>
					);
				})}
			</ul>
			{shown && (() => {
				const c = shown;
				const sec = dirIdToSec(c.ts);
				const label = c.running ? "Running" : c.ok ? "Succeeded" : c.ok === false ? "Failed" : "Ended";
				const what = runWhat(c);
				return (
					<div className="space-y-2 rounded-lg border border-ink-100 px-2.5 py-2" data-run-open={c.ts}>
						<div className="flex items-start gap-2 text-caption">
							<div className="min-w-0 flex-1">
								<p className={cn("truncate font-medium", c.running ? "text-lagoon-700" : c.ok === false ? "text-brick-700" : "text-ink-900")} title={c.args ? inputsWords(c.args, 12) : what || undefined}>{label}{what ? ` · ${what}` : ""}</p>
								<p className="text-micro text-ink-600">{sec ? fmtAgo(sec) : c.ts}{c.duration_s ? ` · took ${fmtDuration(c.duration_s)}` : ""}{c.reused ? ` · reused${c.measured_on ? ` (${c.measured_on})` : ""}` : ""}</p>
							</div>
							{c.running && (
								<button type="button" onClick={cancel} disabled={busy === "cancel"}
									className="flex-shrink-0 rounded-md border border-ink-200 px-1.5 py-0.5 text-micro text-ink-800 hover:border-brick-300 hover:text-brick-700 disabled:opacity-50">Cancel</button>
							)}
							<button type="button" onClick={() => setOpen("")} aria-label="Close this run" className="flex-shrink-0 rounded-md p-0.5 text-ink-600 hover:bg-ink-100 hover:text-ink-900"><X className="h-3.5 w-3.5" /></button>
						</div>
						{/* A running run shows its steps as they fill in. */}
						{c.running && <RunSteps app={app} loop={wf.id} ts={c.ts} running />}
						{detail === null ? <p className="text-micro text-ink-600" role="status">Reading the run…</p>
							: detail === false ? <p className="text-micro text-ink-600">This run&apos;s details aren&apos;t kept here — only its outcome{c.duration_s ? ` and time (${fmtDuration(c.duration_s)})` : ""}.</p>
							: <>
								{!c.running && (() => { const st = stepsFromCycle(detail, { app }); return st.length > 1 ? <StepProgress steps={st} /> : null; })()}
								<RunAnswerCard app={app} loop={wf.id} runId={c.ts} detail={detail} listRow={c} cycles={cycles} durationS={c.duration_s} />
							</>}
						<div className="flex flex-wrap items-center gap-1.5">
							{!c.running && <>
								<button type="button" onClick={() => mark(c.ts, "keep")} disabled={busy === c.ts} title="What this run learned carries forward"
									className="rounded-md border border-gold-300 bg-gold-50 px-2 py-0.5 text-micro font-medium text-gold-800 hover:bg-gold-100 disabled:opacity-50">Keep it</button>
								<button type="button" onClick={() => mark(c.ts, "discard")} disabled={busy === c.ts} title="What this run learned is dropped"
									className="rounded-md border border-ink-200 px-2 py-0.5 text-micro text-ink-800 hover:bg-ink-50 disabled:opacity-50">Discard it</button>
								<button type="button" onClick={() => setLogOf(logOf === c.ts ? null : c.ts)} aria-expanded={logOf === c.ts} data-run-log-toggle
									className="rounded-md border border-ink-200 px-2 py-0.5 text-micro text-ink-800 hover:bg-ink-50">{logOf === c.ts ? "Hide its log" : "Its log"}</button>
							</>}
							<Link to={runPath(app, wf.id, c.ts, c.running ? { live: "1" } : undefined)} className="ml-auto inline-flex items-center gap-1 text-micro text-ink-700 hover:text-ink-900 hover:underline">
								Open the run page <ArrowRight className="h-3 w-3" />
							</Link>
						</div>
						{logOf === c.ts && (
							<div className="h-80 overflow-hidden rounded-lg border border-ink-100" data-run-log>
								<Suspense fallback={<p className="p-2 text-micro text-ink-600" role="status">Reading its log…</p>}>
									<RunLog app={app} loop={wf.id} ts={c.ts} onBack={() => setLogOf(null)} backLabel="Hide" />
								</Suspense>
							</div>
						)}
					</div>
				);
			})()}
			{canMore && <button type="button" onClick={onMore} className="w-full rounded-lg border border-dashed border-ink-200 py-1.5 text-caption text-ink-700 hover:bg-ink-50">Load 40 more</button>}
			{picked.length > 0 && (
				<div className="sticky bottom-0 flex items-center gap-2 rounded-lg border border-plum-200 bg-plum-50 px-2.5 py-1.5 text-caption text-plum-900">
					<Scale className="h-3.5 w-3.5" aria-hidden />
					<span>{picked.length === 1 ? "Pick one more run" : `${picked.length} runs picked`}</span>
					<button type="button" onClick={() => setPicked([])} className="text-micro underline">clear</button>
					{picked.length >= 2 && (
						<Link to={compareHref(app, { runs: picked.map((ts) => ({ loop: wf.id, ts })) })}
							className="ml-auto rounded-md bg-plum-700 px-2 py-0.5 text-caption font-medium text-white hover:bg-plum-800">Compare {picked.length}</Link>
					)}
				</div>
			)}
		</div>
	);
}

// ── Compare ───────────────────────────────────────────────────────────────

/** The workflow a side's runs come from: itself, or its experiment's dispatch workflow. */
function sideLoop(side: CompareSide | null): string | null {
	if (!side) return null;
	if (side.kind === "workflow") return side.id;
	const e = side.exp;
	return e?.dispatch?.loop || e?.loops?.[0] || null;
}

/**
 * Values per metric for one side, from its last runs' full metrics (every
 * metric, not just the headline), so two sides compare on what they share:
 * a version of one experiment against a version of another, or a workflow.
 * A version keeps only its own runs (`metrics.arm`). Falls back to the
 * headline metric / the experiment's series where details aren't readable.
 */
function useSideValues(app: string, side: CompareSide | null): { byMetric: Map<string, number[]>; ready: boolean } {
	const loop = sideLoop(side);
	const { cycles } = useCycles(app, loop);
	const done = useMemo(() => (cycles || []).filter((c) => !c.running && c.ok !== false).slice(0, 20), [cycles]);
	const [details, setDetails] = useState<Array<Record<string, unknown> | null> | null>(null);
	const doneKey = done.map((c) => c.ts).join(",");
	useEffect(() => {
		if (!loop || cycles === null) { setDetails(null); return; }
		let live = true;
		Promise.all(done.map(async (c) => {
			const k = `${app}:${loop}:${c.ts}`;
			let d = detailCache.get(k);
			if (!d) { try { d = await me.cycleDetail(app, loop, c.ts); detailCache.set(k, d); } catch { return null; } }
			return (d.summary?.metrics as Record<string, unknown> | undefined) ?? null;
		})).then((rows) => { if (live) setDetails(rows.reverse()); });
		return () => { live = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, loop, doneKey, cycles === null]);
	const [series, setSeries] = useState<Array<{ ts: string; v: number }> | null>(null);
	const exp = side?.exp;
	const vid = side?.kind === "version" ? side.id : null;
	useEffect(() => {
		if (!exp || !vid) { setSeries(null); return; }
		let live = true;
		me.experiment(app, exp.id).then((d) => {
			const s = (d.series || []).find((x) => x.variant_id === vid);
			if (live) setSeries(s?.points ?? []);
		}).catch(() => { if (live) setSeries([]); });
		return () => { live = false; };
	}, [app, exp, vid]);
	return useMemo(() => {
		if (!side) return { byMetric: new Map(), ready: true };
		const by = runMetricValues(details ?? [], vid ?? undefined);
		if (side.kind === "workflow" && !by.size) {
			for (const c of [...done].reverse()) {
				const km = c.key_metric;
				const name = typeof km === "object" && km?.name ? km.name : "result";
				const v = keyValue(c);
				if (v != null) by.set(name, [...(by.get(name) ?? []), v]);
			}
		}
		if (side.kind === "version" && exp) {
			const name = exp.metric?.name || exp.metric_name || "result";
			if (!by.get(name)?.length && series?.length) by.set(name, series.map((p) => p.v));
		}
		const ready = side.kind === "version" ? series !== null && (details !== null || !loop) : details !== null || cycles !== null && !done.length;
		return { byMetric: by, ready };
	}, [side, details, series, exp, vid, done, loop, cycles]);
}

export function CompareView({ app, a, b, wf, spec, onPick }: {
	app: string; a: CompareSide; b: CompareSide | null; wf?: SpecWorkflow; spec?: AppSpec; onPick: () => void;
}) {
	const A = useSideValues(app, a);
	const B = useSideValues(app, b);
	const betterOf = (metric: string): "higher" | "lower" => {
		for (const w of spec?.workflows ?? []) for (const st of w.feedback) for (const m of st.metrics) if (m.name === metric) return m.better;
		if (a.exp?.metric?.name === metric) return a.exp.metric.higher_is_better === false ? "lower" : "higher";
		return "higher";
	};
	if (!b) {
		return (
			<div className="space-y-2">
				<p className="text-caption text-ink-700"><span className="font-medium text-ink-900">A: {a.label}</span>. Pick what to compare it with: a workflow or a version.</p>
				<Button size="sm" variant="secondary" onClick={onPick}><Scale className="h-3.5 w-3.5" />Pick B on the graph</Button>
				<p className="text-micro text-ink-600">Or hold ⇧ and click it.</p>
			</div>
		);
	}
	// What the sides are judged on: their workflows' feedback metrics and their
	// experiments' metrics. Everything else a run reports (seeds, sizes) is noise here.
	const declared = new Set<string>();
	for (const side of [a, b]) {
		const w = spec?.workflows.find((x) => x.id === sideLoop(side));
		for (const st of w?.feedback ?? []) for (const m of st.metrics) declared.add(m.name);
		const em = side.exp?.metric?.name || side.exp?.metric_name;
		if (em) declared.add(em);
	}
	const seen = [...new Set([...A.byMetric.keys(), ...B.byMetric.keys()])];
	const metrics = declared.size ? seen.filter((m) => declared.has(m)) : seen;
	const rows: Array<{ metric: string; a: SideStats | null; b: SideStats | null }> = metrics.map((m) => ({ metric: m, a: sideStats(A.byMetric.get(m) ?? []), b: sideStats(B.byMetric.get(m) ?? []) }));
	return (
		<div className="space-y-3">
			<div className="grid grid-cols-2 gap-2 text-caption">
				<div className="rounded-lg border border-ink-200 px-2 py-1.5"><div className="text-micro font-semibold text-ink-600">A</div><div className="truncate font-medium text-ink-900">{a.label}</div></div>
				<div className="rounded-lg border border-plum-200 px-2 py-1.5"><div className="text-micro font-semibold text-plum-700">B</div><div className="truncate font-medium text-ink-900">{b.label}</div></div>
			</div>
			{!A.ready || !B.ready ? <p className="text-caption text-ink-600" role="status">Reading both sides…</p>
				: rows.length === 0 ? <p className="text-caption text-ink-600">Neither side has a result to compare yet.</p>
					: rows.map((r) => {
						const better = betterOf(r.metric);
						const v = compareVerdict(mLabel(r.metric), r.a, r.b, better, { a: a.label, b: b.label });
						return (
							<div key={r.metric} className="space-y-1 rounded-lg border border-ink-100 px-2.5 py-2">
								<div className="flex items-baseline gap-2"><span className="text-caption font-medium text-ink-900">{mLabel(r.metric)}</span><span className="text-micro text-ink-600">{better === "lower" ? "lower is better" : "higher is better"}</span></div>
								<table className="w-full text-micro tabular-nums">
									<thead><tr className="text-ink-600"><th className="text-left font-normal" /><th className="text-right font-normal">runs</th><th className="text-right font-normal">average</th><th className="text-right font-normal">range</th></tr></thead>
									<tbody>
										{(["a", "b"] as const).map((k) => {
											const s = r[k];
											return (
												<tr key={k} className={cn(v.ahead === k && "font-semibold text-ink-900")}>
													<td className="text-left text-ink-700">{k.toUpperCase()}</td>
													<td className="text-right">{s?.n ?? 0}</td>
													<td className="text-right font-mono">{s ? mVal(r.metric, s.mean) : "—"}</td>
													<td className="text-right font-mono">{s ? `${mVal(r.metric, s.min)}–${mVal(r.metric, s.max)}` : "—"}</td>
												</tr>
											);
										})}
									</tbody>
								</table>
								<p className={cn("text-caption", v.tone === "ok" ? "text-gold-700" : v.tone === "attention" ? "text-ember-700" : "text-ink-600")}>{v.text}</p>
							</div>
						);
					})}
			<div className="flex flex-wrap gap-1.5">
				<button type="button" onClick={() => ask(`In ${appTitle(app)}, compare ${a.label} (A) with ${b.label} (B). Look at their runs and metrics, cite run ids, and explain why one is ahead or why they can't be told apart yet — and what run would settle it. Invent no numbers; start nothing.`, { app, workflow: wf?.id, compare: [a.id, b.id] })}
					className="inline-flex items-center gap-1 rounded-md border border-ink-200 px-2 py-1 text-caption text-ink-800 hover:bg-ink-50">
					<MessagesSquare className="h-3.5 w-3.5" />Ask why
				</button>
				<button type="button" onClick={onPick} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-caption text-ink-700 hover:bg-ink-50">Pick another B</button>
			</div>
		</div>
	);
}

// ── Feedback & metrics ────────────────────────────────────────────────────


// ── Node panel ────────────────────────────────────────────────────────────

export function NodePanel({ app, node, spec, save, editable, onSelect, onClose, style }: {
	app: string; node: SpecNode | { id: "__other"; title: string; parent: string }; spec: AppSpec;
	save: (edit: (t: string) => string) => Promise<unknown>; editable: boolean;
	onSelect: (graphId: string) => void; onClose: () => void; style?: React.CSSProperties;
}) {
	const other = node.id === "__other";
	const members = other
		? spec.workflows.filter((w) => w.helper && !(w.parent && spec.workflows.some((p) => p.id === w.parent)))
		: spec.workflows.filter((w) => w.node === node.id);
	const childNodes = spec.nodes.filter((n) => n.parent === node.id);
	const [title, setTitle] = useState(node.title);
	const [picking, setPicking] = useState(false);
	const [pick, setPick] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	useEffect(() => { setTitle(node.title); setPicking(false); setPick([]); }, [node.id, node.title]);
	const run = async (what: string, edit: (t: string) => string) => {
		setBusy(true);
		try { await save(edit); toast.success(what); } catch (e) { toast.error(`Couldn't ${what.toLowerCase()}`, { description: String((e as Error).message || e) }); } finally { setBusy(false); }
	};
	const parentLabel = spec.workflows.find((w) => w.id === node.parent) ? wfLabel(spec.workflows.find((w) => w.id === node.parent)!) : spec.nodes.find((n) => n.id === node.parent)?.title;
	const candidates = spec.workflows.filter((w) => !w.helper && w.node !== node.id);
	return (
		<PanelShell kicker={other ? "Housekeeping" : "Node"} title={node.title} onClose={onClose} label={`Node: ${node.title}`} style={style}
			sub={!other && parentLabel ? <div className="text-micro text-ink-600">Under {parentLabel}</div> : other ? <div className="text-micro text-ink-600">Workflows that keep the app running; they serve no one workflow.</div> : undefined}
			foot={!other && editable ? <>
				<Button size="sm" variant="secondary" onClick={() => setPicking((p) => !p)} disabled={busy}>Move here…</Button>
				<Button size="sm" variant="secondary" disabled={busy} onClick={() => run("Node added", (t) => addNode(t, "New node", node.id).text)}><Plus className="h-3.5 w-3.5" />New node inside</Button>
				<button type="button" disabled={busy} onClick={() => run("Node removed — what it held moved up", (t) => removeNode(t, node.id))} className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-caption text-ink-700 hover:bg-ink-100 hover:text-brick-700">
					<Trash2 className="h-3.5 w-3.5" />Remove node
				</button>
			</> : undefined}>
			<div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3.5 py-3">
				{!other && editable && (
					<form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (title.trim() && title.trim() !== node.title) void run("Node renamed", (t) => renameNode(t, node.id, title)); }}>
						<label className="sr-only" htmlFor={`node-name-${node.id}`}>Node name</label>
						<input id={`node-name-${node.id}`} value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-ink-200 bg-card px-2 text-caption text-ink-900" />
						<Button size="sm" type="submit" disabled={busy || !title.trim() || title.trim() === node.title}>Rename</Button>
					</form>
				)}
				{picking && (
					<div className="space-y-1 rounded-lg border border-plum-200 bg-plum-50/40 px-2.5 py-2">
						<div className="text-micro font-medium text-ink-700">Move these into {node.title}:</div>
						{candidates.length === 0 && <p className="text-micro text-ink-600">Nothing else to move.</p>}
						{candidates.map((w) => (
							<label key={w.id} className="flex items-center gap-2 text-caption text-ink-900">
								<input type="checkbox" checked={pick.includes(w.id)} onChange={(e) => setPick((p) => (e.target.checked ? [...p, w.id] : p.filter((x) => x !== w.id)))} />
								{wfLabel(w)}{w.parent && <span className="text-micro text-ink-600">a version of {w.parent}</span>}
							</label>
						))}
						<Button size="sm" disabled={!pick.length || busy} onClick={() => run(`Moved ${pick.length} into ${node.title}`, (t) => pick.reduce((acc, id) => setWorkflowNode(acc, id, node.id), t)).then(() => setPicking(false))}>Move {pick.length || ""}</Button>
					</div>
				)}
				<section className="space-y-1" aria-label="In this node">
					<h3 className="eyebrow">In it</h3>
					{members.length + childNodes.length === 0 && <p className="text-caption text-ink-600">Empty — use Move here… to put workflows in it.</p>}
					{childNodes.map((n) => (
						<button key={n.id} type="button" onClick={() => onSelect(`node:${n.id}`)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
							<span className="h-2 w-2 rounded-full border border-dashed border-plum-500" /><span className="text-ink-900">{n.title}</span><span className="ml-auto text-micro text-ink-600">node</span>
						</button>
					))}
					{members.map((w) => (
						<div key={w.id} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-caption hover:bg-ink-50">
							<button type="button" onClick={() => (other ? undefined : onSelect(`wf:${w.id}`))} className="flex min-w-0 flex-1 items-center gap-2 text-left">
								<span className="h-1.5 w-1.5 rounded-full bg-plum-500" /><span className="truncate text-ink-900">{wfLabel(w)}</span>
							</button>
							{!other && editable && (
								<button type="button" title="Move it out of this node" disabled={busy} onClick={() => run(`${wfLabel(w)} moved out`, (t) => setWorkflowNode(t, w.id, null))}
									className="text-micro text-ink-600 hover:text-ink-900">Move out</button>
							)}
						</div>
					))}
				</section>
				<p className="text-micro text-ink-600">Moving a workflow only changes where it sits on the graph; its definition and runs stay as they are.</p>
			</div>
		</PanelShell>
	);
}

// Re-exported for the variant sheet and tests.
export { addWorkflows };
