// form-checks — what a typed value must be, said before submit (R15 bug 9).
//
// New experiment took abc and 999 for "Max concurrency" although the page said
// "1 to 64" and the runs failed afterwards with half a sentence; a workflow's
// limit took abc and silently saved no limit. Pure; tested in form-checks.test.ts.

export interface Range { min: number; max: number }

/** A range a setting's description states: "1 to 64", "1..64", "1-64",
 *  "between 1 and 64", "range 1–64". null when it states none. */
export function rangeOf(about: string | undefined): Range | null {
	const a = (about ?? "").replace(/[–—]/g, "-");
	const m = /(?:range(?:\s+of)?\s+|between\s+|from\s+|\b)(-?\d+(?:\.\d+)?)\s*(?:to|\.\.|-|and|…)\s*(-?\d+(?:\.\d+)?)/i.exec(a);
	if (!m) return null;
	const min = Number(m[1]), max = Number(m[2]);
	return Number.isFinite(min) && Number.isFinite(max) && min < max ? { min, max } : null;
}

const num = (s: string) => (/^\s*-?\d+(\.\d+)?\s*$/.test(s) ? Number(s) : NaN);

/** Why `text` can't be a value of the setting `title`, or null. A setting whose
 *  suggested values are all numbers (or whose description states a range) takes
 *  numbers, inside the range when there is one. Any other setting takes any text. */
export function valueProblem(title: string, values: string[], about: string | undefined, text: string): string | null {
	const t = text.trim();
	if (!t) return null;
	const range = rangeOf(about);
	const numeric = !!range || (values.length > 0 && values.every((v) => Number.isFinite(num(v))));
	if (!numeric) return null;
	const n = num(t);
	const allowed = range ? ` from ${range.min} to ${range.max}` : "";
	if (!Number.isFinite(n)) return `${title} takes a number${allowed}. "${t}" isn't one.`;
	if (range && (n < range.min || n > range.max)) return `${title} must be ${range.min} to ${range.max}. ${t} is outside that.`;
	const whole = values.length > 0 ? values.every((v) => Number.isInteger(num(v))) : !!range && Number.isInteger(range.min) && Number.isInteger(range.max);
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
