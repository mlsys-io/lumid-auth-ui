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
	CalendarClock, BookOpen, Database, Search, ArrowLeft,
} from "lucide-react";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { runNowOutcome, workflowPath } from "@/lib/run-routes";
import { deleteWorkflow } from "@/lib/delete-workflow";
import { appTitle } from "@/components/workflow/AppCard";
import { loopLabel } from "@/lib/workflow-names";
import { bearerHeader } from "@/api/session-bearer";
import AppSecretsSection, { type ConfigField } from "./AppSecretsSection";
import PublishSection from "./PublishSection";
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

const SCHEDULE_PRESETS: { label: string; value: string }[] = [
	{ label: "Only when you press Run", value: "@trigger" },
	{ label: "Every 30 minutes", value: "*/30 * * * *" },
	{ label: "Hourly", value: "0 * * * *" },
	{ label: "Daily at 08:00", value: "0 8 * * *" },
	{ label: "Weekdays at 08:00", value: "0 8 * * 1-5" },
	{ label: "Weekly (Mon 09:00)", value: "0 9 * * 1" },
];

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
		<p className="text-caption text-ink-600">No workflows yet. A workflow is a sequence of skill steps — create one, then press Run.</p>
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
						<select
							value={l.model || ""}
							onChange={(e) => onModel(loopKey(l), e.target.value)}
							disabled={readOnly || saving || !loopKey(l)}
							title="Which model this workflow's runtime uses"
							className="text-micro rounded-lg border border-ink-200 bg-card px-1.5 py-1 text-ink-600 disabled:opacity-40 max-w-[150px] min-w-0"
						>
							{WORKFLOW_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
						</select>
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

export default function AppManagePanel() {
	const { app = "" } = useParams<{ app: string }>();
	const [yamlText, setYamlText] = useState<string | null>(null);
	// Optimistic-lock token for config writes (see mutate()).
	const [yamlSha, setYamlSha] = useState<string | undefined>(undefined);
	const [tenant, setTenant] = useState<boolean | null>(null);
	const [loadErr, setLoadErr] = useState("");
	const [saving, setSaving] = useState(false);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [wfFormOpen, setWfFormOpen] = useState(false);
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
			.then((r) => setTenant(!!r.apps?.find((a) => a.name === app)?.tenant))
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
	const mutate = async (fn: (d: ReturnType<typeof parseDocument>) => void, okMsg: string) => {
		if (!yamlText) return;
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
		} catch (e) {
			toast.error(String((e as Error)?.message ?? e));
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
	const addWorkflow = (wf: { name: string; schedule: string; skills: string[]; goal: string }) =>
		mutate((d) => {
			if (!d.has(loopsKey)) d.set(loopsKey, []);
			const seq = d.get(loopsKey, true) as YAMLSeq;
			const entry: Record<string, unknown> = { name: wf.name, schedule: wf.schedule };
			if (wf.skills.length) entry.skills = wf.skills;
			if (wf.goal.trim()) entry.goal = wf.goal.trim();
			seq.add(d.createNode(entry));
		}, `Workflow "${wf.name}" added — the scheduler discovers it on its next tick.`);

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

	return (
		<div className="px-6 py-4 max-w-3xl space-y-5">
			{/* Header */}
			<div className="flex items-center gap-3">
				<Link to={`/studio/a/${encodeURIComponent(app)}`} className="text-caption text-ink-600 hover:text-ink-800 inline-flex items-center gap-1">
					<ArrowLeft className="w-3.5 h-3.5" /> {app}
				</Link>
				<span className="text-ink-600">/</span>
				<span className="text-meta font-medium text-ink-800">Manage</span>
				{readOnly && (
					<span className="ml-auto text-micro px-2 py-0.5 rounded-full bg-gold-50 text-gold-700 border border-gold-200">
						operator-shared — read-only (install your own copy to edit)
					</span>
				)}
			</div>

			{/* Rename — drives the My Apps card + sidebar label */}
			<section className="rounded-xl border border-ink-200 bg-card p-4 space-y-2">
				<div className="flex items-center gap-1.5 text-meta font-medium text-ink-800">
					<Pencil className="w-3.5 h-3.5 text-ink-600" /> Name
				</div>
				<p className="text-caption text-ink-600">Shown on its card in Your Apps and in the sidebar. The install id (<code className="text-micro">{app}</code>) doesn&apos;t change.</p>
				<ManageNameRow value={effectiveName} onChange={setNameDraft} onSave={saveRename} dirty={renameDirty} readOnly={readOnly} saving={saving} />
			</section>

			{/* Workflows */}
			<section className="rounded-xl border border-ink-200 bg-card p-4 space-y-2.5">
				<div className="flex items-center gap-1.5 text-meta font-medium text-ink-800">
					<CalendarClock className="w-3.5 h-3.5 text-ink-600" /> Workflows
					<button
						onClick={() => setWfFormOpen(true)}
						disabled={readOnly}
						className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-caption font-medium bg-gold-700 text-white hover:bg-gold-800 disabled:opacity-40 transition-all"
					>
						<Plus className="w-3 h-3" /> New workflow
					</button>
				</div>
				<ManageWorkflowRows loops={loops} readOnly={readOnly} saving={saving} runningLoop={runningLoop}
					onModel={setLoopModel} onRun={runNow} onRemove={removeWorkflow} />
			</section>

			{/* Compute modules — small CPU compute lum.id runs for this app (spec `modules:`) */}
			<ModulesPanel app={app} readOnly={readOnly} onSaved={reload} />

			{/* Skills */}
			<section className="rounded-xl border border-ink-200 bg-card p-4 space-y-2.5">
				<div className="flex items-center gap-1.5 text-meta font-medium text-ink-800">
					<Puzzle className="w-3.5 h-3.5 text-ink-600" /> Imported skills
					<button
						onClick={() => setPickerOpen(true)}
						disabled={readOnly}
						className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-caption font-medium bg-plum-600 text-white hover:bg-plum-700 disabled:opacity-40 transition-all"
					>
						<Plus className="w-3 h-3" /> Import skill…
					</button>
				</div>
				{skillImports.length === 0 ? (
					<p className="text-caption text-ink-600">No imported skills. Imports pull shared skill repos into this app — its workflows can then call them.</p>
				) : (
					<div className="divide-y divide-ink-100 rounded-lg border border-ink-200">
						{skillImports.map((s, i) => {
							const repo = importRepoOf(s);
							const ver = typeof s === "object" ? s.version : undefined;
							return (
								<div key={i} className="flex items-center gap-3 px-3 py-2">
									<XpioRef ref={repo} className="flex-1 min-w-0 font-mono text-caption text-plum-700 truncate">{repo}{ver ? <span className="text-ink-600"> @ {ver}</span> : null}</XpioRef>
									<button
										onClick={() => removeImport(repo)}
										disabled={readOnly}
										title="Remove import"
										className="p-1.5 rounded-lg text-ink-600 hover:text-brick-600 hover:bg-brick-50 disabled:opacity-40 transition-colors"
									>
										<Trash2 className="w-4 h-4" />
									</button>
								</div>
							);
						})}
					</div>
				)}
			</section>

			{/* Publish — to the owner's repo; in the Marketplace or private */}
			<PublishSection app={app} summary={String(js?.summary ?? js?.description ?? "")} visibility={String(js?.visibility ?? "")}
				forkOf={typeof js?.fork_of === "string" ? js.fork_of : undefined} readOnly={readOnly} />

			{/* Credentials — pure-UI secret entry driven by xpcloud.yaml config_schema */}
			<section className="rounded-xl border border-ink-200 bg-card p-4">
				<AppSecretsSection app={app} schema={(js?.config_schema as ConfigField[] | undefined) ?? undefined} />
			</section>

			{/* Knowledge + datasets — read-only context */}
			{(memoryAgents.length > 0 || datasets.length > 0) && (
				<section className="rounded-xl border border-ink-200 bg-card p-4 space-y-2">
					<div className="text-meta font-medium text-ink-800">Also part of this app</div>
					{memoryAgents.length > 0 && (
						<div className="text-caption text-ink-600 flex items-start gap-1.5">
							<BookOpen className="w-3.5 h-3.5 text-plum-600 mt-0.5 flex-shrink-0" />
							<span>Memory: {memoryAgents.map((a) => { const s = typeof a === "string" ? a : JSON.stringify(a); return <Link key={s} to={`/studio/knowledge/${encodeURIComponent(s)}`} title={`Open the ${s} memory bank`} className="text-micro mr-1.5 font-mono text-plum-700 hover:underline">{s}</Link>; })}</span>
						</div>
					)}
					{datasets.length > 0 && (
						<div className="text-caption text-ink-600 flex items-start gap-1.5">
							<Database className="w-3.5 h-3.5 text-gold-400 mt-0.5 flex-shrink-0" />
							<span>Datasets: {datasets.map((d, i) => { const s = String(d.repo || d.id || ""); return <XpioRef key={i} ref={s} className="text-micro mr-1.5 font-mono text-gold-700">{s}</XpioRef>; })}</span>
						</div>
					)}
					<p className="text-micro text-ink-600">Edit these in <Link to={`/studio/a/${encodeURIComponent(app)}/config`} className="underline">Config</Link> (raw xpcloud.yaml).</p>
				</section>
			)}

			{/* Share & publish (fork / publish / propose / pull) moved to the app
			    page's top "⋯" menu — see AppSurface.tsx. */}

			{/* Dialogs */}
			<SkillPickerDialog
				app={app}
				existing={skillImports.map(importRepoOf)}
				open={pickerOpen}
				onClose={() => setPickerOpen(false)}
				onAdded={reload}
			/>
			<NewWorkflowDialog
				open={wfFormOpen}
				existingNames={loops.map(loopKey)}
				suggestedSkills={skillImports.map(importRepoOf)}
				onClose={() => setWfFormOpen(false)}
				onCreate={(wf) => { setWfFormOpen(false); void addWorkflow(wf); }}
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

function NewWorkflowDialog({
	open, existingNames, suggestedSkills, onClose, onCreate,
}: {
	open: boolean;
	existingNames: string[];
	suggestedSkills: string[];
	onClose: () => void;
	onCreate: (wf: { name: string; schedule: string; skills: string[]; goal: string }) => void;
}) {
	const [name, setName] = useState("");
	// Nothing new runs on its own: a new workflow starts as "only when you press Run".
	const [schedule, setSchedule] = useState("@trigger");
	const [customCron, setCustomCron] = useState(false);
	const [skillsText, setSkillsText] = useState("");
	const [goal, setGoal] = useState("");

	useEffect(() => {
		if (open) { setName(""); setSchedule("@trigger"); setCustomCron(false); setSkillsText(""); setGoal(""); }
	}, [open]);

	const slug = name.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
	const nameClash = existingNames.includes(slug);
	const valid = slug.length > 0 && !nameClash && schedule.trim().length > 0;

	return (
		<Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2 text-read">
						<CalendarClock className="w-4 h-4 text-gold-600" /> New workflow
					</DialogTitle>
					<DialogDescription className="text-meta">
						A few steps this app runs, in order. It&apos;s saved to the app&apos;s settings. It runs only when you press Run. Not sure what to put? Close this and describe it in the chat instead.
					</DialogDescription>
				</DialogHeader>
				<div className="space-y-3">
					<label className="block">
						<span className="text-caption text-ink-600 block mb-1">Name</span>
						<input
							value={name} onChange={(e) => setName(e.target.value)} placeholder="morning_brief"
							className="w-full px-2.5 py-1.5 text-meta rounded-lg border border-ink-200 font-mono focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
						/>
						{slug && slug !== name && <span className="text-micro text-ink-600 mt-0.5 block">saved as <code>{slug}</code></span>}
						{nameClash && <span className="text-micro text-brick-600 mt-0.5 block">a workflow with this name already exists</span>}
					</label>
					<label className="block">
						<span className="text-caption text-ink-600 block mb-1">Schedule</span>
						{!customCron ? (
							<div className="flex gap-2">
								<select
									value={schedule} onChange={(e) => setSchedule(e.target.value)}
									className="flex-1 px-2 py-1.5 text-meta rounded-lg border border-ink-200 bg-card"
								>
									{SCHEDULE_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
								</select>
								<button onClick={() => setCustomCron(true)} className="text-micro text-ink-600 hover:text-ink-800 underline">custom cron</button>
							</div>
						) : (
							<input
								value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="0 8 * * *"
								className="w-full px-2.5 py-1.5 text-meta rounded-lg border border-ink-200 font-mono focus:outline-none focus:ring-2 focus:ring-gold-400/20"
							/>
						)}
					</label>
					<label className="block">
						<span className="text-caption text-ink-600 block mb-1">Steps <span className="text-ink-600">— the skills it runs, in order, separated by commas</span></span>
						<input
							value={skillsText} onChange={(e) => setSkillsText(e.target.value)}
							placeholder="observe/fetch, analyze/summarize"
							className="w-full px-2.5 py-1.5 text-meta rounded-lg border border-ink-200 font-mono focus:outline-none focus:ring-2 focus:ring-gold-400/20"
						/>
						{suggestedSkills.length > 0 && (
							<span className="text-micro text-ink-600 mt-1 block">imported skill repos: {suggestedSkills.join(", ")}</span>
						)}
					</label>
					<label className="block">
						<span className="text-caption text-ink-600 block mb-1">Goal <span className="text-ink-600">(optional, shown on the app page)</span></span>
						<input
							value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Summarize overnight market moves"
							className="w-full px-2.5 py-1.5 text-meta rounded-lg border border-ink-200 focus:outline-none focus:ring-2 focus:ring-gold-400/20"
						/>
					</label>
					<button
						onClick={() => onCreate({
							name: slug,
							schedule: schedule.trim(),
							skills: skillsText.split(",").map((s) => s.trim()).filter(Boolean),
							goal,
						})}
						disabled={!valid}
						className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-gold-700 text-white hover:bg-gold-800 disabled:opacity-40 transition-all"
					>
						<Plus className="w-4 h-4" /> Create workflow
					</button>
				</div>
			</DialogContent>
		</Dialog>
	);
}


