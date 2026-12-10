// The operator's "Set quota" for one person's app storage (services batch 2,
// 2026-12-11). One form format (ui/form-dialog): Email, then Quota in GB —
// empty puts them back on Lumid's default. Looking the person up fills the
// quota they have now. Words: lib/storage-words.ts.
import { useState } from "react";
import { getStorageQuota, setStorageQuota } from "@/api/admin";
import { Button } from "@/components/ui/button";
import { FormDialog, FormFooter, Field, fieldCls } from "@/components/ui/form-dialog";
import { plainCause } from "@/lib/activity";
import { adminQuotaWords, looksLikeEmail, quotaGbText, quotaGbValue, type AdminStorageQuota } from "@/lib/storage-words";

const said = (e: unknown) => plainCause(String((e as Error)?.message ?? e));

export function StorageQuotaDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
	const [email, setEmail] = useState("");
	const [gb, setGb] = useState("");
	const [found, setFound] = useState<AdminStorageQuota | null>(null);
	const [looking, setLooking] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const lookUp = async () => {
		if (!looksLikeEmail(email)) { setError("Enter the person's email first."); return; }
		setLooking(true); setError(null);
		try {
			const q = await getStorageQuota(email);
			setFound(q);
			setGb(quotaGbText(q));
		} catch (e) {
			setFound(null);
			setError(said(e));
		} finally {
			setLooking(false);
		}
	};

	const save = async () => {
		if (!looksLikeEmail(email)) { setError("Enter the person's email."); return; }
		const v = quotaGbValue(gb);
		if ("problem" in v) { setError(v.problem); return; }
		setBusy(true); setError(null);
		try {
			await setStorageQuota(email, v.gb);
			onSaved(); onClose();
		} catch (e) {
			setError(said(e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<FormDialog size="sm" title="Set a storage quota" busy={busy} onClose={onClose} onSubmit={() => void save()}
			description="One person's quota for the apps Lumid runs for them. At or over it, their new app runs don't start until they free space."
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} submit action="Save quota" busyAction="Saving…" />}>
			<Field label="Email" htmlFor="sq-email" hint={found ? adminQuotaWords(found) : "Look them up to see what they use and the quota they have now."}>
				<div className="flex gap-2">
					<input id="sq-email" type="email" autoComplete="off" className={fieldCls} value={email} placeholder="name@example.com"
						onChange={(e) => { setEmail(e.target.value); setFound(null); setError(null); }} />
					<Button type="button" variant="secondary" size="sm" className="h-auto flex-shrink-0" disabled={looking || busy} onClick={() => void lookUp()}>
						{looking ? "Looking…" : "Look up"}
					</Button>
				</div>
			</Field>
			<Field label="Quota (GB)" optional htmlFor="sq-gb" hint="1 to 10000 GB. Empty = Lumid's default quota.">
				<input id="sq-gb" inputMode="decimal" className={fieldCls} value={gb} placeholder="default"
					onChange={(e) => { setGb(e.target.value); setError(null); }} />
			</Field>
		</FormDialog>
	);
}
