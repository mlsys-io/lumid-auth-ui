import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import 'github-markdown-css/github-markdown-light.css';

// /docs/operations — AUTH-REQUIRED (internal ops runbook), matching
// /docs/plugin-image-cd rather than the public /docs/xpio-autoresearch.
//
// Renders the Lumid operations checklist fetched from /docs/operations.md.
// The MD asset lives at /proj/lumid_ui/public/docs/operations.md and is the
// mirror of the source-of-truth at LQT docs/runbooks/operations.md (a
// `make docs-sync` target is the follow-up). Right now the .md is a
// placeholder + representative sample matrix; the authoritative content is
// authored in parallel and dropped in on integration.
//
// This checklist is the human-readable companion to the live status page at
// /status/operations — every matrix row maps to a `check_name` on the
// stack_check scorecard.

export default function OperationsDoc() {
	useEffect(() => { document.title = 'Operations checklist · Lumid'; }, []);
	const [markdown, setMarkdown] = useState<string>('');
	const [error, setError] = useState<string>('');

	useEffect(() => {
		fetch('/docs/operations.md')
			.then((r) => {
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				return r.text();
			})
			.then(setMarkdown)
			.catch((e) => setError(String(e)));
	}, []);

	if (error) {
		return (
			<div className="max-w-4xl mx-auto p-6">
				<div className="rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
					<div className="font-medium mb-1">Doc unavailable</div>
					<div className="text-xs">
						This documentation is temporarily unavailable. Please try again in a
						moment. The source lives in the LQT repo at{' '}
						<code>docs/runbooks/operations.md</code>.
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="max-w-4xl mx-auto p-6">
			<div className="text-xs text-muted-foreground mb-4 flex items-center justify-between">
				<span>Lumid · operations · checklist (internal)</span>
				<span className="flex items-center gap-3">
					<Link to="/status/operations" className="text-indigo-600 hover:underline">
						Live status →
					</Link>
					<a
						href="/docs/operations.md"
						className="text-indigo-600 hover:underline"
						download
					>
						Download .md →
					</a>
				</span>
			</div>
			<article className="markdown-body" style={{ background: 'transparent' }}>
				<ReactMarkdown>{markdown}</ReactMarkdown>
			</article>
		</div>
	);
}
