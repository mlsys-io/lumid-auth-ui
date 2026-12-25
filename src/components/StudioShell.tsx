// Lumid Studio shell — the unified workspace.
//
// One left nav, one top bar, one design language. Replaces the
// fragmented /app/* and /dashboard/* dual-shell pattern over time.
// Lives at /studio/* (path-based, see studio-plan.md decision S1).
//
// The Outlet renders the active workspace. Each workspace is a
// regular page component that just trusts it's inside this shell —
// no per-page nav reimplementation.

import { Link, NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { isChatMounted, isRailMounted, stashAsk } from "@/components/chat/askBus";
import ErrorBoundary from './ErrorBoundary';
import {
	Boxes,
	Plus,
	PanelLeftClose,
	PanelLeftOpen,
	Store,
	Database,
	Settings,
	Shield,
	BookOpen,
	LogOut,
	ChevronDown,
	Key,
	MessageSquare,
	Bot,
	Trash2,
	Loader2,
	AlertCircle,
	AlertTriangle,
	ShieldCheck, Receipt, LayoutGrid, ArrowUpCircle,} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { cn } from '../lib/utils';
import { me } from '@/api/me';
import { useShellActivity } from '@/components/activity/useShellActivity';
import { StatusDot } from '@/components/ui/status-badge';
import { useAppNav, iconFor, type AppNavItem } from './useAppNav';
import type { LucideIcon } from 'lucide-react';
import { StrandMark } from '@/components/illustrations/StrandMark';
import { threadHome, isVirtualScope, scopeLabel, LIBRARY_KEY, DATA_KEY, COMPUTE_KEY, APPS_KEY } from '@/lib/chat-scopes';
import { StrandAvatar } from '@/components/illustrations/StrandAvatar';
import { fetchClaudePoolManage } from '../api/claude-pool-manage';
import { useRecentChats, RECENT_CHATS_INVALIDATE, type RecentChatItem } from './useRecentChats';
import { useStudioRefetch } from '@/hooks/useStudioRefetch';
import { useIsNarrow } from '@/hooks/useIsNarrow';
import { useCollapse } from '@/hooks/useCollapse';
import { formatRelative } from '@/lib/relative-time';
import { updateAvailableWords } from '@/lib/marketplace-services';
import { moreAppsWords, openAppOf, splitSidebarApps } from '@/lib/sidebar-apps';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
// StudioShell is now the single shell — it also hosts the /dashboard/* pages
// (admin, quant, lumilake, lqt, product). The ported Runmesh admin pages need
// these providers + the numeric-id bridge that AppLayout used to supply.
import { LanguageProvider } from '../runmesh/i18n';
import { EnterpriseTipProvider } from '../runmesh/components/EnterpriseTip';
import { useAuthStore } from '../runmesh/stores/useAuthStore';
import { httpUser } from '../runmesh/utils/axios';
// Phase S6a — persistent chat sidebar. AI is the primary interface
// for Studio; webforms in the main workspace area become the
// precision channel beside it.
// StudioArtifactPanel — used to live here as a left-rail drawer.
// Moved into the chat header right group on 2026-05-29; rendered as
// a popover anchored to the ArtifactIconButton in StudioChat. The
// shell no longer mounts it.
// Top-bar status strip — page title + live activity pills (drafts,
// running, failing). Fills the gap left by removing the redundant
// "Ask anything" search input.
import TopStatusStrip from './TopStatusStrip';
import { GuideResumeButton, useActiveGuide } from '@/components/guide/useGuide';
import { setGuideDock, useGuideBarShown } from '@/lib/rail-top';
// The guide (lazy: only someone with a guide started pays for it). It is mounted here, once, so it survives moving
// between pages; it draws at the top of the page's chat rail, or as a small bar where there is none (GuideHost).
const GuideHost = lazy(() => import('@/components/guide/GuideHost'));
// A save on someone else's app that stayed on this install: says so once, offers Make my own copy.
const LocalEditNotice = lazy(() => import('@/components/claude-code/LocalEditNotice'));

interface NavItem {
	to: string;
	label: string;
	icon: React.ComponentType<{ className?: string }>;
	end?: boolean;
	badge?: number; // count pill on the right (e.g. pending drafts on Inbox)
	title?: string; // hover tooltip clarifying the surface
	// Render only for role admin / super_admin. Needed because the destination may
	// be behind AdminGuard: an unconditional row would advertise a surface that
	// rejects most of the people who can see it, which reads as a broken app
	// rather than as a permission boundary.
	adminOnly?: boolean;
}

// Sidebar layout (post-refactor, 2026-05-29):
//   Intents          — the one work-surface. Everything the user
//                      tracks + manages lives inside their standing
//                      intents.
//
// Intents is the primary surface; the four secondary surfaces
// (Inbox / Workflows / Knowledge / Library) are listed directly below
// it, separated by a divider (no "More" collapse). Settings / Admin /
// API tokens live in the bottom avatar menu; "How it works" is a quiet
// footer docs link.
const TOP_NAV: NavItem[] = [
	// Order is Marketplace -> Data Warehouse -> Research Fleet (operator request
	// 2026-09-12, renamed twice on 2026-09-13): what you build, what you build it
	// on, what you run it with.
	//
	// THE ROW POINTS AT /studio/library, AND THE OLD SEPARATE "Library" ROW IS GONE
	// (operator request 2026-09-13). Two things drove it:
	//
	//   1. /studio/apps does not show a list of apps — it renders StudioWorkspace,
	//      which resolves `paramApp || localStorage[studio_featured_app] ||
	//      installed[0]` and then redirects to /studio/apps/<that app>. So the row
	//      always dived INTO one app; the operator saw it land on mbb-consultant.
	//      Note the `installed[0]` fallback: this was never just stale
	//      localStorage on one browser, every user got dropped inside some app.
	//   2. Apps and Library were two rows competing to be the browse surface.
	//
	// So the row keeps the name people look for and opens the browse-and-install
	// surface (Marketplace | Skills | Experiments tabs).
	//
	// WHAT THIS GIVES UP, deliberately: the library does NOT list your installed
	// apps, so "my apps" has no nav row any more. It is still reached by the user
	// menu's "Manage agents" (/studio/apps/all, the plain grid), by deep links,
	// and from the docked chat. Every /studio/apps* route stays mounted — this is
	// a NAV change only, which is why the /studio/apps ROUTE_PREFETCH fallback
	// below is deliberately kept.
	// Renamed 2026-09-13: Apps -> "Library" -> "Marketplace", Data -> "Data
	// Warehouse", Compute -> "Research Fleet" (operator request). "Apps" was actively
	// WRONG rather than merely plain — the row opens Marketplace/Skills/
	// Experiments and shows no apps at all. Label, route and destination now
	// agree for this row, so the mislabel is gone rather than just renamed.
	//
	// ROUTES RENAMED TOO (2026-09-13, same request): /studio/data ->
	// /studio/data-warehouse and /studio/compute -> /studio/research-fleet. Label,
	// route, page heading and destination now all agree for all three rows, which
	// closes the divergence this file had carried twice (the Compute row's
	// /studio/admin/clusters era, and the labels-only step earlier today).
	//
	// The old paths are splat-preserving redirects in App.tsx
	// (ComputeToResearchFleetRedirect / DataToDataWarehouseRedirect) — keep them:
	// /studio/compute was itself the redirect TARGET for ~8 older paths and appears
	// in saved chat threads and e2e scripts.
	//
	// FIVE places had to move together, and a miss in any of them is quiet rather
	// than loud: these labels, the `to:` values, the ROUTE_PREFETCH keys below, the
	// fullBleed predicates (dataWorkspace/computeWorkspace — a miss there pins the
	// chat rail to the middle of the viewport instead of the window edge), and
	// StudioChat's virtual-scope regexes (a miss there saves threads UNTAGGED and
	// unresumable). The thread-scope KEYS themselves are deliberately NOT renamed.
	// Label "Marketplace" (operator request 2026-09-13), icon back to Store.
	//
	// ROUTE STAYS /studio/library, and this is the one row where label and path do
	// NOT match — deliberately, because /studio/marketplace is ALREADY TAKEN: it is
	// a redirect into these tabs (App.tsx, alongside the skills/experiments ones),
	// and the first TAB is itself "marketplace", so renaming the parent would give
	// /studio/marketplace/marketplace. The divergence here is a nested-naming
	// collision, not the drift the other two rows had.
	//
	// Recorded so the next person does not "fix" it: I flagged that this surface has
	// NO commerce (zero price/cost/billing references in library.tsx, whose own
	// header calls it an "install-only surface"), and that Experiments — explicitly
	// "cross-app experiments, which hypotheses are winning anywhere?" — is your own
	// results rather than anything for sale. The operator chose Marketplace with
	// that known. The tidier end state, if it ever comes up: move Experiments out to
	// the research side, rename this tab set, then parent and path can agree.
	{ to: '/studio/library', label: 'Marketplace', icon: Store, title: 'browse and install — apps, skills and experiments' },
	{ to: '/studio/data-warehouse', label: 'Data Warehouse', icon: Database, title: 'browse the data mesh — catalog + endpoint explorer' },
	// "Compute" replaced "Scheduled" here 2026-09-11 (operator request).
	//
	// History worth keeping: the row once pointed at /studio/admin/clusters while
	// being labelled "Compute", with a comment calling the divergence deliberate.
	// It stopped being tenable once the home fleet had to be readable by non-admins — everything under /studio/admin is inside
	// <AdminGuard>, so the section moved to /studio/compute and the old paths are
	// redirects.
	//
	// NOT adminOnly, and that is the point: the home fleet is readable by any
	// signed-in user while office, cloud, vast and NUS are admin+. The section
	// gates per TAB instead of hiding the whole row, which would have left the
	// public half unreachable from navigation.
	//
	// CURRENT STATE after the 2026-09-13 rename: the label and the page heading
	// both say "Research Fleet" (App.tsx ComputeSection title + the dashboard
	// AreaLink), while the ROUTE is still /studio/compute. Label and heading agree;
	// the path does not, and that is an accepted, documented gap rather than a
	// rediscovered bug. Rename the path only together with redirects.
	{ to: '/studio/research-fleet', label: 'Research Fleet', icon: Boxes, title: 'the GPU fleet — sites, nodes and workers across every mesh' },
	// NO Services row: Services (the shared services apps measure with and their
	// lines) is a tab of Research Fleet since 2026-12-10 (operator: "services page
	// should be merged into research fleet page as a tab"); /studio/services redirects.
	// NO Activity row: the Activity page (which was also the Inbox) was removed
	// 2026-11-29 (operator: "isn't useful and is already covered") — each app's
	// home shows its running/failing workflows and suggestions, the chat rail
	// shows what is running, and the app rows below carry their counts.
	// NO second row for this surface — what used to be the "Library" row IS the
	// first row above, now labelled "Marketplace". One row, one destination.
	// /studio/library* routes are untouched and still carry their own tab bar, so
	// existing links and the marketplace CTA in AppSurface keep working.
	// NO "Strategies" row here. Strategies are an LQT object, not a Studio-wide
	// one: the surface belongs to the LQT app and is reached from inside it
	// (the LQT app's own declared `strategies` surface, /studio/a/<app>/strategies
	// — the app slug is being renamed lqt-mailbox → quant-research). At top
	// level it charged every non-LQT cohort a permanent nav row that only ever
	// rendered an empty state. The standalone /studio/strategies route stays
	// mounted — deep links and the docs companion link into it — it just is not
	// advertised outside the app that owns it.
];
// Route-chunk prefetch — on hover/focus of a nav item, warm the lazy chunk for
// its destination so the click navigates with the JS already downloaded (the
// chunk transfer over the FRP tunnel is the slow part of a first navigation).
// Vite dedupes these dynamic imports with App.tsx's lazy() — same chunk.
const ROUTE_PREFETCH: Record<string, () => Promise<unknown>> = {
	"/studio/library": () => import("@/pages/studio/library-tabs"),
	"/studio/data-warehouse": () => import("@/pages/studio/data"),
	// Kept in step with the Compute nav row. Same specifier App.tsx lazy()-loads
	// for FmSites, so Vite serves one chunk rather than duplicating it.
	// The Apps row shares the workspace+apps chunks, which the fallback below
	// already handles for /studio/apps* — no entry needed here.
	"/studio/research-fleet": () => import("@/admin/fm/sandboxes-tab"),
	// /studio/portfolio is a REDIRECT into Manage apps now, so prefetching it
	// would warm a chunk that route never renders. The component still ships —
	// apps.tsx embeds it — and the apps chunk is prefetched by the fallback below.
};
const prefetched = new Set<string>();
function prefetchRoute(to: string) {
	const norm = to.split("?")[0];
	if (prefetched.has(norm)) return;
	prefetched.add(norm);
	const fn = ROUTE_PREFETCH[norm]
		// the workspace (front + per-app) shares the StudioWorkspace + apps chunks
		?? ((norm === "/studio/apps" || norm.startsWith("/studio/apps/") || norm.startsWith("/studio/a/"))
			? () => Promise.all([import("@/pages/studio/StudioWorkspace"), import("@/pages/studio/apps")])
			: undefined);
	fn?.().catch(() => prefetched.delete(norm));
}

// The bronze bar that marks the active top-nav row. ONE element that slides
// between rows (CSS transform, no framer-motion — the shell is in the eager
// chunk) instead of a bar per row that blinks off and on. It measures the row
// NavLink marked aria-current, so it follows the router, not local state.
function useActiveIndicator(pathname: string) {
	const navRef = useRef<HTMLElement | null>(null);
	const [bar, setBar] = useState<{ y: number; h: number } | null>(null);
	useLayoutEffect(() => {
		const nav = navRef.current;
		const el = nav?.querySelector<HTMLElement>('[data-nav-item][aria-current="page"]');
		if (!nav || !el) return setBar(null);
		// Measure against the NAV, not offsetParent: the Runs row sits inside its
		// own `relative` wrapper (for the "N failed" pill), so offsetTop was ~0.
		const n = nav.getBoundingClientRect();
		const r = el.getBoundingClientRect();
		const y = r.top - n.top + nav.scrollTop;
		setBar({ y: y + r.height * 0.22, h: r.height * 0.56 });
	}, [pathname]);
	return { navRef, bar };
}

function NavItemView({ to, label, icon: Icon, end, badge, title }: NavItem) {
	return (
		<NavLink
			to={to}
			end={end}
			title={title}
			onMouseEnter={() => prefetchRoute(to)}
			onFocus={() => prefetchRoute(to)}
			// Lumen: warm ink washes (black/6% read grey on the cream rail); the
			// active row is marked by the sliding bronze bar in <nav> (see
			// useActiveIndicator), found via data-nav-item + aria-current.
			className={({ isActive }) =>
				cn(
					'group flex items-center gap-3 px-3 py-2 rounded-lg text-body transition-colors duration-120 relative',
					isActive
						? 'bg-ink-100/80 text-ink-900 font-medium'
						: 'text-ink-700 hover:bg-ink-100/60 hover:text-ink-900',
				)
			}
			data-nav-item=""
		>
			{({ isActive }) => (
				<>
					<Icon className={cn(
						'w-4 h-4 flex-shrink-0 transition-colors',
						isActive ? 'text-ink-800' : 'text-ink-600 group-hover:text-ink-800',
					)} />
					{/* min-w-0 + truncate: the sidebar is user-resizable (style={{width:
					    sidebarWidth}}) and the labels became two words on 2026-09-13, so a
					    bare <span> could overflow the rail at narrow widths. */}
					<span className="min-w-0 truncate">{label}</span>
					{badge != null && badge > 0 && (
						<span
							className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-gold-100 text-gold-700 text-micro font-semibold tabular-nums"
							title={`${badge} awaiting you`}
						>
							{badge}
						</span>
					)}
				</>
			)}
		</NavLink>
	);
}

// Uppercase section divider for app-contributed nav groups.
function SectionLabel({ children }: { children: React.ReactNode }) {
	return (
		<div className="mt-4 mb-1 px-3 text-micro font-medium text-muted-foreground">
			{children}
		</div>
	);
}

// "Recent" — the user's most recent chat threads, each opening back into
// the exact right-pane context it was started in: a bare chatbox at
// /studio ('chat' kind) or an app-grounded, docked chat at
// /studio/apps/:app ('agent' kind). Both are the same StudioChat
// component; the kind only decides where we navigate before it mounts.
// Titles collide by construction: both server title stages read only the opening
// exchange, and an app's threads are all opened by the same templated prompt.
// End-truncation then renders every row identically ("Case_019_Beta…") — the
// distinguishing part is at the END, which is exactly what gets cut. Keep both.
// Compact age for a dense rail. "18 hours ago" cost ~70px per row, which came
// straight out of the title and put every row back to "Case_01…".
function compactAge(value: string | number | null | undefined): string {
	const ms = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
	if (!isFinite(ms)) return '';
	const s = Math.max(0, (Date.now() - ms) / 1000);
	if (s < 60) return 'now';
	if (s < 3600) return `${Math.floor(s / 60)}m`;
	if (s < 86400) return `${Math.floor(s / 3600)}h`;
	if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
	return `${Math.floor(s / (86400 * 7))}w`;
}

function middleTruncate(s: string, max = 30): string {
	if (s.length <= max) return s;
	const head = Math.ceil((max - 1) * 0.55);
	return `${s.slice(0, head)}…${s.slice(s.length - (max - 1 - head))}`;
}

const SCOPE_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
	[LIBRARY_KEY]: Store,
	[DATA_KEY]: Database,
	[COMPUTE_KEY]: Boxes,
	[APPS_KEY]: LayoutGrid,
};

function RecentRow({ item, navigate }: {
	item: RecentChatItem;
	navigate: (to: string) => void;
}) {
	// The app's glyph carries the grouping now the list is flat, so each app
	// stays visually distinct without a folder per app. Lumen: the SAME
	// StrandAvatar the app wears in "Your Apps" and the Library, so a thread
	// and its app read as a pair; app-less threads get a quiet chat glyph.
	const Icon = item.kind === 'agent' ? Bot : MessageSquare;
	const open = () => {
		// threadHome: a Research Fleet / Data Warehouse / Library thread opens
		// on that page, not as an app called "lumid-compute".
		const target = threadHome(item.app);
		if (window.location.pathname === target) {
			// Already there: navigate() would be a no-op and the chat would
			// never remount, so hand it the thread directly instead.
			window.dispatchEvent(new CustomEvent('studio:open-chat', {
				detail: { id: item.id, app: item.app || null },
			}));
			return;
		}
		try {
			sessionStorage.setItem('studio_open_chat_v1', JSON.stringify({ id: item.id, app: item.app }));
		} catch { /* ignore */ }
		navigate(target);
	};
	// Delete lived in the chat's Conversations popover, which this section
	// replaced — so it has to live here now, or the capability is simply gone.
	const del = async (e: React.MouseEvent) => {
		e.stopPropagation();
		if (!confirm('Delete this conversation?')) return;
		try {
			await fetch('/api/v1/me/chats/' + encodeURIComponent(item.id), {
				method: 'DELETE',
				credentials: 'include',
			});
			// Tell a mounted chat to reset if this was the thread it had open.
			window.dispatchEvent(new CustomEvent('studio:chat-deleted', { detail: { id: item.id } }));
			window.dispatchEvent(new CustomEvent(RECENT_CHATS_INVALIDATE));
		} catch { /* ignore */ }
	};
	// Title-only row, claude.ai-style — the relative time was noise at this
	// density. It survives as the hover tooltip, where it costs nothing.
	return (
		<div className="group relative flex items-center">
			<button
				onClick={open}
				title={`${item.title || 'Untitled chat'}${item.app && scopeLabel(item.app) ? ` · ${scopeLabel(item.app)}` : ''} · ${formatRelative(item.updatedAt)}`}
				className="flex-1 min-w-0 flex items-center gap-2.5 pl-3 pr-2 py-[7px] rounded-lg text-body text-ink-700 hover:bg-ink-100/60 hover:text-ink-900 transition-colors duration-120 text-left"
			>
				{item.app && isVirtualScope(item.app)
					// A page's thread wears that page's rail icon, not a generated
					// app glyph for an "app" that does not exist.
					? (() => { const P = SCOPE_ICON[item.app] ?? MessageSquare; return <P className="w-4 h-4 flex-shrink-0 text-ink-500" />; })()
					: item.app
						? <StrandAvatar slug={item.app} size={16} />
						: <Icon className="w-4 h-4 flex-shrink-0 text-ink-500" />}
				<span className="flex-1 min-w-0 truncate">{middleTruncate(item.title || 'Untitled chat')}</span>
				{/* The age and the delete control SHARE one slot: the age hides
				    while the row is hovered/focused and the trash takes its
				    place. They used to overlap ("now🗑"). */}
				<span className="w-6 flex-shrink-0 text-right text-micro text-ink-600 tabular-nums transition-opacity duration-120 group-hover:opacity-0 group-focus-within:opacity-0">
					{compactAge(item.updatedAt)}
				</span>
			</button>
			<button
				onClick={del}
				title="Delete conversation"
				aria-label="Delete conversation"
				className="absolute right-1.5 p-1 rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-ink-500 hover:text-brick-600 hover:bg-brick-50 transition-opacity duration-120"
			>
				<Trash2 className="w-3.5 h-3.5" />
			</button>
		</div>
	);
}

// Cap on the "Recent" list (app folders are rendered elsewhere and are not
// capped by this constant, despite what the previous comment implied — it is
// read in exactly one place, RecentSection below).
//
// 10 as of 2026-09-11, at the operator's request, down from 20. The earlier
// rationale for a longer list still holds and is worth keeping in view: every
// debounced save fires studio:recent-invalidate, so the OPEN thread keeps
// bumping to the top, and a shorter list visibly pushes older rows off the end
// mid-session. What makes 10 tolerable is the "show all" toggle immediately
// below — the cap is the default depth, not a hard limit on what is reachable.
const RECENT_PER_LIST = 10;

// The header is ALWAYS rendered once loaded — an absent section is
// indistinguishable from a broken one, which is exactly how this first
// read to the user. Empty state says so in words instead.
//
// Scope: app-LESS threads only. App-grounded conversations now live under
// their own app folder below, so a conversation appears in exactly one
// place. Before this split, "Recent" mixed both and an app's threads were
// only reachable by scrolling a global list that other apps kept pushing
// them off of.
// Recent, grouped by age — Today / Previous 7 days / Older — so a long list
// has landmarks. Grouping applies to what is SHOWN (the cap still holds).
function ageGroup(value: string | number | null | undefined): 'Today' | 'Previous 7 days' | 'Older' {
	const ms = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
	if (!isFinite(ms)) return 'Older';
	const start = new Date();
	start.setHours(0, 0, 0, 0);
	if (ms >= start.getTime()) return 'Today';
	if (ms >= start.getTime() - 6 * 86400_000) return 'Previous 7 days';
	return 'Older';
}

function RecentSection({ items, loaded, navigate }: {
	items: RecentChatItem[];
	loaded: boolean;
	navigate: (to: string) => void;
}) {
	const [showAll, setShowAll] = useState(false);
	if (!loaded) return null;
	const shown = showAll ? items : items.slice(0, RECENT_PER_LIST);
	const groups: Array<{ label: string; rows: RecentChatItem[] }> = [];
	for (const it of shown) {
		const g = ageGroup(it.updatedAt);
		if (groups[groups.length - 1]?.label !== g) groups.push({ label: g, rows: [] });
		groups[groups.length - 1].rows.push(it);
	}
	// The age groups ARE the section headings (one header per block, not a
	// "Recent" label with a second label under it). A single block keeps the
	// plain "Recent".
	return (
		<div>
			{items.length === 0 ? (
				<>
					<SectionLabel>Recent</SectionLabel>
					<div className="px-3 py-2 text-meta text-ink-600">No conversations yet</div>
				</>
			) : (
				<>
					{groups.map((g, gi) => (
						<div key={g.label + gi}>
							<SectionLabel>{groups.length > 1 ? g.label : 'Recent'}</SectionLabel>
							{g.rows.map((item) => (
								<RecentRow key={item.id} item={item} navigate={navigate} />
							))}
						</div>
					))}
					{items.length > shown.length && (
						<button
							onClick={() => setShowAll(true)}
							className="w-full px-3 py-1.5 text-left text-micro text-muted-foreground hover:text-foreground transition-colors"
						>
							Show {items.length - shown.length} more
						</button>
					)}
				</>
			)}
		</div>
	);
}

// One installed app = one LAUNCHER row. It used to be an expandable folder
// holding that app's conversations, which is what crowded the rail: N apps x
// their threads, nested and truncated to ~14 characters. Conversations now live
// in the single flat list above, identified by this app's icon; this row exists
// to open the app and to start a fresh thread in it.
function AppFolder({
	item, navigate, badge,
}: {
	item: AppNavItem;
	navigate: (to: string) => void;
	badge?: number;
}) {
	const location = useLocation();
	const to = `/studio/apps/${encodeURIComponent(item.app)}`;
	// Its workflows are no longer listed underneath (2026-11-27: "no need to
	// show workflows on the apps left panel") — the app's graph is the list.
	const active = location.pathname === to && !location.search.includes("surface=");
	// Seed with the slug so an app that declares no icon still gets its own.
	const installing = item.status === 'installing';
	const failed = item.status === 'failed';
	// A breathing dot while one of this app's workflows is running.
	const shell = useShellActivity();
	const running = !!shell?.runningApps.includes(item.app);
	// Workflows of this app whose latest run failed (same 3-day window as the
	// top strip's "N need fixing" button on the app's page).
	const failingN = shell?.failingByApp?.[item.app] ?? 0;

	// A new conversation in an app starts from the docked chat's own "New
	// conversation" button; the hover-only ⊕ that used to sit here was a third
	// way to do the same thing (2026-11).
	return (
		<div>
			<div className={cn(
				'group relative flex items-center rounded-lg transition-colors duration-120',
				active ? 'bg-ink-100/80' : 'hover:bg-ink-100/60',
			)}>
				<button
					onClick={() => navigate(to)}
					title={failed ? `${item.label} — install failed` : item.label}
					className={cn(
						'flex-1 min-w-0 flex items-center gap-2.5 pl-3 pr-2 py-2 text-body text-left',
						active ? 'text-ink-900 font-medium' : 'text-ink-800 hover:text-ink-900',
					)}
				>
					{/* Same glyph as the app's Library card and its Recent threads. */}
					<StrandAvatar slug={item.app} size={18} />
					<span className="flex-1 min-w-0 truncate">{item.label}</span>
					{running && !installing && <StatusDot tone="running" pulse title="A workflow is running now" />}
					{installing && <Loader2 className="w-3 h-3 flex-shrink-0 animate-spin text-muted-foreground" />}
					{failed && <AlertCircle className="w-3 h-3 flex-shrink-0 text-brick-600" />}
					{item.update && !installing && (
						// An icon, like the row's other marks: a word pill beside the counts cut the
						// app's name to one letter (2026-12-10). The words are its tooltip and label.
						<span data-app-update title={updateAvailableWords(item.update) ?? undefined} aria-label={updateAvailableWords(item.update) ?? undefined}
							role="img" className="flex-shrink-0 inline-flex"><ArrowUpCircle className="w-3 h-3 text-gold-700" aria-hidden /></span>
					)}
					{badge != null && badge > 0 && (
						<span title={`${badge} awaiting you`} className="flex-shrink-0 inline-flex min-w-[18px] h-[18px] items-center justify-center px-1 rounded-full bg-gold-100 text-gold-800 text-micro font-semibold tabular-nums">{badge}</span>
					)}
					{failingN > 0 && !installing && (
						<span data-app-failing={failingN} title={`${failingN} workflow${failingN === 1 ? '' : 's'} need${failingN === 1 ? 's' : ''} fixing`}
							aria-label={`${failingN} need${failingN === 1 ? 's' : ''} fixing`}
							className="flex-shrink-0 inline-flex h-[18px] items-center gap-0.5 px-1.5 rounded-full bg-brick-50 text-brick-700 text-micro font-semibold tabular-nums">
							<AlertTriangle className="w-2.5 h-2.5" aria-hidden />{failingN}
						</span>
					)}
				</button>
			</div>
		</div>
	);
}

// Drag-resizable sidebar width, persisted to localStorage. Mirrors the
// StudioChat right-panel pattern (pointer events, clamp, persist on drag-end)
// so both rails behave identically. (2026-05-30)
const SIDEBAR_WIDTH_KEY = 'studio_sidebar_width_v1';
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 400;
const SIDEBAR_DEFAULT = 224; // == the old w-56

function useSidebarWidth() {
	const [width, setWidth] = useState<number>(() => {
		try {
			const v = parseInt(localStorage.getItem(SIDEBAR_WIDTH_KEY) || '', 10);
			if (!Number.isNaN(v)) return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, v));
		} catch { /* ignore */ }
		return SIDEBAR_DEFAULT;
	});
	const [resizing, setResizing] = useState(false);

	// Persist only when a drag ends — keeps localStorage writes off the hot path.
	useEffect(() => {
		if (resizing) return;
		try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width)); } catch { /* ignore */ }
	}, [resizing]); // eslint-disable-line react-hooks/exhaustive-deps

	const startResize = (e: React.PointerEvent) => {
		e.preventDefault();
		const startX = e.clientX;
		const startW = width;
		setResizing(true);
		const onMove = (ev: PointerEvent) => {
			const next = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startW + (ev.clientX - startX)));
			setWidth(next);
		};
		const onUp = () => {
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			setResizing(false);
		};
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
	};

	const reset = () => setWidth(SIDEBAR_DEFAULT);
	return { width, resizing, startResize, reset };
}

export function StudioShell() {
	const { user, logout } = useAuth();
	const navigate = useNavigate();
	const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
	// Delegated Claude-pool management is a per-(pool, user) grant, not a role,
	// so the only way to know is to ask. One call per session, failing silently
	// to "not a manager" — this decides whether a menu entry renders, and an
	// identity blip must not surface as an error in the shell.
	const [managesPool, setManagesPool] = useState(false);
	useEffect(() => {
		let live = true;
		if (!user) { setManagesPool(false); return; }
		fetchClaudePoolManage()
			.then((r) => { if (live) setManagesPool(r.pools.length > 0); })
			.catch(() => { if (live) setManagesPool(false); });
		return () => { live = false; };
	}, [user]);
	const { width: sidebarWidth, resizing, startResize, reset: resetSidebar } = useSidebarWidth();
	// App-driven nav: every installed app, grouped by section.
	const appNav = useAppNav();
	const [agentsCollapsed, toggleAgents] = useCollapse('studio_sidebar_agents_v1', false);
	// ONE fetch feeds both the app-less "Recent" list and every app folder, so
	// the two can't drift apart between polls. Uncapped on purpose — each list
	// is capped below, AFTER grouping, so a chatty app can't crowd out Recent.
	const { items: recentChats, loaded: chatsLoaded } = useRecentChats(0);
	// FLAT and recency-ranked: one entry per conversation, app-grounded or not.
	// Folders per app buried the list (11 nested rows, all truncated to the same
	// 14 characters) and split "what did I just do" across N collapsed sections.
	// The app is carried by the row's icon instead.
	const allChats = useMemo(
		() => [...recentChats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
		[recentChats],
	);
	const iconForApp = useCallback((app?: string | null): LucideIcon | undefined => {
		if (!app) return undefined;
		for (const sec of appNav) for (const it of sec.items) if (it.app === app) return iconFor(it.icon, it.app);
		return undefined;
	}, [appNav]);
	const location = useLocation();
	// Your Apps: four rows, the rest in a menu; the open app always has a row.
	const sidebarApps = splitSidebarApps(appNav.flatMap((s) => s.items), openAppOf(location.pathname));
	const shellActivity = useShellActivity();
	const guideOpen = !!useActiveGuide()?.open;
	// The guide's folded bar floats bottom right on a page with no chat rail: leave room under the page's last line.
	const guideBar = useGuideBarShown();
	// Hosted /dashboard pages, app surfaces, and management need full width
	// (admin tables, dataset explorers); core Studio pages stay narrow.
	// Main page = the chat home (centered chat, height-locked). The app pages
	// are the full-bleed 3-panel workspace (its own panels own padding/scroll).
	// /studio/apps/all is the plain grid → neither.
	// /studio/chat/:id renders the same chat as /studio, so it needs the same
	// height-locked layout. It used to fall to the default `max-w-5xl` branch:
	// boxed mid-viewport, and the page (not the transcript) scrolled.
	const chatHome = location.pathname === '/studio' || location.pathname.startsWith('/studio/chat/');
	const { navRef, bar } = useActiveIndicator(location.pathname);
	// Section-entry motion is keyed on the top-level SECTION, never the full
	// path: /studio/apps/:app/w/:loop and the library tabs keep the same page
	// mounted (and a docked chat mid-stream) as their sub-path changes.
	const section = location.pathname.split('/')[2] || 'home';
	const appWorkspace = location.pathname === '/studio/apps'
		|| (/^\/studio\/apps\/[^/]+/.test(location.pathname) && location.pathname !== '/studio/apps/all');
	// The Library carries its own docked chat (same 2-panel as the app
	// workspace), so it needs the full-bleed, height-locked main too.
	const libWorkspace = location.pathname.startsWith('/studio/library');
	// /studio/data docks the same chat rail, so it needs the same treatment.
	// Without it the page falls to the default `max-w-5xl` branch, which boxes
	// the whole two-panel row mid-viewport — the rail then sits against the
	// middle of the screen instead of the right edge, with dead space beside it.
	const dataWorkspace = location.pathname.startsWith('/studio/data-warehouse');
	const computeWorkspace = location.pathname.startsWith('/studio/research-fleet');
	const fullBleed = appWorkspace || libWorkspace || dataWorkspace || computeWorkspace;
	const wideMain = location.pathname.startsWith('/dashboard')
		|| location.pathname.startsWith('/studio/a/')
		|| location.pathname.startsWith('/studio/manage')
		|| location.pathname === '/studio/apps/all'
		// The workflow editor holds a canvas; the default max-w-5xl column left
		// it cramped in half the viewport with dead space beside it.
		|| location.pathname.startsWith('/studio/workflows');
	// Bridge lum.id → Runmesh auth store (numeric sys_user.user_id) for the
	// ported Runmesh admin pages now hosted in this shell. Ported from AppLayout.
	const setRunmeshUser = useAuthStore((s) => s.setUser);
	useEffect(() => {
		// Only admins on a /dashboard route reach the ported Runmesh pages that
		// need the numeric-id bridge. Gating to /dashboard avoids a needless
		// (and session-only) /runmesh profile fetch on every /studio chat page.
		if (!user || !isAdmin || !location.pathname.startsWith('/dashboard')) return;
		(async () => {
			try {
				const profile = await httpUser.get<{ user?: Record<string, unknown> } & Record<string, unknown>>('/runmesh/system/user/profile');
				const ru = (profile?.user ?? profile) as Record<string, unknown> | undefined;
				if (ru?.userId != null) {
					setRunmeshUser({
						id: ru.userId,
						username: (ru.userName as string) || user.username || '',
						nickname: (ru.nickName as string) || user.username || '',
						email: (ru.email as string) || user.email || '',
						role: (user.role as string) || 'user',
						// eslint-disable-next-line @typescript-eslint/no-explicit-any
					} as any);
				}
			} catch { /* best-effort — pages needing this show their own error */ }
		})();
	}, [user, isAdmin, setRunmeshUser, location.pathname]);

	const [menuOpen, setMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	// Sidebar collapse — the resize control lives at the sidebar's top-right and
	// is always visible (when collapsed it moves to the header's far left).
	const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
		try { return localStorage.getItem('studio_sidebar_collapsed_v1') === '1'; } catch { return false; }
	});
	useEffect(() => {
		try { localStorage.setItem('studio_sidebar_collapsed_v1', sidebarCollapsed ? '1' : '0'); } catch { /* ignore */ }
	}, [sidebarCollapsed]);

	// Low-width: auto-hide the sidebar so the center isn't crushed. This is a
	// DERIVED override — it never writes the persisted pref, so the user's wide
	// preference survives. On narrow, the sidebar starts hidden; the header's
	// expand control opens it for the session (narrowNavOpen).
	const isNarrow = useIsNarrow(1024);
	const [narrowNavOpen, setNarrowNavOpen] = useState(false);
	useEffect(() => { if (!isNarrow) setNarrowNavOpen(false); }, [isNarrow]);
	// Escape closes the mobile drawer. It is an overlay with a backdrop, so the
	// usual dismissal affordances should both work; tablets with keyboards get the
	// one that does not require aiming at a 40px target.
	useEffect(() => {
		if (!isNarrow || !narrowNavOpen) return;
		const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNarrowNavOpen(false); };
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [isNarrow, narrowNavOpen]);
	// Per-app workspace (/studio/apps/:app). The nav used to auto-hide here so
	// the page read as just Observe + Chat, but hiding it on the one route where
	// you most want to move between apps and conversations cost more than the
	// focus it bought — and it re-hid on every app switch, so the reveal never
	// stuck. The sidebar now follows the SAME persisted preference as everywhere
	// else: collapse it if you want it gone, and that choice holds.
	const inAppWorkspace = /^\/studio\/apps\/[^/]+/.test(location.pathname)
		&& location.pathname !== '/studio/apps/all';
	// Simple mode: no sidebar at all — the chatbox is the whole surface.
	const sidebarHidden = isNarrow ? !narrowNavOpen : sidebarCollapsed;
	const hideSidebar = () => { if (isNarrow) setNarrowNavOpen(false); else setSidebarCollapsed(true); };
	const showSidebar = () => { if (isNarrow) setNarrowNavOpen(true); else setSidebarCollapsed(false); };

	// Pending-drafts count → app-contributed nav badges (badge_source:
	// 'drafts'). The Inbox nav entry folded into Home's status bar; the
	// Inbox surface (moved off the My Apps hero), so the count belongs here.
	const [draftCount, setDraftCount] = useState(0);
	const tickDrafts = useCallback(() => {
		me.listDrafts({ state: "pending" })
			.then((r) => setDraftCount(r.drafts?.length || 0))
			.catch(() => { /* soft-fail; badge just stays hidden */ });
	}, []);
	useEffect(() => {
		tickDrafts();
		const id = window.setInterval(tickDrafts, 60_000);
		return () => window.clearInterval(id);
	}, [tickDrafts]);
	// Chat→page bus: badge updates the moment chat sends/dismisses a draft.
	useStudioRefetch(["drafts"], tickDrafts);

	useEffect(() => {
		const onClick = (e: MouseEvent) => {
			if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
		};
		document.addEventListener('mousedown', onClick);
		return () => document.removeEventListener('mousedown', onClick);
	}, []);
	useEffect(() => {
		if (!menuOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			setMenuOpen(false);
			menuRef.current?.querySelector('button')?.focus();
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, [menuOpen]);

	const onLogout = async () => {
		try { await logout(); } catch { /* cookie cleared server-side */ }
		navigate('/auth/login');
	};

	// "⊕ New chat" — the chat IS the main surface (/studio). Flag a fresh
	// conversation and land there; StudioChat consumes the flag on mount.
	const newChat = () => {
		try { sessionStorage.setItem('studio_new_chat_v1', '1'); } catch { /* ignore */ }
		if (location.pathname === '/studio') {
			window.dispatchEvent(new Event('studio:new-chat'));
		} else {
			navigate('/studio');
		}
	};

	// Keys nothing reads any more (2026-11): the hidden agent/persona and
	// workspace picks (sent with every turn until then), Show thinking, and
	// the ask-vs-type preference. Drop them once so they don't linger.
	useEffect(() => {
		try {
			for (const k of [
				'studio_chat_agent_v1', 'studio_chat_persona_v1',
				'studio_chat_ws_repo_v1', 'studio_chat_ws_cluster_v1', 'studio_chat_ws_data_v1',
				'studio_chat_think_v1', 'studio_land_pref_v1',
			]) localStorage.removeItem(k);
		} catch { /* private mode */ }
	}, []);

	// studio:ask bridge. Where a chat is mounted (home, app workspaces,
	// /studio/data …) its own listener takes the ask in place. Elsewhere, park
	// it on the ask bus and go to /studio, whose chat drains it on mount. The
	// mount counter is the source of truth — a path list here used to miss
	// pages that do dock a chat and navigated away from them.
	useEffect(() => {
		const onAsk = (e: Event) => {
			if (isChatMounted() || isRailMounted()) return;
			const detail = (e as CustomEvent).detail;
			if (!detail?.prompt) return;
			stashAsk(detail);
			navigate('/studio');
		};
		window.addEventListener('studio:ask', onAsk as EventListener);
		return () => window.removeEventListener('studio:ask', onAsk as EventListener);
	}, [navigate]);

	return (
		<LanguageProvider>
		<EnterpriseTipProvider>
		<div className={cn(
			'min-h-screen bg-background flex',
			resizing && 'select-none cursor-ew-resize',
		)}>
			{/* Keyboard users skip the sidebar (~20 stops) straight to the page. */}
			<a href="#studio-main" className="sr-only text-meta font-medium focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[9999] focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-ink-900 focus:shadow-e2 focus:ring-2 focus:ring-plum-300">
				Skip to content
			</a>
			{/* Sidebar ─────────────────────────────────────────────── */}
			{/* MOBILE: a real overlay drawer, not a narrower panel.
			    Until 2026-09-13 this aside was always in-flow (`flex-shrink-0` with a
			    pixel width) and <main> sat beside it. On a 390px phone a ~280px
			    sidebar left main about 110px wide — and `sidebarWidth` is a
			    user-resizable value persisted in localStorage, so a sidebar widened on
			    a desktop could exceed the phone's viewport entirely and leave main at
			    zero. On narrow it is now `fixed` (out of flow, so main keeps the full
			    width) and width-capped to the VIEWPORT rather than the stored pixels. */}
			{isNarrow && !sidebarHidden && (
				<div
					onClick={hideSidebar}
					aria-hidden="true"
					className="fixed inset-0 z-40 bg-ink-950/30 backdrop-blur-[2px] animate-in fade-in-0 duration-180"
				/>
			)}
			{!sidebarHidden && (
			<aside
				data-studio-picker-chrome="1"
				/* the stored pixel width is DESKTOP-only; on narrow the cap below wins */
				style={isNarrow ? undefined : { width: sidebarWidth }}
				/* Closing on navigation, scoped to <a> on purpose: NavLinks and the
				   footer doc links render anchors, while the account control is a
				   <button> that opens a submenu INSIDE the drawer — a blanket handler
				   would dismiss the drawer exactly when you meant to open that menu. */
				onClick={isNarrow ? (e) => {
					if ((e.target as HTMLElement).closest('a[href]')) hideSidebar();
				} : undefined}
				className={cn(
					'flex flex-col h-screen bg-sidebar border-r border-sidebar-border',
					isNarrow
						? 'fixed inset-y-0 left-0 z-50 w-[85vw] max-w-[320px] shadow-e3 animate-in slide-in-from-left duration-240 ease-lumen'
						: 'relative flex-shrink-0 sticky top-0',
				)}
			>
				<div className="flex items-center justify-between pr-1.5">
					{/* The wordmark goes home; it doesn't start a chat. "New chat"
					    below and the docked chat's own button are the two ways. */}
					<Link to="/studio" title="Lumid Studio home" className="pl-4 pr-2 py-4 flex items-center gap-2 text-left flex-1 min-w-0">
						<StrandMark size={22} className="-mt-0.5" />
						<span className="font-display text-title font-semibold tracking-tight text-ink-900 truncate">Lumid Studio</span>
					</Link>
					<button
						onClick={hideSidebar}
						title="Collapse sidebar"
						aria-label="Collapse sidebar"
						className="flex-shrink-0 p-1.5 rounded-md text-ink-500 hover:text-ink-900 hover:bg-ink-200/60 transition-colors"
					>
						<PanelLeftClose className="w-4 h-4" />
					</button>
				</div>

				<nav ref={navRef} className="relative flex-1 overflow-y-auto px-2 pt-1 pb-3 space-y-px">
					{/* The sliding bronze bar marking the active top-nav row. */}
					<span
						aria-hidden
						className="pointer-events-none absolute left-[3px] top-0 w-[3px] rounded-full bg-gold-500 transition-[transform,height,opacity] duration-240 ease-lumen"
						style={{ transform: `translateY(${bar?.y ?? 0}px)`, height: bar?.h ?? 0, opacity: bar ? 1 : 0 }}
					/>
					{/* Primary action. Lumen: a real (paper) button — the one thing on
					    the rail that CREATES rather than navigates, so it reads as one. */}
					<button
						onClick={newChat}
						className="lumen-press w-full mb-2 flex items-center gap-2.5 px-3 h-9 rounded-lg border border-border bg-card text-body font-medium text-ink-900 shadow-e1 hover:border-ink-300 hover:bg-ink-50 transition-colors duration-120"
					>
						<Plus className="w-4 h-4 text-ink-600" /> New chat
					</button>
					{TOP_NAV
						.filter((item) => !item.adminOnly || isAdmin)
						.map((item) => <NavItemView key={item.to} {...item} />)}
					{/* NO Artifacts row here. Artifacts belong to a conversation, so
					    the trigger lives with the conversation — the icon group at the
					    top-right of the chatbox (StudioChat's `chromeEl`). In the rail
					    it was a permanent destination for something that is really a
					    per-thread output, and its 420px panel had to open upward out
					    of a scrolling container to avoid being clipped. */}
					{/* Recent — app-LESS threads only. Anything grounded in an app
					    lives under that app's folder below, so "New chat" above and
					    the app folders are siblings, not a hierarchy. */}
					<RecentSection items={allChats} loaded={chatsLoaded} navigate={navigate} />
					{/* Installed apps — EVERY installed app gets a folder here
					    (ui.sidebar is an optional label/icon override, not the
					    admission price), each expanding to its own conversations.
					    Data-driven via useAppNav(); soft-fails to nothing if
					    /me/apps is unreachable. */}
				</nav>

				{/* Installed apps are PINNED to the bottom, outside the scrolling
				    nav. Inside it, a long Recent list pushed them off-screen and
				    reaching an app meant scrolling past every conversation.
				    Capped and scrolling itself: the open app lists its workflows
				    (13 for quant-research), which must not push the account menu
				    off the bottom. */}
				<div className="px-2 max-h-[52vh] overflow-y-auto overscroll-contain flex-shrink-0">
					{(
						<div>
							{/* Rule + "Your Apps" heading. Both live INSIDE the
							    appNav.length guard so an empty app list doesn't leave a
							    stray divider floating above the user menu. The rule is
							    full-bleed via -mx-2 to cancel the wrapper's px-2, matching
							    the user menu's border-t below rather than sitting inset.
							    (This replaces an earlier "no header, no disclosure"
							    decision — the rows are still one flat capped list, they
							    just get a named boundary now that separates them from the
							    scrolling nav above.) */}
							<div className="-mx-2 border-t border-sidebar-border" />
							{/* "+" = New app (2026-11-29): its only link lived on "My apps & runs", which was removed. Shown
							    even with no apps, so a new account has a way in; the starters are on that page too. */}
							<div className="flex items-center justify-between pr-1">
								<SectionLabel>Your Apps</SectionLabel>
								<Link to="/studio/apps/new" aria-label="New app" title="New app"
									className="mt-3 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
									<Plus className="h-3.5 w-3.5" />
								</Link>
							</div>
							{appNav.length === 0 && (
								<Link to="/studio/apps/new" className="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-body text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground">
									<Plus className="h-4 w-4" /> New app
								</Link>
							)}
							{/* Still no disclosure control: a collapse toggle on a
							    four-item list only offers to hide the thing you came for.
							    The rail is for getting BACK to something, not browsing an
							    inventory — the Library shows everything installed. */}
							{[{ section: 'all', items: sidebarApps.shown }].map((sec) => (
								<div key={sec.section}>
									{/* No per-section label. The manifest's `ui.sidebar.section`
									    ("Research", "Agents", …) split a handful of apps across
									    headed groups, which cost a row of chrome per group to
									    categorise a list short enough to read at a glance. The
									    icons already distinguish them. */}
									{sec.items.map((it) => (
										<AppFolder
											key={it.app}
											item={it}
											navigate={navigate}
											badge={it.badge_source === 'drafts' ? draftCount : undefined}
										/>
									))}
								</div>
							))}
							{/* More than four: the rest in one menu (2026-12-11, operator). The open app always keeps a row. */}
							{sidebarApps.more.length > 0 && (
								<DropdownMenu>
									<DropdownMenuTrigger asChild>
										<button type="button" data-more-apps
											className="flex w-full items-center gap-2.5 rounded-lg py-1.5 pl-3 pr-2 text-left text-caption text-ink-700 hover:bg-ink-100/60 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
											<LayoutGrid className="h-4 w-4 flex-shrink-0 text-ink-500" aria-hidden />
											<span className="min-w-0 flex-1 truncate">{moreAppsWords(sidebarApps.more.length)}</span>
											<ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-ink-500" aria-hidden />
										</button>
									</DropdownMenuTrigger>
									<DropdownMenuContent side="top" align="start" className="max-h-[50vh] w-56 overflow-y-auto">
										{sidebarApps.more.map((it) => (
											<DropdownMenuItem key={it.app} data-more-app={it.app}
												onSelect={() => navigate(`/studio/apps/${encodeURIComponent(it.app)}`)} className="gap-2.5">
												<StrandAvatar slug={it.app} size={16} />
												<span className="min-w-0 flex-1 truncate">{it.label}</span>
												{shellActivity?.runningApps.includes(it.app) && <span className="h-2 w-2 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-label="running" />}
											</DropdownMenuItem>
										))}
									</DropdownMenuContent>
								</DropdownMenu>
							)}
						</div>
					)}
				</div>


				{/* User menu — pinned bottom-left, opens upward. Holds
				    everything the top-right avatar dropdown used to
				    (Settings, API tokens, Admin, Sign out) so account
				    surfaces live in one place, plus Documentation — the
				    standalone sidebar link was folded in here so the rail
				    carries navigation only. */}
				<div ref={menuRef} className="p-3 border-t border-sidebar-border relative">
					<button
						onClick={() => setMenuOpen((v) => !v)}
						className={[
							'w-full px-1.5 py-1.5 rounded-lg flex items-center gap-2 min-w-0 transition-colors duration-120 group',
							menuOpen ? 'bg-ink-100/80' : 'hover:bg-ink-100/60',
						].join(' ')}
						title="Account menu"
						aria-expanded={menuOpen}
					>
						<div className="w-7 h-7 rounded-full bg-ink-900 text-ink-50 flex items-center justify-center text-caption font-semibold flex-shrink-0 ring-2 ring-sidebar">
							{(user?.email?.[0] || '?').toUpperCase()}
						</div>
						<div className="flex-1 min-w-0 text-left">
							<div className="text-caption font-medium truncate text-foreground">
								{user?.username || user?.email?.split('@')[0] || 'there'}
							</div>
							{isAdmin ? (
								<div className="text-micro text-muted-foreground truncate">
									{user?.role === 'super_admin' ? 'super admin' : 'admin'}
								</div>
							) : (
								<div className="text-micro text-muted-foreground truncate">{user?.email}</div>
							)}
						</div>
						<ChevronDown className={[
							'w-3.5 h-3.5 text-muted-foreground transition-transform flex-shrink-0',
							menuOpen ? 'rotate-180' : '',
						].join(' ')} />
					</button>

					{menuOpen && (
						<div className="absolute left-3 right-3 bottom-full mb-1.5 rounded-xl border border-border bg-popover shadow-e2 p-1 z-30 animate-in fade-in-0 zoom-in-95 slide-in-from-bottom-1 duration-150 origin-bottom">
							<Link to="/studio/settings"
								onClick={() => setMenuOpen(false)}
								className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-ink-800 hover:bg-ink-100/70 hover:text-ink-900 transition-colors duration-120">
								<Settings className="w-4 h-4 text-ink-500" />
								Settings
							</Link>
							<Link to="/studio/account/tokens"
								onClick={() => setMenuOpen(false)}
								className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-ink-800 hover:bg-ink-100/70 hover:text-ink-900 transition-colors duration-120">
								<Key className="w-4 h-4 text-ink-500" />
								API tokens
							</Link>
							{isAdmin && (
								<Link to="/studio/manage"
									onClick={() => setMenuOpen(false)}
									className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-ink-800 hover:bg-ink-100/70 hover:text-ink-900 transition-colors duration-120">
									<Shield className="w-4 h-4 text-ink-500" />
									Management
								</Link>
							)}
							{/* Delegated Claude-pool management. Shown ONLY to someone
							    super_admin has actually named a manager — the capability
							    is per (pool, user) server-side, so this is gated on the
							    roster being non-empty rather than on any role. Most
							    users manage nothing and never see this. */}
							{managesPool && (
								<Link to="/studio/account/claude-pool"
									onClick={() => setMenuOpen(false)}
									title="Pause your pool's Claude accounts, reset its members' usage clocks"
									className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-ink-800 hover:bg-ink-100/70 hover:text-ink-900 transition-colors duration-120">
									<ShieldCheck className="w-4 h-4 text-ink-500" />
									Claude pool
								</Link>
							)}
							{/* Billing — moved out of the Compute tab strip 2026-09-11.
							    It is account/finance rather than fleet operations, and it
							    was the lone super_admin entry in a strip of admin+ tabs, so
							    to every ordinary admin it read as a missing tab. super_admin
							    only, matching the route's own SuperAdminGuard. */}
							{user?.role === 'super_admin' && (
								<Link to="/studio/admin/billing"
									onClick={() => setMenuOpen(false)}
									title="User consumption, platform reconciliation, supplier settlement"
									className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-ink-800 hover:bg-ink-100/70 hover:text-ink-900 transition-colors duration-120">
									<Receipt className="w-4 h-4 text-ink-500" />
									Billing
								</Link>
							)}
							{/* Documentation — the in-shell index over every guide,
							    contract and runbook. Auth-gated docs stay enforced
							    server-side by the edge gate regardless. */}
							<Link to="/studio/docs"
								onClick={() => setMenuOpen(false)}
								title="Guides, contracts, and runbooks"
								className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-ink-800 hover:bg-ink-100/70 hover:text-ink-900 transition-colors duration-120">
								<BookOpen className="w-4 h-4 text-ink-500" />
								Documentation
							</Link>
							<div className="my-1 h-px bg-border" role="separator" />
							<button
								onClick={onLogout}
								className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-body text-brick-700 hover:bg-brick-50 transition-colors duration-120">
								<LogOut className="w-3.5 h-3.5" />
								Sign out
							</button>
						</div>
					)}
				</div>

				{/* Drag-to-resize handle on the right edge — double-click resets.
				    DESKTOP ONLY: on a touch drawer there is nothing to resize (the
				    width is viewport-capped), and a 6px pointer-capturing strip along
				    the drawer edge competes with the swipe/scroll gesture. */}
				{!isNarrow && (
				<div
					onPointerDown={startResize}
					onDoubleClick={resetSidebar}
					title="Drag to resize · double-click to reset"
					className={cn(
						'absolute top-0 right-0 z-30 h-full w-1.5 cursor-ew-resize group/resize',
						'hover:bg-ink-200/40 transition-colors',
						resizing && 'bg-ink-200/60',
					)}
				>
					<span className={cn(
						'absolute right-0 top-0 h-full w-px transition-colors',
						'bg-transparent group-hover/resize:bg-gold-400',
						resizing && '!bg-gold-500',
					)} />
				</div>
				)}
			</aside>
			)}

			{/* Main column ─────────────────────────────────────────── */}
			{/* On the chat route the column is locked to the viewport height
			    (overflow-hidden) so the composer pins to the SCREEN bottom and
			    only the transcript scrolls — never the page. Other routes keep
			    the natural min-h-screen growth + body scroll. */}
			<div className={cn('flex-1 flex flex-col min-w-0', (chatHome || fullBleed) && 'h-screen overflow-hidden')}>
				{/* Top bar — page header lives in TopStatusStrip; account
				    surfaces moved to the sidebar user menu. */}
				<header data-studio-picker-chrome="1" className="min-h-[56px] py-2 bg-background/85 backdrop-blur-md border-b border-border/80 sticky top-0 z-10 flex items-center px-3 sm:px-6 gap-2 sm:gap-4">
					{/* When the sidebar is collapsed, its expand control lives here at
					    the header's far left — so the resize icon is always visible. */}
					{sidebarHidden && (
						<button
							onClick={showSidebar}
							title="Show sidebar"
							aria-label="Show sidebar"
							className="flex-shrink-0 -ml-1 p-1.5 rounded-md text-ink-500 hover:text-ink-900 hover:bg-ink-100 transition-colors"
						>
							<PanelLeftOpen className="w-4 h-4" />
						</button>
					)}
					<TopStatusStrip />
					<GuideResumeButton />
				</header>

				{/* Workspace. /studio = the chat as the main surface (claude.ai
				    layout): a flex column pinned to the viewport so the
				    transcript scrolls internally and the composer stays low. */}
				<main id="studio-main" tabIndex={-1} key={section} className={cn(
					'focus:outline-none',
					'flex-1 w-full animate-lumen-rise',
					chatHome
						? 'flex flex-col min-h-0 px-6 pb-4'  // centered chat home (unchanged main page)
						: fullBleed
							? 'flex flex-col min-h-0'        // full-bleed; the panels own padding
							: cn('px-6 py-6', !wideMain && 'max-w-5xl', guideBar && 'pb-20'),
				)}>
					<ErrorBoundary resetKey={location.pathname}>
						<Outlet />
					</ErrorBoundary>
				</main>
			</div>

			{/* The guide (components/guide/GuideHost): at the top of the chat rail. On a desktop page with no rail, its
			    unfolded column docks here, beside the page, so it never covers it (lib/rail-top setGuideDock). */}
			<div ref={setGuideDock} className="contents" data-guide-dock />
			{guideOpen && <Suspense fallback={null}><GuideHost /></Suspense>}
			<Suspense fallback={null}><LocalEditNotice /></Suspense>

			{/* Artifact panel was a left-rail drawer here, but it
			    moved into the chat header right group on 2026-05-29
			    (see StudioChat.tsx::ArtifactIconButton). Removed
			    from the layout so the workspace reclaims the width. */}

		</div>
		</EnterpriseTipProvider>
		</LanguageProvider>
	);
}

export default StudioShell;
