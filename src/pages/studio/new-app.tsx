// New app (2026-11-28, operator: "we also need a way to create a new app, and
// then publish in marketplace"). A brand-new research app in your account from
// the starter: data, workflows, experiments and pages, all empty. Identity
// POST /me/apps/new queues it; the scheduler creates it in your tree. Nothing
// is published (Manage → Publish) and nothing runs (you add workflows, then
// press Run).

import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FilePlus2, LayoutTemplate, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { clearMeCache, me, waitForIntent } from "@/api/me";
import { PageHeader } from "@/components/ui/page-header";
import { QuickStarters } from "@/components/studio/QuickStarters";
import { Button } from "@/components/ui/button";
import { plainCause } from "@/lib/activity";
import { appNameFrom, newAppProblems, publishedWords, restoreTarget, purgeConfirmWords, type DeletedApp } from "@/lib/new-app";
import { agoWords } from "@/lib/data-activity";
import { appTitle, registerAppLabel } from "@/components/workflow/AppCard";
import { APP_NAV_INVALIDATE } from "@/components/useAppNav";
import { setGoal } from "@/lib/app-spec";
import { cn } from "@/lib/utils";
import { ChoiceCard, Field, fieldCls } from "@/components/ui/form-dialog";
import { asTemplates, templateAppName, templateBody, templateDefaults, templateFieldsShown, templateProblems, type AppTemplate, type TemplateField } from "@/lib/app-template";

const field = "w-full rounded-lg border border-ink-200 bg-card px-3 py-2 text-meta text-ink-900 placeholder:text-ink-500 focus:border-gold-400 focus:outline-none focus:ring-4 focus:ring-gold-400/15";

/** Tell the shell a new app exists, and keep telling it until the app list has it (the list is cached
 *  for a few seconds and the scheduler lists the app a moment after its intent is done). */
function announceNewApp(name: string): void {
	const tell = () => {
		clearMeCache();
		window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps", "workflows"] } }));
		window.dispatchEvent(new Event(APP_NAV_INVALIDATE));
	};
	tell();
	let tries = 0;
	const again = () => {
		if (++tries > 8) return;
		clearMeCache();
		me.listApps().then((r) => { if (!(r.apps ?? []).some((a) => a.name === name)) { window.setTimeout(again, 2500); return; } tell(); })
			.catch(() => window.setTimeout(again, 2500));
	};
	window.setTimeout(again, 1500);
}

export default function NewAppPage() {
	const navigate = useNavigate();
	const [taken, setTaken] = useState<string[]>([]);
	const [title, setTitle] = useState("");
	const [name, setName] = useState("");
	const [nameTouched, setNameTouched] = useState(false);
	const [summary, setSummary] = useState("");
	// The app's goal, in a sentence (optional): saved as its `goal:` once the app
	// exists; the Goal tile then offers to make it measurable. Never required.
	const [goal, setGoalText] = useState("");
	const [phase, setPhase] = useState<"form" | "creating">("form");
	const [error, setError] = useState<string | null>(null);
	// Start from (Round 12, 2026-12-14): an empty app, or a template a published app offers — ONE form either way.
	const [templates, setTemplates] = useState<AppTemplate[]>([]);
	const [start, setStart] = useState<string>("empty");

	useEffect(() => {
		me.listApps().then((r) => setTaken((r.apps ?? []).map((a) => a.name))).catch(() => {});
		me.appTemplates().then((r) => setTemplates(asTemplates(r))).catch(() => setTemplates([]));
	}, []);
	const template = templates.find((t) => `${t.app}/${t.id}` === start) ?? null;
	// The id follows the title until it is edited by hand.
	useEffect(() => { if (!nameTouched) setName(appNameFrom(title, taken)); }, [title, taken, nameTouched]);

	const problems = useMemo(() => newAppProblems({ title, name, summary }, taken), [title, name, summary, taken]);
	const touched = !!(title.trim() || summary.trim());

	const create = async () => {
		setPhase("creating");
		setError(null);
		try {
			const r = await me.newApp({ name: name.trim(), title: title.trim(), summary: summary.trim() });
			const done = await waitForIntent(r.intent_id, { timeoutMs: 120_000 });
			const res = (done.result ?? {}) as { ok?: boolean; error?: string; data?: { error?: string } };
			if (res.ok === false || res.error || res.data?.error) throw new Error(String(res.error || res.data?.error || "the scheduler could not create it"));
			if (goal.trim()) {
				// Best effort: if this fails, the Goal tile on the app still offers it.
				try {
					const c = await me.appConfig(name.trim());
					await me.updateAppConfig(name.trim(), setGoal(c.yaml ?? "", { statement: goal.trim() }), c.sha);
				} catch { /* the app is made; the goal can be added from its Goal tile */ }
			}
			// Its own title at once, and the sidebar reads the list again until the app is in it (it was there only after a refresh).
			registerAppLabel(name.trim(), title.trim());
			announceNewApp(name.trim());
			toast.success(`${title.trim()} is ready`, { description: "Add its first workflow from the graph's New. Publish it from Manage when you're ready." });
			navigate(`/studio/apps/${encodeURIComponent(name.trim())}`);
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
			setPhase("form");
		}
	};

	return (
		// The shell locks /studio/apps/* to the viewport (the app workspace owns its scrolling), so
		// this page scrolls itself: at 815 px the starters and Restore were cut off (R15 bug 11).
		<div className="min-h-0 flex-1 overflow-y-auto" data-new-app-scroll>
		<div className="mx-auto w-full max-w-2xl px-4 pb-10 md:px-6">
			<PageHeader className="pt-2" eyebrow="Your apps" title="New app"
				subtitle="A research app of your own: its workflows, the experiments it runs, and what it learns. It starts private; nothing runs until you press Run." />
			{templates.length > 0 && (
				<fieldset className="mb-5 space-y-1.5" data-start-from>
					<legend className="mb-1.5 text-meta font-medium text-ink-800">Start from</legend>
					<div role="radiogroup" aria-label="Start from" className="grid gap-2 sm:grid-cols-2">
						<ChoiceCard checked={start === "empty"} onPick={() => setStart("empty")} icon={FilePlus2} label="Empty app" hint="Workflows and experiments you add yourself." />
						{templates.map((t) => (
							<ChoiceCard key={`${t.app}/${t.id}`} checked={start === `${t.app}/${t.id}`} onPick={() => setStart(`${t.app}/${t.id}`)} icon={LayoutTemplate} label={t.title} hint={t.about || undefined} />
						))}
					</div>
				</fieldset>
			)}
			{template ? <TemplateForm key={`${template.app}/${template.id}`} template={template} taken={taken} /> : (
			<form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!problems.length) void create(); }}>
				<label className="block space-y-1.5">
					<span className="text-meta font-medium text-ink-800">Title</span>
					<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Serving latency lab" className={field} maxLength={120} disabled={phase === "creating"} />
				</label>
				<label className="block space-y-1.5">
					<span className="text-meta font-medium text-ink-800">What it researches <span className="font-normal text-ink-600">(optional)</span></span>
					<textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} maxLength={500} disabled={phase === "creating"}
						placeholder="One or two sentences. It becomes the app's summary, and its Marketplace card if you publish it." className={cn(field, "resize-y")} />
				</label>
				<label className="block space-y-1.5">
					<span className="text-meta font-medium text-ink-800">What are you trying to find out? <span className="font-normal text-ink-600">(optional)</span></span>
					<input value={goal} onChange={(e) => setGoalText(e.target.value)} maxLength={300} disabled={phase === "creating"}
						placeholder="e.g. The serving design with the most goodput that keeps TTFT p99 under 2 s" className={field} />
					<span className="block text-micro text-ink-600">The app's goal. Every result will say how close it gets; you can make it measurable (a metric, limits, a target) later, with the chat or by hand.</span>
				</label>
				<div className="space-y-1.5">
					<label htmlFor="new-app-id" className="block text-meta font-medium text-ink-800">Id</label>
					<input id="new-app-id" value={name} onChange={(e) => { setNameTouched(true); setName(e.target.value.toLowerCase()); }} disabled={phase === "creating"}
						className={cn(field, "font-mono text-caption")} aria-describedby="new-app-id-hint" />
					<p id="new-app-id-hint" className="text-micro text-ink-600">Used in links and can&apos;t change later. Lowercase letters, digits and hyphens.</p>
				</div>
				{touched && problems.length > 0 && (
					<ul role="alert" className="space-y-0.5 text-caption text-brick-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
				)}
				{error && <p role="alert" className="text-caption text-brick-700">Couldn&apos;t create it: {error}</p>}
				<div className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-100 pt-4">
					<Button type="button" variant="ghost" size="sm" asChild><Link to="/studio/apps">Cancel</Link></Button>
					<Button type="submit" variant="accent" size="sm" disabled={problems.length > 0 || phase === "creating"}>
						{phase === "creating" ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Creating…</> : "Create app"}
					</Button>
				</div>
			</form>
			)}
			{/* Starters (2026-11-29): they lived on "My apps & runs" (/studio/apps/all), the only place a returning user
			    could reach them; that page was removed, so they live where people start something new. */}
			<div className="mt-10 border-t border-ink-100 pt-6">
				<QuickStarters heading="Or start from a ready-made app" />
			</div>
			{/* Deleting an app has always been recoverable — the bundle and its run
			    history go to .xp/.trash — but there was nowhere to say "bring it
			    back" (2026-12-03, after the operator lost an app moving computers).
			    Restore needs the app's name, and this page is where someone likely
			    is when they start something "again". */}
			<div className="mt-8 border-t border-ink-100 pt-6">
				<RestoreApp />
			</div>
		</div>
		</div>
	);
}

/** Publishes a new app for its owner only, which makes its git repository. Null when done, else why not, in words. */
async function makePrivateRepo(app: string): Promise<string | null> {
	try {
		const r = await me.publishApp(app, { visibility: "private" });
		const words = publishedWords((await waitForIntent(r.intent_id, { timeoutMs: 180_000 })).result, "private");
		return words.ok ? null : words.text;
	} catch (e) { return plainCause(String((e as Error)?.message ?? e)); }
}

/** A template's ONE form (Round 12): its own fields, at most four on show (each prefilled), the id and any long
 *  text (the prompt) under More. Create → the app opens with its workflow on the map. */
function TemplateForm({ template, taken }: { template: AppTemplate; taken: string[] }) {
	const navigate = useNavigate();
	const [values, setValues] = useState<Record<string, string>>(() => templateDefaults(template));
	const [name, setName] = useState("");
	const [nameTouched, setNameTouched] = useState(false);
	const [more, setMore] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => { if (!nameTouched) setName(templateAppName(template, values, taken)); }, [template, values, taken, nameTouched]);
	const { main, more: extra } = templateFieldsShown(template);
	const problems = templateProblems(template, values, name, taken);
	const create = async () => {
		setBusy(true); setError(null);
		try {
			const body = templateBody(template, values, name);
			const r = await me.newApp(body);
			const done = await waitForIntent(r.intent_id, { timeoutMs: 180_000 });
			const res = (done.result ?? {}) as { ok?: boolean; error?: string; data?: { error?: string } };
			if (res.ok === false || res.error || res.data?.error) throw new Error(String(res.error || res.data?.error || "the scheduler could not create it"));
			const app = r.app || body.name;
			const repo = template.privateRepo ? await makePrivateRepo(app) : null;
			registerAppLabel(app, body.title);
			announceNewApp(app);
			if (repo) toast.warning(`${body.title} is made, but not its repository`, { description: `${repo} Try again under Manage, Publish, with "Only you".`, duration: 15_000 });
			else toast.success(`${body.title} is ready`, { description: "It is private to you, and what the template brings is on its map." });
			navigate(`/studio/apps/${encodeURIComponent(app)}`);
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
			setBusy(false);
		}
	};
	const input = (f: TemplateField, long = false) => {
		const id = `tpl-${f.name.replace(/[^a-z0-9]+/gi, "-")}`;
		const v = values[f.name] ?? "";
		const set = (x: string) => setValues((cur) => ({ ...cur, [f.name]: x }));
		return (
			<Field key={f.name} label={f.label} htmlFor={id} hint={f.name === "title" ? <span data-tpl-id>Its id: <span className="font-mono">{name || "—"}</span> (change it under More)</span> : undefined}>
				{f.choices.length ? (
					<select id={id} value={v} onChange={(e) => set(e.target.value)} disabled={busy} className={fieldCls} data-tpl-field={f.name}>
						{f.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
					</select>
				) : long ? (
					<textarea id={id} value={v} onChange={(e) => set(e.target.value)} disabled={busy} rows={8} className={cn(fieldCls, "resize-y font-mono text-caption")} data-tpl-field={f.name} />
				) : (
					<input id={id} value={v} onChange={(e) => set(e.target.value)} disabled={busy} className={fieldCls} data-tpl-field={f.name} />
				)}
			</Field>
		);
	};
	return (
		<form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!problems.length) void create(); }} data-template-form={template.id}>
			{main.map((f) => input(f))}
			<details open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)} className="rounded-lg border border-ink-200 px-3 py-2" data-tpl-more>
				<summary className="cursor-pointer text-caption font-medium text-ink-800">More: its id{extra.length ? `, ${extra.map((f) => f.label.toLowerCase()).join(", ")}` : ""}</summary>
				<div className="space-y-4 pt-3">
					<Field label="Id" htmlFor="tpl-id" hint="Used in links and can't change later. Lowercase letters, digits and hyphens.">
						<input id="tpl-id" value={name} onChange={(e) => { setNameTouched(true); setName(e.target.value.toLowerCase()); }} disabled={busy} className={cn(fieldCls, "font-mono text-caption")} />
					</Field>
					{extra.map((f) => input(f, true))}
				</div>
			</details>
			{problems.length > 0 && <ul role="alert" className="space-y-0.5 text-caption text-brick-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
			{error && <p role="alert" className="text-caption text-brick-700">Couldn&apos;t create it: {error}</p>}
			<div className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-100 pt-4">
				<Button type="button" variant="ghost" size="sm" asChild><Link to="/studio/apps">Cancel</Link></Button>
				<Button type="submit" variant="accent" size="sm" disabled={problems.length > 0 || busy} data-tpl-create>
					{busy ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Creating…</> : "Create app"}
				</Button>
			</div>
		</form>
	);
}

/** Bring an uninstalled app back from the archive (POST /me/apps/:app/restore). */
function RestoreApp() {
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// The row asking "Delete … for good?" (the confirmation lives in the row).
	const [confirming, setConfirming] = useState<string | null>(null);
	// Your bin, by title (2026-12-06: the operator typed "my serving lab" — the
	// title — and the id-only box said "Nothing to restore"). null = reading.
	const [bin, setBin] = useState<DeletedApp[] | null>(null);
	// A failed read is not an empty bin: then only the typed box shows.
	const [binFailed, setBinFailed] = useState(false);
	useEffect(() => {
		let live = true;
		me.deletedApps().then((d) => { if (live) setBin(d.apps ?? []); }).catch(() => { if (live) { setBin([]); setBinFailed(true); } });
		return () => { live = false; };
	}, []);
	const restore = async (app: string, title?: string) => {
		if (!app || busy) return;
		setBusy(app); setError(null);
		try {
			const r = await me.restoreApp(app);
			const done = await waitForIntent(r.intent_id, { timeoutMs: 90_000 });
			const res = (done.result ?? {}) as { ok?: boolean; error?: string; data?: { error?: string; app_spec_echo?: unknown } };
			if (res.ok === false || res.error || res.data?.error) throw new Error(String(res.error || res.data?.error || "it could not be restored"));
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps", "workflows"] } }));
			toast.success(`Restored ${title || appTitle(app)}`, { description: "Its runs and history came back with it." });
			navigate(`/studio/apps/${encodeURIComponent(app)}`);
		} catch (e) {
			// The scheduler's own words — "already installed", or "nothing to restore".
			setError(plainCause(String((e as Error)?.message ?? e)));
			setBusy(null);
		}
	};
	// Delete permanently (2026-12-06, operator: "need a delete permanently
	// button"): asked in the row first; the scheduler removes the archive.
	const purge = async (d: DeletedApp) => {
		if (busy) return;
		setBusy(d.app); setError(null); setConfirming(null);
		try {
			const r = await me.purgeApp(d.app);
			const done = await waitForIntent(r.intent_id, { timeoutMs: 90_000 });
			const res = (done.result ?? {}) as { ok?: boolean; error?: string; data?: { error?: string } };
			if (res.ok === false || res.error || res.data?.error) throw new Error(String(res.error || res.data?.error || "it could not be deleted"));
			setBin((b) => (b ?? []).filter((x) => x.app !== d.app));
			toast.success(`Deleted ${d.title || appTitle(d.app)} permanently`);
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
		} finally { setBusy(null); }
	};
	const typed = restoreTarget(name, bin ?? []);
	return (
		<section className="space-y-2" aria-label="Restore a deleted app">
			<h2 className="text-title font-semibold text-ink-900">Restore a deleted app</h2>
			<p className="text-caption text-ink-700">Deleting an app archives it, with its runs and history. Bring one back here.</p>
			{bin === null ? (
				<div className="h-10 max-w-md rounded-lg lumen-skeleton" role="status" aria-label="Reading your deleted apps" />
			) : bin.length ? (
				<ul className="max-w-md divide-y divide-ink-100 rounded-lg border border-ink-200 bg-card" data-deleted-apps>
					{bin.map((d) => (
						<li key={d.app} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
							<div className="min-w-0 flex-1">
								<div className="truncate text-caption font-medium text-ink-900">{d.title || appTitle(d.app)}</div>
								<div className="truncate text-micro text-ink-600">deleted {agoWords(d.deleted_at)}{d.title ? ` · ${d.app}` : ""}</div>
							</div>
							{confirming === d.app ? null : <>
								<Button type="button" variant="secondary" size="sm" disabled={!!busy} onClick={() => void restore(d.app, d.title)}>
									{busy === d.app ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Working…</> : "Restore"}
								</Button>
								<Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => setConfirming(d.app)}
									aria-label={`Delete ${d.title || appTitle(d.app)} permanently`} title="Delete permanently"
									className="text-ink-600 hover:bg-brick-50 hover:text-brick-700">
									<Trash2 className="h-3.5 w-3.5" />
								</Button>
							</>}
							{confirming === d.app && (
								<div className="flex basis-full flex-wrap items-center gap-2 pt-1" role="alertdialog" aria-label={`Delete ${d.title || appTitle(d.app)} permanently?`} data-purge-confirm>
									<p className="min-w-0 flex-1 text-caption text-brick-700">{purgeConfirmWords(d.title || appTitle(d.app))}</p>
									<Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(null)}>Keep it</Button>
									<Button type="button" variant="destructive" size="sm" onClick={() => void purge(d)}>Delete permanently</Button>
								</div>
							)}
						</li>
					))}
				</ul>
			) : binFailed ? null : (
				<p className="text-caption text-ink-600">Nothing you deleted is waiting here.</p>
			)}
			<form className="flex flex-wrap items-center gap-2 pt-1" onSubmit={(e) => { e.preventDefault(); void restore(typed); }}>
				<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Not listed? Its name, e.g. My Serving Lab" disabled={!!busy}
					aria-label="The name of an app to restore" className={cn(field, "max-w-xs text-caption")} />
				<Button type="submit" variant="ghost" size="sm" disabled={!typed || !!busy}>
					{busy && busy === typed ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Restoring…</> : "Restore"}
				</Button>
				{name.trim() && typed && typed !== name.trim() && <span className="text-micro text-ink-600">as <span className="font-mono">{typed}</span></span>}
			</form>
			{error && <p role="alert" className="text-caption text-brick-700">Couldn&apos;t restore it: {error}</p>}
		</section>
	);
}
