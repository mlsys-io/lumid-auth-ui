// deleteWorkflow — ONE way to delete a workflow, with ONE confirmation that
// says what really happens. Three places offered it (the workflow page's ⋯,
// Manage app, and now the sidebar) with two contradicting messages: "removes
// it and its run history, cannot be undone" vs "its run history stays on
// disk". The server (identity MeLoopDelete) strips the workflow from the app's
// spec and ARCHIVES its run history into .xp/.trash; it refuses apps shared by
// the operator.
//
// Snappy (2026-12-01, operator: "hit delete workflow, and very slow actual
// delete happens"): the delete is queued for the scheduler and applied ~5–15 s
// later, and for all of that time nothing on screen changed. Now the workflow
// leaves every list at once ("Deleting…"), is confirmed when the scheduler has
// applied it, and comes back — with the reason — if it couldn't be.

import { toast } from "sonner";
import { me, MeApiError } from "@/api/me";

export const WORKFLOW_DELETING_EVENT = "studio:workflow-deleting";
const pending = new Set<string>();
const key = (app: string, loop: string) => `${app}\u0000${loop}`;

/** Workflows of `app` whose delete is on its way (hidden everywhere meanwhile). */
export function deletingIn(app: string): string[] {
	const out: string[] = [];
	for (const k of pending) {
		const [a, l] = k.split("\u0000");
		if (a === app) out.push(l);
	}
	return out;
}

function mark(app: string, loop: string, on: boolean) {
	if (on) pending.add(key(app, loop)); else pending.delete(key(app, loop));
	window.dispatchEvent(new CustomEvent(WORKFLOW_DELETING_EVENT, { detail: { app, loop, on } }));
}

export async function deleteWorkflow(app: string, appName: string, loop: string, label: string): Promise<boolean> {
	if (!window.confirm(`Delete the workflow "${label}" from ${appName}?\n\nIt stops running and leaves the app. Its past runs are archived, not erased.`)) return false;
	const id = `delete:${app}:${loop}`;
	mark(app, loop, true);
	toast.loading(`Deleting "${label}"…`, { id });
	try {
		await me.deleteLoop(app, loop); // waits until the scheduler has applied it
		toast.success(`Deleted "${label}".`, { id });
		// Every list of workflows (sidebar, picker, Manage app) re-reads now.
		window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["workflows", "loops", "apps"] } }));
		// Keep it hidden a moment longer: the lists are re-reading.
		window.setTimeout(() => mark(app, loop, false), 4000);
		return true;
	} catch (e) {
		mark(app, loop, false);
		const msg = e instanceof MeApiError ? e.message : String((e as Error)?.message ?? e);
		toast.error(`Couldn't delete "${label}": ${msg}`, { id });
		return false;
	}
}
