// app-labels — the words one app shows for workflow, experiment, version, run and suggestion.
//
// An app may set `ui.labels` in its .xpcloud.yaml (LumidOS docs/architecture/CLAUDE-CODE.md, section 12.1): each is
// `{one, many}`, plain text, 1-24 characters; a missing or invalid one means the normal word. Display only: refs,
// addresses, tool names, file paths, stored data and what is sent to the chat keep the real nouns.
//
// Sentences are written with the helper, never by replacing words in a finished sentence: "run" is also a verb, and a
// title a person wrote ("Run the version test") must stay as written. An app without labels reads exactly as before.

export type AppNoun = "workflow" | "experiment" | "version" | "run" | "suggested";
export interface AppLabel { one: string; many: string }
export type AppLabels = Partial<Record<AppNoun, AppLabel>>;

const NOUNS: readonly AppNoun[] = ["workflow", "experiment", "version", "run", "suggested"];
const NORMAL: Record<AppNoun, AppLabel> = {
	workflow: { one: "workflow", many: "workflows" },
	experiment: { one: "experiment", many: "experiments" },
	version: { one: "version", many: "versions" },
	run: { one: "run", many: "runs" },
	suggested: { one: "idea", many: "ideas" },
};
export const LABEL_MAX = 24;

function labelText(v: unknown): string | null {
	if (typeof v !== "string") return null;
	const t = v.trim();
	const n = [...t].length;
	// Control, line-break and invisible direction characters are not plain text.
	return n >= 1 && n <= LABEL_MAX && !/[\p{C}\p{Zl}\p{Zp}]/u.test(t) ? t : null;
}

/** `ui.labels` as written → the valid ones. Both forms are needed: a singular alone would leave a mixed sentence. */
export function parseLabels(raw: unknown): AppLabels {
	const out: AppLabels = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const k of NOUNS) {
		const v = Object.prototype.hasOwnProperty.call(raw, k) ? (raw as Record<string, unknown>)[k] : null;
		if (!v || typeof v !== "object" || Array.isArray(v)) continue;
		const one = labelText((v as Record<string, unknown>).one), many = labelText((v as Record<string, unknown>).many);
		if (one && many) out[k] = { one, many };
	}
	return out;
}

/** Mid-sentence: "Area" → "area"; an acronym or a brand spelling ("PR", "QA check", "iOS build") stays as written. */
const lower = (s: string) => (/^\p{Lu}\p{Ll}+(?!\p{L})/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const upper = (s: string) => { const [c, ...rest] = [...s]; return c.toUpperCase() + rest.join(""); };

/** "a" or "an", by how the first word is said. */
export function article(word: string): "a" | "an" {
	const first = (/^[\p{L}\p{N}]+/u.exec(word) ?? [""])[0];
	if (/^(8|11$|18$)/.test(first)) return "an";
	// An acronym is said letter by letter: an SLA, a UI.
	if (/^[A-Z][A-Z0-9]*$/.test(first) && (first.length > 1 || word.length === 1)) return /^[AEFHILMNORSX]/.test(first) ? "an" : "a";
	const w = first.toLowerCase();
	if (/^(hour|honest|honou?r|heir)/.test(w)) return "an";
	if (/^(uni([^nm]|$)|use|usu|usa|ute|euro?|eul|ewe|one|once|ubiq)/.test(w)) return "a";
	return /^[aeiou]/.test(w) ? "an" : "a";
}

export interface AppWords {
	/** Did the app set this one? */
	has: (n: AppNoun) => boolean;
	/** Did the app set any? */
	custom: boolean;
	/** Mid-sentence: "session" / "sessions". */
	one: (n: AppNoun) => string;
	many: (n: AppNoun) => string;
	/** The plural owning something: "sessions'", "people's". */
	manys: (n: AppNoun) => string;
	/** Starting a sentence, a heading or a button: "Session" / "Sessions". */
	One: (n: AppNoun) => string;
	Many: (n: AppNoun) => string;
	/** "a session", "an area"; and "An area". */
	a: (n: AppNoun) => string;
	A: (n: AppNoun) => string;
	/** The form that goes with a count: 1 → "session", else "sessions". */
	of: (k: number, n: AppNoun) => string;
	/** "1 session", "3 sessions". */
	n: (k: number, n: AppNoun) => string;
}

export function appWords(labels: AppLabels = {}): AppWords {
	const at = (n: AppNoun) => labels[n] ?? NORMAL[n];
	const one = (n: AppNoun) => lower(at(n).one), many = (n: AppNoun) => lower(at(n).many);
	const a = (n: AppNoun) => `${article(one(n))} ${one(n)}`;
	const of = (k: number, n: AppNoun) => (k === 1 ? one(n) : many(n));
	return {
		has: (n) => !!labels[n], custom: Object.keys(labels).length > 0,
		one, many, manys: (n) => `${many(n)}${/s$/i.test(many(n)) ? "'" : "'s"}`, One: (n) => upper(one(n)), Many: (n) => upper(many(n)),
		a, A: (n) => upper(a(n)), of, n: (k, n) => `${k} ${of(k, n)}`,
	};
}

/** The normal words: what every app without `ui.labels` shows. */
export const NORMAL_WORDS: AppWords = appWords();

/** The New menu's "Experiment on Sweep": the normal word reads as a verb, an app's own word can't. */
export const experimentOn = (L: AppWords, what: string) => (L.has("experiment") ? `New ${L.one("experiment")} on ${what}` : `Experiment on ${what}`);

// ── one app's words, wherever they are needed ────────────────────────────────
// The graph's own read of the config fills this (hooks/useAppGraph); a surface with no graph asks once
// (hooks/useAppWords). Keyed by app, so a page that moves between apps never shows another app's words.

const store = new Map<string, { key: string; words: AppWords }>();
const subs = new Set<() => void>();

export const knownWords = (app: string): AppWords | undefined => store.get(app)?.words;

/** Keep an app's labels; the same labels keep the same object, so nothing renders again. */
export function rememberLabels(app: string, labels: AppLabels | undefined): void {
	const key = JSON.stringify(labels ?? {});
	if (store.get(app)?.key === key) return;
	store.set(app, { key, words: key === "{}" ? NORMAL_WORDS : appWords(labels) });
	subs.forEach((f) => f());
}
export function onLabels(f: () => void): () => void {
	subs.add(f);
	return () => { subs.delete(f); };
}
