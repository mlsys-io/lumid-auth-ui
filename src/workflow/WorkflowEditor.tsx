// WorkflowEditor — one editor, whichever dialect the document turns out to be.
//
// The dialect is decided by the BYTES, never by a column beside them. The Java
// backend stores every workflow as an opaque `definition_json` LONGTEXT it
// never parses, which is what lets several formats share one table with no
// schema change — and is exactly why a `format` column would be a liability:
// it can drift from the content, and then two clients disagree about what a
// row holds. See detect.ts.
//
// Per-dialect behaviour lives behind a small table (`ADAPTERS`) rather than
// branching through the component: parse, edit, capabilities, registry and
// palette. Adding a dialect is a row, not a rewrite.
//
// One shape decision worth stating: a FlowMesh single-task document is NOT a
// graph — thirteen of the fifteen kinds are one task — so the canvas steps
// aside and the spec form gets the room, with the graph reduced to a header
// strip. Drawing one box with two stubs as though it were a DAG is a canvas
// performing rather than working.

import RunOnFleet from "./RunOnFleet";
import type { RunSite } from "@/lib/run-site";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { stepOutputLines } from "@/lib/run-answer";
import { Code2, Download, LayoutGrid, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import WorkflowCanvas from "./WorkflowCanvas";

const CodeEditor = lazy(() => import("@/components/ui/code-editor"));
import { NodeInspector } from "./inspector/NodeInspector";
import { WorkflowDoc } from "./doc";
import { detectFormat } from "./detect";
import { parseLumilake, LUMILAKE_CAPABILITIES, LUMILAKE_OPS, type HaloPlan } from "./adapters/lumilake";
import { applyLumilakeEdit } from "./adapters/lumilake.edit";
import { parseFlowMesh, isFormFirst, FLOWMESH_CAPABILITIES, FLOWMESH_KINDS } from "./adapters/flowmesh";
import { applyFlowMeshEdit } from "./adapters/flowmesh.edit";
import { parseXpio, XPIO_CAPABILITIES } from "./adapters/xpio";
import { applyXpioEdit } from "./adapters/xpio.edit";
import { LUMILAKE_REGISTRY } from "./registry/lumilake";
import { FLOWMESH_REGISTRY } from "./registry/flowmesh";
import { XPIO_REGISTRY } from "./registry/xpio";
import { ImportDialog } from "./import/ImportDialog";
import { parseN8n } from "./import/n8n";
import { parseDify } from "./import/dify";
import type { NodeRegistry } from "./registry/types";
import type { WfCapabilities, WfEdit, WfEditResult, WfNodeKind, WfOverlay, WfRun, WorkflowGraph } from "./model";
import { emptyGraph } from "./model";

interface Adapter {
	label: string;
	parse: (text: string, plan?: HaloPlan) => WorkflowGraph;
	apply: (doc: WorkflowDoc, graph: WorkflowGraph, edit: WfEdit) => WfEditResult;
	capabilities: WfCapabilities;
	registry: NodeRegistry;
	/** What the Add menu offers, and how a palette entry becomes a node kind. */
	palette: readonly string[];
	kindOf: (paletteEntry: string) => WfNodeKind;
	labelOf: (paletteEntry: string) => string;
	summaryOf: (paletteEntry: string) => string;
}

const ADAPTERS: Partial<Record<string, Adapter>> = {
	lumilake: {
		label: "Lumilake",
		parse: parseLumilake,
		apply: applyLumilakeEdit,
		capabilities: LUMILAKE_CAPABILITIES,
		registry: LUMILAKE_REGISTRY,
		palette: LUMILAKE_OPS,
		kindOf: (op) => ({ family: "lumilake-op", op }),
		labelOf: (op) => LUMILAKE_REGISTRY[op]?.label ?? op,
		summaryOf: (op) => LUMILAKE_REGISTRY[op]?.summary ?? op,
	},
	flowmesh: {
		label: "FlowMesh",
		parse: (text) => parseFlowMesh(text),
		apply: applyFlowMeshEdit,
		capabilities: FLOWMESH_CAPABILITIES,
		registry: FLOWMESH_REGISTRY,
		palette: FLOWMESH_KINDS,
		kindOf: (kind) => ({ family: "flowmesh-task", taskType: kind }),
		labelOf: (kind) => FLOWMESH_REGISTRY[kind]?.label ?? kind,
		summaryOf: (kind) => FLOWMESH_REGISTRY[kind]?.summary ?? kind,
	},
	xpio: {
		label: "xpio loop",
		parse: (text) => parseXpio(text),
		apply: applyXpioEdit,
		capabilities: XPIO_CAPABILITIES,
		registry: XPIO_REGISTRY,
		// One entry, because a loop has one kind of thing you add: a step.
		palette: ["step"],
		kindOf: () => ({ family: "xpio-step", stage: "observe" }),
		labelOf: () => "Step",
		summaryOf: () => "One skill call, appended to steps[].",
	},
};

interface Props {
	value: string;
	onChange?: (text: string) => void;
	plan?: HaloPlan;
	overlay?: WfOverlay;
	readOnly?: boolean;
	height?: number | string;
	resourceOptions?: Partial<Record<string, string[]>>;
	/** Show "Run at … ▷ Run" (try the graph on Research Fleet). Off inside a
	 *  workflow form: where it runs is the form's Compute, and a workflow runs from
	 *  its own Run once it exists (2026-11-30: "the dag window already has run at
	 *  home … need to simplify this panel"). */
	runnable?: boolean;
	/** "Try it": run the graph once on Research Fleet at this site, from inside a form
	 *  (2026-11-30, operator: "steps - can try the workflow?"). Nothing is saved. */
	trySite?: RunSite;
}

/** Models a fleet GPU has run (HuggingFace ids) — the picker's suggestions; any id can be typed. */
const FLEET_MODELS = ["Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen2.5-0.5B-Instruct", "Qwen/Qwen2.5-VL-7B-Instruct", "BAAI/bge-small-en-v1.5", "stabilityai/sdxl-turbo"];
/** lum.id/llm's names when its list can't be read (it is read live below). */
const LLM_MODELS_FALLBACK = ["qwen3.8-27b", "qwen3.8-flash-next", "deepseek-v4.1-flash"];
let llmModelsCache: string[] | null = null;

export default function WorkflowEditor({
	value, onChange, plan, overlay, readOnly, height = "100%", resourceOptions: resourceOptionsProp, runnable = true, trySite,
}: Props) {
	// The model pickers' options (n8n's resourceLocator): lum.id/llm's live list, the fleet's known ids.
	const [llmModels, setLlmModels] = useState<string[]>(llmModelsCache ?? LLM_MODELS_FALLBACK);
	useEffect(() => {
		if (llmModelsCache) return;
		// Only where lum.id/llm is reachable (lum.id itself, or the live preview
		// that proxies it); elsewhere the built-in names stand.
		const onLumid = /(^|\.)lum\.id$/.test(window.location.hostname) || !!import.meta.env.VITE_API_BASE_URL;
		if (!onLumid) return;
		let live = true;
		fetch("/llm/v1/models", { credentials: "include" })
			.then((r) => (r.ok ? r.json() : null))
			.then((d: { data?: Array<{ id?: string }> } | null) => {
				const ids = (d?.data ?? []).map((m) => String(m.id ?? "")).filter((x) => x && !x.includes("/"));
				if (live && ids.length) { llmModelsCache = ids; setLlmModels(ids); }
			})
			.catch(() => {});
		return () => { live = false; };
	}, []);
	const resourceOptions = useMemo(() => ({ models: FLEET_MODELS, llmModels, ...(resourceOptionsProp ?? {}) }), [llmModels, resourceOptionsProp]);
	const docRef = useRef<WorkflowDoc>(WorkflowDoc.parse(value));
	const [text, setText] = useState(value);
	const [selected, setSelected] = useState<string | null>(null);
	const [showYaml, setShowYaml] = useState(false);
	const [importing, setImporting] = useState(false);
	const [, forceRender] = useState(0);

	const doc = docRef.current;
	const locked = !doc.editable;
	const editable = !readOnly && !locked;

	const detected = useMemo(() => detectFormat(text), [text]);
	const adapter = ADAPTERS[detected.format];

	const graph = useMemo(
		() => (adapter ? adapter.parse(text, plan) : emptyGraph("lumilake")),
		[adapter, text, plan],
	);
	const selectedNode = selected ? graph.nodes.find((n) => n.id === selected) : undefined;
	// A single FlowMesh task: the form is the product, the graph is a garnish.
	const formFirst = isFormFirst(graph);

	const sync = useCallback(() => {
		const next = docRef.current.toString();
		setText(next);
		onChange?.(next);
		forceRender((n) => n + 1);
	}, [onChange]);

	// Adding a second node to a single-task FlowMesh spec rewrites `spec:` into
	// `spec.graph.nodes[]`. flowmesh.edit.ts has always said "the caller confirms
	// it first"; no caller did, so it happened silently to a file the user may
	// have hand-written. This is that confirmation. It asks ONCE per editor
	// session -- after the shape has changed there is nothing left to warn about.
	const [pendingPromote, setPendingPromote] = useState<WfEdit | null>(null);
	const promotedRef = useRef(false);

	const runEdit = useCallback((edit: WfEdit) => {
		if (!adapter) return;
		if (
			edit.t === "addNode" && formFirst && !promotedRef.current &&
			detected.format === "flowmesh"
		) {
			setPendingPromote(edit);
			return;
		}
		const r = adapter.apply(docRef.current, graph, edit);
		if (!r.ok) {
			// A refusal is information: the adapter is saying what this dialect's
			// contract does not permit.
			toast.info(r.reason);
			return;
		}
		sync();
		if (edit.t === "removeNode" && selected === edit.id) setSelected(null);
		if (edit.t === "renameNode") setSelected(edit.to);
	}, [adapter, graph, selected, sync, formFirst, detected.format]);

	// ── Direction B (2026-11-30): "+" on an edge / after the last step, and Try
	// it's outcome shown on the steps themselves. ──
	const [placing, setPlacing] = useState<null | { mode: "insert"; edge: string } | { mode: "append"; node: string }>(null);
	const freshStepId = useCallback((entry: string) => {
		const base = entry.replace(/Op$|Task$/, "").replace(/[^A-Za-z0-9]+/g, "_").toLowerCase() || "step";
		const taken = new Set(graph.nodes.map((n) => n.id));
		let id = base, i = 2;
		while (taken.has(id)) id = `${base}_${i++}`;
		return id;
	}, [graph.nodes]);
	const placeStep = useCallback((entry: string) => {
		const p = placing;
		setPlacing(null);
		if (!adapter || !p) return;
		const kind = adapter.kindOf(entry);
		const id = freshStepId(entry);
		// The new step opens in the panel either way (live 2026-12-01: "+" after
		// the last step added it but left the panel on the old one).
		if (p.mode === "append") {
			const r = adapter.apply(docRef.current, graph, { t: "addNode", id, kind, after: p.node });
			if (!r.ok) { toast.info(r.reason); return; }
			sync();
			setSelected(id);
			return;
		}
		const e = graph.edges.find((x) => x.id === p.edge);
		if (!e) return;
		const index = e.sourcePort !== undefined && /^\d+$/.test(String(e.sourcePort)) ? Number(e.sourcePort) : undefined;
		// One gesture, three document edits, against the graph it was made on:
		// the new step reads the old source and takes its place in the target.
		for (const edit of [
			{ t: "disconnect", edge: e.id },
			{ t: "addNode", id, kind, after: e.source },
			{ t: "connect", source: id, target: e.target, index },
		] as WfEdit[]) {
			const r = adapter.apply(docRef.current, graph, edit);
			if (!r.ok) { toast.info(r.reason); break; }
		}
		sync();
		setSelected(id);
	}, [placing, adapter, graph, freshStepId, sync]);

	const [tried, setTried] = useState<Parameters<NonNullable<React.ComponentProps<typeof RunOnFleet>["onOutcome"]>>[0]>(null);
	// What Try it showed, on the steps: done everywhere and each output's line
	// on its step; on failure the step its error names. While it runs Lumilake
	// reports job-level progress only, so no step is marked "running" (the card
	// under the toolbar says how far it is) — never a state we don't have.
	const tryView = useMemo(() => {
		if (!tried || (tried.status !== "succeeded" && tried.status !== "failed")) return { overlay: undefined, runs: undefined };
		const steps = graph.nodes.filter((n) => !n.synthetic);
		const ov: WfOverlay = {};
		const runs: Record<string, WfRun> = {};
		if (tried.status === "succeeded") {
			const lines = stepOutputLines(tried.outputs);
			for (const n of steps) { ov[n.id] = "succeeded"; if (lines[n.id]) runs[n.id] = { summary: lines[n.id] }; }
		} else {
			const text = `${tried.failedStep ?? ""} ${tried.error ?? ""}`;
			const hit = steps.find((n) => n.kind.family !== "io" && new RegExp(`(^|[^A-Za-z0-9])${n.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9]|$)`).test(text));
			if (hit) { ov[hit.id] = "failed"; runs[hit.id] = { error: (tried.error ?? "").split("\n")[0].slice(0, 160) }; }
		}
		return { overlay: ov, runs };
	}, [tried, graph.nodes]);
	// A new edit makes the shown result stale.
	useEffect(() => { setTried(null); }, [text]);

	// Selecting a node in form-first mode is implicit: there is only one.
	const inspected = selectedNode ?? (formFirst ? graph.nodes.find((n) => !n.synthetic) : undefined);

	// n8n and Dify are import-only. They render — hiding a graph the user just
	// pasted would be absurd — but every editing affordance is replaced by the
	// one action that makes sense, because there is no serializer to write them
	// back with.
	if (detected.format === "n8n" || detected.format === "dify") {
		const foreign = detected.format === "n8n" ? parseN8n(text) : parseDify(text);
		return (
			<div className="flex h-full min-h-0 flex-col" style={{ height }}>
				<div className="flex items-center gap-2 border-b border-ember-100 bg-ember-50 px-3 py-2">
					<Download size={13} className="flex-shrink-0 text-ember-600" />
					<p className="min-w-0 flex-1 text-micro leading-snug text-ember-800">
						This is {detected.format === "n8n" ? "an n8n" : "a Dify"} workflow. It can be viewed here and used as a
						starting point, but it is never written back — Lumid has no {detected.format === "n8n" ? "n8n" : "Dify"} writer.
					</p>
					<button
						type="button"
						onClick={() => setImporting(true)}
						className="flex-shrink-0 rounded-lg bg-ink-900 px-2.5 py-1 text-micro text-white transition-opacity hover:opacity-90"
					>
						Import…
					</button>
				</div>
				<div className="min-h-0 flex-1">
					<WorkflowCanvas graph={foreign} mode="view" height="100%" className="h-full w-full bg-card" />
				</div>
				{importing && (
					<ImportDialog
						text={text}
						format={detected.format}
						onCancel={() => setImporting(false)}
						onImport={(yaml) => {
							setImporting(false);
							// Importing REPLACES the editor's document; undo history
							// restarts, because a different document is not a patch.
							docRef.current = WorkflowDoc.parse(yaml);
							setText(yaml);
							onChange?.(yaml);
						}}
					/>
				)}
			</div>
		);
	}

	if (!adapter) {
		return (
			<UnknownDialect
				text={text}
				why={detected.why}
				readOnly={!editable}
				onChange={(t) => { docRef.current = WorkflowDoc.parse(t); setText(t); onChange?.(t); }}
				height={height}
			/>
		);
	}

	const btn = "flex h-7 items-center gap-1 rounded-lg px-2 text-micro text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 disabled:opacity-40 disabled:hover:bg-transparent";
	const errorCount = graph.diagnostics.filter((d) => d.level === "error").length;

	return (
		<div className="flex h-full min-h-0 flex-col" style={{ height }}>
			<div className="flex items-center gap-1 border-b border-ink-200 bg-card px-2 py-1.5">
				<AddMenu
					disabled={!editable}
					adapter={adapter}
					onPick={(entry) => runEdit({
						t: "addNode",
						id: "",
						kind: adapter.kindOf(entry),
						after: selected ?? graph.nodes.filter((n) => !n.synthetic).slice(-1)[0]?.id,
					})}
				/>
				<span className="mx-1 h-4 w-px bg-ink-200" />
				<button type="button" className={btn} disabled={!doc.canUndo} onClick={() => { doc.undo(); sync(); }} title="Undo">
					<Undo2 size={13} /> Undo
				</button>
				<button type="button" className={btn} disabled={!doc.canRedo} onClick={() => { doc.redo(); sync(); }} title="Redo">
					<Redo2 size={13} /> Redo
				</button>
				<button type="button" className={btn} disabled={!editable || !selectedNode || formFirst} data-toolbar-remove
					onClick={() => selectedNode && runEdit({ t: "removeNode", id: selectedNode.id })}
					title={selectedNode ? `Remove ${selectedNode.id} (or press Delete)` : "Click a step first, then Remove (or press Delete)"}>
					<Trash2 size={13} /> Remove
				</button>
				<span className="mx-1 h-4 w-px bg-ink-200" />
				<button type="button" className={btn} onClick={() => setShowYaml((v) => !v)} title="Toggle the YAML pane">
					{showYaml ? <LayoutGrid size={13} /> : <Code2 size={13} />} {showYaml ? "Canvas" : "YAML"}
				</button>
				{(detected.format === "flowmesh" || detected.format === "lumilake") && !readOnly && (runnable || trySite) && (
					<>
						<span className="mx-1 h-4 w-px bg-ink-200" />
						<RunOnFleet yaml={text} format={detected.format} disabled={errorCount > 0} className={btn}
							fixedSite={runnable ? undefined : trySite} label={runnable ? "Run" : "Try it"} onOutcome={setTried} />
					</>
				)}
				<div className="ml-auto flex items-center gap-2 text-nano text-ink-600">
					<span className="rounded bg-ink-100 px-1.5 py-0.5 font-medium text-ink-600" title={detected.why}>
						{adapter.label}
					</span>
					{errorCount > 0 && <span className="text-brick-600">{errorCount} problem{errorCount === 1 ? "" : "s"}</span>}
					<span>{graph.nodes.filter((n) => !n.synthetic).length} step{graph.nodes.filter((n) => !n.synthetic).length === 1 ? "" : "s"}</span>
				</div>
			</div>

			<div className="relative flex min-h-0 flex-1">
				{placing && adapter && (
					<StepPicker adapter={adapter}
						title={placing.mode === "insert" ? "Insert a step here" : "Add the next step"}
						onPick={placeStep} onClose={() => setPlacing(null)} />
				)}
				<div className="flex min-w-0 flex-1 flex-col">
					{showYaml ? (
						<Suspense fallback={<pre className="h-full w-full overflow-auto bg-card p-3 font-mono text-micro text-ink-700">{text}</pre>}>
							<CodeEditor
								value={text}
								language="yaml"
								readOnly={!editable}
								height="100%"
								minHeight="12rem"
								ariaLabel="The steps, as YAML"
								className="rounded-none border-0 focus-within:ring-0"
								onChange={(t) => {
									// A free-form retype replaces the document; undo history
									// restarts, which is honest — we cannot describe it as a patch.
									docRef.current = WorkflowDoc.parse(t);
									setText(t);
									onChange?.(t);
								}}
							/>
						</Suspense>
					) : (
						<WorkflowCanvas
							graph={graph}
							mode={editable && !formFirst ? "edit" : "view"}
							// Form-first: the canvas becomes a header strip showing what
							// goes in and what comes out, and the form gets the room.
							height={formFirst ? 150 : "100%"}
							density={formFirst ? "compact" : "comfortable"}
							chrome={formFirst ? { minimap: false, controls: false, diagnostics: true } : undefined}
							className={formFirst
								? "w-full shrink-0 border-b border-ink-200 bg-card"
								: "h-full w-full bg-card"}
							selection={selected}
							onSelectionChange={setSelected}
							onEdit={runEdit}
							canConnect={adapter.capabilities.rewire && !formFirst}
							onInsertBetween={editable && adapter.capabilities.rewire && !formFirst ? (edge) => setPlacing({ mode: "insert", edge }) : undefined}
							onAppend={editable && !formFirst ? (node) => setPlacing({ mode: "append", node }) : undefined}
							overlay={overlay ?? tryView.overlay}
							runs={tryView.runs}
						/>
					)}
					{formFirst && !showYaml && inspected && (
						<div className="min-h-0 flex-1 overflow-y-auto bg-card">
							<NodeInspector
								node={inspected}
								registry={adapter.registry}
								layout="full"
								readOnly={!editable}
								lockReason={locked ? doc.lock?.detail : undefined}
								resourceOptions={resourceOptions}
								onChangeParam={(path, v) => runEdit(v === undefined ? { t: "unsetParam", node: inspected.id, key: path } : { t: "setParam", node: inspected.id, key: path, value: v })}
								onRename={(to) => runEdit({ t: "renameNode", id: inspected.id, to })}
							/>
						</div>
					)}
				</div>

				{!formFirst && selectedNode && (
					<NodeInspector
						node={selectedNode}
						registry={adapter.registry}
						readOnly={!editable}
						lockReason={locked ? doc.lock?.detail : undefined}
						resourceOptions={resourceOptions}
						onClose={() => setSelected(null)}
						onRemove={editable ? () => runEdit({ t: "removeNode", id: selectedNode.id }) : undefined}
						onChangeParam={(path, v) => runEdit(v === undefined ? { t: "unsetParam", node: selectedNode.id, key: path } : { t: "setParam", node: selectedNode.id, key: path, value: v })}
						onRename={(to) => runEdit({ t: "renameNode", id: selectedNode.id, to })}
					/>
				)}
			</div>

			{pendingPromote && (
				<div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-6">
					<div className="w-full max-w-md rounded-xl bg-card p-5 shadow-xl">
						<h2 className="text-sm font-medium text-ink-900">Restructure this spec?</h2>
						<p className="mt-2 text-caption leading-relaxed text-ink-600">
							A FlowMesh spec with one task keeps its settings directly under{" "}
							<span className="font-mono text-micro">spec:</span>. Holding a second task
							means moving them into{" "}
							<span className="font-mono text-micro">spec.graph.nodes[]</span>, with the
							current task as the first node.
						</p>
						<p className="mt-2 text-caption leading-relaxed text-ink-600">
							Nothing is lost and one undo reverses it — but it does change the shape of
							your document, so it is worth knowing before it happens.
						</p>
						<div className="mt-4 flex justify-end gap-2">
							<button
								type="button"
								onClick={() => setPendingPromote(null)}
								className="rounded-lg px-3 py-1.5 text-caption text-ink-600 hover:bg-ink-100"
							>
								Cancel
							</button>
							<button
								type="button"
								onClick={() => {
									const edit = pendingPromote;
									setPendingPromote(null);
									promotedRef.current = true;
									runEdit(edit);
								}}
								className="rounded-lg bg-ink-900 px-3 py-1.5 text-caption text-white transition-opacity hover:opacity-90"
							>
								Restructure and add
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

/**
 * A document we cannot classify still gets shown. Failing soft into raw text
 * beats an error page: `definition_json` has no schema discipline, so an
 * unrecognised row is an ordinary occurrence rather than a fault.
 */
function UnknownDialect({
	text, why, readOnly, onChange, height,
}: { text: string; why: string; readOnly?: boolean; onChange: (t: string) => void; height: number | string }) {
	return (
		<div className="flex h-full min-h-0 flex-col" style={{ height }}>
			<div className="border-b border-ember-100 bg-ember-50 px-3 py-2 text-micro leading-snug text-ember-800">
				Not a workflow dialect this editor knows, so it is shown as plain text. {why}
			</div>
			<div className="min-h-0 flex-1">
				<Suspense fallback={<pre className="h-full overflow-auto bg-card p-3 font-mono text-micro text-ink-700">{text}</pre>}>
					<CodeEditor value={text} language="yaml" readOnly={readOnly} height="100%" minHeight="12rem"
						ariaLabel="The file, as text" className="rounded-none border-0 focus-within:ring-0" onChange={onChange} />
				</Suspense>
			</div>
		</div>
	);
}

/** The step list as a floating card over the canvas (the "+" on an edge / after the last step). */
function StepPicker({ adapter, title, onPick, onClose }: { adapter: Adapter; title: string; onPick: (entry: string) => void; onClose: () => void }) {
	const [q, setQ] = useState("");
	const hits = adapter.palette.filter((o) => o.toLowerCase().includes(q.toLowerCase()) || adapter.labelOf(o).toLowerCase().includes(q.toLowerCase()));
	return (
		<>
			<div className="absolute inset-0 z-20 bg-ink-900/5" onClick={onClose} />
			<div role="dialog" aria-label={title} data-step-picker
				className="absolute left-1/2 top-6 z-30 w-72 -translate-x-1/2 rounded-xl border border-ink-200 bg-card p-1.5 shadow-e3"
				onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
				<div className="px-1.5 pb-1 text-caption font-semibold text-ink-900">{title}</div>
				<input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search steps…"
					className="mb-1 h-7 w-full rounded-md border border-ink-200 px-2 text-micro focus:outline-none focus:ring-1 focus:ring-gold-500" />
				<div className="max-h-72 overflow-y-auto">
					{hits.map((entry) => (
						<button key={entry} type="button" onClick={() => onPick(entry)}
							className="flex w-full flex-col items-start rounded-md px-2 py-1 text-left hover:bg-ink-50">
							<span className="text-micro text-ink-900">{adapter.labelOf(entry)}</span>
							<span className="line-clamp-1 text-nano text-ink-600">{adapter.summaryOf(entry)}</span>
						</button>
					))}
					{!hits.length && <p className="px-2 py-2 text-micro text-ink-600">Nothing matches "{q}".</p>}
				</div>
			</div>
		</>
	);
}

function AddMenu({
	disabled, adapter, onPick,
}: { disabled?: boolean; adapter: Adapter; onPick: (entry: string) => void }) {
	const [open, setOpen] = useState(false);
	const [q, setQ] = useState("");
	const hits = adapter.palette.filter((o) => o.toLowerCase().includes(q.toLowerCase()));
	return (
		<div className="relative">
			<button
				type="button"
				disabled={disabled}
				onClick={() => setOpen((v) => !v)}
				className="flex h-7 items-center gap-1 rounded-lg bg-ink-900 px-2 text-micro text-white transition-opacity hover:opacity-90 disabled:opacity-40"
			>
				<Plus size={13} /> Add
			</button>
			{open && !disabled && (
				<>
					<div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
					<div className="absolute left-0 top-8 z-20 w-64 rounded-xl border border-ink-200 bg-card p-1 shadow-lg">
						<input
							autoFocus
							value={q}
							onChange={(e) => setQ(e.target.value)}
							placeholder={`Search ${adapter.label}…`}
							className="mb-1 h-7 w-full rounded-md border border-ink-200 px-2 text-micro focus:outline-none focus:ring-1 focus:ring-gold-500"
						/>
						<div className="max-h-64 overflow-y-auto">
							{hits.map((entry) => (
								<button
									key={entry}
									type="button"
									onClick={() => { onPick(entry); setOpen(false); setQ(""); }}
									className="flex w-full flex-col items-start rounded-md px-2 py-1 text-left hover:bg-ink-50"
								>
									<span className="text-micro text-ink-900">{adapter.labelOf(entry)}</span>
									<span className="line-clamp-1 text-nano text-ink-600">{adapter.summaryOf(entry)}</span>
								</button>
							))}
							{!hits.length && <p className="px-2 py-2 text-micro text-ink-600">Nothing matches "{q}".</p>}
						</div>
					</div>
				</>
			)}
		</div>
	);
}
