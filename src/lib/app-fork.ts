// "Make my own copy" of an installed app (identity POST /me/apps/:app/fork): the words of its confirm pop-up and of
// each phase until the copy is installed. Pure, tested in guide.test.ts (the guide's own-copy step opens it too).
//
// What the route does, so the words never claim more: xp.io forks the app's repo into the caller's account under
// the same name, and identity queues an install of that fork, which replaces the one installed now. The original
// is untouched and stays in the Marketplace.

export type ForkPhase = "confirm" | "copying" | "installing" | "done" | "slow" | "failed";

/** What will happen, one plain sentence each, for the confirm pop-up. */
export function forkWhatHappens(app: string): string[] {
	return [
		`Lumid copies ${app} into a git repo of your own on xp.io, under the same name. You can change your copy; the original stays as it is.`,
		`Your copy replaces the ${app} installed in My Apps now, so the app you open from here on is yours.`,
		`The original stays in the Marketplace, unchanged, for everyone else.`,
	];
}

/** The line under the pop-up's title while it works, and once it's finished. */
export function forkPhaseWords(phase: ForkPhase, app: string): string {
	switch (phase) {
		case "confirm": return "";
		case "copying": return "Copying the app into your account…";
		case "installing": return `Switching ${app} to your copy, with any changes you made here… it usually takes under a minute.`;
		case "done": return `Your copy is installed. ${app} in My Apps is yours now, in your own git repo.`;
		case "slow": return `Your copy is made, and it is still installing. It shows in My Apps as ${app} when it's ready; you can close this.`;
		case "failed": return "It didn't make a copy.";
	}
}

/** Did the install intent fail? Its result carries `error` or `ok: false` (bare or under `data`). */
export function forkInstallError(raw: unknown): string | null {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = (r.data && typeof r.data === "object" ? r.data : r) as Record<string, unknown>;
	const err = r.error || d.error;
	if (err) return String(err);
	if (r.ok === false || d.ok === false) return "the install of your copy didn't finish";
	return null;
}

/** The files a copy carried along (the person's Studio edits from before it), from the install result's
 *  `git_switch.carried` (bare or under `data`). Empty when there were none. */
export function forkCarried(raw: unknown): string[] {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = (r.data && typeof r.data === "object" ? r.data : r) as Record<string, unknown>;
	const sw = (d.git_switch && typeof d.git_switch === "object" ? d.git_switch : {}) as Record<string, unknown>;
	return Array.isArray(sw.carried) ? sw.carried.map(String) : [];
}

/** One line for the finished pop-up when edits went along. */
export function forkCarriedWords(files: string[]): string {
	if (!files.length) return "";
	const shown = files.length > 4 ? `${files.slice(0, 4).join(", ")} and ${files.length - 4} more` : files.join(", ");
	return `Your earlier changes went along: ${shown} ${files.length === 1 ? "is" : "are"} in your copy, as its first commit.`;
}

/** The install's error in full, in plain words: the scheduler's "could not switch <app> to your copy:" prefix
 *  becomes one sentence, and nothing is cut off (12-20: the reason ended in "…"). */
export function forkErrorWords(err: string, app: string): string {
	const why = err.replace(new RegExp(`^could not switch ${app.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} to your copy:\\s*`, "i"), "").trim();
	return `It made your copy, but couldn't switch ${app} to it: ${why || err}`;
}

/** Elapsed time for the working line ("12 s", "1 min 5 s"). */
export function elapsedWords(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** A Studio save on someone else's app stayed on this install (the scheduler's `local_only`). */
export const APP_LOCAL_EDIT_EVENT = "lumid:app-local-edit";

/** What Studio says after such a save, and what Make my own copy does with it. */
export function localEditWords(app: string): { title: string; lines: string[] } {
	return {
		title: "Saved on this install only",
		lines: [
			`${app} is someone else's app, so your change is saved here only: it is in no git repo yet, and Claude Code can't see it.`,
			`Until it is, updates to ${app} from its publisher can't be applied to this install.`,
			`Make your own copy to keep it: your change goes along, as the first commit in your copy.`,
		],
	};
}

/** Did a save's result say it stayed local (bare or under `data`)? */
export function isLocalOnly(raw: unknown): boolean {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = (r.data && typeof r.data === "object" ? r.data : r) as Record<string, unknown>;
	return d.local_only === true || r.local_only === true;
}

/** Fired on window ({detail: {app}}) once a copy is installed: the guide ticks its own-copy step (the person
 *  pressed Make my copy), and the app header asks again who owns the app. */
export const APP_FORKED_EVENT = "lumid:app-forked";
