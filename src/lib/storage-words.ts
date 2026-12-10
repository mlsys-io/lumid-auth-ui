// Words for "your storage" (services Phase 4a, 2026-12-10). Pure and tested
// (storage-words.test.ts); the Services page and the app's Manage only place them.
//
// Source: identity GET /me/storage. Each scheduler shard measures the apps it
// keeps for you (slowly, every few hours) and pushes the sizes; the answer is
// per app and per kind, plus your memory banks and other files, plus your
// storage quota. Phase 4a only warns about the quota: nothing is refused or
// removed. Files on machines (Fleet) come from sandbox-control per site and
// keep their own words (storage-status.ts).

import { formatBytes } from "./storage-status";

export interface StorageSize { bytes: number; files: number }
export interface AppStorage { app: string; bytes: number; files: number; kinds: Record<string, StorageSize> }
export interface StorageQuota { used_bytes: number; limit_bytes: number; fraction: number; level: "ok" | "near" | "over" }
export interface MeStorage {
	measured: boolean;
	as_of?: string;
	partial: boolean;
	apps: AppStorage[];
	memory: StorageSize;
	other: StorageSize;
	total: StorageSize;
	quota: StorageQuota;
}

/** The answer, or null when it is not the per-app shape (an older identity
 *  answered {used_bytes, apps: <count>} from a tree it could not see). */
export function asStorage(v: unknown): MeStorage | null {
	if (!v || typeof v !== "object") return null;
	const o = v as Partial<MeStorage>;
	if (typeof o.measured !== "boolean" || !Array.isArray(o.apps) || !o.total || !o.quota) return null;
	return { ...o, memory: o.memory ?? { bytes: 0, files: 0 }, other: o.other ?? { bytes: 0, files: 0 } } as MeStorage;
}

/** What each kind holds, in the order they are shown. */
export const STORAGE_KINDS: Array<{ kind: string; label: string; about: string }> = [
	{ kind: "runs", label: "Runs", about: "every run's folder: its steps, logs and answers" },
	{ kind: "data", label: "Data", about: "the app's own data: seeds, datasets, saved results" },
	{ kind: "state", label: "State", about: "what the app keeps between runs" },
	{ kind: "app", label: "The app", about: "its code, prompts and workflows" },
	{ kind: "trash", label: "Trash", about: "deleted copies, kept so they can be brought back" },
];

const KIND_LABEL: Record<string, string> = Object.fromEntries(STORAGE_KINDS.map((k) => [k.kind, k.label]));

/** "measured 2 h ago", or that it has not been measured yet. */
export function measuredWords(iso: string | undefined, now = Date.now()): string {
	if (!iso) return "not measured yet";
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return "not measured yet";
	const s = Math.max(0, (now - t) / 1000);
	if (s < 120) return "measured just now";
	if (s < 3600) return `measured ${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `measured ${Math.floor(s / 3600)} h ago`;
	return `measured ${Math.floor(s / 86400)} d ago`;
}

/** The quota in one line; the warning is part of the words, never colour alone. */
export function quotaLine(q: StorageQuota | undefined): { text: string; level: StorageQuota["level"] } | null {
	if (!q || !(q.limit_bytes > 0)) return null;
	const base = `${formatBytes(q.used_bytes)} of ${formatBytes(q.limit_bytes)}`;
	if (q.level === "over") return { text: `${base} — over your storage quota. Nothing is removed; clear old runs or trash.`, level: "over" };
	if (q.level === "near") return { text: `${base} — nearly at your storage quota`, level: "near" };
	return { text: base, level: "ok" };
}

/** Top line for your apps: "4.2 GB across 3 apps · measured 2 h ago". */
export function appsSummary(v: MeStorage | null | undefined, now = Date.now()): string | null {
	if (!v) return null;
	if (!v.measured) return "Your apps have not been measured yet. Sizes appear within a few hours.";
	const n = v.apps.length;
	const apps = n === 0 ? "no apps" : n === 1 ? "1 app" : `${n} apps`;
	const floor = v.partial ? "at least " : "";
	return `${floor}${formatBytes(v.total.bytes)} across ${apps} · ${measuredWords(v.as_of, now)}`;
}

/** An app's kinds, largest first: "Runs 2.1 GB · Data 400 MB · Trash 300 MB". Empty kinds are left out. */
export function kindsLine(a: AppStorage | undefined, max = 3): string {
	if (!a) return "";
	const parts = Object.entries(a.kinds || {})
		.filter(([, s]) => s && s.bytes > 0)
		.sort((x, y) => y[1].bytes - x[1].bytes);
	const shown = parts.slice(0, max).map(([k, s]) => `${KIND_LABEL[k] ?? k} ${formatBytes(s.bytes)}`);
	if (parts.length > max) shown.push(`${parts.length - max} more`);
	return shown.join(" · ");
}

/** Memory and other files, which belong to you rather than one app. */
export function personalLine(v: MeStorage | null | undefined): string | null {
	if (!v?.measured) return null;
	const parts: string[] = [];
	if (v.memory?.bytes > 0) parts.push(`memory banks ${formatBytes(v.memory.bytes)}`);
	if (v.other?.bytes > 0) parts.push(`other files ${formatBytes(v.other.bytes)}`);
	return parts.length ? `Also yours, not one app's: ${parts.join(" · ")}` : null;
}

/** One app's rows for "This app's data": every kind in the fixed order, with its size or "nothing". */
export function appKeepsRows(a: AppStorage | undefined): Array<{ kind: string; label: string; about: string; size: string; empty: boolean }> {
	return STORAGE_KINDS.map((k) => {
		const s = a?.kinds?.[k.kind];
		const empty = !s || s.bytes <= 0;
		return { ...k, size: empty ? "nothing" : `${formatBytes(s.bytes)} · ${s.files.toLocaleString("en-US")} file${s.files === 1 ? "" : "s"}`, empty };
	});
}

/** A spec data entry (raw `data:` or legacy `datasets:`), as "what it reads". */
export interface ReadsRow { kind: "table" | "dataset" | "folder"; name: string; title: string; href?: string }

export function readsRows(spec: Record<string, unknown> | null | undefined): ReadsRow[] {
	if (!spec) return [];
	const raw = Array.isArray(spec.data) ? spec.data : Array.isArray(spec.datasets) ? spec.datasets : [];
	const out: ReadsRow[] = [];
	for (const d of raw as unknown[]) {
		if (typeof d === "string") { out.push({ kind: "dataset", name: d, title: `Dataset ${d}` }); continue; }
		if (!d || typeof d !== "object") continue;
		const e = d as Record<string, unknown>;
		const src = typeof e.source === "string" ? e.source : "";
		const table = typeof e.table === "string" ? e.table : src.startsWith("table:") ? src.slice(6).trim() : "";
		const path = typeof e.local_path === "string" ? e.local_path : src.startsWith("path:") ? src.slice(5) : "";
		const repo = typeof e.repo === "string" ? e.repo : src.startsWith("repo:") ? src.slice(5) : src && !table && !path ? src : "";
		const ver = e.version != null && e.version !== "" ? ` @ ${String(e.version)}` : "";
		if (table) out.push({ kind: "table", name: table, title: `A Data Warehouse table it reads: ${table}` });
		else if (repo) out.push({ kind: "dataset", name: `${repo}${ver}`, title: `A dataset repo it reads: ${repo}`, href: `https://xp.io/${repo}` });
		else if (path) out.push({ kind: "folder", name: path, title: `A folder in the app: ${path}` });
		else if (typeof e.id === "string" && e.id) out.push({ kind: "dataset", name: e.id, title: `Dataset ${e.id}` });
	}
	return out;
}
