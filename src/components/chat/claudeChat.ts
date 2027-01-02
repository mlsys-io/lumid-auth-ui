// The chat behaving like Claude Code (CONTRACT section I): modes, questions, commands, pictures, the task list and the
// words of a step. Pure, so that it is tested without a browser. Everything that comes from the stream is untrusted:
// it is checked here and drawn as text. Words and shapes were taken from Claude Code 2.1.358 itself.

import type { Attachment, Block, Message, ToolCall } from './types';

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown, max = 200_000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** A command or a path exactly as it will run: characters that hide or reorder text are written out, never dropped. */
export const visible = (s: string): string =>
	// eslint-disable-next-line no-control-regex
	s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// ── mode ────────────────────────────────────────────────────────────────────
export type ChatPermission = 'ask' | 'accept_edits' | 'plan' | 'bypass';
export const MODES: { id: ChatPermission; label: string; hint: string }[] = [
	{ id: 'ask', label: 'Manual', hint: 'Claude asks before it changes a file or runs a command' },
	{ id: 'accept_edits', label: 'Accept edits', hint: 'Claude changes files by itself and asks before other commands' },
	{ id: 'plan', label: 'Plan', hint: 'Claude reads and makes a plan. It changes nothing until you agree' },
	{ id: 'bypass', label: 'Do not ask', hint: 'Claude changes files and runs commands without asking' },
];
export const isMode = (v: unknown): v is ChatPermission => MODES.some((m) => m.id === v);
/** Shift+Tab: Manual, Accept edits, Plan, and round again. "Do not ask" is only ever chosen by hand. */
export const nextMode = (m: ChatPermission): ChatPermission => (m === 'ask' ? 'accept_edits' : m === 'accept_edits' ? 'plan' : 'ask');

/** The mode of each chat, newest last, at most 200. `server` = what the server remembers, for a chat from another computer. */
export function modeOf(raw: string | null, chatId: string | null, server?: unknown): ChatPermission {
	let v: unknown;
	try { v = chatId ? new Map<string, unknown>(JSON.parse(raw || '[]')).get(chatId) : null; } catch { /* nothing kept */ }
	return isMode(v) ? v : isMode(server) ? server : 'ask';
}
export function withMode(raw: string | null, chatId: string, mode: ChatPermission): string {
	let m = new Map<string, unknown>();
	try { m = new Map<string, unknown>(JSON.parse(raw || '[]')); } catch { /* start over */ }
	m.delete(chatId); m.set(chatId, mode);
	return JSON.stringify([...m].slice(-200));
}

// ── questions ───────────────────────────────────────────────────────────────
export type AskRule = { id: string; label: string };
export type AskOption = { label: string; description: string };
export type AskQuestion = { question: string; header: string; multi: boolean; options: AskOption[] };
export type Ask = {
	id: string; kind: 'permission' | 'question' | 'plan'; tool: string; toolUseId?: string;
	input: Record<string, unknown>; rules: AskRule[]; questions: AskQuestion[]; expiresAt?: string; /** Why Claude Code asks, in its own words. */ reason?: string;
	/** An edit of every place: how many there are, counted in the file. */ places?: number;
};
/** An answer, as POST /me/agent/chat/:id/answer takes it. */
export type Answer = { answer: 'allow' | 'allow_rule' | 'deny'; rule_id?: string; answers?: Record<string, string>; message?: string };

export function parseAsk(raw: unknown): Ask | null {
	const e = obj(raw);
	const id = str(e.ask_id, 200); const kind = e.kind;
	if (!id || (kind !== 'permission' && kind !== 'question' && kind !== 'plan')) return null;
	const input = obj(e.input);
	const questions = kind === 'question' && Array.isArray(input.questions) ? input.questions.slice(0, 8).map(obj).filter((q) => str(q.question)).map((q) => ({
		question: str(q.question, 2000), header: str(q.header, 60), multi: q.multiSelect === true,
		options: (Array.isArray(q.options) ? q.options : []).slice(0, 12).map(obj).filter((o) => str(o.label)).map((o) => ({ label: str(o.label, 400), description: str(o.description, 1000) })),
	})) : [];
	// A question nobody can read cannot be answered: it stays open and the card offers only "skip".
	const rules = (Array.isArray(e.rules) ? e.rules : []).slice(0, 4).map(obj).filter((r) => str(r.id) && str(r.label)).map((r) => ({ id: str(r.id, 200), label: str(r.label, 4000) }));
	return { id, kind, tool: str(e.tool, 200), toolUseId: str(e.tool_use_id, 200) || undefined, reason: str(e.reason, 500) || undefined, places: num(e.places), input, rules, questions, expiresAt: Number.isNaN(Date.parse(str(e.expires_at))) ? undefined : str(e.expires_at) };
}

export const MODE_RULE = 'accept_edits';
/** What the person picked, as the CLI takes it back: question text -> label(s). Null until every question has an answer. */
export function answersOf(qs: AskQuestion[], picked: string[][], other: string[]): Record<string, string> | null {
	const out: Record<string, string> = {};
	for (const [i, q] of qs.entries()) {
		const all = [...(picked[i] ?? []), ...(other[i]?.trim() ? [other[i].trim()] : [])];
		if (!all.length) return null;
		out[q.question] = all.join(', ');
	}
	return qs.length ? out : null;
}

// What the card draws of each tool's input. Every other field is listed as it is (askRest): a yes counts for all of it.
const DRAWN: Record<string, string[]> = {
	Bash: ['command', 'description', 'run_in_background'], Write: ['file_path', 'content'], Edit: ['file_path', 'old_string', 'new_string', 'replace_all'],
	NotebookEdit: ['notebook_path', 'new_source', 'cell_id', 'cell_type', 'edit_mode'], ExitPlanMode: ['plan'], AskUserQuestion: ['questions'],
};
const TEXTS = new Set(['command', 'description', 'file_path', 'content', 'old_string', 'new_string', 'notebook_path', 'new_source', 'cell_id', 'cell_type', 'plan']);
/** What the input says besides the command or the text, in words. */
export function askNotes(a: Pick<Ask, 'tool' | 'input' | 'places'>): string[] {
	const i = a.input; const out: string[] = [];
	if (a.tool === 'Bash' && i.run_in_background === true) out.push('Runs in the background: it goes on while Claude does other things.');
	if (a.tool === 'Edit' && i.replace_all === true) out.push(a.places ? (a.places === 1 ? 'The only place in the file' : `All ${a.places} places in the file`) : 'Every place in the file where this text is');
	if (a.tool === 'NotebookEdit') {
		const cell = str(i.cell_id, 200) ? `cell ${visible(str(i.cell_id, 200))}` : ''; const type = str(i.cell_type, 40) ? `${visible(str(i.cell_type, 40))} ` : '';
		if (i.edit_mode === 'delete') out.push(`Deletes ${cell || 'a cell'}`);
		else if (i.edit_mode === 'insert') out.push(`Adds a ${type}cell ${cell ? `after ${cell}` : 'at the top'}`);
		else out.push(`Replaces ${cell || 'a cell'}${type ? ` with a ${type}cell` : ''}`);
	}
	return out;
}
/** The fields the card does not draw, as they are. */
export function askRest(a: Pick<Ask, 'tool' | 'input'>): string {
	const drawn = DRAWN[a.tool];
	if (!drawn) return Object.keys(a.input).length ? JSON.stringify(a.input, null, 2) : '';
	return Object.entries(a.input).filter(([k, v]) => {
		if (!drawn.includes(k)) return true;
		if (TEXTS.has(k)) return typeof v !== 'string';
		if (k === 'questions') return !Array.isArray(v);
		if (k === 'edit_mode') return !['replace', 'insert', 'delete'].includes(v as string);
		return typeof v !== 'boolean';
	}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`).join('\n');
}

/** The questions of a reply that still wait for the person, oldest first. */
export const openAsks = (m: Message | undefined): Ask[] =>
	(m?.blocks ?? []).flatMap((b) => (b.kind === 'ask' && !b.done ? [b.ask] : []));

/** How a question ended, in one line. */
export function askLine(a: Ask, done: string, detail?: Record<string, string>): string {
	if (done === 'nobody') return 'Nobody answered in time, so Claude was told no';
	if (done === 'elsewhere') return 'Answered in another window';
	if (done === 'ended') return 'The turn ended before you answered';
	const yes = done === 'allow' || done === 'allow_rule';
	if (a.kind === 'plan') return yes ? 'You agreed with the plan' : 'You asked for more planning';
	if (a.kind === 'question') {
		if (!yes) return 'You skipped the questions';
		return detail ? a.questions.filter((q) => detail[q.question]).map((q) => `${q.header || q.question}: ${detail[q.question]}`).join(' · ') || 'You answered' : 'You answered';
	}
	const what = stepTarget({ name: a.tool, args: a.input, ok: true });
	return `${yes ? 'You allowed' : 'You said no to'} ${what || toolTitle(a.tool)}${done !== 'allow_rule' ? '' : a.rules.some((r) => r.id === MODE_RULE) ? ', and edits from now on' : ', and the same again in this chat'}`;
}

// ── steps: what a tool call is, in Claude Code's words ───────────────────────
export const bare = (name: string): string => (name.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name);
const server = (name: string): string => name.split('__')[1] || 'a tool';
export const fileName = (p: string): string => p.split('/').filter(Boolean).pop() || p;

export type StepKind = 'command' | 'read' | 'search' | 'edit' | 'write' | 'task' | 'plan' | 'ask' | 'tool';
export function stepKind(t: Pick<ToolCall, 'name' | 'args'>): StepKind {
	switch (t.name) {
		case 'Bash': case 'BashOutput': case 'KillShell': return 'command';
		case 'Read': case 'NotebookRead': return 'read';
		case 'Glob': case 'Grep': case 'LS': case 'ToolSearch': return 'search';
		case 'Edit': case 'MultiEdit': case 'NotebookEdit': return 'edit';
		case 'Write': return /(^|\/)plans\/[^/]+\.md$/.test(str(obj(t.args).file_path)) ? 'plan' : 'write';
		case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': case 'TaskList': case 'TaskGet': return 'task';
		case 'ExitPlanMode': case 'EnterPlanMode': return 'plan';
		case 'AskUserQuestion': return 'ask';
		default: return 'tool';
	}
}
export const toolTitle = (name: string): string => (name.startsWith('mcp__') ? `${bare(name)} (${server(name)})` : name || 'a tool');

/** The one thing a call is about: its command, its file, its pattern. */
export function stepTarget(t: Pick<ToolCall, 'name' | 'args' | 'ok'>): string {
	const a = obj(t.args);
	return visible(str(a.command) || str(a.file_path) || str(a.notebook_path) || str(a.pattern) || str(a.url) || str(a.query) || str(a.skill));
}

/** Claude Code folds commands, reads and searches into one line, and shows every edit. */
export const folds = (t: ToolCall): boolean => !t.pending && !t.approvalRequired && ['command', 'read', 'search', 'tool'].includes(stepKind(t));
/** Steps with a place of their own: the task list is drawn once, a question has its card, a plan too. */
export const hiddenStep = (t: ToolCall): boolean => ['task', 'plan', 'ask'].includes(stepKind(t)) && (t.pending || t.ok);

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
/** "Read 2 files, ran 1 shell command · 1 failed" */
export function foldWords(tools: ToolCall[]): string {
	const by = { read: 0, search: 0, command: 0 }; const other = new Map<string, number>(); let failed = 0;
	for (const t of tools) {
		const times = t.repeat ?? 1;
		const k = stepKind(t);
		if (k === 'read' || k === 'search' || k === 'command') by[k] += times;
		else { const s = t.name.startsWith('mcp__') ? server(t.name) : toolTitle(t.name); other.set(s, (other.get(s) ?? 0) + times); }
		if (!t.ok) failed += times;
	}
	const parts = [
		by.read && `read ${n(by.read, 'file')}`, by.search && `searched ${n(by.search, 'time')}`, by.command && `ran ${n(by.command, 'command')}`,
		...[...other].map(([s, k]) => `used ${visible(s)}${k > 1 ? ` ${k} times` : ''}`),
	].filter(Boolean).join(', ');
	return parts.charAt(0).toUpperCase() + parts.slice(1) + (failed ? ` · ${failed} failed` : '');
}
/** What Claude does right now. */
export function runningWords(t: Pick<ToolCall, 'name' | 'args' | 'ok'>): string {
	const file = fileName(stepTarget(t));
	switch (stepKind(t)) {
		case 'command': return 'Running a command';
		case 'read': return file ? `Reading ${file}` : 'Reading a file';
		case 'search': return 'Searching';
		case 'edit': return file ? `Changing ${file}` : 'Changing a file';
		case 'write': return file ? `Writing ${file}` : 'Writing a file';
		case 'plan': return 'Writing the plan';
		case 'task': return 'Updating the task list';
		case 'ask': return 'Asking you';
		default: return `Using ${visible(toolTitle(t.name))}`;
	}
}

// ── diff ────────────────────────────────────────────────────────────────────
export type DiffRow = { sign: '-' | '+' | ' '; no?: number; line: string };
/** The CLI's own patch, with the line numbers of the file. Null when the call has none. */
export function patchRows(typed: unknown): DiffRow[] | null {
	const hunks = obj(typed).structuredPatch;
	if (!Array.isArray(hunks) || !hunks.length) return null;
	const out: DiffRow[] = [];
	for (const [i, h0] of hunks.slice(0, 200).entries()) {
		const h = obj(h0); let was = num(h.oldStart) ?? 1; let is = num(h.newStart) ?? 1;
		if (out.length) out.push({ sign: ' ', line: '⋯' });
		for (const l of Array.isArray(h.lines) ? h.lines : []) {
			if (typeof l !== 'string' || l[0] === '\\') continue;
			const sign = l[0] === '-' || l[0] === '+' ? l[0] : ' ';
			out.push({ sign, no: sign === '-' ? was : is, line: visible(l.slice(1)) });
			if (sign !== '+') was++;
			if (sign !== '-') is++;
		}
	}
	return out.length ? out : null;
}
export function diffWords(rows: Pick<DiffRow, 'sign'>[]): string {
	const add = rows.filter((r) => r.sign === '+').length; const cut = rows.filter((r) => r.sign === '-').length;
	const s = [add && `added ${n(add, 'line')}`, cut && `removed ${n(cut, 'line')}`].filter(Boolean).join(', ');
	return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'No change';
}

// ── task list ───────────────────────────────────────────────────────────────
export type Task = { id: string; text: string; state: 'pending' | 'in_progress' | 'completed' };
const isState = (v: unknown): v is Task['state'] => v === 'pending' || v === 'in_progress' || v === 'completed';
/** The task list as it stands after every call of the chat: TodoWrite sends it whole, TaskCreate and TaskUpdate one by one. */
export function taskList(messages: Message[]): Task[] {
	let list: Task[] = [];
	for (const m of messages) for (const b of m.blocks ?? []) {
		if (b.kind !== 'tool') continue;
		const t = b.tool; const a = obj(t.args);
		if (t.pending || !t.ok) continue;
		if (t.name === 'TodoWrite' && Array.isArray(a.todos)) {
			list = a.todos.slice(0, 100).map(obj).filter((x) => str(x.content)).map((x, i) => ({ id: String(i + 1), text: str(x.status === 'in_progress' ? x.activeForm || x.content : x.content, 300), state: isState(x.status) ? x.status : 'pending' }));
		} else if (t.name === 'TaskCreate' && str(a.subject)) {
			const r = JSON.stringify(t.result ?? '');
			const id = str(obj(obj(t.resultTyped).task).id) || /Task #(\d+)/.exec(r)?.[1] || String(list.length + 1);
			list = [...list.filter((x) => x.id !== id), { id, text: str(a.subject, 300), state: 'pending' as const }].slice(-100);
		} else if (t.name === 'TaskUpdate') {
			const id = str(a.taskId) || String(a.taskId ?? '');
			list = a.status === 'deleted' ? list.filter((x) => x.id !== id) : list.map((x) => (x.id === id ? { ...x, text: str(a.subject, 300) || x.text, state: isState(a.status) ? a.status : x.state } : x));
		}
	}
	return list;
}

// ── commands ────────────────────────────────────────────────────────────────
export type Command = { name: string; about: string; hint?: string; from: 'studio' | 'claude' | 'template'; template?: string };
/** Studio has its own control for these. */
const OWN: Command[] = [
	{ name: 'plan', about: 'Make a plan first, change nothing', from: 'studio' },
	{ name: 'model', about: 'Choose the model', from: 'studio' },
	{ name: 'clear', about: 'Start a new chat. This one stays in your list', from: 'studio' },
	{ name: 'resume', about: 'Go back to an earlier chat', from: 'studio' },
];
const ABOUT: Record<string, { about: string; hint?: string }> = {
	compact: { about: 'Make room: replace the conversation so far with a summary', hint: 'what to keep' },
	context: { about: 'Show what fills the context' },
	usage: { about: 'Show what this chat has used' },
	init: { about: 'Write a CLAUDE.md that explains this folder' },
	'code-review': { about: 'Look for mistakes in the changes' },
	'security-review': { about: 'Look for security problems in the changes' },
	simplify: { about: 'Look for simpler ways in the changes' },
	goal: { about: 'Keep working until something is true', hint: 'when it is done' },
};
/** They change or open things only a terminal has, or settings that a chat does not keep. */
const TERMINAL = new Set(['add-dir', 'agents', 'auto-mode-setup', 'autocompact', 'background', 'branch', 'bug', 'color', 'config', 'copy', 'doctor', 'exit', 'export', 'extra-usage', 'fast', 'feedback', 'fewer-permission-prompts', 'focus', 'heapdump', 'help', 'hooks', 'ide', 'install-github-app', 'keybindings', 'keybindings-help', 'login', 'logout', 'loop', 'mcp', 'memory', 'mobile', 'output-style', 'permissions', 'plugin', 'plugin-authoring', 'rename', 'release-notes', 'reload-plugins', 'reload-skills', 'rewind', 'run-skill-generator', 'schedule', 'skills', 'status', 'statusline', 'tasks', 'terminal-setup', 'theme', 'update-config', 'upgrade', 'vim', 'workflow-launch-exec', 'workflows', ...OWN.map((c) => c.name)]);

export function commandList(caps: unknown, templates: { label: string; template?: string }[]): Command[] {
	const c = obj(caps);
	const names = [...(Array.isArray(c.slash_commands) ? c.slash_commands : []), ...(Array.isArray(c.skills) ? c.skills : [])];
	// Before the first answer nothing was reported yet; these three always work.
	const seen = new Set<string>(); const claude: Command[] = [];
	for (const raw of names.length ? names : ['compact', 'context', 'usage']) {
		const name = str(raw, 80) || str(obj(raw).name, 80);
		if (!/^[a-z0-9][a-z0-9:_-]*$/i.test(name) || name.startsWith('__') || TERMINAL.has(name) || seen.has(name)) continue;
		seen.add(name);
		claude.push({ name, from: 'claude', about: 'From Claude Code', ...(Object.hasOwn(ABOUT, name) ? ABOUT[name] : {}) });
	}
	claude.sort((a, b) => Number(Object.hasOwn(ABOUT, b.name)) - Number(Object.hasOwn(ABOUT, a.name)));
	return [...OWN, ...claude, ...templates.filter((t) => t.template).map((t) => ({ name: t.label.slice(1), about: t.template!, from: 'template' as const, template: t.template }))];
}
/** Claude Code finds a command by its start first, then by any part. Nothing once the command is complete and has words after it. */
export function matchCommands(list: Command[], input: string): Command[] {
	const m = /^\/(\S*)$/.exec(input);
	if (!m) return [];
	const q = m[1].toLowerCase();
	return [...list.filter((c) => c.name.toLowerCase().startsWith(q)), ...list.filter((c) => { const s = c.name.toLowerCase(); return q.length > 1 && !s.startsWith(q) && s.includes(q); })];
}

// ── pictures and long pastes ────────────────────────────────────────────────
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_PICTURES = 5;
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
export function pictureProblem(f: { type: string; size: number; name: string }, have: number): string | null {
	if (!PICTURE_TYPES.includes(f.type)) return `${f.name}: this kind of picture cannot be read. Use PNG, JPEG, GIF or WebP.`;
	if (f.size > MAX_PICTURE_BYTES) return `${f.name}: larger than 5 MB.`;
	if (have >= MAX_PICTURES) return `${f.name}: a message takes up to ${MAX_PICTURES} pictures.`;
	return null;
}
/** A long paste becomes one line in the message box, as in the terminal. */
export const isLongPaste = (s: string): boolean => s.length > 2000 || s.split('\n').length > 10;
export const pastedName = (s: string, k: number): string => `Pasted text ${k}, ${n(s.split('\n').length, 'line')}`;
export const onlyFilesText = (a: Attachment[]): string => (a.some((x) => x.kind === 'image') ? 'See the attached picture.' : 'See the attached text.');

// ── context ─────────────────────────────────────────────────────────────────
export type ContextUse = { tokens: number; window: number };
export function parseContext(raw: unknown): ContextUse | null {
	const e = obj(raw); const tokens = num(e.tokens); const window = num(e.window);
	return tokens !== undefined && window ? { tokens, window } : null;
}
export const contextOf = (ms: Message[]): ContextUse | null => { for (let i = ms.length - 1; i >= 0; i--) if (ms[i].context) return ms[i].context!; return null; };
export const contextPct = (c: ContextUse): number => Math.min(100, Math.round((c.tokens / c.window) * 100));
export const short = (k: number): string => (k >= 1_000_000 ? `${+(k / 1_000_000).toFixed(1)}M` : k >= 1000 ? `${+(k / 1000).toFixed(1)}k` : String(k));
/** "43k to 2.7k tokens" of a compaction frame; the older frame has only the first number. */
export function compactWords(raw: unknown): string | undefined {
	const e = obj(raw); const pre = num(e.pre); const post = num(e.post);
	return pre ? (post !== undefined ? `${short(pre)} to ${short(post)} tokens` : `was ${short(pre)} tokens`) : undefined;
}
/** ask_done: how a question ended, for askLine. */
export const askEnd = (raw: unknown): string => { const e = obj(raw); return e.by === 'nobody' ? 'nobody' : e.by === 'stopped' ? 'ended' : str(e.answer) || 'ended'; };
/** A refusal because another chat of this person works: which one. */
export function busyWords(raw: unknown): string | null {
	const e = { ...obj(raw), ...obj(obj(raw).data) };
	const title = str(e.title, 120).trim();
	return str(e.chat_id) || title ? `${title ? `“${visible(title)}”` : 'Another chat of yours'} is still working. Wait until it is done, or open it and stop it.` : null;
}

/** The messages a person sent, newest first, without repeats: what Up goes through. */
export function history(ms: Message[]): string[] {
	const out: string[] = [];
	const add = (s: string) => { if (s.trim() && out[out.length - 1] !== s) out.push(s); };
	for (let i = ms.length - 1; i >= 0; i--) {
		if (ms[i].role === 'user') add(ms[i].content);
		else for (const b of [...(ms[i].blocks ?? [])].reverse() as Block[]) if (b.kind === 'steer') add(b.text);
	}
	return out;
}

// ── what to draw ────────────────────────────────────────────────────────────
export type Unit = { kind: 'block'; block: Block } | { kind: 'fold'; id: string; tools: ToolCall[] };
/** Neighbouring finished steps become one line; steps that are shown elsewhere are left out. */
export function foldUnits(blocks: Block[], keep: (t: ToolCall) => boolean = () => false): Unit[] {
	const out: Unit[] = [];
	for (const b of blocks) {
		if (b.kind === 'reasoning' && b.done && !b.text && !b.tokens) continue;
		// A plain yes needs no line: the step that follows says what was done.
		if (b.kind === 'ask' && (!b.done || (b.ask.kind === 'permission' && b.done === 'allow'))) continue;
		if (b.kind === 'tool' && !keep(b.tool)) {
			if (hiddenStep(b.tool)) continue;
			if (folds(b.tool)) {
				const last = out[out.length - 1];
				if (last?.kind === 'fold') last.tools.push(b.tool); else out.push({ kind: 'fold', id: b.id, tools: [b.tool] });
				continue;
			}
		}
		out.push({ kind: 'block', block: b });
	}
	return out;
}

/** What Claude does right now: the newest step that has not ended. */
export function nowText(m: Message | undefined): string {
	if (m?.compacting) return 'Making room: writing a summary of the conversation';
	let text = '';
	const walk = (bs: Block[]) => { for (const b of bs) {
		if (b.kind === 'tool' && b.tool.pending) text = runningWords(b.tool);
		else if (b.kind === 'reasoning' && !b.done) text = 'Thinking';
		else if (b.kind === 'subagent' && b.status === 'running') { text = `Agent at work${b.description ? `: ${visible(b.description)}` : ''}`; walk(b.children); }
	} };
	walk(m?.blocks ?? []);
	return text || 'Working';
}
/** The server said nothing about asking although this turn wanted to be asked: an old server, and it runs everything. */
export const NOT_ASKING = 'This turn does not ask before Claude acts, although you chose to be asked, so it was stopped. Claude may already have changed something. Reload the page before you go on.';
/** The turn ran with more freedom than the person chose: an older sandbox ignores the field. */
export function looserThanAsked(requested: unknown, mode: unknown): string | null {
	if ((requested !== 'ask' && requested !== 'accept_edits') || (mode && mode !== 'bypass' && mode !== 'bypassPermissions')) return null;
	return `You chose “${MODES.find((m) => m.id === requested)!.label}”, but this turn ran without asking: Claude may have changed files. Reload the page before you go on.`;
}
