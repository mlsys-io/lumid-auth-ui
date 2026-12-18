// input-diff — what a derived workflow changes against the one it was made from, in words, so its card can say
// "Model → llm-0.6b" instead of leaving the reader to open both and compare (round 16, Zheng 4).
//
// Generic: it reads only the two input objects. A nested object input (the simulator's `overrides`) is walked to its
// leaves; a leaf's name comes from `titleFor` (the service's own title for the knob, when one is known) or from the
// key itself ("max_concurrency" → "Max concurrency"). Pure; tested in r15-ux.test.ts.

import { inputLabel } from "./modules";

export interface InputChange { path: string; label: string; from: unknown; to: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function leaves(v: unknown, path: string, out: Map<string, unknown>): void {
	if (isObj(v) && Object.keys(v).length) for (const [k, x] of Object.entries(v)) leaves(x, path ? `${path}.${k}` : k, out);
	else if (path) out.set(path, v);
}

/** The leaves whose value differs between `parent` and `own` (own-only leaves have `from: undefined`; a leaf the
 *  derived workflow no longer sets is not a change — the steps fall back to their own default). Order: own's. */
export function inputChanges(parent: Record<string, unknown> | undefined, own: Record<string, unknown> | undefined, titleFor?: (path: string) => string | undefined): InputChange[] {
	const a = new Map<string, unknown>(), b = new Map<string, unknown>();
	leaves(parent ?? {}, "", a);
	leaves(own ?? {}, "", b);
	const out: InputChange[] = [];
	for (const [path, to] of b) {
		const from = a.get(path);
		if (JSON.stringify(from) === JSON.stringify(to)) continue;
		out.push({ path, label: titleFor?.(path) ?? inputLabel(path.slice(path.lastIndexOf(".") + 1)), from, to });
	}
	return out;
}

const word = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/** "Model → llm-0.6b · Max concurrency 32 → 8"; null when nothing differs. At most `max` changes, then "+N more". */
export function inputChangeWords(changes: readonly InputChange[], max = 3): string | null {
	if (!changes.length) return null;
	const part = (c: InputChange) => (c.from === undefined ? `${c.label} → ${word(c.to)}` : `${c.label} ${word(c.from)} → ${word(c.to)}`);
	const shown = changes.slice(0, max).map(part);
	return shown.join(" · ") + (changes.length > max ? ` · +${changes.length - max} more` : "");
}
