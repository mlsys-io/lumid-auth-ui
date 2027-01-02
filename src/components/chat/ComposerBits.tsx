// Small parts around the message box of a chat that works like Claude Code: the mode, how full the context is, the
// commands, what Claude does now, and the list of earlier chats (/resume).

import { useEffect, useState, type RefObject } from 'react';
import { ChevronDown, FilePen, ClipboardList, Hand, Loader2, WifiOff, Zap, type LucideIcon } from 'lucide-react';
import { useClickOutside } from '@/hooks/useClickOutside';
import { FormDialog } from '@/components/ui/form-dialog';
import { useRecentChats } from '../useRecentChats';
import { contextPct, MODES, short, type ChatPermission, type Command, type ContextUse } from './claudeChat';

const ICON: Record<ChatPermission, LucideIcon> = { ask: Hand, accept_edits: FilePen, plan: ClipboardList, bypass: Zap };
const LOOK: Record<ChatPermission, string> = {
	ask: 'border-border bg-card text-ink-800', accept_edits: 'border-gold-300 bg-gold-50 text-gold-800',
	plan: 'border-plum-200 bg-plum-50 text-plum-800', bypass: 'border-ember-300 bg-ember-50 text-ember-800',
};

export function ModeChip({ mode, onPick }: { mode: ChatPermission; onPick: (m: ChatPermission) => void }) {
	const [open, setOpen] = useState(false);
	const ref = useClickOutside(open, () => setOpen(false));
	const Icon = ICON[mode]; const now = MODES.find((m) => m.id === mode)!;
	return (
		<div ref={ref} className="relative" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); } }}>
			<button type="button" data-mode={mode} aria-haspopup="menu" aria-expanded={open} aria-label={`Mode: ${now.label}`} title={`${now.hint}. Shift+Tab changes it.`} onClick={() => setOpen((v) => !v)}
				className={['inline-flex min-h-[24px] items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-medium transition-colors', LOOK[mode]].join(' ')}>
				<Icon className="hidden h-3 w-3 flex-shrink-0 sm:block" aria-hidden />{now.label}<ChevronDown className="h-2.5 w-2.5 flex-shrink-0 opacity-60" aria-hidden />
			</button>
			{open && (
				<div role="menu" className="absolute bottom-full left-0 z-50 mb-1 w-72 max-w-[calc(100vw-4rem)] rounded-xl border border-border bg-card p-1 shadow-lg shadow-foreground/5">
					{MODES.map((m) => {
						const I = ICON[m.id];
						return (
							<button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === mode} onClick={() => { onPick(m.id); setOpen(false); }}
								className={['flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left', m.id === mode ? 'bg-gold-50' : 'hover:bg-muted/60'].join(' ')}>
								<I className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-700" aria-hidden />
								<span><span className="block text-caption font-medium text-ink-900">{m.label}</span><span className="block text-micro text-ink-700">{m.hint}</span></span>
							</button>
						);
					})}
					<p className="px-2.5 py-1 text-micro text-ink-700">It applies from your next message. Shift+Tab goes to the next one.</p>
				</div>
			)}
		</div>
	);
}

/** How full the context is. A press writes /compact, the one thing to do about it. */
export function ContextMeter({ use, onCompact }: { use: ContextUse; onCompact: () => void }) {
	const pct = contextPct(use); const r = 5; const len = 2 * Math.PI * r;
	return (
		<button type="button" data-context={pct} onClick={onCompact} aria-label={`The context is ${pct}% full. Make room with /compact`}
			title={`The context is ${pct}% full (${short(use.tokens)} of ${short(use.window)} tokens). When it is full, Claude replaces the conversation with a summary. Press to do it now.`}
			className={['inline-flex min-h-[24px] items-center gap-1 rounded-full px-1.5 text-micro tabular-nums hover:bg-muted', pct >= 80 ? 'font-medium text-ember-800' : 'text-ink-700'].join(' ')}>
			<svg viewBox="0 0 14 14" className="h-3.5 w-3.5 -rotate-90" aria-hidden><circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" opacity=".22" /><circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={`${(pct / 100) * len} ${len}`} /></svg>
			<span className={pct >= 80 ? '' : 'hidden sm:inline'}>{pct}%</span>
		</button>
	);
}

export function CommandMenu({ list, at, onPick }: { list: Command[]; at: number; onPick: (c: Command) => void }) {
	useEffect(() => { document.querySelector('[data-command-on]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
	return (
		<div role="listbox" aria-label="Commands" data-commands className="absolute bottom-full left-0 right-0 z-50 mb-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg">
			{list.map((c, i) => (
				<button key={`${c.from}:${c.name}`} type="button" role="option" aria-selected={i === at} {...(i === at ? { 'data-command-on': '' } : {})} onMouseDown={(e) => { e.preventDefault(); onPick(c); }}
					className={['flex w-full flex-wrap items-baseline gap-x-2 rounded-lg px-2.5 py-1 text-left', i === at ? 'bg-gold-50' : 'hover:bg-muted/60'].join(' ')}>
					<span className="font-mono text-caption font-medium text-gold-800">/{c.name}{c.hint && <span className="font-normal text-ink-700"> [{c.hint}]</span>}</span>
					<span className="min-w-0 truncate text-micro text-ink-700">{c.about}</span>
				</button>
			))}
		</div>
	);
}

/** A working turn gives a sign at least every 15 seconds, so this long without one means that something is wrong. */
const QUIET_S = 20;
/** What Claude does now and for how long: the time of the whole turn, as in the terminal. No `text`: only the warning. */
export function NowLine({ text, since, sign }: { text?: string; since: number; sign: RefObject<number> }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
	const s = Math.max(0, Math.round((now - since) / 1000));
	const quiet = Math.round((now - (sign.current ?? now)) / 1000);
	if (quiet >= QUIET_S) return (
		<div data-now-line data-quiet className="flex items-center gap-1.5 px-2 pb-1 text-micro font-medium text-ember-800">
			<WifiOff className="h-3 w-3 flex-shrink-0" aria-hidden />
			<span role="status">No sign from the server. It may have stopped; what was done is kept.</span>
			<span className="flex-shrink-0 font-normal text-ink-700">{quiet}s</span>
		</div>
	);
	if (!text) return null;
	return (
		<div data-now-line className="flex items-center gap-1.5 px-2 pb-1 text-micro text-gold-800">
			<Loader2 className="h-3 w-3 flex-shrink-0 animate-spin" aria-hidden />
			<span className="truncate" aria-live="polite">{text}…</span>
			<span className="flex-shrink-0 text-ink-700">{s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`}<span className="hidden sm:inline"> · Esc stops</span></span>
		</div>
	);
}

/** /resume: earlier chats, newest first. */
export function ResumeDialog({ now, onPick, onClose }: { now: string | null; onPick: (id: string, app?: string) => void; onClose: () => void }) {
	const { items, loaded, failed } = useRecentChats(0);
	const [q, setQ] = useState('');
	const list = items.filter((c) => c.id !== now && (c.title || '').toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50);
	return (
		<FormDialog title="Go back to an earlier chat" description="It goes on where it stopped. The chat you leave stays in your list." onClose={onClose} label="Earlier chats">
			<input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a chat" placeholder="Find a chat" className="w-full rounded-lg border border-ink-200 bg-card px-3 py-2 text-meta text-ink-900 focus:border-gold-400 focus:outline-none focus:ring-4 focus:ring-gold-400/15" />
			<div className="-mx-2 max-h-[50vh] overflow-y-auto">
				{list.map((c) => (
					<button key={c.id} type="button" data-resume={c.id} onClick={() => onPick(c.id, c.app)} className="flex w-full items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50">
						<span className="min-w-0 truncate text-meta text-ink-900">{c.title || 'Chat without a name'}</span>
						<span className="flex-shrink-0 text-micro text-ink-700">{c.updatedAt ? new Date(c.updatedAt).toLocaleDateString([], { day: 'numeric', month: 'short' }) : ''}</span>
					</button>
				))}
				{!list.length && <p className="px-2 text-caption text-ink-700">{!loaded ? 'Loading…' : failed ? 'The list could not be read. Try again in a moment.' : 'No chat found.'}</p>}
			</div>
		</FormDialog>
	);
}
