// WorkflowSheet — "New workflow": one sheet, and nothing runs.
//
// It asks one question first — how is it made?
//   · Write its steps: VariantSheet's sections with no parent (steps or code,
//     data, compute, feedback, name and node) — VariantSheetBody, reused.
//   · Steps in order: steps run one after another, each passing its results
//     to the next (`steps: {workflows: [...]}`). A step is a workflow this app
//     already has, or a measurement by a service (`{module, inputs}` — 2026-12-06,
//     operator: "measurement is a kind of node in workflow, instead of it's a
//     workflow by itself"), so it is open even on an app with no workflows yet.
//   · or describe it in chat: pre-fills the chat (the person presses send).
//
// Before saving it says what will happen ("Creates ‘X’ in <app>. It runs only
// when you press Run."). Saving is ONE spec edit through lib/app-spec
// addWorkflows (always `run: manual`) and useAppGraph's save. No run request
// is ever made from here.
//
// Opened by the app's research home: see ./new-workflow (openNewWorkflow,
// useNewWorkflowRequests, useNewWorkflowParam for ?new=1).

import { clearFormMemo, formMemoKey, readFormMemo, writeFormMemo } from "@/lib/form-memo";
import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AuthContext } from "@/hooks/useAuth";
import { ArrowDown, ArrowLeft, ArrowUp, Code2, Gauge, GitBranch, Link2, ListOrdered, Loader2, Plus, Trash2, Workflow as WorkflowIcon } from "lucide-react";
import { ServiceChooser } from "./ServiceChooser";
import { serviceMetricWords, type MeasureService } from "@/lib/measure-service";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { AskChatLink, FormFooter } from "@/components/ui/form-dialog";
import { WORKFLOW_DRAFT_EVENT, holdWorkflowDraft, type ChatWorkflowDraft } from "@/lib/draft-bus";
import { appTitle } from "@/components/workflow/AppCard";
import { useAppGraph } from "@/hooks/useAppGraph";
import { addWorkflows, nodeIdFrom, type AppSpec, type FeedbackStep, type SpecWorkflow } from "@/lib/app-spec";
import {
	buildChain, chainFeedback, chainRowFor, chainable, createdToast, createsSentence, idProblem, measureRowFor,
	newWorkflowChatPrompt, newWorkflowName, passesOnRow, saveErrorWords, type ChainRow,
} from "@/lib/variant-form";
import { Choice, FeedbackEditor, InputRowsEditor, SectionTitle, VariantSheetBody, field, type VariantSheetProps } from "./VariantSheet";

import type { EditTab } from "./new-workflow";
export { openNewWorkflow, newWorkflowPath, useNewWorkflowParam, useNewWorkflowRequests, NEW_WORKFLOW_EVENT, openEditWorkflow, useEditWorkflowRequests, EDIT_WORKFLOW_EVENT } from "./new-workflow";

type Save = VariantSheetProps["save"];

export interface WorkflowSheetProps {
	app: string;
	/** The app's spec and useAppGraph's save. Leave both out and the sheet reads them itself. */
	spec?: AppSpec;
	save?: Save;
	onClose: () => void;
	/** Called with the new workflow's id once it is saved (select it on the graph). */
	onCreated?: (id: string) => void;
	/** Open straight on one path instead of the question. */
	start?: Step;
	/** Edit this workflow (its id) in the same canvas: the same tabs, filled in, and Save. */
	edit?: string;
	/** The tab Edit opens on (default: Steps). */
	editTab?: EditTab;
	/** New: put it in this node (the graph's "+" leaf under a folder). */
	node?: string;
	/** New: a variant of this workflow (the graph's "+" leaf under a workflow) —
	 *  the same page, with Make a variant's form, instead of a sheet at the
	 *  right edge (2026-12-03: "some nodes click add a workflow, still show
	 *  right most panel, not swapping to the workflow page"). */
	variantOf?: string;
}

type Step = "choose" | "steps" | "chain";

const wfName = (w: SpecWorkflow) => newWorkflowName(w.id, w.title);

export function WorkflowSheet(props: WorkflowSheetProps) {
	if (props.spec && props.save) return <Sheet {...props} spec={props.spec} save={props.save} />;
	return <SheetReadingSpec {...props} />;
}

/** Without a spec handed in: read it (the same cache the graph uses). */
function SheetReadingSpec(props: WorkflowSheetProps) {
	const { graph, error, save } = useAppGraph(props.app);
	if (graph && !error) return <Sheet {...props} spec={graph.spec} save={save} />;
	return (
		<Shell title="New workflow" subtitle="It runs only when you press Run." busy={false} onClose={props.onClose}>
			<div className="flex-1 px-5 py-4">
				{error
					? <p role="alert" className="text-caption text-brick-700">{error} — close this and try again.</p>
					: <p className="text-caption text-ink-600 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />Reading the app…</p>}
			</div>
		</Shell>
	);
}

/** The frame: Studio's middle canvas, with the chat docked beside it (2026-11-30:
 *  "the workflow creation — can chat with AI? … if that's happening, pop up panel
 *  seems not suitable"). A pop-up covered the chat; here the chat stays usable the
 *  whole time and can be handed the draft. Same header and footer as every form.
 *  "← Research" and Esc go back (not while saving; Esc in a field or an open
 *  dialog belongs to it). Fills the canvas height so the step graph keeps its room. */
function Shell({ kicker, title, subtitle, busy, onClose, children }: { kicker?: string; title: string; subtitle: string; busy: boolean; tall?: boolean; onClose: () => void; children: ReactNode }) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || busy) return;
			const t = e.target as HTMLElement | null;
			if (document.querySelector("[role=dialog]")) return;
			if (t && (t.closest("input, textarea, select, [contenteditable=true], [role=listbox]"))) return;
			onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [busy, onClose]);
	return (
		<section aria-label={title} data-workflow-sheet data-canvas
			className="flex h-[calc(100vh-8.5rem)] min-h-[36rem] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e1 animate-in fade-in slide-in-from-bottom-1 duration-200">
			<header className="border-b border-ink-200 px-5 pb-3 pt-3">
				<button type="button" onClick={() => { if (!busy) onClose(); }} disabled={busy}
					className="mb-1.5 inline-flex items-center gap-1 text-micro text-ink-600 hover:text-ink-900 hover:underline disabled:opacity-50">
					<ArrowLeft className="h-3 w-3" aria-hidden />Research
				</button>
				{kicker && <p className="eyebrow text-ink-600">{kicker}</p>}
				<h2 className="font-display text-h3 font-normal text-ink-900">{title}</h2>
				<p className="mt-1 text-caption text-ink-600">{subtitle}</p>
			</header>
			{children}
		</section>
	);
}

function Sheet(props: WorkflowSheetProps & { spec: AppSpec; save: Save }) {
	const editing = props.edit ? props.spec.workflows.find((w) => w.id === props.edit) : undefined;
	if (props.edit) return <EditSheet {...props} wf={editing} />;
	const of = props.variantOf ? props.spec.workflows.find((w) => w.id === props.variantOf) : undefined;
	if (of) return <VariantPage {...props} of={of} />;
	return <NewSheet {...props} />;
}

/** A variant on the New workflow page: Make a variant's form, full page. */
function VariantPage({ app, spec, save, onClose, onCreated, of }: WorkflowSheetProps & { spec: AppSpec; save: Save; of: SpecWorkflow }) {
	const [busy, setBusy] = useState(false);
	return (
		<Shell kicker="New version" title={`A new version of ${wfName(of)}`} subtitle="Change its steps, data, compute or feedback. It runs only when you press Run." busy={busy} tall onClose={onClose}>
			<VariantSheetBody key={of.id} app={app} parent={of} spec={spec} save={save} appName={spec.title || appTitle(app)} onClose={onClose} onBusy={setBusy}
				onCreated={(ids) => { if (ids[0]) onCreated?.(ids[0]); }} />
		</Shell>
	);
}

/** Edit: the New workflow canvas on an existing workflow (same tabs, Save). */
function EditSheet({ app, spec, save, onClose, wf, editTab }: WorkflowSheetProps & { spec: AppSpec; save: Save; wf?: SpecWorkflow }) {
	const [busy, setBusy] = useState(false);
	const name = wf ? wfName(wf) : "";
	return (
		<Shell kicker="Edit workflow" title={wf ? name : "Edit workflow"} subtitle="Its goal, data, steps, compute and name — the same tabs as New workflow. Nothing runs until you press Run." busy={busy} tall onClose={onClose}>
			{wf
				? <VariantSheetBody key={wf.id} app={app} spec={spec} save={save} appName={spec.title || appTitle(app)} edit={wf} initialTab={editTab} onClose={onClose} onBusy={setBusy} initialChange={wf.steps.python ? "code" : "steps"} />
				: <div className="flex-1 px-5 py-4"><p role="alert" className="text-caption text-brick-700">This workflow is no longer in the app — close this and pick it again.</p></div>}
		</Shell>
	);
}

function NewSheet({ app, spec, save, onClose: close, onCreated, start = "choose", node }: WorkflowSheetProps & { spec: AppSpec; save: Save }) {
	const appName = spec.title || appTitle(app);
	// Which screen it is on survives a refresh (lib/form-memo); the form keeps its own.
	const memoKey = formMemoKey(app, "sheet");
	const [memo] = useState(() => readFormMemo<{ step: Step | "service"; how: "steps" | "code" }>(memoKey));
	// "service" was the standalone measure path (retired 2026-12-06): it is a step now.
	const [step, setStep] = useState<Step>(() => { const s = memo?.step ?? start; return s === "service" ? "chain" : s; });
	const [busy, setBusy] = useState(false);
	// Graph or code is chosen HERE, once (2026-11-30: "streamline with the previous page").
	const [how, setHow] = useState<"steps" | "code">(memo?.how ?? "steps");
	useEffect(() => { writeFormMemo(memoKey, { step, how }); }, [memoKey, step, how]);
	const onClose = () => { clearFormMemo(memoKey); close(); };
	const role = useContext(AuthContext)?.user?.role;
	const isAdmin = role === "admin" || role === "super_admin";
	// A draft from the chat while this page shows "How is it made?": go to the steps,
	// where the form takes it (lib/draft-bus).
	useEffect(() => {
		const on = (e: Event) => { const d = (e as CustomEvent<ChatWorkflowDraft>).detail; if (d) holdWorkflowDraft(d); setHow("steps"); setStep("steps"); };
		window.addEventListener(WORKFLOW_DRAFT_EVENT, on);
		return () => window.removeEventListener(WORKFLOW_DRAFT_EVENT, on);
	}, []);

	const askChat = () => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt: newWorkflowChatPrompt(appName), context: { app } } }));
		toast.success("It's in the chat — press send; its draft opens here for you to check and create.");
		onClose();
	};

	const subtitle = step === "steps"
		? "Its steps, the data it reads, where it runs and what judges each run. It runs only when you press Run."
		: step === "chain"
			? "Steps that run one after another — workflows this app has, or a measurement by a service; each passes its results on to the next. It runs only when you press Run."
			: `Something ${appName} will measure the same way every time. It runs only when you press Run.`;

	return (
		<Shell title="New workflow" subtitle={subtitle} busy={busy} tall={step !== "choose"} onClose={onClose}>
			{step === "choose" && (
				<>
					<div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
						<h3 className="text-body font-semibold text-ink-900">How is it made?</h3>
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<PathCard
								path="steps" icon={WorkflowIcon} title="Draw the steps"
								hint="Put its steps on a graph and connect them. Then its data, compute and feedback."
								onPick={() => { setHow("steps"); setStep("steps"); }}
							/>
							<PathCard
								path="code" icon={Code2} title="Write the code"
								hint="One Python step that does the whole run. Then its data, compute and feedback."
								off={isAdmin ? undefined : "Admins only"}
								onPick={() => { setHow("code"); setStep("steps"); }}
							/>
							<PathCard
								path="chain" icon={ListOrdered} title="Steps in order"
								hint={`Steps that run one after another: workflows ${appName} has, or a measurement by a service — like the MLSys simulator. Each passes its results to the next. No code.`}
								onPick={() => setStep("chain")}
							/>
						</div>
						<span data-path="chat" className="block"><AskChatLink onClick={askChat}>or describe it in chat — it asks what to measure and drafts the workflow for you to approve</AskChatLink></span>
					</div>
					<FormFooter onCancel={onClose} />
				</>
			)}
			{step === "steps" && (
				<VariantSheetBody
					app={app} spec={spec} save={save} appName={appName}
					onClose={onClose} onBack={() => setStep("choose")} onBusy={setBusy} initialChange={how} initialNode={node}
					onCreated={(ids) => { clearFormMemo(memoKey); if (ids[0]) onCreated?.(ids[0]); }}
				/>
			)}
			{step === "chain" && (
				<ChainBuilder
					app={app} appName={appName} spec={spec} save={save} initialNode={node}
					onClose={onClose} onBack={() => setStep("choose")} onBusy={setBusy}
					onCreated={(id) => { clearFormMemo(memoKey); onCreated?.(id); }}
				/>
			)}
		</Shell>
	);
}

function PathCard({ path, icon: Icon, title, hint, off, onPick }: {
	path: Step | "code"; icon: typeof GitBranch; title: string; hint: string; off?: string; onPick: () => void;
}) {
	return (
		<button
			type="button"
			data-path={path}
			disabled={!!off}
			aria-disabled={!!off}
			onClick={onPick}
			className={cn(
				"text-left rounded-xl border p-4 transition-colors sm:min-h-28 flex flex-col",
				off ? "border-ink-200 bg-ink-50 cursor-not-allowed" : "border-ink-200 bg-card hover:border-gold-300 hover:bg-gold-50/40 lumen-press",
			)}
		>
			<span className="flex items-center gap-2">
				<Icon className={cn("w-4 h-4", off ? "text-ink-500" : "text-gold-700")} aria-hidden />
				<span className={cn("text-body font-medium", off ? "text-ink-700" : "text-ink-900")}>{title}</span>
				{off && <span className="ml-auto rounded-full border border-ink-200 bg-card px-2 py-0.5 text-nano text-ink-700 whitespace-nowrap">{off}</span>}
			</span>
			<span className="block text-caption text-ink-600 mt-1.5">{hint}</span>
		</button>
	);
}

// ── Steps in order ───────────────────────────────────────────────────────

function ChainBuilder({ app, appName, spec, save, onClose, onBack, onBusy, onCreated, initialNode }: {
	app: string; appName: string; spec: AppSpec; save: Save; initialNode?: string;
	onClose: () => void; onBack: () => void; onBusy: (b: boolean) => void; onCreated?: (id: string) => void;
}) {
	const pool = useMemo(() => chainable(spec), [spec]);
	const byId = useMemo(() => new Map(spec.workflows.map((w) => [w.id, w])), [spec.workflows]);
	const taken = useMemo(() => spec.workflows.map((w) => w.id), [spec.workflows]);
	const autoId = (t: string) => (t.trim() ? nodeIdFrom(t, taken).slice(0, 48) : nodeIdFrom("new workflow", taken));

	const [stages, setStages] = useState<ChainRow[]>([]);
	const [title, setTitle] = useState("");
	const [id, setId] = useState(() => autoId(""));
	// Feedback follows the last stage until it is edited here.
	const [ownFeedback, setOwnFeedback] = useState<FeedbackStep[] | null>(null);
	const feedback = ownFeedback ?? chainFeedback(spec, stages);
	// Opened from a folder's "+" leaf: it goes in that folder unless changed here.
	const preset = initialNode && spec.nodes.some((n) => n.id === initialNode) ? initialNode : undefined;
	const [placementMode, setPlacementMode] = useState<"under" | "into">(preset ? "into" : "under");
	const [intoNode, setIntoNode] = useState(preset ?? spec.nodes[0]?.id ?? "");
	const [busy, setBusyState] = useState(false);
	const setBusy = (b: boolean) => { setBusyState(b); onBusy(b); };
	const [error, setError] = useState<string | null>(null);

	const name = newWorkflowName(id, title);
	const idWhy = idProblem(id.trim(), taken);
	const [adding, setAdding] = useState(false);
	const addService = useCallback((svc: MeasureService) => { setStages((s) => [...s, measureRowFor(svc, s)]); setAdding(false); }, []);
	const blocked = !stages.length ? "Add the first step." : idWhy ? idWhy : placementMode === "into" && !intoNode ? "Pick a node to put it in." : null;

	const move = (i: number, by: -1 | 1) => setStages((s) => {
		const j = i + by;
		if (j < 0 || j >= s.length) return s;
		const next = [...s];
		[next[i], next[j]] = [next[j], next[i]];
		return next;
	});

	const create = async () => {
		setError(null);
		let built;
		try {
			built = buildChain({ id, title, stages, feedback, placement: placementMode === "into" ? { mode: "into", node: intoNode } : { mode: "under" } }, spec);
		} catch (e) {
			setError((e as Error).message);
			return;
		}
		setBusy(true);
		try {
			await save((t) => addWorkflows(t, built.entries));
			toast.success(createdToast(name));
			onCreated?.(built.ids[0]);
			onClose();
		} catch (e) {
			setError(saveErrorWords(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
				<section aria-label="Steps, in order" className="space-y-3">
					<SectionTitle n={1} title="Steps, in order" hint="A workflow this app has, or a measurement by a service. Each step can use the results of the one before." />
					{stages.length === 0 && !adding && (
						<p className="rounded-xl border border-dashed border-ink-300 px-3 py-4 text-caption text-ink-600 text-center">No steps yet. Add the one that runs first.</p>
					)}
					<ol className="space-y-0" data-chain-stages>
						{stages.map((row, i) => {
							const w = row.module ? undefined : byId.get(row.use);
							const label = row.module ? `Measure: ${row.service?.title ?? row.use}` : w ? wfName(w) : newWorkflowName(row.use);
							return (
								<li key={i} data-chain-stage={i + 1} data-measure={row.module ? row.use : undefined}>
									{i > 0 && <PassesOn {...passesOnRow(stages[i - 1], row, i + 1, spec)} />}
									<div className={cn("rounded-xl border bg-card p-3 space-y-2", row.module ? "border-gold-300" : "border-ink-200")}>
										<div className="flex items-center gap-2 min-w-0">
											<span className="w-5 h-5 rounded-full bg-ink-900 text-white text-micro flex items-center justify-center tabular-nums flex-shrink-0">{i + 1}</span>
											{row.module && <Gauge className="w-4 h-4 text-gold-700 flex-shrink-0" aria-hidden />}
											<span className="min-w-0 flex-1">
												<span className="block text-meta font-medium text-ink-900 truncate">{label}</span>
												{row.module
													? <span className="block text-micro text-ink-600 truncate">{row.service?.by && row.service.by !== "this app" ? `from ${row.service.by} · ` : ""}{serviceMetricWords(row.service?.metrics ?? [])}</span>
													: w?.about && <span className="block text-micro text-ink-600 truncate">{w.about}</span>}
											</span>
											<span className="flex items-center flex-shrink-0">
												<IconButton label={`Move ${label} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-3.5 h-3.5" /></IconButton>
												<IconButton label={`Move ${label} down`} disabled={i === stages.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-3.5 h-3.5" /></IconButton>
												<IconButton label={`Remove ${label}`} danger onClick={() => setStages((s) => s.filter((_, j) => j !== i))}><Trash2 className="w-3.5 h-3.5" /></IconButton>
											</span>
										</div>
										<div className="pl-7">
											<div className="text-caption font-medium text-ink-700 mb-1">{row.module ? "What it's called with" : "Inputs"}</div>
											<InputRowsEditor
												rows={row.inputs}
												own={w?.inputs ?? {}}
												onChange={(inputs) => setStages((s) => s.map((x, j) => (j === i ? { ...x, inputs } : x)))}
											/>
										</div>
									</div>
								</li>
							);
						})}
					</ol>
					{adding ? (
						<ServiceChooser app={app} appName={appName} save={save} busy={busy} onPick={addService} onCancel={() => setAdding(false)} />
					) : (
						<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
							<label className="inline-flex items-center gap-1.5 text-caption text-gold-700 font-medium">
								<Plus className="w-3.5 h-3.5" aria-hidden />
								<select
									value=""
									aria-label={stages.length ? "Add a step" : "Add the first step"}
									data-chain-add
									onChange={(e) => {
										const v = e.target.value;
										if (v === MEASURE) { setAdding(true); return; }
										const w = byId.get(v);
										if (w) setStages((s) => [...s, chainRowFor(w)]);
									}}
									className={cn(field, "w-auto py-1 text-gold-700 font-medium")}
								>
									<option value="">{stages.length ? "Add a step" : "Add the first step"}</option>
									<option value={MEASURE}>Measure with a service…</option>
									{pool.length > 0 && (
										<optgroup label={`A workflow ${appName} has`}>
											{pool.map((w) => <option key={w.id} value={w.id}>{wfName(w)}</option>)}
										</optgroup>
									)}
								</select>
							</label>
							<p className="ml-auto text-caption text-ink-700" data-chain-stops>Stops at the first step that fails, or misses its “go on only if”.</p>
						</div>
					)}
				</section>

				<section aria-label="Feedback and metrics" className="space-y-3">
					<SectionTitle n={2} title="Feedback & metrics" hint={ownFeedback ? "What judges each run." : "Starts as each measurement's metrics, then the last workflow's feedback. Add a “go on only if” to a step to stop runs that miss it."} />
					<FeedbackEditor value={feedback} onChange={setOwnFeedback} />
				</section>

				<section aria-label="Name and node" className="space-y-3">
					<SectionTitle n={3} title="Name and node" />
					<div className="rounded-xl border border-ink-200 bg-card p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
						<div>
							<label htmlFor="chain-title" className="text-caption font-medium text-ink-700">Title</label>
							<input id="chain-title" value={title} placeholder="e.g. Screen designs, then check the winners" className={cn(field, "mt-1")}
								onChange={(e) => { const t = e.target.value; if (id === autoId(title)) setId(autoId(t)); setTitle(t); }} />
						</div>
						<div>
							<label htmlFor="chain-id" className="text-caption font-medium text-ink-700">Id</label>
							<input id="chain-id" value={id} aria-invalid={!!idWhy}
								onChange={(e) => setId(e.target.value.toLowerCase().replace(/[\s-]+/g, "_"))}
								className={cn(field, "mt-1 font-mono", idWhy && "border-brick-500")} />
							{idWhy && <p className="text-caption text-brick-700 mt-1">{idWhy}</p>}
						</div>
					</div>
					{spec.nodes.length > 0 && (
						<fieldset className="space-y-2">
							<legend className="text-caption font-medium text-ink-700 mb-1">Where it goes on the map</legend>
							<Choice name="chain-placement" checked={placementMode === "under"} onPick={() => setPlacementMode("under")}>
								At the top, beside the app's other workflows
							</Choice>
							<Choice name="chain-placement" checked={placementMode === "into"} onPick={() => setPlacementMode("into")}>
								<span className="flex-1 flex flex-wrap items-center gap-2">
									Into the node
									<select value={intoNode} onChange={(e) => { setIntoNode(e.target.value); setPlacementMode("into"); }} aria-label="Existing node" className={cn(field, "w-auto py-1")}>
										{spec.nodes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
									</select>
								</span>
							</Choice>
						</fieldset>
					)}
				</section>
			</div>

			<footer className="border-t border-ink-200 px-5 py-3 space-y-2 bg-ink-50/60">
				{error && <p role="alert" className="text-caption text-brick-700">{error}</p>}
				{!error && blocked && <p className="text-caption text-ink-600">{blocked}</p>}
				{!error && !blocked && <p data-creates className="text-caption text-ink-800">{createsSentence(name, appName)}</p>}
				<div className="flex items-center justify-end gap-2">
					<Button variant="ghost" size="sm" onClick={onBack} disabled={busy} className="mr-auto">
						<ArrowLeft className="w-3.5 h-3.5" />Back
					</Button>
					<Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
					<Button variant="accent" size="sm" onClick={create} disabled={busy || !!blocked}>
						{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitBranch className="w-3.5 h-3.5" />}
						Create workflow
					</Button>
				</div>
			</footer>
		</>
	);
}

const MEASURE = "__measure__";

/** The line between two steps: what the next one can use, and what it does use. */
function PassesOn({ line, uses }: { line: string; uses: string[] }) {
	return (
		<div className="flex items-start gap-1.5 py-1.5 pl-3 text-caption text-ink-600" data-passes-on>
			<ArrowDown className="w-3.5 h-3.5 mt-0.5 text-plum-600 flex-shrink-0" aria-hidden />
			<span className="min-w-0">
				{line}
				{uses.length > 0 && (
					<span className="ml-1.5 inline-flex items-center gap-1 rounded-md bg-plum-50 px-1.5 py-px text-micro font-medium text-plum-700 align-middle" data-uses>
						<Link2 className="w-3 h-3" aria-hidden />uses {uses.join(", ")}
					</span>
				)}
			</span>
		</div>
	);
}

function IconButton({ label, disabled, danger, onClick, children }: { label: string; disabled?: boolean; danger?: boolean; onClick: () => void; children: ReactNode }) {
	return (
		<button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
			className={cn("p-1.5 rounded text-ink-600 disabled:opacity-40 disabled:cursor-not-allowed", danger ? "hover:text-brick-700" : "hover:text-ink-900 hover:bg-ink-100")}>
			{children}
		</button>
	);
}

export default WorkflowSheet;
