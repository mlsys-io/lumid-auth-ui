// The steps of a reply, as Claude Code shows them (CONTRACT section I.7): commands, reads and searches folded into one
// line ("Read 2 files, ran 1 command"), every edit as a diff with the file's own line numbers, one task list. Ctrl+O
// unfolds all of it, as in the terminal. Used only when the server says the chat works like Claude Code; without that
// the views of toolViews.tsx stay as they are.

import { createContext, useContext, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Circle, CornerDownRight, FilePen, FilePlus2, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ChatMarkdown } from '../ChatMarkdown';
import type { Block, ToolCall } from './types';
import { askLine, diffWords, fileName, foldWords, patchRows, runningWords, stepKind, stepTarget, visible, type DiffRow, type Task } from './claudeChat';
import { diffLines, resultText } from './toolViews';

/** on: the chat works like Claude Code. all: every step unfolded (Ctrl+O). */
export const ClaudeChatContext = createContext<{ on: boolean; all: boolean }>({ on: false, all: false });
export const useClaudeChat = () => useContext(ClaudeChatContext);

const FEW = 12;
const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The first lines of a text, and the rest when asked for. */
function Few({ count, rows, children, limit = FEW }: { count: number; rows: (k: number) => ReactNode; children?: ReactNode; limit?: number }) {
	const [all, setAll] = useState(false);
	const over = count - limit;
	// One or two lines more are not worth a button.
	return (
		<>
			{rows(all || over <= 2 ? count : limit)}
			{over > 2 && (
				<button type="button" onClick={() => setAll((v) => !v)} className="block w-full border-t border-ink-200 bg-ink-50 px-2.5 py-1 text-left text-micro text-ink-700 hover:text-ink-900">
					{all ? 'Show less' : `Show ${over} more lines`}
				</button>
			)}
			{children}
		</>
	);
}

export function DiffBox({ rows, limit }: { rows: DiffRow[]; limit?: number }) {
	const wide = String(Math.max(0, ...rows.map((r) => r.no ?? 0))).length;
	return (
		<div data-diff className="w-full overflow-hidden rounded-lg border border-ink-200 bg-card">
			<Few count={rows.length} limit={limit} rows={(k) => (
				<div className="max-h-[45vh] overflow-y-auto font-mono text-micro leading-relaxed">
					{rows.slice(0, k).map((d, i) => (
						<div key={i} className={['flex whitespace-pre-wrap break-all px-2', d.sign === '-' ? 'bg-brick-50 text-brick-800' : d.sign === '+' ? 'bg-gold-50 text-gold-800' : 'text-ink-700'].join(' ')}>
							{wide > 1 || rows.some((r) => r.no) ? <span className="mr-2 flex-shrink-0 select-none text-right text-ink-600" style={{ minWidth: `${wide}ch` }}>{d.no ?? ''}</span> : null}
							<span className="mr-1.5 flex-shrink-0 select-none">{d.sign}</span><span className="min-w-0">{d.line || ' '}</span>
						</div>
					))}
				</div>
			)} />
		</div>
	);
}

export function TextBox({ text, limit, bad }: { text: string; limit?: number; bad?: boolean }) {
	const lines = visible(text.slice(0, 200_000)).split('\n');
	if (text.length > 200_000) lines.push(`(${text.length - 200_000} more characters are not shown)`);
	return (
		<div className={['w-full overflow-hidden rounded-lg border', bad ? 'border-brick-200 bg-brick-50/60' : 'border-ink-200 bg-ink-50/60'].join(' ')}>
			<Few count={lines.length} limit={limit} rows={(k) => (
				<pre className={['max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-all px-2.5 py-1.5 font-mono text-micro leading-relaxed', bad ? 'text-brick-900' : 'text-ink-800'].join(' ')}>{lines.slice(0, k).join('\n')}</pre>
			)} />
		</div>
	);
}

/** What an edit changes: the CLI's own patch once it ran, before that the two texts of the call. */
export function editRows(t: Pick<ToolCall, 'args' | 'resultTyped'>): DiffRow[] {
	const patch = patchRows(t.resultTyped);
	if (patch) return patch;
	const a = t.args ?? {};
	if (typeof a.new_source === 'string' && a.edit_mode !== 'delete') return a.new_source.split('\n').map((line) => ({ sign: '+' as const, line: visible(line) }));
	const pairs = Array.isArray(a.edits) ? a.edits as Record<string, unknown>[] : [a];
	return pairs.flatMap((e, i) => [
		...(i ? [{ sign: ' ' as const, line: '⋯' }] : []),
		...(s(e.old_string) || s(e.new_string) ? diffLines(s(e.old_string), s(e.new_string)).map((d) => ({ ...d, line: visible(d.line) })) : []),
	]);
}

function EditStep({ t }: { t: ToolCall }) {
	const { all } = useClaudeChat();
	const path = stepTarget(t); const write = stepKind(t) === 'write';
	const rows = editRows(t);
	const made = write && !patchRows(t.resultTyped);
	const body = s(t.args?.content);
	const failed = !t.pending && !t.ok;
	const Icon = made ? FilePlus2 : FilePen;
	return (
		<div data-step={write ? 'write' : 'edit'} className="w-full min-w-0 text-caption">
			<div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
				<span className="inline-flex min-w-0 items-center gap-1.5 text-ink-900" title={path}>
					{t.pending ? <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-lagoon-600" aria-label="working" /> : <Icon className={['h-3.5 w-3.5 flex-shrink-0', failed ? 'text-brick-600' : 'text-ink-600'].join(' ')} aria-hidden />}
					<span className="truncate">{failed ? (made ? 'Could not write' : 'Could not change') : t.pending ? (made ? 'Writing' : 'Changing') : made ? 'Wrote' : 'Updated'} <span className="font-medium">{fileName(path) || 'a file'}</span></span>
				</span>
				{!failed && !t.pending && (made ? body && <span className="text-ink-700">{body.split('\n').length} lines</span> : rows.length > 0 && <span className="text-ink-700">{diffWords(rows)}</span>)}
			</div>
			<div className="mt-1 pl-5">
				{failed ? <TextBox text={resultText(t) || 'No reason was given.'} bad limit={4} />
					: made ? body && <TextBox text={body} limit={all ? Infinity : 6} />
						: rows.length > 0 && <DiffBox rows={rows} limit={all ? Infinity : FEW} />}
			</div>
		</div>
	);
}

/** One folded step, opened: what it was and what came back. */
function StepDetail({ t }: { t: ToolCall }) {
	const { all } = useClaudeChat();
	const kind = stepKind(t); const typed = t.resultTyped;
	const out = typed && typeof typed.stdout === 'string' ? [s(typed.stdout), s(typed.stderr)].filter(Boolean).join('\n') : resultText(t);
	const target = stepTarget(t);
	return (
		<div data-step={kind} className="min-w-0 text-caption">
			<div className="flex min-w-0 items-baseline gap-1.5 text-ink-800">
				<span className="flex-shrink-0">{kind === 'command' ? '$' : kind === 'read' ? 'Read' : kind === 'search' ? 'Searched' : runningWords(t).replace(/^Using/, 'Used')}</span>
				{target && <span className="min-w-0 whitespace-pre-wrap break-all font-mono text-micro text-ink-900">{kind === 'read' ? fileName(target) : target}</span>}
				{(t.repeat ?? 1) > 1 && <span className="text-ink-700">×{t.repeat}</span>}
				{!t.pending && !t.ok && <span className="flex-shrink-0 text-brick-700">failed</span>}
			</div>
			{kind === 'command' && s(t.args?.description) && <div className="text-micro text-ink-700">{s(t.args?.description)}</div>}
			{!t.pending && (kind !== 'read' || !t.ok) && <div className="mt-1">{out.trim() ? <TextBox text={out.replace(/\n+$/, '')} bad={!t.ok} limit={all ? Infinity : 8} /> : kind === 'command' && <span className="text-micro text-ink-700">No output</span>}</div>}
			{!t.pending && kind === 'read' && t.ok && out && <div className="text-micro text-ink-700">{out.split('\n').length} lines</div>}
		</div>
	);
}

/** "Read 2 files, ran 1 command". Click it, or Ctrl+O, for the details. */
export function FoldedSteps({ tools }: { tools: ToolCall[] }) {
	const { all } = useClaudeChat();
	const [own, setOwn] = useState<boolean | null>(null);
	const open = own ?? all; const failed = tools.some((t) => !t.ok);
	return (
		<div data-fold className="mt-1.5 min-w-0">
			<button type="button" aria-expanded={open} onClick={() => setOwn(!open)} title="Show the details. Ctrl+O shows them for every step."
				className={['inline-flex max-w-full items-center gap-1 rounded text-left text-caption hover:text-ink-900', failed ? 'text-brick-700' : 'text-ink-700'].join(' ')}>
				<ChevronRight className={['h-3.5 w-3.5 flex-shrink-0 transition-transform', open ? 'rotate-90' : ''].join(' ')} aria-hidden />
				<span>{foldWords(tools)}</span>
			</button>
			{tools.filter((t) => t.link).slice(-2).map((t, i) => <Link key={i} to={t.link!.to} className="ml-2 text-caption text-gold-800 underline-offset-2 hover:underline">{t.link!.label}</Link>)}
			{open && <div className="ml-[7px] mt-1 space-y-2 border-l border-ink-200 pl-3">{tools.map((t, i) => <StepDetail key={t.id || i} t={t} />)}</div>}
		</div>
	);
}

/** A step drawn by itself: an edit, or something that runs right now. Null = this view has no opinion, use the usual one. */
export function CCStep({ t }: { t: ToolCall }) {
	const kind = stepKind(t);
	if (kind === 'edit' && t.name !== 'NotebookEdit' || kind === 'write') return <EditStep t={t} />;
	if (t.pending) {
		const target = kind === 'command' ? stepTarget(t) : '';
		return (
			<div data-step-running className="min-w-0 text-caption text-ink-800">
				<div className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-lagoon-600" aria-hidden />{runningWords(t)}…</div>
				{target && <div className="mt-0.5 whitespace-pre-wrap break-all pl-5 font-mono text-micro text-ink-800 line-clamp-3">$ {target}</div>}
			</div>
		);
	}
	return <FoldedSteps tools={[t]} />;
}

const MARK: Record<Task['state'], ReactNode> = {
	completed: <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gold-700" aria-label="done" />,
	in_progress: <Loader2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 animate-spin text-lagoon-600" aria-label="now" />,
	pending: <Circle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-500" aria-label="to do" />,
};
/** The one task list, above the message box while Claude works. Long lists show what is next. */
export function TaskListBox({ tasks }: { tasks: Task[] }) {
	const [all, setAll] = useState(false);
	const done = tasks.filter((t) => t.state === 'completed').length;
	const first = Math.max(0, Math.min(tasks.findIndex((t) => t.state !== 'completed') - 1, tasks.length - 5));
	const shown = all || tasks.length <= 6 ? tasks : tasks.slice(first, first + 5);
	return (
		<section data-task-list aria-label="Task list" className="mb-2 rounded-xl border border-ink-200 bg-card px-3 py-2 text-caption">
			<div className="flex items-baseline justify-between gap-2">
				<h3 className="font-medium text-ink-900">Tasks <span className="font-normal text-ink-700">{done} of {tasks.length} done</span></h3>
				{tasks.length > 6 && <button type="button" onClick={() => setAll((v) => !v)} className="text-micro text-ink-700 underline-offset-2 hover:underline">{all ? 'Show fewer' : 'Show all'}</button>}
			</div>
			<ul className="mt-1 max-h-[30vh] space-y-0.5 overflow-y-auto">
				{shown.map((t) => (
					<li key={t.id} data-task={t.state} className={['flex items-start gap-1.5', t.state === 'in_progress' ? 'font-medium text-ink-900' : t.state === 'completed' ? 'text-ink-600 line-through' : 'text-ink-800'].join(' ')}>
						{MARK[t.state]}<span className="min-w-0 break-words">{t.text}</span>
					</li>
				))}
			</ul>
		</section>
	);
}

/** A question that is over, and a message sent while Claude worked: one quiet line each, where they happened. */
export function AskedLine({ b }: { b: Extract<Block, { kind: 'ask' }> }) {
	const [plan, setPlan] = useState(false);
	if (!b.done) return null;
	const text = b.ask.kind === 'plan' ? s(b.ask.input.plan) : '';
	if (text) {
		return (
			<div data-asked className="mt-1.5 text-caption text-ink-700">
				<button type="button" aria-expanded={plan} onClick={() => setPlan((v) => !v)} className="inline-flex items-center gap-1 hover:text-ink-900">
					<ChevronRight className={['h-3.5 w-3.5 flex-shrink-0 transition-transform', plan ? 'rotate-90' : ''].join(' ')} aria-hidden />{askLine(b.ask, b.done)}
				</button>
				{plan && <div className="ml-[7px] mt-1 border-l border-ink-200 pl-3 text-body text-ink-900"><ChatMarkdown>{visible(text)}</ChatMarkdown></div>}
			</div>
		);
	}
	return <div data-asked className="mt-1.5 flex items-start gap-1.5 text-caption text-ink-700"><CornerDownRight className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden /><span className="min-w-0 break-words line-clamp-3">{askLine(b.ask, b.done, b.answers)}</span></div>;
}
export function SteerLine({ text }: { text: string }) {
	return <div data-steer className="my-2 flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-tr-md bg-primary px-4 py-2 text-left text-body text-primary-foreground">{text}</div></div>;
}

