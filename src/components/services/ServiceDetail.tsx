// One app service opened: its line (yours named, others "another person"),
// its default setup, what it takes, and how long a run usually takes.
import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { me } from "@/api/me";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { plainCause } from "@/lib/activity";
import { canCancel, fieldLabel, lineEntryWords, setupRows, typicalWords, type ServiceDetail as Detail, type ServiceSummary } from "@/lib/service-line";
import { cn } from "@/lib/utils";
import { CancelItemDialog } from "./ServiceControls";

const POLL_MS = 10_000;

export function ServiceDetail({ service, refreshKey, onChanged }: { service: ServiceSummary; refreshKey: number; onChanged: () => void }) {
	const [detail, setDetail] = useState<Detail | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [cancel, setCancel] = useState<{ key: string; yours: boolean } | null>(null);

	const load = useCallback(async () => {
		try {
			setDetail(await me.serviceDetail(service.id));
			setError(null);
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
		}
	}, [service.id]);

	useEffect(() => {
		void load();
		const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
		return () => window.clearInterval(t);
	}, [load, refreshKey]);

	if (!detail) {
		return error
			? <p className="text-caption text-brick-700" role="alert">Couldn't read its line: {error}</p>
			: <Skeleton className="h-16 w-full" />;
	}
	const line = detail.line ?? [];
	const setup = setupRows(detail.default_setup);
	const typical = typicalWords(detail);
	const inputs = Object.entries(detail.inputs ?? {});

	return (
		<div className="space-y-4" data-service-detail={service.id}>
			<section className="space-y-1.5">
				<h4 className="eyebrow text-ink-600">The line</h4>
				{line.length === 0 ? (
					<p className="text-meta text-ink-600">Nothing is running or waiting.</p>
				) : (
					<ol className="divide-y divide-ink-100 rounded-lg border border-ink-200 bg-card">
						{line.map((e, i) => {
							const w = lineEntryWords(e);
							return (
								<li key={e.key ?? `${e.arrived_at}-${i}`} data-line-row={e.admitted ? "running" : "waiting"}
									className={cn("flex items-center gap-3 px-3 py-2 text-meta", e.yours && "bg-gold-50/50")}>
									<span className={cn("w-16 flex-shrink-0 font-medium", e.admitted ? "text-lagoon-700" : "text-ink-800")}>{w.place}</span>
									<span className={cn("min-w-0 flex-1 truncate", e.yours ? "text-ink-900" : "text-ink-600")}>{w.who}</span>
									<span className="flex-shrink-0 text-caption text-ink-600">since {new Date(e.arrived_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
									{canCancel(e, detail.can_manage) && (
										<Button variant="ghost" size="sm" className="h-7 px-2 text-caption" aria-label="Cancel this item"
											onClick={() => setCancel({ key: e.key!, yours: !!e.yours })}>
											<X className="h-3.5 w-3.5" aria-hidden />Cancel
										</Button>
									)}
								</li>
							);
						})}
					</ol>
				)}
				{typical && <p className="text-caption text-ink-600">{typical}</p>}
			</section>

			{setup.length > 0 && (
				<section className="space-y-1.5">
					<h4 className="eyebrow text-ink-600">Default setup</h4>
					<dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-meta">
						{setup.map((r) => (
							<div key={r.label} className="contents">
								<dt className="text-ink-600">{r.label}</dt>
								<dd className="min-w-0 break-words text-ink-900">{r.value}</dd>
							</div>
						))}
					</dl>
					<p className="text-caption text-ink-600">An app that uses it can change these for its own runs.</p>
				</section>
			)}

			{inputs.length > 0 && (
				<section className="space-y-1.5">
					<h4 className="eyebrow text-ink-600">What it takes</h4>
					<dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-meta">
						{inputs.map(([name, words]) => (
							<div key={name} className="contents">
								<dt className="text-ink-600">{fieldLabel(name)}</dt>
								<dd className="min-w-0 text-ink-800">{words}</dd>
							</div>
						))}
					</dl>
				</section>
			)}

			{cancel && (
				<CancelItemDialog service={service} itemKey={cancel.key} yours={cancel.yours}
					onClose={() => setCancel(null)} onDone={() => { void load(); onChanged(); }} />
			)}
		</div>
	);
}
