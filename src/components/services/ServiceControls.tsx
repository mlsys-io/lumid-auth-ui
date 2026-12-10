// The owner's and operator's controls for an app service: its limits, pause /
// resume, and cancelling an item in its line. One form format (ui/form-dialog).
import { useState } from "react";
import { me } from "@/api/me";
import { FormDialog, FormFooter, Field, fieldCls } from "@/components/ui/form-dialog";
import { plainCause } from "@/lib/activity";

const said = (e: unknown) => plainCause(String((e as Error)?.message ?? e));
import { appTitleOf, numberField, patchProblem, type ServicePatch, type ServiceSummary } from "@/lib/service-line";

export function LimitsDialog({ service, onClose, onSaved }: { service: ServiceSummary; onClose: () => void; onSaved: () => void }) {
	const l = service.limits;
	const [capacity, setCapacity] = useState(String(service.capacity ?? ""));
	const [running, setRunning] = useState(String(l?.per_user_running ?? ""));
	const [daily, setDaily] = useState(String(l?.per_user_daily ?? ""));
	const [line, setLine] = useState(String(l?.per_user_line ?? ""));
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const save = async () => {
		const body: ServicePatch = {
			capacity: numberField(capacity), per_user_running: numberField(running),
			per_user_daily: numberField(daily), per_user_line: numberField(line),
		};
		const problem = patchProblem(body);
		if (problem) { setError(problem); return; }
		setBusy(true); setError(null);
		try {
			await me.patchService(service.id, body);
			onSaved(); onClose();
		} catch (e) {
			setError(said(e));
		} finally {
			setBusy(false);
		}
	};

	const num = (id: string, value: string, set: (v: string) => void) => (
		<input id={id} inputMode="numeric" className={fieldCls} value={value} onChange={(e) => { set(e.target.value); setError(null); }} />
	);
	return (
		<FormDialog size="sm" title={`${service.title}'s limits`} busy={busy} onClose={onClose} onSubmit={() => void save()}
			description={`${service.owner_app ? `Offered by ${appTitleOf(service.owner_app)}. ` : ""}Changes apply to the next item in line; nothing running is stopped.`}
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} submit action="Save limits" busyAction="Saving…" />}>
			<Field label="At a time, in total" htmlFor="svc-cap" hint="How many run at once across everyone. 0 takes no new work.">
				{num("svc-cap", capacity, setCapacity)}
			</Field>
			<Field label="At a time, per person" htmlFor="svc-run" hint="Someone at this many waits, and the next person goes ahead.">
				{num("svc-run", running, setRunning)}
			</Field>
			<Field label="A day, per person" htmlFor="svc-day" hint="0 = no daily limit. Over it, a new one is refused with the reason.">
				{num("svc-day", daily, setDaily)}
			</Field>
			<Field label="Waiting, per person" htmlFor="svc-line" hint="How many one person may have waiting. 0 = no limit.">
				{num("svc-line", line, setLine)}
			</Field>
		</FormDialog>
	);
}

export function PauseDialog({ service, onClose, onSaved }: { service: ServiceSummary; onClose: () => void; onSaved: () => void }) {
	const [reason, setReason] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const save = async () => {
		const problem = patchProblem({ paused_reason: reason });
		if (problem) { setError(problem); return; }
		setBusy(true); setError(null);
		try {
			await me.patchService(service.id, { paused: true, paused_reason: reason.trim() });
			onSaved(); onClose();
		} catch (e) {
			setError(said(e));
		} finally {
			setBusy(false);
		}
	};
	return (
		<FormDialog size="sm" title={`Pause ${service.title}`} busy={busy} onClose={onClose} onSubmit={() => void save()}
			description="Nothing new starts until you resume it. What is running finishes; what is waiting keeps its place."
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} submit action="Pause" busyAction="Pausing…" />}>
			<Field label="Why" optional htmlFor="svc-why" hint="Everyone waiting sees this.">
				<input id="svc-why" className={fieldCls} value={reason} maxLength={300} placeholder="upgrading the worker"
					onChange={(e) => { setReason(e.target.value); setError(null); }} />
			</Field>
		</FormDialog>
	);
}

/** Cancel one item. Someone else's is confirmed first, since they will see who cancelled it. */
export function CancelItemDialog({ service, itemKey, yours, onClose, onDone }: {
	service: ServiceSummary; itemKey: string; yours: boolean; onClose: () => void; onDone: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const go = async () => {
		setBusy(true); setError(null);
		try {
			await me.cancelServiceItem(itemKey);
			onDone(); onClose();
		} catch (e) {
			setError(said(e));
		} finally {
			setBusy(false);
		}
	};
	return (
		<FormDialog size="sm" title={yours ? `Cancel your ${service.title} item?` : `Cancel another person's ${service.title} item?`}
			busy={busy} onClose={onClose} onSubmit={() => void go()}
			description={yours
				? "It leaves the line, or stops if it is running. The run that asked for it carries on without the measurement."
				: "It leaves the line, or stops if it is running. They will see that you cancelled it."}
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} cancelLabel="Keep it" submit action="Cancel the item" busyAction="Cancelling…" />}>
			{service.executor === "lqt-backtest" && (
				<p className="text-meta text-ink-700">A backtest already handed to its worker can't be withdrawn: it finishes there, and its result is not used.</p>
			)}
		</FormDialog>
	);
}
