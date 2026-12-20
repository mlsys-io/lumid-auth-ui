// Studio's own saves, so the git push a save makes is not announced as someone else's.
//
// On an owner's git working copy, a Studio save becomes a commit on main that the scheduler
// pushes to xp.io. The push's `app_git` event reaches useAppGit while the save's intent is
// still finishing, with the editor's typed fields still on the page, so it read as "newer
// version on git — reload" for the person's own save (ylu onboarding fork, 2026-12-20).
//
// A push is the person's own when, for that app, a save is in flight, or its sha is the
// commit a finished save answered with (`git.sha` in the intent result). Pure state with an
// injected clock; the app-wide instance and its wrappers are at the end.

/** How long a finished save's commit is remembered: the push event normally lands seconds later. */
export const OWN_PUSH_TTL_MS = 5 * 60_000;

export interface OwnSaves {
	inFlight: Map<string, number>;
	commits: Map<string, Array<{ sha: string; at: number }>>;
}

export const emptyOwnSaves = (): OwnSaves => ({ inFlight: new Map(), commits: new Map() });

/** Same commit: equal, or one is a prefix of the other (an event or a result may carry a short sha). */
export function sameCommit(a: string, b: string): boolean {
	const x = a.trim().toLowerCase();
	const y = b.trim().toLowerCase();
	if (x.length < 7 || y.length < 7) return false;
	return x.startsWith(y) || y.startsWith(x);
}

export function saveStarted(s: OwnSaves, app: string): void {
	if (!app) return;
	s.inFlight.set(app, (s.inFlight.get(app) ?? 0) + 1);
}

/** A save ended (applied, refused or failed); `commit` is the sha it pushed, when it says one. */
export function saveEnded(s: OwnSaves, app: string, commit: string | null | undefined, now: number): void {
	if (!app) return;
	const n = (s.inFlight.get(app) ?? 1) - 1;
	if (n > 0) s.inFlight.set(app, n); else s.inFlight.delete(app);
	const kept = (s.commits.get(app) ?? []).filter((c) => now - c.at < OWN_PUSH_TTL_MS);
	if (commit && commit.trim()) kept.push({ sha: commit.trim(), at: now });
	if (kept.length) s.commits.set(app, kept.slice(-20)); else s.commits.delete(app);
}

/** Is this push the person's own save (so the page neither warns nor reloads for it)? */
export function isOwnPush(s: OwnSaves, app: string, sha: string, now: number): boolean {
	if ((s.inFlight.get(app) ?? 0) > 0) return true;
	return (s.commits.get(app) ?? []).some((c) => now - c.at < OWN_PUSH_TTL_MS && sameCommit(c.sha, sha));
}

/** The commit an owner write's intent result says it pushed (`data.git.sha`), if any. */
export function commitOfResult(data: unknown): string | null {
	const git = (data as { git?: { sha?: unknown } } | null | undefined)?.git;
	return typeof git?.sha === "string" && git.sha ? git.sha : null;
}

// ── the app-wide instance ──

const saves = emptyOwnSaves();

export function noteSaveStarted(app: string | undefined): void { if (app) saveStarted(saves, app); }
export function noteSaveEnded(app: string | undefined, commit?: string | null): void { if (app) saveEnded(saves, app, commit, Date.now()); }
export function isOwnPushNow(app: string, sha: string): boolean { return isOwnPush(saves, app, sha, Date.now()); }
