// Typed client for the new /api/v1/me/* surface on lumid-identity.
//
// All calls cross-origin from the xp.io/go bundle → lum.id; the CORS
// middleware on lumid-identity (handler/router.go::meCORS) allows the
// xp.io and lum.id origins with credentials. Browser auto-sends the
// `lm_session` cookie (Domain=.lum.id) so no manual auth header is
// needed when the user is signed in via the lum.id auth flow. For
// PAT-based auth (CLI parity), pass via `Authorization: Bearer …`.
//
// All responses follow the lumid-identity envelope:
//   { ret_code: number, message: string, data: any }
// We unwrap `.data` on success and throw on non-2xx or non-zero ret_code.

import type { CommitDetail, RepoCommit, RepoEntry } from "@/lib/app-folder";
import type { SyncConflict } from "@/lib/git-conflict";
import { unwrapResolve, type RefResolve } from "@/lib/claude-code";
import { toCycleId } from "@/lib/cycle-id";
import { notStartedReason } from "@/lib/run-skip";
import { commitOfResult, filesOfResult, noteSaveEnded, noteSaveStarted } from "@/lib/own-saves";
import { APP_LOCAL_EDIT_EVENT, isLocalOnly } from "@/lib/app-fork";
import { frameFor } from "@/lib/terminals";
import { STREAM_HEALTHY_MS, streamRetryDelayMs } from "@/lib/stream-retry";

export const ME_BASE =
  // Vite-inlined env. In prod (lum.id deploy) and xp.io/go deploy both
  // call lum.id since that's where lumid-identity lives.
  (import.meta.env.VITE_ME_API_BASE as string | undefined) || "https://lum.id";

export class MeApiError extends Error {
  ret_code: number;
  status: number;
  /** The answer's `data`, when it carried one (a refusal's `{status, reason, …}`). */
  data?: unknown;
  constructor(status: number, ret_code: number, message: string, data?: unknown) {
    super(message);
    this.name = "MeApiError";
    this.status = status;
    this.ret_code = ret_code;
    if (data !== undefined) this.data = data;
  }
}

// In-flight dedup for GETs — the shell, top-strip, and chat empty-state all
// poll the same endpoints (listWorkflows / listDrafts) on the same intervals
// and refetch on the same chat→page events. Sharing one in-flight promise
// collapses concurrent duplicates into a single request.
const inflight = new Map<string, Promise<unknown>>();

// Short TTL micro-cache for the hot read-only AGGREGATES. In-flight dedup only
// collapses calls that temporally OVERLAP — but the shell, top-strip, empty-
// state and apps page each poll these on independent, staggered timers, so
// their requests almost never line up and dedup misses them. A tiny TTL
// coalesces that staggered fan-out into one request every few seconds, which
// is where the bulk of residual /me/* traffic (and 429 pressure) came from.
// Staleness is bounded to TTL_MS and these views already tolerate ~poll-
// interval lag; mutations bust the cache via clearMeCache() (wired to the
// chat→page refetch bus in useStudioRefetch), so a write reflects immediately.
// Stale-while-revalidate windows. Within FRESH_MS a read is served from cache
// with no network (collapses staggered pollers). Between FRESH and STALE the
// cached value is served INSTANTLY (so navigating away and back paints with no
// spinner) while a background revalidate refreshes the cache for the next read
// / poll. Past STALE we fetch fresh and await. Mutations bust everything via
// clearMeCache(). This is what makes every cached Studio page feel instant on
// re-navigation, not just the ones I special-cased.
const FRESH_MS = 4000;
const STALE_MS = 45000;
const ttlCache = new Map<string, { at: number; value: unknown }>();
function ttlCacheable(path: string): boolean {
  const base = path.split("?")[0];
  return (
    base === "/apps" ||
    base === "/workflows" ||
    base === "/drafts" ||
    base === "/loops/health" ||
    base === "/today" ||
    base === "/runs" ||
    base === "/knowledge/agents" ||
    base === "/agent/models" ||
    base === "/personas" ||
    base === "/agents"
  );
}
/** Drop all cached aggregate reads so the next call hits the network. Called
 *  on the studio:data bus after any chat-tool mutation. */
export function clearMeCache(): void {
  ttlCache.clear();
}

// Global 429 circuit breaker. The /me limiter is PER-SESSION; once a session
// crosses the limit, every one of the ~10 page pollers retrying independently
// turns a single trip into a self-sustaining storm (observed: 2700+ req in one
// window → permanent skeletons). Instead, the FIRST 429 puts ALL /me calls into
// a shared cooldown for Retry-After, so the client stops hammering and the
// server's window clears. cooldownUntil is an epoch-ms; 0 = open.
let cooldownUntil = 0;

/** Milliseconds left of the shared 429 cooldown (0 = open). A page that failed on a 429 waits this long, then
 *  reads again, instead of keeping "too many requests" on screen until a reload. */
export function meCooldownLeftMs(): number {
  return Math.max(0, cooldownUntil - Date.now());
}

// Kick a network fetch for `path`, store it in the cache, deduped by `inflight`.
function fetchAndCache<T>(method: string, path: string, body: unknown, cacheable: boolean): Promise<T> {
  const existing = inflight.get(path);
  if (existing) return existing as Promise<T>;
  const p = doCall<T>(method, path, body)
    .then((v) => {
      if (cacheable) ttlCache.set(path, { at: Date.now(), value: v });
      return v;
    })
    .finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p;
}

const cycleDetailShared = new Map<string, { p: Promise<MeCycleDetail>; at: number }>();

function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (method === "GET" && body === undefined) {
    const cacheable = ttlCacheable(path);
    if (cacheable) {
      const hit = ttlCache.get(path);
      const age = hit ? Date.now() - hit.at : Infinity;
      if (hit && age < FRESH_MS) return Promise.resolve(hit.value as T); // fresh — no network
      if (hit && age < STALE_MS) {
        // Serve stale INSTANTLY; revalidate in the background (fire-and-forget,
        // deduped) so the cache + next poll are fresh.
        fetchAndCache<T>(method, path, body, true).catch(() => {});
        return Promise.resolve(hit.value as T);
      }
      // Cooling down from a 429 → serve last-known at any age instead of piling on.
      if (hit && Date.now() < cooldownUntil) return Promise.resolve(hit.value as T);
    }
    return fetchAndCache<T>(method, path, body, cacheable);
  }
  return doCall<T>(method, path, body);
}

/** An uncached /api/v1/me call, for clients kept in their own module
 *  (api/fleet.ts). Same envelope, auth and 429 cooldown as everything here. */
export function meRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  return doCall<T>(method, path, body);
}

async function doCall<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  // Already cooling down from a recent 429 — fail fast WITHOUT touching the
  // network. This is what breaks the storm: pollers that fire mid-cooldown
  // don't add load, so the server's window can clear.
  if (Date.now() < cooldownUntil) {
    throw new MeApiError(429, 1429, "rate limited — cooling down");
  }
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const r = await fetch(`${ME_BASE}/api/v1/me${path}`, {
    method,
    headers,
    body: payload,
    credentials: "include", // send lm_session cookie cross-origin
  });
  // On a 429, arm the SHARED cooldown for the server-advised Retry-After
  // (capped) and fail fast. We deliberately do NOT retry in-call — that's the
  // per-caller amplification that turned one trip into a sustained storm.
  if (r.status === 429) {
    // A Run now refused for being pressed too often is about that workflow, not
    // this session's rate: say identity's reason and don't cool every poller down.
    const refused = await r.clone().json().then(notStartedReason, () => null);
    if (refused) throw new MeApiError(429, 1429, refused, { status: "not_started", reason: refused });
    const ra = parseInt(r.headers.get("Retry-After") || "", 10);
    const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 60000) : 5000;
    cooldownUntil = Date.now() + waitMs;
    throw new MeApiError(429, 1429, "too many requests");
  }
  let json: { ret_code?: number; message?: string; data?: T } = {};
  try {
    json = await r.json();
  } catch {
    /* empty / non-JSON body */
  }
  if (!r.ok || (json.ret_code !== undefined && json.ret_code !== 0)) {
    throw new MeApiError(r.status, json.ret_code ?? r.status, notStartedReason(json) ?? json.message ?? r.statusText, json.data);
  }
  return (json.data ?? ({} as T));
}

// ── Apps ─────────────────────────────────────────────────────────────────

// An app may declare an optional `ui:` block in its xpcloud.yaml to insert
// itself into the Studio sidebar and define a runtime-loaded UI surface.
export interface MeAppUiSidebar {
  show?: boolean;       // explicit on/off; omitted = shown (back-compat), false = hide entry
  label: string;
  icon?: string;        // lucide icon name (kebab-case); client maps to a component, default Boxes
  section?: string;     // sidebar group header; default "Apps"
  order?: number;       // sort within section
  badge_source?: "drafts" | "review" | "running" | "none" | string;
}
export interface MeAppUiSurface {
  markdown?: string;    // bundle-relative path to the surface doc (served via me.appUI)
  native?: string;      // reserved first-party registry key (bundle-internal only)
}
// An app-declared first turn for the chat. The default opener is
// operator-shaped ("N workflows, last run 1h ago" + "run a workflow"), which is
// right for an app you OPERATE and wrong for one you USE. Opt-in: an app that
// declares none keeps the live-state default.
export interface MeAppUiOpenerChip { label: string; prompt: string; mode?: string }
export interface MeAppUiOpener {
  line?: string;
  chips?: MeAppUiOpenerChip[];
}
export interface MeAppUi {
  sidebar?: MeAppUiSidebar;
  opener?: MeAppUiOpener;              // overrides the chat's first turn
  surface?: MeAppUiSurface;            // default ("home") surface
  surfaces?: Record<string, string>;  // optional named markdowns: name → bundle-relative .md
  nav?: { surface: string; label?: string }[];  // xpcloud ui.nav: the app's own pages, in order
}

export interface MeAppCard {
  name: string;
  has_manifest: boolean;
  has_xpcloud: boolean;
  has_user_overrides: boolean;
  tenant?: boolean;
  status?: "ready" | "installing" | "failed";
  error?: string;
  ui?: MeAppUi;
  /** A newer published version than the one installed (identity v0.5.597). */
  update?: { from: string; to: string; slug?: string };
  /** When the person's current install completed, RFC3339 UTC (identity #387): the first completed install after the
   *  latest uninstall, so a fork ("Make my copy") does not move it. Absent when unknown. */
  installed_at?: string;
}

// Surface payload returned by me.appUI — either a markdown body to render,
// or a `native` registry key the first-party client resolves to a component.
export interface MeAppSurface {
  app: string;
  surface: string;
  path?: string;
  markdown?: string;
  native?: string;
  bytes?: number;
  truncated?: boolean;
  // Optional surface switcher (from xpcloud ui.nav) — ordered, param-free
  // surfaces the client renders as a tab bar so any surface is pickable.
  nav?: { surface: string; label?: string }[];
  // The app's TOP-LEVEL xpcloud `config:` map (edited via the Config button).
  // Native widgets take their defaults from here; directive bodies override.
  config?: Record<string, unknown>;
  // Structured page surfaces: format="page", `spec` is the raw page.yaml (the
  // EDITABLE source of truth — `markdown` above is its compiled output).
  format?: "page";
  spec?: string;
  // Optimistic-lock token: pass back as base_sha on PUT; the server 409s if
  // the file changed since this read (stale-buffer protection).
  sha?: string;
}

// /me/loops/health row — what /admin/loops surfaces, scoped to the
// caller's tenant in P2 (today: operator-shared apps for the dogfood
// phase). Each row is an *app* (kind=app), not a loop — the server
// already filters skill repos out so this is the right feed for the
// /app home list.
// One recommended next move from the next-actions recommender (recommend.py).
export interface NextAction {
  action: "run_more" | "try_variant" | "score_remaining" | "promote" | "calibrate" | "kickstart" | string;
  reason: string;
  loop?: string | null;
  experiment_id?: string | null;
  run_args?: {
    count?: number;
    priority?: number;
    variant?: Record<string, unknown> | null;
    branch_label?: string | null;
    from_run_ts?: string | null;
  } | null;
  severity?: "info" | "suggest" | "act" | string;
}

export interface MeAppHealth {
  app: string;
  kind: string;
  version: string;
  published: boolean;
  published_slug?: string;
  status: "in_sync" | "unpublished" | "behind" | "ahead" | "dirty" | string;
  local_has_git?: boolean;
  local_dirty_count?: number;
  remote_head?: string;
  strategies?: { name: string }[];
}

export interface MeIntentResult {
  intent_id: string;
  status: "pending" | "completed";
  intent?: Record<string, unknown>;
  result?: Record<string, unknown>;
}

// One app prompt file (WS-7). `source: "local"` = an editable override in the
// tenant's own bundle; `"shared"` = inherited read-only from a shared skill
// (editing it writes a local override). `name` is the bundle-relative stem,
// e.g. "analyst_system", "analyst_skill_value", "judge_score_qual".
export interface MeAppPrompt {
  name: string;
  source: "local" | "shared";
  editable: boolean;
  sha?: string;
}
export interface MeAppPromptDetail extends MeAppPrompt {
  app: string;
  content: string;
  path?: string;
}

// One run-log search hit (WS-6). `index` is the row's position in the log so
// the UI can scroll/highlight it; `field` names which part matched.
export interface MeRunLogMatch {
  ts?: string;
  event?: string;
  field?: string;
  snippet?: string;
  index: number;
}

/** GET /me/findata-sql — always 200 for a signed-in caller. */
export interface FindataSQLStatus {
  entitled: boolean;
  /** False when the server has no provisioner DSN configured. */
  available: boolean;
  host: string;
  port: number;
  database: string;
  sslmode: string;
  ca_url: string;
  ttl_days: number;
  /** Present when !entitled, or entitled with no warehouse role yet. */
  reason?: string;
  role?: string;
  last_minted_at?: string | null;
  credential_expires_at?: string | null;
  credential_active?: boolean;
}

/** POST /me/findata-sql/credential — `password` is returned exactly once. */
export interface FindataSQLCredential {
  role: string;
  password: string;
  expires_at: string;
  dsn: string;
  note: string;
}

/** A pressed run still queued or running (identity `GET /me/runs/in-flight`): a run_loop intent, not a cycle. */
export interface InFlightRun {
  app: string;
  loop: string;
  /** The press time as a cycle id (20261212T135339Z). */
  ts: string;
  queued?: boolean;
  /** The run request's id: what Run answered as `run_id` / `job_id`. */
  intent_id?: string;
  /** The version this run is, when identity says (a batch's runs share one press second, so the time can't tell them apart). */
  branch_label?: string | null;
  job?: { id?: string; site?: string; status?: string } | null;
}

/** Tell the page a run was just pressed (`studio:run-pressed`), so the rail's Running box looks at once
 *  instead of at its next poll (2026-12-12, operator: "the running job box not appearing"). */
function runPressed<T>(app: string, loop: string, versions: string[] = []): (r: T) => T {
  return (r: T) => {
    try {
      // The press's own id from lum.id (the run request's id: `run_id` / `job_id`, or a queued batch's `intent_id`),
      // so the run page follows THIS press rather than whichever run sits nearest the browser's clock.
      const o = (r && typeof r === "object" ? r : {}) as { run_id?: unknown; job_id?: unknown; intent_id?: unknown };
      const id = [o.run_id, o.job_id, o.intent_id].find((x): x is string => typeof x === "string" && !!x);
      window.dispatchEvent(new CustomEvent("studio:run-pressed", { detail: { app, loop, versions, at: Date.now() / 1000, ...(id ? { intent: id } : {}) } }));
    } catch { /* no window */ }
    return r;
  };
}

/** A route that answers bare JSON, no envelope (refs/resolve, terminals, work). A refusal still says why in the envelope. */
async function bareCall(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
  const r = await fetch(`${ME_BASE}/api/v1/me${path}`, {
    method, credentials: "include",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const out = await r.json().catch(() => null) as { ret_code?: number; error?: string; message?: string } | null;
  if (!r.ok) throw new MeApiError(r.status, out?.ret_code ?? r.status, out?.message || out?.error || r.statusText || `HTTP ${r.status}`);
  return out;
}

/** xp.io's own reads, on this origin and with the person's sign-in (lum.id's /xpcloud-api route). null = not there. */
async function xpRead(path: string): Promise<Record<string, unknown> | null> {
  const r = await fetch(`${ME_BASE}/xpcloud-api/repos/${path}`, { credentials: "include" });
  // A host without the route answers with the app's own page.
  if (r.status === 404 || (r.ok && !(r.headers.get("content-type") || "").includes("json"))) return null;
  if (!r.ok) throw new MeApiError(r.status, r.status, r.statusText || `HTTP ${r.status}`);
  return await r.json() as Record<string, unknown>;
}

export const me = {
  /** A text file of an app's repo, from the first of these branches that has it. null when none has. */
  repoFile: async (cloneUrl: string, branches: string[], path: string): Promise<string | null> => {
    const repo = /^https:\/\/xp\.io\/([A-Za-z0-9._-]+\/[a-z0-9][a-z0-9_-]*)\.git$/.exec(cloneUrl)?.[1];
    if (!repo) return null;
    for (const b of branches) {
      const sha = (await xpRead(`${repo}/resolve_ref?spec=${encodeURIComponent(`refs/heads/${b}`)}`))?.sha;
      if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) continue;
      const text = (await xpRead(`${repo}/blob/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`))?.content;
      if (typeof text === "string") return text;
    }
    return null;
  },
  // The one call the "Claude Code" button needs (CLAUDE-CODE.md section 7): where the
  // object lives in git. Never cached: a run's sha and a chat's session are exact.
  // Identity answers this one with the bare JSON of the contract (no ret_code envelope), so it
  // is fetched directly; unwrapResolve also accepts the envelope in case that changes.
  resolveRef: async (ref: string): Promise<RefResolve> => {
    const r = await fetch(`${ME_BASE}/api/v1/me/refs/resolve?ref=${encodeURIComponent(ref)}`, { credentials: "include" });
    const body = await r.json().catch(() => null) as { error?: string; message?: string } | null;
    if (!r.ok) throw new MeApiError(r.status, r.status, body?.error || body?.message || r.statusText);
    const out = unwrapResolve(body);
    if (!out) throw new MeApiError(502, 502, "unexpected answer from refs/resolve");
    return out;
  },
  // The person's open Claude Code terminals, and the work behind an app's experiments (section 12.3). Bare JSON, read
  // through lib/terminals, never call(), which would return only `data`. A 404 means this identity doesn't have the routes yet.
  terminals: () => bareCall("GET", "/terminals"),
  /** The session that goes on in the cloud (section 12.7), or null in `session`. */
  cloudSession: () => bareCall("GET", "/cloud-sessions"),
  terminalOpen: async (id: string, ref: string): Promise<string> => {
    const r = await bareCall("POST", `/terminals/${encodeURIComponent(id)}/open`, { ref }) as { request_id?: unknown } | null;
    if (typeof r?.request_id !== "string" || !r.request_id) throw new MeApiError(502, 502, "unexpected answer from terminals/open");
    return r.request_id;
  },
  /** Let a delivery that waits for a person go to production: this run, for the commit the person saw. */
  deliveryApprove: (run: string, commit: string) => bareCall("POST", `/deliveries/${encodeURIComponent(run)}/approve`, { commit }),
  appWork: (app: string) => bareCall("GET", `/apps/${encodeURIComponent(app)}/work`),
  // Its repositories as the person's own terminals last saw them (section 12.9; lib/repos reads it).
  appRepos: (app: string) => bareCall("GET", `/apps/${encodeURIComponent(app)}/repos`),
  // The git state of an app's install, with the conflict report when there is one; and the request
  // to sync it again (drop_local: true = match git, a backup of Studio's changes is kept).
  appGitConflict: async (app: string): Promise<SyncConflict | null> => {
    const r = await call<{ conflict?: SyncConflict | null }>("GET", `/apps/${encodeURIComponent(app)}/git`);
    return r?.conflict ?? null;
  },
  // The same read's head and its live sync state (identity liveAppSync), for a "syncing" badge no event will settle.
  appGitHead: (app: string) => call<unknown>("GET", `/apps/${encodeURIComponent(app)}/git`),
  appGitSync: (app: string, dropLocal: boolean) =>
    call<{ queued?: boolean; intent_id?: string }>("POST", `/apps/${encodeURIComponent(app)}/git/sync`, { drop_local: dropLocal }),
  // An app's repo, read-only (the folder pop-up). Identity asks xp.io as the caller.
  repoTree: (app: string, ref: string, path: string) =>
    call<{ ref: string; path: string; entries: RepoEntry[] }>("GET", `/apps/${encodeURIComponent(app)}/repo/tree?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`),
  repoCommits: (app: string, ref: string, path: string, limit = 30) =>
    call<{ commits: RepoCommit[] }>("GET", `/apps/${encodeURIComponent(app)}/repo/commits?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}&limit=${limit}`),
  repoCommit: (app: string, sha: string, path = "") =>
    call<CommitDetail>("GET", `/apps/${encodeURIComponent(app)}/repo/commits/${encodeURIComponent(sha)}?path=${encodeURIComponent(path)}`),
  // Apps
  listApps: () => call<{ apps: MeAppCard[] }>("GET", "/apps"),
  gpuRentals: () => call<{ rentals: Array<Record<string, unknown>>; count: number }>("GET", "/gpu-rentals"),

  // LQT strategy registry — the caller's own working strategies.
  //
  // 200 even when the registry is unconfigured or empty: `available` says
  // whether the read is wired at all and `reason` says why the list is empty,
  // so the workspace can offer the create path instead of rendering a bare
  // table that reads as broken. Same contract as findataSQL.
  // Saved chat threads for the caller. Rows: {id,title,model,mode,app,
  // msg_count,created_at,updated_at} — note there is NO strategy field yet.
  // SQL console. Wraps the same toolDataQuery path chat uses, so the console
  // and the assistant cannot answer the same question differently. SELECT only;
  // identity appends a LIMIT when the caller omits one.
  dataQuery: (sql: string, limit?: number) =>
    call<{ rows: Array<Record<string, unknown>>; count: number }>(
      "POST", "/data-query", { sql, limit }),
  chats: () => call<{ chats: Array<Record<string, unknown>> }>("GET", "/chats"),

  strategies: () => call<{
    strategies: Array<Record<string, unknown>>;
    available: boolean;
    reason?: string;
    scan_failures?: number;
  }>("GET", "/strategies"),
  // One strategy by registry id — GET /me/strategies/:id, tenant-scoped the
  // same way. Carries `source` (the DSL) once identity ships it; today's
  // response may instead carry `spec_json`, which embeds a credential and is
  // stripped by the me://strategies/<id> resolver before any widget sees it.
  strategy: (id: string) =>
    call<Record<string, unknown>>("GET", `/strategies/${encodeURIComponent(id)}`),

  // FinData SQL — self-service warehouse credentials.
  //
  // `findataSQL` is 200 even when the caller is NOT entitled: not-entitled is a
  // state the UI has to explain, not an error to swallow. `reason` carries the
  // explanation and distinguishes "no grant" from "granted but no role yet",
  // which need different things from the reader.
  //
  // `mintFindataSQL` returns the password EXACTLY ONCE. It is not stored
  // server-side and no endpoint can return it again, so the caller must hold it
  // in state and render it immediately — dropping it means the user has to
  // rotate to get another.
  findataSQL: () => call<FindataSQLStatus>("GET", "/findata-sql"),
  mintFindataSQL: () => call<FindataSQLCredential>("POST", "/findata-sql/credential"),
  revokeFindataSQL: () =>
    call<{ role: string; sessions_terminated: number; note: string }>(
      "DELETE",
      "/findata-sql/credential",
    ),
  // `services`: the person's own setup for services the app uses, by alias —
  // only the fields they changed (identity v0.5.597).
  installApp: (slug: string, runtime: "local" | "cloud" = "local", as?: string, opts?: { sidebar_show?: boolean; sidebar_label?: string; sidebar_section?: string; services?: Record<string, { setup: Record<string, unknown> }> }) =>
    call<{ intent_id: string; status: "pending" }>("POST", "/apps", { slug, runtime, as, ...opts }),
  uninstallApp: (app: string) =>
    call<{ intent_id: string; status: "pending" }>("DELETE", `/apps/${encodeURIComponent(app)}`),
  /** Bring an uninstalled app back from .xp/.trash (its bundle and run history).
   *  `trash` names one archive entry (`<app>-<ts>`); without it the newest wins. */
  // Your bin: apps you deleted that Restore can bring back (read from intent rows).
  deletedApps: () =>
    call<{ apps: Array<{ app: string; title?: string; deleted_at: string }> }>("GET", "/apps/deleted"),
  // Delete permanently from the bin: the scheduler removes its .xp/.trash entries.
  purgeApp: (app: string) =>
    call<{ intent_id: string; status: "pending" }>("POST", `/apps/${encodeURIComponent(app)}/purge`, {}),
  restoreApp: (app: string, trash?: string) =>
    call<{ intent_id: string; status: "pending" }>("POST", `/apps/${encodeURIComponent(app)}/restore`, trash ? { trash } : {}),
  // Pull upstream updates into an installed app (three-way merge, queued intent).
  updateApp: (app: string, dryRun = false) =>
    call<{ intent_id: string; status: "pending" }>("POST", `/apps/${encodeURIComponent(app)}/update`, { dry_run: dryRun }),
  // Permanently remove a failed/optimistic install card (deletes the
  // underlying install intent for this app name — caller-scoped).
  deleteInstallIntent: (name: string) =>
    call<{ removed: number }>("DELETE", `/install-intents/${encodeURIComponent(name)}`),
  // App-declared UI surface (markdown body or native registry key).
  appUI: (app: string, surface?: string) =>
    call<MeAppSurface>(
      "GET",
      `/apps/${encodeURIComponent(app)}/ui${surface ? "/" + encodeURIComponent(surface) : ""}`,
    ),
  // Read the raw xpcloud.yaml for an installed app. `sha` feeds the PUT's
  // optimistic lock (base_sha) so a stale buffer can't clobber other edits.
  appConfig: (app: string) =>
    call<{ app: string; yaml: string; bytes: number; sha?: string }>("GET", `/apps/${encodeURIComponent(app)}/config`),
  // Write xpcloud.yaml — server validates YAML; 409 (ret_code 1409) when the
  // file changed since the read that produced baseSha.
  // `files` land WITH the spec, all or nothing (identity v0.5.487+): a new
  // workflow's DAG (workflows/<n>.yaml), agent notes (notes/<n>.md) or Python
  // step (commands/<n>.py, admins only).
  updateAppConfig: (app: string, yaml: string, baseSha?: string, files?: Array<{ path: string; content: string; base_sha?: string }>) =>
    ownerWriteApplied(
      call<{ ok: boolean; bytes: number; sha?: string } & QueuedWrite>("PUT", `/apps/${encodeURIComponent(app)}/config`, { yaml, base_sha: baseSha, ...(files?.length ? { files } : {}) }),
      app,
    ),
  // A guide's progress (contract C4, identity onboarding v0.2): GET → {steps: {<step>: {done_at, via}}}; PUT one
  // step → the same shape. Callers treat any failure (an identity without C4 answers 404) as "keep it on this device".
  guideProgress: (app: string, guide: string) =>
    call<unknown>("GET", `/guides/${encodeURIComponent(app)}/${encodeURIComponent(guide)}`),
  guideTick: (app: string, guide: string, step: string, done: boolean, via: "ui" | "cli" | "auto") =>
    call<unknown>("PUT", `/guides/${encodeURIComponent(app)}/${encodeURIComponent(guide)}/steps/${encodeURIComponent(step)}`, { done, via }),
  // One workflow definition file (workflows/*.yaml, notes/*.md, commands/*.py).
  appFile: (app: string, path: string) =>
    call<{ path: string; content: string; sha: string; source: string; editable: boolean }>("GET", `/apps/${encodeURIComponent(app)}/files?path=${encodeURIComponent(path)}`),
  // Publish the app bundle to its xp.io repo — commits the current prompts/
  // config/UI edits and auto-bumps semver (app_push). Versions the "tuning".
  // A brand-new app in your account from the research-app starter (identity
  // v0.5.532+ / scheduler new_app): 202 + an intent; it shows in Your Apps as
  // installing, then ready. Nothing is published and nothing runs.
  // From a template: `template` names it, `fields` are its form's values by spec path ("agents.analyst.model" → value).
  newApp: (body: { name: string; title?: string; summary?: string; template?: { app: string; owner?: string; id: string }; fields?: Record<string, string> }) =>
    call<{ intent_id: string; app: string }>("POST", "/apps/new", body),
  // What published apps offer under New app: {templates: [{id, app, owner, title, about, fields}]}.
  appTemplates: () => call<unknown>("GET", "/app-templates"),
  // visibility: "public" lists it in the Marketplace, "private" keeps it to
  // you, omitted keeps what it was (identity v0.5.532+).
  // Make your own copy of an installed app you don't own (identity MeAppFork): xp.io forks its repo into the
  // caller's account under the same name and queues an install of the fork that replaces the current one. 202 +
  // the install's intent; a fork that already exists (409 upstream) still re-installs it.
  forkApp: (app: string) =>
    call<{ fork: string; upstream?: string; intent_id: string; repo_url?: string }>(
      "POST", `/apps/${encodeURIComponent(app)}/fork`, {}),
  publishApp: (app: string, body?: { commit_message?: string; summary?: string; visibility?: "public" | "private" }) =>
    call<{ intent_id: string; repo_url?: string }>(
      "POST", `/apps/${encodeURIComponent(app)}/publish`, body || {}),
  // Write a surface for an installed app: `markdown` for .md surfaces, `spec`
  // (raw page.yaml text, compiler-validated server-side) for structured page
  // surfaces. baseSha = optimistic lock. For @fork_of / @shared paths the
  // server writes a local override and patches xpcloud.yaml.
  updateAppUI: (
    app: string,
    surface: string | undefined,
    payload: { markdown?: string; spec?: string; baseSha?: string },
  ) =>
    ownerWriteApplied(
      call<{ ok: boolean; path: string; bytes: number; sha?: string; format?: "page" } & QueuedWrite>(
        "PUT",
        `/apps/${encodeURIComponent(app)}/ui${surface ? "/" + encodeURIComponent(surface) : ""}`,
        { markdown: payload.markdown, spec: payload.spec, base_sha: payload.baseSha, surface },
      ),
      app,
    ),
  generateAppUI: (app: string) =>
    ownerWriteApplied(
      call<{ markdown: string; path: string } & QueuedWrite>("POST", `/apps/${encodeURIComponent(app)}/ui/generate`),
      app,
    ),

  // ── App prompts (Tune / WS-7) ───────────────────────────────────────
  // The analyst & judge prompt files (`prompts/*.md`) an app runs on. They
  // resolve two-tier: a local copy in the tenant's own bundle ALWAYS overrides
  // the shared-skill copy. `source: "local"` = editable override; `"shared"` =
  // read-only inherited (editing it WRITES a local override).
  appPrompts: (app: string) =>
    call<{ prompts: MeAppPrompt[] }>("GET", `/apps/${encodeURIComponent(app)}/prompts`),
  // Read one prompt's content (+ sha for the optimistic lock).
  appPrompt: (app: string, name: string) =>
    call<MeAppPromptDetail>(
      "GET",
      `/apps/${encodeURIComponent(app)}/prompts/${encodeURIComponent(name)}`,
    ),
  // Write a prompt — always to the tenant's OWN bundle (a shared one becomes a
  // local override). baseSha = optimistic lock (1409 on stale).
  updateAppPrompt: (app: string, name: string, content: string, baseSha?: string) =>
    ownerWriteApplied(
      call<{ saved: boolean; sha: string } & QueuedWrite>(
        "PUT",
        `/apps/${encodeURIComponent(app)}/prompts/${encodeURIComponent(name)}`,
        { content, base_sha: baseSha },
      ),
      app,
    ),
  // Revert a local override back to the shared copy.
  resetAppPrompt: (app: string, name: string) =>
    ownerWriteApplied(
      call<{ reverted: boolean } & QueuedWrite>(
        "DELETE",
        `/apps/${encodeURIComponent(app)}/prompts/${encodeURIComponent(name)}`,
      ),
      app,
    ),

  // ── Run-log search (Run log / Stages, WS-6) ─────────────────────────
  // Grep a run's transcript + step errors. `type` narrows the scan
  // (llm | stage | error); omit to scan all.
  searchRunLog: (app: string, loop: string, ts: string, q: string, type?: string) =>
    call<{ matches: MeRunLogMatch[]; count: number }>(
      "GET",
      `/cycles/${encodeURIComponent(app)}/${encodeURIComponent(loop)}/${encodeURIComponent(ts)}/search` +
        `?q=${encodeURIComponent(q)}${type ? `&type=${encodeURIComponent(type)}` : ""}`,
    ),
  /** `force` also drops the experiments that run on it (identity refuses otherwise). */
  deleteLoop: (app: string, loop: string, force = false) =>
    ownerWriteApplied(
      call<{ app: string; removed_loop: string; remaining: number; note: string } & QueuedWrite>(
        "DELETE", `/agents/${encodeURIComponent(app)}/workflows/${encodeURIComponent(loop)}${force ? "?force=1" : ""}`),
      app,
    ),
  getIntent: (id: string) =>
    call<MeIntentResult>("GET", `/intents/${encodeURIComponent(id)}`),
  // Kind-aware marketplace actions — skills are IMPORTED by apps (not
  // installed standalone); knowledge agents are SUBSCRIBED into the KG.
  addSkillToApp: (app: string, skillRepo: string, version?: string) =>
    call<{ intent_id: string; status: "pending" }>(
      "POST", `/apps/${encodeURIComponent(app)}/skills`, { skill_repo: skillRepo, version }),
  subscribeBank: (sourceSlug: string, targetAgentId?: string) =>
    call<{ intent_id: string; status: "pending" }>(
      "POST", "/knowledge/subscriptions", { source_slug: sourceSlug, target_agent_id: targetAgentId }),

  // Loops
  patchLoop: (
    app: string,
    loop: string,
    body: { runtime?: "local" | "cloud"; schedule?: string; enabled?: boolean; goal?: string; model?: string },
  ) =>
    // 202 + intent_id, not 200. Identity mounts no tenant volume, so it cannot
    // write .user-overrides.yaml itself — it queues a `patch_loop` intent the
    // scheduler applies. (Before that change this endpoint 404'd for every user
    // on every call: pause, resume, schedule and goal-save alike.) `overrides`
    // echoes what was REQUESTED so a caller can still render optimistically;
    // await patchLoopApplied() when the next read has to reflect it.
    call<{
      app: string;
      loop: string;
      overrides: Record<string, unknown>;
      intent_id?: string;
      status?: string;
    }>(
      "PATCH",
      `/agents/${encodeURIComponent(app)}/workflows/${encodeURIComponent(loop)}`,
      body,
    ),
  // 202 {job_id, run_id, state}: both ids are the run request's (an intent id), not the run's folder name — the
  // runner names the run when it starts (scheduled:<app>:<loop>:<ts>), which /me/runs/measurements then reports.
  runLoopNow: (app: string, loop: string, args?: Record<string, unknown>) =>
    call<{ job_id: string; run_id?: string; state: string }>(
      "POST",
      `/agents/${encodeURIComponent(app)}/workflows/${encodeURIComponent(loop)}/run`,
      { args },
    ).then(runPressed(app, loop)),
  // Pressed runs not finished yet (identity /me/runs/in-flight, 2026-12-12): the runs feed lists a run only
  // at its end, so the rail's Running box reads these. An identity without the route answers none.
  runsInFlight: (app?: string) =>
    call<{ runs: InFlightRun[] }>("GET", `/runs/in-flight${app ? `?app=${encodeURIComponent(app)}` : ""}`)
      .catch((e) => { if (e instanceof MeApiError && e.status === 404) return { runs: [] as InFlightRun[] }; throw e; }),

  // ── Branch / lineage runtime ops (G3c contract) ─────────────────────
  // These three back the right-click run/branch menu's RUNTIME items. The
  // backend agent (G3c) implements them; until then they 404/501 and the
  // helpers throw a MeApiError the caller catches to show a "runtime coming"
  // toast (the menu item stays visible but pending). Exact request shapes
  // here ARE the contract the backend implements against.
  //
  // POST /me/apps/:app/loops/:loop/run  — launch a run as a fork / re-run /
  //   variant of an existing run. Body is all-optional:
  //     from_run_ts?  — the cycle dir-id to fork/re-run from (lineage parent)
  //     variant?      — a config override map to explore as a new variant
  //     branch_label? — human label for the new branch (shows on the node)
  //   Returns the queued job (same envelope shape as runLoopNow).
  //   Phase B/C/D additions (all optional, snake_case on the wire):
  //     criteria?     — success-criteria expression evaluated against the run's
  //                     deltas (e.g. "delta_pp >= 0 and n >= 20")
  //     auto_promote? — promote the run automatically when `criteria` is met
  //     cases?        — restrict evaluation to this subset of casebook case ids
  //                     (omit / empty = full casebook)
  launchRun: (
    app: string,
    loop: string,
    body: {
      from_run_ts?: string;
      variant?: Record<string, unknown>;
      branch_label?: string;
      criteria?: string;
      auto_promote?: boolean;
      cases?: string[];
      // The loop's own invocation args — the run's SUBJECT (verified live:
      // POST {args:{action:"status"}} runs the backtest status action).
      args?: Record<string, unknown>;
    },
  ) =>
    call<{ job_id: string; run_id?: string; state: string }>(
      "POST",
      // The run-now/fork route: /me/agents/:agent/workflows/:workflow/run
      // (mode now → MeLoopRunNow, which reads from_run_ts/variant/branch_label).
      `/agents/${encodeURIComponent(app)}/workflows/${encodeURIComponent(loop)}/run`,
      body,
    ).then(runPressed(app, loop)),
  // POST /me/agents/:agent/workflows/:workflow/run {mode: "queue"} — fan out
  // MANY runs at once. Each
  // entry in `variants[]` becomes a queued run that forks from `from_run_ts`,
  // sharing `branch_label` / `criteria` / `priority`.
  //
  // Returns 202 + {intent_id, requested} — NOT a queued count. Identity writes
  // one `enqueue_runs` intent and the scheduler does the queue writes on the
  // tenant volume it alone can reach, so the real count is only known there and
  // arrives on the intent result (GET /me/intents/:id).
  //
  // This used to return {queued} and it was always a lie: the old handler
  // shelled a CLI that does not exist in the identity image, every call failed,
  // and it answered HTTP 200 {"queued": 0}.
  enqueueRuns: (
    app: string,
    loop: string,
    body: {
      from_run_ts?: string;
      branch_label?: string;
      criteria?: string;
      cases?: string[];
      priority?: number;
      variants: Record<string, unknown>[];
      // The STUDY these runs belong to (experiments[].id). Identity only sets
      // payload["experiment"] from this field, so omitting it queues the arm
      // with `experiment: null` and the run is never attributed to the study
      // it was dispatched from. The chat tool dispatch_experiment_arm has
      // always sent it; the panel button did not, which is why the two did NOT
      // "land identically" despite ArmsBlock's comment saying they should.
      experiment_id?: string;
      // The loop's own invocation args ({{ args.* }}) — the SUBJECT of the
      // run. An arm changes CONFIG; without a subject some loops run and
      // measure nothing (live failure: "strategy is empty"). Identity has
      // accepted this since v0.5.316; the type just never admitted it.
      args?: Record<string, unknown>;
    },
  ) =>
    call<{ intent_id: string; requested: number; state: string }>(
      "POST",
      `/agents/${encodeURIComponent(app)}/workflows/${encodeURIComponent(loop)}/run`,
      { ...body, mode: "queue" },
    ).then(runPressed(app, loop, body.branch_label ? [body.branch_label]
      : body.variants.map((v) => String((v as { arm?: unknown }).arm ?? "")).filter(Boolean))),
  // POST /me/runs/:run_id/feedback {verdict: "promote"} — mark this
  //   run/branch's learning as KEPT (its memories/config become the champion
  //   lineage going forward). The workflow part of the id may be empty.
  promoteRun: (app: string, ts: string, note?: string, loop = "") =>
    ownerWriteApplied(
      call<{ app: string; ts: string; state: string } & QueuedWrite>(
        "POST",
        `/runs/${encodeURIComponent(`scheduled:${app}:${loop}:${ts}`)}/feedback`,
        { verdict: "promote", note },
      ),
    ),
  // POST /me/runs/:run_id/feedback {verdict: "discard"} — mark this
  //   run/branch's learning as DROPPED (its memories/config are not carried
  //   forward).
  discardRun: (app: string, ts: string, note?: string, loop = "") =>
    ownerWriteApplied(
      call<{ app: string; ts: string; state: string } & QueuedWrite>(
        "POST",
        `/runs/${encodeURIComponent(`scheduled:${app}:${loop}:${ts}`)}/feedback`,
        { verdict: "discard", note },
      ),
    ),
  // With `reqId` (a row of the app's queue) only that ONE queued run is cancelled and the workflow's other runs stay
  // (identity v0.5.634); a RUNNING one too since LumidOS #254 (a stop file only that run watches): it stops at its next step.
  stopLoop: (app: string, loop: string, reqId?: string) =>
    call<{ loop: string; stopped_cycle: string }>(
      "POST",
      `/agents/${encodeURIComponent(app)}/workflows/${encodeURIComponent(loop)}/cancel`,
      reqId ? { req_id: reqId } : undefined,
    ),
  loopsHealth: () => call<{ apps: MeAppHealth[] }>("GET", "/loops/health"),

  // GET /me/apps/:app/next-actions — the deterministic recommender
  // (sdk/apps/recommend.py via lumid-trajectory). Powers the Next Run composer's
  // "Suggested" banner. Best-effort: callers treat any failure as "no suggestions".
  nextActions: (app: string) =>
    call<{ actions: NextAction[]; ok?: boolean }>("GET", `/apps/${encodeURIComponent(app)}/next-actions`),

  // Workstream E — skills as a first-class surface.
  // Workstream F — cross-app experiments aggregate.
  experimentsAll: () => call<{ experiments: Array<MeExperiment & { app: string }>; count: number }>("GET", "/experiments"),
  // Central measurement: the instruments identity can measure with (/me/measure).
  measureInstruments: () => call<{ instruments: import("@/lib/measure").MeasureInstrument[] }>("GET", "/measure/instruments"),
  // App compute modules (round 10): the app's own modules (kind "module",
  // clamped limits, refused ones with identity's reason) and, with `public`,
  // every public module of other owners' published apps plus the index's
  // freshness (`public_modules`). Words: lib/modules.
  moduleInstruments: (app: string, opts?: { public?: boolean }) =>
    call<import("@/lib/modules").ModuleListing>("GET", `/measure/instruments?app=${encodeURIComponent(app)}${opts?.public ? "&public=1" : ""}`),
  // Run an instrument or module once, as the caller. 202 = queued/running
  // (poll measureResult with `key`) or "waiting" (nothing claimed — ask again
  // after retry_after); 200 = a result (maybe reused) or not_measured.
  // Refusals throw MeApiError carrying identity's words.
  measure: (body: import("@/lib/modules").MeasureRequest) =>
    call<import("@/lib/modules").MeasureReply>("POST", "/measure", body),
  measureResult: (key: string) =>
    call<import("@/lib/modules").MeasureReply>("GET", `/measure/${encodeURIComponent(key)}`),
  // Services and their lines (identity /me/services*, 2026-12-10): app
  // services wait in one line each (your quota, then first come, first
  // served); platform services are listed with what they are.
  services: () => call<import("@/lib/service-line").ServicesList>("GET", "/services"),
  serviceDetail: (id: string) =>
    call<import("@/lib/service-line").ServiceDetail>("GET", `/services/detail?id=${encodeURIComponent(id)}`),
  servicesMine: (q?: { app?: string; run_id?: string }) => {
    const qs = [q?.app ? `app=${encodeURIComponent(q.app)}` : "", q?.run_id ? `run_id=${encodeURIComponent(q.run_id)}` : ""].filter(Boolean).join("&");
    return call<{ items: import("@/lib/service-line").MyServiceItem[] }>("GET", `/services/mine${qs ? `?${qs}` : ""}`);
  },
  // A run's measurements, oldest first: what each asked for, its wait, what it used (identity #293).
  // While a run is in flight its id is not known yet: app + workflow + the time Run now was pressed.
  runMeasurements: (q: { run_id: string } | { app: string; workflow: string; ts: string }) => {
    const qs = "run_id" in q ? `run_id=${encodeURIComponent(q.run_id)}`
      : `app=${encodeURIComponent(q.app)}&workflow=${encodeURIComponent(q.workflow)}&ts=${encodeURIComponent(q.ts)}`;
    // steps / current / steps_at: the run's steps as they go, when the runner pushed some (identity #294).
    return call<{ run_id?: string; items: import("@/lib/run-details").RunMeasurement[]; steps?: unknown; current?: string; steps_at?: number }>("GET", `/runs/measurements?${qs}`);
  },
  // A measurement's FlowMesh job log, newest `limit` lines, oldest first (live, else archived).
  runMeasurementLogs: (key: string, limit = 300) =>
    call<{ key: string; site?: string; status?: string; archived?: boolean; terminal?: boolean; entries: import("@/lib/run-details").RunLogEntry[] }>(
      "GET", `/runs/measurements/logs?key=${encodeURIComponent(key)}&limit=${limit}`),
  // Every wait across the app services, one row each; others' rows say only
  // that they are someone's (identity v0.5.597).
  servicesQueue: () => call<import("@/lib/service-line").ServiceQueue>("GET", "/services/queue"),
  // Your storage: each app's size by kind, your quota (services 4a; warnings only).
  // Read it through lib/storage-words asStorage: an older identity answers another shape.
  storage: (app?: string) => call<unknown>("GET", app ? `/storage?app=${encodeURIComponent(app)}` : "/storage"),
  // What a published app offers and uses (its Marketplace page, its install dialog).
  marketplaceServices: (slug: string) =>
    call<import("@/lib/marketplace-services").MarketServices>("GET", `/marketplace/services?slug=${encodeURIComponent(slug)}`),
  // Yours, or anyone's for the operator and the service's owner.
  cancelServiceItem: (key: string) =>
    call<{ key: string; status: string; cancelled_by?: string }>("POST", "/services/cancel", { key }),
  // Operator or the service's owner: capacity, per-person limits, pause.
  patchService: (id: string, body: import("@/lib/service-line").ServicePatch) =>
    call<import("@/lib/service-line").ServiceSummary>("PATCH", `/services?id=${encodeURIComponent(id)}`, body),
  // Usage metering (round 10): what this user's measurements used, against the
  // app's spec compute.budget (identity /me/usage). Device-seconds; $ notional.
  // Discard / restore an experiment's results (tombstones; nothing is deleted).
  discardResults: (app: string, experiment: string, body: { action: "discard" | "restore"; reason?: string; matches: import("@/lib/discard").DiscardMatch[] }) =>
    call<{ intent_id: string; status: string; matches: number }>("POST", `/apps/${encodeURIComponent(app)}/experiments/${encodeURIComponent(experiment)}/discard`, body),
  // `since` (RFC3339): count from then instead of the budget's window — e.g.
  // the last 24 h of GPU measurements across every app (the daily cap is per account).
  usage: (app?: string, opts?: { since?: string }) => {
    const q = [app ? `app=${encodeURIComponent(app)}` : "", opts?.since ? `since=${encodeURIComponent(opts.since)}` : ""].filter(Boolean).join("&");
    return call<import("@/lib/spend").MeUsage>("GET", `/usage${q ? `?${q}` : ""}`);
  },
  // Offer lifecycle rides the run-feedback verb: POST /me/runs/:run_id/feedback
  // {verdict: good|bad|neutral} (was /cycles/feedback, which took a -1/0/+1
  // `rating`). The extra fields (kind, label, output_id) pass through.
  cycleFeedback: (body: { app: string; loop: string; cycle_ts: string; output_id?: string; kind: string; note?: string; label?: string }) =>
    ownerWriteApplied(
      call<Record<string, unknown> & QueuedWrite>(
        "POST",
        `/runs/${encodeURIComponent(`scheduled:${body.app}:${body.loop}:${body.cycle_ts}`)}/feedback`,
        {
          verdict: body.kind === "adopt_offer" ? "good" : body.kind.startsWith("dismiss") ? "bad" : "neutral",
          note: body.note,
          kind: body.kind,
          label: body.label,
          output_id: body.output_id,
        },
      ),
    ),

  skills: () => call<{ skills: MeSkillRow[]; count: number }>("GET", "/skills"),
  skillsDiscover: () => call<{ cards: MeSkillCard[] }>("GET", "/skills/discover"),
  skillDetail: (owner: string, name: string) =>
    call<{ repo: string; meta?: Record<string, unknown>; lineage?: Record<string, unknown>; readme?: string }>(
      "GET", `/skills/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`),

  // Today summary — drives the /app/loops "Today" section.
  // headlines[] is server-authored (quota_paused → drafts → brief →
  // cycle_failed); cycles[] is the raw per-loop journal slice for
  // anyone who wants to dig in.
  today: () =>
    call<{
      headlines: Array<{
        kind: "drafts" | "quota_paused" | "brief" | "cycle_failed" | "cycle_ok";
        app?: string;
        loop?: string;
        ts?: string;
        summary: string;
        detail?: string;
      }>;
      cycles: Array<{
        app: string;
        loop: string;
        ok: boolean;
        ts: string;
        duration_s?: number;
        skipped?: boolean;
        skip_reason?: string;
        last_error?: string;
        // Workstream C — the cycle's honest outcome + queue counts,
        // mirrored from summary.* into the journal. All optional so old
        // cycles render without them.
        outcome?: "ran" | "no_change" | "awaiting_review" | "no_setup";
        review_count?: number;
        offers_count?: number;
      }>;
      as_of: string;
    }>("GET", "/today"),

  // ── Review queue (human checkpoint) ─────────────────────────────
  // POST /me/runs/:run_id/feedback {verdict: <decision>} (was
  // /cycles/:app/:loop/:ts/review).
  // Each held item in summary.review_queue awaits a human decision
  // before the engine continues. The reply rides the same approve/edit
  // path the inbox/draft machinery uses; the backend consumes:
  //   - {decision: "approve"}                  — release the held item
  //   - {decision: "edit", planned_kwargs}     — release with edits
  //   - {decision: "revamp", step_instructions}— free-text "adjust the
  //                                               next run" instruction
  // Keyed by the item's outbox_ref so the engine can match it back to
  // the held step. step_id is sent for journaling.
  replyReview: (
    app: string,
    loop: string,
    ts: string,
    body: {
      outbox_ref: string;
      step_id?: string;
      decision: "approve" | "edit" | "revamp";
      planned_kwargs?: Record<string, unknown>;
      step_instructions?: string;
    },
  ) =>
    ownerWriteApplied(
      call<{ outbox_ref: string; decision: string; state: string } & QueuedWrite>(
        "POST",
        `/runs/${encodeURIComponent(`scheduled:${app}:${loop}:${ts}`)}/feedback`,
        { ...body, verdict: body.decision },
      ),
    ),

  // Drafts queue
  listDrafts: (params?: { app?: string; state?: string }) =>
    call<{
      drafts: Array<{
        id: string;
        app: string;
        cycle_ts: string;
        path: string;
        to?: string;
        subject?: string;
        body?: string;
        confidence?: number;
        // The server documents pending|approved|rejected on models.MeDraft and
        // pending|sent|dismissed on the file path. Both reach this list, so the
        // union is the honest type until the two are reconciled server-side.
        state: "pending" | "sent" | "dismissed" | "approved" | "rejected";
        acted_at?: string;
        agent?: string;
        created_at?: string;
      }>;
      count: number;
    }>(
      "GET",
      "/drafts" +
        (params
          ? "?" +
            new URLSearchParams(
              Object.entries(params).filter(([, v]) => v != null) as [string, string][],
            ).toString()
          : ""),
    ),
  sendDraft: (id: string, ifState?: string) =>
    call<{ id: string; state: "sent"; intent_id: string }>(
      "POST",
      `/drafts/${encodeURIComponent(id)}/send`,
      ifState ? { if_state: ifState } : {},
    ),
  editDraft: (id: string, body: { subject?: string; body?: string; if_state?: string }) =>
    call<{ id: string; state: "pending" }>(
      "POST",
      `/drafts/${encodeURIComponent(id)}/edit`,
      body,
    ),
  dismissDraft: (id: string, ifState?: string) =>
    call<{ id: string; state: "dismissed" }>(
      "POST",
      `/drafts/${encodeURIComponent(id)}/dismiss`,
      ifState ? { if_state: ifState } : {},
    ),

  // Secrets — values never come back; only presence.
  listSecrets: (app: string) =>
    call<{ app: string; secrets: { key: string; is_set: boolean; preview?: string; updated_at: string }[] }>(
      "GET",
      `/apps/${encodeURIComponent(app)}/secrets`,
    ),
  putSecret: (app: string, key: string, value: string) =>
    call<{ app: string; key: string; is_set: true; updated_at: string }>(
      "PUT",
      `/apps/${encodeURIComponent(app)}/secrets/${encodeURIComponent(key)}`,
      { value },
    ),
  deleteSecret: (app: string, key: string) =>
    call<{ app: string; key: string }>(
      "DELETE",
      `/apps/${encodeURIComponent(app)}/secrets/${encodeURIComponent(key)}`,
    ),
  // Live-verify a pasted Claude credential against Anthropic and store it only
  // if it authenticates. Backs the "Connect Claude" pop-out login window.
  verifyClaude: (app: string, value: string, key?: string) =>
    call<{ app: string; key: string; valid: boolean; stored: boolean; upstream_status: number; reason: string }>(
      "POST",
      `/apps/${encodeURIComponent(app)}/secrets/claude-verify`,
      key ? { value, key } : { value },
    ),

  // ── Workflow surface (W1) ───────────────────────────────────────
  // Workflow = supertype across xpio scheduled loops + n8n visual
  // DAGs. The kind field disambiguates; the rest of the schema is
  // shared. Backed by /me/workflows + /me/runs aggregators.
  // A compute job's status, for the workflow canvas.
  //
  // The browser cannot reach Lumilake directly: /ll/<site>/ wants a PAT, this
  // SPA carries a session, and session-bearer rejects PATs. identity proxies
  // it read-only (GET /me/compute/jobs/:site/:job_id).
  //
  // `terminal` comes from the SERVER so every caller agrees what "done" means —
  // a poller that decides for itself eventually decides differently.
  //
  // `progress.<phase>` is JOB-level, not per-op: measured on a real completed
  // job, the keys are queuing / query parsing / data probing / execution /
  // outputs, and the workflow's op ids appear nowhere. Do not try to paint
  // these onto graph nodes.
  computeJob: (site: string, jobId: string) =>
    call<{
      job_id: string;
      site: string;
      status: string;
      terminal: boolean;
      error?: unknown;
      progress?: Record<string, { completed?: boolean; details?: unknown }>;
      /** FlowMesh workflow(s) the job dispatched (best-effort; may be empty). */
      workflows?: Array<{ workflow_id: string; status?: string }>;
    }>("GET", `/compute/jobs/${encodeURIComponent(site)}/${encodeURIComponent(jobId)}`),

  // The other jobs from the SAME run. With N arms fanned out over one graph
  // there are N jobs against one canvas, and the panel only ever holds the one
  // a chat tool call returned. Gated identically to computeJob: the siblings of
  // a job you own, 404 for one you do not.
  //
  // `arm` can be absent — a single-job run has none — and a switcher must show
  // the job id rather than an empty label when it is.
  computeJobSiblings: (site: string, jobId: string) =>
    call<{
      app?: string;
      loop?: string;
      run_ts?: number;
      jobs: Array<{
        job_id: string;
        site: string;
        arm?: string;
        /** HALO placement, op -> worker. Absent when nobody previewed. */
        workers?: Record<string, string>;
      }>;
    }>(
      "GET",
      `/compute/jobs/${encodeURIComponent(site)}/${encodeURIComponent(jobId)}/siblings`,
    ),

  listWorkflows: (kind?: "scheduled" | "visual") =>
    call<{ workflows: MeWorkflowRow[]; count: number; as_of: string }>(
      "GET",
      kind ? `/workflows?kind=${kind}` : "/workflows",
    ),
  workflowDetail: (slug: string) =>
    call<MeWorkflowDetail>(
      "GET",
      `/workflows/${encodeURIComponent(slug)}`,
    ),

  // Direct compose for the composer wizard — instant draft spec, no chat LLM.
  composeWorkflow: (intent: string, name?: string) =>
    call<Record<string, unknown>>("POST", "/workflows/compose", { intent, name }),

  listRuns: (params?: {
    state?: string;
    workflow?: string;
    since?: string;
    until?: string;
    limit?: number;
    cursor?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.state) qs.set("state", params.state);
    if (params?.workflow) qs.set("workflow", params.workflow);
    if (params?.since) qs.set("since", params.since);
    if (params?.until) qs.set("until", params.until);
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    if (params?.cursor) qs.set("cursor", params.cursor);
    const q = qs.toString();
    return call<{
      runs: MeRunRow[];
      count: number;
      total: number;
      next_cursor: string;
      // identity v0.5.477+: more rows past next_cursor (keyset paging), and
      // each source's outcome (journal / store / n8n → ok | timeout | …).
      has_more?: boolean;
      sources?: Record<string, string>;
      as_of: string;
    }>("GET", q ? `/runs?${q}` : "/runs");
  },
  runDetail: (runId: string) =>
    call<MeRunDetail>("GET", `/runs/${encodeURIComponent(runId)}`),
  runMark: (runId: string, state: "succeeded" | "failed", note?: string) =>
    ownerWriteApplied(
      call<{ run_id: string; new_state: string; note: string } & QueuedWrite>(
        "POST",
        `/runs/${encodeURIComponent(runId)}/feedback`,
        { verdict: state, note },
      ),
    ),

  // ── Mind / Improve surface (W4) ─────────────────────────────────
  // Reads existing usage_events + journal + draft state to produce
  // plain-English deltas for one workflow.
  mindWorkflow: (slug: string) =>
    call<{
      slug: string;
      app: string;
      loop: string;
      this_month: MeMindStats;
      prev_month: MeMindStats;
      deltas: Array<{ headline: string; detail?: string; trend: "up" | "down" | "flat" }>;
      as_of: string;
    }>("GET", `/mind/workflow/${encodeURIComponent(slug)}`),
  mindEvaluate: (skill_name: string, for_app: string) =>
    call<{ queued: boolean; skill: string; for_app: string; note: string }>(
      "POST",
      "/mind/evaluate",
      { skill_name, for_app },
    ),

  // ── Cycle detail (per-dot drill-in) ─────────────────────────────
  // One cycle's full record: summary (outcome, observe-gate, offers,
  // review queue) + staged steps. Keyed by the cycle dir-id carried in
  // MeWorkflowRow.runs_recent[].ts — that's what makes sparkline dots
  // addressable.
  //
  // `ts` may also be the run store's UNIX SECONDS (run-tree nodes carry
  // `run_ts` in that form); the endpoint only resolves the dir-id, so it is
  // normalised HERE rather than at each of the ~8 call sites — one of which
  // (TrajectoryGraph "Open pipeline") forgot and 404'd.
  // Shared in flight and for 5 s: the run page's answer card and its outputs
  // both read the same run, and each read costs ~4 s on a cloud install (the
  // scheduler reads the cycle dir) — two parallel calls doubled the wait.
  cycleDetail: (app: string, loop: string, ts: string) => {
    const path = `/cycles/${encodeURIComponent(app)}/${encodeURIComponent(loop)}/${encodeURIComponent(toCycleId(ts))}`;
    const hit = cycleDetailShared.get(path);
    if (hit && Date.now() - hit.at < 5_000) return hit.p;
    const p = call<MeCycleDetail>("GET", path);
    cycleDetailShared.set(path, { p, at: Date.now() });
    p.catch(() => cycleDetailShared.delete(path));
    if (cycleDetailShared.size > 50) cycleDetailShared.delete(cycleDetailShared.keys().next().value as string);
    return p;
  },

  // ── Latest output (DB-backed) ───────────────────────────────────
  // cycleDetail above, like cycle-log / /me/runs / /me/cycles, reads the cycle
  // dir OFF DISK — and identity mounts no tenant volume, so for every app and
  // every user those return empty. This one reads me_app_runs, which the
  // scheduler self-reports into, and is the only path by which the Outputs tier
  // can see an artifact at all.
  latestOutput: (app: string, loop?: string) =>
    call<MeLatestOutput>(
      "GET",
      `/apps/${encodeURIComponent(app)}/latest-output` +
        (loop ? `?loop=${encodeURIComponent(loop)}` : ""),
    ),

  // Run history for the branch/lineage tree (#16). Same endpoint the panel
  // already polls, but typed to carry the OPTIONAL lineage fields the backend
  // adds to each cycle's cycle.json (parent_run_id / branch_label / key_metric).
  // When those fields are absent (older cycles) the tree degrades to a linear
  // by-time chain — the consumer handles that.
  // `study` asks identity for ONE experiment's runs before it applies the limit (an experiment's runs can sit behind
  // a thousand newer ones of the same workflow); an identity that predates it ignores it, and callers filter anyway.
  cyclesList: (app: string, loop: string, limit = 50, study?: { id: string; branches: string[] }) =>
    call<{ cycles: MeCycleListItem[]; count: number }>(
      "GET",
      `/cycles?app=${encodeURIComponent(app)}&loop=${encodeURIComponent(loop)}&limit=${limit}` +
        (study ? `&study=${encodeURIComponent(study.id)}&branches=${encodeURIComponent(study.branches.join(","))}` : ""),
    ),

  // ── Dataset / casebook explorer ─────────────────────────────────
  appDatasets: (app: string) =>
    call<{ app: string; datasets: MeDatasetGroup[]; count: number }>(
      "GET",
      `/apps/${encodeURIComponent(app)}/datasets`,
    ),
  // An app's own data file (data/sets/…): read directly, else as Studio last saved it (identity v0.5.544+).
  appDataFile: (app: string, path: string) =>
    call<{ app: string; path: string; content: string; bytes: number; sha: string; from: "app" | "saved"; saved_at?: string }>(
      "GET",
      `/apps/${encodeURIComponent(app)}/data-file?path=${encodeURIComponent(path)}`,
    ),
  appDatasetFile: (app: string, path: string) =>
    call<MeDatasetFile>(
      "GET",
      `/apps/${encodeURIComponent(app)}/dataset-file?path=${encodeURIComponent(path)}`,
    ),

  // The case roster — what the picker lists.
  casebook: (app: string) =>
    call<{ app: string; cases: MeCasebookCase[] }>(
      "GET",
      `/apps/${encodeURIComponent(app)}/casebook`,
    ),

  // One case, ANALYST-SAFE: opening prompt, client context, question texts.
  // The server builds this by inclusion, so it structurally cannot carry
  // structure_4_ground_truth — a candidate may read the question, never the
  // marking scheme. Do not add a "full" variant on this path.
  casebookCase: (app: string, caseId: string) =>
    call<MeCasebookCaseDetail>(
      "GET",
      `/apps/${encodeURIComponent(app)}/casebook/${encodeURIComponent(caseId)}`,
    ),

  // A case's full evaluation report (per-Q triangulated scores + cited evidence
  // + cross-cycle regressions) — the interview_report markdown the runner wrote.
  // `ts` (a cycle dir-id) pins the report to a specific run; omit for the newest.
  caseReport: (app: string, caseId: string, ts?: string) =>
    call<{ case_id: string; ts: string; name: string; content: string; truncated: boolean }>(
      "GET",
      `/apps/${encodeURIComponent(app)}/case-report?case_id=${encodeURIComponent(caseId)}${ts ? `&ts=${encodeURIComponent(ts)}` : ""}`,
    ),

  // Goal-metric trajectory across cycles (improvement over iterations).
  // `events` maps a cycle dir-id → a discrete event (learn|fix|bug|analyze)
  // for the curve overlay.
  // Experiments — hypothesis × variants × dataset/casebook × metric.
  // `definitions`: studies whose definition is still on its way to the
  // scheduler, or that it refused (with its reason). Without them a refused
  // study looked exactly like a slow one.
  // GET /me/compute — the fleet as COUNTS ONLY (site, kind, total, busy, idle),
  // read server-side for every signed-in user (identity v0.5.481+). 503 when
  // capacity is unavailable; the Compute panel then leaves it out.
  computeSummary: () =>
    call<{ capacity: import("@/lib/compute").ComputeCapacity[]; sites: Array<{ site: string; ok: boolean }>; as_of: string }>("GET", "/compute"),
  // GET /me/measure/gpus — the GPUs a measurement can run on, with each one's memory-share limits (identity v0.5.634).
  measureGpus: () =>
    call<{ gpus: Array<{ gpu: string; name?: string; site?: string; memory_gib?: number; min_memory_share?: number | null; max_memory_share?: number | null }>; sites?: string[] }>("GET", "/measure/gpus"),
  // GET /me/apps/:app/queue — this app's queued/running/recent run requests,
  // read from the scheduler's queue (identity v0.5.481 + scheduler v0.4.111).
  appQueue: (app: string) =>
    call<{ app: string; count: number; rows: import("@/lib/compute").QueueRow[]; progress: Record<string, unknown> }>("GET", `/apps/${encodeURIComponent(app)}/queue`),
  experiments: (app: string) =>
    call<{ experiments: MeExperiment[]; count: number; definitions?: MeStudyDefinition[] }>(
      "GET", `/apps/${encodeURIComponent(app)}/experiments`),
  experiment: (app: string, id: string) =>
    call<MeExperimentDetail>(
      "GET", `/apps/${encodeURIComponent(app)}/experiments/${encodeURIComponent(id)}`),

  // CREATE / EDIT an experiment. Until this existed there was no write path at
  // all -- defining a metric or a case scope meant hand-editing .xpcloud.yaml
  // AND .manifest.json, app_push, then per-tenant propagation. That is how
  // quant-research shipped `real_tape_rate` against rows that only ever carried
  // `real_tape`, reporting n=0 across 19 real runs while they piled up.
  //
  // Returns 202 + an intent id, NOT the finished object: identity mounts no
  // tenant volume, so the scheduler applies the edit. Poll with waitForIntent,
  // exactly as install does.
  //
  // The server enforces the rule that separates the two kinds of thing -- a
  // metric AND a scope (dataset_id or cases[]) are both required, because a
  // loop without them is a workflow, not an experiment.
  /** conclude / archive / reopen / checkpoint / fork / remove_arm / delete / revert.
   *
   * Queued as an intent; the scheduler applies it. `status: concluded|archived`
   * has been READ by the card since it was written with nothing able to write
   * it, so an experiment that was finished stayed "collecting" forever — while
   * the cycle hook emitted an offer naming the verb. */
  experimentControl: (
    app: string,
    experiment: string,
    body: {
      op: "conclude" | "archive" | "reopen" | "checkpoint" | "fork" | "remove_arm" | "delete" | "revert";
      reason?: string; new_id?: string; arm?: string; dataset_version?: string;
    },
  ) =>
    call<{ intent_id: string; app: string; experiment: string; op: string; status: string }>(
      "POST",
      `/apps/${encodeURIComponent(app)}/experiments/${encodeURIComponent(experiment)}/control`,
      body,
    ),
  // A study (experiments compared on one metric) defined — and with run=true
  // run — in one call. The runs travel inside the same intent, so they cannot
  // be queued before the definition exists. 422 carries data.errors[] listing
  // every define-time problem (unknown workflow, metric it does not report…).
  defineStudy: (
    agent: string,
    body: {
      id: string;
      workflow: string;
      metric: { name: string; higher_is_better?: boolean };
      experiments: Array<{ id: string; [k: string]: unknown }>;
      dataset_id?: string;
      cases?: string[];
      min_samples?: number;
      success_criteria?: string;
      samples?: number;
    },
    run = false,
  ) =>
    call<{
      intent_id: string;
      study: string;
      status: string;
      experiments: Array<{ id: string; runs_queued?: number }>;
      warnings: string[];
    }>("POST", `/agents/${encodeURIComponent(agent)}/studies${run ? "?run=1" : ""}`, body),

  upsertExperiment: (
    app: string,
    body: {
      id: string;
      loop: string;
      metric: { name: string; higher_is_better?: boolean };
      title?: string;
      dataset_id?: string;
      cases?: string[];
      kind?: string;
      description?: string;
      hypothesis?: string;
      success_criteria?: string;
      min_samples?: number;
      arms?: Record<string, unknown>[];
    },
  ) =>
    call<{ intent_id: string; app: string; experiment: string; status: string }>(
      "POST", `/apps/${encodeURIComponent(app)}/experiments`, body),
  experimentCase: (app: string, id: string, caseId: string) =>
    call<{ case_id: string; rows: MeExperimentRow[]; latest_by_question: Record<string, { ts: string; metrics: Record<string, number> }> }>(
      "GET", `/apps/${encodeURIComponent(app)}/experiments/${encodeURIComponent(id)}/case/${encodeURIComponent(caseId)}`),
  loopMetricSeries: (app: string, loop: string) =>
    call<{ app: string; loop: string; series: MeMetricSeries[]; events: Record<string, string> }>(
      "GET",
      `/apps/${encodeURIComponent(app)}/loops/${encodeURIComponent(loop)}/metric-series`,
    ),
  mindSkills: (compare: string) =>
    call<{
      skill: string;
      rows: Array<{
        ts: string;
        skill: string;
        version: string;
        model: string;
        casebook: string;
        score: number;
        latency_s: number;
        cost_cents: number;
        sample_size?: number;
      }>;
      count: number;
      as_of: string;
    }>("GET", `/mind/skills?compare=${encodeURIComponent(compare)}`),

  // ── Agent aliases (Phase 4: app→agent) ───────────────────────────
  // Per docs/architecture/unified-components.md the deployable unit is the
  // "agent" (was "app"). The backend keeps /me/apps as a stable alias, so
  // these thin wrappers delegate to the existing endpoints unchanged — the
  // rename lives at the type/label layer, not the wire. Prefer these in new
  // code; the `apps`-named methods above stay for back-compat.
  listAgents: () => me.listApps(),
  installAgent: (
    slug: string,
    runtime: "local" | "cloud" = "local",
    as?: string,
    opts?: { sidebar_show?: boolean; sidebar_label?: string; sidebar_section?: string; services?: Record<string, { setup: Record<string, unknown> }> },
  ) => me.installApp(slug, runtime, as, opts),
  uninstallAgent: (agent: string) => me.uninstallApp(agent),
  updateAgent: (agent: string, dryRun = false) => me.updateApp(agent, dryRun),
  addSkillToAgent: (agent: string, skillRepo: string, version?: string) =>
    me.addSkillToApp(agent, skillRepo, version),
};

export interface MeMindStats {
  run_count: number;
  success_count: number;
  failure_count: number;
  skipped_count: number;
  success_rate: number;
  avg_duration_s: number;
  drafts_created?: number;
  drafts_accepted?: number;
  draft_accept_rate?: number;
}

// Workflow + run typed shapes (matches lumid_identity/internal/handler).
export interface MeWorkflowRow {
  slug: string;
  kind: "scheduled" | "visual";
  name: string;
  /** The workflow's title from the app's spec ("Stock backtests"), when it
   *  declares one — `name` is usually the loop slug. */
  title?: string | null;
  app?: string;
  // App bundle version (manifest.json) — sent by /me/workflows; the app
  // index reads the freshest row's version for the app card.
  version?: string;
  trigger: string;
  enabled: boolean;
  tenant: boolean;
  showcase?: boolean;
  last_run_ts?: number;
  last_run_ok?: boolean;
  /** What the newest finished run recorded (CLAUDE-CODE.md section 12.10) — put into words by lib/last-result. */
  last_result?: { failing?: number; checks?: number; skipped?: number; summary?: string; cost_usd?: number };
  /** Never served: its spec declares a `failing` metric, lower is better (hooks/useAppGraph). */
  counts_failing?: boolean;
  /** The experiment version the last run ran, when it ran one (identity v0.5.536+). */
  last_run_version?: string;
  /** Did the run before the last succeed (identity v0.5.537+; a cloud install has no run_spark). */
  prev_run_ok?: boolean;
  /** When the scheduler runs it next; absent = it holds no job for it (identity v0.5.726+). */
  next_run_ts?: number;
  /** Declared but it will not run: "rejected" or "stopped" — put into words by lib/schedule-problem. */
  schedule_problem?: string;
  schedule_problem_reason?: string;
  description?: string;
  engine?: string;
  step_count?: number;
  n8n_id?: string;
  // Sparkline char-encoding: "o"=succeeded, "x"=failed, "_"=skipped,
  // "."=running. Oldest→newest, max 14 chars.
  run_spark?: string;
  // Month-to-date server-funded cost in cents. 0/undefined when the
  // workflow has logged no usage_events this month.
  cost_cents_mtd?: number;
  // True when a cycle is in-progress right now (newest cycle dir newer
  // than the last completed journal entry). Drives the live "running"
  // indicator so long loops don't look frozen.
  running?: boolean;
  // True when the last run succeeded only via a retry/fallback (self-healed).
  // Dashboard shows an amber dot — flaky-but-recovering, not clean green.
  last_run_recovered?: boolean;
  // Per-dot addressing for the sparkline — one entry per run_spark char,
  // SAME order (oldest→newest). Lets each dot open its cycle detail. `ts`
  // is the cycle dir-id ("" if no cycle dir matched, e.g. a skipped run).
  runs_recent?: SparkRun[];
  // experiments this workflow feeds (steps[].experiment / engine.experiment)
  experiment_ids?: string[];
  // What this loop is scored ON (loops[].metrics.primary) and what it is
  // scored OVER (its own dataset_id, else the attached experiment's).
  // A loop with both is an experiment; with neither it is a plain workflow.
  metric?: string;
  dataset_id?: string;
  // The loop's declared objective (xpcloud.yaml loops[].goal) — what it's
  // chasing + the metrics it tracks. Drives the app-overview goal header.
  goal?: { primary: string; tracked?: string[] };
  // Dataset ids/refs the loop runs against (xpcloud.yaml loops[].datasets).
  datasets?: string[];
  // The app's top-level dataset repos with their own version — each a
  // separate, independently-versioned xpio DATASET repo the app mounts
  // (distinct from the app's own AGENT repo). Drives the Data tab's version.
  datasets_detail?: MeDatasetRef[];
  // The app's knowledge agents (top-level memory_agents + roles[].memory_agent).
  // Powers the learning-history timeline. App-level, repeated on each loop row.
  memory_agents?: string[];
  // The workflow's agent at its current version ("v<N>" memories banked). The
  // agent attaches to the workflow and evolves; the run tree shows per-run
  // versions, this is its "now". Empty when no memory agents.
  agent_version?: string;
}

// One mounted dataset repo + its own version (an independently versioned xpio
// DATASET repo, distinct from the app's AGENT repo).
export interface MeDatasetRef {
  id?: string;
  repo?: string;
  version?: string;
  /** A Data Warehouse table the app reads (`data: source: table:<schema>.<name>`; listed, never copied). */
  table?: string;
}

// Goal-metric trajectory (GET /me/apps/:app/loops/:loop/metric-series).
export interface MeMetricSeries { label: string; points: Array<{ ts: string; v: number }> }

// ── Experiments (xpio opinion) ──────────────────────────────────────
export interface MeExperimentVariantAgg { n: number; mean: number; stdev?: number | null; last?: number }
export interface MeExperimentArm {
  id: string;
  description?: string;
  [k: string]: unknown; // the arm's config overrides (judge_panel, prompts, …)
}
export interface MeStudyDefinition {
  id: string;
  workflow?: string;
  status: "defining" | "failed" | "defined";
  error?: string;
  intent_id: string;
  at: string;
}

export interface MeExperiment {
  /** The spec's own name for it (a `title:`), when it declares one. */
  title?: string | null;
  /** Never served: the app's own word for a version, laid on for the page (lib/research-map withVersionWords). */
  version_word?: string;
  /** Never served: what Claude Code is doing on it, for an app that tracks its work as experiments, while it has no
   *  results of its own (lib/research-map withWorkStatus). */
  work_status?: { tone: "ok" | "running" | "failing" | "attention" | "idle"; text: string };
  id: string; hypothesis: string; kind: "explore" | "arms" | "regression";
  /** Measured once centrally for every install (the spec's `shared: true`):
   *  identity serves the operator's state, so these runs are not this user's own. */
  shared?: boolean;
  status: string; dataset_id?: string;
  /** When it was put to sleep (`status: archived`). */
  slept_at?: string;
  // DECLARED arms (experiments[].arms[]), as opposed to `variants`, which is
  // what has actually been OBSERVED. An arm present here and absent there has
  // never been run — that is the one the panel offers to dispatch.
  arms?: MeExperimentArm[];
  // App-authored dispatch routing. `loop` picks WHICH attached loop a button
  // dispatch uses (only one may be self-sufficient); `ask`, when present,
  // means the run needs a SUBJECT the button cannot know (e.g. which
  // strategy) — hand dispatch to the chat rail with this question instead of
  // firing a run that measures nothing.
  dispatch?: { loop?: string; ask?: string };
  // Honesty fields written by experiments.evaluate(). `comparable: false` means
  // the RANKING was withheld because the arms were measured under different
  // instruments; per-arm means are still facts. Never render a winner then.
  comparable?: boolean;
  instruments?: number | null;
  compare_within?: string[] | null;
  dataset_version?: string | null;
  dataset_versions_seen?: string[];
  metric?: { name: string; higher_is_better?: boolean; source?: string };
  metric_name?: string; benchmark_id?: string; baseline?: unknown;
  success_criteria?: string; min_samples?: number; loops?: string[];
  n_results: number; variants?: Record<string, MeExperimentVariantAgg>;
  // The numeric metric keys the rows ACTUALLY carry, and why n is zero when it
  // is. `n_results: 0` alone cannot distinguish "never ran" from "the declared
  // metric name matches nothing the loop emits" — the shape that hid
  // real_tape_rate for 19 runs across three tenants.
  metric_keys_seen?: string[]; n_zero_reason?: string | null;
  // The zero is neither "never ran" nor "metric mismatch": a feeding loop ran
  // and SUCCEEDED, the state was recomputed after it, and the ledger is still
  // empty because the loop never calls experiments.record_result. Its own flag
  // because the badge labels n_zero_reason "metric mismatch" by default, and
  // here the declared name is right — the loop just does not record.
  unrecorded?: boolean;
  /** Set by the UI (lib/experiment-verdict servedExperiment), never served: the list counted no results, so each
   *  version's count and mean were read from the detail's curve (its runs). No comparison was made over them. */
  counted_from_runs?: boolean;
  /** Set by the UI (lib/pending-versions), never served: versions Add versions saved that the list doesn't carry yet. */
  pending_arms?: string[];
  best_variant?: string | null; baseline_value?: number | null;
  /** Set by the UI (lib/rankings), never served: the ranking the experiment's own
   *  evidence gives — ties listed, over-limit versions out. Every surface reads
   *  the best version from here when it is set, not from `best_variant`. */
  ranked?: { best: string | null; tied: string[]; over: string[]; overWhy?: Record<string, string>; decidedBy?: { name: string; label: string; unit: string; arm: string; value: number } };
  delta?: number | null; delta_pp?: number | null;
  criteria_met: boolean; criteria_reason?: string; verdict?: string;
  higher_is_better?: boolean; updated_at?: string;
  // When the served state was last COMPUTED. evaluate() runs once per loop RUN,
  // so a quiet experiment serves a number that is arbitrarily old with nothing
  // to say so — measured 2026-09-09, a panel and a chat both quoted a four-day-
  // old figure as current.
  state_updated_at?: string;
  // The served state was computed under a metric the spec no longer declares
  // (identity marks it; verdict fields are withheld until the next run).
  state_stale?: boolean; state_metric?: string;
  // No loop can feed this experiment (no dispatch.loop, not under any loop's
  // engine.experiment) — its 0 results are permanent until the spec changes.
  unfed?: boolean; unfed_reason?: string;
  // A loop feeds it, but that loop never ran or failed every recent run.
  starved?: boolean; starved_reason?: string;
  // ── Rows the number did NOT count ──
  // n_results counts rows carrying the DECLARED metric; n_rows_total counts the
  // ledger. Only the n=0 case was ever explained, so a partial drop was
  // invisible: 364 of 1,558 rows estate-wide carry no declared metric.
  n_rows_total?: number;
  rows_dropped?: number | null;
  rows_out_of_scope?: number | null;
  // ── Declaration vs ledger ──
  // A group the experiment never declared keeps its mean and may not win;
  // a declared arm with no rows is named so it can be offered.
  undeclared_variants?: string[] | null;
  arms_never_run?: string[] | null;
  // ── The comparison ──
  // Every arm pair with its interval. `paired` says the rows shared subjects
  // (the estimator is chosen per pair by whichever has the smaller standard
  // error); `n_for_80pct_power` is how many pairs it would take to resolve a
  // difference this size, which is usually the number that argues against
  // running more.
  pairwise?: MeExperimentPair[] | null;
  unit_dims?: string[] | null;
  // Arms the winner is NOT separable from: their interval against it crosses
  // zero. Rendered beside the verdict, never instead of the means.
  not_separable_from?: string[] | null;
  // Gated chains (LumidOS evaluate, rows with dims.stage): how far each version
  // got and whether its newest row there passed; and whether the best number
  // comes from a step that version did not pass.
  gate_progress?: Record<string, { reached: string; index: number; passed: boolean }> | null;
  best_failed_gate?: boolean | null;
  best_stopped_at?: string | null;
  // What the run QUEUE knows and the ledger cannot: a failed run writes no row,
  // so without this a dispatched arm that kept dying is indistinguishable from
  // one that was never dispatched.
  dispatch_failures?: {
    total: number;
    by_arm: Record<string, { failed: number; attempts: number; last_error?: string }>;
  } | null;
}
export interface MeExperimentPair {
  a: string; b: string;
  delta: number; se: number; sd?: number | null;
  t?: number | null; ci95?: [number, number] | null;
  paired: boolean; n_pairs: number;
  /** Common units that existed when the unpaired estimator won anyway. */
  pairs_available?: number;
  separated: boolean;
  n_for_80pct_power?: number;
}
export interface MeExperimentRow {
  ts: string; cycle_ts?: string; variant_id: string;
  metrics: Record<string, number>; dims?: Record<string, string>; n?: number;
}
export interface MeExperimentCase {
  case_id: string; n: number; latest: number; mean: number;
  delta_vs_prev?: number; points: Array<{ ts: string; v: number }>;
}
export interface MeExperimentDetail extends MeExperiment {
  state?: Record<string, unknown>;
  results: MeExperimentRow[];
  series: Array<{ variant_id: string; points: Array<{ ts: string; v: number }> }>;
  cases: MeExperimentCase[];
}

// Dataset explorer shapes (GET /me/apps/:app/datasets + /dataset-file).
// A roster row. `fields` is the scalar preview the server can cheaply extract
// (industry, difficulty, title…); anything longer lives in the detail read.
export interface MeCasebookCase {
  id: string;
  label: string;
  fields?: Record<string, unknown>;
  latest_score?: number;
}

// The analyst-safe case view. Note what is ABSENT and must stay absent:
// structure_4_ground_truth (the answer key) and structure_2 (the interviewer's
// release inventory — facts the candidate is meant to have to ask for).
export interface MeCasebookCaseDetail {
  id: string;
  unavailable?: boolean;
  case_type?: string;
  difficulty?: string;
  industry?: string;
  topic?: string;
  expected_duration_minutes?: number;
  opening_prompt?: string;
  source?: { title?: string; year?: number };
  client_context?: Record<string, unknown>;
  questions?: Array<{
    q_id: string;
    type?: string;
    question_text?: string;
    information_to_share_upfront?: string;
  }>;
}

export interface MeDatasetFileRef { path: string; name: string; bytes: number; kind: string }
export interface MeDatasetGroup { group: string; label: string; files: MeDatasetFileRef[] }
export interface MeDatasetFile { app: string; path: string; name: string; kind: string; bytes: number; truncated: boolean; content: string }

// One row of GET /me/cycles?app=&loop= — a run in this loop's history. The
// lineage fields are OPTIONAL: the backend (G3c) writes parent_run_id +
// branch_label into cycle.json so runs form a tree; key_metric is the run's
// headline score for the tree node. Older cycles lack them → linear fallback.
export interface MeCycleListItem {
  app?: string;
  loop?: string;
  ts: string;             // cycle dir-id (→ me.cycleDetail) — the node id
  ok?: boolean;
  running?: boolean;
  /** Pressed but not finished: its queue row, not a cycle — watch it, don't open it (identity #234). */
  in_flight?: boolean;
  /** Pressed, not started yet. */
  queued?: boolean;
  /** An in-flight row's run request id (what Run answered), when identity says. */
  intent_id?: string;
  /** The fleet job a running run submitted (named <app>:<workflow>:<run>). */
  job?: { id: string; site?: string; status?: string } | null;
  duration_s?: number;
  step_count?: number;
  cost_usd?: number;
  total_tokens?: number;
  // ── Lineage (optional; absent on pre-G3c cycles) ──
  parent_run_id?: string; // the cycle ts this run forked/continued from
  branch_label?: string;  // human label for the branch this run belongs to
  /** The inputs this run was asked to run with, e.g. {city: "Singapore"} (2026-12-01). */
  args?: Record<string, string | string[]>;
  // The run's headline metric, surfaced on the node. Either a {name,value}
  // pair or a bare number; read defensively.
  key_metric?: { name?: string; value?: number } | number;
  /** The run's number came from an identical earlier measurement (/me/measure). */
  reused?: boolean;
  /** Where the run's number came from, in the run's own words. */
  measured_on?: string;
  /** The app's git state this run executed (CLAUDE-CODE.md section 6): a ref other than main or a tag is a draft run. */
  git?: { sha?: string; ref?: string; dirty?: boolean };
  /** Who started it: "studio" | "claude-code-mcp" | "scheduler" | "chat". */
  client?: string;
}

// One addressable dot in a workflow's run sparkline.
export interface SparkRun {
  ts: string; // cycle dir-id (→ me.cycleDetail), "" when unmatched
  st: string; // state char: o|r|x|_|.  (mirrors run_spark)
}

// Cycle detail (GET /me/cycles/:app/:loop/:ts) — the per-dot drill-in.
// summary.* mirrors the cycle/journal contract (also typed locally in
// inspector.tsx); kept loose here so the CycleCard can read what it needs.
export interface MeCycleStep {
  step_id: string;
  skill?: string;
  stage?: string;
  ok: boolean;
  output_summary?: string;
  // Full output dict + prompt audit — the server has always sent these
  // (me_cycle.go); the type lagged the payload. The canvas step
  // inspector renders them.
  output?: Record<string, unknown>;
  prompt_sha?: string;
  prompt_preview?: string;
  error?: string;
  duration_s?: number;
}
export interface MeLatestOutput {
  app: string; loop?: string; run_ts?: number; ok?: boolean;
  duration_s?: number;
  // The cycle's sidecar artifacts — same shape as MeCycleDetail.files.
  outputs?: Record<string, unknown> | null;
  /** What the run SAID, as opposed to what it measured.
   *
   * `offers` is the cycle's "criteria met — conclude or promote the winner"
   * prompt, emitted exactly once on the flip. It was written to the cycle dir
   * and every renderer read that dir off a volume the API service does not
   * mount, so the one proactive signal the platform produces was delivered
   * nowhere. `step_errors` is the text behind a failure, which FailureCard had
   * no way to show. */
  events?: {
    offers?: Array<{ kind?: string; title?: string; detail?: string; experiment_id?: string }>;
    step_errors?: string[];
    outcome?: string;
    reason?: string;
  } | null;
}
export interface MeRunStepEvent {
  step_id: string;
  stage?: "observe" | "hypothesize" | "act" | "analyze" | "learn" | null;
  kind?: "llm" | "tool" | "stage" | "command";
  started_at?: number | null; // epoch seconds
  ended_at?: number | null;
  ok: boolean;
  summary?: string;
}

export interface MeCycleDetail {
  app: string;
  loop: string;
  ts: string;
  summary: {
    outcome?: "ran" | "no_change" | "awaiting_review" | "no_setup";
    observe_gate?: { evaluated: boolean; passed: boolean; reason: string };
    review_queue?: Array<{ step_id: string; kind: string; outbox_ref: string }>;
    offers?: Array<{ id?: string; kind: string; title: string; detail?: string }>;
    // Substance the CycleCard mines for real insight (shapes vary by app;
    // read defensively). decisions[] carries trade proposals/verdicts;
    // metrics is a flat dict of run KPIs; improvement signals a self-mutation;
    // auto_publish.memories[agent].pushed is the compounding count.
    decisions?: Array<Record<string, unknown>>;
    metrics?: Record<string, unknown>;
    improvement?: { mutations_proposed?: boolean; mutates?: string[]; pr_url?: string | null; branch?: string };
    auto_publish?: { memories?: Record<string, { pushed?: number }> };
    step_errors?: unknown[];
    steps_run?: number;
    command_engine?: { case_file?: string; case_id?: string };
    // Aggregated LLM cost for the cycle (runner writes it into cycle.json
    // from per-call usage records). cost_usd is notional — operator cycles
    // run on the subscription, tenant cycles on owned GPUs (cost_usd=0).
    cost?: {
      calls?: number;
      input_tokens?: number;
      output_tokens?: number;
      total_tokens?: number;
      cost_usd?: number;
      by_model?: Record<string, { calls: number; input_tokens: number; output_tokens: number; cost_usd: number }>;
    };
    next?: string;
    /** A chain run's per-stage rows (LumidOS #217): {loop, status, needs?, reason?, error?, metrics?}. */
    stages?: Array<Record<string, unknown>>;
    [k: string]: unknown;
  };
  steps: MeCycleStep[];
  // The cycle's outcome, by the run store's rule (no step errors and cycle.json
  // not ok:false) — so it agrees with the run list. summary.ok carries the same
  // value; summary.ok_as_written keeps what cycle.json said when it differed.
  ok?: boolean;
  // "scheduler" when identity had the scheduler read the owner's cycle dir.
  source?: string;
  running?: boolean;
  // Why the per-step detail could not be read (not "the run did nothing").
  unavailable?: string;
  // Sidecar artifacts written as standalone files (observations, proposal,
  // result, patterns, …) — the real per-stage content for apps that don't
  // inline everything into cycle.json. Keyed by filename (no extension).
  files?: Record<string, unknown>;
  /** The fleet compute jobs this run self-reported (Lumilake job id + site,
   *  plus the arm when it fanned out) — the caller's own run-store row. `[]`
   *  when it ran none; absent on an identity that predates the field. */
  compute_jobs?: MeRunComputeJob[];
  // The per-step timeline the runner self-reported (identity v0.5.476+):
  // one entry per step, in order. Absent when the run reported none.
  events?: MeRunStepEvent[];
  // "run_store" when `steps` were built from `events` (no cycle dir readable).
  steps_source?: string;
}

/** One Lumilake job a run launched. Address = (site, job_id). */
export interface MeRunComputeJob {
  job_id: string;
  site: string;
  arm?: string;
  /** HALO placement, op -> worker. */
  workers?: Record<string, string>;
}

// The loop declaration verbatim from xpcloud.yaml (rawLoop in
// admin_loops.go). Pattern A ships steps[]; Pattern B ships engine +
// skills_invoked[] (documentation-only ordering).
export interface LoopDefinition {
  name?: string;
  schedule?: string;
  knowledge_agent?: string;
  description?: string;
  mode?: string;
  skills?: string[];
  skills_invoked?: string[];
  datasets?: string[];
  steps?: Array<{ id?: string; skill?: string; knowledge_agent?: string; experiment?: string }>;
  engine?: { type?: string; module?: string; experiment?: string; stages?: LoopChainStage[] };
  goal?: { primary?: string; tracked?: string[] };
}

/** One stage of a chain workflow (`engine.type: chain`), as LumidOS spec_v2.chain_stages writes it and
 *  identity's rawEngine.Stages passes through (contract C4). `loop` is the stage id; a `{module}` stage is a
 *  measurement. Every field but `loop` is optional, and an identity that predates C4 sends no stages at all. */
export interface LoopChainStage {
  loop?: string;
  module?: string;
  op?: unknown;
  python?: string;
  dag?: string;
  inputs?: Record<string, unknown>;
  needs?: string[];
  /** Display title, when identity or the spec carries one. */
  title?: string;
  display_name?: string;
  [k: string]: unknown;
}

export interface MeWorkflowDetail {
  slug: string;
  kind: "scheduled" | "visual";
  app?: string;
  loop?: string;
  source?: "tenant" | "operator-shared";
  definition: LoopDefinition & Record<string, unknown>;
}

export interface MeRunRow {
  run_id: string;
  workflow_slug: string;
  // "job" = a lum.id/data entrance job (run_id "job:<id>"); identity adds them
  // best-effort and reports the outcome in `sources.jobs`.
  kind: "scheduled" | "visual" | "job";
  name: string;
  app?: string;
  state: "succeeded" | "failed" | "running" | "skipped" | "canceled" | "queued";
  started_at: number;
  started_iso?: string;
  duration_s?: number;
  reason?: string;
  /** The experiment version this run ran (identity v0.5.536+). */
  version?: string;
  cost_cents?: number;
  cycle_dir?: string;
  /** Where the row opens in Studio, when run_id alone doesn't say (jobs). */
  link?: string;
  /** The app's git state this run executed (CLAUDE-CODE.md section 6). A ref other than main or a tag is a draft run. */
  git?: { sha?: string; ref?: string; dirty?: boolean };
  /** Who started it: "studio" | "claude-code-mcp" | "scheduler" | "chat". */
  client?: string;
}

export interface MeRunDetail {
  run_id: string;
  kind: "scheduled" | "visual";
  app?: string;
  loop?: string;
  ts?: string;
  cycle_dir?: string;
  steps?: unknown;
  summary?: unknown;
  step_errors?: unknown;
  execution?: unknown; // for visual
}

// SSE helper — opens /me/runs/stream and calls onEvent for each
// state-transition payload. Returns an unsubscribe closure.
//
// Auth is via the lm_session cookie (same-origin EventSource);
// React StrictMode double-mount safety is the caller's problem.
//
// ONE connection serves every subscriber (the runs feed and the app git badge):
// identity multiplexes `app_git` events on the same stream (CLAUDE-CODE.md
// section 8), so the browser must not open a second socket. The connection
// opens with the first subscriber and closes with the last.
type StreamHandler = {
  run?: (evt: any) => void; git?: (ev: MeAppGitEvent) => void; guide?: (ev: MeGuideEvent) => void;
  /** Read by lib/terminals, which trusts none of it. */
  terminal?: (frame: unknown) => void; terminalRequest?: (frame: unknown) => void; work?: (frame: unknown) => void; cloudSession?: (frame: unknown) => void; repos?: (frame: unknown) => void;
  /** The connection (re)opened: frames sent before it are lost, so read the list again. */
  open?: () => void;
  error?: (e: unknown) => void;
};
const streamSubs = new Set<StreamHandler>();
let streamCtl: AbortController | null = null;

function dispatchStreamData(payload: any) {
  // A frame nobody here knows is dropped: run subscribers would read it as a run row.
  switch (frameFor(payload)) {
    case "run": streamSubs.forEach((h) => h.run?.(payload)); break;
    case "git": streamSubs.forEach((h) => h.git?.(payload.app_git as MeAppGitEvent)); break;
    // A guide step ticked anywhere (this tab, another, or Claude Code through the MCP): contract C4.
    case "guide": streamSubs.forEach((h) => h.guide?.(payload as MeGuideEvent)); break;
    case "terminal": streamSubs.forEach((h) => h.terminal?.(payload)); break;
    case "terminal_request": streamSubs.forEach((h) => h.terminalRequest?.(payload)); break;
    case "work": streamSubs.forEach((h) => h.work?.(payload)); break;
    case "repos": streamSubs.forEach((h) => h.repos?.(payload)); break;
    case "cloud_session": streamSubs.forEach((h) => h.cloudSession?.(payload)); break;
  }
}

let streamFailures = 0;
let streamRetryTimer = 0;

function scheduleStreamRetry() {
  if (streamRetryTimer || streamSubs.size === 0) return;
  const wait = streamRetryDelayMs(streamFailures);
  streamFailures += 1;
  streamRetryTimer = window.setTimeout(() => {
    streamRetryTimer = 0;
    if (!streamCtl && streamSubs.size > 0) openRunsStream();
  }, wait);
}

// Back online: try at once rather than wait out the backoff.
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (streamCtl || streamSubs.size === 0) return;
    if (streamRetryTimer) { window.clearTimeout(streamRetryTimer); streamRetryTimer = 0; }
    openRunsStream();
  });
}

function openRunsStream() {
  const ctl = new AbortController();
  streamCtl = ctl;
  const opened = Date.now();
  (async () => {
    // Signed out (401/403): reconnecting can't help until the page is loaded again.
    let refused = false;
    try {
      const r = await fetch(`${ME_BASE}/api/v1/me/runs/stream`, {
        signal: ctl.signal,
        credentials: "include",
        headers: { Accept: "text/event-stream" },
      });
      if (r.status === 401 || r.status === 403) refused = true;
      if (!r.ok || !r.body) throw new Error(`runs stream: HTTP ${r.status}`);
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      streamSubs.forEach((h) => h.open?.());
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n\n")) >= 0) {
          const raw = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          for (const line of raw.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            try {
              dispatchStreamData(JSON.parse(line.slice(6)));
            } catch { /* malformed line */ }
          }
        }
      }
    } catch (e) {
      if (!ctl.signal.aborted) streamSubs.forEach((h) => h.error?.(e));
    }
    // The server closed it (a deploy, a proxy timeout) or the network dropped: reconnect while anyone still
    // listens, backing off while it keeps failing.
    if (!ctl.signal.aborted && streamCtl === ctl) {
      streamCtl = null;
      if (Date.now() - opened >= STREAM_HEALTHY_MS) streamFailures = 0;
      if (!refused) scheduleStreamRetry();
    }
  })();
}

function subscribeStream(h: StreamHandler): () => void {
  streamSubs.add(h);
  if (!streamCtl) openRunsStream();
  return () => {
    streamSubs.delete(h);
    if (streamSubs.size === 0 && streamCtl) { streamCtl.abort(); streamCtl = null; }
    if (streamSubs.size === 0 && streamRetryTimer) { window.clearTimeout(streamRetryTimer); streamRetryTimer = 0; }
  };
}

export function streamRuns(
  onEvent: (evt: { type: "started" | "state_changed" | "completed"; run: MeRunRow }) => void,
  onError?: (err: unknown) => void,
): () => void {
  return subscribeStream({ run: onEvent, error: onError });
}

/** An `app_git` event on the runs stream: a push, tag or PR merge on an app's xp.io repo. */
export interface MeAppGitEvent {
  app: string;
  ref: string;
  sha: string;
  tag?: string | null;
  published?: boolean;
  pushed_at: string;
  client?: string;
  sync?: "pending" | "synced" | "conflict";
  /** With sync "conflict": what the scheduler's sync reported (identity #387 sends it on the frame that says the sync
   *  finished; GET /me/apps/:app/git has always carried it). */
  conflict?: SyncConflict | null;
}

/** A `guide` event on the runs stream (contract C4): one step of one guide changed. */
export interface MeGuideEvent { type: "guide"; app: string; guide: string; step: string; done: boolean; via?: string }

/** Same connection as streamRuns, guide events only. */
export function streamGuide(onEvent: (ev: MeGuideEvent) => void): () => void {
  return subscribeStream({ guide: onEvent });
}

/** Same connection as streamRuns: Claude Code terminals, their answers, and the work behind experiments. */
export function streamTerminals(h: Pick<StreamHandler, "terminal" | "terminalRequest" | "work" | "cloudSession" | "repos" | "open">): () => void {
  return subscribeStream(h);
}

/** Same connection as streamRuns, git events only. */
export function streamAppGit(onEvent: (ev: MeAppGitEvent) => void): () => void {
  return subscribeStream({ git: onEvent });
}

// An owner write (prompt / config / surface, and the actions that touch the
// install: delete loop, generate UI, review, feedback, run marks) answered 202:
// identity mounts no tenant volume, so it queues an intent and the scheduler
// writes the file. Only on-prem identities that can see the disk still answer
// 200 with the write done.
type QueuedWrite = { queued?: boolean; intent_id?: string; status?: string };

/**
 * ownerWriteApplied — resolve an owner write only once it has LANDED.
 *
 * Callers render "Saved" and re-read on resolve, so resolving on the 202 would
 * show the old text back to the user — a save that looks silently lost. A
 * scheduler-side conflict (someone else's edit since the read) is rethrown as
 * the same 409/1409 the direct path raises, so the editors' reload-and-reapply
 * handling needs no change.
 */
// `app`: the app the write commits to. While it is in flight, and for the commit it answers with
// (`data.git.sha`), that app's git push is the person's own save, not "newer version on git"
// (lib/own-saves, read by useAppGit).
async function ownerWriteApplied<T extends QueuedWrite & { sha?: string }>(req: Promise<T>, app?: string): Promise<T> {
  noteSaveStarted(app);
  let commit: string | null = null;
  let files: string[] = [];
  try {
    const r = await req;
    if (!r.intent_id) return r;
    const done = await waitForIntent(r.intent_id, { timeoutMs: 90_000 });
    const env = (done.result ?? {}) as { ok?: boolean; error?: string; data?: Record<string, unknown> };
    const data = (env.data ?? {}) as { conflict?: boolean; error?: string; sha?: string };
    commit = commitOfResult(env.data);
    files = filesOfResult(env.data);
    if (data.conflict) {
      throw new MeApiError(409, 1409, data.error || "this file changed since you loaded it — reload, then reapply your edit");
    }
    if (env.ok === false || env.error || data.error) {
      throw new MeApiError(0, 1500, env.error || data.error || "the scheduler could not apply the change");
    }
    // Someone else's app: the save stayed on this install (in no repo). Studio says so once and offers the copy,
    // which carries the change along (components/claude-code/LocalEditNotice).
    if (app && isLocalOnly(env) && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(APP_LOCAL_EDIT_EVENT, { detail: { app } }));
    }
    return { ...r, sha: data.sha ?? r.sha, status: "applied" };
  } finally {
    noteSaveEnded(app, commit, files);
  }
}

// Poll helper — convenience for intent completion.
export async function waitForIntent(
  id: string,
  opts: { everyMs?: number; timeoutMs?: number } = {},
): Promise<MeIntentResult> {
  const every = opts.everyMs ?? 1500;
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  while (true) {
    const r = await me.getIntent(id);
    if (r.status === "completed") return r;
    if (Date.now() > deadline) {
      throw new MeApiError(0, 1408, `intent ${id} did not complete in ${opts.timeoutMs ?? 120_000}ms`);
    }
    await new Promise((res) => setTimeout(res, every));
  }
}

// Workstream E — skills surface types.
export interface MeSkillRow {
  repo: string; // owner/name
  name: string;
  summary?: string;
  tags?: string[];
  version_installed?: string;
  version_latest?: string;
  update_available: boolean;
  installed_on_disk: boolean;
  used_by: Array<{ app: string; loops?: string[]; version_pinned?: string }>;
  health?: { adapter_status?: string; ci_status?: string; ci_last_run?: string };
}
export interface MeSkillCard {
  name: string;
  display_name?: string;
  summary?: string;
  category?: string;
  tags?: string[];
  kind?: string;
  step_count?: number;
  source_url?: string;
  needs_secrets?: string[];
}

/**
 * patchLoopApplied — PATCH a loop and wait for the scheduler to apply it.
 *
 * `me.patchLoop` returns 202 with an intent id: identity queues, the scheduler
 * writes. A caller that renders the new value immediately and then refetches
 * will read the OLD one until the intent drains, which looks exactly like a
 * save that silently failed. Await this where the next read has to be true —
 * pause/resume, schedule, goal — and keep the bare `patchLoop` for fire-and-
 * forget.
 *
 * Throws the scheduler's own error when it refuses (an unknown loop name, an
 * app that is not installed), so the caller can show what was actually wrong
 * rather than a generic failure.
 */
export async function patchLoopApplied(
  app: string,
  loop: string,
  body: Parameters<typeof me.patchLoop>[2],
  opts: { timeoutMs?: number } = {},
): Promise<Record<string, unknown>> {
  const r = await me.patchLoop(app, loop, body);
  if (!r.intent_id) return r.overrides ?? {};
  const done = await waitForIntent(r.intent_id, { timeoutMs: opts.timeoutMs ?? 90_000 });
  const result = (done.result ?? {}) as { ok?: boolean; error?: string; overrides?: Record<string, unknown> };
  if (result.ok === false || result.error) {
    throw new MeApiError(0, 1500, result.error || "the scheduler could not apply the change");
  }
  return result.overrides ?? r.overrides ?? {};
}
