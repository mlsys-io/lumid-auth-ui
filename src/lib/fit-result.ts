// fit-result — a step that says whether a design fits in memory, read from its numbers (H6, round 16: "Compose
// already says it does not fit, but not prominently enough").
//
// The contract is one declared number, `fits_memory` (1 = fits, 0 = doesn't; a boolean is read the same), and four
// optional ones that explain it. Any service may report them; nothing here names an app or a step:
//   fits_memory        1 / 0
//   kv_needed_gib      memory the design's cache needs
//   usable_gib         memory the card leaves for it
//   requests_that_fit  how many requests the memory holds at once
//   max_concurrency    how many the design asks to run at once
// Pure; tested in fit-result.test.ts.

export interface FitResult {
	/** The step said it fits (true) or doesn't (false). */
	fits: boolean;
	/** "Doesn't fit in GPU memory: …" for a miss; "" when it fits (nothing to warn about). */
	words: string;
}

const num = (v: unknown): number | null => {
	if (typeof v === "boolean") return v ? 1 : 0;
	if (typeof v === "string" && v.trim() !== "") v = Number(v);
	return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const gib = (x: number) => `${Number.isInteger(x) ? x : x.toFixed(1)} GiB`;

/** What a step's numbers say about memory, or null when they say nothing (no `fits_memory`). */
export function fitOf(numbers: Record<string, unknown> | null | undefined): FitResult | null {
	const flag = num(numbers?.fits_memory);
	if (flag == null) return null;
	if (flag !== 0) return { fits: true, words: "" };
	const need = num(numbers?.kv_needed_gib), have = num(numbers?.usable_gib);
	const fit = num(numbers?.requests_that_fit), asks = num(numbers?.max_concurrency);
	const parts: string[] = [];
	if (need != null && have != null) parts.push(`it needs ${gib(need)} of cache and ${gib(have)} is usable`);
	if (fit != null && asks != null && asks > fit) parts.push(`${fit} request${fit === 1 ? "" : "s"} fill${fit === 1 ? "s" : ""} the memory, but max concurrency is ${asks}`);
	return { fits: false, words: `Doesn't fit in GPU memory${parts.length ? `: ${parts.join("; ")}` : ""}` };
}
