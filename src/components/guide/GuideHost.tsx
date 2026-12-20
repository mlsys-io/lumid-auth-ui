// GuideHost — the guide, at the top of the chat rail (2026-12-20, operator: "the guide rail can go top to the chatbox
// like in the running job panel, not another side panel").
//
// It is mounted once, in StudioShell, so its reads (the spec, progress, one runs read per window), its Spotlight and
// its fork confirm survive moving between the pages a guide spans: the app's map, a run, Experiments, Research
// Fleet, Account → Tokens. It draws in one of two places:
//   - the chat rail's guide slot (lib/rail-top), above Running: a section with the Running panel's heading, folded
//     to one line (progress and the current step) or open (the step card and the chapters, scrolling inside);
//   - a small bar when the page shows no chat rail (no rail there, or it is hidden): pressing it opens the page's
//     rail, or, on a page without one, unfolds the guide in place.
// Plan section 1b (the rail's contents); the docked side panel it replaces was #706.

import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Check, ChevronDown, ChevronUp, Circle, X } from "lucide-react";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { APP_FORKED_EVENT } from "@/lib/app-fork";
import { useIsNarrow } from "@/hooks/useIsNarrow";
import { GUIDE_OPEN_CHAT, GUIDE_STEP_ASIDE, useGuideSlot, useRailPresent } from "@/lib/rail-top";
import { LUMID_101_YAML } from "@/lib/guide-fixture";
import { ONBOARDING_APP, latestRunOf, positionWords, targetRoute, type AnchorScope, type GuideStep, type GuideTarget, type StepState } from "@/lib/guide";
import { runRowHref } from "@/lib/run-routes";
import { cn } from "@/lib/utils";
import StepCard from "./StepCard";
import Spotlight, { findAnchor } from "./Spotlight";
import { setGuideFolded, setGuideOpen, stopGuide, useActiveGuide, useGuide, useGuideFolded } from "./useGuide";

// The same confirm as the app header's "Make my own copy" (own-copy's Do it for me opens it; nothing is copied
// until the person confirms there).
const ForkAppDialog = lazy(() => import("@/components/claude-code/ForkAppDialog"));


function ProgressRing({ done, total, size = 26 }: { done: number; total: number; size?: number }) {
	const r = size / 2 - 3;
	const c = 2 * Math.PI * r;
	const frac = total ? done / total : 0;
	return (
		<svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${done} of ${total} steps done`} className="flex-shrink-0">
			<circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--g-ring-track)" strokeWidth={3} />
			<circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--g-done)" strokeWidth={3} strokeLinecap="round"
				strokeDasharray={c} strokeDashoffset={c * (1 - frac)} transform={`rotate(-90 ${size / 2} ${size / 2})`}
				style={{ transition: "stroke-dashoffset 400ms cubic-bezier(0.22, 1, 0.36, 1)" }} />
			{size > 30 && (
				<text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={size > 36 ? 11 : 9} fontWeight={600} fill="var(--g-ink)">
					{Math.round(frac * 100)}%
				</text>
			)}
		</svg>
	);
}

function StepIcon({ s, current }: { s: StepState; current: boolean }) {
	if (s.done) return <span className="guide-tick flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-[color:var(--g-done)]"><Check aria-hidden className="h-2.5 w-2.5 text-[color:var(--g-card)]" strokeWidth={3} /></span>;
	if (current) return <span aria-hidden className="relative flex h-4 w-4 flex-shrink-0 items-center justify-center"><span className="absolute h-4 w-4 rounded-full border-2 border-[color:var(--g-live)]" /><span className="h-1.5 w-1.5 rounded-full bg-[color:var(--g-live)] animate-lumen-breathe" /></span>;
	return <Circle aria-hidden className="h-4 w-4 flex-shrink-0 text-[color:var(--g-line)]" />;
}

export default function GuideHost() {
	const active = useActiveGuide();
	// A hidden rail reads nothing: no polling while the guide is folded away.
	const g = useGuide(active?.open ? active : null, LUMID_101_YAML);
	const isNarrow = useIsNarrow(1024);
	const navigate = useNavigate();
	const location = useLocation();
	const [viewId, setViewId] = useState<string | null>(null);
	const [openChapters, setOpenChapters] = useState<Record<string, boolean>>({});
	const [spot, setSpot] = useState<{ target: GuideTarget; scope: AnchorScope; note: string } | null>(null);
	const [missing, setMissing] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const slot = useGuideSlot();
	const railPresent = useRailPresent();
	const folded = useGuideFolded();
	// The bar (no rail on screen) unfolds in place only on a page without a rail; with one, it opens the rail.
	const [barOpen, setBarOpen] = useState(false);
	useEffect(() => { if (slot) setBarOpen(false); }, [slot]);
	const [forkOpen, setForkOpen] = useState(false);

	const status = g.status;
	const view: StepState | null = useMemo(() => {
		if (!status) return null;
		return (viewId && status.steps.find((s) => s.step.id === viewId)) || status.current || status.steps[status.steps.length - 1] || null;
	}, [status, viewId]);

	const show = useCallback((step: GuideStep) => {
		// A show with only a page has nothing to ring: the card links to the page instead.
		if (!active || !step.show?.target) return;
		const t = step.show.target;
		const scope: AnchorScope = { workflow: step.show.workflow, stage: step.show.stage };
		setMissing(null);
		// The unfolded bar can cover the control; on a phone the rail covers the page. Step aside so the ring shows.
		setBarOpen(false);
		if (isNarrow) window.dispatchEvent(new CustomEvent(GUIDE_STEP_ASIDE));
		const note = step.say.split(/(?<=[.!?])\s/)[0];
		let route: string | null = null;
		const wf = step.show.workflow;
		if ((t === "run.why" || t === "run.result") && wf) {
			// The Why button and the answer live on ONE run's panel: open the workflow's newest run (succeeded
			// first). With no run yet, its workflow panel, where the rail then says the control isn't there yet.
			const r = latestRunOf(g.live, wf);
			route = r?.id ? runRowHref(r.id) : targetRoute(t, { app: active.app, workflow: wf });
		} else if (t === "experiments.verdict" && step.show.experiment) {
			// The answer is drawn only on its experiment's own page (?exp=…); another experiment's answer on
			// screen is not this one. Already there (perhaps with a version open): stay.
			const exp = step.show.experiment;
			const onIt = new URLSearchParams(location.search).get("exp") === exp && findAnchor(t, scope);
			if (!onIt) route = targetRoute(t, { app: active.app, experiment: exp });
		} else if (!findAnchor(t, scope)) {
			route = targetRoute(t, { app: active.app, workflow: wf });
		}
		const here = location.pathname + location.search;
		if (route && route !== here) navigate(route);
		setSpot({ target: t, scope, note });
	}, [active, g.live, isNarrow, location.pathname, location.search, navigate]);

	const doIt = useCallback(async (step: GuideStep) => {
		if (!active || !step.do) return;
		setBusy(step.id);
		try {
			if (step.do.install) {
				const slug = active.slug || (active.app === ONBOARDING_APP.appName ? ONBOARDING_APP.slug : "");
				if (!slug) { toast.error("This guide doesn't say where to install the app from. Install it from the Library."); return; }
				const { intent_id } = await me.installApp(slug, "local");
				toast.message("Installing… it usually takes under a minute.");
				await waitForIntent(intent_id, { timeoutMs: 120_000 });
				toast.success("Installed");
				// Who owns it is known only now: the app header's "Make my own copy" asks again (hooks/useAppGit).
				window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps"], app: active.app } }));
				g.refresh();
			} else if (step.do.fork) {
				if (isNarrow) { setBarOpen(false); window.dispatchEvent(new CustomEvent(GUIDE_STEP_ASIDE)); }
				setForkOpen(true);
			} else if (step.do.run) {
				await me.runLoopNow(active.app, step.do.run, step.do.inputs);
				toast.success("Started. Watch the boxes light up.");
				navigate(`/studio/apps/${encodeURIComponent(active.app)}?wf=${encodeURIComponent(step.do.run)}`);
				g.refresh();
			} else if (step.do.open) {
				const route = targetRoute(step.do.open, { app: active.app });
				if (route) navigate(route);
				setSpot({ target: step.do.open, scope: {}, note: step.say.split(/(?<=[.!?])\s/)[0] });
			}
		} catch (e) {
			toast.error(e instanceof MeApiError ? e.message : `Couldn't do it: ${(e as Error)?.message || e}`);
		} finally { setBusy(null); }
	}, [active, g, isNarrow, navigate]);

	// A copy made (from the header or from here) is the person's own press: tick the step that asks for it. Its
	// done_when is manual, so nothing else ever ticks it.
	const { guide, status: gStatus, tick } = g;
	useEffect(() => {
		if (!active || !guide) return;
		const onForked = (e: Event) => {
			if ((e as CustomEvent<{ app?: string }>).detail?.app !== active.app) return;
			for (const s of gStatus?.steps ?? []) if (s.step.do?.fork && !s.done) tick(s.step.id, true, "ui");
		};
		window.addEventListener(APP_FORKED_EVENT, onForked);
		return () => window.removeEventListener(APP_FORKED_EVENT, onForked);
	}, [active, guide, gStatus, tick]);

	if (!active || !active.open) return null;

	const chapterOf = (s: StepState) => g.guide?.chapters[s.chapter];
	// One line, like Running's heading: the ring, where you are, and the step you are on.
	const position = g.guide ? positionWords(g.guide, status?.current ?? null) : "Guide";
	const stepTitle = view?.step.title ?? g.guide?.title ?? "Loading the guide…";
	const heading = (
		<span className="flex min-w-0 flex-1 items-center gap-2">
			<ProgressRing done={status?.done ?? 0} total={status?.total ?? 0} size={26} />
			<span className="min-w-0 flex-1 truncate text-caption">
				<span className="font-medium text-[color:var(--g-ink)]" data-guide-position>{position}</span>
				<span className="text-[color:var(--g-ink-3)]"> · </span>
				<span className="text-[color:var(--g-ink-2)]" data-guide-heading-step>{stepTitle}</span>
			</span>
		</span>
	);
	const hideButton = (
		<button type="button" onClick={() => setGuideOpen(false)} aria-label="Hide the guide" title="Hide the guide (Resume guide brings it back)"
			className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-[color:var(--g-ink-3)] hover:bg-[color:var(--g-chip)] hover:text-[color:var(--g-ink)]">
			<X aria-hidden className="h-3.5 w-3.5" />
		</button>
	);

	const body = (
		<div className="space-y-3">
			{g.specError && !g.guide && (
				<p role="alert" className="rounded-lg border border-[color:var(--g-line)] bg-[color:var(--g-card)] px-3 py-2 text-caption text-[color:var(--g-ink-2)]">{g.specError}</p>
			)}
			{!g.guide && !g.specError && <div className="h-40 rounded-xl lumen-skeleton" role="status" aria-label="Loading the guide" />}
			{missing && (
				<p role="status" className="rounded-lg bg-[color:var(--g-chip)] px-3 py-2 text-caption text-[color:var(--g-ink-2)]" data-guide-missing>{missing}</p>
			)}
			{g.guide && view && (
				<StepCard app={active.app} state={view} chapterTitle={chapterOf(view)?.title ?? ""} busy={busy === view.step.id}
					running={!!(view.step.do?.run && g.running(view.step.do.run)) || !!(view.step.show?.workflow && g.running(view.step.show.workflow))}
					onShow={view.step.show?.target ? () => show(view.step) : undefined}
					onDo={view.step.do ? () => void doIt(view.step) : undefined}
					onTick={(done) => g.tick(view.step.id, done, "ui")} />
			)}
			{g.guide && status && (
				<nav aria-label="Chapters" className="space-y-1">
					{g.guide.chapters.map((c, ci) => {
						const ch = status.chapters[ci];
						const mine = status.steps.filter((s) => s.chapter === ci);
						const holds = view?.chapter === ci;
						const expanded = openChapters[c.id] ?? holds;
						return (
							<div key={c.id} data-guide-chapter={c.id}>
								<button type="button" aria-expanded={expanded} onClick={() => setOpenChapters((o) => ({ ...o, [c.id]: !expanded }))}
									className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-[color:var(--g-chip)]">
									<span className={cn("flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-micro font-semibold",
										ch.done === ch.total ? "bg-[color:var(--g-done)] text-[color:var(--g-card)]" : "bg-[color:var(--g-chip)] text-[color:var(--g-ink-2)]")}>
										{ch.done === ch.total ? <Check aria-hidden className="h-3 w-3" strokeWidth={3} /> : ci + 1}
									</span>
									<span className={cn("min-w-0 flex-1 truncate text-meta", holds ? "font-semibold text-[color:var(--g-ink)]" : "text-[color:var(--g-ink-2)]")}>{c.title}</span>
									<span className="text-micro tabular-nums text-[color:var(--g-ink-3)]">{ch.done}/{ch.total}{c.minutes ? ` · ${c.minutes} min` : ""}</span>
									<ChevronDown aria-hidden className={cn("h-3.5 w-3.5 text-[color:var(--g-ink-3)] transition-transform", expanded && "rotate-180")} />
								</button>
								{expanded && (
									<ul className="mb-1 ml-[1.05rem] space-y-0.5 border-l border-[color:var(--g-line)] pl-2.5">
										{mine.map((s) => {
											const isCur = status.current?.step.id === s.step.id;
											const sel = view?.step.id === s.step.id;
											return (
												<li key={s.step.id}>
													<button type="button" onClick={() => setViewId(s.step.id)} aria-current={sel ? "step" : undefined} data-guide-item={s.step.id}
														className={cn("flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-caption",
															sel ? "bg-[color:var(--g-chip)] text-[color:var(--g-ink)]" : "text-[color:var(--g-ink-2)] hover:bg-[color:var(--g-chip)]",
															s.done && !sel && "text-[color:var(--g-ink-3)]")}>
														<StepIcon s={s} current={isCur} />
														<span className={cn("min-w-0 flex-1 truncate", isCur && "font-medium")}>{s.step.title}</span>
													</button>
												</li>
											);
										})}
									</ul>
								)}
							</div>
						);
					})}
				</nav>
			)}
			<div className="space-y-1 border-t border-[color:var(--g-line)] pt-2 text-micro leading-snug text-[color:var(--g-ink-3)]">
				<p data-guide-store={g.store}>
					{g.store === "account" ? "Your progress is saved to your account, so Claude Code sees the same steps." : "Your progress is kept on this device for now: lum.id doesn't store guide progress yet."}
				</p>
				{g.specSource === "builtin" && <p data-guide-builtin>Showing Studio&apos;s copy of this guide: the app&apos;s own guide file couldn&apos;t be read.</p>}
				<button type="button" onClick={() => { stopGuide(); toast.message("Guide ended. Start it again from Get started."); }}
					className="font-medium text-[color:var(--g-ink-3)] underline-offset-2 hover:text-[color:var(--g-ink)] hover:underline">
					End the guide
				</button>
			</div>
		</div>
	);

	const forkDialog = forkOpen && <Suspense fallback={null}><ForkAppDialog app={active.app} onClose={() => setForkOpen(false)} /></Suspense>;

	const spotlight = spot && (
		<Spotlight key={spot.target + (spot.scope.workflow ?? "") + (spot.scope.stage ?? "") + location.pathname} target={spot.target} scope={spot.scope} note={spot.note}
			onClose={() => setSpot(null)}
			onMissing={() => { setSpot(null); setMissing("That control isn't on this page yet. It shows up once the step before it is done, or on the app's page."); }} />
	);

	// In the chat rail: a section of its top stack, first, with Running's heading (chevron, then the line).
	if (slot) {
		return (
			<>
				{createPortal(
					<section data-guide-rail="chat" data-folded={folded ? "1" : "0"} aria-label="Guide"
						className={cn("guide-surface guide-in-rail flex min-h-0 flex-col", !folded && "max-h-[46dvh] pb-3")}>
						<div className="flex items-center gap-1">
							<button type="button" onClick={() => setGuideFolded(!folded)} aria-expanded={!folded} data-guide-fold
								title={folded ? "Show the guide's step" : "Fold the guide to one line"}
								className="-ml-0.5 flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-0.5 py-1 text-left hover:bg-[color:var(--g-chip)]">
								<ChevronDown aria-hidden className={cn("h-3 w-3 flex-shrink-0 text-ink-600 transition-transform duration-150", folded && "-rotate-90")} />
								{heading}
							</button>
							{hideButton}
						</div>
						{!folded && <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5 animate-lumen-unfold">{body}</div>}
					</section>,
					slot,
				)}
				{spotlight}
				{forkDialog}
			</>
		);
	}

	// No chat rail on screen: a small bar (bottom right; a full-width strip on a phone). On a page with a rail it
	// opens the rail, where the guide lives; on a page without one it unfolds the guide in place.
	const pressBar = () => {
		if (railPresent) { setGuideFolded(false); window.dispatchEvent(new CustomEvent(GUIDE_OPEN_CHAT)); }
		else setBarOpen((v) => !v);
	};
	return (
		<>
			{barOpen && isNarrow && <div aria-hidden onClick={() => setBarOpen(false)} className="fixed inset-0 z-[60]" style={{ background: "rgb(21 17 11 / 0.32)" }} />}
			<div data-guide-rail="bar" data-open={barOpen ? "1" : "0"} role="complementary" aria-label="Guide"
				className={cn("guide-surface guide-sheet fixed z-[61] flex flex-col border border-[color:var(--g-line)] bg-[color:var(--g-bg)] shadow-e3",
					isNarrow ? "inset-x-0 bottom-0 max-h-[78vh] rounded-t-2xl border-x-0 border-b-0" : "bottom-4 right-4 max-h-[70vh] w-[360px] rounded-xl",
					barOpen && "max-h-[78vh]")}
				style={isNarrow ? { paddingBottom: "env(safe-area-inset-bottom, 0px)" } : undefined}>
				<div className="flex items-center gap-1 px-3 py-2">
					<button type="button" onClick={pressBar} aria-expanded={railPresent ? undefined : barOpen}
						aria-label={railPresent ? "Open the guide in the chat panel" : barOpen ? "Fold the guide" : "Open the guide"}
						className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
						{heading}
						{!railPresent && (barOpen ? <ChevronDown aria-hidden className="h-4 w-4 flex-shrink-0 text-[color:var(--g-ink-3)]" /> : <ChevronUp aria-hidden className="h-4 w-4 flex-shrink-0 text-[color:var(--g-ink-3)]" />)}
					</button>
					{hideButton}
				</div>
				{barOpen && <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">{body}</div>}
			</div>
			{spotlight}
			{forkDialog}
		</>
	);
}
