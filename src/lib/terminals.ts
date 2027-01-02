// terminals — the person's open Claude Code terminals and the work behind an experiment, as Studio shows them.
//
// Contract: LumidOS docs/architecture/CLAUDE-CODE.md section 12.7 for the session in the cloud, and 12.3 (GET /me/terminals, POST /me/terminals/:id/open,
// GET /me/apps/:app/work, and the terminal / terminal_request / work frames of /me/runs/stream).
//
// Pure: no React, no fetch. Everything here was written by a machine somewhere, so it is read as untrusted: plain text
// only, capped, and a link is kept only when it is https.

import { agoWords } from "@/lib/claude-code";

// ── the stream's frames ──────────────────────────────────────────────────────

export type StreamFrame = "run" | "git" | "guide" | "terminal" | "terminal_request" | "work" | "cloud_session" | "repos";
const RUN_TYPES = new Set(["started", "state_changed", "completed"]);

/** Who a frame on /me/runs/stream is for. null = nobody here knows it: it is dropped, never handed to the run
 *  subscribers, which would read it as a run row. */
export function frameFor(payload: unknown): StreamFrame | null {
	const p = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
	if (!p) return null;
	switch (p.type) {
		case "app_git": return p.app_git ? "git" : null;
		case "guide": case "terminal": case "terminal_request": case "work": case "cloud_session": case "repos": return p.type;
		default: return RUN_TYPES.has(String(p.type)) && p.run && typeof p.run === "object" ? "run" : null;
	}
}

// ── reading what came in ─────────────────────────────────────────────────────

/** Plain text: no control or invisible direction characters, at most `max` characters. */
export function plainText(v: unknown, max: number): string {
	if (typeof v !== "string") return "";
	return [...v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")].slice(0, max).join("").trim();
}

/** An https link, or null. Anything else (http, javascript:, data:, a name and password in it) is not a link. */
export function safeHttps(v: unknown): string | null {
	if (typeof v !== "string" || v.length > 2000 || !/^https:\/\//i.test(v) || /[\s\p{C}\\]/u.test(v)) return null;
	try {
		const u = new URL(v);
		return u.protocol === "https:" && u.hostname && !u.username && !u.password ? u.href : null;
	} catch { return null; }
}

export type TerminalState = "idle" | "busy" | "waiting";
/** `project_dir` and `ref` are empty until the terminal is linked to a Lumid session. */
export interface Terminal { id: string; name: string; machine: string; project_dir: string; session_id: string; ref: string; state: TerminalState; /** Its Lumid plugin's version. */ plugin: string }

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
/** Kept exactly or not at all: a path or an id with its odd characters removed would be another path or id. */
const exact = (v: unknown, max: number) => (typeof v === "string" && plainText(v, max) === v ? v : "");

export function parseTerminal(raw: unknown): Terminal | null {
	const r = obj(raw);
	const id = exact(r?.terminal_id, 64);
	if (!r || !id) return null;
	return {
		id, name: plainText(r.name, 60), machine: plainText(r.machine, 60), project_dir: exact(r.project_dir, 1024),
		session_id: exact(r.claude_session_id, 128), ref: exact(r.ref, 300), plugin: exact(r.plugin_version, 32),
		state: r.state === "busy" || r.state === "waiting" ? r.state : "idle",
	};
}

export function parseTerminals(raw: unknown): Terminal[] {
	const list = obj(raw)?.terminals;
	return Array.isArray(list) ? list.map(parseTerminal).filter((t): t is Terminal => !!t) : [];
}

/** One `terminal` frame laid on the list. A timed-out terminal's frame has only its id. */
export function foldTerminal(list: Terminal[], frame: unknown): Terminal[] {
	const f = obj(frame);
	const id = exact(obj(f?.terminal)?.terminal_id, 64);
	if (!f || !id) return list;
	if (f.gone === true) return list.some((t) => t.id === id) ? list.filter((t) => t.id !== id) : list;
	const t = parseTerminal(f.terminal);
	if (!t) return list;
	return list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? t : x)) : [...list, t];
}

export type Checks = "passing" | "failing" | "running" | "none";
/** A pull request's way to production, one run of Lumid's delivery pipeline. `trial`: it only says what it would do. */
export const DELIVERY_STEPS = { checks: "Checks", image: "Build", preview: "Preview", gate: "Approval", merge: "Merge", release: "Release", canary: "Canary", verify: "Live check" } as const;
export type DeliveryStepName = keyof typeof DELIVERY_STEPS;
const STEP_STATES = ["pending", "running", "waiting", "done", "skipped", "failed"] as const;
const DELIVERY_STATES = ["running", "waiting", "done", "failed", "stopped"] as const;
export type StepState = (typeof STEP_STATES)[number];
/** `run` and `commit` name what a person approves; "" when the server does not say them. */
export interface Delivery { state: (typeof DELIVERY_STATES)[number]; trial: boolean; run: string; commit: string; detail: string; steps: { name: DeliveryStepName; state: StepState }[] }
export interface WorkPR { repo: string; number: number; state: string; checks: Checks; url: string | null; delivery: Delivery | null }
/** `repos`: ids of the app's repositories (lib/repos), the main one first. */
export interface Work { prs: WorkPR[]; repos: string[]; preview_url: string | null; as_of: string | null }

function parseDelivery(raw: unknown): Delivery | null {
	const r = obj(raw);
	const state = DELIVERY_STATES.find((s) => s === r?.state);
	if (!r || !state) return null;
	const steps = (Array.isArray(r.steps) ? r.steps : []).slice(0, 20).flatMap((x): Delivery["steps"] => {
		const name = obj(x)?.name, st = STEP_STATES.find((s) => s === obj(x)?.state);
		return typeof name === "string" && Object.hasOwn(DELIVERY_STEPS, name) && st ? [{ name: name as DeliveryStepName, state: st }] : [];
	});
	// Only a clear "no" makes it a real release.
	const say = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : "");
	return { state, trial: r.trial !== false, run: say(r.run, /^deliver-[a-z0-9-]{1,80}$/), commit: say(r.commit, /^[0-9a-f]{12}$/), detail: plainText(r.detail, 200), steps };
}

/** As written, capitals and dots too; it is also the name of a folder, so never "..". */
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
export const isRepoId = (v: unknown): v is string => typeof v === "string" && REPO_ID.test(v) && !v.includes("..");

export function parseWork(raw: unknown): Work | null {
	const r = obj(raw);
	if (!r) return null;
	const prs = (Array.isArray(r.prs) ? r.prs : []).slice(0, 20).flatMap((x): WorkPR[] => {
		const p = obj(x);
		const number = Number(p?.number);
		if (!p || !Number.isInteger(number) || number <= 0) return [];
		return [{
			repo: plainText(p.repo, 100), number, state: plainText(p.state, 16).toLowerCase(), url: safeHttps(p.url),
			checks: p.checks === "passing" || p.checks === "failing" || p.checks === "running" ? p.checks : "none",
			delivery: parseDelivery(p.delivery),
		}];
	});
	const repos = [...new Set((Array.isArray(r.repos) ? r.repos : []).filter(isRepoId))].slice(0, 12);
	return { prs, repos, preview_url: safeHttps(r.preview_url), as_of: typeof r.as_of === "string" && Number.isFinite(Date.parse(r.as_of)) ? r.as_of : null };
}

export type WorkMap = ReadonlyMap<string, Work>;
export function parseWorkMap(raw: unknown): WorkMap {
	const out = new Map<string, Work>();
	for (const [id, v] of Object.entries(obj(obj(raw)?.work) ?? {})) { const w = parseWork(v); if (w) out.set(id, w); }
	return out;
}

/** Something is on its way to production, so the page should look again soon: no frame says how a delivery moves. */
export const deliveryMoving = (map: WorkMap): boolean =>
	[...map.values()].some((w) => w.prs.some((p) => p.delivery?.state === "running" || p.delivery?.state === "waiting"));

/** One `work` frame laid on an app's map; an older report never replaces a newer one. A frame comes from the terminal,
 *  which knows nothing of deliveries, so a pull request keeps the one it had. */
export function foldWork(map: WorkMap, app: string, frame: unknown): WorkMap {
	const f = obj(frame);
	const id = typeof f?.experiment === "string" ? f.experiment : "";
	const w = f && f.app === app && id ? parseWork(f.work) : null;
	if (!w) return map;
	const had = map.get(id);
	if (had?.as_of && w.as_of && Date.parse(w.as_of) < Date.parse(had.as_of)) return map;
	const prs = w.prs.map((p) => ({ ...p, delivery: p.delivery ?? had?.prs.find((x) => x.repo === p.repo && x.number === p.number)?.delivery ?? null }));
	return new Map(map).set(id, { ...w, prs });
}

/** The experiment a terminal is on, when it is one of this app's (its version, if any, is dropped). */
export function experimentOf(ref: string, app: string): string | null {
	const m = /^experiment:([^/]+)\/([^#]+)(?:#.*)?$/.exec(ref);
	return m && m[1] === app ? m[2] : null;
}

/** Each experiment's open terminals, the one that needs the person first. */
export function terminalsByExperiment(list: Terminal[], app: string): Map<string, Terminal[]> {
	const out = new Map<string, Terminal[]>();
	for (const t of list) { const e = experimentOf(t.ref, app); if (e) out.set(e, [...(out.get(e) ?? []), t]); }
	for (const l of out.values()) l.sort((a, b) => RANK[a.state] - RANK[b.state]);
	return out;
}
const RANK: Record<TerminalState, number> = { waiting: 0, busy: 1, idle: 2 };

// ── the session in the cloud ─────────────────────────────────────────────────

const CLOUD_STATES = ["starting", "busy", "waiting", "idle", "ended"] as const;
/** One session at most goes on in the cloud, sent there from a terminal on `machine`. `needs`: the tool it waits for. */
export interface CloudSession { id: string; ref: string; session_id: string; machine: string; ends_at: string | null; state: (typeof CLOUD_STATES)[number]; needs: string }

/** From `{session}`, as the read and the frame both carry it. null = none is there. */
export function parseCloud(raw: unknown): CloudSession | null {
	const s = obj(obj(raw)?.session);
	const id = exact(s?.id, 64), ref = exact(s?.ref, 300);
	if (!s || !id || !ref) return null;
	return {
		id, ref, session_id: exact(s.claude_session_id, 128), machine: plainText(s.machine, 60), needs: plainText(s.needs, 60),
		ends_at: typeof s.ends_at === "string" && Number.isFinite(Date.parse(s.ends_at)) ? s.ends_at : null,
		state: CLOUD_STATES.find((x) => x === s.state) ?? "busy",
	};
}
/** A frame says all there is; one that says nothing about a session changes nothing. */
export const foldCloud = (now: CloudSession | null, frame: unknown): CloudSession | null => (Object.hasOwn(obj(frame) ?? {}, "session") ? parseCloud(frame) : now);

/** The cloud session, when it is this experiment's. */
export const cloudOn = (c: CloudSession | null, app: string, experiment: string): CloudSession | undefined => (c && experimentOf(c.ref, app) === experiment ? c : undefined);

const CLOUD_WORDS: Record<CloudSession["state"], { text: string; tone: WorkTone }> = {
	starting: { text: "starting", tone: "running" }, busy: { text: "working", tone: "running" }, waiting: { text: "needs you", tone: "attention" },
	idle: { text: "finished", tone: "ok" }, ended: { text: "stopped", tone: "attention" },
};
/** "In the cloud, needs you": the node's line, and the status of the work. */
export const cloudLine = (c: CloudSession | undefined): { text: string; tone: WorkTone } | null => (c ? { ...CLOUD_WORDS[c.state], text: `In the cloud, ${CLOUD_WORDS[c.state].text}` } : null);

/** What the person can do about it. Nobody can answer it there: it waits until it is back. */
export function cloudWords(c: CloudSession, clock: (iso: string) => string): string {
	const from = c.machine ? `on ${c.machine}` : "on the computer it was sent from";
	switch (c.state) {
		case "waiting": return `It waits for your permission${c.needs ? ` to use ${c.needs}` : ""}. Bring it back ${from} to answer.`;
		case "idle": return `It has finished what it was told. Bring it back ${from}.`;
		case "ended": return `It has stopped there. Bring it back ${from} to go on.`;
		default: return `You can turn your computer off.${c.ends_at ? ` It stops by ${clock(c.ends_at)} at the latest.` : ""} Bring it back ${from}.`;
	}
}

// ── the session a chat is (section 12.12) ────────────────────────────────────

/** An older plugin takes a chat for a session's name, and answers with a command that does not exist. */
export function opensChats(t: Terminal): boolean {
	const [, major, minor] = /^(\d+)\.(\d+)\./.exec(t.plugin) ?? [];
	return Number(major) > 0 || Number(minor) >= 13;
}

/** Where the plugin opened a chat last: `ref` is the session it became, "" while it is none. */
export interface ChatSession { ref: string; machine: string }
export function parseChatSession(raw: unknown): ChatSession | null {
	const s = obj(raw);
	return s ? { ref: exact(s.ref, 300), machine: plainText(s.machine, 60) } : null;
}

/** The open terminal that has this chat. */
export const chatTerminal = (list: Terminal[], chat: string, sessionId: string | null, s: ChatSession | null): Terminal | undefined =>
	list.find((t) => t.ref === `chat:${chat}` || (!!sessionId && t.session_id === sessionId) || (!!s?.ref && t.ref === s.ref));

const CLOUD_PLACE: Record<CloudSession["state"], string> = {
	starting: "where it is starting", busy: "where it is working", waiting: "where it waits for your permission", idle: "where it has finished what it was told", ended: "where it has stopped",
};
/** How a chat stands, in the words of the plugin's own list; "" when nothing is known. */
export function chatPlace(t: Terminal | undefined, c: CloudSession | undefined, s: ChatSession | null, exp?: { status: string } | null): string {
	if (c) return `in the cloud, ${CLOUD_PLACE[c.state]}`;
	if (t) return `open in ${t.name ? `${t.name}${t.machine ? ` on ${t.machine}` : ""}` : terminalName(t)}`;
	if (exp?.status === "archived") return "asleep";
	if (exp && /concluded|done|closed/i.test(exp.status)) return "finished";
	return s?.machine ? `last used on ${s.machine}` : "";
}

// ── in words ─────────────────────────────────────────────────────────────────

export const STATE_WORDS: Record<TerminalState, string> = { idle: "idle", busy: "busy", waiting: "needs you" };
export type WorkTone = "ok" | "running" | "failing" | "attention" | "idle";

/** What a terminal is called: its name, else its machine. */
export const terminalName = (t: Terminal): string => t.name || (t.machine ? `the terminal on ${t.machine}` : "your terminal");

/** The node's terminal line: "Terminal idle"; two or more say how many, and the state that matters most. */
export function terminalLine(list: Terminal[] | undefined): { text: string; tone: WorkTone } | null {
	if (!list?.length) return null;
	const s = list[0].state;
	return { text: `${list.length > 1 ? `${list.length} terminals, ${s === "waiting" ? "one " : ""}` : "Terminal "}${STATE_WORDS[s]}`, tone: s === "waiting" ? "attention" : s === "busy" ? "running" : "idle" };
}

const CHECK_WORDS: Record<Checks, string> = { passing: "checks passing", failing: "checks failing", running: "checks running", none: "no checks" };
const CHECK_TONE: Record<Checks, WorkTone> = { passing: "ok", failing: "failing", running: "running", none: "idle" };
export const prEnded = (p: Pick<WorkPR, "state">): boolean => p.state === "merged" || p.state === "closed";

/** "PR 265 open · checks passing". */
export function prWords(p: WorkPR): string {
	return `PR ${p.number}${p.state ? ` ${p.state}` : ""}${prEnded(p) ? "" : ` · ${CHECK_WORDS[p.checks]}`}`;
}
export const prTone = (p: Pick<WorkPR, "state" | "checks">): WorkTone => (p.state === "merged" ? "ok" : p.state === "closed" ? "idle" : CHECK_TONE[p.checks]);

/** It waits for a person, and everything needed to say yes is known. */
export const canApprove = (d: Delivery): boolean => !d.trial && d.state === "waiting" && !!d.run && !!d.commit && d.steps.some((s) => s.name === "gate" && s.state === "waiting");

const STEP_DOING: Record<DeliveryStepName, string> = {
	checks: "running checks", image: "building", preview: "starting the preview", gate: "waiting for your approval",
	merge: "merging", release: "releasing", canary: "live for some users first", verify: "checking it live",
};
/** Where a delivery is, in words. A trial run always says that it is one. */
export function deliveryWords(d: Delivery): { text: string; tone: WorkTone } {
	const at = (s: StepState) => d.steps.find((x) => x.state === s)?.name;
	const what = d.trial ? "Trial run" : "Delivery";
	switch (d.state) {
		case "waiting": return d.trial ? { text: "Trial run: waiting at approval", tone: "idle" } : { text: "Delivery: waiting for your approval", tone: "attention" };
		case "running": { const s = at("running"); return { text: `${what}: ${s ? STEP_DOING[s] : "starting"}`, tone: d.trial ? "idle" : "running" }; }
		case "done": return d.trial ? { text: "Trial run passed (a trial ships nothing itself)", tone: "idle" } : { text: "Delivered", tone: "ok" };
		case "stopped": return { text: `${what} stopped by a person`, tone: "idle" };
		case "failed": { const s = at("failed"); return { text: `${what} failed${s ? ` at: ${DELIVERY_STEPS[s].toLowerCase()}` : ""}`, tone: d.trial ? "attention" : "failing" }; }
	}
}

/** The node's one line for the work: the pull request, or how many and the check that matters most; and the preview. */
export function workLine(w: Work | undefined): { text: string; tone: WorkTone } | null {
	if (!w) return null;
	const live = w.prs.filter((p) => !prEnded(p));
	const preview = w.preview_url ? ["preview"] : [];
	if (w.prs.length === 1) return { text: [prWords(w.prs[0]), ...preview].join(" · "), tone: prTone(w.prs[0]) };
	if (w.prs.length > 1) {
		const worst = (["failing", "running", "none", "passing"] as const).find((c) => live.some((p) => p.checks === c));
		if (!worst) return { text: [`${w.prs.length} PRs, all ${w.prs.every((p) => p.state === "merged") ? "merged" : "closed"}`, ...preview].join(" · "), tone: "idle" };
		return { text: [`${w.prs.length} PRs, ${live.length} open`, CHECK_WORDS[worst], ...preview].join(" · "), tone: CHECK_TONE[worst] };
	}
	return w.preview_url ? { text: "Preview", tone: "idle" } : null;
}

/** Where a piece of tracked work stands, in a few words: the one thing that matters most, else "Not started yet". */
export function workStatus(terminals: Terminal[] | undefined, w: Work | undefined, cloud?: CloudSession): { text: string; tone: WorkTone } {
	const prs = w?.prs ?? [], live = prs.filter((p) => !prEnded(p));
	const PRs = (n: number) => (n === 1 ? "PR" : `${n} PRs`);
	const there = cloudLine(cloud);
	if (there?.tone === "attention") return there;
	if (terminals?.[0]?.state === "waiting") return { text: "Open in a terminal, needs you", tone: "attention" };
	// A trial run ships nothing, so it never speaks for the work.
	const real = prs.filter((p) => p.state !== "closed").flatMap((p) => (p.delivery && !p.delivery.trial ? [p.delivery.state] : []));
	if (real.includes("failed")) return { text: "Delivery failed", tone: "failing" };
	if (real.includes("waiting")) return { text: "Waiting for your approval", tone: "attention" };
	if (live.some((p) => p.checks === "failing")) return { text: "Checks failing", tone: "failing" };
	if (real.includes("running")) return { text: "Being delivered", tone: "running" };
	if (there) return there;
	if (terminals?.length) return { text: "Open in a terminal", tone: "running" };
	if (live.length) return { text: `${PRs(live.length)} open`, tone: "running" };
	const done = prs.filter((p) => p.state === "merged"), merged = done.length;
	if (merged && done.every((p) => p.delivery && !p.delivery.trial && p.delivery.state === "done")) return { text: "Delivered", tone: "ok" };
	if (merged) return { text: `${PRs(merged)} merged`, tone: "ok" };
	if (prs.length) return { text: `${PRs(prs.length)} closed`, tone: "idle" };
	return w?.preview_url ? { text: "Preview ready", tone: "running" } : { text: "Not started yet", tone: "idle" };
}

/** "as of 5 min ago": the report comes from a computer that may have closed since. */
export const asOfWords = (w: Work | undefined, nowMs: number): string => {
	const ago = w?.as_of ? agoWords(w.as_of, nowMs) : "";
	return ago ? `as of ${ago}` : "";
};

// ── "Switch <terminal> to this" ──────────────────────────────────────────────

/** How to recognise a terminal the next time: its id lasts one process, so also where it was. */
export interface LastTerminal { id: string; name: string; machine: string; project_dir: string }
export const lastOf = (t: Terminal): LastTerminal => ({ id: t.id, name: t.name, machine: t.machine, project_dir: t.project_dir });

/** Which terminal to offer: the last one used, else the one already in the session's folder, else the only one. Null when
 *  none is clearly it: the person chooses. A terminal says its folder only once it is linked to a Lumid session, so an
 *  empty folder is "not known": the same terminal goes from none to a path, and none is never the session's folder. */
export function pickTerminal(list: Terminal[], last: LastTerminal | null, at?: { machine?: string; project_dir?: string } | null): Terminal | null {
	if (last) {
		const same = list.find((t) => t.id === last.id);
		if (same) return same;
		const like = last.name || last.machine
			? list.filter((t) => t.name === last.name && t.machine === last.machine && (!t.project_dir || !last.project_dir || t.project_dir === last.project_dir)) : [];
		if (like.length) return like.length === 1 ? like[0] : null;
	}
	const there = at?.machine && at.project_dir ? list.filter((t) => t.machine === at.machine && t.project_dir === at.project_dir) : [];
	if (there.length) return there.length === 1 ? there[0] : null;
	return list.length === 1 ? list[0] : null;
}

/** One choice in the list: "main on macbook (idle)"; its folder too when another reads the same and the folder is known. */
export function optionWords(t: Terminal, list: Terminal[] = []): string {
	const who = (x: Terminal) => `${terminalName(x)}${x.name && x.machine ? ` on ${x.machine}` : ""}`;
	const twin = list.some((x) => x.id !== t.id && who(x) === who(t));
	return `${who(t)}${twin && t.project_dir ? ` in ${t.project_dir}` : ""} (${STATE_WORDS[t.state]})`;
}

export type SwitchState =
	| { kind: "none" }
	| { kind: "sending" | "waiting" | "late"; terminal: Terminal; ref: string; request?: string; at: number }
	| { kind: "done"; terminal: Terminal }
	| { kind: "refused" | "cancelled"; terminal: Terminal; reason: string }
	| { kind: "expired"; terminal: Terminal }
	| { kind: "failed"; terminal: Terminal; reason: string };

/** A request lives this long on the server. */
export const REQUEST_MS = 10 * 60_000;
/** An idle terminal looks at least once a minute, so silence past this is worth saying. */
export const QUIET_MS = 70_000;

export interface RequestFrame { terminal_id: string; request_id: string; status: "done" | "refused" | "cancelled"; reason: string }
export function parseRequestFrame(raw: unknown): RequestFrame | null {
	const f = obj(raw);
	const terminal_id = exact(f?.terminal_id, 64), request_id = exact(f?.request_id, 64);
	const status = f?.status;
	if (!terminal_id || !request_id || (status !== "done" && status !== "refused" && status !== "cancelled")) return null;
	return { terminal_id, request_id, status, reason: plainText(f?.reason, 200) };
}

const open = (s: SwitchState): s is Extract<SwitchState, { ref: string }> => s.kind === "sending" || s.kind === "waiting" || s.kind === "late";
export const switching = open;

/** The terminal's answer. Only the one for this request counts; the first answer stays. */
export function switchAnswered(s: SwitchState, f: RequestFrame): SwitchState {
	if (!open(s) || s.request !== f.request_id) return s;
	return f.status === "done" ? { kind: "done", terminal: s.terminal } : { kind: f.status, terminal: s.terminal, reason: f.reason };
}

/** The list was read or changed: an answer whose frame was lost shows as the terminal being on this now. */
export function switchSeen(s: SwitchState, list: Terminal[]): SwitchState {
	if (!open(s) || !s.request) return s;
	const now = list.find((t) => t.id === s.terminal.id);
	if (!now) return { kind: "cancelled", terminal: s.terminal, reason: "the terminal closed" };
	if (now.ref === s.ref) return { kind: "done", terminal: now };
	return now.state === s.terminal.state ? s : { ...s, terminal: now };
}

/** Time passed. A busy terminal, or one that waits for the person, answers when its turn ends, so only an idle one is late. */
export function switchTick(s: SwitchState, now: number): SwitchState {
	if (!open(s) || s.kind === "sending") return s;
	if (now - s.at >= REQUEST_MS) return { kind: "expired", terminal: s.terminal };
	const kind = now - s.at >= QUIET_MS && s.terminal.state === "idle" ? "late" : "waiting";
	return kind === s.kind ? s : { ...s, kind };
}

const sentence = (r: string) => { const t = r.trim().replace(/[.\s]+$/, ""); return t ? t[0].toUpperCase() + t.slice(1) + "." : ""; };

/** `away`: the session is in the cloud. The dialog already shows the one command there is, so none is announced here. */
export function switchWords(s: SwitchState, away = false): string {
	if (s.kind === "none") return "";
	const name = terminalName(s.terminal);
	// A name the person gave is written as given, also at the start of a sentence.
	const Name = s.terminal.name || name[0].toUpperCase() + name.slice(1);
	switch (s.kind) {
		case "sending": return `Asking ${name}…`;
		case "waiting": return s.terminal.state === "waiting" ? `Waiting for ${name}. It needs you there first; it switches after that.`
			: s.terminal.state === "busy" ? `Waiting for ${name}. It is busy and switches when it finishes this turn.` : `Waiting for ${name}…`;
		case "late": return `No answer from ${name} yet. It can still ${away ? "answer" : "switch; or run the command yourself"}.`;
		case "done": return `Done. ${Name} is on this now.`;
		case "refused": return `${Name} didn't switch. ${sentence(s.reason) || "It gave no reason."}${away || openElsewhere(s) ? "" : " Run this instead:"}`;
		case "cancelled": return `Cancelled. ${sentence(s.reason) || `It was cancelled in ${name}.`}`;
		case "expired": return `No answer from ${name} in 10 minutes, so the request ended.${away ? "" : " Run this instead:"}`;
		case "failed": return `Couldn't ask ${name}. ${sentence(s.reason)}`.trim();
	}
}
/** Why a terminal couldn't be asked, in plain words, by the answer's status (none: the request never got there). */
export function askFailed(status: number | null, message = ""): string {
	switch (status) {
		case null: return "The request didn't go through; check your connection";
		case 401: return "You are signed out; sign in and try again";
		case 404: return "It has closed";
		case 409: return "You have 50 terminals open; close some and try again";
		case 403: case 429: return plainText(message, 200) || "It isn't allowed right now";
		default: return status >= 500 ? "Terminals can't be reached right now; try again in a minute" : "Something went wrong; reload the page and try again";
	}
}
/** The session is running in another window, so no command is offered: resuming it again splits the conversation in two.
 *  Matched from the start of the plugin's words: "Could not check whether it is already open…" is not this. */
export const openElsewhere = (s: SwitchState): boolean => s.kind === "refused" && /^it is already open in another terminal/i.test(s.reason.trim());
/** Which outcomes show the command to run by hand. */
export const switchNeedsCommand = (s: SwitchState): boolean => s.kind === "late" || (s.kind === "refused" && !openElsewhere(s)) || s.kind === "expired" || s.kind === "failed";
