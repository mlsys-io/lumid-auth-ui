// A workflow can be declared, switched on, and still never run: the scheduler
// could not load it, could not read its schedule, or took it off the schedule
// after it kept failing. `enabled` only says what its owner asked for, so
// Studio said "scheduled" about three daily checks that had not run (2027-01-01).
// identity v0.5.726+ passes on the scheduler's own word; this puts it in words.

import type { MeWorkflowRow } from "@/api/me";
import { parseSchedule } from "@/lib/schedule";

export interface ScheduleProblem {
	/** For a list row: two words. */
	short: string;
	/** Why, after "isn't running". */
	cause: string;
	/** One sentence. */
	text: string;
	/** What the scheduler said, verbatim (the person's own copy only). */
	reason?: string;
	/** What to do about it, when it is more than fixing the cause. */
	next?: string;
}

type Row = Partial<Pick<MeWorkflowRow, "enabled" | "trigger" | "schedule_problem" | "schedule_problem_reason">>;

export function scheduleProblem(row?: Row | null): ScheduleProblem | null {
	if (!row?.schedule_problem || row.enabled === false) return null;
	const reason = row.schedule_problem_reason || undefined;
	if (row.schedule_problem === "stopped") {
		return {
			short: "stopped", cause: "It failed too many times in a row", reason,
			text: "Stopped: it failed too many times in a row, so it no longer runs on its schedule.",
			next: "Once the cause is fixed, pause its schedule and resume it (Run menu).",
		};
	}
	return row.trigger === "manual" || parseSchedule(row.trigger).kind === "trigger"
		? { short: "can't run", cause: "Lumid couldn't load it", reason, text: "It can't run: Lumid couldn't load it." }
		: { short: "not scheduled", cause: "Lumid couldn't load it", reason, text: "Not scheduled: Lumid couldn't load it, so it doesn't run.", next: "It goes back on its schedule by itself within a few minutes of the fix." };
}

/** What to ask the chat about it. */
export function scheduleProblemPrompt(name: string, app: string, p: ScheduleProblem): string {
	return `The ${name} workflow in ${app} is not running. ${p.text}${p.reason ? ` The reason given: "${p.reason}".` : ""} Find the cause and tell me the fix; change nothing until I agree.`;
}
