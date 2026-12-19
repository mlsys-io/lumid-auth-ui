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
		case "installing": return `Installing your copy of ${app}… it usually takes under a minute.`;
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

/** Fired on window ({detail: {app}}) once a copy is installed: the guide ticks its own-copy step (the person
 *  pressed Make my copy), and the app header asks again who owns the app. */
export const APP_FORKED_EVENT = "lumid:app-forked";
