// useTerminals / useAppWork — the person's open Claude Code terminals, and the pull requests, checks and preview behind
// an app's experiments (CLAUDE-CODE.md section 12.3; the reading is lib/terminals).
//
// Read on load and each time the runs stream (re)opens or the page comes back to the front; changes in between arrive as
// frames on that stream. Only a delivery on its way to production is looked at again by itself, every 30 s while the
// page is in front, because no frame tells how it moves. When the server doesn't have the routes (404) or won't serve this person, there
// is simply nothing to show.

import { useMemo, useSyncExternalStore } from "react";
import { me, MeApiError, streamTerminals } from "@/api/me";
import type { MeExperiment } from "@/api/me";
import type { AppWords } from "@/lib/app-labels";
import { isArchived, withWorkStatus } from "@/lib/research-map";
import { cloudOn, deliveryMoving, foldCloud, foldTerminal, foldWork, parseCloud, parseTerminals, parseWorkMap, terminalsByExperiment, workStatus, type CloudSession, type Terminal, type WorkMap } from "@/lib/terminals";

export interface Store<T> { get: () => T; subscribe: (f: () => void) => () => void; refresh: () => void }

const AGAIN_MS = 30_000;

/** One kept value: `read` fills it, frames change it, and frames that land during a read are laid on its answer. */
export function liveStore<T>(empty: T, read: () => Promise<T>, frame: "terminal" | "work" | "cloudSession" | "repos", fold: (v: T, f: unknown) => T, moving: (v: T) => boolean = () => false): Store<T> {
	const subs = new Set<() => void>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let value = empty, off = false, reading = false, again = false, during: unknown[] = [], stop: (() => void) | null = null;
	const set = (v: T) => { if (v !== value) { value = v; subs.forEach((f) => f()); } };
	const refresh = () => {
		if (off || !subs.size) return;
		if (reading) { again = true; return; }
		clearTimeout(timer);
		reading = true; during = [];
		read().then((v) => set(during.reduce<T>(fold, v)))
			.catch((e) => {
				// Not there, or not for this person: say nothing and don't ask again until the page is loaded again.
				if (e instanceof MeApiError && [401, 403, 404].includes(e.status)) { off = true; set(empty); }
			})
			.finally(() => {
				reading = false;
				if (again) { again = false; refresh(); }
				else if (subs.size && moving(value)) timer = setTimeout(onShow, AGAIN_MS);
			});
	};
	const onFrame = (f: unknown) => { if (off) return; if (reading) during.push(f); set(fold(value, f)); };
	const onShow = () => { if (document.visibilityState === "visible") refresh(); };
	return {
		get: () => value, refresh,
		subscribe: (f) => {
			subs.add(f);
			if (!stop) {
				const end = streamTerminals({ [frame]: onFrame, open: refresh });
				document.addEventListener("visibilitychange", onShow);
				stop = () => { end(); document.removeEventListener("visibilitychange", onShow); };
				refresh();
			}
			return () => { subs.delete(f); if (!subs.size) { clearTimeout(timer); stop?.(); stop = null; } };
		},
	};
}

const NO_TERMINALS: Terminal[] = [];
const terminals = liveStore<Terminal[]>(NO_TERMINALS, () => me.terminals().then(parseTerminals), "terminal", foldTerminal);
const never = () => () => {};
export const useTerminals = (on = true): Terminal[] => useSyncExternalStore(on ? terminals.subscribe : never, on ? terminals.get : () => NO_TERMINALS);
/** Read the list now (the dialog opened). */
export const refreshTerminals = terminals.refresh;

const cloud = liveStore<CloudSession | null>(null, () => me.cloudSession().then(parseCloud), "cloudSession", foldCloud);
/** The person's session in the cloud: one at most. */
export const useCloudSession = (on = true): CloudSession | null => useSyncExternalStore(on ? cloud.subscribe : never, on ? cloud.get : () => null);
/** Read it now (the dialog opened). */
export const refreshCloudSession = cloud.refresh;

const NO_WORK: WorkMap = new Map();
const byApp = new Map<string, Store<WorkMap>>();
const NOT_READ: Store<WorkMap> = { get: () => NO_WORK, subscribe: never, refresh: () => {} };
function workOf(app: string): Store<WorkMap> {
	let s = byApp.get(app);
	if (!s) byApp.set(app, s = liveStore<WorkMap>(NO_WORK, () => me.appWork(app).then(parseWorkMap), "work", (v, f) => foldWork(v, app, f), deliveryMoving));
	return s;
}
/** Read it now (a delivery was approved). */
export const refreshAppWork = (app: string) => workOf(app).refresh();
/** null = this page doesn't need it: nothing is read. */
export function useAppWork(app: string | null): WorkMap {
	const s = app === null ? NOT_READ : workOf(app);
	return useSyncExternalStore(s.subscribe, s.get);
}

const ASLEEP = { text: "Archived", tone: "idle" } as const;

/** An app's experiments, each with no results standing where its Claude Code work stands (lib/research-map
 *  withWorkStatus). The same array for an app that doesn't name its experiments, and until a status changes. */
export function useTrackedExperiments(app: string, exps: MeExperiment[], L: AppWords): MeExperiment[] {
	const on = L.has("experiment");
	const list = useTerminals(on), work = useAppWork(on ? app : null), away = useCloudSession(on);
	const key = useMemo(() => {
		if (!on) return "";
		const open = terminalsByExperiment(list, app);
		return JSON.stringify(exps.map((e) => [e.id, isArchived(e) ? ASLEEP : workStatus(open.get(e.id), work.get(e.id), cloudOn(away, app, e.id))]));
	}, [on, list, work, away, app, exps]);
	return useMemo(() => {
		if (!key) return exps;
		const by = new Map(JSON.parse(key) as Array<[string, ReturnType<typeof workStatus>]>);
		return withWorkStatus(exps, L, (id) => by.get(id)!);
	}, [exps, L, key]);
}
