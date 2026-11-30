// TrySetups — "Try setups" from a workflow's panel: an experiment on that
// workflow, one setup (version) per value of one input. It defines the
// experiment and nothing else — the runs start when the reader presses "Run
// the N untried versions" in the experiment's panel (manual dispatch).

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { me } from "@/api/me";
import type { AppSpec, SpecWorkflow } from "@/lib/app-spec";
import { humanMetric } from "@/lib/run-answer";
import { wfLabel } from "@/components/research/WorkflowPanel";
import { Button } from "@/components/ui/button";
import { Field, FormDialog, fieldCls } from "@/components/ui/form-dialog";
import { cn } from "@/lib/utils";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/** The form alone: the workflow panel shows it in place (its "New experiment"
 *  view, with Back), so a panel action never stacks a popup on the panel. */
export function TrySetupsBody({ app, wf, spec, onCreated }: {
	app: string; wf: SpecWorkflow; spec: AppSpec; onCreated: (experimentId: string) => void;
}) {
	const inputs = Object.keys(wf.inputs);
	const metrics = useMemo(() => {
		const out = wf.feedback.flatMap((f) => f.metrics.map((m) => ({ name: m.name, better: m.better })));
		if (!out.length && wf.primary) out.push({ name: wf.primary, better: "higher" });
		return out;
	}, [wf]);
	const [question, setQuestion] = useState("");
	const [input, setInput] = useState(inputs[0] ?? "");
	const [values, setValues] = useState("");
	const [metric, setMetric] = useState(metrics[0]?.name ?? "");
	const [busy, setBusy] = useState(false);
	const data = wf.data[0] || spec.data[0] || "";
	const vals = values.split(",").map((v) => v.trim()).filter(Boolean);
	const better = metrics.find((m) => m.name === metric)?.better ?? "higher";
	const ready = !!input && vals.length >= 2 && !!metric && !!data;
	const create = async () => {
		setBusy(true);
		const id = slug(`${wf.id}_${input}_${Date.now().toString(36).slice(-4)}`);
		try {
			await me.upsertExperiment(app, {
				id, loop: wf.id, kind: "arms",
				description: question.trim() || `Which ${input} works best for ${wfLabel(wf)}?`,
				metric: { name: metric, higher_is_better: better !== "lower" },
				dataset_id: data,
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
			<div className="grid grid-cols-2 gap-3">
				<Field label="Vary" htmlFor="ts-vary">
					{inputs.length ? (
						<select id="ts-vary" value={input} onChange={(e) => setInput(e.target.value)} className={fieldCls}>
							{inputs.map((k) => <option key={k} value={k}>{k}</option>)}
						</select>
					) : (
						<input id="ts-vary" value={input} onChange={(e) => setInput(e.target.value.trim())} placeholder="an input name" className={cn(fieldCls, "font-mono")} />
					)}
				</Field>
				<Field label="Judged on" htmlFor="ts-metric">
					{metrics.length ? (
						<select id="ts-metric" value={metric} onChange={(e) => setMetric(e.target.value)} className={fieldCls}>
							{metrics.map((m) => <option key={m.name} value={m.name}>{humanMetric(m.name).label} ({m.better} is better)</option>)}
						</select>
					) : (
						<input id="ts-metric" value={metric} onChange={(e) => setMetric(e.target.value.trim())} placeholder="a metric name" className={cn(fieldCls, "font-mono")} />
					)}
				</Field>
			</div>
			<Field label="Values" htmlFor="ts-values" hint="Separated by commas — two or more.">
				<input id="ts-values" value={values} onChange={(e) => setValues(e.target.value)} placeholder="e.g. 8, 16, 32" className={cn(fieldCls, "font-mono")} />
			</Field>
			{!data && <p className="text-caption text-ember-700">This workflow names no data to run on — add it in its definition first.</p>}
			<div className="flex items-center gap-2 border-t border-ink-100 pt-3">
				<span className="text-caption text-ink-600">{vals.length ? `${vals.length} setups on ${data || "—"}` : "Two values or more"}</span>
				<Button variant="accent" size="sm" className="ml-auto" onClick={create} disabled={!ready || busy}>{busy ? "Setting up…" : "Set up the experiment"}</Button>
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
