// TrySetups — "New experiment" (once "Try setups") from a workflow's panel: an experiment on that
// workflow, one setup (version) per value of one input — or, with "And across",
// one per combination of two (a grid, 2026-12-14). It defines the experiment and
// nothing else — the runs start when the reader presses "Run the N untried
// versions" in the experiment's panel (manual dispatch).

import { useAppWords } from "@/hooks/useAppWords";
import { valueProblem } from "@/lib/form-checks";
import { uniqueMetricLabels } from "@/lib/compare-sides";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { me } from "@/api/me";
import type { AppSpec, SpecWorkflow } from "@/lib/app-spec";
import { chainStages } from "@/lib/app-spec";
import { humanMetric } from "@/lib/run-answer";
import { wfLabel } from "@/components/research/WorkflowPanel";
import { runnableInputs } from "@/components/research/RunWithInputs";
import { openEditWorkflow } from "@/components/research/new-workflow";
import { readShape, stepsFile } from "@/lib/workflow-shape";
import { experimentChatPrompt, experimentMetricChoices, experimentNeedsData } from "@/lib/variant-form";
import { measureServices, type MeasureService } from "@/lib/measure-service";
import { defaultJudgedOn, experimentId, experimentNameWords, setupArms, setupChoices, setupGridArms, setupQuestion } from "@/lib/setups";
import { gridAsksWords, gridWarning } from "@/lib/setup-grid";
import { retryRead } from "@/lib/retry-read";
import { capsFromApi, defaultPicks, GPU_MEMORY_CAP, estimateWords, isGpuChoice, refusedVersions, refusedWords, withFleetValues } from "@/lib/gpu-check";
import type { ComputeCapacity } from "@/lib/compute";
import type { ServiceSummary } from "@/lib/service-line";
import { plainCause } from "@/lib/activity";
import { Button } from "@/components/ui/button";
import { AskChatLink, Field, FormDialog, fieldCls } from "@/components/ui/form-dialog";
import { cn } from "@/lib/utils";

/** The form alone: the workflow panel shows it in place (its "New experiment"
 *  view, with Back), so a panel action never stacks a popup on the panel.
 *
 *  2026-12-03 (operator, trying "should I bring an umbrella in several
 *  cities?"): the choices are the inputs the workflow REALLY reads — a step
 *  graph's come from its steps file, as Run asks for them — and it says so when
 *  there are none. A step graph needs no data (the scheduler waives it).
 *
 *  2026-12-06 (operator: "this setup is still too complex, not user
 *  friendly" → "1+2"): one question — "Compare" — over the settings in words.
 *  A service the workflow is measured with lists its knobs (identity #268);
 *  they come first, with suggested values as chips, and a knob inside an
 *  object input (the simulator's `overrides`) is written as that object, never
 *  as `path=value` text the service refuses. The question is written for you;
 *  "Judged on" is the workflow's goal, in words, with Change. */
export function TrySetupsBody({ app, wf, spec, onCreated }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; onCreated: (experimentId: string) => void;
}) {
	const L = useAppWords(app);
	// The inputs a run can set (null while reading the steps file).
	const [inputs, setInputs] = useState<string[] | null>(null);
	useEffect(() => {
		let live = true;
		setInputs(null);
		runnableInputs(app, wf).then((ins) => { if (live) setInputs(ins.map((i) => i.name)); }).catch(() => { if (live) setInputs(Object.keys(wf.inputs)); });
		return () => { live = false; };
	}, [app, wf]);
	// The services it is measured with, for their knobs (none → [] at once).
	const measured = wf.feedback.some((f) => !!f.module?.trim());
	const [services, setServices] = useState<MeasureService[] | null>(measured ? null : []);
	useEffect(() => {
		if (!measured) { setServices([]); return; }
		let live = true;
		setServices(null);
		// A read that fails is tried again before the form gives up on the services' settings (Xinyi 4: one failure
		// left only the GPU the fleet reported and no memory-share setting until the page was reloaded).
		retryRead(() => me.moduleInstruments(app, { public: true }), () => live)
			.then((r) => { if (live) setServices(measureServices(app, r.instruments)); })
			.catch(() => { if (live) setServices([]); });
		return () => { live = false; };
	}, [app, measured]);
	// The numbers its newest finished run reported.
	const [lastRun, setLastRun] = useState<Record<string, unknown> | null>(null);
	useEffect(() => {
		let live = true;
		me.cyclesList(app, wf.id, 5).then(async (r) => {
			const done = (r.cycles || []).find((c) => !c.running && c.ok);
			if (!done) return;
			const d = await me.cycleDetail(app, wf.id, done.ts);
			if (live) setLastRun((d.summary?.metrics as Record<string, unknown> | undefined) ?? null);
		}).catch(() => {});
		return () => { live = false; };
	}, [app, wf.id]);
	const declared = useMemo(() => {
		const out = wf.feedback.flatMap((f) => f.metrics.map((m) => ({ name: m.name, better: m.better })));
		if (!out.length && wf.primary) out.push({ name: wf.primary, better: "higher" as const });
		return out;
	}, [wf]);
	const metrics = useMemo(() => experimentMetricChoices(declared, lastRun), [declared, lastRun]);
	const metricLabels = useMemo(() => uniqueMetricLabels(metrics.map((m) => m.name)), [metrics]);
	// Every GPU and site the fleet lists (not only the service's declared few), and the service's own line for a time estimate.
	const [cap, setCap] = useState<ComputeCapacity[] | null>(null);
	const [caps, setCaps] = useState<Record<string, number>>(GPU_MEMORY_CAP);
	const [lines, setLines] = useState<ServiceSummary[] | null>(null);
	useEffect(() => {
		let live = true;
		retryRead(() => me.computeSummary(), () => live).then((r) => { if (live) setCap(r.capacity ?? null); }).catch(() => {});
		retryRead(() => me.measureGpus(), () => live).then((r) => { if (live) setCaps(capsFromApi(r.gpus)); }).catch(() => {});
		me.services().then((r) => { if (live) setLines([...(r.apps ?? []), ...(r.platform ?? [])]); }).catch(() => {});
		return () => { live = false; };
	}, []);
	const choices = useMemo(() => (inputs && services ? withFleetValues(setupChoices(wf.feedback, services, inputs, chainStages(wf.steps)), cap) : null), [wf.feedback, wf.steps, services, inputs, cap]);
	const [key, setKey] = useState("");
	const choice = choices?.find((c) => c.key === key);
	const defaultPicksOf = (k: string) => { const c = choices?.find((x) => x.key === k); return c ? defaultPicks(c, cap) : []; };
	// A new choice starts with its suggested values picked.
	const [picked, setPicked] = useState<string[]>([]);
	const pick = (k: string) => { setKey(k); setPicked(defaultPicksOf(k)); setAdding(""); setBad(null); if (k === key2) pick2(""); };
	// A second setting makes a grid: one version per combination (2026-12-14, operator: "so as GPU runs, at least
	// covering 2d parameters" — the goal landscape draws a surface only over a grid of two settings).
	const [key2, setKey2] = useState("");
	const choice2 = key2 ? choices?.find((c) => c.key === key2 && c.key !== key) : undefined;
	const [picked2, setPicked2] = useState<string[]>([]);
	const [adding2, setAdding2] = useState("");
	function pick2(k: string) { setKey2(k); setPicked2(defaultPicksOf(k)); setAdding2(""); setBad2(null); }
	const [bad2, setBad2] = useState<string | null>(null);
	const addValue2 = () => {
		const parts = adding2.split(",").map((v) => v.trim()).filter(Boolean);
		// A value the setting can't take is said, not added (R15 bug 9).
		const problem = choice2 ? parts.map((v) => valueProblem(choice2.title, choice2.values, choice2.about, v, choice2.rule)).find(Boolean) ?? null : null;
		setBad2(problem);
		if (problem) return;
		if (parts.length) setPicked2((p) => [...p, ...parts.filter((v) => !p.includes(v))]);
		setAdding2("");
	};
	const toggle2 = (v: string) => setPicked2((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]));
	useEffect(() => { if (choices && !choices.some((c) => c.key === key) && choices[0]) pick(choices[0].key); }, [choices]); // eslint-disable-line react-hooks/exhaustive-deps
	const [adding, setAdding] = useState("");
	const [bad, setBad] = useState<string | null>(null);
	const addValue = () => {
		const parts = adding.split(",").map((v) => v.trim()).filter(Boolean);
		// A value the setting can't take is said, not added (R15 bug 9): abc and 999 for "1 to 64".
		const problem = choice ? parts.map((v) => valueProblem(choice.title, choice.values, choice.about, v, choice.rule)).find(Boolean) ?? null : null;
		setBad(problem);
		if (problem) return;
		if (parts.length) setPicked((p) => [...p, ...parts.filter((v) => !p.includes(v))]);
		setAdding("");
	};
	const toggle = (v: string) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]));
	const [metric, setMetric] = useState("");
	const [changingMetric, setChangingMetric] = useState(false);
	useEffect(() => {
		if (metric) return;
		const want = defaultJudgedOn(wf.goal?.metric, wf.feedback);
		const m = metrics.find((x) => x.name === want) ?? metrics[0];
		if (m) setMetric(m.name); else if (want) setMetric(want);
	}, [metrics]); // eslint-disable-line react-hooks/exhaustive-deps
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const shape = readShape(wf);
	const needsData = experimentNeedsData(shape.kind, shape.kind === "chain" ? shape.stages : []);
	const data = wf.data[0] || (needsData ? spec.data[0] : "") || "";
	const better = metrics.find((m) => m.name === metric)?.better ?? (wf.goal?.metric === metric ? wf.goal?.better : undefined) ?? "higher";
	const noInputs = choices !== null && choices.length === 0;
	const grid = !!choice && !!choice2;
	const allArms = choice ? (choice2 ? setupGridArms(choice, picked, choice2, picked2) : setupArms(choice, picked)) : [];
	// Versions the chosen GPU would refuse (GB10: at most 0.5 memory use), flagged before saving; "Leave them out" drops them.
	const [excluded, setExcluded] = useState<string[]>([]);
	useEffect(() => { setExcluded([]); }, [key, key2, picked.join("\u0001"), picked2.join("\u0001")]);
	const fixedGpu = String(wf.feedback.flatMap((f) => Object.entries(f.inputs ?? {})).find(([k]) => /^gpu$/i.test(k))?.[1] ?? "");
	const refused = refusedVersions(allArms, fixedGpu, caps);
	const arms = allArms.filter((a) => !excluded.includes(a.id));
	const isGpuExperiment = !!choices?.some(isGpuChoice) || !!fixedGpu;
	const lineService = lines?.find((l) => wf.feedback.some((f) => { const m = f.module?.trim(); return !!m && (l.id === m || l.id.endsWith(`.${m.slice(m.lastIndexOf(".") + 1)}`)); }));
	const estimate = isGpuExperiment ? estimateWords(lineService, arms.length) : null;
	const question = choice && metric ? setupQuestion(choice.title, metric, better, choice2?.title) : "";
	// A grid needs two values on each setting, or it is one setting with the other fixed.
	const gridShort = grid && (new Set(picked.map((v) => v.trim()).filter(Boolean)).size < 2 || new Set(picked2.map((v) => v.trim()).filter(Boolean)).size < 2);
	const ready = !!choice && arms.length >= 2 && !gridShort && !!metric && (!needsData || !!data);
	const extra = choice ? picked.filter((v) => !choice.values.includes(v)) : [];
	const extra2 = choice2 ? picked2.filter((v) => !choice2.values.includes(v)) : [];
	const tooMany = grid ? gridWarning(arms.length) : null;
	const askChat = () => window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
		prompt: experimentChatPrompt({ app, workflow: wf.id, label: wfLabel(wf), inputs: inputs ?? [], question, vary: choice?.key, values: picked, metric, stepsFile: stepsFile(readShape(wf)) }),
		context: { app, workflow: wf.id },
	} }));
	const create = async () => {
		if (!choice) return;
		setBusy(true);
		try {
			// The id is the name on screen: the reader's, else the workflow and what it varies; a number only if taken.
			const taken = await me.experiments(app).then((r) => (r.experiments || []).map((e) => e.id)).catch(() => [] as string[]);
			const id = experimentId({ name, workflow: wf.id, settings: [choice.path ?? choice.input, ...(choice2 ? [choice2.path ?? choice2.input] : [])], taken });
			await me.upsertExperiment(app, {
				id, loop: wf.id, kind: "arms",
				description: question || `Which ${choice.title.toLowerCase()} works best for ${wfLabel(wf)}?`,
				metric: { name: metric, higher_is_better: better !== "lower" },
				...(data ? { dataset_id: data } : {}),
				arms,
			} as Parameters<typeof me.upsertExperiment>[1]);
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["experiments"] } }));
			toast.success(`${arms.length} ${L.many("version")} ready`, { description: `Nothing has run yet. Press “Run the ${arms.length} untried ${L.many("version")}” when you're ready.` });
			onCreated(id);
		} catch (e) {
			toast.error(`Couldn't set up the ${L.one("experiment")}`, { description: plainCause(String((e as Error).message || e)) });
		} finally { setBusy(false); }
	};
	const chip = (v: string, on: boolean, flip: (v: string) => void = toggle) => (
		<button key={v} type="button" aria-pressed={on} onClick={() => flip(v)} data-value={v}
			className={cn("rounded-lg border px-2.5 py-1 font-mono text-caption transition-colors",
				on ? "border-ink-800 bg-ink-800 text-white" : "border-ink-200 bg-card text-ink-700 hover:border-ink-400 hover:text-ink-900")}>{v}</button>
	);
	const metricWords = metric ? humanMetric(metric).label : "";
	return (
		<div className="space-y-4">
			{choices === null ? (
				<div className="h-16 rounded-lg lumen-skeleton" role="status" aria-label="Reading what it can change" />
			) : noInputs ? (
				// Nothing to vary: say so, and offer the two ways to fix it.
				<div className="space-y-2 rounded-lg border border-ember-200 bg-ember-50 px-3 py-2.5" data-no-inputs>
					<p className="text-caption text-ink-800">{wfLabel(wf)} has no inputs, so every {L.one("version")} would run exactly the same. Make the setting you want to try an input first (a city, a model, a threshold) — then come back here.</p>
					<div className="flex flex-wrap items-center gap-3">
						<Button size="sm" variant="secondary" onClick={() => openEditWorkflow(app, wf.id, "inputs")}>Add an input…</Button>
						<AskChatLink onClick={askChat}>or ask the chat to add it and set up the {L.one("experiment")}</AskChatLink>
					</div>
				</div>
			) : (
				<>
					<Field label="Compare" htmlFor="ts-vary" hint={choice?.about}>
						<select id="ts-vary" value={key} onChange={(e) => pick(e.target.value)} className={fieldCls}>
							{choices.map((c) => <option key={c.key} value={c.key}>{c.label ?? c.title}</option>)}
						</select>
					</Field>
					<Field label="Values to try" htmlFor="ts-values" hint={choice?.values.length ? "Pick two or more, or add your own." : "Add two or more."}>
						<div className="space-y-2">
							{(choice?.values.length || extra.length) ? (
								<div className="flex flex-wrap gap-1.5" data-values>
									{choice?.values.map((v) => chip(v, picked.includes(v)))}
									{extra.map((v) => chip(v, true))}
								</div>
							) : null}
							<div className="flex gap-2">
								<input id="ts-values" value={adding} onChange={(e) => { setAdding(e.target.value); setBad(null); }} aria-invalid={!!bad}
									onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addValue(); } }}
									onBlur={addValue}
									placeholder={choice?.values.length ? "Another value" : "e.g. 8, 16, 32"} className={cn(fieldCls, "font-mono")} />
								<Button size="sm" variant="secondary" onClick={addValue} disabled={!adding.trim()}>Add</Button>
							</div>
							{bad && <p className="text-caption text-brick-700" role="alert" data-value-problem>{bad}</p>}
						</div>
					</Field>
					<Field label="And across" htmlFor="ts-vary2" hint={choice2 ? choice2.about ?? `One ${L.one("version")} per combination of the two settings' values.` : `A second setting makes a grid: one ${L.one("version")} per combination.`}>
						<select id="ts-vary2" value={choice2 ? key2 : ""} onChange={(e) => pick2(e.target.value)} className={fieldCls} data-grid-setting>
							<option value="">nothing else</option>
							{choices.filter((c) => c.key !== key).map((c) => <option key={c.key} value={c.key}>{c.label ?? c.title}</option>)}
						</select>
					</Field>
					{choice2 && (
						<Field label={`${choice2.title} values`} htmlFor="ts-values2" hint={choice2.values.length ? "Pick two or more, or add your own." : "Add two or more."}>
							<div className="space-y-2">
								{(choice2.values.length || extra2.length) ? (
									<div className="flex flex-wrap gap-1.5" data-values2>
										{choice2.values.map((v) => chip(v, picked2.includes(v), toggle2))}
										{extra2.map((v) => chip(v, true, toggle2))}
									</div>
								) : null}
								<div className="flex gap-2">
									<input id="ts-values2" value={adding2} onChange={(e) => { setAdding2(e.target.value); setBad2(null); }} aria-invalid={!!bad2}
										onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addValue2(); } }}
										onBlur={addValue2}
										placeholder={choice2.values.length ? "Another value" : "e.g. 8, 16, 32"} className={cn(fieldCls, "font-mono")} />
									<Button size="sm" variant="secondary" onClick={addValue2} disabled={!adding2.trim()}>Add</Button>
								</div>
								{bad2 && <p className="text-caption text-brick-700" role="alert">{bad2}</p>}
							</div>
						</Field>
					)}
					<div className="space-y-1.5" data-judged-on>
						{!changingMetric && metric ? (
							<p className="text-meta text-ink-800">
								<span className="font-medium">Judged on</span> {metricWords} — {better === "lower" ? "lower" : "higher"} is better.{" "}
								<button type="button" onClick={() => setChangingMetric(true)} className="text-caption text-ink-600 underline underline-offset-2 hover:text-ink-900">Change</button>
							</p>
						) : metrics.length ? (
							<Field label="Judged on" htmlFor="ts-metric">
								<select id="ts-metric" value={metric} onChange={(e) => { setMetric(e.target.value); setChangingMetric(false); }} className={fieldCls}>
									{!metrics.some((m) => m.name === metric) && <option value="">Pick a number…</option>}
									{metrics.map((m) => <option key={m.name} value={m.name}>{metricLabels[m.name] ?? humanMetric(m.name).label} — {m.from === "feedback" ? `${m.better} is better` : `from its last ${L.one("run")}`}</option>)}
								</select>
							</Field>
						) : (
							<Field label="Judged on" htmlFor="ts-metric" hint="It has reported no numbers yet — run it once, or type the name of one it returns.">
								<input id="ts-metric" value={metric} onChange={(e) => setMetric(e.target.value.trim())} placeholder={`a number its ${L.many("run")} report`} className={cn(fieldCls, "font-mono")} />
							</Field>
						)}
					</div>
					<Field label="Name" optional htmlFor="ts-name" hint={name.trim() ? `Shown as “${experimentNameWords(experimentId({ name, workflow: wf.id, settings: [] }))}”.` : `Leave it empty and the name says the ${L.one("workflow")} and what it changes.`}>
						<input id="ts-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Max concurrency on GB10" className={fieldCls} />
					</Field>
					{question && arms.length >= 2 && (
						<p className="rounded-lg bg-ink-50 px-3 py-2 text-caption text-ink-700" data-question>
							Asks: <span className="text-ink-900">{question}</span> — {arms.length} {L.many("version")}: {grid
								? gridAsksWords({ title: choice!.title, values: [...new Set(picked.map((v) => v.trim()).filter(Boolean))] }, { title: choice2!.title, values: [...new Set(picked2.map((v) => v.trim()).filter(Boolean))] })
								: arms.map((a) => a.description.split(" = ").pop()).join(" · ")}
						</p>
					)}
					{refused.length > 0 && arms.length > 0 && refused.some((r) => !excluded.includes(r.id)) && (
						<p className="rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ember-700" data-gpu-refused>
							{refusedWords(refused)}{" "}
							<button type="button" className="font-medium underline underline-offset-2" onClick={() => setExcluded(refused.map((r) => r.id))}>Leave them out</button>
						</p>
					)}
					{excluded.length > 0 && <p className="text-caption text-ink-600" data-gpu-left-out>{L.n(excluded.length, "version")} left out because the GPU would refuse {excluded.length === 1 ? "it" : "them"}.</p>}
					{estimate && arms.length >= 2 && <p className="text-caption text-ink-700" data-gpu-estimate>Expect: {estimate}.</p>}
					{tooMany && <p className="rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ember-700" data-grid-warning>{tooMany}</p>}
					{needsData && !data && <p className="text-caption text-ember-700">This {L.one("workflow")} names no data to run on — add it in its definition first.</p>}
				</>
			)}
			<div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
				{!noInputs && <AskChatLink onClick={askChat}>or describe it in chat</AskChatLink>}
				<span className="ml-auto text-caption text-ink-600">{gridShort ? "Two values or more on each" : arms.length >= 2 ? `${arms.length} ${L.many("version")}${data ? ` on ${data}` : ""}${isGpuExperiment ? ` · each a real GPU ${L.one("run")}` : ""}` : noInputs ? "" : "Two values or more"}</span>
				{!noInputs && <Button variant="accent" size="sm" onClick={create} disabled={!ready || busy}>{busy ? "Setting up…" : `Set up the ${L.one("experiment")}`}</Button>}
			</div>
		</div>
	);
}

/** The pop-up form, for a caller with no panel to show it in (the one form format). */
export default function TrySetups({ app, wf, spec, onClose, onCreated }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; onClose: () => void; onCreated: (experimentId: string) => void;
}) {
	const L = useAppWords(app);
	return (
		<FormDialog size="sm" label={`New ${L.one("experiment")}`} title={`New ${L.one("experiment")}`} description={wfLabel(wf)} onClose={onClose}>
			<TrySetupsBody app={app} wf={wf} spec={spec} onCreated={onCreated} />
		</FormDialog>
	);
}
