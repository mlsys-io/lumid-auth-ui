// ServicePicker — New workflow → "Measure with a service" (2026-12-06, round 11
// step 3). Pick a service (this app's compute module or another app's public
// one, e.g. MLSys Research's "Simulate a design"), fill what it is called with
// (one labelled field per input), name it; the workflow is ONE step
// (`steps: {module, inputs}`) and its Feedback comes from the metrics the
// service declares. No code. Runs only when someone presses Run. Words and
// mapping: lib/measure-service.

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Gauge, Loader2, Plus } from "lucide-react";
import ModuleSheet from "@/components/modules/ModuleSheet";
import { AskChatLink } from "@/components/ui/form-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { me } from "@/api/me";
import { Button } from "@/components/ui/button";
import { FormFooter } from "@/components/ui/form-dialog";
import { setWorkflowNode, type AppSpec } from "@/lib/app-spec";
import { addModuleWorkflow, workflowIdFrom } from "@/lib/modules";
import { createdToast } from "@/lib/variant-form";
import { plainCause } from "@/lib/activity";
import {
	measureServices, serviceFeedback, serviceInputText, serviceInputValue, serviceMetricWords, makeServiceChatPrompt, type MeasureService,
} from "@/lib/measure-service";
import { SectionTitle, field } from "./VariantSheet";

type Save = (edit: (text: string) => string) => Promise<unknown>;

export default function ServicePicker({ app, appName, spec, save, initialNode, onClose, onBack, onBusy, onCreated }: {
	app: string; appName: string; spec: AppSpec; save: Save; initialNode?: string;
	onClose: () => void; onBack: () => void; onBusy: (b: boolean) => void; onCreated?: (id: string) => void;
}) {
	// null = reading; a failed read says so (it is not "no services").
	const [services, setServices] = useState<MeasureService[] | null>(null);
	const [readError, setReadError] = useState<string | null>(null);
	const [tick, setTick] = useState(0);
	// The creator: "Make a service" registers one in this app (Manage's own form),
	// then it is listed and chosen here (2026-12-06, operator: "where comes the
	// service? can create one?" → "need some picker and creator").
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

	const [picked, setPicked] = useState<MeasureService | null>(null);
	useEffect(() => {
		if (!made || !services) return;
		const s = services.find((x) => x.name === `${app}.${made}`);
		if (s) { pick(s); setMade(null); }
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [made, services, app]);
	const [values, setValues] = useState<Record<string, string>>({});
	const [title, setTitle] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const pick = (s: MeasureService) => {
		setPicked(s);
		setValues(Object.fromEntries(s.inputs.map((i) => [i.name, serviceInputText(i.start)])));
		setTitle(s.title);
		setError(null);
	};
	const taken = useMemo(() => spec.workflows.map((w) => w.id), [spec.workflows]);
	const id = workflowIdFrom(title || picked?.title || "measure", taken);
	const parsed = useMemo(() => {
		const inputs: Record<string, unknown> = {};
		const problems: Record<string, string> = {};
		for (const i of picked?.inputs ?? []) {
			const r = serviceInputValue(values[i.name] ?? "", i.start);
			if (r.problem) problems[i.name] = r.problem;
			else if (r.value !== undefined) inputs[i.name] = r.value;
		}
		return { inputs, problems };
	}, [picked, values]);

	const askChat = () => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt: makeServiceChatPrompt(appName), context: { app } } }));
		toast.success("It's in the chat — press send.");
	};
	const ownIds = useMemo(() => (services ?? []).filter((x) => x.by === "this app").map((x) => x.name.slice(app.length + 1)), [services, app]);

	const create = async () => {
		if (!picked || busy || Object.keys(parsed.problems).length) return;
		setBusy(true); onBusy(true); setError(null);
		const name = title.trim() || picked.title;
		try {
			await save((t) => {
				const out = addModuleWorkflow(t, { id, title: name, module: picked.ref, inputs: parsed.inputs, feedback: serviceFeedback(picked), about: picked.about });
				return initialNode ? setWorkflowNode(out, id, initialNode) : out;
			});
			toast.success(createdToast(name));
			onCreated?.(id);
			onClose();
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
		} finally {
			setBusy(false); onBusy(false);
		}
	};

	return (
		<>
			<div className="flex-1 overflow-y-auto px-5 py-4 space-y-6" data-service-picker>
				<section aria-label="Pick a service" className="space-y-3">
					<SectionTitle n={1} title="The service" hint={`A service is a small program lum.id runs for you — centrally, as you, within limits — that returns numbers. Its numbers become each run's results in ${appName}.`} />
					{services === null ? (
						<div className="grid gap-2 sm:grid-cols-2">{[0, 1].map((k) => <div key={k} className="h-24 rounded-xl lumen-skeleton" role="status" aria-label="Reading the services" />)}</div>
					) : readError ? (
						<p className="text-caption text-brick-700">Couldn&apos;t read the services: {readError}{" "}
							<button type="button" className="underline underline-offset-2" onClick={() => setTick((n) => n + 1)}>Try again</button></p>
					) : (
						<>
							{[{ key: "own", title: `In ${appName}`, list: services.filter((x) => x.by === "this app"), empty: `${appName} offers no services yet — make one below.` },
							  { key: "shared", title: "Shared by other apps", list: services.filter((x) => x.by !== "this app"), empty: "No other app shares a service yet." }].map((g) => (
								<div key={g.key} className="space-y-1.5" data-service-group={g.key}>
									<h4 className="eyebrow">{g.title}</h4>
									{!g.list.length ? <p className="text-micro text-ink-600">{g.empty}</p> : (
										<div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={g.title}>
											{g.list.map((s) => (
												<button key={s.name} type="button" role="radio" aria-checked={picked?.name === s.name} data-service={s.name}
													onClick={() => pick(s)} disabled={busy}
													className={cn("flex flex-col items-stretch justify-start text-left rounded-xl border p-3 transition-colors",
														picked?.name === s.name ? "border-gold-500 bg-gold-50/60 ring-2 ring-gold-200" : "border-ink-200 bg-card hover:border-gold-300")}>
													<span className="flex items-center gap-2">
														<Gauge className="h-4 w-4 text-gold-700" aria-hidden />
														<span className="text-meta font-medium text-ink-900">{s.title}</span>
														{g.key === "shared" && <span className="ml-auto text-micro text-ink-600 whitespace-nowrap">from {s.by}</span>}
													</span>
													{s.about && <span className="mt-1 block text-caption text-ink-700">{s.about}</span>}
													<span className="mt-1 block text-micro text-ink-600">{serviceMetricWords(s.metrics)}</span>
												</button>
											))}
										</div>
									)}
								</div>
							))}
							<div className="rounded-xl border border-dashed border-ink-300 p-3 space-y-1.5" data-make-service>
								<Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setMaking(true)}><Plus className="h-3.5 w-3.5" />Make a service</Button>
								<p className="text-micro text-ink-600">A container image and the one command it runs: it reads one JSON object and prints one back. Name its inputs and the numbers it reports; share it with everyone if you like. Runs centrally — no GPU, no network.</p>
								<AskChatLink onClick={askChat}>or ask the chat to make one for you</AskChatLink>
							</div>
						</>
					)}
				</section>

				{picked && (
					<>
						<section aria-label="What it is called with" className="space-y-3">
							<SectionTitle n={2} title="What it's called with" hint="Leave a field empty to use the service's default. A version of this workflow changes these." />
							{!picked.inputs.length && <p className="text-caption text-ink-600">{picked.title} takes no inputs.</p>}
							{picked.inputs.map((i) => (
								<div key={i.name}>
									<label htmlFor={`svc-${i.name}`} className="text-caption font-medium text-ink-700">{i.label}</label>
									<input id={`svc-${i.name}`} value={values[i.name] ?? ""} disabled={busy} aria-invalid={!!parsed.problems[i.name]}
										onChange={(e) => setValues((v) => ({ ...v, [i.name]: e.target.value }))}
										className={cn(field, "mt-1 font-mono text-caption")} />
									<p className={cn("mt-0.5 text-micro", parsed.problems[i.name] ? "text-brick-700" : "text-ink-600")}>{parsed.problems[i.name] ?? i.words}</p>
								</div>
							))}
							<p className="text-micro text-ink-600">{serviceMetricWords(picked.metrics)} {picked.metrics.length ? "These become its Feedback." : ""} {picked.reuse}.</p>
						</section>
						<section aria-label="Name" className="space-y-2">
							<SectionTitle n={3} title="Name" />
							<label htmlFor="svc-title" className="text-caption font-medium text-ink-700">Title</label>
							<input id="svc-title" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} className={cn(field, "mt-1")} />
							<p className="text-micro text-ink-600">Saved as <code className="font-mono text-ink-800">{id}</code>. It runs only when you press Run.</p>
						</section>
					</>
				)}
			</div>
			{making && (
				<ModuleSheet app={app} takenIds={ownIds} save={save} onClose={() => setMaking(false)}
					onSaved={(id) => { setMaking(false); setMade(id); setTick((n) => n + 1); toast.success("Made the service. It's chosen below."); }} />
			)}
			<FormFooter
				error={error}
				left={<Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" />Back</Button>}
				onCancel={onClose} busy={busy}
				action="Create workflow" busyAction="Creating…" actionIcon={busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : undefined}
				actionDisabled={!picked || busy || Object.keys(parsed.problems).length > 0}
				onAction={() => void create()}
			/>
		</>
	);
}
