// RunQuestions — a run's graded questions on its panel (Round 12, 2026-12-14; contract C3), and Propose a fix (C5).
//
//   Questions                               36 questions · 8 cases · 53% on average
//   Judged by claude-sonnet-4-6 · judge 3f9a1c · $0.80 · 41k tokens
//   ▸ 12 questions stopped short of listing every relevant sub-item → Propose a fix   ← ONE next step
//   What repeats   missed the profit equation · 3 questions · 2 cases   [Propose a fix]
//   Each question  case 1 · question 2 · Quantitative   0% · missed 2 key points   ▸ reason, answer
//
// Any measurement that returns `items` gets this; the words are lib/run-items (tested), and nothing here knows any
// one app. Holdout questions show their scores and counts only.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { me } from "@/api/me";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";
import { liveMeasureClient } from "@/components/modules/TryModuleSheet";
import { useAgentTexts, tryAsVersion } from "@/components/research/AgentPanel";
import { useAppGraph } from "@/hooks/useAppGraph";
import { useMeasureServices } from "@/hooks/useMeasureServices";
import { setFeedback, type AgentSpec, type SpecWorkflow } from "@/lib/app-spec";
import { agentMeasurement, agentVersions, draftOf, fixerFor, resolvedAgent, workflowAgents } from "@/lib/agent-spec";
import { asProposedFix, costLine, fixHeading, fixVersionId, fixVersionTitle, lineDiff, type ProposedFix } from "@/lib/agent-loop";
import { scopeOf, scopeWords, widerScope, withScope } from "@/lib/agent-grow";
import { asRunItems, isHoldout, itemLine, itemPlace, itemTone, itemsSummary, judgeWords, keypointRows, nextStep, patternCounts, sortedItems, sortedPatterns, typeWords, type RunItems, type RunPattern } from "@/lib/run-items";
import { runModuleOnce, type TryPhase } from "@/lib/modules";
import { plainCause } from "@/lib/activity";
import { cn } from "@/lib/utils";

const TONE: Record<ReturnType<typeof itemTone>, string> = {
	full: "bg-gold-600", partial: "bg-ember-500", miss: "bg-brick-600", error: "border border-ink-400 bg-card",
};

export default function RunQuestions({ app, loop, ts, onOpenAgent }: {
	app: string; loop: string; ts: string;
	/** Open the agent's panel, a version picked for Compare. */
	onOpenAgent?: (agent: string, version?: string) => void;
}) {
	const [r, setR] = useState<RunItems | null | false>(null);
	useEffect(() => {
		let on = true;
		setR(null);
		me.runItems(app, loop, ts).then((x) => { if (on) setR(asRunItems(x) ?? false); }).catch(() => { if (on) setR(false); });
		return () => { on = false; };
	}, [app, loop, ts]);
	const { graph, save } = useAppGraph(app);
	const services = useMeasureServices(app, r !== false && r !== null);
	const wf = graph?.spec.workflows.find((w) => w.id === loop);
	const agent = wf ? graph?.spec.agents.find((a) => workflowAgents(wf).includes(a.id)) : undefined;
	const fb = wf ? (agent ? agentMeasurement(wf.feedback, agent.id) : wf.feedback.find((f) => f.module)) : undefined;
	const svc = services.find((x) => x.ref === fb?.module || x.name === fb?.module);
	const fixer = agent ? fixerFor(fb?.module, services.map((x) => x.name)) : null;
	const wider = fb ? widerScope(scopeOf(fb), svc) : null;
	const [proposing, setProposing] = useState<RunPattern | null>(null);
	const [openItem, setOpenItem] = useState<string | null>(null);
	const [widening, setWidening] = useState(false);
	if (r === null) return <p className="text-micro text-ink-600" role="status" data-questions="reading">Reading its questions…</p>;
	if (r === false) return null;
	const patterns = sortedPatterns(r.patterns);
	const next = nextStep(r, { canPropose: !!fixer, canWiden: !!wider });
	const nextPattern = patterns.find((p) => p.id === next.pattern) ?? patterns[0];
	const widen = async () => {
		if (!wf || !fb || !wider) return;
		setWidening(true);
		try {
			await save((t) => setFeedback(t, wf.id, wf.feedback.map((f) => (f.step === fb.step ? withScope(f, wider) : f))));
			toast.success(`Scope: ${scopeWords(wider)}`, { description: "Press Run again to measure it on more questions." });
		} catch (e) { toast.error("Couldn't widen it", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setWidening(false); }
	};
	const cost = costLine(r.usage ?? null);
	const judge = judgeWords(r.judge, r.items);
	return (
		<section aria-label="Questions" className="space-y-2.5 border-t border-ink-100 pt-2.5" data-questions={r.items.length}>
			<div className="space-y-0.5">
				<div className="flex items-baseline gap-2">
					<h3 className="eyebrow">Questions</h3>
					<span className="ml-auto text-micro text-ink-700" data-questions-summary>{itemsSummary(r)}</span>
				</div>
				{(judge || cost) && <p className="text-micro text-ink-600" data-questions-judge>{[judge, cost].filter(Boolean).join(" · ")}</p>}
			</div>
			{r.warnings?.map((w) => (
				<p key={w} role="alert" className="flex items-start gap-1.5 rounded-lg border border-ember-200 bg-ember-50/50 px-2.5 py-1.5 text-caption text-ember-800" data-questions-warning>
					<TriangleAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />{w}
				</p>
			))}
			{/* ONE next step, always. */}
			<div className="flex items-center gap-2 rounded-lg border border-gold-200 bg-gold-50/50 px-2.5 py-1.5" data-next-step={next.action ?? "none"}>
				<ArrowRight className="h-3.5 w-3.5 flex-shrink-0 text-gold-700" aria-hidden />
				<p className="min-w-0 flex-1 text-caption text-ink-900">{next.text}</p>
				{next.action === "propose" && nextPattern && (
					<button type="button" onClick={() => setProposing(nextPattern)} data-next-propose
						className="flex-shrink-0 rounded-lg bg-gold-700 px-2 py-1 text-micro font-medium text-white hover:bg-gold-800">Propose a fix</button>
				)}
				{next.action === "widen" && wider && (
					<button type="button" onClick={() => void widen()} disabled={widening} data-next-widen
						className="flex-shrink-0 rounded-lg bg-gold-700 px-2 py-1 text-micro font-medium text-white hover:bg-gold-800 disabled:opacity-50">
						{widening ? <Loader2 className="h-3 w-3 animate-spin" /> : null}{scopeWords(wider).split(" — ")[0]}
					</button>
				)}
			</div>
			{patterns.length > 0 && (
				<div className="space-y-1" data-patterns>
					<h4 className="text-caption font-medium text-ink-800">What repeats</h4>
					<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
						{patterns.map((p) => (
							<li key={p.id} className="flex items-center gap-2 px-2.5 py-1.5" data-pattern={p.id}>
								<div className="min-w-0 flex-1">
									<p className="text-caption text-ink-900">{p.words.charAt(0).toUpperCase() + p.words.slice(1)}</p>
									<p className="text-micro text-ink-600">{patternCounts(p)}{p.card ? ` · card ${p.card}` : ""}</p>
								</div>
								{fixer && (
									<button type="button" onClick={() => setProposing(p)} data-propose={p.id}
										className="inline-flex flex-shrink-0 items-center gap-1 rounded-lg border border-ink-200 bg-card px-2 py-0.5 text-micro text-ink-800 hover:bg-ink-50"><Sparkles className="h-3 w-3" />Propose a fix</button>
								)}
							</li>
						))}
					</ul>
				</div>
			)}
			<div className="space-y-1" data-items>
				<h4 className="text-caption font-medium text-ink-800">Each question</h4>
				<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
					{sortedItems(r.items).map((it) => {
						const hold = isHoldout(it);
						const open = openItem === it.id;
						const rows = keypointRows(it);
						return (
							<li key={it.id} data-item={it.id} data-holdout={hold ? "1" : undefined}>
								<button type="button" onClick={() => setOpenItem(open ? null : it.id)} aria-expanded={open}
									className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left hover:bg-ink-50">
									<span className={cn("mt-1 h-2 w-2 flex-shrink-0 rounded-full", TONE[itemTone(it)])} aria-hidden />
									<span className="min-w-0 flex-1">
										<span className="block truncate text-caption text-ink-900">{it.question ?? itemPlace(it)}{it.type ? <span className="text-ink-600"> · {typeWords(it.type)}</span> : null}{hold ? <span className="text-ink-600"> · holdout</span> : null}</span>
										<span className="block text-micro text-ink-700">{itemLine(it)}</span>
									</span>
									<ChevronRight className={cn("mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600 transition-transform", open && "rotate-90")} aria-hidden />
								</button>
								{open && (
									<div className="space-y-1.5 px-2.5 pb-2 pl-6 text-caption" data-item-detail>
										{rows.map((row) => (
											<p key={row.label} className="text-ink-800"><span className="font-medium">{row.label}:</span> {row.items.join("; ")}</p>
										))}
										{it.reason && <p className="text-ink-700"><span className="font-medium text-ink-800">The judge:</span> {it.reason}</p>}
										{it.answer && (
											<details className="rounded-md border border-ink-100 bg-ink-50/60 px-2 py-1">
												<summary className="cursor-pointer text-micro font-medium text-ink-700">The answer</summary>
												<p className="mt-1 whitespace-pre-wrap text-caption text-ink-800">{it.answer}</p>
											</details>
										)}
										{hold && <p className="text-micro text-ink-600">A holdout question: its text and answer stay with the service; only its score comes back.</p>}
										{it.judge && <p className="text-micro text-ink-600">Judged by {it.judge}{it.cost_usd != null ? ` · ${costLine({ cost_usd: it.cost_usd, tokens_in: it.tokens_in, tokens_out: it.tokens_out })}` : ""}</p>}
									</div>
								)}
							</li>
						);
					})}
				</ul>
			</div>
			{proposing && agent && wf && graph && fixer && (
				<ProposeFix app={app} wf={wf} agent={agent} fixer={fixer} pattern={proposing} items={r.items.filter((it) => proposing.items.includes(it.id)).slice(0, 6)}
					text={graph.text} save={save} onClose={() => setProposing(null)}
					onTried={(v) => { setProposing(null); onOpenAgent?.(agent.id, v); }} />
			)}
		</section>
	);
}

/** Propose a fix (C5): the app's fixer drafts a card from a pattern and its evidence; the person sees the change as a
 *  diff with why and what it cost, then tries it as a version. Never adopted on its own. */
export function ProposeFix({ app, wf, agent, fixer, pattern, items, text, save, onClose, onTried }: {
	app: string; wf: SpecWorkflow; agent: AgentSpec; fixer: string; pattern: RunPattern; items: RunItems["items"];
	text: string; save: (edit: (t: string) => string, files?: Array<{ path: string; content: string }>) => Promise<unknown>;
	onClose: () => void; onTried: (version: string) => void;
}) {
	const { texts } = useAgentTexts(app, agent);
	const [phase, setPhase] = useState<TryPhase | null>(null);
	const [busy, setBusy] = useState(false);
	const live = useRef(true);
	useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
	useEffect(() => {
		if (!texts || phase) return;
		void runModuleOnce(liveMeasureClient, {
			instrument: fixer, app, workflow: wf.id,
			inputs: { agent: resolvedAgent(agent, texts), pattern: { id: pattern.id, words: pattern.words, card: pattern.card ?? null, items: pattern.items }, items },
		}, (p) => { if (live.current) setPhase(p); }, { cancelled: () => !live.current });
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [texts]);
	const fix: ProposedFix | null = phase?.phase === "done" ? asProposedFix(phase.output) : null;
	const diff = useMemo(() => (fix ? lineDiff(fix.previous, fix.text) : []), [fix]);
	const tryIt = async () => {
		if (!fix || !texts) return;
		setBusy(true);
		try {
			const base = draftOf(agent, texts);
			const has = base.cards.some((c) => c.name === fix.card);
			const draft = { ...base, cards: has ? base.cards.map((c) => (c.name === fix.card ? { ...c, text: fix.text } : c)) : [...base.cards, { name: fix.card, text: fix.text }] };
			const id = await tryAsVersion({ save, text, agent, wf, base, draft, id: fixVersionId(pattern.words, agentVersions(text, agent.id).map((v) => v.id)), title: fixVersionTitle(fix), about: fix.why || pattern.words });
			toast.success(`Made the version “${fixVersionTitle(fix)}”`, { description: "Compare it with the agent next." });
			onTried(id);
		} catch (e) { toast.error("Couldn't make the version", { description: plainCause(String((e as Error)?.message ?? e)) }); }
		finally { setBusy(false); }
	};
	const failed = phase?.phase === "failed" || phase?.phase === "not_run" || phase?.phase === "slow" ? phase.words : phase?.phase === "done" && !fix ? "The fixer answered without a card to try." : null;
	return (
		<FormDialog title="Propose a fix" size="lg" busy={busy} onClose={onClose} label="Propose a fix"
			description={<>For “{pattern.words}” ({patternCounts(pattern)}). A draft to look at — nothing changes until you try it as a version and keep it.</>}
			footer={<FormFooter onCancel={onClose} action="Try it as a version" busyAction="Making the version…" busy={busy} actionDisabled={!fix} onAction={() => void tryIt()}
				error={failed} note={fix && phase?.phase === "done" ? `Drafting it cost ${phase.usage || "nothing"}.` : undefined} />}>
			{!fix && !failed && (
				<p className="flex items-center gap-2 text-caption text-ink-700" role="status" data-propose-phase={phase?.phase ?? "reading"}>
					<Loader2 className="h-3.5 w-3.5 animate-spin" />{phase && "words" in phase ? phase.words : "Reading the agent's cards…"}
				</p>
			)}
			{fix && (
				<div className="space-y-2.5" data-proposed-fix={fix.card}>
					<h3 className="text-title font-medium text-ink-900">{fixHeading(fix)}</h3>
					{fix.why && <p className="text-caption text-ink-800"><span className="font-medium">Why:</span> {fix.why}</p>}
					<pre className="max-h-72 overflow-auto rounded-lg border border-ink-200 bg-ink-50/60 p-2 font-mono text-caption leading-relaxed" data-fix-diff>
						{diff.map((l, i) => l.kind === "fold"
							? <div key={i} className="text-ink-600">… {l.n} unchanged line{l.n === 1 ? "" : "s"}</div>
							: <div key={i} className={cn("whitespace-pre-wrap", l.kind === "add" ? "bg-gold-100 text-ink-900" : l.kind === "del" ? "bg-brick-50 text-brick-800 line-through" : "text-ink-700")}>{l.kind === "add" ? "+ " : l.kind === "del" ? "− " : "  "}{l.text}</div>)}
					</pre>
					{fix.based_on?.evidence?.length ? <p className="text-micro text-ink-600">Based on {fix.based_on.evidence.length} question{fix.based_on.evidence.length === 1 ? "" : "s"}: {fix.based_on.evidence.join(", ")}</p> : null}
					{fix.warnings.map((w) => <p key={w} role="alert" className="text-caption text-ember-800">{w}</p>)}
				</div>
			)}
		</FormDialog>
	);
}
