// A shared read whose answer belongs to one signed-in person. The sandbox-usage reads (admin/fm/sbx-data) are module
// caches shared by every surface on the page, and logout does not reload the page: without an owner on each answer,
// user B would be drawn user A's boxes, and a failed read would re-serve A's list. No React here, so it is tested.
//
// Rules: every answer carries the viewer it was asked for; a change of viewer (sign-out, another person) empties every
// read and anything kept per person; an answer that lands after the viewer changed is dropped; `current()` answers only
// for the viewer now.
import type { SbxSandbox } from "./legacy-gpu";

export type Owned<T> = { data: T | null; loading: boolean; at: number; owner: string | null };

/** Who the module's answers belong to, and what to empty when that changes. */
export function viewerStore() {
	let v: string | null = null;
	const clears: (() => void)[] = [];
	const clear = (next: string | null = null) => { v = next; for (const c of clears) c(); };
	return {
		get: () => v,
		/** A different person than the current one empties everything first; the same person is a no-op. */
		take(next: string | null) { if (next !== v) clear(next); },
		/** Empty everything (sign-out, session expired), now owned by `next`. */
		clear,
		onClear(f: () => void) { clears.push(f); },
	};
}
export type ViewerStore = ReturnType<typeof viewerStore>;

/** One request in flight, one answer, for one person. `subscribe` gets every new answer. */
export function ownedRead<T>(viewer: ViewerStore, load: () => Promise<T>, onClear?: () => void, now: () => number = Date.now) {
	const empty = (owner: string | null): Owned<T> => ({ data: null, loading: true, at: 0, owner });
	let snap: Owned<T> = empty(viewer.get());
	let gen = 0;
	let inFlight: Promise<void> | null = null;
	const subs = new Set<(s: Owned<T>) => void>();
	const publish = (next: Owned<T>) => { snap = next; for (const f of subs) f(next); };
	viewer.onClear(() => {
		gen += 1; // an answer still on its way belongs to the person before: dropped when it lands
		inFlight = null;
		snap = empty(viewer.get());
		onClear?.();
	});
	const reload = (): Promise<void> => {
		if (inFlight) return inFlight;
		const g = gen;
		const owner = viewer.get();
		publish({ ...snap, loading: true });
		const p: Promise<void> = (async () => {
			const data = await load();
			if (g === gen) publish({ data, loading: false, at: now(), owner });
		})().finally(() => { if (inFlight === p) inFlight = null; });
		inFlight = p;
		return p;
	};
	return {
		reload,
		snap: () => snap,
		/** The answer, if it is still the current viewer's. */
		current: (): T | null => (snap.owner === viewer.get() ? snap.data : null),
		subscribe(f: (s: Owned<T>) => void) { subs.add(f); return () => { subs.delete(f); }; },
		subscribers: () => subs.size,
	};
}

/** Your own sbx list, plus your lum.id username, as one answer. */
export interface MineList { list: SbxSandbox[]; error: { status: number | null } | null; me: string | null }

/** The loader of your own list. A failed read keeps the last list — but only this person's, never the one before. */
export function mineLoader(viewer: ViewerStore, deps: {
	username: () => Promise<string | null>; list: () => Promise<SbxSandbox[]>; statusOf: (e: unknown) => number | null;
}) {
	let last: { owner: string | null; list: SbxSandbox[] } = { owner: null, list: [] };
	let me: { owner: string | null; name: string | null } | null = null;
	const load = async (): Promise<MineList> => {
		const owner = viewer.get();
		if (!me || me.owner !== owner) {
			let name: string | null = null;
			try { name = await deps.username(); } catch { name = null; }
			me = { owner, name };
		}
		const myName = me.owner === owner ? me.name : null;
		try {
			const list = await deps.list();
			if (viewer.get() === owner) last = { owner, list };
			return { list, error: null, me: myName };
		} catch (e) {
			// A failed read is said, never drawn as "no sandboxes": keep this person's last answer.
			return { list: last.owner === owner ? last.list : [], error: { status: deps.statusOf(e) }, me: myName };
		}
	};
	const clear = () => { last = { owner: null, list: [] }; me = null; };
	return { load, clear };
}
