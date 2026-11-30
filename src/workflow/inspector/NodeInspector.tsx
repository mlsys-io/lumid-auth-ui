// NodeInspector — the right-hand panel for the selected node.
//
// Three tabs, and the third is the one that buys trust:
//
//   Parameters — the schema-driven form.
//   Run        — what this node did on the overlaid run.
//   YAML       — this node's subtree, READ-ONLY.
//
// This comment used to say the YAML tab was "Monaco on JUST this node's
// subtree, two-way". It is a <pre>. It has never been editable and Monaco was
// never here -- and because the sentence was written in the present tense, a
// user-facing doc was written from it saying users can edit both ways. Two-way
// editing of the subtree is still worth building; until it is, this says what
// the tab does.
//
// The YAML tab ships in the same increment as the form deliberately. A
// generated form is only ever a view of the document, and the moment a user
// suspects it is hiding something they need somewhere to look. Reading is
// enough for that. The EDITING escape hatch that makes a hand-written registry
// safe is in the Parameters tab: a kind we have no schema for falls through to
// its raw subtree, and the "Advanced" group lists every key the schema does
// not name, so a registry that lags the Python cannot silently hide fields.
//
// That safety valve is repeated inside the Parameters tab as an "Advanced"
// group listing every key the schema does not name. Without it, a registry
// that lags the Python would silently hide fields the user had set.

import { Suspense, lazy, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Lock, Trash2, X } from "lucide-react";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { FieldRow } from "./FieldRow";
import { iconFor } from "../icons";
import type { WfNode } from "../model";
import { ACCENT, accentOf, STATUS_COLOR, withAlpha } from "../theme";
import type { Field, NodeRegistry, Params } from "../registry/types";
import { getAt, unmodelledKeys, validateParams } from "../registry/types";

type Tab = "params" | "run" | "yaml";

interface Props {
	node: WfNode;
	registry: NodeRegistry;
	/** Off when the document is locked (anchors, multi-doc) or the mode is read-only. */
	readOnly?: boolean;
	lockReason?: string;
	resourceOptions?: Partial<Record<string, string[]>>;
	onChangeParam?: (path: (string | number)[], value: unknown) => void;
	onRename?: (to: string) => void;
	onClose?: () => void;
	/** Remove this step from the graph (2026-11-30: "no way to delete a node" —
	 *  Delete/Backspace on the canvas was the only way, and nothing said so). */
	onRemove?: () => void;
	/** Rendered inside the Run tab — today's StepInspectorPanel body slots here. */
	runSlot?: React.ReactNode;
	/**
	 * "panel"  — the 320px right dock beside a graph (the default).
	 * "full"   — the form IS the page. Used when the document is a single
	 *            FlowMesh task: there is no graph to sit beside, so a narrow
	 *            column with an empty half-screen to its right would be a panel
	 *            pretending it still had a canvas for company.
	 */
	layout?: "panel" | "full";
}

const INSPECTOR_WIDTH_KEY = "lumid:step-panel-width";
const INSPECTOR_MIN = 280;
const INSPECTOR_MAX = 760;
const CodeEditor = lazy(() => import("@/components/ui/code-editor"));

export function NodeInspector({
	node, registry, readOnly, lockReason, resourceOptions, onChangeParam, onRename, onClose, onRemove, runSlot,
	layout = "panel",
}: Props) {
	const full = layout === "full";
	const spec = registry[specKey(node)];
	const [tab, setTab] = useState<Tab>("params");
	const [renaming, setRenaming] = useState(false);
	const params = node.params as Params;

	const errors = useMemo(() => (spec ? validateParams(spec, params) : []), [spec, params]);
	const errorFor = (label: string) => errors.find((e) => e.field.label === label)?.message;
	const extras = useMemo(() => unmodelledKeys(spec, params), [spec, params]);

	const Icon = iconFor(node.kind);
	const accent = ACCENT[accentOf(node.kind)];

	// Resizable (2026-11-30, operator: "the side edit panel is not resizable"):
	// drag its left edge; the width is remembered in this browser.
	const [width, setWidth] = useState<number>(() => {
		try { const w = Number(localStorage.getItem(INSPECTOR_WIDTH_KEY)); return w >= INSPECTOR_MIN && w <= INSPECTOR_MAX ? w : 320; } catch { return 320; }
	});
	const startResize = (e: React.PointerEvent) => {
		e.preventDefault();
		const x0 = e.clientX, w0 = width;
		let w = w0;
		const move = (ev: PointerEvent) => { w = Math.min(INSPECTOR_MAX, Math.max(INSPECTOR_MIN, w0 + (x0 - ev.clientX))); setWidth(w); };
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			try { localStorage.setItem(INSPECTOR_WIDTH_KEY, String(Math.round(w))); } catch { /* private window */ }
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};

	// The YAML tab edits the step itself (it was a read-only <pre>): parse on
	// blur, write each changed key back, refuse what doesn't parse.
	const [yamlError, setYamlError] = useState<string | null>(null);
	const commitYaml = (text: string) => {
		if (!onChangeParam) return;
		let next: unknown;
		try { next = parseYaml(text); } catch (e) { setYamlError(`Not valid YAML — not saved: ${(e as Error).message.split("\n")[0]}`); return; }
		if (!next || typeof next !== "object" || Array.isArray(next)) { setYamlError("The step's YAML must be a set of fields (key: value) — not saved."); return; }
		setYamlError(null);
		const now = next as Record<string, unknown>;
		for (const [k, v] of Object.entries(now)) {
			if (JSON.stringify(v) !== JSON.stringify(params[k])) onChangeParam([k], v);
		}
		for (const k of Object.keys(params)) if (!(k in now)) onChangeParam([k], undefined);
	};

	return (
		// Below `sm` the dock becomes a full-screen sheet. Docked, it is 320px
		// wide — which on a 390px phone leaves the canvas THIRTY-SIX PIXELS, so
		// the graph is technically present and practically invisible. Nothing
		// overflows and nothing errors, which is exactly why this needs saying
		// in a class list rather than being left to look fine in a test.
		<aside
			className={
				full
					? "flex h-full w-full flex-col bg-card"
					: "relative flex h-full flex-shrink-0 flex-col border-l border-ink-200 bg-card max-sm:absolute max-sm:inset-0 max-sm:z-20 max-sm:!w-full max-sm:border-l-0"
			}
			style={full ? undefined : { width }}
		>
			{!full && (
				<div role="separator" aria-orientation="vertical" aria-label="Resize the step panel" title="Drag to resize"
					onPointerDown={startResize}
					onDoubleClick={() => { setWidth(320); try { localStorage.removeItem(INSPECTOR_WIDTH_KEY); } catch { /* ignore */ } }}
					className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-gold-400/30 max-sm:hidden" data-inspector-resize />
			)}
			<header className="flex items-start gap-2 border-b border-ink-100 px-3 py-2.5">
				<span
					className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md"
					style={{ background: withAlpha(accent, 0.1), color: accent }}
				>
					<Icon size={14} />
				</span>
				<div className="min-w-0 flex-1">
					{renaming && onRename ? (
						<input
							autoFocus
							defaultValue={node.label}
							className="w-full rounded border border-ink-200 px-1 py-0.5 text-meta font-medium"
							onBlur={(e) => { setRenaming(false); if (e.target.value !== node.label) onRename(e.target.value); }}
							onKeyDown={(e) => {
								if (e.key === "Enter") (e.target as HTMLInputElement).blur();
								if (e.key === "Escape") setRenaming(false);
							}}
						/>
					) : (
						<button
							type="button"
							disabled={!onRename || readOnly}
							onClick={() => setRenaming(true)}
							className="max-w-full truncate text-left text-meta font-medium text-ink-900 disabled:cursor-default"
							title={onRename && !readOnly ? "Rename" : node.label}
						>
							{node.label}
						</button>
					)}
					<div className="flex items-center gap-1.5 text-nano text-ink-600">
						<span className="rounded bg-ink-100 px-1 py-px font-mono">{specKey(node)}</span>
						{node.status && node.status !== "pending" && (
							<span className="inline-flex items-center gap-1">
								<span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[node.status] }} />
								{node.status}
							</span>
						)}
					</div>
				</div>
				{onClose && (
					<button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-ink-600 hover:bg-ink-100 hover:text-ink-700">
						<X size={14} />
					</button>
				)}
			</header>

			{lockReason && (
				<div className="flex items-start gap-1.5 border-b border-ember-100 bg-ember-50 px-3 py-2 text-nano leading-snug text-ember-800">
					<Lock size={11} className="mt-px flex-shrink-0" />
					<span>{lockReason}</span>
				</div>
			)}

			<nav className="flex gap-0.5 border-b border-ink-100 px-2 pt-1.5">
				{([
					["params", "Parameters"],
					["run", "Run"],
					["yaml", "YAML"],
				] as Array<[Tab, string]>).map(([k, label]) => (
					<button
						key={k}
						type="button"
						onClick={() => setTab(k)}
						className={`rounded-t px-2 py-1 text-micro transition-colors ${
							tab === k ? "border-b-2 border-gold-500 font-medium text-ink-900" : "text-ink-600 hover:text-ink-800"
						}`}
					>
						{label}
						{k === "params" && errors.length > 0 && (
							<span className="ml-1 text-brick-600">{errors.length}</span>
						)}
					</button>
				))}
			</nav>

			<div className={full ? "min-h-0 flex-1 overflow-y-auto px-5 py-4" : "min-h-0 flex-1 overflow-y-auto px-3 py-3"}>
				{tab === "params" && (
					<div className={full ? "max-w-3xl space-y-5" : "space-y-4"}>
						{spec ? (
							<>
								<p className="text-micro leading-snug text-ink-600">{spec.summary}</p>
								{spec.sections.map((section) => {
									const fields = section.fields.filter((f) => !f.when || f.when(params));
									if (!fields.length) return null;
									if (section.collapsed) {
										return (
											<OptionSection key={section.title} title={section.title} fields={fields} params={params}
												readOnly={readOnly || !onChangeParam} full={full}
												render={(f) => (
													<FieldRow field={f} params={params} readOnly={readOnly}
														resourceOptions={f.loader ? resourceOptions?.[f.loader] : undefined}
														error={errorFor(f.label)} onChange={(path, v) => onChangeParam?.(path, v)} />
												)}
												onAdd={(f) => onChangeParam?.(f.path, f.default !== undefined ? f.default : f.type === "boolean" ? true : f.type === "keyValue" ? {} : f.type === "list" ? [] : "")}
												onRemove={(f) => onChangeParam?.(f.path, undefined)} />
										);
									}
									return (
										<section key={section.title} className="space-y-3">
											<h4 className="text-nano font-semibold uppercase tracking-wider text-ink-600">{section.title}</h4>
											<div className={full ? "grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2" : "space-y-3"}>
											{fields.map((f) => (
												<FieldRow
													key={f.path.join(".")}
													field={f}
													params={params}
													readOnly={readOnly}
													resourceOptions={f.loader ? resourceOptions?.[f.loader] : undefined}
													error={errorFor(f.label)}
													onChange={(path, v) => onChangeParam?.(path, v)}
												/>
											))}
											</div>
										</section>
									);
								})}
							</>
						) : (
							// No schema for this kind. Say so and hand over the raw
							// subtree rather than showing an empty panel.
							<div className="flex items-start gap-1.5 rounded-md border border-ink-200 bg-ink-50 px-2 py-2 text-nano leading-snug text-ink-600">
								<AlertTriangle size={11} className="mt-px flex-shrink-0 text-ember-600" />
								<span>
									No parameter schema for <span className="font-mono">{specKey(node)}</span> yet — edit it on the YAML tab, where nothing is hidden.
								</span>
							</div>
						)}

						{extras.length > 0 && (
							<Advanced count={extras.length}>
								<pre className="whitespace-pre-wrap break-words rounded bg-ink-50 p-2 font-mono text-nano text-ink-600">
									{safeYaml(Object.fromEntries(extras.map((k) => [k, params[k]])))}
								</pre>
								<p className="mt-1 text-nano leading-snug text-ink-600">
									Set on this node but not described by its schema. Kept exactly as written — edit on the YAML tab.
								</p>
							</Advanced>
						)}
					</div>
				)}

				{tab === "run" && (
					runSlot ?? (
						node.run || node.status ? (
							<dl className="space-y-2 text-micro">
								<Row label="status">{node.status ?? "—"}</Row>
								<Row label="duration">{node.run?.duration_s !== undefined ? `${node.run.duration_s.toFixed(2)}s` : "—"}</Row>
								{node.run?.error && (
									<div>
										<dt className="text-nano uppercase tracking-wide text-ink-600">error</dt>
										<dd className="mt-0.5 whitespace-pre-wrap break-words rounded bg-brick-50 p-2 font-mono text-nano text-brick-700">{node.run.error}</dd>
									</div>
								)}
								{node.run?.summary && (
									<div>
										<dt className="text-nano uppercase tracking-wide text-ink-600">output</dt>
										<dd className="mt-0.5 whitespace-pre-wrap break-words rounded bg-ink-50 p-2 font-mono text-nano text-ink-600">{node.run.summary}</dd>
									</div>
								)}
							</dl>
						) : (
							<p className="text-micro text-ink-600">This node has not run in the selected cycle.</p>
						)
					)
				)}

				{tab === "yaml" && (
					<div className="space-y-1">
						<Suspense fallback={<pre className="whitespace-pre-wrap break-words rounded bg-ink-50 p-2 font-mono text-nano leading-relaxed text-ink-700">{safeYaml(params)}</pre>}>
							<CodeEditor value={safeYaml(params)} language="yaml" readOnly={readOnly || !onChangeParam}
								ariaLabel={`The YAML of ${node.label}`} invalid={!!yamlError} minHeight="12rem" maxHeight="60vh" onBlur={commitYaml} />
						</Suspense>
						{yamlError ? <p className="text-nano text-brick-700">{yamlError}</p>
							: !readOnly && onChangeParam && <p className="text-nano text-ink-600">Edit freely — it saves when you click away.</p>}
					</div>
				)}
			</div>

			{errors.length > 0 && tab === "params" && (
				<footer className="border-t border-brick-100 bg-brick-50 px-3 py-1.5 text-nano text-brick-700">
					{errors.length} {errors.length === 1 ? "field needs" : "fields need"} attention before this will run.
				</footer>
			)}
			{onRemove && !readOnly && (
				<footer className="flex items-center gap-2 border-t border-ink-100 px-3 py-2">
					<button type="button" onClick={onRemove} data-remove-step
						className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-caption font-medium text-brick-700 hover:bg-brick-50">
						<Trash2 size={13} />Remove this step
					</button>
					<span className="ml-auto text-nano text-ink-600">or press Delete</span>
				</footer>
			)}
		</aside>
	);
}

/** n8n's "Add option" collection: the settings already set, each removable, and a
 *  menu of the rest. Nothing optional clutters the panel until it's wanted. */
function OptionSection({ title, fields, params, readOnly, full, render, onAdd, onRemove }: {
	title: string; fields: Field[]; params: Params; readOnly?: boolean; full?: boolean;
	render: (f: Field) => React.ReactNode; onAdd: (f: Field) => void; onRemove: (f: Field) => void;
}) {
	const isSet = (f: Field) => getAt(params, f.path) !== undefined && getAt(params, f.path) !== null;
	const shown = fields.filter(isSet);
	const rest = fields.filter((f) => !isSet(f));
	return (
		<section className="space-y-2" data-option-section={title}>
			<h4 className="text-nano font-semibold uppercase tracking-wider text-ink-600">{title}</h4>
			{shown.length > 0 && (
				<div className={full ? "grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2" : "space-y-3"}>
					{shown.map((f) => (
						<div key={f.path.join(".")} className="relative">
							{render(f)}
							{!readOnly && (
								<button type="button" onClick={() => onRemove(f)} aria-label={`Remove ${f.label}`} title={`Remove ${f.label}`}
									className="absolute right-0 top-0 rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-brick-700"><X size={11} /></button>
							)}
						</div>
					))}
				</div>
			)}
			{!readOnly && rest.length > 0 && (
				<select value="" aria-label={`Add ${title.toLowerCase()}`} data-add-option
					onChange={(e) => { const f = rest.find((x) => x.path.join(".") === e.target.value); if (f) onAdd(f); }}
					className="h-7 w-full rounded-md border border-dashed border-ink-300 bg-card px-2 text-micro text-ink-700 hover:border-gold-500 focus:outline-none focus:ring-1 focus:ring-gold-500">
					<option value="">+ Add {title === "Options" ? "option" : title.toLowerCase()}…</option>
					{rest.map((f) => <option key={f.path.join(".")} value={f.path.join(".")}>{f.label}</option>)}
				</select>
			)}
		</section>
	);
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className="flex items-baseline justify-between gap-2">
			<dt className="text-nano uppercase tracking-wide text-ink-600">{label}</dt>
			<dd className="font-mono text-micro text-ink-700">{children}</dd>
		</div>
	);
}

function Advanced({ count, children }: { count: number; children: React.ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<section>
			<button
				type="button"
				onClick={() => setOpen((v) => !v)}
				className="flex w-full items-center gap-1 text-nano font-semibold uppercase tracking-wider text-ink-600 hover:text-ink-600"
			>
				<ChevronDown size={11} className={`transition-transform ${open ? "" : "-rotate-90"}`} />
				Advanced ({count})
			</button>
			{open && <div className="mt-2">{children}</div>}
		</section>
	);
}

/** The registry key for a node — the op name, the task kind, or the family. */
export function specKey(node: WfNode): string {
	switch (node.kind.family) {
		case "lumilake-op": return node.kind.op;
		case "flowmesh-task": return node.kind.taskType;
		case "xpio-step": return "xpio.step";
		case "xpio-engine": return "xpio.engine";
		case "io": return `io.${node.kind.role}`;
		default: return node.kind.family;
	}
}

function safeYaml(v: unknown): string {
	try {
		return toYaml(v ?? {}, { lineWidth: 0 }).trimEnd() || "{}";
	} catch {
		return String(v);
	}
}
