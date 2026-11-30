// One form format for Studio (2026-11-30, operator: "check on similar uiux —
// should streamline the form format"). Every pop-up form — the goal, add data,
// a data entry, try setups — and the sheet/canvas forms (new workflow, make a
// variant, new app) share it:
//
//   header   serif title + one sentence saying what this is for
//   body     labelled fields (Field): label above, "(optional)" in words, a
//            hint under — never a placeholder standing in for a label
//   footer   a quiet bar: anything destructive or "Back" on the left; Cancel
//            (ghost) then the one main action (accent) on the right
//
// The pieces are separate so a form that isn't a dialog (the canvas, a page)
// can use the same Field / fieldCls / FormFooter.

import type { FormEvent, ReactNode } from "react";
import { Loader2, MessagesSquare, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The one text-input / select / textarea look. */
export const fieldCls = "w-full rounded-lg border border-ink-200 bg-card px-3 py-2 text-meta text-ink-900 placeholder:text-ink-500 focus:outline-none focus:ring-4 focus:ring-gold-400/15 focus:border-gold-400 disabled:opacity-50";

/** A labelled field: label on top, "(optional)" in words, a hint below. */
export function Field({ label, optional, hint, htmlFor, className, children }: {
	label: ReactNode; optional?: boolean; hint?: ReactNode; htmlFor?: string; className?: string; children: ReactNode;
}) {
	return (
		<div className={cn("space-y-1.5", className)}>
			<label htmlFor={htmlFor} className="block text-meta font-medium text-ink-800">
				{label}{optional && <span className="font-normal text-ink-600"> (optional)</span>}
			</label>
			{children}
			{hint && <p className="text-micro text-ink-600">{hint}</p>}
		</div>
	);
}

/** One option of a "which one?" choice, as a card (selected = gold, like every other choice). */
export function ChoiceCard({ checked, onPick, icon: Icon, label, hint, className }: {
	checked: boolean; onPick: () => void; icon?: LucideIcon; label: ReactNode; hint?: ReactNode; className?: string;
}) {
	return (
		<button type="button" role="radio" aria-checked={checked} onClick={onPick}
			className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
				checked ? "border-gold-300 bg-gold-50/60" : "border-ink-200 bg-card hover:border-gold-200 hover:bg-ink-50", className)}>
			{Icon && <Icon className={cn("mt-0.5 h-4 w-4 flex-shrink-0", checked ? "text-gold-700" : "text-ink-600")} aria-hidden />}
			<span className="min-w-0">
				<span className="block text-meta font-medium text-ink-900">{label}</span>
				{hint && <span className="block text-caption leading-snug text-ink-600">{hint}</span>}
			</span>
		</button>
	);
}

/** "or ask the chat …": the chat as an option INSIDE a form, never a second button beside it. */
export function AskChatLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
	return (
		<button type="button" onClick={onClick} data-ask-chat
			className="inline-flex items-center gap-1.5 text-left text-caption font-medium text-gold-700 underline-offset-2 hover:text-gold-800 hover:underline">
			<MessagesSquare className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />{children}
		</button>
	);
}

/** The footer bar. `submit` makes the main button a form submit; `onAction` a plain click. */
export function FormFooter({ error, note, left, next, busy, cancelLabel = "Cancel", onCancel, action, busyAction, actionIcon, actionDisabled, onAction, submit }: {
	error?: string | null; note?: ReactNode; left?: ReactNode; busy?: boolean;
	/** A "Next" (secondary) between Cancel and the main action, for a tabbed form. */
	next?: ReactNode;
	cancelLabel?: string; onCancel?: () => void;
	action?: ReactNode; busyAction?: ReactNode; actionIcon?: ReactNode; actionDisabled?: boolean;
	onAction?: () => void; submit?: boolean;
}) {
	return (
		<footer className="space-y-2 border-t border-ink-200 bg-ink-50/60 px-5 py-3">
			{error && <p role="alert" className="text-caption text-brick-700">{error}</p>}
			{!error && note && <p className="text-caption text-ink-600">{note}</p>}
			<div className="flex flex-wrap items-center justify-end gap-2">
				{left && <div className="mr-auto flex flex-wrap items-center gap-2">{left}</div>}
				{onCancel && <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>}
				{next}
				{action && (
					<Button type={submit ? "submit" : "button"} variant="accent" size="sm" onClick={submit ? undefined : onAction} disabled={busy || actionDisabled}>
						{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : actionIcon}
						{busy && busyAction ? busyAction : action}
					</Button>
				)}
			</div>
		</footer>
	);
}

/** A long form's parts as tabs under the header: number (a tick once visited and
 *  filled), name, and what it's set to in words — so the whole form is readable
 *  at a glance and each part gets the room it needs (the step graph above all). */
export function FormTabs<K extends string>({ tabs, active, onPick, aside }: {
	tabs: Array<{ k: K; title: string; status?: ReactNode; done?: boolean }>; active: K; onPick: (k: K) => void;
	/** Something at the row's right end (e.g. "Ask the chat about this draft"). */
	aside?: ReactNode;
}) {
	return (
		<nav role="tablist" aria-label="Parts of this form" className="flex gap-1 overflow-x-auto border-b border-ink-200 bg-card px-4">
			{tabs.map((t, i) => {
				const on = t.k === active;
				return (
					<button key={t.k} type="button" role="tab" aria-selected={on} data-form-tab={t.k} onClick={() => onPick(t.k)}
						className={cn("-mb-px flex min-w-0 flex-shrink-0 items-center gap-2 border-b-2 px-2.5 py-2 text-left transition-colors",
							on ? "border-gold-600" : "border-transparent hover:border-ink-300")}>
						<span aria-hidden className={cn("flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-micro font-semibold",
							t.done ? "bg-gold-700 text-white" : on ? "bg-ink-900 text-white" : "border border-ink-300 text-ink-700")}>{t.done ? "✓" : i + 1}</span>
						<span className="min-w-0">
							<span className={cn("block text-meta", on ? "font-semibold text-ink-900" : "font-medium text-ink-800")}>{t.title}</span>
							{t.status != null && <span className="block max-w-40 truncate text-micro text-ink-600">{t.status}</span>}
						</span>
					</button>
				);
			})}
			{aside && <div className="ml-auto flex flex-shrink-0 items-center pl-3">{aside}</div>}
		</nav>
	);
}

const SIZE = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-2xl", xl: "max-w-3xl" } as const;

/** A pop-up form: header, scrolling body, footer bar. With `onSubmit` the body
 *  and footer are one <form> (Enter submits; the footer's main button is the submit). */
export function FormDialog({ title, description, size = "md", busy, onClose, onSubmit, footer, children, label }: {
	title: ReactNode; description?: ReactNode; size?: keyof typeof SIZE; busy?: boolean;
	onClose: () => void; onSubmit?: () => void; footer?: ReactNode; children: ReactNode; label?: string;
}) {
	const inner = (
		<>
			<div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
			{footer}
		</>
	);
	return (
		<Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
			<DialogContent aria-label={label} className={cn(SIZE[size], "flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0")}
				onInteractOutside={(e) => { if (busy) e.preventDefault(); }} onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }}>
				<header className="border-b border-ink-200 px-5 pb-3 pt-5 pr-12">
					<DialogTitle className="font-display text-h3 font-normal text-ink-900">{title}</DialogTitle>
					{description && <DialogDescription className="mt-1 text-caption text-ink-600">{description}</DialogDescription>}
				</header>
				{onSubmit
					? <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>{inner}</form>
					: inner}
			</DialogContent>
		</Dialog>
	);
}
