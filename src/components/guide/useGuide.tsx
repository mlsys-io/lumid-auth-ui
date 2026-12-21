// useGuide — the Guide rail's state: which guide is active (kept per browser), its spec, its progress
// (identity C4, else this device), and the live state its `done_when` conditions read.
//
// The pure rules (parse, evaluate, routes) are src/lib/guide.ts. This file only fetches and listens:
//   spec      GET /me/apps/:app/files?path=guide/<id>.yaml; the onboarding app falls back to the built-in
//             copy when the read is refused (identity's file route does not list guide/ yet)
//   progress  GET/PUT /me/guides/:app/:guide (C4); any failure keeps ticks in localStorage instead
//   live      /me/apps, /me/runs (+ the runs stream), Claude Code tokens, experiments, app_git pushes,
//             and "stage opened" signals from the canvas
//
// The active guide is a tiny external store (no context) so the shell's resume control, the guide and the
// onboarding wizard read the same value without a provider.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Compass } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { me, streamAppGit, streamGuide, streamRuns, type MeRunRow } from "@/api/me";
import { listPATs } from "@/api/identity";
import { connectedTokens, shortRef } from "@/lib/claude-code";
import { useAppGit } from "@/hooks/useAppGit";
import { GUIDE_OPEN_CHAT } from "@/lib/rail-top";
import {
	applySkip, applyTick, cycleScored, emptyLive, frameVia, guideAnchor, guideButton, guideProbeApp, guideFileText, guideStatus, hasSavedProgress, isRetake, needsStartedRow, parseActive, parseGuide, parseProgress,
	parseSkipped, rowsOfEarlierTake, runIsOf, skipRowId, skippedOnAccount, staleForkTicks, ticksToStore, verdictsInTake,
	GUIDE_READ_RETRY_MS, KNOWN_GUIDES, STARTED_ROW,
	ONBOARDING_APP, type ActiveGuide, type Guide, type GuideLive, type GuideProgress, type GuideRun, type TickVia,
} from "@/lib/guide";

// ── the active guide ──────────────────────────────────────────────────────────

const ACTIVE_KEY = "lumid_guide_active_v1";
type Active = (ActiveGuide & { open: boolean; slug?: string }) | null;
const subs = new Set<() => void>();
let cached: Active | undefined;

function readActive(): Active {
	if (cached !== undefined) return cached;
	let raw: string | null = null;
	try { raw = localStorage.getItem(ACTIVE_KEY); } catch { /* private mode */ }
	const a = parseActive(raw);
	let slug: string | undefined;
	try { slug = raw ? (JSON.parse(raw) as { slug?: string }).slug : undefined; } catch { /* junk */ }
	cached = a ? { ...a, ...(typeof slug === "string" ? { slug } : {}) } : null;
	return cached;
}
function writeActive(a: Active) {
	cached = a;
	try { if (a) localStorage.setItem(ACTIVE_KEY, JSON.stringify(a)); else localStorage.removeItem(ACTIVE_KEY); } catch { /* ignore */ }
	subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function useActiveGuide(): Active {
	return useSyncExternalStore(subscribe, readActive, () => null);
}
/** Start (or resume) a guide: it opens unfolded at the top of the chat rail. `slug` lets "Install it for me"
 *  install the right repo. */
export function startGuide(app: string, guide: string, slug?: string) {
	writeActive({ app, guide, open: true, ...(slug ? { slug } : {}) });
	showGuide();
}
export function setGuideOpen(open: boolean) {
	const a = readActive();
	if (!a) return;
	writeActive({ ...a, open });
	if (open) showGuide();
}
export function stopGuide() { writeActive(null); }
/** A phone (the chat rail's narrow takeover, below 1024 px): the guide is a bottom sheet there and never opens the
 *  chat, which covered the whole app (2026-12-20). */
const narrowNow = () => { try { return window.matchMedia("(max-width: 1023.98px)").matches; } catch { return false; } };
/** Bring the guide into view: unfolded, and on a desktop in the chat rail (the header's Guide button, Start, Resume). */
export function showGuide() {
	setGuideFolded(false);
	if (!narrowNow()) window.dispatchEvent(new CustomEvent(GUIDE_OPEN_CHAT));
}

// ── folded or not (the guide's section of the chat rail) ──────────────────────

const FOLDED_KEY = "lumid_guide_folded_v1";
const foldSubs = new Set<() => void>();
let folded: boolean = (() => { try { return localStorage.getItem(FOLDED_KEY) === "1"; } catch { return false; } })();
export function setGuideFolded(v: boolean) {
	if (v === folded) return;
	folded = v;
	try { localStorage.setItem(FOLDED_KEY, v ? "1" : "0"); } catch { /* private mode */ }
	foldSubs.forEach((f) => f());
}
/** Folded = only its one-line heading shows (progress and the current step), like a folded Running. */
export function useGuideFolded(): boolean {
	return useSyncExternalStore((f) => { foldSubs.add(f); return () => { foldSubs.delete(f); }; }, () => folded, () => false);
}

/** The Studio header's guide button: "Start the guide" on the page of an app that ships one (not running here),
 *  "Resume guide" whenever the running guide's rail is hidden, "Guide" while it is open (it brings the guide into
 *  view: the app's start page sends people to this button, which used to vanish once the guide was open).
 *  Below lg it is the compass alone (named by aria-label): at 390 px the worded pill took ~130 px of a header
 *  whose strip cannot shrink past the app's name, so the strip's right cluster (the chat toggle) spilled under
 *  the pill and could not be clicked; at 768-1023 the app's tabs covered its Claude Code button (2026-12-20). */
/** Does the account have saved progress on this guide? Read once per app and guide per page session, only where the
 *  header would otherwise say Start (a browser with no guide running). */
const savedSeen = new Map<string, boolean>();
export function useSavedProgress(app: string, guide: string): boolean {
	const key = app && guide ? `${app}/${guide}` : "";
	const [saved, setSaved] = useState(() => (key ? savedSeen.get(key) ?? false : false));
	useEffect(() => {
		if (!key) { setSaved(false); return; }
		if (savedSeen.has(key)) { setSaved(savedSeen.get(key)!); return; }
		let alive = true;
		me.guideProgress(app, guide)
			.then((r) => { const v = hasSavedProgress(parseProgress(r)); savedSeen.set(key, v); if (alive) setSaved(v); })
			.catch(() => { /* no store: Start it is */ });
		return () => { alive = false; };
	}, [key, app, guide]);
	return saved;
}

export function GuideResumeButton() {
	const a = useActiveGuide();
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const probeApp = guideProbeApp(pathname, a);
	const saved = useSavedProgress(probeApp, probeApp ? KNOWN_GUIDES[probeApp] ?? "" : "");
	const b = guideButton(pathname, a, KNOWN_GUIDES, saved, probeApp);
	if (!b) return null;
	const cls = "inline-flex h-8 min-w-8 flex-shrink-0 items-center justify-center gap-1.5 rounded-full border border-gold-300 bg-gold-50 px-2 lg:px-3 text-caption font-medium text-gold-800 hover:bg-gold-100 lumen-press";
	if (b.kind === "resume-saved") {
		// Saved on the account, not running in this browser: the guide opens at the step after what is done there.
		return (
			<button type="button" data-guide="guide.resume" onClick={() => {
				startGuide(b.app, b.guide);
				// Off the guide's app (Studio home, Library…): the guide's steps are on the app's page.
				if (!pathname.startsWith(`/studio/apps/${b.app}`) && !pathname.startsWith(`/studio/apps/${encodeURIComponent(b.app)}`)) navigate(`/studio/apps/${encodeURIComponent(b.app)}`);
			}} aria-label="Resume the guide" title="Open the guide where you left it (your progress is saved to your account)"
				className={cls}>
				<Compass aria-hidden className="h-3.5 w-3.5" /><span className="hidden lg:inline">Resume guide</span>
			</button>
		);
	}
	if (b.kind === "start") {
		return (
			<button type="button" data-guide="guide.start" onClick={() => startGuide(b.app, b.guide)} aria-label="Start the guide" title="Open the guide: each step, ticked off as you go"
				className={cls}>
				<Compass aria-hidden className="h-3.5 w-3.5" /><span className="hidden lg:inline">Start the guide</span>
			</button>
		);
	}
	if (b.kind === "show") {
		return (
			<button type="button" data-guide="guide.show" onClick={() => showGuide()} aria-label="Show the guide" title="The guide is open: show its step"
				className={cls}>
				<Compass aria-hidden className="h-3.5 w-3.5" /><span className="hidden lg:inline">Guide</span>
			</button>
		);
	}
	return (
		<button type="button" data-guide="guide.resume" onClick={() => setGuideOpen(true)} aria-label="Resume guide" title="Open the guide where you left it"
			className={cls}>
			<Compass aria-hidden className="h-3.5 w-3.5" /><span className="hidden lg:inline">Resume guide</span>
		</button>
	);
}

// ── signals from the page (the canvas, a dialog) ──────────────────────────────

export const GUIDE_SIGNAL = "lumid:guide-signal";
export type GuideSignal = { kind: "stage_seen"; app: string; workflow: string };
/** Tell an open guide something only the page knows: the person opened a stage node. */
export function guideSignal(s: GuideSignal) {
	window.dispatchEvent(new CustomEvent(GUIDE_SIGNAL, { detail: s }));
}

// ── skipped steps: this device only ───────────────────────────────────────────
// Skip moves on from a step the learner won't do now (a long run). It is not progress: nothing is saved to the
// account (C4 stores done steps only), so Claude Code's guide still lists it, and "Do it after all" takes it back.

const skippedKey = (a: ActiveGuide) => `lumid_guide_skipped:${a.app}:${a.guide}`;
function readSkipped(a: ActiveGuide): string[] {
	try { return parseSkipped(localStorage.getItem(skippedKey(a))); } catch { return []; }
}
function writeSkipped(a: ActiveGuide, ids: string[]) {
	try { if (ids.length) localStorage.setItem(skippedKey(a), JSON.stringify(ids)); else localStorage.removeItem(skippedKey(a)); } catch { /* private mode */ }
}

// ── progress: C4, else this device ────────────────────────────────────────────

const localKey = (a: ActiveGuide) => `lumid_guide_progress:${a.app}:${a.guide}`;
function readLocal(a: ActiveGuide): GuideProgress {
	try { return parseProgress(JSON.parse(localStorage.getItem(localKey(a)) || "{}")); } catch { return {}; }
}
function writeLocal(a: ActiveGuide, p: GuideProgress) {
	try { localStorage.setItem(localKey(a), JSON.stringify({ steps: p })); } catch { /* ignore */ }
}

/** Derived ticks already written this page session (app/guide/step), across remounts of the rail. */
const autoStored = new Set<string>();

// ── the hook ──────────────────────────────────────────────────────────────────

export type SpecSource = "app" | "builtin";
export type ProgressStore = "account" | "device";

export interface UseGuide {
	guide: Guide | null;
	specError: string | null;
	specSource: SpecSource | null;
	progress: GuideProgress;
	store: ProgressStore;
	live: GuideLive;
	status: ReturnType<typeof guideStatus> | null;
	/** Runs going right now for a workflow, by id. */
	running: (wf: string) => boolean;
	tick: (step: string, done: boolean, via?: TickVia) => void;
	/** Skip a step (`on`), or take a skip back. Kept in this browser. */
	skip: (step: string, on: boolean) => void;
	refresh: () => void;
}

const POLL_MS = 20_000;
const runRow = (r: MeRunRow): GuideRun => ({ workflow: r.workflow_slug || r.name, state: r.state, ref: r.git?.ref, id: r.run_id, ...(typeof r.started_at === "number" ? { at: r.started_at } : {}) });
const tsOfRun = (r: MeRunRow) => r.run_id.match(/:(\d{8}T\d{6}Z)$/)?.[1] ?? null;

export function useGuide(active: ActiveGuide | null, fixtureYaml?: string): UseGuide {
	const app = active?.app ?? "";
	const gid = active?.guide ?? "";
	const [guide, setGuide] = useState<Guide | null>(null);
	const [specError, setSpecError] = useState<string | null>(null);
	const [specSource, setSpecSource] = useState<SpecSource | null>(null);
	const [progress, setProgress] = useState<GuideProgress>({});
	const [store, setStore] = useState<ProgressStore>("account");
	// Saved progress has been read (or found missing): only then may derived ticks be written, or a first render's
	// empty progress would PUT every step the server already has.
	const [progressReady, setProgressReady] = useState(false);
	const [live, setLive] = useState<GuideLive>(emptyLive);
	// Who owns the installed app, live: the own-copy step follows it rather than a saved tick (lib/guide evaluateStep).
	const { isOwner } = useAppGit(app || null);
	useEffect(() => { setLive((L) => (L.owner === isOwner ? L : { ...L, owner: isOwner })); }, [isOwner]);
	const [rows, setRows] = useState<MeRunRow[]>([]);
	// The app's install time when /me/apps says it (identity does not yet), and the experiments read for verdicts.
	const [installedAt, setInstalledAt] = useState<string | number | null>(null);
	const [exps, setExps] = useState<Array<{ id: string; verdict?: string; criteria_met?: boolean; state_updated_at?: string; updated_at?: string }> | null>(null);
	// The rail saw the app missing from a /me/apps answer (uninstalled): when it is installed again, that is a new take.
	const [sawAbsent, setSawAbsent] = useState(false);
	const [restarting, setRestarting] = useState(false);
	const absentReads = useRef(0);
	const [nonce, setNonce] = useState(0);
	const scoredCache = useRef(new Map<string, boolean>());
	const [skipped, setSkipped] = useState<string[]>([]);
	useEffect(() => { setSkipped(active ? readSkipped(active) : []); }, [app, gid]); // eslint-disable-line react-hooks/exhaustive-deps
	// tick is defined below; skip reaches it through a ref so its identity stays put.
	const tickRef = useRef<(step: string, done: boolean, via?: TickVia) => void>(() => {});
	const skip = useCallback((step: string, on: boolean) => {
		if (!active) return;
		setSkipped((xs) => { const next = applySkip(xs, step, on); writeSkipped(active, next); return next; });
		// Also on the account (a lumid-skip-<step> row), so a reload in another browser honours it: before 2026-12-20 a
		// skip lived in this browser only, and every new session put the learner back on the step they had skipped.
		const row = skipRowId(step);
		if (row) tickRef.current(row, on, "ui");
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, gid]);

	// The spec.
	useEffect(() => {
		if (!app || !gid) return;
		let alive = true;
		setGuide(null); setSpecError(null); setSpecSource(null);
		const fallback = (why: string) => {
			if (fixtureYaml && app === ONBOARDING_APP.appName && gid === ONBOARDING_APP.guide) {
				const p = parseGuide(fixtureYaml);
				if (p.guide) { setGuide(p.guide); setSpecSource("builtin"); return; }
			}
			setSpecError(why);
		};
		// An answer with no text is "not loaded yet", never a bad file: read again, a little later each time, and
		// only then fall back (the built-in copy, or words saying it couldn't be read).
		let timer: ReturnType<typeof setTimeout> | undefined;
		const read = (attempt: number) => {
			me.appFile(app, `guide/${gid}.yaml`)
				.then((f) => {
					if (!alive) return;
					const text = guideFileText(f);
					if (text === null) {
						const wait = GUIDE_READ_RETRY_MS[attempt];
						if (wait !== undefined) { timer = setTimeout(() => { if (alive) read(attempt + 1); }, wait); return; }
						fallback(`Couldn't read guide/${gid}.yaml from ${app}: it came back empty. Try again in a minute.`);
						return;
					}
					const p = parseGuide(text);
					if (p.guide) { setGuide(p.guide); setSpecSource("app"); }
					else setSpecError(`guide/${gid}.yaml has problems: ${p.errors.slice(0, 3).join("; ")}`);
				})
				.catch((e) => { if (alive) fallback(`Couldn't read guide/${gid}.yaml from ${app}: ${(e as Error)?.message || "unknown error"}`); });
		};
		read(0);
		return () => { alive = false; if (timer) clearTimeout(timer); };
	}, [app, gid, fixtureYaml]);

	// Progress.
	useEffect(() => {
		if (!active) return;
		let alive = true;
		setProgressReady(false);
		me.guideProgress(active.app, active.guide)
			.then((r) => { if (alive) { setProgress(parseProgress(r)); setStore("account"); setProgressReady(true); } })
			.catch(() => { if (alive) { setProgress(readLocal(active)); setStore("device"); setProgressReady(true); } });
		return () => { alive = false; };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, gid, nonce]);

	const tick = useCallback((step: string, done: boolean, via: TickVia = "ui") => {
		if (!active) return;
		const now = new Date().toISOString();
		setProgress((p) => {
			const next = applyTick(p, step, done, via, now);
			if (store === "device") writeLocal(active, next);
			return next;
		});
		if (store === "account") {
			me.guideTick(active.app, active.guide, step, done, via)
				.then((r) => { const p = parseProgress(r); if (Object.keys(p).length || !done) setProgress(p); })
				.catch(() => {
					// The server stopped keeping it (or never did): keep it here from now on.
					setStore("device");
					setProgress((p) => { writeLocal(active, p); return p; });
				});
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [app, gid, store]);
	tickRef.current = tick;

	// Live state: installed, runs, tokens, verdicts. Polled while a guide is active, and on every run event.
	const needsVerdicts = !!guide?.chapters.some((c) => c.steps.some((s) => s.done_when.kind === "experiment_verdict"));
	const scoredWfs = useMemo(() => {
		const out: string[] = [];
		guide?.chapters.forEach((c) => c.steps.forEach((s) => { if (s.done_when.kind === "run_scored") out.push(s.done_when.arg); }));
		return out;
	}, [guide]);
	useEffect(() => {
		if (!app) return;
		let alive = true;
		const load = async () => {
			const [apps, runs, pats, exps] = await Promise.all([
				me.listApps().catch(() => null),
				me.listRuns({ limit: 200 }).catch(() => null),
				listPATs().catch(() => null),
				needsVerdicts ? me.experiments(app).catch(() => null) : Promise.resolve(null),
			]);
			if (!alive) return;
			const mine = (runs?.runs ?? []).filter((r) => r.app === app || r.workflow_slug?.startsWith(`${app}:`));
			setRows(mine);
			// A run_scored step needs the measurement's number: read the newest succeeded run of each such workflow once.
			const scored = new Map<string, boolean>();
			for (const wf of scoredWfs) {
				const r = mine.find((x) => runIsOf(runRow(x), wf) && x.state === "succeeded");
				if (!r) continue;
				const known = scoredCache.current.get(r.run_id);
				if (known !== undefined) { scored.set(r.run_id, known); continue; }
				const ts = tsOfRun(r);
				if (!ts) continue;
				const d = await me.cycleDetail(app, wf, ts).catch(() => null);
				const v = cycleScored(d?.summary);
				scoredCache.current.set(r.run_id, v);
				scored.set(r.run_id, v);
			}
			if (!alive) return;
			const card = apps?.apps.find((a) => a.name === app);
			// Missing from two answers in a row (≥ one poll apart), not one: a single odd answer must never start a new take.
			if (apps) { absentReads.current = card ? 0 : absentReads.current + 1; if (absentReads.current >= 2) setSawAbsent(true); }
			if (card) setInstalledAt((card as { installed_at?: string | number }).installed_at ?? null);
			if (exps) setExps(exps.experiments);
			setLive((L) => ({
				...L,
				installed: apps ? !!card && card.status !== "installing" && card.status !== "failed" : L.installed,
				runs: mine.map((r) => ({ ...runRow(r), ...(scored.has(r.run_id) ? { scored: scored.get(r.run_id) } : {}) })),
				ccTokens: pats ? connectedTokens(pats).length : L.ccTokens,
			}));
		};
		void load();
		const id = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
		let t = 0;
		const offRuns = streamRuns(() => { window.clearTimeout(t); t = window.setTimeout(() => void load(), 1500); });
		return () => { alive = false; window.clearInterval(id); window.clearTimeout(t); offRuns(); };
	}, [app, needsVerdicts, scoredWfs, nonce]);

	// Events: pushes to the app's repo, stage-opened signals, and ticks made elsewhere (Claude Code, another tab).
	useEffect(() => {
		if (!app) return;
		const offGit = streamAppGit((ev) => {
			if (ev.app !== app || /^0+$/.test(ev.sha) || ev.ref.startsWith("refs/tags/")) return;
			const b = shortRef(ev.ref);
			setLive((L) => (L.pushes.includes(b) ? L : { ...L, pushes: [...L.pushes, b] }));
		});
		const offGuide = streamGuide((ev) => {
			if (ev.app !== app || ev.guide !== gid) return;
			const via = frameVia(ev.via);
			setProgress((p) => applyTick(p, ev.step, ev.done, via, new Date().toISOString()));
		});
		const onSignal = (e: Event) => {
			const s = (e as CustomEvent<GuideSignal>).detail;
			if (s?.kind === "stage_seen" && s.app === app) setLive((L) => (L.seen.includes(s.workflow) ? L : { ...L, seen: [...L.seen, s.workflow] }));
		};
		window.addEventListener(GUIDE_SIGNAL, onSignal);
		return () => { offGit(); offGuide(); window.removeEventListener(GUIDE_SIGNAL, onSignal); };
	}, [app, gid]);

	// This take's anchor (lib/guide guideAnchor): the app's install time when identity says it, else the account's
	// lumid-started row (or its oldest row). Until saved progress is read it is unknown, and no run ticks anything.
	const anchor = progressReady ? guideAnchor(progress, installedAt) : null;
	const liveView = useMemo<GuideLive>(() => ({ ...live, since: anchor, verdicts: exps ? verdictsInTake(exps, anchor) : [] }), [live, anchor, exps]);
	const retakePending = !!guide && sawAbsent && isRetake(guide, progress, true, true);

	// A first start: write lumid-started, so runs from before it (an earlier pass on this account) never tick a step,
	// in this browser or the next one. Once per guide per page session.
	useEffect(() => {
		if (!guide || !progressReady || restarting || !needsStartedRow(progress)) return;
		const key = `${app}/${gid}/${STARTED_ROW}`;
		if (autoStored.has(key)) return;
		autoStored.add(key);
		tick(STARTED_ROW, true, "auto");
	}, [guide, progress, progressReady, restarting, tick, app, gid]);

	// A new take: the app was uninstalled (the rail saw it missing) and is installed again. The earlier take's rows go
	// (steps, skips, lumid-started), one at a time so they land in order, then a fresh lumid-started anchors this take.
	// Claude Code reads the same rows, so it starts over too.
	useEffect(() => {
		if (!active || !guide || !progressReady || restarting || !retakePending || !live.installed) return;
		let alive = true;
		setRestarting(true);
		const ids = rowsOfEarlierTake(progress, Date.now());
		const go = async () => {
			if (store === "account") {
				let last: unknown = null;
				for (const id of ids) last = await me.guideTick(active.app, active.guide, id, false, "auto").catch(() => last);
				last = await me.guideTick(active.app, active.guide, STARTED_ROW, true, "auto").catch(() => last);
				if (alive && last) setProgress(parseProgress(last));
			} else {
				const fresh = applyTick({}, STARTED_ROW, true, "auto", new Date().toISOString());
				writeLocal(active, fresh);
				if (alive) setProgress(fresh);
			}
			writeSkipped(active, []);
			for (const k of [...autoStored]) if (k.startsWith(`${active.app}/${active.guide}/`)) autoStored.delete(k);
			if (alive) { setSkipped([]); setSawAbsent(false); setRestarting(false); }
		};
		void go();
		return () => { alive = false; };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [guide, progressReady, retakePending, live.installed, store]);
	// Installed again with nothing of an earlier take saved (a first take): nothing to clear.
	useEffect(() => { if (sawAbsent && live.installed && !retakePending) setSawAbsent(false); }, [sawAbsent, live.installed, retakePending]);

	// Save every tick the rail derives from live state (an install, a run, a token, a push, a stage opened, a
	// verdict) that has no saved row, via "auto": Claude Code's guide_get reads only saved progress, and without
	// this it restarted at steps Studio showed as done (e2e review finding 8). A manual step is never derived, so
	// nothing is written for one the person didn't press. Best effort, once per step per session (keyed by app and
	// guide): a server that answers without the step must not start a PUT loop, and a failed PUT only moves the
	// rail to this device (tick's own fallback). Nothing is derived before this take's anchor is known, nor while a
	// new take is waiting to clear the earlier one's rows.
	// A saved own-copy tick for an app the person does not own (the copy was deleted, or made by an account
	// since reset) is taken back, so Claude Code's guide_get stops reading it as done too.
	useEffect(() => {
		if (!guide || !progressReady) return;
		for (const step of staleForkTicks(guide, liveView, progress)) tick(step, false, "auto");
	}, [guide, liveView, progress, progressReady, tick]);

	useEffect(() => {
		if (!guide || !progressReady || anchor === null || restarting || retakePending) return;
		for (const step of ticksToStore(guide, liveView, progress)) {
			const key = `${app}/${gid}/${step}`;
			if (autoStored.has(key)) continue;
			autoStored.add(key);
			tick(step, true, "auto");
		}
	}, [guide, liveView, progress, progressReady, anchor, restarting, retakePending, tick, app, gid]);

	// Skipped: this browser's list and the account's rows, together.
	const allSkipped = useMemo(() => [...new Set([...skipped, ...skippedOnAccount(progress, anchor)])], [skipped, progress, anchor]);
	const status = useMemo(() => (guide ? guideStatus(guide, liveView, progress, allSkipped) : null), [guide, liveView, progress, allSkipped]);
	const running = useCallback((wf: string) => rows.some((r) => runIsOf(runRow(r), wf) && (r.state === "running" || r.state === "queued")), [rows]);
	const refresh = useCallback(() => setNonce((n) => n + 1), []);

	return { guide, specError, specSource, progress, store, live: liveView, status, running, tick, skip, refresh };
}
