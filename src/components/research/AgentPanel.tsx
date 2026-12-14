// AgentPanel — an app's AGENT, as a panel over the research map (Round 12, 2026-12-14, operator: "a fresh user
// builds an MBB analyst agent and keeps improving it"; "ease of use is a goal too"). Opened from the Agent pill on a
// workflow's How it's built (selection `agent:<workflow>:<agent>[:<version>]`).
//
//   ← Agent                                             ✕
//   My analyst                 v3 · Claude Sonnet 4.6 · 3 cards
//   ─────────────────────────────────────────────────────
//   What it is        model ▾ · prompt · cards (add / rename / remove)
//                     [Save to the agent]  [Try as a version]
//   Compare           version ▾ → Run both (the agent's answers reused, free) → "+6.2 points …" → Keep
//   Grow              scope ▾ (with time and cost) · question types · numbers it reports
//
// Every edit is the spec's comment-preserving edit with its files in the same batch (lib/agent-spec); every word
// comes from lib/agent-spec, lib/agent-loop and lib/agent-grow (tested). Nothing here knows any one app.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Loader2, Play, Plus, Scale, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { me, waitForIntent } from "@/api/me";
import { PanelShell, useCycles } from "@/components/research/WorkflowPanel";
import { Field, fieldCls } from "@/components/ui/form-dialog";
import { useMeasureServices } from "@/hooks/useMeasureServices";
import { setFeedback, type AgentSpec, type FeedbackStep, type SpecWorkflow } from "@/lib/app-spec";
import type { AppGraph } from "@/hooks/useAppGraph";
import {
	AGENT_BASELINE, addAgentVersion, agentSaveFiles, agentChanges, agentExperimentId, agentLine, agentMeasurement, agentTag, agentVersions,
	cardIdFrom, draftOf, draftProblems, modelChoices, nextVersionId, saveAgent, versionTitleOf, versionOverrides, type AgentDraft,
} from "@/lib/agent-spec";
import { compareCostWords, compareRefusalWords, compareRunWords, compareVerdict, compareWords, estimateLine, keptWords, verdictWords, type CompareReply } from "@/lib/agent-loop";
import { groupsOn, metricGroups, scopeChoices, scopeOf, scopeWords, typeChoices, withGroup, withScope, type Scope } from "@/lib/agent-grow";
import { dirIdToSec, plainCause } from "@/lib/activity";
import { cn } from "@/lib/utils";

type Save = (edit: (text: string) => string, files?: Array<{ path: string; content: string }>) => Promise<unknown>;

/** The agent's words (its prompt and cards), read from the app's files. null = reading. */
export function useAgentTexts(app: string, agent: AgentSpec | undefined): { texts: { prompt: string; cards: Record<string, string> } | null; failed: string | null } {
	const [state, setState] = useState<{ texts: { prompt: string; cards: Record<string, string> } | null; failed: string | null }>({ texts: null, failed: null });
	const key = agent ? `${agent.prompt}|${agent.cards.map((c) => c.path).join(",")}|${agent.version}` : "";
	useEffect(() => {
		if (!agent) return;
		let live = true;
		setState({ texts: null, failed: null });
		const read = (path: string) => me.appFile(app, path).then((r) => r.content ?? "").catch(() => "");
		Promise.all([read(agent.prompt), ...agent.cards.map((c) => read(c.path))])
			.then(([prompt, ...cards]) => { if (live) setState({ texts: { prompt, cards: Object.fromEntries(agent.cards.map((c, i) => [c.name, cards[i]])) }, failed: null }); })
			.catch((e) => { if (live) setState({ texts: null, failed: plainCause(String((e as Error)?.message ?? e)) }); });
		return () => { live = false; };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, key]);
	return state;
}

/** The agent's prompt, cards and model as fields. Save writes the agent; Try as a version writes a version of it. */
export function AgentEditor({ agent, base, models, onSave, onTry, busy }: {
	agent: AgentSpec; base: AgentDraft;
	models: Array<{ value: string; label: string }>;
	onSave: (d: AgentDraft) => void; onTry?: (d: AgentDraft) => void;
	busy: null | "save" | "try";
}) {
	const [d, setD] = useState<AgentDraft>(base);
	useEffect(() => { setD(base); }, [base]);
	const [open, setOpen] = useState<string | null>(null);
	const changes = agentChanges(base, d);
	const problems = draftProblems(d);
	const setCard = (i: number, patch: Partial<AgentDraft["cards"][number]>) => setD((x) => ({ ...x, cards: x.cards.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
	return (
		<section aria-label="What the agent is" className="space-y-3" data-agent-editor={agent.id}>
			<Field label="Model" htmlFor="agent-model">
				<select id="agent-model" value={d.model} onChange={(e) => setD({ ...d, model: e.target.value })} className={fieldCls} data-agent-model>
					{models.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
				</select>
			</Field>
			<Field label="Prompt" htmlFor="agent-prompt" hint="What it is told before every question.">
				<textarea id="agent-prompt" value={d.prompt} onChange={(e) => setD({ ...d, prompt: e.target.value })} rows={5} className={cn(fieldCls, "resize-y font-mono text-caption")} data-agent-prompt />
			</Field>
			<div className="space-y-1.5">
				<div className="flex items-center gap-2">
					<span className="text-meta font-medium text-ink-800">Cards</span>
					<span className="text-micro text-ink-600">short notes it reads with the prompt</span>
				</div>
				<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200" data-agent-cards>
					{d.cards.map((c, i) => (
						<li key={i} className="px-2 py-1.5">
							<div className="flex items-center gap-1.5">
								<button type="button" onClick={() => setOpen(open === `${i}` ? null : `${i}`)} aria-expanded={open === `${i}`} aria-label={`Card ${c.name}`}
									className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-600 hover:bg-ink-100"><ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open === `${i}` && "rotate-90")} /></button>
								<input value={c.name} onChange={(e) => setCard(i, { name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} aria-label="Card name"
									className="h-6 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 font-mono text-caption text-ink-900 hover:border-ink-200 focus:border-gold-400 focus:outline-none" />
								<span className="flex-shrink-0 text-micro text-ink-600">{c.text.trim() ? `${c.text.trim().split(/\s+/).length} words` : "empty"}</span>
								<button type="button" onClick={() => setD((x) => ({ ...x, cards: x.cards.filter((_, j) => j !== i) }))} aria-label={`Remove card ${c.name}`} title="Remove this card"
									className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-600 hover:bg-brick-50 hover:text-brick-700"><Trash2 className="h-3.5 w-3.5" /></button>
							</div>
							{open === `${i}` && (
								<textarea value={c.text} onChange={(e) => setCard(i, { text: e.target.value })} rows={5} aria-label={`What card ${c.name} says`}
									className={cn(fieldCls, "mt-1.5 resize-y font-mono text-caption")} data-agent-card-text={c.name} />
							)}
						</li>
					))}
					<li className="px-2 py-1.5">
						<button type="button" data-agent-add-card
							onClick={() => { const name = cardIdFrom("new card", d.cards.map((c) => c.name)); setD((x) => ({ ...x, cards: [...x.cards, { name, text: "" }] })); setOpen(String(d.cards.length)); }}
							className="inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline"><Plus className="h-3.5 w-3.5" />Add a card</button>
					</li>
				</ul>
			</div>
			{changes.length > 0 && <p className="text-caption text-ink-700" data-agent-changes>Changed: {changes.join(", ")}.</p>}
			{changes.length > 0 && problems.length > 0 && <ul role="alert" className="space-y-0.5 text-caption text-brick-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
			<div className="flex flex-wrap items-center justify-end gap-2">
				<button type="button" onClick={() => onSave(d)} disabled={!changes.length || problems.length > 0 || !!busy} data-agent-save
					title={`Change ${agent.title} itself (it stays ${agentTag(agent)} until a version is kept)`}
					className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-card px-2.5 py-1 text-caption text-ink-800 hover:bg-ink-50 disabled:opacity-50">
					{busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}Save to the agent
				</button>
				{onTry && <button type="button" onClick={() => onTry(d)} disabled={!changes.length || problems.length > 0 || !!busy} data-agent-try
					title="Keep the agent as it is and try these changes as a version, then compare"
					className="inline-flex items-center gap-1 rounded-lg bg-gold-700 px-2.5 py-1 text-caption font-medium text-white hover:bg-gold-800 disabled:opacity-50">
					{busy === "try" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scale className="h-3.5 w-3.5" />}Try as a version
				</button>}
			</div>
		</section>
	);
}

/** Make a version of the agent from a draft: one save (the spec + the version's files). Returns its id. */
export async function tryAsVersion(o: { save: Save; text: string; agent: AgentSpec; wf: SpecWorkflow; base: AgentDraft; draft: AgentDraft; title?: string; about?: string; id?: string }): Promise<string> {
	const taken = agentVersions(o.text, o.agent.id).map((v) => v.id);
	const id = o.id && !taken.includes(o.id) ? o.id : nextVersionId(taken);
	const ov = versionOverrides(o.agent.id, id, o.base, o.draft);
	const fb = agentMeasurement(o.wf.feedback, o.agent.id);
	const goal = o.wf.goal?.metric ?? fb?.metrics[0]?.name;
	const better = fb?.metrics.find((m) => m.name === goal)?.better ?? o.wf.goal?.better ?? "higher";
	await o.save((t) => addAgentVersion(t, {
		agentId: o.agent.id, agentTitle: o.agent.title, workflow: o.wf.id, ...(goal ? { metric: { name: goal, better } } : {}),
		version: { id, title: o.title ?? versionTitleOf(id), about: o.about ?? agentChanges(o.base, o.draft).join(", "), inputs: { agent: ov.agent } },
	}), ov.files);
	return id;
}

const runIdOf = (app: string, loop: string, ts: string) => `scheduled:${app}:${loop}:${ts}`;

/** Compare a version with the agent on the same questions, then Keep. */
export function AgentCompare({ app, wf, agent, text, sha, preset, scope, est, onKept }: {
	app: string; wf: SpecWorkflow; agent: AgentSpec; text: string; sha?: string; preset?: string | null;
	/** The scope in words, and what a fresh run of it costs (`estimateLine`; "" = the service gives no estimate). */
	scope: string; est?: string; onKept: () => void;
}) {
	const versions = useMemo(() => agentVersions(text, agent.id).filter((v) => v.id !== AGENT_BASELINE), [text, agent.id]);
	const [pick, setPick] = useState<string>(preset && versions.some((v) => v.id === preset) ? preset : versions[versions.length - 1]?.id ?? "");
	useEffect(() => { if (preset && versions.some((v) => v.id === preset)) setPick(preset); }, [preset, versions]);
	const { cycles, watch } = useCycles(app, wf.id);
	const [pressedAt, setPressedAt] = useState<number | null>(null);
	const [busy, setBusy] = useState<null | "run" | "keep">(null);
	const [result, setResult] = useState<{ reply?: CompareReply; refused?: string; pair: string } | null>(null);
	const [kept, setKept] = useState<string | null>(null);
	const exp = agentExperimentId(agent.id);
	// The newest finished run of each; after a press, only runs from that press on.
	const latest = (label: string) => (cycles ?? []).find((c) => c.branch_label === label && !c.running && !c.in_flight && c.ok !== undefined
		&& (pressedAt == null || (dirIdToSec(c.ts) ?? 0) >= pressedAt / 1000 - 60));
	const a = latest(AGENT_BASELINE), b = pick ? latest(pick) : undefined;
	const waiting = pressedAt != null && (!a || !b || (cycles ?? []).some((c) => (c.branch_label === AGENT_BASELINE || c.branch_label === pick) && (c.running || c.in_flight)));
	const pair = a && b ? `${a.ts}|${b.ts}` : "";
	const compare = useCallback(async () => {
		if (!a || !b) return;
		try {
			const reply = await me.compareRuns(app, runIdOf(app, wf.id, a.ts), runIdOf(app, wf.id, b.ts));
			setResult({ reply, pair: `${a.ts}|${b.ts}` });
		} catch (e) { setResult({ refused: compareRefusalWords(e), pair: `${a.ts}|${b.ts}` }); }
	}, [app, wf.id, a, b]);
	// Once both runs of a press are in, compare them on their own.
	useEffect(() => { if (pressedAt != null && !waiting && pair && result?.pair !== pair) void compare(); }, [pressedAt, waiting, pair, result?.pair, compare]);
	if (!versions.length) return <p className="text-caption text-ink-600" data-agent-no-versions>No versions yet. Change something above and press <span className="font-medium">Try as a version</span>, or Propose a fix from a run&apos;s questions.</p>;
	const v = versions.find((x) => x.id === pick);
	const run = async () => {
		if (!v) return;
		setBusy("run"); setResult(null);
		try {
			for (const [arm, inputs] of [[AGENT_BASELINE, {}], [v.id, v.inputs]] as const) {
				await me.enqueueRuns(app, wf.id, { variants: [{ ...inputs, arm }], branch_label: arm, priority: 50, experiment_id: exp });
			}
			setPressedAt(Date.now());
			watch();
			toast.success(`Running the agent and ${v.title}`, { description: "Both show in Running; the comparison appears here when they finish." });
		} catch (e) { toast.error("Couldn't start them", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(null); }
	};
	const keep = async () => {
		if (!v) return;
		setBusy("keep");
		try {
			// The spec's sha is required (identity #305); the panel holds it from its read, else read it now.
			const baseSha = sha || (await me.appConfig(app)).sha;
			if (!baseSha) throw new Error("couldn't read the app's spec to keep it against — reload and try again");
			const r = await me.keepAgentVersion(app, agent.id, { experiment: exp, version: v.id, base_sha: baseSha });
			const done = await waitForIntent(r.intent_id, { timeoutMs: 90_000 });
			const res = (done.result ?? {}) as { ok?: boolean; error?: string; data?: { error?: string; version?: number } };
			if (res.ok === false || res.error || res.data?.error) throw new Error(String(res.error || res.data?.error || "the scheduler could not keep it"));
			const words = keptWords(agent.title, v.title, res.data?.version ?? agent.version + 1);
			setKept(words);
			toast.success(words);
			onKept();
		} catch (e) { toast.error("Couldn't keep it", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(null); }
	};
	const verdict = result?.reply ? compareVerdict(result.reply) : null;
	return (
		<div className="space-y-2" data-agent-compare>
			<div className="flex flex-wrap items-center gap-2">
				<span className="text-caption text-ink-700">The agent vs</span>
				<select value={pick} onChange={(e) => { setPick(e.target.value); setResult(null); setPressedAt(null); setKept(null); }} aria-label="Version to compare"
					className={cn(fieldCls, "w-auto py-1 text-caption")} data-agent-compare-pick>
					{versions.map((x) => <option key={x.id} value={x.id}>{x.title}{x.changes.length ? ` — ${x.changes.join(", ")}` : ""}</option>)}
				</select>
			</div>
			<p className="text-micro text-ink-600" data-agent-compare-plan>{compareRunWords(v?.title ?? pick, scope)}{est ? ` ${est}.` : ""}</p>
			<div className="flex flex-wrap items-center gap-2">
				<button type="button" onClick={() => void run()} disabled={!!busy || waiting} data-agent-compare-run
					className="inline-flex items-center gap-1 rounded-lg bg-gold-700 px-2.5 py-1 text-caption font-medium text-white hover:bg-gold-800 disabled:opacity-50">
					{busy === "run" || waiting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}{waiting ? "Running both…" : "Run both"}
				</button>
				{a && b && !waiting && (
					<button type="button" onClick={() => void compare()} data-agent-compare-latest
						className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-card px-2.5 py-1 text-caption text-ink-800 hover:bg-ink-50">
						<Scale className="h-3.5 w-3.5" />Compare their latest runs
					</button>
				)}
			</div>
			{result?.refused && <p role="alert" className="rounded-lg border border-ember-200 bg-ember-50/50 px-2.5 py-2 text-caption text-ember-800" data-agent-compare-refused>{result.refused}</p>}
			{result?.reply && (
				<div className={cn("space-y-1 rounded-lg border px-2.5 py-2", verdict === "better" ? "border-gold-300 bg-gold-50/60" : verdict === "worse" ? "border-brick-200 bg-brick-50/40" : "border-ink-200")} data-agent-compare-result={verdict ?? ""}>
					<p className="text-meta font-medium text-ink-900" data-agent-compare-words>{compareWords(result.reply)}</p>
					<p className="text-caption text-ink-700">{verdictWords(result.reply, v?.title ?? pick)}</p>
					<p className="text-micro text-ink-600" data-agent-compare-cost>{compareCostWords(result.reply, v?.title ?? pick)}</p>
					{kept ? (
						<p className="inline-flex items-center gap-1 text-caption font-medium text-gold-800" data-agent-kept><Check className="h-3.5 w-3.5" />{kept}</p>
					) : (
						<div className="flex justify-end pt-1">
							<button type="button" onClick={() => void keep()} disabled={!!busy} data-agent-keep
								title={`Make ${v?.title ?? pick} the agent (${agent.title} becomes v${agent.version + 1})`}
								className={cn("inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-caption font-medium disabled:opacity-50",
									verdict === "better" ? "bg-gold-700 text-white hover:bg-gold-800" : "border border-ink-200 bg-card text-ink-800 hover:bg-ink-50")}>
								{busy === "keep" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Keep {v?.title ?? pick}
							</button>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

/** Grow, one change per pass: the scope (with its time and cost), the question types, the numbers it reports. */
export function AgentGrow({ app, wf, fb, save }: { app: string; wf: SpecWorkflow; fb: FeedbackStep; save: Save }) {
	const services = useMeasureServices(app);
	const svc = services.find((x) => x.ref === fb.module || x.name === fb.module);
	const scope = scopeOf(fb);
	const choices = scopeChoices(svc);
	const types = typeChoices(svc);
	const goal = wf.goal?.metric ?? fb.metrics[0]?.name ?? "";
	const groups = metricGroups(svc, goal);
	const on = groupsOn(fb, groups);
	const [busy, setBusy] = useState(false);
	const write = async (next: FeedbackStep, what: string) => {
		setBusy(true);
		try {
			await save((t) => setFeedback(t, wf.id, wf.feedback.map((f) => (f.step === fb.step ? next : f))));
			toast.success(what, { description: "The next run uses it." });
		} catch (e) { toast.error("Couldn't save it", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(false); }
	};
	const key = (s: Scope) => `${s.split}:${s.n ?? ""}`;
	const est = estimateLine(svc?.estimate, scopeWords(scope));
	return (
		<section aria-label="Grow" className="space-y-2.5" data-agent-grow>
			<Field label="Scope" htmlFor="agent-scope" hint={est || undefined}>
				<select id="agent-scope" value={key(scope)} disabled={busy} data-agent-scope
					onChange={(e) => { const c = choices.find((x) => key(x.scope) === e.target.value); if (c) void write(withScope(fb, { ...c.scope, ...(scope.types ? { types: scope.types } : {}) }), `Scope: ${c.words}`); }}
					className={fieldCls}>
					{choices.map((c) => <option key={key(c.scope)} value={key(c.scope)}>{c.words}</option>)}
					{!choices.some((c) => key(c.scope) === key(scope)) && <option value={key(scope)}>{scopeWords(scope)}</option>}
				</select>
			</Field>
			{types.length > 0 && (
				<fieldset className="space-y-1" data-agent-types>
					<legend className="text-meta font-medium text-ink-800">Question types <span className="font-normal text-ink-600">(none ticked = every type)</span></legend>
					<div className="flex flex-wrap gap-x-3 gap-y-1">
						{types.map((t) => {
							const ticked = !!scope.types?.includes(t);
							return (
								<label key={t} className="inline-flex items-center gap-1.5 text-caption text-ink-800">
									<input type="checkbox" checked={ticked} disabled={busy}
										onChange={() => { const next = ticked ? (scope.types ?? []).filter((x) => x !== t) : [...(scope.types ?? []), t]; void write(withScope(fb, { ...scope, types: next.length ? next : undefined }), next.length ? `Only ${next.join(", ")}` : "Every question type"); }} />
									{t}
								</label>
							);
						})}
					</div>
				</fieldset>
			)}
			{groups.length > 0 && (
				<fieldset className="space-y-1" data-agent-metrics>
					<legend className="text-meta font-medium text-ink-800">Numbers each run reports</legend>
					{groups.map((g) => (
						<label key={g.id} className="flex items-center gap-1.5 text-caption text-ink-800">
							<input type="checkbox" checked={on.has(g.id)} disabled={busy} onChange={() => void write(withGroup(fb, g, !on.has(g.id)), on.has(g.id) ? `No longer reports ${g.words.toLowerCase()}` : `Reports ${g.words.toLowerCase()}`)} />
							{g.words}
						</label>
					))}
				</fieldset>
			)}
		</section>
	);
}

/** The agent inside the workflow editor (its DAG's Agent node): the same fields; Save writes the agent at once
 *  (it is the app's, not this workflow's, so it isn't held for the workflow's own Save). */
export function AgentNodePanel({ app, agent, save, services }: { app: string; agent: AgentSpec; save: Save; services: ReturnType<typeof useMeasureServices> }) {
	const { texts, failed } = useAgentTexts(app, agent);
	const base = useMemo(() => (texts ? draftOf(agent, texts) : null), [agent, texts]);
	const [busy, setBusy] = useState<null | "save" | "try">(null);
	const models = modelChoices(agent.model, services.flatMap((x) => x.knobs.filter((k) => k.name === "model").flatMap((k) => k.values)));
	if (failed) return <p role="alert" className="text-caption text-brick-700">Couldn&apos;t read its prompt and cards: {failed}</p>;
	if (!base) return <div className="h-32 rounded-lg lumen-skeleton" role="status" aria-label="Reading the agent" />;
	const onSave = async (d: AgentDraft) => {
		setBusy("save");
		try { await save((t) => saveAgent(t, agent.id, base, d).yaml, agentSaveFiles(agent, base, d)); toast.success(`Saved ${d.title}`); }
		catch (e) { toast.error("Couldn't save the agent", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(null); }
	};
	return <AgentEditor agent={agent} base={base} models={models} busy={busy} onSave={(d) => void onSave(d)} />;
}

function Fold({ title, aside, open, onToggle, children, id }: { title: string; aside?: string; open: boolean; onToggle: () => void; children: React.ReactNode; id: string }) {
	return (
		<section className="border-t border-ink-100" data-agent-fold={id}>
			<button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-1.5 py-2 text-left text-caption font-medium text-ink-800 hover:text-ink-900">
				<ChevronRight className={cn("h-3.5 w-3.5 flex-shrink-0 text-ink-600 transition-transform", open && "rotate-90")} aria-hidden />
				<span>{title}</span>
				{aside && <span className="ml-auto truncate text-micro font-normal text-ink-600">{aside}</span>}
			</button>
			{open && <div className="pb-3">{children}</div>}
		</section>
	);
}

export default function AgentPanel({ app, wf, agentId, graph, save, reload, preset, onClose, onBack, backLabel, style }: {
	app: string; wf: SpecWorkflow; agentId: string; graph: AppGraph; save: Save; reload: () => void; preset?: string | null;
	onClose: () => void; onBack?: () => void; backLabel?: string; style?: React.CSSProperties;
}) {
	const agent = graph.spec.agents.find((a) => a.id === agentId);
	const { texts, failed } = useAgentTexts(app, agent);
	const services = useMeasureServices(app);
	const fb = agent ? agentMeasurement(wf.feedback, agent.id) : undefined;
	const svc = services.find((x) => x.ref === fb?.module || x.name === fb?.module);
	const models = modelChoices(agent?.model ?? "", svc?.knobs.find((k) => k.name === "model")?.values ?? []);
	const base = useMemo(() => (agent && texts ? draftOf(agent, texts) : null), [agent, texts]);
	const [busy, setBusy] = useState<null | "save" | "try">(null);
	const [tried, setTried] = useState<string | null>(preset ?? null);
	const [open, setOpen] = useState<Record<string, boolean>>({ edit: !preset, compare: !!preset, grow: false });
	const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
	if (!agent) {
		return (
			<PanelShell kicker="Agent" title={agentId} label={`Agent ${agentId}`} onClose={onClose} onBack={onBack} backLabel={backLabel} style={style}>
				<p className="px-3.5 py-3 text-caption text-ink-600">This app has no agent called {agentId} any more.</p>
			</PanelShell>
		);
	}
	const onSave = async (d: AgentDraft) => {
		if (!base) return;
		setBusy("save");
		try {
			await save((t) => saveAgent(t, agent.id, base, d).yaml, agentSaveFiles(agent, base, d));
			toast.success(`Saved ${d.title}`, { description: `Changed: ${agentChanges(base, d).join(", ")}. It stays ${agentTag(agent)} — a number moves only when a version is kept.` });
		} catch (e) { toast.error("Couldn't save the agent", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(null); }
	};
	const onTry = async (d: AgentDraft) => {
		if (!base) return;
		setBusy("try");
		try {
			const id = await tryAsVersion({ save, text: graph.text, agent, wf, base, draft: d });
			setTried(id);
			setOpen({ edit: false, compare: true, grow: false });
			toast.success(`Made ${versionTitleOf(id)}`, { description: "Compare it with the agent below." });
		} catch (e) { toast.error("Couldn't make the version", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(null); }
	};
	const scope = scopeWords(scopeOf(fb));
	const nVersions = agentVersions(graph.text, agent.id).filter((v) => v.id !== AGENT_BASELINE).length;
	return (
		<PanelShell kicker="Agent" title={agent.title} label={`Agent ${agent.title}`} onClose={onClose} onBack={onBack} backLabel={backLabel} style={style}
			sub={<span className="text-micro text-ink-600" data-agent-line>{agentLine(agent)}</span>}>
			<div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto px-3.5 py-1" data-agent-panel={agent.id}>
				<Fold id="edit" title="What it is" aside="model · prompt · cards" open={!!open.edit} onToggle={() => toggle("edit")}>
					{failed ? <p role="alert" className="text-caption text-brick-700">Couldn&apos;t read its prompt and cards: {failed}</p>
						: !base ? <div className="h-32 rounded-lg lumen-skeleton" role="status" aria-label="Reading the agent" />
						: <AgentEditor agent={agent} base={base} models={models} busy={busy} onSave={(d) => void onSave(d)} onTry={(d) => void onTry(d)} />}
				</Fold>
				<Fold id="compare" title="Compare and keep" aside={nVersions ? `${nVersions} version${nVersions === 1 ? "" : "s"}` : "no versions yet"} open={!!open.compare} onToggle={() => toggle("compare")}>
					<AgentCompare app={app} wf={wf} agent={agent} text={graph.text} sha={graph.sha} preset={tried} scope={scope} est={estimateLine(svc?.estimate, scope)} onKept={reload} />
				</Fold>
				{fb && (
					<Fold id="grow" title="Grow" aside={scope} open={!!open.grow} onToggle={() => toggle("grow")}>
						<AgentGrow app={app} wf={wf} fb={fb} save={save} />
					</Fold>
				)}
			</div>
		</PanelShell>
	);
}
