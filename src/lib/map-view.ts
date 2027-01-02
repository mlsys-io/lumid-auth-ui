// map-view — which way the research space is shown: a Graph or a List, and, inside the Graph, a Tilted or Flat camera.
//
// Round 16 had Graph | Tree | List. Tree was the same map drawn flat, left to right, so (operator, 2026-12-18: "graph
// and tree are basically same thing") it became a camera option inside the Graph: Tilted (the angled 3D view, the
// default) or Flat (what Tree was). Old links and kept choices still work: ?view=tree is Graph + Flat, and a kept
// "tree" is moved to Graph + Flat. The address says `view=list` for the List, `view=tree` for Graph + Flat (so links
// made before the change keep their meaning) and nothing for the tilted Graph. Pure but for the storage handed in,
// which may be absent or throw (private window): then the choice lives for the page only. Tested in map-view.test.ts.

export type MapShow = "graph" | "list";
export interface MapView { show: MapShow; flat: boolean }

export const VIEW_KEY = "research-view";
export const CAMERA_KEY = "research-camera";

/** What the branches of the graph are, for an app that lists repositories (lib/repos). Kept per app. */
export type MapBy = "area" | "repo";
export const byKey = (app: string) => `research-by:${app}`;
export function loadBy(store: KV | null | undefined, app: string): MapBy {
	try { return store?.getItem(byKey(app)) === "repo" ? "repo" : "area"; } catch { return "area"; }
}
export function saveBy(store: KV | null | undefined, app: string, by: MapBy): void {
	try { store?.setItem(byKey(app), by); } catch { /* private mode: it lasts for the page */ }
}

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** What an address asks for, or null when it says nothing usable. `tree` is the old name of Graph + Flat. */
export function viewFromAddress(v: string | null): MapView | null {
	if (v === "list") return { show: "list", flat: false };
	if (v === "tree") return { show: "graph", flat: true };
	if (v === "graph") return { show: "graph", flat: false };
	return null;
}

/** The address value for a view: undefined (no parameter) for the tilted Graph. */
export function addressOf(v: MapView): string | undefined {
	if (v.show === "list") return "list";
	return v.flat ? "tree" : undefined;
}

/** The kept choice. A kept "tree" (the old third option) reads as Graph + Flat and is rewritten in the new form. */
export function loadView(store: KV | null | undefined): MapView {
	let show: MapShow = "graph";
	let flat = false;
	try {
		const s = store?.getItem(VIEW_KEY);
		const c = store?.getItem(CAMERA_KEY);
		if (s === "list") show = "list";
		// The camera is its own key; only the old "tree" value (no camera key yet) means Flat.
		if (c === "flat") flat = true;
		else if (c !== "tilted" && s === "tree") flat = true;
		if (s === "tree") saveView(store, { show: "graph", flat });
	} catch { /* blocked storage: the defaults */ }
	return { show, flat };
}

export function saveView(store: KV | null | undefined, v: MapView): void {
	try {
		store?.setItem(VIEW_KEY, v.show);
		store?.setItem(CAMERA_KEY, v.flat ? "flat" : "tilted");
	} catch { /* private mode: it lasts for the page */ }
}

/** The view to open on: the address wins, else the kept choice. */
export function startView(address: string | null, store: KV | null | undefined): MapView {
	return viewFromAddress(address) ?? loadView(store);
}
