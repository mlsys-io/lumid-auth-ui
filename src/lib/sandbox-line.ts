// The GPU sandbox line (identity Phase 5 step 2, 2026-12-10). A whole-GPU create that is not
// admitted yet is answered 202 {status: "waiting", words, retry_after_s, key} by sandbox-control
// when the page asks with `wait_in_line: true`; the page sends the same create again until it is
// admitted. A create nobody repeats within 90 s leaves the line, so the dialog must stay open.

export interface SandboxWaiting {
	status: "waiting";
	name?: string;
	words?: string;
	retry_after_s?: number;
	/** The line item key ("sbx-<hex>"); POST /me/services/cancel takes it. */
	key?: string;
	line?: { position?: number; title?: string };
}

/** The create's answer, if it says "waiting"; null for a created sandbox. */
export function sandboxWaiting(x: unknown): SandboxWaiting | null {
	if (!x || typeof x !== "object") return null;
	const o = x as Record<string, unknown>;
	return o.status === "waiting" ? (o as unknown as SandboxWaiting) : null;
}

/** How long to wait before asking again: what the site said, kept between 5 and 30 s. */
export function retryDelayMs(w: SandboxWaiting): number {
	const s = typeof w.retry_after_s === "number" && Number.isFinite(w.retry_after_s) ? w.retry_after_s : 10;
	return Math.min(30, Math.max(5, s)) * 1000;
}

/** What the dialog says while it waits. */
export function sandboxWaitingWords(w: SandboxWaiting, site: string): string {
	const pos = w.line?.position;
	const head = (w.words && w.words.trim()) || (pos ? `#${pos} in line for a GPU at ${site}` : `In line for a GPU at ${site}`);
	return `${head}. Keep this open to keep your place; it starts by itself when it's your turn.`;
}
