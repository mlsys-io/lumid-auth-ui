// Lumid Markdown directives — the data-bound widgets an app surface can embed.
//
// A surface is plain Markdown. Fenced blocks whose info string is
// `lumid:<type>` become live widgets. The block body is YAML (or JSON).
//
//     ```lumid:table
//     source: me://today
//     path: cycles
//     columns: [{ key: loop, label: Loop }, { key: outcome, label: Outcome }]
//     ```
//
// SECURITY: `source` may bind ONLY to the allowlisted `me://*` endpoints
// (already auth-gated + tenant-scoped on the server) and the anon-read
// `/findata-cloud/*` proxy — never arbitrary URLs. Unknown directive types
// fall back to a labelled code block (graceful degradation).
//
// ── strategy-workspace additions (contract) ───────────────────────────────
//
//   source  me://strategies/<id>   one strategy (GET /me/strategies/:id);
//           credential fields (spec_json, auth, *pat*, *token*) are stripped.
//
//   widget  code:  {source, path, language?, empty?, title?}
//           Read-only text of ONE field; never dumps an object.
//
//   row/table action `fields[]`:
//     type: select | text | textarea
//     default: "{field}" | "{field|bump}" | literal      (row-interpolated)
//     default_from: {source: "me://strategies/{strategy_id}", path: source}
//     options_from: {source, path, value, label?}        (select only)
//
//   run_loop.await:
//     await:
//       intent: true
//       claim_path: command_engine.claim_id            # or …claims[].claim_id
//       then_poll:
//         loop: backtest
//         args: {action: poll, claim_id: "{claim_id}"}
//         every_s: 20        # floored at 20
//         max_s: 600         # capped at 3600
//         done_when: "results[claim_id={claim_id}].claim_status in (done,failed)"
//       show: verdict        # or compare
//       title: "Backtest — {name}"      # optional
//       axes: [{key, label, real: [..]}] # optional; default replay/signals/settlement
//     Renders under the table (state survives the dialog and refetches).
//
//   table selection:  selectable: 2   (+ optional row_key)
//     table `actions[]` entry with `uses_selection: true` runs on the checked
//     rows; each `{field}` is the rows' values comma-joined.

import { createContext, useContext, useId, useCallback, useMemo, Suspense, useEffect, useState, type ReactNode } from "react";
import { askOrStash } from "@/components/chat/askBus";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { MoreHorizontal } from "lucide-react";
import { parse as parseYaml } from "yaml";
import { Link, useNavigate, useParams as useRouteParams } from "react-router-dom";
import { recordInteraction } from "@/api/interactions";
import { toast } from "sonner";
import { AuthContext } from "@/hooks/useAuth";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from "recharts";
import { me, ME_BASE } from "@/api/me";
import apiClient from "@/api/client";
import { cn, formatCurrency, formatPercentage } from "@/lib/utils";
import {
  examplesLast, hiddenToggleLabel, HIDDEN_ROWS_WHY, isNameColumn, nameDisplay, rowNoun, statFigure,
  studioWhen, tableCountLine, whenFull, whenMs,
} from "@/lib/surface-table";
import { bearerHeader } from "@/api/session-bearer";
import { audienceForDataApp } from "@/api/dataLake";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter,
} from "@/components/ui/alert-dialog";
import {
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
} from "@/components/ui/select";
import { interpolateTemplate, mergeSelection } from "./await-run";
import { type AwaitCfg, startTrackedRun } from "./await-driver";
import { AwaitPanels } from "./AwaitPanels";
import { ink, gold, brick, lagoon, plum, chart } from "@/styles/palette";

// ── URL-param injection ─────────────────────────────────────────────────────
//
// A surface mounted at a param route (e.g. /studio/a/lumid-market/competition/
// :competitionId) gets its URL params injected here. Directive string values
// (source, row_href, to, submit_qa, field defaults, native config) may contain
// `{paramName}` tokens — these are replaced with the matched URL param BEFORE
// the widget runs. Tokens whose key is NOT a known param survive untouched, so
// a table `row_href` can still use `{rowField}` for per-row substitution.

const SurfaceParamsContext = createContext<Record<string, string>>({});
// The app's xpcloud `config:` map (returned by the surface API). Native widget
// embeds merge it UNDER their directive body, so app-level configuration (the
// Config button) sets defaults and the markdown only overrides when explicit.
const SurfaceAppConfigContext = createContext<Record<string, unknown>>({});

export function SurfaceParams({
  params,
  appConfig,
  children,
}: {
  params: Record<string, string>;
  appConfig?: Record<string, unknown>;
  children: React.ReactNode;
}) {
  return (
    <SurfaceParamsContext.Provider value={params}>
      <SurfaceAppConfigContext.Provider value={appConfig ?? {}}>
        {children}
      </SurfaceAppConfigContext.Provider>
    </SurfaceParamsContext.Provider>
  );
}

/** Replace `{k}` with params[k] ONLY for keys present in params; leave others.
 *  Keys may be dotted — `{config.<key>}` tokens resolve from the app's
 *  xpcloud `config:` map (flattened into params by AppSurface), so a surface
 *  spec stays a generic TEMPLATE: per-install values live in Config. */
function interpolate<T>(value: T, params: Record<string, string>): T {
  if (typeof value === "string") {
    return value.replace(/\{([\w.]+)\}/g, (m, k) => (k in params ? params[k] : m)) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => interpolate(v, params)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as object)) {
      out[k] = interpolate((value as Record<string, unknown>)[k], params);
    }
    return out as unknown as T;
  }
  return value;
}

// ── source allowlist ──────────────────────────────────────────────────────

const FINDATA_PREFIX = "findata://";
const DATAAPP_PREFIX = "dataapp://";

// Short-lived cache — deduplicates parallel fetches when multiple directives
// on the same page share a source (e.g. two tables reading market-movers),
// and avoids re-fetching on React re-renders. 30s TTL keeps data fresh.
const _cache = new Map<string, { data: unknown; exp: number }>();
const CACHE_TTL = 30_000;

/** Resolve a directive `source` spec to data. Throws on anything not allowlisted.
 *  `force` skips the cache READ (used by polling/refetch for fresh data); the
 *  result is still written back to the cache so siblings dedupe. */
export async function resolveSource(spec: string, force = false): Promise<unknown> {
  if (!force) {
    const hit = _cache.get(spec);
    if (hit && hit.exp > Date.now()) return hit.data;
  }
  let data: unknown;
  if (spec.startsWith("me://")) {
    const p = spec.slice("me://".length).replace(/^\/+/, "");
    if (p === "today" || p.startsWith("today?")) {
      // me://today[?app=<name>] — daily cycle feed; the optional app filter
      // scopes the cycle count to ONE agent (else it counts every app's runs).
      const tqs = p.includes("?") ? p.slice(p.indexOf("?") + 1) : "";
      const tApp = new URLSearchParams(tqs).get("app");
      const today = await me.today();
      data = tApp
        ? { ...today, cycles: (today.cycles ?? []).filter((c: { app?: string }) => c.app === tApp) }
        : today;
    } else if (p === "workflows" || p.startsWith("workflows?")) {
      // me://workflows?app=<name> — the caller's workflow rows for ONE app
      // (name, last_run_ok, last_run_ts, running, enabled). Lets any app's
      // Overview show live run health without a bespoke data service; the
      // table empty state covers the not-yet-run case.
      const qs = p.includes("?") ? p.slice(p.indexOf("?") + 1) : "";
      const appFilter = new URLSearchParams(qs).get("app");
      const all = await me.listWorkflows();
      data = appFilter
        ? { workflows: (all.workflows ?? []).filter((w) => w.app === appFilter) }
        : all;
    } else if (p === "loops/health" || p === "loops-health") {
      data = await me.loopsHealth();
    } else if (p === "apps") {
      data = await me.listApps();
    } else if (p === "chats" || p.startsWith("chats?")) {
      // me://chats[?app=<name>][&strategy_id=<id>] — the caller's saved
      // threads. Backs the per-strategy "Sessions" table in strategy.yaml.
      //
      // strategy_id FAILS CLOSED. GET /api/v1/me/chats returns
      // {id,title,model,mode,app,msg_count,created_at,updated_at} — there is
      // no strategy field, so a thread cannot yet be attributed to one.
      // Ignoring the filter would render "Sessions for this strategy" showing
      // every thread for the app, which is worse than an empty table: it
      // attributes other strategies' conversations to this one. So an
      // unsupported strategy_id yields nothing until the backend persists the
      // grounding that ActionDef.ask_select already emits.
      const cqs = p.includes("?") ? p.slice(p.indexOf("?") + 1) : "";
      const cParams = new URLSearchParams(cqs);
      const cApp = cParams.get("app");
      const cStrategy = (cParams.get("strategy_id") || "").trim();
      const all = await me.chats();
      let rows = all.chats ?? [];
      if (cApp) rows = rows.filter((r) => String(r.app ?? "") === cApp);
      if (cStrategy) {
        rows = rows.filter((r) => String(r.strategy_id ?? "") === cStrategy);
      }
      data = { chats: rows };
    } else if (/^strategies\/[^/?]+$/.test(p)) {
      // me://strategies/<id> — ONE strategy (GET /me/strategies/:id), for a
      // detail page's code view and a redeploy dialog's `default_from`. Same
      // tenant scoping as the list: the id is looked up under the session's
      // own user, so another tenant's id 404s.
      const sid = decodeURIComponent(p.slice("strategies/".length));
      data = redactStrategy(await me.strategy(sid));
    } else if (p === "strategies" || p.startsWith("strategies?")) {
      // me://strategies[?strategy_id=<id>] — the caller's own LQT strategies.
      // Scoped server-side to the session's user id (an LQT tenant IS a lum.id
      // user id), so the surface cannot widen it: there is no tenant parameter
      // to pass. The optional strategy_id narrows to one row for a detail page,
      // WITHOUT reaching for dataapp://lqt/xpio/strategies — that path injects
      // the shared service PAT and would show another tenant's strategy.
      const sqs = p.includes("?") ? p.slice(p.indexOf("?") + 1) : "";
      const sid = (new URLSearchParams(sqs).get("strategy_id") || "").trim();
      const res = await me.strategies();
      data = sid
        ? { ...res, strategies: (res.strategies ?? []).filter((r) => String(r.strategy_id ?? "") === sid) }
        : res;
    } else if (p === "gpu-rentals") {
      data = await me.gpuRentals();
    } else if (p === "drafts" || p.startsWith("drafts?")) {
      const qs = p.includes("?") ? p.slice(p.indexOf("?") + 1) : "";
      const params = Object.fromEntries(new URLSearchParams(qs)) as Parameters<typeof me.listDrafts>[0];
      data = await me.listDrafts(params);
    } else if (p.startsWith("app-data?")) {
      // me://app-data?app=<name>&tool=<name> — an app's OWN content, read
      // through the same tool the agent uses, so a row the surface offers is
      // by construction a row the agent can open. Server allowlists which
      // tools a surface may invoke (a surface runs unattended on page load).
      const qs = p.slice(p.indexOf("?") + 1);
      const sp = new URLSearchParams(qs);
      const dApp = sp.get("app") ?? "";
      const dTool = sp.get("tool") ?? "";
      if (!dApp || !dTool) throw new Error("app-data needs app= and tool=");
      // Forward every OTHER param to the server, which narrows the tool's
      // result by them. Without this a surface could not scope an app-data
      // table at all: `&strategy_id=X` was dropped here and the table showed
      // everything under a heading claiming it was filtered.
      const extra = new URLSearchParams();
      sp.forEach((v, k) => {
        if (k !== "app" && k !== "tool" && v) extra.append(k, v);
      });
      const dq = extra.toString();
      // lum.id's own API: the session cookie is the credential. A session-bearer
      // is minted for ANOTHER service (aud=runmesh), and since identity v0.5.480
      // binds JWTs to their audience it answers that with 401 even though the
      // cookie rode along — every app-data table read "app-data 401".
      const r = await fetch(
        `/api/v1/me/apps/${encodeURIComponent(dApp)}/data?tool=${encodeURIComponent(dTool)}` +
          (dq ? `&${dq}` : ""),
        { credentials: "include" },
      );
      if (!r.ok) throw new Error(`app-data ${r.status}`);
      const j = await r.json();
      data = j?.data ?? j;
    } else {
      throw new Error(`source not allowed: ${spec}`);
    }
  } else if (spec.startsWith(FINDATA_PREFIX)) {
    const path = spec.slice(FINDATA_PREFIX.length).replace(/^\/+/, "");
    const auth = await bearerHeader();
    const r = await fetch(`/findata-cloud/${path}`, { credentials: "same-origin", headers: auth });
    // 404 = the warehouse simply has no record for this symbol/endpoint (common
    // for micro-caps reached from the Movers table). That's "no data", not an
    // error — return null so stat/chart/table render their empty state instead
    // of a red error chip. Real failures (401/403/5xx) still surface.
    if (r.status === 404) { data = null; }
    else if (!r.ok) throw new Error(`findata ${r.status}`);
    else data = await r.json();
  } else if (spec.startsWith(DATAAPP_PREFIX)) {
    // Generic lumid-data-service app. Spec shape: dataapp://<base-id>/<path>.
    // The base-id selects an ALLOWLISTED upstream server-side (nginx
    // /dataapp-proxy/<id>/) — SSRF-safe (no URL travels from the client).
    // Same passthrough + bearer as findata://; lets one explorer point at
    // any allowlisted data-app by setting the base-id in the source.
    const path = spec.slice(DATAAPP_PREFIX.length).replace(/^\/+/, "");
    // The bearer's audience must be the service behind the proxy: lum.id/data
    // checks for "lumid-data" since identity v0.5.480 (others keep the default).
    const auth = await bearerHeader(audienceForDataApp(path.split("/")[0]));
    const r = await fetch(`/dataapp-proxy/${path}`, { credentials: "same-origin", headers: auth });
    if (r.status === 404) { data = null; }   // no record for this key — empty, not an error
    else if (!r.ok) throw new Error(`dataapp ${r.status}`);
    else data = await r.json();
  } else if (spec.startsWith("qa://dashboard/")) {
    // QuantArena public dashboard endpoints — no auth required.
    const tail = spec.slice("qa://dashboard/".length);
    const [rawPath, qs] = tail.split("?");
    const params = Object.fromEntries(new URLSearchParams(qs ?? ""));
    const { getCompetitions, getLeaderboard, getEquityChart,
            getDashboardLeaderboardLatest, getDashboardEquityChartLatest } =
      await import("@/quantarena/api/dashboard");

    if (rawPath === "competitions") {
      const res = await getCompetitions(params.status ? { status: params.status } : undefined);
      data = res.competitions ?? [];
    } else if (rawPath === "leaderboard/latest") {
      data = await getDashboardLeaderboardLatest(parseInt(params.limit ?? "10"));
    } else if (/^leaderboard\/\d+$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const res = await getLeaderboard(id);
      data = res.participants ?? [];
    } else if (rawPath === "equity-chart/latest") {
      data = await getDashboardEquityChartLatest();
    } else if (/^equity-chart\/\d+$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const res = await getEquityChart(id);
      data = (res.charts ?? []).flatMap((s) =>
        (s.data_points ?? []).map((p) => ({ ts: p.timestamp, equity: p.total_equity, name: s.strategy_name }))
      );
    } else {
      throw new Error(`qa://dashboard/ path not allowed: ${rawPath}`);
    }
  } else if (spec === "qa://cluster/pricing") {
    // lumid-cluster public pricing endpoint — no auth required.
    // (Checked before the generic qa:// branch so it isn't swallowed.)
    const r = await fetch("/api/v1/cluster/pricing");
    if (!r.ok) throw new Error(`cluster pricing ${r.status}`);
    data = await r.json();
  } else if (spec.startsWith("qa://")) {
    // QuantArena auth-required endpoints. These flow through the QA apiClient,
    // which presents the lum.id session-bearer JWT (cookie-authed, introspected
    // by QA), so a studio visitor reads their own competition data without a
    // separate QA login. Param routes interpolate {competitionId}/{strategyId}
    // into the path before this resolver sees it.
    const tail = spec.slice("qa://".length).replace(/^\/+/, "");
    const [rawPath, qs] = tail.split("?");
    const params = Object.fromEntries(new URLSearchParams(qs ?? ""));
    const comp = await import("@/quantarena/api/competition");
    const strat = await import("@/quantarena/api/strategy");
    const research = await import("@/quantarena/api/research");

    if (rawPath === "competitions") {
      const res = await comp.getCompetitionsList({
        status: params.status ? [params.status] : ["Ongoing"],
        page: 1,
        page_size: parseInt(params.limit ?? "20"),
      });
      data = res.data?.competitions ?? [];
    } else if (rawPath === "my-strategies") {
      // Cross-competition roster of the caller's forward-testing strategies.
      const res = await strat.getSimulationStrategies({ page: 1, page_size: parseInt(params.limit ?? "100") });
      data = res.data?.strategies ?? [];
    } else if (/^competition\/\d+$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const res = await comp.getCompetitionDetail(id);
      data = res.data ?? null;
    } else if (/^competition\/\d+\/my-strategies$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const res = await comp.getMyStrategies(id);
      data = res.data?.strategies ?? [];
    } else if (/^competition\/\d+\/leaderboard$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const res = await comp.getCompetitionLeaderboard(id, {
        sort_by: (params.sort_by as never) ?? "TotalEquity",
        order: (params.order as never) ?? "desc",
      });
      data = res.data?.participants ?? [];
    } else if (/^competition\/\d+\/recent-trades$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const res = await comp.getCompetitionRecentTrades(id, { limit: parseInt(params.limit ?? "50") });
      data = res.trades ?? [];
    } else if (/^competition\/\d+\/strategy\/\d+$/.test(rawPath)) {
      const parts = rawPath.split("/");
      const res = await comp.getStrategyDetail(parseInt(parts[1]), parseInt(parts[3]));
      data = res.data ?? null;
    } else if (/^research\/\d+$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      data = await research.getResearchByStrategy(id);
    } else if (rawPath === "competitions/latest/leaderboard") {
      const listRes = await comp.getCompetitionsList({ status: ["Ongoing"], page: 1, page_size: 1 });
      const comps = listRes.data?.competitions ?? [];
      if (comps.length > 0) {
        const lbRes = await comp.getCompetitionLeaderboard(comps[0].id, { sort_by: "ReturnRate", order: "desc" });
        data = (lbRes?.data?.participants ?? []).slice(0, parseInt(params.limit ?? "10"));
      } else {
        data = [];
      }
    } else if (/^competitions\/\d+\/leaderboard$/.test(rawPath)) {
      const id = parseInt(rawPath.split("/")[1]);
      const lbRes = await comp.getCompetitionLeaderboard(id, {});
      data = lbRes?.data?.participants ?? [];
    } else {
      throw new Error(`qa:// path not allowed: ${rawPath}`);
    }
  } else {
    throw new Error(`source scheme not allowed: ${spec}`);
  }
  _cache.set(spec, { data, exp: Date.now() + CACHE_TTL });
  return data;
}

/** A single-strategy read with the credential-bearing fields removed.
 *
 * Until identity ships the redacted shape, GET /me/strategies/:id returns
 * `spec_json` — the raw deploy spec, which embeds `auth.pat`. Nothing in a
 * surface may render it, and a `table` with no `columns:` renders every key,
 * so it is dropped HERE, before any widget can see it, rather than trusted to
 * each widget. `source` (the DSL) is the field surfaces read; when the API
 * does not provide it yet it is simply absent and widgets show their empty
 * text. An `{strategy: {...}}` envelope is unwrapped. */
function redactStrategy(raw: unknown): Record<string, unknown> {
  let o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (o.strategy && typeof o.strategy === "object" && o.strategy_id == null) {
    o = o.strategy as Record<string, unknown>;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "spec_json" || k === "spec" || k === "auth" || /(^|_)pat($|_)|token|secret|password/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/** Dot-path getter. "" / "." / [] returns the root. */
function getPath(obj: unknown, path?: unknown): unknown {
  if (!path || path === "." || typeof path !== "string") return obj;
  return path.split(".").reduce<unknown>(
    (o, k) => (o == null ? o : (o as Record<string, unknown>)[k]),
    obj,
  );
}

/**
 * A column's own value, or — if that's null/missing/empty and the column
 * declares `fallback_template` — a string derived from sibling row fields.
 * The fallback is only used when EVERY `{dot.path}` token in the template
 * resolves to a real value; a template with one missing input renders no
 * better than the blank it was meant to replace, so we leave it blank
 * rather than emit a half sentence ("prices=undefined, signals=...").
 */
function resolveCell(row: Record<string, unknown>, c: ColDef): unknown {
  const own = getPath(row, c.key);
  if (own != null && own !== "") return own;
  if (!c.fallback_template) return own;
  let complete = true;
  const derived = c.fallback_template.replace(/\{([^}]+)\}/g, (_, path: string) => {
    const v = getPath(row, path);
    if (v == null || v === "") { complete = false; return ""; }
    return String(v);
  });
  return complete ? derived : own;
}

// `pollSec > 0` re-fetches the source on that interval (bypassing the cache),
// pausing while the tab is hidden — this is how a declarative table becomes a
// live feed (e.g. an Ongoing-competition activity stream / leaderboard) without
// a bespoke native component. `refetch()` forces an immediate fresh fetch (used
// after a row action mutates server state).
// A source spec still containing `{token}` after param interpolation means the
// surface was opened WITHOUT its route context (e.g. competition-detail at the
// bare /studio/a/<app>/<surface> URL — reachable via the surface editor's
// back/save navigation). That's a navigation state, not a data error: report
// it as `pending` so widgets render a quiet hint instead of a red error chip.
function unresolvedToken(spec?: string): string | null {
  if (!spec) return null;
  const m = spec.match(/\{(\w+)\}/);
  return m ? m[1] : null;
}

function useSource(spec?: string, pollSec = 0) {
  const pending = unresolvedToken(spec);
  const [state, setState] = useState<{ data?: unknown; loading: boolean; error?: string }>(
    { loading: !!spec && !pending },
  );
  const [tick, setTick] = useState(0);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!spec || pending) { setState({ loading: false }); return; }
    let live = true;
    // Only show the loading spinner on the FIRST load — polling/refetch refresh
    // in place so the table doesn't flicker back to "Loading…" every interval.
    if (tick === 0) setState((s) => (s.data === undefined ? { loading: true } : s));
    resolveSource(spec, tick > 0)
      .then((data) => { if (live) setState({ data, loading: false }); })
      .catch((e) => { if (live) setState((s) => ({ ...s, loading: false, error: String(e?.message ?? e) })); });
    return () => { live = false; };
  }, [spec, tick]);
  useEffect(() => {
    if (!spec || pending || pollSec <= 0) return;
    const id = setInterval(() => { if (!document.hidden) setTick((t) => t + 1); }, pollSec * 1000);
    return () => clearInterval(id);
  }, [spec, pending, pollSec]);
  return { ...state, pending, refetch };
}

function Shell({ title, children, pickKind, pickId }: { title?: string; children: React.ReactNode; pickKind?: string; pickId?: string }) {
  return (
    // Lumen simplify: no card around every block. Tables, code and charts
    // carry their own frame, so the wrapper drew a box around a box (the
    // strategies table sat inside a bordered "Overview" card inside the page).
    <div
      className="my-4 min-w-0"
      data-pick-kind={pickKind}
      data-pick-id={pickId}
    >
      {title ? (
        <div className="mb-2 text-meta font-medium text-ink-700">{title}</div>
      ) : null}
      {children}
    </div>
  );
}
const Loading = () => <div className="text-caption text-ink-600 py-2">Loading…</div>;
const ErrLine = ({ msg }: { msg: string }) => (
  <div className="text-caption text-brick-600 py-2">⚠ {msg}</div>
);
// Quiet hint for a param surface opened without its route context.
const PendingLine = ({ token }: { token: string }) => (
  <div className="text-caption text-ink-600 italic py-2">
    Waiting for a {token} — open this page from its parent list (e.g. a row in the lobby).
  </div>
);

// ── widgets ────────────────────────────────────────────────────────────────

type Body = Record<string, unknown>;

// `unavailable_path:` — a field in the SAME source response naming why a
// section could not be read (e.g. `rejected_unavailable` beside `rejected` on
// me://strategies). Without it an empty array is indistinguishable from "none":
// on 2026-09-25 quant-research's Rejected panel said "Nothing rejected —
// everything you submitted compiled" and the stat said 0 while the read had in
// fact timed out on every call. A reason present means "we could not look",
// which the widget must say instead of the author's empty copy or a false 0.
function unavailableReason(data: unknown, body: Body): string | null {
  const p = body.unavailable_path;
  if (typeof p !== "string" || !p.trim()) return null;
  const v = getPath(data, p);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function LumidStat({ body }: { body: Body }) {
  const { data, loading, error, pending } = useSource(body.source as string | undefined);
  if (pending) return <PendingLine token={pending} />;
  if (loading) return <Loading />;
  if (error) return <ErrLine msg={error} />;
  const unavailable = unavailableReason(data, body);
  let base = getPath(data, body.path as string | undefined);
  // row_match: when the base is an ARRAY, select the first row whose `key`
  // field (stringified) equals `value`, then `body.value` reads from that row.
  // No match → null (renders "—"). The directive body is interpolated upstream,
  // so key/value arrive as plain config here.
  const rowMatch = body.row_match as { key?: unknown; value?: unknown } | undefined;
  if (rowMatch && typeof rowMatch.key === "string" && Array.isArray(base)) {
    base =
      (base as Record<string, unknown>[]).find(
        (r) => r != null && String(r[rowMatch.key as string]) === String(rowMatch.value),
      ) ?? null;
  }
  let value: unknown;
  if (body.value === "count") value = Array.isArray(base) ? base.length : base == null ? 0 : Object.keys(base as object).length;
  else if (body.value) value = getPath(base, body.value as string);
  else value = base;
  // format (pct = decimal-returns percentage, currency) + optional prefix/
  // suffix — only when the value is non-null; null still renders "—".
  let display = "—";
  if (value != null && !unavailable) {
    const n = Number(value);
    if (body.format === "pct" && isFinite(n)) display = formatPercentage(n);
    else if (body.format === "currency" && isFinite(n)) display = formatCurrency(n);
    else display = statFigure(value);
    if (typeof body.prefix === "string") display = body.prefix + display;
    if (typeof body.suffix === "string") display = display + body.suffix;
  }
  return (
    // A figure, not a tile: number over a plain label. Three framed tiles in a
    // framed card read as a dashboard; this reads as a line of facts.
    <div
      className="inline-flex flex-col min-w-[96px]"
      title={unavailable ? `Unavailable: ${unavailable}` : undefined}
    >
      <span className="font-display text-h2 font-medium text-ink-900 tabular-nums leading-none">{display}</span>
      <span className="mt-1.5 text-meta text-ink-600">{String(body.label ?? "")}</span>
    </div>
  );
}

type ColDef = {
  key: string; label?: string; type?: string; sortable?: boolean;
  // Optional explicit low→high ordering for a CATEGORICAL column (see the sort
  // comparator in LumidTable). Values not listed sort last.
  order?: unknown[];
  // Derive this column's text from SIBLING fields on the same row when its
  // own value is null/missing — e.g. an older row that never got a computed
  // "why" field can still be explained from the raw axes it DOES carry.
  // `{dot.path}` tokens are substituted from the row; if ANY token itself
  // resolves to null/missing, the template is not used (falls through to the
  // normal "—" empty rendering — nothing to honestly derive, so don't guess).
  fallback_template?: string;
};

const STATUS_COLORS: Record<string, string> = {
  Ongoing:   "bg-gold-100 text-gold-800 border-gold-200",
  Upcoming:  "bg-lagoon-100 text-lagoon-800 border-lagoon-200",
  Completed: "bg-ink-100 text-ink-800 border-ink-200",
};

function StatusBadge({ value }: { value: string }) {
  const cls = STATUS_COLORS[value] ?? "bg-ink-100 text-ink-700 border-ink-200";
  return <span className={cn("inline-flex px-1.5 py-0.5 rounded text-micro font-medium border", cls)}>{value}</span>;
}

/** Text for a table that rendered no rows AFTER filtering.
 *
 * `No rows match "{query}"` is only true when the user actually typed something.
 * It also fired when `hide_when` removed every row and the query was empty,
 * producing a literal `No rows match ""` — and suppressing the authored
 * `empty:` text the page spec provides. A registry holding only fixture rows
 * (Strategies hides `e2e_` / `smoke_` / `verify-` / `probe-` prefixes) hit this
 * on a fresh account, which is exactly when the authored text matters most.
 */
function filteredEmptyText(query: string, body: Record<string, unknown>, hidden = 0): string {
  const q = query.trim();
  if (q) return `No rows match \u201C${q}\u201D.`;
  // Every row was hidden by a rule. The authored "No strategies yet" alone
  // contradicted the stat above it ("24 your strategies") — say where they went.
  if (hidden > 0) {
    return `Only test and demo rows so far — ${hidden} hidden (press \u201C${hiddenToggleLabel(hidden, false)}\u201D to see them).`;
  }
  const authored =
    typeof body.empty === "string" && body.empty.trim() ? body.empty.trim() : null;
  return authored ?? "No rows.";
}

/** A row's name in words (lib/surface-table `nameDisplay`): its title, or its
 *  id humanised with the id small beside it, and an "example" badge on a
 *  seeded demo. */
function NameCell({ row, value }: { row: Record<string, unknown>; value: unknown }) {
  const d = nameDisplay(row, value);
  return (
    <span className="inline-flex items-baseline gap-1.5 min-w-0">
      <span className="truncate">{d.label}</span>
      {d.raw && <span className="font-mono text-nano text-ink-600 truncate">{d.raw}</span>}
      {d.example && (
        <span className="shrink-0 rounded border border-ink-200 bg-ink-50 px-1 text-nano text-ink-600" title="A sample that came with the app, not one you made">
          example
        </span>
      )}
    </span>
  );
}

function formatCell(value: unknown, type?: string): React.ReactNode {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (type === "currency") return formatCurrency(isFinite(n) ? n : 0);
  if (type === "pct") {
    if (!isFinite(n)) return "—";
    const pct = formatPercentage(n);
    const cls = n >= 0 ? "text-gold-600" : "text-brick-600";
    return <span className={cls}>{pct}</span>;
  }
  if (type === "badge") return <StatusBadge value={String(value)} />;
  if (type === "datetime") {
    // Two wire shapes (epoch seconds/ms, RFC3339 strings) — parsed in
    // lib/surface-table `whenMs`; written the way the rest of Studio writes a time.
    const ms = whenMs(value);
    return ms == null ? "—" : studioWhen(ms) || "—";
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// A row_href target may be an INTERNAL route (/studio/...) or an EXTERNAL URL
// (https://… — e.g. a news article or tweet). External opens a new tab; internal
// uses client-side navigation.
function isExternalHref(h: string): boolean { return /^https?:\/\//i.test(h); }

// ── actions (per-row + table-level) ─────────────────────────────────────────
//
// An action POSTs (or DELETEs) to a QuantArena endpoint via the shared
// session-bearer apiClient — the same write path lumid:form uses. `gate`
// hides the control unless the caller's role qualifies (so admin bulk-reset
// only shows for admins). This is what lets a leaderboard reset / activity
// refresh live in declarative config instead of a bespoke native component.
// A row action's pre-submit input — the row-action counterpart of the
// standalone `lumid:form` widget's fields, but scoped to one button instead
// of a whole section. A row action with `fields` never fires on click: it
// opens a small dialog first, and the collected values are interpolated into
// `run_loop.args` the same way row columns are (`{key}`), a chosen field
// winning over a same-named row column.
type ActionFieldOption = { value: string; label?: string };
type ActionField = {
  key: string;
  label?: string;
  // `textarea` — multi-line, monospace (a program body). Wraps; 12 rows.
  type?: "select" | "text" | "textarea";
  options?: ActionFieldOption[];
  // `type: select` — options read from an allowlisted source when the dialog
  // opens, e.g. two "Strategy A/B" pickers over me://strategies:
  //   options_from: { source: me://strategies, path: strategies,
  //                   value: strategy_id, label: name }
  // Static `options` (if any) are listed first.
  options_from?: { source: string; path?: string; value: string; label?: string };
  // `type: text` only — a handful of known-good values offered via <datalist>
  // without forcing the field closed to a fixed set the way `select` does.
  // E.g. one deliberate non-real value (SYNTH) alongside free entry of a real
  // ticker, so the field doesn't need a hardcoded, decaying list of instrument
  // ids (tape-covered symbols roll off in ~7 days — see
  // reference_backtest_tickers_decay_in_7_days.md) just to offer a hint.
  suggestions?: string[];
  placeholder?: string;
  // Interpolated from the ROW when the dialog opens: `{field}`, dotted
  // `{a.b}`, and filters `{field|bump}` (semver patch bump; non-semver gets
  // `.1` appended), `{field|trim}`. A field the row lacks renders "".
  default?: string;
  // Fetch the default when the dialog opens — for a value list rows do not
  // carry (a strategy's source is not on me://strategies rows). `source` takes
  // `{field}` from the row; a non-text result leaves `default` in place.
  //   default_from: { source: "me://strategies/{strategy_id}", path: source }
  default_from?: { source: string; path?: string };
  required?: boolean;
  // One line of context under the field — e.g. why this list is what it is.
  help?: string;
};

type ActionDef = {
  label: string;
  // ask — send an interpolated prompt into the chat rail instead of calling an
  // API. Turns any table into a picker: the row supplies the identifiers, so
  // the user never copies one by hand. {field} interpolates from the row, the
  // same syntax qa_post already uses.
  ask?: string;
  // ask_select — ground the spawned thread to the ROW, not just the app.
  //
  // Without it every per-row "Discuss" on a table emits the same context
  // ({page, app}), so threads about different rows are indistinguishable once
  // saved: the sidebar folders them all under the app. `id`/`label` take the
  // same {field} interpolation as `ask`.
  ask_select?: { kind?: string; id?: string; label?: string };
  // run_loop — trigger an app loop with row-interpolated args, the per-row
  // counterpart of the section-level `action` widget's run_loop intent. Same
  // one intent path and the same audit story; the row supplies the arguments.
  //
  // `await` — follow the dispatched cycle to a verdict ON THE PAGE instead of
  // leaving the user to click "Poll result": wait for the cycle, read the claim
  // id(s) at `claim_path`, re-dispatch `then_poll` (≥20s apart, ≤max_s) until
  // `done_when` holds for each claim, then render a verdict panel (`show:
  // verdict`) or a side-by-side table (`show: compare`) under the table. See
  // await-driver.ts for the full contract.
  run_loop?: { app?: string; loop: string; args?: Record<string, unknown>; await?: AwaitCfg };
  // Table-level action only: run on the table's CHECKED rows (`selectable: N`
  // on the table) instead of one row. Each `{field}` becomes the selected
  // rows' values comma-joined in selection order. Disabled until
  // `min_selected` (default: the table's `selectable`) rows are checked.
  uses_selection?: boolean;
  min_selected?: number;
  // fields — collect these BEFORE run_loop fires, in a dialog with the
  // `confirm` text as its prompt (or a generic "Confirm {label}" if unset).
  // A row action declaring fields never uses window.confirm — the dialog IS
  // the confirmation step, with real inputs instead of a bare yes/no.
  fields?: ActionField[];
  qa_post?: string;
  qa_delete?: string;
  confirm?: string;
  success?: string;
  // success_empty — used instead of `success` when a placeholder `success`
  // references resolves to an empty string (e.g. `{symbol}` when the field
  // was left blank on purpose, for a server-side auto-pick). Templates here
  // don't support conditionals, so this is the minimal branch: two strings
  // instead of one, picked by whether the field was actually filled in.
  success_empty?: string;
  gate?: string;          // "admin" | "super_admin"
  variant?: string;       // "danger" → destructive styling
};

function roleAllows(role: string, gate?: string): boolean {
  if (!gate) return true;
  if (gate === "super_admin") return role === "super_admin";
  if (gate === "admin") return role === "admin" || role === "super_admin";
  return true;
}

async function runQaAction(a: ActionDef, row?: Record<string, unknown>): Promise<void> {
  const interp = (p: string) =>
    row ? p.replace(/\{([^}]+)\}/g, (_, k) => String(row[k] ?? "")) : p;
  const raw = a.qa_delete ?? a.qa_post ?? "";
  const path = interp(raw);
  if (!path || /\{|\}/.test(path)) throw new Error(`unresolved action path: ${path}`);
  const { default: apiClient } = await import("@/quantarena/api/client");
  if (a.qa_delete) await apiClient.delete(path);
  else await apiClient.post(path, {});
}

// A queued cycle can still fail AFTER the 202, and for seconds afterwards
// nothing on screen would say so.
//
// `POST /me/loops/:app/:loop/run` returns `job_id` and nothing more, because
// identity genuinely cannot tell whether the cycle will start: it mounts no
// tenant volume, so the bundle tree it could stat is not the one the scheduler
// executes from. The scheduler reports the real outcome onto the intent a few
// seconds later. Identity briefly tried to block on that (v0.5.273) and it had
// to be removed — a failed dispatch reports at ~6-7s and a successful one at
// ~8s, so waiting caught most failures at the cost of a 15x slowdown on every
// healthy click.
//
// So poll here instead, in the background, with the toast already shown. The
// user is never blocked, and a dispatch that dies gets a real error naming the
// scheduler's own reason — instead of "Backtest queued · poll for the verdict"
// over a cycle that never ran, which is what 28 tenants saw for weeks.
const DISPATCH_POLL_MS = 2000;
const DISPATCH_POLL_LIMIT = 12; // ~24s: covers the ~8s report with slack

export async function reportDispatchFailure(jobID: string, label: string): Promise<void> {
  if (!jobID) return;
  for (let i = 0; i < DISPATCH_POLL_LIMIT; i++) {
    await new Promise((r) => setTimeout(r, DISPATCH_POLL_MS));
    let res: Awaited<ReturnType<typeof me.getIntent>>;
    try {
      res = await me.getIntent(jobID);
    } catch {
      return; // transient read problem — never invent a failure
    }
    if (res?.status !== "completed") continue;
    const result = (res.result ?? {}) as { ok?: boolean; error?: unknown };
    // `ok` absent is NOT a failure: only an explicit false is.
    if (result.ok === false) {
      const raw = typeof result.error === "string" ? result.error.trim() : "";
      const reason = (raw.split(/[\r\n]/)[0] || "the scheduler could not start it").slice(0, 240);
      toast.error(`${label} did not run: ${reason}`, { duration: 12000 });
    }
    return; // completed either way — stop polling
  }
}

// RowActions — one visible action per row, the rest behind ⋯.
//
// quant-research's strategies table carried five buttons per row (Backtest,
// Check pending results, Disable, Discuss…). They wrapped onto three lines, so
// four strategies filled the screen and every row read as a toolbar. The first
// action — the surface author's lead — stays a button; the others open a menu.
// Two or fewer show as before.
//
// The menu content is force-mounted and only HIDDEN when closed: an action with
// `fields` opens its dialog from inside ActionButton, and unmounting the menu on
// click would unmount that dialog with it.
function RowActions({ actions, row, onDone, scope }: {
  actions: ActionDef[]; row: Record<string, unknown>; onDone?: () => void; scope?: string;
}) {
  const [open, setOpen] = useState(false);
  if (actions.length <= 2) {
    return <>{actions.map((a, ai) => <ActionButton key={ai} a={a} row={row} onDone={onDone} size="xs" scope={scope} />)}</>;
  }
  const [lead, ...rest] = actions;
  return (
    <>
      <ActionButton a={lead} row={row} onDone={onDone} size="xs" scope={scope} />
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        <PopoverPrimitive.Trigger asChild>
          <button type="button" aria-label="More actions" title="More actions" onClick={(e) => e.stopPropagation()}
            className="inline-flex min-h-[24px] items-center rounded-md border border-ink-200 bg-card px-1.5 text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 data-[state=open]:bg-ink-100">
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal forceMount>
          <PopoverPrimitive.Content forceMount align="end" sideOffset={4}
            onClick={(e) => { e.stopPropagation(); if ((e.target as HTMLElement).closest("button")) setOpen(false); }}
            className="z-[120] min-w-[180px] rounded-lg border border-border bg-popover p-1 shadow-e2 outline-none data-[state=closed]:hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
            {rest.map((a, ai) => <ActionButton key={ai} a={a} row={row} onDone={onDone} size="xs" scope={scope} menuItem />)}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </>
  );
}

function ActionButton({ a, row: rowProp, onDone, size = "sm", scope = "", selection, minSelected = 0, menuItem = false }: {
  a: ActionDef; row?: Record<string, unknown>; onDone?: () => void; size?: "sm" | "xs";
  // Render as a row in RowActions' overflow menu instead of a bordered button.
  menuItem?: boolean;
  // The widget this button belongs to — where an `await` verdict renders.
  scope?: string;
  // The table's checked rows, for a `uses_selection` action.
  selection?: Record<string, unknown>[];
  minSelected?: number;
}) {
  const role = useContext(AuthContext)?.user?.role ?? "user";
  const appFromRoute = useRouteParams().app;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  if (!roleAllows(role, a.gate)) return null;
  // A selection action runs on the checked rows, merged into one row whose
  // every field is the rows' values comma-joined — so `{strategy_id}` in its
  // args reads "a,b" and everything else (confirm, success) works unchanged.
  const selRows = a.uses_selection ? selection ?? [] : undefined;
  const row = selRows ? mergeSelection(selRows) : rowProp;
  const needSel = selRows ? Math.max(1, Number(a.min_selected) || minSelected || 1) : 0;
  const selShort = !!selRows && selRows.length < needSel;
  const danger = a.variant === "danger";
  // Shared by the plain click path and the fields-dialog submit path. `extra`
  // — the dialog's collected values, keyed by field `key` — is interpolated
  // the same way row columns are, and WINS on a key collision: a field the
  // surface author put in front of the user is a more current answer than
  // whatever the row happened to carry.
  const fireRunLoop = async (extra?: Record<string, string>) => {
    if (!a.run_loop?.loop) return;
    const merged: Record<string, unknown> = { ...(row ?? {}), ...(extra ?? {}) };
    // `{field}`, `{a.b}` and `{field|bump}` — the same interpolation the
    // dialog's defaults use, so a redeploy can send `version: "{version}"`
    // (the dialog's bumped value) or bump inline.
    const interpVal = (v: unknown) =>
      typeof v === "string" ? interpolateTemplate(v, merged) : v;
    const args = Object.fromEntries(
      Object.entries(a.run_loop.args ?? {}).map(([k, v]) => [k, interpVal(v)]),
    );
    const queued = await me.runLoopNow(
      String(a.run_loop.app ?? appFromRoute ?? ""), String(a.run_loop.loop), args,
    );
    // `success_empty` — pick it over `success` when every placeholder the
    // `success` template references resolved to "" in `merged` (a field
    // deliberately left blank, e.g. "auto-pick" for an optional symbol).
    // Empty on a key `merged` doesn't even have counts as empty too, so a
    // template referencing a field that was never asked for doesn't
    // accidentally trip this branch into always firing.
    const successTemplate = (() => {
      if (!a.success_empty || !a.success) return a.success ?? `Triggered ${a.run_loop.loop}`;
      const placeholders = Array.from(a.success.matchAll(/\{([^}]+)\}/g)).map((m) => m[1]);
      const allBlank = placeholders.length > 0 &&
        placeholders.every((k) => !String(merged[k] ?? "").trim());
      return allBlank ? a.success_empty : a.success;
    })();
    const base = interpVal(successTemplate) as string;
    // The job id is the only receipt the user gets at submit time — the real
    // claim id doesn't exist until the worker picks it up (it shows up later
    // in the row's own `Claim` column). Silence here is exactly QR-01: a
    // click that gives no id and no feedback to reference if it goes missing.
    const jobId = String(queued?.job_id ?? "");
    toast.success(jobId ? `${base} (job ${jobId})` : base);
    const awaitCfg = a.run_loop.await;
    if (awaitCfg && jobId) {
      // Followed on the page: the tracked run reads the same intent, so it
      // reports a failed dispatch itself (in the panel, with the reason).
      const defTitle = `${a.label}${merged.name ? ` — ${String(merged.name)}` : ""}`;
      startTrackedRun({
        scope,
        title: awaitCfg.title ? interpolateTemplate(awaitCfg.title, merged) : defTitle,
        app: String(a.run_loop.app ?? appFromRoute ?? ""),
        jobId,
        cfg: awaitCfg,
        rows: selRows ?? (rowProp ? [rowProp] : []),
        baseVars: merged,
      });
    } else {
      // Fire-and-forget: the toast is already up, and this only ever ADDS an
      // error if the dispatch actually failed.
      void reportDispatchFailure(jobId, String(a.run_loop.loop));
    }
    onDone?.();
  };
  const run = async (e: React.MouseEvent) => {
    e.stopPropagation();
    // A row action with `fields` collects them in a dialog instead of firing
    // immediately — the dialog IS the confirmation, so `confirm` becomes its
    // prompt rather than a second window.confirm on top of it.
    if (a.fields?.length) {
      recordInteraction({
        app: (a.run_loop?.app as string) || appFromRoute || "",
        action: "row_action", widget: "table",
        target: String(a.label ?? a.run_loop?.loop ?? "action"),
      });
      setFieldsOpen(true);
      return;
    }
    // Interpolate {field} from the row, as the fields dialog's title and `ask`
    // already do. The raw template went to window.confirm, so a researcher
    // read "Submit a backtest for {name}?" (found 2026-09-25).
    if (a.confirm) {
      const prompt = row ? interpolateTemplate(a.confirm, row) : a.confirm;
      if (!window.confirm(prompt)) return;
    }
    // The action's LABEL, never the row. A row can carry a strategy id, a
    // name, whatever the surface author put in it — none of that belongs in
    // an analytics event, and the label alone answers "which button do people
    // actually press".
    recordInteraction({
      app: (a.run_loop?.app as string) || appFromRoute || "",
      action: "row_action", widget: "table",
      target: String(a.label ?? a.run_loop?.loop ?? "action"),
    });
    if (a.ask) {
      const interp = (s: string) =>
        row ? s.replace(/\{([^}]+)\}/g, (_, k) => String(row[k] ?? "")) : s;
      // A row-scoped selection makes the thread about THIS row. Interpolated
      // from the row like the prompt, so the surface author writes
      // `id: "{strategy_id}"` rather than the UI guessing which column is the key.
      const sel = a.ask_select && (a.ask_select.id || a.ask_select.label)
        ? {
            kind: String(a.ask_select.kind ?? "strategy"),
            id: interp(String(a.ask_select.id ?? "")),
            label: interp(String(a.ask_select.label ?? a.ask_select.id ?? "")),
          }
        : undefined;
      // Ask where a chat can hear it. `/studio/a/:app/:surface` — the
      // full-page surface route — docks NO rail, so this used to dispatch a
      // window event with no listener: the button depressed, the handler
      // completed, and nothing happened. e2e 22 step 9-10 caught it as "no
      // chat bound to this strategy" four minutes later.
      //
      // askOrStash parks the payload when nobody is listening; we then send
      // the user to the workspace route, which mounts the rail and drains the
      // stash on mount. Same app, same selection, one navigation.
      const detail = {
        prompt: interp(a.ask),
        context: {
          page: "app-surface",
          ...(appFromRoute ? { app: appFromRoute } : {}),
          ...(sel ? { selection: sel } : {}),
        },
      };
      if (!askOrStash(detail) && appFromRoute) {
        navigate(`/studio/apps/${encodeURIComponent(appFromRoute)}`);
      }
      onDone?.();
      return;
    }
    setBusy(true);
    try {
      if (a.run_loop?.loop) {
        await fireRunLoop();
        return;
      }
      await runQaAction(a, row);
      toast.success(a.success ?? "Done.");
      onDone?.();
    } catch (err) {
      toast.error(String((err as Error)?.message ?? err));
    } finally {
      setBusy(false);
    }
  };
  // min-h-[24px]: WCAG 2.5.8 target minimum. These rendered 23px, which also
  // made a row of them fiddly on a trackpad.
  // xs buttons live in the table's actions cell, which now wraps BETWEEN
  // buttons; nowrap keeps "Poll result" from also breaking inside one.
  const pad = size === "xs" ? "px-2 py-1 text-micro min-h-[24px] whitespace-nowrap" : "px-2.5 py-1 text-caption min-h-[24px]";
  const tone = danger
    ? "border-brick-200 text-brick-700 hover:bg-brick-50"
    : "border-ink-200 text-ink-700 hover:bg-ink-100 hover:text-ink-900";
  const cls = menuItem
    ? cn("flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-meta transition-colors disabled:opacity-50",
        danger ? "text-brick-700 hover:bg-brick-50" : "text-ink-800 hover:bg-ink-100")
    : cn("inline-flex items-center rounded-md border bg-card transition-colors disabled:opacity-50", pad, tone);
  return (
    <>
      <button onClick={run} disabled={busy || selShort}
        title={selShort ? `Check ${needSel} row${needSel === 1 ? "" : "s"} in the table first` : undefined}
        className={cls}>
        {busy ? "…" : selRows ? `${a.label} (${selRows.length}/${needSel})` : a.label}
      </button>
      {a.fields?.length ? (
        <ActionFieldsDialog
          a={a} row={row} open={fieldsOpen}
          onCancel={() => setFieldsOpen(false)}
          onSubmit={async (values) => {
            setFieldsOpen(false);
            setBusy(true);
            try {
              await fireRunLoop(values);
            } catch (err) {
              toast.error(String((err as Error)?.message ?? err));
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
    </>
  );
}

// The dialog a `fields`-bearing row action opens instead of firing on click.
// Deliberately small: one select/text input per field, a Cancel and a
// Submit — this is QR-01's "pick a real instrument, or explicitly confirm
// SYNTH" made generic rather than one-off wiring for a single button.
function ActionFieldsDialog({ a, row, open, onCancel, onSubmit }: {
  a: ActionDef; row?: Record<string, unknown>; open: boolean;
  onCancel: () => void; onSubmit: (values: Record<string, string>) => void;
}) {
  const fields = a.fields ?? [];
  // One stable prefix for this dialog instance's <datalist> ids — several
  // rows on the same table each mount their own ActionFieldsDialog, so a
  // bare `f.key` would collide across rows and every list would show
  // whichever row rendered last.
  const idPrefix = useId();
  const interp = (s: string) => (row ? interpolateTemplate(s, row) : s);
  // `default` is a row template (`{version|bump}`, `{source}`), not a literal.
  const initial = () => Object.fromEntries(
    fields.map((f) => [
      f.key,
      f.default != null ? interpolateTemplate(f.default, row) : f.options?.[0]?.value ?? "",
    ]),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  // Per-field async state for default_from / options_from.
  const [loadingKeys, setLoadingKeys] = useState<Record<string, boolean>>({});
  const [fieldNote, setFieldNote] = useState<Record<string, string>>({});
  const [dynOptions, setDynOptions] = useState<Record<string, ActionFieldOption[]>>({});
  // Re-seed defaults each time the dialog OPENS. Keyed on `open` alone: a
  // polled table (`poll: 30`) hands every row a fresh object on each refetch,
  // so depending on `row` wiped whatever the user had typed mid-dialog — the
  // "Window ends" date cleared itself (FLB-QR-02). Each row mounts its own
  // dialog, so a different row's pick can't leak in without `row` here.
  useEffect(() => {
    if (!open) return;
    const seed = initial();
    setValues(seed);
    setFieldNote({});
    let live = true;
    for (const f of fields) {
      if (f.default_from?.source) {
        const src = interpolateTemplate(f.default_from.source, row);
        setLoadingKeys((m) => ({ ...m, [f.key]: true }));
        // force: a redeploy must start from the CURRENT body, not a 30s-old one.
        resolveSource(src, true)
          .then((d) => {
            if (!live) return;
            const v = getPath(d, f.default_from?.path);
            if (typeof v === "string" && v !== "") {
              // Only if the user has not started typing over the default.
              setValues((cur) => (cur[f.key] === seed[f.key] ? { ...cur, [f.key]: v } : cur));
            } else {
              setFieldNote((n) => ({ ...n, [f.key]: "The current value is not available from the API — starting from the default." }));
            }
          })
          .catch((e) => {
            if (live) setFieldNote((n) => ({ ...n, [f.key]: `Could not load the current value (${String(e?.message ?? e)}).` }));
          })
          .finally(() => { if (live) setLoadingKeys((m) => ({ ...m, [f.key]: false })); });
      }
      if (f.type === "select" && f.options_from?.source) {
        const of = f.options_from;
        resolveSource(interpolateTemplate(of.source, row))
          .then((d) => {
            if (!live) return;
            const list = getPath(d, of.path);
            const opts = (Array.isArray(list) ? list : [])
              .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
              .map((r) => ({
                value: String(getPath(r, of.value) ?? ""),
                label: String(getPath(r, of.label ?? of.value) ?? getPath(r, of.value) ?? ""),
              }))
              .filter((o) => o.value !== "");
            setDynOptions((m) => ({ ...m, [f.key]: opts }));
          })
          .catch(() => { if (live) setDynOptions((m) => ({ ...m, [f.key]: [] })); });
      }
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const missing = fields.some((f) => f.required !== false && !values[f.key]);
  const stillLoading = Object.values(loadingKeys).some(Boolean);
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <AlertDialogContent
        onClick={(e) => e.stopPropagation()}
        // A program body needs width; scroll inside rather than off-screen.
        className={fields.some((f) => f.type === "textarea") ? "sm:max-w-3xl max-h-[90vh] overflow-y-auto" : undefined}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{a.confirm ? interp(a.confirm) : `Confirm ${a.label}`}</AlertDialogTitle>
          <AlertDialogDescription>
            This dispatches immediately on Submit — there is no further confirmation step.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-3">
          {fields.map((f) => {
            // Each control is NAMED by its label and DESCRIBED by its help: the
            // label had no htmlFor, so screen readers and getByLabel saw an
            // unnamed input in every app's action dialog (found 2026-09-27).
            const inputId = `${idPrefix}-${f.key}-input`;
            const helpId = f.help ? `${idPrefix}-${f.key}-help` : undefined;
            const req = f.required !== false;
            return (
            <div key={f.key} className="space-y-1">
              <label htmlFor={inputId} className="text-caption font-medium text-ink-700">{f.label ?? f.key}</label>
              {f.type === "textarea" ? (
                <textarea
                  id={inputId}
                  aria-required={req}
                  aria-describedby={helpId}
                  value={values[f.key] ?? ""}
                  placeholder={loadingKeys[f.key] ? "Loading current value…" : f.placeholder}
                  disabled={!!loadingKeys[f.key]}
                  rows={12}
                  spellCheck={false}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  className="w-full rounded-md border border-ink-200 px-2.5 py-1.5 text-caption font-mono leading-relaxed whitespace-pre-wrap break-words resize-y min-h-[120px] disabled:opacity-60"
                />
              ) : f.type === "text" ? (
                <>
                  <input
                    id={inputId}
                    aria-required={req}
                    aria-describedby={helpId}
                    type="text"
                    value={values[f.key] ?? ""}
                    placeholder={f.placeholder}
                    list={f.suggestions?.length ? `${idPrefix}-${f.key}` : undefined}
                    onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    className="w-full rounded-md border border-ink-200 px-2.5 py-1.5 text-caption"
                  />
                  {f.suggestions?.length ? (
                    <datalist id={`${idPrefix}-${f.key}`}>
                      {f.suggestions.map((s) => <option key={s} value={s} />)}
                    </datalist>
                  ) : null}
                </>
              ) : (
                <Select
                  value={values[f.key] ?? ""}
                  onValueChange={(v) => setValues((cur) => ({ ...cur, [f.key]: v }))}
                >
                  <SelectTrigger id={inputId} aria-required={req} aria-describedby={helpId} className="w-full text-caption">
                    <SelectValue placeholder={f.placeholder ?? "Select…"} />
                  </SelectTrigger>
                  <SelectContent>
                    {[...(f.options ?? []), ...(dynOptions[f.key] ?? [])].map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label ?? o.value}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {f.help && <p id={helpId} className="text-micro text-ink-600">{f.help}</p>}
              {fieldNote[f.key] && <p className="text-micro text-ember-700" role="status">{fieldNote[f.key]}</p>}
            </div>
            );
          })}
        </div>
        <AlertDialogFooter>
          <button
            onClick={onCancel}
            className="inline-flex items-center rounded-md border border-ink-200 bg-card px-3 py-1.5 text-caption text-ink-600 hover:bg-ink-50"
          >
            Cancel
          </button>
          <button
            onClick={() => onSubmit(values)}
            disabled={missing || stillLoading}
            className="inline-flex items-center rounded-md border border-gold-300 bg-gold-700 px-3 py-1.5 text-caption font-medium text-white hover:bg-gold-800 disabled:opacity-50"
          >
            Submit
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function LumidTable({ body }: { body: Body }) {
  const pollSec = Number(body.poll) || 0;
  const { data, loading, error, pending, refetch } = useSource(body.source as string | undefined, pollSec);
  const navigate = useNavigate();
  // Click-to-sort state. Header cycle: unsorted → desc → asc → unsorted (so the
  // first click on a metric shows the leaders, matching the native leaderboard).
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  // `search_keys:` — CLIENT-SIDE narrowing of the rows already in the browser.
  //
  // This is deliberately NOT lumid:search-table (further down this file). That
  // widget re-fetches the SOURCE on every committed query via a
  // `source_template` containing {query} — the right shape when the result set
  // lives server-side and is too large to ship (KOL tweet search). `search_keys`
  // is the opposite case: the whole set already arrived in one response (the MBB
  // casebook's 50 cases), so filtering is pure local work — no request, no Enter
  // key, instant as you type. Use search-table for search; use search_keys to
  // find a row in a list you already have.
  const [query, setQuery] = useState("");
  // `selectable: N` — a checkbox column; at most N rows can be checked, and
  // table-level actions with `uses_selection: true` run on them. Keyed by a
  // row VALUE (`row_key:`, else id / strategy_id / key / name) so a polled
  // refetch, which hands back new row objects, keeps the checks.
  const [selected, setSelected] = useState<string[]>([]);
  // Where this table's awaited runs render. Stable across refetches and
  // re-renders; two tables on a page differ by source/path/title.
  const scope = `table|${String(body.source ?? "")}|${String(body.path ?? "")}|${String(body.title ?? "")}`;

  const cols = (body.columns as ColDef[] | undefined) ?? [];
  const searchKeys = Array.isArray(body.search_keys)
    ? (body.search_keys as unknown[]).map((k) => String(k)).filter(Boolean)
    : [];
  const searchable = searchKeys.length > 0;
  // DECLARATIVE ROW HIDING — `hide_when: [{ key, prefix|equals|contains }]`.
  //
  // For rows that are noise by construction rather than by the reader's
  // current interest: test fixtures, seeded demos. On quant-research's
  // strategy list, 10 of 17 registry rows are `e2e_*` / `smoke_*`, so the
  // real strategies were outnumbered on the page a user goes to to find them.
  //
  // Hidden rows are COUNTED AND TOGGLEABLE, never silently dropped. A surface
  // that quietly omits rows is a surface that lies about what exists — and
  // the fixtures are real registrations someone may well need to see.
  const hideRules = Array.isArray(body.hide_when)
    ? (body.hide_when as Record<string, unknown>[]).filter((r) => r && r.key)
    : [];
  const hideSig = JSON.stringify(hideRules);
  const [showHidden, setShowHidden] = useState(false);
  // Stable memo deps for values derived from `body` (a fresh object each render).
  const searchSig = searchKeys.join("\u0000");
  const orderSig = JSON.stringify(cols.map((c) => [c.key, c.order ?? null]));

  const rows = getPath(data, body.path as string | undefined);
  const rowArr = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];

  // Filter first, then sort — so the sort arrow describes what is on screen.
  // Rows the declarative rules would hide. Computed even when showing them, so
  // the toggle can state the count honestly.
  const hiddenRows = useMemo(() => {
    const rules = JSON.parse(hideSig || "[]") as Record<string, unknown>[];
    if (!rules.length) return [] as Record<string, unknown>[];
    return rowArr.filter((r) =>
      rules.some((rule) => {
        const v = String(getPath(r, String(rule.key)) ?? "");
        if (typeof rule.prefix === "string") return v.startsWith(rule.prefix);
        if (typeof rule.equals === "string") return v === rule.equals;
        if (typeof rule.contains === "string") return v.includes(rule.contains);
        return false;
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowArr, hideSig]);

  const filteredRows = useMemo(() => {
    const base =
      hiddenRows.length && !showHidden
        ? rowArr.filter((r) => !hiddenRows.includes(r))
        : rowArr;
    const needle = query.trim().toLowerCase();
    if (!needle || !searchSig) return base;
    const keys = searchSig.split("\u0000");
    // getPath so dotted keys (fields.industry) match the value the cell renders.
    return base.filter((r) =>
      keys.some((k) => String(getPath(r, k) ?? "").toLowerCase().includes(needle)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowArr, query, searchSig, hiddenRows, showHidden]);

  // The column that names a row (first name-like column without a type).
  const nameKey = cols.find(isNameColumn)?.key ?? "";
  const sortedRows = useMemo(() => {
    // Unsorted: the reader's own rows first, seeded examples (`*_demo`) after.
    if (!sort) return nameKey ? examplesLast(filteredRows, (r) => getPath(r, nameKey)) : filteredRows;
    const { key, dir } = sort;
    const mul = dir === "asc" ? 1 : -1;
    // A column may declare `order:` — the TRUE low→high sequence of a
    // categorical value (Easy < Easy-Medium < Medium < Medium-Hard < Hard).
    // Without it those sort lexicographically, which puts Hard before Medium
    // and makes the header arrow lie. Values not in the list rank last, in
    // both directions, so unknowns never jump to the top on a desc click.
    const orderList: string[] = (JSON.parse(orderSig) as [string, unknown[] | null][])
      .find(([k]) => k === key)?.[1]?.map((v) => String(v)) ?? [];
    const rank = (v: unknown) => {
      const i = orderList.indexOf(String(v ?? ""));
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...filteredRows].sort((a, b) => {
      // getPath, not a[key]: a column key may address a nested field
      // (fields.difficulty), and sorting must read the same value the
      // cell renders or the arrow lies about the order.
      const av = getPath(a, key), bv = getPath(b, key);
      if (orderList.length) {
        const ar = rank(av), br = rank(bv);
        if (ar === br) return 0;
        if (ar === Number.MAX_SAFE_INTEGER) return 1;
        if (br === Number.MAX_SAFE_INTEGER) return -1;
        return (ar - br) * mul;
      }
      const an = Number(av), bn = Number(bv);
      if (isFinite(an) && isFinite(bn) && av !== "" && bv !== "") return (an - bn) * mul;
      return String(av ?? "").localeCompare(String(bv ?? "")) * mul;
    });
  }, [filteredRows, sort, orderSig, nameKey]);

  if (pending) return <PendingLine token={pending} />;
  if (loading) return <Loading />;
  if (error) return <ErrLine msg={error} />;

  // Rendered above the table whenever `search_keys` is present. Absent it this
  // is null and the widget behaves exactly as before.
  // Always rendered when rules hid something — the count is the honesty: the
  // reader can see that rows exist and choose to look at them.
  // "36 strategies · Show 30 hidden": the whole count, then a button that
  // says what it does (it was a bare "30 hidden").
  const hiddenToggle = hiddenRows.length ? (
    <span className="inline-flex items-center gap-1.5 text-micro text-ink-600 shrink-0">
      <span className="tabular-nums">{tableCountLine(rowArr.length, rowNoun(body.path))}</span>
      <span aria-hidden>·</span>
      <button
        type="button"
        onClick={() => setShowHidden((v) => !v)}
        aria-pressed={showHidden}
        className="text-ink-700 hover:text-ink-900 underline decoration-dotted underline-offset-2"
        title={HIDDEN_ROWS_WHY}
      >
        {hiddenToggleLabel(hiddenRows.length, showHidden)}
      </button>
    </span>
  ) : null;

  const searchBox = searchable ? (
    <div className="flex flex-wrap items-center gap-2">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={String(body.search_placeholder ?? "Filter…")}
        aria-label={String(body.search_placeholder ?? "Filter rows")}
        className="w-full sm:w-72 px-2.5 py-1 text-caption rounded-md border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
      />
      {query.trim() !== "" && (
        <span className="text-micro text-ink-600 tabular-nums shrink-0">
          {filteredRows.length} of {rowArr.length}
        </span>
      )}
      {hiddenToggle}
    </div>
  ) : hiddenToggle ? (
    // No search box on this table, but rows are hidden — the count still has
    // to be reachable, so render the toggle on its own.
    <div className="flex items-center gap-2">{hiddenToggle}</div>
  ) : null;

  const tableActions = (body.actions as ActionDef[] | undefined)?.filter((a) => a && a.label) ?? [];
  const rowActions = (body.row_actions as ActionDef[] | undefined)?.filter((a) => a && a.label) ?? [];
  const selectMax = Math.max(0, Math.floor(Number(body.selectable) || 0));
  const rowKeyField = typeof body.row_key === "string" && body.row_key
    ? body.row_key
    : ["id", "strategy_id", "key", "name"].find((k) => rowArr.some((r) => r?.[k] != null && r[k] !== "")) ?? "";
  const rowKeyOf = (r: Record<string, unknown>) => (rowKeyField ? String(getPath(r, rowKeyField) ?? "") : "");
  const selectedRows = selected
    .map((k) => rowArr.find((r) => rowKeyOf(r) === k))
    .filter((r): r is Record<string, unknown> => !!r);
  const toggleSelected = (k: string) =>
    setSelected((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : cur.length >= selectMax ? cur : [...cur, k]));
  const selectOn = selectMax > 0 && !!rowKeyField;
  const panels = <AwaitPanels scope={scope} />;
  const actionBar = (
    <ActionBar actions={tableActions} onDone={refetch} scope={scope}
      selection={selectOn ? selectedRows : undefined} minSelected={selectMax} />
  );

  if (rowArr.length === 0) {
    // Still show table-level actions (e.g. an admin "Reset all") even with no
    // rows, so the control isn't hidden just because the board is empty.
    //
    // Prefer the surface author's own `empty:` copy. This used to be a
    // hardcoded "No rows." that ignored `body.empty` entirely, so every author
    // who wrote a next action for an empty table — "No strategies yet. Deploy
    // one below and it appears here…" — had it silently dropped, in every app,
    // and a new user's first view of a surface was two words that tell them
    // nothing about what to do.
    const authored =
      typeof body.empty === "string" && body.empty.trim() ? body.empty.trim() : null;
    const unavailable = unavailableReason(data, body);
    const empty = unavailable ? (
      <div className="text-caption text-ember-700" role="status" title={unavailable}>
        Couldn&apos;t load this right now, so this may not be empty. Try again in a moment.
      </div>
    ) : (
      <div className="text-caption text-ink-600">{authored ?? "No rows."}</div>
    );
    if (!tableActions.length) return <>{empty}{panels}</>;
    return (
      <div className="space-y-2">
        {actionBar}
        {empty}
        {panels}
      </div>
    );
  }

  const columns: ColDef[] = cols.length ? cols : Object.keys(rowArr[0]).map((k) => ({ key: k, label: k }));
  const tableSortable = body.sortable === true;
  // A declared `order:` IS a statement that the column sorts — that is the only
  // reason to spell out a sequence. Without this the ordering code was
  // unreachable: sorting is off unless opted into, so the header click did
  // nothing and the page's own "sort by difficulty" instruction was a promise
  // the table never kept.
  const isSortable = (c: ColDef) => tableSortable || c.sortable === true || Array.isArray(c.order);
  const toggleSort = (key: string) =>
    setSort((prev) =>
      !prev || prev.key !== key ? { key, dir: "desc" } : prev.dir === "desc" ? { key, dir: "asc" } : null);

  const rowHrefTemplate = typeof body.row_href === "string" ? body.row_href : null;
  const rowHref = rowHrefTemplate
    ? (row: Record<string, unknown>) => {
        const h = rowHrefTemplate.replace(/\{([^}]+)\}/g, (_, k) => String(row[k] ?? ""));
        // Drop hrefs left with empty interpolations (missing field) so we don't
        // render a dead link to a partial path.
        return /\{|\}/.test(h) || h.trim() === "" ? "" : h;
      }
    : null;
  // Navigate the WHOLE row (not just the first cell) — matches the native
  // dashboard pages where clicking anywhere on a row drilled in.
  const goHref = (href: string) => {
    if (!href) return;
    if (isExternalHref(href)) window.open(href, "_blank", "noopener,noreferrer");
    else navigate(href);
  };
  const renderHrefCell = (href: string, content: ReactNode) =>
    isExternalHref(href)
      ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-gold-700 hover:underline" onClick={(e) => e.stopPropagation()}>{content}</a>
      : <Link to={href} className="text-gold-700 hover:underline" onClick={(e) => e.stopPropagation()}>{content}</Link>;

  // Card-grid view (no sorting/row-actions — those are table-view affordances)
  if (body.view === "cards") {
    const titleCol = columns[0];
    const badgeCol = columns.find((c) => c.type === "badge");
    const statCols = columns.filter((c) => c !== titleCol && c !== badgeCol);
    return (
      <div className="space-y-2">
        {tableActions.length > 0 && actionBar}
        {searchBox}
        {sortedRows.length === 0 && (
          <div className="text-caption text-ink-600">{filteredEmptyText(query, body, showHidden ? 0 : hiddenRows.length)}</div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {sortedRows.slice(0, 60).map((row, i) => {
            const href = rowHref ? rowHref(row) : "";
            const title = isNameColumn(titleCol) ? <NameCell row={row} value={resolveCell(row, titleCol)} /> : String(row[titleCol.key] ?? "");
            return (
              <div key={i} onClick={href ? () => goHref(href) : undefined}
                className={"rounded-lg border border-ink-200 bg-card p-3 hover:border-ink-300 hover:shadow-sm transition-all" + (href ? " cursor-pointer" : "")}>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="font-medium text-meta text-ink-900 leading-snug">
                    {href ? renderHrefCell(href, title) : title}
                  </div>
                  {badgeCol && <StatusBadge value={String(row[badgeCol.key] ?? "")} />}
                </div>
                <div className="space-y-1">
                  {statCols.map((c) => (
                    <div key={c.key} className="flex justify-between text-caption">
                      <span className="text-ink-600">{c.label ?? c.key}</span>
                      <span className="font-medium text-ink-700">{formatCell(resolveCell(row, c), c.type)}</span>
                    </div>
                  ))}
                </div>
                {rowActions.length > 0 && (
                  <div className="flex gap-1.5 mt-2 pt-2 border-t border-ink-100">
                    <RowActions actions={rowActions} row={row} onDone={refetch} scope={scope} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {panels}
      </div>
    );
  }

  // Standard table view
  const sortIcon = (key: string) =>
    !sort || sort.key !== key ? "↕" : sort.dir === "desc" ? "↓" : "↑";
  return (
    <div className="space-y-2">
      {tableActions.length > 0 && (
        <div className="flex items-center gap-2">
          {tableActions.length > 0 && actionBar}
          {/* No "Live" badge: refreshing quietly is the expected default. */}
        </div>
      )}
      {searchBox}
      {sortedRows.length === 0 ? (
        <div className="text-caption text-ink-600">{filteredEmptyText(query, body, showHidden ? 0 : hiddenRows.length)}</div>
      ) : (
      <div className="overflow-x-auto rounded-lg border border-ink-200">
        <table className="min-w-full text-caption border-collapse">
          <thead className="bg-ink-50 border-b border-ink-200">
            <tr>
              {selectOn && (
                <th className="w-8 px-2 py-1.5" title={`Check up to ${selectMax} to compare`}>
                  <span className="sr-only">Select</span>
                </th>
              )}
              {columns.map((c) => {
                const sortable = isSortable(c);
                return (
                  <th key={c.key}
                    onClick={sortable ? () => toggleSort(c.key) : undefined}
                    className={cn("px-2.5 py-1.5 text-left font-semibold text-ink-700 whitespace-nowrap", sortable && "cursor-pointer select-none hover:text-ink-900")}>
                    <span className="inline-flex items-center gap-1">
                      {c.label ?? c.key}
                      {sortable && <span className={cn("text-nano", sort?.key === c.key ? "text-gold-600" : "text-ink-600")}>{sortIcon(c.key)}</span>}
                    </span>
                  </th>
                );
              })}
              {/* Pinned to the right edge: a wide table (the strategy detail's
                  registration table at 1500px) scrolled its actions off-screen,
                  so the only controls on the row were the ones you could not see. */}
              {rowActions.length > 0 && <th className="sticky right-0 z-[1] bg-ink-50 px-2.5 py-1.5 text-right font-semibold text-ink-700 shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.15)]">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {sortedRows.slice(0, 200).map((row, i) => {
              const href = rowHref ? rowHref(row) : "";
              const trCls = "group border-b border-ink-100 last:border-b-0" + (href ? " hover:bg-ink-50 cursor-pointer" : "");
              return (
                <tr key={i} className={trCls} onClick={href ? () => goHref(href) : undefined}>
                  {selectOn && (() => {
                    const k = rowKeyOf(row);
                    const on = !!k && selected.includes(k);
                    const full = !on && selected.length >= selectMax;
                    return (
                      <td className="w-8 px-2 py-1.5 align-top" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!k || full}
                          onChange={() => k && toggleSelected(k)}
                          aria-label={`Select ${String(row.name ?? k)}`}
                          title={full ? `At most ${selectMax} — uncheck one first` : undefined}
                          className="h-3.5 w-3.5 accent-gold-600 cursor-pointer disabled:cursor-not-allowed"
                        />
                      </td>
                    );
                  })()}
                  {columns.map((c, ci) => {
                    const cellValue = resolveCell(row, c);
                    const shown = c.key === nameKey ? <NameCell row={row} value={cellValue} /> : formatCell(cellValue, c.type);
                    const cell = <>{href && ci === 0 ? renderHrefCell(href, shown) : shown}</>;
                    // `truncate` silently clips at 260px with no way to read the
                    // rest — fine for an id, lossy for a column whose whole value
                    // is a sentence (a not-presentable backtest's reason). Hover
                    // shows the untruncated text.
                    const full = cellValue === null || cellValue === undefined || typeof cellValue === "object" ? undefined
                      : c.type === "datetime" ? whenFull(cellValue) : String(cellValue);
                    return <td key={c.key} title={full} className="px-2.5 py-1.5 text-ink-700 align-top max-w-[260px] truncate">{cell}</td>;
                  })}
                  {rowActions.length > 0 && (
                    // The buttons WRAP rather than forcing one line. Five of them
                    // (quant-research's strategies: Backtest … Discuss) made the
                    // table wider than the card, and this sticky cell then sat on
                    // top of the last data columns — "Compiled" read "Compi" and
                    // "Updated" vanished at 1500px. Wrapping only kicks in when the
                    // row would otherwise overflow; a narrow table keeps one line.
                    <td className={cn("sticky right-0 z-[1] bg-card px-2.5 py-1.5 text-right align-top shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.15)]", href && "group-hover:bg-ink-50")}>
                      <span className="inline-flex flex-nowrap gap-1.5 justify-end" onClick={(e) => e.stopPropagation()}>
                        <RowActions actions={rowActions} row={row} onDone={refetch} scope={scope} />
                      </span>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      {panels}
    </div>
  );
}

// Table-level action row (e.g. an admin "Reset all"). Buttons self-hide by gate.
function ActionBar({ actions, onDone, scope, selection, minSelected }: {
  actions: ActionDef[]; onDone?: () => void; scope?: string;
  selection?: Record<string, unknown>[]; minSelected?: number;
}) {
  const role = useContext(AuthContext)?.user?.role ?? "user";
  // A selection action ("Compare") appears once a row is checked — a disabled
  // "Compare (0/2)" sat above every strategies table explaining a checkbox
  // column nobody had touched yet.
  const visible = actions.filter((a) => roleAllows(role, a.gate) && (!a.uses_selection || (selection?.length ?? 0) > 0));
  if (!visible.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {visible.map((a, i) => (
        <ActionButton key={i} a={a} onDone={onDone} scope={scope}
          selection={a.uses_selection ? selection ?? [] : undefined} minSelected={minSelected} />
      ))}
    </div>
  );
}

function LumidChart({ body }: { body: Body }) {
  const { data, loading, error, pending } = useSource(body.source as string | undefined);
  if (pending) return <PendingLine token={pending} />;
  if (loading) return <Loading />;
  if (error) return <ErrLine msg={error} />;
  const rawRows = getPath(data, body.path as string | undefined);
  // Same author-copy rule as the table above: `empty:` wins over the default.
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    const authored =
      typeof body.empty === "string" && body.empty.trim() ? body.empty.trim() : null;
    return <div className="text-caption text-ink-600">{authored ?? "No data."}</div>;
  }
  // Support both legacy (x/y) and new (x_key/y_key) names.
  const xKey = (body.x_key as string) ?? (body.x as string) ?? "x";
  const yKey = (body.y_key as string) ?? (body.y as string);
  const seriesKey = body.series_key as string | undefined;
  const kind = (body.kind as string) ?? (body.type as string) ?? "line";
  const height = Number(body.height) || 240;
  // Lumen categorical series. The old list had gold twice (two series, one colour).
  const palette = chart;

  let chartData: object[];
  let ys: string[];

  if (seriesKey && yKey) {
    // Pivot flat [{x, yKey, seriesKey}] rows into wide [{x, SeriesA: v, SeriesB: v}] format.
    const typedRows = rawRows as Record<string, unknown>[];
    const seriesNames = [...new Set(typedRows.map((r) => String(r[seriesKey] ?? "")))];
    const byX = new Map<unknown, Record<string, unknown>>();
    for (const row of typedRows) {
      const xVal = row[xKey];
      if (!byX.has(xVal)) byX.set(xVal, { [xKey]: xVal });
      byX.get(xVal)![String(row[seriesKey] ?? "")] = row[yKey];
    }
    chartData = [...byX.values()];
    ys = seriesNames;
  } else {
    chartData = rawRows as object[];
    ys = Array.isArray(body.y) ? (body.y as string[]) : [yKey ?? "y"];
  }

  return (
    <ResponsiveContainer width="100%" height={height}>
      {kind === "bar" ? (
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke={ink["100"]} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip />
          {ys.map((k, i) => <Bar key={k} dataKey={k} fill={palette[i % palette.length]} />)}
        </BarChart>
      ) : (
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke={ink["100"]} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip />
          {ys.map((k, i) => <Line key={k} type="monotone" dataKey={k} stroke={palette[i % palette.length]} dot={false} />)}
        </LineChart>
      )}
    </ResponsiveContainer>
  );
}

function LumidList({ body }: { body: Body }) {
  const { data, loading, error, pending } = useSource(body.source as string | undefined);
  if (pending) return <PendingLine token={pending} />;
  if (loading) return <Loading />;
  if (error) return <ErrLine msg={error} />;
  const items = getPath(data, body.path as string | undefined);
  if (!Array.isArray(items) || items.length === 0) return <div className="text-caption text-ink-600">Empty.</div>;
  const tk = (body.title_key as string) ?? "title";
  const sk = body.subtitle_key as string | undefined;
  return (
    <ul className="space-y-2">
      {(items as Record<string, unknown>[]).slice(0, 100).map((it, i) => (
        <li key={i} className="rounded-lg border border-ink-200 px-3 py-2">
          <div className="text-meta font-medium text-ink-800">{String(it[tk] ?? "")}</div>
          {sk ? <div className="text-caption text-ink-600">{String(it[sk] ?? "")}</div> : null}
        </li>
      ))}
    </ul>
  );
}

// lumid:code — one TEXT field of a source, shown read-only as code.
//
//   ```lumid:code
//   title: Source
//   source: me://strategies/{strategy_id}
//   path: source            # required: the field to show
//   language: lqts          # optional, a label only (no highlighting)
//   empty: No source recorded for this strategy.
//   ```
//
// Only a string (or number) at `path` is rendered. An object or array there
// is NOT dumped as JSON — this widget exists to show a program body, and a
// whole response object is exactly what must never land on screen by
// accident (a strategy's raw spec carries a credential). Long lines wrap;
// Copy puts the exact text on the clipboard.
function LumidCode({ body }: { body: Body }) {
  const { data, loading, error, pending } = useSource(body.source as string | undefined);
  const [copied, setCopied] = useState(false);
  if (pending) return <PendingLine token={pending} />;
  if (loading) return <Loading />;
  if (error) return <ErrLine msg={error} />;
  const path = typeof body.path === "string" ? body.path : "";
  const v = path ? getPath(data, path) : typeof data === "string" ? data : undefined;
  const text = typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
  const emptyText = typeof body.empty === "string" && body.empty.trim() ? body.empty.trim() : "Nothing to show.";
  if (!text.trim()) {
    const why = v != null && typeof v === "object"
      ? " (the field is not text, so it is not shown)"
      : !path ? " (this block needs a `path:`)" : "";
    return <div className="text-caption text-ink-600">{emptyText}{why}</div>;
  }
  const lang = typeof body.language === "string" ? body.language : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy — select the text instead.");
    }
  };
  return (
    <div className="relative rounded-md border border-ink-200 bg-ink-50">
      <div className="flex items-center justify-between px-2.5 py-1 border-b border-ink-200 text-micro text-ink-600">
        <span className="font-mono">{lang}</span>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy to clipboard"
          className="inline-flex items-center rounded border border-ink-200 bg-card px-2 py-0.5 text-micro text-ink-600 hover:bg-ink-100 min-h-[24px]"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="m-0 max-h-[480px] overflow-auto p-3 text-caption leading-relaxed font-mono text-ink-800 whitespace-pre-wrap break-words">
        <code>{text}</code>
      </pre>
    </div>
  );
}

function LumidAction({ body }: { body: Body }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const label = String(body.label ?? "Run");
  const onClick = async () => {
    const intent = String(body.intent ?? "open");
    try {
      setBusy(true);
      if (intent === "open" && typeof body.to === "string") {
        // Same-origin paths only — app-authored surfaces can't open arbitrary
        // external URLs (no open-redirect / phishing via a surface button).
        if (body.to.startsWith("/") && !body.to.startsWith("//")) navigate(body.to);
        else toast.error("Only in-app links are allowed");
      } else if (intent === "run_loop" && body.app && body.loop) {
        const q = await me.runLoopNow(String(body.app), String(body.loop), (body.args as Record<string, unknown>) ?? undefined);
        toast.success(`Triggered ${body.loop}`);
        void reportDispatchFailure(String(q?.job_id ?? ""), String(body.loop));
      } else if (intent === "install_app" && body.app) {
        await me.installApp(String(body.app));
        toast.success(`Installing ${body.app}…`);
      } else {
        toast.error("Unsupported action");
      }
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-1.5 rounded-lg bg-gold-700 px-3 py-1.5 text-meta font-medium text-white hover:bg-gold-800 disabled:opacity-50"
    >
      {busy ? "Working…" : label}
    </button>
  );
}

// lumid:native — explicitly embed a first-party interactive component by key.
// The key resolves against native-registry.ts (same allowlist as before).
// Third-party apps can declare this directive in their markdown, but the key
// only resolves if it exists in the compiled registry — no code injection.
//
//   ```lumid:native
//   key: lumid-gpu-rentals
//   title: GPU Rental Manager      # optional — any keys besides `key` are
//   hide_header: true              # passed to the component as `config`.
//   ```
//
// Everything in the block except `key` is forwarded to the component as a
// `config` prop, so a single native embed is configurable (titles, defaults,
// which panels to show) rather than one opaque entry.
function LumidNative({ body }: { body: Body }) {
  const key = String(body.key ?? "");
  // App-level config (xpcloud `config:`, edited via the Config button) provides
  // the defaults; explicit keys in the directive body override. So an app like
  // the data explorer is configured in Config, not by editing markdown.
  const appConfig = useContext(SurfaceAppConfigContext);
  const config: Record<string, unknown> = { ...appConfig, ...(body as Record<string, unknown>) };
  delete config.key;
  // Lazy-load the registry to avoid a circular import cycle at module init.
  const [Component, setComponent] = useState<React.ComponentType<{ config?: Record<string, unknown> }> | null | "loading">("loading");
  useEffect(() => {
    import("./native-registry").then((m) => {
      setComponent(() => m.resolveNativeSurface(key) ?? null);
    });
  }, [key]);
  if (Component === "loading") return <Loading />;
  if (!Component) return <ErrLine msg={`Unknown native component: ${key}`} />;
  return (
    <Suspense fallback={<Loading />}>
      <Component config={config} />
    </Suspense>
  );
}

// lumid:tabs — tab container. Each tab has a label and an array of blocks,
// where each block is any directive config ({type, source, columns, ...}).
// Tabs themselves don't fetch — they just switch which blocks are rendered.
//
//   ```lumid:tabs
//   tabs:
//     - label: Gainers
//       blocks:
//         - type: chart
//           source: findata://market-movers?kind=gainer
//           path: data
//           x: symbol
//           y: changes_percentage
//         - type: table
//           source: findata://market-movers?kind=gainer
//           path: data
//           columns: [{key: symbol, label: Symbol}, ...]
//     - label: Losers
//       blocks:
//         - type: table
//           source: findata://market-movers?kind=loser
//           ...
//   ```
function LumidTabs({ body }: { body: Body }) {
  const tabs = (body.tabs as Array<{ label: string; blocks: Body[] }> | undefined) ?? [];
  const [active, setActive] = useState(0);
  if (!tabs.length) return <ErrLine msg="lumid:tabs: tabs list is empty" />;
  const cur = tabs[Math.min(active, tabs.length - 1)];
  return (
    <div>
      <div className="flex items-center gap-0.5 border-b border-ink-200 mb-3 -mx-3 px-3">
        {tabs.map((t, i) => (
          <button
            key={i}
            onClick={() => setActive(i)}
            className={[
              "px-3 py-1.5 text-sm border-b-2 -mb-px transition-colors whitespace-nowrap",
              active === i
                ? "border-ink-800 text-ink-900 font-medium"
                : "border-transparent text-ink-600 hover:text-ink-700",
            ].join(" ")}
          >
            {t.label}
          </button>
        ))}
      </div>
      {(cur.blocks ?? []).map((block, i) => {
        const type = String((block as Body).type ?? "");
        const Widget = WIDGETS[type];
        if (!Widget) return <ErrLine key={i} msg={`Unknown block type: ${type}`} />;
        return <Widget key={i} body={block as Body} />;
      })}
    </div>
  );
}

// lumid:search-table — a table with an inline search input that drives the
// source URL. The source_template must contain {query} which is replaced
// with the (URL-encoded) current search term.
//
//   ```lumid:search-table
//   source_template: "findata://kols/tweets/search?q={query}&limit=50"
//   default_query: "markets"
//   placeholder: "Search tweets…"
//   columns:
//     - key: kol_username
//       label: Handle
//     - key: text
//       label: Tweet
//   ```
function LumidSearchTable({ body }: { body: Body }) {
  const [query, setQuery] = useState(String(body.default_query ?? ""));
  const [committed, setCommitted] = useState(query);
  const template = String(body.source_template ?? "");
  const source = template.replace("{query}", encodeURIComponent(committed));
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Enter") setCommitted(query); };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
          placeholder={String(body.placeholder ?? "Search…")}
          className="flex-1 px-3 py-1.5 text-sm rounded-lg border border-ink-200 bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
        />
        <button
          onClick={() => setCommitted(query)}
          className="px-3 py-1.5 text-sm rounded-lg bg-ink-900 text-white hover:bg-ink-700 transition-colors"
        >
          Search
        </button>
      </div>
      {source && <LumidTable body={{ ...body, source }} />}
    </div>
  );
}

// ── dispatcher ───────────────────────────────────────────────────────────

// lumid:form — a parameter form that submits to an ALLOWLISTED backend action.
// The block names an `action` KEY (validated server-side against the allowlist
// in me_form_action.go) plus `fields`. It never references a raw URL, so a
// generated page can only trigger reviewed, scope-checked backend actions.
//
//   ```lumid:form
//   action: gpu_rental.create
//   submit_label: Create rental
//   fields:
//     - { key: gpu, label: GPU count, type: number, default: 1 }
//     - { key: mode, label: Access mode, type: select, options: [proxy, direct, forward], default: proxy }
//   ```
type FormField = {
  key: string; label?: string; type?: string;
  options?: string[]; default?: unknown; placeholder?: string; required?: boolean;
  group?: string;        // optional group heading (clusters related fields)
  full_width?: boolean;  // span all columns even in a multi-column grid
  // Dynamic select options from an ALLOWLISTED feed (never a free URL).
  // "pats://<audience>" (flowmesh | lumilake) — the user's own PATs as
  // run-as profiles (ids + names only; values are hashed, unrecoverable).
  options_source?: string;
  // advanced: true folds the field into a collapsed "Advanced" disclosure
  // at the end of the form — defaults stay in force when untouched.
  advanced?: boolean;
};

type SelectOption = { value: string; label: string };

// Allowlisted dynamic option feeds for lumid:form selects.
async function loadFieldOptions(source: string): Promise<SelectOption[]> {
  if (source.startsWith("pats://")) {
    const r = await apiClient.get("/api/v1/identity/personal-access-tokens?limit=100");
    // The identity API returns { id, name, token_prefix, status, revoked_at, … }.
    // Earlier code read `prefix` (always undefined) so every PAT showed as a
    // UUID shard; use token_prefix and prefer the explicit `status` flag.
    const rows = (r.data?.data?.tokens ?? []) as Array<{ id: string; name?: string; token_prefix?: string; status?: string; revoked_at?: number | string | null }>;
    return [
      { value: "session", label: "This session — full access, expires in minutes (recommended)" },
      ...rows
        .filter((t) => (t.status ? t.status === "active" : !t.revoked_at))
        .map((t) => ({ value: t.id, label: `PAT · ${t.name || t.token_prefix || t.id.slice(0, 8)}` })),
    ];
  }
  return [];
}

// One field's input + label — shared by grouped/columned rendering.
function FormFieldInput({ f, vals, setVals }: {
  f: FormField; vals: Record<string, unknown>; setVals: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
}) {
  const isWide = f.full_width || f.type === "textarea";
  // Associate the label with its control (htmlFor/id) so clicking the label
  // focuses the field and screen readers pair them. useId keeps ids unique
  // even when two forms on the same surface share a field key.
  const fid = useId();
  // Dynamic options (options_source) load once; static options render as-is.
  const [dynOptions, setDynOptions] = useState<SelectOption[] | null>(null);
  useEffect(() => {
    if (!f.options_source) return;
    let live = true;
    loadFieldOptions(f.options_source)
      .then((o) => { if (live) setDynOptions(o); })
      .catch(() => { if (live) setDynOptions([]); });
    return () => { live = false; };
  }, [f.options_source]);
  const selectOptions: SelectOption[] | null =
    f.type === "select"
      ? f.options_source
        ? dynOptions
        : Array.isArray(f.options) ? f.options.map((o) => ({ value: o, label: o })) : null
      : null;
  return (
    <div className={cn("flex flex-col gap-1", isWide && "sm:col-span-full")}>
      <label htmlFor={fid} className="text-caption font-medium text-ink-700">{f.label ?? f.key}</label>
      {f.type === "select" && (selectOptions || f.options_source) ? (
        <select
          id={fid}
          value={String(vals[f.key] ?? "")}
          onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
          className="rounded-md border border-ink-200 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
        >
          {(selectOptions ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : f.type === "textarea" ? (
        <textarea
          id={fid}
          value={String(vals[f.key] ?? "")}
          placeholder={f.placeholder}
          // `required` was set on <input> only, so a required code box (e.g. a
          // strategy body) submitted empty; 8 rows because it holds code.
          required={f.required}
          rows={8}
          onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
          className="rounded-md border border-ink-200 px-2.5 py-1.5 text-sm font-mono resize-y min-h-[60px] focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
        />
      ) : (
        <input
          id={fid}
          type={f.type === "number" ? "number" : f.type === "password" ? "password" : "text"}
          value={String(vals[f.key] ?? "")}
          placeholder={f.placeholder}
          required={f.required}
          onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
          className="rounded-md border border-ink-200 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400"
        />
      )}
    </div>
  );
}

// Coerce a form value to the type its field declares (numbers as numbers so
// QA endpoints that expect numeric competition_id / quantity don't 400).
function coerceValues(fields: FormField[], vals: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = vals[f.key];
    out[f.key] = f.type === "number" && v !== "" && v != null ? Number(v) : v;
  }
  return out;
}

function LumidForm({ body }: { body: Body }) {
  const action = String(body.action ?? "");
  // submit_qa: a QuantArena path (e.g. /api/v1/competitions/28/join) the form
  // POSTs to client-side via the QA apiClient (session-bearer auth). This is
  // the write counterpart to the qa:// read sources — a generated surface can
  // trigger a real QA write without a per-app server allowlist entry, because
  // QA enforces auth + scope + role on its own endpoints.
  const submitQa = typeof body.submit_qa === "string" ? body.submit_qa : "";
  // loop: run one of the caller's OWN xpio loops with the form's field values as
  // args. The third submit path, and the one that closes a real gap: `action`
  // collects input but can only reach the three keys in identity's formActions
  // allowlist, while `lumid:action intent=run_loop` reaches any loop but renders
  // a bare button with NO fields — its `args` are forwarded verbatim, so a spec
  // written as `args: {strategy: "{strategy}"}` sent the literal 10-character
  // string `{strategy}` and reported success. Every app needing input->verb was
  // choosing between a 403 and silent garbage.
  //
  // No server allowlist is needed because MeLoopRunNow is already scoped to the
  // authenticated caller and their own app: this cannot reach another tenant's
  // loop, and adding a verb stays an app-side edit rather than a Go change.
  const submitLoop = typeof body.loop === "string" ? body.loop : "";
  const submitApp = typeof body.app === "string" ? body.app : "";
  // Same source ActionButton uses (:app in /studio/a/:app/:surface), so a spec
  // on its own page writes `loop:` alone and the app is inferred.
  const appFromRoute = useRouteParams().app;
  const submitMethod = String(body.submit_method ?? "POST").toUpperCase();
  const navigate = useNavigate();
  const redirectTo = typeof body.redirect_to === "string" ? body.redirect_to : "";
  const fields: FormField[] = Array.isArray(body.fields) ? (body.fields as FormField[]) : [];
  const submitLabel = String(body.submit_label ?? "Submit");
  const cols = Math.max(1, Math.min(3, Number(body.field_columns) || 1));
  const gridCls = cols === 3 ? "sm:grid-cols-3" : cols === 2 ? "sm:grid-cols-2" : "grid-cols-1";
  // Cluster fields into ordered groups (first-seen order; ungrouped = "").
  // advanced:true fields collect separately into one collapsed disclosure.
  const groups: { name: string; fields: FormField[] }[] = [];
  const advanced: FormField[] = [];
  for (const f of fields) {
    if (f.advanced) { advanced.push(f); continue; }
    const g = f.group || "";
    let bucket = groups.find((x) => x.name === g);
    if (!bucket) { bucket = { name: g, fields: [] }; groups.push(bucket); }
    bucket.fields.push(f);
  }
  const [vals, setVals] = useState<Record<string, unknown>>(() => {
    const init: Record<string, unknown> = {};
    for (const f of fields) if (f && f.key) init[f.key] = f.default ?? "";
    return init;
  });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  if (!action && !submitQa && !submitLoop)
    return <ErrLine msg="lumid:form needs `action`, `submit_qa`, or `loop`" />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const startedAt = performance.now();
    setBusy(true); setResult(null);
    try {
      if (submitQa) {
        // A submit path still holding `{token}` means the surface was opened
        // without its route context — refuse with a hint, not a server 404.
        const tok = submitQa.match(/\{(\w+)\}/);
        if (tok) throw new Error(`This form needs a ${tok[1]} — open the page from its parent list first.`);
        // Client-side QuantArena write via the shared apiClient (session-bearer).
        const { default: apiClient } = await import("@/quantarena/api/client");
        const payload = coerceValues(fields, vals);
        if (submitMethod === "DELETE") await apiClient.delete(submitQa);
        else await apiClient.post(submitQa, payload);
        setResult({ ok: true, msg: String(body.success_message ?? "Done.") });
        if (redirectTo) setTimeout(() => navigate(redirectTo), 600);
      } else if (submitLoop) {
        // Coerced like submit_qa, so a `type: number` field arrives as a number
        // rather than a string the command has to parse.
        const args = coerceValues(fields, vals);
        // The app defaults to the surface's own app, which is what a spec
        // author means by `loop:` on their own page. `app:` stays overridable
        // for the rare cross-app case.
        const appName = submitApp || appFromRoute;
        if (!appName) throw new Error("this form needs an `app` — it could not infer one from the surface");
        const queuedRun = await me.runLoopNow(appName, submitLoop, args);
        // The queued cycle can still fail to dispatch; surface that rather than
        // leaving the "queued" toast as the last word. See reportDispatchFailure.
        void reportDispatchFailure(String(queuedRun?.job_id ?? ""), submitLoop);
        // "Queued", never "Done": runLoopNow enqueues a cycle and returns. The
        // result lands in the app's run history, and a form that claimed
        // success here would be asserting an outcome it has not seen. This is
        // the same distinction the mailbox draws between 200-queued and the
        // later ack, and collapsing it is how "it said it worked" happens.
        setResult({ ok: true, msg: String(body.success_message ?? `Queued ${submitLoop}.`) });
        // The loop NAME, never the field values — those are the user's own
        // content and the run record already carries what was submitted.
        recordInteraction({ app: appName, action: "form_submit", widget: "form",
                            target: submitLoop, ok: true,
                            duration_ms: Math.round(performance.now() - startedAt) });
        if (redirectTo) setTimeout(() => navigate(redirectTo), 600);
      } else {
        // Cookie only, like app-data above: a runmesh-audience bearer is a 401 here.
        const r = await fetch(`${ME_BASE}/api/v1/me/form-action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ action, values: vals }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || (j.ret_code !== undefined && j.ret_code !== 0)) {
          throw new Error(j.message || `HTTP ${r.status}`);
        }
        setResult({ ok: true, msg: "Submitted." });
      }
    } catch (err) {
      const m = (err as { message?: string })?.message ?? String(err);
      setResult({ ok: false, msg: m });
      // Record the FAILURE too. A form that always fails and a form nobody
      // submits produce the same silence otherwise, and they need very
      // different responses. The error text is NOT sent — only that it failed.
      if (submitLoop) {
        recordInteraction({ app: submitApp || appFromRoute || "", action: "form_submit",
                            widget: "form", target: submitLoop, ok: false,
                            duration_ms: Math.round(performance.now() - startedAt) });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="my-3 rounded-lg border border-ink-200 bg-card p-4 space-y-4">
      {groups.map((g, gi) => (
        <div key={gi} className="space-y-2">
          {g.name && <div className="text-caption font-semibold text-ink-800 border-b border-ink-100 pb-1">{g.name}</div>}
          <div className={cn("grid gap-3", gridCls)}>
            {g.fields.map((f) => <FormFieldInput key={f.key} f={f} vals={vals} setVals={setVals} />)}
          </div>
        </div>
      ))}
      {advanced.length > 0 && (
        <details className="rounded-lg border border-ink-100 bg-ink-50/40 px-3 py-2">
          <summary className="text-caption font-medium text-ink-600 cursor-pointer select-none hover:text-ink-800 transition-colors">
            Advanced
          </summary>
          <div className={cn("grid gap-3 pt-3", gridCls)}>
            {advanced.map((f) => <FormFieldInput key={f.key} f={f} vals={vals} setVals={setVals} />)}
          </div>
        </details>
      )}
      {body.cost_estimate ? <CostEstimate cfg={body.cost_estimate as Record<string, unknown>} vals={vals} /> : null}
      <div className="flex items-center gap-2">
        <button
          type="submit" disabled={busy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-gradient-to-br from-gold-500 to-gold-600 text-white shadow-sm hover:from-gold-600 hover:to-gold-700 disabled:opacity-60 transition"
        >
          {busy ? "Submitting…" : submitLabel}
        </button>
        {result && (
          <span className={cn("text-caption", result.ok ? "text-gold-600" : "text-brick-600")}>{result.msg}</span>
        )}
      </div>
    </form>
  );
}

// CostEstimate — a live, flat-rate cost panel for a lumid:form. Rates come
// from the form's cost_estimate config (not hardcoded in the widget) and the
// estimate recomputes from the form's own field values. Faithfully reproduces
// the native wizard's cost card.
//   cost_estimate: { gpu_field, cpu_field, ttl_field, gpu_rate, cpu_rate }
function CostEstimate({ cfg, vals }: { cfg: Record<string, unknown>; vals: Record<string, unknown> }) {
  const num = (v: unknown) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const gpuRate = num(cfg.gpu_rate);
  const cpuRate = num(cfg.cpu_rate);
  const gpu = num(vals[String(cfg.gpu_field ?? "gpu")]);
  const cpu = num(vals[String(cfg.cpu_field ?? "cpu")]);
  const ttlMin = num(vals[String(cfg.ttl_field ?? "ttl_minutes")]) || 60;
  const perHr = gpu * gpuRate + cpu * cpuRate;
  const forRun = perHr * (ttlMin / 60);
  return (
    <div className="rounded-lg border border-ink-200 bg-ink-50/60 p-3 text-caption text-ink-600 space-y-1">
      <div className="font-medium text-ink-700">Cost estimate</div>
      <div className="text-micro text-ink-600 leading-snug">
        Flat-rate estimate before a worker is assigned. Actual cost is measured per-second against the worker's published rate; any difference settles into the ledger at teardown.
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-0.5 pt-1">
        <span>Rate (GPU): <span className="tabular-nums">${gpuRate.toFixed(2)}/hr each</span></span>
        <span>Rate (CPU): <span className="tabular-nums">${cpuRate.toFixed(2)}/hr each</span></span>
      </div>
      <div className="font-medium text-ink-800 tabular-nums">
        This rental: ${perHr.toFixed(2)}/hr · ~${forRun.toFixed(2)} for {ttlMin} min
      </div>
    </div>
  );
}

// lumid:columns — lay child widgets side by side in a responsive N-column grid
// (1 column on mobile). Each block is a normal widget {type, ...config}.
//   ```lumid:columns
//   columns: 2
//   blocks:
//     - { type: stat, source: me://gpu-rentals, path: count, label: "Active" }
//     - { type: table, source: me://gpu-rentals, path: rentals, columns: [...] }
//   ```
function LumidColumns({ body }: { body: Body }) {
  const n = Math.max(1, Math.min(4, Number(body.columns) || 2));
  const blocks = (body.blocks as Body[] | undefined) ?? [];
  if (!blocks.length) return <ErrLine msg="lumid:columns: blocks list is empty" />;
  const gridCls = n === 4 ? "lg:grid-cols-4" : n === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2";
  return (
    <div className={cn("grid grid-cols-1 gap-4 my-3 items-start", gridCls)}>
      {blocks.map((block, i) => {
        const type = String((block as Body).type ?? "");
        const Widget = WIDGETS[type];
        if (!Widget) return <ErrLine key={i} msg={`Unknown block type: ${type}`} />;
        return <div key={i} className="min-w-0"><Widget body={block as Body} /></div>;
      })}
    </div>
  );
}

// lumid:workflow — showcase the app's pipeline as a node canvas (D2).
// ```lumid:compute-workflow``` — the app's DECLARED compute DAG.
//
// Distinct from ```lumid:workflow``` directly above, and the distinction is the
// whole point: that one renders a LOOP DEFINITION (me.workflowDetail → steps[]
// / engine / skills_invoked) and overlays a cycle. This one renders the
// Lumilake-native `ops:` GRAPH the loop submits — a different object, with real
// edges, from workflows/<name>.yaml in the bundle.
//
// Until now that graph was viewable only from chat: LumilakeWorkflowCanvas
// mounts from StudioWorkflowPanel on a tool-call event, so a published DAG
// rendered only if a human happened to ask chat to optimize it.
//
//   ```lumid:compute-workflow
//   name: vla_curation   # optional when the app declares exactly one
//   app: vla-curation    # optional; defaults to the surface's app
//   ```
function LumidComputeWorkflow({ body }: { body: Body }) {
  const routeParams = useRouteParams();
  const app = String(body.app ?? routeParams.app ?? "");
  const want = String(body.name ?? "");
  const [yaml, setYaml] = useState<string | null>(null);
  const [err, setErr] = useState<string>("");
  // TYPED, not `any`. The wrong-import crash above type-checked cleanly only
  // because this was `ComponentType<any>`: both files default-export a
  // component, so `any` made two incompatible prop contracts interchangeable.
  // Naming the graph type means the next mistake is a compile error rather
  // than a blank app page.
  type GraphCanvas = React.ComponentType<{
    graph: import("@/workflow/model").WorkflowGraph;
    height?: string | number;
    className?: string;
  }>;
  const [Canvas, setCanvas] = useState<GraphCanvas | null>(null);
  const [parse, setParse] =
    useState<((y: string) => import("@/workflow/model").WorkflowGraph) | null>(null);

  useEffect(() => {
    // Lazy: surfaces without this directive never pay for xyflow.
    //
    // "@/workflow/WorkflowCanvas", NOT "@/components/workflow/WorkflowCanvas".
    // Two different components share that filename: this one is controlled and
    // takes a parsed `graph`, the other takes a LOOP DEFINITION and
    // dereferences `definition.steps`. Importing the wrong one handed it a
    // graph, left `definition` undefined, and crashed the whole app page with
    // "Cannot read properties of undefined (reading 'name')" — the surface did
    // not degrade, it took the page down. tsc did not catch it because both
    // default-export a component and the props were passed through `any`.
    import("@/workflow/WorkflowCanvas").then((m) => setCanvas(() => m.default));
    import("@/workflow/adapters/lumilake").then((m) => setParse(() => m.parseLumilake));
  }, []);

  useEffect(() => {
    if (!app) return;
    let live = true;
    resolveSource(`me://app-data?app=${encodeURIComponent(app)}&tool=workflows`)
      .then((d: any) => {
        if (!live) return;
        const list = (d?.workflows ?? []) as Array<{ name: string; yaml: string }>;
        if (!list.length) { setErr("this app declares no compute workflow"); return; }
        const hit = want ? list.find((w) => w.name === want) : list[0];
        if (!hit) { setErr(`no workflow named ${want}`); return; }
        setYaml(hit.yaml);
      })
      .catch((e) => { if (live) setErr(String(e?.message || e)); });
    return () => { live = false; };
  }, [app, want]);

  // An empty state, not an error box: most apps declare no compute DAG, and a
  // missing graph is ordinary rather than broken.
  if (err) return <div className="text-micro text-muted-foreground py-2">{err}</div>;
  if (!yaml || !Canvas || !parse) return <div className="text-micro text-muted-foreground py-2">Loading graph…</div>;
  let graph: any;
  try {
    graph = parse(yaml);
  } catch (e) {
    return <div className="text-micro text-muted-foreground py-2">graph unreadable: {String((e as Error)?.message || e)}</div>;
  }
  return (
    <div className="my-2 rounded border border-border overflow-hidden" style={{ height: 320 }}>
      <Canvas graph={graph} />
    </div>
  );
}


// Renders the loop's declared structure (read-only, compact); set
// `cycle: latest` to overlay the most recent run's per-step statuses.
//
//   ```lumid:workflow
//   loop: case_cycle
//   cycle: latest        # optional; omit for pure structure
//   app: mbb-ai          # optional; defaults to the surface's app
//   ```
function LumidWorkflow({ body }: { body: Body }) {
  const routeParams = useRouteParams();
  const app = String(body.app ?? routeParams.app ?? "");
  const loop = String(body.loop ?? "");
  const wantLatest = String(body.cycle ?? "") === "latest";
  const [def, setDef] = useState<import("@/api/me").LoopDefinition | null>(null);
  const [cycle, setCycle] = useState<import("@/api/me").MeCycleDetail | null>(null);
  const [Canvas, setCanvas] = useState<React.ComponentType<any> | null>(null);
  useEffect(() => {
    // Lazy-load the canvas (xyflow) so app surfaces without the
    // directive never pay for it.
    import("@/components/workflow/WorkflowCanvas").then((m) => setCanvas(() => m.default));
  }, []);
  useEffect(() => {
    if (!app || !loop) return;
    let live = true;
    import("@/api/me").then(({ me }) => {
      me.workflowDetail(`${app}:${loop}`)
        .then((r) => { if (live) setDef((r.definition || null) as any); })
        .catch(() => { /* hidden below */ });
      if (wantLatest) {
        import("@/api/client").then(({ default: apiClient }) => {
          apiClient.get(`/api/v1/me/cycles?app=${encodeURIComponent(app)}&loop=${encodeURIComponent(loop)}&limit=1`)
            .then((l: any) => {
              const ts = l.data?.data?.cycles?.[0]?.ts;
              if (!ts) return;
              return apiClient.get(`/api/v1/me/cycles/${encodeURIComponent(app)}/${encodeURIComponent(loop)}/${encodeURIComponent(ts)}`)
                .then((r: any) => { if (live) setCycle((r.data?.data ?? null) as any); });
            })
            .catch(() => { /* structure-only */ });
        });
      }
    });
    return () => { live = false; };
  }, [app, loop, wantLatest]);
  if (!app || !loop) return <ErrLine msg="lumid:workflow needs a `loop:` (and an app context)" />;
  if (!def || !Canvas) return <Loading />;
  return <Canvas definition={def} cycle={cycle} mode="showcase" app={app} />;
}

// lumid:ask — prompt chips that route into the Studio chat rail with
// this app as structured grounding (C5). The visible affordance for
// "chat is the action surface" on app-authored pages.
//
//   ```lumid:ask
//   prompts:
//     - How is this app doing this week?
//     - Run the case_cycle workflow now
//   loop: case_cycle     # optional grounding refinement
//   ```
function LumidAsk({ body }: { body: Body }) {
  const routeParams = useRouteParams();
  const app = String(body.app ?? routeParams.app ?? "");
  const loop = body.loop ? String(body.loop) : undefined;
  const prompts = Array.isArray(body.prompts) ? body.prompts.map(String) : [];
  if (prompts.length === 0) return <ErrLine msg="lumid:ask needs prompts: [...]" />;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {prompts.map((p) => (
        <button
          key={p}
          onClick={() =>
            window.dispatchEvent(new CustomEvent("studio:ask", {
              detail: {
                prompt: p,
                context: { page: "app-surface", ...(app ? { app } : {}), ...(loop ? { loop } : {}) },
              },
            }))
          }
          className="group px-3 py-1.5 rounded-full border border-gold-200/70 bg-card hover:bg-gold-50 text-gold-800 hover:border-gold-300 transition-all active:scale-[0.98]"
        >
          <span aria-hidden className="mr-0.5 text-ink-500 transition-colors group-hover:text-current">›</span>
          {p}
        </button>
      ))}
    </div>
  );
}

const WIDGETS: Record<string, (p: { body: Body }) => React.ReactElement> = {
  stat: LumidStat,
  table: LumidTable,
  chart: LumidChart,
  list: LumidList,
  action: LumidAction,
  native: LumidNative,
  tabs: LumidTabs,
  form: LumidForm,
  columns: LumidColumns,
  "search-table": LumidSearchTable,
  workflow: LumidWorkflow,
  "compute-workflow": LumidComputeWorkflow,
  ask: LumidAsk,
  code: LumidCode,
};

/** Returns true for fenced-block classNames that are Lumid directives. */
export function isLumidDirective(className?: string): boolean {
  return !!className && className.startsWith("language-lumid:");
}

/** Render a `lumid:<type>` fenced block. `className` is "language-lumid:<type>". */
export function LumidDirective({ className, raw }: { className?: string; raw: string }) {
  const type = (className ?? "").replace("language-lumid:", "").trim();
  const Widget = WIDGETS[type];
  const params = useContext(SurfaceParamsContext);
  let body: Body = {};
  let parseErr = "";
  try {
    const parsed = raw.trim() ? parseYaml(raw) : {};
    body = (parsed && typeof parsed === "object") ? interpolate(parsed as Body, params) : {};
  } catch (e) {
    parseErr = String((e as Error)?.message ?? e);
  }
  const title = body.title ? String(body.title) : undefined;
  if (!Widget) {
    // Graceful fallback — show the raw directive labelled.
    return (
      <Shell title={`lumid:${type} (unsupported)`}>
        <pre className="text-micro text-ink-600 whitespace-pre-wrap">{raw}</pre>
      </Shell>
    );
  }
  if (parseErr) return <Shell title={`lumid:${type}`}><ErrLine msg={`config parse error: ${parseErr}`} /></Shell>;
  // Every rendered directive block is pickable by the chat's crosshair —
  // app-authored surfaces get "point at this widget" for free.
  return (
    <Shell title={title} pickKind="surface-block" pickId={`${type}:${title || body.loop || body.source || ""}`}>
      <Widget body={body} />
    </Shell>
  );
}
