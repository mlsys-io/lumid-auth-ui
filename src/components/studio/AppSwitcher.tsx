// AppSwitcher — the app-identity label in the workspace header. Shows the
// current app (icon + name) once. It no longer carries a dropdown list of
// installed apps: that nav list duplicated the left sidebar (which already
// lists every app and switches on click), so it was redundant.

import { Link } from 'react-router-dom';
import { ArrowUpCircle } from 'lucide-react';
import { useAppNav } from '@/components/useAppNav';
import { StrandAvatar } from '@/components/illustrations/StrandAvatar';
import { appTitle } from '@/components/workflow/AppCard';
import { updateAvailableWords } from '@/lib/marketplace-services';

export default function AppSwitcher({ app }: { app: string }) {
	const appNav = useAppNav();
	const items = appNav.flatMap((s) => s.items.map((it) => ({ ...it, section: s.section })));
	const current = items.find((it) => it.app === app);

	return (
		// The name goes home — the app's research space (2026-12-03): an app with
		// no pages of its own showed a lone, always-lit "Research" tab beside it
		// that went nowhere ("the top 'Research' navigation now becomes
		// useless"). The name does that job now, and the lone tab is gone.
		<Link to={`/studio/apps/${encodeURIComponent(app)}`} title={`${current?.label || appTitle(app)} — its research space`}
			className="inline-flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 max-w-[280px] hover:bg-ink-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
			{/* Lumen: the app's StrandAvatar — the same glyph it wears in the rail,
			    its Recent threads and its Library card. */}
			<StrandAvatar slug={app} size={28} />
			<span className="font-semibold text-body text-ink-900 truncate">{current?.label || appTitle(app)}</span>
		</Link>
	);
}

/** "Update available · v0.10.6 → v0.10.8" in the strip, after the app's name
 *  and its ⋯ (outside their capped box, so the name keeps its width); it opens
 *  Manage, where Get updates merges it. Nothing when there is nothing newer. From tablet width up (md; it was
 *  lg, which hid it whenever the chat rail was open on a laptop), also for an app you published yourself. */
export function AppUpdateLink({ app }: { app: string }) {
	const appNav = useAppNav();
	const item = appNav.flatMap((s) => s.items).find((it) => it.app === app);
	const update = updateAvailableWords(item?.update);
	if (!update) return null;
	return (
		<Link to={`/studio/a/${encodeURIComponent(app)}/manage`} data-update-available title={update}
			className="hidden md:inline-flex min-w-0 items-center gap-1 rounded-full bg-gold-50 px-2 py-0.5 text-caption font-medium text-gold-800 hover:bg-gold-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
			<ArrowUpCircle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
			<span className="min-w-0 truncate">{update}</span>
		</Link>
	);
}
