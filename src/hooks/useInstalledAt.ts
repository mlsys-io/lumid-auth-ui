// useInstalledAt(app) — when the person's current install of `app` completed (identity #387 `installed_at` on /me/apps),
// as epoch ms; null until known, or when identity does not send it (then every run counts, as before).
// One shared /me/apps read for the page (kept 60 s), read again when an install, uninstall or copy changes the apps.
// What it decides is in lib/this-install (pure, tested).

import { useEffect, useSyncExternalStore } from "react";
import { me } from "@/api/me";
import { installedMs } from "@/lib/this-install";

const times = new Map<string, number | null>();
const subs = new Set<() => void>();
let readAt = 0;
let reading: Promise<void> | null = null;
let version = 0;
const FRESH_MS = 60_000;

function read(force = false): Promise<void> {
	if (reading) return reading;
	if (!force && Date.now() - readAt < FRESH_MS) return Promise.resolve();
	reading = me.listApps().then((r) => {
		const next = new Map<string, number | null>();
		for (const a of r.apps || []) next.set(a.name, installedMs((a as { installed_at?: unknown }).installed_at));
		let changed = next.size !== times.size;
		for (const [k, v] of next) if (times.get(k) !== v) changed = true;
		times.clear();
		for (const [k, v] of next) times.set(k, v);
		readAt = Date.now();
		if (changed) { version++; subs.forEach((f) => f()); }
	}).catch(() => { /* kept as it was */ }).finally(() => { reading = null; });
	return reading;
}

let listening = false;
function listen() {
	if (listening || typeof window === "undefined") return;
	listening = true;
	window.addEventListener("studio:data", (e) => {
		const scopes = (e as CustomEvent<{ scopes?: unknown }>).detail?.scopes;
		if (Array.isArray(scopes) && scopes.includes("apps")) void read(true);
	});
}

/** The install time for `app` (ms), reading /me/apps when it is not known yet. For loaders outside React. */
export async function installedAtOf(app: string): Promise<number | null> {
	listen();
	await read();
	return times.get(app) ?? null;
}

/** What is known now, without reading (null when not read yet or not sent). */
export function installedAtNow(app: string): number | null { return times.get(app) ?? null; }

export function useInstalledAt(app: string | null | undefined): number | null {
	useEffect(() => { listen(); void read(); }, [app]);
	useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => version, () => 0);
	return app ? times.get(app) ?? null : null;
}
