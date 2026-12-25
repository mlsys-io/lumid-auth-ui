// MarketplaceBrowse — xp.io-aligned catalog for /studio/marketplace.
//
// Visual language mirrors xp.io's marketspace:
//   - Kind glyphs: ⁂ agent (was app)  ⌘ skill  ◫ dataset  ❋ memory
//   - Left-border color accent per kind (teal / violet / amber)
//   - White cards, gray-200 borders, compact metadata footer
//   - Tag chips + sort selector
//   - Install button lives inside the detail drawer (click card → drawer)

import { useEffect, useMemo, useRef, useState } from "react";
import { bearerHeader } from "@/api/session-bearer";
import { SpiralOverlay } from "@/components/BrandLoader";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { ErrorFrayed, NoMatches, WelcomeApps } from "@/components/illustrations/scenes";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
	Search, ExternalLink, Plus, Check, Loader2,
	Star, Download, GitFork, ArrowRight,
	X, Eye, EyeOff, Tag, PanelLeft,
	ChevronDown, Sparkles, Puzzle, BookOpen, Database, LineChart,
} from "lucide-react";
import { AddSkillToAppDialog } from "@/components/studio/AddSkillToAppDialog";
import { SubscribeAgentDialog } from "@/components/studio/SubscribeAgentDialog";
import { me } from "@/api/me";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { GradientIcon } from "@/components/studio/GradientIcon";
import { AppMetaChips } from "@/components/studio/MetaChips";
import { StateAwareCTA, type CTAState } from "@/components/studio/StateAwareCTA";
import { STAGGER_CLASS, staggerDelay } from "@/components/studio/stagger";
import { markPendingCustomize } from "@/lib/just-installed";
import {
	loadRefinements, lastPublishedAt, REFINEMENTS_EVENT,
	type Refinement,
} from "@/lib/refinements";
import { parse as parseYaml } from "yaml";
import { resolveSpecPath } from "@/lib/manifestPaths";
import { clippedSummary, installFacts, installLines } from "@/lib/marketplace-words";
import { createPortal } from "react-dom";
import { InstallServiceSetups, MarketServicesLines, useMarketServices } from "@/components/marketplace/MarketServices";
import { installFields, installOverrides } from "@/lib/marketplace-services";
import type { SetupField } from "@/lib/app-services";

type ServiceOverrides = Record<string, { setup: Record<string, unknown> }>;

// ── Hidden-for-users catalog entries ──────────────────────────────
// Product decision 2026-09-28: Quant Research is the SINGLE quant path for
// role=user. The legacy quant apps below stay published (existing installs and
// admin/ops work depend on them) but are not offered to ordinary users in the
// Marketplace, so a new user can't pick the superseded path. Admins
// (admin / super_admin) still see them. Matched on the repo `name`; a trailing
// "*" is a prefix match (auto-quant forks/variants: auto-quant-v2, …).
// This is presentation only — the repos remain installable by direct link.
const HIDDEN_FOR_USERS: readonly string[] = [
	"auto-quant*",   // "Auto Quant" — superseded by quant-research
	"lumid-market",  // "Lumid Market" — superseded by quant-research
];
function hiddenForUsers(name: string): boolean {
	return HIDDEN_FOR_USERS.some((p) => p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p);
}

// ── Kind metadata (mirrors xp.io kindMeta) ────────────────────────

// Phase 4 (app→agent): the ACTOR identity is `agent` (glyph ⁂; was `app`); the
// knowledge/bank kind is `memory` (glyph ❋; was the old `agent` kind). The
// marketplace server NORMALIZES kinds before they reach the UI (kind:app →
// agent, old kind:agent → memory), so here "agent" = actor, "memory" = knowledge.
// `app` is kept as a dual-read alias → the agent identity so un-normalized
// legacy cards still render. See docs/architecture/unified-components.md.
const KIND_META: Record<string, { glyph: string; border: string; bg: string; text: string; label: string }> = {
	agent:      { glyph: "⁂", border: "border-l-gold-400",    bg: "bg-gold-50",    text: "text-gold-700",    label: "App" },     // the actor
	app:        { glyph: "⁂", border: "border-l-gold-400",    bg: "bg-gold-50",    text: "text-gold-700",    label: "App" },     // the same thing, older kind name
	skill:      { glyph: "⌘", border: "border-l-plum-400",  bg: "bg-plum-50",  text: "text-plum-700",  label: "Skill" },
	dataset:    { glyph: "◫", border: "border-l-gold-400",   bg: "bg-gold-50",   text: "text-gold-700",   label: "Dataset" },
	memory:     { glyph: "❋", border: "border-l-plum-400",    bg: "bg-plum-50",    text: "text-plum-700",    label: "Memory" },  // knowledge (was old `agent` kind)
	workflow:   { glyph: "▷", border: "border-l-lagoon-400",    bg: "bg-lagoon-50",    text: "text-lagoon-700",    label: "Workflow" },
	experiment: { glyph: "⬡", border: "border-l-gold-400", bg: "bg-gold-50", text: "text-gold-700", label: "Experiment" },
	autoresearch:{ glyph: "⬡", border: "border-l-gold-400", bg: "bg-gold-50", text: "text-gold-700", label: "Experiment" },
	strategy:   { glyph: "◈", border: "border-l-lagoon-400",    bg: "bg-lagoon-50",    text: "text-lagoon-700",    label: "Strategy" },
};
const kindMeta = (k?: string) =>
	KIND_META[k ?? ""] ?? { glyph: "·", border: "border-l-ink-300", bg: "bg-ink-50", text: "text-ink-600", label: k ?? "other" };

// ── Types ──────────────────────────────────────────────────────────

interface RepoCard {
	owner_sub: string;
	name: string;
	kind?: string;
	display_name?: string;
	summary?: string;
	tags?: string[];
	version?: string;
	stars?: number;
	downloads?: number;
	forks?: number;
	consumers_count?: number;
	updated_at?: number;
	published_at?: number;
	visibility?: string;
	fork_of?: string | null;
}

interface SkillCard {
	name: string;
	display_name: string;
	summary: string;
	category: string;
	tags: string[];
	needs_secrets: string[];
	source_url?: string;
	kind?: string;
}

type InstallStatus =
	| { state: "idle" }
	| { state: "installing"; intentId?: string }
	| { state: "installed"; appName: string }
	| { state: "failed"; error: string };

type Tab = "apps" | "workflows" | "agents" | "strategies" | "skills" | "datasets" | "refinements";
type SortKey = "updated" | "stars" | "name";

// ── Kind hierarchy — what the primary action IS per kind ──────────────
//
// The kinds are hierarchical, not flat: agents (was `app`) INSTALL into My
// Apps; skills are IMPORTED by agents (skill_imports[]); memory banks (was the
// old `agent` kind) are SUBSCRIBED into the caller's KG; datasets are MOUNTED
// by agents (datasets[]); strategy and workflow repos are browse-only. The
// server enforces the same contract (install endpoint 422s on non-agent
// kinds), this map just keeps the UI from offering the wrong verb in the first
// place. Post-normalization "agent" = the installable actor; "memory" = the
// subscribable bank. See docs/architecture/unified-components.md.
type KindAction = "install" | "add-skill" | "subscribe" | "view";
function kindAction(kind?: string): KindAction {
	switch (kind) {
		case "skill": return "add-skill";
		case "memory": return "subscribe"; // knowledge bank (was old `agent` kind)
		case "workflow": return "install"; // forks into a runnable agent (loop-bearing); strategy-graph workflows error w/ guidance
		case "dataset":
		case "strategy": return "view";
		default: return "install"; // agent, app (legacy alias), autoresearch (legacy), unknown
	}
}

// The marketplace's secondary-action dialogs (Add to app… / Subscribe).
type PendingAction =
	| { type: "add-skill"; slug: string; label: string; version?: string }
	| { type: "subscribe"; slug: string; label: string };

// ── Root component ─────────────────────────────────────────────────

// Module-level catalog cache. The 6 catalog fetches use raw fetch() (not the
// TTL-cached me client), so EVERY visit to Library re-ran all of them + the
// bearer round-trip — the "second load still slow". Cache the result briefly so
// navigating away and back is instant; the marketplace changes rarely.
interface CatalogCache { at: number; apps: RepoCard[]; workflows: RepoCard[]; agents: RepoCard[]; strategies: RepoCard[]; skills: SkillCard[]; datasets: RepoCard[] }
let catalogCache: CatalogCache | null = null;
const CATALOG_TTL = 60_000;

export default function MarketplaceBrowse() {
	const navigate = useNavigate();
	const [tab, setTab] = useState<Tab>("apps");
	// ?q= opens it searched (the guide's Show me on "Install this app" lands on that app's card alone).
	const [query, setQuery] = useState(() => { try { return new URLSearchParams(window.location.search).get("q") ?? ""; } catch { return ""; } });
	const [sort, setSort] = useState<SortKey>("updated");
	const [activeTag, setActiveTag] = useState<string | null>(null);
	const [statuses, setStatuses] = useState<Record<string, InstallStatus>>({});
	const [detail, setDetail] = useState<RepoCard | null>(null);

	const [apps, setApps]           = useState<RepoCard[] | null>(null);
	const [workflows, setWorkflows]  = useState<RepoCard[] | null>(null);
	const [agents, setAgents]        = useState<RepoCard[] | null>(null);
	const [strategies, setStrategies] = useState<RepoCard[] | null>(null);
	const [skills, setSkills]        = useState<SkillCard[] | null>(null);
	const [datasets, setDatasets]    = useState<RepoCard[] | null>(null);
	// Names of apps already in the caller's account — survives reloads (the
	// per-session `statuses` map doesn't), so an installed app's card shows
	// "Open" instead of offering a second install.
	const [installedNames, setInstalledNames] = useState<Set<string>>(new Set());
	const [action, setAction] = useState<PendingAction | null>(null);
	const [err, setErr] = useState<string | null>(null);

	const { user } = useAuth();
	const isAdmin = user?.role === "admin" || user?.role === "super_admin";

	useEffect(() => {
		// The cache holds the UNFILTERED catalog; the role filter is applied on
		// the way out so an admin/user switch in one tab never serves the wrong set.
		const forRole = (rows: RepoCard[]) => isAdmin ? rows : rows.filter((r) => !hiddenForUsers(r.name));
		const apply = (c: CatalogCache) => {
			setApps(forRole(c.apps)); setWorkflows(forRole(c.workflows)); setAgents(c.agents);
			setStrategies(c.strategies); setSkills(c.skills); setDatasets(c.datasets);
		};
		// Fresh cache → paint instantly, no network.
		if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL) {
			apply(catalogCache);
		} else {
			(async () => {
				try {
					const auth = await bearerHeader();
					const opts = { credentials: "same-origin" as const, headers: auth };
					// The /repos endpoint returns public ∪ caller-owned, so a signed-in
					// user's OWN private apps/forks would otherwise leak into the
					// Marketplace browse (they belong in My Apps, not discovery). Filter
					// to public here. NB: we must NOT use include_forks=false — several
					// canonical published apps (mbb-ai, auto-quant) are themselves public
					// forks of templates, and dropping forks would hide them. Visibility
					// is the right axis: public forks stay, private (own) repos go.
					const repo = (kind: string) =>
						fetch(`/api/v1/repos?kind=${kind}`, opts)
							.then((r) => r.ok ? r.json().then((d: { repos?: RepoCard[] }) => (d.repos || []).filter((x) => (x.visibility ?? "public") === "public")) : Promise.resolve([]));
					// Phase 4: the ACTOR catalog is kind=agent (was kind=app). The server
					// normalizes kind:app → agent on read, but dual-read here too (fetch
					// both, merge) so an un-normalized legacy `app` card still shows. The
					// KNOWLEDGE catalog is kind=memory (was the old kind=agent).
					const [aAgent, aApp, wf, mem, st, s, d] = await Promise.all([
						repo("agent"),
						repo("app"),
						repo("workflow"),
						repo("memory"),
						repo("strategy"),
						fetch("/api/v1/skills/catalog", opts).then((r) => r.ok ? r.json().then((d: { cards?: SkillCard[] }) => d.cards || []) : Promise.resolve([])),
						// Datasets: drop autoresearch cycle-output telemetry (tagged
						// "cycles"). These are per-run experiment artifacts auto-published
						// by every app's loops — one per tenant per app — so the browse was
						// showing e.g. 8 identical "auto-quant-cycles" cards. They aren't
						// installable/discoverable content; only genuine datasets
						// (e.g. mbb-casebook) belong here. Surfaced instead under each
						// app's own observability, not the marketplace.
						repo("dataset").then((rows) => rows.filter((x) => !(x.tags ?? []).includes("cycles"))),
					]);
					// strategy is now a workflow sub-type (workflow_type: strategy) —
					// fold any kind=strategy repos into the Workflows tab. `st` is
					// normally empty post-migration; this keeps stray/un-migrated forks
					// visible under Workflows rather than a dead Strategies tab.
					//
					// `apps` (the actor tab) = kind:agent ∪ legacy kind:app, de-duped by
					// name so a normalized agent and its legacy app twin don't both show.
					// `agents` (the knowledge tab, labeled "Memory") = kind:memory.
					const seenActor = new Set<string>();
					const actors = [...aAgent, ...aApp].filter((r) => {
						if (seenActor.has(r.name)) return false;
						seenActor.add(r.name);
						return true;
					});
					catalogCache = { at: Date.now(), apps: actors, workflows: [...wf, ...st], agents: mem, strategies: [], skills: s, datasets: d };
					apply(catalogCache);
				} catch (e) {
					setErr(e instanceof Error ? e.message : String(e));
				}
			})();
		}
		// Already-installed detection (separate fetch — its failure shouldn't
		// blank the catalog).
		me.listApps()
			.then((r) => setInstalledNames(new Set((r.apps ?? []).filter((a) => (a.status ?? "ready") === "ready").map((a) => a.name))))
			.catch(() => {});
	}, [isAdmin]);

	// Optimistic + background: fire the install intent and hand off to My Apps,
	// where the card shows "installing" (from the server-side intent merge) and
	// flips to ready when the picker finishes. We do NOT block on a poll here —
	// the drain can lag ~60s, which used to surface successful installs as
	// false "timed out" errors.
	// Anonymous public browse (/explore, served by PublicShell) has no session,
	// so an install/subscribe mutation would 401. Bounce to login instead of
	// firing the authed call + surfacing an error toast.
	// A signed-in visitor on /explore is not anonymous (2026-11-28 sweep, #13):
	// they install and open like anywhere else.
	const isPublic = !user && typeof window !== "undefined" && window.location.pathname.startsWith("/explore");
	// Sign in, then come back to the SAME app with its Details open (?app=owner/name); it is never installed unasked.
	const requireLogin = (slug?: string) => navigate(`/auth/login?return_to=${encodeURIComponent(window.location.pathname + (slug ? `?app=${encodeURIComponent(slug)}` : ""))}`);
	const guardedAction = (a: PendingAction) => { if (isPublic) { requireLogin(a.slug); return; } setAction(a); };
	const wanted = useRef<string | null>((() => { try { return new URLSearchParams(window.location.search).get("app"); } catch { return null; } })());
	useEffect(() => {
		if (!wanted.current || detail) return;
		const lists: Array<[Tab, RepoCard[] | null]> = [["apps", apps], ["workflows", workflows], ["agents", agents], ["datasets", datasets]];
		for (const [t, rows] of lists) {
			const hit = rows?.find((r) => `${r.owner_sub}/${r.name}` === wanted.current);
			if (hit) { wanted.current = null; setTab(t); setDetail(hit); return; }
		}
	}, [apps, workflows, agents, datasets, detail]);

	const install = async (label: string, name: string, ownerSub?: string, sidebarConfig?: { show: boolean; label: string; section: string }, as?: string, services?: ServiceOverrides) => {
		const slug = ownerSub ? `${ownerSub}/${name}` : name;
		if (isPublic) { requireLogin(slug); return; }
		setStatuses((m) => ({ ...m, [name]: { state: "installing" } }));
		try {
			const opts = {
				...(sidebarConfig ? {
					sidebar_show: sidebarConfig.show,
					sidebar_label: sidebarConfig.label,
					sidebar_section: sidebarConfig.section,
				} : {}),
				...(services ? { services } : {}),
			};
			const resp = await me.installApp(slug, "local", as, Object.keys(opts).length ? opts : undefined);
			setStatuses((m) => ({ ...m, [name]: { state: "installing", intentId: resp.intent_id } }));
			// Mark it so My Apps opens the generate+customize step once it lands.
			markPendingCustomize(name);
			toast.success(as ? `Adding a copy of ${label} as "${as}"… it'll appear in your apps shortly.` : `Installing ${label}… it'll appear in Your Apps shortly.`);
			navigate("/studio/apps");
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e);
			setStatuses((m) => ({ ...m, [name]: { state: "failed", error: msg } }));
			toast.error(`Install failed: ${msg}`);
		}
	};

	const openInstalled = (appName: string) => isPublic ? requireLogin() : navigate(`/studio/a/${encodeURIComponent(appName)}`);

	// Top tag counts for the active tab
	const topTags = useMemo(() => {
		const sourceMap: Record<Tab, { tags?: string[] }[] | null> = {
			apps: apps, workflows: workflows, agents: agents,
			strategies: strategies, datasets: datasets, refinements: null,
			skills: skills?.map((s) => ({ tags: s.tags })) ?? null,
		};
		const source = sourceMap[tab];
		if (!source) return [];
		const counts = new Map<string, number>();
		for (const r of source) for (const t of (r.tags ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
		return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);
	}, [tab, apps, workflows, agents, strategies, skills, datasets]);

	// Phase 4: the actor tab is "Agents" (its state is still `apps` internally —
	// the actor catalog kept that name to minimize churn). The knowledge tab is
	// "Memory" (state `agents`, holding kind:memory banks).
	const tabs: Array<{ id: Tab; label: string; count: number | null }> = [
		{ id: "apps",        label: "Apps",        count: apps?.length ?? null },
		{ id: "workflows",   label: "Workflows",   count: workflows?.length ?? null },
		{ id: "agents",      label: "Memory",      count: agents?.length ?? null },
		{ id: "skills",      label: "Skills",      count: skills?.length ?? null },
		{ id: "datasets",    label: "Datasets",    count: datasets?.length ?? null },
		// "Refinements" tab removed 2026-09-25: it listed only the seeded demo
		// records in src/lib/refinements.ts (no backend behind it). The view is
		// kept below for when refinements get a real store.
	];

	// Controls appear only when there's something to filter: a kind tab only
	// once that kind has entries (the active one always stays), search + tags
	// once the list is long enough to need them, sort once there's an order.
	const activeCount = tabs.find((t) => t.id === tab)?.count ?? 0;
	const shownTabs = tabs.filter((t) => t.id === tab || (t.count ?? 0) > 0);
	const showKinds = shownTabs.length > 1;
	const showSearch = activeCount > 6 || query !== "";
	const showSort = activeCount > 3 && tab !== "refinements";
	const showTags = activeCount > 6 && topTags.length > 1;

	// AFTER every hook (this used to return before the topTags useMemo, so a
	// failed load changed the hook count and React threw instead of rendering
	// the error).
	if (err) return (
		<ErrorState error={new Error(err)} what="the catalog" art={<ErrorFrayed />} onRetry={() => location.reload()} />
	);

	return (
		<div className="space-y-3">
			{/* Tab + search row — absent entirely when there's nothing to filter */}
			{(showKinds || showSearch || showSort) && (
			<div className="flex items-center gap-3 flex-wrap">
				{/* Lumen Segmented: the kind is a FILTER on one catalog, so it reads
				    as one control with a sliding thumb, not a row of ink pills. */}
				{showKinds && (
					<Segmented
						aria-label="Kind"
						value={tab}
						onChange={(v) => { setTab(v); setQuery(""); setActiveTag(null); }}
						options={shownTabs.map((t) => ({ value: t.id, label: t.label, count: t.count ?? undefined }))}
					/>
				)}

				{showSearch ? (
				<div className="flex-1 relative min-w-[180px]">
					<Search className="w-3.5 h-3.5 text-ink-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
					<input
						type="search"
						value={query}
						onChange={(e) => { setQuery(e.target.value); setActiveTag(null); }}
						placeholder={`Search ${(tabs.find((t) => t.id === tab)?.label ?? "").toLowerCase()}…`}
						className="w-full h-9 pl-8 pr-3 text-body rounded-lg border border-border bg-card shadow-e1 outline-none focus:border-ring/70 focus:ring-4 focus:ring-ring/15 transition-[border-color,box-shadow] duration-120 placeholder:text-ink-500"
					/>
				</div>
				) : <div className="flex-1" />}

				{showSort && <SortDropdown value={sort} onChange={setSort} />}
			</div>
			)}

			{/* Tag chips */}
			{showTags && !query && (
				// ONE row that scrolls sideways, its right edge feathered — a
				// wrapping cloud of chips was a third band of controls.
				<div
					className="scrollbar-hide flex items-center gap-1.5 overflow-x-auto pr-8"
					style={{ maskImage: 'linear-gradient(to right, black calc(100% - 48px), transparent)', WebkitMaskImage: 'linear-gradient(to right, black calc(100% - 48px), transparent)' }}
				>
					<Tag className="w-3 h-3 text-ink-500 flex-shrink-0" />
					{activeTag && (
						<button
							onClick={() => setActiveTag(null)}
							className="inline-flex shrink-0 items-center gap-1 h-6 px-2.5 rounded-full text-micro font-medium bg-ink-900 text-white"
						>
							{activeTag} <X className="w-2.5 h-2.5" />
						</button>
					)}
					{topTags.filter((t) => t !== activeTag).map((t) => (
						<button
							key={t}
							onClick={() => setActiveTag(t)}
							className="shrink-0 h-6 px-2.5 rounded-full text-micro border border-border bg-card text-ink-700 hover:border-ink-300 hover:text-ink-900 transition-colors duration-120"
						>
							{t}
						</button>
					))}
				</div>
			)}

			{(tab === "apps" || tab === "workflows") && activeCount > 0 && <p className="text-caption text-ink-600">{INSTALL_NOTE}</p>}

			{/* Body */}
			{(tab === "apps" || tab === "workflows" || tab === "agents" || tab === "datasets") && (
				<RepoGrid
					repos={tab === "apps" ? apps : tab === "workflows" ? workflows : tab === "agents" ? agents : datasets}
					query={query}
					sort={sort}
					activeTag={activeTag}
					statuses={statuses}
					installedNames={installedNames}
					onSelect={setDetail}
					onInstall={(r) => install(r.display_name || r.name, r.name, r.owner_sub)}
					onInstallCopy={(r, as) => install(r.display_name || r.name, r.name, r.owner_sub, undefined, as)}
					onAction={guardedAction}
					onOpen={openInstalled}
				/>
			)}
			{tab === "skills" && (
				<SkillsGrid
					skills={skills}
					query={query}
					activeTag={activeTag}
					onAction={guardedAction}
				/>
			)}
			{tab === "refinements" && <RefinementsView query={query} />}

			{/* Detail + per-kind action drawer */}
			{detail && (
				<AppDetailDrawer
					app={detail}
					status={statuses[detail.name] || { state: "idle" }}
					installed={installedNames.has(detail.name)}
					isPublic={isPublic}
					onInstall={(cfg, services) => install(detail.display_name || detail.name, detail.name, detail.owner_sub, cfg, undefined, services)}
					onAction={(a) => { if (isPublic) { requireLogin(a.slug); return; } setAction(a); setDetail(null); }}
					onOpen={openInstalled}
					onClose={() => setDetail(null)}
				/>
			)}

			{/* Kind-action dialogs */}
			{action?.type === "add-skill" && (
				<AddSkillToAppDialog
					skillRepo={action.slug}
					skillLabel={action.label}
					version={action.version}
					open
					onClose={() => setAction(null)}
				/>
			)}
			{action?.type === "subscribe" && (
				<SubscribeAgentDialog
					sourceSlug={action.slug}
					agentLabel={action.label}
					open
					onClose={() => setAction(null)}
				/>
			)}
		</div>
	);
}

// ── Sort dropdown ──────────────────────────────────────────────────

function SortDropdown({ value, onChange }: { value: SortKey; onChange: (v: SortKey) => void }) {
	const labels: Record<SortKey, string> = { updated: "Recently updated", stars: "Stars", name: "Name" };
	return (
		<div className="relative">
			<select
				aria-label="Sort by"
				value={value}
				onChange={(e) => onChange(e.target.value as SortKey)}
				className="appearance-none pl-3 pr-7 py-1.5 text-sm rounded-lg border border-ink-200 bg-card text-ink-700 focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400 cursor-pointer"
			>
				{(Object.keys(labels) as SortKey[]).map((k) => (
					<option key={k} value={k}>{labels[k]}</option>
				))}
			</select>
			<ChevronDown className="w-3.5 h-3.5 text-ink-600 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
		</div>
	);
}

// ── Repo grid (apps + datasets) ─────────────────────────────────────

function sortRepos(repos: RepoCard[], sort: SortKey): RepoCard[] {
	return [...repos].sort((a, b) => {
		if (sort === "stars") return (b.stars ?? 0) - (a.stars ?? 0);
		if (sort === "name") return (a.display_name || a.name).localeCompare(b.display_name || b.name);
		return (b.updated_at ?? 0) - (a.updated_at ?? 0);
	});
}

function RepoGrid({
	repos, query, sort, activeTag, statuses, installedNames, onSelect, onInstall, onInstallCopy, onAction, onOpen,
}: {
	repos: RepoCard[] | null;
	query: string;
	sort: SortKey;
	activeTag: string | null;
	statuses: Record<string, InstallStatus>;
	installedNames: Set<string>;
	onSelect: (r: RepoCard) => void;
	onInstall: (r: RepoCard) => void;
	/** Add another, independent copy under a new name (any app you already have). */
	onInstallCopy?: (r: RepoCard, as: string) => void;
	onAction: (a: PendingAction) => void;
	onOpen: (name: string) => void;
}) {
	const filtered = useMemo(() => {
		if (!repos) return [];
		const q = query.trim().toLowerCase();
		let out = repos;
		if (q) out = out.filter((r) =>
			r.name.toLowerCase().includes(q) ||
			(r.display_name ?? "").toLowerCase().includes(q) ||
			(r.summary ?? "").toLowerCase().includes(q) ||
			(r.tags ?? []).some((t) => t.toLowerCase().includes(q)),
		);
		if (activeTag) out = out.filter((r) => (r.tags ?? []).includes(activeTag));
		return sortRepos(out, sort);
	}, [repos, query, sort, activeTag]);

	if (repos === null) return (
		<div className="relative" role="status" aria-label="Loading the catalog">
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
				{[0,1,2,3,4,5].map((i) => <Skeleton key={i} className="h-[196px] rounded-xl" />)}
			</div>
			<SpiralOverlay />
		</div>
	);
	if (filtered.length === 0) return (query || activeTag) ? (
		<EmptyState art={<NoMatches />} title="No matches" body="Try a different word, or clear the tag filter to see everything." />
	) : (
		<EmptyState art={<WelcomeApps />} title="Nothing published here yet" body="When apps of this kind are published to the marketplace, they appear here to add in one click." />
	);

	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
			{filtered.map((r, i) => (
				<RepoCardView
					key={r.name}
					repo={r}
					index={i}
					status={statuses[r.name] || { state: "idle" }}
					installed={installedNames.has(r.name)}
					onSelect={() => onSelect(r)}
					onInstall={() => onInstall(r)}
					onInstallCopy={onInstallCopy ? (as) => onInstallCopy(r, as) : undefined}
					onAction={onAction}
					onOpen={onOpen}
				/>
			))}
		</div>
	);
}

// Per-kind helper copy under the card body — says what the primary action
// actually DOES, since it differs per kind.
const INSTALL_NOTE = "Adding one puts it in Your Apps and runs nothing yet. Details says what it runs and spends.";
const KIND_HELPER: Record<KindAction, string> = {
	// Said once above the grid (INSTALL_NOTE), not on every card.
	"install":   "",
	"add-skill": "Plugs into an app you own — pick which one",
	"subscribe": "Syncs its knowledge into yours — re-sync anytime",
	"view":      "", // per-kind line chosen below
};

function RepoCardView({
	repo, index, status, installed, onSelect, onInstall, onInstallCopy, onAction, onOpen,
}: {
	repo: RepoCard;
	index: number;
	status: InstallStatus;
	installed: boolean;
	onSelect: () => void;
	onInstall: () => void;
	onInstallCopy?: (as: string) => void;
	onAction: (a: PendingAction) => void;
	onOpen: (name: string) => void;
}) {
	const title = repo.display_name || repo.name;
	const updated = repo.updated_at ? relativeDays(new Date(repo.updated_at * 1000)) : null;
	const act = kindAction(repo.kind);
	const slug = `${repo.owner_sub}/${repo.name}`;
	// Server-known installs (survives reload) take precedence over the
	// per-session optimistic map.
	const ctaState: CTAState =
		installed || status.state === "installed" ? "installed" :
		status.state === "installing" ? "installing" :
		status.state === "failed" ? "failed" : "idle";

	const helper =
		act === "view"
			? repo.kind === "dataset" ? "Used by apps as a data source — see Details"
			: repo.kind === "strategy" ? "Runs on Lumid Market — see Details"
			: "A recipe that runs inside apps — see Details"
			: KIND_HELPER[act];

	return (
		<article
			className={cn(
				"group rounded-xl border bg-card p-4 flex flex-col shadow-e1 lumen-lift",
				STAGGER_CLASS,
				ctaState === "installed"
					? "border-gold-200 bg-gold-50/40"
					: "border-border hover:border-ink-300",
			)}
			style={staggerDelay(index)}
		>
			{/* Header — gradient avatar + title + Details affordance */}
			<div className="flex items-start gap-3">
				<GradientIcon name={repo.name} />
				<div className="min-w-0 flex-1">
					<h3 className="font-semibold text-body text-ink-900 truncate" title={repo.name}>{title}</h3>
					<p className="text-micro text-ink-600 mt-0.5 truncate">
						{repo.name}
						{repo.fork_of && (
							<span
								className="ml-1.5 px-1.5 py-px rounded-full border border-ink-200 bg-ink-50 text-nano text-ink-600"
								title="a customized copy of another app"
							>
								customized
							</span>
						)}
					</p>
				</div>
				<button
					type="button" onClick={onSelect}
					className="p-1 -mr-1 rounded text-micro text-ink-600 hover:bg-ink-100 hover:text-ink-700 transition-colors"
					title="Details + customize"
				>
					Details →
				</button>
			</div>

			{/* Summary — the clamp sits on an inner block: a clamped flex-1 <p>
			    stretched to the row's height showed lines 4–5 under the "…". */}
			<div className="mt-3 flex-1">
				<p className="text-meta text-ink-700 line-clamp-3">
					{clippedSummary(repo.summary) || "No description provided."}
				</p>
			</div>

			{/* Meta chips */}
			<AppMetaChips kind={repo.kind} version={repo.version} stars={repo.stars} />

			{/* Helper line — what the primary action does for THIS kind */}
			{ctaState === "idle" && helper && (
				<p className="mt-3 text-micro text-ink-600 leading-snug">
					<Sparkles className="inline w-2.5 h-2.5 mr-0.5 text-gold-500" />
					{helper}
				</p>
			)}
			{updated && ctaState === "idle" && (
				<p className="mt-1 text-micro text-ink-600">updated {updated}</p>
			)}

			{/* Full-width primary CTA — verb depends on the kind */}
			{/* data-guide-app / -slug: a guide's "Install this app" rings ITS card's button, never another app's (lib/guide anchorQueries).
			    Installed already, the ring lands on "Added · Open" (the place the install shows): a re-take's "Show me" said
			    "That control isn't on this page yet" over the very card (2026-12-21 fresh-user pass, shot 07). */}
			<div className="mt-3" data-guide={act === "install" ? "app.install" : undefined} data-guide-app={repo.name} data-guide-slug={slug}>
				{act === "install" && (
					<StateAwareCTA
						state={ctaState}
						onAction={() => (ctaState === "installed" ? onOpen(status.state === "installed" ? status.appName : repo.name) : onInstall())}
					/>
				)}
				{act === "install" && ctaState === "installed" && onInstallCopy && <AddCopy base={repo.name} onAdd={onInstallCopy} />}
				{act === "add-skill" && (
					<button
						onClick={() => onAction({ type: "add-skill", slug, label: title, version: repo.version })}
						className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-meta font-medium bg-plum-600 text-white hover:bg-plum-700 active:scale-[0.98] transition-all"
					>
						<Puzzle className="w-3.5 h-3.5" /> Add to app…
					</button>
				)}
				{act === "subscribe" && (
					<button
						onClick={() => onAction({ type: "subscribe", slug, label: title })}
						className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-meta font-medium bg-plum-600 text-white hover:bg-plum-700 active:scale-[0.98] transition-all"
					>
						<BookOpen className="w-3.5 h-3.5" /> Subscribe
					</button>
				)}
				{act === "view" && (
					<button
						onClick={onSelect}
						className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-meta font-medium border border-ink-200 text-ink-600 hover:bg-ink-50 transition-all"
					>
						{repo.kind === "dataset" ? <Database className="w-3.5 h-3.5" /> : <LineChart className="w-3.5 h-3.5" />} How to use
					</button>
				)}
			</div>
		</article>
	);
}

/** "Add another copy…" — a second, independent install of an app you already
 *  have, under its own name (a fresh start, an experiment you don't want mixed
 *  into the first). The API always took `as`; the card never offered it. */
function AddCopy({ base, onAdd }: { base: string; onAdd: (as: string) => void }) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState(`${base}-2`);
	const valid = /^[a-z0-9][a-z0-9._-]{1,62}$/.test(name) && name !== base;
	if (!open) {
		return (
			<button type="button" onClick={() => setOpen(true)} className="mt-1.5 w-full text-center text-micro text-ink-700 hover:text-ink-900 hover:underline">
				Add another copy…
			</button>
		);
	}
	return (
		<form className="mt-2 space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (valid) { onAdd(name); setOpen(false); } }}>
			<label className="block text-micro text-ink-700">
				Name for the new copy
				<input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} autoFocus aria-invalid={!valid}
					className="mt-0.5 h-8 w-full rounded-md border border-ink-200 bg-card px-2 font-mono text-caption text-ink-900 focus:outline-none focus:ring-2 focus:ring-ring/40" />
			</label>
			{!valid && <p className="text-micro text-brick-700">Lowercase letters, numbers, dots, dashes; not the same as the first copy.</p>}
			<div className="flex items-center gap-2">
				<button type="submit" disabled={!valid} className="h-8 flex-1 rounded-md bg-ink-900 text-caption font-medium text-white hover:bg-ink-800 disabled:opacity-50">Add the copy</button>
				<button type="button" onClick={() => setOpen(false)} className="h-8 rounded-md px-2 text-caption text-ink-700 hover:bg-ink-100">Cancel</button>
			</div>
			<p className="text-micro text-ink-600">Starts empty: its own runs, experiments and settings.</p>
		</form>
	);
}

// ── Skills grid ────────────────────────────────────────────────────

const SKILL_CATEGORIES: Record<string, { bg: string; text: string }> = {
	email:     { bg: "bg-brick-50",    text: "text-brick-700" },
	calendar:  { bg: "bg-gold-50",   text: "text-gold-700" },
	web:       { bg: "bg-lagoon-50",     text: "text-lagoon-700" },
	code:      { bg: "bg-plum-50",  text: "text-plum-700" },
	research:  { bg: "bg-gold-50", text: "text-gold-700" },
	messaging: { bg: "bg-plum-50",  text: "text-plum-700" },
	data:      { bg: "bg-lagoon-50",    text: "text-lagoon-700" },
	sql:       { bg: "bg-ember-50",  text: "text-ember-700" },
	llm:       { bg: "bg-plum-50",  text: "text-plum-700" },
};
const skillCat = (c: string) => SKILL_CATEGORIES[c] ?? { bg: "bg-ink-50", text: "text-ink-600" };

function SkillsGrid({
	skills, query, activeTag, onAction,
}: {
	skills: SkillCard[] | null;
	query: string;
	activeTag: string | null;
	onAction: (a: PendingAction) => void;
}) {
	const filtered = useMemo(() => {
		if (!skills) return [];
		const q = query.trim().toLowerCase();
		return skills.filter((c) => {
			if (activeTag && !c.tags.includes(activeTag)) return false;
			if (!q) return true;
			return c.display_name.toLowerCase().includes(q) ||
				c.summary.toLowerCase().includes(q) ||
				c.tags.some((t) => t.toLowerCase().includes(q));
		});
	}, [skills, query, activeTag]);

	if (skills === null) return (
		<div className="relative" role="status" aria-label="Loading skills">
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
				{[0,1,2,3].map((i) => <Skeleton key={i} className="h-36 rounded-xl" />)}
			</div>
			<SpiralOverlay />
		</div>
	);
	if (filtered.length === 0) return (
		<EmptyState art={<NoMatches />} title="No skills match" body="Try a different word, or clear the tag filter." />
	);

	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
			{filtered.map((c) => {
				const cat = skillCat(c.category);
				return (
					<article
						key={c.name}
						onClick={c.source_url ? () => window.open(c.source_url, "_blank", "noopener") : undefined}
						className={`rounded-lg border border-l-4 border-plum-300 border-ink-200 bg-card hover:border-ink-300 hover:shadow-sm transition-all overflow-hidden flex flex-col ${c.source_url ? "cursor-pointer" : ""}`}
					>
						<div className="p-3.5 flex-1 flex flex-col">
							<div className="flex items-start gap-2.5">
								<div className={`w-8 h-8 rounded-md ${cat.bg} ${cat.text} flex items-center justify-center flex-shrink-0 text-read`}>
									⌘
								</div>
								<div className="flex-1 min-w-0">
									<h3 className="font-medium text-ink-900 text-meta leading-tight truncate">{c.display_name}</h3>
									<p className="text-micro text-ink-600 mt-0.5 font-mono">{c.category}</p>
								</div>
							</div>
							<p className="text-meta text-ink-600 mt-2 leading-relaxed line-clamp-2">{c.summary}</p>
							<div className="mt-auto pt-2.5 flex items-center justify-between" onClick={(e) => e.stopPropagation()}>
								{c.source_url
									? <a href={c.source_url} target="_blank" rel="noopener noreferrer" className="text-micro text-ink-600 hover:text-ink-700 inline-flex items-center gap-0.5 transition-colors" onClick={(e) => e.stopPropagation()}>source <ExternalLink className="w-2.5 h-2.5" /></a>
									: <span />
								}
								{/* Community skills are xp.io repos under the `community`
								    owner alias — same import-into-an-app flow as repo skills. */}
								<button
									onClick={() => onAction({ type: "add-skill", slug: `community/${c.name}`, label: c.display_name })}
									className="inline-flex items-center gap-1 px-2 py-0.5 text-micro rounded-md bg-plum-600 text-white hover:bg-plum-700 active:scale-95 transition-all flex-shrink-0"
								>
									<Puzzle className="w-3 h-3" /> Add to app…
								</button>
							</div>
						</div>
					</article>
				);
			})}
		</div>
	);
}

// ── App detail + per-kind action drawer ─────────────────────────────

interface SidebarConfig { show: boolean; label: string; section: string }

// Skill-import entry as it appears in a published xpcloud.yaml.
type SkillImportEntry = string | { repo?: string; version?: string };

function AppDetailDrawer({
	app, status, installed, isPublic, onInstall, onAction, onOpen, onClose,
}: {
	app: RepoCard;
	status: InstallStatus;
	installed: boolean;
	isPublic?: boolean;
	onInstall: (cfg: SidebarConfig, services?: ServiceOverrides) => void;
	onAction: (a: PendingAction) => void;
	onOpen: (name: string) => void;
	onClose: () => void;
}) {
	const km = kindMeta(app.kind);
	const title = app.display_name || app.name;
	const act = kindAction(app.kind);
	const slug = `${app.owner_sub}/${app.name}`;
	// Link to the full read-only repo browser (Files + PRs). Public browse uses
	// the /explore mount; signed-in uses /studio.
	const repoHref = `${isPublic ? "/explore" : "/studio"}/r/${encodeURIComponent(app.owner_sub)}/${encodeURIComponent(app.name)}`;
	const [sidebar, setSidebar] = useState<SidebarConfig>({ show: true, label: title, section: "Apps" });
	const [preview, setPreview] = useState<{ state: "idle" | "loading" | "loaded" | "unavailable"; markdown?: string }>({ state: "idle" });
	// The repo's parsed xpcloud.yaml — drives the hierarchy panel (what this
	// app imports / declares) without a second fetch.
	const [repoDoc, setRepoDoc] = useState<Record<string, unknown> | null>(null);
	// For kind=skill: the apps that import this skill (xpcloud /consumers).
	const [consumers, setConsumers] = useState<{ name: string; owner_sub?: string }[] | null>(null);
	const backdropRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);

	// Fetch xpcloud.yaml (hierarchy panel) + markdown preview from xpcloud blobs.
	useEffect(() => {
		let live = true;
		setPreview({ state: "loading" });
		setRepoDoc(null);
		(async () => {
			try {
				const auth = await bearerHeader();
				const opts = { credentials: "same-origin" as const, headers: auth };
				// Resolve the spec blob with dual-read: prefer the canonical
				// .xpcloud.yaml dotfile, fall back to legacy xpcloud.yaml. The
				// resolver probes each candidate; cache each response so the
				// resolved path's body is reused without a second GET.
				const blobBase = `/api/v1/repos/${encodeURIComponent(app.owner_sub)}/${encodeURIComponent(app.name)}/blob/main`;
				const blobCache = new Map<string, Response>();
				const specPath = await resolveSpecPath(blobBase, async (path) => {
					const resp = await fetch(path, opts);
					blobCache.set(path, resp);
					return resp.ok;
				});
				if (!specPath) throw new Error("no xpcloud.yaml");
				const yamlResp = blobCache.get(specPath)!;
				const yamlData = await yamlResp.json().catch(() => null);
				const yamlText = yamlData?.content ?? (typeof yamlData === "string" ? yamlData : null);
				if (!yamlText) throw new Error("no content");
				const doc = parseYaml(yamlText) as Record<string, unknown> | null;
				if (live && doc) setRepoDoc(doc);
				const mdPath = (doc as Record<string, unknown> | null)?.ui &&
					(((doc as Record<string, unknown>).ui as Record<string, unknown>)?.surface as Record<string, unknown>)?.markdown;
				if (!mdPath || typeof mdPath !== "string" || mdPath.startsWith("@")) throw new Error("no markdown surface");
				const mdResp = await fetch(`/api/v1/repos/${encodeURIComponent(app.owner_sub)}/${encodeURIComponent(app.name)}/blob/main/${mdPath}`, opts);
				if (!mdResp.ok) throw new Error("markdown not found");
				const mdData = await mdResp.json().catch(() => null);
				const md = mdData?.content ?? (typeof mdData === "string" ? mdData : null);
				if (live && md) setPreview({ state: "loaded" as const, markdown: md });
				else if (live) setPreview({ state: "unavailable" });
			} catch {
				if (live) setPreview({ state: "unavailable" });
			}
		})();
		return () => { live = false; };
	}, [app.owner_sub, app.name]);

	// For skills: who uses this? (the hierarchy, bottom-up)
	useEffect(() => {
		if (app.kind !== "skill") { setConsumers(null); return; }
		let live = true;
		(async () => {
			try {
				const auth = await bearerHeader();
				const r = await fetch(`/api/v1/repos/${encodeURIComponent(app.owner_sub)}/${encodeURIComponent(app.name)}/consumers`, { credentials: "same-origin", headers: auth });
				if (!r.ok) throw new Error();
				const d = await r.json();
				if (live) setConsumers(Array.isArray(d?.consumers) ? d.consumers : Array.isArray(d) ? d : []);
			} catch {
				if (live) setConsumers([]);
			}
		})();
		return () => { live = false; };
	}, [app.kind, app.owner_sub, app.name]);

	const isInstalling = status.state === "installing";
	const isInstalled = installed || status.state === "installed";

	// What it offers and uses (identity /me/marketplace/services), read once
	// when the page opens; the setups of what it uses become fields below.
	const { data: market, catalog } = useMarketServices(kindAction(app.kind) === "install" && !isPublic ? slug : null, !isInstalled);
	const [svcInitial, setSvcInitial] = useState<Record<string, SetupField[]>>({});
	const [svcFields, setSvcFields] = useState<Record<string, SetupField[]>>({});
	const [svcProblem, setSvcProblem] = useState<string | null>(null);
	useEffect(() => {
		const init = Object.fromEntries((market?.uses ?? []).map((u) => [u.alias, installFields(u)]));
		setSvcInitial(init);
		setSvcFields(init);
		setSvcProblem(null);
	}, [market]);
	const setSvcField = (alias: string, name: string, text: string) => {
		setSvcProblem(null);
		setSvcFields((m) => ({ ...m, [alias]: (m[alias] ?? []).map((f) => (f.name === name ? { ...f, text } : f)) }));
	};
	const doInstall = () => {
		const { services, problem } = installOverrides(svcInitial, svcFields);
		if (problem) { setSvcProblem(problem); return; }
		onInstall(sidebar, services);
	};
	const isFailed = status.state === "failed";
	const updated = app.updated_at ? relativeDays(new Date(app.updated_at * 1000)) : null;

	// Hierarchy panel data (apps): what this repo imports / declares.
	const skillImports = (Array.isArray(repoDoc?.skill_imports) ? repoDoc?.skill_imports : []) as SkillImportEntry[];
	const memoryAgents = (Array.isArray(repoDoc?.memory_agents) ? repoDoc?.memory_agents : []) as unknown[];
	const datasetDecls = (Array.isArray(repoDoc?.datasets) ? repoDoc?.datasets : []) as { id?: string; repo?: string }[];
	const importRepoOf = (e: SkillImportEntry) => (typeof e === "string" ? e : e.repo || "");
	// Friendly display name: strip the `owner/` prefix from a repo slug.
	const friendlyName = (s: string) => s.replace(/^[^/]+\//, "");
	const hasHierarchy = act === "install" && (skillImports.length > 0 || memoryAgents.length > 0 || datasetDecls.length > 0 || !!app.fork_of);

	// The description: the spec's own summary once it has loaded, else the
	// index's. Both can arrive cut at 512 characters mid-word ("(cryp"), so
	// either is marked with "…" at a whole word; clamped with "More" when long.
	const specSummary = typeof repoDoc?.summary === "string" ? repoDoc.summary.trim() : "";
	const description = clippedSummary(specSummary || app.summary);
	const [descOpen, setDescOpen] = useState(false);
	const longDescription = description.length > 280;
	// What installing it runs and spends — from the spec, never guessed.
	const facts = installFacts(repoDoc);
	const titleId = `app-detail-${app.name}`;

	// Portaled to <body>: rendered in place, the fixed backdrop sat inside the
	// page's rise animation (a transform makes `fixed` relative to that box),
	// so at 1440 px it covered only the content column and the dialog body
	// was a ~300 px scroll box (2026-11-28 sweep, #6).
	return createPortal(
		<div
			ref={backdropRef}
			onClick={(e) => { if (e.target === backdropRef.current) onClose(); }}
			className="fixed inset-0 z-50 flex items-stretch justify-end bg-ink-950/15 backdrop-blur-[2px]"
		>
			<div role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative h-dvh max-h-screen w-full max-w-md bg-card shadow-2xl flex flex-col">
				{/* Kind accent bar */}
				<div className={`h-0.5 w-full ${km.bg} opacity-60`} />

				{/* Header */}
				<div className="flex items-start gap-3 p-5 border-b border-ink-100">
					<div className={`w-11 h-11 rounded-lg ${km.bg} ${km.text} flex items-center justify-center flex-shrink-0 text-h3`}>
						{km.glyph}
					</div>
					<div className="flex-1 min-w-0">
						<h2 id={titleId} className="font-semibold text-ink-900 text-read leading-tight">{title}</h2>
						<p className="text-micro text-ink-600 mt-0.5 font-mono">
							{app.name}{app.version ? ` · v${app.version}` : ""}
							{app.visibility === "private" ? " · private" : ""}
							{app.fork_of ? " · customized copy" : ""}
						</p>
					</div>
					<button onClick={onClose} aria-label="Close" title="Close" className="p-1.5 rounded-lg text-ink-600 hover:text-ink-700 hover:bg-ink-100 transition-colors">
						<X className="w-4 h-4" />
					</button>
				</div>

				{/* Body */}
				<div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
					{description && (
						<div>
							<p className={cn("text-meta text-ink-600 leading-relaxed", longDescription && !descOpen && "line-clamp-5")}>{description}</p>
							{longDescription && (
								<button type="button" onClick={() => setDescOpen((v) => !v)} aria-expanded={descOpen} className="mt-1 text-caption font-medium text-gold-700 hover:underline">
									{descOpen ? "Less" : "More"}
								</button>
							)}
						</div>
					)}

					<MarketServicesLines data={market} />

					<Link to={repoHref} onClick={onClose} className="inline-flex items-center gap-1 text-caption text-gold-700 hover:underline">
						Browse files &amp; pull requests →
					</Link>


					{/* Metrics */}
					<div className="flex items-center gap-3 text-micro text-ink-600">
						{updated && <span>{updated}</span>}
						{(app.stars ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><Star className="w-3 h-3 text-gold-400" /> {app.stars}</span>}
						{(app.downloads ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><Download className="w-3 h-3" /> {app.downloads}</span>}
						{(app.forks ?? 0) > 0 && <span className="inline-flex items-center gap-0.5"><GitFork className="w-3 h-3" /> {app.forks}</span>}
					</div>

					{/* Tags */}
					{app.tags && app.tags.length > 0 && (
						<div className="flex items-center gap-1.5 flex-wrap">
							{app.tags.map((t) => (
								<span key={t} className="px-1.5 py-0.5 rounded-full text-micro border border-ink-200 text-ink-600">{t}</span>
							))}
						</div>
					)}

					{/* Hierarchy — what this app is built FROM (kinds are not flat) */}
					{hasHierarchy && (
						<div className="rounded-lg border border-ink-200 p-3.5 space-y-2">
							<div className="text-caption font-medium text-ink-700">What&apos;s inside</div>
							{app.fork_of && (
								<div className="flex items-center gap-1.5 text-caption text-ink-600">
									<GitFork className="w-3 h-3 text-ink-600 flex-shrink-0" />
									Customized copy of {friendlyName(app.fork_of)}
								</div>
							)}
							{skillImports.length > 0 && (
								<div className="space-y-1">
									<div className="text-micro text-ink-600 flex items-center gap-1">
										<Puzzle className="w-3 h-3" /> Uses {skillImports.length} skill{skillImports.length === 1 ? "" : "s"}:
									</div>
									{skillImports.map((e, i) => (
										<div key={i} className="font-mono text-micro text-plum-700 pl-4 truncate">{friendlyName(importRepoOf(e))}</div>
									))}
								</div>
							)}
							{memoryAgents.length > 0 && (
								<div className="text-micro text-ink-600 flex items-center gap-1">
									<BookOpen className="w-3 h-3 text-ink-600" />
									Learns into its own knowledge ({memoryAgents.length} memory bank{memoryAgents.length === 1 ? "" : "s"})
								</div>
							)}
							{datasetDecls.length > 0 && (
								<div className="space-y-1">
									<div className="text-micro text-ink-600 flex items-center gap-1">
										<Database className="w-3 h-3" /> Mounts {datasetDecls.length} dataset{datasetDecls.length === 1 ? "" : "s"}:
									</div>
									{datasetDecls.map((d, i) => (
										<div key={i} className="font-mono text-micro text-gold-700 pl-4 truncate">{friendlyName(d.repo || d.id || "")}</div>
									))}
								</div>
							)}
						</div>
					)}

					{/* For skills: who uses it (hierarchy, bottom-up) */}
					{app.kind === "skill" && (
						<div className="rounded-lg border border-ink-200 p-3.5 space-y-1.5">
							<div className="text-caption font-medium text-ink-700">Apps using this skill</div>
							{consumers === null ? (
								<div className="text-micro text-ink-600"><Loader2 className="w-3 h-3 animate-spin inline mr-1" />checking…</div>
							) : consumers.length === 0 ? (
								<div className="text-micro text-ink-600">No public apps use this skill yet.</div>
							) : (
								consumers.slice(0, 8).map((cns, i) => (
									<div key={i} className="font-mono text-micro text-gold-700 truncate">{cns.name.replace(/^[^/]+\//, "")}</div>
								))
							)}
						</div>
					)}

					{/* Per-kind "how to use" — for the kinds that aren't one-click */}
					{app.kind === "dataset" && (
						<div className="rounded-lg border border-gold-200 bg-gold-50/50 p-3.5 space-y-1.5">
							<div className="text-caption font-medium text-gold-800">How to use this dataset</div>
							<p className="text-caption text-gold-700 leading-relaxed">An app&apos;s owner adds this to the app&apos;s configuration:</p>
							<pre className="text-micro bg-card border border-gold-200 rounded p-2 overflow-x-auto text-ink-700">{`datasets:
  - {id: ${app.name.replace(/[^a-z0-9_]/gi, "_")}, repo: "${slug}",
     version: "${app.version || "1.0.0"}", mount_at: data/seed}`}</pre>
						</div>
					)}
					{app.kind === "strategy" && (
						<div className="rounded-lg border border-lagoon-200 bg-lagoon-50/50 p-3.5 space-y-1.5">
							<div className="text-caption font-medium text-lagoon-800">How to use this strategy</div>
							<p className="text-caption text-lagoon-700 leading-relaxed">
								This is a trading strategy. It runs on Lumid Market (forward-testing competitions), not as an installed app.{" "}
								<Link to="/studio/a/lumid-market/competition/lobby" onClick={onClose} className="underline">Open Lumid Market →</Link>
							</p>
						</div>
					)}
					{app.kind === "workflow" && (
						<div className="rounded-lg border border-lagoon-200 bg-lagoon-50/50 p-3.5 space-y-1.5">
							<div className="text-caption font-medium text-lagoon-800">How to use this workflow</div>
							<p className="text-caption text-lagoon-700 leading-relaxed">This is a recipe that runs inside an app — it isn&apos;t installed on its own. Browse the repo for the spec to adapt into an app you own.</p>
						</div>
					)}

					{act === "install" && !isInstalled && market && (
						<InstallServiceSetups uses={market.uses} catalog={catalog} fields={svcFields} onChange={setSvcField} />
					)}

					{/* Sidebar config — only meaningful for installable apps */}
					{act === "install" && !isInstalled && (
					<div className="rounded-lg border border-ink-200 bg-ink-50/60 p-3.5 space-y-2.5">
						<div className="flex items-center gap-1.5 text-caption font-medium text-ink-700">
							<PanelLeft className="w-3.5 h-3.5 text-ink-600" /> Sidebar
						</div>
						<label className="flex items-center justify-between cursor-pointer">
							<span className="text-caption text-ink-600">Show in sidebar</span>
							<button
								type="button"
								role="switch"
								aria-checked={sidebar.show}
								onClick={() => setSidebar((s) => ({ ...s, show: !s.show }))}
								className={`relative inline-flex h-4.5 w-8 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${sidebar.show ? "bg-gold-500" : "bg-ink-200"}`}
							>
								<span className={`pointer-events-none inline-block h-3.5 w-3.5 mt-px transform rounded-full bg-card shadow transition-transform ${sidebar.show ? "translate-x-3.5" : "translate-x-0"}`} />
							</button>
						</label>
						{sidebar.show && (
							<>
								<label className="block">
									<span className="text-micro text-ink-600 block mb-1">Label</span>
									<input type="text" value={sidebar.label} onChange={(e) => setSidebar((s) => ({ ...s, label: e.target.value }))} className="w-full px-2 py-1 text-caption rounded-md border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/20" />
								</label>
								<label className="block">
									<span className="text-micro text-ink-600 block mb-1">Section</span>
									<input type="text" value={sidebar.section} onChange={(e) => setSidebar((s) => ({ ...s, section: e.target.value }))} className="w-full px-2 py-1 text-caption rounded-md border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/20" placeholder="e.g. Trading, Research" />
								</label>
							</>
						)}
						<div className={`text-micro px-2 py-1 rounded-md ${sidebar.show ? "bg-gold-50 text-gold-700" : "bg-ink-100 text-ink-600"}`}>
							{sidebar.show
								? <><Eye className="w-3 h-3 inline mr-1" />{sidebar.section} → {sidebar.label}</>
								: <><EyeOff className="w-3 h-3 inline mr-1" />Not in sidebar</>
							}
						</div>
					</div>
					)}

					{/* Preview */}
					{preview.state !== "unavailable" && (
						<details open className="rounded-lg border border-ink-200 overflow-hidden">
							<summary className="px-3.5 py-2 cursor-pointer text-caption font-medium text-ink-600 flex items-center gap-1.5 bg-ink-50 border-b border-ink-100 list-none select-none">
								<Eye className="w-3.5 h-3.5" /> UI Preview
								{preview.state === "loading" && <Loader2 className="w-3 h-3 animate-spin text-ink-600 ml-auto" />}
							</summary>
							<div className="p-3.5 max-h-52 overflow-y-auto text-caption text-ink-600">
								{preview.state === "loading" && "Loading preview…"}
								{preview.state === "idle" && ""}
								{"markdown" in preview && preview.markdown && (
									<pre className="whitespace-pre-wrap font-mono text-micro text-ink-600 leading-relaxed">{preview.markdown.slice(0, 800)}{preview.markdown.length > 800 ? "\n…" : ""}</pre>
								)}
							</div>
						</details>
					)}

					{isFailed && status.state === "failed" && (
						<div className="rounded-lg border border-brick-200 bg-brick-50 px-3 py-2 text-caption text-brick-700">{status.error}</div>
					)}
				</div>

				{/* Action footer — the verb depends on the kind */}
				<div className="p-4 border-t border-ink-100 bg-card">
					{act === "install" && (isInstalled ? (
						<button onClick={() => { onOpen(app.name); onClose(); }} data-guide="app.install" data-guide-app={app.name} data-guide-slug={slug} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-gold-50 text-gold-700 border border-gold-200 hover:bg-gold-100 text-sm font-medium transition-all">
							<Check className="w-4 h-4" /> Open {title} <ArrowRight className="w-4 h-4" />
						</button>
					) : (
						<>
							{svcProblem && <p className="mb-2 text-caption text-brick-700" role="alert" data-install-problem>{svcProblem}</p>}
							<button onClick={doInstall} disabled={isInstalling} data-guide="app.install" data-guide-app={app.name} data-guide-slug={slug} className={`w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${isInstalling ? "bg-ink-100 text-ink-600 cursor-not-allowed" : "bg-ink-900 text-white hover:bg-ink-700 active:scale-[0.98]"}`}>
								{isInstalling ? <><Loader2 className="w-4 h-4 animate-spin" /> Installing…</> : <><Plus className="w-4 h-4" /> Install {title}</>}
							</button>
							<div className="mt-2 space-y-0.5 text-center text-micro text-ink-600" data-install-words>
								{installLines(facts).map((l) => <p key={l}>{l}</p>)}
							</div>
						</>
					))}
					{act === "add-skill" && (
						<button onClick={() => onAction({ type: "add-skill", slug, label: title, version: app.version })} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-plum-600 text-white hover:bg-plum-700 active:scale-[0.98] transition-all">
							<Puzzle className="w-4 h-4" /> Add {title} to an app…
						</button>
					)}
					{act === "subscribe" && (
						<button onClick={() => onAction({ type: "subscribe", slug, label: title })} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-plum-600 text-white hover:bg-plum-700 active:scale-[0.98] transition-all">
							<BookOpen className="w-4 h-4" /> Subscribe to {title}
						</button>
					)}
					{act === "view" && (
						<button onClick={onClose} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border border-ink-200 text-ink-600 hover:bg-ink-50 transition-all">
							Close
						</button>
					)}
				</div>
			</div>
		</div>,
		document.body,
	);
}

// ── Refinements view ───────────────────────────────────────────────

function RefinementsView({ query }: { query: string }) {
	const [items, setItems] = useState<Refinement[]>(() => loadRefinements());
	const [recentTs, setRecentTs] = useState<number>(() => lastPublishedAt());

	useEffect(() => {
		const onChange = () => { setItems(loadRefinements()); setRecentTs(lastPublishedAt()); };
		window.addEventListener(REFINEMENTS_EVENT, onChange);
		window.addEventListener("focus", onChange);
		return () => { window.removeEventListener(REFINEMENTS_EVENT, onChange); window.removeEventListener("focus", onChange); };
	}, []);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return q ? items.filter((r) => r.name.toLowerCase().includes(q) || r.source.toLowerCase().includes(q)) : items;
	}, [items, query]);

	if (filtered.length === 0) return (
		<div className="rounded-lg border border-dashed border-ink-200 p-10 text-center text-sm text-ink-600">
			{query ? <>No refinements match <strong>&ldquo;{query}&rdquo;</strong>.</> : <>No refinements yet.</>}
		</div>
	);

	const FRESH = 4000;
	const isFresh = (r: Refinement) => r.status === "published" && r.refinedAt === "just now" && recentTs > 0 && Date.now() - recentTs < FRESH;

	return (
		<ul className="space-y-2">
			{filtered.map((r) => (
				<li key={r.id} className={`rounded-lg border bg-card px-4 py-3 flex items-center gap-3 transition-all ${isFresh(r) ? "border-gold-300 bg-gold-50/60" : "border-ink-200"}`}>
					<GitFork className="w-4 h-4 text-ink-600 flex-shrink-0" />
					<div className="flex-1 min-w-0">
						<div className="font-medium text-ink-900 text-sm truncate">{r.name}</div>
						<div className="text-micro text-ink-600 mt-0.5">{r.version} · {r.refinedAt} · {r.source}</div>
					</div>
					{r.status === "published"
						? <span className="text-micro px-2 py-0.5 rounded bg-gold-50 text-gold-700 border border-gold-200 flex-shrink-0"><Check className="w-3 h-3 inline" /> Published</span>
						: <span className="text-micro text-ink-600 flex-shrink-0">Local only</span>
					}
				</li>
			))}
		</ul>
	);
}

// ── Utilities ──────────────────────────────────────────────────────

function relativeDays(d: Date): string {
	const t = d.getTime();
	if (Number.isNaN(t) || t < 1_704_067_200_000) return "—";
	const days = Math.floor((Date.now() - t) / 86_400_000);
	if (days < 1) return "today";
	if (days < 2) return "yesterday";
	if (days < 30) return `${days}d ago`;
	if (days < 365) return `${Math.floor(days / 30)}mo ago`;
	return `${Math.floor(days / 365)}y ago`;
}
