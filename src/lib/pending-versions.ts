// pending-versions — versions Add versions saved that the experiments list doesn't carry yet (2026-12-20 onboarding
// pass, item 6: a new version appeared only after ~90 s of "syncing…").
//
// The save itself is done when it returns: the scheduler applied it and the spec Studio reads back has the version.
// The experiments list (identity /me/apps/:app/experiments) reads the declarations from the installed app's files,
// and on a git-backed install those change only once the push's sync into the install lands. Until the list carries
// a saved version, the panel lists it from here, says what is still being copied, and does not offer to run it (a
// run dispatched before the copy lands would name a version the install doesn't have yet).
//
// Pure state with an injected clock; the app-wide instance and its event are at the end.

import type { MeExperiment, MeExperimentArm } from "@/api/me";

/** How long a saved version is listed from here at most: the copy normally lands within two minutes. */
export const PENDING_VERSION_TTL_MS = 10 * 60_000;

export interface PendingVersion { id: string; title?: string; about?: string; inputs?: Record<string, unknown> }
export type PendingStore = Map<string, { versions: PendingVersion[]; at: number }>;

const key = (app: string, exp: string) => `${app}\u0000${exp}`;

export function notePending(store: PendingStore, app: string, exp: string, versions: PendingVersion[], now: number): void {
	if (!app || !exp || !versions.length) return;
	const cur = store.get(key(app, exp));
	const kept = cur && now - cur.at < PENDING_VERSION_TTL_MS ? cur.versions.filter((v) => !versions.some((n) => n.id === v.id)) : [];
	store.set(key(app, exp), { versions: [...kept, ...versions], at: now });
}

const declaredIds = (e: Pick<MeExperiment, "arms">) => new Set((e.arms || []).map((a) => String(a.id)));

/** The experiment with its saved-but-not-listed versions added to its declared ones (`pending_arms` names them). The
 *  same object when there are none. */
export function withPendingVersions(e: MeExperiment, store: PendingStore, app: string, now: number): MeExperiment {
	const p = store.get(key(app, e.id));
	if (!p || now - p.at >= PENDING_VERSION_TTL_MS) return e;
	const have = declaredIds(e);
	const missing = p.versions.filter((v) => !have.has(v.id));
	if (!missing.length) return e;
	const arms: MeExperimentArm[] = [...(e.arms || []), ...missing.map((v) => ({
		id: v.id, ...(v.title ? { title: v.title } : {}), ...(v.about ? { description: v.about } : {}), ...(v.inputs ? { inputs: v.inputs } : {}),
	}))];
	return { ...e, arms, pending_arms: missing.map((v) => v.id) };
}

/** Forget what the list now carries, and what is too old. Returns true when something was dropped. */
export function prunePending(store: PendingStore, app: string, exps: ReadonlyArray<Pick<MeExperiment, "id" | "arms">>, now: number): boolean {
	let changed = false;
	for (const [k, p] of [...store]) {
		const [a, id] = k.split("\u0000");
		if (now - p.at >= PENDING_VERSION_TTL_MS) { store.delete(k); changed = true; continue; }
		if (a !== app) continue;
		const e = exps.find((x) => x.id === id);
		if (!e) continue;
		const have = declaredIds(e);
		const left = p.versions.filter((v) => !have.has(v.id));
		if (left.length === p.versions.length) continue;
		changed = true;
		if (left.length) store.set(k, { ...p, versions: left }); else store.delete(k);
	}
	return changed;
}

/** What the panel says over versions saved but not listed yet: saved, what is still being copied, and when they run. */
export function pendingVersionsWords(labels: string[]): string | null {
	if (!labels.length) return null;
	const names = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
	return `Saved: ${names}. lum.id is still copying the change from git into your installed app, so ${labels.length === 1 ? "it" : "they"} can be run once that lands (usually within two minutes).`;
}

/** The toast after a save: what is done now and what follows. */
/** The toast after Add versions. It names the run button as the button reads (lib/run-through runPressLabel:
 *  "Run the untried version (X)" for one, "Run the 3 untried versions" for several); it said "Run the untried
 *  versions" over a button reading "Run the untried version (Answer first)" (2026-12-21 fresh-user pass). */
export function savedVersionsToast(n: number): string {
	const press = n === 1 ? "“Run the untried version”" : `“Run the ${n} untried versions”`;
	return `${n === 1 ? "It is" : "They are"} listed now. Nothing has run yet: press ${press} once lum.id has copied the change into your installed app (usually within two minutes).`;
}

// ── the app-wide instance ──

export const PENDING_VERSIONS_EVENT = "lumid:pending-versions";
const store: PendingStore = new Map();
export const pendingStore = (): PendingStore => store;
export function rememberSavedVersions(app: string, exp: string, versions: PendingVersion[]) {
	notePending(store, app, exp, versions, Date.now());
	if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PENDING_VERSIONS_EVENT, { detail: { app } }));
}
