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
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, GitBranch, MessagesSquare, Pencil, Play, Plus, Scale, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { me, type MeCycleDetail, type MeCycleListItem, type MeExperiment, type MeWorkflowRow } from "@/api/me";
import type { AppSpec, FeedbackStep, SpecNode, SpecWorkflow } from "@/lib/app-spec";
import { addNode, removeNode, renameNode, setWorkflowNode, addWorkflows, setFeedback } from "@/lib/app-spec";
import { compareVerdict, runMetricValues, sideStats, type SideStats } from "@/lib/compare";
import { workflowStatusLine, fmtAgo, fmtDuration, dirIdToSec } from "@/lib/activity";
import { versionsOf, experimentLabel, shortStatus, workflowPress } from "@/lib/research-map";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { humanMetric, fmtMetricValue, measuredLine, runSaid } from "@/lib/run-answer";
import { instrumentName } from "@/lib/measure";
import { measurementSummaries, stageMeasuredOn } from "@/lib/measure-service";
import { addServiceSteps, andWords, stepFacts, suggestedSteps, type StepFacts } from "@/lib/service-steps";
import type { MeasureService } from "@/lib/measure-service";
import { setWorkflowShape } from "@/lib/workflow-shape";
import { useMeasureServices } from "@/hooks/useMeasureServices";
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
import { plainCause } from "@/lib/activity";
import { AskChatLink } from "@/components/ui/form-dialog";
import { legacyEditWords, legacyEditChatPrompt } from "@/lib/variant-form";
import { useRunWithInputs } from "@/components/research/RunWithInputs";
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
	useEffect(() => {
		// A page has nothing to close, but a form in it still goes Back on Esc.
		if (page && !onBack) return;
		const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") (onBack ?? onClose)(); };
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose, onBack, page]);
	return (
		<div role={page ? "region" : "dialog"} aria-label={label} style={style}
			className={page
				// One height for every tab (2026-11-30: "the three tabs don't have same
				// height"): on its own page the panel used to shrink to each tab's content.
				? "flex h-[calc(100vh-11rem)] min-h-[28rem] w-full flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e1"
				: "absolute right-3 top-12 z-[6100] flex w-[22rem] max-w-[48%] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 map-panel-in 2xl:w-[26rem]"}>
			<div className="space-y-1 border-b border-ink-100 px-3.5 pb-2.5 pt-3">
				<div className="flex items-center gap-2">
					{onBack && (
						<button type="button" onClick={onBack} aria-label={backLabel ?? "Back"} title={`${backLabel ?? "Back"} (Esc)`}
							className="-ml-1 inline-flex h-6 items-center gap-1 rounded-md px-1 text-caption text-ink-700 hover:bg-ink-100 hover:text-ink-900">
							<ArrowLeft className="h-3.5 w-3.5" />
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
	// The quiet verbs (New experiment · New variant) — one style, used by the row.
	const verbQuiet = "inline-flex h-8 flex-shrink-0 items-center gap-1 rounded-md px-2 text-caption text-ink-700 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-40";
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
		if (!page && (k === "dag" || k === "python" || k === "none")) { openEditWorkflow(app, wf.id, tab); return; }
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
			{/* The verbs, in plain sight: run it, try values of one input (a new
			    experiment), or make a changed copy (a new variant). Nothing new runs
			    until you press Run. Edit and Delete live in the header instead
			    (2026-12-03, operator: "edit and delete can go left to the chat
			    button, and no label") — one accent verb here, two quiet ones. */}
			<div className="flex flex-wrap items-center gap-1.5">
				{press.versions ? (
					// It feeds experiments: the press that counts runs versions of one
					// (the experiment's own Run button, priced there).
					ownExps.length === 1 ? (
						<Button size="sm" variant="accent" onClick={() => onSelect(`exp:${ownExps[0].id}`)} title={`Open ${experimentLabel(ownExps[0])} to run its versions`}>
							<Play className="h-3.5 w-3.5" />{press.label}
						</Button>
					) : (
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button size="sm" variant="accent"><Play className="h-3.5 w-3.5" />{press.label}</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" className="w-72">
								{ownExps.map((e) => (
									<DropdownMenuItem key={e.id} onSelect={() => onSelect(`exp:${e.id}`)} className="flex flex-col items-start gap-0">
										<span className="text-caption text-ink-900">{experimentLabel(e)}</span>
										<span className="text-micro text-ink-600">{shortStatus(e).text}</span>
									</DropdownMenuItem>
								))}
							</DropdownMenuContent>
						</DropdownMenu>
					)
				) : null}
				<Button size="sm" variant={press.versions ? "ghost" : "accent"} onClick={runNow} disabled={busy || running} aria-label={`${press.plainLabel}: ${wfLabel(wf)}`} title={press.plainTitle}>
					<Play className="h-3.5 w-3.5" />{running ? "Running…" : press.plainLabel}
				</Button>
				{/* Secondary + quiet: the two "make something" verbs, text on hover-free
				    buttons rather than four equal boxes under the title. */}
				<span className="mx-0.5 h-4 w-px bg-ink-200" aria-hidden />
				<button type="button" onClick={onTrySetups} title="Change one setting — each value becomes a version, compared on one number"
					className={verbQuiet}>
					<Plus className="h-3.5 w-3.5" />New experiment
				</button>
				<button type="button" onClick={onMakeVariant} disabled={!editable} title={editable ? "A new version of this workflow: its steps, data, compute or feedback changed" : "Install your own copy to change it"}
					className={verbQuiet}>
					<GitBranch className="h-3.5 w-3.5" />New version
				</button>
				{editable && scheduledAny && (
					<span className="ml-auto"><MoreVerbs app={app} wf={wf} row={row} /></span>
				)}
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
							onAddSteps={editable && !wf.legacy ? () => { setChooseFirst(true); setForm("edit"); } : undefined}
							onAddSuggested={editable && !wf.legacy ? async (list, services) => {
								// The measurement's own steps, in one click and one save (operator
								// 2026-12-07: "step 3 too complex") — wired exactly as the editor would.
								const sh = readShape(wf);
								const a = addServiceSteps({ stages: sh.kind === "chain" ? sh.stages : [], inputs: sh.inputs, feedback: wf.feedback }, list, services);
								try {
									await save((t) => {
										const x = setWorkflowShape(t, wf.id, { ...sh, kind: "chain", stages: a.stages, inputs: a.inputs });
										return a.feedback ? setFeedback(x, wf.id, a.feedback) : x;
									});
									toast.success(`Added ${andWords(list.map((x) => x.title))}`, { description: "Run it to see what each step reports." });
								} catch (e) {
									toast.error("Couldn't add the steps", { description: plainCause(String((e as Error)?.message ?? e)) });
								}
							} : undefined} />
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

// ── ⋯ : Pause / Resume (only where a schedule exists) ──────────────────────

/** The one verb left over: pause or resume the schedule (2026-12-03: Edit and
 *  Delete moved to the header beside the chat button). */
function MoreVerbs({ app, wf, row }: { app: string; wf: SpecWorkflow; row?: MeWorkflowRow }) {
	const paused = row?.enabled === false;
	const toggle = async () => {
		try {
			await me.patchLoop(app, wf.id, { enabled: paused });
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["workflows", "loops"] } }));
			toast.success(paused ? `${wfLabel(wf)} runs on its schedule again` : `${wfLabel(wf)} paused — it runs only when you press Run`);
		} catch (e) { toast.error("Couldn't change it", { description: String((e as Error).message || e) }); }
	};
	const quiet = "inline-flex h-8 items-center gap-1 rounded-md px-2 text-caption text-ink-700 hover:bg-ink-100 hover:text-ink-900";
	return <>
		<button type="button" onClick={toggle} className={quiet}>{paused ? "Resume schedule" : "Pause schedule"}</button>
	</>;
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


function OverviewView({ app, wf, spec, row, cycles, variants, exps, onSelect, onEditGoal, onAddSteps, onAddSuggested }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; row?: MeWorkflowRow; cycles: MeCycleListItem[] | null;
	variants: SpecWorkflow[]; exps: MeExperiment[]; onSelect: (id: string) => void;
	/** Open Edit on the goal (absent when the workflow can't be changed here). */
	onEditGoal?: () => void;
	/** Open the steps editor on "Add a service step" (absent when it can't be changed here). */
	onAddSteps?: () => void;
	/** Add these services as steps and save (absent when it can't be changed here). */
	onAddSuggested?: AddSuggested;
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
	// Sakana-style five lines; a line with nothing to say is left out.
	const lines: Array<[string, React.ReactNode]> = [];
	// A workflow a service measures (or whose steps are services) shows how it's built.
	const strip = wf.feedback.some((f) => f.module?.trim()) || chainStages(wf.steps).some((x) => x.module);
	// The workflow's goal leads, as on New workflow / Edit.
	lines.push(["Goal", wf.goal?.statement
		? <span className="line-clamp-3" title={wf.goal.statement}>{wf.goal.statement}</span>
		: onEditGoal ? <button type="button" onClick={onEditGoal} className="text-left text-ink-600 hover:underline">None yet — add one</button> : <span className="text-ink-600">None yet</span>]);
	if (wf.about) lines.push(["Asks", <span className="line-clamp-3" title={wf.about}>{wf.about}</span>]);
	for (const m of measures) lines.push(["Measured by", (
		<span className="space-y-0.5" data-measured-by>
			<span className="block text-ink-900" title={m.module}>{m.by}</span>
			<span className="block font-mono text-micro text-ink-700" title="What it's called with — Edit → Goal to change">{m.calledWith}</span>
			{m.gate && <span className="block text-micro text-ink-600">Go on only if <span className="font-mono">{m.gate}</span></span>}
		</span>
	)]);
	// No metrics, but the run said something (2026-12-01: Summary read "recorded
	// no results" beside an umbrella answer): say what it said.
	const saidNow = found.length ? [] : runSaid(latestDetail);
	lines.push(["Found", saidNow.length && !found.length ? (
		<span className="space-y-0.5" data-summary-said>
			{saidNow.slice(0, 2).map((p) => (
				<span key={p.name} className="block text-ink-900">
					{p.text != null ? <>&ldquo;{p.text.split("\n")[0].slice(0, 160)}&rdquo;</> : (p.fields ?? []).slice(0, 3).map((f) => `${f.label} ${f.value}`).join(" · ")}
					<span className="ml-1 font-mono text-nano text-ink-600">{p.name}</span>
				</span>
			))}
		</span>
	) : found.length ? (
		<span className="space-y-0.5">
			{found.slice(0, 4).map(({ m, l }) => (
				<span key={m.name} className="flex flex-wrap items-baseline gap-x-1.5">
					<span className="text-ink-700">{l.label}</span>
					<span className="font-mono tabular-nums text-ink-900">{l.value}</span>
					{l.target && <span className={cn("text-micro", l.met === true ? "text-gold-700" : l.met === false ? "text-brick-700" : "text-ink-600")}>{l.met === true ? "meets" : l.met === false ? "misses" : "aim"} {m.better === "lower" ? "≤" : "≥"} {l.target}</span>}
				</span>
			))}
		</span>
	) : cycles === null || loadingLatest ? <span className="text-ink-600">Reading its runs…</span> : cycles.length === 0 ? <span className="text-ink-600">{workflowPress(exps.filter((e) => (e.dispatch?.loop || e.loops?.[0]) === wf.id)).versions ? "No results yet: run versions of its experiment to get the first." : "No results yet: press Run to get the first."}</span> : <span className="text-ink-600">{workflowPress(exps.filter((e) => (e.dispatch?.loop || e.loops?.[0]) === wf.id)).found}</span>]);
	if (measured) lines.push(["Measured", <span className={measured.measured ? "text-ink-800" : "text-ember-700"}>{measured.text.replace(/^Measured on:?\s*/i, "")}</span>]);
	if (cost) lines.push(["Cost", cost]);
	if (parent) lines.push(["Built from", <button type="button" onClick={() => onSelect(`wf:${parent.id}`)} className="text-left text-ink-900 hover:underline">A version of {wfLabel(parent)}</button>]);
	return (
		<div className="space-y-3.5">
			{/* What it's for, then how it's built (its steps, the measurement last), then what it found. */}
			{[lines.filter(([k]) => k === "Goal" || k === "Asks"), "strip", lines.filter(([k]) => k !== "Goal" && k !== "Asks" && !(strip && (k === "Measured by" || k === "Measured")))].map((part, i) => (
				part === "strip" ? (strip ? <StepStrip key="strip" app={app} wf={wf} detail={latestDetail} onAddSteps={onAddSteps} onAddSuggested={onAddSuggested} /> : null) : (part as typeof lines).length ? (
					<dl key={i} className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1.5 text-caption">
						{(part as typeof lines).map(([k, v]) => (<Fragment key={k}><dt className="text-ink-600">{k}</dt><dd className="min-w-0 text-ink-900">{v}</dd></Fragment>))}
					</dl>
				) : null
			))}
			{(exps.length > 0 || variants.length > 0) && (
				<section aria-label="Under it" className="space-y-1">
					<h3 className="eyebrow">Under it</h3>
					{exps.map((e) => (
						<button key={e.id} type="button" onClick={() => onSelect(`exp:${e.id}`)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
							<span className="h-2 w-2 rounded-full bg-plum-500" /><span className="text-ink-900">{experimentLabel(e)}</span>
							<span className="ml-auto text-micro text-ink-600">{versionsOf(e).length} versions</span>
						</button>
					))}
					{variants.map((v) => (
						<button key={v.id} type="button" onClick={() => onSelect(`wf:${v.id}`)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption hover:bg-ink-50">
							<GitBranch className="h-3 w-3 text-plum-600" /><span className="text-ink-900">{wfLabel(v)}</span>
							<span className="ml-auto text-micro text-ink-600">version</span>
						</button>
					))}
				</section>
			)}
			{row && <WorkflowInsights slug={row.slug} knownRuns={cycles?.length ?? 0} />}
		</div>
	);
}

// ── Steps: the workflow as a graph ────────────────────────────────────────

const STEP_TONE: Record<StepFacts["status"], { words: string; cls: string }> = {
	done: { words: "done", cls: "text-gold-700" },
	reused: { words: "reused", cls: "text-gold-700" },
	failed: { words: "failed", cls: "text-brick-700" },
	held: { words: "held", cls: "text-ember-700" },
	filtered: { words: "stopped the run", cls: "text-ember-700" },
	skipped: { words: "skipped", cls: "text-ink-600" },
	waiting: { words: "not run yet", cls: "text-ink-600" },
};

/** How the workflow is built, left to right, each with what it said on the
 *  latest run (2026-12-07: "how the hardware and workload looks like?" → "I
 *  still don't see workflow construction with simulator as feedback/
 *  measurement"). Its steps — service steps by name; a step graph or Python
 *  step as one card; none yet as a dashed card offering service steps — then
 *  the measurement, last, as every run ends with it. Drawn for any workflow a
 *  service measures, or whose steps are services. */
type AddSuggested = (list: MeasureService[], services: MeasureService[]) => Promise<void>;

function StepStrip({ app, wf, detail, onAddSteps, onAddSuggested }: { app: string; wf: SpecWorkflow; detail: MeCycleDetail | null; onAddSteps?: () => void; onAddSuggested?: AddSuggested }) {
	const stages = chainStages(wf.steps);
	const measures = wf.feedback.filter((f) => f.module?.trim()).map((f) => ({ use: f.step, inputs: f.inputs ?? {}, module: f.module }));
	const serviceSteps = stages.some((s) => s.module);
	const shown = serviceSteps || measures.length > 0;
	const services = useMeasureServices(app, shown);
	// A step graph's file, read once, to tell an empty one ("no steps yet") from a drawn one.
	const kind = readShape(wf).kind;
	const dagPath = kind === "dag" && !serviceSteps ? stepsFile({ kind, python: "", dag: wf.steps.dag ?? "" }) : null;
	const [graph, setGraph] = useState<"empty" | "drawn" | null>(null);
	const [adding, setAdding] = useState(false);
	useEffect(() => {
		if (!dagPath || !shown) return;
		let live = true;
		me.appFile(app, dagPath).then((r) => { if (live) setGraph(emptyStepGraph(r.content) ? "empty" : "drawn"); }).catch(() => { if (live) setGraph("empty"); });
		return () => { live = false; };
	}, [app, dagPath, shown]);
	if (!shown) return null;
	const rows = (detail?.summary as Record<string, unknown> | undefined)?.stages;
	const stepCards = serviceSteps ? stepFacts(stages, rows, services) : [];
	const measureCards = stepFacts(measures, rows, services).map((f) => {
		// A run that is only the measurement may record its numbers on the run, not as a stage.
		if (f.status !== "waiting" || !detail) return f;
		const svc = measures.find((m) => m.use === f.id);
		const one = stepFacts([{ use: f.id, inputs: {}, module: svc?.module }], [{ loop: f.id, status: detail.ok === false ? "failed" : "done", metrics: detail.summary?.metrics ?? {} }], services)[0];
		const on = stageMeasuredOn(detail.summary) ?? measuredLine(detail.summary?.metrics as Record<string, unknown> | undefined)?.text;
		return { ...one, ...(on ? { measuredOn: on.replace(/^Measured on:?\s*/i, "") } : {}) };
	});
	const own = !serviceSteps
		? kind === "python" ? { title: "Python step", words: `commands/${wf.steps.python}.py` }
		: kind === "dag" && graph === "drawn" ? { title: "Step graph", words: "its own steps, drawn on the canvas" }
		: kind === "chain" ? { title: `${stages.length} workflow${stages.length === 1 ? "" : "s"}`, words: stages.map((x) => loopLabel("", x.use)).join(" → ") }
		: kind === "skills" ? { title: "Skills", words: (wf.steps.skills ?? []).join(", ") }
		: kind === "module" ? { title: "A service", words: wf.steps.module ?? "" }
		: kind === "dag" && graph === null ? null
		: { title: "", words: "" } // none, or an empty step graph
		: null;
	const card = "min-w-0 flex-1 space-y-0.5 rounded-lg border bg-card px-2.5 py-1.5";
	// The measurement's app names the steps it usually runs first: offered as one
	// click where steps can go (none yet, an empty graph, or service steps).
	const canTakeSteps = kind === "none" || (kind === "dag" && graph === "empty") || (kind === "chain" && stages.every((s) => s.module));
	const suggestion = onAddSuggested && canTakeSteps ? suggestedSteps(wf.feedback, stages, services) : null;
	const addSuggested = async () => {
		if (!suggestion || !onAddSuggested) return;
		setAdding(true);
		try { await onAddSuggested(suggestion.missing, services); } finally { setAdding(false); }
	};
	const suggestCard = suggestion && (
		<li className="flex items-stretch" data-step="suggested">
			<div className={cn(card, "space-y-1 border-dashed border-gold-300 bg-transparent")}>
				<span className="block text-caption font-medium text-ink-900">{serviceSteps ? `Add ${andWords(suggestion.missing.map((x) => x.title))}` : "No steps yet"}</span>
				<p className="text-micro text-ink-600">
					{suggestion.measure.by} runs {suggestion.measure.title} after{" "}
					<span className="text-ink-800">{suggestion.steps.map((x) => x.title).join(" → ")}</span>. They show the workload, the hardware and whether the design fits.
				</p>
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
					<Button size="sm" onClick={addSuggested} disabled={adding} data-add-suggested-steps>
						<Plus className="h-3.5 w-3.5" />{adding ? "Adding…" : serviceSteps ? "Add them" : "Add these steps"}
					</Button>
					{onAddSteps && <button type="button" onClick={onAddSteps} data-add-service-step className="text-micro text-ink-600 hover:text-ink-900 hover:underline">Choose steps yourself</button>}
				</div>
			</div>
		</li>
	);
	// Top to bottom: the panel is narrow, and a run goes down the list.
	const gateOf = (id: string) => wf.feedback.find((x) => x.step === id)?.gate;
	const factCard = (f: StepFacts, measure: boolean) => (
		<div className={cn(card, measure ? "border-gold-300" : "border-ink-200")}>
			<div className="flex items-baseline gap-1.5">
				<span className="truncate text-caption font-medium text-ink-900" title={f.id}>{f.title}</span>
				{measure && <span className="shrink-0 text-nano text-gold-700">measures each run</span>}
				<span className={cn("ml-auto shrink-0 text-nano", STEP_TONE[f.status].cls)}>{STEP_TONE[f.status].words}</span>
			</div>
			{f.numbers.length > 0 && (
				<p className="flex flex-wrap gap-x-2.5 text-micro">
					{f.numbers.map((n) => <span key={n.name} className="whitespace-nowrap"><span className="text-ink-600">{mLabel(n.name)}</span> <span className="font-mono tabular-nums text-ink-900">{mVal(n.name, n.value)}</span></span>)}
				</p>
			)}
			{f.measuredOn && <p className="line-clamp-2 text-nano text-ink-600" title={f.measuredOn}>{f.measuredOn}</p>}
			{measure && gateOf(f.id) && <p className="text-nano text-ink-600">Go on only if <span className="font-mono">{gateOf(f.id)}</span></p>}
		</div>
	);
	return (
		<section aria-label="How it's built" className="space-y-1.5" data-step-strip>
			<h3 className="eyebrow">How it&apos;s built{detail ? ", on the latest run" : ""}</h3>
			<ol className="space-y-1 border-l-2 border-ink-100 pl-2">
				{stepCards.map((f, i) => (
					<li key={f.id} className="flex items-stretch" data-step={f.id} data-status={f.status}>
						{factCard(f, false)}
					</li>
				))}
				{suggestCard}
				{own && !suggestCard && (own.title ? (
					<li className="flex items-stretch" data-step="own">
						<div className={cn(card, "border-ink-200")}>
							<span className="block truncate text-caption font-medium text-ink-900">{own.title}</span>
							<p className="line-clamp-3 text-micro text-ink-600" title={own.words}>{own.words}</p>
						</div>
					</li>
				) : (
					<li className="flex items-stretch" data-step="none">
						<div className={cn(card, "border-dashed border-ink-300 bg-transparent")}>
							<span className="block text-caption font-medium text-ink-800">No steps yet</span>
							<p className="text-micro text-ink-600">Each run is just the measurement. Steps before it can show what the workload and hardware look like.</p>
							{onAddSteps && <button type="button" onClick={onAddSteps} data-add-service-step className="inline-flex items-center gap-1 text-micro font-medium text-gold-700 hover:underline"><Plus className="h-3 w-3" />Add service steps</button>}
						</div>
					</li>
				))}
				{measureCards.map((f, i) => (
					<li key={`m:${f.id}`} className="flex items-stretch" data-step={f.id} data-measure data-status={f.status}>
						{factCard(f, true)}
					</li>
				))}
			</ol>
		</section>
	);
}



// ── Setup: what it's made of + its feedback ───────────────────────────────







// ── Runs ──────────────────────────────────────────────────────────────────

/** A run pressed but not finished (identity's in-flight row): what it is doing
 *  now, from its fleet job's status, read every 4 s while it shows. */
function InFlightRun({ row, onCancel, cancelling }: { row: MeCycleListItem; onCancel: () => void; cancelling: boolean }) {
	const [job, setJob] = useState<LiveJob | null>(null);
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
				<button type="button" onClick={onCancel} disabled={cancelling}
					className="ml-auto flex-shrink-0 rounded-md border border-ink-200 px-1.5 py-0.5 text-micro text-ink-800 hover:border-brick-300 hover:text-brick-700 disabled:opacity-50">Cancel</button>
			</div>
			<p className="border-t border-lagoon-100 px-2.5 py-1.5 text-micro text-ink-800" role="status">{liveRunLine(row, job)}</p>
		</li>
	);
}

function RunsView({ app, wf, cycles, canMore, onMore, onChanged }: {
	app: string; wf: SpecWorkflow; cycles: MeCycleListItem[] | null;
	canMore: boolean; onMore: () => void; onChanged: () => void;
}) {
	const [open, setOpen] = useState<string | null>(null);
	// null = reading; false = this run's detail can't be read here (some
	// workflows keep only the run's row, not its folder).
	const [detail, setDetail] = useState<MeCycleDetail | null | false>(null);
	const [picked, setPicked] = useState<string[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	useEffect(() => {
		if (!open) { setDetail(null); return; }
		let live = true;
		setDetail(null);
		me.cycleDetail(app, wf.id, open).then((d) => { if (live) setDetail(d); }).catch(() => { if (live) setDetail(false); });
		return () => { live = false; };
	}, [app, wf.id, open]);
	if (cycles === null) return <p className="text-caption text-ink-600" role="status">Reading its runs…</p>;
	if (!cycles.length) return <p className="text-caption text-ink-600">No runs yet. Press Run to start one.</p>;
	const ordered = [...cycles.filter((c) => c.running), ...cycles.filter((c) => !c.running)];
	const inFlight = ordered.filter((c) => c.in_flight);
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
			<ul className="space-y-1" aria-label={`Runs of ${wfLabel(wf)}`}>
				{inFlight.map((c) => <InFlightRun key={`live-${c.ts}`} row={c} onCancel={cancel} cancelling={busy === "cancel"} />)}
				{ordered.filter((c) => !c.in_flight).map((c) => {
					const sec = dirIdToSec(c.ts);
					const v = keyValue(c);
					const label = c.running ? "Running" : c.ok ? "Succeeded" : c.ok === false ? "Failed" : "Ended";
					const isOpen = open === c.ts;
					return (
						<li key={c.ts} className={cn("rounded-lg border", isOpen ? "border-plum-200" : c.running ? "border-lagoon-200" : "border-ink-100")}>
							<div className="flex items-center gap-2 px-2 py-1.5 text-caption">
								{!c.running ? (
									<input type="checkbox" checked={picked.includes(c.ts)} onChange={() => pick(c.ts)} aria-label={`Compare the run from ${sec ? fmtAgo(sec) : c.ts}`}
										className="h-3.5 w-3.5 flex-shrink-0 accent-plum-700" />
								) : <span className="w-3.5 flex-shrink-0" />}
								<button type="button" onClick={() => setOpen(isOpen ? null : c.ts)} aria-expanded={isOpen}
									className="flex min-w-0 flex-1 items-center gap-2 text-left hover:underline decoration-ink-300">
									<span className={cn("h-2 w-2 flex-shrink-0 rounded-[2px]", c.running ? "bg-lagoon-500 animate-lumen-breathe" : c.ok ? "bg-gold-500" : "bg-brick-500")} />
									<span className={cn("font-medium", c.running ? "text-lagoon-700" : c.ok ? "text-ink-900" : "text-brick-700")}>{label}</span>
									<span className="whitespace-nowrap text-ink-600">{sec ? fmtAgo(sec) : c.ts}</span>
									{c.duration_s ? <span className="whitespace-nowrap text-micro text-ink-600">· {fmtDuration(c.duration_s)}</span> : null}
									{c.branch_label && <span className="truncate text-micro text-plum-700">{c.branch_label}</span>}
									{/* The inputs it ran with (2026-12-01): "city=Singapore". */}
									{c.args && <span className="min-w-0 truncate font-mono text-micro text-ink-700" title={inputsWords(c.args, 12)} data-run-inputs-line>{inputsWords(c.args)}</span>}
									{c.reused && <span className="rounded-full bg-plum-50 px-1.5 text-micro text-plum-700" title={c.measured_on || "Answered by an identical earlier measurement"}>reused</span>}
								</button>
								{v != null && <span className="flex-shrink-0 font-mono text-micro tabular-nums text-ink-800">{mVal(typeof c.key_metric === "object" ? c.key_metric?.name ?? "" : "", v)}</span>}
								{c.running && (
									<button type="button" onClick={cancel} disabled={busy === "cancel"}
										className="flex-shrink-0 rounded-md border border-ink-200 px-1.5 py-0.5 text-micro text-ink-800 hover:border-brick-300 hover:text-brick-700 disabled:opacity-50">Cancel</button>
								)}
							</div>
							{/* A running run shows its steps as they fill in. */}
							{c.running && (
								<div className="border-t border-ink-100 px-2.5 py-2">
									<RunSteps app={app} loop={wf.id} ts={c.ts} running />
								</div>
							)}
							{isOpen && (
								<div className="space-y-2 border-t border-ink-100 px-2.5 py-2">
									{detail === null ? <p className="text-micro text-ink-600" role="status">Reading the run…</p>
										: detail === false ? <p className="text-micro text-ink-600">This run's details aren't kept here — only its outcome{c.duration_s ? ` and time (${fmtDuration(c.duration_s)})` : ""}.</p>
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
										</>}
										<Link to={runPath(app, wf.id, c.ts)} className="ml-auto inline-flex items-center gap-1 text-micro text-ink-700 hover:text-ink-900 hover:underline">
											Open the full log <ArrowRight className="h-3 w-3" />
										</Link>
									</div>
								</div>
							)}
						</li>
					);
				})}
			</ul>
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
