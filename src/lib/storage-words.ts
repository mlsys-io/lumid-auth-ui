// Words for "your storage" (services Phase 4a, 2026-12-10). Pure and tested
// (storage-words.test.ts); the Services page and the app's Manage only place them.
//
// Source: identity GET /me/storage. Each scheduler shard measures the apps it
// keeps for you (slowly, every few hours) and pushes the sizes; the answer is
// per app and per kind, plus your memory banks and other files, plus your
// storage quota. At or over the quota, new app runs are refused (batch 2);
// nothing is removed. Files on machines (Fleet) come from sandbox-control per site and
// keep their own words (storage-status.ts).

import { formatBytes } from "./storage-status";

export interface StorageSize { bytes: number; files: number }
/** One app's retention and what a cleanup WOULD remove under it (a dry run; services 4b). Null days = forever. */
export interface AppRetention {
	keep_runs_days: number | null;
	keep_trash_days: number | null;
	runs_source: string;
	trash_source: string;
	runs_n: number;
	runs_bytes: number;
	trash_n: number;
	trash_bytes: number;
	kept_runs: number;
}
export interface AppStorage { app: string; bytes: number; files: number; kinds: Record<string, StorageSize>; retention?: AppRetention }
/** The dry run summed over your apps. Removal is "off" until the operator turns it on. */
export interface StorageCleanup { runs_n: number; runs_bytes: number; trash_n: number; trash_bytes: number; removal: string }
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
	/** Whose number the quota is: Lumid's default, or one the operator set for you (batch 2). */
	quota_source?: QuotaSource;
	cleanup?: StorageCleanup;
}
export type QuotaSource = "default" | "set";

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
export function measuredWords(iso: string | null | undefined, now = Date.now()): string {
	if (!iso) return "not measured yet";
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return "not measured yet";
	const s = Math.max(0, (now - t) / 1000);
	if (s < 120) return "measured just now";
	if (s < 3600) return `measured ${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `measured ${Math.floor(s / 3600)} h ago`;
	return `measured ${Math.floor(s / 86400)} d ago`;
}

/** Whose quota it is, in words (identity's `quota_source`; older answers have none). */
export function quotaSourceWords(source: QuotaSource | string | undefined): string | null {
	if (source === "set") return "your quota, set by the operator";
	if (source === "default") return "the default quota";
	return null;
}

/** At or over the quota, new app runs are refused (scheduled ones are filed
 *  "Skipped: storage full"), so the warning says so (batch 2, 2026-12-11). */
export const OVER_QUOTA_WORDS = "Over your storage quota: new runs won't start until you free space. Empty trash or remove old runs in Manage.";

/** The quota in one line; the warning is part of the words, never colour alone. */
export function quotaLine(q: StorageQuota | undefined, source?: QuotaSource | string): { text: string; level: StorageQuota["level"] } | null {
	if (!q || !(q.limit_bytes > 0)) return null;
	const whose = quotaSourceWords(source);
	const base = `${formatBytes(q.used_bytes)} of ${formatBytes(q.limit_bytes)}${whose ? ` (${whose})` : ""}`;
	if (q.level === "over" || q.used_bytes >= q.limit_bytes) return { text: `${base}. ${OVER_QUOTA_WORDS}`, level: "over" };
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

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "for 90 days" · "for 12 weeks" · "forever". */
function keepFor(days: number | null): string {
	if (days == null) return "forever";
	if (days % 7 === 0 && days >= 14) return `for ${days / 7} weeks`;
	return `for ${days} days`;
}

const SOURCE_WORDS: Record<string, string> = { default: "Lumid's default", app: "set by the app", install: "set for your install" };

/** "Keeps runs for 90 days (Lumid's default) · trash for 30 days (set by the app)". */
export function retentionLine(r: AppRetention | undefined): string | null {
	if (!r) return null;
	const src = (s: string) => (SOURCE_WORDS[s] ? ` (${SOURCE_WORDS[s]})` : "");
	return `Keeps runs ${keepFor(r.keep_runs_days)}${src(r.runs_source)} · trash ${keepFor(r.keep_trash_days)}${src(r.trash_source)}`;
}

/** What a cleanup would remove for one app, in words; never claims anything was removed. */
export function cleanupLine(r: AppRetention | undefined): string | null {
	if (!r) return null;
	const parts: string[] = [];
	if (r.runs_n > 0) parts.push(`${plural(r.runs_n, "run")} (${formatBytes(r.runs_bytes)})`);
	if (r.trash_n > 0) parts.push(`${plural(r.trash_n, "trash entry", "trash entries")} (${formatBytes(r.trash_bytes)})`);
	const kept = r.kept_runs > 0 ? ` Kept runs (${r.kept_runs.toLocaleString("en-US")}) and each workflow's newest run always stay.` : " Kept runs and each workflow's newest run always stay.";
	if (parts.length === 0) return `Nothing is old enough to clean up.${kept}`;
	return `A cleanup would remove ${parts.join(" and ")}. Cleanup is off: nothing has been removed.${kept}`;
}

/** Over all your apps: "If cleanup were on, it would free 1.3 GB (212 runs · 3 trash entries). It is off." */
export function cleanupSummary(c: StorageCleanup | undefined): string | null {
	if (!c) return null;
	const bytes = (c.runs_bytes || 0) + (c.trash_bytes || 0);
	if ((c.runs_n || 0) + (c.trash_n || 0) === 0) return null;
	const parts = [c.runs_n > 0 ? plural(c.runs_n, "old run") : "", c.trash_n > 0 ? plural(c.trash_n, "trash entry", "trash entries") : ""].filter(Boolean);
	return `If cleanup were on, it would free ${formatBytes(bytes)} (${parts.join(" · ")}). It is off; nothing has been removed.`;
}

// ── The operator's "Set quota" (batch 2): GET/PATCH /api/v1/admin/storage-quota ──

/** One person's quota as the operator reads it. */
export interface AdminStorageQuota {
	email: string;
	sub: string;
	quota_bytes: number;
	quota_source: QuotaSource;
	used_bytes: number;
	/** When their apps were last measured; null when never. */
	as_of?: string | null;
}

const GIB = 1024 ** 3;

/** The form's starting text: the set quota in GB, or empty when they have the default. */
export function quotaGbText(q: Pick<AdminStorageQuota, "quota_bytes" | "quota_source"> | null | undefined): string {
	if (!q || q.quota_source !== "set" || !(q.quota_bytes > 0)) return "";
	return String(Math.round((q.quota_bytes / GIB) * 100) / 100);
}

/** The form's GB text as the PATCH value: empty = back to the default (null);
 *  else 1 to 10000 GB, fractions allowed (identity's range), or the problem in words. */
export function quotaGbValue(text: string): { gb: number | null } | { problem: string } {
	const t = text.trim();
	if (t === "") return { gb: null };
	const n = Number(t);
	if (!Number.isFinite(n) || n < 1 || n > 10000) return { problem: "Quota is from 1 to 10000 GB (fractions are fine), or empty for the default." };
	return { gb: n };
}

/** "Uses 4.2 GB of 20.0 GB (the default quota) · measured 2 h ago" for the person looked up. */
export function adminQuotaWords(q: AdminStorageQuota, now = Date.now()): string {
	const whose = q.quota_source === "set" ? "set for them" : q.quota_source === "default" ? "the default quota" : null;
	const of = q.quota_bytes > 0 ? ` of ${formatBytes(q.quota_bytes)}${whose ? ` (${whose})` : ""}` : "";
	return `Uses ${formatBytes(q.used_bytes)}${of} · ${measuredWords(q.as_of, now)}`;
}

/** A plain email check before asking: something@something. */
export function looksLikeEmail(text: string): boolean {
	return /^[^\s@]+@[^\s@]+$/.test(text.trim());
}
