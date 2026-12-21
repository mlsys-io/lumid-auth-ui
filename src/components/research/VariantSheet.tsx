// VariantSheet — "Make a variant" (and, with no parent, "New workflow").
//
// A variant is a workflow made from another workflow by changing its steps,
// code, data or compute. Everything about it settles in this one sheet, in
// five sections: how it changes · data · compute · feedback & metrics · name
// and node. Create saves ONE spec edit (lib/app-spec addWorkflows, built by
// lib/variant-form buildVariants) together with its definition file, through
// the `save` that useAppGraph provides (409 → it re-reads and retries once).
//
// Nothing made here runs on its own: every new workflow is `run: manual`, and
// there is deliberately no schedule field — runs are started by hand.
//
// "Describe it" doesn't save anything: it pre-fills the chat with the parent's
// definition and the description, asking for a proposal to approve.
//
// With no parent this is the "Write its steps" path of the New workflow sheet
// (WorkflowSheet.tsx), which mounts VariantSheetBody inside its own dialog and
// offers the chat as a link on its first step — so the body then drops the
// "Describe it" card and says, before saving, exactly what will be created.

import { historyKeys, useEditHistory } from "@/lib/use-edit-history";
import { lazy, Suspense, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { clearFormMemo, formMemoKey, readFormMemo, writeFormMemo } from "@/lib/form-memo";
import { InputValueField, OverridesField } from "@/components/research/InputValueField";
import { ArrowDown, ArrowLeft, ArrowUp, Check, Code2, Gauge, GitBranch, Loader2, MessagesSquare, Plus, Redo2, Shuffle, Sparkles, Trash2, Undo2, Workflow as WorkflowIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { me } from "@/api/me";
import { AuthContext } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { openServiceSteps } from "@/components/research/new-workflow";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { WorkflowDataPicker } from "@/components/research/DataDialog";
import { InputsEditor } from "@/components/research/InputsEditor";
import { readGraphInputs, undeclaredReads } from "@/lib/workflow-inputs";
import StepsCanvas from "@/components/research/StepsCanvas";
const CodeEditor = lazy(() => import("@/components/ui/code-editor"));
import { parse as parseYaml } from "yaml";
import { inferCompute } from "@/lib/compute-infer";
import { DEFAULT_RUN_SITE, isRunSite, type RunSite } from "@/lib/run-site";
import { parseTable, tableText } from "@/lib/data-table";
import { DRAFT_APPLY_EVENT, WORKFLOW_DRAFT_EVENT, classifyDraftPiece, markDraftOpen, setDraftSnapshot, takeWorkflowDraft, type ChatWorkflowDraft } from "@/lib/draft-bus";
import { AskChatLink, Field, FormFooter, FormTabs, fieldCls } from "@/components/ui/form-dialog";
import { ComputePicker } from "@/components/compute/ComputePicker";
import { addWorkflows, measureStepId, nodeIdFrom, setFeedback, setWorkflowGoal, type AppGoal, type AppSpec, type FeedbackStep, type GoalLimit, type SpecWorkflow } from "@/lib/app-spec";
import { OWN_FILE_WORDS, isWorkflowFile, ownFileRefusal, readShape, setWorkflowShape, setWorkflowTitle, stepsFile } from "@/lib/workflow-shape";
import { plainCause } from "@/lib/activity";
import { innerKnobs, inputChoices, inputOrigin, reportsChips, serviceRefWords, type MeasureService } from "@/lib/measure-service";
import { ServiceChooser } from "@/components/research/ServiceChooser";
import { useMeasureServices } from "@/hooks/useMeasureServices";
import { inputsNode, setMeasureInput } from "@/lib/workflow-graph";
import { dagPick, dagServiceId, workflowDag, DAG_DATA, DAG_INPUTS, DAG_MEASURE_NEW, dagMeasureId } from "@/lib/workflow-dag";
import { parseLumilake } from "@/workflow/adapters/lumilake";
import type { WfInput } from "@/lib/workflow-inputs";
import type { Stage } from "@/lib/service-steps";
const WorkflowDagCanvas = lazy(() => import("@/components/research/WorkflowDagCanvas"));
import { addServiceSteps, andWords, dropArg, moveStage, moveWords, removeStage, renameArg, serviceOf, stepsStillNeeded, suggestedSteps, wireOf, wireValue, type StepPlace } from "@/lib/service-steps";
import { readParentsIfEmpty, addNode, afterMeasure, ancestors, askIsEmpty, asRunSummary, changeKind, connect, descendants, disconnect, freeFileName, freeId, graphProblems, isBranched, parentsOf, refsIn, renameNode, setNeeds, settingsWords, stageKind, withNeeds, stepReadsWords } from "@/lib/step-graph";
import { AskFields, KIND_WORDS, kindIcon, NodeWires, OpFields, opLabel, RunsAfter, StepTypePicker, WhenItRuns, type StepChoice, type Upstream } from "@/components/research/StepNodePanel";
import { limitProblem } from "@/lib/form-checks";
import { LUMILAKE_REGISTRY, seedParams } from "@/workflow/registry/lumilake";
import { inputLabel } from "@/lib/modules";
import { isLongText } from "@/lib/version-form";
import type { WfEdit } from "@/workflow/model";
import {
	BLANK_CODE, BLANK_DAG, EMPTY_STEPS_WORDS, buildVariants, dagIsEmpty, codePath, createdToast, createsSentence, dagPath, describePrompt, draftChatPrompt, draftSnapshotText, syncDataSteps, type DataStepSource, idProblem, inputRowsFrom,
	inputValue, measurementFor, newWorkflowName, saveErrorWords, suggestId, type ChangeKind, type InputRow, type Placement, type VariantRow,
	rowAfterEdit,
} from "@/lib/variant-form";

// The DAG editor (canvas + inspector) is heavy; load it only when "Edit the steps" opens.

export interface VariantSheetProps {
	app: string;
	/** The workflow to make a variant of; absent = a new workflow. */
	parent?: SpecWorkflow;
	spec: AppSpec;
	/** useAppGraph's save: applies `edit` to the newest spec and writes it with `files`. */
	save: (edit: (text: string) => string, files?: Array<{ path: string; content: string }>) => Promise<unknown>;
	onClose: () => void;
	onCreated?: (ids: string[]) => void;
}

export interface VariantSheetBodyProps extends VariantSheetProps {
	/** With no parent: the app's name for "Creates ‘…’ in <app>", and Back to the sheet's first step. */
	appName?: string;
	onBack?: () => void;
	/** Reports whether a save is in flight (the dialog mustn't close mid-save). */
	onBusy?: (busy: boolean) => void;
	/** A new workflow's way of making its steps, already chosen on the first page ("steps" | "code"). */
	initialChange?: ChangeKind;
	/** Edit this workflow in place: the New workflow tabs, filled in from it, and Save (2026-11-30). */
	edit?: SpecWorkflow;
	/** The tab Edit opens on ("feedback" = Goal, "how" = Steps); default Steps. */
	initialTab?: "how" | "data" | "inputs" | "compute" | "feedback" | "name";
	/** A new workflow goes in this node (the graph's "+" leaf under a folder). */
	initialNode?: string;
}

type Loaded = { state: "idle" } | { state: "loading" } | { state: "ok"; text: string } | { state: "error"; why: string };

/** The shared input look (components/ui/form-dialog), kept under its old name for callers. */
export const field = fieldCls;

const wfName = (w: SpecWorkflow) => w.title || w.id;

/** What "Edit the steps" changes, said for the workflow's own kind of steps (2026-12-15: a workflow of service steps,
 *  Workload → Hardware → Compose → Simulate, was called "Python code"). */
function parentStepsHint(parent: SpecWorkflow | null | undefined): string {
	if (!parent) return "Draw the steps on a graph.";
	const kind = readShape(parent).kind;
	if (kind === "dag") return "Change the step graph. The version gets its own copy.";
	if (kind === "chain") return "Add, remove or rewire its steps. The version gets its own copy.";
	if (kind === "python") return "This one is Python code — see its steps here.";
	return "Add steps before its measurement.";
}

export function VariantSheet(props: VariantSheetProps) {
	const { parent } = props;
	const label = parent ? "New workflow from this one" : "New workflow";
	const [busy, setBusy] = useState(false);
	return (
		<Dialog open onOpenChange={(o) => { if (!o && !busy) props.onClose(); }}>
			<DialogContent
				aria-label={label}
				onInteractOutside={(e) => { if (busy) e.preventDefault(); }}
				className={SHEET_CLASS}
			>
				<header className="px-5 pt-5 pb-3 border-b border-ink-200 pr-12">
					<DialogTitle className="font-display text-h3 text-ink-900 font-normal">{label}</DialogTitle>
					<DialogDescription className="text-caption text-ink-600 mt-1">
						{parent
							? <>A new workflow made from <span className="font-medium text-ink-800">{wfName(parent)}</span>. It runs only when you start it.</>
							: <>A new workflow in this app. It runs only when you start it.</>}
					</DialogDescription>
				</header>
				<VariantSheetBody {...props} onBusy={setBusy} />
			</DialogContent>
		</Dialog>
	);
}

/** The right-hand sheet both VariantSheet and WorkflowSheet open in. */
export const SHEET_CLASS = "max-w-2xl flex max-h-[90vh] flex-col gap-0 p-0 overflow-hidden"; // centred, like every Studio form (no right-hand sheets, 2026-12-06)

/** The sheet's sections and footer, without the dialog around them. */
export function VariantSheetBody({ app, parent, spec, save, onClose, onCreated, appName, onBack, onBusy, initialChange, edit, initialTab, initialNode }: VariantSheetBodyProps) {
	const role = useContext(AuthContext)?.user?.role;
	const isAdmin = role === "admin" || role === "super_admin";
	const taken = useMemo(() => spec.workflows.map((w) => w.id), [spec.workflows]);

	// 1 · how it changes
	const [change, setChange] = useState<ChangeKind>(initialChange ?? (parent ? "same" : "steps"));
	const [description, setDescription] = useState("");
	const [dag, setDag] = useState<Loaded>({ state: "idle" });
	const [code, setCode] = useState<Loaded>({ state: "idle" });
	const [dagText, setDagText] = useState("");
	const [codeText, setCodeText] = useState("");
	// 2–4 · data, compute, feedback (from the parent)
	const from = parent ?? edit;
	const [data, setData] = useState<string[]>(from?.data ?? []);
	const [compute, setCompute] = useState<{ site?: string; gpu?: string }>(() => {
		if (parent) return parent.compute ?? {};
		const c = (edit?.compute ?? {}) as { site?: unknown; gpu?: unknown };
		return Object.fromEntries(Object.entries({ site: c.site, gpu: c.gpu }).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v)]));
	});
	const [feedback, setFeedbackState] = useState<FeedbackStep[]>(from?.feedback.map((f) => ({ ...f, metrics: f.metrics.map((m) => ({ ...m })), ...(f.inputs ? { inputs: { ...f.inputs } } : {}) })) ?? []);
	const setFeedbackForm = setFeedbackState;
	// 5 · name and node (Edit keeps the workflow's id; only its title changes)
	const [rows, setRows] = useState<VariantRow[]>(() => [edit
		? { id: edit.id, title: edit.title ?? "", inputs: inputRowsFrom(edit.inputs ?? {}) }
		: { id: suggestId(parent?.id ?? "", taken), title: "", inputs: inputRowsFrom(parent?.inputs ?? {}) }]);
	// Opened from a folder's "+" leaf: it goes in that folder unless changed.
	const presetNode = !parent && initialNode && spec.nodes.some((n) => n.id === initialNode) ? initialNode : undefined;
	// A copy goes directly under the workflow it is made from unless a folder is asked for (2026-12-20: the default was
	// a new folder named "Made from …", a third name beside the Id and Title that learners didn't understand).
	const [placementMode, setPlacementMode] = useState<Placement["mode"]>(presetNode ? "into" : "under");
	const [nodeTitle, setNodeTitle] = useState(parent ? `Made from ${wfName(parent)}` : "");
	const [intoNode, setIntoNode] = useState(presetNode ?? spec.nodes[0]?.id ?? "");

	const [busy, setBusyState] = useState(false);
	const setBusy = (b: boolean) => { setBusyState(b); onBusy?.(b); };
	const [error, setError] = useState<string | null>(null);
	// A new workflow's id follows its title until the id is edited by hand — a copy's too (it starts as
	// "<parent>_variant", and typing the Title "My case" makes it my_case; 2026-12-20, it never followed).
	const autoId = (title: string) => (title.trim() ? nodeIdFrom(title, taken).slice(0, 48) : suggestId(parent?.id ?? "", taken));
	const newName = newWorkflowName(rows[0]?.id ?? "", rows[0]?.title ?? "");

	// The edited workflow's file version, sent back as base_sha so a concurrent change isn't overwritten.
	const fileSha = useRef("");
	// Edit of a layout-v2 workflow: the path read as its step graph is the workflow's OWN file
	// (workflows/<id>.yaml), so it has no separate step graph. Its steps (a chain's stages) are edited
	// here and saved in the merged spec, which the scheduler writes back into that file; nothing is
	// ever written over it directly (lib/workflow-shape ownFileRefusal).
	const [ownFile, setOwnFile] = useState(false);
	// Load the parent's definition the first time its card opens.
	useEffect(() => {
		if (change === "steps" && dag.state === "idle") {
			// Only fills an empty form: a chat draft applied in the same mount must win (functional updates).
			if (edit) {
				// Edit: the workflow's own steps file; one that isn't there yet starts blank and Save creates it.
				const named = stepsFile(readShape(edit));
				const path = named ?? `workflows/${edit.id}.yaml`;
				setDag({ state: "loading" });
				me.appFile(app, path)
					.then((r) => {
						if (!named && isWorkflowFile(r.content)) {
							setOwnFile(true); setDag({ state: "ok", text: BLANK_DAG }); setDagText(BLANK_DAG); setStepsVersion((v) => v + 1); return;
						}
						fileSha.current = r.sha; setDag({ state: "ok", text: r.content }); setDagText(r.content); setStepsVersion((v) => v + 1); })
					.catch((e) => {
						if ((e as { status?: number }).status === 404) { setDag({ state: "ok", text: BLANK_DAG }); setDagText(BLANK_DAG); setStepsVersion((v) => v + 1); return; }
						setDag({ state: "error", why: `Couldn't read ${path}: ${plainCause((e as Error)?.message)}` });
					});
				return;
			}
			if (!parent) { setDag((d) => (d.state === "idle" ? { state: "ok", text: BLANK_DAG } : d)); setDagText((t) => t || BLANK_DAG); return; }
			const path = parent.steps.dag ? dagPath(parent.steps.dag) : parent.steps.python ? codePath(parent.steps.python) : null;
			if (!path) return;
			setDag({ state: "loading" });
			me.appFile(app, path)
				.then((r) => { setDag({ state: "ok", text: r.content }); if (parent.steps.dag) setDagText(r.content); })
				.catch((e) => setDag({ state: "error", why: `Couldn't read ${path}: ${plainCause((e as Error)?.message)}` }));
		}
		if (change === "code" && code.state === "idle") {
			const py = (parent ?? edit)?.steps.python;
			if (!py) { setCode((c) => (c.state === "idle" ? { state: "ok", text: BLANK_CODE } : c)); setCodeText((t) => t || BLANK_CODE); return; }
			const path = codePath(py);
			setCode({ state: "loading" });
			me.appFile(app, path)
				.then((r) => { fileSha.current = r.sha; setCode({ state: "ok", text: r.content }); setCodeText(r.content); })
				.catch((e) => setCode({ state: "error", why: `Couldn't read ${path}: ${plainCause((e as Error)?.message)}` }));
		}
	}, [change, dag.state, code.state, parent, app]); // eslint-disable-line react-hooks/exhaustive-deps

	// Why Create is off right now, in words (null = it can go).
	const blocked: string | null = (() => {
		if (change === "describe") return null;
		if (change === "steps") {
			if (parent && !parent.steps.dag) return parent.steps.python
				? "This workflow's steps are Python code — change them with “Edit the code”."
				: "This workflow has no step graph to edit — pick another way to change it.";
			if (dag.state !== "ok") return dag.state === "error" ? dag.why : "Loading the steps…";
		}
		if (change === "code") {
			// Edit: a non-admin can still change the data, compute, goal and name of a Python workflow — just not its code.
			if (!isAdmin && !edit) return "Only admins can save code, because a Python step runs on the machines as written. Describe the change instead, and an admin can approve it.";
			if (code.state !== "ok") return code.state === "error" ? code.why : "Loading the code…";
		}
		for (const [i, r] of rows.entries()) {
			if (edit) break;
			const why = idProblem(r.id.trim(), taken, rows.slice(0, i).map((x) => x.id.trim()));
			if (why) return `${r.id || `Workflow ${i + 1}`}: ${why}`;
		}
		if (placementMode === "new" && !nodeTitle.trim()) return "Give the new node a name.";
		if (placementMode === "into" && !intoNode) return "Pick a node to put it in.";
		return null;
	})();

	const placement: Placement = placementMode === "new" ? { mode: "new", title: nodeTitle } : placementMode === "into" ? { mode: "into", node: intoNode } : { mode: "under" };

	const askChat = () => {
		window.dispatchEvent(new CustomEvent("studio:ask", {
			detail: { prompt: describePrompt(app, description, parent), context: { app, ...(parent ? { workflow: parent.id } : {}) } },
		}));
		toast.success("It's in the chat — press send, then approve the proposal.");
		onClose();
	};

	// The node files that changed (a Python step's code, a step graph's YAML), for the save
	// batch. A file new in this editor is named now, after the workflow and the step as they
	// are at Save ("<workflow>_<step>"), not as they were when the step was added.
	const finalNodes = (wfId: string): { stages: Stage[]; files: Array<{ path: string; content: string; base_sha?: string }> } => {
		const files: Array<{ path: string; content: string; base_sha?: string }> = [];
		const next = stages.map((st) => {
			const path = nodeFilePath(st);
			const f = path ? nodeFiles[path] : undefined;
			if (!f || f.state !== "ok") return st;
			let out = st;
			if (!f.orig && !f.sha) {
				const name = `${wfId}_${st.use}`.replace(/[^A-Za-z0-9_]/g, "_");
				out = st.python !== undefined ? { ...st, python: name } : { ...st, dag: name };
			}
			if (f.text !== f.orig) files.push({ path: nodeFilePath(out), content: f.text.endsWith("\n") ? f.text : `${f.text}\n`, ...(f.sha ? { base_sha: f.sha } : {}) });
			return out;
		});
		return { stages: next, files };
	};
	const nodeFileWrites = () => finalNodes(edit?.id ?? (rows[0]?.id.trim() || "new")).files;

	const create = async () => {
		if (change === "describe") return askChat();
		setError(null);
		let built;
		try {
			built = buildVariants({
				change, dagText, codeText, rows, data, compute, feedback, placement, ...(dagMode ? { stages: finalNodes(rows[0]?.id.trim() || "new").stages } : {}),
			}, spec, parent ?? draftParentWf);
		} catch (e) {
			setError((e as Error).message);
			return;
		}
		{ const lp = parent ? null : limitProblem(goalLimit.metric, goalLimit.value); if (lp) { setError(lp); return; } }
		setBusy(true);
		try {
			// The goal goes on the workflow itself; a variant keeps its parent's.
			const lim = goalLimit.metric && goalLimit.value.trim() && Number.isFinite(Number(goalLimit.value)) ? [{ metric: goalLimit.metric, op: goalLimit.op, value: Number(goalLimit.value) }] : undefined;
			const gm = allMetrics.find((m) => m.name === goalMetric);
			const wfGoal: AppGoal | null = parent
				? parent.goal ?? null
				: goalText.trim() ? { statement: goalText.trim(), ...(gm ? { metric: gm.name, better: gm.better } : {}), ...(lim ? { limits: lim } : {}) } : null;
			const entries = wfGoal ? built.entries.map((e) => ({ ...e, goal: wfGoal })) : built.entries;
			const files = [...built.files, ...nodeFileWrites()];
			await save((t) => addWorkflows(t, entries, built.node), files.length ? files : undefined);
			const n = built.ids.length;
			toast.success(parent
				? `Made ${n === 1 ? `the version ${built.ids[0]}` : `${n} versions`} of ${wfName(parent)}. Run ${n === 1 ? "it" : "them"} when you're ready.`
				: createdToast(newName));
			clearFormMemo(memoKey);
			onCreated?.(built.ids);
			onClose();
		} catch (e) {
			setError(saveErrorWords(e));
		} finally {
			setBusy(false);
		}
	};

	const saveEdit = async () => {
		if (!edit) return;
		setError(null);
		setBusy(true);
		try {
			const before = readShape(edit);
			// An empty step graph is never saved as the steps (2026-12-06): with a
			// measurement the workflow has no steps; without one, say what's missing.
			const empty = change !== "code" && dagIsEmpty(dagText);
			const kind = stages.length && change !== "code" && empty ? "chain" as const : change === "code" ? "python" as const : empty ? "none" as const : "dag" as const;
			// A layout-v2 workflow whose steps the editor doesn't draw (a service, a skills list): they stay as written.
			const keepSteps = ownFile && kind === "none" && before.kind !== "chain";
			if (!keepSteps && empty && !measured && !stages.length) { setError(`${EMPTY_STEPS_WORDS}.`); return; }
			const shape = {
				...before, kind, stages: kind === "chain" ? finalNodes(edit.id).stages : before.stages,
				dag: kind === "dag" ? before.dag || edit.id : before.dag,
				python: kind === "python" ? before.python || edit.id : before.python,
				data, site: compute.site ?? "", gpu: compute.gpu ?? "",
				inputs: (rows[0]?.inputs ?? []).filter((r) => r.key.trim()).map((r) => ({ name: r.key.trim(), value: r.value })),
			};
			const base = JSON.parse(editBase ?? "[]") as unknown[];
			const stepsText = change === "code" ? codeText : dagText;
			const path = empty || kind === "chain" ? null : stepsFile(shape);
			const files = [...(path && (change === "code" ? stepsText : stepsMeaning(stepsText)) !== base[0] ? [{ path, content: stepsText, base_sha: fileSha.current }] : []), ...nodeFileWrites()];
			// A layout-v2 workflow: only what the merged spec can say (never a file over a workflow's own).
			const refused = ownFile ? ownFileRefusal({ wfId: edit.id, kind, files, workflowIds: spec.workflows.map((w) => w.id) }) : null;
			if (refused) { setError(refused); return; }
			if ((kind === "python" || files.some((f) => f.path.startsWith("commands/"))) && files.length && !isAdmin) {
				setError("Only admins can change Python code, because it runs on the machines as written. Ask in the chat to have it changed.");
				return;
			}
			{ const lp = limitProblem(goalLimit.metric, goalLimit.value); if (lp) { setError(lp); return; } }
			const lim = goalLimit.metric && goalLimit.value.trim() && Number.isFinite(Number(goalLimit.value)) ? [{ metric: goalLimit.metric, op: goalLimit.op, value: Number(goalLimit.value) }] : undefined;
			const gm = allMetrics.find((m) => m.name === goalMetric);
			const goal: AppGoal | null = goalText.trim() ? { ...(edit.goal ?? {}), statement: goalText.trim(), ...(gm ? { metric: gm.name, better: gm.better } : {}), ...(lim ? { limits: lim } : {}) } : null;
			const goalChanged = goalFromApp || JSON.stringify([goalText.trim(), goalMetric, goalLimit]) !== JSON.stringify(base.slice(6, 9));
			const fbChanged = JSON.stringify(feedback) !== JSON.stringify(base[3]);
			const title = (rows[0]?.title ?? "").trim();
			await save((t) => {
				let x = setWorkflowShape(t, edit.id, shape, { steps: !keepSteps });
				if (goalChanged) x = setWorkflowGoal(x, edit.id, goal);
				if (fbChanged) x = setFeedback(x, edit.id, feedback);
				if (title !== (edit.title ?? "")) x = setWorkflowTitle(x, edit.id, title);
				return x;
			}, files.length ? files : undefined);
			toast.success(`Saved ${title || edit.id}.`, { description: "Press Run when you're ready — nothing runs on its own." });
			clearFormMemo(memoKey);
			onClose();
		} catch (e) {
			setError((e as { status?: number })?.status === 409 ? "It changed while you were editing — go back and open Edit again to see the newest version." : saveErrorWords(e));
		} finally {
			setBusy(false);
		}
	};

	const cards: Array<{ key: ChangeKind; title: string; hint: string; icon: typeof GitBranch; off?: string }> = [
		...(parent ? [{ key: "describe" as const, title: "Describe it", hint: "Say what should change; the chat drafts it for you to approve.", icon: MessagesSquare }] : []),
		{ key: "steps", title: parent ? "Edit the steps" : "Draw the steps", hint: parentStepsHint(parent), icon: WorkflowIcon },
		// Only admins write code here: everyone else is not shown a choice they can't take (2026-12-21 fresh-user pass:
		// "Edit the code — Admins only" in a student's copy form). The code is theirs in Claude Code.
		...(isAdmin ? [{ key: "code" as const, title: parent ? "Edit the code" : "Write the code", hint: parent?.steps.python ? "Change the Python step. The version gets its own copy." : "Write a Python step.", icon: Code2 }] : []),
		...(parent ? [{ key: "same" as const, title: "Same steps, other inputs", hint: "Keep the steps; set its inputs on the Inputs tab, and its data or compute if you like.", icon: Shuffle }] : []),
	];

	// The form's parts as tabs (2026-11-30, operator: "the workflow spec page needs
	// redesign, and streamline with the previous page"): one part at a time, each
	// tab saying what it's set to; the steps get the whole body. A new workflow
	// chose graph or code on the first page, so its first tab is just "Steps".
	type Tab = "how" | "data" | "inputs" | "compute" | "feedback" | "name";
	// Plan first (2026-11-30, operator: goal and data "mergeable into the add
	// workflow procedure … then those serve as 'plan first'"): a NEW workflow opens
	// on Goal, then Data, then its Steps — built by hand or by the chat from the plan.
	// Edit opens on the Steps, which is what people come to change; the tabs are New workflow's.
	const firstTab: Tab = edit ? initialTab ?? "how" : parent ? "how" : "feedback";
	const measureFrom = useMemo(() => ({ app, appName: appName || spec.title || app, save: (e: (t: string) => string) => save(e) }), [app, appName, spec.title, save]);
	// A service measures each run (feedback[].module): the steps may be left empty — the measurement is the run.
	const measured = feedback.some((f) => f.module);
	// A copy's Inputs offer the values a service declares for them (a knob's `values`): read the services for a copy
	// too, and for any workflow whose steps call one.
	const services = useMeasureServices(app, measured || !!parent || !!(edit && readShape(edit).stages.some((st) => st.module)));
	// Steps tab with a measurement and no steps: the workflow drawn as Inputs →
	// measurement; "Draw steps" opens the canvas (2026-12-08, operator: "Force
	// everything into a workflow, even with only measurement").
	// The workflow as ONE DAG (2026-12-08, operator: Data, Inputs, steps and "how is
	// a run judged" are nodes; "a side panel for node selection/goal/compute
	// selection and name"). A new workflow or Edit — a version keeps its tabs.
	const dagMode = !parent && change !== "describe";
	// The steps as ONE graph (lib/step-graph, 2026-12-09): every node of steps.workflows —
	// services, ops, Python, step graphs, other workflows — with its links written out.
	const [stages, setStages] = useState<Stage[]>(() => (edit ? withNeeds(readShape(edit).stages) : []));
	// What the last move may have cost (moveWords), under the Steps list while the steps are as that move left them
	// (Undo or any other edit takes it away).
	const [moveNote, setMoveNote] = useState<{ text: string; of: Stage[] } | null>(null);
	const [sel, setSel] = useState<string | null>(null);
	const [stepsOpen, setStepsOpen] = useState(false);
	// The type picker in the side panel: for a new step (where it goes) or to change one's type.
	const [picking, setPicking] = useState<{ mode: "add"; at?: StepPlace } | { mode: "change"; id: string } | null>(null);
	// The files a Python or step-graph node runs (commands/<x>.py, workflows/<x>.yaml), read
	// when first opened; a changed one is saved with the spec in one batch (base_sha when read).
	type NodeFile = { text: string; orig: string; sha?: string; state: "loading" | "ok" | "error"; why?: string };
	const [nodeFiles, setNodeFiles] = useState<Record<string, NodeFile>>({});
	const [fileOpen, setFileOpen] = useState<string | null>(null);
	const [tab, setTab] = useState<Tab>(firstTab);
	const [seen, setSeen] = useState<Set<Tab>>(() => new Set<Tab>([firstTab]));
	const pick = (t: Tab) => { setTab(t); setSeen((v) => new Set(v).add(t)); };
	const metricsN = feedback.reduce((n, f) => n + f.metrics.length, 0);
	// The goal is the WORKFLOW's (2026-11-30, operator: "the goal should be for the
	// workflow only"). An app's older app-level goal only pre-fills its first workflow.
	const appGoal = spec.goal ?? null;
	// Edit opens filled in (2026-11-30: "other tabs like goal, data should already
	// have something"): a workflow with no goal of its own starts from the app's.
	const goalFromApp = !!edit && !edit.goal?.statement && !!appGoal?.statement;
	const [goalText, setGoalText] = useState(() => (edit ? edit.goal?.statement || appGoal?.statement || "" : !parent && !spec.workflows.length ? appGoal?.statement ?? "" : ""));
	const [goalMetric, setGoalMetric] = useState(() => (edit ? edit.goal?.metric || (goalFromApp ? appGoal?.metric ?? "" : "") : !parent && !spec.workflows.length ? appGoal?.metric ?? "" : ""));
	const [goalLimit, setGoalLimit] = useState<{ metric: string; op: GoalLimit["op"]; value: string }>(() => {
		const l = edit?.goal?.limits?.[0];
		return l ? { metric: l.metric, op: l.op, value: String(l.value) } : { metric: "", op: "<=", value: "" };
	});
	const allMetrics = feedback.flatMap((f) => f.metrics);
	const goalStatus = goalText.trim() ? (metricsN ? `set · ${metricsN} metric${metricsN === 1 ? "" : "s"}` : "set · no metric yet") : edit ? "none yet" : "needed";
	const howWords = change === "steps" ? (parent ? "edit the steps" : "a step graph") : change === "code" ? (parent ? "edit the code" : "Python code") : change === "same" ? "same steps" : "describe it";
	// Auto GPU (lib/compute-infer): on by default for a new workflow; follows the steps.
	const [gpuAuto, setGpuAuto] = useState(!parent && !edit);
	const guess = useMemo(() => inferCompute(change === "code" ? codeText : dagText, change), [change, codeText, dagText]);
	useEffect(() => {
		if (!gpuAuto) return;
		setCompute((c) => (c.gpu === (guess.gpu || undefined) ? c : { ...c, gpu: guess.gpu || undefined }));
	}, [gpuAuto, guess.gpu]);
	const stepCount = (() => {
		if (change === "code") return codeText.trim() && codeText.trim() !== BLANK_CODE.trim() ? 1 : 0;
		try { const d = parseYaml(dagText || "") as { ops?: unknown[] } | null; return Array.isArray(d?.ops) ? d.ops.length : 0; } catch { return 0; }
	})();
	// What the Steps tab says: the nodes on the canvas (its ops plus the workflow's inputs).
	const nodeCount = (() => {
		if (change === "code") return stepCount;
		try { const d = parseYaml(dagText || "") as { inputs?: Record<string, unknown> } | null; return stepCount + (d?.inputs && typeof d.inputs === "object" ? Object.keys(d.inputs).length : 0); } catch { return stepCount; }
	})();
	const tabHow = parent
		? { k: "how" as const, title: "How it changes", status: howWords, done: seen.has("how") && tab !== "how" }
		: { k: "how" as const, title: "Steps", status: stepCount ? (change === "code" ? "Python code" : `${nodeCount} step${nodeCount === 1 ? "" : "s"}`) : measured && change === "steps" ? `Inputs → ${feedback.filter((f) => f.module).map((f) => serviceOf(f.module, services)?.title ?? f.step).join(", ")}` : "needed", done: tab !== "how" && (stepCount > 0 || (measured && change === "steps")) };
	// No data is a valid answer (2026-12-01, operator: "should be able to use no
	// data") — steps that fetch their own (a web request, an API) need none.
	const tabData = { k: "data" as const, title: "Data", status: data.length ? `${data.length} picked` : "no data", done: seen.has("data") && tab !== "data" };
	const tabCompute = { k: "compute" as const, title: "Compute", status: `${compute.site || "app default"}${gpuAuto ? ` · auto${compute.gpu ? ` ${compute.gpu.replace(/Gi$/, " GB")}` : ""}` : compute.gpu ? ` · ${compute.gpu.replace(/Gi$/, " GB")}` : ""}`, done: seen.has("compute") && tab !== "compute" };
	const tabFeedback = parent
		? { k: "feedback" as const, title: "Feedback", status: metricsN ? `${metricsN} metric${metricsN === 1 ? "" : "s"}` : "none yet", done: seen.has("feedback") && tab !== "feedback" && metricsN > 0 }
		: { k: "feedback" as const, title: "Goal", status: goalStatus, done: tab !== "feedback" && !!goalText.trim() };
	// Inputs (2026-12-01, operator: "need a better way to identify, specify
	// inputs"): what a run can set. A step graph's are its top-level inputs:;
	// Python code's are the workflow's own (spec) inputs.
	const graphInputs = change === "steps" ? readGraphInputs(dagText) : [];
	const missingInputs = change === "steps" ? undeclaredReads(dagText) : [];
	const specInputsN = (rows[0]?.inputs ?? []).filter((r) => r.key.trim()).length;
	const measureInputsN = new Set(feedback.filter((f) => f.module).flatMap((f) => Object.keys(f.inputs ?? {}))).size;
	const inputsN = (change === "steps" ? graphInputs.length : specInputsN) + measureInputsN;
	const tabInputs = { k: "inputs" as const, title: "Inputs",
		status: missingInputs.length ? `${missingInputs.length} to declare` : inputsN ? `${inputsN} input${inputsN === 1 ? "" : "s"}` : "none",
		done: seen.has("inputs") && tab !== "inputs" && missingInputs.length === 0 };
	const tabName = { k: "name" as const, title: rows.length > 1 ? "Names" : "Name", status: rows[0]?.title.trim() || rows[0]?.id || "—", done: seen.has("name") && tab !== "name" };
	// New: the plan (goal, data), then the build (steps, compute), then its name. A variant starts from what changes.
	const tabs: Array<{ k: Tab; title: string; status: string; done: boolean }> = parent
		? [tabHow, tabInputs, tabData, tabCompute, tabFeedback, tabName]
		: [tabFeedback, tabData, tabHow, tabInputs, tabCompute, tabName];
	const at = tabs.findIndex((t) => t.k === tab);
	// Create stays grey until a NEW workflow is settled (2026-11-30, operator: "the
	// 'create workflow' should be gray before everything is settled"): its goal, at
	// least one step, and a name — said in words in the footer.
	// A measurement that needs steps before it (Workload, Hardware, Compose a design) has nothing to measure without
	// them: say so before Create, not as a failed first run (R19 Tao F5). One that declares none stays allowed alone.
	const needSteps = (() => {
		if (change !== "steps" || !measured) return null;
		return stepsStillNeeded(feedback, stages, services);
	})();
	const unsettled: string | null = parent || change === "describe" ? null : (() => {
		const todo = [
			needSteps,
			!edit && !goalText.trim() && "a goal",
			stepCount === 0 && !stages.length && !(measured && change === "steps") && (change === "code" ? "the code" : dagMode ? "a step or a measurement" : "at least one step or measurement"),
		].filter(Boolean) as string[];
		return todo.length ? `Still needed: ${todo.join(", and ")}.` : null;
	})();
	// Edit: Save stays grey until something differs from the saved workflow.
	// The steps compare by meaning, not text: the canvas re-writes the YAML as it mounts.
	const stepsMeaning = (t: string) => { try { return JSON.stringify(parseYaml(t || "") ?? null); } catch { return t; } };
	const editKey = JSON.stringify([change === "code" ? codeText : stepsMeaning(dagText), data, compute, feedback, rows[0]?.title ?? "", rows[0]?.inputs ?? [], goalText.trim(), goalMetric, goalLimit, stages]);
	const [editBase, setEditBase] = useState<string | null>(null);
	const stepsLoaded = (change === "code" ? code.state : dag.state) === "ok";
	useEffect(() => { if (edit && stepsLoaded && editBase === null) setEditBase(editKey); }, [edit, stepsLoaded, editBase, editKey]);
	// A goal filled in from the app is a change worth saving onto the workflow.
	const editDirty = !!edit && editBase !== null && (editKey !== editBase || (goalFromApp && !!goalText.trim()));
	// What the runtime would refuse about the step graph (a circle, a bad link, a range), in words.
	// The measurements a step may run after (needs: [<step>]) — "Summarize the run".
	const measureSteps = feedback.filter((f) => f.module).map((f) => ({ step: f.step || measureStepId(f.module!), module: f.module!, title: serviceOf(f.module, services)?.title ?? inputLabel(f.step || measureStepId(f.module!)), inputs: f.inputs }));
	const graphWhy = dagMode && stages.length ? graphProblems(stages, measureSteps.map((m) => m.step))[0] ?? null : null;
	const blockedAll = blocked ?? graphWhy ?? unsettled ?? (edit && !editDirty ? (editBase === null ? "Reading the workflow…" : "No changes yet.") : null);
	const describing = change === "describe";
	const fillSteps = tab === "how" && change === "steps" && !describing;
	const chooseHere = !!parent || !initialChange;
	const siteWanted = compute.site || spec.compute.site || "";
	const trySite: RunSite = isRunSite(siteWanted) ? siteWanted : DEFAULT_RUN_SITE;
	// The chat's "Use in the form" (lib/draft-bus): only a NEW workflow's draft
	// registers — Make a variant still opens over the chat.
	const [stepsVersion, setStepsVersion] = useState(0);
	useEffect(() => (parent ? undefined : markDraftOpen()), [parent]);

	// ── The chat's whole drafts (draft_workflow), n8n-style ──
	// Applied straight into the tabs; the state before is kept so one press undoes it.
	type Snap = { change: ChangeKind; dagText: string; codeText: string; data: string[]; compute: { site?: string; gpu?: string }; feedback: FeedbackStep[]; rows: VariantRow[];
		stages?: Stage[]; goalText?: string; goalMetric?: string; goalLimit?: typeof goalLimit };
	const [chatNotes, setChatNotes] = useState<{ title: string; problems: string[] } | null>(null);
	const live: Snap = { change, dagText, codeText, data, compute, feedback, rows, stages, goalText, goalMetric, goalLimit };
	const liveRef = useRef(live);
	liveRef.current = live;
	const restore = (b: Snap) => {
		setChange(b.change); setDag({ state: "ok", text: b.dagText }); setDagText(b.dagText); setStepsVersion((v) => v + 1);
		setCodeText(b.codeText); setData(b.data); setCompute(b.compute); setFeedbackForm(b.feedback); setRows(b.rows);
		if (b.stages) setStages(b.stages);
		if (b.goalText !== undefined) setGoalText(b.goalText);
		if (b.goalMetric !== undefined) setGoalMetric(b.goalMetric);
		if (b.goalLimit) setGoalLimit(b.goalLimit);
	};
	// Undo / Redo for EVERY change (2026-12-08, operator: "add a node in workflow,
	// should have revert and redo"; it was the chat's drafts only since 11-30): a
	// step added, moved or removed, an input renamed, a wire changed, a value typed
	// (settled), the measurement, goal, data and compute — lib/use-edit-history.
	// The step graph's own full-screen editor keeps its own Undo/Redo too.
	const history = useEditHistory(live, restore, { enabled: !parent });
	const onHistoryKeys = historyKeys(history);
	// ── Survives a refresh (lib/form-memo, 2026-12-01: "refresh … progress lost") ──
	// Restored once the steps have loaded (Edit and a variant read theirs from the
	// app first, and that read must not overwrite what was typed); then every
	// change is written back. Create, Save and Cancel clear it.
	type Memo = Snap & { goalText: string; goalMetric: string; goalLimit: typeof goalLimit; tab: Tab; seen?: Tab[]; chatNotes: typeof chatNotes };
	const memoKey = formMemoKey(app, edit ? `edit:${edit.id}` : parent ? `variant:${parent.id}` : `new:${initialChange ?? "steps"}`);
	// What the kept form was made from: the saved workflow it edits (or makes a version
	// of). A form kept for a different one (deleted and made again under the same id,
	// changed in another tab or by the chat) is dropped, not restored (lib/form-memo).
	const memoBasis = edit ? JSON.stringify(edit) : parent ? JSON.stringify(parent) : undefined;
	const [memoReady, setMemoReady] = useState(false);
	const formReady = change === "steps" ? dag.state === "ok" : change === "code" ? code.state === "ok" : true;
	useEffect(() => {
		if (memoReady || !formReady) return;
		const m = readFormMemo<Memo>(memoKey, Date.now(), memoBasis);
		if (m) {
			restore(m);
			setGoalText(m.goalText ?? ""); setGoalMetric(m.goalMetric ?? ""); if (m.goalLimit) setGoalLimit(m.goalLimit);
			if (m.chatNotes) setChatNotes(m.chatNotes);
			if (m.seen?.length) setSeen(new Set(m.seen));
			if (m.tab) pick(m.tab);
			toast.info("Picked up where you left off.", { description: "This form was kept in this tab. Cancel clears it." });
		}
		setMemoReady(true);
	}, [memoReady, formReady, memoKey]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (!memoReady || change === "describe") return;
		writeFormMemo<Memo>(memoKey, { ...live, goalText, goalMetric, goalLimit, tab, seen: [...seen], chatNotes }, Date.now(), memoBasis);
	}, [memoReady, memoKey, change, dagText, codeText, data, compute, feedback, rows, goalText, goalMetric, goalLimit, tab, seen, chatNotes]); // eslint-disable-line react-hooks/exhaustive-deps

	// A chat draft can be a VARIANT (draft_workflow `parent`, 2026-12-03): the
	// form stays New workflow, and Create makes it under that workflow. Only a
	// workflow the app really has counts; anything else drafts a plain new one.
	const [draftParent, setDraftParent] = useState<string | null>(null);
	const draftParentWf = !parent && draftParent ? spec.workflows.find((w) => w.id === draftParent) : undefined;
	const applyChatDraft = (d: ChatWorkflowDraft) => {
		// The Edit form holds a SAVED workflow: a chat draft for a different one
		// (a variant, made from something) must not replace its steps — that put
		// a sunglass variant's steps into Umbrella check (2026-12-03).
		if (edit && d.parent) {
			toast.info(`The chat drafted a new workflow (${d.title}), not a change to ${wfName(edit)}`, {
				description: "Nothing in this form changed. Ask again for a change to this workflow, or open New workflow to use that draft.",
			});
			return;
		}
		// A fresh draft from the chat wins over a kept form (it is newer).
		setMemoReady(true);
		const variantOf = !edit && d.parent ? spec.workflows.find((w) => w.id === d.parent) : undefined;
		setDraftParent(variantOf ? variantOf.id : null);
		history.arm();
		setChange("steps"); setDag({ state: "ok", text: d.steps_yaml }); setDagText(d.steps_yaml); setStepsVersion((v) => v + 1);
		if (d.data) setData(d.data);
		if (d.compute) setCompute(d.compute);
		if (d.feedback) setFeedbackForm(d.feedback.map((f) => ({ ...f, metrics: f.metrics.map((m) => ({ ...m })) })));
		if (!edit) setRows((rs) => rs.map((r, i) => (i ? r : { ...r, title: d.title, id: autoId(d.title) })));
		setChatNotes({ title: d.title, problems: d.problems ?? [] });
		pick("how");
		toast.success(`The chat's draft is in the form: ${d.title}${variantOf ? ` — a new version of ${wfName(variantOf)}` : ""}`, {
			description: "Check the tabs, then Create workflow. Nothing is saved yet. Undo is beside the tabs.",
		});
	};
	useEffect(() => {
		if (parent) return;
		const waiting = takeWorkflowDraft();
		if (waiting) applyChatDraft(waiting);
		const on = (e: Event) => { const d = (e as CustomEvent<ChatWorkflowDraft>).detail; if (!d) return; takeWorkflowDraft(); applyChatDraft(d); };
		window.addEventListener(WORKFLOW_DRAFT_EVENT, on);
		return () => window.removeEventListener(WORKFLOW_DRAFT_EVENT, on);
	}, [parent]); // eslint-disable-line react-hooks/exhaustive-deps

	// Picked data → a read step at the start of the graph (syncDataSteps). A saved
	// data set's rows are read once (≤200 go inline); a warehouse table becomes a query.
	const [dataAdded, setDataAdded] = useState<string[]>([]);
	const dataRowsCache = useRef(new Map<string, Record<string, unknown>[]>());
	useEffect(() => {
		if (parent || ownFile || change !== "steps" || dag.state !== "ok") return; // ownFile: it has no step graph to add a data step to
		let live = true;
		(async () => {
			const picked: DataStepSource[] = [];
			// Edit: data the workflow already read has its steps already (or reads it its own way).
			for (const id of data.filter((x) => !edit?.data.includes(x))) {
				const e = spec.dataEntries.find((x) => x.id === id);
				const path = e?.source?.startsWith("path:") ? e.source.slice(5) : "";
				let rows = dataRowsCache.current.get(id);
				if (path && !rows) {
					try {
						const f = await me.appDataFile(app, path);
						const tb = parseTable(path, f.content);
						rows = tb ? (JSON.parse(tableText("x.json", tb)) as Record<string, unknown>[]) : [];
					} catch { rows = []; }
					dataRowsCache.current.set(id, rows);
				}
				picked.push({ id, source: e?.source, rows });
			}
			if (!live) return;
			const cur = liveRef.current.dagText || BLANK_DAG;
			const next = syncDataSteps(cur, picked, dataAdded);
			if (next.text !== cur) { setDagText(next.text); setDag({ state: "ok", text: next.text }); setStepsVersion((v) => v + 1); }
			setDataAdded(next.added);
		})();
		return () => { live = false; };
	}, [data, change, dag.state]); // eslint-disable-line react-hooks/exhaustive-deps

	// Keep the chat looking at THIS draft (context.workflow_draft on every turn).
	useEffect(() => {
		if (parent) return;
		setDraftSnapshot(draftSnapshotText({
			id: rows[0]?.id ?? "", title: rows[0]?.title ?? "", how: change,
			stepsText: change === "code" ? codeText : dagText, data, compute,
			metrics: feedback.flatMap((f) => f.metrics.map((m) => ({ name: m.name, better: m.better }))),
			goal: goalText.trim(),
		}, edit ? { mode: "edit", id: edit.id, title: wfName(edit) } : draftParent ? { mode: "variant", of: draftParent } : { mode: "new" }));
	}, [parent, rows, change, codeText, dagText, data, compute, feedback, goalText, edit, draftParent]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => () => setDraftSnapshot(null), []);
	useEffect(() => {
		if (parent) return;
		const onApply = (e: Event) => {
			const { text, lang } = (e as CustomEvent<{ text: string; lang: string }>).detail ?? { text: "", lang: "" };
			const piece = classifyDraftPiece(text, lang);
			if (piece.kind === "unknown") { toast.info(piece.why); return; }
			if (piece.kind === "code" && !isAdmin) { toast.info("That's Python code — only admins can save code. Ask the chat for a step graph instead."); return; }
			// One Undo step per "Use in the form", like a whole chat draft.
			history.arm();
			if (piece.kind === "code") {
				setCode({ state: "ok", text: piece.text }); setCodeText(piece.text); setChange("code"); pick("how");
				toast.success("The chat's code is in the Steps tab — check it, then Create.");
				return;
			}
			if (piece.kind === "steps") {
				setDag({ state: "ok", text: piece.text }); setDagText(piece.text); setChange("steps"); setStepsVersion((v) => v + 1); pick("how");
				toast.success("The chat's steps are on the graph — check them, then Create.");
				return;
			}
			const f = piece.fields;
			const filled: string[] = [];
			if (f.data?.length) { setData(f.data); filled.push("Data"); }
			if (f.compute && (f.compute.site || f.compute.gpu)) { setCompute(f.compute); filled.push("Compute"); }
			if (f.feedback?.length) { setFeedbackForm(f.feedback); filled.push("Feedback"); }
			if (!edit && (f.title || f.id)) {
				setRows((rs) => rs.map((r, i) => (i ? r : { ...r, title: f.title ?? r.title, id: f.id ?? (f.title ? autoId(f.title) : r.id) })));
				filled.push("Name");
			}
			if (!filled.length) { toast.info("Nothing in that block for the form."); return; }
			pick(({ Data: "data", Compute: "compute", Feedback: "feedback", Name: "name" } as const)[filled[0] as "Data" | "Compute" | "Feedback" | "Name"]);
			toast.success(`Filled from the chat: ${filled.join(", ")}. Check each tab, then Create.`);
		};
		window.addEventListener(DRAFT_APPLY_EVENT, onApply);
		return () => window.removeEventListener(DRAFT_APPLY_EVENT, onApply);
	}, [parent, isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
	// Plan → build (n8n's plan-first): hand the chat the plan and ask for the steps;
	// its draft_workflow result lands in this form.
	const buildFromPlan = () => {
		const goalWords = goalText.trim();
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
			prompt: `Build the steps for this workflow from its plan${goalWords ? ` — the goal: "${goalWords}"` : ""}. `
				+ `${data.length ? `It reads ${data.join(", ")}. ` : ""}`
				+ `${allMetrics.length ? `Each run should report ${allMetrics.map((m) => `${m.name} (${m.better} is better)`).join(", ")}. ` : "Propose the metric(s) each run should report. "}`
				+ "Draft it into the canvas with draft_workflow; keep my goal, data and name.",
			context: { app },
		} }));
		toast.success("It's in the chat beside — press send. Its steps land here.");
	};
	// The chat is docked beside the canvas: hand it the draft, pre-filled; you press send.
	const askAboutDraft = () => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
			prompt: draftChatPrompt(appName || spec.title || app, {
				id: rows[0]?.id ?? "", title: rows[0]?.title ?? "", how: change,
				stepsText: change === "code" ? codeText : dagText, data, compute,
				metrics: feedback.flatMap((f) => f.metrics.map((m) => ({ name: m.name, better: m.better }))),
				goal: goalText.trim(),
			}),
			context: { app },
		} }));
		toast.success("It's in the chat beside — press send. The draft stays here.");
	};

	// One tab's body (the tabbed form), or one part of the workflow (the DAG's side panel).
	// How a run is judged against the goal: its progress number and a limit. On the
	// Measure node in the DAG editor (2026-12-08, "Outputs & judging on Measure"),
	// in the Goal tab otherwise.
	const judging = () => !allMetrics.some((m) => m.name.trim()) ? null : (
		// One column in the side panel: two there overflowed it (2026-12-08, seen live).
							<div className={cn("grid gap-3", !dagMode && "sm:grid-cols-2")}>
								<Field label="Which number shows progress toward the goal?" optional htmlFor="wf-goal-metric">
									<select id="wf-goal-metric" value={goalMetric} onChange={(e) => setGoalMetric(e.target.value)} className={fieldCls}>
										<option value="">— none —</option>
										{allMetrics.filter((m) => m.name.trim()).map((m) => <option key={m.name} value={m.name}>{m.name} ({m.better} is better)</option>)}
									</select>
								</Field>
								<Field label="A limit it must stay within" optional htmlFor="wf-goal-limit">
									<div className="flex min-w-0 items-center gap-2">
										<select id="wf-goal-limit" value={goalLimit.metric} onChange={(e) => setGoalLimit({ ...goalLimit, metric: e.target.value })} className={cn(fieldCls, "min-w-0 flex-1")}>
											<option value="">— none —</option>
											{allMetrics.filter((m) => m.name.trim()).map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
										</select>
										<select value={goalLimit.op} onChange={(e) => setGoalLimit({ ...goalLimit, op: e.target.value as GoalLimit["op"] })} className={cn(fieldCls, "w-auto shrink-0")} aria-label="Limit">
											<option value="<=">≤</option><option value=">=">≥</option><option value="<">&lt;</option><option value=">">&gt;</option>
										</select>
										<input value={goalLimit.value} onChange={(e) => setGoalLimit({ ...goalLimit, value: e.target.value })} inputMode="decimal" placeholder="value" className={cn(fieldCls, "w-24 shrink-0")} aria-label="Limit value" aria-invalid={!!limitProblem(goalLimit.metric, goalLimit.value)} />
									</div>
									{limitProblem(goalLimit.metric, goalLimit.value) && goalLimit.value.trim() && <p className="mt-1 text-caption text-brick-700" role="alert">{limitProblem(goalLimit.metric, goalLimit.value)}</p>}
								</Field>
							</div>
	);
	const tabBody = (tab: Tab) => (<>
				{tab === "how" && (
					<>
						{chooseHere ? (<>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						{cards.map((c) => {
							const on = change === c.key;
							const Icon = c.icon;
							return (
								<button
									key={c.key}
									type="button"
									aria-pressed={on}
									onClick={() => { setChange(c.key); setError(null); }}
									className={cn(
										"text-left rounded-xl border p-3 transition-colors",
										on ? "border-gold-300 bg-gold-50/60 ring-2 ring-gold-200" : "border-ink-200 bg-card hover:border-gold-200",
									)}
								>
									<div className="flex items-center gap-2">
										<Icon className={cn("w-4 h-4", on ? "text-gold-700" : "text-ink-600")} />
										<span className="text-meta font-medium text-ink-900">{c.title}</span>
										{c.off && <span className="ml-auto text-nano text-ink-600">{c.off}</span>}
									</div>
									<p className="text-caption text-ink-600 mt-1">{c.hint}</p>
								</button>
							);
						})}
					</div>

					{change === "describe" && (
						<div className="space-y-2">
							<label htmlFor="variant-describe" className="text-caption font-medium text-ink-700">{parent ? "What should be different?" : "What should it do?"}</label>
							<textarea
								id="variant-describe"
								value={description}
								onChange={(e) => setDescription(e.target.value)}
								rows={4}
								placeholder={parent ? "e.g. Same simulation, but score on the 2025 tasks and stop after 50 rounds" : "e.g. Every run, read the newest arXiv papers on KV caching and score them for novelty"}
								className={cn(field, "resize-y")}
							/>
							<p className="text-caption text-ink-600">
								The chat gets {parent ? "this workflow's definition and " : ""}your words, drafts the steps, data, compute and feedback, and stages it as a proposal. Nothing is made or started until you approve.
							</p>
						</div>
					)}

					{change === "steps" && (
						<StepsPane parent={parent} loaded={dag} value={dagText} onChange={setDagText} onUseCode={() => setChange("code")} fill version={stepsVersion} trySite={trySite} />
					)}

					{change === "code" && (
						<CodePane parent={parent} loaded={code} value={codeText} onChange={setCodeText} canSave={isAdmin} newPath={codePath(rows[0]?.id || "new")} />
					)}
						</>) : (
							<>
								{change === "steps" && measured && stepCount > 0 && (
									<p className="text-caption text-ink-600" data-measure-after>After these steps, {andWords(feedback.filter((f) => f.module).map((f) => serviceOf(f.module, services)?.title ?? f.step))} measures each run — <button type="button" onClick={() => pick("feedback")} className="font-medium text-gold-700 hover:underline">Goal tab</button>.</p>
								)}
								{edit && change === "steps" && stepCount === 0 && (
									<div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-gold-300 bg-gold-50/30 px-3 py-2" data-service-steps-offer>
										<span className="flex-1 text-caption text-ink-700">Make its steps services instead — what the workload and hardware look like, the design it builds — each passing its numbers to the next{edit.feedback.some((f) => f.module) ? ", with the measurement last" : ""}.</span>
										<Button type="button" size="sm" variant="secondary" data-add-service-step onClick={() => { onClose(); openServiceSteps(app, edit.id); }}><Gauge className="h-3.5 w-3.5" aria-hidden />Add service steps</Button>
									</div>
								)}
								<div className="flex flex-wrap items-center gap-2 rounded-lg border border-plum-200 bg-plum-50 px-3 py-2">
									<span className="text-caption text-plum-800">Let the chat build the steps from your plan (goal, data, metrics) — they land here; Undo is beside the tabs.</span>
									<button type="button" onClick={buildFromPlan} data-build-from-plan
										className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-plum-300 bg-card px-2.5 py-1 text-caption font-medium text-plum-800 hover:bg-plum-100">
										<Sparkles className="h-3.5 w-3.5" aria-hidden />Build the steps from the plan
									</button>
								</div>
								<p className="text-caption text-ink-600">
									{change === "code" ? "Write the Python step." : "Or add steps yourself with + Add, connect them, and set each one in the panel."}{" "}
									{!edit && <button type="button" onClick={() => setChange(change === "code" ? "steps" : "code")} className="font-medium text-gold-700 underline-offset-2 hover:underline">
										{change === "code" ? "Draw them on a graph instead" : isAdmin ? "Write code instead" : ""}
									</button>}
								</p>
								{change === "steps" && <StepsPane parent={parent} loaded={dag} value={dagText} onChange={setDagText} onUseCode={() => setChange("code")} fill bare version={stepsVersion} trySite={trySite} />}
								{change === "code" && <CodePane parent={parent} loaded={code} value={codeText} onChange={setCodeText} canSave={isAdmin} newPath={codePath(rows[0]?.id || "new")} />}
							</>
						)}
					</>
				)}
				{tab === "data" && (
					<section aria-label="Data" className="space-y-3">
						{parent && <p className="text-caption text-ink-600">Starts from what {wfName(parent)} reads.</p>}
						<WorkflowDataPicker app={app} entries={spec.dataEntries} value={data} onChange={setData} />
					</section>
				)}
				{tab === "inputs" && parent && (() => {
					// A copy's inputs: what each of its runs starts from (per version when there are several).
					// The services its own steps call declare the lists; a workflow of plain code steps falls back to the app's.
					const fromSteps = [...readShape(parent).stages.map((st) => serviceOf(st.module, services)), ...parent.feedback.map((f) => serviceOf(f.module, services))].filter((x): x is MeasureService => !!x);
					const choicesFrom = fromSteps.length ? fromSteps : services;
					return (
						<section aria-label="Inputs" className="space-y-4" data-copy-inputs>
							<p className="text-caption text-ink-600">What every run of it starts from. They begin as {wfName(parent)}&apos;s; change a value to make this workflow try something else{rows.length > 1 ? ". Each version has its own" : ""}. An input with a fixed list of values is a list to pick from.</p>
							{rows.map((r, i) => (
								<div key={i} className="space-y-2">
									{rows.length > 1 && <h3 className="text-meta font-medium text-ink-800">{r.title.trim() || r.id || `Version ${i + 1}`}</h3>}
									<InputRowsEditor rows={r.inputs} own={parent.inputs ?? {}} services={choicesFrom}
										onChange={(inputs) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, inputs } : x)))} />
								</div>
							))}
						</section>
					);
				})()}
				{tab === "inputs" && !parent && measured && (
					<MeasureInputsEditor feedback={feedback} services={services} onChange={setFeedbackForm} />
				)}
				{tab === "inputs" && !parent && (change === "steps" ? (
					<InputsEditor text={dagText} readOnly={busy}
						onChange={(t) => { setDagText(t); setDag({ state: "ok", text: t }); setStepsVersion((v) => v + 1); }} />
				) : (
					<section aria-label="Inputs" className="space-y-3" data-inputs-editor>
						<p className="text-caption text-ink-600">What a run can set: each becomes <span className="font-mono">--name=value</span> for the code. <span className="font-medium text-ink-800">Run</span> asks for these values; a version can set its own.</p>
						<InputRowsEditor rows={rows[0]?.inputs ?? []} own={edit?.inputs ?? {}} onChange={(inputs) => setRows((rs) => rs.map((r, i) => (i ? r : { ...r, inputs })))} />
					</section>
				))}
				{tab === "compute" && (
					<section aria-label="Compute" className="space-y-3">
						<p className="text-caption text-ink-600">{parent ? `Starts from where ${wfName(parent)} runs.` : "Where each run goes. The app's default is fine to start with."}</p>
						{dagMode && stages.length > 0 ? (
							<p className="rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-caption text-ink-700" data-compute-services>Each service step runs where its service runs, so a site or GPU set here would not apply to them. A step graph or a Python step uses this.</p>
						) : <ComputePicker value={compute} onChange={(c) => setCompute(Object.fromEntries(Object.entries(c).filter(([, v]) => v)) as typeof compute)} inheritedLabel={spec.compute.site ? `App default (${spec.compute.site})` : "App default"}
							auto={parent ? undefined : { on: gpuAuto, gpu: guess.gpu, why: guess.why }} onAuto={setGpuAuto} narrow={dagMode} />}
					</section>
				)}
				{tab === "feedback" && !parent && (
					<section aria-label="Goal" className="space-y-4">
						<Field label="What should this workflow find out?" htmlFor="wf-goal"
							hint={goalFromApp ? "Filled in from the app's goal — this workflow had none of its own. Save keeps it here." : edit ? "This workflow's goal — every result will say how close it gets." : "This workflow's goal — every result will say how close it gets. Needed before Create."}>
							<textarea id="wf-goal" rows={2} value={goalText} onChange={(e) => setGoalText(e.target.value)} maxLength={300} className={cn(fieldCls, "resize-y")}
								placeholder="e.g. The most goodput with TTFT p99 under 700 ms" />
						</Field>
						{!dagMode && <Field label="How is a run judged?" optional
							hint={<>The numbers its steps report, by name — a step that returns <span className="font-mono">{"{\"rain_prob\": 0.7}"}</span> reports <span className="font-mono">rain_prob</span> — and which way is better. Or <span className="font-medium text-ink-800">Measure with a service</span>: a service (like the MLSys simulator) measures each run after its steps and reports its own numbers. Not sure yet? Leave it; the chat can propose them with the steps.</>}>
							<FeedbackEditor value={feedback} onChange={setFeedbackForm} measure={measureFrom} />
						</Field>}
						{!dagMode && judging()}
					</section>
				)}
				{tab === "feedback" && parent && (
					<section aria-label="Feedback and metrics" className="space-y-3">
						<p className="text-caption text-ink-600">{parent
							? `Inherited from ${wfName(parent)}; change what this one is judged on.`
							: <>What judges each run: the numbers its steps report in their results, by name — a step that returns <span className="font-mono">{"{\"goodput_tok_s\": 412}"}</span> reports <span className="font-mono">goodput_tok_s</span> — and which way is better. Not sure what yours report? Ask the chat, or come back after a first run.</>}</p>
						<FeedbackEditor value={feedback} onChange={setFeedbackForm} measure={measureFrom} />
					</section>
				)}
				{tab === "name" && edit && (
					<section aria-label="Name" className="space-y-4">
						<Field label="Name" htmlFor="wf-edit-title" optional hint={<>What people see on the map. Its id stays <span className="font-mono">{edit.id}</span> — runs and versions keep pointing at it.</>}>
							<input id="wf-edit-title" value={rows[0]?.title ?? ""} onChange={(e) => setRows((rs) => rs.map((r, i) => (i ? r : { ...r, title: e.target.value })))} placeholder={edit.id} className={fieldCls} />
						</Field>
					</section>
				)}
				{tab === "name" && !edit && (
					<section aria-label="Name and node" className="space-y-4">
							<div className="space-y-3">
								{rows.map((r, i) => (
									<VariantRowEditor
										key={i}
										index={i}
										row={r}
										count={rows.length}
										problem={idProblem(r.id.trim(), taken, rows.slice(0, i).map((x) => x.id.trim()))}
										parentInputs={parent?.inputs ?? {}}
										services={services}
										withInputs={false}
										onChange={(next) => setRows(rows.map((x, j) => (j !== i ? x : rowAfterEdit(x, next, autoId, true))))}
										onRemove={() => setRows(rows.filter((_, j) => j !== i))}
									/>
								))}
								{parent && (
									<button
										type="button"
										onClick={() => setRows([...rows, { id: suggestId(parent.id, [...taken, ...rows.map((x) => x.id)]), title: "", inputs: inputRowsFrom(parent.inputs) }])}
										className="inline-flex items-center gap-1 text-caption text-gold-700 hover:text-gold-800 font-medium"
									>
										<Plus className="w-3.5 h-3.5" />Another version
									</button>
								)}
								{rows.length > 1 && (
									<p className="text-caption text-ink-600">All {rows.length} share the change, data, compute, feedback and node above; each keeps its own id and inputs.</p>
								)}
							</div>

							<fieldset className="space-y-2">
								<legend className="mb-1.5 text-meta font-medium text-ink-800">Where it goes on the map</legend>
								<Choice name="placement" checked={placementMode === "under"} onPick={() => setPlacementMode("under")}>
									{parent ? <>Directly under {wfName(parent)}</> : <>At the top, beside the app's other workflows</>}
								</Choice>
								{parent && (
									<Choice name="placement" checked={placementMode === "new"} onPick={() => setPlacementMode("new")}>
										<span className="flex-1 space-y-1">
											<span className="flex flex-wrap items-center gap-2">
												In a new folder named
												<input
													value={nodeTitle}
													onChange={(e) => setNodeTitle(e.target.value)}
													onFocus={() => setPlacementMode("new")}
													aria-label="New folder name"
													className={cn(field, "w-auto flex-1 min-w-40 py-1")}
												/>
											</span>
											<span className="block text-caption text-ink-600">A folder only groups workflows on the map, under {wfName(parent)}. It is not a third name for this workflow, and it runs nothing.</span>
										</span>
									</Choice>
								)}
								{spec.nodes.length > 0 && (
									<Choice name="placement" checked={placementMode === "into"} onPick={() => setPlacementMode("into")}>
										<span className="flex-1 flex flex-wrap items-center gap-2">
											Into the node
											<select
												value={intoNode}
												onChange={(e) => { setIntoNode(e.target.value); setPlacementMode("into"); }}
												aria-label="Existing node"
												className={cn(field, "w-auto py-1")}
											>
												{spec.nodes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
											</select>
										</span>
									</Choice>
								)}
							</fieldset>
					</section>
				)}
	</>);

	// ── The workflow DAG (dagMode) ──
	// A step in words, whatever its type: its title, its line on the card, what it hands on.
	const wfTitle = (id: string) => { const w = spec.workflows.find((x) => x.id === id); return w ? wfName(w) : id; };
	const opSummary = (st: Stage) => LUMILAKE_REGISTRY[String(st.op?.op ?? "")]?.summary;
	const stepTitle = (st: Stage): string => {
		const k = stageKind(st);
		if (k === "service") return serviceOf(st.module, services)?.title ?? inputLabel(st.use);
		if (k === "workflow") return wfTitle(st.use);
		return inputLabel(st.use);
	};
	const stepSaid = (st: Stage): string | undefined => stepReadsWords(st, opLabel(String(st.op?.op ?? "")));
	const stepOutputs = (st: Stage): string[] => {
		const k = stageKind(st);
		if (k === "service") return serviceOf(st.module, services)?.metrics.map((m) => m.name) ?? [];
		return k === "op" ? ["result"] : [];
	};
	const chainInputs = Object.fromEntries((rows[0]?.inputs ?? []).filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
	const dagGraph = useMemo(() => {
		if (!dagMode) return null;
		const own: WfInput[] = change === "code" ? Object.entries(chainInputs).map(([name, v]) => ({ name, kind: "text" as const, value: String(v) })) : stages.length ? [] : graphInputs;
		const ins = inputsNode({ inputs: stages.length ? chainInputs : {}, feedback }, stages, own, services, change === "code" ? "the Python step" : "the step graph");
		let drawn = null;
		if (!stages.length && change === "steps" && stepCount > 0) { try { drawn = parseLumilake(dagText); } catch { drawn = null; } }
		return workflowDag({
			data: data.map((id) => spec.dataEntries.find((e) => e.id === id)?.description?.split(/[.\n]/)[0]?.slice(0, 40) || id),
			inputs: ins,
			services: stages.map((st) => ({ use: st.use, title: stepTitle(st), said: stepSaid(st), needs: st.needs, role: stageKind(st), badge: settingsWords(st) || undefined })),
			drawn,
			own: change === "code" ? { title: "Python step", words: codePath(rows[0]?.id || "new") } : null,
			measures: feedback.map((f) => ({ step: f.step, title: f.module ? serviceOf(f.module, services)?.title ?? serviceRefWords(f.module) : "Its own numbers",
				said: f.metrics.length ? `${f.metrics.length} number${f.metrics.length === 1 ? "" : "s"} each run` : "no numbers yet" })),
			placeholders: true,
		}, "TB");
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [dagMode, change, stages, JSON.stringify(chainInputs), feedback, services, graphInputs.length, stepCount, dagText, data, spec.dataEntries, rows[0]?.id]);
	const picked = dagPick(sel);
	// A newly picked node's panel starts at its top, not where the last one was scrolled to.
	const sideRef = useRef<HTMLElement | null>(null);
	useEffect(() => { sideRef.current?.scrollTo({ top: 0 }); }, [sel]);
	const suggestion = dagMode ? suggestedSteps(feedback, stages, services) : null;
	const argRows = () => (rows[0]?.inputs ?? []).filter((r) => r.key.trim()).map((r) => ({ name: r.key.trim(), value: r.value }));
	const wfSlug = (rows[0]?.id || "new").replace(/[^a-z0-9_]/g, "_");
	const newFile = (path: string, text: string) => setNodeFiles((m) => (m[path] ? m : { ...m, [path]: { text, orig: "", state: "ok" } }));
	// A lone drawn step graph or Python step (the older one-kind form) becomes the first
	// node, so another step can join it; its file keeps its name and is saved if changed.
	const graphBase = (): Stage[] => {
		if (stages.length) return stages;
		const was = edit ? readShape(edit) : null;
		if (change === "steps" && stepCount > 0) {
			const name = was?.dag || rows[0]?.id || "steps";
			setNodeFiles((m) => ({ ...m, [dagPath(name)]: { text: dagText, orig: edit && dag.state === "ok" ? dag.text : "", ...(edit ? { sha: fileSha.current } : {}), state: "ok" } }));
			setDag({ state: "ok", text: BLANK_DAG }); setDagText(BLANK_DAG); setStepsVersion((v) => v + 1);
			return [{ use: "steps", inputs: {}, dag: name, needs: [] }];
		}
		if (change === "code" && codeText.trim() && codeText.trim() !== BLANK_CODE.trim()) {
			const name = was?.python || rows[0]?.id || "code";
			setNodeFiles((m) => ({ ...m, [codePath(name)]: { text: codeText, orig: edit && code.state === "ok" ? code.text : "", ...(edit ? { sha: fileSha.current } : {}), state: "ok" } }));
			setDag({ state: "ok", text: BLANK_DAG }); setDagText(BLANK_DAG); setChange("steps");
			return [{ use: "code", inputs: {}, python: name, needs: [] }];
		}
		return stages;
	};
	// A new step goes after the last step before the measurement (a run summary stays last).
	const after = (base: Stage[], at?: StepPlace): StepPlace => {
		if (at) return at;
		const late = afterMeasure(base);
		const pre = base.filter((x) => !late.has(x.use));
		return pre.length ? { parent: pre[pre.length - 1].use } : { parent: null };
	};
	const addServicesHere = (list: MeasureService[], at?: StepPlace) => {
		const base = graphBase();
		const a = addServiceSteps({ stages: base, inputs: argRows(), feedback }, list, services, after(base, at));
		const added = a.stages.filter((x) => !base.some((b) => b.use === x.use)).pop()?.use;
		setStages(a.stages);
		setRows((rs) => rs.map((r, i) => (i ? r : { ...r, inputs: a.inputs.map((x) => ({ key: x.name, value: x.value })) })));
		if (a.feedback) setFeedbackForm(a.feedback);
		if (change !== "steps") setChange("steps");
		setPicking(null);
		if (added) setSel(dagServiceId(added));
	};
	const measureTitle = (step: string) => measureSteps.find((m) => m.step === step)?.title;
	const OP_IDS: Record<string, string> = { LLMChatOp: "ask", LLMVisionOp: "look", LLMCompletionOp: "complete", ClassificationOp: "classify", EmbeddingOp: "embed", ImageGenerationOp: "image", DataRetrievalOp: "query" };
	// What a picked type becomes: its fields (and a new file for Python / a step graph).
	const kindFields = (c: Exclude<StepChoice, { k: "service" } | { k: "workflow" } | { k: "summary" }>, id: string): Partial<Stage> => {
		if (c.k === "op") return { op: { op: c.op, ...seedParams(c.op) } };
		// Unique among the editor's steps and draft files: a renamed step keeps its draft name until Save, so a
		// later step that starts as `code` again must not land on the same draft file (freeFileName).
		const taken = [
			...stages.filter((x) => x.use !== id).flatMap((x) => [x.python, x.dag]).filter((x): x is string => !!x),
			...Object.keys(nodeFiles).map((p) => p.replace(/^(commands|workflows)\//, "").replace(/\.(py|ya?ml)$/, "")),
		];
		const name = freeFileName(`${wfSlug}_${id}`.replace(/-/g, "_"), taken);
		if (c.k === "python") { newFile(codePath(name), BLANK_CODE); return { python: name }; }
		newFile(dagPath(name), BLANK_DAG);
		return { dag: name };
	};
	const changeStep = (id: string, c: StepChoice) => {
		const st = stages.find((x) => x.use === id);
		if (!st || c.k === "summary") return;
		if (c.k === "workflow" && stages.some((x) => x.use === c.id && x.use !== id)) { toast.error(`${c.id} is already a step here`); return; }
		const keep = c.k === "service" ? (n: string) => c.svc.inputs.some((i) => i.name === n) : () => true;
		const to = c.k === "service" ? { module: c.svc.ref } : c.k === "workflow" ? {} : kindFields(c, id);
		const r = changeKind(stages, id, to, keep);
		const typed = c.k === "op" ? readParentsIfEmpty(r.stages, id, stepTitle, measureTitle) : r.stages;
		const next = c.k === "workflow" ? renameNode(typed, id, c.id) : typed;
		setStages(next);
		if (r.dropped.length) toast.info("Changed its type", { description: `${r.dropped.join(", ")} didn't carry over to the new type.` });
		setPicking(null);
		setSel(dagServiceId(c.k === "workflow" ? c.id : id));
	};
	const pickStep = (c: StepChoice) => {
		if (picking?.mode === "change") return changeStep(picking.id, c);
		const at = picking?.mode === "add" ? picking.at : undefined;
		if (c.k === "service") return addServicesHere([c.svc], at);
		const base = graphBase();
		if (c.k === "summary") {
			const m = measureSteps[0];
			if (!m) return;
			const id = freeId(base, "summary");
			const added = addNode(base, { use: id, inputs: {}, op: { op: "LLMChatOp", ...seedParams("LLMChatOp") } }, { parent: null });
			setStages(asRunSummary(added, id, goalText, m, stepTitle));
			if (change !== "steps") setChange("steps");
			setPicking(null);
			setSel(dagServiceId(id));
			return;
		}
		if (c.k === "workflow" && base.some((x) => x.use === c.id)) { toast.error(`${c.id} is already a step here`); return; }
		const id = c.k === "workflow" ? c.id : freeId(base, c.k === "op" ? OP_IDS[c.op] ?? "ask" : c.k === "python" ? "code" : "graph");
		const node: Stage = { use: id, inputs: {}, ...(c.k === "workflow" ? {} : kindFields(c, id)) };
		const placed = addNode(base, node, after(base, at));
		// A new chat step reads what it follows (shown in "What it reads", editable).
		setStages(c.k === "op" ? readParentsIfEmpty(placed, id, stepTitle, measureTitle) : placed);
		if (change !== "steps") setChange("steps");
		setPicking(null);
		setSel(dagServiceId(id));
	};
	const sideLink = "inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline";
	// Where a service step's input comes from, in words: "from Inputs", "Workload's input_tokens_p99".
	const wireFrom = (v: unknown): string => {
		if (typeof v !== "string") return JSON.stringify(v);
		const a = v.match(/^\{\{\s*args\.(\w+)\s*\}\}$/);
		if (a) return "from Inputs";
		const m = v.match(/^\{\{\s*steps\.(\w+)\.(\w+)\s*\}\}$/);
		if (m) { const t = stages.find((x) => x.use === m[1]); return `${(t && stepTitle(t)) || m[1]}'s ${m[2]}`; }
		return v;
	};
	const panelHead = (title: string, words?: ReactNode) => (
		<div className="space-y-1 border-b border-ink-100 pb-3">
			<button type="button" onClick={() => { setSel(null); setPicking(null); }} className="-ml-0.5 inline-flex items-center gap-1 text-micro text-ink-600 hover:text-ink-900"><ArrowLeft className="h-3 w-3" />All steps</button>
			<h3 className="text-title font-medium text-ink-900">{title}</h3>
			{words && <p className="text-caption leading-relaxed text-ink-600">{words}</p>}
		</div>
	);
	const suggestedCard = !stages.length && suggestion && suggestion.missing.length > 0 && picking?.mode !== "change" ? (
		<div className="space-y-1.5 rounded-lg border border-dashed border-gold-300 p-2.5">
			<p className="text-caption text-ink-700">{suggestion.measure.by} runs {suggestion.measure.title} after <span className="font-medium">{suggestion.steps.map((x) => x.title).join(" → ")}</span>.</p>
			<Button type="button" size="sm" className="h-auto w-full justify-start whitespace-normal py-1.5 text-left" onClick={() => addServicesHere(suggestion.missing)} data-add-suggested-steps><Plus className="h-3.5 w-3.5 shrink-0" /><span>Add {suggestion.missing.map((x) => x.title).join(" → ")}</span></Button>
		</div>
	) : null;
	const near = new Set([...feedback.map((f) => serviceOf(f.module, services)?.by), ...stages.map((st) => serviceOf(st.module, services)?.by)].filter((x): x is string => !!x));
	const selfId = edit?.id ?? rows[0]?.id ?? "";
	const stepPicker = (
		<StepTypePicker services={services} near={near} suggestion={suggestedCard} isAdmin={isAdmin}
			workflows={spec.workflows.filter((w) => w.id !== selfId && !stages.some((x) => x.use === w.id)
				// A layout-v2 chain may take a helper workflow as a stage; never a chain (a stage is a plain workflow).
				&& (ownFile ? !w.steps.workflows?.length : !w.helper)).map((w) => ({ id: w.id, title: wfName(w), ...(w.helper ? { helper: true } : {}) }))}
			onPick={pickStep} onChat={picking?.mode === "change" ? undefined : buildFromPlan}
			summary={picking?.mode !== "change" && measureSteps.length ? measureSteps[0].title : undefined}
			current={(() => {
				const x = picking?.mode === "change" ? stages.find((y) => y.use === picking.id) : undefined;
				if (!x) return undefined;
				const k = stageKind(x);
				return k === "op" ? `op:${String(x.op?.op ?? "")}` : k === "workflow" ? `workflow:${x.use}` : k === "service" ? `service:${x.module}` : k;
			})()} />
	);
	// The canvas's own edits (edit mode): drag a link, delete a link or a step, + on a link or a step.
	const stepOf = (nodeId: string) => (nodeId.startsWith("lumid:service:") ? nodeId.slice("lumid:service:".length) : null);
	const onCanvasEdit = (e: WfEdit) => {
		if (e.t === "reorder") {
			// The model's reorder edit (one place up or down): a chain's order is its links.
			const a = stepOf(e.id), i = stages.findIndex((x) => x.use === a);
			if (a && i >= 0 && e.index !== i) {
				const by = e.index < i ? -1 : 1;
				const r = moveStage(stages, a, by);
				if (r.error) { toast.error(r.error); return; }
				// Said at the move (lib/service-steps moveWords): the new order, and what the moved step may no longer
				// see. Moving Act above Hypothesize broke no reference, so it used to say nothing (2026-12-20).
				const w = moveWords(stages, a, by, r, stepTitle);
				setStages(r.stages);
				setMoveNote(w && w.warn ? { text: `${w.text} ${w.detail}`, of: r.stages } : null);
				if (w) (w.warn ? toast.warning : toast.message)(w.text, { description: w.detail });
			}
			return;
		}
		if (e.t === "connect") {
			const a = stepOf(e.source), b = stepOf(e.target);
			if (a && b) { const r = connect(stages, a, b); if (r.error) toast.error(r.error); else setStages(r.stages); return; }
			if (b && (e.source === DAG_DATA || e.source === DAG_INPUTS)) { const r = setNeeds(stages, b, []); setStages(r.stages); said("It starts right away now", r.dropped); }
			return;
		}
		if (e.t === "disconnect") {
			const [x, y] = e.edge.split("->");
			const a = stepOf(x ?? ""), b = stepOf(y ?? "");
			if (a && b) { const r = disconnect(stages, a, b); setStages(r.stages); said("Unlinked", r.dropped); }
			return;
		}
		if (e.t === "removeNode") {
			const a = stepOf(e.id);
			if (a) { stepAct(removeStage(stages, a), "Removed the step"); setSel(null); }
		}
	};
	const onInsertBetween = (edgeId: string) => {
		const [x, y] = edgeId.split("->");
		setPicking({ mode: "add", at: { parent: stepOf(x ?? ""), before: stepOf(y ?? "") } });
	};
	const onAppend = (nodeId: string) => { const a = stepOf(nodeId); if (a) setPicking({ mode: "add", at: { parent: a } }); };
	const openFile = (path: string) => {
		setFileOpen(path);
		if (nodeFiles[path]) return;
		const blank = path.startsWith("commands/") ? BLANK_CODE : BLANK_DAG;
		setNodeFiles((m) => ({ ...m, [path]: { text: "", orig: "", state: "loading" } }));
		me.appFile(app, path)
			.then((r) => setNodeFiles((m) => ({ ...m, [path]: { text: r.content, orig: r.content, sha: r.sha, state: "ok" } })))
			.catch((e) => setNodeFiles((m) => ({ ...m, [path]: (e as { status?: number }).status === 404
				? { text: blank, orig: "", state: "ok" }
				: { text: "", orig: "", state: "error", why: `Couldn't read ${path}: ${plainCause((e as Error)?.message)}` } })));
	};
	const setStage = (use: string, patch: Partial<Stage>) => setStages((ss) => ss.map((x) => {
		if (x.use !== use) return x;
		const n = { ...x, ...patch } as Record<string, unknown>;
		for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k];
		return n as unknown as Stage;
	}));
	const renameStep = (from: string, to: string) => {
		const t = to.trim();
		if (t === from) return;
		if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(t)) { toast.error("A step's name is lower-case letters, digits, _ and -", { description: "e.g. explain or tidy_design" }); return; }
		if (stages.some((x) => x.use === t)) { toast.error(`There is already a step called ${t}`); return; }
		setStages(renameNode(stages, from, t));
		setSel(dagServiceId(t));
	};
	// ── The Inputs node and the steps, editable (2026-12-08, operator: "Inputs is not configurable?") ──
	const inRows = rows[0]?.inputs ?? [];
	const setInRows = (f: (xs: InputRow[]) => InputRow[]) => setRows((rs) => rs.map((x, i) => (i ? x : { ...x, inputs: f(x.inputs) })));
	const said = (what: string, dropped: string[]) => { if (dropped.length) toast.info(what, { description: `${dropped.join(", ")} now use${dropped.length === 1 ? "s" : ""} its own default.` }); };
	const renameInput = (k: number, to: string) => {
		const from = inRows[k]?.key.trim() ?? "", t = to.trim();
		if (t === from) return;
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) { toast.error("An input's name is letters, digits and _", { description: "It must start with a letter or _ — e.g. batch_size." }); return; }
		if (inRows.some((y, j) => j !== k && y.key.trim() === t)) { toast.error(`There is already an input called ${t}`); return; }
		if (from) { const r = renameArg(stages, feedback, from, t); setStages(r.stages); setFeedbackForm(r.feedback); }
		setInRows((xs) => xs.map((y, j) => (j === k ? { ...y, key: t } : y)));
	};
	const removeInput = (k: number) => {
		const name = inRows[k]?.key.trim() ?? "";
		if (name) { const r = dropArg(stages, feedback, name); setStages(r.stages); setFeedbackForm(r.feedback); said(`Removed the input ${name}`, r.dropped); }
		setInRows((xs) => xs.filter((_, j) => j !== k));
	};
	const setWire = (use: string, name: string, v: unknown) => setStages((ss) => ss.map((x) => {
		if (x.use !== use) return x;
		const inputs = { ...x.inputs };
		if (v === undefined) delete inputs[name]; else inputs[name] = v;
		return { ...x, inputs };
	}));
	const stepAct = (r: { stages: Stage[]; dropped: string[] }, what: string) => { setStages(r.stages); said(what, r.dropped); };
	// A chain's stages move up and down (a plain line only; one that branches says what to do instead). Any chain the
	// editor draws, not only a layout-v2 one: #720 offered it only when the workflow's own file had been read
	// (ownFile), so a file not read yet, or a single-file app, had no way to reorder at all.
	const canMove = stages.length > 1 && !isBranched(stages);
	const moveStep = (use: string, by: -1 | 1) => {
		const i = stages.findIndex((x) => x.use === use);
		if (i >= 0) onCanvasEdit({ t: "reorder", id: dagServiceId(use), index: i + by });
	};
	// The Steps (the guide's workflow.steps): in order, each opening its panel, with Run earlier / Run later beside
	// it. 2026-12-20, fresh-learner pass: the pencil opened on Goal / Compute / Name with no Steps anywhere, and the
	// only reorder controls sat at the foot of a step's panel, under the fold — "no Steps tab, no Run earlier/later".
	const stepsList = stages.length > 0 && (
		<section className="space-y-2" aria-label="Steps" data-steps-list data-guide="workflow.steps" data-guide-workflow={edit?.id ?? rows[0]?.id}>
			<h3 className="eyebrow">Steps</h3>
			<p className="text-caption leading-relaxed text-ink-600">
				{isBranched(stages)
					? "Each step runs once the steps it follows are done. Click one to see what it reads and change it."
					: "They run top to bottom; each reads what the steps above it made. Click one to see what it reads; Run earlier / Run later moves it, and Undo puts it back."}
			</p>
			<ol className="divide-y divide-ink-100 rounded-lg border border-ink-200">
				{stages.map((st, i) => (
					<li key={st.use} className="flex items-center gap-1.5 px-2 py-1" data-steps-row={st.use}>
						<span className="w-4 shrink-0 text-right font-mono text-micro tabular-nums text-ink-600">{i + 1}</span>
						<button type="button" onClick={() => { setPicking(null); setSel(dagServiceId(st.use)); }} className="min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left text-caption text-ink-900 hover:bg-ink-50" title={`Open ${stepTitle(st)}`}>
							{stepTitle(st)}
						</button>
						{canMove && (
							<span className="flex shrink-0 items-center" role="group" aria-label={`${stepTitle(st)}: its place in the order`}>
								<button type="button" onClick={() => moveStep(st.use, -1)} disabled={i <= 0} aria-label={`Run ${stepTitle(st)} earlier`} title="Run earlier" data-move-step="up" data-move-of={st.use}
									className="rounded p-1 text-ink-600 hover:bg-ink-50 hover:text-ink-900 disabled:pointer-events-none disabled:text-ink-300"><ArrowUp className="h-3.5 w-3.5" /></button>
								<button type="button" onClick={() => moveStep(st.use, 1)} disabled={i >= stages.length - 1} aria-label={`Run ${stepTitle(st)} later`} title="Run later" data-move-step="down" data-move-of={st.use}
									className="rounded p-1 text-ink-600 hover:bg-ink-50 hover:text-ink-900 disabled:pointer-events-none disabled:text-ink-300"><ArrowDown className="h-3.5 w-3.5" /></button>
							</span>
						)}
					</li>
				))}
			</ol>
			{moveNote && moveNote.of === stages && <p role="status" className="rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption leading-relaxed text-ember-800" data-move-note>{moveNote.text}</p>}
		</section>
	);

	const sidePanel = (() => {
		// A layout-v2 workflow has no step graph of its own to open: its file is the workflow (OWN_FILE_WORDS).
		if (ownFile && !picking && picked && (picked.k === "own" || picked.k === "op") && change !== "code") return <p className="rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-caption text-ink-700" role="note" data-own-file data-dag-panel="own-file">{OWN_FILE_WORDS}</p>;
		if (picking) {
			const ch = picking.mode === "change" ? stages.find((x) => x.use === picking.id) : undefined;
			const at = picking.mode === "add" ? picking.at : undefined;
			const t = (id?: string | null) => { const x = stages.find((y) => y.use === id); return x ? stepTitle(x) : id ?? ""; };
			return (
				<div className="space-y-3" data-dag-panel="add">
					{panelHead(ch ? `Change ${stepTitle(ch)}'s type` : at?.before && at.parent ? `Add a step between ${t(at.parent)} and ${t(at.before)}` : at?.before ? `Add a step before ${t(at.before)}` : at?.parent ? `Add a step after ${t(at.parent)}` : "Add a step",
						ch ? "It keeps its name, its links and when it runs. Inputs the new type doesn't take are dropped, and said." : "Pick what it does — then set it up here. Steps run in the order their links say; with none, they start from Data and Inputs.")}
					{stepPicker}
					<button type="button" onClick={() => setPicking(null)} className="text-caption text-ink-600 hover:text-ink-900">Cancel</button>
				</div>
			);
		}
		if (!picked) return (
			<div className="space-y-5" data-dag-panel="workflow">
				<p className="text-caption leading-relaxed text-ink-600">{stages.length ? "Its steps, goal, where it runs and its name. Click a box in the diagram to change that step." : "The workflow's goal, where it runs and its name. Click a node in the diagram to set it."}</p>
				{stepsList}
				<section className={cn("space-y-3", stepsList && "border-t border-ink-100 pt-4")}><h3 className="eyebrow">Goal</h3>{tabBody("feedback")}</section>
				<section className="space-y-3 border-t border-ink-100 pt-4"><h3 className="eyebrow">Compute</h3>{tabBody("compute")}</section>
				<section className="space-y-3 border-t border-ink-100 pt-4"><h3 className="eyebrow">Name</h3>{tabBody("name")}</section>
			</div>
		);
		if (picked.k === "data") return <div className="space-y-4" data-dag-panel="data">{panelHead("Data", "Optional. What each run reads — none is fine; a step can fetch its own.")}{tabBody("data")}</div>;
		if (picked.k === "inputs") return (
			<div className="space-y-4" data-dag-panel="inputs">
				{panelHead("Inputs", "Optional. What every run starts from: Run uses these values, and a version of an experiment can set its own. Each service says what it takes and its default; a list comes from the settings it declares.")}
				{stages.length > 0 && (
					<section className="space-y-4" aria-label="The steps' inputs">
						{(rows[0]?.inputs ?? []).map((r, k) => {
							const wfServices = [...stages.map((st) => serviceOf(st.module, services)), ...feedback.map((f) => serviceOf(f.module, services))];
							const about = wfServices.flatMap((x) => x?.inputs ?? []).find((x) => x.name === r.key)?.words;
							const origin = r.key ? inputOrigin(r.key, wfServices) : undefined;
							const inner = r.key ? innerKnobs(r.key, wfServices) : [];
							const setVal = (val: string) => setRows((rs) => rs.map((x, i) => (i ? x : { ...x, inputs: x.inputs.map((y, j) => (j === k ? { ...y, value: val } : y)) })));
							const readers = !r.key ? [] : stages.filter((st) => Object.values(st.inputs).some((v) => typeof v === "string" && new RegExp(`args\\.${r.key}\\b`).test(v))).map((st) => serviceOf(st.module, services)?.title ?? st.use);
							return (
								<div key={k} className="space-y-1" data-chain-input={r.key}>
									<div className="flex items-center gap-2">
										<input key={`${k}:${r.key}`} defaultValue={r.key} aria-label="Input name" placeholder="its name, e.g. batch_size" spellCheck={false} autoFocus={!r.key}
											onBlur={(e) => renameInput(k, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
											className={cn("min-w-0 flex-1 rounded border bg-transparent px-1 py-0.5 -ml-1 font-mono text-caption font-medium text-ink-900 hover:border-ink-200 focus:border-gold-500 focus:outline-none", r.key ? "border-transparent" : "border-ink-200")} data-input-name />
										<span className="shrink-0 text-nano text-ink-600" title={readers.length ? `Read by ${readers.join(", ")}` : undefined}>{readers.length ? `read by ${readers.length === 1 ? readers[0] : `${readers.length} steps`}` : "not read yet"}</span>
										<button type="button" onClick={() => removeInput(k)} aria-label={`Remove the input ${r.key}`} className="shrink-0 rounded p-1 text-ink-600 hover:text-brick-700" data-remove-input><Trash2 className="h-3.5 w-3.5" /></button>
									</div>
									{inner.length
										? <OverridesField id={`ci-${k}`} value={r.value} onChange={setVal} knobs={inner} className={cn(fieldCls, "py-1.5")} />
										: <InputValueField id={`ci-${k}`} value={r.value} onChange={setVal} choices={inputChoices(r.key, wfServices)} className={cn(fieldCls, "py-1.5 font-mono")} />}
									{about && <p className="text-micro leading-relaxed text-ink-600">{about}</p>}
									{origin && <p className="text-micro leading-relaxed text-ink-600" data-input-origin>{origin}</p>}
								</div>
							);
						})}
						<button type="button" onClick={() => setInRows((xs) => [...xs, { key: "", value: "" }])} className={sideLink} data-add-input><Plus className="h-3.5 w-3.5" />Add an input</button>
						<p className="text-micro text-ink-600">A step reads an input when its wiring says so — pick a step to wire it.</p>
					</section>
				)}
				{!stages.length && tabBody("inputs")}
				{stages.length > 0 && measured && <MeasureInputsEditor feedback={feedback} services={services} onChange={setFeedbackForm} skip={Object.keys(chainInputs)} />}
			</div>
		);
		if (picked.k === "add") return <div className="space-y-3" data-dag-panel="add">{panelHead("Add a step", "Optional. Steps run before the measurement, each passing its numbers on.")}{stepPicker}</div>;
		if (picked.k === "service") {
			const st = stages.find((x) => x.use === picked.use);
			if (!st) return <div className="space-y-3" data-dag-panel="service">{panelHead(picked.use, "This step is gone — undo brings it back.")}</div>;
			const kind = stageKind(st);
			const svc = kind === "service" ? serviceOf(st.module, services) : undefined;
			const up = ancestors(stages, st.use);
			// Earlier steps, then the measurement when it runs after it.
			const upstream: Upstream[] = [
				...stages.filter((x) => up.has(x.use)).map((x) => ({ use: x.use, title: stepTitle(x), names: stepOutputs(x) })),
				...measureSteps.filter((m) => up.has(m.step)).map((m) => ({ use: m.step, title: m.title, names: serviceOf(m.module, services)?.metrics.map((x) => x.name) ?? [] })),
			];
			// A measurement that reads this step (or one after it) must run after it.
			const down = new Set([st.use, ...descendants(stages, st.use)]);
			const measureRows = measureSteps.map((m) => ({ step: m.step, title: m.title,
				off: Object.values(m.inputs ?? {}).some((v) => refsIn(v).some(([src]) => src.startsWith("steps.") && down.has(src.slice(6)))) ? `${m.title} reads it, so it runs before the measurement.` : undefined }));
			const argNames = inRows.map((r) => r.key.trim()).filter(Boolean);
			const Icon = kindIcon(st);
			const stepAt = stages.findIndex((x) => x.use === st.use);
			const order = canMove && (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-ink-200 bg-ink-50 px-2.5 py-1.5" role="group" aria-label="Its place in the order" data-guide="workflow.steps" data-guide-workflow={edit?.id ?? rows[0]?.id} data-step-order>
					<span className="text-caption text-ink-700">Step {stepAt + 1} of {stages.length}</span>
					<button type="button" onClick={() => moveStep(st.use, -1)} disabled={stepAt <= 0} className={cn(sideLink, "disabled:pointer-events-none disabled:text-ink-400")} data-move-step="up"><ArrowUp className="h-3.5 w-3.5" />Run earlier</button>
					<button type="button" onClick={() => moveStep(st.use, 1)} disabled={stepAt >= stages.length - 1} className={cn(sideLink, "disabled:pointer-events-none disabled:text-ink-400")} data-move-step="down"><ArrowDown className="h-3.5 w-3.5" />Run later</button>
				</div>
			);
			const file = nodeFilePath(st);
			const about = kind === "service" ? svc?.about || (svc ? `A service from ${svc.by}.` : undefined)
				: kind === "op" ? opSummary(st)
				: kind === "python" ? <>Runs <code>{file}</code>: <code>run(**inputs)</code>, and what it returns goes to the steps after it.</>
				: kind === "graph" ? <>Runs the step graph <code>{file}</code> as one step.</>
				: <>Runs the workflow {wfTitle(st.use)} as one step, with the inputs below changed.</>;
			return (
				<div className="space-y-4" data-dag-panel="service" data-step-kind={kind}>
					{panelHead(stepTitle(st), about)}
					{order}
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex min-w-0 items-center gap-1.5 text-micro text-ink-700"><Icon className="h-3.5 w-3.5 shrink-0 text-gold-700" /><span className="truncate">{KIND_WORDS[kind]}{kind === "op" ? ` · ${opLabel(String(st.op?.op ?? ""))}` : ""}</span></span>
						<button type="button" onClick={() => setPicking({ mode: "change", id: st.use })} className={sideLink} data-change-type>Change type</button>
					</div>
					{kind !== "workflow" && (
						<label className="block space-y-1">
							<span className="text-micro font-medium text-ink-800">Its name <span className="font-normal text-ink-600">— how later steps read it: {`{{ steps.${st.use}.… }}`}</span></span>
							<input key={st.use} defaultValue={st.use} aria-label="Step name" spellCheck={false} data-step-name
								onBlur={(e) => renameStep(st.use, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
								className={cn(fieldCls, "py-1 font-mono text-caption")} />
						</label>
					)}
					{kind === "service" && (() => {
						const names = [...new Set([...(svc?.inputs.map((x) => x.name) ?? []), ...Object.keys(st.inputs)])];
						const earlier = upstream.map((u) => ({ use: u.use, title: u.title, metrics: u.names }));
						return (
							<section className="space-y-2" aria-label="Its inputs" data-wiring>
								<h4 className="eyebrow">Its inputs — where each comes from</h4>
								{names.length === 0 && <p className="text-micro text-ink-600">This service takes no inputs.</p>}
								{names.map((name) => {
									const w = wireOf(st.inputs[name]);
									const def = svc?.inputs.find((x) => x.name === name);
									const val = w.k === "default" ? "default" : w.k === "input" ? `input:${w.name}` : w.k === "step" ? `step:${w.step}:${w.metric}` : "fixed";
									const pick = (v: string) => {
										if (v === "default") setWire(st.use, name, undefined);
										else if (v === "fixed") setWire(st.use, name, def?.start ?? "");
										else if (v === "new") { setInRows((xs) => [...xs, { key: name, value: def?.start == null ? "" : typeof def.start === "object" ? JSON.stringify(def.start) : String(def.start) }]); setWire(st.use, name, `{{ args.${name} }}`); }
										else if (v.startsWith("input:")) setWire(st.use, name, wireValue({ k: "input", name: v.slice(6) }));
										else { const [, step, metric] = v.split(":"); setWire(st.use, name, wireValue({ k: "step", step, metric })); }
									};
									return (
										<div key={name} className="space-y-1 rounded-lg border border-ink-200 px-3 py-2" data-wire={name}>
											<div className="flex items-center justify-between gap-2">
												<span className="min-w-0 truncate font-mono text-micro text-ink-900" title={def?.words}>{name}</span>
												<select value={val} onChange={(e) => pick(e.target.value)} aria-label={`Where ${name} comes from`}
													className="max-w-[60%] rounded-md border border-ink-200 bg-card px-2 py-1 text-micro text-ink-800 focus:border-gold-500 focus:outline-none">
													<option value="default">Its own default{def?.start !== undefined ? ` (${typeof def.start === "object" ? JSON.stringify(def.start) : String(def.start)})` : ""}</option>
													{argNames.length > 0 && <optgroup label="A workflow input">{argNames.map((n) => <option key={n} value={`input:${n}`}>Input · {n}</option>)}</optgroup>}
													{!argNames.includes(name) && <option value="new">New input “{name}”</option>}
													{earlier.some((e) => e.metrics.length) && <optgroup label="A step that runs before it">{earlier.flatMap((e) => e.metrics.map((m) => <option key={`${e.use}:${m}`} value={`step:${e.use}:${m}`}>{e.title} · {m}</option>))}</optgroup>}
													{w.k === "step" && !earlier.some((e) => e.use === w.step && e.metrics.includes(w.metric)) && <option value={val}>{w.step} · {w.metric}</option>}
													<option value="fixed">A fixed value</option>
												</select>
											</div>
											{w.k === "fixed" && (
												<input defaultValue={w.value} key={`${st.use}:${name}:fixed`} onBlur={(e) => setWire(st.use, name, wireValue({ k: "fixed", value: e.target.value }, def?.start))}
													aria-label={`${name}: fixed value`} spellCheck={false} className={cn(fieldCls, "py-1 font-mono text-micro")} />
											)}
											{def?.words && <p className="line-clamp-2 text-nano text-ink-600">{def.words}</p>}
										</div>
									);
								})}
							</section>
						);
					})()}
					{kind === "op" && st.op && String(st.op.op) === "LLMChatOp" && (
						<>
							<AskFields key={`${st.use}:${JSON.stringify(st.op.messages ?? null)}:${String(st.inputs.prompt ?? "")}`} st={st} upstream={upstream} argNames={argNames}
								onChange={(next) => setStage(st.use, { op: next.op, inputs: next.inputs })}
								onSummary={askIsEmpty(st) && measureSteps.length ? () => { setStages(asRunSummary(stages, st.use, goalText, measureSteps[0], stepTitle)); toast.success("It summarizes each run now", { description: `It runs after ${measureSteps[0].title} and reads every step's results.` }); } : undefined} />
							<details className="group rounded-lg border border-ink-100 px-3 py-2" data-ask-more>
								<summary className="cursor-pointer list-none text-micro font-medium text-ink-700 hover:text-ink-900">The model, and its messages as written <span className="group-open:hidden">▸</span><span className="hidden group-open:inline">▾</span></summary>
								<div className="mt-2"><OpFields op={st.op} onChange={(op) => setStage(st.use, { op })} /></div>
							</details>
						</>
					)}
					{kind === "op" && st.op && String(st.op.op) !== "LLMChatOp" && <OpFields op={st.op} onChange={(op) => setStage(st.use, { op })} />}
					{(kind === "python" || kind === "graph") && file && (
						<Button type="button" size="sm" variant="secondary" onClick={() => openFile(file)} data-open-node-file>
							{kind === "python" ? <Code2 className="h-3.5 w-3.5" /> : <WorkflowIcon className="h-3.5 w-3.5" />}{kind === "python" ? (isAdmin ? "Write the code" : "Read the code") : "Open the step graph"}
						</Button>
					)}
					{kind === "op" && String(st.op?.op) === "LLMChatOp" && Object.keys(st.inputs).some((k) => k !== "prompt") && (() => {
						// An Ask's other named inputs (a message whose whole text is one's name reads it).
						const { prompt, ...rest } = st.inputs;
						return <NodeWires inputs={rest} onChange={(inputs) => setStage(st.use, { inputs: prompt === undefined ? inputs : { ...inputs, prompt } })} argNames={argNames} upstream={upstream}
							hint="Other inputs it was given: a message whose whole text is an input's name reads that input." />;
					})()}
					{kind !== "service" && !(kind === "op" && String(st.op?.op) === "LLMChatOp") && (
						<NodeWires inputs={st.inputs} onChange={(inputs) => setStage(st.use, { inputs })} argNames={argNames} upstream={upstream}
							hint={kind === "workflow" ? "Inputs of that workflow to change for this step; the rest keep its own defaults." : kind === "op" ? "Each becomes a column of rows the op reads by name." : "Each is passed to it by name."} />
					)}
					<RunsAfter me={st.use} steps={stages.map((x) => ({ use: x.use, title: stepTitle(x) }))} needs={parentsOf(stages).get(st.use) ?? []} blocked={descendants(stages, st.use)}
						measures={measureRows}
						onChange={(needs) => { const r = setNeeds(stages, st.use, needs); if (r.error) toast.error(r.error); else stepAct(r, "Changed what it runs after"); }} />
					<WhenItRuns key={st.use} st={st} onChange={(p) => setStage(st.use, p)} />
					<div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-100 pt-3" data-step-actions>
						<button type="button" onClick={() => setPicking({ mode: "add", at: { parent: st.use } })} className={sideLink} data-add-after><Plus className="h-3.5 w-3.5" />Add a step after it</button>
						<button type="button" onClick={() => { stepAct(removeStage(stages, st.use), "Removed the step"); setSel(null); }} className="ml-auto inline-flex items-center gap-1 text-caption text-ink-600 hover:text-brick-700" data-remove-step><Trash2 className="h-3.5 w-3.5" />Remove</button>
					</div>
				</div>
			);
		}
		if (picked.k === "own" || picked.k === "op") return (
			<div className="space-y-3" data-dag-panel="steps">
				{panelHead(change === "code" ? "Python step" : "The step graph", change === "code" ? "One Python step that does the whole run." : "Its own steps, drawn and connected on the step graph.")}
				<Button type="button" size="sm" variant="secondary" onClick={() => setStepsOpen(true)} data-open-steps>{change === "code" ? <Code2 className="h-3.5 w-3.5" /> : <WorkflowIcon className="h-3.5 w-3.5" />}{change === "code" ? "Open the code" : "Open the step graph"}</Button>
			</div>
		);
		// The measurement: how each run is judged (was the Goal tab's "How is a run judged?").
		return (
			<div className="space-y-4" data-dag-panel="measure">
				{panelHead(picked.k === "measure-new" ? "Measure each run" : "How a run is judged", "Optional. A service that measures each run after its steps — or the numbers the steps report, and which way is better.")}
				<FeedbackEditor value={feedback} onChange={(f) => { setFeedbackForm(f); if (picked.k === "measure-new" && f.length) setSel(dagMeasureId(f[0].step)); }} measure={measureFrom} services={services} narrow />
				{judging() && <section className="space-y-3 border-t border-ink-100 pt-4" data-judging><h4 className="eyebrow">Judging against the goal</h4>{judging()}</section>}
			</div>
		);
	})();


	return (
		<>
			{dagMode && dagGraph ? (
				<div className="flex min-h-0 flex-1 flex-col md:flex-row" data-workflow-dag
					onPointerDownCapture={history.arm} onKeyDownCapture={history.arm} onKeyDown={onHistoryKeys}>
					<div className="relative min-h-[20rem] min-w-0 flex-1 border-b border-ink-100 md:border-b-0 md:border-r">
						<Suspense fallback={<p className="p-3 text-caption text-ink-600">Drawing the workflow…</p>}>
							<WorkflowDagCanvas graph={dagGraph} selection={sel} onSelect={(id) => { setPicking(null); setSel(id); }} compact focusDim={false}
								onEdit={onCanvasEdit} onInsertBetween={onInsertBetween} onAppend={onAppend} />
						</Suspense>
						<div className="pointer-events-none absolute inset-x-3 top-2 flex flex-wrap items-center justify-between gap-2">
							<span className="pointer-events-auto"><AskChatLink onClick={askAboutDraft}>Ask the chat about this draft</AskChatLink></span>
							<span className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-ink-200 bg-card p-0.5 shadow-e1" role="group" aria-label="Undo and redo">
								<Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={history.undo} disabled={!history.canUndo || busy} data-undo
									title="Undo the last change (⌘Z)" aria-label="Undo"><Undo2 className="h-3.5 w-3.5" /></Button>
								<Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={history.redo} disabled={!history.canRedo || busy} data-redo
									title="Redo (⇧⌘Z)" aria-label="Redo"><Redo2 className="h-3.5 w-3.5" /></Button>
							</span>
						</div>
					</div>
					<aside ref={sideRef} aria-label={picked ? "The selected node" : "The workflow"} className="min-h-0 w-full shrink-0 overflow-y-auto px-5 py-4 md:w-[24rem]" data-dag-side>
						{chatNotes && <p className="mb-3 rounded-lg border border-plum-200 bg-plum-50 px-3 py-2 text-caption text-plum-800" data-chat-notes>Drafted in the chat: {chatNotes.title}. Check each node, then Create.</p>}
						{sidePanel}
					</aside>
					{fileOpen && (() => {
						const f = nodeFiles[fileOpen];
						const py = fileOpen.startsWith("commands/");
						const setText = (t: string) => setNodeFiles((m) => ({ ...m, [fileOpen]: { ...m[fileOpen], text: t } }));
						const loaded: Loaded = !f || f.state === "loading" ? { state: "loading" } : f.state === "error" ? { state: "error", why: f.why ?? "Couldn't read it" } : { state: "ok", text: f.orig || f.text };
						return (
							<Dialog open onOpenChange={(o) => { if (!o) setFileOpen(null); }}>
								<DialogContent aria-label="The step's file" data-node-file-dialog
									className="left-3 top-3 flex h-[calc(100vh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0">
									<header className="flex items-center gap-3 border-b border-ink-200 px-5 py-3 pr-12">
										<div className="min-w-0">
											<DialogTitle className="font-display text-title font-normal text-ink-900">{py ? "Python step" : "Step graph"} · <code className="text-meta">{fileOpen}</code></DialogTitle>
											<DialogDescription className="text-caption text-ink-600">{py ? "def run(**inputs) -> dict — its inputs come in by name; what it returns goes to the steps after it." : "Add steps with + Add, connect them, and set each one in the panel. Done puts it back in the workflow."}</DialogDescription>
										</div>
										<Button type="button" variant="accent" size="sm" className="ml-auto" onClick={() => setFileOpen(null)}>Done</Button>
									</header>
									<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
										{py
											? <CodePane loaded={loaded} value={f?.text ?? ""} onChange={setText} canSave={isAdmin} newPath={fileOpen} />
											: <StepsPane loaded={loaded} value={f?.text ?? ""} onChange={setText} onUseCode={() => undefined} fill bare trySite={trySite} />}
									</div>
								</DialogContent>
							</Dialog>
						);
					})()}
					{stepsOpen && (
						<Dialog open onOpenChange={(o) => { if (!o) setStepsOpen(false); }}>
							<DialogContent aria-label="The steps" data-steps-dialog
								className="left-3 top-3 flex h-[calc(100vh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0">
								<header className="flex items-center gap-3 border-b border-ink-200 px-5 py-3 pr-12">
									<div className="min-w-0">
										<DialogTitle className="font-display text-title font-normal text-ink-900">{change === "code" ? "The Python step" : "The step graph"}</DialogTitle>
										<DialogDescription className="text-caption text-ink-600">{change === "code" ? "def run(**inputs) -> dict — what it returns is what the run reports." : "Add steps with + Add, connect them, and set each one in the panel. Done puts them back in the workflow."}</DialogDescription>
									</div>
									<Button type="button" variant="accent" size="sm" className="ml-auto" onClick={() => setStepsOpen(false)}>Done</Button>
								</header>
								<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
									{change === "code"
										? <CodePane parent={parent} loaded={code} value={codeText} onChange={setCodeText} canSave={isAdmin} newPath={codePath(rows[0]?.id || "new")} />
										: <StepsPane parent={parent} loaded={dag} value={dagText} onChange={setDagText} onUseCode={() => setChange("code")} fill bare version={stepsVersion} trySite={trySite} />}
								</div>
							</DialogContent>
						</Dialog>
					)}
				</div>
			) : <>
			{!describing && <FormTabs tabs={tabs} active={tab} onPick={pick} aside={!parent && (
				<div className="flex items-center gap-3">
					{(history.canUndo || history.canRedo) && (
						<span className="flex items-center gap-1" role="group" aria-label="Undo and redo">
							<Button type="button" variant="ghost" size="sm" onClick={history.undo} disabled={!history.canUndo || busy} data-undo-chat data-undo
								title={history.canUndo ? "Undo the last change" : "Nothing to undo"}>
								<Undo2 className="h-3.5 w-3.5" />Undo
							</Button>
							<Button type="button" variant="ghost" size="sm" onClick={history.redo} disabled={!history.canRedo || busy} data-redo-chat data-redo
								title={history.canRedo ? "Redo" : "Nothing to redo"}>
								<Redo2 className="h-3.5 w-3.5" />Redo
							</Button>
						</span>
					)}
					<AskChatLink onClick={askAboutDraft}>Ask the chat about this draft</AskChatLink>
				</div>
			)} />}
			<div className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-4", fillSteps ? "flex flex-col gap-3" : "space-y-4")}>
				{chatNotes && (
					<div className="flex items-start gap-2 rounded-lg border border-plum-200 bg-plum-50 px-3 py-2 text-caption" data-chat-notes>
						<div className="min-w-0 flex-1">
							<p className="font-medium text-plum-800">Drafted in the chat: {chatNotes.title}. Check each tab, then Create.</p>
							{chatNotes.problems.length > 0 && (
								<ul className="mt-1 list-disc pl-4 text-ember-800">{chatNotes.problems.slice(0, 5).map((p) => <li key={p}>{p}</li>)}</ul>
							)}
						</div>
						<button type="button" onClick={() => setChatNotes(null)} className="text-micro text-ink-600 hover:text-ink-900 hover:underline">Hide</button>
					</div>
				)}
				{tabBody(tab)}
			</div>
			</>}

			<FormFooter
				error={error}
				note={!describing && blockedAll ? blockedAll : edit ? <span className="text-ink-800">Saves your changes to {rows[0]?.title.trim() || edit.id}.</span> : !describing && !parent ? <span data-creates className="text-ink-800">{createsSentence(newName, appName || spec.title || app)}</span> : undefined}
				busy={busy}
				left={((at > 0 && !dagMode) || onBack) && (
					<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => (at > 0 && !describing && !dagMode ? pick(tabs[at - 1].k) : onBack?.())}>
						<ArrowLeft className="h-3.5 w-3.5" />Back
					</Button>
				)}
				onCancel={() => { clearFormMemo(memoKey); onClose(); }}
				next={!describing && !dagMode && at < tabs.length - 1 && (
					<Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => pick(tabs[at + 1].k)}>Next: {tabs[at + 1].title}</Button>
				)}
				action={describing ? "Send to the chat" : edit ? "Save changes" : parent ? (rows.length > 1 ? `Create ${rows.length} workflows` : "Create workflow") : "Create workflow"}
				actionIcon={describing ? <MessagesSquare className="h-3.5 w-3.5" /> : edit ? <Check className="h-3.5 w-3.5" /> : <GitBranch className="h-3.5 w-3.5" />}
				actionDisabled={!describing && !!blockedAll}
				onAction={describing ? askChat : edit ? saveEdit : create}
			/>
		</>
	);
}

// ── pieces ───────────────────────────────────────────────────────────────

/** The file a Python or step-graph node runs ("" for other types). */
function nodeFilePath(st: Stage): string {
	if (st.python !== undefined) return st.python ? codePath(st.python) : "";
	if (st.dag !== undefined) return st.dag ? dagPath(st.dag) : "";
	return "";
}

export function SectionTitle({ n, title, hint }: { n: number; title: string; hint?: string }) {
	return (
		<div>
			<h3 className="flex items-center gap-2 text-body font-semibold text-ink-900">
				<span className="w-5 h-5 rounded-full bg-ink-100 text-ink-700 text-micro flex items-center justify-center tabular-nums">{n}</span>
				{title}
			</h3>
			{hint && <p className="text-caption text-ink-600 mt-0.5 ml-7">{hint}</p>}
		</div>
	);
}

export function Choice({ name, checked, onPick, children }: { name: string; checked: boolean; onPick: () => void; children: ReactNode }) {
	return (
		<label className={cn("flex items-center gap-2.5 rounded-lg border px-3 py-2 text-meta text-ink-800 cursor-pointer", checked ? "border-gold-300 bg-gold-50/60" : "border-ink-200 bg-card hover:border-gold-200")}>
			<input type="radio" name={name} checked={checked} onChange={onPick} className="accent-gold-700" />
			{children}
		</label>
	);
}

function Waiting({ loaded, what }: { loaded: Loaded; what: string }) {
	if (loaded.state === "loading") return <p className="text-caption text-ink-600 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />Reading {what}…</p>;
	if (loaded.state === "error") return <p role="alert" className="text-caption text-brick-700">{loaded.why}</p>;
	return null;
}

function StepsPane({ parent, loaded, value, onChange, onUseCode, fill, bare, version = 0, trySite }: {
	parent?: SpecWorkflow; loaded: Loaded; value: string; onChange: (t: string) => void; onUseCode: () => void;
	/** Bumped when the steps are replaced from outside (the chat's "Use in the form"): the editor re-reads them. */ version?: number;
	/** Where "Try it" runs (the form's Compute, else the app's, else home). */ trySite?: RunSite;
	/** Take the rest of the body's height (the Steps tab). */ fill?: boolean;
	/** No intro line (the tab already says what to do). */ bare?: boolean;
}) {
	// A Python workflow: its steps are its code — show them, don't pretend they're a graph.
	if (parent && !parent.steps.dag) {
		if (!parent.steps.python) {
			return <p className="text-caption text-ink-600">{parent.steps.skills?.length ? `This workflow's steps are the skills ${parent.steps.skills.join(", ")}; they aren't a graph you can edit here. Describe the change instead.` : "This workflow doesn't declare its steps, so there is nothing to edit here."}</p>;
		}
		return (
			<div className="space-y-2">
				<p className="text-caption text-ink-600">
					{wfName(parent)}'s steps are Python code (<code>{codePath(parent.steps.python)}</code>), not a step graph. Here they are, read-only.{" "}
					<button type="button" onClick={onUseCode} className="text-gold-700 hover:text-gold-800 font-medium underline-offset-2 hover:underline">Edit the code instead</button>
				</p>
				<Waiting loaded={loaded} what="the code" />
				{loaded.state === "ok" && (
					<pre aria-label="The steps (read-only)" className="max-h-80 overflow-auto rounded-lg border border-ink-200 bg-ink-50 p-3 font-mono text-caption text-ink-800 whitespace-pre">{loaded.text}</pre>
				)}
			</div>
		);
	}
	return (
		<div className={fill ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2"}>
			{!bare && <p className="text-caption text-ink-600">
				{parent?.steps.dag
					? <>Starts as a copy of <code>{dagPath(parent.steps.dag)}</code>. Saved as this version's own file; the original is untouched.</>
					: <>Add steps with + Add, connect them, and set each one in the panel.</>}
			</p>}
			<Waiting loaded={loaded} what="the steps" />
			{loaded.state === "ok" && (
				<StepsCanvas key={version} value={value || loaded.text} onChange={onChange} fill={fill} trySite={trySite} />
			)}
			{/* Edge to edge (fill), Save already says a change is pending. */}
			{!fill && loaded.state === "ok" && value !== loaded.text && <p className="text-caption text-ink-600">Changed from the original.</p>}
		</div>
	);
}

function CodePane({ parent, loaded, value, onChange, canSave, newPath }: {
	parent?: SpecWorkflow; loaded: Loaded; value: string; onChange: (t: string) => void; canSave: boolean; newPath: string;
}) {
	return (
		<div className="space-y-2">
			<p className="text-caption text-ink-600">
				{parent?.steps.python
					? <>Starts as a copy of <code>{codePath(parent.steps.python)}</code>; saved as <code>{newPath}</code>. The original is untouched.</>
					: parent
						? <>{wfName(parent)}'s steps are a step graph, not Python, so this starts from a blank Python step, saved as <code>{newPath}</code>.</>
						: <>One Python step, saved as <code>{newPath}</code>.</>}
			</p>
			{!canSave && (
				<p className="text-caption text-ember-700">Only admins can save code, because a Python step runs on the machines as written. You can read it here; to change it, describe the change and an admin can approve it.</p>
			)}
			<Waiting loaded={loaded} what="the code" />
			{loaded.state === "ok" && (
				<Suspense fallback={<pre className="rounded-lg border border-ink-200 bg-ink-50 p-3 font-mono text-caption text-ink-900">{value}</pre>}>
					<CodeEditor value={value} onChange={onChange} readOnly={!canSave} language="python" ariaLabel="Python code" minHeight="22rem" maxHeight="60vh" />
				</Suspense>
			)}
		</div>
	);
}

/** Where "Measure with a service" looks for services (the app's, and shared ones). */
export interface MeasureFrom { app: string; appName: string; save: (edit: (t: string) => string) => Promise<unknown> }

export function FeedbackEditor({ value, onChange, measure, services, narrow }: { value: FeedbackStep[]; onChange: (v: FeedbackStep[]) => void; measure?: MeasureFrom;
	/** To name a measuring service by its title ("Simulate a design"), not its id. */ services?: MeasureService[];
	/** In a side panel: one column throughout. */ narrow?: boolean }) {
	const setStep = (i: number, patch: Partial<FeedbackStep>) => onChange(value.map((f, j) => (j === i ? { ...f, ...patch } : f)));
	// "Measure with a service" (2026-12-06, operator: "in the workflow creation can
	// specify feedback/measurement"): a service measures each run after its steps.
	const [choosing, setChoosing] = useState(false);
	const valueRef = useRef(value);
	valueRef.current = value;
	const addMeasurement = useCallback((svc: MeasureService) => {
		onChange([...valueRef.current, measurementFor(svc, valueRef.current)]);
		setChoosing(false);
	}, [onChange]);
	return (
		<div className="space-y-2">
			{value.length === 0 && !narrow && <p className="text-caption text-ink-600">No feedback yet — runs finish without a score.</p>}
			{value.map((f, i) => f.module ? (
				<MeasurementCard key={i} index={i} f={f} svc={serviceOf(f.module, services ?? [])} onChange={(patch) => setStep(i, patch)} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
			) : (
				<div key={i} className="rounded-xl border border-ink-200 bg-card p-3 space-y-2" data-feedback-step={f.step}>
					<div className="flex items-center gap-2">
						<label className="text-caption text-ink-600 shrink-0" htmlFor={`fb-step-${i}`}>Feedback from</label>
						<input id={`fb-step-${i}`} value={f.step} onChange={(e) => setStep(i, { step: e.target.value })} placeholder="e.g. sandbox" className={cn(field, "py-1")} />
						<button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove the feedback from ${f.step || "this step"}`} className="p-1.5 text-ink-600 hover:text-brick-700 rounded">
							<Trash2 className="w-3.5 h-3.5" />
						</button>
					</div>
					{f.service && (
						<p className="text-micro text-ink-600" data-measured-by>Measured by the service <span className="font-medium text-ink-800" title={f.service}>{serviceRefWords(f.service)}</span></p>
					)}
					<MetricRows metrics={f.metrics} onChange={(metrics) => setStep(i, { metrics })} />
					<GateField index={i} f={f} onChange={(gate) => setStep(i, { gate })} />
				</div>
			))}
			{choosing && measure ? (
				<ServiceChooser app={measure.app} appName={measure.appName} save={measure.save} used={value.map((f) => f.module ?? "")} onPick={addMeasurement} onCancel={() => setChoosing(false)} narrow={narrow} />
			) : narrow && value.length === 0 ? (
				// Nothing yet, in the side panel: the two ways, as two clear choices.
				<div className="grid gap-2" data-measure-choices>
					{measure && (
						<button type="button" data-add-measurement onClick={() => setChoosing(true)} className="flex items-start gap-3 rounded-xl border border-gold-300 bg-card p-3 text-left hover:bg-gold-50/40">
							<Gauge className="mt-0.5 h-4 w-4 shrink-0 text-gold-700" />
							<span><span className="block text-caption font-medium text-ink-900">Measure with a service</span><span className="block text-micro text-ink-600">A service (like the MLSys simulator) scores each run after its steps.</span></span>
						</button>
					)}
					<button type="button" onClick={() => onChange([...value, { step: "", metrics: [{ name: "", better: "higher" }] }])} className="flex items-start gap-3 rounded-xl border border-ink-200 bg-card p-3 text-left hover:bg-ink-50">
						<Plus className="mt-0.5 h-4 w-4 shrink-0 text-ink-700" />
						<span><span className="block text-caption font-medium text-ink-900">Name the steps&apos; own numbers</span><span className="block text-micro text-ink-600">A step that returns {"{\"rain_prob\": 0.7}"} reports rain_prob — say which way is better.</span></span>
					</button>
				</div>
			) : (
				<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
					{measure && (
						<button type="button" data-add-measurement onClick={() => setChoosing(true)} className="inline-flex items-center gap-1 text-caption text-gold-700 hover:text-gold-800 font-medium">
							<Gauge className="w-3.5 h-3.5" />Measure with a service
						</button>
					)}
					<button type="button" onClick={() => onChange([...value, { step: "", metrics: [{ name: "", better: "higher" }] }])} className="inline-flex items-center gap-1 text-caption text-gold-700 hover:text-gold-800 font-medium">
						<Plus className="w-3.5 h-3.5" />Add a feedback step
					</button>
				</div>
			)}
		</div>
	);
}

/** A feedback step's metrics, editable: name, which way is better, an optional aim. */
function MetricRows({ metrics, onChange }: { metrics: FeedbackStep["metrics"]; onChange: (m: FeedbackStep["metrics"]) => void }) {
	return (
		<>
			{metrics.map((m, k) => {
				const setMetric = (patch: Partial<typeof m>) => onChange(metrics.map((x, j) => (j === k ? { ...x, ...patch } : x)));
				return (
					<div key={k} className="flex flex-wrap items-center gap-2">
						<input value={m.name} onChange={(e) => setMetric({ name: e.target.value })} placeholder="metric, e.g. ttft_p99_ms" aria-label="Metric name" className={cn(field, "py-1 flex-1 min-w-36")} />
						<select value={m.better} onChange={(e) => setMetric({ better: e.target.value as "higher" | "lower" })} aria-label="Which way is better" className={cn(field, "py-1 w-auto")}>
							<option value="higher">higher is better</option>
							<option value="lower">lower is better</option>
						</select>
						<input type="number" value={m.target ?? ""} onChange={(e) => setMetric({ target: e.target.value === "" ? undefined : Number(e.target.value) })}
							placeholder="aim for (optional)" aria-label="Target" className={cn(field, "py-1 w-36")} />
						<button type="button" onClick={() => onChange(metrics.filter((_, j) => j !== k))} aria-label={`Remove ${m.name || "this metric"}`} className="p-1.5 text-ink-600 hover:text-brick-700 rounded">
							<Trash2 className="w-3.5 h-3.5" />
						</button>
					</div>
				);
			})}
			<button type="button" onClick={() => onChange([...metrics, { name: "", better: "higher" }])} className="inline-flex items-center gap-1 text-caption text-gold-700 hover:text-gold-800 font-medium">
				<Plus className="w-3.5 h-3.5" />Add a metric
			</button>
		</>
	);
}

/** "Go on only if": the step's gate. */
function GateField({ index, f, onChange }: { index: number; f: FeedbackStep; onChange: (gate: string) => void }) {
	return (
		<div>
			<label htmlFor={`fb-gate-${index}`} className="text-caption font-medium text-ink-700">Go on only if <span className="font-normal text-ink-600">· optional</span></label>
			<input id={`fb-gate-${index}`} value={f.gate ?? ""} onChange={(e) => onChange(e.target.value)} spellCheck={false}
				placeholder={`e.g. ${f.metrics.find((m) => m.name)?.name || "score"} >= 1`} data-gate className={cn(field, "mt-1 py-1 font-mono")} />
			<p className="mt-0.5 text-micro text-ink-600">A rule over what it reports. A run that misses it stops here; leave it empty to only measure.</p>
		</div>
	);
}

/** A measurement by a service, simply (2026-12-06, operator: "should be
 *  simplified. what to do with other inputs like goodput_tok_s?"): what it
 *  REPORTS is read-only (they are its results, not inputs to fill), what it is
 *  called with is one line with Change, then "Go on only if". Edit opens the
 *  metrics for an aim; the step name is the service's own. */
function MeasurementCard({ index, f, svc, onChange, onRemove }: { index: number; f: FeedbackStep; svc?: MeasureService; onChange: (p: Partial<FeedbackStep>) => void; onRemove: () => void }) {
	const [changing, setChanging] = useState(false);
	const [editing, setEditing] = useState(false);
	const chips = reportsChips(f.metrics);
	// One left edge for every section (2026-12-08, operator: "text are not aligned well").
	const head = (label: string, action?: ReactNode) => (
		<div className="flex items-baseline justify-between gap-2"><h4 className="eyebrow">{label}</h4>{action}</div>
	);
	const act = "text-micro text-ink-600 hover:text-ink-900 hover:underline";
	const called = Object.entries(f.inputs ?? {});
	return (
		<div className="divide-y divide-ink-100 rounded-xl border border-gold-300 bg-card" data-feedback-step={f.step} data-measured="">
			<div className="flex items-start gap-2.5 p-3">
				<Gauge className="mt-0.5 h-4 w-4 shrink-0 text-gold-700" aria-hidden />
				<div className="min-w-0 flex-1">
					<p className="text-meta font-medium text-ink-900" title={f.module}>{svc?.title ?? serviceRefWords(f.module ?? "")}</p>
					<p className="text-micro text-ink-600">{svc ? `${svc.by} · ` : ""}measures every run, after its steps</p>
				</div>
				<button type="button" onClick={onRemove} aria-label="Remove this measurement" className="-mr-1 -mt-0.5 rounded p-1.5 text-ink-600 hover:text-brick-700"><Trash2 className="h-3.5 w-3.5" /></button>
			</div>
			<div className="space-y-2 p-3" data-reports>
				{head("Reports", <button type="button" onClick={() => setEditing((v) => !v)} className={act}>{editing ? "Done" : "Edit"}</button>)}
				{editing ? <MetricRows metrics={f.metrics} onChange={(metrics) => onChange({ metrics })} /> : (
					<>
						<ul className="flex flex-wrap gap-1.5">
							{chips.length ? chips.map((c) => (
								<li key={c.name} title={`${c.name} — ${c.better} is better`} className="rounded-full border border-ink-200 bg-ink-50 px-2 py-0.5 text-micro text-ink-800">
									{c.label} <span aria-label={`${c.better} is better`}>{c.better === "higher" ? "↑" : "↓"}</span>
								</li>
							)) : <li className="text-micro text-ink-600">The service declares no metrics; its numbers show after the first run.</li>}
						</ul>
						{chips.length > 0 && <p className="text-nano text-ink-600">Its results — nothing to fill in. ↑ higher is better, ↓ lower.</p>}
					</>
				)}
			</div>
			<div className="space-y-2 p-3" data-called-with>
				{head("Called with", <button type="button" onClick={() => setChanging((v) => !v)} className={act}>{changing ? "Done" : "Change"}</button>)}
				{changing ? <MeasureInputs inputs={f.inputs ?? {}} onChange={(inputs) => onChange({ inputs })} /> : called.length ? (
					<dl className="space-y-0.5">
						{called.map(([k, v]) => (
							<div key={k} className="flex items-baseline justify-between gap-3">
								<dt className="font-mono text-micro text-ink-700">{k}</dt>
								<dd className="min-w-0 truncate text-right font-mono text-micro text-ink-900" title={typeof v === "string" ? v : JSON.stringify(v)}>{typeof v === "string" ? v : JSON.stringify(v)}</dd>
							</div>
						))}
					</dl>
				) : <p className="text-micro text-ink-600">Its own defaults.</p>}
			</div>
			<div className="p-3"><GateField index={index} f={f} onChange={(gate) => onChange({ gate })} /></div>
		</div>
	);
}

/** What a measurement is called with: name = value rows. A value keeps its type
 *  (a number stays a number); `{{ prev.<metric> }}` and `{{ args.<name> }}` stay text. */
function MeasureInputs({ inputs, onChange }: { inputs: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
	const [rows, setRows] = useState<InputRow[]>(() => inputRowsFrom(inputs));
	const push = (next: InputRow[]) => {
		setRows(next);
		const out: Record<string, unknown> = {};
		for (const r of next) {
			const k = r.key.trim();
			if (!k || k in out) continue;
			try { out[k] = inputValue(r.value, inputs[k]); } catch { out[k] = r.value; }
		}
		onChange(out);
	};
	return (
		<div className="space-y-1">
			<InputRowsEditor rows={rows} own={{}} onChange={push} />
			<p className="text-micro text-ink-600">Use <code className="font-mono text-ink-800">{"{{ prev.<metric> }}"}</code> for a number the steps reported, <code className="font-mono text-ink-800">{"{{ args.<name> }}"}</code> for one of the run&apos;s inputs. These are defaults: a version&apos;s input with the same name wins, so an experiment can vary them.</p>
		</div>
	);
}

function VariantRowEditor({ index, row, count, problem, parentInputs, services, withInputs = true, onChange, onRemove }: {
	index: number; row: VariantRow; count: number; problem: string | null; parentInputs: Record<string, unknown>;
	/** The services that measure it: their declared knobs and values make the Inputs dropdowns (H5). */
	services?: MeasureService[];
	/** A version's own inputs. A NEW workflow sets its inputs on the Inputs tab, so its Name tab is just id + title (2026-12-08). */
	withInputs?: boolean;
	onChange: (r: VariantRow) => void; onRemove: () => void;
}) {
	const idId = `variant-id-${index}`;
	return (
		<div className="rounded-xl border border-ink-200 bg-card p-3 space-y-2.5">
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				<div>
					<label htmlFor={idId} className="text-caption font-medium text-ink-700">Id</label>
					<input
						id={idId}
						value={row.id}
						onChange={(e) => onChange({ ...row, id: e.target.value.toLowerCase().replace(/[\s-]+/g, "_") })}
						aria-invalid={!!problem}
						className={cn(field, "mt-1 font-mono", problem && "border-brick-500")}
					/>
					{problem && <p className="text-caption text-brick-700 mt-1">{problem}</p>}
				</div>
				<div>
					<label htmlFor={`${idId}-title`} className="text-caption font-medium text-ink-700">Title <span className="font-normal text-ink-600">· optional</span></label>
					<input id={`${idId}-title`} value={row.title} onChange={(e) => onChange({ ...row, title: e.target.value })} placeholder="What people see on the map" className={cn(field, "mt-1")} />
				</div>
			</div>
			{withInputs && <div>
				<div className="text-caption font-medium text-ink-700 mb-1">Inputs</div>
				<InputRowsEditor
					rows={row.inputs}
					own={parentInputs}
					services={services}
					onChange={(inputs) => onChange({ ...row, inputs })}
					extra={count > 1 && (
						<button type="button" onClick={onRemove} className="ml-auto inline-flex items-center gap-1 text-caption text-ink-600 hover:text-brick-700">
							<Trash2 className="w-3.5 h-3.5" />Remove this version
						</button>
					)}
				/>
			</div>}
		</div>
	);
}

/** key = value rows. `own`: the inputs these start from (removing one falls back to it). */
export function InputRowsEditor({ rows, own, onChange, extra, services }: {
	rows: InputRow[]; own: Record<string, unknown>; onChange: (rows: InputRow[]) => void; extra?: ReactNode;
	/** When given, a row whose name a service declares gets that service's own dropdowns (one select per knob, or one
	 *  select of the declared values) — the same fields the Inputs tab shows — instead of a text box for JSON. */
	services?: MeasureService[];
}) {
	const known = (services ?? []).flatMap((x) => x.inputs.map((i) => i.name));
	const listId = useId();
	const setInput = (k: number, patch: Partial<InputRow>) => onChange(rows.map((x, j) => (j === k ? { ...x, ...patch } : x)));
	return (
		<>
			{rows.length === 0 && <p className="text-caption text-ink-600">No inputs.</p>}
			{known.length > 0 && <datalist id={listId}>{[...new Set(known)].map((n) => <option key={n} value={n} />)}</datalist>}
			<div className="space-y-1.5">
				{rows.map((inp, k) => {
					const inherited = inp.key.trim() in own;
					return (
						<div key={k} className="flex items-center gap-2">
							<input value={inp.key} onChange={(e) => setInput(k, { key: e.target.value })} placeholder="name" aria-label="Input name" list={known.length ? listId : undefined} className={cn(field, "py-1 w-32 sm:w-40 font-mono")} />
							<div className="min-w-0 flex-1">
								{inputValueField(inp, k, services, (value) => setInput(k, { value }), `${listId}-v${k}`)}
							</div>
							<button type="button" onClick={() => onChange(rows.filter((_, j) => j !== k))} aria-label={`Remove ${inp.key || "this input"}`} title={inherited ? "Leave it out: the steps use their own default" : undefined} className="p-1.5 text-ink-600 hover:text-brick-700 rounded">
								<Trash2 className="w-3.5 h-3.5" />
							</button>
						</div>
					);
				})}
			</div>
			<div className="flex items-center gap-3 mt-1.5">
				<button type="button" onClick={() => onChange([...rows, { key: "", value: "" }])} className="inline-flex items-center gap-1 text-caption text-gold-700 hover:text-gold-800 font-medium">
					<Plus className="w-3.5 h-3.5" />Add an input
				</button>
				{extra}
			</div>
		</>
	);
}

/** One row's value cell: the services' dropdowns for an input they declare (an object input's knobs, or a list of
 *  values), else a plain box. */
function inputValueField(inp: InputRow, k: number, services: MeasureService[] | undefined, set: (v: string) => void, id: string) {
	const name = inp.key.trim();
	const cls = cn(field, "py-1 font-mono");
	if (services?.length && name) {
		const inner = innerKnobs(name, services);
		if (inner.length) return <OverridesField id={id} value={inp.value || "{}"} onChange={set} knobs={inner} className={cls} />;
		const choices = inputChoices(name, services);
		if (choices.length) return <InputValueField id={id} value={inp.value} onChange={set} choices={choices} unset="not set — the steps use their own default" className={cls} />;
	}
	// A paragraph (a style, a prompt, anything long or on lines of its own) gets a box that wraps, not one line
	// (2026-12-21 fresh-user pass: the copy form's Style was a single line). lib/version-form isLongText decides.
	if (isLongText(name, "text", inp.value)) {
		return <textarea id={id} value={inp.value} onChange={(e) => set(e.target.value)} placeholder="value" rows={3} data-input-long
			aria-label={`Value of ${inp.key || "this input"}`} className={cn(field, "w-full resize-y py-1 leading-snug")} />;
	}
	return <input id={id} value={inp.value} onChange={(e) => set(e.target.value)} placeholder="value" aria-label={`Value of ${inp.key || "this input"}`} className={cn(cls, "w-full")} />;
}

/** The measurement's own inputs, set on the Inputs tab: what each is (the
 *  service's words) and the value every run starts from; empty = the service's
 *  default. A version of an experiment can still set its own. */
function MeasureInputsEditor({ feedback, services, onChange, skip = [] }: { feedback: FeedbackStep[]; services: MeasureService[]; onChange: (f: FeedbackStep[]) => void;
	/** Names the workflow's own inputs already set (a run's value wins over the measurement's). */ skip?: string[] }) {
	const text = (v: unknown) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
	return (
		<>
			{feedback.map((f, k) => {
				if (!f.module) return null;
				const svc = serviceOf(f.module, services);
				const names = [...new Set([...(svc?.inputs.map((i) => i.name) ?? []), ...Object.keys(f.inputs ?? {})])].filter((n) => !skip.includes(n));
				if (!names.length) return null;
				return (
					<section key={`${f.step}:${k}`} aria-label={`What ${svc?.title ?? f.step} reads`} className="space-y-2" data-measure-inputs={f.step}>
						<p className="text-caption text-ink-600">
							<span className="font-medium text-ink-800">{svc?.title ?? serviceRefWords(f.module)}</span> measures each run with these. Run uses them as they are; leave one empty for the service&apos;s default.
						</p>
						<div className="space-y-2">
							{names.map((name) => {
								const si = svc?.inputs.find((i) => i.name === name);
								const v = (f.inputs ?? {})[name];
								if (typeof v === "string" && v.includes("{{")) return null;
								const setVal = (val: string) => onChange(feedback.map((x, j) => (j === k ? { ...x, inputs: setMeasureInput(x.inputs ?? {}, name, val, si?.start ?? v) } : x)));
								const unset = si ? `its default${si.start !== "" && si.start != null ? ` (${text(si.start)})` : ""}` : "its default";
								const inner = innerKnobs(name, [svc]);
								return (
									<div key={name} className="grid gap-1 sm:grid-cols-[10rem_1fr] sm:items-start">
										<label htmlFor={`mi-${k}-${name}`} className="pt-1.5 font-mono text-caption text-ink-800">{name}</label>
										<div className="min-w-0 space-y-0.5">
											{inner.length
												? <OverridesField id={`mi-${k}-${name}`} value={text(v) || "{}"} onChange={setVal} knobs={inner} className={cn(fieldCls, "py-1")} />
												: inputChoices(name, [svc]).length
													? <InputValueField id={`mi-${k}-${name}`} value={text(v)} onChange={setVal} choices={inputChoices(name, [svc])} unset={unset} className={cn(fieldCls, "py-1 font-mono")} />
													: <input id={`mi-${k}-${name}`} value={text(v)} placeholder={unset} onChange={(e) => setVal(e.target.value)} className={cn(fieldCls, "py-1 font-mono")} />}
											{si?.words && <p className="text-micro text-ink-600">{si.words}</p>}
										</div>
									</div>
								);
							})}
						</div>
					</section>
				);
			})}
		</>
	);
}

export default VariantSheet;
