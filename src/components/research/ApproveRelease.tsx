// ApproveRelease — the button on a delivery that waits for a person, and the question before anything ships. The server
// takes it from a signed-in browser only, for the commit named here, and only while the delivery still waits.

import { useState } from "react";
import { toast } from "sonner";
import { me } from "@/api/me";
import { Button } from "@/components/ui/button";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";
import type { Delivery } from "@/lib/terminals";

export default function ApproveRelease({ d, name, onDone }: { d: Delivery; name: string; onDone: () => void }) {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const release = async () => {
		setBusy(true); setError(null);
		try {
			await me.deliveryApprove(d.run, d.commit);
			setOpen(false);
			toast(`${name} is on its way to production.`);
		} catch (e) {
			setError(e instanceof Error ? e.message : "It could not be released.");
		} finally {
			setBusy(false); onDone();
		}
	};
	return (
		<>
			<Button type="button" variant="accent" size="sm" className="mt-1" onClick={() => { setError(null); setOpen(true); }} data-release>Release</Button>
			{open && (
				<FormDialog size="sm" busy={busy} onClose={() => setOpen(false)} title="Release to production?" description={`${name}, commit ${d.commit}`}
					footer={<FormFooter error={error} busy={busy} busyAction="Releasing" action="Release" onCancel={() => setOpen(false)} onAction={release} />}>
					<p className="text-meta text-ink-800">Its checks have passed. It is merged, gets a version, and is tested before anybody is moved to it. If that test fails, everybody stays on the version that runs now.</p>
				</FormDialog>
			)}
		</>
	);
}
