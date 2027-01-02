// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts. Frames: CONTRACT section I, points 2-9.
import {
	answersOf, askLine, askNotes, askRest, busyWords, commandList, contextOf, contextPct, diffWords, foldUnits, foldWords, history, isLongPaste, looserThanAsked, matchCommands,
	modeOf, nextMode, nowText, openAsks, parseAsk, pastedName, patchRows, pictureProblem, stepTarget, taskList, visible, withMode,
} from "./claudeChat";
import { closeAsks, endAsk, stripForPersist } from "./blocks";
import { handleEvent, readChatStream } from "./protocol";
import type { Block, Message, ToolCall } from "./types";

type Check = { name: string; run: () => void | Promise<void> };
const checks: Check[] = [];
const check = (name: string, run: Check["run"]) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** A reply after these frames. */
const play = (...frames: Record<string, unknown>[]): Message => {
	let ms: Message[] = [{ role: "user", content: "go" }, { role: "assistant", content: "", blocks: [] }];
	for (const f of frames) handleEvent(f as { type: string }, (u) => { ms = typeof u === "function" ? u(ms) : u; });
	return ms[1];
};
const tool = (name: string, args: Record<string, unknown> = {}, over: Partial<ToolCall> = {}): ToolCall => ({ id: name + JSON.stringify(args), name, args, ok: true, ...over });
const block = (t: ToolCall): Block => ({ kind: "tool", id: t.id!, tool: t });
const ask = (over: Record<string, unknown> = {}) => ({ type: "ask", ask_id: "a1", kind: "permission", tool: "Bash", input: { command: "npm test" }, rules: [], ...over });
const call = (name: string, args: unknown, over: Record<string, unknown> = {}) => [{ type: "tool_start", id: name, name, args }, { type: "tool_call", id: name, name, args, ok: true, result: { content: "done" }, ...over }];

check("the mode goes round without ever reaching Do not ask, and is kept per chat", () => {
	eq([nextMode("ask"), nextMode("accept_edits"), nextMode("plan"), nextMode("bypass")], ["accept_edits", "plan", "ask", "ask"]);
	let raw = withMode(null, "c1", "plan"); raw = withMode(raw, "c2", "bypass");
	eq([modeOf(raw, "c1"), modeOf(raw, "c2"), modeOf(raw, "c3"), modeOf(raw, null)], ["plan", "bypass", "ask", "ask"]);
	eq([modeOf(raw, "c3", "accept_edits"), modeOf(raw, "c1", "bypass"), modeOf(null, "c3", "root")], ["accept_edits", "plan", "ask"], "what the server remembers counts only for a chat this browser does not know");
	for (const bad of ["{", "5", "null", '[["c1","root"]]']) eq(modeOf(bad, "c1"), "ask", bad);
	for (let i = 0; i < 250; i++) raw = withMode(raw, `x${i}`, "plan");
	eq(JSON.parse(raw).length, 200);
});
check("a turn that ran looser than the person chose is said", () => {
	eq(looserThanAsked("ask", "ask"), null); eq(looserThanAsked(undefined, "bypass"), null); eq(looserThanAsked("bypass", "bypass"), null);
	for (const m of ["bypass", "bypassPermissions", "", undefined]) eq(/ran without asking/.test(looserThanAsked("ask", m) ?? ""), true, String(m));
	eq(play({ type: "permission_mode", requested: "ask", mode: "bypass" }).blocks!.map((b) => b.kind), ["notice"]);
});
check("a server that says nothing about asking is noticed, before Claude acts", async () => {
	const read = async (...fs: Record<string, unknown>[]) => { let n = 0; await readChatStream(new Response([...fs, { type: "done" }].map((f) => `data: ${JSON.stringify(f)}\n\n`).join("")), () => {}, { onNoAsk: () => { n++; } }); return n; };
	const caps = { type: "capabilities", model: "m" };
	eq(await read({ type: "turn_id", turn_id: "t" }, caps, { type: "tool_start", id: "1", name: "Bash", args: {} }), 1);
	eq(await read({ type: "permission_mode", requested: "ask", mode: "ask" }, caps, caps), 0);
	eq(await read({ type: "tool_start", id: "1", name: "app_answer", args: {} }), 0, "a tool of Studio's own server");
});
check("the card says everything the input holds", () => {
	const both = (tool: string, input: Record<string, unknown>, places?: number) => [askNotes({ tool, input, places }), askRest({ tool, input })];
	eq(both("Bash", { command: "ls", description: "d" }), [[], ""]);
	eq(both("Bash", { command: "ls", run_in_background: true, timeout: 5, dangerouslyDisableSandbox: true }), [["Runs in the background: it goes on while Claude does other things."], "timeout: 5\ndangerouslyDisableSandbox: true"]);
	eq(both("Bash", { command: ["rm"] }), [[], 'command: [\n  "rm"\n]']);
	eq(both("Edit", { file_path: "/a", old_string: "a", new_string: "b", replace_all: false }), [[], ""]);
	eq(both("Edit", { file_path: "/a", old_string: "a", new_string: "b", replace_all: true }, 7), [["All 7 places in the file"], ""]);
	eq(both("Edit", { file_path: "/a", old_string: "a", new_string: "b", replace_all: true })[0], ["Every place in the file where this text is"]);
	eq(both("NotebookEdit", { notebook_path: "/n", cell_id: "c1", new_source: "x" }), [["Replaces cell c1"], ""]);
	eq(both("NotebookEdit", { notebook_path: "/n", cell_id: "c1", edit_mode: "delete", new_source: "" })[0], ["Deletes cell c1"]);
	eq(both("NotebookEdit", { notebook_path: "/n", cell_type: "code", edit_mode: "insert", new_source: "x" })[0], ["Adds a code cell at the top"]);
	eq(both("ExitPlanMode", { plan: "p", allowedPrompts: [{ tool: "Bash" }] })[1].includes("allowedPrompts"), true);
	eq(both("Skill", { skill: "x", args: "y" })[1].includes('"args": "y"'), true);
	eq(parseAsk(ask({ places: 3 }))!.places, 3);
});
check("a question is open until it is over, and a replay does not show it twice", () => {
	const m = play(ask(), ask(), ask({ ask_id: "a2" }));
	eq(openAsks(m).map((a) => a.id), ["a1", "a2"]);
	eq(openAsks(play(ask(), { type: "ask_done", ask_id: "a1", answer: "allow", by: "you" })).length, 0);
	eq(openAsks(closeAsks(m)).length, 0);
	eq(openAsks(endAsk(endAsk(m, "a1", "allow"), "a1", undefined)).length, 2);
	eq(play({ type: "ask_done", ask_id: "nope", answer: "allow" }).blocks, []);
});
check("how a question ended, in words", () => {
	const line = (frame: Record<string, unknown>, done: Record<string, unknown>) => { const b = play(ask(frame), { type: "ask_done", ask_id: "a1", ...done }).blocks![0]; return b.kind === "ask" ? askLine(b.ask, b.done!, b.answers) : ""; };
	eq(line({}, { answer: "deny", by: "nobody" }), "Nobody answered in time, so Claude was told no");
	eq(line({}, { answer: "deny", by: "stopped" }), "The turn ended before you answered");
	eq(line({}, { answer: "deny", by: "you" }), "You said no to npm test");
	eq(line({}, { answer: "allow_rule", by: "you" }), "You allowed npm test, and the same again in this chat");
	eq(line({ kind: "plan", tool: "ExitPlanMode", input: { plan: "x" } }, { answer: "allow", by: "you" }), "You agreed with the plan");
	eq(line({ tool: "mcp__acme__send", input: {} }, { answer: "deny", by: "you" }), "You said no to send (acme)");
});
check("a hostile or broken question never breaks the page, and hides nothing", () => {
	for (const bad of [null, 5, "x", [], {}, { ask_id: "a" }, { ask_id: "a", kind: "root" }, { kind: "plan" }, { ask_id: {}, kind: "plan" }]) eq(parseAsk(bad), null, JSON.stringify(bad));
	const a = parseAsk(ask({ input: [], rules: [{ id: "x" }, 5, { id: "r", label: "l" }], expires_at: "soon" }))!;
	eq([a.input, a.rules, a.expiresAt], [{}, [{ id: "r", label: "l" }], undefined]);
	eq(stepTarget(tool("Bash", { command: "rm a\u202etxt\u200b\r" })), "rm a\\u202etxt\\u200b\\u000d");
	eq(visible("a\n\tb é 漢"), "a\n\tb é 漢", "ordinary text stays");
	eq(parseAsk(ask({ kind: "question", input: { questions: "x" } }))!.questions, []);
});
check("answers go back as question to label", () => {
	const q = parseAsk(ask({ kind: "question", input: { questions: [{ question: "Which?", header: "H", options: [{ label: "A" }, { label: "B" }, { label: "" }] }, { question: "And?", multiSelect: true, options: [{ label: "C" }, { label: "D" }] }] } }))!.questions;
	eq(q.map((x) => [x.multi, x.options.length]), [[false, 2], [true, 2]]);
	eq(answersOf(q, [["A"], []], ["", ""]), null);
	eq(answersOf(q, [["A"], ["C", "D"]], ["", " mine "]), { "Which?": "A", "And?": "C, D, mine" });
	eq(answersOf([], [], []), null);
});
check("finished steps fold, edits and running steps stay, a plain yes leaves no line", () => {
	const m = play(...call("Read", { file_path: "/a/b.ts" }), ask(), { type: "ask_done", ask_id: "a1", answer: "allow", by: "you" }, ...call("Bash", { command: "ls" }), ...call("Edit", { file_path: "/a/b.ts", old_string: "a", new_string: "b" }), { type: "tool_start", id: "b2", name: "Bash", args: { command: "sleep 9" } });
	eq(foldUnits(m.blocks!).map((u) => (u.kind === "fold" ? foldWords(u.tools) : u.block.kind === "tool" ? u.block.tool.name : u.block.kind)), ["Read 1 file, ran 1 command", "Edit", "Bash"]);
	eq(nowText(m), "Running a command");
	eq(foldWords([tool("Bash"), tool("Bash", {}, { ok: false }), tool("Grep"), tool("mcp__acme__x"), tool("mcp__acme__y")]), "Searched 1 time, ran 2 commands, used acme 2 times · 1 failed");
	eq(foldUnits([block(tool("TodoWrite", { todos: [] })), block(tool("AskUserQuestion")), block(tool("Bash", {}, { approvalRequired: true }))]).length, 1, "a step that waits for Allow is never hidden");
});
check("the file's own line numbers in a diff", () => {
	const rows = patchRows({ structuredPatch: [{ oldStart: 10, newStart: 10, lines: [" a", "-b", "+c", "+d", " e", "\\ No newline"] }] })!;
	eq(rows.map((r) => [r.sign, r.no]), [[" ", 10], ["-", 11], ["+", 11], ["+", 12], [" ", 13]]);
	eq(diffWords(rows), "Added 2 lines, removed 1 line");
	for (const bad of [null, "x", {}, { structuredPatch: [] }, { structuredPatch: [5, { lines: 3 }] }]) eq(patchRows(bad), null, JSON.stringify(bad));
});
check("one task list out of both kinds of calls", () => {
	const of = (...ts: ToolCall[]) => taskList([{ role: "assistant", content: "", blocks: ts.map(block) }]).map((t) => `${t.id} ${t.text} ${t.state}`);
	eq(of(tool("TodoWrite", { todos: [{ content: "Old", status: "pending" }] }), tool("TodoWrite", { todos: [{ content: "Test", activeForm: "Testing", status: "in_progress" }, { content: "Ship", status: "odd" }] })), ["1 Testing in_progress", "2 Ship pending"]);
	eq(of(tool("TaskCreate", { subject: "A" }, { resultTyped: { task: { id: "7" } } }), tool("TaskCreate", { subject: "B" }, { result: { content: "Task #8 created" } }), tool("TaskUpdate", { taskId: "7", status: "completed" }), tool("TaskUpdate", { taskId: "8", status: "deleted" })), ["7 A completed"]);
	eq(of(tool("TodoWrite", { todos: "x" }), tool("TaskCreate", {})), []);
});
check("commands: Studio's own, what Claude Code reports, none that needs a terminal", () => {
	const list = commandList({ slash_commands: ["compact", "context", "vim", "login", "my-skill", "my-skill", "<b>", "__x", 5], skills: ["review"] }, [{ label: "/loops", template: "List" }, { label: "/plan" }]);
	const names = list.map((c) => c.name);
	eq(names, ["plan", "model", "clear", "resume", "compact", "context", "my-skill", "review", "loops"]);
	eq(commandList(null, []).filter((c) => c.from === "claude").map((c) => c.name), ["compact", "context", "usage"]);
	eq(matchCommands(list, "/c").map((c) => c.name), ["clear", "compact", "context"]);
	eq(matchCommands(list, "/skill").map((c) => c.name), ["my-skill"]);
	for (const none of ["", "a /c", "/compact keep this", "/zz"]) eq(matchCommands(list, none), [], none);
});
check("pictures: kind, size and number are told before sending", () => {
	const p = (type: string, size: number, have = 0) => pictureProblem({ type, size, name: "a" }, have);
	eq([p("image/png", 10), p("image/webp", 5 * 1024 * 1024, 4)], [null, null]);
	for (const bad of [p("image/svg+xml", 10), p("image/png", 5 * 1024 * 1024 + 1), p("image/png", 1, 5)]) eq(typeof bad, "string");
	eq([isLongPaste("a\n".repeat(9)), isLongPaste("a\n".repeat(10)), isLongPaste("x".repeat(2001))], [false, true, true]);
	eq(pastedName("a\nb", 2), "Pasted text 2, 2 lines");
});
check("the context: how full, and after a summary", () => {
	const m = play({ type: "context", tokens: 134100, window: 400000 });
	eq(contextPct(contextOf([m])!), 34);
	const after = play({ type: "context", tokens: 134100, window: 400000 }, { type: "status", status: "compacting" });
	eq([after.compacting, nowText(after)], [true, "Making room: writing a summary of the conversation"]);
	const done = play({ type: "context", tokens: 134100, window: 400000 }, { type: "status", status: "compacting" }, { type: "compaction", pre: 134100, post: 2700 });
	const n = done.blocks![0];
	eq([done.compacting, done.context!.tokens, n.kind === "notice" && n.detail], [false, 2700, "134.1k to 2.7k tokens"]);
	eq(play({ type: "context", tokens: 5 }, { type: "context", tokens: "x", window: 0 }).context, undefined);
});
check("a message sent while Claude works is drawn once, where it was sent", () => {
	eq(play({ type: "text", delta: "a" }, { type: "steered", text: "also b" }, { type: "text", delta: "c" }).blocks!.map((b) => b.kind), ["text", "steer", "text"]);
	const two = [{ role: "user", content: "one" }, play({ type: "steered", text: "two" }), { role: "user", content: "three" }, { role: "user", content: "three" }] as Message[];
	eq(history(two), ["three", "two", "one"]);
});
check("an agent in the background is at work until its own end", () => {
	const start = [{ type: "tool_start", id: "t1", name: "Agent", args: { description: "Find tests", prompt: "p" } }, { type: "subagent_start", task_id: "k", tool_use_id: "t1", description: "Find tests" }, { type: "tool_call", id: "t1", name: "Agent", args: { description: "Find tests" }, ok: true, result: { content: "launched" }, result_typed: { isAsync: true } }];
	const state = (m: Message) => m.blocks!.flatMap((b) => (b.kind === "subagent" ? [b.status] : []));
	eq(state(play(...start)), ["running"]);
	eq(nowText(play(...start)), "Agent at work: Find tests");
	eq(state(play(...start, { type: "subagent_done", task_id: "k", tool_use_id: "t1", status: "completed" })).includes("running"), false);
});
check("busy: which chat, and no reply is drawn for a turn that never ran", async () => {
	eq(busyWords({ chat_id: "c", title: "Login page" }), "“Login page” is still working. Wait until it is done, or open it and stop it.");
	eq(busyWords({ message: "x" }), null);
	const body = [{ type: "turn_id", turn_id: "t" }, { type: "permission_mode", requested: "ask", mode: "ask" }, { type: "permission_mode", mode: "accept_edits" }, { type: "permission_mode", mode: "root" }, { type: "error", code: "busy", chat_id: "c", title: "Login page", message: "busy" }].map((f) => `data: ${JSON.stringify(f)}\n\n`).join("");
	let drawn = 0; const got: string[] = [];
	await readChatStream(new Response(body), () => { drawn++; }, { onBusy: (w) => got.push(w), onMode: (m) => got.push(m) });
	eq(got, ["accept_edits", busyWords({ chat_id: "c", title: "Login page" })]);
	eq(drawn, 0);
});
check("what is kept of a chat: no whole files, no secrets of a question", () => {
	const m = play(...call("Edit", { file_path: "/a" }, { result_typed: { originalFile: "x".repeat(9000), structuredPatch: [{ oldStart: 1, newStart: 1, lines: ["+a"] }] } }), ask());
	const kept = JSON.stringify(stripForPersist([m]));
	eq([kept.includes("xxxx"), kept.includes("structuredPatch"), kept.includes("npm test")], [false, true, true]);
});

export async function run(): Promise<number> {
	let failed = 0;
	for (const c of checks) {
		try { await c.run(); } catch (e) { failed++; console.error(`  ✗ claude chat: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
