// AppSwitcher — the app-identity label in the workspace header. Shows the
// current app (icon + name) once. It no longer carries a dropdown list of
// installed apps: that nav list duplicated the left sidebar (which already
// lists every app and switches on click), so it was redundant.

import { Link } from 'react-router-dom';
import { useAppNav } from '@/components/useAppNav';
import { StrandAvatar } from '@/components/illustrations/StrandAvatar';
import { appTitle } from '@/components/workflow/AppCard';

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
