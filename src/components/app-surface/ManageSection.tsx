import type { ReactNode } from "react";

/** One part of Manage: a titled card with a one-line hint and its action on the right. */
export function ManageSection({ icon, title, hint, action, children, ...data }: {
	icon: ReactNode; title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode;
	[k: `data-${string}`]: string | boolean | undefined;
}) {
	return (
		<section aria-label={title} className="space-y-2.5 rounded-xl border border-ink-200 bg-card p-4" {...data}>
			<div className="flex items-start gap-2">
				<span className="mt-0.5 text-ink-600" aria-hidden>{icon}</span>
				<div className="min-w-0 flex-1">
					<h2 className="text-meta font-semibold text-ink-900">{title}</h2>
					{hint && <p className="text-caption text-ink-600">{hint}</p>}
				</div>
				{action && <div className="flex-shrink-0">{action}</div>}
			</div>
			{children}
		</section>
	);
}

export default ManageSection;
