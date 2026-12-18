// The git badge's "conflict" chip opens a pop-up that says what differs and offers the two ways out.
// Data: identity GET /me/apps/:app/git → data.conflict (from the scheduler's sync_install report);
// action: POST /me/apps/:app/git/sync {drop_local}. Words only here, pure and tested.

export type SyncConflict = {
	error?: string;
	local_commits: { sha: string; subject: string }[];
	conflict_files: string[];
	local_files: string[];
};

const cap = <T,>(xs: T[], n: number) => ({ shown: xs.slice(0, n), more: Math.max(0, xs.length - n) });

/** What Studio's copy holds that git doesn't, in one sentence. */
export function conflictSummary(c: SyncConflict | null | undefined): string {
	if (!c) return "Studio's copy and git have both changed.";
	const n = c.local_commits.length, f = c.local_files.length;
	const bits: string[] = [];
	if (n) bits.push(`${n} change${n === 1 ? "" : "s"} made in Studio that git doesn't have`);
	if (f && !n) bits.push(`${f} edited file${f === 1 ? "" : "s"} in Studio that git doesn't have`);
	if (!bits.length) return c.error ? c.error : "Studio's copy and git have both changed.";
	const k = c.conflict_files.length;
	return `Studio's copy has ${bits.join(" and ")}${k ? `; ${k} of the files also changed on git` : ""}.`;
}

/** The files to list (conflicting first), capped, with the count left over. */
export function conflictFileList(c: SyncConflict | null | undefined, max = 8): { shown: { path: string; both: boolean }[]; more: number } {
	if (!c) return { shown: [], more: 0 };
	const both = new Set(c.conflict_files);
	const rest = c.local_files.filter((p) => !both.has(p));
	return cap([...c.conflict_files.map((path) => ({ path, both: true })), ...rest.map((path) => ({ path, both: false }))], max);
}

export const localCommitList = (c: SyncConflict | null | undefined, max = 6) => cap(c?.local_commits ?? [], max);

/** The sentence under the destructive button: what is lost and what is kept. */
export const DROP_WORDS =
	"Studio's copy will match git exactly. The changes made in Studio are removed from the app, but a backup of them is kept on the server so they can be recovered.";

/** What to say once the request is queued, by what came back. */
export function queuedWords(drop: boolean): string {
	return drop ? "Asked Studio to match git. It takes a minute; the conflict badge clears when it is done." : "Asked Studio to try again. The badge shows the result in a minute.";
}
