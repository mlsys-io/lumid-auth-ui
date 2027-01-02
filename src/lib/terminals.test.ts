// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts. Shapes: CLAUDE-CODE.md section 12.3.
import {
	askFailed, chatPlace, chatTerminal, opensChats, parseChatSession, cloudLine, cloudOn, cloudWords, foldCloud, optionWords, parseCloud,
	asOfWords, canApprove, deliveryMoving, deliveryWords, foldTerminal, foldWork, frameFor, parseRequestFrame, parseTerminal, parseTerminals, parseWork, parseWorkMap, pickTerminal, QUIET_MS, REQUEST_MS, safeHttps,
	switchAnswered, switchNeedsCommand, switchSeen, switchTick, switchWords, terminalLine, terminalsByExperiment, workLine, workStatus, type SwitchState,
} from "./terminals";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const raw = (id: string, over: Record<string, unknown> = {}) => ({
	terminal_id: id, name: "main", machine: "devbox", project_dir: "/proj/app", claude_session_id: "11111111-1111-4111-8111-111111111111",
	ref: "experiment:lumid-dev/fix-mcp", state: "idle", plugin_version: "0.1.0", last_seen: "2026-12-29T10:00:00Z", ...over,
});
const T = (id: string, over = {}) => parseTerminal(raw(id, over))!;
const pr = (over = {}) => ({ repo: "mlsys-io/lumid-auth-ui", number: 265, state: "open", checks: "passing", url: "https://github.com/x/y/pull/265", ...over });

check("each frame goes to its own readers, and an unknown one to nobody", () => {
	for (const type of ["started", "state_changed", "completed"]) eq(frameFor({ type, run: { id: "r" } }), "run");
	eq(frameFor({ type: "app_git", app_git: { app: "a" } }), "git");
	for (const type of ["guide", "terminal", "terminal_request", "work", "cloud_session", "repos"]) eq(frameFor({ type }), type);
	for (const p of [{ type: "delivery", run: { id: "r" } }, { type: "started" }, { run: {} }, { type: "app_git" }, {}, null, "x", 3, []]) eq(frameFor(p), null, JSON.stringify(p));
});
check("only an https address is a link", () => {
	eq(safeHttps("https://github.com/a/b/pull/1"), "https://github.com/a/b/pull/1");
	for (const u of ["http://a.com", "javascript:alert(1)", " https://a.com", "https://a.com/ x", "data:text/html,x", "//a.com", "https://me:pw@a.com/", "https:/a.com", "https://a.com\\@b.com", "https://a.com/\n", "", null, 5])
		eq(safeHttps(u), null, String(u));
});
check("terminals: read as plain text, capped; a path or an id is kept exactly or dropped", () => {
	eq(parseTerminals({ terminals: [raw("a"), null, { name: "no id" }, raw("b", { state: "odd" })] }).map((t) => [t.id, t.state]), [["a", "idle"], ["b", "idle"]]);
	for (const v of [null, {}, { terminals: "x" }, []]) eq(parseTerminals(v), []);
	const t = T("a", { name: `x\u0007\u202E${"y".repeat(100)}`, project_dir: "/a\nb", claude_session_id: "a\u0000b" });
	eq([t.name.length, t.name.startsWith("xy"), t.project_dir, t.session_id], [60, true, "", ""]);
});
check("a chat: only a plugin that can open it is asked", () => {
	for (const [v, can] of [["0.13.0", true], ["0.14.2", true], ["1.0.0", true], ["0.12.9", false], ["0.1.0", false], ["", false], ["x", false]] as const) eq(opensChats(T("a", { plugin_version: v })), can, v);
});
check("a chat: which terminal has it, and where it stands", () => {
	const chat = "chat-0000000000000001", other = { claude_session_id: "s-9" };
	const list = [T("a", other), T("b", { ...other, ref: `chat:${chat}` })];
	eq(chatTerminal(list, chat, null, null)?.id, "b");
	eq(chatTerminal(list, "chat-2", "s-9", null)?.id, "a", "by its conversation");
	eq(chatTerminal(list, "chat-2", null, { ref: "experiment:lumid-dev/fix-mcp", machine: "x" })?.id, "a", "by its session");
	eq(chatTerminal(list, "chat-2", null, { ref: "", machine: "x" }), undefined);
	const kept = { ref: "", machine: "laptop" };
	eq(chatPlace(list[1], undefined, kept), "open in main on devbox");
	eq(chatPlace(T("a", { name: "" }), undefined, kept), "open in the terminal on devbox");
	eq(chatPlace(undefined, undefined, kept), "last used on laptop");
	eq(chatPlace(undefined, undefined, kept, { status: "archived" }), "asleep");
	eq(chatPlace(undefined, undefined, kept, { status: "concluded" }), "finished");
	eq(chatPlace(undefined, undefined, null), "");
	const cloud = parseCloud({ session: { id: "c", ref: "experiment:w/x", state: "waiting" } })!;
	eq(chatPlace(list[1], cloud, kept), "in the cloud, where it waits for your permission");
	eq(parseChatSession({ ref: "experiment:w/x\n", machine: "a\u202Eb" }), { ref: "", machine: "ab" });
	eq(parseChatSession(undefined), null);
});
check("terminal frames: added, changed, gone (a timed-out one has only its id)", () => {
	const one = foldTerminal([], { type: "terminal", terminal: raw("a"), gone: false });
	eq(foldTerminal(one, { terminal: raw("a", { state: "waiting" }), gone: false })[0].state, "waiting");
	eq(foldTerminal(one, { terminal: { terminal_id: "a" }, gone: true }), []);
	eq(foldTerminal(one, { terminal: { terminal_id: "z" }, gone: true }) === one, true);
	eq(foldTerminal(one, { nonsense: 1 }) === one, true);
});
check("work: read, folded by app and by time, never an older one over a newer", () => {
	const w = parseWork({ prs: [pr(), pr({ number: -1 }), pr({ number: 7, url: "javascript:x", checks: "odd", state: "OPEN" })], preview_url: "http://x", as_of: "nope" })!;
	eq(w, { prs: [{ repo: "mlsys-io/lumid-auth-ui", number: 265, state: "open", url: "https://github.com/x/y/pull/265", checks: "passing", delivery: null }, { repo: "mlsys-io/lumid-auth-ui", number: 7, state: "open", url: null, checks: "none", delivery: null }], repos: [], preview_url: null, as_of: null });
	const m = parseWorkMap({ work: { e: { prs: [], preview_url: null, as_of: "2026-12-29T10:00:00Z" } } });
	const frame = (as_of: string, app = "a") => ({ type: "work", app, experiment: "e", work: { prs: [pr()], preview_url: null, as_of } });
	eq(foldWork(m, "a", frame("2026-12-29T10:05:00Z")).get("e")?.prs.length, 1);
	eq(foldWork(m, "a", frame("2026-12-29T09:00:00Z")) === m, true, "older");
	eq(foldWork(m, "a", frame("2026-12-29T10:05:00Z", "b")) === m, true, "another app");
	eq(parseWorkMap(null).size, 0);
});
check("delivery: read as data, kept when a terminal reports, and said in words", () => {
	const steps = (gate: string, rest = "pending") => [{ name: "checks", state: "done" }, { name: "gate", state: gate }, { name: "canary", state: rest }];
	const W = (delivery: unknown, over = {}) => parseWork({ prs: [pr({ delivery, ...over })], as_of: "2026-12-29T10:00:00Z" })!;
	const D = (state: string, over = {}) => W({ state, trial: false, detail: "", steps: [], ...over }).prs[0].delivery!;
	for (const bad of [null, "x", {}, { state: "odd" }]) eq(W(bad).prs[0].delivery, null, JSON.stringify(bad));
	eq(D("done", { trial: undefined }).trial, true, "not said to be real");
	eq(D("failed", { detail: `a\u202E${"b".repeat(300)}`, steps: [{ name: "constructor", state: "done" }, { name: "gate", state: "odd" }, null, { name: "merge", state: "done", x: 1 }] }),
		{ state: "failed", trial: false, run: "", commit: "", detail: `a${"b".repeat(199)}`, steps: [{ name: "merge", state: "done" }] });

	const wait = { run: "deliver-lumid-identity-7-1f06899130bc", commit: "1f06899130bc", steps: steps("waiting") };
	eq(canApprove(D("waiting", wait)), true);
	for (const no of [{ trial: true }, { run: "../x" }, { run: undefined }, { commit: "1f0" }, { steps: steps("done") }]) eq(canApprove(D("waiting", { ...wait, ...no })), false, JSON.stringify(no));
	eq(canApprove(D("running", wait)), false);

	const m = new Map([["e", W({ state: "running", trial: false, steps: steps("done", "running") })]]);
	eq(deliveryMoving(m), true); eq(deliveryMoving(new Map([["e", W({ state: "done", trial: false })]])), false); eq(deliveryMoving(new Map()), false);
	const after = foldWork(m, "a", { app: "a", experiment: "e", work: { prs: [pr({ state: "merged" }), pr({ number: 9 })], as_of: "2026-12-29T10:05:00Z" } }).get("e")!;
	eq(after.prs.map((p) => [p.number, p.state, p.delivery?.state ?? null]), [[265, "merged", "running"], [9, "open", null]]);

	const words = (state: string, over = {}) => deliveryWords(D(state, over));
	eq(words("running", { steps: steps("done", "running") }), { text: "Delivery: live for some users first", tone: "running" });
	eq(words("running").text, "Delivery: starting");
	eq(words("waiting", { steps: steps("waiting") }), { text: "Delivery: waiting for your approval", tone: "attention" });
	eq(words("failed", { steps: steps("done", "failed") }), { text: "Delivery failed at: canary", tone: "failing" });
	eq(words("done").text, "Delivered");
	for (const s of ["running", "waiting", "done", "failed", "stopped"]) eq(words(s, { trial: true }).text.startsWith("Trial run"), true, s);

	const status = (d: unknown, over = {}) => workStatus(undefined, W(d, over)).text;
	eq(status({ state: "waiting", trial: false }), "Waiting for your approval");
	eq(status({ state: "running", trial: false }, { state: "merged" }), "Being delivered");
	eq(status({ state: "failed", trial: false }, { state: "merged" }), "Delivery failed");
	eq(status({ state: "done", trial: false }, { state: "merged" }), "Delivered");
	eq(status({ state: "done", trial: true }, { state: "merged" }), "PR merged", "a trial run delivered nothing");
	eq(workStatus(undefined, parseWork({ prs: [pr({ state: "merged", delivery: { state: "done", trial: false } }), pr({ number: 2, state: "merged" })] })!).text, "2 PRs merged", "one of the two was not delivered");
	eq(status({ state: "failed", trial: false }, { state: "closed" }), "PR closed");
	eq(status({ state: "failed", trial: true }), "PR open", "a trial run never speaks for the work");
});
check("the node's words", () => {
	const by = terminalsByExperiment([T("a"), T("b", { state: "waiting" }), T("c", { ref: "experiment:other/fix-mcp" }), T("d", { ref: "" }), T("e", { ref: "experiment:lumid-dev/two#v2", state: "busy" })], "lumid-dev");
	eq([...by.keys()], ["fix-mcp", "two"]);
	eq(terminalLine(by.get("fix-mcp")), { text: "2 terminals, one needs you", tone: "attention" });
	eq(terminalLine(by.get("two")), { text: "Terminal busy", tone: "running" });
	eq(terminalLine(undefined), null);
	const line = (prs: unknown[], preview_url: string | null = null) => workLine(parseWork({ prs, preview_url })!);
	eq(line([pr()], "https://p.dev"), { text: "PR 265 open · checks passing · preview", tone: "ok" });
	eq(line([pr({ state: "merged", checks: "failing" })]), { text: "PR 265 merged", tone: "ok" });
	eq(line([pr(), pr({ number: 2, checks: "failing" }), pr({ number: 3, state: "merged" })]), { text: "3 PRs, 2 open · checks failing", tone: "failing" });
	eq(line([pr({ state: "merged" }), pr({ number: 2, state: "merged" })]), { text: "2 PRs, all merged", tone: "idle" });
	eq(line([]), null);
	eq(asOfWords(parseWork({ prs: [], as_of: "2026-12-29T10:00:00Z" })!, Date.parse("2026-12-29T10:05:30Z")), "as of 5 min ago");
});
check("the session in the cloud: read, replaced by a frame, and said where it stands", () => {
	const C = (over = {}) => parseCloud({ session: { id: "c1", name: "fix-mcp", ref: "experiment:lumid-dev/fix-mcp", claude_session_id: "s-1", machine: "devbox", ends_at: "2026-12-30T20:00:00Z", state: "busy", needs: "", ...over } });
	for (const v of [null, {}, { session: null }, { session: "x" }, { session: { id: "c1" } }, { session: { id: "a\nb", ref: "r" } }]) eq(parseCloud(v), null, JSON.stringify(v));
	eq([C({ state: "odd" })!.state, C({ ends_at: "nope" })!.ends_at, C({ needs: `B\u202Eash${"x".repeat(90)}` })!.needs.length], ["busy", null, 60]);
	const c = C()!;
	eq(foldCloud(c, { type: "cloud_session", session: null }), null, "brought back");
	eq(foldCloud(c, { type: "cloud_session" }) === c, true, "says nothing");
	eq(foldCloud(null, { session: { id: "c1", ref: "experiment:a/b", state: "waiting" } })?.state, "waiting");
	eq([!!cloudOn(c, "lumid-dev", "fix-mcp"), !!cloudOn(c, "lumid-dev", "two"), !!cloudOn(c, "other", "fix-mcp"), !!cloudOn(null, "lumid-dev", "fix-mcp")], [true, false, false, false]);

	eq(["starting", "busy", "waiting", "idle", "ended"].map((state) => cloudLine(C({ state })!)!.text), ["starting", "working", "needs you", "finished", "stopped"].map((w) => `In the cloud, ${w}`));
	eq(cloudLine(undefined), null);
	const clock = () => "9:40 PM";
	eq(cloudWords(C({ state: "waiting", needs: "Bash" })!, clock), "It waits for your permission to use Bash. Bring it back on devbox to answer.");
	eq(cloudWords(c, clock), "You can turn your computer off. It stops by 9:40 PM at the latest. Bring it back on devbox.");
	eq(cloudWords(C({ state: "ended", machine: "" })!, clock), "It has stopped there. Bring it back on the computer it was sent from to go on.");

	const failing = parseWork({ prs: [pr({ checks: "failing" })] })!;
	eq(workStatus([T("a", { state: "waiting" })], failing, C({ state: "waiting" })!).text, "In the cloud, needs you");
	eq(workStatus(undefined, failing, c).text, "Checks failing", "it works on: the checks matter more");
	eq(workStatus([T("a")], parseWork({ prs: [pr()] })!, c), { text: "In the cloud, working", tone: "running" });
});
check("which terminal is offered: a clear one, or the person chooses", () => {
	const list = [T("a", { state: "busy", name: "one" }), T("b", { name: "two", project_dir: "/other" }), T("c", { name: "three", project_dir: "/there" })];
	eq(pickTerminal(list, null), null, "several, nothing to go by");
	eq(pickTerminal([list[1]], null)?.id, "b", "the only one");
	eq(pickTerminal(list, { id: "a", name: "", machine: "", project_dir: "" })?.id, "a", "the last one used");
	eq(pickTerminal(list, { id: "gone", name: "three", machine: "devbox", project_dir: "/there" })?.id, "c", "the same place in a new process");
	eq(pickTerminal(list, null, { machine: "devbox", project_dir: "/there" })?.id, "c", "the session's folder");
	eq(pickTerminal([], null), null);
});
check("a terminal not linked yet has no folder: unknown, never a match and never a mismatch", () => {
	const other = T("z", { name: "other", project_dir: "/z" });
	const last = (project_dir: string) => ({ id: "gone", name: "main", machine: "devbox", project_dir });
	eq(parseTerminals({ terminals: [raw("a", { project_dir: "", ref: "" })] }).map((t) => [t.id, t.project_dir, t.ref]), [["a", "", ""]]);
	eq(pickTerminal([other, T("a", { project_dir: "/proj/app" })], last(""))?.id, "a", "remembered before it was linked");
	eq(pickTerminal([other, T("a", { project_dir: "" })], last("/proj/app"))?.id, "a", "remembered linked, open again and not linked");
	eq(pickTerminal([other, T("a", { project_dir: "/elsewhere" })], last("/proj/app")), null, "two known folders that differ");
	eq(pickTerminal([T("a", { project_dir: "" }), T("b", { project_dir: "/proj/app" })], last("/proj/app")), null, "two could be it: the person chooses");
	eq(pickTerminal([other, T("a", { project_dir: "" })], null, { machine: "devbox", project_dir: "" }), null, "no folder is not the same folder");
	eq(pickTerminal([other, T("a", { project_dir: "" })], null, { machine: "devbox", project_dir: "/proj/app" }), null);
	eq(pickTerminal([T("a", { project_dir: "" })], null, { machine: "devbox", project_dir: "/proj/app" })?.id, "a", "still offered: the plugin refuses a wrong folder, with its reason");
});
check("a folder is said only to tell two alike apart, and never when it isn't known", () => {
	const a = T("a", { project_dir: "" }), b = T("b", { project_dir: "/proj/app" }), c = T("c", { name: "review", project_dir: "/r" });
	eq([a, b, c].map((t) => optionWords(t, [a, b, c])), ["main on devbox (idle)", "main on devbox in /proj/app (idle)", "review on devbox (idle)"]);
});

const ref = "experiment:lumid-dev/other";
const waiting = (over = {}): SwitchState => ({ kind: "waiting", terminal: T("a", over), ref, request: "r1", at: 1000 });
const answer = (status: string, reason = "", request_id = "r1") => parseRequestFrame({ type: "terminal_request", terminal_id: "a", request_id, status, reason })!;
check("a switch: done, refused with the reason and a command, cancelled; only this request's answer counts", () => {
	eq(switchAnswered(waiting(), answer("done")).kind, "done");
	const no = switchAnswered(waiting(), answer("refused", "that session is in another folder"));
	eq([switchWords(no), switchNeedsCommand(no)], ["main didn't switch. That session is in another folder. Run this instead:", true]);
	const busy = switchAnswered(waiting(), answer("refused", "It is already open in another terminal on this machine (main, process 42). Go to that window."));
	eq([switchWords(busy), switchNeedsCommand(busy)], ["main didn't switch. It is already open in another terminal on this machine (main, process 42). Go to that window.", false]);
	const unsure = switchAnswered(waiting(), answer("refused", "Could not check whether it is already open in another terminal, so nothing was opened."));
	eq(switchNeedsCommand(unsure), true, "not knowing is not the same as open elsewhere");
	eq(switchWords(no, true), "main didn't switch. That session is in another folder.", "in the cloud: the command is already on the page");
	const c = switchAnswered(waiting(), answer("cancelled", "replaced by a newer request"));
	eq([switchWords(c), switchNeedsCommand(c)], ["Cancelled. Replaced by a newer request.", false]);
	const w = waiting();
	eq(switchAnswered(w, answer("done", "", "r2")) === w, true);
	eq(switchAnswered(no, answer("done")) === no, true, "the first answer stays");
	eq(parseRequestFrame({ terminal_id: "a", request_id: "r1", status: "odd" }), null);
});
check("a switch with no answer: late only when idle, over after ten minutes, and a late answer still counts", () => {
	eq(switchTick(waiting(), 1000 + QUIET_MS - 1).kind, "waiting");
	const late = switchTick(waiting(), 1000 + QUIET_MS);
	eq([late.kind, switchNeedsCommand(late), switchAnswered(late, answer("done")).kind], ["late", true, "done"]);
	eq(switchTick(waiting({ state: "busy" }), 1000 + QUIET_MS).kind, "waiting", "busy: it answers when its turn ends");
	eq(switchTick(waiting({ state: "busy" }), 1000 + REQUEST_MS).kind, "expired");
});
check("a switch whose answer was lost: read off the terminal itself", () => {
	eq(switchSeen(waiting(), [T("a", { ref })]).kind, "done");
	eq(switchWords(switchSeen(waiting(), [])), "Cancelled. The terminal closed.");
	const s = switchSeen(waiting(), [T("a", { state: "waiting" })]);
	eq(switchWords(s), "Waiting for main. It needs you there first; it switches after that.");
	const sending: SwitchState = { kind: "sending", terminal: T("a"), ref, at: 0 };
	eq(switchSeen(sending, []) === sending, true);
});

check("a terminal that couldn't be asked: plain words, never a server's own", () => {
	const say = (status: number | null, m?: string) => switchWords({ kind: "failed", terminal: T("a"), reason: askFailed(status, m) });
	eq(say(404, "no such terminal"), "Couldn't ask main. It has closed.");
	eq(say(409), "Couldn't ask main. You have 50 terminals open; close some and try again.");
	eq(say(503, "redis: nil"), "Couldn't ask main. Terminals can't be reached right now; try again in a minute.");
	eq(say(415, "send JSON"), "Couldn't ask main. Something went wrong; reload the page and try again.");
	eq(say(null, "Failed to fetch"), "Couldn't ask main. The request didn't go through; check your connection.");
	eq(switchNeedsCommand({ kind: "failed", terminal: T("a"), reason: "" }), true);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ terminals: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
