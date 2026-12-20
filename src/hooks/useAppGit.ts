// useAppGit(app) — the app's git head, live.
//
// Rides the existing /me/runs/stream (one connection; api/me.ts) for `app_git` events
// (CLAUDE-CODE.md section 8). Drives, per app:
//   - the git badge in the app header (the head, tag, who pushed, sync state);
//   - a refresh of what is open: a `studio:data` event with the scopes built from the
//     repo (Studio's react-query-free invalidation bus; every page reading workflows,
//     experiments, config and pages already listens), plus a one-line toast;
//   - "newer version on git — reload" INSTEAD of a refresh while a form has unsaved edits;
//   - nothing for a push that is the person's own Studio save (lib/own-saves);
//   - the "syncing…" / "conflict" state from the scheduler's sync_install result.
// Words and decisions are pure (lib/claude-code.ts, tested).

import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { me, streamAppGit, type MeAppGitEvent } from "@/api/me";
import {
	emptyGit, reduceGit, refreshAction, refreshToast, shortRef,
	type AppGitState,
} from "@/lib/claude-code";
import { isFormDirty, trackFormEdits } from "@/lib/form-dirty";
import { isOwnPushNow } from "@/lib/own-saves";

/** What a push on main can change on screen. */
const GIT_SCOPES = ["workflows", "loops", "experiments", "config", "ui", "prompts", "cycles"] as const;

const states = new Map<string, AppGitState>();
const cloneUrls = new Map<string, string | null>();
/** Does the caller own the installed app (refs/resolve `is_owner`)? Absent until resolved. */
const owners = new Map<string, boolean>();
const listeners = new Set<() => void>();
const users = new Map<string, number>();
let unsub: (() => void) | null = null;
let version = 0;

const emit = () => { version++; listeners.forEach((l) => l()); };

function onEvent(ev: MeAppGitEvent) {
	const prev = states.get(ev.app) ?? emptyGit();
	states.set(ev.app, reduceGit(prev, ev));
	emit();
	if (!users.has(ev.app)) return;
	// The person's own save (in flight, or the commit it answered with): the save refreshes what it
	// changed itself, and "newer version on git — reload" would be about their own edit.
	if (isOwnPushNow(ev.app, ev.sha)) return;
	const action = refreshAction(ev, isFormDirty());
	if (action === "ignore") return;
	if (action === "refresh") {
		window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: [...GIT_SCOPES], tool: "app-git", app: ev.app } }));
		toast.message(refreshToast(ev, action));
	} else {
		toast.warning(refreshToast(ev, action), {
			description: `${shortRef(ev.ref)}@${ev.sha.slice(0, 7)} changed on git. Your unsaved edits are untouched.`,
			action: { label: "Reload", onClick: () => window.location.reload() },
			duration: 15000,
		});
	}
}

function acquire(app: string) {
	users.set(app, (users.get(app) ?? 0) + 1);
	trackFormEdits();
	if (!unsub) unsub = streamAppGit(onEvent);
	if (!cloneUrls.has(app)) {
		cloneUrls.set(app, null);
		resolveApp(app);
	}
}

function resolveApp(app: string) {
	me.resolveRef(`app:${app}`).then((r) => {
		cloneUrls.set(app, r.clone_url);
		owners.set(app, r.is_owner === true);
		emit();
	}).catch(() => { /* badge just has no link, and no "Make my own copy" */ });
}

/** Read the app's repo and owner again (after "Make my own copy" installed the person's own fork). */
export function reresolveAppGit(app: string) { resolveApp(app); }

function release(app: string) {
	const n = (users.get(app) ?? 1) - 1;
	if (n > 0) users.set(app, n); else users.delete(app);
	if (users.size === 0 && unsub) { unsub(); unsub = null; }
}

export interface AppGit {
	state: AppGitState;
	/** https clone url of the app's repo, once resolved (for the commit link). */
	cloneUrl: string | null;
	/** true / false once refs/resolve answered; null before (or when it couldn't be read). */
	isOwner: boolean | null;
}

const EMPTY = emptyGit();
const snapshot = (app: string) => () => states.get(app) ?? EMPTY;

export function useAppGit(app: string | null | undefined): AppGit {
	useEffect(() => {
		if (!app) return;
		acquire(app);
		return () => release(app);
	}, [app]);
	const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
	const state = useSyncExternalStore(subscribe, app ? snapshot(app) : () => EMPTY, () => EMPTY);
	useSyncExternalStore(subscribe, () => version, () => 0);
	return { state, cloneUrl: app ? cloneUrls.get(app) ?? null : null, isOwner: app && owners.has(app) ? owners.get(app)! : null };
}

/** Test/preview seam: feed an event as if it came off the stream. */
export function __injectAppGit(ev: MeAppGitEvent) { onEvent(ev); }
