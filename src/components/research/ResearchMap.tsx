// ResearchMap — the app home's answer to "what is this app exploring, what
// came from what, and what should it try next?"
//
// A tree in 3D (Space3D, layout in lib/space3d.ts + lib/research-tree.ts;
// 2026-11-29 the rotating rings became a tree on a table): the app on the
// left, then its workflows, their experiments and versions in columns to the
// right, each floating over its shadow; suggestions dashed beside what they
// extend. It never turns on its own; clicking a dot glides to its path, dims
// the rest and opens its story in the panel.
//
// Novix's look and motion (their exploration space, rebuilt — not copied),
// Lumid's clarity: readable cards with a status in words, no modes, no
// counters. Wording lives in lib/research-map.ts. Phones get a list.

import { startView, saveView, addressOf, loadBy, saveBy, type MapBy, type MapView, type MapShow, type KV } from "@/lib/map-view";
import ClaudeCodeButton from "@/components/claude-code/ClaudeCodeButton";
import { refForExperiment } from "@/lib/claude-code";
import { useAfterGlide } from "@/hooks/useAfterGlide";
import { skipKind } from "@/lib/run-skip";
import { WORKFLOW_DRAFT_EVENT, holdWorkflowDraft, type ChatWorkflowDraft } from "@/lib/draft-bus";
import { Fragment, lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronDown, ChevronRight, FlaskConical, FolderGit2, Loader2, Maximize2, MessagesSquare, Minimize2, Plus, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useCollapse } from "@/hooks/useCollapse";
import { openNewWorkflow, useEditWorkflowRequests, useNewWorkflowParam, useNewWorkflowRequests, type EditTab } from "@/components/research/new-workflow";
import apiClient from "@/api/client";
import { me, type MeCycleListItem, type MeExperiment } from "@/api/me";
import EvolutionChart, { type EvoSeries } from "@/components/research/EvolutionChart";
import BestScoreChart from "@/components/research/BestScoreChart";
import VersionChain from "@/components/research/VersionChain";
import { buildEvolution, meansByStep, seriesFromRows, type TieBreaker } from "@/lib/evolution";
import { gateLine } from "@/lib/evolution-axis";
import ApprovalCard, { readNotNow, writeNotNow } from "@/components/research/ApprovalCard";
import ResearchDashboard from "@/components/research/ResearchDashboard";
import { useIsNarrow } from "@/hooks/useIsNarrow";
import { createPortal } from "react-dom";
import { usePortalTarget } from "@/hooks/usePortalTarget";
import { useGuideSheetTop, useRailTopVisible } from "@/lib/rail-top";
import { RAIL_GOAL_ID, RAIL_SUMMARY_ID } from "@/components/rail/RailSection";
import RailGoalBest from "@/components/rail/RailGoalBest";
import { bestResult, failingWorkflows, railGoalBest, workflowTagLines } from "@/lib/research-dashboard";
import ResearchTable from "@/components/research/ResearchTable";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { compareHref, runPath } from "@/lib/run-routes";
import { TaxonomyHelp } from "@/components/research/MapHelp";
import { Segmented } from "@/components/ui/segmented";
import { useWorkflowColors, WF_SWATCHES, type WfSwatch } from "@/hooks/useWorkflowColors";
import { branchShades, experimentShadeSlots } from "@/lib/goal-landscape";
import { useStageHeight } from "@/components/research/stage-height";
import EmptyResearchSpace from "@/components/research/EmptyResearchSpace";
import Space3D from "@/components/research/Space3D";
import RunVersions from "@/components/research/RunVersions";
import EvidenceGrid from "@/components/research/EvidenceGrid";
import PairedDelta from "@/components/research/PairedDelta";
import AddVersions, { AddVersionsBody } from "@/components/research/AddVersions";
import ExperimentSpend, { useExperimentRows } from "@/components/research/ExperimentSpend";
import { warmExperiment } from "@/hooks/useExperimentRows";
import { usePanelEnter } from "@/hooks/usePanelEnter";
import HoldoutLine from "@/components/research/HoldoutLine";
import { cellWords, evidenceOf, versionProgress, experimentSteps, limitsOf } from "@/lib/evidence";
import WorkflowPanel, { NodePanel, CompareView, RunsView, useCycles, wfLabel, type CompareSide, type PanelView } from "@/components/research/WorkflowPanel";
import TrySetups from "@/components/research/TrySetups";
import { useAppGraph } from "@/hooks/useAppGraph";
import { useAppWords } from "@/hooks/useAppWords";
import { useAppWork, useCloudSession, useTerminals, useTrackedExperiments } from "@/hooks/useTerminals";
import { useMinute } from "@/hooks/useMinute";
import { asOfWords, cloudLine, cloudOn, terminalLine, terminalsByExperiment, workLine } from "@/lib/terminals";
import NowStrip from "@/components/research/NowStrip";
import WakeUp from "@/components/research/WakeUp";
import RepoPanel from "@/components/research/RepoPanel";
import { useRepos } from "@/hooks/useRepos";
import { openPRs, repoLine, reposOfWork, type Repo, type RepoReport } from "@/lib/repos";
import { nowGroups } from "@/lib/now-strip";
import { dayCost } from "@/lib/last-result";
import { groupActivity } from "@/lib/activity";
import WorkStatus, { WORK_TONE } from "@/components/research/WorkStatus";
import SessionNotes, { LastCheckLine } from "@/components/research/SessionNotes";
import { useSessionNotes } from "@/hooks/useSessionNotes";
import type { SessionNotes as SessionNotesData } from "@/lib/session-notes";
import { experimentOn, type AppWords } from "@/lib/app-labels";
import { useRankedExperiments } from "@/hooks/useRankings";
import { useExperimentDetail, useServedExperiments } from "@/hooks/useExperimentDetail";
import { usePendingVersions } from "@/hooks/usePendingVersions";
import { pendingVersionsWords } from "@/lib/pending-versions";
import { MAX_SIDES } from "@/lib/compare-sides";
import { picksFromQuery, selectionFromQuery, selectionQuery } from "@/lib/selection-url";
import { savePicks, startPicks } from "@/lib/compare-picks";
import type { SpecNode, SpecWorkflow } from "@/lib/app-spec";
import { chainStages, removeExperiment } from "@/lib/app-spec";
import type { MeWorkflowRow } from "@/api/me";
import { experimentsAtWork, experimentWorkWords, type QueueRow } from "@/lib/compute";
import { dirIdToSec, fmtAgo } from "@/lib/activity";
import {
	buildResearchTree, comparabilityNote, isArchived, experimentStatus, humanId, mapSummary, workflowCountWords, versionLabel, pathTo, versionsOf, NO_REPO, OTHER_NODE, DOT_SIZE, withAddLeaf,
	proposalLabel, type MapEdge, type MapNode, type Proposal, type Tone, type VersionInfo,
	shortStatus, rowStatus, experimentLoop, runsOfExperiment, settingRows, experimentLabel, experimentSettings, nextStepWords, roundOver, bestOf, withVersionWords} from "@/lib/research-map";
import { experimentRunsEmptyWords, experimentVerdict, servedExperiment, servedFromRuns, type VerdictWords } from "@/lib/experiment-verdict";
import { humanMetric, fmtMetricValue } from "@/lib/run-answer";
import { loopLabel } from "@/lib/workflow-names";
import { appTitle } from "@/components/workflow/AppCard";
import { StrandAvatar } from "@/components/illustrations/StrandAvatar";
import { TONES } from "@/lib/tones";
import { Button } from "@/components/ui/button";
import { useShellActivity } from "@/components/activity/useShellActivity";
import { useRunsFeed } from "@/components/activity/hooks";
import { experimentRunDots, runDotLook } from "@/lib/run-dots";
import { useOncePerSession } from "@/components/activity/hooks";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";
import { cn } from "@/lib/utils";
import { sharedLine } from "@/lib/measure";
import { familyStatus, versionFamilies, type VersionFamily } from "@/lib/version-families";
import FamilyPanel from "@/components/research/FamilyPanel";

const NeedsFixingMenu = lazy(() => import("@/components/activity/NeedsFixingMenu"));
const RunPanel = lazy(() => import("@/components/research/RunPanel"));

const TONE_TEXT: Record<Tone, string> = {
	ok: "text-gold-700", running: "text-lagoon-700", failing: "text-brick-700", attention: "text-ember-700", idle: "text-ink-600",
};
const dot = (t: Tone) => cn("w-1.5 h-1.5 rounded-full flex-shrink-0", TONES[t].dot);

// ── data ──────────────────────────────────────────────────────────────────

/** `expsFailed`: the experiments request failed and nothing was cached to show
 *  instead — say so, never "0 experiments" (round 11: a page opened during an
 *  identity rollout read "0 EXPERIMENTS · No leader yet" for an app with 11). */
interface MapData { exps: MeExperiment[]; proposals: Proposal[]; asOf: number; expsFailed?: boolean }
const cache = new Map<string, MapData>();
const EMPTY_EXPS: MeExperiment[] = [];

/** An app's repositories, the last report about them, and those each experiment works in (its main one first). */
interface Repos { list: Repo[]; report: RepoReport; of: ReadonlyMap<string, string[]> }
const NO_REPO_TITLE = "No repository yet";
const repoCount = (k: number) => `${k} ${k === 1 ? "repository" : "repositories"}`;

function useResearchData(app: string) {
	const [data, setData] = useState<MapData | null>(() => cache.get(app) ?? null);
	const retries = useRef(0);
	// The app on screen now: a late answer for the app just left is cached but
	// never drawn here (see useAppGraph — the same race drew MBB's experiments
	// on TestApp0111's graph).
	const onScreen = useRef(app);
	onScreen.current = app;
	const load = useCallback(async () => {
		const [ex, pr] = await Promise.allSettled([
			me.experiments(app),
			// An app's own tool: absent on most apps, which is "no suggestions".
			apiClient.get(`/api/v1/me/apps/${encodeURIComponent(app)}/data?tool=proposals`),
		]);
		const cached = cache.get(app);
		const expsFailed = ex.status === "rejected" && !(cached && !cached.expsFailed);
		const exps = ex.status === "fulfilled" ? (ex.value.experiments || []) : (cached?.exps ?? []);
		const raw = pr.status === "fulfilled" ? (pr.value.data?.data?.proposals ?? pr.value.data?.proposals) : null;
		// A failed request keeps the last list; only an answer can empty it.
		const proposals: Proposal[] = pr.status === "rejected"
			? (cache.get(app)?.proposals ?? [])
			: Array.isArray(raw) ? raw.filter((p: Proposal) => p && typeof p.id === "string") : [];
		const d: MapData = { exps, proposals, asOf: Date.now(), ...(expsFailed ? { expsFailed } : {}) };
		cache.set(app, d);
		if (onScreen.current !== app) return;
		setData(d);
		// A failed read is usually a release rolling: try again a few times.
		if (expsFailed && retries.current < 3) {
			retries.current += 1;
			window.setTimeout(() => { void load(); }, 4000 * retries.current);
		} else if (!expsFailed) retries.current = 0;
	}, [app]);
	useEffect(() => { setData(cache.get(app) ?? null); void load(); }, [app, load]);
	useStudioRefetch(["experiments", "runs"], load);
	// Read again every 2 min while the page is shown, and on coming back to it (#9, 2026-12-20: "the graph's clock
	// froze" — the read time only moved on a studio:data event, and a dropped runs stream sent none).
	useEffect(() => {
		const again = () => { if (document.visibilityState === "visible") void load(); };
		const t = window.setInterval(again, 120_000);
		document.addEventListener("visibilitychange", again);
		return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", again); };
	}, [load]);
	return { data, reload: load };
}

function useMedia(q: string): boolean {
	const [on, setOn] = useState(() => typeof window === "undefined" || window.matchMedia(q).matches);
	useEffect(() => {
		const m = window.matchMedia(q);
		const h = () => setOn(m.matches);
		h();
		m.addEventListener("change", h);
		return () => m.removeEventListener("change", h);
	}, [q]);
	return on;
}
const useWide = () => useMedia("(min-width: 640px)");

// ── nodes ─────────────────────────────────────────────────────────────────

// ── version tags ──────────────────────────────────────────────────────────

const TAG_CLS: Record<string, string> = {
	winning: "bg-gold-700 text-white border-gold-700",
	leading: "border-gold-300 text-gold-800 bg-gold-50",
	current: "border-ink-200 text-ink-700 bg-ink-50",
	"not run yet": "border-dashed border-ink-300 text-ink-600",
	"ran, no score": "border-dashed border-ember-200 text-ember-700",
	done: "border-ink-200 text-ink-700 bg-card",
	"can't tell apart": "border-ember-200 text-ember-700 bg-ember-50",
};

// ── dots: the space at rest ───────────────────────────────────────────────
// Novix draws its exploration space as glowing dots with their names; only
// the picked path becomes cards. Lumid keeps a status in the dot's colour and
// the words one hover/click away (the card). The dot sits ON the node's point
// so edges meet it; the name hangs to its right, outside the box.

// A version's certainty as a shade of its branch's colour.
const VERSION_SHADE: Record<string, string> = {
	winning: "", leading: "opacity-90", current: "opacity-75", done: "opacity-75", "can't tell apart": "opacity-60",
};
const VERSION_DOT: Record<string, string> = {
	winning: "bg-plum-700", leading: "bg-plum-600", current: "bg-plum-400",
	done: "bg-plum-400", "can't tell apart": "bg-plum-300", "not run yet": "bg-card border border-dashed border-plum-400",
};

function Dot({ size, className, label, labelClass, sub, subClass, rings, orb = true, panel, ringClass, panelClass, mark, ping, inner, faint, guide }: { size: number; className: string; label: string; labelClass: string; sub?: string; subClass?: string; rings?: boolean | "live";
	/** A glyph centred in the dot (the "+" leaf). */
	inner?: React.ReactNode;
	/** The DOT at half strength until hovered or focused (the "+" leaf). Its words stay solid, on a backing: faded
	 *  with the dot, the map's lines and grid showed through "Add a workflow" (2026-12-20). */
	faint?: boolean;
	/** A guide anchor on the dot (lib/guide GUIDE_TARGETS), and the workflow it belongs to. On the dot, not its name:
	 *  the map hides a name that would cover another dot, and a ring around a hidden name circles nothing. */
	guide?: { target: string; workflow?: string };
	/** A new winner since the last visit: rings out three times, then rests. */
	ping?: boolean | "running";
	/** A/B, when this node is a side of the panel's comparison. */
	mark?: "A" | "B";
	/** Shade it as a small lit sphere (off for hollow dots). */
	orb?: boolean;
	/** A small overview panel in place of the bare label (first-level nodes). */
	panel?: React.ReactNode;
	/** Ring colour (the workflow behind an experiment); default plum. */
	ringClass?: string; panelClass?: string }) {
	return (
		<span className="group/dot relative flex items-center justify-center" style={{ width: Math.max(18, size + 8), height: Math.max(18, size + 8) }}
			data-guide={guide?.target} data-guide-workflow={guide?.workflow}>
			{rings && (
				<>
					{/* Novix's root: still rings, and while it works, rings radiating out. */}
					<span aria-hidden className="absolute rounded-full bg-plum-100/70" style={{ width: size + 22, height: size + 22 }} />
					<span aria-hidden className="absolute rounded-full border border-plum-300/70" style={{ width: size + 12, height: size + 12 }} />
					<span aria-hidden className="absolute rounded-full border border-plum-200" style={{ width: size + 38, height: size + 38 }} />
					{rings === "live" && <>
						<span aria-hidden className="absolute rounded-full border border-plum-400 space3d-ping" style={{ width: size + 12, height: size + 12 }} />
						<span aria-hidden className="absolute rounded-full border border-plum-300 space3d-ping [animation-delay:1.1s]" style={{ width: size + 12, height: size + 12 }} />
					</>}
				</>
			)}
			{ping === "running" ? <>
				{/* Running: a lagoon ring that radiates for as long as it runs. */}
				<span aria-hidden className="absolute rounded-full border-2 border-lagoon-500" style={{ width: size + 8, height: size + 8 }} />
				<span aria-hidden className="absolute rounded-full border-2 border-lagoon-400 space3d-ping" style={{ width: size + 8, height: size + 8 }} />
			</> : ping && <span aria-hidden className="absolute rounded-full border-2 border-gold-500 space3d-ping [animation-iteration-count:3]" style={{ width: size + 12, height: size + 12 }} />}
			<span className={cn("flex items-center justify-center rounded-full ring-[3px] ring-plum-200/60", ringClass, orb && "space3d-orb", className, faint && "opacity-50 transition-opacity duration-180 group-hover/dot:opacity-100 [button:focus-visible_&]:opacity-100")} style={{ width: size, height: size }}>{inner}</span>
			{mark && <span aria-label={`Compared as ${mark}`} className={cn("absolute -left-2 -top-2 z-10 rounded px-1 text-nano font-semibold leading-tight text-white", mark === "A" ? "bg-ink-800" : "bg-plum-700")}>{mark}</span>}
			{panel ? (
				<span className={cn("absolute left-full ml-1.5 flex flex-col leading-tight space3d-label space3d-panel", panelClass)}>{panel}</span>
			) : (
				<span className="absolute left-full ml-1 flex flex-col leading-tight space3d-label">
					<span className={cn("whitespace-nowrap max-w-[13rem] truncate", labelClass)}>{label}</span>
					{sub && <span className={cn("whitespace-nowrap max-w-[13rem] truncate text-nano", subClass ?? "text-ink-700")}>{sub}</span>}
				</span>
			)}
		</span>
	);
}

// ── the map ───────────────────────────────────────────────────────────────


/** The app's queue, read every 10 s while the page shows (and at once, then 2, 5 and 10 s later, when a Run is
 *  pressed): which experiments have runs going or waiting (2026-12-12, operator: "when job running, the
 *  experiment node appearance should look different"). */
function useExperimentsAtWork(app: string) {
	const [rows, setRows] = useState<QueueRow[]>([]);
	useEffect(() => {
		let live = true, timer = 0;
		const bursts: number[] = [];
		const read = async () => { try { const q = await me.appQueue(app); if (live) setRows((q.rows || []) as QueueRow[]); } catch { /* keep the last answer */ } };
		const tick = async () => { if (!document.hidden) await read(); if (live) timer = window.setTimeout(tick, 10_000); };
		const onPressed = (e: Event) => {
			const d = (e as CustomEvent<{ app?: string }>).detail;
			if (d?.app && d.app !== app) return;
			for (const ms of [0, 2000, 5000, 10_000]) bursts.push(window.setTimeout(() => { void read(); }, ms));
		};
		void tick();
		window.addEventListener("studio:run-pressed", onPressed);
		return () => { live = false; window.clearTimeout(timer); bursts.forEach((t) => window.clearTimeout(t)); window.removeEventListener("studio:run-pressed", onPressed); };
	}, [app]);
	return useMemo(() => experimentsAtWork(rows), [rows]);
}

function MapCanvas({ repos, fresh, app, exps, proposals, workflows, groups, rows, marks, selected, onSelect, grow, insetRight = 0, ready = true, stageHeight, editable = false, flat = false, onFlat, onAdd }: {
	/** The repositories, when the graph is drawn by them instead of by area. */
	repos: Repos | null;
	stageHeight: number;
	/** Draw the graph flat, left to right (the Flat view of the Tilted | Flat chip). */
	flat?: boolean;
	/** Switches Tilted | Flat (the chip in the map's corner controls). */
	onFlat?: (flat: boolean) => void;
	/** The app can be changed (the "+" leaf is offered only then). */
	editable?: boolean;
	/** The "+" leaf under the selected node was clicked: make something there.
	 *  `at` is the graph id it hangs from ("app:…", "wf:…", "node:…"). */
	onAdd?: (at: string) => void;
	/** Experiments whose leader changed since this browser last looked. */
	fresh?: Set<string>;
	app: string; exps: MeExperiment[]; proposals: Proposal[];
	/** The app's workflows (from its spec) and the child nodes a user made. */
	workflows: SpecWorkflow[]; groups: SpecNode[];
	rows: Map<string, MeWorkflowRow>;
	/** Graph ids marked A / B (the panel's comparison). */
	marks: Map<string, "A" | "B">;
	selected: string | null; onSelect: (id: string | null, shift?: boolean) => void; grow: boolean;
	/** Pixels the panel covers at the right. */
	insetRight?: number;
	/** False until the spec AND the experiments have answered: the space is
	 *  laid out once, not as a skeleton that rebuilds itself seconds later. */
	ready?: boolean;
}) {
	const L = useAppWords(app);
	const running = useShellActivity()?.runningApps.includes(app) ?? false;
	const atWork = useExperimentsAtWork(app);
	// What Claude Code is doing on each experiment (section 12.3): its open terminals, pull requests, checks, preview.
	const { terminals: ccTerminals, work: ccWork, cloud: ccCloud, now } = useClaudeWork(app);
	// The graph (2026-11-25): app → workflows → experiments (setups) /
	// variants / child nodes. Helpers fold into the workflow they serve.
	// Versions that differ in one setting are drawn as one family node.
	// A tidier graph (2026-12-03, operator chose "four words, tidier graph"):
	// versions show one by one (an experiment past 8 starts folded) instead of
	// as "group of versions" dots; suggestions live in Needs you, not here; and
	// the only folders are ones a person made (no automatic "Other workflows").
	// An app that names its suggestions (`ui.labels.suggested`, "Finding") wants them on the graph.
	const drawSuggested = L.has("suggested");
	const tree = useMemo(() => ({
		...(repos ? buildResearchTree(app, exps, [], [], [], { repos: repos.list.map((r) => r.id), reposOf: (id) => repos.of.get(id) ?? [] })
			: buildResearchTree(app, exps, drawSuggested ? proposals : [], workflows, groups, { otherNode: false })),
		families: new Map<string, VersionFamily>(),
		drawnAs: new Map<string, string>(),
	}), [app, exps, repos, workflows, groups, drawSuggested, drawSuggested ? proposals : null]); // eslint-disable-line react-hooks/exhaustive-deps
	// A version has no dot of its own (2026-12-06): picked in its experiment's
	// panel, it lights its experiment on the map.
	// A run lights its workflow.
	const drawnOf = (k: string) => tree.drawnAs.get(k) ?? (k.startsWith("ver:") ? `exp:${k.split(":")[1]}` : k.startsWith("run:") ? `wf:${k.split(":")[1]}` : k);
	const at = selected ? drawnOf(selected) : null;
	const shown = at && (!repos || tree.nodes.some((n) => n.id === at)) ? at : null;
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const shownMarks = useMemo(() => new Map([...marks].map(([k, v]) => [drawnOf(k), v] as const)), [marks, tree]);
	const expById = useMemo(() => new Map(exps.map((e) => [e.id, e])), [exps]);
	// Each workflow's goal and best result, on its node's tag (2026-12-11, operator: "Goals and Best results no
	// need to put on right top panel — for each workflow show that in the graph node tag"): lib/research-dashboard.
	const tagOf = useMemo(() => new Map(workflows.map((w) => [w.id, workflowTagLines(w.goal, exps.filter((e) => (e.loops ?? []).includes(w.id)))])), [workflows, exps]);
	// Each experiment's runs as small dots around it (2026-12-11, operator: "the more runs,
	// the more small dots around the experiment node"): the week's feed (the page's
	// dashboard reads the same one) plus its recorded results; lib/run-dots.
	const { runs: weekRuns } = useRunsFeed(7);
	const runDotsBy = useMemo(() => new Map(exps.map((e) => [e.id, experimentRunDots(e, weekRuns, app, undefined, L)])), [exps, weekRuns, app, L]);
	const propById = useMemo(() => new Map(proposals.map((p) => [p.id, p])), [proposals]);
	const ideaLabel = useCallback((id: string) => { const p = propById.get(id); return p ? proposalLabel(p) : humanId(id); }, [propById]);
	const wfById = useMemo(() => new Map(workflows.map((w) => [w.id, w])), [workflows]);
	// The "+" leaf (2026-12-03, operator: "the '+' should be on an extended leaf
	// node, one layer down, connecting to the selected node"): selecting the
	// app, a workflow or a folder grows one dashed leaf under it. Experiments and
	// versions get none — what hangs under them is made by running, not adding.
	// Only what is DRAWN carries it; counts ("2 experiments · 1 variant") read `tree`.
	const addAt = editable && onAdd && shown && !repos && (
		shown.startsWith("app:")
		|| (shown.startsWith("wf:") && !!wfById.get(shown.slice(3)) && !wfById.get(shown.slice(3))!.legacy)
		|| (shown.startsWith("node:") && shown !== `node:${OTHER_NODE}`)
	) ? shown : null;
	const drawn = useMemo(() => withAddLeaf(tree, addAt), [tree, addAt]);
	// The root selected opens its panel without dimming the whole space.
	const lit = useMemo(() => (shown && !shown.startsWith("app:") ? pathTo(drawn.nodes, shown, drawn.edges) : null), [drawn, shown]);
	// The leaf is a button, not a place: clicking it makes something and the
	// selection stays where it was.
	const pick = useCallback((id: string | null, shift?: boolean) => {
		if (id && id.startsWith("add:")) { onAdd?.(id.slice(4)); return; }
		onSelect(id, shift);
	}, [onSelect, onAdd]);
	const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
	// The same count as the status line above the map (lib/research-map workflowCount): a workflow made from another
	// is a workflow. The root left those out, so it said 5 under a header saying 6 (2026-12-20 pass).
	const countWords = repos ? repoCount(repos.list.length) : workflowCountWords(workflows, L);
	const repoById = useMemo(() => new Map(repos?.list.map((r) => [r.id, { repo: r, line: repoLine(repos.report.repos.get(r.id), openPRs(r, repos.report.repos.get(r.id), ccWork.values())) }])), [repos, ccWork]);
	const versionOf = useCallback((id: string) => {
		const [, a, b] = id.split(":");
		const e = expById.get(a);
		return e ? versionsOf(e).find((v) => v.id === b) : undefined;
	}, [expById]);
	// Growth order: the app, then workflows, each followed by what's under it.
	const order = useMemo(() => {
		const o = new Map<string, number>();
		tree.nodes.forEach((n, i) => o.set(n.id, n.depth === 0 ? 0 : i));
		return o;
	}, [tree]);
	const childCount = useCallback((id: string) => tree.nodes.filter((n) => n.parent === id).length, [tree]);
	const nodeTitle = (ref: string) => (ref === OTHER_NODE ? `Other ${L.many("workflow")}` : groupById.get(ref)?.title ?? humanId(ref));
	// What the "+" leaf makes, by where it hangs: the label, and the line under it.
	const addWords = (at: string): { label: string; sub: string } => {
		if (at.startsWith("wf:")) { const w = wfById.get(at.slice(3)); return { label: `Add ${L.a("workflow")}`, sub: `made from ${w ? wfLabel(w) : humanId(at.slice(3))}` }; }
		if (at.startsWith("node:")) return { label: `Add ${L.a("workflow")}`, sub: `in ${nodeTitle(at.slice(5))}` };
		return { label: `Add ${L.a("workflow")}`, sub: "to this app" };
	};
	const describe = useCallback((n: MapNode): string => {
		if (n.kind === "add") { const w = addWords(n.ref); return `${w.label} ${w.sub}`; }
		if (n.kind === "app") return `${appTitle(app)}: ${countWords}${running ? ", running now" : ""}`;
		if (n.kind === "workflow") { const w = wfById.get(n.ref); const p = w?.parent ? wfById.get(w.parent) : undefined; return `${w ? wfLabel(w) : n.ref}${w?.parent ? ` (made from ${p ? wfLabel(p) : humanId(w.parent)})` : ""}: ${rowStatus(rows.get(n.ref), L).text}`; }
		if (n.kind === "repo") { const k = childCount(n.id), r = repoById.get(n.ref); return `${r ? `${n.ref}: ${r.line.text}` : NO_REPO_TITLE}; ${L.n(k, "experiment")}${r?.repo.fixed ? "; stays in its folder" : ""}`; }
		if (n.kind === "node") return `${nodeTitle(n.ref)}: holds ${childCount(n.id)}`;
		if (n.kind === "experiment") {
			const e = expById.get(n.ref);
			if (!e) return n.ref;
			const set = experimentSettings(e);
			const tries = set.values.length ? `; tries ${set.setting ? `${set.setting.toLowerCase()} ` : ""}${set.values.map((v) => v.text).join(", ")}` : "";
			const rd = runDotsBy.get(e.id);
			const cc = [cloudLine(cloudOn(ccCloud, app, e.id))?.text, terminalLine(ccTerminals.get(e.id))?.text, workLine(ccWork.get(e.id))?.text].filter(Boolean).join("; ");
			return `${experimentLabel(e)}: ${experimentStatus(e, L).text}${tries}${rd && rd.total ? `; ${rd.words}` : ""}${cc ? `; ${cc}` : ""}`;
		}
		if (n.kind === "version") { const v = versionOf(n.id); return v ? `${v.label}: ${v.tag}${v.tag !== "not run yet" ? `, ${v.line}` : ""}` : n.ref; }
		if (n.kind === "family") { const f = tree.families.get(n.id); return f ? `${f.name}: ${f.sub} — ${familyStatus(f, L).text}` : n.ref; }
		return `${L.One("suggested")}: ${ideaLabel(n.ref)}`;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, countWords, running, expById, versionOf, wfById, rows, childCount, groupById, tree, runDotsBy, L, ccTerminals, ccWork, ccCloud, repoById]);
	// Each workflow's colour (sidebar bar = map branch = running box).
	const colorOf = useWorkflowColors();
	// ONE colour per branch (2026-11-27: "the balls and lines are inconsistent in
	// colour within the same branch"): every node and edge takes the colour of
	// its top-most workflow — the first-ring workflow it hangs from — so a
	// variant, its experiments and their versions all wear their branch's hue.
	// Edges used to take each workflow's own colour while dots stayed plum.
	const branchOf = useMemo(() => {
		const byId = new Map(tree.nodes.map((n) => [n.id, n]));
		const out = new Map<string, WfSwatch | null>();
		if (repos) {
			// A colour each for the repositories with work in them; the rest are grey, so colour says where the work is.
			const busy = [...new Set(tree.nodes.flatMap((n) => (n.kind === "experiment" && n.parent && n.parent !== `repo:${NO_REPO}` ? [n.parent] : [])))];
			const hues = WF_SWATCHES.filter((s) => !s.bar.includes("ink"));
			for (const n of tree.nodes) { const i = busy.indexOf(n.kind === "repo" ? n.id : n.parent ?? ""); out.set(n.id, n.kind === "app" ? null : i < 0 ? WF_SWATCHES[3] : hues[i % hues.length]); }
			return out;
		}
		for (const n of tree.nodes) {
			let top: string | null = null;
			for (let cur: MapNode | undefined = n; cur; cur = cur.parent ? byId.get(cur.parent) : undefined) {
				if (cur.kind === "workflow") top = cur.ref;
			}
			out.set(n.id, top ? colorOf(app, top) : null);
		}
		return out;
	}, [tree, app, colorOf, repos]);
	// An experiment wears a shade of its branch's hue — the same shade its runs wear in the workflow panel's goal
	// landscape (2026-12-13, operator: "the graph nodes color didn't change, need to align with the 3d plot color").
	const shadeSlots = useMemo(() => experimentShadeSlots(exps), [exps]);
	const expShade = useCallback((n: MapNode) => {
		const slot = shadeSlots.get(n.ref);
		return slot ? branchShades(branchOf.get(n.id)?.fill, slot.n)?.[slot.i] ?? null : null;
	}, [shadeSlots, branchOf]);
	const edgeClass = useCallback((e: MapEdge) => (branchOf.get(e.target) ?? branchOf.get(e.source))?.stroke, [branchOf]);
	// An experiment's runs as small leaves scattered round it, in the experiment's own colour (2026-12-11, operator:
	// "same color as the experiment node"; "make them look like leafs"): done filled, failed an outline, running
	// filled and breathing.
	const evidence = useCallback((n: MapNode) => {
		if (n.kind !== "experiment") return null;
		const d = runDotsBy.get(n.ref);
		if (!d || d.total <= 0) return null;
		const sw = branchOf.get(n.id), sh = expShade(n);
		const fill = sh?.fill ?? sw?.fill ?? "fill-plum-400", line = sh?.line ?? sw?.line ?? "stroke-plum-400";
		return { count: d.total, className: "", dots: d.dots.map((k) => {
			const look = runDotLook(k);
			return { className: look.hollow ? cn("fill-none", line) : fill, live: look.breathe, hollow: look.hollow };
		}) };
	}, [runDotsBy, branchOf, expShade]);
	const renderDot = useCallback((n: MapNode) => {
		const mark = shownMarks.get(n.id);
		if (n.kind === "app") return <Dot size={DOT_SIZE.app} rings={running ? "live" : true} className="bg-plum-600" label={appTitle(app)} labelClass="text-meta font-semibold text-ink-900"
			sub={`${countWords}${running ? " · running now" : ""}`} mark={mark} />;
		if (n.kind === "workflow") {
			const w = wfById.get(n.ref);
			const st = rowStatus(rows.get(n.ref), L);
			const under = tree.nodes.filter((x) => x.parent === n.id);
			const ne = under.filter((x) => x.kind === "experiment").length;
			const nv = under.filter((x) => x.kind === "workflow" || x.kind === "node").length;
			const fb = w?.feedback.map((f) => humanId(f.step)).join(" → ");
			const tag = tagOf.get(n.ref);
			const madeFrom = w?.parent ? (wfById.get(w.parent) ? wfLabel(wfById.get(w.parent)!) : humanId(w.parent)) : "";
			const tagged = !!(tag?.goal || tag?.best);
			// Every workflow carries a small overview panel: name, how it's doing,
			// how it is measured, and what's under it — the graph reads as an
			// overview without a click.
			const panel = (
				<>
					<span className="max-w-[12rem] truncate whitespace-nowrap text-caption font-medium text-ink-900">{w ? wfLabel(w) : n.ref}</span>
					{/* A workflow made from another says so (shape and words, not colour): "made from X", under a dashed edge. */}
					{madeFrom && <span className="max-w-[12rem] truncate whitespace-nowrap text-nano text-ink-700" data-wf-madefrom>made from {madeFrom}</span>}
					{/* With a goal or best line, a healthy workflow's tag is three lines — name, goal, best: a taller tag
					    lost its place to its own experiments' dots. Running, failing or idle still says so. */}
					{(!tagged || st.tone !== "ok") && <span className={cn("max-w-[12rem] truncate whitespace-nowrap text-nano", st.tone === "running" ? "text-lagoon-700" : st.tone === "failing" ? "text-brick-700" : st.tone === "attention" ? "text-ember-700" : st.tone === "ok" ? "text-gold-700" : "text-ink-600")} data-wf-status>{st.text}</span>}
					{tag?.goal && <span className="max-w-[10rem] truncate whitespace-nowrap text-nano text-ink-700" title={w?.goal?.statement} data-wf-goal>{tag.goal}</span>}
					{tag?.best && <span className={cn("max-w-[10rem] truncate whitespace-nowrap text-nano font-medium", tag.reached ? "text-gold-700" : "text-ink-800")} title={tag.best} data-wf-best>{tag.best}</span>}
					{!tagged && (fb || ne || nv) ? (
						<span className="mt-0.5 max-w-[12rem] truncate whitespace-nowrap font-mono text-nano text-ink-600">
							{[fb, ne ? L.n(ne, "experiment") : "", nv ? `${nv} made from it` : ""].filter(Boolean).join(" · ")}
						</span>
					) : null}
				</>
			);
			const sw = branchOf.get(n.id);
			// The branch's hue always; status is a brick ring (failing) or a breath
			// (running) on top of it, and said in words in the panel.
			return <Dot size={w?.parent ? DOT_SIZE.variant : DOT_SIZE.workflow} className={cn(sw?.dot ?? "bg-plum-600", st.tone === "failing" && "!ring-brick-500")} label={w ? wfLabel(w) : n.ref} labelClass="text-caption font-medium text-ink-900" panel={panel}
				ringClass={sw?.ring} panelClass={sw ? cn("border-l-[3px]", sw.border, w?.parent && "border-dashed", st.tone === "running" && "!border-lagoon-400") : w?.parent ? "border-dashed" : undefined} mark={mark} ping={st.tone === "running" ? "running" : undefined} />;
		}
		if (n.kind === "repo") {
			const r = repoById.get(n.ref), k = childCount(n.id), sw = branchOf.get(n.id);
			const name = r ? n.ref : NO_REPO_TITLE;
			const panel = (
				<>
					<span className="max-w-[13rem] truncate whitespace-nowrap text-caption font-medium text-ink-900" data-repo-name>
						<FolderGit2 aria-hidden className="mr-1 inline-block h-3 w-3 align-[-1px] text-ink-600" />{name}{r?.repo.fixed && <span className="font-normal text-ink-600"> · stays in place</span>}
					</span>
					{r && !(r.line.calm && !k) && <span className={cn("max-w-[13rem] truncate whitespace-nowrap text-nano", WORK_TONE[r.line.tone])} data-repo-line>{r.line.text}</span>}
					{k > 0 && <span className="max-w-[13rem] truncate whitespace-nowrap font-mono text-nano text-ink-600">{L.n(k, "experiment")}</span>}
				</>
			);
			return <Dot size={k ? DOT_SIZE.repo : DOT_SIZE.experiment} className={cn(k ? sw?.dot : "bg-ink-400", r?.line.tone === "failing" && "!ring-brick-500", r?.line.tone === "attention" && "!ring-ember-400")} label={name} labelClass="text-caption font-medium text-ink-900"
				panel={panel} ringClass={sw?.ring} panelClass={sw ? cn("border-l-[3px]", sw.border) : undefined} mark={mark} />;
		}
		if (n.kind === "node") {
			const k = childCount(n.id);
			return <Dot size={DOT_SIZE.node} orb={false} className="border-2 border-dashed border-plum-500 bg-card" label={nodeTitle(n.ref)} labelClass="text-caption font-medium text-plum-800"
				sub={n.ref === OTHER_NODE ? "housekeeping" : `folder · holds ${k}`} subClass="text-plum-700" mark={mark} />;
		}
		if (n.kind === "experiment") {
			// One node: its versions are its settings, said here — "Max
			// concurrency 4 · 8 · 16 · 32", the leader in gold — never a leaf
			// each (2026-12-06: "absorb version").
			const e = expById.get(n.ref);
			const st = e ? shortStatus(e, L) : null;
			const set = e ? experimentSettings(e) : null;
			const sw = branchOf.get(n.id);
			const lead = (t: string) => t === "winning" || t === "leading";
			// Its runs at work (the app's queue): running = the lagoon ring radiates and the tag's edge turns lagoon,
			// as a running workflow's does; only waiting = the words alone.
			const w = e ? atWork.get(e.id) : undefined;
			const work = experimentWorkWords(w, L);
			const busy = !!w && w.running > 0;
			const cc = ccWork.get(n.ref), pr = workLine(cc), term = terminalLine(ccTerminals.get(n.ref)), away = cloudLine(cloudOn(ccCloud, app, n.ref));
			const panel = (
				<>
					{/* The name line is what a crowded map keeps (a compact label), so the running mark rides on it. */}
					<span className={cn("max-w-[14rem] truncate whitespace-nowrap text-caption font-medium", busy ? "text-lagoon-800" : "text-ink-900")}>
						{busy && <span aria-hidden className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-lagoon-500 align-middle animate-lumen-breathe" data-exp-running-mark />}
						<FlaskConical aria-hidden className="mr-1 inline-block h-3 w-3 align-[-1px] text-ink-600" data-exp-icon />
						{e ? experimentLabel(e) : n.ref}
					</span>
					{work && <span className="max-w-[14rem] truncate whitespace-nowrap text-nano font-medium text-lagoon-700" data-exp-at-work>{work}</span>}
					{away && <span className={cn("max-w-[14rem] truncate whitespace-nowrap text-nano font-medium", WORK_TONE[away.tone])} data-exp-cloud>{away.text}</span>}
					{term && <span className={cn("max-w-[14rem] truncate whitespace-nowrap text-nano font-medium", WORK_TONE[term.tone])} data-exp-terminal>{term.text}</span>}
					{pr && <span className={cn("max-w-[14rem] truncate whitespace-nowrap text-nano", WORK_TONE[pr.tone])} title={pr.text} data-exp-pr>{pr.text}</span>}
					{pr && asOfWords(cc, now) && <span className="max-w-[14rem] truncate whitespace-nowrap text-nano text-ink-600" data-exp-as-of>{asOfWords(cc, now)}</span>}
					{/* Tracked work's status is a shorter form of the lines above: only said when there are none. */}
					{st && !(e?.work_status && (away || term || pr)) && <span className={cn("max-w-[14rem] truncate whitespace-nowrap text-nano", st.tone === "running" ? "text-lagoon-700" : st.tone === "failing" ? "text-brick-700" : st.tone === "attention" ? "text-ember-700" : st.tone === "ok" ? "text-gold-700" : "text-ink-600")}>{st.text}</span>}
					{set && set.values.length > 0 && (
						<span className="mt-0.5 line-clamp-2 max-w-[14rem] whitespace-normal text-nano text-ink-700" data-settings>
							{set.setting && <span className="text-ink-600">{set.setting} </span>}
							{set.values.length > 5 && (!set.setting || set.grid) ? (() => {
								// Many versions that don't share one setting (or a grid of two): a
								// count and the leader, not a wall of labels (MLSys has 14).
								const top = set.values.find((v) => lead(v.tag));
								return <span>{L.n(set.values.length, "version")}{top ? <> · <span className="font-semibold text-gold-700">{top.text}{top.value ? ` (${top.value})` : ""}</span> leads</> : ""}</span>;
							})() : set.values.map((v, i) => (
								<span key={v.id}>{i > 0 && <span className="text-ink-400"> · </span>}
									<span className={cn("font-mono", lead(v.tag) ? "font-semibold text-gold-700" : v.tag === "not run yet" ? "text-ink-500" : "text-ink-800")} title={[v.tag, v.value].filter(Boolean).join(" · ")}>{v.text}{lead(v.tag) && v.value ? ` (${v.value})` : ""}</span>
								</span>
							))}
						</span>
					)}
				</>
			);
			const sh = expShade(n);
			return <Dot size={DOT_SIZE.experiment} className={cn(sh?.bar ?? sw?.bar ?? "bg-plum-400", st?.tone === "failing" && "!ring-brick-500", busy && "!ring-lagoon-300 animate-lumen-breathe")} ringClass={sw?.ring} label={e ? experimentLabel(e) : n.ref} labelClass="text-micro font-medium text-ink-900"
				panel={panel} panelClass={sw ? cn("border-l-[3px]", sh?.border ?? sw.border, busy && "!border-lagoon-400") : busy ? "border-l-[3px] border-lagoon-400" : undefined} mark={mark}
				ping={busy ? "running" : !!e && !!fresh?.has(e.id)} />;
		}
		if (n.kind === "version") {
			const v = versionOf(n.id);
			// The version's state in a word when it has one worth saying.
			const tag = v && (v.tag === "winning" || v.tag === "leading" || v.tag === "can't tell apart") ? v.tag : undefined;
			const sw = branchOf.get(n.id);
			const vtag = v?.tag ?? "current";
			// Certainty as a shade of the branch's hue (was plum steps).
			const cls = !sw ? (VERSION_DOT[vtag] ?? "bg-ink-500")
				: vtag === "not run yet" ? cn("bg-card border border-dashed", sw.dash)
					: cn(sw.bar, VERSION_SHADE[vtag] ?? "opacity-60");
			// The flat map has room to say the number itself: "22.4 tok/s · winning".
			const sub = [v?.value, tag].filter(Boolean).join(" · ") || undefined;
			return <Dot size={DOT_SIZE.version} className={cls} ringClass={sw?.ring} orb={vtag !== "not run yet"} label={v?.label ?? n.ref} labelClass="text-micro text-ink-800" sub={sub} mark={mark} />;
		}
		if (n.kind === "family") {
			// One dot for the versions that differ in one setting: what they
			// share as its name, the setting and its values under it.
			const f = tree.families.get(n.id);
			const sw = branchOf.get(n.id);
			const ftag = f?.tag ?? "not run yet";
			const cls = !sw ? (VERSION_DOT[ftag] ?? "bg-plum-400")
				: ftag === "not run yet" ? cn("bg-card border border-dashed", sw.dash)
					: cn(sw.bar, VERSION_SHADE[ftag] ?? "opacity-75");
			return <Dot size={DOT_SIZE.family} className={cn(cls, "outline outline-1 outline-offset-2 outline-plum-300")} ringClass={sw?.ring} orb={ftag !== "not run yet"}
				label={f?.name ?? n.ref} labelClass="text-micro font-medium text-ink-900" sub={f?.sub} subClass="text-ink-700" mark={mark} />;
		}
		if (n.kind === "add") {
			const w = addWords(n.ref);
			const sw = branchOf.get(n.ref);
			// Faint, beside what is already there: it is the selected node's last
			// child, so it sits under its existing children in their column.
			// The guide's "Add a workflow" (graph.add_workflow), scoped to the workflow it is made from.
			return <Dot size={DOT_SIZE.add} orb={false} faint className={cn("border border-dashed bg-card text-plum-700", sw?.dash ?? "border-plum-400")} ringClass="ring-0"
				inner={<Plus className="h-2.5 w-2.5" aria-hidden />} label={w.label} labelClass="text-caption font-medium text-plum-800" sub={w.sub} subClass="text-plum-700"
				guide={{ target: "graph.add_workflow", ...(n.ref.startsWith("wf:") ? { workflow: n.ref.slice(3) } : {}) }} />;
		}
		return <Dot size={DOT_SIZE.suggested} orb={false} className="bg-card border border-dashed border-gold-600" label={`${L.One("suggested")}: ${ideaLabel(n.ref)}`} labelClass="text-micro font-medium text-gold-700" mark={mark} />;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, running, countWords, expById, versionOf, wfById, rows, tree, branchOf, childCount, shownMarks, groupById, fresh, tagOf, atWork, expShade, L, ccTerminals, ccWork, ccCloud, now, repoById]);
	// One stage size for every app, set by the screen alone (window height less
	// where the stage starts) — never by what's in it, whether suggestions wait, or a panel is open (two apps side by
	// side read as two sizes otherwise; user 2026-11-25). The approval card
	// docks over its foot, so it doesn't need room taken off.
	// The stage's height is measured by ResearchMap (it also decides whether the
	// space fits at all); the canvas just uses it.
	const height = stageHeight;
	const stageRef = useRef<HTMLDivElement | null>(null);
	// Warm before the click. Idle: the panels' lazy pieces (the workflow's step graph and the run panel are code that
	// would otherwise load on the first click of such a node). Hover: the experiment's rows and the queue its answer
	// table asks for on mount (2026-12-17, operator: "try the hover warm-up and idle pre-compute").
	useEffect(() => {
		if (!ready) return;
		const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
		const load = () => { void import("@/components/research/WorkflowDagCanvas"); void import("@/components/research/RunPanel"); };
		if (w.requestIdleCallback && w.cancelIdleCallback) {
			const h = w.requestIdleCallback(load, { timeout: 4000 });
			return () => w.cancelIdleCallback?.(h);
		}
		const h = window.setTimeout(load, 1500);
		return () => window.clearTimeout(h);
	}, [ready]);
	const warm = useCallback((id: string) => {
		const n = drawn.nodes.find((x) => x.id === id);
		if (!n) return;
		if (n.kind === "experiment") warmExperiment(app, n.ref);
		else if (n.kind === "workflow") void import("@/components/research/WorkflowDagCanvas");
	}, [app, drawn.nodes]);
	// Draw once. The spec answers first (a handful of workflow nodes) and the
	// experiments seconds later (tens of setups); drawing the first and then
	// the second re-divided the whole circle mid-turn, so everything on screen
	// jumped (2026-11-26, "rotate a while and then change a lot").
	const coveredBelow = useCoveredBelow(stageRef, ready);
	if (!ready) {
		return <div style={{ height }} className="lumen-skeleton rounded-xl" role="status" aria-label="Reading the map…" />;
	}
	return (
		<div ref={stageRef}>
			<Space3D key={`${repos ? "repo-" : ""}${flat ? "flat" : "3d"}`} flat={flat} insetBottom={coveredBelow}
				extraControls={onFlat && <Segmented size="sm" aria-label="Draw the graph" value={flat ? "flat" : "tilted"} onChange={(v) => onFlat(v === "flat")}
					options={[{ value: "tilted", label: "Tilted" }, { value: "flat", label: "Flat" }]} />}
				nodes={drawn.nodes} edges={drawn.edges} renderDot={renderDot} describe={describe} edgeClass={edgeClass} evidence={evidence}
				hoverCard={() => false}
				selected={shown} lit={lit} grow={grow} order={order} height={height} insetRight={insetRight}
				reselect={shown !== selected ? shown : null}
				legend={<TaxonomyHelp words={L} />}
				words={L}
				onWarm={warm}
				onSelect={pick} />
		</div>
	);
}


/** How many pixels at the foot of the map a phone's guide sheet covers (lib/rail-top useGuideSheetTop), so the camera
 *  frames the dots above it (2026-12-21 fresh-user pass, p02/p08: the open sheet hid every node). Read again when the
 *  sheet moves, the window resizes or the page settles after a scroll; a change under 24 px keeps the frame still.
 *  Always leaves 160 px of map to frame in. */
function useCoveredBelow(ref: React.RefObject<HTMLDivElement | null>, mounted: boolean): number {
	const sheetTop = useGuideSheetTop();
	const [cover, setCover] = useState(0);
	useEffect(() => {
		const read = () => {
			const el = ref.current;
			const r = el?.getBoundingClientRect();
			const next = !r || sheetTop == null ? 0 : Math.max(0, Math.min(r.height - 160, r.bottom - sheetTop));
			setCover((was) => (Math.abs(was - next) < 24 && next !== 0 ? was : Math.round(next)));
		};
		read();
		if (sheetTop == null) return;
		let t = 0;
		const later = () => { window.clearTimeout(t); t = window.setTimeout(read, 200); };
		window.addEventListener("scroll", later, true);
		window.addEventListener("resize", later);
		return () => { window.clearTimeout(t); window.removeEventListener("scroll", later, true); window.removeEventListener("resize", later); };
	}, [ref, sheetTop, mounted]);
	return cover;
}

// ── what's selected, in words ─────────────────────────────────────────────

// The experiment's results over time (detail endpoint; identity v0.5.474
// serves cloud apps from the run store). Cached per experiment.
// `tried`: every version with a ledger row at ANY step. A version a gate
// stopped at its first step has no row for the experiment's metric, yet it ran.
// The detail read is shared with the map's own list (hooks/useExperimentDetail): one read, one answer on every surface.
const useSeries = useExperimentDetail;

/** The workflow's failed runs that named a version, newest first, as version → reason:
 *  one small server-filtered read (state=failed, this workflow, 7 days), only for the
 *  panel. Refreshed with the runs. */
function useFailedVersionRuns(app: string, loop: string): ReadonlyMap<string, string> {
	const [m, setM] = useState<ReadonlyMap<string, string>>(() => new Map());
	const load = useCallback(() => {
		if (!loop) { setM(new Map()); return () => {}; }
		let live = true;
		const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
		me.listRuns({ since, limit: 100, state: "failed", workflow: `${app}:${loop}` }).then((r) => {
			if (!live) return;
			const out = new Map<string, string>();
			// A run that never started for lack of room (storage quota) is not the version's failure.
			for (const run of r.runs || []) if (run.version && run.app === app && !skipKind(run.reason) && !out.has(run.version)) out.set(run.version, run.reason || "");
			setM(out);
		}).catch(() => {});
		return () => { live = false; };
	}, [app, loop]);
	useEffect(() => load(), [load]);
	useStudioRefetch(["runs"], () => { load(); });
	return m;
}

/** What Claude Code is doing on an app's experiments, and the clock its "as of" is said by. */
function useClaudeWork(app: string) {
	const list = useTerminals();
	const terminals = useMemo(() => terminalsByExperiment(list, app), [list, app]);
	const work = useAppWork(app);
	const cloud = useCloudSession();
	return { terminals, work, cloud, now: useMinute(work.size > 0) };
}

/** The panel's content renders at a lower priority than the map around it: a click picks the node, the camera starts
 *  to glide and the map redraws first, and the panel (hundreds of rows of words behind it) follows in interruptible
 *  slices instead of one long task in front of the glide (2026-12-17, operator: "when clicking a node, camera
 *  transition is lagging"; the camera began 30-50 ms after the click at full speed, 100-230 ms at 4x CPU). Closing
 *  is immediate: nothing is kept once there is no panel. */
function DeferredPanel({ node }: { node: React.ReactNode }) {
	const deferred = useDeferredValue(node);
	return <>{node ? deferred : null}</>;
}

/** One folded section of the experiment panel (2026-12-07, operator: "the
 *  experiment panel is too complex, optimize layout"): a one-line header until
 *  opened; open or shut is remembered per browser. Renders nothing when empty. */
function Fold({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
	const [shut, toggle] = useCollapse(`exp-panel:${id}`, true);
	return (
		<section data-fold={id}>
			<button type="button" onClick={toggle} aria-expanded={!shut}
				className="flex w-full items-center gap-1.5 py-2 text-left text-caption font-medium text-ink-800 hover:text-ink-900">
				<ChevronRight className={cn("h-3.5 w-3.5 flex-shrink-0 text-ink-600 transition-transform", !shut && "rotate-90")} aria-hidden />
				<span>{title}</span>
				{hint && <span className="ml-auto truncate text-micro font-normal text-ink-600">{hint}</span>}
			</button>
			{!shut && <div className="space-y-3 pb-3 pl-5">{children}</div>}
		</section>
	);
}

/** The comparison lum.id made for an experiment, in words (`lib/experiment-verdict`). */
function VerdictBox({ v, experiment }: { v: VerdictWords; experiment: string }) {
	// The guide's "Read the verdict" rings this (data-guide experiments.verdict, scoped by data-guide-experiment): with no
	// ledger rows the answer table isn't drawn, and the step said the control wasn't there over this very box (2026-12-20).
	return (
		<div data-exp-verdict data-guide="experiments.verdict" data-guide-experiment={experiment} data-separated={v.separated == null ? "" : String(v.separated)} className="rounded-lg border border-ink-200 bg-muted/40 px-2.5 py-2">
			<div className={cn("flex items-center gap-1.5 text-caption font-semibold", TONE_TEXT[v.tone])}><span className={cn(dot(v.tone), "flex-shrink-0")} />{v.head}</div>
			<p className="mt-0.5 text-caption leading-relaxed text-ink-700">{v.detail}</p>
		</div>
	);
}

function ExperimentDetail({ app, e, siblings, initialPicked, panel = false, onClose, onBack, backLabel, style, onCompare, onPickVersion, pickedVersion, spec, specText, onForm, onDelete }: {
	/** Delete it from the app (asks first); absent when the app can't be changed here. */
	onDelete?: () => void;
	/** The app's other experiments: a version name two of them share is not told apart by an unnamed run. */
	siblings?: MeExperiment[];
	/** The app's spec (and its text): the feedback steps of the experiment's workflow. */
	spec?: import("@/lib/app-spec").AppSpec; specText?: string;
	/** A version card was clicked: select it (graph + panel). */
	onPickVersion?: (arm: string) => void; pickedVersion?: string | null;
	app: string; e: MeExperiment;
	/** Versions ticked when it opens (Compare's back link). */
	initialPicked?: string[];
	/** Set when a setup (version) is selected: pick another to compare it with. */
	onCompare?: () => void;
	/** Told when a form (Add versions) takes the panel, so the map widens it. */
	onForm?: (open: boolean) => void;
	/** Shown over the map (a panel at its right edge) rather than under it. */
	panel?: boolean; onClose?: () => void; style?: React.CSSProperties;
	/** Back to the workflow it belongs to (the ← arrow and Esc), when the map draws that workflow. */
	onBack?: () => void; backLabel?: string;
}) {
	const L = useAppWords(app);
	const enter = usePanelEnter();
	const cc = useClaudeWork(app);
	// A session's notes say what it is about, before anything was measured.
	const tracked = panel && L.has("experiment");
	const notes = useSessionNotes(app, e.id, tracked);
	const glided = useAfterGlide(`${app}:${e.id}`);
	const seriesData = useSeries(app, e.id);
	// The experiment as the richer of its two reads says it (the list's state can be older than, or blind to, the
	// detail's — onboarding listed "None of its versions has run yet" above six runs, 2026-12-20).
	// …and never as "none has run" over its own runs list (servedFromRuns: the list's read can land before the detail's).
	const [ownRuns, setOwnRuns] = useState<MeCycleListItem[] | null>(null);
	const ex = useMemo(() => servedFromRuns(servedExperiment(e, seriesData), ownRuns), [e, seriesData, ownRuns]);
	const st = experimentStatus(ex, L);
	// "Add versions" opens a sheet; a shared experiment is the operator's, not the reader's to edit.
	const [adding, setAdding] = useState(false);
	// One page (2026-12-09, operator: "details - can show by default but need to be
	// simplified"): the answer, the next step, then one plain list of folds. It was
	// the answer alone with the rest behind "Details →" (2026-12-07, "One answer only").
	useEffect(() => { onForm?.(panel && adding); }, [panel, adding, onForm]);
	useEffect(() => () => onForm?.(false), [onForm]);
	const addVersions = !e.shared && (
		<Button size="sm" variant={roundOver(e) ? "accent" : "ghost"} onClick={() => setAdding(true)} data-guide="experiments.add_versions" data-guide-experiment={e.id}><Plus className="w-3.5 h-3.5" /> Add {L.many("version")}</Button>
	);
	// In the panel, the form takes the panel's place (Back / Esc return); only
	// the page view, which has no panel, still opens it as a popup.
	const addSheet = adding && !panel && <AddVersions app={app} e={e} onClose={() => setAdding(false)} />;
	const series = seriesData?.series ?? null;
	const versions = versionsOf(ex, seriesData?.tried);
	// Lines in DECLARED version order, so colours follow the version. A series
	// the server only GUESSED a version for (arm_inferred: runs that named none,
	// filed under "current") is left off: on kol_alpha it averaged 13M ticks
	// against the experiment's own 122k for that version.
	const isInferred = (x: { arm_inferred?: boolean }) => !!x.arm_inferred;
	const unlabelledRuns = (series || []).filter((x) => isInferred(x as { arm_inferred?: boolean })).reduce((a, x) => a + x.points.length, 0);
	// Only this experiment's own declared versions: the server's series read
	// has filled in runs of OTHER experiments on the same workflow (MLSys
	// "SLA concurrency" drew sla_model_size's llm_1_7b as its best so far
	// while saying none of its versions had run, 2026-11-25).
	const declared = new Set(versions.map((v) => v.id));
	const own = (x: { variant_id: string }) => declared.size === 0 || declared.has(x.variant_id);
	const evo: EvoSeries[] = (series || []).filter((x) => !isInferred(x as { arm_inferred?: boolean }) && own(x))
		.map((s) => ({ s, i: versions.findIndex((v) => v.id === s.variant_id) }))
		.sort((a, b) => (a.i < 0 ? 99 : a.i) - (b.i < 0 ? 99 : b.i))
		.map(({ s }) => ({
			id: s.variant_id,
			label: versions.find((v) => v.id === s.variant_id)?.label ?? humanId(s.variant_id),
			points: s.points,
		}));
	const metric = e.metric?.name || e.metric_name;
	const m = metric ? humanMetric(metric) : null;
	const hib = !(e.higher_is_better === false || e.metric?.higher_is_better === false);
	const labelOf = (arm: string) => versions.find((v) => v.id === arm)?.label ?? humanId(arm);
	const colorOf = (arm: string) => Math.max(0, versions.findIndex((v) => v.id === arm));
	// The comparison lum.id made: the leader, its difference to the rival and that difference's 95% range.
	const verdict = experimentVerdict(ex, { label: labelOf, fmt: (v) => fmtMetricValue(v, m?.unit ?? "", metric || ""), metricLabel: m?.label });
	// Each version at each feedback step of its workflow (renders once a result lands).
	const steps = useMemo(() => experimentSteps(spec, e, specText), [spec, e, specText]);
	const limits = useMemo(() => limitsOf(spec, e), [spec, e]);
	// Its workflow's service steps (Workload → Hardware → Compose): each run shows them.
	const quietStages = useMemo(() => {
		const wf = spec?.workflows.find((w) => w.id === experimentLoop(e));
		return wf ? chainStages(wf.steps).filter((s) => s.module).map((s) => s.use) : [];
	}, [spec, e]);
	// One read of the ledger rows for the spend and holdout lines — and for the
	// evolution: ONE number per version per step (2026-11-28). The served series
	// averages a version's simulator and GPU results (0.6B "80.9" = 86.49 and
	// 75.31); the rows keep them apart, and the story is told at the last step.
	const expRows = useExperimentRows(app, e.id);
	const byStep = useMemo(() => (expRows?.length && metric ? seriesFromRows(expRows.filter(own), metric, steps) : null), [expRows, metric, steps]); // eslint-disable-line react-hooks/exhaustive-deps
	const evoIn: EvoSeries[] = byStep?.series.length
		? byStep.series.map((s) => ({ id: s.id, label: labelOf(s.id), points: s.points }))
			.sort((a, b) => { const i = versions.findIndex((v) => v.id === a.id), j = versions.findIndex((v) => v.id === b.id); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); })
		: evo;
	// A tie at the story's step is decided by that step's next declared metric.
	const tieBreakers = useMemo((): TieBreaker[] => {
		if (!byStep || !expRows || !metric) return [];
		const at = byStep.steps[byStep.steps.length - 1];
		const st = steps.find((x) => x.step === at);
		return (st?.metrics ?? []).filter((x) => x.name !== metric && (x.better === "higher" || x.better === "lower")).map((x) => {
			const means = meansByStep(expRows, x.name, steps);
			const values: Record<string, number> = {};
			for (const [v, per] of means) { const c = per.get(at); if (c) values[v] = c.mean; }
			const h = humanMetric(x.name);
			return { name: x.name, label: h.label, unit: h.unit, higherIsBetter: x.better !== "lower", values };
		});
	}, [byStep, expRows, metric, steps]);
	const evolution = useMemo(() => buildEvolution(
		evoIn.map((x) => ({ id: x.id, points: x.points })),
		{
			runningMean: byStep?.series.length ? false : !!seriesData?.runningMean, minSamples: e.min_samples, higherIsBetter: hib,
			declaredArms: versions.map((v) => v.id),
			decided: !!e.criteria_met && e.comparable !== false, winner: bestOf(e),
			...(e.ranked ? { ranking: { best: e.ranked.best, tied: e.ranked.tied, over: e.ranked.over, decidedBy: e.ranked.decidedBy } } : {}),
			steps: byStep?.steps, stepLabels: byStep?.stepLabels, tieBreakers,
		},
	// eslint-disable-next-line react-hooks/exhaustive-deps
	), [series, byStep, tieBreakers, seriesData?.runningMean, e.id, e.min_samples, hib, e.criteria_met, e.best_variant, e.ranked, e.comparable]);
	// Esc closes the panel wherever focus is (the map keeps focus after a click).
	useEffect(() => {
		if (!panel) return;
		// With a workflow to go back to, Esc goes back to it, as the arrow does (2026-12-10,
		// operator: "experiment panel should also have a return button to its workflow parent").
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape") return;
			if (adding) { setAdding(false); return; }
			if (onBack) { if (!ev.defaultPrevented && !document.querySelector('[role="menu"], [role="listbox"]')) onBack(); return; }
			onClose?.();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [panel, onClose, onBack, adding]);
	const loop = e.dispatch?.loop || e.loops?.[0];
	// What the research is aiming for, when the experiment declares it.
	const rawTarget = (e.metric as { target?: unknown } | undefined)?.target;
	const target = typeof rawTarget === "number" && Number.isFinite(rawTarget) ? rawTarget : null;
	const q = (e as { description?: string }).description;
	const spark = !(evolution && metric && e.comparable !== false) && evo.some((x) => x.points.length > 1) && !!metric;
	const tagOf = (id: string) => { const v = versions.find((x) => x.id === id); return v ? { text: v.tag, className: TAG_CLS[v.tag] ?? TAG_CLS.current } : null; };
	const note = comparabilityNote(e, L);
	// Versions saved a moment ago that the installed app doesn't have yet (lib/pending-versions): listed already, and why
	// they can't run yet in words (2026-12-20: the new version showed only after ~90 s of "syncing…").
	const pendingNote = pendingVersionsWords((e.pending_arms || []).map((id) => versionLabel(e, id)));
	// Its workflow's failed runs (the runs feed, newest first): a version whose
	// latest run failed before any result is said as such, with the reason.
	const runFailed = useFailedVersionRuns(app, panel && !e.shared ? experimentLoop(e) : "");
	const nextWords = e.shared ? "" : nextStepWords(ex, steps.map((x) => x.step), seriesData?.tried, [...runFailed.keys()], { compareInline: true, words: L });
	const progress = useMemo(() => versionProgress(expRows, steps.map((x) => x.step)), [expRows, steps]);
	const evidence = <EvidenceGrid app={app} e={e} steps={steps} limits={limits} quietStages={quietStages} onPickVersion={onPickVersion} pickedVersion={pickedVersion} />;
	const hasResults = versions.some((v) => v.n > 0) || !!expRows?.length;
	// Results and compare are one table (2026-12-11): tick the versions with a result, then "Compare N".
	// The ticks outlive this panel (it is keyed by its experiment and unmounts when a run or a version opens): kept per tab.
	const [picked, setPicked] = useState<string[]>(() => startPicks(app, e.id, initialPicked, (id) => versions.some((v) => v.id === id), MAX_SIDES));
	useEffect(() => { savePicks(app, e.id, picked); }, [app, e.id, picked]);
	const compare = useMemo(() => ({
		ids: new Set(versions.filter((v) => v.n > 0).map((v) => v.id)),
		picked,
		onToggle: (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_SIDES ? p : [...p, id])),
		max: MAX_SIDES,
		href: picked.length >= 2 ? compareHref(app, { versions: picked.map((version) => ({ exp: e.id, version })) }) : null,
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}), [versions.map((v) => `${v.id}:${v.n}`).join(","), picked, app, e.id]);
	const answer = <EvidenceGrid app={app} e={e} steps={steps} limits={limits} quietStages={quietStages} onPickVersion={onPickVersion} pickedVersion={pickedVersion} compact runFailed={runFailed} compare={compare} />;
	const costs = (
		<>
			{/* Is a version really better than the baseline on the same items? Renders only when a step reports paired_delta (consulting session). */}
			<PairedDelta steps={steps} rows={expRows} label={labelOf}
				baseline={typeof e.baseline === "string" ? e.baseline : (e.baseline as { arm?: string } | null)?.arm ?? null}
				metric={metric || undefined} metricLabel={m?.label} higherIsBetter={!(e.higher_is_better === false || e.metric?.higher_is_better === false)} />
			{/* What it cost, was it worth it, does the cheap step predict the next (MLSys session, PR 324). */}
			<ExperimentSpend app={app} e={e} steps={steps} rows={expRows ?? undefined} chart={!panel} />
			{/* Which step may read held-out data, who has, and how many trials (MLSys session, PR 329). */}
			<HoldoutLine specText={specText ?? ""} workflow={experimentLoop(e)} steps={steps.map((x) => x.step)} rows={expRows} label={(v) => humanId(v)} />
		</>
	);
	const grid = <>{evidence}{costs}</>;

	const head = (
		<>
			{panel && (
				<div className="flex items-center gap-1">
					{onBack && (
						<button type="button" onClick={onBack} aria-label={backLabel ?? `Back to its ${L.one("workflow")}`} title={`${backLabel ?? `Back to its ${L.one("workflow")}`} (Esc)`} data-back-to-workflow
							className="-ml-1 mr-1 inline-flex h-6 items-center rounded-md px-1 text-ink-700 hover:bg-ink-100 hover:text-ink-900">
							<ArrowLeft className="h-3.5 w-3.5" />
						</button>
					)}
					<span className="eyebrow text-plum-700">{L.One("experiment")}</span>
					<span className="ml-auto" />
					{/* The same frame as a workflow's panel: its verbs beside its name. */}
					<button type="button" aria-label="Ask about it" title="Ask the chat where it stands and what to do next"
						onClick={() => window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt: `Where does the ${experimentLabel(e)} experiment stand, and what should I do next?`, context: { app, loop } } }))}
						className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-700 hover:bg-ink-100 hover:text-ink-900"><MessagesSquare className="h-3.5 w-3.5" /></button>
					<ClaudeCodeButton claudeRef={refForExperiment(app, e.id, pickedVersion || undefined)} label={pickedVersion ? `Open ${L.one("version")} ${pickedVersion} in Claude Code` : `Open this ${L.one("experiment")} in Claude Code`} className="h-6 w-6" />
					{onDelete && <button type="button" onClick={onDelete} aria-label={`Delete this ${L.one("experiment")}`} title={`Delete this ${L.one("experiment")} (asks first)`} data-delete-experiment
						className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-700 hover:bg-brick-50 hover:text-brick-700"><Trash2 className="h-3.5 w-3.5" /></button>}
					<button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)"
						className="ml-auto -mr-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100 hover:text-ink-900">
						<X className="h-3.5 w-3.5" />
					</button>
				</div>
			)}
			{panel ? (
				// The panel's title is the name the list and the map use; the question under it (2026-12-20: the panel
				// was titled with the question, so it and its list row read as two different experiments).
				<div>
					<div className="text-title font-semibold leading-snug text-ink-900" data-exp-title>{experimentLabel(e)}</div>
					{q && q !== experimentLabel(e) && <div className="text-caption leading-snug text-ink-700" data-exp-question>{q}</div>}
				</div>
			) : (
				<div>
					<div className="text-body font-semibold text-ink-900">{experimentLabel(e)}</div>
					{q && <div title={q} className="text-meta text-ink-700">{q}</div>}
				</div>
			)}
			{(!panel || !hasResults) && (
				<div className={cn("flex items-start gap-1.5 font-medium leading-snug", panel ? "text-caption" : "text-meta", TONE_TEXT[st.tone])}>
					<span className={cn(dot(st.tone), "mt-[0.4em] flex-shrink-0")} />{st.text}
				</div>
			)}
			{/* The procedure, one sentence: what the next move is (any gated chain). */}
			{nextWords && !panel && <p className="text-micro text-ink-800" data-next-step>{nextWords}</p>}
			{sharedLine(e) && <p className={cn("text-plum-700", panel ? "text-caption" : "text-micro")}>{sharedLine(e, L)}</p>}
		</>
	);
	// Every version at the same number: a flat line ranks nothing (MLSys: 14
	// designs at 22.4 tok/s). Say so instead; the grid's tie-breaker decides.
	const tiedAt = (() => {
		const means = (evolution?.chain ?? []).map((c) => c.mean).filter((x): x is number => x != null);
		if (means.length < 2) return null;
		const shown = means.map((x) => fmtMetricValue(x, m?.unit ?? "", metric || ""));
		return shown.every((x) => x === shown[0]) ? shown[0] : null;
	})();
	const chart = tiedAt ? (
		<p className="rounded-lg bg-muted/50 px-2.5 py-2 text-caption text-ink-700">Every {L.one("version")} scores {m?.label ? `${m.label} ` : ""}{tiedAt} so far — nothing to chart yet; the next metric decides (see each step).</p>
	) : series === null ? (
		<div className="h-24 lumen-skeleton rounded-lg" role="status" aria-label="Loading how it evolved" />
	) : evolution && metric && e.comparable !== false ? (
		// Comparable versions: Novix's best-so-far story on one axis.
		<BestScoreChart evo={evolution} labelOf={labelOf} colorOf={colorOf} metricKey={metric} unit={m?.unit ?? ""}
			higherIsBetter={hib} minSamples={Math.max(1, e.min_samples || 1)} target={target}
			gate={gateLine(steps, metric, evolution.step)}
			failedAt={e.best_failed_gate ? humanId(e.best_stopped_at || "") : null} untitled={panel} />
	) : spark ? (
		// Measured differently: one small chart per version, never ranked. Each
		// row names its version and state, so no separate version list follows.
		<EvolutionChart series={evoIn} steps={byStep?.steps} stepLabels={byStep?.stepLabels} metricKey={metric!} unit={m?.unit ?? ""} higherIsBetter={hib} tagOf={tagOf}
			comparable={false} unlabelledRuns={unlabelledRuns} alreadyMeans={!!seriesData?.runningMean} />
	) : null;
	// Every declared version, run or not, with its count and mean (`versionsOf`).
	const roster = (
		<ul className="space-y-1" data-exp-versions>
			{versions.map((v) => (
				<li key={v.id} className="flex items-center gap-2 text-caption" data-version-row={v.id}>
					<span className="font-medium text-ink-900 min-w-0 truncate">{v.label}</span>
					<span className={cn("px-1.5 rounded-full border text-nano font-medium flex-shrink-0", TAG_CLS[v.tag] ?? TAG_CLS.current)}>{v.tag}</span>
					<span className="ml-auto text-ink-600 tabular-nums truncate">{v.line}</span>
				</li>
			))}
		</ul>
	);
	// The versions in the order they were tried, each with its state — unless
	// the spark rows above already name each one.
	const chain = spark ? null : evolution ? (
		<VersionChain chain={evolution.chain} labelOf={labelOf} valueOf={(v) => fmtMetricValue(v, m?.unit ?? "", metric || "")} onPick={onPickVersion} picked={pickedVersion} progress={progress} />
	) : roster;
	const links = (
		<>
			{onCompare && (
				<Button size="sm" variant="ghost" onClick={onCompare}>Compare with…</Button>
			)}
			<Button size="sm" variant="ghost"
				onClick={() => window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt: `Where does the ${experimentLabel(e)} experiment stand, and what should I do next?`, context: { app, loop } } }))}>
				<MessagesSquare className="w-3.5 h-3.5" /> Ask about it
			</Button>
			<ClaudeCodeButton claudeRef={refForExperiment(app, e.id, pickedVersion || undefined)} label="Open in Claude Code" labeled />
		</>
	);

	if (panel && adding) {
		// Add versions shifts this panel to the form (wider, like the workflow
		// panel's own forms) instead of stacking a popup on it.
		// The map sizes its panels with an inline width, which outranks the
		// class: widen the style itself, as the workflow panel's forms do.
		const wider = style ? { ...style, width: Math.max(Number(style.width) || 0, 600) } : style;
		return (
			<div role="dialog" aria-label={`Add ${L.many("version")}: ${experimentLabel(e)}`} style={wider}
				className={cn("absolute right-3 top-12 z-[6100] flex w-[37.5rem] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3", enter)}>
				<div className="flex items-center gap-2 border-b border-ink-100 px-3.5 pb-2.5 pt-3">
					<button type="button" onClick={() => setAdding(false)} aria-label={`Back to ${experimentLabel(e)}`} title="Back (Esc)"
						className="-ml-1 inline-flex h-6 items-center rounded-md px-1 text-ink-700 hover:bg-ink-100 hover:text-ink-900">
						<ArrowLeft className="h-3.5 w-3.5" />
					</button>
					<div className="min-w-0">
						<div className="eyebrow text-plum-700">Add {L.many("version")}</div>
						<div className="truncate text-title font-semibold text-ink-900">{experimentLabel(e)}</div>
					</div>
				</div>
				<div className="flex min-h-0 flex-1 flex-col px-3.5 py-3">
					<AddVersionsBody app={app} e={e} onDone={() => setAdding(false)} />
				</div>
			</div>
		);
	}
	if (panel) {
		// A side sheet: who/what/status pinned on top, the evidence scrolls, the
		// next step pinned at the foot — it never scrolls out of reach.
		return (
			<div role="dialog" aria-label={`${L.One("experiment")}: ${experimentLabel(e)}`} style={style}
				className={cn("absolute right-3 top-12 z-[6100] flex w-[24rem] max-w-[48%] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 2xl:w-[28rem]", enter)}>
				{/* No comparison yet (nothing run): the guide's "open this experiment" step rings its heading, the experiment
				    itself, never "That control isn't on this page yet" over the open panel (2026-12-21 fresh-user pass, shot 79). */}
				<div className="space-y-1 border-b border-ink-100 px-3.5 pb-2.5 pt-3"
					data-guide={verdict ? undefined : "experiments.verdict"} data-guide-experiment={verdict ? undefined : e.id}>{head}</div>
				{/* The answer open, the rest folded in one list (2026-12-09). */}
				<div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-3.5 py-3">
					{note && <p className="rounded-lg bg-muted/50 px-2.5 py-2 text-micro leading-relaxed text-ink-700">{note}</p>}
					{pendingNote && <p role="status" data-exp-pending-versions className="rounded-lg bg-muted/50 px-2.5 py-2 text-micro leading-relaxed text-ink-700">{pendingNote}</p>}
					{tracked && isArchived(e) && <WakeUp claudeRef={refForExperiment(app, e.id)} sleptAt={e.slept_at} L={L} />}
					<WorkStatus app={app} terminals={cc.terminals.get(e.id)} cloud={cloudOn(cc.cloud, app, e.id)} work={cc.work.get(e.id)} now={cc.now} />
					{notes && <SessionNotes notes={notes} />}
					{notes?.lastCheck && <LastCheckLine last={notes.lastCheck} L={L} />}
					{verdict && <VerdictBox v={verdict} experiment={e.id} />}
					{answer}
					{/* The answer table is drawn from ledger rows; with none, every declared version is still listed. */}
					{expRows && !expRows.length && roster}
					{nextWords && <p className="text-caption leading-relaxed text-ink-700" data-next-step>{nextWords}</p>}
					{/* The rest, one plain list: each row opens in place (remembered per browser). */}
					<div className="divide-y divide-ink-100 border-y border-ink-100" data-exp-more>
						{/* ONE fold for progress and cost (2026-12-10, operator: "how it evolved and cost
						    and evidence - I don't see much difference … consolidate"). Both drew best so
						    far, once against versions tried and once against spend, and the version list
						    repeated the answer table. Now: the chart once, then the spend in words. */}
						<Fold id="evolved" title="How it evolved, and what it cost" hint={evolution?.chain.length ? L.n(evolution.chain.length, "version") : undefined}>{chart}{!chart && chain}{costs}</Fold>
						{/* The step-by-step grid only says more than the answer when there are steps to tell apart. */}
						{steps.length > 1 && <Fold id="steps" title="Each step" hint={`${steps.length} steps`}>{evidence}</Fold>}
					</div>
					{spec && glided && <ExperimentRuns app={app} e={e} spec={spec} siblings={siblings} results={ex.n_results || 0} onRuns={setOwnRuns} notes={tracked ? notes : undefined} tracked={tracked} />}
				</div>
				<div className="space-y-1 border-t border-ink-100 bg-muted/30 px-3 py-2">
					<RunVersions app={app} e={e} tried={seriesData?.tried} selected={picked} compact />
					{(addVersions || onCompare) && (
						<div className="flex flex-wrap items-center justify-end gap-1.5">
							{addVersions}
							{onCompare && <Button size="sm" variant="ghost" onClick={onCompare}>Compare with…</Button>}
						</div>
					)}
				</div>
				{addSheet}
			</div>
		);
	}
	return (
		<div className="rounded-xl border border-ink-200 bg-card p-3 space-y-2.5 animate-lumen-rise">
			{head}
			{note && <div className="text-caption text-ink-700">{note}</div>}
			{pendingNote && <div role="status" data-exp-pending-versions className="text-caption text-ink-700">{pendingNote}</div>}
			{chart}
			{grid}
			{chain}
			<RunVersions app={app} e={e} tried={seriesData?.tried} />
			<div className="flex items-center gap-2 flex-wrap pt-0.5">{addVersions}{links}</div>
			{addSheet}
		</div>
	);
}

/** A version's own panel (2026-11-27: "when selecting a leaf node, the pop-up
 *  panel only shows its parent"): where it stands, its numbers, and its verbs. */
/** An experiment's runs, as the workflow panel's boxes: a box opens its run's panel, shift-click picks for Compare
 *  (2026-12-13, operator: "workflow panel don't show runs, but move them to the experiment panel"). */
/** How many of a workflow's runs the experiment panel reads while looking for this experiment's first. */
const EXPERIMENT_RUNS_SEARCH_MAX = 1000;
function ExperimentRuns({ app, e, spec, siblings, results = 0, onRuns, notes, tracked = false }: { app: string; e: MeExperiment; spec: import("@/lib/app-spec").AppSpec; siblings?: MeExperiment[];
	/** The results the panel's table counts (the richer of the list and detail reads): never contradicted here. */
	results?: number;
	/** Told this install's runs of this experiment (null while reading), so the panel's status never says none has run
	 *  over a list of runs (2026-12-21 pass, item 3). */
	onRuns?: (runs: MeCycleListItem[] | null) => void;
	/** A session of Claude Code (the app has its own word for experiments): what it checked stands in its notes, not in runs. */
	tracked?: boolean; notes?: SessionNotesData | null }) {
	const L = useAppWords(app);
	const loop = experimentLoop(e);
	const wf = spec.workflows.find((w) => w.id === loop);
	const [limit, setLimit] = useState(100);
	const study = useMemo(() => ({ id: e.id, branches: versionsOf(e).map((v) => v.id) }), [e]);
	const { cycles, earlier, reload } = useCycles(app, wf ? loop : null, limit, study);
	// Rows recorded under a workflow since retired (Serving Lab: "gpu_run_home", folded into "gpu_run" on 12-14) name
	// that workflow in dims.chain and their run in cycle_ts: read that workflow's runs too and match by the row's run.
	const rows = useExperimentRows(app, e.id);
	const oldLoop = useMemo(() => {
		for (const r of rows || []) { const c = r.dims?.chain; if (c && c !== loop && !spec.workflows.some((w) => w.id === c)) return c; }
		return "";
	}, [rows, loop, spec]);
	const { cycles: oldCycles } = useCycles(app, oldLoop || null, 200);
	const rowTs = useMemo(() => new Set((rows || []).map((r) => r.cycle_ts).filter(Boolean) as string[]), [rows]);
	const runs = useMemo(() => {
		if (!cycles) return null;
		const mine = runsOfExperiment(cycles, e, siblings);
		if (!oldCycles) return mine;
		const seen = new Set(mine.map((c) => c.ts));
		const older = oldCycles.filter((c) => !seen.has(c.ts) && (rowTs.has(c.ts) || runsOfExperiment([c], e, siblings).length));
		return [...mine, ...older].sort((a, b) => (dirIdToSec(b.ts) ?? 0) - (dirIdToSec(a.ts) ?? 0));
	}, [cycles, oldCycles, e, rowTs, siblings]);
	// Runs of an earlier install of the app: folded under the list, never this experiment's runs (lib/this-install).
	const earlierRuns = useMemo(() => runsOfExperiment(earlier, e, siblings), [earlier, e, siblings]);
	useEffect(() => { onRuns?.(runs); }, [runs, onRuns]);
	const canMore = ((cycles?.length ?? 0) + earlier.length) >= limit;
	// The workflow's runs come newest first, 100 a page, and this experiment's are filtered out of them: a sibling
	// experiment that ran more recently fills the first page and this one read "No runs of this experiment yet" with
	// its runs one page down (2026-12-17, operator: Serving Lab "Concurrency × model", 44 results, none shown). So
	// while the filtered list is empty and older runs exist, read the next page, up to EXPERIMENT_RUNS_SEARCH_MAX.
	const searching = !!runs && runs.length === 0 && canMore && limit < EXPERIMENT_RUNS_SEARCH_MAX;
	useEffect(() => { if (searching) setLimit((l) => l + 100); }, [searching, limit]);
	if (!wf) return null;
	const none = tracked && !results && !!runs && !runs.length && !earlierRuns.length && !searching;
	// Its last check stands above, or its notes are still being read.
	if (none && (notes === undefined || notes?.lastCheck)) return null;
	return (
		<section aria-label={`Its ${L.many("run")}`} className="space-y-1.5" data-exp-runs>
			<h3 className="eyebrow">Its {L.many("run")}{runs?.length ? ` · ${runs.length}` : ""}</h3>
			<RunsView app={app} wf={wf} cycles={searching ? null : runs} canMore={canMore} onMore={() => setLimit((l) => l + 100)}
				onChanged={() => void reload()}
				empty={none ? `No ${L.many("run")} are saved here yet. /lumid:check in its terminal runs the repository's own tests.` : experimentRunsEmptyWords({ results, scanned: cycles?.length ?? limit, more: canMore }, L)} earlier={earlierRuns} />
		</section>
	);
}

function VersionPanel({ app, e, version, style, onClose, onBack, onCompare }: {
	app: string; e: MeExperiment; version: string; style?: React.CSSProperties;
	onClose: () => void; onBack: () => void; onCompare: () => void;
}) {
	const L = useAppWords(app);
	const enter = usePanelEnter();
	const versionSeries = useSeries(app, e.id);
	const v = versionsOf(e, versionSeries?.tried).find((x) => x.id === version);
	const agg = e.variants?.[version];
	const metric = e.metric?.name || e.metric_name || "";
	const m = metric ? humanMetric(metric) : null;
	const val = (n: number) => fmtMetricValue(n, m?.unit ?? "", metric);
	const arm = (e.arms || []).find((a) => String(a.id) === version) as Record<string, unknown> | undefined;
	const settings = settingRows(arm);
	// One line per step from the ledger rows (the grid's own reading): the
	// served average mixes every step that reports the metric (MLSys: a
	// Simulate row with a Sandbox row), so a multi-step experiment shows steps.
	const { graph: vGraph } = useAppGraph(app);
	const vSteps = useMemo(() => (vGraph ? experimentSteps(vGraph.spec, e, vGraph.text) : []), [vGraph, e]);
	const vRows = useExperimentRows(app, e.id);
	// This version's own runs, each opening to its answer, its steps and its log
	// (2026-12-10, operator: "the version panel should show more details, like logs,
	// agent traces, and other observabilities"). A run names its version in
	// branch_label and its experiment in args.study.
	const vLoop = experimentLoop(e);
	const vWf = vGraph?.spec.workflows.find((w) => w.id === vLoop);
	const [vLimit, setVLimit] = useState(100);
	const { cycles: loopRuns, earlier: loopEarlier, reload: reloadRuns } = useCycles(app, vWf ? vLoop : null, vLimit);
	const ofVersion = (c: MeCycleListItem) => c.branch_label === version && (!c.args?.study || c.args.study === e.id);
	const vRuns = useMemo(() => loopRuns && loopRuns.filter(ofVersion), [loopRuns, version, e.id]); // eslint-disable-line react-hooks/exhaustive-deps
	const vEarlier = useMemo(() => loopEarlier.filter(ofVersion), [loopEarlier, version, e.id]); // eslint-disable-line react-hooks/exhaustive-deps
	const stepLines = useMemo(() => {
		if (vSteps.length < 2 || !vRows) return [];
		const ev = evidenceOf({ steps: vSteps, rows: vRows, metric, higherIsBetter: !(e.higher_is_better === false || e.metric?.higher_is_better === false), versions: [{ id: version }] });
		const cells = ev.cells.get(version);
		return cells ? ev.steps.map((st) => cellWords(cells.get(st.step)!, st)) : [];
	}, [vSteps, vRows, metric, e, version]);
	// Esc goes back to the experiment, as the arrow does (2026-12-10, operator: "the
	// version panel has no way to go back to the experiment panel" — the only way was
	// an "of <experiment> ›" line that didn't read as one).
	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape" || ev.defaultPrevented || document.querySelector('[role="menu"], [role="listbox"]')) return;
			onBack();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onBack]);
	return (
		<div role="dialog" aria-label={`${L.One("version")}: ${v?.label ?? humanId(version)}`} style={style}
			className={cn("absolute right-3 top-12 z-[6100] flex flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3", enter)}>
			<div className="space-y-1 border-b border-ink-100 px-3.5 pb-2.5 pt-3">
				<div className="flex items-center gap-2">
					<button type="button" onClick={onBack} aria-label={`Back to ${experimentLabel(e)}`} title={`Back to ${experimentLabel(e)} (Esc)`} data-back-to-experiment
						className="-ml-1 inline-flex h-6 items-center rounded-md px-1 text-ink-700 hover:bg-ink-100 hover:text-ink-900">
						<ArrowLeft className="h-3.5 w-3.5" />
					</button>
					<span className="eyebrow text-plum-700">{L.One("version")}</span>
					<span className="ml-auto" />
					<ClaudeCodeButton claudeRef={refForExperiment(app, e.id, version)} label={`Open ${L.one("version")} ${v?.label ?? humanId(version)} in Claude Code`} className="h-6 w-6" />
					<button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100"><X className="h-3.5 w-3.5" /></button>
				</div>
				<div className="text-title font-semibold leading-snug text-ink-900">{v?.label ?? humanId(version)}</div>
				<div className="text-caption text-ink-700">of {experimentLabel(e)}</div>
				{v && <div className="flex items-center gap-1.5"><span className={cn("rounded-full border px-1.5 text-nano font-medium", TAG_CLS[v.tag] ?? TAG_CLS.current)}>{v.tag}</span><span className="text-caption text-ink-700">{v.line}</span></div>}
			</div>
			<div className="scrollbar-hide min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
				{v?.description && <p className="text-caption text-ink-800">{v.description}</p>}
				{stepLines.length > 0 && (
					<section className="space-y-1">
						<h3 className="eyebrow">Each step</h3>
						<ul className="space-y-0.5 text-caption text-ink-800">{stepLines.map((l) => <li key={l}>{l}</li>)}</ul>
					</section>
				)}
				{agg && agg.n > 0 && m && vSteps.length < 2 && (
					<dl className="grid grid-cols-3 gap-2 text-center">
						<div className="rounded-lg border border-ink-100 px-2 py-1.5"><dt className="eyebrow">Average</dt><dd className="font-mono text-meta tabular-nums text-ink-900">{val(agg.mean)}</dd></div>
						<div className="rounded-lg border border-ink-100 px-2 py-1.5"><dt className="eyebrow">Latest</dt><dd className="font-mono text-meta tabular-nums text-ink-900">{agg.last != null ? val(agg.last) : "—"}</dd></div>
						<div className="rounded-lg border border-ink-100 px-2 py-1.5"><dt className="eyebrow">Results</dt><dd className="font-mono text-meta tabular-nums text-ink-900">{agg.n}</dd></div>
					</dl>
				)}
				{m && <p className="text-micro text-ink-600">{m.label}{m.unit ? ` (${m.unit})` : ""} — {e.higher_is_better === false || e.metric?.higher_is_better === false ? "lower" : "higher"} is better</p>}
				{settings.length > 0 && (
					<section className="space-y-1">
						<h3 className="eyebrow">What it changes</h3>
						<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-caption">
							{settings.map(([k, x]) => (<Fragment key={k}><dt className="text-ink-600">{k}</dt><dd className="min-w-0 truncate font-mono text-micro text-ink-900" title={x}>{x}</dd></Fragment>))}
						</dl>
					</section>
				)}
				{vWf && (
					<section aria-label={`Its ${L.many("run")}`} className="space-y-1.5" data-version-runs>
						<h3 className="eyebrow">Its {L.many("run")}{vRuns?.length ? ` · ${vRuns.length}` : ""}</h3>
						<RunsView app={app} wf={vWf} cycles={vRuns} canMore={(loopRuns?.length ?? 0) >= vLimit} onMore={() => setVLimit((l) => l + 100)}
							onChanged={() => void reloadRuns()} empty={`No ${L.many("run")} of this ${L.one("version")} yet.`} earlier={vEarlier} />
					</section>
				)}
			</div>
			<div className="flex flex-wrap items-center gap-1.5 border-t border-ink-100 bg-muted/30 px-3 py-2">
				<RunVersions app={app} e={e} only={version} tried={versionSeries?.tried} />
				<Button size="sm" variant="ghost" onClick={onCompare} className="ml-auto">Compare with…</Button>
			</div>
		</div>
	);
}

/** Versions with results, each with a checkbox: two to five → Compare N. */
/** `bare`: inside a fold that already says "Compare versions · pick two or more". */
// How far the approval card covers the map's foot before it is measured.
// The experiment panel over the map: w-[22rem], 2xl:w-[26rem].
const PANEL_PX = 352, PANEL_PX_2XL = 416;

export default function ResearchMap({ app }: { app: string }) {
	const { data, reload } = useResearchData(app);
	const { graph, save } = useAppGraph(app);
	const L = useAppWords(app);
	// Where the summary tiles go: the chat rail's Summary section while the rail is
	// open beside the page, else here (a phone's rail covers the page, so never there).
	const railOpen = useRailTopVisible();
	const narrow = useIsNarrow(1024);
	const summarySlot = usePortalTarget(RAIL_SUMMARY_ID, railOpen && !narrow);
	const goalSlot = usePortalTarget(RAIL_GOAL_ID, railOpen && !narrow);
	// The space waits for both the spec and the experiments — or 8 s, so a slow
	// experiments read never leaves the map blank.
	const [waited, setWaited] = useState(false);
	useEffect(() => {
		setWaited(false);
		const t = window.setTimeout(() => setWaited(true), 8000);
		return () => window.clearTimeout(t);
	}, [app]);
	const mapReady = !!graph && (!!data || waited);
	// The space on a wide screen, or on any touch screen (a phone shows it too —
	// the list made the page run long, "can overlap with graph", 2026-11-27).
	// Both hooks on every render: `a() || b()` skipped the second while the first was true, and the page crashed (React
	// #311) when a window was narrowed to phone width or a tablet turned.
	const roomy = useWide(), coarse = useMedia("(pointer: coarse)");
	const wide = roomy || coarse;
	const panelPx = useMedia("(min-width: 1536px)") ? PANEL_PX_2XL : PANEL_PX;
	const live = useShellActivity()?.runningApps.includes(app) ?? false;
	const grow = useOncePerSession(`research-map:${app}`);
	const [selected, setSelected] = useState<string | null>(null);
	// A run is a panel on the map too (2026-12-13, operator: "the run page … make it a pop up panel on the graph").
	// Its address stays /w/:loop/r/:runId: the address opens the panel, and leaving the panel (another node, ✕,
	// Esc) takes the address back to the app.
	const navigate = useNavigate();
	const { loop: routeLoop, runId: routeRunId } = useParams<{ loop?: string; runId?: string }>();
	const routeRun = routeLoop && routeRunId ? `run:${routeLoop}:${routeRunId}` : null;
	useEffect(() => { if (routeRun) setSelected(routeRun); }, [routeRun]);
	const runShown = useRef<string | null>(null);
	useEffect(() => {
		if (routeRun && runShown.current === routeRun && selected !== routeRun) navigate(`/studio/apps/${encodeURIComponent(app)}`);
		runShown.current = selected === routeRun ? routeRun : null;
	}, [selected, routeRun, app, navigate]);
	// Leaders seen at the previous visit — read during render, before the
	// dashboard's effect records today's. A changed leader rings once.
	const [seenLeaders] = useState<Record<string, string> | null>(() => { try { return JSON.parse(localStorage.getItem(`research-leaders-seen:${app}`) || "null"); } catch { return null; } });
	// New workflow: the header button, the empty state, the sidebar and ?new=1.
	// false = closed; otherwise the sheet's first step.
	const [newOpen, setNewOpen] = useState<false | "choose" | "steps" | "chain">(false);
	// The folder a "+" leaf asked to put the new workflow in; forgotten once the
	// sheet closes, so the header's New never inherits it.
	const [newInto, setNewInto] = useState<string | null>(null);
	// The workflow a "+" leaf under a workflow makes a variant of — on the same page.
	const [newVariantOf, setNewVariantOf] = useState<string | null>(null);
	useEffect(() => { if (!newOpen) { setNewInto(null); setNewVariantOf(null); } }, [newOpen]);
	// Edit opens the same canvas on an existing workflow (WorkflowPanel's Edit).
	const [editOpen, setEditOpen] = useState<string | null>(null);
	const [editTab, setEditTab] = useState<EditTab | undefined>(undefined);
	const editOpenRef = useRef(editOpen);
	editOpenRef.current = editOpen;
	// Another app (2026-12-01, operator: "I'm creating workflow for one app, when
	// switch to another app, the previous workflow view comes back"): this home
	// stays mounted across apps, so an open sheet followed you. It closes on a
	// real switch; its draft stays kept for that app (lib/form-memo) and comes
	// back when you open New workflow there again. (A refresh keeps it open via
	// ?new=1 — the app hasn't changed then.)
	const shownApp = useRef(app);
	useEffect(() => {
		if (shownApp.current === app) return;
		shownApp.current = app;
		setNewOpen(false);
		setEditOpen(null);
		setEditTab(undefined);
	}, [app]);
	useNewWorkflowRequests(app, () => { setEditOpen(null); setNewOpen("choose"); });
	// The chat drafted a workflow (draft_workflow) for this app: open the canvas on
	// its steps; the form takes the draft (lib/draft-bus). An open canvas takes it itself.
	useEffect(() => {
		const on = (e: Event) => {
			const d = (e as CustomEvent<ChatWorkflowDraft>).detail;
			if (!d || (d.app && d.app !== app)) return;
			// An open Edit canvas takes the draft itself.
			if (editOpenRef.current) return;
			holdWorkflowDraft(d);
			setNewOpen((cur) => cur || "steps");
		};
		window.addEventListener(WORKFLOW_DRAFT_EVENT, on);
		return () => window.removeEventListener(WORKFLOW_DRAFT_EVENT, on);
	}, [app]);
	useNewWorkflowParam(app, () => setNewOpen((cur) => cur || "choose"));
	useEditWorkflowRequests(app, (id, tab) => { setNewOpen(false); setEditTab(tab); setEditOpen(id); });
	// The open sheet lives in the address (?new=1 / ?edit=<id>), so a refresh
	// reopens it and the form picks up its draft (lib/form-memo). Closing drops it.
	const [sheetParams, setSheetParams] = useSearchParams();
	const sheetWasOpen = useRef(false);
	useEffect(() => {
		const id = sheetParams.get("edit");
		if (id && !sheetParams.get("new")) { setEditTab(undefined); setEditOpen(id); }
	// Once, on load: ?edit=<id> reopens that workflow's Edit.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	useEffect(() => {
		const patch = (p: Record<string, string | null>) => setSheetParams((prev) => {
			const sp = new URLSearchParams(prev);
			for (const [k, v] of Object.entries(p)) { if (v == null) sp.delete(k); else sp.set(k, v); }
			return sp;
		}, { replace: true });
		if (newOpen) { sheetWasOpen.current = true; if (sheetParams.get("new") !== "1" || sheetParams.get("edit")) patch({ new: "1", edit: null }); }
		else if (editOpen) { sheetWasOpen.current = true; if (sheetParams.get("edit") !== editOpen || sheetParams.get("new")) patch({ edit: editOpen, new: null }); }
		else if (sheetWasOpen.current) { sheetWasOpen.current = false; patch({ new: null, edit: null }); }
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [newOpen, editOpen]);
	const editorLoading = (
		<div className="flex h-full items-center justify-center rounded-xl border border-ink-200 bg-card shadow-e3" role="status">
			<p className="flex items-center gap-1.5 text-caption text-ink-600"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Opening the editor…</p>
		</div>
	);
	const newSheet = newOpen && graph ? (
		<Suspense fallback={editorLoading}>
			<WorkflowSheet key={`new:${app}:${newVariantOf ?? ""}`} app={app} spec={graph.spec} save={save} start={newOpen} node={newInto ?? undefined} variantOf={newVariantOf ?? undefined} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); setSelected(`wf:${id}`); }} />
		</Suspense>
	) : editOpen && graph ? (
		<Suspense fallback={editorLoading}>
			<WorkflowSheet key={`edit:${app}:${editOpen}`} app={app} spec={graph.spec} save={save} edit={editOpen} editTab={editTab} onClose={() => { setSelected(`wf:${editOpen}`); setEditOpen(null); }} />
		</Suspense>
	) : null;
	const [view, setView] = useState<PanelView>("overview");
	// The stage: measured here so the canvas, the docked card and the
	// too-small notice agree on one size.
	const stage = useStageHeight();
	// Graph | List — one toggle, remembered in this browser and in the address
	// (?view=list), so a list can be linked. Too little room for the graph
	// shows the list on its own (round 9, 2026-11-27). Inside the graph a chip,
	// Tilted | Flat, picks the angled 3D look or the flat left-to-right one
	// (?view=tree opens the flat one; lib/map-view.ts).
	const [params, setParams] = useSearchParams();
	const [mapView, setMapViewState] = useState<MapView>(() => {
		let store: KV | null = null;
		try { store = localStorage; } catch { /* no storage */ }
		return startView(params.get("view"), store);
	});
	const layout = mapView.show;
	const setMapView = (v: MapView) => {
		setMapViewState(v);
		try { saveView(localStorage, v); } catch { /* private mode */ }
		const next = new URLSearchParams(params);
		const a = addressOf(v);
		if (a) next.set("view", a); else next.delete("view");
		setParams(next, { replace: true });
	};
	// A/B: A is what the panel shows; B is picked on the graph (⇧-click, or
	// "Compare with…" then a click).
	const [compareB, setCompareB] = useState<string | null>(null);
	const [picking, setPicking] = useState(false);
	const shift = useRef(false);
	const [variantFor, setVariantFor] = useState<SpecWorkflow | "new" | null>(null);
	const [setupsFor, setSetupsFor] = useState<SpecWorkflow | null>(null);
	const [notNow, setNotNow] = useState<string[]>(() => readNotNow(app));
	const [pIndex, setPIndex] = useState(0);
	// Another app: nothing stays selected — except the run its address names (this runs on mount too, after the
	// route's own effect above, and used to clear the run panel it had just opened).
	const routeRunRef = useRef(routeRun);
	routeRunRef.current = routeRun;
	useEffect(() => { setSelected(routeRunRef.current); setCompareB(null); setPicking(false); setNotNow(readNotNow(app)); setPIndex(0); }, [app]);
	useEffect(() => {
		const down = (e: KeyboardEvent) => { if (e.key === "Shift") shift.current = true; };
		const up = (e: KeyboardEvent) => { if (e.key === "Shift") shift.current = false; };
		window.addEventListener("keydown", down);
		window.addEventListener("keyup", up);
		return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
	}, []);
	// `?suggestion=<id>` (the Inbox's "See it on the map"): open on that
	// suggestion — highlighted on the map, its approval card showing.
	const wanted = params.get("suggestion");
	useEffect(() => {
		if (!wanted || !data) return;
		if (data.proposals.some((p) => p.id === wanted)) setSelected(`sug:${wanted}`);
	}, [wanted, data]);

	// `?wf=<id>` (a workflow page's "← Graph"): open on that workflow, its panel
	// showing, then drop it from the address.
	const wantWf = params.get("wf");
	useEffect(() => {
		if (!wantWf || !graph) return;
		if (graph.spec.workflows.some((w) => w.id === wantWf)) setSelected(`wf:${wantWf}`);
		const next = new URLSearchParams(params);
		next.delete("wf");
		setParams(next, { replace: true });
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [wantWf, graph]);

	// An experiment (or version) open on the map is an address (?exp=…&version=…): a refresh keeps it, and it can be
	// sent; Compare's back link returns to it with its ticks (?pick=…, read once by the panel / the List).
	const wantExp = params.get("exp"), wantVersion = params.get("version");
	const urlSel = useRef<string | null>(null);
	const picksAsked = useRef(picksFromQuery(params.get("pick")));
	useEffect(() => {
		if (!wantExp || !data) return;
		const want = selectionFromQuery(wantExp, wantVersion);
		if (!want || urlSel.current === want) return;
		if (data.exps.some((x) => x.id === wantExp)) { urlSel.current = want; setSelected(want); }
	}, [wantExp, wantVersion, data]);
	useEffect(() => {
		const q = selectionQuery(selected);
		const now = selectionFromQuery(q.exp, q.version);
		if (now === urlSel.current) return;
		urlSel.current = now;
		picksAsked.current = [];
		setParams((prev) => {
			const next = new URLSearchParams(prev);
			if (q.exp) next.set("exp", q.exp); else next.delete("exp");
			if (q.version) next.set("version", q.version); else next.delete("version");
			next.delete("pick");
			return next;
		}, { replace: true });
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [selected]);

	const workflows = graph?.spec.workflows ?? [];
	const groups = graph?.spec.nodes ?? [];
	const rows = graph?.rows ?? EMPTY_ROWS;
	// The server's experiments with the evidence's ranking laid over (one best version everywhere).
	// Experiments deleted in this session stay hidden until the server's list agrees (it is read before the save lands).
	const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
	useEffect(() => { setGone(new Set()); }, [app]);
	const served = useMemo(() => (gone.size && data ? data.exps.filter((e) => !gone.has(e.id)) : data?.exps ?? EMPTY_EXPS), [data, gone]);
	// Each row as its detail says it when the list counts nothing for it (lib/experiment-verdict servedExperiment): the
	// map node, the List and the panel read the same experiment (2026-12-20: "None of its versions has run yet" on the
	// node beside a panel saying "Strict structure is ahead, 85.4 vs 77.07").
	const withDetails = usePendingVersions(app, useServedExperiments(app, served));
	const ranked = useRankedExperiments(app, withDetails, graph?.spec, graph?.text);
	const worded = useMemo(() => withVersionWords(ranked, L), [ranked, L]);
	// Tracked Claude Code work says where it stands, on the node, the List, the panel and Needs you alike.
	const everyExp = useTrackedExperiments(app, worded, L);
	// An app that tracks work (it has its own words) puts what sleeps out of the way: off the map and the counts, still
	// found by the List's search and behind Archived. Its panel opens either way.
	const { list: repoList, report: repoReport } = useRepos(app);
	const hasRepos = !!repoList?.repos.length;
	const tracks = L.custom || hasRepos;
	const [exps, archived] = useMemo(() => {
		const asleep = tracks ? everyExp.filter(isArchived) : [];
		return asleep.length ? [everyExp.filter((e) => !isArchived(e)), asleep] : [everyExp, asleep];
	}, [everyExp, tracks]);
	// What the graph's branches are: its areas, or its repositories (an app without any never sees the choice).
	const work = useAppWork(hasRepos ? app : null);
	const repos = useMemo<Repos | null>(() => (repoList?.repos.length ? { list: repoList.repos, report: repoReport, of: new Map(everyExp.map((e) => [e.id, reposOfWork(work.get(e.id), repoList.repos)])) } : null), [repoList, repoReport, work, everyExp]);
	const [by, setBy] = useState<MapBy>("area");
	useEffect(() => { try { setBy(loadBy(localStorage, app)); } catch { setBy("area"); } }, [app]);
	const byRepo = hasRepos && by === "repo";
	// Something that only the areas have was opened (from the strip, the list or the address): show it where it is.
	useEffect(() => { if (selected && /^(wf|node|sug|run):/.test(selected)) setBy("area"); }, [selected]);
	const minute = useMinute(hasRepos);
	const [archivedOnly, setArchivedOnly] = useState(false);
	useEffect(() => { setArchivedOnly(false); }, [app]);
	const proposals = data?.proposals ?? [];
	// A new experiment is written by an intent the scheduler applies a moment
	// later, so the one refetch on create usually misses it — and the panel
	// selected for it never opened (2026-12-08, step 4 on v0.5.786). While the
	// selected experiment isn't on the map yet, read again: every 2 s, up to 40 s.
	const waitingFor = selected?.startsWith("exp:") && data && !data.exps.some((e) => `exp:${e.id}` === selected) ? selected : null;
	useEffect(() => {
		if (!waitingFor) return;
		let n = 0;
		const t = window.setInterval(() => { if (++n > 20) window.clearInterval(t); else void reload(); }, 2000);
		return () => window.clearInterval(t);
	}, [waitingFor, reload]);
	const pending = proposals.filter((p) => !exps.some((e) => e.id === p.id) && !notNow.includes(p.id));
	const fresh = useMemo(() => new Set(exps.filter((e) => { const b = bestResult(e); return !!b && !!seenLeaders && seenLeaders[e.id] !== undefined && seenLeaders[e.id] !== b.leader; }).map((e) => e.id)), [exps, seenLeaders]);

	const sideOf = useCallback((id: string | null): CompareSide | null => {
		if (!id) return null;
		const [kind, a, b] = id.split(":");
		if (kind === "wf") { const w = workflows.find((x) => x.id === a); return w ? { kind: "workflow", id: a, label: wfLabel(w) } : null; }
		if (kind === "ver") { const e = exps.find((x) => x.id === a); const v = e ? versionsOf(e).find((x) => x.id === b) : undefined; return e && v ? { kind: "version", id: b, label: `${v.label} (${experimentLabel(e)})`, exp: e } : null; }
		return null;
	}, [workflows, exps]);

	const onSelect = useCallback((id: string | null, shiftClick?: boolean) => {
		// Picking B: the click names the other side instead of moving the panel.
		if (id && selected && id !== selected && (picking || shiftClick || shift.current) && sideOf(id) && sideOf(selected)) {
			setCompareB(id);
			setPicking(false);
			setView("compare");
			return;
		}
		setPicking(false);
		if (id !== selected) { setCompareB(null); setView("overview"); }
		setSelected(id);
	}, [selected, picking, sideOf]);

	// Every hook above the early returns below: a hook after them rendered a
	// different number of hooks on the next render (React #310 — the MBB app
	// home crashed in the visual gate, 2026-11-28).
	// The panel's form state (see sidePx) — the second time a hook landed
	// below the returns (2026-11-29), so it stays up here.
	const [formOpen, setFormOpen] = useState(false);
	useEffect(() => { setFormOpen(false); }, [selected]);
	const [panelWide, setPanelWideState] = useState(() => { try { return localStorage.getItem("studio:panel-wide") === "1"; } catch { return false; } });
	const setPanelWide = (w: boolean) => { setPanelWideState(w); try { localStorage.setItem("studio:panel-wide", w ? "1" : "0"); } catch { /* private mode */ } };
	// A width the person dragged the panel's left edge to (2026-12-13, operator: "workflow, experiment panel should be
	// resizable"), kept per browser; double-click on the edge goes back to the default. It wins over Wider.
	const [panelUserPx, setPanelUserPxState] = useState<number | null>(() => { try { const v = Number(localStorage.getItem("studio:panel-px")); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; } });
	const setPanelUserPx = (px: number | null) => { setPanelUserPxState(px); try { if (px == null) localStorage.removeItem("studio:panel-px"); else localStorage.setItem("studio:panel-px", String(Math.round(px))); } catch { /* private mode */ } };
	const panelDrag = useRef<{ x: number; w: number } | null>(null);
	if (!data && !graph) return null;
	// New workflow / Edit is a large pop-up over the research graph, the graph still there behind it (2026-12-13,
	// operator: "the edit workflow page, can be larger, pop up panel on top of research graph, not individual page").
	// It took the Research tab's place in the middle canvas from 2026-11-30.
	const editorPop = newSheet ? (
		<EditorPopup label={`${editOpen ? "Edit" : "New"} ${L.one("workflow")}`}
			onEscape={() => { if (newOpen) setNewOpen(false); else if (editOpen) { setSelected(`wf:${editOpen}`); setEditOpen(null); } }}>
			{newSheet}
		</EditorPopup>
	) : null;
	// Nothing yet: the same stage, showing what will grow there and how to start.
	if (workflows.length === 0 && exps.length === 0 && pending.length === 0) return <><EmptyResearchSpace app={app} />{editorPop}</>;

	const selKind = selected?.split(":")[0];
	const selWf = selKind === "wf" ? workflows.find((w) => `wf:${w.id}` === selected) : undefined;
	const selNode = selKind === "node" ? (selected === `node:${OTHER_NODE}` ? { id: OTHER_NODE as "__other", title: `Other ${L.many("workflow")}`, parent: "" } : groups.find((g) => `node:${g.id}` === selected)) : undefined;
	const selExp = selKind === "exp" ? everyExp.find((e) => `exp:${e.id}` === selected)
		: selKind === "ver" || selKind === "fam" ? everyExp.find((e) => e.id === selected!.split(":")[1]) : undefined;
	const selFam = selKind === "fam" && selExp ? versionFamilies(selExp).find((f) => f.id === selected) : undefined;
	const selVersionSide = selKind === "ver" ? sideOf(selected) : null;
	const marks = new Map<string, "A" | "B">();
	if (compareB && selected) { marks.set(selected, "A"); marks.set(compareB, "B"); }
	// Paging the approval card re-targets the highlight on the map.
	const showProposal = (i: number) => { setPIndex(i); const p = pending[i]; if (p) setSelected(`sug:${p.id}`); };
	const dismiss = (id: string) => {
		const next = [...notNow, id];
		setNotNow(next);
		writeNotNow(app, next);
		setPIndex((i) => Math.max(0, Math.min(i, pending.length - 2)));
		setSelected(null);
	};
	const close = () => { setSelected(null); setCompareB(null); setPicking(false); };
	const editable = !!graph?.editable;
	// Delete an experiment: its definition leaves the spec (one save); its
	// results stay in the ledger (2026-12-07, operator: "no way to delete an
	// experiment node on the graph").
	const deleteExperiment = async (x: MeExperiment) => {
		const label = experimentLabel(x);
		if (!window.confirm(`Delete the ${L.one("experiment")} "${label}"?\n\nIt leaves the app and the map. Its results are kept, not erased.`)) return;
		const id = `delete-exp:${app}:${x.id}`;
		toast.loading(`Deleting "${label}"…`, { id });
		try {
			await save((t) => removeExperiment(t, x.id));
			toast.success(`Deleted "${label}".`, { id });
			setGone((g) => new Set(g).add(x.id));
			setSelected(null);
			void reload();
		} catch (e) {
			// Already gone from the spec (a second click, or another tab deleted it): the map was stale, not the delete failing.
			if (/^No experiment ".*" in this app's spec/.test(String((e as Error)?.message ?? e))) {
				toast.success(`"${label}" was already deleted.`, { id });
				setGone((g) => new Set(g).add(x.id));
				setSelected(null);
				void reload();
				return;
			}
			toast.error(`Couldn't delete "${label}"`, { id, description: String((e as Error)?.message ?? e) });
		}
	};
	// Clicking a workflow, node, experiment or version opens its panel OVER the
	// map, at the right edge; the camera frames the path in the space left.
	const selProposalIdx = selKind === "sug" ? pending.findIndex((p) => `sug:${p.id}` === selected) : -1;
	const selRun = selKind === "run" ? { loop: selected!.split(":")[1], ts: selected!.split(":").slice(2).join(":") } : null;
	const selRepo = repos && selKind === "repo" ? { repo: repos.list.find((r) => `repo:${r.id}` === selected) ?? null, id: selected!.slice(5) } : null;
	const panelOpen = !!(selRun || selRepo || selWf || selNode || (selExp && (selKind !== "fam" || selFam)) || selProposalIdx >= 0 || selKind === "app");
	// An idea's card needs a little more width for its three answers.
	// The side panel takes a third of the stage (2026-11-27: "the experiment
	// panel can take 1/3 of the graph space"), between 352 and 600 px; the graph
	// frames itself in the rest.
	const narrowPx = stage.width ? Math.max(PANEL_PX, Math.min(600, Math.round(stage.width / 3))) : selProposalIdx >= 0 ? Math.max(panelPx, 416) : panelPx;
	// "Wider" (2026-11-28, MLSys student review): the grid, spend and step
	// agreement were squeezed into ~390 px beside a short, filtered list.
	// A form in the panel (Add versions, New variant, New experiment) widens it
	// to 600 px. The map owns that width so the list, the camera and the
	// Wider button all move with the panel's real edge.
	const maxPanelPx = stage.width ? Math.max(PANEL_PX, stage.width - 24 - 160) : 960;
	const basePx = panelUserPx != null ? Math.max(PANEL_PX, Math.min(maxPanelPx, panelUserPx))
		: panelWide && stage.width ? Math.max(narrowPx, Math.min(960, stage.width - 24)) : narrowPx;
	const sidePx = formOpen ? Math.max(basePx, stage.width ? Math.min(600, stage.width - 24) : 600) : basePx;
	const panelStyle = { bottom: 12, width: sidePx, maxWidth: "calc(100% - 1.5rem)" };
	const runWf = selRun ? workflows.find((w) => w.id === selRun.loop) : undefined;
	const panel = selRun ? (
		<Suspense fallback={null}>
			{/* Keyed by workflow: a press resolving to its run swaps the id, not the panel. */}
			<RunPanel key={selRun.loop} app={app} loop={selRun.loop} runId={selRun.ts} version={sheetParams.get("version")} intent={sheetParams.get("intent")} style={panelStyle}
				title={runWf ? wfLabel(runWf) : loopLabel("", selRun.loop)} onClose={close}
				{...(runWf ? { onBack: () => onSelect(`wf:${runWf.id}`), backLabel: `Back to ${wfLabel(runWf)}` } : {})}
				onResolved={(ts, live) => navigate(runPath(app, selRun.loop, ts, { ...(live ? { live: "1", intent: sheetParams.get("intent") || undefined } : {}), version: sheetParams.get("version") || undefined }), { replace: true })} />
		</Suspense>
	) : selRepo && repos ? (
		<RepoPanel key={selRepo.id} app={app} repo={selRepo.repo} report={repos.report} work={[...work.values()]} now={minute} L={L} onSelect={(id) => onSelect(id)} onClose={close} style={panelStyle}
			sessions={exps.flatMap((e) => { const at = repos.of.get(e.id) ?? [], i = at.indexOf(selRepo.id); return i >= 0 || (!selRepo.repo && !at.length) ? [{ id: e.id, label: experimentLabel(e), status: experimentStatus(e, L), also: i > 0 }] : []; })} />
	) : selWf && graph ? (
		<WorkflowPanel key={selWf.id} app={app} wf={selWf} spec={graph.spec} row={rows.get(selWf.id)} exps={exps}
			view={view} onView={setView} compareWith={sideOf(compareB)} onPickCompare={() => setPicking(true)}
			onMakeVariant={() => setVariantFor(selWf)} onTrySetups={() => setSetupsFor(selWf)} onSelect={(id) => onSelect(id)}
			save={save} editable={editable} onClose={close} style={panelStyle} onForm={setFormOpen} />
	) : selNode && graph ? (
		<NodePanel key={selNode.id} app={app} node={selNode} spec={graph.spec} save={save} editable={editable} onSelect={(id) => onSelect(id)} onClose={close} style={panelStyle} />
	) : selExp && compareB && selVersionSide ? (
		// A version compared with another: the same Compare view, in the experiment's place.
		<div role="dialog" aria-label="Compare" style={panelStyle}
			className="absolute right-3 top-12 z-[6100] flex w-[22rem] max-w-[48%] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 map-panel-in 2xl:w-[26rem]">
			<div className="flex items-center gap-2 border-b border-ink-100 px-3.5 py-2.5">
				<span className="eyebrow text-plum-700">Compare</span>
				<button type="button" onClick={close} aria-label="Close" className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100"><X className="h-3.5 w-3.5" /></button>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
				<CompareView app={app} a={selVersionSide} b={sideOf(compareB)} spec={graph?.spec} onPick={() => setPicking(true)} />
			</div>
		</div>
	) : selFam && selExp ? (
		<FamilyPanel key={selFam.id} app={app} e={selExp} f={selFam} spec={graph?.spec} specText={graph?.text} style={panelStyle} onClose={close}
			onBack={() => onSelect(`exp:${selExp.id}`)} onPickVersion={(v) => onSelect(`ver:${selExp.id}:${v}`)} />
	) : selKind === "ver" && selExp && !compareB ? (
		<VersionPanel key={selected!} app={app} e={selExp} version={selected!.split(":")[2]} style={panelStyle} onClose={close}
			onBack={() => onSelect(`exp:${selExp.id}`)} onCompare={() => setPicking(true)} />
	) : selExp && selKind !== "fam" ? (
		<ExperimentDetail key={selExp.id} app={app} e={selExp} siblings={exps} initialPicked={picksAsked.current.filter((x) => x.exp === selExp.id).map((x) => x.version)} panel onClose={close} style={panelStyle} spec={graph?.spec} specText={graph?.text} onForm={setFormOpen}
			{...(() => {
				// Back to the workflow it belongs to, when the map draws it (an experiment of a
				// workflow hangs under that workflow; a shared or orphan one has no parent panel).
				if (byRepo && !archived.includes(selExp)) { const r = repos?.of.get(selExp.id)?.[0]; return { onBack: () => onSelect(`repo:${r ?? NO_REPO}`), backLabel: `Back to ${r ?? NO_REPO_TITLE}` }; }
				const pw = graph?.spec.workflows.find((w) => w.id === experimentLoop(selExp));
				return pw ? { onBack: () => onSelect(`wf:${pw.id}`), backLabel: `Back to ${pw.title || loopLabel("", pw.id)}` } : {};
			})()}
			onDelete={editable ? () => void deleteExperiment(selExp) : undefined}
			onCompare={selVersionSide ? () => setPicking(true) : undefined}
			onPickVersion={(arm) => onSelect(`ver:${selExp.id}:${arm}`)} pickedVersion={selKind === "ver" ? selected!.split(":")[2] : null} />
	) : selKind === "app" && graph ? (
		// The root: what this app holds, and how to make something new in it
		// (2026-11-27: "from the root node, how to create a new workflow?").
		<div role="dialog" aria-label={`${appTitle(app)}: make something new`} style={panelStyle}
			className="absolute right-3 top-3 z-[6100] flex flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 map-panel-in">
			<div className="space-y-1 border-b border-ink-100 px-3.5 pb-2.5 pt-3">
				<div className="flex items-center gap-2">
					<span className="eyebrow text-plum-700">App</span>
					<button type="button" onClick={close} aria-label="Close" className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100"><X className="h-3.5 w-3.5" /></button>
				</div>
				<div className="text-title font-semibold text-ink-900">{appTitle(app)}</div>
				<div className="text-caption text-ink-700">{mapSummary(exps, pending, workflows, !!data?.expsFailed, L)}</div>
			</div>
			<div className="scrollbar-hide min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3">
				<section className="space-y-1.5">
					<h3 className="eyebrow">Make a new {L.one("workflow")}</h3>
					<button type="button" onClick={() => setNewOpen("steps")} className="block w-full rounded-lg border border-ink-200 px-3 py-2 text-left hover:border-plum-300 hover:bg-plum-50">
						<div className="text-caption font-medium text-ink-900">Write a new one</div>
						<div className="text-micro text-ink-600">Its steps, data, compute and how it's measured</div>
					</button>
					<button type="button" onClick={() => setNewOpen("chain")} className="block w-full rounded-lg border border-ink-200 px-3 py-2 text-left hover:border-plum-300 hover:bg-plum-50">
						<div className="text-caption font-medium text-ink-900">Chain {L.many("workflow")} you have</div>
						<div className="text-micro text-ink-600">Run them in order; each gets the one before's results</div>
					</button>
				</section>
				{workflows.filter((w) => !w.helper).length > 0 && (
					<section className="space-y-1">
						<h3 className="eyebrow">Or start from one you have</h3>
						<p className="text-micro text-ink-600">A copy you change — steps, data, compute or feedback. It keeps a link to where it came from.</p>
						{workflows.filter((w) => !w.helper).map((w) => (
							<div key={w.id} className="flex items-center gap-2 rounded-md px-1 py-1 text-caption hover:bg-ink-50">
								<span className="h-2 w-2 flex-shrink-0 rounded-full bg-plum-500" />
								<span className="min-w-0 flex-1 truncate text-ink-900">{wfLabel(w)}</span>
								<button type="button" onClick={() => setVariantFor(w)} disabled={!graph.editable} className="flex-shrink-0 rounded-md border border-ink-200 px-1.5 py-0.5 text-micro text-ink-800 hover:border-plum-300 disabled:opacity-50">Make from this</button>
								<button type="button" onClick={() => setSetupsFor(w)} className="flex-shrink-0 rounded-md border border-ink-200 px-1.5 py-0.5 text-micro text-ink-800 hover:border-plum-300">New {L.one("experiment")}</button>
							</div>
						))}
					</section>
				)}
				<p className="text-micro text-ink-600">Nothing you make here runs until you press Run.</p>
			</div>
		</div>
	) : selProposalIdx >= 0 ? (
		// An idea to try opens here, in the panel — no longer docked over the
		// foot of the graph, where it covered half the space (2026-11-27).
		<div role="dialog" aria-label={`${L.One("suggested")} to try`} style={{ ...panelStyle, width: sidePx }}
			className="absolute right-3 top-3 z-[6100] flex max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 map-panel-in">
			<div className="flex items-center gap-2 border-b border-ink-100 px-3.5 py-2">
				<span className="eyebrow text-ember-700">{L.has("suggested") ? L.One("suggested") : "Idea to try"}</span>
				<button type="button" onClick={close} aria-label="Close" className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100"><X className="h-3.5 w-3.5" /></button>
			</div>
			<div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">
				<ApprovalCard app={app} list={pending} index={selProposalIdx} onIndex={showProposal} onDone={dismiss} />
			</div>
		</div>
	) : null;
	// The graph or the list fill the same stage; the panel sits over its right
	// edge either way (the list makes room for it).
	const listShown = (archivedOnly && archived.length > 0) || layout === "list" || !wide || !stage.fits;
	// A list shown because the graph doesn't fit takes only the room there is
	// (a phone held sideways has ~100 px): the graph's minimum would overflow.
	const workHeight = !stage.fits ? Math.max(96, stage.free) : stage.height;
	// The list stops short of the panel AND its Wider button (28 px + gaps),
	// which otherwise sat over the list's last column.
	const listInset = sidePx + (panel && stage.width > 900 ? 56 : 24);
	const workArea = (
		// isolate: the map's dots and panels stack up to z 6200 among themselves; with motion reduced nothing else kept them
		// under a dialog, and they were drawn over it.
		<div className="relative isolate min-w-0" style={{ height: workHeight }}>
			{listShown ? (
				<div className="absolute inset-0" style={panelOpen ? { right: listInset } : undefined}>
					<ResearchTable app={app} initialPicked={picksAsked.current.map((x) => `${x.exp}:${x.version}`)} exps={exps} archived={archived} archivedOnly={archivedOnly} pending={pending} workflows={workflows} groups={groups} rows={rows} wfLabel={wfLabel}
						selected={selected} onSelect={(id) => onSelect(id)} appGoalLimits={graph?.spec.goal?.limits}
						compareHref={(v) => compareHref(app, { versions: v.map((k) => { const i = k.indexOf(":"); return { exp: k.slice(0, i), version: k.slice(i + 1) }; }) })} />
				</div>
			) : (
				<MapCanvas repos={byRepo ? repos : null} fresh={fresh} app={app} exps={exps} proposals={pending} workflows={workflows} groups={groups} rows={rows} marks={marks}
					selected={selExp && archived.includes(selExp) ? null : selected} onSelect={onSelect} grow={grow} ready={mapReady && (by === "area" || !!repoList || waited)} stageHeight={stage.height} flat={mapView.flat} onFlat={(f) => setMapView({ ...mapView, flat: f })}
					insetRight={panelOpen ? sidePx + 12 : 0} editable={editable}
					onAdd={(at) => {
						// Under a workflow: a workflow made from it (Make a variant).
						// The app or a folder: the header's New workflow sheet, put
						// in that folder.
						// Every "+" swaps the Research area for the workflow page: under a
						// workflow, a variant of it; under the app or a folder, a new one.
						setEditOpen(null);
						setNewVariantOf(at.startsWith("wf:") ? at.slice(3) : null);
						setNewInto(at.startsWith("node:") ? at.slice(5) : null);
						setNewOpen("choose");
					}} />
			)}
			{picking && (
				<div role="status" className="absolute left-1/2 top-3 z-[6200] -translate-x-1/2 rounded-full border border-plum-200 bg-card px-3 py-1 text-caption text-plum-800 shadow-e2">
					Click what to compare with — {L.a("workflow")} or {L.a("version")} ·{" "}
					<button type="button" className="underline" onClick={() => setPicking(false)}>cancel</button>
				</div>
			)}
			<DeferredPanel node={panel} />
			{panel && stage.width > 640 && (
				<div role="separator" aria-orientation="vertical" aria-label="Resize the panel" tabIndex={0}
					aria-valuemin={PANEL_PX} aria-valuemax={maxPanelPx} aria-valuenow={Math.round(sidePx)}
					title="Drag to resize · double-click for the default width"
					style={{ right: `calc(0.75rem + ${sidePx}px - 4px)` }}
					className="group absolute bottom-3 top-12 z-[6150] w-2 cursor-col-resize touch-none outline-none" data-panel-resize
					onPointerDown={(ev) => { ev.stopPropagation(); (ev.currentTarget as Element).setPointerCapture(ev.pointerId); panelDrag.current = { x: ev.clientX, w: sidePx }; }}
					onPointerMove={(ev) => { const d = panelDrag.current; if (d) setPanelUserPx(Math.max(PANEL_PX, Math.min(maxPanelPx, d.w + (d.x - ev.clientX)))); }}
					onPointerUp={() => { panelDrag.current = null; }} onPointerCancel={() => { panelDrag.current = null; }}
					onDoubleClick={() => { setPanelUserPx(null); setPanelWide(false); }}
					onKeyDown={(ev) => {
						if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); setPanelUserPx(Math.max(PANEL_PX, Math.min(maxPanelPx, sidePx + (ev.key === "ArrowLeft" ? 32 : -32)))); }
					}}>
					<span aria-hidden className="absolute inset-y-6 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-ink-300 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
				</div>
			)}
			{panel && stage.width > 900 && (
				<button type="button" onClick={() => { setPanelUserPx(null); setPanelWide(!panelWide); }} aria-pressed={panelWide}
					aria-label={panelWide ? "Narrower panel" : "Wider panel"} title={panelWide ? "Narrower panel" : "Wider panel"}
					style={{ right: `calc(0.75rem + ${sidePx}px + 0.375rem)` }}
					className="absolute top-12 z-[6100] inline-flex h-7 w-7 items-center justify-center rounded-md border border-ink-200 bg-card text-ink-700 shadow-e1 hover:bg-ink-50 hover:text-ink-900">
					{panelWide ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
				</button>
			)}
		</div>
	);
	const updated = new Date(data?.asOf ?? Date.now()).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });

	const railLine = railGoalBest(workflows, exps);
	const dashboard = (inRail: boolean) => (
		<ResearchDashboard app={app} exps={exps} pending={pending} rows={rows} inRail={inRail} underStrip={tracks}
			label={(id) => { const w = workflows.find((x) => x.id === id); return w ? wfLabel(w) : humanId(id); }}
			onSelect={(id) => onSelect(id)} />
	);
	return (
		<section aria-label="Research" className={cn("space-y-2.5", grow && "lumen-hero-in")}>
			{data?.expsFailed && (
				<p role="status" className="flex items-center gap-1.5 text-caption text-ember-700">
					<span className="h-1.5 w-1.5 rounded-full bg-ember-500" aria-hidden />
					This app's {L.many("experiment")} didn't load (the server didn't answer) — trying again. Results below may be missing.
				</p>
			)}
			{tracks && mapReady && <NowOfApp app={app} exps={exps} workflows={workflows} rows={rows} L={L} onSelect={(id) => { setArchivedOnly(false); onSelect(id); }} />}
			{/* The summary tiles live in the chat rail's top stack while the rail is open
			    beside the page (2026-12-11); closed rail or a phone: here, above the map. */}
			{goalSlot && railLine && createPortal(<RailGoalBest line={railLine} onSelect={(id) => onSelect(id)} />, goalSlot)}
			{summarySlot ? createPortal(dashboard(true), summarySlot) : dashboard(false)}
			{/* The space header: a name, Live while it works, Graph | List, New, the counts in words. (Its "What should I
			    run next?" ask went 2026-12-11, operator: "can be removed" — the chat's own question covers it.) */}
			{/* It wraps on a narrow screen: at 390 px the row ran past the right edge and cut "1 needs fixing" in half. */}
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-0.5">
				<Sparkles className="h-3.5 w-3.5 text-plum-500" aria-hidden />
				<h2 className="whitespace-nowrap text-meta font-medium text-ink-800">Research space</h2>
				{live && <span className="inline-flex items-center gap-1 rounded-md bg-plum-50 px-1.5 py-px text-nano font-medium text-plum-700"><span className="h-1.5 w-1.5 rounded-full bg-plum-500 animate-lumen-breathe" aria-hidden />Live</span>}
				{wide && <Segmented size="sm" aria-label="Show the research space as" value={listShown ? "list" : "graph"} onChange={(v) => { setArchivedOnly(false); setMapView({ ...mapView, show: v as MapShow }); }}
					options={[{ value: "graph", label: "Graph" }, { value: "list", label: "List" }]} />}
				{hasRepos && !listShown && <Segmented size="sm" aria-label="Group the graph by" value={byRepo ? "repo" : "area"} onChange={(v) => { close(); setBy(v as MapBy); try { saveBy(localStorage, app, v as MapBy); } catch { /* private mode */ } }}
					options={[{ value: "area", label: `By ${L.one("workflow")}` }, { value: "repo", label: "By repository" }]} />}
				{archived.length > 0 && <button type="button" aria-pressed={archivedOnly} onClick={() => setArchivedOnly(!archivedOnly)} data-archived-toggle title={`${L.Many("experiment")} put to sleep: their notes and branches are kept`}
					className={cn("inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-caption", archivedOnly ? "border-ink-800 bg-ink-800 text-white" : "border-ink-200 text-ink-700 hover:bg-ink-50 hover:text-ink-900")}>Archived <span className="tabular-nums">{archived.length}</span></button>}
				{/* Making something is a verb you can see (2026-11-27: "there is no way to
				    spawn a new workflow/experiment"; "I still don't see how to set up a
				    workflow"). Nothing made here runs until you press Run. */}
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button type="button" data-new-workflow
							className="inline-flex h-7 flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-ink-900 px-2.5 text-caption font-medium text-white hover:bg-ink-800">
							<Plus className="h-3.5 w-3.5" />New<ChevronDown className="h-3 w-3 opacity-70" />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-72">
						<DropdownMenuItem onSelect={() => openNewWorkflow(app)} className="flex-col items-start gap-0">
							<span className="font-medium">{L.One("workflow")}…</span>
							<span className="text-micro text-ink-600">Its steps, data, compute and how it's measured — or chain {L.many("workflow")} you have</span>
						</DropdownMenuItem>
						{workflows.filter((w) => !w.helper).length > 0 && <DropdownMenuSeparator />}
						{workflows.filter((w) => !w.helper).length > 0 && <DropdownMenuLabel className="text-micro font-normal text-ink-600">{experimentOn(L, L.a("workflow"))} — try values of one input</DropdownMenuLabel>}
						{workflows.filter((w) => !w.helper).map((w) => (
							<DropdownMenuItem key={w.id} onSelect={() => graph && setSetupsFor(w)}>{experimentOn(L, wfLabel(w))}…</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
				<span className="ml-auto min-w-0 truncate whitespace-nowrap font-mono text-nano uppercase tracking-wider text-ink-600">{byRepo && repos && !listShown ? `${repoCount(repos.list.length)} · ${L.n(exps.length, "experiment")}` : mapSummary(exps, pending, workflows, !!data?.expsFailed, L)}</span>
				<span className="hidden whitespace-nowrap font-mono text-nano text-ink-600 md:inline" title={`When the map was last read (it reads again every 2 minutes and after each ${L.one("run")})`}>· read {updated}</span>
				{/* The strip above already lists what fails. */}
				{!tracks && <span className="flex-shrink-0"><Suspense fallback={null}><NeedsFixingMenu app={app} /></Suspense></span>}
			</div>
			{wide && layout !== "list" && !stage.fits && (
				<p className="px-0.5 text-micro text-ink-600">{typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches && window.innerWidth > window.innerHeight
					? "Turn your phone upright to see the graph — the list shows the same things."
					: "The graph needs a larger window — the list shows the same things."}</p>
			)}
			{byRepo && !listShown && !!repoList?.skipped.length && <p className="px-0.5 text-micro text-ember-700" data-repos-skipped>Left out, because repos.yaml has a mistake there: {repoList.skipped.slice(0, 5).join(", ")}{repoList.skipped.length > 5 ? ` and ${repoList.skipped.length - 5} more` : ""}.</p>}
			{/* The stage is always measured, so graph and list share one size. */}
			<div ref={stage.ref} data-stage-fits={stage.fits ? "1" : "0"}>{workArea}</div>
			{setupsFor && graph && (
				<TrySetups app={app} wf={setupsFor} spec={graph.spec} onClose={() => setSetupsFor(null)}
					onCreated={(id) => { setSetupsFor(null); setSelected(`exp:${id}`); }} />
			)}
			{variantFor && graph && <VariantSlot app={app} parent={variantFor === "new" ? undefined : variantFor} spec={graph.spec} save={save}
				onClose={() => setVariantFor(null)} onCreated={(ids) => { setVariantFor(null); if (ids[0]) setSelected(`wf:${ids[0]}`); }} />}
			{editorPop}
		</section>
	);
}

/** The strip at the top, with what this page already reads. */
function NowOfApp({ app, exps, workflows, rows, L, onSelect }: { app: string; exps: MeExperiment[]; workflows: SpecWorkflow[]; rows: Map<string, MeWorkflowRow>; L: AppWords; onSelect: (id: string) => void }) {
	const cc = useClaudeWork(app);
	const { runs } = useRunsFeed(7);
	const groups = useMemo(() => {
		const causes = new Map((runs ? groupActivity(runs, { app }).failing : []).flatMap((w) => (w.failing ? [[w.loop, w.failing.cause] as const] : [])));
		const byId = new Map(workflows.map((w) => [w.id, w]));
		return nowGroups({
			app, sessions: exps.map((e) => ({ id: e.id, label: experimentLabel(e) })), terminals: cc.terminals, work: cc.work, cloud: cc.cloud,
			failing: failingWorkflows(new Map([...rows].filter(([id]) => byId.has(id))), (id) => wfLabel(byId.get(id)!), causes),
		}, L);
	}, [app, exps, workflows, rows, L, runs, cc.terminals, cc.work, cc.cloud]);
	const cost = workflows.map((w) => dayCost(w, rows.get(w.id))).find(Boolean) ?? null;
	return <NowStrip L={L} groups={groups} cost={cost} onSelect={onSelect} />;
}

/** The workflow editor as a large pop-up over the page: the graph dims behind it, nothing else moves. Portaled to the
 *  body under the form dialogs and menus the editor opens (z 100+), so they still land on top. Esc and ✕
 *  close it; a click on the backdrop does not, so a stray click never drops an edit. */
function EditorPopup({ label, onEscape, children }: { label: string; onEscape: () => void; children: ReactNode }) {
	// Esc is the pop-up's, taken before anything behind it hears it (capture, then stopped): the map's panels and the
	// graph also close on Esc, and the panel closing navigated with ?edit= still in the address, so the editor opened
	// again at once (2026-12-13). A dialog, menu or list opened over the editor keeps its own Esc; one in a field, or
	// while saving, does nothing.
	const escRef = useRef(onEscape);
	escRef.current = onEscape;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"], [role="listbox"]')) return;
			// A guide's "Show me" note is drawn over the editor: its Esc closes the note only (components/guide/Spotlight).
			if (document.querySelector("[data-guide-note]")) return;
			e.stopImmediatePropagation();
			const t = e.target as HTMLElement | null;
			if (t?.closest("input, textarea, select, [contenteditable=true]")) return;
			if (boxRef.current?.querySelector('[data-workflow-sheet][data-busy="true"]')) return;
			escRef.current();
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);
	useEffect(() => {
		const prev = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => { document.body.style.overflow = prev; };
	}, []);
	// The docked chat stays usable beside it (2026-11-30: the AI helps while a workflow is made): the pop-up stops at
	// the rail's left edge, following the rail as it is dragged or closed.
	const [railPx, setRailPx] = useState(0);
	// Focus moves into the pop-up, so keys (Esc) go to the editor, not to the panel behind it that opened it; it goes
	// back to what had it when the pop-up closes.
	const boxRef = useRef<HTMLElement | null>(null);
	useEffect(() => {
		const before = document.activeElement as HTMLElement | null;
		boxRef.current?.focus({ preventScroll: true });
		return () => { before?.focus?.({ preventScroll: true }); };
	}, []);
	useEffect(() => {
		const rail = () => document.querySelector('[aria-label^="Resize chat panel"]')?.parentElement ?? null;
		const measure = () => {
			const r = rail()?.getBoundingClientRect();
			setRailPx(r && r.width > 0 && r.left > 480 ? Math.max(0, window.innerWidth - r.left) : 0);
		};
		measure();
		const el = rail();
		const ro = el ? new ResizeObserver(measure) : null;
		if (el) ro!.observe(el);
		const t = window.setInterval(measure, 1000); // the rail opening or closing mounts a new element
		window.addEventListener("resize", measure);
		return () => { ro?.disconnect(); window.clearInterval(t); window.removeEventListener("resize", measure); };
	}, []);
	return createPortal(
		<div className="fixed inset-y-0 left-0 z-[90] flex bg-ink-900/30 p-3 animate-in fade-in duration-150 sm:p-5 lg:p-6" style={{ right: railPx }} data-editor-popup>
			<section ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} className="mx-auto flex h-full w-full max-w-[1600px] min-w-0 flex-col outline-none">
				{children}
			</section>
		</div>,
		document.body,
	);
}

const EMPTY_ROWS = new Map<string, MeWorkflowRow>();

// The Make a variant sheet loads with its editors only when opened.
const VariantSheet = lazy(() => import("@/components/research/VariantSheet"));
const WorkflowSheet = lazy(() => import("@/components/research/WorkflowSheet"));
function VariantSlot(props: { app: string; parent?: SpecWorkflow; spec: import("@/lib/app-spec").AppSpec; save: ReturnType<typeof useAppGraph>["save"]; onClose: () => void; onCreated: (ids: string[]) => void }) {
	return <Suspense fallback={null}><VariantSheet {...props} /></Suspense>;
}
