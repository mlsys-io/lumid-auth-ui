// Prepaid credit on /code's Users / Keys tab (operator 2026-12-23: "show each user's remaining credit, and put buttons
// of adding credit for super admin"): a chip on every person's usage row, a list of everyone with an account, and the
// Add credit form. Adding is super_admin only; the server checks it again.

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { adminAddUserCredit, fetchUserCredits } from "@/api/super-admin";
import { ApiError } from "@/api/client";
import { Field, FormDialog, FormFooter, fieldCls } from "@/components/ui/form-dialog";
import { plainCause } from "@/lib/activity";
import { QUICK_ADD_USD, creditByEmail, creditRows, creditTone, fmtUsd, parseAmount, type CreditTone, type UserCredit } from "@/lib/user-credit";

export interface UserCredits {
	rows: UserCredit[] | null;
	byEmail: Map<string, UserCredit>;
	error: string | null;
	reload: () => void;
}

/** Read while the tab is open, again every minute and after an add. */
export function useUserCredits(on: boolean): UserCredits {
	const [rows, setRows] = useState<UserCredit[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		fetchUserCredits()
			.then((r) => { setRows(r); setError(null); })
			.catch((e: Error) => setError(plainCause(e?.message)));
	}, []);
	useEffect(() => {
		if (!on) return;
		reload();
		const t = window.setInterval(reload, 60_000);
		return () => window.clearInterval(t);
	}, [on, reload]);
	return { rows, byEmail: creditByEmail(rows), error, reload };
}

const TONE: Record<CreditTone, string> = { ok: "text-ink-800", low: "text-ember-700", out: "text-brick-700" };

function AddButton({ email, onAdd }: { email: string; onAdd: () => void }) {
	return (
		<button type="button" onClick={onAdd} aria-label={`Add credit to ${email}`} data-testid="add-credit"
			className="inline-flex shrink-0 items-center gap-0.5 rounded border border-gold-200 bg-gold-50/60 px-1.5 py-0.5 text-nano font-medium text-gold-700 transition hover:border-gold-300 hover:bg-gold-100">
			<Plus className="h-2.5 w-2.5" aria-hidden />Add
		</button>
	);
}

/** "Credit $49.97 [+ Add]" on a usage row. Nothing until the first read, so a row never claims $0 by mistake. */
export function CreditChip({ email, credits, onAdd }: { email: string; credits: UserCredits; onAdd?: () => void }) {
	if (!credits.rows) return null;
	const c = credits.byEmail.get(email.toLowerCase());
	const usd = c?.available_usd ?? 0;
	return (
		<span className="flex shrink-0 items-center gap-1" data-testid="credit-chip" data-email={email}>
			<span className="text-nano text-ink-600"
				title={c
					? `Prepaid credit for sandboxes and GPU machines${c.held_usd >= 0.005 ? `; ${fmtUsd(c.held_usd)} more is set aside for what is running now` : ""}`
					: "No sandbox account yet: adding credit makes one"}>
				Credit <span className={`font-mono tabular-nums ${TONE[creditTone(usd)]}`}>{fmtUsd(usd)}</span>
			</span>
			{onAdd && <AddButton email={email} onAdd={onAdd} />}
		</span>
	);
}

const FIRST = 10;

/** Everyone with an account, least credit first. */
export function UserCreditPanel({ credits, onAdd }: { credits: UserCredits; onAdd?: (email: string) => void }) {
	const [q, setQ] = useState("");
	const [all, setAll] = useState(false);
	if (!credits.rows) {
		return credits.error
			? <p className="text-caption text-ember-700" data-testid="user-credit-error">Credit could not load ({credits.error}). Retrying every minute.</p>
			: null;
	}
	const rows = creditRows(credits.rows, q);
	const shown = all || q.trim() ? rows : rows.slice(0, FIRST);
	const left = credits.rows.reduce((n, r) => n + r.available_usd, 0);
	return (
		<section className="rounded-lg border border-border bg-card px-4 py-3" data-testid="user-credit-panel">
			<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
				<span className="eyebrow text-ink-600">Credit left</span>
				<span className="text-meta tabular-nums text-ink-700">{credits.rows.length} people · {fmtUsd(left)} in all</span>
				<span className="text-caption text-ink-600">for sandboxes and GPU machines, least first</span>
				<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" aria-label="Find a person by email"
					className="ml-auto w-44 rounded border border-ink-200 bg-card px-2 py-0.5 text-micro text-ink-800 placeholder:text-ink-500 focus:border-gold-400 focus:outline-none" />
			</div>
			{credits.error && <p className="mt-1 text-caption text-ember-700">The latest refresh did not finish ({credits.error}); showing the one before.</p>}
			<ul className="mt-2 divide-y divide-border">
				{shown.map((r) => (
					<li key={r.account_id} className="flex items-center gap-3 py-1 text-micro" data-testid="credit-row">
						<span className="min-w-0 flex-1 truncate text-ink-800" title={r.email}>{r.email}</span>
						{r.status !== "active" && <span className="shrink-0 text-ember-700">{r.status}</span>}
						{r.held_usd >= 0.005 && <span className="hidden shrink-0 tabular-nums text-ink-600 sm:inline">{fmtUsd(r.held_usd)} in use</span>}
						<span className={`shrink-0 font-mono tabular-nums ${TONE[creditTone(r.available_usd)]}`}>{fmtUsd(r.available_usd)}</span>
						{onAdd && <AddButton email={r.email} onAdd={() => onAdd(r.email)} />}
					</li>
				))}
			</ul>
			{shown.length === 0 && <p className="mt-2 text-caption text-ink-600">Nobody matches “{q.trim()}”.</p>}
			{!q.trim() && rows.length > FIRST && (
				<button type="button" onClick={() => setAll(!all)} className="mt-2 text-micro font-medium text-gold-700 hover:underline">
					{all ? "Show fewer" : `Show all ${rows.length}`}
				</button>
			)}
		</section>
	);
}

export function AddCreditDialog({ email, credits, onClose }: { email: string; credits: UserCredits; onClose: () => void }) {
	const [amount, setAmount] = useState("");
	const [note, setNote] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// One key per amount and note: a second click or a retry after a lost answer adds nothing more.
	const [key, setKey] = useState(() => crypto.randomUUID());
	const change = (set: (v: string) => void) => (v: string) => { set(v); setKey(crypto.randomUUID()); setError(null); };
	const now = credits.byEmail.get(email.toLowerCase())?.available_usd ?? 0;
	const parsed = parseAmount(amount);
	const usd = "usd" in parsed ? parsed.usd : null;

	const submit = async () => {
		if (busy) return;
		if (usd === null) { setError("error" in parsed ? parsed.error : null); return; }
		setBusy(true);
		setError(null);
		try {
			const r = await adminAddUserCredit(email, usd, note.trim(), key);
			toast.success(`Added ${fmtUsd(usd)} to ${email}. They have ${fmtUsd(r.available_usd)} now.`);
			credits.reload();
			onClose();
		} catch (e) {
			const status = e instanceof ApiError ? e.response?.status : (e as { response?: { status?: number } })?.response?.status;
			if (status === 409) {
				toast.success(`${fmtUsd(usd)} was already added to ${email}.`);
				credits.reload();
				onClose();
				return;
			}
			setError(e instanceof Error ? e.message : String(e));
			setBusy(false);
		}
	};

	return (
		<FormDialog size="sm" busy={busy} onClose={onClose} onSubmit={() => void submit()} label="Add credit" title="Add credit"
			description={<>{email} has {fmtUsd(now)} left for sandboxes and GPU machines.</>}
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} submit actionDisabled={usd === null}
				note={usd !== null ? `They will have ${fmtUsd(now + usd)}.` : undefined}
				action={usd !== null ? `Add ${fmtUsd(usd)}` : "Add credit"} busyAction="Adding…" />}>
			<Field label="Amount in US dollars" htmlFor="credit-amount" hint={amount && "error" in parsed ? <span className="text-brick-700">{parsed.error}</span> : "Up to $1,000 at a time."}>
				<input id="credit-amount" autoFocus inputMode="decimal" autoComplete="off" value={amount} disabled={busy}
					onChange={(e) => change(setAmount)(e.target.value)} className={fieldCls} />
				<div className="flex flex-wrap gap-2">
					{QUICK_ADD_USD.map((v) => (
						<button key={v} type="button" disabled={busy} aria-pressed={usd === v} onClick={() => change(setAmount)(String(v))}
							className={`rounded border px-2.5 py-1 text-micro tabular-nums transition ${usd === v ? "border-gold-300 bg-gold-50 text-gold-700" : "border-ink-200 text-ink-700 hover:border-gold-200"}`}>
							${v}
						</button>
					))}
				</div>
			</Field>
			<Field label="Note" optional htmlFor="credit-note" hint="They see it in their billing history.">
				<input id="credit-note" maxLength={200} value={note} disabled={busy} onChange={(e) => change(setNote)(e.target.value)} className={fieldCls} />
			</Field>
		</FormDialog>
	);
}
