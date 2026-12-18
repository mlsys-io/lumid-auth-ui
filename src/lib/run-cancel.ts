// What Cancel on a running-now tile does and says, by what it cancels:
//  - a run waiting its turn (a queue row with a req_id): that one run, never started;
//  - ONE running run (a queue row with a req_id that is running): it stops at its next step (the scheduler
//    writes a stop signal only that run watches); a step already measuring on the fleet finishes first;
//  - no req_id: the whole workflow's current run, and every parallel run of it.
export interface CancelWords { button: string; armed: string; title: string; done: string; detail: string }

export function cancelWords(reqId: string | undefined, running: boolean): CancelWords {
	if (!reqId) {
		return { button: "Cancel", armed: "Stop it?", title: "Stops this workflow's current run at its next step", done: "Cancelling the run", detail: "It stops at its next step." };
	}
	if (running) {
		return {
			button: "Cancel", armed: "Cancel it?", title: "Cancels this run only, at its next step",
			done: "Cancelling this run",
			detail: "It stops at its next step; a step already measuring finishes first. The workflow's other runs go on.",
		};
	}
	return { button: "Cancel", armed: "Cancel it?", title: "Cancels this waiting run only", done: "Cancelled this waiting run", detail: "The workflow's other runs are not touched." };
}
