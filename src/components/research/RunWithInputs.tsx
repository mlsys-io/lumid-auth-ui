// RunWithInputs — what a run of a workflow starts from.
//
// 2026-12-01 Run asked for a workflow's inputs in a pop-up. 2026-12-08 the
// operator, pressing Run on My Serving Lab's GPU check: "where those
// parameters come from? how should I fill in? this is unclear; would rather
// show/set the input parameters of the input node." So Run no longer asks: it
// runs with the values on the workflow's Inputs node (How it's built shows
// them, each with what it is and which step reads it; Edit → Inputs sets them).
// `useRunWithInputs` keeps its shape so both Run buttons stay one call.

import type { ReactNode } from "react";
import { me } from "@/api/me";
import type { SpecWorkflow } from "@/lib/app-spec";
import { readShape, stepsFile } from "@/lib/workflow-shape";
import { kindOf, measurementInputs, readGraphInputs, type WfInput } from "@/lib/workflow-inputs";

type Run = (args: Record<string, string | string[]> | undefined) => Promise<void> | void;

/** What a run of `wf` can set (web data excluded): its steps' inputs, then what
 *  its measurements are called with. Never throws: unreadable → none. */
export async function runnableInputs(app: string, wf: SpecWorkflow): Promise<WfInput[]> {
	const own = await stepInputs(app, wf);
	return [...own, ...measurementInputs(wf.feedback).filter((m) => !own.some((i) => i.name === m.name))];
}

/** A step graph's top-level inputs, or a Python step's own (spec) inputs. */
export async function stepInputs(app: string, wf: SpecWorkflow): Promise<WfInput[]> {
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

/** Run with the Inputs node's values — no pop-up. */
export function useRunWithInputs(_app: string, _wf: SpecWorkflow | null | undefined, _label: string) {
	const start = async (run: Run) => { await run(undefined); };
	const dialog: ReactNode = null;
	return { start, dialog, reading: false };
}
