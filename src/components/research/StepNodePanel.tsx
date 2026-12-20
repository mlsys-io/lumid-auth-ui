// StepNodePanel — the pieces of a step's side panel in the workflow editor
// (2026-12-09, round 11, operator: "like add a node, specify which type and
// details"; "also need to change node type"; "learn from n8n style"). The model
// is lib/step-graph; VariantSheet owns the state and applies what these report.
//
//   StepTypePicker  n8n's "what happens next?": a service, an AI & data op, Python,
//                   a whole step graph or another workflow — for a new step or to
//                   change a step's type
//   OpFields        an op step's settings, from the Lumilake registry
//   AskFields       a chat model step in words: what to do, and what it reads (with
//                   Insert ▾ of every earlier step's results) — 2026-12-09
//   NodeWires       where each input of an op / Python / graph / workflow step comes from
//   RunsAfter       its parents, as checkboxes (the canvas's links, without dragging)
//   WhenItRuns      time limit, tries, and what happens if it fails

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Code2, Lock, Plus, Repeat, ScrollText, Search, Sparkles, Trash2, Workflow as WorkflowIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { fieldCls } from "@/components/ui/form-dialog";
import { LUMILAKE_REGISTRY, seedParams } from "@/workflow/registry/lumilake";
import type { Params } from "@/workflow/registry/types";
import { FieldRow } from "@/workflow/inspector/FieldRow";
import { iconFor } from "@/workflow/icons";
import type { MeasureService } from "@/lib/measure-service";
import { askParts, NODE_OPS, ON_FAILURE, refsIn, setAsk, stageKind, type OnFailure, type Stage, type StageKind } from "@/lib/step-graph";
import { wireOf, wireValue } from "@/lib/service-steps";

export type StepChoice =
	| { k: "service"; svc: MeasureService }
	| { k: "op"; op: string }
	| { k: "python" }
	| { k: "graph" }
	| { k: "workflow"; id: string }
	| { k: "summary" };

/** A step type in words, for the panel's header and the picker. */
export const KIND_WORDS: Record<StageKind, string> = {
	service: "Service", op: "AI & data", python: "Python", graph: "Step graph", workflow: "Another workflow",
};
export function kindIcon(st: Stage) {
	const k = stageKind(st);
	if (k === "op") return iconFor({ family: "lumilake-op", op: String(st.op?.op ?? "") });
	return { service: Sparkles, python: Code2, graph: WorkflowIcon, workflow: Repeat, op: Sparkles }[k];
}
/** An op's name in words ("Model (chat)"). */
export const opLabel = (op: string) => LUMILAKE_REGISTRY[op]?.label ?? op;

const row = "flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-60";

export function StepTypePicker({ services, near, suggestion, isAdmin, workflows, onPick, onChat, current, summary }: {
	services: MeasureService[];
	/** The apps this workflow already uses: their services come first. */
	near: Set<string>;
	/** The one-click suggested steps, shown above everything for an empty graph. */
	suggestion?: ReactNode;
	isAdmin: boolean;
	/** Other workflows of this app a step can run. */
	workflows: Array<{ id: string; title: string; helper?: boolean }>;
	onPick: (c: StepChoice) => void;
	onChat?: () => void;
	/** Changing a step's type: what it is now, marked — "op:LLMChatOp", "python", "graph", "workflow:<id>". */
	current?: string;
	/** Offer "Summarize the run" (the workflow has a measurement): the measurement's name. */
	summary?: string;
}) {
	const [q, setQ] = useState("");
	const hit = (...xs: Array<string | undefined>) => !q.trim() || xs.some((x) => x?.toLowerCase().includes(q.trim().toLowerCase()));
	const svcs = services.filter((s) => hit(s.title, s.about, s.by, s.name));
	const first = near.size ? svcs.filter((s) => near.has(s.by)) : svcs;
	const rest = near.size ? svcs.filter((s) => !near.has(s.by)) : [];
	const ops = NODE_OPS.filter((op) => hit(opLabel(op), LUMILAKE_REGISTRY[op]?.summary, op));
	const sum = !!summary && hit("summarize the run", "summary", "llm", "chat");
	const wfs = workflows.filter((w) => hit(w.title, w.id, "workflow"));
	const svcRow = (x: MeasureService) => (
		<button key={x.name} type="button" onClick={() => onPick({ k: "service", svc: x })} data-add-service={x.name} className={row}>
			<Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-700" />
			<span className="min-w-0 flex-1">
				<span className="flex items-baseline justify-between gap-2"><span className="text-caption font-medium text-ink-900">{x.title}</span><span className="shrink-0 text-nano text-ink-600">{x.by}</span></span>
				{x.about && <span className="line-clamp-2 text-micro text-ink-600">{x.about}</span>}
			</span>
		</button>
	);
	const kindRow = (key: string, Icon: typeof Plus, title: string, about: string, onClick: () => void, off?: string, mark?: boolean) => (
		<button key={key} type="button" onClick={onClick} disabled={!!off} title={off} data-add-kind={key} className={row}>
			<Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-700" />
			<span className="min-w-0 flex-1">
				<span className="flex items-baseline justify-between gap-2">
					<span className="text-caption font-medium text-ink-900">{title}</span>
					{mark && <span className="shrink-0 text-nano text-ink-600">now</span>}
					{off && <Lock className="h-3 w-3 shrink-0 text-ink-600" aria-label={off} />}
				</span>
				<span className="line-clamp-2 text-micro text-ink-600">{off ?? about}</span>
			</span>
		</button>
	);
	return (
		<div className="space-y-3" data-step-picker>
			<label className="relative block">
				<Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-600" />
				<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search steps" aria-label="Search steps" autoFocus
					className={cn(fieldCls, "py-1.5 pl-8")} data-step-search />
			</label>
			{suggestion}
			{svcs.length > 0 && (
				<section className="space-y-0.5" aria-label="Services">
					<h4 className="eyebrow px-2 pb-1">{near.size ? `Services · ${[...near].join(", ")} first` : "Services"}</h4>
					{first.map(svcRow)}
					{rest.length > 0 && (q.trim() ? rest.map(svcRow) : (
						<details className="group pt-1">
							<summary className="cursor-pointer list-none px-2 py-1 text-micro text-ink-600 hover:text-ink-900">Other services ({rest.length}) <span className="group-open:hidden">▸</span><span className="hidden group-open:inline">▾</span></summary>
							{rest.map(svcRow)}
						</details>
					))}
				</section>
			)}
			{(ops.length > 0 || sum) && (
				<section className="space-y-0.5" aria-label="AI and data">
					<h4 className="eyebrow px-2 pb-1">AI &amp; data</h4>
					{sum && kindRow("summary", ScrollText, "Summarize the run", `A chat model reads every step's results and ${summary}'s numbers after the run, and writes five short bullets. If it fails, the run still counts.`, () => onPick({ k: "summary" }))}
					{ops.map((op) => kindRow(op, iconFor({ family: "lumilake-op", op }), opLabel(op), LUMILAKE_REGISTRY[op]?.summary ?? op, () => onPick({ k: "op", op }), undefined, current === `op:${op}`))}
				</section>
			)}
			{hit("python", "code") && (
				<section className="space-y-0.5" aria-label="Code">
					<h4 className="eyebrow px-2 pb-1">Code</h4>
					{kindRow("python", Code2, "Python", "def run(**inputs) -> dict — its inputs in, the numbers and text it returns out.", () => onPick({ k: "python" }),
						isAdmin ? undefined : "Admins only: a Python step runs on the machines as written.", current === "python")}
				</section>
			)}
			{(hit("step graph", "graph", "draw") || wfs.length > 0) && (
				<section className="space-y-0.5" aria-label="Advanced">
					<h4 className="eyebrow px-2 pb-1">Advanced</h4>
					{hit("step graph", "graph", "draw") && kindRow("graph", WorkflowIcon, "Step graph", "Many steps drawn and connected on their own canvas, run as one step.", () => onPick({ k: "graph" }), undefined, current === "graph")}
					{wfs.map((w) => kindRow(`workflow:${w.id}`, Repeat, `Run ${w.title}`, w.helper ? "A helper workflow of this app, as one step." : "Another workflow of this app, as one step.", () => onPick({ k: "workflow", id: w.id }), undefined, current === `workflow:${w.id}`))}
				</section>
			)}
			{onChat && <div className="px-2"><button type="button" className="inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline" onClick={onChat} data-build-from-plan><Sparkles className="h-3.5 w-3.5" />Let the chat build them</button></div>}
		</div>
	);
}

const setIn = (o: Params, path: (string | number)[], v: unknown): Params => {
	if (!path.length) return o;
	const [k, ...more] = path;
	const base: Record<string | number, unknown> = Array.isArray(o) ? [...(o as unknown[])] as unknown as Record<number, unknown> : { ...(o ?? {}) };
	const child = (base[k] && typeof base[k] === "object" ? base[k] : typeof more[0] === "number" ? [] : {}) as Params;
	if (more.length) base[k] = setIn(child, more, v);
	else if (v === undefined) delete base[k];
	else base[k] = v;
	return base as Params;
};

/** An op step's settings: which op, then the registry's fields for it. */
export function OpFields({ op, onChange }: { op: Record<string, unknown>; onChange: (op: Record<string, unknown>) => void }) {
	const name = String(op.op ?? "");
	const spec = LUMILAKE_REGISTRY[name];
	const params = useMemo(() => { const { op: _o, ...p } = op; return p as Params; }, [op]);
	// The registry's sections: the main ones open, the ones it folds (structured output, More) folded.
	const sections = (spec?.sections ?? []).map((sec) => ({ ...sec, fields: sec.fields.filter((f) => !f.when || f.when(params)) })).filter((sec) => sec.fields.length);
	const field = (f: (typeof sections)[number]["fields"][number]) => (
		<FieldRow key={f.path.join(".")} field={f} params={params} onChange={(path, v) => onChange({ op: name, ...setIn(params, path, v) })} />
	);
	return (
		<section className="space-y-3" aria-label="What it does" data-op-fields>
			<label className="block space-y-1">
				<span className="eyebrow">What it does</span>
				<select value={name} onChange={(e) => onChange({ op: e.target.value, ...seedParams(e.target.value) })} aria-label="Which op"
					className="w-full rounded-md border border-ink-200 bg-card px-2 py-1.5 text-caption text-ink-800 focus:border-gold-500 focus:outline-none">
					{NODE_OPS.map((o) => <option key={o} value={o}>{opLabel(o)}</option>)}
				</select>
			</label>
			{spec?.summary && <p className="text-micro leading-relaxed text-ink-600">{spec.summary}</p>}
			{sections.map((sec) => sec.collapsed ? (
				<details key={sec.title} className="group rounded-lg border border-ink-100 px-3 py-2">
					<summary className="cursor-pointer list-none text-micro font-medium text-ink-700 hover:text-ink-900">{sec.title} <span className="group-open:hidden">▸</span><span className="hidden group-open:inline">▾</span></summary>
					<div className="mt-2 space-y-3">{sec.fields.map(field)}</div>
				</details>
			) : <div key={sec.title} className="space-y-3">{sec.fields.map(field)}</div>)}
			<p className="text-micro leading-relaxed text-ink-600">Its inputs (below) reach it by name: a message whose whole content is an input&apos;s name is that input&apos;s text. Its answer is <code>result</code> for the steps after it.</p>
		</section>
	);
}

/** A chat model step in words (2026-12-09, operator: "The UI is unclear how can I
 *  summarize the outputs using this LLM"): what it should do (its system message)
 *  and what it reads (the user message, `inputs.prompt`) — text with references,
 *  put in by Insert ▾, said back in words under it. Remount per step (key). */
export function AskFields({ st, upstream, argNames, onChange, onSummary }: {
	st: Stage;
	upstream: Upstream[];
	argNames: string[];
	onChange: (st: Stage) => void;
	/** "Fill it as a run summary", offered while it has nothing to go on. */
	onSummary?: () => void;
}) {
	const start = askParts(st);
	const [what, setWhat] = useState(start.what);
	const [reads, setReads] = useState(start.reads);
	const box = useRef<HTMLTextAreaElement>(null);
	const save = (w: string, r: string) => onChange(setAsk(st, w, r));
	const insert = (token: string) => {
		const el = box.current;
		const a = el ? el.selectionStart : reads.length, b = el ? el.selectionEnd : reads.length;
		const sep = a > 0 && !/\s$/.test(reads.slice(0, a)) ? " " : "";
		const next = reads.slice(0, a) + sep + token + reads.slice(b);
		setReads(next);
		save(what, next);
	};
	const titleOf = (id: string) => upstream.find((u) => u.use === id)?.title ?? id;
	const said = [...new Set(refsIn(reads).map(([src, name]) => src.startsWith("steps.")
		? name ? `${titleOf(src.slice(6))}'s ${name}` : `all of ${titleOf(src.slice(6))}'s results`
		: src === "args" ? `the input ${name ?? "?"}` : `the step before's ${name ?? "?"}`))];
	return (
		<section className="space-y-3" aria-label="What it does" data-ask-fields>
			{onSummary && (
				<div className="space-y-1.5 rounded-lg border border-dashed border-gold-300 p-2.5" data-ask-empty>
					<p className="text-caption text-ink-700">It has nothing to go on yet. To summarize each run, let it read every step&apos;s results after the measurement.</p>
					<Button type="button" size="sm" onClick={onSummary} data-fill-summary><ScrollText className="h-3.5 w-3.5" />Fill it as a run summary</Button>
				</div>
			)}
			<label className="block space-y-1">
				<span className="text-micro font-medium text-ink-800">What to do</span>
				<textarea value={what} onChange={(e) => setWhat(e.target.value)} onBlur={() => save(what, reads)} rows={3} data-ask-what
					placeholder="e.g. Summarize what this run found in five short bullets." className={cn(fieldCls, "py-1.5 text-caption")} />
			</label>
			<div className="space-y-1">
				<div className="flex items-center justify-between gap-2">
					<span className="text-micro font-medium text-ink-800">What it reads</span>
					<select value="" onChange={(e) => { if (e.target.value) insert(e.target.value); }} aria-label="Insert a step's results" data-ask-insert
						className="max-w-[60%] rounded-md border border-ink-200 bg-card px-2 py-1 text-micro text-ink-800 focus:border-gold-500 focus:outline-none">
						<option value="">Insert ▾</option>
						{upstream.map((u) => (
							<optgroup key={u.use} label={u.title}>
								<option value={`{{ steps.${u.use} }}`}>All of {u.title}&apos;s results</option>
								{u.names.map((n) => <option key={n} value={`{{ steps.${u.use}.${n} }}`}>{u.title} · {n}</option>)}
							</optgroup>
						))}
						{argNames.length > 0 && <optgroup label="A workflow input">{argNames.map((n) => <option key={n} value={`{{ args.${n} }}`}>Input · {n}</option>)}</optgroup>}
					</select>
				</div>
				<textarea ref={box} value={reads} onChange={(e) => setReads(e.target.value)} onBlur={() => save(what, reads)} rows={5} spellCheck={false} data-ask-reads
					placeholder={upstream.length ? "Text, with the results it reads put in by Insert ▾" : "Text. Steps that run before it can be put in by Insert ▾."}
					className={cn(fieldCls, "py-1.5 font-mono text-micro")} />
				<p className="text-micro leading-relaxed text-ink-600" data-ask-said>
					{said.length ? <>It reads {said.join(", ")}. Each is put in as text when it runs.</> : upstream.length ? "It reads nothing from the run yet." : "It runs first, so there are no results to read yet."}
				</p>
			</div>
		</section>
	);
}

/** One upstream step a value can come from, with the names it is known to report. */
export interface Upstream { use: string; title: string; names: string[] }

/** Where each input of an op / Python / graph / workflow step comes from. Names are free. */
export function NodeWires({ inputs, onChange, argNames, upstream, hint }: {
	inputs: Record<string, unknown>;
	onChange: (inputs: Record<string, unknown>) => void;
	argNames: string[];
	upstream: Upstream[];
	hint?: string;
}) {
	const [adding, setAdding] = useState("");
	const names = Object.keys(inputs);
	const set = (k: string, v: unknown) => { const n = { ...inputs }; if (v === undefined) delete n[k]; else n[k] = v; onChange(n); };
	const add = () => {
		const k = adding.trim();
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || k in inputs) return;
		set(k, argNames.includes(k) ? `{{ args.${k} }}` : upstream.length ? `{{ steps.${upstream[upstream.length - 1].use}.${upstream[upstream.length - 1].names[0] ?? k} }}` : "");
		setAdding("");
	};
	return (
		<section className="space-y-2" aria-label="Its inputs" data-wiring>
			<h4 className="eyebrow">Its inputs — where each comes from</h4>
			{hint && <p className="text-micro leading-relaxed text-ink-600">{hint}</p>}
			{names.map((name) => {
				const w = wireOf(inputs[name]);
				const val = w.k === "input" ? `input:${w.name}` : w.k === "step" ? `step:${w.step}` : "fixed";
				const from = w.k === "step" ? upstream.find((u) => u.use === w.step) : undefined;
				return (
					<div key={name} className="space-y-1 rounded-lg border border-ink-200 px-3 py-2" data-wire={name}>
						<div className="flex items-center justify-between gap-2">
							<span className="min-w-0 truncate font-mono text-micro text-ink-900">{name}</span>
							<select value={val} aria-label={`Where ${name} comes from`}
								onChange={(e) => {
									const v = e.target.value;
									if (v === "fixed") set(name, "");
									else if (v.startsWith("input:")) set(name, wireValue({ k: "input", name: v.slice(6) }));
									else { const u = upstream.find((x) => x.use === v.slice(5)); set(name, wireValue({ k: "step", step: v.slice(5), metric: u?.names[0] ?? name })); }
								}}
								className="max-w-[60%] rounded-md border border-ink-200 bg-card px-2 py-1 text-micro text-ink-800 focus:border-gold-500 focus:outline-none">
								{argNames.length > 0 && <optgroup label="A workflow input">{argNames.map((n) => <option key={n} value={`input:${n}`}>Input · {n}</option>)}</optgroup>}
								{w.k === "input" && !argNames.includes(w.name) && <option value={val}>Input · {w.name} (missing)</option>}
								{upstream.length > 0 && <optgroup label="A step that runs before it">{upstream.map((u) => <option key={u.use} value={`step:${u.use}`}>{u.title}</option>)}</optgroup>}
								{w.k === "step" && !from && <option value={val}>{w.step} (doesn&apos;t run before it)</option>}
								<option value="fixed">A fixed value</option>
							</select>
						</div>
						{w.k === "step" && (
							<div className="flex items-center gap-2">
								<span className="shrink-0 text-nano text-ink-600">its</span>
								<input key={`${name}:${w.step}`} defaultValue={w.metric} list={`names-${name}`} aria-label={`Which of ${from?.title ?? w.step}'s outputs`} spellCheck={false}
									onBlur={(e) => { const m = e.target.value.trim(); if (/^[A-Za-z0-9_]+$/.test(m)) set(name, wireValue({ k: "step", step: w.step, metric: m })); }}
									className={cn(fieldCls, "py-1 font-mono text-micro")} />
								<datalist id={`names-${name}`}>{from?.names.map((n) => <option key={n} value={n} />)}</datalist>
							</div>
						)}
						{w.k === "fixed" && (
							<input defaultValue={w.value} key={`${name}:fixed`} onBlur={(e) => set(name, wireValue({ k: "fixed", value: e.target.value }, inputs[name]))}
								aria-label={`${name}: fixed value`} spellCheck={false} className={cn(fieldCls, "py-1 font-mono text-micro")} />
						)}
						<button type="button" onClick={() => set(name, undefined)} className="inline-flex items-center gap-1 text-nano text-ink-600 hover:text-brick-700" data-remove-wire><Trash2 className="h-3 w-3" />Remove</button>
					</div>
				);
			})}
			<div className="flex items-center gap-2">
				<input value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
					placeholder="a new input's name, e.g. design" aria-label="New input name" spellCheck={false} className={cn(fieldCls, "py-1 font-mono text-micro")} data-new-wire />
				<Button type="button" size="sm" variant="secondary" onClick={add} disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(adding.trim()) || adding.trim() in inputs}>Add</Button>
			</div>
		</section>
	);
}

/** Its parents as checkboxes. Steps downstream of it can't be picked (a circle). */
export function RunsAfter({ me, steps, needs, blocked, onChange, measures = [] }: {
	me: string;
	steps: Array<{ use: string; title: string }>;
	needs: string[];
	/** Steps that run after it. */
	blocked: Set<string>;
	onChange: (needs: string[]) => void;
	/** The workflow's measurements: a step may run after one (and then after every
	 *  other step), to read its numbers. `off` = why it can't. */
	measures?: Array<{ step: string; title: string; off?: string }>;
}) {
	const others = steps.filter((s) => s.use !== me);
	return (
		<section className="space-y-1.5" aria-label="Runs after" data-runs-after>
			<h4 className="eyebrow">Runs after</h4>
			{!others.length && <p className="text-micro text-ink-600">It is the only step: it starts from the workflow&apos;s Data and Inputs.</p>}
			{others.map((s) => {
				const on = needs.includes(s.use);
				const off = blocked.has(s.use);
				return (
					<label key={s.use} className={cn("flex items-center gap-2 text-caption", off ? "text-ink-600" : "text-ink-800")} title={off ? `${s.title} runs after it` : undefined}>
						<input type="checkbox" checked={on} disabled={off} onChange={() => onChange(on ? needs.filter((x) => x !== s.use) : [...needs, s.use])} className="accent-gold-700" data-needs={s.use} />
						<span className="min-w-0 truncate">{s.title}</span>
						{off && <span className="ml-auto shrink-0 text-nano">runs after it</span>}
					</label>
				);
			})}
			{measures.map((m) => {
				const on = needs.includes(m.step);
				return (
					<label key={m.step} className={cn("flex items-start gap-2 border-t border-ink-100 pt-1.5 text-caption", m.off ? "text-ink-600" : "text-ink-800")} title={m.off}>
						<input type="checkbox" checked={on} disabled={!!m.off} onChange={() => onChange(on ? needs.filter((x) => x !== m.step) : [...needs, m.step])} className="mt-0.5 accent-gold-700" data-needs-measure={m.step} />
						<span className="min-w-0"><span className="block">After the measurement — {m.title}</span><span className="block text-micro text-ink-600">{m.off ?? "It runs once the run is measured, after every other step, and can read the numbers. They stay the run's numbers."}</span></span>
					</label>
				);
			})}
			{others.length > 0 && <p className="text-micro text-ink-600">{needs.length ? "It starts once each of these is done." : "None: it starts right away, from the workflow's Data and Inputs."} Drag between steps on the diagram to link them too.</p>}
		</section>
	);
}

const FAIL_WORDS: Record<OnFailure, { title: string; about: string }> = {
	stop: { title: "Stop the run", about: "The run fails and nothing new starts." },
	skip: { title: "Skip what depends on it", about: "Steps after it are skipped; other branches finish. The run is marked failed." },
	continue: { title: "Carry on without it", about: "Steps after it run without its numbers. The run stays ok." },
};

/** Time limit, tries and what happens if it fails. */
export function WhenItRuns({ st, onChange }: { st: Stage; onChange: (p: Partial<Pick<Stage, "timeout_s" | "retries" | "on_failure">>) => void }) {
	const nested = stageKind(st) === "workflow";
	const [t, setT] = useState(st.timeout_s ? String(st.timeout_s) : "");
	return (
		<section className="space-y-3" aria-label="When it runs" data-when-it-runs>
			<h4 className="eyebrow">When it runs</h4>
			<div className="grid grid-cols-2 gap-3">
				<label className="block space-y-1">
					<span className="text-micro font-medium text-ink-800">Time limit</span>
					{nested
						? <p className="text-micro leading-relaxed text-ink-600">Set on that workflow&apos;s own steps: a whole workflow can&apos;t be stopped part-way.</p>
						: <div className="flex items-center gap-1.5">
							<input value={t} inputMode="numeric" placeholder="its own" aria-label="Time limit in seconds" data-timeout
								onChange={(e) => setT(e.target.value.replace(/[^\d]/g, ""))}
								onBlur={() => { const n = Number(t); onChange({ timeout_s: t && n >= 1 ? Math.min(3600, n) : undefined }); if (n > 3600) setT("3600"); }}
								className={cn(fieldCls, "py-1")} />
							<span className="shrink-0 text-micro text-ink-600">s</span>
						</div>}
				</label>
				<label className="block space-y-1">
					<span className="text-micro font-medium text-ink-800">If it fails, try again</span>
					<select value={st.retries ?? 0} onChange={(e) => onChange({ retries: Number(e.target.value) || undefined })} aria-label="Tries again" data-retries
						className="w-full rounded-md border border-ink-200 bg-card px-2 py-1 text-caption text-ink-800 focus:border-gold-500 focus:outline-none">
						{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? "No" : `${n} more time${n === 1 ? "" : "s"}`}</option>)}
					</select>
				</label>
			</div>
			<fieldset className="space-y-1">
				<legend className="text-micro font-medium text-ink-800">If it still fails</legend>
				{ON_FAILURE.map((f) => (
					<label key={f} className="flex items-start gap-2 rounded-lg px-1 py-1 hover:bg-ink-50">
						<input type="radio" name={`fail-${st.use}`} checked={(st.on_failure ?? "stop") === f} onChange={() => onChange({ on_failure: f === "stop" ? undefined : f })} className="mt-0.5 accent-gold-700" data-on-failure={f} />
						<span className="min-w-0"><span className="block text-caption text-ink-900">{FAIL_WORDS[f].title}</span><span className="block text-micro text-ink-600">{FAIL_WORDS[f].about}</span></span>
					</label>
				))}
			</fieldset>
		</section>
	);
}

