// "Claude Code" button — the command blocks, the refs they point at, the token
// words, and the git-head words for the app header.
//
// Pure on purpose (no React, no alias imports): e2e/claude-code-replay.mjs runs it
// under plain node (`npm run test:claude-code`). Shapes are the contract page
// LumidOS docs/architecture/CLAUDE-CODE.md: refs (section 3), refs/resolve
// (section 7), the app_git event (section 8), the command templates (section 11).
//
// Rule the dialog teaches: files go through git, actions go through MCP.

export const MCP_URL = "https://lum.id/mcp/";
/** Placeholder shown in the machine block until a token is minted or pasted. */
export const TOKEN_PLACEHOLDER = "paste-your-token-here";
/** Days before expiry at which the dialog warns and offers Rotate. */
export const EXPIRY_WARN_DAYS = 14;

// ── refs (section 3) ──────────────────────────────────────────────────────────

const SLUG = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const TS = /^\d{8}T\d{6}Z$/;
const THREAD = /^[A-Za-z0-9_-]{1,64}$/;

export const refForApp = (app: string) => `app:${app}`;
export const refForWorkflow = (app: string, wf: string) => `workflow:${app}/${wf}`;
export const refForRun = (app: string, wf: string, ts: string) => `run:${app}/${wf}@${ts}`;
export const refForExperiment = (app: string, id: string, version?: string) =>
	`experiment:${app}/${id}${version ? `#${version}` : ""}`;
export const refForChat = (thread: string) => `chat:${thread}`;

/** Is this a ref the grammar accepts? Guards what goes into a shell line. */
export function isCanonicalRef(ref: string): boolean {
	let m: RegExpMatchArray | null;
	if ((m = ref.match(/^app:(.+)$/))) return SLUG.test(m[1]);
	if ((m = ref.match(/^workflow:([^/]+)\/(.+)$/))) return SLUG.test(m[1]) && SLUG.test(m[2]);
	if ((m = ref.match(/^run:([^/]+)\/([^@]+)@(.+)$/))) return SLUG.test(m[1]) && SLUG.test(m[2]) && (TS.test(m[3]) || m[3] === "latest");
	if ((m = ref.match(/^experiment:([^/]+)\/([^#]+)(?:#(.+))?$/))) return SLUG.test(m[1]) && SLUG.test(m[2]) && (m[3] === undefined || /^[A-Za-z0-9._-]{1,64}$/.test(m[3]));
	if ((m = ref.match(/^chat:(.+)$/))) return THREAD.test(m[1]);
	return false;
}

/** The ref of a run row id "scheduled:<app>:<workflow>:<ts>" (identity's run_id), or null. */
export function refFromRunId(runId: string): string | null {
	const m = runId.match(/^scheduled:([^:]+):([^:]+):(\d{8}T\d{6}Z)$/);
	return m ? refForRun(m[1], m[2], m[3]) : null;
}

// ── refs/resolve (section 7) ──────────────────────────────────────────────────

export interface RefResolve {
	ref: string;
	app: string;
	owner: string;
	is_owner: boolean;
	clone_url: string;
	checkout: { kind: "sha" | "branch"; value: string };
	path?: string;
	studio_url?: string;
	session_id?: string | null;
	/** chat refs: has cc/<thread> been pushed yet? */
	pushed?: boolean;
	/** Experiment refs with working notes (section 12.2, the owner only): where its newest Claude session ran. */
	machine?: string;
	project_dir?: string;
}

/** Tolerate the identity envelope ({data: …}) as well as the bare shape. */
export function unwrapResolve(raw: unknown): RefResolve | null {
	const r = (raw && typeof raw === "object" && "data" in (raw as object) && !("clone_url" in (raw as object))
		? (raw as { data: unknown }).data : raw) as Partial<RefResolve> | null;
	if (!r || typeof r.clone_url !== "string" || !r.checkout || typeof r.checkout.value !== "string") return null;
	if (r.checkout.kind !== "sha" && r.checkout.kind !== "branch") return null;
	return r as RefResolve;
}

// ── shell quoting ─────────────────────────────────────────────────────────────

const SAFE = /^[A-Za-z0-9_@%+=:,./#~-]+$/;
/** Single-quote an argument unless it is plainly safe. */
export function sh(arg: string): string {
	return SAFE.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}
/** A double-quoted prompt for `claude "…"`. */
export function dq(text: string): string {
	return `"${text.replace(/[\\"$`]/g, (c) => `\\${c}`)}"`;
}

// ── the blocks (section 11) ───────────────────────────────────────────────────

/** Once per machine. `pat` is the cleartext token just minted, if any. */
export function machineBlock(pat?: string | null): string {
	const tok = pat && /^[A-Za-z0-9_.-]+$/.test(pat) ? pat : TOKEN_PLACEHOLDER;
	return [
		`export LUMID_PAT=${sh(tok)}`,
		`git config --global credential.helper >/dev/null || git config --global credential.https://xp.io.helper store`,
		`printf 'protocol=https\\nhost=xp.io\\nusername=lumid\\npassword=%s\\n\\n' "$LUMID_PAT" | git credential approve`,
		`claude mcp add --scope user --transport http lumid ${MCP_URL} --header "Authorization: Bearer $LUMID_PAT"`,
	].join("\n");
}

/** Typed in Claude Code, once per computer. The second one opens nothing by itself: it shows a page on lum.id to approve
 *  (section 12.6), then sets up the plugin, git and the Lumid tools, so nobody copies a token. */
export const PLUGIN_INSTALL = "/plugin install lumid --marketplace mlsys-io/lumid-claude-plugin";
export const PLUGIN_LOGIN = "/lumid:login";
/** What to type in Claude Code to open this, with the plugin. Null when the plugin cannot name it: it takes only a
 *  session's name, and looks for it in its own app ("workspace" unless the person changed that). */
export function sessionCommand(ref: string): string | null {
	const m = /^experiment:workspace\/([a-z0-9][a-z0-9_-]{0,62})$/.exec(ref);
	return m ? `/lumid:sessions ${m[1]}` : null;
}
/** The token page, with "Claude Code" chosen. */
export const NEW_TOKEN_PATH = "/studio/account/tokens?new=claude_code";

/** The folder `git clone` makes: the repo name, without ".git". */
export function repoDir(cloneUrl: string): string {
	const last = cloneUrl.replace(/\/+$/, "").split("/").pop() || "";
	return last.replace(/\.git$/, "");
}

/** Bring a chat's Claude session onto this machine: `claude --resume` reads ~/.claude/projects/<cwd, every
 *  non-alphanumeric as "-">/<id>.jsonl, and the chat's transcript is only on lum.id (checked against the CLI:
 *  with the file there --resume finds the session, without it "No conversation found"). The token is the one
 *  exported by the once-per-machine block. */
export function sessionImport(sessionId: string): string {
	const dir = '~/.claude/projects/"$(pwd | sed \'s#[^A-Za-z0-9]#-#g\')"';
	return `mkdir -p ${dir} && curl -fsS -H "Authorization: Bearer $LUMID_PAT" https://lum.id/api/v1/me/claude-sessions/${sh(sessionId)}/export > ${dir}/${sh(sessionId)}.jsonl`;
}

/** Block 2, "Open this <object>". Safe to paste again: it clones only when the folder is not a clone yet,
 *  then moves the checkout to the object's state and opens it in Claude Code (contract C6). */
export function openBlock(r: Pick<RefResolve, "ref" | "checkout" | "session_id" | "clone_url" | "app">): string {
	const dir = sh(repoDir(r.clone_url) || r.app);
	const v = sh(r.checkout.value);
	const move = r.checkout.kind === "branch"
		? `cd ${dir} && git fetch -q origin && git switch ${v} && git pull -q --ff-only`
		: `cd ${dir} && git fetch -q origin && git switch --detach ${v}`;
	const open = r.ref.startsWith("chat:")
		? (r.session_id ? `${sessionImport(r.session_id)}\nclaude --resume ${sh(r.session_id)}` : `claude ${dq(`/mcp__lumid__open ${r.ref}`)}`)
		: `claude ${dq(`/mcp__lumid__open ${r.ref}`)}`;
	return `[ -d ${dir}/.git ] || git clone -q ${sh(r.clone_url)} ${dir}\n${move}\n${open}`;
}

// ── the session behind an experiment (section 12.2) ───────────────────────────

/** A session id that is one: it goes into a shell line. */
const SESSION = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const hasControl = (s: string) => /\p{C}/u.test(s);

/** Continue the session where it ran: `claude --resume` finds it only from the folder it started in. Null when the
 *  look-up didn't say both, or said something that is not a session id and a full path. */
export function resumeCommand(r: Pick<RefResolve, "session_id" | "project_dir">): string | null {
	const { session_id: id, project_dir: dir } = r;
	if (typeof id !== "string" || !SESSION.test(id) || typeof dir !== "string" || !dir.startsWith("/") || dir.length > 1024 || hasControl(dir)) return null;
	return `cd ${sh(dir)} && claude --resume ${sh(id)}`;
}

/** Open a session that is already running in the background (`claude attach` takes only those). */
export function attachCommand(sessionId: string | null | undefined): string | null {
	return typeof sessionId === "string" && SESSION.test(sessionId) ? `claude attach ${sh(sessionId)}` : null;
}

export interface Blocks {
	/** Block 1, "Set up this computer (once)": the token, the git credential and `claude mcp add`. */
	machine: string;
	/** Block 2, "Open this <object>": clone if needed, move the checkout, open in Claude Code. */
	open: string;
	/** One-line notes shown under the blocks, in words. */
	notes: string[];
}

export function buildBlocks(r: RefResolve, pat?: string | null): Blocks {
	const notes: string[] = [];
	notes.push("Paste it again any time: it clones only the first time, then moves your copy to this state.");
	if (r.checkout.kind === "sha") {
		notes.push("This puts git on that exact commit (detached). To keep working from it, run git switch -c fix/<name>.");
	}
	notes.push("If git switch refuses because you have local changes, run git stash first.");
	// Who may push is said once, in the dialog's footer (pushWords): a note here told a non-owner to push to a branch
	// while the footer said "git push updates the app here" (2026-12-20).
	return { machine: machineBlock(pat), open: openBlock(r), notes };
}

export const OWNER_PUSH_WORDS = "Back in Studio: git push updates the app; a vX.Y.Z tag publishes it (git tag vX.Y.Z && git push --tags).";
export const VISITOR_PUSH_WORDS = "Make your own copy first (Make my own copy) to push changes; until then, this is read-only.";

/** The one instruction about pushing that fits the viewer: the owner's push updates the app and a tag publishes it;
 *  anyone else reads the published version until they make their own copy. Nothing until the ref is resolved. */
export function pushWords(r: Pick<RefResolve, "is_owner"> | null | undefined): string | undefined {
	if (!r) return undefined;
	return r.is_owner === true ? OWNER_PUSH_WORDS : VISITOR_PUSH_WORDS;
}

/** The app's own nouns (lib/app-labels AppWords, as much of it as is needed here); the normal ones when absent. */
export interface RefNouns { one: (n: "workflow" | "experiment" | "version" | "run") => string }
const PLAIN: RefNouns = { one: (n) => n };

/** "Open this workflow", "Open this run", … — block 2's heading. */
export function openTitle(ref: string, L: RefNouns = PLAIN): string {
	const kind = ref.split(":")[0];
	const noun: Record<string, string> = { app: "app", workflow: L.one("workflow"), run: L.one("run"), experiment: L.one("experiment"), chat: "conversation" };
	if (kind === "experiment" && /#/.test(ref)) return `Open this ${L.one("version")}`;
	return `Open this ${noun[kind] ?? "object"}`;
}

/** What the object is called in the dialog's title, in words. */
export function refWords(ref: string, L: RefNouns = PLAIN): string {
	let m: RegExpMatchArray | null;
	if ((m = ref.match(/^app:(.+)$/))) return `the app ${m[1]}`;
	if ((m = ref.match(/^workflow:[^/]+\/(.+)$/))) return `the ${L.one("workflow")} ${m[1]}`;
	if ((m = ref.match(/^run:[^/]+\/([^@]+)@(.+)$/))) return `this ${L.one("run")} of ${m[1]}`;
	if ((m = ref.match(/^experiment:[^/]+\/([^#]+)#(.+)$/))) return `${L.one("version")} ${m[2]} of the ${L.one("experiment")} ${m[1]}`;
	if ((m = ref.match(/^experiment:[^/]+\/(.+)$/))) return `the ${L.one("experiment")} ${m[1]}`;
	if (ref.startsWith("chat:")) return "this conversation";
	return ref;
}

// ── continue in terminal (chat lane, section 11 + plan E) ─────────────────────
// A chat thread grounded on an app keeps a working copy in its sandbox. Before the dialog
// shows the command block, identity commits and pushes that copy to cc/<thread>:
//   POST /api/v1/me/agent/chat/:thread/continue-in-terminal  {"app": "<slug>"}
//   200 {ok, branch, sha, committed, pushed, error}; 404 no thread; 400 bad app; 502 {error} push failed.

export interface ContinueResult { ok: boolean; branch: string; sha: string; committed: boolean; pushed: boolean; error?: string }

export type ContinueState =
	| { kind: "skip" }                                   // not grounded on an app: session-only guidance
	| { kind: "saving"; already?: boolean }               // already: another save of this thread is running
	| { kind: "saved"; branch: string; sha: string; committed: boolean }
	| { kind: "error"; message: string };

export const SAVING_WORDS = "Saving your session to git…";
export const ALREADY_WORDS = "Already saving your session to git. This will update when it finishes.";

/** The app a ref names; null for a chat. */
export function refApp(ref: string): string | null {
	const m = ref.match(/^(?:app|workflow|run|experiment):([^/]+)/);
	return m && SLUG.test(m[1]) ? m[1] : null;
}

/** The thread id of a chat ref, or null. */
export function chatThread(ref: string): string | null {
	const m = ref.match(/^chat:(.+)$/);
	return m && THREAD.test(m[1]) ? m[1] : null;
}

/** The app a chat is grounded on, from refs/resolve; null when it is not grounded (session only). */
export function groundedApp(r: Pick<RefResolve, "app">): string | null {
	return r.app && SLUG.test(r.app) ? r.app : null;
}

export function continueWords(s: ContinueState): string {
	switch (s.kind) {
		case "saving": return s.already ? ALREADY_WORDS : SAVING_WORDS;
		case "saved": return `Saved to git: ${s.branch} at ${s.sha.slice(0, 7)}, pushed.${s.committed ? "" : " Nothing new to save since the last push."}`;
		case "error": return s.message;
		default: return "";
	}
}

export type FetchLike = (url: string, init: { method: string; credentials: "include"; headers: Record<string, string>; body: string }) =>
	Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** One call. Never throws: every failure becomes an error state with words. */
export async function continueInTerminal(base: string, thread: string, app: string, fetchImpl: FetchLike): Promise<ContinueState> {
	let r;
	try {
		r = await fetchImpl(`${base}/api/v1/me/agent/chat/${encodeURIComponent(thread)}/continue-in-terminal`, {
			method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ app }),
		});
	} catch { return { kind: "error", message: "Couldn't reach Lumid to save your session. Check your connection and retry." }; }
	const body = (await r.json().catch(() => null)) as Partial<ContinueResult> | null;
	const said = typeof body?.error === "string" && body.error ? body.error : "";
	if (r.status === 429) return { kind: "saving", already: true };
	if (r.status === 404) return { kind: "error", message: said || "This conversation was not found, so there is nothing to save." };
	if (r.status === 400) return { kind: "error", message: said || "That app name is not valid for this conversation." };
	if (!r.ok) return { kind: "error", message: said || "Your session could not be pushed to git." };
	if (!body || body.ok !== true || body.pushed !== true || typeof body.branch !== "string" || !body.branch || typeof body.sha !== "string" || !body.sha)
		return { kind: "error", message: said || "Your session was not pushed to git." };
	return { kind: "saved", branch: body.branch, sha: body.sha, committed: body.committed === true };
}

/** Shares one in-flight call per thread+app: React strict mode and a quick reopen must not push twice. */
export function createContinueRunner(base: string, fetchImpl: FetchLike) {
	const inflight = new Map<string, Promise<ContinueState>>();
	return (thread: string, app: string): Promise<ContinueState> => {
		const key = `${thread}\u0000${app}`;
		let p = inflight.get(key);
		if (!p) {
			p = continueInTerminal(base, thread, app, fetchImpl).finally(() => { inflight.delete(key); });
			inflight.set(key, p);
		}
		return p;
	};
}

/** The `thread_id` field of the chat stream body: only for a saved thread grounded on an app. */
export function streamThreadField(chatId: string | null | undefined, app: string | null | undefined): { thread_id?: string; xpio_repo?: string } {
	// xpio_repo names the app whose xp.io repo the sandbox keeps a working copy of. It goes with EVERY turn
	// grounded on an app, including the first, when the chat has no id yet; without it identity sends the
	// sandbox no repo and "Continue in terminal" finds no working copy. thread_id only once the chat is saved.
	const ok = !!app && SLUG.test(app);
	return {
		...(ok && chatId && THREAD.test(chatId) ? { thread_id: chatId } : {}),
		...(ok ? { xpio_repo: app as string } : {}),
	};
}

/** Blocks for a chat whose branch was just pushed: the object block switches to that branch. */
export function buildChatBlocks(r: RefResolve, saved: { branch: string } | null, pat?: string | null): Blocks {
	return buildBlocks(saved ? { ...r, checkout: { kind: "branch", value: saved.branch } } : r, pat);
}

// ── connected tokens: list, expiry, rotate ────────────────────────────────────

export interface TokenLike { id: number | string; name: string; status: string; expires_at: number; create_time?: number; last_used_at?: number; source?: string }

/** Tokens minted by the Claude Code preset (identity tags them source=claude_code). */
export function connectedTokens<T extends TokenLike>(list: readonly T[]): T[] {
	return list.filter((t) => t.source === "claude_code" && t.status !== "revoked");
}

export type Expiry = { kind: "none" } | { kind: "ok" | "soon"; days: number } | { kind: "expired"; days: number };

export function expiryState(expiresAt: number, nowSec: number): Expiry {
	if (!expiresAt || expiresAt <= 0) return { kind: "none" };
	const left = expiresAt - nowSec;
	if (left <= 0) return { kind: "expired", days: Math.ceil(-left / 86400) };
	const days = Math.ceil(left / 86400);
	return { kind: days <= EXPIRY_WARN_DAYS ? "soon" : "ok", days };
}

export function expiryWords(e: Expiry): string {
	switch (e.kind) {
		case "none": return "no expiry";
		case "expired": return e.days <= 1 ? "expired today" : `expired ${e.days} days ago`;
		default: return e.days <= 1 ? "expires tomorrow" : `expires in ${e.days} days`;
	}
}

/** The one token the dialog should warn about, if any: expired or expiring soon, soonest first. */
export function tokenNeedingRotation<T extends TokenLike>(list: readonly T[], nowSec: number): T | null {
	const due = connectedTokens(list)
		.map((t) => ({ t, e: expiryState(t.expires_at, nowSec) }))
		.filter((x) => x.e.kind === "soon" || x.e.kind === "expired");
	// If a healthy token also exists, nothing is due.
	const healthy = connectedTokens(list).some((t) => { const k = expiryState(t.expires_at, nowSec).kind; return k === "ok" || k === "none"; });
	if (healthy || due.length === 0) return null;
	due.sort((a, b) => a.t.expires_at - b.t.expires_at);
	return due[0].t;
}

// ── git head (section 8) and the badge ────────────────────────────────────────

export type SyncState = "pending" | "synced" | "conflict";

/** The scheduler's sync report (the same shape as lib/git-conflict's SyncConflict; kept here so this file needs no
 *  import under plain node). */
export interface SyncConflict {
	error?: string;
	local_commits: { sha: string; subject: string }[];
	conflict_files: string[];
	local_files: string[];
}

export interface AppGitEvent {
	app: string; ref: string; sha: string; tag?: string | null; published?: boolean;
	pushed_at: string; client?: string; sync?: SyncState;
	/** With sync "conflict": the scheduler's report (GET /me/apps/:app/git; identity #387 also sends it on the frame). */
	conflict?: SyncConflict | null;
}

export interface GitHead extends AppGitEvent { branch: string }

/** "refs/heads/main" -> "main"; "refs/tags/v1" -> "v1". */
export function shortRef(ref: string): string {
	return ref.replace(/^refs\/(heads|tags)\//, "");
}
export const isTagRef = (ref: string) => ref.startsWith("refs/tags/");
/** Any branch but main is a draft (contract section 1). */
export const isDraftBranch = (branch: string) => branch !== "main" && branch !== "master";

export interface AppGitState {
	/** Newest head per branch. */
	heads: Record<string, GitHead>;
	/** Latest published tag, if one was pushed. */
	tag: string | null;
	/** Sync result of the owner's tenant, from the newest main event. */
	sync: SyncState | null;
	/** What the conflict is made of, when the server said (only with sync "conflict"). */
	conflict?: SyncConflict | null;
}
export const emptyGit = (): AppGitState => ({ heads: {}, tag: null, sync: null });

/** Fold one event in. A tag push records the tag; a branch push moves that branch's head. Zero shas (deleted ref) remove a branch. */
export function reduceGit(s: AppGitState, ev: AppGitEvent): AppGitState {
	const name = shortRef(ev.ref);
	if (isTagRef(ev.ref) || ev.tag) {
		return { ...s, tag: ev.tag || name };
	}
	const heads = { ...s.heads };
	if (/^0+$/.test(ev.sha)) { delete heads[name]; return { ...s, heads }; }
	heads[name] = { ...ev, branch: name };
	if (name !== "main") return { ...s, heads };
	const sync = ev.sync ?? s.sync;
	return { ...s, heads, sync, conflict: sync === "conflict" ? (ev.conflict ?? s.conflict ?? null) : null };
}

/** The head the badge shows: main when known, else the newest push. */
export function badgeHead(s: AppGitState): GitHead | null {
	if (s.heads.main) return s.heads.main;
	const all = Object.values(s.heads).sort((a, b) => Date.parse(b.pushed_at) - Date.parse(a.pushed_at));
	return all[0] ?? null;
}

export function draftBranches(s: AppGitState): string[] {
	return Object.keys(s.heads).filter(isDraftBranch).sort();
}

/** The drafts the header counts. In an app that tracks its Claude Code work as experiments, `cc/<experiment>` is that
 *  work's own branch (CLAUDE-CODE.md section 12.2), shown on its experiment, so it is not one more draft. `experiments`:
 *  null = not such an app (every branch counts); "reading" = not known yet, so no cc/ branch is counted. */
export function countedDrafts(s: AppGitState, experiments: ReadonlySet<string> | "reading" | null): string[] {
	return draftBranches(s).filter((b) => !(experiments && b.startsWith("cc/") && (experiments === "reading" || experiments.has(b.slice(3)))));
}

export function clientWords(client?: string): string {
	switch (client) {
		case "git": return "git";
		case "rest": return "the API";
		case "pr_merge": return "a merged pull request";
		case "studio": return "Studio";
		case "claude-code-mcp": return "Claude Code";
		case "chat": return "the chat";
		default: return client || "";
	}
}

export function agoWords(iso: string, nowMs: number): string {
	const t = Date.parse(iso);
	if (!isFinite(t)) return "";
	const s = Math.max(0, Math.round((nowMs - t) / 1000));
	if (s < 5) return "just now";
	if (s < 60) return `${s} s ago`;
	if (s < 3600) return `${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
	return `${Math.floor(s / 86400)} d ago`;
}

/** "main@abc1234 · v0.8.3 · pushed 12 s ago via git". */
export function badgeWords(s: AppGitState, nowMs: number, version?: string | null): string {
	const h = badgeHead(s);
	if (!h) return "";
	const parts = [`${h.branch}@${h.sha.slice(0, 7)}`];
	const v = s.tag || version;
	if (v) parts.push(v.startsWith("v") ? v : `v${v}`);
	const via = clientWords(h.client);
	parts.push(`pushed ${agoWords(h.pushed_at, nowMs)}${via ? ` via ${via}` : ""}`.replace("pushed just now", "pushed just now"));
	return parts.join(" · ");
}

/** The full sentence for a tooltip: what is saved, and what is still being copied (2026-12-20 pass: "syncing…" sat
 *  beside "pushed 1 min ago" for minutes and said neither). */
export function syncDetail(sync: SyncState | null, conflict?: SyncConflict | null): string | null {
	if (sync === "pending") return "Your change is saved in git. lum.id is copying it into your installed app; the map's workflows, experiments and versions are read from that copy, so they follow once it lands (usually within two minutes).";
	if (sync === "conflict") return conflictDetail(conflict);
	return null;
}

/** The conflict chip's tooltip, from what the server reported (2026-12-21 pass: it said "Studio's copy and git have both
 *  changed… Pull and push from your terminal" for a sync that found only the file the person had just saved). */
export function conflictDetail(c?: SyncConflict | null): string {
	if (!c) return "lum.id couldn't copy the newest commit into your installed app, so Studio left both as they are.";
	const commits = c.local_commits?.length ?? 0;
	const files = c.local_files?.length ?? 0;
	if (!commits && !(c.conflict_files?.length) && files) {
		const shown = c.local_files.slice(0, 3).join(", ") + (files > 3 ? ` and ${files - 3} more` : "");
		return `Your installed app has an unsaved change to ${shown} that git doesn't have, so lum.id didn't copy the newest commit over it.`;
	}
	if (!commits && !files) return `lum.id couldn't copy the newest commit into your installed app: ${c.error || "the sync failed"}.`;
	const both = c.conflict_files?.length ?? 0;
	const what = commits ? `${commits} change${commits === 1 ? "" : "s"} made in Studio` : `${files} edited file${files === 1 ? "" : "s"}`;
	return `Your installed app has ${what} that git doesn't have${both ? `, and ${both} of the files also changed on git` : ""}. lum.id didn't overwrite either side.`;
}

/** A conflict that is only the person's own save seen too early: the sync found no commits of its own and no file
 *  changed on both sides, and every file it calls changed is one the save just committed. The scheduler runs a save
 *  and the sync its push queues on different replicas over one shared tree, so a sync can start before the save's
 *  commit is visible to it (live 2026-12-21: app_file_write of experiments/evolve_case.yaml finished 10:49:46.734, its
 *  sync_install started 10:49:46.852 and reported that same file as "uncommitted changes to tracked files"). Such a
 *  report is asked again once (POST /me/apps/:app/git/sync, which never forces) before it is shown. */
export function isSaveEcho(c: SyncConflict | null | undefined, savedFiles: readonly string[] | null | undefined): boolean {
	if (!c || !savedFiles?.length) return false;
	if (c.local_commits?.length || c.conflict_files?.length) return false;
	const files = c.local_files ?? [];
	if (!files.length) return false;
	const saved = new Set(savedFiles);
	return files.every((f) => saved.has(f));
}

export function syncWords(sync: SyncState | null): string | null {
	if (sync === "pending") return "updating your app…";
	if (sync === "conflict") return "conflict";
	return null;
}

// ── a sync nobody announces (2026-12-20 pass, item 6) ─────────────────────────
// identity publishes an app_git frame once, at push time, with sync "pending" (xpio_events processXpioEvent), and never
// again when the scheduler's sync_install finishes: the badge said "syncing…" until a reload. GET /me/apps/:app/git
// answers the live state (liveAppSync), so while main is pending the badge asks it again.

/** How often, and for how long, a pending sync is asked about. */
export const SYNC_POLL_MS = 5000;
export const SYNC_POLL_MAX_MS = 5 * 60_000;

/** GET /me/apps/:app/git's answer as a push event, or null when it isn't one. */
export function headFromGitRead(raw: unknown): AppGitEvent | null {
	const r = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
	if (!r || typeof r.app !== "string" || typeof r.ref !== "string" || typeof r.sha !== "string") return null;
	const sync = r.sync === "pending" || r.sync === "synced" || r.sync === "conflict" ? r.sync : undefined;
	const conflict = sync === "conflict" && r.conflict && typeof r.conflict === "object" ? asConflict(r.conflict) : null;
	return {
		app: r.app, ref: r.ref, sha: r.sha, pushed_at: typeof r.pushed_at === "string" ? r.pushed_at : "",
		...(typeof r.tag === "string" ? { tag: r.tag } : {}), ...(typeof r.client === "string" ? { client: r.client } : {}),
		...(typeof r.published === "boolean" ? { published: r.published } : {}), ...(sync ? { sync } : {}),
		...(conflict ? { conflict } : {}),
	};
}

/** A conflict report as the server sent it, its lists always present. */
export function asConflict(raw: unknown): SyncConflict {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const strs = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
	const commits = Array.isArray(r.local_commits)
		? r.local_commits.map((c) => ({ sha: String((c as { sha?: unknown })?.sha ?? ""), subject: String((c as { subject?: unknown })?.subject ?? "") }))
		: [];
	return { ...(typeof r.error === "string" && r.error ? { error: r.error } : {}), local_commits: commits, conflict_files: strs(r.conflict_files), local_files: strs(r.local_files) };
}

/** Fold a re-read of a pending sync in. Only main's sync moves, and only for the head the badge shows (or a newer one):
 *  `refresh` is true when it just finished, so what is read from the installed copy is read again. */
export function settleSync(s: AppGitState, head: AppGitEvent | null): { state: AppGitState; refresh: boolean } {
	if (s.sync !== "pending" || !head || shortRef(head.ref) !== "main" || !head.sync || head.sync === "pending") return { state: s, refresh: false };
	const cur = s.heads.main;
	if (cur && !sameSha(cur.sha, head.sha) && Date.parse(head.pushed_at) < Date.parse(cur.pushed_at)) return { state: s, refresh: false };
	const main: GitHead = { ...(cur ?? {}), ...head, client: head.client || cur?.client, branch: "main" };
	return { state: { ...s, heads: { ...s.heads, main }, sync: head.sync, conflict: head.sync === "conflict" ? head.conflict ?? null : null }, refresh: head.sync === "synced" };
}

const sameSha = (a: string, b: string) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/** Link to the commit on xp.io, from the clone url (".git" stripped). */
export function commitUrl(cloneUrl: string | null | undefined, sha: string): string | null {
	if (!cloneUrl) return null;
	return `${cloneUrl.replace(/\.git$/, "").replace(/\/+$/, "")}/commit/${sha}`;
}

/** What to do with a push event when the page is open. A form with unsaved edits is never overwritten. */
export function refreshAction(ev: AppGitEvent, formDirty: boolean): "ignore" | "refresh" | "warn" {
	if (isTagRef(ev.ref) || ev.tag) return "ignore";
	if (isDraftBranch(shortRef(ev.ref))) return "ignore"; // a draft is not live: the page does not change
	return formDirty ? "warn" : "refresh";
}

export function refreshToast(ev: AppGitEvent, action: "refresh" | "warn"): string {
	return action === "warn"
		? "newer version on git — reload"
		: `Updated from git (${ev.sha.slice(0, 7)})`;
}

// ── draft runs (section 6) ────────────────────────────────────────────────────

export interface RunGit { sha?: string; ref?: string; dirty?: boolean }

/** "draft · cc/topic" for a run of a branch that is not main or a tag; null for a live run. */
export function draftRunLabel(git?: RunGit | null): string | null {
	const ref = git?.ref ? shortRef(git.ref) : "";
	if (!ref || ref === "main" || ref === "master" || /^v\d+\.\d+\.\d+/.test(ref)) return null;
	return `draft · ${ref}`;
}

/** Branch picker filter: "" = every run, "live" = main and tags, else that branch. */
export function matchesBranch(git: RunGit | null | undefined, pick: string): boolean {
	if (!pick) return true;
	const label = draftRunLabel(git);
	if (pick === "live") return label === null;
	return label === `draft · ${pick}`;
}

/** The branches to offer: those seen on pushes plus those seen on runs. */
export function branchChoices(s: AppGitState, runs: ReadonlyArray<{ git?: RunGit | null }>): string[] {
	const set = new Set(draftBranches(s));
	for (const r of runs) {
		const l = draftRunLabel(r.git);
		if (l) set.add(l.slice("draft · ".length));
	}
	return [...set].sort();
}
