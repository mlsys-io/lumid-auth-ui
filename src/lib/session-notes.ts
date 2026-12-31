// session-notes — the working notes of a Claude Code session, as the experiment panel shows them.
//
// Contract: LumidOS docs/architecture/CLAUDE-CODE.md section 12.2: `notes/<experiment>.md` in the app's own repo, on the
// session's branch `cc/<experiment>` while it is open and on `main` once it is finished. A header between `---` lines,
// then the sections Goal, Decisions, Done, Next and Open questions as lists. The plugin writes it on the person's machine.
//
// Pure: no React, no fetch. Read as untrusted: plain text only, capped; what isn't understood is left out, never an error.

import { parse } from "yaml";
import { plainText } from "@/lib/terminals";

/** In the order the panel shows them: what it is for and what comes next, before what is behind it. */
const SECTIONS = ["Goal", "Next", "Open questions", "Done", "Decisions"] as const;
const LINES_MAX = 20, LINE_MAX = 400, FILE_MAX = 128_000;

export type CheckResult = { name: string; status: "passed" | "failed" | "not run"; seconds: number };
export interface LastCheck { commit: string; branch: string; at: string; results: CheckResult[] }
export interface SessionNotes { sections: Array<{ name: string; lines: string[] }>; lastCheck: LastCheck | null; savedAt: string | null }

const time = (v: unknown): string | null => {
	const t = v instanceof Date ? v.toISOString() : plainText(v, 40);
	return t && !Number.isNaN(Date.parse(t)) ? t : null;
};

function readCheck(v: unknown): LastCheck | null {
	const c = v && typeof v === "object" ? v as Record<string, unknown> : {};
	const at = time(c.at), commit = plainText(c.commit, 40);
	if (!at || !/^[0-9a-f]{40}$/.test(commit) || !Array.isArray(c.results)) return null;
	const results = c.results.slice(0, 12).flatMap((r): CheckResult[] => {
		const { name, status, seconds } = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
		const n = plainText(typeof name === "number" ? String(name) : name, 60);
		return n && (status === "passed" || status === "failed" || status === "not run") ? [{ name: n, status, seconds: typeof seconds === "number" && seconds >= 0 ? seconds : 0 }] : [];
	});
	return results.length ? { commit, branch: plainText(c.branch, 120), at, results } : null;
}

/** null when it isn't a notes file. */
export function parseSessionNotes(source: string): SessionNotes | null {
	const m = source.length > FILE_MAX ? null : /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(source);
	if (!m) return null;
	let head: Record<string, unknown>;
	try { head = parse(m[1], { schema: "core" }) as Record<string, unknown>; } catch { return null; }
	if (!head || typeof head !== "object" || typeof head.experiment !== "string") return null;
	const by = new Map<string, string[]>();
	let now: string[] | null = null;
	for (const line of m[2].split(/\r?\n/)) {
		const title = /^##\s+(.+?)\s*$/.exec(line)?.[1];
		if (title) { by.set(title.toLowerCase(), now = []); continue; }
		const text = plainText(line.replace(/^\s*[-*]\s+/, ""), LINE_MAX);
		if (now && text && now.length < 200) now.push(text);
	}
	return {
		sections: SECTIONS.flatMap((name) => {
			const lines = by.get(name.toLowerCase()) ?? [];
			// Finished work and decisions are added at the end: the latest are what matters.
			return lines.length ? [{ name, lines: name === "Done" || name === "Decisions" ? lines.slice(-LINES_MAX) : lines.slice(0, LINES_MAX) }] : [];
		}),
		lastCheck: readCheck(head.last_check), savedAt: time(head.updated_at),
	};
}

/** "2 of 3 passed" / "All passed" / "Failed". */
export function lastCheckWords(c: LastCheck): { text: string; tone: "ok" | "failing" | "idle" } {
	const n = c.results.length, passed = c.results.filter((r) => r.status === "passed").length, failed = c.results.some((r) => r.status === "failed");
	if (passed === n) return { text: n === 1 ? "Passed" : "All passed", tone: "ok" };
	return { text: n === 1 ? (failed ? "Failed" : "Did not run") : `${passed} of ${n} passed`, tone: failed ? "failing" : "idle" };
}

export const secondsWords = (s: number): string => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
