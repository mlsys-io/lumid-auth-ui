// The app's folder pop-up (⋯ → "Files and changes"): words and shapes, pure and tested.
// Data comes from identity GET /me/apps/:app/repo/{tree,commits,commits/:sha}.

export type RepoEntry = { name: string; type: "tree" | "blob" | "commit"; size?: number };
export type RepoCommit = { sha: string; short_sha: string; author: string; timestamp: number; subject: string; body?: string };
export type CommitFile = { status: string; path: string };
export type CommitDetail = RepoCommit & { files?: CommitFile[]; patch?: string; patch_truncated?: boolean; stat?: string };

/** Folders first, then files, each A→Z (dotfiles with the files, as a file manager lists them). */
export function sortEntries(entries: RepoEntry[]): RepoEntry[] {
	return [...entries].sort((a, b) => {
		const ad = a.type === "tree" ? 0 : 1, bd = b.type === "tree" ? 0 : 1;
		return ad - bd || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
	});
}

/** "a/b/c" → [{label:"a", path:"a"}, {label:"b", path:"a/b"}, …] (the root is the caller's). */
export function crumbsOf(path: string): { label: string; path: string }[] {
	const parts = path.split("/").filter(Boolean);
	return parts.map((p, i) => ({ label: p, path: parts.slice(0, i + 1).join("/") }));
}

export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

export function sizeWords(n: number | undefined): string {
	if (!n || n < 0) return "";
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
	return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** "3 min ago", "2 h ago", "5 d ago", else the date. `now` is injected so it can be tested. */
export function agoWords(ts: number, now: number = Date.now() / 1000): string {
	const s = Math.max(0, Math.round(now - ts));
	if (s < 60) return "just now";
	if (s < 3600) return `${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
	if (s < 14 * 86400) return `${Math.floor(s / 86400)} d ago`;
	return new Date(ts * 1000).toISOString().slice(0, 10);
}

/** Where a change came from, in words: Studio's server-side commits and Claude Code pushes are
 *  labelled by their commit messages ("studio: …", "cc/…"); everything else is a plain push. */
export function viaWords(c: Pick<RepoCommit, "subject" | "author">): string {
	if (/^studio\b/i.test(c.subject) || /^studio\b/i.test(c.author)) return "edited in Studio";
	if (/\bclaude\b/i.test(c.author) || /^cc[:/]/i.test(c.subject)) return "via Claude Code";
	return "";
}

export const STATUS_WORDS: Record<string, string> = { A: "added", M: "changed", D: "removed", R: "renamed", T: "type changed" };
export const statusWords = (s: string) => STATUS_WORDS[s?.[0] ?? ""] ?? s;

export type DiffLine = { kind: "add" | "del" | "hunk" | "meta" | "ctx"; text: string };

/** A unified patch as lines to colour. Never trusts the text for markup; the caller renders it as text. */
export function diffLines(patch: string): DiffLine[] {
	if (!patch) return [];
	return patch.replace(/\n$/, "").split("\n").map((text): DiffLine => {
		if (text.startsWith("@@")) return { kind: "hunk", text };
		if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary files)/.test(text)) return { kind: "meta", text };
		if (text.startsWith("+")) return { kind: "add", text };
		if (text.startsWith("-")) return { kind: "del", text };
		return { kind: "ctx", text };
	});
}

/** Counts for a "+12 −3" chip. */
export function diffCounts(patch: string): { added: number; removed: number } {
	let added = 0, removed = 0;
	for (const l of diffLines(patch)) { if (l.kind === "add") added++; else if (l.kind === "del") removed++; }
	return { added, removed };
}
