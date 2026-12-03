// New app (2026-11-28, operator: "we also need a way to create a new app, and
// then publish in marketplace"). A brand-new research app in your account from
// the starter: data, workflows, experiments and pages, all empty. Identity
// POST /me/apps/new queues it; the scheduler creates it in your tree. Nothing
// is published (Manage → Publish) and nothing runs (you add workflows, then
// press Run).

import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { me, waitForIntent } from "@/api/me";
import { PageHeader } from "@/components/ui/page-header";
import { QuickStarters } from "@/components/studio/QuickStarters";
import { Button } from "@/components/ui/button";
import { plainCause } from "@/lib/activity";
import { appNameFrom, newAppProblems } from "@/lib/new-app";
import { appTitle } from "@/components/workflow/AppCard";
import { setGoal } from "@/lib/app-spec";
import { cn } from "@/lib/utils";

const field = "w-full rounded-lg border border-ink-200 bg-card px-3 py-2 text-meta text-ink-900 placeholder:text-ink-500 focus:border-gold-400 focus:outline-none focus:ring-4 focus:ring-gold-400/15";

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

	useEffect(() => {
		me.listApps().then((r) => setTaken((r.apps ?? []).map((a) => a.name))).catch(() => {});
	}, []);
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
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps", "workflows"] } }));
			toast.success(`${title.trim()} is ready`, { description: "Add its first workflow from the graph's New. Publish it from Manage when you're ready." });
			navigate(`/studio/apps/${encodeURIComponent(name.trim())}`);
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
			setPhase("form");
		}
	};

	return (
		<div className="mx-auto w-full max-w-2xl px-4 pb-10 md:px-6">
			<PageHeader className="pt-2" eyebrow="Your apps" title="New app"
				subtitle="A research app of your own: its workflows, the experiments it runs, and what it learns. It starts empty and private; nothing runs until you press Run." />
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
	);
}

/** Bring an uninstalled app back from the archive (POST /me/apps/:app/restore). */
function RestoreApp() {
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const restore = async () => {
		const app = name.trim();
		if (!app || busy) return;
		setBusy(true); setError(null);
		try {
			const r = await me.restoreApp(app);
			const done = await waitForIntent(r.intent_id, { timeoutMs: 90_000 });
			const res = (done.result ?? {}) as { ok?: boolean; error?: string; data?: { error?: string; app_spec_echo?: unknown } };
			if (res.ok === false || res.error || res.data?.error) throw new Error(String(res.error || res.data?.error || "it could not be restored"));
			window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps", "workflows"] } }));
			toast.success(`Restored ${appTitle(app)}`, { description: "Its runs and history came back with it." });
			navigate(`/studio/apps/${encodeURIComponent(app)}`);
		} catch (e) {
			// The scheduler's own words — "already installed", or "nothing to restore".
			setError(plainCause(String((e as Error)?.message ?? e)));
			setBusy(false);
		}
	};
	return (
		<form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void restore(); }}>
			<h2 className="text-title font-semibold text-ink-900">Restore a deleted app</h2>
			<p className="text-caption text-ink-700">Deleting an app archives it, with its runs and history. Give its name to bring it back.</p>
			<div className="flex flex-wrap items-center gap-2">
				<input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="app id, e.g. my-serving-lab" disabled={busy}
					aria-label="The id of the app to restore" className={cn(field, "max-w-xs font-mono text-caption")} />
				<Button type="submit" variant="secondary" size="sm" disabled={!name.trim() || busy}>
					{busy ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Restoring…</> : "Restore"}
				</Button>
			</div>
			{error && <p role="alert" className="text-caption text-brick-700">Couldn&apos;t restore it: {error}</p>}
		</form>
	);
}
