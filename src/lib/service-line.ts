// Services and their lines, in words (identity /me/services*, 2026-12-10).
//
// Two tiers: services an app offers (Backtest from Quant Research; Simulator
// and Sandbox measurement from MLSys Research) wait in ONE line each — your
// quota first, then first come, first served. Lumid platform services
// (Fleet, Data Warehouse, LLM) keep their own systems and are shown as links;
// the LLM row also says how busy its pool is (`line`, batch 2).
// Every sentence on the Services page comes from here, so it is tested.

import { placeWords } from "@/lib/run-words";

export interface ServiceYou {
	running: number;
	waiting: number;
	running_quota: number;
	today?: number;
	daily_quota?: number;
}

export interface ServiceLimits {
	per_user_running: number;
	per_user_daily: number;
	per_user_line: number;
}

export interface ServiceSummary {
	id: string;
	tier: "app" | "platform";
	title: string;
	about?: string;
	owner_app?: string;
	executor?: string;
	capacity?: number;
	busy?: number;
	waiting?: number;
	paused?: boolean;
	paused_reason?: string;
	limits?: ServiceLimits;
	default_setup?: Record<string, unknown>;
	typical_s?: number;
	eta_s?: number;
	you?: ServiceYou;
	can_manage?: boolean;
	/** "<owner_sub>/<app>" — the app that offers it (identity v0.5.597). */
	offered_by?: string;
	aliases?: string[];
}

export interface ServiceLineEntry {
	admitted: boolean;
	arrived_at: string;
	position?: number;
	yours?: boolean;
	who?: string;
	app?: string;
	workflow?: string;
	run_id?: string;
	key?: string;
}

export interface ServiceDetail extends ServiceSummary {
	line?: ServiceLineEntry[];
	inputs?: Record<string, string>;
	recent?: Array<{ status: string; seconds: number; settled_at: string }>;
}

/** A platform service's own line, when identity can read it (batch 2: the LLM
 *  pool via the SoC relay's /line — capacity = slots across the keys, busy =
 *  requests in flight, waiting = requests queued first come, first served). */
export interface PlatformLine {
	capacity: number;
	busy: number;
	waiting: number;
	words?: string;
}

/** A platform row; `line` is left out when identity couldn't read it. */
export interface PlatformServiceSummary extends ServiceSummary {
	line?: PlatformLine;
}

export interface ServicesList {
	apps: ServiceSummary[];
	platform: PlatformServiceSummary[];
	line_on: boolean;
}

/** Where one item stands (identity's `line`). */
export interface LineInfo {
	service: string;
	title: string;
	position?: number;
	ahead: number;
	capacity: number;
	busy: number;
	waiting: number;
	admitted: boolean;
	held?: "paused" | "your_quota";
	paused_reason?: string;
	eta_s?: number;
}

export interface MyServiceItem {
	key: string;
	service: string;
	title: string;
	status: string;
	app?: string;
	workflow?: string;
	run_id?: string;
	line: LineInfo;
	arrived_at: string;
	words?: string;
}

export interface ServicePatch {
	capacity?: number;
	per_user_running?: number;
	per_user_daily?: number;
	per_user_line?: number;
	paused?: boolean;
	paused_reason?: string;
}

/** "about 6 min", "under a minute", "about 2 h" — for a wait or a typical run. */
export function aboutDuration(seconds: number | undefined | null): string | null {
	if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
	if (seconds < 60) return "under a minute";
	const min = Math.round(seconds / 60);
	if (min < 90) return `about ${min} min`;
	const h = Math.round(seconds / 360) / 10;
	return `about ${h} h`;
}

// Words app names write in their own case.
const NAME_CASE: Record<string, string> = { mlsys: "MLSys", llm: "LLM", kol: "KOL", lqt: "LQT", gpu: "GPU", ai: "AI", mbb: "MBB", qa: "QA" };

/** "Quant Research" for the slug "quant-research", "MLSys Research" for "mlsys-research". */
export function appTitleOf(slug: string | undefined): string {
	if (!slug) return "";
	return slug.split(/[-_]/).filter(Boolean).map((w) => NAME_CASE[w] ?? w[0].toUpperCase() + w.slice(1)).join(" ");
}

/** "from Quant Research" under the service's name. */
export function offeredBy(s: ServiceSummary): string | null {
	return s.owner_app ? `from ${appTitleOf(s.owner_app)}` : null;
}

/** A service whose work waits in a line: every app service, and the platform
 *  ones identity gives a supply (Fleet GPUs per site, identity Phase 5). The
 *  other platform services keep their own systems and are only linked. */
export function hasLine(s: ServiceSummary): boolean {
	return s.tier === "app" || typeof s.capacity === "number";
}

export type ServiceState = "paused" | "free" | "busy" | "full";

/** How the service is doing right now, for its tone and icon. */
export function serviceState(s: ServiceSummary): ServiceState {
	if (s.paused) return "paused";
	const cap = s.capacity ?? 0;
	const busy = s.busy ?? 0;
	if (busy === 0 && (s.waiting ?? 0) === 0) return "free";
	if (cap > 0 && busy >= cap) return "full";
	return "busy";
}

/** "2 of 2 busy · 3 waiting · a new one waits about 6 min", or why it is paused. */
export function serviceStatusLine(s: ServiceSummary): string {
	if (s.paused) return s.paused_reason ? `Paused: ${s.paused_reason}` : "Paused by its owner";
	const cap = s.capacity ?? 0;
	if (cap <= 0) return "Takes no new work (its capacity is 0)";
	const busy = s.busy ?? 0;
	const waiting = s.waiting ?? 0;
	const parts = [busy === 0 ? `Free · ${cap} at a time` : `${busy} of ${cap} busy`];
	if (waiting > 0) parts.push(`${waiting} waiting`);
	const eta = aboutDuration(s.eta_s);
	if (waiting > 0 && eta) parts.push(`a new one waits ${eta}`);
	return parts.join(" · ");
}

/** A platform service's own line in the same words as an app service's:
 *  "131 of 144 busy · 7 waiting", "Free · 144 at a time". null when there is
 *  none (the row then shows nothing extra); identity's own words only when
 *  its numbers are not there. */
export function platformLineWords(s: Partial<ServiceSummary> & { line?: unknown }): string | null {
	const l = s.line;
	if (!l || typeof l !== "object" || Array.isArray(l)) return null;
	const { capacity, busy, waiting, words } = l as Partial<PlatformLine>;
	const n = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
	if (!n(capacity) || !n(busy) || capacity! <= 0) return typeof words === "string" && words.trim() ? words.trim().charAt(0).toUpperCase() + words.trim().slice(1) : null;
	const w = n(waiting) ? waiting! : 0;
	if (busy === 0 && w === 0) return `Free · ${capacity} at a time`;
	const parts = [`${busy} of ${capacity} busy`];
	if (w > 0) parts.push(`${w} waiting`);
	return parts.join(" · ");
}

/** The platform line's state, for its tone and icon (as serviceState). */
export function platformLineState(s: Partial<ServiceSummary> & { line?: unknown }): ServiceState | null {
	const l = s.line as Partial<PlatformLine> | undefined;
	if (!l || typeof l !== "object" || Array.isArray(l) || typeof l.capacity !== "number" || typeof l.busy !== "number") return null;
	if (l.busy === 0 && !(l.waiting && l.waiting > 0)) return "free";
	if (l.capacity > 0 && l.busy >= l.capacity) return "full";
	return "busy";
}

/** "1 at a time per person · 50 a day · up to 10 waiting". */
export function limitsWords(l: ServiceLimits | undefined): string | null {
	if (!l) return null;
	const parts = [`${l.per_user_running} at a time per person`];
	parts.push(l.per_user_daily > 0 ? `${l.per_user_daily} a day` : "no daily limit");
	if (l.per_user_line > 0) parts.push(`up to ${l.per_user_line} waiting`);
	return parts.join(" · ");
}

/** Your share: "You: 1 running of 1 at a time · 1 waiting · 2 of 50 today". */
export function youLine(you: ServiceYou | undefined): string | null {
	if (!you) return null;
	const parts = [you.running > 0 ? `${you.running} running of ${you.running_quota} at a time` : `nothing running (up to ${you.running_quota} at a time)`];
	if (you.waiting > 0) parts.push(`${you.waiting} waiting`);
	if (you.daily_quota) parts.push(`${you.today ?? 0} of ${you.daily_quota} today`);
	return `You: ${parts.join(" · ")}`;
}

/** Whether your daily quota is used up (the next one is refused at the door). */
export function dailyUsedUp(you: ServiceYou | undefined): boolean {
	return !!you?.daily_quota && (you.today ?? 0) >= you.daily_quota;
}

/** One row of the line: "#2 · yours · quant-research-kol › kol_propose" / "Running · another person". */
export function lineEntryWords(e: ServiceLineEntry): { place: string; who: string } {
	const place = e.admitted ? "Running" : `#${e.position ?? "?"}`;
	if (!e.yours) return { place, who: e.who || "another person" };
	const where = [e.app, e.workflow].filter(Boolean).join(" › ");
	return { place, who: where ? `yours · ${where}` : "yours" };
}

/** An item of yours, in the words identity uses ("#3 in line for Backtest · about 6 min"). */
export function myItemWords(it: MyServiceItem): string {
	if (it.words) return it.words.charAt(0).toUpperCase() + it.words.slice(1);
	if (it.line.admitted) return `Running on ${it.line.title}`;
	return `#${it.line.position ?? "?"} in line for ${it.line.title}`;
}

/** Whether you may cancel this row: managers any keyed row, you your own. */
export function canCancel(e: ServiceLineEntry, manage: boolean | undefined): boolean {
	return !!e.key && (!!e.yours || !!manage);
}

/** "fill_model" → "Fill model", "queue_timeout_s" → "Queue timeout seconds". */
export function fieldLabel(name: string): string {
	const words = name.replace(/_s$/, "_seconds").replace(/_/g, " ");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A default setup as label/value rows. */
export function setupRows(setup: Record<string, unknown> | undefined): Array<{ label: string; value: string }> {
	if (!setup) return [];
	return Object.entries(setup).map(([k, v]) => ({ label: fieldLabel(k), value: typeof v === "string" ? v : JSON.stringify(v) }));
}

/** The typical run from recent ones: "Typical run: about 2 min (last 12)". */
export function typicalWords(s: ServiceDetail): string | null {
	const n = s.recent?.length ?? 0;
	const t = aboutDuration(s.typical_s);
	if (!t || n < 3) return n > 0 && n < 3 ? `Too few finished runs (${n}) to say how long one takes` : null;
	return `Typical run: ${t} (last ${n})`;
}

/** The limits form, checked as identity checks it; the first problem in words, or null. */
export function patchProblem(p: ServicePatch): string | null {
	const intIn = (v: number | undefined, lo: number, hi: number) => v === undefined || (Number.isInteger(v) && v >= lo && v <= hi);
	if (!intIn(p.capacity, 0, 64)) return "At a time, in total, is a whole number from 0 to 64 (0 takes no new work).";
	if (!intIn(p.per_user_running, 1, 64)) return "At a time, per person, is a whole number from 1 to 64.";
	if (!intIn(p.per_user_daily, 0, 10000)) return "A day, per person, is a whole number from 0 (no limit) to 10000.";
	if (!intIn(p.per_user_line, 0, 1000)) return "Waiting, per person, is a whole number from 0 (no limit) to 1000.";
	if ((p.paused_reason ?? "").length > 300) return "Keep the reason under 300 characters.";
	return null;
}

/** A number field's text as the patch value: "" leaves it unchanged. */
export function numberField(text: string): number | undefined {
	const t = text.trim();
	if (t === "") return undefined;
	const n = Number(t);
	return Number.isFinite(n) ? n : NaN;
}

/** What a platform service links to, and the page's words for it. */
export const PLATFORM_LINKS: Record<string, { to: string; label: string; external?: boolean }> = {
	fleet: { to: "/studio/research-fleet/sandboxes#gpus", label: "See the GPUs" },
	"data-warehouse": { to: "/studio/data-warehouse", label: "Open Data Warehouse" },
	llm: { to: "/code", label: "Open lum.id/code", external: true },
};

/** "Yours: 1 running · 2 waiting" for the header, or null when you have nothing in a line. */
export function mineSummary(items: MyServiceItem[]): string | null {
	if (items.length === 0) return null;
	const waiting = items.filter((i) => !i.line.admitted).length;
	const running = items.length - waiting;
	const parts: string[] = [];
	if (running) parts.push(`${running} running`);
	if (waiting) parts.push(`${waiting} waiting`);
	return `Yours: ${parts.join(" · ")}`;
}

/** One workflow's items in the lines: those its runs asked for. A run labels
 *  its measurements with its own id, scheduled:<app>:<workflow>:<ts> (LumidOS
 *  module_engine / sdk.ops.measure), so a run still in flight — which has no
 *  run row yet — is found by that prefix. */
export function itemsOfWorkflow(items: MyServiceItem[], app: string, workflow: string): MyServiceItem[] {
	const prefix = `scheduled:${app}:${workflow}:`;
	return items.filter((it) => (it.run_id ?? "").startsWith(prefix));
}

/** Under a run in flight: where its measurements stand, waiting first.
 *  "#2 in line for Backtest · about 6 min", "Running on Sandbox measurement".
 *  null when it has none in a line. */
export function runLineWords(items: MyServiceItem[]): string | null {
	if (!items.length) return null;
	const waiting = items.filter((it) => !it.line.admitted).map(myItemWords);
	const running = items.filter((it) => it.line.admitted).map(myItemWords);
	return [...waiting, ...running].join(" · ");
}


// ── The queue: every wait across the app services (Research Fleet → Services) ──

/** One row of GET /me/services/queue. app / workflow / run_id / key are on
 *  your own rows only; another person's row says only that it is someone's. */
export interface QueueItem {
	service_id: string;
	service_title: string;
	offered_by_app?: string;
	state: "running" | "waiting";
	/** 1-based place within its service's line (waiting rows only). */
	position?: number;
	since: string;
	mine: boolean;
	held?: string;
	words?: string;
	app?: string;
	workflow?: string;
	run_id?: string;
	key?: string;
}

export interface ServiceQueue { items: QueueItem[]; as_of?: string }

/** "for 4 min", "for 2 h", "for under a minute" — how long a row has been where it is. */
export function forHowLong(since: string, now: number): string | null {
	const t = Date.parse(since);
	if (!Number.isFinite(t)) return null;
	const s = Math.max(0, (now - t) / 1000);
	if (s < 60) return "for under a minute";
	const min = Math.floor(s / 60);
	if (min < 90) return `for ${min} min`;
	return `for ${Math.round(min / 6) / 10} h`;
}

/** Why a waiting row is held, in words; null when it is simply in line. */
export function heldWords(it: Pick<QueueItem, "held" | "words" | "mine">): string | null {
	if (!it.held) return null;
	if (it.held === "your_quota") return it.mine ? "waiting for your earlier one" : "waiting for their earlier one";
	if (it.held === "paused") {
		const m = /paused[^:]*:\s*(.+)$/i.exec(it.words ?? "");
		return m ? `paused: ${m[1].trim()}` : "paused";
	}
	return it.held.replace(/_/g, " ");
}

/** One queue row in words: where it is, whose it is, for how long, and why it's held. */
export function queueRowWords(it: QueueItem, now: number): { place: string; who: string; since: string | null; held: string | null } {
	const place = it.state === "running" ? "Running" : `#${it.position ?? "?"} in line`;
	const where = [appTitleOf(it.app), appTitleOf(it.workflow)].filter(Boolean).join(" › ");
	const who = it.mine ? (where ? `Yours · ${where}` : "Yours") : "Another person";
	return { place, who, since: forHowLong(it.since, now), held: it.state === "waiting" ? heldWords(it) : null };
}

/** The queue grouped by service, in the order identity sends it (catalog
 *  order; running first, then waiting by place). */
export function queueByService(items: QueueItem[]): Array<{ id: string; title: string; from: string | null; items: QueueItem[] }> {
	const out: Array<{ id: string; title: string; from: string | null; items: QueueItem[] }> = [];
	for (const it of items) {
		let g = out.find((x) => x.id === it.service_id);
		if (!g) {
			g = { id: it.service_id, title: it.service_title, from: it.offered_by_app ? `from ${appTitleOf(it.offered_by_app)}` : null, items: [] };
			out.push(g);
		}
		g.items.push(it);
	}
	return out;
}

/** The queue's one-line summary: "3 running · 5 waiting", or the empty sentence. */
export function queueSummary(items: QueueItem[]): string {
	if (!items.length) return "Nothing is waiting or running in a service's line right now.";
	const running = items.filter((i) => i.state === "running").length;
	const waiting = items.length - running;
	const yours = items.filter((i) => i.mine).length;
	const parts = [`${running} running`, `${waiting} waiting`];
	if (yours) parts.push(`${yours} yours`);
	return parts.join(" · ");
}

// ── An experiment's versions in a line (the experiment panel) ──

/** A scheduler queue row as the experiment panel reads it (/me/apps/:app/queue). */
export interface VersionQueueRow {
	req_id: string;
	loop: string;
	experiment_id?: string | null;
	state: string;
	branch_label?: string | null;
	variant_id?: string | null;
}

const LIVE_STATE = /^(queued|pending|waiting|running|claimed|dispatched|started|in_progress)$/i;

/** "Running on GB10" / "#2 in line for GB10" — the GPU the version asks for when known, else the service's title (round 15: "running on Run a design on a real GPU"). */
export function itemPlaceWords(it: MyServiceItem, where?: string | null): string {
	return placeWords(it.line.admitted, it.line.position, where, it.line.title);
}

/** A run of the experiment's workflow as the runs list gives it (/me cycles):
 *  its dir id, the version it ran (`branch_label`) and its inputs (`args.study`
 *  names the experiment). */
export interface VersionRun {
	loop: string;
	ts: string;
	branch_label?: string | null;
	args?: Record<string, unknown> | null;
}

/** Each in-flight version of an experiment → where its measurements stand.
 *  A measurement carries the run that asked for it (`run_id` =
 *  `scheduled:<app>:<workflow>:<ts>`; LumidOS sets it for feedback steps, and
 *  MLSys Research's helper sends it from 0.8.8), so it belongs to that run's
 *  version when the run names this experiment (`args.study`) or names none and
 *  ran one of its versions. A run the list doesn't show yet falls back to: the
 *  app's queue has ONE live request on that workflow, and it is this
 *  experiment's. Anything else is left unsaid, never guessed. `rows` is the
 *  app's whole queue (an experiment can span workflows). Waiting first. */
export function versionLines(items: MyServiceItem[], rows: VersionQueueRow[], app: string, experimentId: string,
	runs: VersionRun[] = [], versionIds: ReadonlySet<string> = new Set(), whereOf: ReadonlyMap<string, string> = new Map()): Map<string, string> {
	const liveAll = rows.filter((r) => LIVE_STATE.test(r.state || ""));
	const versionOf = (r: VersionQueueRow) => r.variant_id || r.branch_label || "";
	const ours = liveAll.filter((r) => r.experiment_id === experimentId);
	const byRun = new Map<string, string>();
	for (const r of runs) {
		const v = r.branch_label || "";
		const study = typeof r.args?.study === "string" ? r.args.study : "";
		if (v && (study === experimentId || (!study && versionIds.has(v)))) byRun.set(`scheduled:${app}:${r.loop}:${r.ts}`, v);
	}
	const onlyOn = (wf: string): string | null => {
		const on = liveAll.filter((r) => r.loop === wf);
		return on.length === 1 && on[0].experiment_id === experimentId ? versionOf(on[0]) || null : null;
	};
	const per = new Map<string, MyServiceItem[]>();
	const loops = new Set([...ours.map((r) => r.loop), ...runs.map((r) => r.loop)]);
	for (const wf of loops) {
		for (const it of itemsOfWorkflow(items, app, wf)) {
			const v = byRun.get(it.run_id ?? "") ?? (runs.some((r) => `scheduled:${app}:${r.loop}:${r.ts}` === it.run_id) ? null : onlyOn(wf));
			if (!v) continue;
			per.set(v, [...(per.get(v) ?? []), it]);
		}
	}
	const out = new Map<string, string>();
	for (const [v, its] of per) {
		const ordered = [...its.filter((i) => !i.line.admitted), ...its.filter((i) => i.line.admitted)];
		out.set(v, ordered.map((i) => itemPlaceWords(i, whereOf.get(v))).join(" · "));
	}
	return out;
}
