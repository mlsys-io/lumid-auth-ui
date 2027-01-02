// Claude asks (CONTRACT section I.2). The card takes the place above the message box, like the dialog in the terminal:
// it is the one thing to do now, and it stays in view. It shows the exact command or the diff. Nothing here decides
// what may be allowed for the rest of the chat: the offers come from the server, and only those are shown.

import { useEffect, useId, useRef, useState } from 'react';
import { ClipboardList, FilePen, HelpCircle, ShieldQuestion, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fieldCls } from '@/components/ui/form-dialog';
import { ChatMarkdown } from '../ChatMarkdown';
import { DiffBox, TextBox, editRows } from './ccViews';
import { answersOf, askNotes, askRest, fileName, MODE_RULE, stepKind, stepTarget, toolTitle, visible, type Answer, type Ask } from './claudeChat';

const s = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Keys do nothing for this long, so that a word being typed when the card appears does not answer it. */
const GRACE_MS = 700;

type Option = { text: string; answer: Answer; main?: boolean };

export function AskCard({ ask, more, onAnswer }: { ask: Ask; more: number; onAnswer: (a: Answer) => Promise<void> }) {
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState('');
	const [saying, setSaying] = useState(false);
	const [picked, setPicked] = useState<string[][]>(() => ask.questions.map(() => []));
	const [other, setOther] = useState<string[]>(() => ask.questions.map(() => ''));
	const box = useRef<HTMLDivElement>(null);
	const born = useRef(Date.now());
	const id = useId();
	const send = (a: Answer) => { if (busy) return; setBusy(true); void onAnswer(a).finally(() => setBusy(false)); };
	const no = () => send({ answer: 'deny', ...(note.trim() ? { message: note.trim() } : {}) });

	// The card takes the keyboard as the terminal's dialog does, except from somebody who is in the middle of a sentence.
	useEffect(() => {
		const at = document.activeElement as HTMLTextAreaElement | null;
		if (!at || at === document.body || (at.dataset?.testid === 'chat-composer' && !at.value)) box.current?.focus({ preventScroll: true });
	}, []);

	const file = ask.kind === 'permission' && ['edit', 'write'].includes(stepKind({ name: ask.tool, args: ask.input }));
	const command = ask.kind === 'permission' && ask.tool === 'Bash';
	const name = visible(fileName(stepTarget({ name: ask.tool, args: ask.input, ok: true })));
	const options: Option[] = ask.kind === 'plan' ? [
		...ask.rules.filter((r) => r.id === MODE_RULE).map((r) => ({ text: 'Yes, and accept edits', answer: { answer: 'allow_rule' as const, rule_id: r.id }, main: true })),
		{ text: ask.rules.some((r) => r.id === MODE_RULE) ? 'Yes, and ask me for each edit' : 'Yes, go on', answer: { answer: 'allow' }, main: !ask.rules.some((r) => r.id === MODE_RULE) },
	] : [
		{ text: 'Yes', answer: { answer: 'allow' }, main: true },
		...ask.rules.map((r) => ({ text: r.id === MODE_RULE ? 'Yes, and accept edits in this chat' : `Yes, and don’t ask again in this chat for: ${visible(r.label)}`, answer: { answer: 'allow_rule' as const, rule_id: r.id } })),
	];
	const rest = askRest(ask);
	const diff = file && ask.tool !== 'Write' ? editRows({ args: ask.input }) : [];
	const ready = ask.kind === 'question' ? answersOf(ask.questions, picked, other) : null;

	const onKey = (e: React.KeyboardEvent) => {
		const typing = /^(TEXTAREA|INPUT)$/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'radio' && (e.target as HTMLInputElement).type !== 'checkbox';
		if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (saying) { setSaying(false); box.current?.focus(); } else if (Date.now() - born.current > GRACE_MS) no(); return; }
		if (typing || e.ctrlKey || e.metaKey || e.altKey || ask.kind === 'question' || Date.now() - born.current < GRACE_MS) return;
		const k = Number(e.key);
		if (k >= 1 && k <= options.length) { e.preventDefault(); send(options[k - 1].answer); }
		else if (k === options.length + 1) { e.preventDefault(); setSaying(true); }
		else if (e.key === 'Enter' && e.target === box.current) { e.preventDefault(); send(options[0].answer); }
	};

	const Icon = ask.kind === 'plan' ? ClipboardList : ask.kind === 'question' ? HelpCircle : file ? FilePen : command ? Terminal : ShieldQuestion;
	const title = ask.kind === 'plan' ? 'Here is the plan. Go on with it?' : ask.kind === 'question' ? (ask.questions.length === 1 ? 'Claude has a question' : `Claude has ${ask.questions.length || 'some'} questions`)
		: file ? (ask.tool === 'Write' ? `Write ${name}?` : `Make this change to ${name}?`) : command ? 'Run this command?' : `Use ${visible(toolTitle(ask.tool))}?`;
	const until = ask.expiresAt ? new Date(ask.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

	return (
		<div ref={box} tabIndex={-1} role="group" aria-labelledby={`${id}-t`} data-ask={ask.kind} onKeyDown={onKey}
			className="mb-2 flex max-h-[62dvh] flex-col overflow-hidden rounded-2xl border border-gold-300 bg-card shadow-e2 outline-none focus-visible:ring-4 focus-visible:ring-gold-400/20">
			<header className="flex items-start gap-2 px-4 pb-1.5 pt-3">
				<Icon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gold-700" aria-hidden />
				<div className="min-w-0 flex-1">
					<h3 id={`${id}-t`} className="text-meta font-medium text-ink-900" aria-live="assertive">{title}</h3>
					{command && s(ask.input.description) && <p className="text-caption text-ink-700">{visible(s(ask.input.description))}</p>}
					{ask.reason && <p className="break-words text-caption text-ink-700">{visible(ask.reason)}</p>}
					{file && <p className="break-all text-micro text-ink-700">{stepTarget({ name: ask.tool, args: ask.input, ok: true })}</p>}
					{askNotes(ask).map((w) => <p key={w} data-ask-note className="break-words text-caption font-medium text-ink-900">{w}</p>)}
				</div>
				{more > 0 && <span className="flex-shrink-0 text-micro text-ink-700">{more} more after this</span>}
			</header>

			<div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-2">
				{command && <TextBox text={s(ask.input.command)} limit={10} />}
				{file && (ask.tool === 'Write' ? <TextBox text={s(ask.input.content)} limit={10} /> : diff.length > 0 && <DiffBox rows={diff} limit={14} />)}
				{ask.kind === 'plan' && <div className="text-body text-ink-900">{s(ask.input.plan) ? <ChatMarkdown>{visible(s(ask.input.plan))}</ChatMarkdown> : 'Claude wants to start, but sent no plan text.'}</div>}
				{ask.kind === 'question' && ask.questions.map((q, i) => (
					<fieldset key={i} data-question className="min-w-0">
						<legend className="mb-1 text-meta font-medium text-ink-900">{visible(q.question)}{q.multi && <span className="font-normal text-ink-700"> Choose one or more.</span>}</legend>
						<div className="space-y-1">
							{q.options.map((o) => {
								const on = picked[i].includes(o.label);
								return (
									<label key={o.label} className={['flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-1.5', on ? 'border-gold-300 bg-gold-50/60' : 'border-ink-200 hover:border-gold-200 hover:bg-ink-50'].join(' ')}>
										<input type={q.multi ? 'checkbox' : 'radio'} name={`${id}-${i}`} checked={on} className="mt-1 accent-gold-700"
											onChange={() => {
												setPicked((p) => p.map((x, j) => (j !== i ? x : q.multi ? (on ? x.filter((l) => l !== o.label) : [...x, o.label]) : [o.label])));
												if (!q.multi) setOther((p) => p.map((x, j) => (j === i ? '' : x)));
											}} />
										<span className="min-w-0"><span className="block text-meta text-ink-900">{visible(o.label)}</span>{o.description && <span className="block text-caption text-ink-700">{visible(o.description)}</span>}</span>
									</label>
								);
							})}
							<input type="text" aria-label={`Your own answer: ${q.question}`} placeholder="Or write your own answer" value={other[i]} className={fieldCls}
								onKeyDown={(e) => { if (e.key === 'Enter' && ready) { e.preventDefault(); send({ answer: 'allow', answers: ready }); } }}
								onChange={(e) => { const v = e.target.value; setOther((p) => p.map((x, j) => (j === i ? v : x))); if (!q.multi && v) setPicked((p) => p.map((x, j) => (j === i ? [] : x))); }} />
						</div>
					</fieldset>
				))}
				{rest && <div data-ask-rest>{(command || file || ask.kind !== 'permission') && <p className="mb-1 text-caption text-ink-700">Also part of this:</p>}<TextBox text={rest} limit={10} /></div>}
			</div>

			<footer className="border-t border-ink-200 bg-ink-50/60 px-4 py-2.5">
				{saying ? (
					<form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); no(); }}>
						<input autoFocus type="text" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What should Claude do instead?" placeholder="What should Claude do instead? (optional)" className={`${fieldCls} min-w-0 flex-1 basis-48`} />
						<Button type="button" variant="ghost" size="sm" onClick={() => setSaying(false)}>Back</Button>
						<Button type="submit" variant="accent" size="sm" disabled={busy}>{ask.kind === 'plan' ? 'Keep planning' : 'Say no'}</Button>
					</form>
				) : ask.kind === 'question' ? (
					<div className="flex flex-wrap items-center justify-end gap-2">
						<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={no}>Skip</Button>
						<Button type="button" variant="accent" size="sm" disabled={busy || !ready} onClick={() => ready && send({ answer: 'allow', answers: ready })}>Answer</Button>
					</div>
				) : (
					<div className="flex flex-col gap-1.5">
						{options.map((o, i) => (
							<Button key={i} type="button" variant={o.main ? 'accent' : 'outline'} size="sm" disabled={busy} onClick={() => send(o.answer)} className="h-auto min-h-8 justify-start whitespace-normal py-1.5 text-left">
								<span className="w-3 flex-shrink-0 opacity-70" aria-hidden>{i + 1}</span><span className="min-w-0 [overflow-wrap:anywhere]">{o.text}</span>
							</Button>
						))}
						<Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setSaying(true)} className="h-auto min-h-8 justify-start py-1.5 text-left">
							<span className="w-3 flex-shrink-0 opacity-70" aria-hidden>{options.length + 1}</span>{ask.kind === 'plan' ? 'No, keep planning' : 'No, do something else'}
						</Button>
					</div>
				)}
				{until && <p className="mt-1.5 text-micro text-ink-700">Claude waits until {until}. Without an answer it takes that as no.</p>}
			</footer>
		</div>
	);
}
