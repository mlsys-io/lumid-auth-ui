// selection-url — the experiment (or version) open on the map is an ADDRESS, and
// Compare's back link returns to it with its ticks (R15 UI/UX 10: "an experiment
// has no link of its own, refresh closes it, and back from Compare loses the open
// experiment and the ticks"). Pure; tested in selection-url.test.ts.
//
//   /studio/apps/:app?exp=<expId>[&version=<versionId>][&pick=<expId>:<versionId>,…]
//
// `pick` is the ticked versions; the experiment's panel and the List both read it once.

import type { SideRef } from "@/lib/compare-sides";

const enc = encodeURIComponent;

/** The map's selection ("exp:<id>", "ver:<exp>:<version>") as address parameters; nothing for any other node. */
export function selectionQuery(selected: string | null): { exp: string | null; version: string | null } {
	if (selected?.startsWith("exp:")) return { exp: selected.slice(4), version: null };
	if (selected?.startsWith("ver:")) {
		const rest = selected.slice(4), i = rest.indexOf(":");
		if (i > 0) return { exp: rest.slice(0, i), version: rest.slice(i + 1) };
	}
	return { exp: null, version: null };
}

/** The selection an address names, or null. */
export function selectionFromQuery(exp: string | null | undefined, version?: string | null): string | null {
	if (!exp) return null;
	return version ? `ver:${exp}:${version}` : `exp:${exp}`;
}

/** The ticked versions an address names ("<exp>:<version>,…"). */
export function picksFromQuery(pick: string | null | undefined): Array<{ exp: string; version: string }> {
	const out: Array<{ exp: string; version: string }> = [];
	for (const part of (pick ?? "").split(",")) {
		const i = part.indexOf(":");
		if (i > 0 && i < part.length - 1) out.push({ exp: part.slice(0, i), version: part.slice(i + 1) });
	}
	return out;
}

/** An experiment's (or version's) own link, to share. */
export function experimentHref(app: string, exp: string, version?: string): string {
	return `/studio/apps/${enc(app)}?exp=${enc(exp)}${version ? `&version=${enc(version)}` : ""}`;
}

/** Where Compare's back link goes: the experiment the versions came from, ticks kept; several
 *  experiments → the List with its ticks; runs only → the app. */
export function compareBackHref(app: string, refs: readonly SideRef[]): string {
	const versions = refs.filter((r): r is Extract<SideRef, { kind: "version" }> => r.kind === "version");
	const base = `/studio/apps/${enc(app)}`;
	if (!versions.length) return base;
	const pick = versions.map((v) => `${enc(v.exp)}:${enc(v.version)}`).join(",");
	const exps = [...new Set(versions.map((v) => v.exp))];
	return exps.length === 1 ? `${base}?exp=${enc(exps[0])}&pick=${pick}` : `${base}?view=list&pick=${pick}`;
}
