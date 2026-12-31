// App management panel — /studio/a/:app/manage
//
// The app surface page renders what an app SHOWS; this panel manages what an
// app IS BUILT FROM: its display name (the My Apps card + sidebar label), its
// workflows (xpcloud.yaml loops[]), and its skill imports. Everything edits
// the installed bundle's xpcloud.yaml through the existing config write
// endpoint (server-side YAML-validated, tenant-only) — comments and formatting
// survive because edits go through yaml's parseDocument, not parse/stringify.
//
// Compute modules (spec `modules:`) are their own panel (components/modules),
// editing through useAppGraph's save, which re-reads before writing.
//
// Skill imports additionally need the skill FILES pulled into the tenant's
// skills root, so adding one goes through the add_skill intent (same flow as
// the marketplace's "Add to app…") rather than a bare yaml edit.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { parseDocument, YAMLSeq } from "yaml";
import { toast } from "sonner";
import {
	Loader2, Play, Trash2, Plus, Puzzle, Pencil, Check,
	CalendarClock, BookOpen, Database, Search, ArrowLeft, DownloadCloud,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { hideHostPaths, updateResultWords, updateWords } from "@/lib/app-update";
import { updateAvailableWords } from "@/lib/marketplace-services";
import { APP_NAV_INVALIDATE } from "@/components/useAppNav";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { runNowOutcome, workflowPath } from "@/lib/run-routes";
import { deleteWorkflow } from "@/lib/delete-workflow";
import { appTitle } from "@/components/workflow/AppCard";
import { loopLabel } from "@/lib/workflow-names";
import { bearerHeader } from "@/api/session-bearer";
import AppSecretsSection, { type ConfigField } from "./AppSecretsSection";
import PublishSection from "./PublishSection";
import { ManageSection } from "./ManageSection";
import AppServicesSections from "./AppServicesSections";
import AppDataSection from "./AppDataSection";
import ModulesPanel from "@/components/modules/ModulesPanel";
import { newWorkflowPath } from "@/components/research/new-workflow";
import {
	Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

// A workflow entry in either scheme: legacy `loops:` (name / schedule) or the
// simple scheme's `workflows:` (id / title / run, steps as a map). Read both —
// reading only `name` listed MLSys's six workflows as loop-0…loop-5 (2026-11-28).
export type LoopDef = { name?: string; id?: string; title?: string; schedule?: string; run?: string; skills?: unknown[]; steps?: unknown; goal?: string; model?: string };
/** The key the scheduler knows a workflow by (run, delete, model). */
const loopKey = (l: LoopDef) => String(l.name ?? l.id ?? "");
/** When it runs, in words: a cron as written, "manual" in words. */
const loopWhen = (l: LoopDef) => {
	const w = l.schedule || l.run || "";
	return w === "manual" || w === "@trigger" ? "Only when you press Run" : w || "—";
};
/** How many steps: a legacy list, or a simple-scheme chain of workflows. */
const loopStepCount = (l: LoopDef) => {
	if (Array.isArray(l.steps)) return l.steps.length;
	const chain = (l.steps as { workflows?: unknown[] } | undefined)?.workflows;
	return Array.isArray(chain) ? chain.length : 0;
};

// Per-workflow runtime model options (loops[].model). "" = the app default;
// tiers route through the Claude CLI, kvrun-gemma through the kv.run GPU.
const WORKFLOW_MODELS: { value: string; label: string }[] = [
	// "Default" = no per-workflow override → the runtime default, which for
	// tenant cycles is the shared kv.run Gemma GPU (label says so, since
	// "default" was unclear). The tiers override to the Claude CLI.
	{ value: "", label: "Default (kv.run Gemma)" },
	{ value: "sonnet", label: "Claude Sonnet" },
	{ value: "opus", label: "Claude Opus" },
	{ value: "haiku", label: "Claude Haiku" },
];
type SkillImport = string | { repo?: string; version?: string };

// xp.io page for an owner/name repo ref. Returns null for refs that aren't
// xp.io repos (community skills, bare ids) so callers fall back to plain text.
function xpioHref(ref: string): string | null {
	if (!ref || !ref.includes("/") || ref.startsWith("community/")) return null;
	return `https://xp.io/${ref}`;
}
// Render a repo ref as a link to its xp.io page when it has one, else as text.
function XpioRef({ ref, className, children }: { ref: string; className?: string; children?: ReactNode }) {
	const href = xpioHref(ref);
	if (!href) return <span className={className}>{children ?? ref}</span>;
	return (
		<a href={href} target="_blank" rel="noreferrer" title={`Open ${ref} on xp.io`}
			className={className ? `${className} hover:underline` : "hover:underline"}>
			{children ?? ref}
		</a>
	);
}


/** The app's name and its Rename button. Wraps at phone width (390 px pushed
 *  Rename out of the card, 2026-11-28). Exported for the design gallery. */
export function ManageNameRow({ value, onChange, onSave, dirty, readOnly, saving }: {
	value: string; onChange: (v: string) => void; onSave: () => void; dirty: boolean; readOnly: boolean; saving: boolean;
}) {
	return (
		<div className="flex flex-wrap gap-2">
			<input
				value={value}
				onChange={(e) => onChange(e.target.value)}
				disabled={readOnly || saving}
				className="min-w-0 flex-1 basis-40 px-2.5 py-1.5 text-meta rounded-lg border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400 disabled:bg-ink-50"
			/>
			<button
				onClick={onSave}
				disabled={!dirty || readOnly || saving}
				className="px-3 py-1.5 rounded-lg text-meta font-medium bg-ink-900 text-white hover:bg-ink-700 disabled:opacity-40 transition-all"
			>
				{saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Rename"}
			</button>
		</div>
	);
}

/** Manage app → Workflows: one row per workflow in either scheme, named by its
 *  title (never "loop-0"), with when it runs, its model, Run and Delete.
 *  Exported for the design gallery. */
export function ManageWorkflowRows({ loops, readOnly, saving, runningLoop, onModel, onRun, onRemove }: {
	loops: LoopDef[]; readOnly: boolean; saving: boolean; runningLoop: string | null;
	onModel: (key: string, model: string) => void; onRun: (key: string) => void; onRemove: (key: string) => void;
}) {
	return loops.length === 0 ? (
		<p className="text-caption text-ink-600">No workflows yet. Make one with New workflow, then press Run.</p>
	) : (
		<div className="divide-y divide-ink-100 rounded-lg border border-ink-200">
			{loops.map((l, i) => (
				<div key={loopKey(l) || i} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
					<div className="flex-1 min-w-[10rem]">
						<div className="text-meta text-ink-800 font-medium truncate" title={loopKey(l)}>{l.title || loopLabel("", loopKey(l)) || `Workflow ${i + 1}`}</div>
						<div className="text-micro text-ink-600">
							{loopWhen(l)}
							{Array.isArray(l.skills) && l.skills.length > 0 && <span className="ml-2 text-ink-600">· {l.skills.length} skill{l.skills.length > 1 ? "s" : ""}</span>}
							{loopStepCount(l) > 0 && <span className="ml-2 text-ink-600">· {loopStepCount(l)} step{loopStepCount(l) > 1 ? "s" : ""}</span>}
						</div>
					</div>
					<div className="ml-auto flex items-center gap-1.5">
						{/* A step graph sets its model per step; only a skill-based workflow has one runtime model. */}
						{Array.isArray(l.skills) && l.skills.length > 0 && <select
							value={l.model || ""}
							onChange={(e) => onModel(loopKey(l), e.target.value)}
							disabled={readOnly || saving || !loopKey(l)}
							title="Which model this workflow's runtime uses"
							className="text-micro rounded-lg border border-ink-200 bg-card px-1.5 py-1 text-ink-600 disabled:opacity-40 max-w-[150px] min-w-0"
						>
							{WORKFLOW_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
						</select>}
						<button
							onClick={() => onRun(loopKey(l))}
							disabled={!loopKey(l) || runningLoop === loopKey(l)}
							title="Run now"
							className="p-1.5 rounded-lg text-ink-600 hover:text-gold-700 hover:bg-gold-50 disabled:opacity-40 transition-colors"
						>
							{runningLoop === loopKey(l) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
						</button>
						<button
							onClick={() => onRemove(loopKey(l))}
							disabled={!loopKey(l) || readOnly}
							title="Delete workflow…"
							className="p-1.5 rounded-lg text-ink-600 hover:text-brick-600 hover:bg-brick-50 disabled:opacity-40 transition-colors"
						>
							<Trash2 className="w-4 h-4" />
						</button>
					</div>
				</div>
			))}
		</div>
	);
}

/** Get updates: merge the published version this app was installed from; the owner's edits stay. */
function UpdateSection({ app, readOnly, onUpdated, update }: { app: string; readOnly: boolean; onUpdated: () => void; update?: { from?: string; to?: string } | null }) {
	const [merged, setMerged] = useState(false);
	const available = merged ? null : updateAvailableWords(update);
	const [busy, setBusy] = useState(false);
	const [said, setSaid] = useState<string | null>(null);
	const pull = async () => {
		setBusy(true);
		setSaid(null);
		try {
			const before = await me.appConfig(app).catch(() => null);
			const q = await me.updateApp(app);
			// The update is a queued job: its refusal arrives on the intent, not as an
			// HTTP error (an app made here has no published version to update from).
			const done = await waitForIntent(q.intent_id, { timeoutMs: 90_000 }).catch(() => null);
			const res = (done?.result ?? {}) as { ok?: boolean; data?: { error?: string }; error?: string };
			// Never the scheduler's own `next` sentence or a folder on the host (lib/app-update).
			const why = hideHostPaths(String(res.data?.error ?? res.error ?? ""));
			const result = updateResultWords(res.data);
			if (res.ok === false || why) {
				setSaid(/origin\.slug|installed from xp\.io|scaffolded/i.test(why)
					? "This app was made here, not installed from the Marketplace or someone else's app, so there is nothing to update from."
					: `Couldn't get updates: ${why.slice(0, 160) || "the update didn't finish"}`);
				return;
			}
			// The merge lands on the scheduler ~10-60 s later: wait for the install to change.
			let after: Awaited<ReturnType<typeof me.appConfig>> | null = null;
			const t0 = Date.now();
			while (Date.now() - t0 < 90_000) {
				await new Promise((r) => setTimeout(r, 3_000));
				after = await me.appConfig(app).catch(() => null);
				if (after?.sha && after.sha !== before?.sha) break;
			}
			const w = updateWords(before, after, !(after?.sha && after.sha !== before?.sha), result);
			setSaid(w.text);
			if (w.changed) {
				setMerged(true);
				window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps", "workflows", "loops", "experiments"] } }));
				window.dispatchEvent(new Event(APP_NAV_INVALIDATE));
				onUpdated();
			}
		} catch (e) {
			setSaid(`Couldn't get updates: ${hideHostPaths(String((e as Error)?.message ?? e)).slice(0, 160)}`);
		} finally {
			setBusy(false);
		}
	};
	return (
		<ManageSection icon={<DownloadCloud className="h-3.5 w-3.5" />} title="Get updates"
			hint="For an app installed from the Marketplace or someone else's app: merge in its latest version. Your own changes stay."
			action={(
				<div className="flex flex-wrap items-center justify-end gap-2">
					{available && <span className="text-caption font-medium text-gold-700" data-update-available>{available}</span>}
					<Button size="sm" variant="secondary" disabled={readOnly || busy} onClick={() => void pull()}>
						{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DownloadCloud className="h-3.5 w-3.5" />}{busy ? "Getting updates…" : "Get updates"}
					</Button>
				</div>
			)}>
			{said && <p className="text-caption text-ink-800" role="status">{said}</p>}
		</ManageSection>
	);
}

export default function AppManagePanel() {
	const { app = "" } = useParams<{ app: string }>();
	const [yamlText, setYamlText] = useState<string | null>(null);
	// Optimistic-lock token for config writes (see mutate()).
	const [yamlSha, setYamlSha] = useState<string | undefined>(undefined);
	const [tenant, setTenant] = useState<boolean | null>(null);
	const [update, setUpdate] = useState<{ from?: string; to?: string } | null>(null);
	const [loadErr, setLoadErr] = useState("");
	const [saving, setSaving] = useState(false);
	const [pickerOpen, setPickerOpen] = useState(false);
	// ?new=1 — an old link to "New workflow": that is the New workflow sheet on
	// the app's research home now (WorkflowSheet), so go there and open it.
	const [params] = useSearchParams();
	const toNewSheet = useNavigate();
	useEffect(() => {
		if (params.get("new") === "1" && app) toNewSheet(newWorkflowPath(app), { replace: true });
	}, [params, app, toNewSheet]);

	const reload = useCallback(() => {
		me.appConfig(app)
			.then((r) => { setYamlText(r.yaml); setYamlSha(r.sha); })
			.catch((e) => setLoadErr(String((e as Error)?.message ?? e)));
	}, [app]);

	useEffect(() => {
		reload();
		me.listApps()
			.then((r) => {
				const card = r.apps?.find((a) => a.name === app);
				setTenant(!!card?.tenant);
				setUpdate(card?.update ?? null);
			})
			.catch(() => setTenant(null));
	}, [app, reload]);

	// Parsed view of the current yaml (read-only derivations).
	const doc = useMemo(() => (yamlText == null ? null : parseDocument(yamlText)), [yamlText]);
	const js = useMemo(() => (doc ? (doc.toJS() as Record<string, unknown> | null) : null), [doc]);
	const loops: LoopDef[] = useMemo(() => {
		const l = (js?.loops ?? js?.workflows) as LoopDef[] | undefined;
		return Array.isArray(l) ? l : [];
	}, [js]);
	const skillImports: SkillImport[] = useMemo(
		() => (Array.isArray(js?.skill_imports) ? (js?.skill_imports as SkillImport[]) : []), [js]);
	const memoryAgents: unknown[] = useMemo(
		() => (Array.isArray(js?.memory_agents) ? (js?.memory_agents as unknown[]) : []), [js]);
	const datasets: { id?: string; repo?: string }[] = useMemo(
		() => (Array.isArray(js?.datasets) ? (js?.datasets as { id?: string; repo?: string }[]) : []), [js]);

	// The app's own name: display_name (a rename), else the spec's title.
	const displayName = String(js?.display_name ?? js?.title ?? "");
	const sidebarLabel = String(
		((js?.ui as Record<string, unknown> | undefined)?.sidebar as Record<string, unknown> | undefined)?.label ?? "");

	const readOnly = tenant === false;

	// Apply a mutation to the yaml DOCUMENT (comment-preserving) and PUT it
	// under an optimistic lock. The edits here are SEMANTIC (setIn/append),
	// so a 409 (someone else saved since our read) is safe to resolve by
	// re-reading the fresh yaml and reapplying the same mutation once.
	const mutate = async (fn: (d: ReturnType<typeof parseDocument>) => void, okMsg: string): Promise<boolean> => {
		if (!yamlText) return false;
		setSaving(true);
		try {
			const apply = async (text: string, sha: string | undefined, retry: boolean): Promise<void> => {
				const d = parseDocument(text);
				fn(d);
				const out = d.toString();
				try {
					const res = await me.updateAppConfig(app, out, sha);
					setYamlText(out);
					setYamlSha(res.sha);
					toast.success(okMsg);
				} catch (e) {
					if (retry && e instanceof MeApiError && e.ret_code === 1409) {
						const fresh = await me.appConfig(app);
						return apply(fresh.yaml, fresh.sha, false);
					}
					throw e;
				}
			};
			await apply(yamlText, yamlSha, true);
			return true;
		} catch (e) {
			toast.error(String((e as Error)?.message ?? e));
			return false;
		} finally {
			setSaving(false);
		}
	};

	// ── Rename ──────────────────────────────────────────────────────
	const [nameDraft, setNameDraft] = useState<string | null>(null);
	const effectiveName = nameDraft ?? (sidebarLabel || displayName || app);
	const renameDirty = nameDraft !== null && nameDraft.trim() !== "" &&
		nameDraft !== (sidebarLabel || displayName || app);
	const saveRename = () =>
		mutate((d) => {
			const v = (nameDraft ?? "").trim();
			d.setIn(["display_name"], v);
			// Only touch the sidebar label if a sidebar block exists or the
			// app is shown by name — creating ui.sidebar implicitly is fine,
			// MeAppsList reads it for the card + nav label.
			d.setIn(["ui", "sidebar", "label"], v);
		}, "Renamed — the card and sidebar update on next load.").then(() => setNameDraft(null));

	// ── Workflows ───────────────────────────────────────────────────
	const loopsKey = Array.isArray(js?.loops) ? "loops" : Array.isArray(js?.workflows) ? "workflows" : "loops";

	// Per-workflow model switch — writes loops[].model (comment-preserving).
	// The scheduler reads it and routes this loop's LLM calls accordingly.
	const setLoopModel = (loopName: string, model: string) =>
		mutate((d) => {
			const seq = d.get(loopsKey, true) as YAMLSeq | undefined;
			if (!seq || !Array.isArray(seq.items)) return;
			for (const it of seq.items) {
				const node = it as { get?: (k: string) => unknown; set?: (k: string, v: unknown) => void; has?: (k: string) => boolean; delete?: (k: string) => void };
				if (node.get?.("name") === loopName || (!node.has?.("name") && node.get?.("id") === loopName)) {
					if (model) node.set?.("model", model);
					else if (node.has?.("model")) node.delete?.("model");
				}
			}
		}, model ? `"${loopName}" model → ${model}.` : `"${loopName}" → default model.`);

	const removeWorkflow = async (name: string) => {
		if (await deleteWorkflow(app, appTitle(app), name, loopLabel("", name))) reload();
	};

	const [runningLoop, setRunningLoop] = useState<string | null>(null);
	// Run now = a queued run_loop intent. "Triggered" alone left the user with
	// no run id and no way to find the run among hundreds in global Runs — and
	// no word when the scheduler REFUSED it (a loop the install no longer has
	// fails ~5s later with "not in manifest.loops[]"; LQ-20261006-04). Follow
	// the intent: link the run it produced, or show the scheduler's error.
	const navigate = useNavigate();
	const runNow = async (name: string) => {
		setRunningLoop(name);
		let jobId = "";
		try {
			const q = await me.runLoopNow(app, name);
			jobId = String(q?.job_id ?? "");
			toast.message(`Queued ${name}…`, { description: jobId ? `job ${jobId.slice(0, 8)}` : undefined });
		} catch (e) {
			toast.error(String((e as Error)?.message ?? e));
			setRunningLoop(null);
			return;
		}
		try {
			if (!jobId) return;
			const done = await waitForIntent(jobId, { everyMs: 2500, timeoutMs: 180_000 });
			const o = runNowOutcome(app, name, done);
			if (o.state === "failed") {
				toast.error(`${name} did not run: ${o.error}`, { duration: 15_000 });
			} else if (o.state === "ok") {
				const href = o.href;
				toast.success(`${name} finished${o.runId ? ` — run ${o.runId}` : ""}`, {
					description: o.outcome,
					duration: 15_000,
					action: href ? { label: "Open run", onClick: () => navigate(href) } : undefined,
				});
			}
		} catch {
			toast.message(`${name} is still running`, {
				description: `job ${jobId.slice(0, 8)} — it will appear on the workflow page when it finishes.`,
				action: { label: "Open workflow", onClick: () => navigate(workflowPath(app, name)) },
			});
		} finally {
			setRunningLoop(null);
		}
	};

	// ── Skills ──────────────────────────────────────────────────────
	const importRepoOf = (e: SkillImport) => (typeof e === "string" ? e : e.repo || "");
	const removeImport = (repo: string) => {
		if (!window.confirm(`Remove the import of ${repo}? The pulled files stay under ~/.xp/skills (re-adding is instant).`)) return;
		void mutate((d) => {
			const seq = d.get("skill_imports", true) as YAMLSeq | undefined;
			if (!seq || !Array.isArray(seq.items)) return;
			const idx = seq.items.findIndex((it) => {
				const v = (it as { toJSON?: () => unknown }).toJSON?.() ?? it;
				return (typeof v === "string" ? v : (v as { repo?: string })?.repo) === repo;
			});
			if (idx >= 0) seq.delete(idx);
		}, `Import of ${repo} removed.`);
	};

	if (loadErr) {
		return <div className="p-8 text-sm text-brick-600">Couldn&apos;t load {app}: {loadErr}</div>;
	}
	if (yamlText == null) {
		return <div className="p-8 text-sm text-ink-600"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading {app}…</div>;
	}

	const title = effectiveName || appTitle(app);
	return (
		<div className="mx-auto w-full max-w-3xl space-y-4 px-6 py-5" data-manage-page>
			{/* Header (polished 2026-11-30): where you are, what this page is for. */}
			<header className="space-y-1">
				<Link to={`/studio/apps/${encodeURIComponent(app)}`} className="inline-flex items-center gap-1 text-caption text-ink-600 hover:text-ink-900 hover:underline">
					<ArrowLeft className="h-3.5 w-3.5" /> {title}
				</Link>
				<div className="flex flex-wrap items-baseline gap-2">
					<h1 className="font-display text-h2 font-normal text-ink-900">Manage {title}</h1>
					{readOnly && (
						<span className="rounded-full border border-gold-200 bg-gold-50 px-2 py-0.5 text-micro text-gold-800">
							shared — read-only (install your own copy to change it)
						</span>
					)}
				</div>
				<p className="text-caption text-ink-600">Its name, workflows, skills, credentials and publishing. Its research lives on the app&apos;s home.</p>
			</header>

			<ManageSection icon={<Pencil className="h-3.5 w-3.5" />} title="Name"
				hint={<>Shown in Your Apps and the sidebar. Its id, <code className="font-mono text-micro">{app}</code>, stays.</>}>
				<ManageNameRow value={effectiveName} onChange={setNameDraft} onSave={saveRename} dirty={renameDirty} readOnly={readOnly} saving={saving} />
			</ManageSection>

			<ManageSection icon={<CalendarClock className="h-3.5 w-3.5" />} title="Workflows"
				hint="What this app runs. To change one, open it on the app's home and press Edit."
				action={(
					<Button size="sm" variant="accent" disabled={readOnly} onClick={() => toNewSheet(newWorkflowPath(app))}>
						<Plus className="h-3.5 w-3.5" />New workflow
					</Button>
				)}>
				<ManageWorkflowRows loops={loops} readOnly={readOnly} saving={saving} runningLoop={runningLoop}
					onModel={setLoopModel} onRun={runNow} onRemove={removeWorkflow} />
			</ManageSection>

			<ManageSection icon={<Puzzle className="h-3.5 w-3.5" />} title="Skills"
				hint="Shared skill repos this app's workflows can call."
				action={(
					<Button size="sm" variant="secondary" disabled={readOnly} onClick={() => setPickerOpen(true)}>
						<Plus className="h-3.5 w-3.5" />Import skill…
					</Button>
				)}>
				{skillImports.length === 0 ? (
					<p className="text-caption text-ink-600">None imported.</p>
				) : (
					<div className="divide-y divide-ink-100 rounded-lg border border-ink-200">
						{skillImports.map((sk, i) => {
							const repo = importRepoOf(sk);
							const ver = typeof sk === "object" ? sk.version : undefined;
							return (
								<div key={i} className="flex items-center gap-3 px-3 py-2">
									<XpioRef ref={repo} className="flex-1 min-w-0 font-mono text-caption text-plum-700 truncate">{repo}{ver ? <span className="text-ink-600"> @ {ver}</span> : null}</XpioRef>
									<button
										onClick={() => removeImport(repo)}
										disabled={readOnly}
										title="Remove import"
										aria-label={`Remove the import of ${repo}`}
										className="p-1.5 rounded-lg text-ink-600 hover:text-brick-600 hover:bg-brick-50 disabled:opacity-40 transition-colors"
									>
										<Trash2 className="w-4 h-4" />
									</button>
								</div>
							);
						})}
					</div>
				)}
			</ManageSection>

			{/* Credentials — secret entry driven by the spec's config_schema */}
			<div className="rounded-xl border border-ink-200 bg-card p-4">
				<AppSecretsSection app={app} schema={(js?.config_schema as ConfigField[] | undefined) ?? undefined} />
			</div>

			{/* Publish — to the owner's repo; in the Marketplace or private (the app menu's old "Publish…") */}
			<PublishSection app={app} summary={String(js?.summary ?? js?.description ?? "")} visibility={String(js?.visibility ?? "")}
				forkOf={typeof js?.fork_of === "string" ? js.fork_of : undefined} readOnly={readOnly} />

			{/* Get updates — moved here from the app menu (2026-11-30) */}
			<UpdateSection app={app} readOnly={readOnly} onUpdated={reload} update={update} />

			{/* The services this app uses (spec `services:`) and offers (modules on a Lumid
			    executor, or with a supply) — each says how busy it is (2026-12-10, Phase 2). */}
			<AppServicesSections app={app} spec={js} readOnly={readOnly} saving={saving} mutate={mutate} />

			{/* Services — the compute modules this app offers, always shown: making one is
			    how an app gets a service for "Measure with a service" (2026-12-06). */}
			<div className="rounded-xl border border-ink-200 bg-card p-4 space-y-3" id="services" data-manage-services>
				<ModulesPanel app={app} readOnly={readOnly} onSaved={reload} />
			</div>

			{/* This app's data — what it reads (spec `data:`), what it keeps, with sizes (services 4a) */}
			<AppDataSection app={app} spec={js} />

			{/* Advanced — folded: memory + datasets, the raw spec */}
			<details className="rounded-xl border border-ink-200 bg-card px-4 py-3" data-manage-advanced>
				<summary className="cursor-pointer text-meta font-medium text-ink-800">Advanced</summary>
				<div className="mt-3 space-y-3">
					{memoryAgents.length > 0 && (
						<div className="text-caption text-ink-600 flex items-start gap-1.5">
							<BookOpen className="w-3.5 h-3.5 text-plum-600 mt-0.5 flex-shrink-0" />
							<span>Memory: {memoryAgents.map((a) => { const m = typeof a === "string" ? a : JSON.stringify(a); return <Link key={m} to={`/studio/knowledge/${encodeURIComponent(m)}`} title={`Open the ${m} memory bank`} className="text-micro mr-1.5 font-mono text-plum-700 hover:underline">{m}</Link>; })}</span>
						</div>
					)}
					{datasets.length > 0 && (
						<div className="text-caption text-ink-600 flex items-start gap-1.5">
							<Database className="w-3.5 h-3.5 text-gold-700 mt-0.5 flex-shrink-0" />
							<span>Datasets: {datasets.map((d, i) => { const m = String(d.repo || d.id || ""); return <XpioRef key={i} ref={m} className="text-micro mr-1.5 font-mono text-gold-700">{m}</XpioRef>; })}</span>
						</div>
					)}
					<p className="text-caption text-ink-600">
						Everything else is in the app&apos;s spec: <Link to={`/studio/a/${encodeURIComponent(app)}/config`} className="font-medium text-gold-700 hover:underline">Settings (YAML)</Link>.
					</p>
				</div>
			</details>

			{/* Dialogs */}
			<SkillPickerDialog
				app={app}
				existing={skillImports.map(importRepoOf)}
				open={pickerOpen}
				onClose={() => setPickerOpen(false)}
				onAdded={reload}
			/>

		</div>
	);
}

// ── Skill picker — browse kind=skill repos + community catalog ──────

type PickerSkill = { slug: string; label: string; summary?: string; version?: string };

function SkillPickerDialog({
	app, existing, open, onClose, onAdded,
}: {
	app: string;
	existing: string[];
	open: boolean;
	onClose: () => void;
	onAdded: () => void;
}) {
	const [items, setItems] = useState<PickerSkill[] | null>(null);
	const [filter, setFilter] = useState("");
	const [busySlug, setBusySlug] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setItems(null);
		(async () => {
			try {
				const auth = await bearerHeader();
				const opts = { credentials: "same-origin" as const, headers: auth };
				const [repos, cards] = await Promise.all([
					fetch("/api/v1/repos?kind=skill", opts).then((r) => (r.ok ? r.json() : { repos: [] })),
					fetch("/api/v1/skills/catalog", opts).then((r) => (r.ok ? r.json() : { cards: [] })),
				]);
				const out: PickerSkill[] = [];
				const seen = new Set<string>();
				for (const r of repos.repos ?? []) {
					const slug = `${r.owner_sub}/${r.name}`;
					if (seen.has(slug)) continue;
					seen.add(slug);
					out.push({ slug, label: r.display_name || r.name, summary: r.summary, version: r.version });
				}
				for (const c of cards.cards ?? []) {
					const slug = `community/${c.name}`;
					if (seen.has(slug)) continue;
					seen.add(slug);
					out.push({ slug, label: c.display_name || c.name, summary: c.summary });
				}
				setItems(out);
			} catch {
				setItems([]);
			}
		})();
	}, [open]);

	const filtered = useMemo(() => {
		if (!items) return [];
		const q = filter.trim().toLowerCase();
		return q
			? items.filter((s) => s.slug.toLowerCase().includes(q) || s.label.toLowerCase().includes(q) || (s.summary ?? "").toLowerCase().includes(q))
			: items;
	}, [items, filter]);

	const add = async (s: PickerSkill) => {
		setBusySlug(s.slug);
		try {
			const resp = await me.addSkillToApp(app, s.slug, s.version);
			const result = await waitForIntent(resp.intent_id, { timeoutMs: 90_000 });
			const data = (result.result ?? {}) as { error?: string; changed?: boolean };
			if (data.error) throw new Error(data.error);
			toast.success(data.changed === false ? "Already imported." : `${s.label} imported into ${app}.`);
			onAdded();
			onClose();
		} catch (e) {
			toast.error(String((e as Error)?.message ?? e));
		} finally {
			setBusySlug(null);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
			<DialogContent className="max-w-lg">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2 text-read">
						<Puzzle className="w-4 h-4 text-plum-600" /> Import a skill into {app}
					</DialogTitle>
					<DialogDescription className="text-meta">
						Adds the skill to <code className="text-micro">skill_imports</code> and pulls its files — workflows can then call it.
					</DialogDescription>
				</DialogHeader>
				<div className="relative">
					<Search className="w-3.5 h-3.5 text-ink-600 absolute left-2.5 top-1/2 -translate-y-1/2" />
					<input
						value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search skills…"
						className="w-full pl-8 pr-3 py-1.5 text-meta rounded-lg border border-ink-200 focus:outline-none focus:ring-2 focus:ring-plum-400/20 focus:border-plum-400"
					/>
				</div>
				{items === null ? (
					<div className="py-6 text-center text-sm text-ink-600"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading catalog…</div>
				) : (
					<div className="max-h-72 overflow-y-auto rounded-lg border border-ink-200 divide-y divide-ink-100">
						{filtered.length === 0 && <div className="px-3 py-4 text-caption text-ink-600">No skills match.</div>}
						{filtered.map((s) => {
							const already = existing.includes(s.slug);
							return (
								<div key={s.slug} className="flex items-center gap-3 px-3 py-2">
									<div className="flex-1 min-w-0">
										<div className="text-meta text-ink-800 truncate">{s.label}</div>
										<div className="text-micro text-ink-600 font-mono truncate">{s.slug}</div>
									</div>
									{already ? (
										<span className="text-micro text-gold-700 inline-flex items-center gap-1 flex-shrink-0"><Check className="w-3 h-3" /> imported</span>
									) : (
										<button
											onClick={() => add(s)}
											disabled={busySlug !== null}
											className="px-2.5 py-1 rounded-md text-caption font-medium bg-plum-600 text-white hover:bg-plum-700 disabled:opacity-50 flex-shrink-0 transition-all"
										>
											{busySlug === s.slug ? <Loader2 className="w-3 h-3 animate-spin" /> : "Import"}
										</button>
									)}
								</div>
							);
						})}
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}

// ── New workflow dialog ──────────────────────────────────────────────



