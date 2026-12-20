// LocalEditNotice — after a Studio save on someone else's app stays on this install only (the scheduler's
// `local_only`, api/me.ts ownerWriteApplied), say so once per app and offer "Make my own copy", which carries the
// change along as the first commit in the copy (12-20 fresh-user pass: a silent local save then blocked the copy and
// the publisher's updates). Mounted once, in StudioShell. Words: lib/app-fork.ts localEditWords (tested).

import { lazy, Suspense, useEffect, useState } from "react";
import { GitFork } from "lucide-react";
import { APP_LOCAL_EDIT_EVENT, localEditWords } from "@/lib/app-fork";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";
const ForkAppDialog = lazy(() => import("./ForkAppDialog"));

/** Apps already told about this session: once is enough, the copy button stays in the app header. */
const told = new Set<string>();

export default function LocalEditNotice() {
	const [app, setApp] = useState<string | null>(null);
	const [forking, setForking] = useState<string | null>(null);
	useEffect(() => {
		const on = (e: Event) => {
			const a = (e as CustomEvent<{ app?: string }>).detail?.app;
			if (!a || told.has(a)) return;
			told.add(a);
			setApp(a);
		};
		window.addEventListener(APP_LOCAL_EDIT_EVENT, on);
		return () => window.removeEventListener(APP_LOCAL_EDIT_EVENT, on);
	}, []);

	if (forking) return <Suspense fallback={null}><ForkAppDialog app={forking} onClose={() => setForking(null)} /></Suspense>;
	if (!app) return null;
	const w = localEditWords(app);
	return (
		<FormDialog title={w.title} label={w.title} onClose={() => setApp(null)}
			footer={<FormFooter cancelLabel="Not now" onCancel={() => setApp(null)} action="Make my own copy"
				actionIcon={<GitFork className="h-3.5 w-3.5" aria-hidden />} onAction={() => { setForking(app); setApp(null); }} />}>
			<ul data-local-edit={app} className="space-y-2">
				{w.lines.map((line) => (
					<li key={line} className="flex items-start gap-2 text-meta text-ink-700">
						<span aria-hidden className="mt-[0.45rem] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-gold-600" />
						<span>{line}</span>
					</li>
				))}
			</ul>
		</FormDialog>
	);
}
