// run-skip — a run that never started because there was no room for it, in
// words (services batch 2, 2026-12-11). Two kinds:
//   storage — your apps are at or over your storage quota, so identity refused
//             it (Run now answers 409 `not_started`; a scheduled one is filed
//             with outcome `skipped_storage`);
//   memory  — the scheduler had no memory free in time (outcome `skipped_memory`).
// Neither is a failure of the workflow: each says "Skipped: …" with the reason
// identity or the scheduler wrote, word for word. Pure and tested (run-skip.test.ts).

export type SkipKind = "storage" | "memory";

const CODES: Record<string, SkipKind> = {
	skipped_storage: "storage", quota_exceeded_storage: "storage", storage_full: "storage", over_storage_quota: "storage",
	skipped_memory: "memory", memory_wait: "memory",
};

// Identity's refusal sentence ("Not started: your apps use 21.3 of 20 GB (measured 2 h ago). …").
const STORAGE_WORDS = /^not started: your apps use\b|\bover (?:your|their) storage quota\b/i;

/** Which skip any of these values says (an outcome code, a reason code, or the words), or null. */
export function skipKind(...values: unknown[]): SkipKind | null {
	for (const v of values) {
		if (typeof v !== "string") continue;
		const t = v.trim();
		if (!t) continue;
		const code = CODES[t.toLowerCase()];
		if (code) return code;
		if (STORAGE_WORDS.test(t)) return "storage";
	}
	return null;
}

export const SKIP_LABEL: Record<SkipKind, string> = {
	storage: "Skipped: storage full",
	memory: "Skipped: no memory free",
};

const SKIP_DEFAULT: Record<SkipKind, string> = {
	storage: "Your apps are at or over your storage quota, so it didn't start. Empty trash or remove old runs in Manage, then run it again.",
	memory: "There was no memory free to start it in time. It runs again at its next time.",
};

/** Why it was skipped: the first value that is a sentence (not a code), else the kind's own words. */
export function skipSentence(kind: SkipKind, ...said: unknown[]): string {
	for (const v of said) {
		if (typeof v !== "string") continue;
		const t = v.trim();
		if (t && !/^[a-z0-9]+(_[a-z0-9]+)*$/.test(t)) return t.charAt(0).toUpperCase() + t.slice(1);
	}
	return SKIP_DEFAULT[kind];
}

/** A run refused before it started (identity's runNowRefuse shape: 429 for too
 *  many presses, 409 over the storage quota) says why in `data.reason`; that
 *  sentence becomes the error's message, word for word. null otherwise. */
export function notStartedReason(json: unknown): string | null {
	const d = (json as { data?: { status?: unknown; reason?: unknown } } | null)?.data;
	return d && d.status === "not_started" && typeof d.reason === "string" && d.reason.trim() ? d.reason.trim() : null;
}
