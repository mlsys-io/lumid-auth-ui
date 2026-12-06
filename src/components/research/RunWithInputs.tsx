// RunWithInputs — Run asks for a workflow's inputs (2026-12-01, operator: "need
// a better way to identify, specify inputs").
//
// useRunWithInputs(app, wf).start(run): reads what a run of `wf` can set — a
// step graph's top-level inputs (web data excluded: lum.id fetches it), or a
// Python workflow's own inputs — and, when there are any, opens a form filled
// with their defaults (or this tab's last values for the workflow). Nothing to
// set → runs straight away, as before.

import { useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import { me } from "@/api/me";
import type { SpecWorkflow } from "@/lib/app-spec";
import { readShape, stepsFile } from "@/lib/workflow-shape";
import { kindOf, measurementInputs, readGraphInputs, runArgs, type WfInput } from "@/lib/workflow-inputs";
import { Field, FormDialog, FormFooter, fieldCls } from "@/components/ui/form-dialog";
import { cn } from "@/lib/utils";

type Run = (args: Record<string, string | string[]> | undefined) => Promise<void> | void;

const lastKey = (app: string, wf: string) => `lumid:run-inputs:${app}:${wf}`;

/** What a run of `wf` can set (web data excluded): its steps' inputs, then what
 *  its measurements are called with. Never throws: unreadable → none. */
export async function runnableInputs(app: string, wf: SpecWorkflow): Promise<WfInput[]> {
	const own = await stepInputs(app, wf);
	return [...own, ...measurementInputs(wf.feedback).filter((m) => !own.some((i) => i.name === m.name))];
}

async function stepInputs(app: string, wf: SpecWorkflow): Promise<WfInput[]> {
	const shape = readShape(wf);
	if (shape.kind === "dag") {
		const path = stepsFile(shape);
		if (!path) return [];
		try {
			const f = await me.appFile(app, path);
			return readGraphInputs(f.content).filter((i) => i.kind !== "web");
		} catch { return []; }
	}
	if (shape.kind === "python") {
		return Object.entries(wf.inputs ?? {}).map(([name, v]) => {
			const rows = Array.isArray(v) ? v.map(String) : [v == null ? "" : String(v)];
			const kind = kindOf(rows);
			return { name, kind: kind === "web" ? "text" : kind, value: kind === "list" ? rows.join("\n") : rows[0] ?? "" };
		});
	}
	return [];
}

export function useRunWithInputs(app: string, wf: SpecWorkflow | null | undefined, label: string) {
	const [ask, setAsk] = useState<{ inputs: WfInput[]; run: Run } | null>(null);
	const [busy, setBusy] = useState(false);
	const [reading, setReading] = useState(false);

	const start = async (run: Run) => {
		if (!wf) { await run(undefined); return; }
		setReading(true);
		const inputs = await runnableInputs(app, wf).finally(() => setReading(false));
		if (!inputs.length) { await run(undefined); return; }
		// This tab's last values for this workflow, over the defaults.
		let last: Record<string, string> = {};
		try { last = JSON.parse(sessionStorage.getItem(lastKey(app, wf.id)) || "{}"); } catch { /* none */ }
		setAsk({ inputs: inputs.map((i) => (i.name in last ? { ...i, value: last[i.name] } : i)), run });
	};

	const dialog: ReactNode = ask ? (
		<RunInputsDialog label={label} inputs={ask.inputs} busy={busy}
			onClose={() => setAsk(null)}
			onRun={async (vals) => {
				setBusy(true);
				try {
					try { if (wf) sessionStorage.setItem(lastKey(app, wf.id), JSON.stringify(Object.fromEntries(vals.map((v) => [v.name, v.value])))); } catch { /* storage off */ }
					await ask.run(runArgs(vals));
					setAsk(null);
				} finally { setBusy(false); }
			}} />
	) : null;

	return { start, dialog, reading };
}

function RunInputsDialog({ label, inputs, busy, onClose, onRun }: {
	label: string; inputs: WfInput[]; busy: boolean; onClose: () => void; onRun: (vals: WfInput[]) => void;
}) {
	const [vals, setVals] = useState(inputs);
	const set = (i: number, value: string) => setVals((vs) => vs.map((v, j) => (j === i ? { ...v, value } : v)));
	return (
		<FormDialog title={`Run ${label}`} description="With these inputs. Each field starts at the workflow's default." label="Run with inputs"
			busy={busy} onClose={onClose} onSubmit={() => onRun(vals)}
			footer={<FormFooter busy={busy} onCancel={onClose} action="Run" busyAction="Starting…" actionIcon={<Play className="h-3.5 w-3.5" />} submit />}>
			<div className="space-y-3" data-run-inputs>
				{vals.map((v, i) => (
					<Field key={v.name} label={<span className="font-mono">{v.name}</span>} htmlFor={`run-in-${v.name}`}
						hint={v.kind === "list" ? "One value per line — the run does each." : v.kind === "number" ? "A number." : undefined}>
						{v.kind === "list" ? (
							<textarea id={`run-in-${v.name}`} value={v.value} onChange={(e) => set(i, e.target.value)} rows={Math.min(6, Math.max(2, v.value.split("\n").length))} className={cn(fieldCls, "font-mono")} />
						) : (
							<input id={`run-in-${v.name}`} value={v.value} onChange={(e) => set(i, e.target.value)} inputMode={v.kind === "number" ? "decimal" : undefined} className={fieldCls} autoFocus={i === 0} />
						)}
					</Field>
				))}
			</div>
		</FormDialog>
	);
}
