// A grid of two settings, as New experiment writes it (2026-12-14, operator on My Serving Lab's goal landscape:
// "for simulation workflow, I want to see meshes instead of lines in the 3d plot"; "so as GPU runs, at least covering
// 2d parameters"). Each experiment used to vary ONE setting, so the landscape could only draw lines; a surface needs
// runs on a grid of two. One version per combination.
//
// A grid version's description keeps every setting as "<name> = <value>", joined by " · "
// ("Max concurrency = 8 · Model = llm-0.6b"): readable as it stands, and parsed back here for the short label.
// No pure-import dependencies, so `research-map` and `setups` can both use it.

/** More combinations than this and the form says what it would cost. */
export const GRID_CAP = 12;

const SEP = " · ";

/** "Max concurrency = 8 · Model = llm-0.6b". */
export function gridDescription(pairs: Array<[string, string]>): string {
	return pairs.map(([k, v]) => `${k.trim()} = ${v.trim()}`).join(SEP);
}

/** The settings of a grid version's description, or null when it isn't one (one setting, or free text). */
export function gridPairs(description: string | undefined | null): Array<[string, string]> | null {
	const parts = (description ?? "").trim().split(SEP);
	if (parts.length < 2) return null;
	const pairs = parts.map((p) => /^([^=\n]{1,32}?) = ([^=\n]+)$/.exec(p.trim()));
	return pairs.every(Boolean) ? pairs.map((m) => [m![1].trim(), m![2].trim()] as [string, string]) : null;
}

/** A setting's name inside a sentence: lower case, acronyms kept ("Max concurrency" → "max concurrency", "GPU" stays). */
export function inSentenceName(title: string): string {
	return title.split(" ").map((w) => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase())).join(" ");
}

/** The version's short label: "Max concurrency 8 · model llm-0.6b". */
export function gridLabel(pairs: Array<[string, string]>): string {
	return pairs.map(([k, v], i) => `${i ? inSentenceName(k) : k} ${v}`).join(SEP);
}

/** Only what changed: "8 · llm-0.6b" (the setting names live on the experiment, not on every version). */
export function gridValues(pairs: Array<[string, string]>): string {
	return pairs.map(([, v]) => v).join(SEP);
}

/** What the grid tries, in one line: "4 · 8 · 16 max concurrency × llm-0.6b · llm-1.7b model". */
export function gridAsksWords(a: { title: string; values: string[] }, b: { title: string; values: string[] }): string {
	return `${a.values.join(SEP)} ${inSentenceName(a.title)} × ${b.values.join(SEP)} ${inSentenceName(b.title)}`;
}

/** Past the cap: the count, and what a pass costs. null at or under it. */
export function gridWarning(n: number, cap = GRID_CAP): string | null {
	if (n <= cap) return null;
	return `${n} combinations is a lot: that's ${n} versions, so running each once is ${n} runs. Fewer values keep it to ${cap} or under. Nothing runs until you press Run.`;
}
