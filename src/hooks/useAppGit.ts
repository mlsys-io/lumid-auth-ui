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
//   - the "updating your app…" / "conflict" state from the scheduler's sync_install result. identity sends that at
//     push time ("pending") and, since #387, once more when the sync finishes; while main is pending the badge also asks
//     GET /me/apps/:app/git again (lib/claude-code settleSync) and, once synced, re-reads what comes from the copy;
//   - the head as GET /me/apps/:app/git says it when the page opens (the badge was empty after a reload until the
//     next push, so a conflict "cleared on reload" only because nothing was drawn, 2026-12-21);
//   - a conflict is shown only once the server reports it, and a report that is just the person's own save seen too
//     early (lib/claude-code isSaveEcho: no commits of its own, only files that save committed) is asked again once
//     (POST /me/apps/:app/git/sync, which never forces) while the badge keeps saying "updating your app…".
// Words and decisions are pure (lib/claude-code.ts, tested).

import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { me, streamAppGit, type MeAppGitEvent } from "@/api/me";
import {
	emptyGit, headFromGitRead, isSaveEcho, reduceGit, refreshAction, refreshToast, settleSync, shortRef, SYNC_POLL_MAX_MS, SYNC_POLL_MS,
	type AppGitState,
} from "@/lib/claude-code";
import { isFormDirty, trackFormEdits } from "@/lib/form-dirty";
import { isOwnPushNow, ownCommitFilesNow } from "@/lib/own-saves";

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

/** Apps whose pending sync is being asked about (one loop each). */
const syncPolls = new Map<string, number>();

// ── a conflict is the server's, and never the person's own save seen early ────────────────────────────────────────

/** Commits whose conflict report was asked about again this session (`<app>@<sha>`): asked once, then believed. */
const RETRIED_KEY = "lumid_git_sync_retried_v1";
function retried(): Set<string> {
	try { return new Set(JSON.parse(sessionStorage.getItem(RETRIED_KEY) || "[]") as string[]); } catch { return new Set(); }
}
function markRetried(k: string) {
	const s = retried();
	s.add(k);
	try { sessionStorage.setItem(RETRIED_KEY, JSON.stringify([...s].slice(-50))); } catch { /* private mode */ }
}
/** Conflicts being checked right now (one check per app and commit). */
const checking = new Set<string>();

/** The files the commit at `sha` wrote: the person's own save says them; else the commit itself (the repo read). */
async function filesOfCommit(app: string, sha: string): Promise<string[] | null> {
	const own = ownCommitFilesNow(app, sha);
	if (own) return own;
	try {
		const d = await me.repoCommit(app, sha);
		const files = (d.files || []).map((f) => f.path).filter(Boolean);
		return files.length ? files : null;
	} catch { return null; }
}

/** Put `next` on screen. A conflict waits while it is checked: the badge keeps "updating your app…" until the server's
 *  report is known not to be the person's own save seen early (then it is asked again once, without forcing). */
function settle(app: string, next: AppGitState) {
	const sha = next.heads.main?.sha ?? "";
	if (next.sync !== "conflict" || !sha) { states.set(app, next); emit(); return; }
	const key = `${app}@${sha}`;
	const cur = states.get(app);
	if (cur?.sync === "conflict" && cur.heads.main?.sha === sha) { states.set(app, next); emit(); return; }
	if (retried().has(key)) { states.set(app, next); emit(); return; }
	states.set(app, { ...next, sync: "pending", conflict: null });
	emit();
	if (checking.has(key)) return;
	checking.add(key);
	void filesOfCommit(app, sha).then((files) => {
		if (!isSaveEcho(next.conflict, files)) { states.set(app, next); emit(); return; }
		markRetried(key);
		return me.appGitSync(app, false).then(
			() => { if (states.get(app)?.sync === "pending") { window.clearTimeout(syncPolls.get(app)); syncPolls.delete(app); pollSync(app); } },
			() => { states.set(app, next); emit(); },
		);
	}).finally(() => { checking.delete(key); });
}

function pollSync(app: string, started = Date.now()) {
	if (syncPolls.has(app)) return;
	const step = () => {
		const s = states.get(app);
		if (!s || s.sync !== "pending" || !users.has(app) || Date.now() - started > SYNC_POLL_MAX_MS) { syncPolls.delete(app); return; }
		me.appGitHead(app).then((raw) => {
			const cur = states.get(app);
			if (!cur) return;
			const { state, refresh } = settleSync(cur, headFromGitRead(raw));
			if (state !== cur) settle(app, state);
			// The installed copy now has the commit: what the page read from it (workflows, experiments, versions) is read
			// again, without a toast (it is the change already on screen, usually the person's own save).
			if (refresh) window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: [...GIT_SCOPES], tool: "app-git-sync", app } }));
		}).catch(() => { /* asked again below */ }).finally(() => {
			if (states.get(app)?.sync === "pending") syncPolls.set(app, window.setTimeout(step, SYNC_POLL_MS));
			else syncPolls.delete(app);
		});
	};
	syncPolls.set(app, window.setTimeout(step, SYNC_POLL_MS));
}

function onEvent(ev: MeAppGitEvent) {
	const prev = states.get(ev.app) ?? emptyGit();
	settle(ev.app, reduceGit(prev, ev));
	if (states.get(ev.app)?.sync === "pending" && users.has(ev.app)) pollSync(ev.app);
	if (!users.has(ev.app)) return;
	// identity #387: the frame that says a sync finished is not a new push; the page re-reads what the copy holds.
	if (ev.sync && ev.sync !== "pending" && prev.heads.main && prev.heads.main.sha === ev.sha && shortRef(ev.ref) === "main") {
		if (ev.sync === "synced" && prev.sync === "pending") window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: [...GIT_SCOPES], tool: "app-git-sync", app: ev.app } }));
		return;
	}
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
	listenForInstalls();
	if (states.get(app)?.sync === "pending") pollSync(app);
	if (!cloneUrls.has(app)) {
		cloneUrls.set(app, null);
		resolveApp(app);
	}
	if (!seeded.has(app)) seed(app);
}

/** Apps whose head was read when the page opened (once each per page session). */
const seeded = new Set<string>();
/** The head as the server has it, so the badge (and a conflict) is drawn after a reload too. A push seen meanwhile wins. */
function seed(app: string) {
	seeded.add(app);
	me.appGitHead(app).then((raw) => {
		const ev = headFromGitRead(raw);
		if (!ev || states.get(app)?.heads[shortRef(ev.ref)]) return;
		settle(app, reduceGit(states.get(app) ?? emptyGit(), ev));
		if (states.get(app)?.sync === "pending" && users.has(app)) pollSync(app);
	}).catch(() => { seeded.delete(app); /* no head yet (not a git install, or still installing): asked again next mount */ });
}

/** Apps whose refs/resolve failed (not installed yet, a blip): read again every RETRY_MS while in use. */
const RETRY_MS = 10_000;
const retries = new Map<string, number>();

function resolveApp(app: string) {
	window.clearTimeout(retries.get(app));
	retries.delete(app);
	me.resolveRef(`app:${app}`).then((r) => {
		cloneUrls.set(app, r.clone_url);
		owners.set(app, r.is_owner === true);
		emit();
	}).catch(() => {
		// No answer yet: the badge has no link and no "Make my own copy" for now. The usual cause is an
		// install still running (the guide opens the app page before it finishes), so ask again while the
		// app is on screen instead of waiting for a reload (12-20: the button showed 20 minutes late).
		if (users.has(app)) retries.set(app, window.setTimeout(() => { if (users.has(app)) resolveApp(app); }, RETRY_MS));
	});
}

/** Read the app's repo and owner again (after "Make my own copy" installed the person's own fork). */
export function reresolveAppGit(app: string) { resolveApp(app); }

/** `studio:data` events naming the `apps` scope (an install, an uninstall, a copy finished): who owns an app
 *  may have changed, so every app on screen asks again. */
export function ownershipMayHaveChanged(detail: unknown): boolean {
	const scopes = (detail && typeof detail === "object" ? (detail as { scopes?: unknown }).scopes : null);
	return Array.isArray(scopes) && scopes.includes("apps");
}

let listening = false;
function listenForInstalls() {
	if (listening || typeof window === "undefined") return;
	listening = true;
	window.addEventListener("studio:data", (e) => {
		if (!ownershipMayHaveChanged((e as CustomEvent).detail)) return;
		for (const app of users.keys()) resolveApp(app);
	});
}

function release(app: string) {
	const n = (users.get(app) ?? 1) - 1;
	if (n > 0) users.set(app, n); else { users.delete(app); window.clearTimeout(retries.get(app)); retries.delete(app); window.clearTimeout(syncPolls.get(app)); syncPolls.delete(app); }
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
