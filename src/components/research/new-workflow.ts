// new-workflow — how any place asks the research home to open "New workflow".
//
// The sheet (WorkflowSheet) is mounted by the app's research home. Everything
// else asks for it:
//   - inside the home (its header, the empty state): openNewWorkflow(app), a
//     window CustomEvent `studio:new-workflow` with {app};
//   - from elsewhere (the sidebar, the workflow switcher, the old
//     /studio/a/:app/manage?new=1): go to newWorkflowPath(app), i.e.
//     /studio/apps/<app>?new=1, which the home turns into the same request.
// The home listens with useNewWorkflowRequests (the event) and
// useNewWorkflowParam (?new=1). Asking never saves or runs anything.
//
// Kept apart from WorkflowSheet.tsx so the callers don't pull in the sheet.

import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

export const NEW_WORKFLOW_EVENT = "studio:new-workflow";

export interface NewWorkflowRequest { app: string }

/** Ask the research home of `app` (if it is on screen) to open the New workflow sheet. */
export function openNewWorkflow(app: string): void {
	window.dispatchEvent(new CustomEvent<NewWorkflowRequest>(NEW_WORKFLOW_EVENT, { detail: { app } }));
}

/** Where to go to open the sheet from anywhere: the app's home, which opens it. */
export function newWorkflowPath(app: string): string {
	return `/studio/apps/${encodeURIComponent(app)}?new=1`;
}

/** Call `cb` whenever something asks to open New workflow for `app`. */
export function useNewWorkflowRequests(app: string, cb: () => void): void {
	const ref = useRef(cb);
	ref.current = cb;
	useEffect(() => {
		const on = (e: Event) => {
			const d = (e as CustomEvent<NewWorkflowRequest | undefined>).detail;
			if (d?.app === app) ref.current();
		};
		window.addEventListener(NEW_WORKFLOW_EVENT, on);
		return () => window.removeEventListener(NEW_WORKFLOW_EVENT, on);
	}, [app]);
}

/**
 * Call `cb` when the page's URL carries ?new=1 — on load (a refresh reopens the
 * sheet, 2026-12-01: "refresh, then page goes back to graph. progress lost") and
 * when ?new=1 is added while the page is open. The param STAYS while the sheet
 * is open; the research home drops it when the sheet closes.
 */
export function useNewWorkflowParam(app: string, cb: () => void): void {
	const [params] = useSearchParams();
	const ref = useRef(cb);
	ref.current = cb;
	const wanted = params.get("new") === "1";
	useEffect(() => {
		if (!wanted || !app) return;
		ref.current();
	}, [wanted, app]);
}

// Edit uses the same canvas (2026-11-30, operator: the edit page "is quite
// different from the new workflow page, and is unclear"): the workflow panel's
// Edit asks the research home to open the New workflow canvas on that workflow.
export const EDIT_WORKFLOW_EVENT = "studio:edit-workflow";

/** The canvas's tabs, by the keys the form uses ("feedback" is the Goal tab, "how" the Steps). */
export type EditTab = "feedback" | "data" | "inputs" | "how" | "compute" | "name";

export interface EditWorkflowRequest { app: string; id: string; tab?: EditTab }

/** Ask the research home of `app` to open its workflow canvas on workflow `id` (at `tab`). */
export function openEditWorkflow(app: string, id: string, tab?: EditTab): void {
	window.dispatchEvent(new CustomEvent<EditWorkflowRequest>(EDIT_WORKFLOW_EVENT, { detail: { app, id, ...(tab ? { tab } : {}) } }));
}

/** Call `cb(id, tab)` whenever something asks to edit a workflow of `app`. */
export function useEditWorkflowRequests(app: string, cb: (id: string, tab?: EditTab) => void): void {
	const ref = useRef(cb);
	ref.current = cb;
	useEffect(() => {
		const on = (e: Event) => {
			const d = (e as CustomEvent<EditWorkflowRequest | undefined>).detail;
			if (d?.app === app && d.id) ref.current(d.id, d.tab);
		};
		window.addEventListener(EDIT_WORKFLOW_EVENT, on);
		return () => window.removeEventListener(EDIT_WORKFLOW_EVENT, on);
	}, [app]);
}

// Service steps from the canvas (2026-12-07): the canvas's Steps tab hands a
// workflow with an empty step graph to the workflow panel's own editor, opened
// on "Add a service step" — services chained before the measurement.
export const SERVICE_STEPS_EVENT = "studio:service-steps";
// The panel may be unmounted, or remount, as the canvas closes: the request
// stands for a few seconds, and any panel of that workflow mounting (or already
// open) in that time takes it.
let pendingServiceSteps: (EditWorkflowRequest & { at: number }) | null = null;

/** Ask the workflow panel of `app` to edit workflow `id`'s steps as services. */
export function openServiceSteps(app: string, id: string): void {
	pendingServiceSteps = { app, id, at: Date.now() };
	window.dispatchEvent(new CustomEvent<EditWorkflowRequest>(SERVICE_STEPS_EVENT, { detail: { app, id } }));
}

/** Call `cb()` when something asks for service steps on workflow `id` of `app`
 *  — now, if it was asked before this panel mounted. */
export function useServiceStepsRequests(app: string, id: string, cb: () => void): void {
	const ref = useRef(cb);
	ref.current = cb;
	useEffect(() => {
		const take = () => {
			const p = pendingServiceSteps;
			if (p?.app !== app || p.id !== id || Date.now() - p.at > 5000) return;
			ref.current();
		};
		take();
		window.addEventListener(SERVICE_STEPS_EVENT, take);
		return () => window.removeEventListener(SERVICE_STEPS_EVENT, take);
	}, [app, id]);
}
