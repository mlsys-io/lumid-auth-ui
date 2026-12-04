// TrySetups — "Try setups" from a workflow's panel: an experiment on that
// workflow, one setup (version) per value of one input. It defines the
// experiment and nothing else — the runs start when the reader presses "Run
// the N untried versions" in the experiment's panel (manual dispatch).

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { me } from "@/api/me";
import type { AppSpec, SpecWorkflow } from "@/lib/app-spec";
import { humanMetric } from "@/lib/run-answer";
import { wfLabel } from "@/components/research/WorkflowPanel";
import { runnableInputs } from "@/components/research/RunWithInputs";
import { openEditWorkflow } from "@/components/research/new-workflow";
import { readShape, stepsFile } from "@/lib/workflow-shape";
import { experimentChatPrompt, experimentMetricChoices, experimentNeedsData } from "@/lib/variant-form";
import { Button } from "@/components/ui/button";
import { AskChatLink, Field, FormDialog, fieldCls } from "@/components/ui/form-dialog";
import { cn } from "@/lib/utils";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/** The form alone: the workflow panel shows it in place (its "New experiment"
 *  view, with Back), so a panel action never stacks a popup on the panel.
 *
 *  2026-12-03 (operator, trying "should I bring an umbrella in several
 *  cities?"): Vary now lists the inputs the workflow REALLY reads — a step
 *  graph's come from its steps file, as Run asks for them — and says so when
 *  there are none, instead of a free-text box whose value nothing would read
 *  (every setup would have run the same). A step graph needs no data (the
 *  scheduler waives it). Judged on offers the numbers the last run reported.
 *  And the chat can do it: draft the input first if needed, then propose. */
export function TrySetupsBody({ app, wf, spec, onCreated }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; onCreated: (experimentId: string) => void;
}) {
	// The inputs a run can set (null while reading the steps file).
	const [inputs, setInputs] = useState<string[] | null>(null);
	useEffect(() => {
		let live = true;
		setInputs(null);
		runnableInputs(app, wf).then((ins) => { if (live) setInputs(ins.map((i) => i.name)); }).catch(() => { if (live) setInputs(Object.keys(wf.inputs)); });
		return () => { live = false; };
	}, [app, wf]);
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
	const [question, setQuestion] = useState("");
	const [input, setInput] = useState("");
	useEffect(() => { if (inputs && !inputs.includes(input)) setInput(inputs[0] ?? ""); }, [inputs]); // eslint-disable-line react-hooks/exhaustive-deps
	const [values, setValues] = useState("");
	const [metric, setMetric] = useState("");
	useEffect(() => { if (!metric && metrics[0]) setMetric(metrics[0].name); }, [metrics]); // eslint-disable-line react-hooks/exhaustive-deps
	const [busy, setBusy] = useState(false);
	const needsData = experimentNeedsData(readShape(wf).kind);
	const data = wf.data[0] || (needsData ? spec.data[0] : "") || "";
	const vals = values.split(",").map((v) => v.trim()).filter(Boolean);
	const better = metrics.find((m) => m.name === metric)?.better ?? "higher";
	const noInputs = inputs !== null && inputs.length === 0;
	const ready = !!input && !!inputs?.includes(input) && vals.length >= 2 && !!metric && (!needsData || !!data);
	const askChat = () => window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
		prompt: experimentChatPrompt({ app, workflow: wf.id, label: wfLabel(wf), inputs: inputs ?? [], question, vary: input, values: vals, metric, stepsFile: stepsFile(readShape(wf)) }),
		context: { app, workflow: wf.id },
	} }));
	const create = async () => {
		setBusy(true);
		const id = slug(`${wf.id}_${input}_${Date.now().toString(36).slice(-4)}`);
		try {
			await me.upsertExperiment(app, {
				id, loop: wf.id, kind: "arms",
				description: question.trim() || `Which ${input} works best for ${wfLabel(wf)}?`,
				metric: { name: metric, higher_is_better: better !== "lower" },
				...(data ? { dataset_id: data } : {}),
				arms: vals.map((v) => ({ id: slug(`${input}_${v}`) || v, [input]: v, description: `${input} = ${v}` })),
			} as Parameters<typeof me.upsertExperiment>[1]);
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["experiments"] } }));
			toast.success(`${vals.length} setups ready`, { description: "Nothing has run yet — press “Run the untried versions” when you're ready." });
			onCreated(id);
		} catch (e) {
			toast.error("Couldn't set up the experiment", { description: String((e as Error).message || e) });
		} finally { setBusy(false); }
	};
	return (
		<div className="space-y-4">
			<p className="text-caption text-ink-700">Same workflow, different settings: one setup per value. They're compared on one metric.</p>
			<Field label="The question" optional htmlFor="ts-q">
				<input id="ts-q" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={`Which ${input || "setting"} works best?`} className={fieldCls} />
			</Field>
			{inputs === null ? (
				<div className="h-16 rounded-lg lumen-skeleton" role="status" aria-label="Reading its inputs" />
			) : noInputs ? (
				// Nothing to vary: say so, and offer the two ways to fix it.
				<div className="space-y-2 rounded-lg border border-ember-200 bg-ember-50 px-3 py-2.5" data-no-inputs>
					<p className="text-caption text-ink-800">{wfLabel(wf)} has no inputs, so every setup would run exactly the same. Make the setting you want to try an input first (a city, a model, a threshold) — then come back here.</p>
					<div className="flex flex-wrap items-center gap-3">
						<Button size="sm" variant="secondary" onClick={() => openEditWorkflow(app, wf.id, "inputs")}>Add an input…</Button>
						<AskChatLink onClick={askChat}>or ask the chat to add it and set up the experiment</AskChatLink>
					</div>
				</div>
			) : (
				<>
					<div className="grid grid-cols-2 gap-3">
						<Field label="Vary" htmlFor="ts-vary">
							<select id="ts-vary" value={input} onChange={(e) => setInput(e.target.value)} className={fieldCls}>
								{inputs.map((k) => <option key={k} value={k}>{k}</option>)}
							</select>
						</Field>
						<Field label="Judged on" htmlFor="ts-metric" hint={metrics.length ? undefined : "It has reported no numbers yet — run it once, or type the name of one it returns."}>
							<input id="ts-metric" list="ts-metrics" value={metric} onChange={(e) => setMetric(e.target.value.trim())} placeholder="a number its runs report" className={cn(fieldCls, "font-mono")} />
							<datalist id="ts-metrics">
								{metrics.map((m) => <option key={m.name} value={m.name}>{humanMetric(m.name).label} — {m.from === "feedback" ? `${m.better} is better` : "from its last run"}</option>)}
							</datalist>
						</Field>
					</div>
					<Field label="Values" htmlFor="ts-values" hint="Separated by commas — two or more.">
						<input id="ts-values" value={values} onChange={(e) => setValues(e.target.value)} placeholder="e.g. 8, 16, 32" className={cn(fieldCls, "font-mono")} />
					</Field>
					{needsData && !data && <p className="text-caption text-ember-700">This workflow names no data to run on — add it in its definition first.</p>}
				</>
			)}
			<div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
				{!noInputs && <AskChatLink onClick={askChat}>or describe it in chat</AskChatLink>}
				<span className="ml-auto text-caption text-ink-600">{vals.length >= 2 ? `${vals.length} setups${data ? ` on ${data}` : ""}` : noInputs ? "" : "Two values or more"}</span>
				{!noInputs && <Button variant="accent" size="sm" onClick={create} disabled={!ready || busy}>{busy ? "Setting up…" : "Set up the experiment"}</Button>}
			</div>
		</div>
	);
}

/** The pop-up form, for a caller with no panel to show it in (the one form format). */
export default function TrySetups({ app, wf, spec, onClose, onCreated }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; onClose: () => void; onCreated: (experimentId: string) => void;
}) {
	return (
		<FormDialog size="sm" label="Try setups" title="Try setups" description={wfLabel(wf)} onClose={onClose}>
			<TrySetupsBody app={app} wf={wf} spec={spec} onCreated={onCreated} />
		</FormDialog>
	);
}
