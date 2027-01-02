// repos — the repositories an app works on, as Studio shows them.
//
// Contract: LumidOS docs/architecture/CLAUDE-CODE.md sections 12.8 (repos.yaml at the top of the app) and 12.9
// (GET /me/apps/:app/repos, `repos` in an experiment's work).
//
// Pure: no React, no fetch. Both the file and the status are read as untrusted: plain text only, capped, links https only.

import { parse } from "yaml";
import { isRepoId, plainText, prEnded, safeHttps, type Checks, type Work, type WorkPR, type WorkTone } from "@/lib/terminals";

export type ReleaseHow = "auto" | "button" | "tag" | "own" | "none";
export interface Repo { id: string; remote: string; branch: string; about: string; fixed: boolean; release: { how: ReleaseHow; note: string } | null }
export interface RepoList { repos: Repo[]; /** Entries that can't be used, by name. */ skipped: string[] }
export const NO_REPOS: RepoList = { repos: [], skipped: [] };

const MAX_FILE = 64 * 1024, MAX_REPOS = 60;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** One line: a line break is a space, not nothing. */
const line = (v: unknown, max: number) => plainText(typeof v === "string" ? v.replace(/\s+/g, " ") : v, max);
const when = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);

export function parseRepos(text: string): RepoList {
	if (new TextEncoder().encode(text).length > MAX_FILE) return { repos: [], skipped: ["repos.yaml (larger than 64 KB)"] };
	let raw: unknown;
	try { raw = parse(text); } catch { return { repos: [], skipped: ["repos.yaml (not valid YAML)"] }; }
	const out: Repo[] = [], skipped: string[] = [], seen = new Set<string>();
	list(obj(raw)?.repos).forEach((x, i) => {
		const r = obj(x), remote = safeHttps(r?.remote);
		if (!r || !isRepoId(r.id) || !remote || seen.has(r.id.toLowerCase()) || out.length >= MAX_REPOS) { skipped.push(line(r?.id, 63) || `entry ${i + 1}`); return; }
		seen.add(r.id.toLowerCase());
		const how = (["auto", "button", "tag", "own", "none"] as const).find((h) => h === obj(r.release)?.how);
		out.push({ id: r.id, remote, branch: line(r.branch, 200), about: line(r.about, 200), fixed: r.fixed === true, release: how ? { how, note: line(obj(r.release)?.note, 200) } : null });
	});
	return { repos: out, skipped };
}

export interface RepoPR { number: number; title: string; checks: Checks; url: string | null }
export interface RepoStatus {
	checks: Checks; prs: RepoPR[]; last_release: { tag: string; at: string | null } | null; unreleased: number | null; live: string;
	health: { state: "ok" | "failing" | "unknown"; failing: string[] };
}
export interface RepoReport { as_of: string | null; repos: ReadonlyMap<string, RepoStatus> }
export const NO_REPORT: RepoReport = { as_of: null, repos: new Map() };

const checksOf = (v: unknown): Checks => (v === "passing" || v === "failing" || v === "running" ? v : "none");

export function parseRepoReport(raw: unknown): RepoReport {
	const repos = new Map<string, RepoStatus>();
	for (const [id, v] of Object.entries(obj(obj(raw)?.repos) ?? {}).slice(0, MAX_REPOS)) {
		const r = obj(v);
		if (!r || !isRepoId(id)) continue;
		const rel = obj(r.last_release), tag = line(rel?.tag, 100), h = obj(r.health);
		repos.set(id, {
			checks: checksOf(r.checks), live: line(r.live, 200),
			prs: list(r.prs).slice(0, 20).flatMap((x): RepoPR[] => {
				const p = obj(x), number = Number(p?.number);
				return p && Number.isInteger(number) && number > 0 && !prEnded({ state: line(p.state, 16).toLowerCase() }) ? [{ number, title: line(p.title, 200), checks: checksOf(p.checks), url: safeHttps(p.url) }] : [];
			}),
			last_release: tag ? { tag, at: when(rel?.at) } : null,
			unreleased: typeof r.unreleased === "number" && Number.isInteger(r.unreleased) && r.unreleased >= 0 ? r.unreleased : null,
			health: { state: h?.state === "ok" || h?.state === "failing" ? h.state : "unknown", failing: list(h?.failing).slice(0, 10).map((f) => line(f, 120)).filter(Boolean) },
		});
	}
	return { as_of: when(obj(raw)?.as_of), repos };
}

/** "acme/tools" of https://github.com/acme/tools.git, as a pull request names its repository. */
const slugOf = (remote: string) => new URL(remote).pathname.replace(/^\/|\/$|\.git\/?$/g, "").toLowerCase();

/** The repositories a session works in, its main one first: those its terminal reports, else those of its pull
 *  requests. Only ones in the list. */
export function reposOfWork(work: Work | undefined, repos: Repo[]): string[] {
	const ids = new Set((work?.repos ?? []).flatMap((id) => repos.find((r) => r.id.toLowerCase() === id.toLowerCase())?.id ?? []));
	for (const p of work?.prs ?? []) { const r = repos.find((r) => slugOf(r.remote) === p.repo.toLowerCase()); if (r) ids.add(r.id); }
	return [...ids];
}

/** Its open pull requests: what the report says, plus those sessions report, which also know the delivery. */
export function openPRs(repo: Repo, status: RepoStatus | undefined, work: Iterable<Work>): Array<RepoPR & { delivery: WorkPR["delivery"] }> {
	const out = new Map((status?.prs ?? []).map((p) => [p.number, { ...p, delivery: null as WorkPR["delivery"] }]));
	const slug = slugOf(repo.remote);
	const ended = new Set<number>();
	for (const w of work) for (const p of w.prs) {
		if (p.repo.toLowerCase() !== slug) continue;
		if (prEnded(p)) { ended.add(p.number); continue; }
		const had = out.get(p.number);
		out.set(p.number, { number: p.number, title: had?.title ?? "", checks: had?.checks ?? p.checks, url: had?.url ?? p.url, delivery: p.delivery ?? had?.delivery ?? null });
	}
	return [...out.values()].filter((p) => !ended.has(p.number)).sort((a, b) => b.number - a.number);
}

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** The one thing to know about a repository, for its node: what is broken, then what is open, then what waits to go live. */
export function repoLine(s: RepoStatus | undefined, prs: ReadonlyArray<{ checks: Checks }>): { text: string; tone: WorkTone; /** Nothing worth a line on a crowded map. */ calm?: true } {
	if (s?.health.state === "failing") return { text: s.health.failing.length ? `${n(s.health.failing.length, "health check")} ${s.health.failing.length === 1 ? "fails" : "fail"}` : "Health checks fail", tone: "failing" };
	if (s?.checks === "failing") return { text: "Its checks fail", tone: "failing" };
	const bad = prs.filter((p) => p.checks === "failing").length;
	if (bad) return { text: `${n(prs.length, "open PR")}, ${bad} failing`, tone: "attention" };
	const todo = [prs.length ? n(prs.length, "open PR") : "", s?.unreleased ? `${n(s.unreleased, "commit")} not live` : ""].filter(Boolean).join(", ");
	if (todo) return { text: todo, tone: prs.some((p) => p.checks === "running") ? "running" : "idle" };
	if (!s) return { text: "No report yet", tone: "idle", calm: true };
	return { text: "Nothing open", tone: s.checks === "passing" || s.health.state === "ok" ? "ok" : "idle", calm: true };
}

export const RELEASE_WORDS: Record<ReleaseHow, string> = {
	auto: "Goes live by itself after a merge.", button: "Goes live with the Release button.", tag: "Goes live when a version tag is made.",
	own: "Has its own way to go live.", none: "Nothing to release.",
};

/** What "Work on this" copies: a plain sentence for Claude. An id has no character that could change it. */
export const workOnWords = (r: Repo) => `I want to work on ${r.id}`;
