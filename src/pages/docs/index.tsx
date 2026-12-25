// /docs — the guides, for someone who shortened a guide's address or has no account yet (2026-12-25: it answered
// "403 Forbidden", nginx refusing to list public/docs). Signed in, /studio/docs is the fuller index, so go there.
//
// The second list is the Studio index's own (INDEXED), without its Admin+ entries; opening one signs you in first and
// comes back to it.

import { useEffect } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Loading } from '@/components/ui/loading';
import { INDEXED } from '@/pages/studio/docs';

const OPEN_TO_ALL = [
	{ to: '/docs/quant-quickstart', title: 'Quant Research Quickstart', description: 'Your first strategy in about 15 minutes, no trading experience needed. Paper trading only.' },
	{ to: '/docs/xpio-autoresearch', title: 'App format guide', description: 'How a Lumid research app is written: its files, its schedule, and what it learns from each run.' },
];

function Guides({ title, items }: { title: string; items: Array<{ to: string; title: string; description: string }> }) {
	return (
		<section className="space-y-3">
			<h2 className="text-title font-medium text-ink-900">{title}</h2>
			<ul className="grid gap-3 sm:grid-cols-2">
				{items.map((d) => (
					<li key={d.to}>
						<Link to={d.to} className="block h-full rounded-xl border border-border bg-card p-4 transition-colors hover:border-ink-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
							<span className="block text-body font-medium text-ink-900">{d.title}</span>
							<span className="mt-1 line-clamp-3 text-meta text-ink-600">{d.description}</span>
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}

export default function DocsIndex() {
	const { user, isLoading } = useAuth();
	useEffect(() => { document.title = 'Documentation · Lumid'; }, []);
	if (isLoading) return <Loading />;
	if (user) return <Navigate to="/studio/docs" replace />;
	return (
		<div className="mx-auto w-full max-w-4xl space-y-8 px-4 py-8 sm:px-8 sm:py-12">
			<header>
				<h1 className="font-display text-h1 font-medium text-ink-900">Documentation</h1>
				<p className="mt-2 text-body text-ink-600">Guides to using Lumid.</p>
			</header>
			<Guides title="Read without an account" items={OPEN_TO_ALL} />
			<Guides title="Read after signing in" items={INDEXED.filter((d) => !d.adminOnly).map((d) => ({ to: `/studio/docs/${d.slug}`, title: d.title, description: d.description }))} />
		</div>
	);
}
