// Route component for an app-defined UI surface: /studio/a/:app[/:surface]
//
// All app UIs are configured through markdown — there is no native escape
// hatch. A surface is always a markdown file declared in xpcloud.yaml under
// `ui.surface.markdown` or `ui.surfaces.<name>`. Interactive components are
// embedded via `lumid:iframe` directives pointing to same-origin routes.
//
// The chrome row (nav tabs + "⋯" actions menu) is always rendered so any app
// can be edited/managed directly from Studio, including apps with no surface yet.

import AppPageTabs from "@/components/AppPageTabs";
import { cn } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState, Suspense, type ComponentProps } from "react";
import { recordInteraction } from "@/api/interactions";
import { useAuth } from "@/hooks/useAuth";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { MoreHorizontal, Pencil, Settings, SlidersHorizontal, Sparkles, Trash2, DownloadCloud, UploadCloud, Loader2, BarChart3, Cpu } from "lucide-react";
import { toast } from "sonner";
import apiClient from "@/api/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { me, type MeAppSurface, MeApiError } from "@/api/me";
import { setStudioSelection } from "@/components/StudioContext";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";
import { usePortalTarget } from "@/hooks/usePortalTarget";
import { LumidMarkdown } from "./LumidMarkdown";
import { resolveNativeSurface } from "./native-registry";
import { InAppSurfaceContext } from "./surfaceContext";
import { appDocForSurface, fetchAppDoc, type AppDoc } from "@/lib/app-docs";

// Pull a leading "# Title" (+ the first plain paragraph as subtitle) out of
// a surface markdown. When the top-strip slot is available, that header
// renders up there as the page identity — same place every other Studio
// page puts it — instead of re-stating it inside the scroll area.
function splitSurfaceHeader(md: string): { title?: string; subtitle?: string; body: string } {
  const lines = md.split("\n");
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (!lines[i]?.startsWith("# ")) return { body: md };
  const title = lines[i].slice(2).trim();
  i++;
  while (i < lines.length && !lines[i].trim()) i++;
  let subtitle: string | undefined;
  const l = lines[i] ?? "";
  // Only a plain prose line qualifies as the subtitle — never a heading,
  // directive fence, list, table, or quote.
  if (l.trim() && !/^(#|```|[-*]\s|\||>)/.test(l.trim())) {
    const para: string[] = [];
    while (i < lines.length && lines[i].trim()) { para.push(lines[i].trim()); i++; }
    subtitle = para.join(" ");
  }
  return { title, subtitle, body: lines.slice(i).join("\n") };
}

// Last-seen H1 per app — surfaces without their own H1 (native tabs,
// secondary markdowns) reuse it so the strip identity never blanks out.
const lastSurfaceTitle = new Map<string, string>();

function AppSurfaceImpl({
  app: appProp,
  surface: surfaceProp,
  embedded,
  inlineChrome,
  hideNav,
  pages,
}: {
  // hideNav — the app home already names these pages at its top (ResearchHome);
  // a second tab bar under the map repeated the same links.
  hideNav?: boolean;
  /** The installed app's nav — the same tab row the home and workflows show. */
  pages?: { surface: string; label?: string }[];
  // When mounted on an explicit route (e.g. the lumid-market competition
  // surfaces), the app + named surface come in as props and the URL's own
  // params (competitionId, strategyId) are forwarded to the markdown for
  // `{token}` injection. When mounted on the generic /studio/a/:app/:surface
  // route, both come from useParams().
  // inlineChrome — render the nav row in the page instead of portaling it into
  // #topstrip-app-slot. The workspace overview portals its OWN controls into
  // that same node, and two portals sharing one container stack their children:
  // the surface tabs landed on top of the workflow selector and "New workflow",
  // so a click hit whichever happened to be above. One strip, one owner.
  inlineChrome?: boolean;
  app?: string;
  surface?: string;
  // When rendered inside the app workspace, the AppSwitcher already shows the
  // app name in the top strip — suppress this surface's portaled title to avoid
  // printing the name twice. Standalone /studio/a/* routes keep the title.
  embedded?: boolean;
} = {}) {
  const routeParams = useParams();
  // QUERY params, not just path params. An app's `row_href` may hand the next
  // surface its key in the query string — lqt-mailbox's strategies table links
  // to `/studio/a/lqt-mailbox/strategy?strategy_id={strategy_id}` — and
  // `interpolate()` only substitutes tokens it is GIVEN. Passing route params
  // alone left `{strategy_id}` unresolved, so every widget on that page sat at
  // "Waiting for a strategy_id" forever, including when reached by clicking the
  // row that set the query string. Path params still win on a key collision:
  // a mounted route is more specific than a caller-supplied query.
  const [searchParamsRaw] = useSearchParams();
  const app = appProp ?? routeParams.app ?? "";
  const surface = surfaceProp ?? routeParams.surface;
  const navigate = useNavigate();
  // Same test AdminGuard applies, so a visible link never leads to a bounce.
  const { user } = useAuth();
  const isAdmin = user?.role === "admin" || user?.role === "super_admin";
  const [state, setState] = useState<{
    data?: MeAppSurface;
    loading: boolean;
    error?: string;
    noSurface?: boolean;
    notInstalled?: boolean;
    // An app guide this install does not have yet, read from the app's published copy (see appDocForSurface).
    published?: { markdown: string; doc: AppDoc };
  }>({ loading: true });
  const [removing, setRemoving] = useState(false);

  // Loader extracted so the chat→page bus can re-run it: editing or
  // regenerating this surface from chat (app_ui_set / app_ui_generate) fires
  // `studio:data` with the 'ui' scope, and we reload in place — no manual
  // refresh. `silent` keeps the current render up while refetching (no flash
  // back to the skeleton on a live update). reqRef makes the latest call win:
  // a stale in-flight load (app/surface switched, or an older refetch) is
  // ignored, and the effect cleanup bumps it so nothing setStates after unmount.
  const reqRef = useRef(0);
  const load = useCallback((silent = false) => {
    const reqId = ++reqRef.current;
    if (!silent) setState({ loading: true });
    me.appUI(app, surface)
      .then((data) => { if (reqRef.current === reqId) setState({ data, loading: false }); })
      .catch((e) => {
        if (reqRef.current !== reqId) return;
        if (e instanceof MeApiError && e.ret_code === 1404) {
          // 1404 covers TWO different situations and they need different
          // answers. "app not found" means the slug is wrong or the app is not
          // installed; "unknown surface" means the app is here but this page is
          // not. Collapsing both into the generate-a-page card meant a mistyped
          // slug invited the user to LLM-generate a replacement over an app
          // that already has four surfaces — destructive, from a typo.
          const notInstalled = /app not found|unknown app|not installed/i.test(
            String(e?.message ?? ""),
          );
          if (notInstalled) {
            setState({ loading: false, notInstalled: true });
          } else {
            // An app GUIDE the install predates (it has not pressed Get updates since the guide shipped): show the
            // published copy right here, in the middle pane — the Guide tab must not leave the app (2026-11-29).
            const doc = appDocForSurface(app, surface);
            if (doc) {
              fetchAppDoc(doc)
                .then((markdown) => { if (reqRef.current === reqId) setState({ loading: false, published: { markdown, doc } }); })
                .catch(() => { if (reqRef.current === reqId) setState({ loading: false, noSurface: true }); });
              return;
            }
            // No surface yet — show an opt-in empty state. We do NOT auto-
            // generate here: it blocked the whole surface for up to 90s and
            // would clobber a native app's component. Generation is an explicit
            // user action (button → the editor's generate flow).
            setState({ loading: false, noSurface: true });
          }
        } else {
          setState({ loading: false, error: String(e?.message ?? e) });
        }
      });
  }, [app, surface]);

  useEffect(() => { load(); return () => { reqRef.current++; }; }, [load]);

  // One surface_view per (app, surface) mount. This is the only record of
  // someone opening a page and doing nothing — the population a funnel
  // otherwise cannot see at all, and the difference between "nobody came" and
  // "everybody bounced". Keyed so a re-render or a silent chat-driven reload
  // does not inflate it.
  useEffect(() => {
    if (!app) return;
    recordInteraction({ app, action: "surface_view", surface: surface || "home" });
  }, [app, surface]);
  // A chat-driven surface edit/regenerate invalidates 'ui' → reload silently.
  useStudioRefetch(["ui"], () => load(true));

  // Declare the open app surface as the chat's selection — "this app"
  // resolves to the surface's owner even though the /studio/a/:app route
  // isn't one of the observability pages.
  useEffect(() => {
    if (!app) return;
    setStudioSelection({
      kind: "app",
      id: app,
      label: surface ? `${app} · ${surface}` : app,
      affordances: ["app_detail", "run_loop_now", "list_loops", "edit surface"],
    });
    return () => setStudioSelection(null);
  }, [app, surface]);

  // Thread the CURRENT path through the editors so cancel/save returns here —
  // critical for param surfaces (/competition/28), whose bare /a/<app>/<surface>
  // URL has no param and renders every widget as "waiting for context".
  const location = useLocation();
  const backQ = `?back=${encodeURIComponent(location.pathname)}`;
  const configTo = `/studio/a/${encodeURIComponent(app)}/config${backQ}`;
  const editTo   = `/studio/a/${encodeURIComponent(app)}/edit${surface ? "/" + encodeURIComponent(surface) : ""}${backQ}`;

  const removeApp = async () => {
    if (!window.confirm(`Remove "${app}"? It will be archived (recoverable).`)) return;
    setRemoving(true);
    try {
      await me.uninstallApp(app);
      toast.success(`Removing ${app}…`);
      navigate("/studio/apps");
    } catch (e) {
      toast.error("Remove failed: " + String((e as Error)?.message ?? e));
      setRemoving(false);
    }
  };

  // Surface switcher — a tab bar from xpcloud `ui.nav`, so a multi-surface app's
  // surfaces are pickable from any of them (not just home-page links). Only the
  // app's declared, param-free surfaces appear here.
  const surfaceTabs = (nav?: { surface: string; label?: string }[]) => {
    // One source for the tab row on every page of the app: the installed
    // app's nav (`pages`, from the workspace), else this surface's own copy.
    const n = pages && pages.length ? pages : nav;
    // Always shown (even with no nav): its Research tab is the way back to the
    // research space, and this page is the app's "Overview" tab.
    if (hideNav) return null;
    // In the workspace the row sits where the Research tab's row sits
    // (ResearchHome): the first pill's text on the content edge (-ml-2.5).
    return <AppPageTabs app={app} nav={n} hasSurface current={surface || "home"} embedded={!!embedded} className={cn("min-w-0 flex-shrink-0", embedded && "-ml-2.5")} />;
  };

  // Slim chrome row: nav tabs left (when the app declares `ui.nav`), a single
  // "⋯" actions menu right. Edit / Manage / Advanced / Remove live in the menu.
  // When the shell's top strip exposes its slot, the whole row portals up
  // there — the strip sat empty on app surfaces while the tabs burned a row.
  //
  // usePortalTarget, not a one-shot getElementById: the lookup ran once on
  // mount, so whether the tabs reached the strip depended on whether this
  // surface mounted before or after TopStatusStrip painted the slot — a race
  // decided by how much data the app loads. Measured 2026-09-06: mbb-consultant
  // won it (tabs in the top bar) and quant-research lost it (tabs inline, below
  // the header), so the two flagship apps shipped two different navigations —
  // the exact thing one homogeneous surface exists to prevent. The hook retries
  // on rAF until the node exists, which is how apps.tsx already claims its own
  // slot.
  // ONE RULE, not per-app accident: inside the studio workspace the chrome is
  // INLINE for every app; only a standalone surface portals into the strip.
  //
  // Measured 2026-09-06: quant-research rendered its tabs under the header and
  // mbb-consultant rendered them in the top bar — two flagship apps, two
  // navigations, which is what a homogeneous surface exists to prevent. The
  // divergence came from WHICH branch mounted the surface (only one of them
  // passes `inlineChrome`), i.e. from how much the app happened to declare —
  // not from a decision anyone made. Keying on `embedded` makes it a property
  // of the CONTEXT instead, and keeps the constraint that motivated inline
  // chrome in the first place: in the workspace the strip is already carrying
  // the app name and the workflow selector, so portaled tabs wrapped one per
  // line.
  const stripSlot = usePortalTarget("topstrip-app-slot", !inlineChrome && !embedded);

  // Share/publish actions — moved off the Manage page's "Share & publish" box
  // into this top "⋯" menu so the loop (pull upstream / publish / fork /
  // propose) is one click from any app surface.
  const [shareBusy, setShareBusy] = useState<null | "pull" | "publish">(null);
  const shareAction = async (
    kind: "pull" | "publish", path: string,
    body: Record<string, unknown>, okMsg: (d: Record<string, unknown>) => string,
  ) => {
    setShareBusy(kind);
    try {
      const r = await apiClient.post(`/api/v1/me/apps/${encodeURIComponent(app)}/${path}`, body);
      const data = (r.data?.data ?? {}) as Record<string, unknown>;
      toast.success(okMsg(data));
    } catch (e) {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const msg = (e as any)?.response?.data?.message || (e instanceof Error ? e.message : String(e));
      toast.error(`Failed: ${String(msg).slice(0, 180)}`);
    } finally { setShareBusy(null); }
  };

  // ONE CHROME ROW, ONE MENU (2026-09-25). Inside the studio workspace
  // (`embedded`) the header above already carries the app's "⋯" — Edit,
  // Manage, Advanced, Pull, Publish, Insights, Remove — so this row is ONLY the
  // tabs; it used to repeat that menu plus bare Pull / Publish icons and a
  // "+ New workflow" button (the workflow selector keeps its own "+ New
  // workflow"). Standalone (/studio/a/:app/:surface, no header) keeps a single
  // "⋯" that now holds Pull and Publish too; creating a workflow is "Manage
  // agent". Nothing is removed — every action has exactly one home per screen.
  const actionBarInner = (hasMd: boolean, nav?: { surface: string; label?: string }[]) =>
    embedded ? (
      <>{surfaceTabs(nav)}</>
    ) : (
    <>
      {surfaceTabs(nav)}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-ink-200 bg-card text-ink-600 hover:text-ink-800 hover:border-ink-300 shadow-sm transition-all flex-shrink-0"
            title="App actions"
            aria-label="App actions"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {isAdmin && (
            <DropdownMenuItem asChild>
              <Link to={`/studio/admin/apps/${encodeURIComponent(app)}/insights`}
                title="Usage insights for this app — submissions, runs, and what people do on the page">
                <BarChart3 className="w-3.5 h-3.5" />
                <span className="flex flex-col">
                  <span>Insights</span>
                  <span className="text-micro text-ink-600">usage, runs, arm rollup</span>
                </span>
              </Link>
            </DropdownMenuItem>
          )}
          {hasMd && (
            <DropdownMenuItem asChild>
              <Link to={editTo}>
                <Pencil className="w-3.5 h-3.5" /> Edit this page
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link to={`/studio/a/${encodeURIComponent(app)}/manage`} title="create workflows, rename, skills">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="flex flex-col">
                <span>Manage app</span>
                <span className="text-micro text-ink-600">new workflow, name, skills</span>
              </span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to={`/studio/a/${encodeURIComponent(app)}/manage#modules`}>
              <Cpu className="w-3.5 h-3.5" />
              <span className="flex flex-col">
                <span>Compute modules</span>
                <span className="text-micro text-ink-600">small compute lum.id runs for it</span>
              </span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to={`/studio/a/${encodeURIComponent(app)}/manage#publish`}>
              <UploadCloud className="w-3.5 h-3.5" />
              <span className="flex flex-col">
                <span>Publish…</span>
                <span className="text-micro text-ink-600">to the Marketplace, or privately</span>
              </span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to={configTo}>
              <Settings className="w-3.5 h-3.5" /> Advanced (YAML)
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!!shareBusy}
            onSelect={() => shareAction("pull", "update", {}, () => "Update queued — upstream changes merge in ~a minute (your edits are preserved).")}
          >
            {shareBusy === "pull" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <DownloadCloud className="w-3.5 h-3.5" />}
            <span className="flex flex-col">
              <span>Pull updates</span>
              <span className="text-micro text-ink-600">merge the latest version; your edits stay</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!!shareBusy}
            onSelect={() => {
              if (!window.confirm(`Publish your local changes to ${app}'s repo? The version bumps and anyone who installed it can pull them.`)) return;
              void shareAction("publish", "publish", {}, () => "Publish queued — your repo updates in ~a minute.");
            }}
          >
            {shareBusy === "publish" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
            <span className="flex flex-col">
              <span>Publish changes…</span>
              <span className="text-micro text-ink-600">push your edits to the app&apos;s repo</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={removing}
            onSelect={() => removeApp()}
            className="text-brick-600 focus:text-brick-700 focus:bg-brick-50"
          >
            <Trash2 className="w-3.5 h-3.5" /> {removing ? "Removing…" : "Remove app…"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
  const actionBar = (hasMd: boolean, nav?: { surface: string; label?: string }[], title?: string) =>
    stripSlot
      ? createPortal(
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {title && (
              <h1 className="text-read font-semibold text-ink-900 truncate leading-tight flex-shrink min-w-0">{title}</h1>
            )}
            {actionBarInner(hasMd, nav)}
          </div>,
          stripSlot,
        )
      : (
        // pt-5 when embedded: the workspace wraps this surface in -my-5, so the
        // row lands on the same line as the Research tab's (it sat 8px higher
        // and 10px further right, so the tabs jumped on every switch).
        <div className={cn("flex flex-wrap items-center gap-2 px-6 pb-2 border-b border-ink-100 flex-shrink-0", embedded ? "pt-5" : "pt-3")}>
          {actionBarInner(hasMd, nav)}
        </div>
      );

  // The extracted title is the page identity — remember it per app (other
  // surfaces of the same app may have no H1) and keep the browser tab in
  // sync (runs after TopStatusStrip's route effect, so the richer name wins).
  const extracted = state.data?.markdown ? splitSurfaceHeader(state.data.markdown).title : undefined;
  if (extracted && app) lastSurfaceTitle.set(app, extracted);
  const headerTitle = extracted ?? (app ? lastSurfaceTitle.get(app) : undefined) ?? app;
  // Title goes into the strip only when standalone (not embedded in the workspace).
  const stripTitle = embedded ? undefined : headerTitle;
  useEffect(() => {
    if (stripSlot && headerTitle) document.title = `${headerTitle} · Lumid`;
  }, [stripSlot, headerTitle]);

  if (state.loading) {
    return <div className="p-8 text-sm text-ink-600">Loading {app}…</div>;
  }

  if (state.notInstalled) {
    return (
      <div className="flex flex-col">
        {actionBar(false)}
        <div className="px-6 py-6 max-w-lg">
          <div className="rounded-xl border border-ink-200 bg-card p-5">
            <div className="text-sm font-medium text-ink-800">
              No app called &ldquo;{app}&rdquo;
            </div>
            <p className="mt-1.5 text-caption text-ink-600 leading-relaxed">
              Either the name is misspelled, or it is not installed on your account.
              Deliberately no <strong>Generate a page</strong> here — that would author a
              new app over a name you probably just mistyped.
            </p>
            <Link
              to="/studio/library/marketplace"
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 text-meta font-medium rounded-lg border border-ink-200 text-ink-700 hover:bg-ink-50 transition"
            >
              Browse the marketplace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (state.published) {
    const body = embedded ? state.published.markdown.replace(/^\s*# [^\n]*\n+/, "") : state.published.markdown;
    return (
      <div className="flex flex-col">
        {actionBar(false, undefined, stripTitle)}
        <div className="px-6 py-2">
          <p className="mb-3 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-caption text-ink-700">
            This guide was added to {state.published.doc.appTitle} after you installed it. Choose <b>Get updates</b> on the
            app to keep it with your copy.
          </p>
          <LumidMarkdown source={body} params={{}} wide />
        </div>
      </div>
    );
  }

  if (state.noSurface) {
    return (
      <div className="flex flex-col">
        {actionBar(false)}
        <div className="px-6 py-6 max-w-lg">
          <div className="rounded-xl border border-ink-200 bg-card p-5">
            <div className="flex items-center gap-2 text-ink-800">
              <Sparkles className="w-4 h-4 text-gold-500" />
              <span className="text-sm font-medium">No page yet for this app</span>
            </div>
            <p className="mt-1.5 text-caption text-ink-600 leading-relaxed">
              Generate one automatically from the app&apos;s config + skills — you can tweak it before saving. Or author it by hand from <strong>Edit</strong>.
            </p>
            <Link
              to={`${editTo}&generate=1`}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 text-meta font-medium rounded-lg bg-gradient-to-br from-gold-500 to-gold-600 text-white shadow-sm shadow-gold-100 hover:from-gold-600 hover:to-gold-700 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generate a page
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (state.error || !state.data) {
    return (
      <div className="flex flex-col">
        {actionBar(false)}
        <div className="px-6 py-4">
          <div className="text-sm text-brick-600">Couldn&apos;t load this app&apos;s page.</div>
          <div className="mt-1 text-xs text-ink-600">{state.error}</div>
        </div>
      </div>
    );
  }

  const { markdown, path, native } = state.data;

  // Header extraction only applies when we can portal it up — without the
  // slot the markdown renders untouched (embedded mounts).
  // Embedded in the app workspace, the header above already names the app
  // (AppSwitcher), so a LEADING `# Title` would say it twice in a row — drop
  // just that line and let the intro paragraph lead. (Lumen, 2026-11.)
  const header = stripSlot && markdown
    ? splitSurfaceHeader(markdown)
    : { body: embedded ? (markdown ?? "").replace(/^\s*# [^\n]*\n+/, "") : (markdown ?? "") };

  // Prefer markdown when present (even for apps that also declare a native key).
  // The markdown surface is the public harness showcase; the native component
  // handles the authenticated user UX at sub-paths.
  if (markdown && markdown.trim()) {
    // Forward the URL's own params (competitionId, strategyId, …) so directive
    // sources like qa://competition/{competitionId}/leaderboard resolve. The
    // app's xpcloud `config:` is flattened in as `{config.<key>}` tokens —
    // surfaces stay generic templates, per-install values live in Config.
    const surfaceParams = {
      ...Object.fromEntries(searchParamsRaw.entries()),
      ...Object.fromEntries(
        Object.entries(routeParams).filter(([, v]) => typeof v === "string"),
      ),
    } as Record<string, string>;
    for (const [k, v] of Object.entries(state.data.config ?? {})) {
      if (["string", "number", "boolean"].includes(typeof v)) surfaceParams[`config.${k}`] = String(v);
    }
    return (
      <div className="flex flex-col">
        {actionBar(!!path, state.data.nav, stripTitle)}
        <div className="px-6 py-2">
          <LumidMarkdown source={header.body} params={surfaceParams} appConfig={state.data.config} wide />
        </div>
      </div>
    );
  }

  // Native surface — render the first-party interactive component (resolved
  // strictly against the compiled allowlist; the server never serves code).
  if (native) {
    const Native = resolveNativeSurface(native);
    return (
      <div className="flex flex-col">
        {actionBar(false, state.data.nav, stripTitle)}
        <div className="px-2 py-2">
          {Native ? (
            <Suspense fallback={<div className="p-8 text-sm text-ink-600">Loading…</div>}>
              <Native config={state.data.config} />
            </Suspense>
          ) : (
            <div className="px-4 text-sm text-brick-600">Unknown native surface: {native}</div>
          )}
        </div>
      </div>
    );
  }

  // An app whose home IS the research graph (identity answers home: "graph")
  // has no page body here — the graph above is its home. Say nothing.
  if ((state.data as { home?: string } | undefined)?.home === "graph") {
    return <div className="flex flex-col">{actionBar(false)}</div>;
  }
  return (
    <div className="flex flex-col">
      {actionBar(false)}
      <div className="px-6 py-2">
        <LumidMarkdown source="_This app declares no surface content._" />
      </div>
    </div>
  );
}

/**
 * Everything a surface renders — markdown, directives, natives — runs with
 * InAppSurfaceContext=true, so an AppOverview mounted underneath falls back to
 * its workflow list instead of rendering this surface again.
 */
export function AppSurface(props: ComponentProps<typeof AppSurfaceImpl>) {
  return (
    <InAppSurfaceContext.Provider value={true}>
      <AppSurfaceImpl {...props} />
    </InAppSurfaceContext.Provider>
  );
}

export default AppSurface;
