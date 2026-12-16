// ServiceChooser — "Add a step → Measure with a service" in New workflow's
// "Steps in order" (2026-12-06, round 11 step 3: "measurement is a kind of node
// in workflow, instead of it's a workflow by itself"). Lists the services this
// app offers and the ones other apps share (e.g. MLSys Research's "Simulate a
// design"), and makes one: describe it and the chat builds it, or "Advanced: I
// have an image" (Manage's own form). Picking one hands it back; the step it
// becomes is lib/variant-form measureRowFor. Inline, never a pop-up. Words and
// mapping: lib/measure-service.

import { useEffect, useMemo, useState } from "react";
import { Gauge, Plus, Search } from "lucide-react";
import ModuleSheet from "@/components/modules/ModuleSheet";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { me } from "@/api/me";
import { Button } from "@/components/ui/button";
import { plainCause } from "@/lib/activity";
import { measureServices, serviceMetricWords, makeServiceChatPrompt, type MeasureService } from "@/lib/measure-service";
import { fieldCls as field } from "@/components/ui/form-dialog";
import { chooserBusyWords, groupByOffer, searchServices, type CatalogRow } from "@/lib/app-services";

type Save = (edit: (text: string) => string) => Promise<unknown>;

export function ServiceChooser({ app, appName, save, busy, onPick, onCancel, narrow, used }: {
	app: string; appName: string; save: Save; busy?: boolean;
	/** The service refs the workflow already uses: those apps' services come first, as in Add a step. */
	used?: string[];
	onPick: (s: MeasureService) => void; onCancel?: () => void;
	/** In a side panel: one column, the provider under the title. */
	narrow?: boolean;
}) {
	// null = reading; a failed read says so (it is not "no services").
	const [services, setServices] = useState<MeasureService[] | null>(null);
	const [readError, setReadError] = useState<string | null>(null);
	const [tick, setTick] = useState(0);
	const [making, setMaking] = useState(false);
	const [made, setMade] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		setServices(null); setReadError(null);
		me.moduleInstruments(app, { public: true })
			.then((r) => { if (live) setServices(measureServices(app, r.instruments)); })
			.catch((e) => { if (live) { setServices([]); setReadError(plainCause(String((e as Error)?.message ?? e))); } });
		return () => { live = false; };
	}, [app, tick]);
	// A service made with the image form is picked as soon as it lists.
	useEffect(() => {
		if (!made || !services) return;
		const s = services.find((x) => x.name === `${app}.${made}`);
		if (s) { setMade(null); onPick(s); }
	}, [made, services, app, onPick]);

	// Describe it; the chat registers it (2026-12-06: "Make a service — too complex";
	// then: "'Make a service' should be 'register'").
	const [describing, setDescribing] = useState(false);
	const [what, setWhat] = useState("");
	const [reports, setReports] = useState<Array<{ name: string; better: "higher" | "lower" }>>([]);
	const askChat = () => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt: makeServiceChatPrompt(appName, { what, metrics: reports }), context: { app } } }));
		toast.success("It's in the chat — press send. When the service is made, press Check again here.");
		setDescribing(false); setWhat(""); setReports([]);
	};
	// How busy each shared service is (identity /me/services); unreachable → no busy line.
	const [catalog, setCatalog] = useState<CatalogRow[] | null>(null);
	useEffect(() => {
		let live = true;
		me.services().then((r) => { if (live) setCatalog(r.apps ?? []); }).catch(() => { if (live) setCatalog(null); });
		return () => { live = false; };
	}, [tick]);
	const [q, setQ] = useState("");
	const usedKey = (used ?? []).join("\u0001");
	const nearKey = useMemo(() => [...new Set((services ?? []).filter((s) => usedKey.split("\u0001").some((u) => u && (u === s.ref || u === s.name))).map((s) => s.by))].join("\u0001"), [services, usedKey]);
	const groups = useMemo(() => groupByOffer(searchServices(services ?? [], q), appName, nearKey ? nearKey.split("\u0001") : []), [services, appName, q, nearKey]);
	const ownIds = useMemo(() => (services ?? []).filter((x) => x.by === "this app").map((x) => x.name.slice(app.length + 1)), [services, app]);

	return (
		<div className="rounded-xl border border-gold-300 bg-gold-50/30 p-3 space-y-3" data-service-chooser>
			<div className="flex items-start gap-2">
				<p className="flex-1 text-caption text-ink-700">{narrow ? "Pick a service; it scores each run and its numbers become the run's results." : "A service is a small program lum.id runs for you — centrally, as you, within limits — that returns numbers. Pick one; its numbers become this step's results."}</p>
				{onCancel && <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>Cancel</Button>}
			</div>
			{services !== null && !readError && (
				<label className="relative block">
					<Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-600" aria-hidden />
					<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search services" aria-label="Search services" className={cn(field, "py-1.5 pl-8")} data-service-search />
				</label>
			)}
			{services === null ? (
				<div className={narrow ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>{[0, 1].map((k) => <div key={k} className="h-20 rounded-xl lumen-skeleton" role="status" aria-label="Reading the services" />)}</div>
			) : readError ? (
				<p className="text-caption text-brick-700">Couldn&apos;t read the services: {readError}{" "}
					<button type="button" className="underline underline-offset-2" onClick={() => setTick((n) => n + 1)}>Try again</button></p>
			) : (
				[...groups.map((g) => ({ ...g, empty: g.key === "own" ? `${appName} offers no services yet — make one below.` : "" })),
				 ...(groups.length === 1 && !q.trim() ? [{ key: "shared", title: "From other apps", list: [] as typeof services, empty: "No other app shares a service yet." }] : [])].filter((g) => !q.trim() || g.list.length > 0).map((g) => (
					<div key={g.key} className="space-y-1.5" data-service-group={g.key === "own" ? "own" : "shared"} data-offered-by={g.key.startsWith("from:") ? g.key.slice(5) : undefined}>
						<h4 className="eyebrow">{g.title}</h4>
						{!g.list.length ? <p className="text-micro text-ink-600">{g.empty}</p> : (
							<div className={narrow ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
								{g.list.map((s) => (
									<button key={s.name} type="button" data-service={s.name} onClick={() => onPick(s)} disabled={busy}
										className="flex flex-col items-stretch justify-start text-left rounded-xl border border-ink-200 bg-card p-3 transition-colors hover:border-gold-300 lumen-press">
										<span className="flex items-baseline gap-2">
											<Gauge className="h-4 w-4 shrink-0 self-center text-gold-700" aria-hidden />
											<span className="min-w-0 text-meta font-medium text-ink-900">{s.title}</span>
										</span>
										{s.about && <span className={cn("mt-1 text-caption text-ink-700", narrow ? "line-clamp-3" : "block")}>{s.about}</span>}
										<span className={cn("mt-1 text-micro text-ink-600", narrow ? "line-clamp-2" : "block")}>{serviceMetricWords(s.metrics)}</span>
										{g.key !== "own" && chooserBusyWords(s.name, catalog) && (
											<span className="mt-1 block text-micro font-medium text-lagoon-700" data-service-busy>{chooserBusyWords(s.name, catalog)}</span>
										)}
									</button>
								))}
							</div>
						)}
					</div>
				))
			)}
			<div className="rounded-xl border border-dashed border-ink-300 bg-card p-3 space-y-2" data-make-service>
				{!describing ? (
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setDescribing(true)}><Plus className="h-3.5 w-3.5" />Register a service</Button>
						<span className="text-micro text-ink-600">None fits? Describe what it should measure; the chat registers it for you to approve.</span>
						<button type="button" className="ml-auto text-micro text-ink-600 underline-offset-2 hover:underline" onClick={() => setTick((n) => n + 1)}>Check again</button>
					</div>
				) : (
					<div className="space-y-2" data-describe-service>
						<label htmlFor="svc-what" className="text-caption font-medium text-ink-700">What should it measure?</label>
						<textarea id="svc-what" rows={3} value={what} onChange={(e) => setWhat(e.target.value)} className={cn(field, "resize-y")}
							placeholder="e.g. The $ cost per 1k tokens of a design, from the GPU's hourly price and its tokens per second." />
						<div className="text-caption font-medium text-ink-700">It reports <span className="font-normal text-ink-600">(optional)</span></div>
						{reports.map((m, i) => (
							<div key={i} className="flex items-center gap-2">
								<input aria-label={`Metric ${i + 1} name`} value={m.name} placeholder="usd_per_1k_tok" spellCheck={false}
									onChange={(e) => setReports((r) => r.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={cn(field, "flex-1 font-mono text-caption")} />
								<select aria-label={`Metric ${i + 1}: which way is better`} value={m.better}
									onChange={(e) => setReports((r) => r.map((x, j) => (j === i ? { ...x, better: e.target.value as "higher" | "lower" } : x)))} className={cn(field, "w-auto")}>
									<option value="higher">Higher is better</option><option value="lower">Lower is better</option>
								</select>
							</div>
						))}
						<button type="button" className="text-micro text-ink-700 hover:text-ink-900" onClick={() => setReports((r) => [...r, { name: "", better: "higher" }])}>+ Add a metric</button>
						<div className="flex flex-wrap items-center gap-2 pt-1">
							<button type="button" className="text-micro text-ink-600 underline-offset-2 hover:underline" onClick={() => { setDescribing(false); setMaking(true); }}>Advanced: I have an image</button>
							<Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => setDescribing(false)}>Cancel</Button>
							<Button type="button" variant="accent" size="sm" disabled={!what.trim()} onClick={askChat}>Ask the chat to register it</Button>
						</div>
					</div>
				)}
			</div>
			{making && (
				<ModuleSheet app={app} takenIds={ownIds} save={save} onClose={() => setMaking(false)}
					onSaved={(id) => { setMaking(false); setMade(id); setTick((n) => n + 1); toast.success("Registered the service. It measures this workflow."); }} />
			)}
		</div>
	);
}

export default ServiceChooser;
