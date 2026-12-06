// Edit a workflow's whole shape where it is drawn (2026-11-28, operator: "i saw
// workflow dag module, but cant edit"). The workflow page's Setup tab drew
// Data → Steps → Measured by (or a chain's stages) with no way to change them;
// this is the Edit behind that drawing.
//
// What it changes: the steps (a chain's stages, a skills list, which Python
// module or step file it runs, and that file's content — Python for admins
// only, as identity enforces), its data, inputs and where it runs. Measured-by
// stays in the feedback editor below it. When it starts is left alone: new and
// edited workflows run when you press Run (round 8, manual dispatch).
//
// One save: the spec edit and the steps file go in one PUT with base_sha, so a
// half-saved workflow can't happen (useAppGraph.save retries a 409 once).
//
// Service steps (2026-12-07, "Real steps"): "Add a service step" puts a service
// (Workload, Hardware, Compose, …) in the chain, its inputs wired by
// lib/service-steps — an earlier step's number of the same name, else the
// workflow's input — so the measurement is the LAST step, not the only one.

import { lazy, Suspense, useContext, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Gauge, Loader2, Plus, X } from "lucide-react";
import { inputValue } from "@/lib/variant-form";
import { toast } from "sonner";
import { me } from "@/api/me";
import { AuthContext } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { WorkflowDataPicker } from "@/components/research/DataDialog";
import StepsCanvas from "@/components/research/StepsCanvas";
import { ComputePicker } from "@/components/compute/ComputePicker";
import { setFeedback, setWorkflowGoal, type AppSpec, type FeedbackStep, type SpecWorkflow } from "@/lib/app-spec";
import { ServiceChooser } from "@/components/research/ServiceChooser";
import { serviceMetricWords, type MeasureService } from "@/lib/measure-service";
import { useMeasureServices } from "@/hooks/useMeasureServices";
import { addServiceStep, serviceOf, stageInputSource } from "@/lib/service-steps";
import { inputLabel } from "@/lib/modules";
import { plainCause } from "@/lib/activity";
import { loopLabel } from "@/lib/workflow-names";
import { emptyStepGraph, readShape, setWorkflowShape, shapeChanged, shapeProblems, shapeSavedWords, stepsFile, type WorkflowShape } from "@/lib/workflow-shape";
import { cn } from "@/lib/utils";

const CodeEditor = lazy(() => import("@/components/ui/code-editor"));


type Loaded = { state: "idle" } | { state: "loading" } | { state: "ok"; text: string; sha: string; editable: boolean; fresh?: boolean } | { state: "missing" } | { state: "error"; why: string };

const field = "h-7 min-w-0 rounded-md border border-ink-200 bg-card px-2 text-caption text-ink-900 disabled:bg-ink-50 disabled:text-ink-600";
const iconBtn = "rounded p-1 text-ink-600 hover:bg-ink-100 hover:text-ink-900 disabled:opacity-40 disabled:hover:bg-transparent";

function move<T>(xs: T[], i: number, by: number): T[] {
	const j = i + by;
	if (j < 0 || j >= xs.length) return xs;
	const out = [...xs];
	[out[i], out[j]] = [out[j], out[i]];
	return out;
}

export default function WorkflowShapeEditor({ app, wf, spec, save, onDone, startChoosing = false }: {
	app: string; wf: SpecWorkflow; spec: AppSpec;
	/** Open on "Add a service step" (the canvas handed this workflow over for it). */
	startChoosing?: boolean;
	save: (edit: (t: string) => string, files?: Array<{ path: string; content: string }>) => Promise<unknown>;
	onDone: () => void;
}) {
	const role = useContext(AuthContext)?.user?.role;
	const isAdmin = role === "admin" || role === "super_admin";
	const start = useMemo(() => readShape(wf), [wf]);
	const [draft, setDraft] = useState<WorkflowShape>(start);
	const [saving, setSaving] = useState(false);
	const set = (patch: Partial<WorkflowShape>) => setDraft((d) => ({ ...d, ...patch }));
	// The workflow's own goal (2026-11-30): editable here, saved with the shape.
	const [goalText, setGoalText] = useState(wf.goal?.statement ?? "");
	const goalChanged = goalText.trim() !== (wf.goal?.statement ?? "").trim();
	// Service steps: the services (to name steps and wire inputs), the chooser, and
	// the measurement, which a new step's workflow input may have to reach.
	const services = useMeasureServices(app);
	const [choosing, setChoosing] = useState(startChoosing);
	const [feedbackDraft, setFeedbackDraft] = useState<FeedbackStep[] | null>(null);
	const measuredBy = (feedbackDraft ?? wf.feedback).map((f) => serviceOf(f.module, services)?.title || f.module?.split(/[/.]/).pop()).filter(Boolean);
	const addStep = (svc: MeasureService) => {
		const a = addServiceStep({ stages: draft.kind === "chain" ? draft.stages : [], inputs: draft.inputs, feedback: feedbackDraft ?? wf.feedback }, svc, services.some((x) => x.name === svc.name) ? services : [...services, svc]);
		set({ kind: "chain", stages: a.stages, inputs: a.inputs });
		if (a.feedback) setFeedbackDraft(a.feedback);
		setChoosing(false);
	};

	// The steps file, read once; edits to its text are saved with the spec.
	const startFile = stepsFile(start);
	const [file, setFile] = useState<Loaded>({ state: "idle" });
	const [fileText, setFileText] = useState("");
	useEffect(() => {
		if (!startFile) return;
		let live = true;
		setFile({ state: "loading" });
		me.appFile(app, startFile)
			.then((r) => { if (!live) return; setFile({ state: "ok", text: r.content, sha: r.sha, editable: r.editable }); setFileText(r.content); })
			.catch((e) => {
				if (!live) return;
				const status = (e as { status?: number }).status;
				// A missing step graph isn't a dead end: start it empty, and Save creates it.
				if (status === 404 && !startFile.startsWith("commands/")) {
					const blank = "# The steps of this workflow.\nops: []\n";
					setFile({ state: "ok", text: blank, sha: "", editable: true, fresh: true });
					setFileText(blank);
					return;
				}
				setFile(status === 404 ? { state: "missing" } : { state: "error", why: `Couldn't read ${startFile}: ${plainCause((e as Error)?.message)}` });
			});
		return () => { live = false; };
	}, [app, startFile]);

	const fileChanged = file.state === "ok" && fileText !== file.text;
	const isPython = draft.kind === "python";
	// Python runs on the machines as written: identity takes it from admins only.
	const canEditFile = file.state === "ok" && file.editable && (!isPython || isAdmin);
	const problems = shapeProblems(draft, spec, wf.id);
	const changed = shapeChanged(start, draft) || fileChanged || goalChanged || feedbackDraft !== null;
	const stageChoices = spec.workflows.filter((w) => w.id !== wf.id && !w.steps.workflows?.length);

	const onSave = async () => {
		setSaving(true);
		try {
			const path = stepsFile(draft);
			const files: Array<{ path: string; content: string; base_sha?: string }> = [];
			if (fileChanged && path && file.state === "ok") files.push({ path, content: fileText, ...(path === startFile ? { base_sha: file.sha } : {}) });
			await save((t) => {
				const shaped = setWorkflowShape(t, wf.id, draft);
				const x = feedbackDraft ? setFeedback(shaped, wf.id, feedbackDraft) : shaped;
				return goalChanged ? setWorkflowGoal(x, wf.id, goalText.trim() ? { ...(wf.goal ?? {}), statement: goalText.trim() } : null) : x;
			}, files.length ? files : undefined);
			toast.success(shapeSavedWords(start, draft, files.length > 0));
			onDone();
		} catch (e) {
			const status = (e as { status?: number }).status;
			toast.error("Couldn't save the workflow", { description: status === 409 ? "It changed while you were editing — close and open it again to see the newest version." : plainCause(String((e as Error)?.message ?? e)) });
		} finally { setSaving(false); }
	};

	return (
		<div className="space-y-4" data-shape-editor>
			{/* Goal */}
			<section aria-label="Goal" className="space-y-1.5">
				<h3 className="eyebrow">Goal</h3>
				<textarea value={goalText} onChange={(e) => setGoalText(e.target.value)} rows={2} maxLength={300} aria-label="What this workflow should find out"
					placeholder="What should this workflow find out?" className="w-full resize-y rounded-lg border border-ink-200 bg-card px-3 py-2 text-meta text-ink-900 placeholder:text-ink-500 focus:border-gold-400 focus:outline-none focus:ring-4 focus:ring-gold-400/15" />
				{wf.goal?.metric && <p className="text-micro text-ink-600">Measured by <span className="font-mono">{wf.goal.metric}</span> ({wf.goal.better ?? "higher"} is better).</p>}
			</section>
			{/* Steps */}
			<section aria-label="Steps" className="space-y-2">
				<h3 className="eyebrow">Steps</h3>
				{draft.kind === "chain" && (
					<div className="space-y-1.5" data-shape-steps>
						<p className="text-micro text-ink-600">The steps run in this order. Each can use the results of the step before it, and a run ends at the first step that fails or misses its “go on only if”.</p>
						<ol className="space-y-1">
							{draft.stages.map((st, i) => (
								<li key={i} className="space-y-1" data-measure={st.module ? st.use : undefined}>
									<div className="flex items-center gap-1.5">
										<span className="w-12 shrink-0 text-micro text-ink-600">Step {i + 1}</span>
										{st.module ? (
											<span className="flex h-7 flex-1 min-w-0 items-center gap-1.5 rounded-md border border-gold-300 bg-gold-50/40 px-2 text-caption text-ink-900" title={st.module}>
												<Gauge className="h-3.5 w-3.5 shrink-0 text-gold-700" aria-hidden />
												<span className="truncate">{serviceOf(st.module, services)?.title || inputLabel(st.use)}</span>
												<span className="ml-auto truncate text-micro text-ink-600">{serviceOf(st.module, services)?.by === "this app" ? "service" : `service from ${serviceOf(st.module, services)?.by ?? st.module.split("/").pop()}`}</span>
											</span>
										) : (
											<select aria-label={`Step ${i + 1}`} value={st.use} onChange={(e) => set({ stages: draft.stages.map((x, j) => (j === i ? { use: e.target.value, inputs: x.use === e.target.value ? x.inputs : {} } : x)) })} className={cn(field, "flex-1")}>
												<option value="">Pick a workflow…</option>
												{stageChoices.map((w) => <option key={w.id} value={w.id}>{w.title || loopLabel("", w.id)}</option>)}
												{st.use && !stageChoices.some((w) => w.id === st.use) && <option value={st.use}>{st.use}</option>}
											</select>
										)}
										{!st.module && Object.keys(st.inputs).length > 0 && <span className="max-w-[9rem] truncate font-mono text-micro text-ink-600" title={Object.entries(st.inputs).map(([k, v]) => `${k}=${String(v)}`).join(" · ")}>{Object.keys(st.inputs).length} input{Object.keys(st.inputs).length === 1 ? "" : "s"} set</span>}
										<button type="button" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => set({ stages: move(draft.stages, i, -1) })} className={iconBtn}><ArrowUp className="h-3.5 w-3.5" /></button>
										<button type="button" aria-label={`Move step ${i + 1} down`} disabled={i === draft.stages.length - 1} onClick={() => set({ stages: move(draft.stages, i, 1) })} className={iconBtn}><ArrowDown className="h-3.5 w-3.5" /></button>
										<button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => set({ stages: draft.stages.filter((_, j) => j !== i) })} className={cn(iconBtn, "hover:text-brick-700")}><X className="h-3.5 w-3.5" /></button>
									</div>
									{st.module && (
										<div className="ml-12 space-y-1 border-l border-gold-200 pl-2">
											{Object.entries(st.inputs).map(([k, v]) => {
												const src = stageInputSource(v);
												const from = src === "step" ? String(v).replace(/^\{\{\s*steps\.([^.]+)\..*$/, "$1") : "";
												return (
												<div key={k} className="flex items-center gap-1.5" data-wire={src}>
													<label htmlFor={`shape-st-${i}-${k}`} className="w-28 shrink-0 truncate text-micro text-ink-700" title={k}>{inputLabel(k)}</label>
													{src === "fixed" ? (
														<input id={`shape-st-${i}-${k}`} defaultValue={typeof v === "string" ? v : JSON.stringify(v)} spellCheck={false}
															onBlur={(e) => set({ stages: draft.stages.map((x, j) => (j === i ? { ...x, inputs: { ...x.inputs, [k]: inputValue(e.target.value, v) } } : x)) })}
															className={cn(field, "flex-1 font-mono")} />
													) : (
														<span id={`shape-st-${i}-${k}`} className="flex-1 truncate text-micro text-ink-600" title={String(v)}>
															{src === "step" ? `from ${draft.stages.find((x) => x.use === from) ? (serviceOf(draft.stages.find((x) => x.use === from)!.module, services)?.title || inputLabel(from)) : inputLabel(from)}` : (() => { const arg = String(v).replace(/^\{\{\s*args\.([^\s}]+).*$/, "$1"); const def = draft.inputs.find((x) => x.name.trim() === arg)?.value.trim(); return `the workflow's input${def ? `, now ${def.length > 40 ? `${def.slice(0, 40)}…` : def}` : ""}`; })()}
														</span>
													)}
													<button type="button" aria-label={`Remove ${k}`} onClick={() => set({ stages: draft.stages.map((x, j) => (j === i ? { ...x, inputs: Object.fromEntries(Object.entries(x.inputs).filter(([kk]) => kk !== k)) } : x)) })} className={cn(iconBtn, "hover:text-brick-700")}><X className="h-3 w-3" /></button>
												</div>
												);
											})}
											{serviceOf(st.module, services) && <p className="text-micro text-ink-600">{serviceMetricWords(serviceOf(st.module, services)!.metrics)}</p>}
											{!Object.keys(st.inputs).length && <p className="text-micro text-ink-600">No inputs: the service uses its defaults.</p>}
										</div>
									)}
								</li>
							))}
						</ol>
						{measuredBy.length > 0 && <p className="text-micro text-ink-600" data-measured-last>Then each run is measured by {measuredBy.join(" and ")} (Feedback, below) — the last step.</p>}
						<div className="flex flex-wrap items-center gap-3">
							<button type="button" data-add-service-step onClick={() => setChoosing(true)} className="inline-flex items-center gap-1 text-caption text-ink-700 hover:text-ink-900"><Gauge className="h-3.5 w-3.5" />Add a service step</button>
							<button type="button" onClick={() => set({ stages: [...draft.stages, { use: "", inputs: {} }] })} className="inline-flex items-center gap-1 text-caption text-ink-700 hover:text-ink-900"><Plus className="h-3.5 w-3.5" />Add a workflow</button>
						</div>
					</div>
				)}
				{draft.kind === "none" && !choosing && (
					<div className="space-y-1.5">
						<p className="text-caption text-ink-600">{measuredBy.length ? `It has no steps of its own: each run is just the measurement (${measuredBy.join(", ")}).` : "It declares no steps."} Add steps before it — what the workload and hardware look like, the design it builds — each a service whose numbers the next step can use.</p>
						<button type="button" data-add-service-step onClick={() => setChoosing(true)} className="inline-flex items-center gap-1 text-caption text-ink-700 hover:text-ink-900"><Gauge className="h-3.5 w-3.5" />Add a service step</button>
					</div>
				)}
				{choosing && (
					<ServiceChooser app={app} appName={spec.title || app} save={(edit) => save(edit)} onPick={addStep} onCancel={() => setChoosing(false)} />
				)}
				{draft.kind === "skills" && (
					<div className="space-y-1.5">
						<p className="text-micro text-ink-600">The skills it uses, in order.</p>
						{draft.skills.map((k, i) => (
							<div key={i} className="flex items-center gap-1.5">
								<input aria-label={`Skill ${i + 1}`} value={k} onChange={(e) => set({ skills: draft.skills.map((x, j) => (j === i ? e.target.value : x)) })} className={cn(field, "flex-1 font-mono text-micro")} />
								<button type="button" aria-label={`Move skill ${i + 1} up`} disabled={i === 0} onClick={() => set({ skills: move(draft.skills, i, -1) })} className={iconBtn}><ArrowUp className="h-3.5 w-3.5" /></button>
								<button type="button" aria-label={`Move skill ${i + 1} down`} disabled={i === draft.skills.length - 1} onClick={() => set({ skills: move(draft.skills, i, 1) })} className={iconBtn}><ArrowDown className="h-3.5 w-3.5" /></button>
								<button type="button" aria-label={`Remove skill ${i + 1}`} onClick={() => set({ skills: draft.skills.filter((_, j) => j !== i) })} className={cn(iconBtn, "hover:text-brick-700")}><X className="h-3.5 w-3.5" /></button>
							</div>
						))}
						<button type="button" onClick={() => set({ skills: [...draft.skills, ""] })} className="inline-flex items-center gap-1 text-caption text-ink-700 hover:text-ink-900"><Plus className="h-3.5 w-3.5" />Add a skill</button>
					</div>
				)}
				{draft.kind === "dag" && file.state === "ok" && emptyStepGraph(fileText) && !choosing && (
					<div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-gold-300 bg-gold-50/30 px-3 py-2" data-empty-graph>
						<p className="flex-1 text-caption text-ink-700">Its step graph is empty{measuredBy.length ? `, so each run is just the measurement (${measuredBy.join(", ")})` : ""}. Add steps before it as services — what the workload and hardware look like, the design it builds — or draw them below.</p>
						<Button type="button" size="sm" variant="secondary" data-add-service-step onClick={() => setChoosing(true)}><Gauge className="h-3.5 w-3.5" />Add a service step</Button>
					</div>
				)}
				{(draft.kind === "python" || draft.kind === "dag") && (
					<div className="space-y-2">
						{/* Where the steps are stored is plumbing (2026-11-30, operator: "'Step
						    file': 'umbrella' — what's the usage of this?"): said, not edited. */}
						<p className="text-micro text-ink-600">Its steps are saved in <code className="font-mono">{stepsFile(draft) ?? startFile}</code>.</p>
						{stepsFile(draft) !== startFile && <p className="text-micro text-ink-600">It will run <code className="font-mono">{stepsFile(draft)}</code>{fileChanged ? ", saved with your edits below" : " as that file is now"}. <code className="font-mono">{startFile}</code> is kept.</p>}
						{file.state === "loading" && <p className="flex items-center gap-1.5 text-caption text-ink-600"><Loader2 className="h-3.5 w-3.5 animate-spin" />Reading {startFile}…</p>}
						{file.state === "error" && <p role="alert" className="text-caption text-brick-700">{file.why}</p>}
						{file.state === "missing" && <p className="text-caption text-ink-600"><code className="font-mono">{startFile}</code> isn&apos;t in this app&apos;s files, so there is nothing to edit here.</p>}
						{file.state === "ok" && !canEditFile && (
							<p className="text-micro text-ink-600">{isPython && !isAdmin
								? "Only admins can change Python steps, because they run on the machines as written. Ask in the chat to have one changed."
								: "This file can't be changed from here."}</p>
						)}
						{file.state === "ok" && isPython && (
							<Suspense fallback={<pre className="h-80 overflow-auto rounded-lg border border-ink-200 p-2.5 font-mono text-micro text-ink-900">{fileText}</pre>}>
								<CodeEditor value={fileText} onChange={setFileText} readOnly={!canEditFile} language="python" ariaLabel={`The code of ${startFile}`} minHeight="20rem" maxHeight="60vh" />
							</Suspense>
						)}
						{file.state === "ok" && !isPython && (
							<StepsCanvas value={fileText} onChange={setFileText} readOnly={!canEditFile} title={`The steps of ${startFile}`} />
						)}
						{file.state === "ok" && file.fresh && <p className="text-micro text-ink-600"><code className="font-mono">{startFile}</code> isn&apos;t in this app&apos;s files yet — draw or paste its steps here (YAML view: the toolbar&apos;s YAML button), and Save creates it.</p>}
						{fileChanged && !(file.state === "ok" && file.fresh) && <p className="text-micro text-ink-600">Changed from the saved file.</p>}
					</div>
				)}
				{draft.kind === "module" && (
					<div className="space-y-2" data-shape-module>
						<p className="text-caption text-ink-700">It measures with the service <code className="font-mono text-ink-900">{draft.module}</code>, called with:</p>
						{!draft.moduleInputs.length && <p className="text-micro text-ink-600">No inputs: the service uses its defaults.</p>}
						{draft.moduleInputs.map((i, k) => (
							<div key={i.name || k}>
								<label htmlFor={`shape-mi-${k}`} className="text-micro font-medium text-ink-700">{i.name}</label>
								<input id={`shape-mi-${k}`} value={i.value} onChange={(e) => set({ moduleInputs: draft.moduleInputs.map((x, j) => (j === k ? { ...x, value: e.target.value } : x)) })}
									className={cn(field, "mt-0.5 font-mono text-micro")} />
							</div>
						))}
						<p className="text-micro text-ink-600">Empty uses the service&apos;s default. A different service is a new workflow (New workflow → Measure with a service).</p>
					</div>
				)}
			</section>

			{/* Data */}
			<section aria-label="Data" className="space-y-2">
				<h3 className="eyebrow">Data</h3>
				<WorkflowDataPicker app={app} entries={spec.dataEntries} value={draft.data} onChange={(ids) => set({ data: ids })} />
			</section>

			{/* Inputs */}
			<section aria-label="Inputs" className="space-y-1.5">
				<h3 className="eyebrow">Inputs</h3>
				<p className="text-micro text-ink-600">What each run is given. A version or a chain stage can set its own value; this is the default.</p>
				{draft.inputs.map((inp, i) => (
					<div key={i} className="flex items-center gap-1.5">
						<input aria-label={`Input ${i + 1} name`} value={inp.name} placeholder="name" onChange={(e) => set({ inputs: draft.inputs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} className={cn(field, "w-36 font-mono text-micro")} />
						<input aria-label={`Input ${i + 1} default`} value={inp.value} placeholder="no default" onChange={(e) => set({ inputs: draft.inputs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} className={cn(field, "flex-1 text-micro")} />
						<button type="button" aria-label={`Remove input ${inp.name || i + 1}`} onClick={() => set({ inputs: draft.inputs.filter((_, j) => j !== i) })} className={cn(iconBtn, "hover:text-brick-700")}><X className="h-3.5 w-3.5" /></button>
					</div>
				))}
				<button type="button" onClick={() => set({ inputs: [...draft.inputs, { name: "", value: "" }] })} className="inline-flex items-center gap-1 text-caption text-ink-700 hover:text-ink-900"><Plus className="h-3.5 w-3.5" />Add an input</button>
			</section>

			{/* Where it runs */}
			<section aria-label="Where it runs" className="space-y-2">
				<h3 className="eyebrow">Where it runs</h3>
				<ComputePicker value={{ site: draft.site || undefined, gpu: draft.gpu || undefined }} onChange={(c) => set({ site: c.site ?? "", gpu: c.gpu ?? "" })}
					inheritedLabel={spec.compute.site ? `App default (${spec.compute.site})` : "App default"} />
				<label className="flex items-center gap-1.5 text-caption">
					<span className="w-24 shrink-0 text-ink-600">Memory cap</span>
					<input aria-label="Memory cap" value={draft.memory} placeholder="default (3Gi)" onChange={(e) => set({ memory: e.target.value })} className={cn(field, "w-28 font-mono text-micro")} />
					<span className="text-micro text-ink-600">for each run, e.g. 512Mi or 2Gi</span>
				</label>
			</section>

			{problems.length > 0 && changed && (
				<ul role="alert" className="space-y-0.5 text-caption text-brick-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
			)}
			<div className="flex items-center gap-2 border-t border-ink-100 pt-3">
				<p className="text-micro text-ink-600">How each run is measured is set under Feedback, below.</p>
				<Button size="sm" variant="secondary" className="ml-auto" onClick={onDone} disabled={saving}>Cancel</Button>
				<Button size="sm" onClick={onSave} disabled={!changed || problems.length > 0 || saving}>{saving ? "Saving…" : "Save"}</Button>
			</div>
		</div>
	);
}
