// form-checks — what a typed value must be, said before submit (R15 bug 9).
//
// New experiment took abc and 999 for "Max concurrency" although the page said
// "1 to 64" and the runs failed afterwards with half a sentence; a workflow's
// limit took abc and silently saved no limit. Pure; tested in form-checks.test.ts.

export interface Range { min: number; max: number }

/** What a knob DECLARES about its values (`min`/`max`/`integer`/`strict` in the module's `knobs:`), as the
 *  platform lists them. Declared limits win over anything read out of the prose in `about`. */
export interface ValueRule { min?: number; max?: number; integer?: boolean; /** only the suggested values are allowed */ strict?: boolean }

/** The rule a knob declares, or undefined when it declares none (then its prose and values decide). */
export function knobRule(k: { min?: number; max?: number; integer?: boolean; strict?: boolean }): ValueRule | undefined {
	const r: ValueRule = {};
	if (Number.isFinite(k.min)) r.min = k.min;
	if (Number.isFinite(k.max)) r.max = k.max;
	if (typeof k.integer === "boolean") r.integer = k.integer;
	if (k.strict === true) r.strict = true;
	return Object.keys(r).length ? r : undefined;
}

const NUM = "-?\\d+(?:\\.\\d+)?";
// A word that makes the next two numbers LABELS, not bounds: "exercises 9.2 to 9.3", "tasks 9.2 and 9.3".
const LABEL_BEFORE = /(?:exercises?|tasks?|sections?|chapters?|steps?|ex\.?|§)\s*$/i;

/** A range a setting's description states: "1 to 64", "1..64", "1-64", "between 1 and 64", "range 1–64".
 *  null when it states none. Prefer declaring `min`/`max` on the knob: this reads prose, so it takes only
 *  an explicit pair and skips numbers that are labels ("9.2 and 9.3: 1 to 64" is 1 to 64, not 9.2 to 9.3). */
export function rangeOf(about: string | undefined): Range | null {
	const a = (about ?? "").replace(/[–—]/g, "-");
	const re = new RegExp(`(range(?:\\s+of)?\\s+|between\\s+|from\\s+)?(?<![\\w.])(${NUM})\\s*(to|\\.\\.|-|and|…)\\s*(${NUM})`, "gi");
	for (let m = re.exec(a); m; m = re.exec(a)) {
		const cue = !!m[1], sep = m[3].toLowerCase();
		// "and" joins two bounds only after "between"; otherwise it lists things ("9.2 and 9.3").
		if (sep === "and" && !/^between/i.test(m[1] ?? "")) continue;
		// Two labels, not bounds: "exercises 9.2 to 9.3".
		if (!cue && LABEL_BEFORE.test(a.slice(0, m.index))) continue;
		const min = Number(m[2]), max = Number(m[4]);
		if (Number.isFinite(min) && Number.isFinite(max) && min < max) return { min, max };
	}
	return null;
}

const num = (s: string) => (/^\s*-?\d+(\.\d+)?\s*$/.test(s) ? Number(s) : NaN);

/** Why `text` can't be a value of the setting `title`, or null. A setting whose declared `rule` (or, failing
 *  that, whose description) states a range, or whose suggested values are all numbers, takes numbers, inside
 *  the range when there is one. A `strict` setting takes only its suggested values. Any other takes any text. */
export function valueProblem(title: string, values: string[], about: string | undefined, text: string, rule?: ValueRule): string | null {
	const t = text.trim();
	if (!t) return null;
	if (rule?.strict && values.length > 0 && !values.includes(t)) return `${title} takes one of ${values.join(", ")}. "${t}" isn't one.`;
	const range: Range | null = rule && (rule.min !== undefined || rule.max !== undefined)
		? { min: rule.min ?? -Infinity, max: rule.max ?? Infinity } : rangeOf(about);
	const numeric = !!range || rule?.integer !== undefined || (values.length > 0 && values.every((v) => Number.isFinite(num(v))));
	if (!numeric) return null;
	const n = num(t);
	const lo = range && Number.isFinite(range.min), hi = range && Number.isFinite(range.max);
	const allowed = range ? (lo && hi ? ` from ${range.min} to ${range.max}` : lo ? ` of at least ${range.min}` : hi ? ` of at most ${range.max}` : "") : "";
	if (!Number.isFinite(n)) return `${title} takes a number${allowed}. "${t}" isn't one.`;
	if (range && (n < range.min || n > range.max)) {
		return `${title} must be ${lo && hi ? `${range.min} to ${range.max}` : lo ? `at least ${range.min}` : `at most ${range.max}`}. ${t} is outside that.`;
	}
	// A declared rule says whether it is whole; only prose and suggested values are guessed from.
	const whole = rule?.integer ?? (rule ? false : values.length > 0 ? values.every((v) => Number.isInteger(num(v))) : !!range && Number.isInteger(range.min) && Number.isInteger(range.max));
	if (whole && !Number.isInteger(n)) return `${title} takes a whole number${allowed}. ${t} isn't one.`;
	return null;
}

/** A goal's limit as typed: the problem in one whole sentence, or null (a limit with
 *  no metric and no value is no limit). */
export function limitProblem(metric: string, value: string): string | null {
	const hasMetric = !!metric.trim(), v = value.trim();
	if (!hasMetric && !v) return null;
	if (hasMetric && !v) return "Give the limit a number, like 700.";
	if (!Number.isFinite(Number(v)) || !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v)) return `A limit is a number, like 700. "${v}" isn't one.`;
	if (!hasMetric) return "Pick which number the limit is on.";
	return null;
}
