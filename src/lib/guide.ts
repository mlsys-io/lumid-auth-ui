// The Guide engine's pure half: parse an app's guide/<id>.yaml, decide which steps are done from live
// state plus stored progress, and say where a step's target lives. No React, no "@/" imports, so it is
// tested under node with the rest of src/lib (src/lib/guide.test.ts, run by `npm run test:workflow`).
//
// The spec and the `done_when` kinds are fixed by /proj/onboarding-work/contracts-v02.md ("Guide spec").
// Progress is identity's C4 shape: GET /me/guides/:app/:guide → {steps: {<step_id>: {done_at, via}}}.
// Any app may ship a guide; onboarding's lumid-101 is the first.

import { parse as parseYaml } from "yaml";

// ── the spec ──────────────────────────────────────────────────────────────────

/** Every anchor a step may spotlight (`show.target`). Each is a `data-guide="<name>"` attribute on a control. */
export const GUIDE_TARGETS = [
	"app.install", "app.fork", "app.credentials", "workflow.run", "workflow.canvas", "workflow.stage", "run.result", "run.why",
	"experiments.tab", "experiments.verdict", "services.page", "claude_code.button", "tokens.create", "guide.resume",
	// 2026-12-20 (fresh-learner pass): the controls a step names, so Show me rings them and not the diagram.
	//   graph.add_workflow       the map's "Add a workflow" leaf under a workflow (made from it)
	//   workflow.edit            a workflow panel's pencil
	//   workflow.steps           the editor's Steps list (each step, Run earlier / Run later)
	//   experiments.add_versions an experiment panel's Add versions
	"graph.add_workflow", "workflow.edit", "workflow.steps", "experiments.add_versions",
	// 2026-12-21 (second pass): an experiment panel's run button (RunVersions), scoped by data-guide-experiment.
	"experiments.run",
] as const;
export type GuideTarget = (typeof GUIDE_TARGETS)[number];

export const DONE_KINDS = [
	"installed", "run_succeeded", "run_scored", "stage_seen", "cc_token_exists", "git_pushed", "draft_run",
	"experiment_verdict", "manual",
] as const;
export type DoneKind = (typeof DONE_KINDS)[number];

/** A `done_when`, normalised: the kind plus its one argument (a workflow, a glob, an experiment), if any. */
export interface DoneWhen { kind: DoneKind; arg: string }

/** Where Show me points: the anchor, plus what it is about. `stage` picks one stage node of a workflow's
 *  graph; `page` names the app's own page (ui/<page>.md) that says more. A show with only a `page` has no
 *  control to ring: the step links to the page instead (no Show me button). */
export interface GuideShow { target?: GuideTarget; workflow?: string; experiment?: string; stage?: string; page?: string }

/** Where Show me points for a step, as Studio reads it. A step that says "Run the experiment" and is done when
 *  ONE experiment has an answer (`done_when: {experiment_verdict: X}`) but shows the Library's Experiments tab
 *  rings X's own run button instead (`experiments.run`, on X's panel): the tab lists experiments and runs none
 *  (2026-12-21 fresh-user pass, shot 76). Every other step's show is its own. */
export function showOf(step: Pick<GuideStep, "show" | "done_when">): GuideShow | undefined {
	const sh = step.show;
	if (sh?.target === "experiments.tab" && step.done_when.kind === "experiment_verdict" && step.done_when.arg) {
		return { ...sh, target: "experiments.run", experiment: sh.experiment || step.done_when.arg };
	}
	return sh;
}

/** What "Do it for me" does. Only one of these is set. `fork` opens the "Make your own copy" confirm (the same
 *  pop-up as the app page's control): nothing is copied until the person confirms. */
export interface GuideDo { install?: boolean; fork?: boolean; run?: string; inputs?: Record<string, unknown>; open?: GuideTarget }

export interface GuideStep {
	id: string;
	/** Short checklist label. Written in the spec, else the first sentence of `say`. */
	title: string;
	say: string;
	show?: GuideShow;
	do?: GuideDo;
	done_when: DoneWhen;
	then?: string;
	cli?: string;
	/** A longer page in the app (ui/…) for the reading this step leaves out. */
	link?: string;
}

export interface GuideChapter { id: string; title: string; minutes?: number; steps: GuideStep[] }

export interface Guide { id: string; title: string; app?: string; chapters: GuideChapter[] }

export interface GuideParse {
	guide: Guide | null;
	/** Problems that make the guide unusable. */
	errors: string[];
	/** Content-rule misses (a `say` of more than two sentences). The app's own tests hold the rest of its
	 *  wording (onboarding: tests/test_guide.py), so `then` is not policed here. */
	warnings: string[];
}

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Sentences in a step's text (a period, ? or ! followed by a space or the end). */
export function sentenceCount(text: string): number {
	const t = text.trim();
	if (!t) return 0;
	return t.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).filter((s) => s.trim()).length;
}

/** The checklist label for a step with no `title`: its whole first sentence. It is never cut: the list wraps it,
 *  and a cut title ("Press the pencil on My case and open Steps: eac…", 2026-12-20) hid what the step asks. */
export function titleFromSay(say: string): string {
	return say.trim().split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, "");
}

/** Does a step card offer "I did it"? Only a manual step with nothing else to press: a "Make your own copy" step is
 *  done exactly while the app is the person's own (evaluateStep), so its card has one action, Make my copy, not a
 *  second button beside it that ticks without a copy (2026-12-20 pass: the copy was offered twice). */
export function offersIDidIt(step: Pick<GuideStep, "done_when" | "do">): boolean {
	return step.done_when.kind === "manual" && !step.do?.fork;
}

/** What a step card says under its title: `say` without its first sentence when the title IS that sentence (so it
 *  isn't said twice), else all of it. */
export function sayAfterTitle(step: Pick<GuideStep, "title" | "say">): string {
	const parts = step.say.trim().split(/(?<=[.!?])\s+/);
	if (parts[0].replace(/[.!?]+$/, "") !== step.title) return step.say;
	return parts.slice(1).join(" ");
}

/** `done_when` from the spec: `{installed: true}`, `{run_succeeded: solve_case}`, `{manual: true}`, … */
export function parseDoneWhen(raw: unknown): DoneWhen | string {
	if (typeof raw === "string" && (DONE_KINDS as readonly string[]).includes(raw)) return { kind: raw as DoneKind, arg: "" };
	if (!isObj(raw)) return "done_when must be one of: " + DONE_KINDS.join(", ");
	const keys = Object.keys(raw);
	if (keys.length !== 1) return `done_when names one condition, not ${keys.length}`;
	const kind = keys[0];
	if (!(DONE_KINDS as readonly string[]).includes(kind)) return `done_when: unknown kind "${kind}" (use one of ${DONE_KINDS.join(", ")})`;
	const v = raw[kind];
	const needsArg = kind === "run_succeeded" || kind === "run_scored" || kind === "stage_seen" || kind === "git_pushed" || kind === "draft_run" || kind === "experiment_verdict";
	if (needsArg) {
		const arg = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
		if (!arg) return `done_when: ${kind} names a ${kind === "git_pushed" ? "branch pattern" : kind === "experiment_verdict" ? "experiment" : "workflow"}`;
		return { kind: kind as DoneKind, arg };
	}
	return { kind: kind as DoneKind, arg: "" };
}

/** Parse a guide/<id>.yaml (text, or an already-parsed object). Never throws. */
/** The text of a guide file read (GET /me/apps/:app/files), or null when there is none yet: an empty body (the API
 *  maps one to {}), no `content`, or blank content. Null is "not loaded yet" and is retried; only real text is
 *  parsed, so "has problems" is said only about a file that was read (2026-12-20: an empty answer said the guide
 *  "is not a YAML mapping"). */
export function guideFileText(f: unknown): string | null {
	const c = f && typeof f === "object" ? (f as { content?: unknown }).content : undefined;
	return typeof c === "string" && c.trim() ? c : null;
}
/** How long to wait before each re-read of a guide file that came back with no text. */
export const GUIDE_READ_RETRY_MS = [1500, 4000, 10000] as const;

export function parseGuide(src: string | unknown): GuideParse {
	const errors: string[] = [];
	const warnings: string[] = [];
	let doc: unknown = src;
	if (typeof src === "string") {
		try { doc = parseYaml(src); } catch (e) { return { guide: null, errors: [`not valid YAML: ${(e as Error).message.split("\n")[0]}`], warnings }; }
	}
	if (!isObj(doc)) return { guide: null, errors: ["a guide is a YAML mapping with id, title and chapters"], warnings };
	const id = str(doc.id);
	if (!ID.test(id)) errors.push("id: a short lower-case name (letters, digits, - or _)");
	const title = str(doc.title);
	if (!title) errors.push("title: say what the guide teaches");
	const rawChapters = Array.isArray(doc.chapters) ? doc.chapters : [];
	if (!rawChapters.length) errors.push("chapters: at least one");
	const seen = new Set<string>();
	const chapters: GuideChapter[] = [];
	rawChapters.forEach((c, ci) => {
		const where = `chapter ${ci + 1}`;
		if (!isObj(c)) { errors.push(`${where}: a mapping with id, title and steps`); return; }
		const cid = str(c.id);
		if (!ID.test(cid)) errors.push(`${where}: id is missing or not a short name`);
		const ctitle = str(c.title) || cid;
		const steps: GuideStep[] = [];
		const rawSteps = Array.isArray(c.steps) ? c.steps : [];
		if (!rawSteps.length) errors.push(`${where} (${cid}): no steps`);
		rawSteps.forEach((s, si) => {
			const at = `${cid || where} step ${si + 1}`;
			if (!isObj(s)) { errors.push(`${at}: a mapping`); return; }
			const sid = str(s.id);
			if (!ID.test(sid)) { errors.push(`${at}: id is missing or not a short name`); return; }
			if (isMetaRow(sid)) { errors.push(`${at}: ids starting "${META_PREFIX}" are kept for Studio's own rows (when the guide was started, skipped steps)`); return; }
			if (seen.has(sid)) errors.push(`${at}: the id "${sid}" is used twice; progress is stored by step id`);
			seen.add(sid);
			const say = str(s.say);
			if (!say) errors.push(`${sid}: say is empty`);
			else if (sentenceCount(say) > 2) warnings.push(`${sid}: say has ${sentenceCount(say)} sentences (two at most)`);
			const dw = parseDoneWhen(s.done_when ?? "manual");
			if (typeof dw === "string") errors.push(`${sid}: ${dw}`);
			let show: GuideShow | undefined;
			if (s.show !== undefined) {
				const target = isObj(s.show) ? str(s.show.target) : str(s.show);
				const page = isObj(s.show) ? str(s.show.page) : "";
				if (page && !/^[A-Za-z0-9_-]+$/.test(page)) errors.push(`${sid}: show.page "${page}" is not a page name (ui/<name>.md)`);
				else if (!target && !page) errors.push(`${sid}: show names a target (${GUIDE_TARGETS.join(", ")}) or a page`);
				else if (target && !(GUIDE_TARGETS as readonly string[]).includes(target)) errors.push(`${sid}: show.target "${target}" is not an anchor (${GUIDE_TARGETS.join(", ")})`);
				else {
					show = target ? { target: target as GuideTarget } : {};
					if (isObj(s.show) && str(s.show.workflow)) show.workflow = str(s.show.workflow);
					if (isObj(s.show) && str(s.show.experiment)) show.experiment = str(s.show.experiment);
					if (isObj(s.show) && str(s.show.stage)) show.stage = str(s.show.stage);
					if (page) show.page = page;
				}
			}
			let act: GuideDo | undefined;
			if (isObj(s.do)) {
				if (s.do.install === true) act = { install: true };
				else if (s.do.fork === true) act = { fork: true };
				else if (str(s.do.run)) act = { run: str(s.do.run), ...(isObj(s.do.inputs) ? { inputs: { ...s.do.inputs } } : {}) };
				else if (str(s.do.open)) {
					const o = str(s.do.open);
					if ((GUIDE_TARGETS as readonly string[]).includes(o)) act = { open: o as GuideTarget };
					else errors.push(`${sid}: do.open "${o}" is not an anchor`);
				} else errors.push(`${sid}: do is one of install: true, fork: true, run: <workflow>, open: <anchor>`);
			}
			const then = str(s.then);
			// A page named by Show me is also the step's "read more" link, unless the step names its own.
			const link = str(s.link) || (show?.page ? `ui/${show.page}.md` : "");
			steps.push({
				id: sid,
				title: str(s.title) || titleFromSay(say),
				say,
				...(show ? { show } : {}),
				...(act ? { do: act } : {}),
				done_when: typeof dw === "string" ? { kind: "manual", arg: "" } : dw,
				...(then ? { then } : {}),
				...(str(s.cli) ? { cli: str(s.cli) } : {}),
				...(link ? { link } : {}),
			});
		});
		chapters.push({ id: cid, title: ctitle, ...(typeof c.minutes === "number" ? { minutes: c.minutes } : {}), steps });
	});
	if (errors.length) return { guide: null, errors, warnings };
	return { guide: { id, title, ...(str(doc.app) ? { app: str(doc.app) } : {}), chapters }, errors, warnings };
}

// ── progress (C4) ─────────────────────────────────────────────────────────────

export type TickVia = "ui" | "cli" | "auto";
export interface StepProgress { done_at: string; via: TickVia }
export type GuideProgress = Record<string, StepProgress>;

/** C4's GET/PUT answer, bare or in identity's {data: …} envelope. Junk rows are dropped. */
export function parseProgress(raw: unknown): GuideProgress {
	const body = isObj(raw) && isObj(raw.data) && !("steps" in raw) ? raw.data : raw;
	const steps = isObj(body) && isObj(body.steps) ? body.steps : {};
	const out: GuideProgress = {};
	for (const [k, v] of Object.entries(steps)) {
		if (!isObj(v) || !str(v.done_at)) continue;
		const via = v.via === "cli" || v.via === "auto" ? v.via : "ui";
		out[k] = { done_at: str(v.done_at), via };
	}
	return out;
}

/** Who ticked a step, from a live `guide` frame on /me/runs/stream (identity #363 adds `via`). A frame from an older
 *  identity has none and keeps the old reading: as if pressed here. */
export function frameVia(v: unknown): TickVia {
	return v === "cli" || v === "auto" ? v : "ui";
}

/** Undo is offered only for a tick the person pressed in Studio. A Claude Code tick (cli) and one worked out from
 *  live state (auto) are not theirs to take back here: the card says who did it instead. */
export const canUndo = (via: TickVia | null) => via === "ui";

/** Apply one tick locally (optimistic, and the device-only fallback when C4 is absent). */
export function applyTick(p: GuideProgress, step: string, done: boolean, via: TickVia, nowIso: string): GuideProgress {
	const next = { ...p };
	if (done) next[step] = { done_at: nowIso, via };
	else delete next[step];
	return next;
}


// ── this take of the guide: its anchor, and skips kept on the account ─────────
// Progress (C4) stores rows by step id and never checks that a step exists, so Studio keeps two kinds of rows of its
// own beside the steps, under ids no guide may use (parseGuide refuses them):
//   lumid-started       when this take of the guide began: derived ticks count only what happened after it;
//   lumid-skip-<step>   a step the learner skipped, so a second browser (or a new session) honours it too.
// Claude Code's guide_get walks the spec's step ids, so it never reads these rows.

export const META_PREFIX = "lumid-";
export const STARTED_ROW = "lumid-started";
const SKIP_PREFIX = "lumid-skip-";
export const isMetaRow = (id: string) => id.startsWith(META_PREFIX);
/** The row that keeps a skip on the account; null when the id would be too long for a row id (then the skip is kept
 *  in this browser only). */
export function skipRowId(step: string): string | null {
	const id = SKIP_PREFIX + step;
	return ID.test(id) ? id : null;
}

/** A saved row older than the anchor (less this) belongs to an earlier take. The slack absorbs a row written in the
 *  same second as the anchor by a second tab. */
export const ANCHOR_SLACK_MS = 60_000;

/** When this take of the guide began (epoch ms), the moment derived ticks count from. Best first:
 *    1. the app's current install time, when /me/apps says it (`installed_at`; identity does not send it yet);
 *    2. the account's lumid-started row, or its oldest step row if older (a learner part-way through before the row
 *       existed keeps every tick: the anchor never moves past what they already did);
 *  null when none is known yet: nothing is derived from runs until the rail has written lumid-started.
 *  Both live on the account (identity), so a reload and a second browser agree. */
export function guideAnchor(progress: GuideProgress, installedAt?: string | number | null): number | null {
	const inst = typeof installedAt === "number" ? (installedAt < 1e12 ? installedAt * 1000 : installedAt) : installedAt ? Date.parse(installedAt) : NaN;
	if (Number.isFinite(inst)) return inst;
	let best: number | null = null;
	for (const [id, row] of Object.entries(progress)) {
		if (id !== STARTED_ROW && isMetaRow(id)) continue;
		const t = Date.parse(row.done_at);
		if (Number.isFinite(t) && (best === null || t < best)) best = t;
	}
	return best;
}

/** Write lumid-started now? Only when the account has no row for this guide at all (a first start): with any row,
 *  the oldest one already anchors it, and a row written now would sit after ticks the learner already has. */
export function needsStartedRow(progress: GuideProgress): boolean {
	return !Object.keys(progress).some((id) => id === STARTED_ROW || !isMetaRow(id));
}

/** Does a saved row count in this take? Rows older than the anchor are an earlier take's (the app was installed
 *  again since). */
export function rowInTake(row: StepProgress | undefined, anchorMs: number | null | undefined): boolean {
	if (!row) return false;
	if (anchorMs == null) return true;
	const t = Date.parse(row.done_at);
	return !Number.isFinite(t) || t >= anchorMs - ANCHOR_SLACK_MS;
}

/** The steps skipped on the account (lumid-skip-<step> rows of this take). */
export function skippedOnAccount(progress: GuideProgress, anchorMs?: number | null): string[] {
	const out: string[] = [];
	for (const [id, row] of Object.entries(progress)) {
		if (id.startsWith(SKIP_PREFIX) && rowInTake(row, anchorMs)) out.push(id.slice(SKIP_PREFIX.length));
	}
	return out;
}

/** Is it a new take? The rail saw the app missing from /me/apps (uninstalled) and now sees it installed again, and
 *  the account remembers an earlier install (the install step's row predates this install). A first take, where the
 *  install step was never ticked, is not one: its rows (the idea read before installing) stay. */
export function isRetake(g: Guide, progress: GuideProgress, sawAbsent: boolean, installedNow: boolean): boolean {
	if (!sawAbsent || !installedNow) return false;
	return g.chapters.some((c) => c.steps.some((s) => s.done_when.kind === "installed" && !!progress[s.id]));
}

/** Rows a new take clears: every row of the earlier one (steps, skips and its lumid-started), so Claude Code, which
 *  reads the rows, starts the guide over with Studio. */
export function rowsOfEarlierTake(progress: GuideProgress, nowMs: number): string[] {
	return Object.entries(progress).filter(([, r]) => { const t = Date.parse(r.done_at); return !Number.isFinite(t) || t < nowMs; }).map(([id]) => id);
}

// ── live state and done_when ──────────────────────────────────────────────────

export interface GuideRun {
	/** Workflow id ("solve_case") or slug ("onboarding:solve_case"). */
	workflow: string;
	state: string;
	/** The git ref it ran at; anything but main/master/a version tag is a draft. */
	ref?: string;
	/** Did a measurement score it? Known only for the runs the rail looked at. */
	scored?: boolean;
	/** Its /me/runs id ("scheduled:<app>:<wf>:<ts>") and start (epoch s), to open the newest one. */
	id?: string;
	at?: number;
}

export interface GuideLive {
	installed: boolean;
	runs: GuideRun[];
	/** Live Claude Code tokens (source=claude_code, not revoked). */
	ccTokens: number;
	/** Branches pushed to the app's repo since the rail started listening ("cc/topic", "main"). */
	pushes: string[];
	/** Experiments that have a verdict. */
	verdicts: string[];
	/** Workflows whose stage the person opened on the canvas. */
	seen: string[];
	/** Does the person own the installed app (refs/resolve `is_owner`)? null until known. */
	owner?: boolean | null;
	/** When this take began (guideAnchor, epoch ms): runs started before it never tick a step (2026-12-20: seconds
	 *  after install the rail ticked eight steps from runs of an earlier pass). null = not known yet, so no run counts;
	 *  absent = no anchor applies (tests, and callers that never had one). */
	since?: number | null;
}

export const emptyLive = (): GuideLive => ({ installed: false, runs: [], ccTokens: 0, pushes: [], verdicts: [], seen: [], owner: null, since: null });

/** When a run started (epoch s): its start time, else the stamp at the end of its id ("…:20261220T113531Z"). */
export function runStartedAt(r: Pick<GuideRun, "at" | "id">): number | null {
	if (typeof r.at === "number" && Number.isFinite(r.at)) return r.at > 1e12 ? r.at / 1000 : r.at;
	const m = /(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(r.id ?? "");
	return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : null;
}

/** The runs that may tick a step: those started in this take (at or after live.since). A run whose start is not
 *  known does not count once there is an anchor. */
/** Experiments whose verdict counts in this take: one with a verdict (or its goal met) whose state was worked out at
 *  or after live.since. A verdict from runs of an earlier take, or of unknown age once there is an anchor, does not
 *  tick run-experiment. */
export function verdictsInTake(exps: ReadonlyArray<{ id: string; verdict?: string | null; criteria_met?: boolean; state_updated_at?: string; updated_at?: string }>,
	since: number | null | undefined): string[] {
	if (since === null) return [];
	return exps.filter((e) => {
		if (!e.verdict && !e.criteria_met) return false;
		if (since === undefined) return true;
		const t = Date.parse(e.state_updated_at || e.updated_at || "");
		return Number.isFinite(t) && t >= since;
	}).map((e) => e.id);
}

export function runsInTake(live: Pick<GuideLive, "runs" | "since">): GuideRun[] {
	if (live.since === undefined) return live.runs;
	if (live.since === null) return [];
	const since = live.since / 1000;
	return live.runs.filter((r) => { const t = runStartedAt(r); return t !== null && t >= since; });
}

/** Does a run row belong to workflow `wf`? Rows carry the id or "<app>:<id>". */
export function runIsOf(r: Pick<GuideRun, "workflow">, wf: string): boolean {
	return r.workflow === wf || r.workflow.endsWith(`:${wf}`);
}

/** A glob over branch names: `*` is any run of characters, `?` one character. */
export function globMatch(glob: string, s: string): boolean {
	const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
	return re.test(s);
}

/** A run at a ref that is not live (main, master or a version tag) is a draft run. */
export function isDraftRef(ref?: string): boolean {
	const r = (ref || "").replace(/^refs\/(heads|tags)\//, "");
	return !!r && r !== "main" && r !== "master" && !/^v\d+\.\d+\.\d+/.test(r);
}

/** Did this run's measurement produce a number? From a cycle summary: a numeric metric, or a measure
 *  stage row that finished with one. */
export function cycleScored(summary: unknown): boolean {
	if (!isObj(summary)) return false;
	const hasNum = (m: unknown) => isObj(m) && Object.values(m).some((v) => typeof v === "number" && Number.isFinite(v));
	if (hasNum(summary.metrics)) return true;
	const rows = Array.isArray(summary.stages) ? summary.stages : [];
	return rows.some((r) => isObj(r) && (r.status === "done" || r.status === "reused") && hasNum(r.metrics));
}

/** Is the condition met by live state alone (stored progress aside)? `manual` never is. */
export function liveDone(dw: DoneWhen, live: GuideLive): boolean {
	switch (dw.kind) {
		case "installed": return live.installed;
		case "run_succeeded": return runsInTake(live).some((r) => runIsOf(r, dw.arg) && r.state === "succeeded");
		case "run_scored": return runsInTake(live).some((r) => runIsOf(r, dw.arg) && r.state === "succeeded" && r.scored === true);
		case "stage_seen": return live.seen.includes(dw.arg);
		case "cc_token_exists": return live.ccTokens > 0;
		case "git_pushed": return live.pushes.some((b) => globMatch(dw.arg, b));
		case "draft_run": return runsInTake(live).some((r) => runIsOf(r, dw.arg) && isDraftRef(r.ref));
		case "experiment_verdict": return live.verdicts.includes(dw.arg);
		case "manual": return false;
	}
}

export interface StepState {
	step: GuideStep;
	chapter: number;
	/** Index within its chapter. */
	index: number;
	done: boolean;
	via: TickVia | null;
	/** The learner moved on from it without doing it (Skip). Not done; never the current step. */
	skipped: boolean;
}

export interface GuideStatus {
	steps: StepState[];
	/** The first step neither done nor skipped, in order; null when none is left. */
	current: StepState | null;
	done: number;
	/** Steps skipped and not done since. */
	skipped: number;
	total: number;
	/** Per chapter: [done, total]. */
	chapters: Array<{ id: string; title: string; done: number; total: number }>;
}

export function evaluateStep(step: GuideStep, live: GuideLive, progress: GuideProgress): { done: boolean; via: TickVia | null } {
	const p = rowInTake(progress[step.id], live.since) ? progress[step.id] : undefined;
	// "Make your own copy" is done exactly while the installed app is the person's own: a saved tick outlives the
	// copy (12-20: a reset account showed it "done in Claude Code" from a fork deleted since). The saved tick only
	// stands in while ownership is not known yet, so a real owner sees no flicker.
	if (step.do?.fork && live.owner != null) {
		return live.owner ? { done: true, via: p?.via ?? "auto" } : { done: false, via: null };
	}
	if (p) return { done: true, via: p.via };
	if (liveDone(step.done_when, live)) return { done: true, via: "auto" };
	return { done: false, via: null };
}

export function guideStatus(g: Guide, live: GuideLive, progress: GuideProgress, skipped: readonly string[] = []): GuideStatus {
	const steps: StepState[] = [];
	const skip = new Set(skipped);
	g.chapters.forEach((c, ci) => c.steps.forEach((s, si) => {
		const e = evaluateStep(s, live, progress);
		steps.push({ step: s, chapter: ci, index: si, done: e.done, via: e.via, skipped: !e.done && skip.has(s.id) });
	}));
	const chapters = g.chapters.map((c, ci) => {
		const mine = steps.filter((s) => s.chapter === ci);
		return { id: c.id, title: c.title, done: mine.filter((s) => s.done).length, total: mine.length };
	});
	const done = steps.filter((s) => s.done).length;
	return { steps, current: steps.find((s) => !s.done && !s.skipped) ?? null, done, skipped: steps.filter((s) => s.skipped).length, total: steps.length, chapters };
}

// ── moving through the steps (Next, Skip) ─────────────────────────────────────

/** The step after `id`, in order (any state), or null at the end. Next shows it; nothing is ticked. */
export function stepAfter(st: Pick<GuideStatus, "steps">, id: string): StepState | null {
	const i = st.steps.findIndex((s) => s.step.id === id);
	return i >= 0 ? st.steps[i + 1] ?? null : null;
}

/** Where Skip goes: the first step after `id` that is neither done nor skipped, else the first such step before it,
 *  else the step after it. Skipping a long run therefore lands on what is still left to do. */
export function stepAfterSkip(st: Pick<GuideStatus, "steps">, id: string): StepState | null {
	const i = st.steps.findIndex((s) => s.step.id === id);
	const open = (s: StepState) => !s.done && !s.skipped && s.step.id !== id;
	return st.steps.slice(i + 1).find(open) ?? st.steps.slice(0, Math.max(0, i)).find(open) ?? (i >= 0 ? st.steps[i + 1] ?? null : null);
}

/** The skipped list after a Skip (`on`) or a "Do it after all" (`!on`): no repeats. */
export function applySkip(list: readonly string[], id: string, on: boolean): string[] {
	const out = list.filter((x) => x !== id);
	return on ? [...out, id] : out;
}

/** The kept skipped list (this browser), tolerating junk. */
export function parseSkipped(raw: string | null): string[] {
	if (!raw) return [];
	try {
		const v = JSON.parse(raw) as unknown;
		return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && ID.test(x)))] : [];
	} catch { return []; }
}

/** Steps the rail shows done from live state (an install, a run, a token, a push, a stage opened, a verdict) that
 *  have no saved row yet: the rail PUTs these (via auto), so Claude Code's guide_get, which reads only saved
 *  progress, starts where Studio does (e2e review finding 8). A `manual` step is never in it: live state never
 *  makes one done, only the person's own press. */
export function ticksToStore(g: Guide, live: GuideLive, progress: GuideProgress): string[] {
	const out: string[] = [];
	for (const c of g.chapters) for (const s of c.steps) {
		if (rowInTake(progress[s.id], live.since)) continue;
		if (s.do?.fork ? live.owner === true : s.done_when.kind !== "manual" && liveDone(s.done_when, live)) out.push(s.id);
	}
	return out;
}

/** Saved ticks of "Make your own copy" steps while the person, as far as is known now, does NOT own the app:
 *  the rail takes them back (the copy they recorded is gone). Nothing while ownership is unknown, and never a tick
 *  from the last few minutes: the copy that made it may not have been read back as theirs yet. */
export const FORK_TICK_GRACE_MS = 5 * 60_000;
export function staleForkTicks(g: Guide, live: GuideLive, progress: GuideProgress, nowMs = Date.now()): string[] {
	if (live.owner !== false) return [];
	const out: string[] = [];
	for (const c of g.chapters) for (const s of c.steps) {
		const p = s.do?.fork ? progress[s.id] : undefined;
		if (!p) continue;
		const at = Date.parse(p.done_at);
		if (Number.isFinite(at) && nowMs - at < FORK_TICK_GRACE_MS) continue;
		out.push(s.id);
	}
	return out;
}

// ── words ─────────────────────────────────────────────────────────────────────

/** "Chapter 2 of 5 · step 3 of 4": where the step on the card is. The rail's heading passes the step it SHOWS, not
 *  the first one not done: before 2026-12-20 it said the latter, so viewing a chapter-4 step read "Chapter 5 of 5"
 *  once the learner had ticked past it, and the line never moved while they browsed. */
export function positionWords(g: Guide, st: Pick<StepState, "chapter" | "index"> | null): string {
	if (!st) return `All ${g.chapters.length} chapters done`;
	const steps = g.chapters[st.chapter]?.steps.length ?? 0;
	return `Chapter ${st.chapter + 1} of ${g.chapters.length} · step ${st.index + 1} of ${steps}`;
}

/** What ticked a step, in words, for its tooltip. */
export function viaWords(via: TickVia | null): string {
	if (via === "cli") return "done in Claude Code";
	if (via === "auto") return "worked out from what Lumid saw";
	if (via === "ui") return "you ticked it";
	return "";
}

/** What "Do it for me" says on its button, or null when the step has nothing to do for you. */
export function doWords(d: GuideDo | undefined): string | null {
	if (!d) return null;
	if (d.install) return "Install it for me";
	if (d.fork) return "Make my copy";
	if (d.run) return "Run it for me";
	if (d.open) return "Open it for me";
	return null;
}

/** A sentence about a live run, from its summary.stages rows and the chain's stage ids, in order:
 *  "Stage 3 of 4, act, is running." Null when nothing is running. */
export function narrateRun(rows: unknown, stageIds: string[]): string | null {
	const list = Array.isArray(rows) ? rows.filter(isObj) : [];
	const by = new Map(list.map((r) => [String(r.loop ?? r.step ?? ""), r]));
	const ids = stageIds.length ? stageIds : list.map((r) => String(r.loop ?? r.step ?? ""));
	const human = (id: string) => id.replace(/__steps$/, " steps").replace(/[_-]+/g, " ").trim();
	for (let i = 0; i < ids.length; i++) {
		const r = by.get(ids[i]);
		if (r?.status === "running") return `Stage ${i + 1} of ${ids.length}, ${human(ids[i])}, is running.`;
		if (!r) {
			if (i === 0 && !list.length) return null;
			return `Stage ${i + 1} of ${ids.length}, ${human(ids[i])}, is next.`;
		}
	}
	return null;
}

// ── where a target lives ──────────────────────────────────────────────────────

export interface RouteCtx { app: string; workflow?: string; runId?: string; experiment?: string }

/** The page that carries a target, for when its anchor is not on the current page. Null when it has no
 *  page of its own (the resume control is in the header of every Studio page). A verdict step that names its
 *  experiment goes to that experiment's own address (selection-url's experimentHref): the answer is drawn only
 *  there, not on the bare app page. */
export function targetRoute(t: GuideTarget, ctx: RouteCtx): string | null {
	const app = encodeURIComponent(ctx.app);
	const wf = ctx.workflow ? encodeURIComponent(ctx.workflow) : "";
	switch (t) {
		// The marketplace, searched for the app, so its card is on screen and no other app's button is near it.
		case "app.install": return `/studio/library/marketplace?q=${app}`;
		// "Make my own copy" sits in the app's header, beside its Claude Code button (only for someone who
		// doesn't own the app).
		case "app.fork": return `/studio/apps/${app}`;
		// Credentials live in the app's Manage page (AppSecretsSection).
		case "app.credentials": return `/studio/a/${app}/manage`;
		// Experiments across every app: the Library's Experiments tab.
		case "experiments.tab": return `/studio/library/experiments`;
		case "experiments.verdict":
			return ctx.experiment ? `/studio/apps/${app}?exp=${encodeURIComponent(ctx.experiment)}` : `/studio/apps/${app}`;
		case "claude_code.button": return `/studio/apps/${app}`;
		case "workflow.run":
		case "workflow.canvas":
		// The pencil sits on the workflow's panel; Add a workflow grows under the workflow once it is selected.
		case "workflow.edit":
		case "graph.add_workflow":
		// A workflow opens as its panel on the app's map (/w/:loop redirects to ?wf=, 2026-12-13).
		case "workflow.stage": return wf ? `/studio/apps/${app}?wf=${wf}` : `/studio/apps/${app}`;
		// The editor opens from the address once, as the map mounts (?edit=<id>); on the map already, GuideHost asks
		// for it with openEditWorkflow instead.
		case "workflow.steps": return wf ? `/studio/apps/${app}?wf=${wf}&edit=${wf}` : `/studio/apps/${app}`;
		case "experiments.run":
		case "experiments.add_versions":
			return ctx.experiment ? `/studio/apps/${app}?exp=${encodeURIComponent(ctx.experiment)}` : `/studio/apps/${app}`;
		case "run.result":
		case "run.why": return wf && ctx.runId ? `/studio/apps/${app}/w/${wf}/r/${encodeURIComponent(ctx.runId)}` : wf ? `/studio/apps/${app}?wf=${wf}` : `/studio/apps/${app}`;
		case "tokens.create": return `/studio/account/tokens`;
		case "services.page": return `/studio/research-fleet/services`;
		case "guide.resume": return null;
	}
}

/** The CSS selector of a target's anchor. */
export const anchorSelector = (t: GuideTarget) => `[data-guide="${t}"]`;

/** The stage a canvas node is, by its id, for `show.stage` and the `workflow.stage` anchor. Only real stages count:
 *  a chain stage (`stage:<id>`, the chain canvas), a step (`step:<id>`), a step or measurement of the workflow panel's
 *  graph (`lumid:service:<id>`, `lumid:measure:<step>`). Data, Inputs, "its own steps" and the dashed placeholders
 *  are not stages, so `show.stage` can never ring one of them. */
export function guideStageOf(nodeId: string): string | null {
	const m = /^(?:stage|step|lumid:service|lumid:measure):(.+)$/.exec(nodeId);
	return m ? m[1] : null;
}

/** The selector for one stage node of a workflow's graph (`show.stage`): its node carries data-guide-stage. */
export const stageSelector = (stage: string) => `[data-guide="workflow.stage"][data-guide-stage="${stage.replace(/["\\]/g, "")}"]`;

/** What a Show me points at, beyond the anchor: the workflow it is about and one stage of it, or the experiment. */
export interface AnchorScope { workflow?: string; stage?: string; experiment?: string;
	/** The guide's own app, by name and (when known) slug: app.install rings only its install button, never another
	 *  app's (2026-12-20: Show me on "Install this app" rang Quant Research's "Add to my account"). */
	app?: string; appSlug?: string }

/** What the rail says when Show me finds no control to ring. Words per target: the old one sentence ("It shows up
 *  once the step before it is done, or on the app's page") was said on the app's page, over the verdict (2026-12-20). */
export function missingWords(t: GuideTarget, scope: AnchorScope = {}): string {
	const exp = scope.experiment ? scope.experiment.replace(/[_-]+/g, " ") : "";
	switch (t) {
		case "experiments.verdict":
			return exp ? `The answer for ${exp} isn't drawn yet: it shows on its panel once its versions have results.` : "The answer isn't drawn yet: it shows once the experiment's versions have results.";
		case "experiments.add_versions":
			return exp ? `Add versions for ${exp} isn't on screen. Open ${exp} on the app's map; it sits at the foot of its panel.` : "Add versions isn't on screen. Open the experiment on the app's map; it sits at the foot of its panel.";
		case "experiments.run":
			return exp ? `The run button for ${exp} isn't on screen. Open ${exp} on the app's map; it sits at the foot of its panel.` : "The run button isn't on screen. Open the experiment on the app's map; it sits at the foot of its panel.";
		case "app.install":
			return "This app's install button isn't on screen. It is on the app's card in the Marketplace.";
		case "run.why": case "run.result":
			return "This workflow has no finished run yet. Run it first; the answer and Why show on the run.";
		default:
			return "That control isn't on this page yet. It shows up once the step before it is done.";
	}
}

// ── where Show me's note goes ─────────────────────────────────────────────────

export interface Box { left: number; top: number; width: number; height: number }
const overlaps = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/** Where Show me's one-line note goes (its top-left corner): never over the ringed control, and off every other
 *  control on screen (`avoid`) when any place allows it. Tried in order: below, above, then further below / above
 *  (stepping past a row of buttons), then left and right; each kept inside the viewport by 12 px. With no clear place,
 *  the one that covers the fewest controls, still never the ring (2026-12-20: above Add versions, the note sat on
 *  "Run each version once more"). */
export function placeNote(ring: Box, note: { width: number; height: number }, view: { width: number; height: number }, avoid: readonly Box[] = []): { left: number; top: number } {
	const M = 12, GAP = 10;
	const clampX = (x: number) => Math.max(M, Math.min(view.width - note.width - M, x));
	const cx = clampX(ring.left + ring.width / 2 - note.width / 2);
	const cands: Array<{ left: number; top: number }> = [];
	for (const extra of [0, 40, 80, 120]) {
		cands.push({ left: cx, top: ring.top + ring.height + GAP + extra });
		cands.push({ left: cx, top: ring.top - GAP - note.height - extra });
	}
	const cy = Math.max(M, Math.min(view.height - note.height - M, ring.top + ring.height / 2 - note.height / 2));
	cands.push({ left: ring.left - GAP - note.width, top: cy });
	cands.push({ left: ring.left + ring.width + GAP, top: cy });
	const inView = (c: { left: number; top: number }) => c.left >= M - 0.5 && c.top >= M - 0.5 && c.left + note.width <= view.width - M + 0.5 && c.top + note.height <= view.height - M + 0.5;
	let best: { left: number; top: number } | null = null;
	let bestHits = Infinity;
	for (const c of cands) {
		const b = { ...c, ...note };
		if (!inView(c) || overlaps(b, ring)) continue;
		const hits = avoid.filter((a) => overlaps(b, a)).length;
		if (hits === 0) return c;
		if (hits < bestHits) { best = c; bestHits = hits; }
	}
	// Nowhere in view clears the ring (a control filling the screen): below it, clamped, as before.
	return best ?? { left: cx, top: Math.min(view.height - note.height - M, ring.top + ring.height + GAP) };
}

// ── looking for a control for a while ─────────────────────────────────────────

/** How long a ringed control that left the page is looked for again before the rail says it isn't there. A
 *  Run button re-renders as "Running…" (WorkflowPanel swaps its plain button for its menu button when the
 *  workflow's schedule or versions load), so the ringed element can disconnect while its replacement, with the
 *  same data-guide anchor, mounts a moment later. */
export const REANCHOR_MS = 2500;

export interface PollClock { now: () => number; later: (fn: () => void, ms: number) => void }
const realClock: PollClock = { now: () => Date.now(), later: (fn, ms) => { globalThis.setTimeout(fn, ms); } };

/** Calls `find` now and every `every` ms until it returns something or `ms` have passed, then calls `done` once
 *  (with null when it never found anything). Returns a cancel: after it, `done` is never called. The clock is
 *  injectable so the node tests can drive it. */
export function pollFor<T>(find: () => T | null, ms: number, done: (found: T | null) => void, every = 120, clock: PollClock = realClock): () => void {
	let live = true;
	const t0 = clock.now();
	const look = () => {
		if (!live) return;
		const v = find();
		if (v != null || clock.now() - t0 > ms) { live = false; done(v ?? null); return; }
		clock.later(look, every);
	};
	look();
	return () => { live = false; };
}

const WORKFLOW_SCOPED: ReadonlySet<GuideTarget> = new Set(["workflow.run", "workflow.canvas", "workflow.stage", "run.why", "run.result",
	"workflow.edit", "workflow.steps", "graph.add_workflow"]);
/** Anchors that belong to one experiment (data-guide-experiment): a step naming its experiment rings only that one's. */
const EXPERIMENT_SCOPED: ReadonlySet<GuideTarget> = new Set(["experiments.add_versions", "experiments.verdict", "experiments.run"]);
/** Anchors that belong to one app (data-guide-app, data-guide-slug): a marketplace lists many apps' install buttons. */
const APP_SCOPED: ReadonlySet<GuideTarget> = new Set(["app.install"]);

/** The selectors that may answer a Show me, best first. A workflow's control carries data-guide-workflow (its Run
 *  button, its canvas, the run panel), so a step about solve_case never rings another workflow's Run that happens to
 *  be on screen: with a workflow named there is NO unscoped fallback, and the rail goes to that workflow instead. A
 *  stage is looked for inside its workflow's canvas, then (no stage of that name drawn) any stage of it. */
export function anchorQueries(t: GuideTarget, scope: AnchorScope = {}): string[] {
	const clean = (v: string) => v.replace(/["\\]/g, "");
	if (APP_SCOPED.has(t) && (scope.app || scope.appSlug)) {
		// No unscoped fallback: with the app named, another app's button is never the answer.
		const out: string[] = [];
		if (scope.appSlug) out.push(`${anchorSelector(t)}[data-guide-slug="${clean(scope.appSlug)}"]`);
		if (scope.app) out.push(`${anchorSelector(t)}[data-guide-app="${clean(scope.app)}"]`);
		return out;
	}
	if (scope.experiment && EXPERIMENT_SCOPED.has(t)) {
		const own = `[data-guide-experiment="${clean(scope.experiment)}"]`;
		return [`${anchorSelector(t)}${own}`, `${own} ${anchorSelector(t)}`];
	}
	const wf = scope.workflow && WORKFLOW_SCOPED.has(t) ? clean(scope.workflow) : "";
	const stage = t === "workflow.stage" && scope.stage ? stageSelector(scope.stage) : "";
	if (!wf) return stage ? [stage, anchorSelector(t)] : [anchorSelector(t)];
	const own = `[data-guide-workflow="${wf}"]`;
	if (t === "workflow.stage") return [...(stage ? [`${own} ${stage}`] : []), `${own} ${anchorSelector(t)}`];
	return [`${anchorSelector(t)}${own}`, `${own} ${anchorSelector(t)}`];
}

/** The run a run.why / run.result step means: the newest succeeded run of its workflow, else its newest run. */
export function latestRunOf(live: Pick<GuideLive, "runs">, wf: string): GuideRun | null {
	const mine = live.runs.filter((r) => runIsOf(r, wf));
	const newest = (rs: GuideRun[]) => rs.reduce<GuideRun | null>((a, r) => (!a || (r.at ?? 0) > (a.at ?? 0) ? r : a), null);
	return newest(mine.filter((r) => r.state === "succeeded")) ?? newest(mine);
}

// ── the active guide (which one the rail shows) ───────────────────────────────

export interface ActiveGuide { app: string; guide: string }

/** The onboarding app the wizard installs and the guide it opens. */
export const ONBOARDING_APP = { slug: "4886ae45-8471-4e6d-87a5-b8e8257ad112/onboarding", appName: "onboarding", guide: "lumid-101" } as const;

/** Apps that ship a guide Studio knows how to start, by app name → guide id. */
export const KNOWN_GUIDES: Record<string, string> = { [ONBOARDING_APP.appName]: ONBOARDING_APP.guide };

/** The header's guide button: "start" on the page of an app with a guide that is not the one running here,
 *  "resume" when the running guide's rail is hidden, "show" while it is open, else nothing. "show" keeps the button
 *  the app's start page points at ("Start the guide at top right") on screen: it vanished while the guide was open
 *  (2026-12-20). Before 12-19, a guide could only be started from the signup wizard, so an existing account (or
 *  another browser) never saw the rail. */
export function guideButton(pathname: string, active: (ActiveGuide & { open: boolean }) | null,
	known: Record<string, string> = KNOWN_GUIDES, saved = false, savedApp = ""): { kind: "start" | "resume-saved"; app: string; guide: string } | { kind: "resume" } | { kind: "show" } | null {
	const m = /^\/studio\/(?:apps|a)\/([^/?#]+)/.exec(pathname); // the app's research page or one of its own pages
	let app = "";
	try { app = m ? decodeURIComponent(m[1]) : ""; } catch { app = ""; }
	const guide = app ? known[app] : undefined;
	// The account has progress on it (a second browser, or this one's storage cleared): Resume, never Start, so the
	// learner is not told to begin what they are part-way through (2026-12-20: "Start the guide" over chapter 5).
	if (guide && !(active && active.app === app && active.guide === guide)) return { kind: saved ? "resume-saved" : "start", app, guide };
	if (active) return active.open ? { kind: "show" } : { kind: "resume" };
	// Any other Studio page, in a browser with no guide running, for an account part-way through one: Resume, which opens
	// the guide on its app (2026-12-21 pass: /studio had no guide button in a second browser).
	if (!app && saved && savedApp && known[savedApp]) return { kind: "resume-saved", app: savedApp, guide: known[savedApp] };
	return null;
}

/** The app whose saved guide progress the header asks about on a page: the page's own app when it ships a guide, else
 *  (no guide running here) the first app Studio knows a guide for. */
export function guideProbeApp(pathname: string, active: ActiveGuide | null, known: Record<string, string> = KNOWN_GUIDES): string {
	const b = guideButton(pathname, active ? { ...active, open: true } : null, known);
	if (b && b.kind === "start") return b.app;
	if (active) return "";
	return Object.keys(known)[0] ?? "";
}

/** Has the account saved progress on this guide (any step ticked or skipped)? Decides Start vs Resume in a browser
 *  that has no guide running. */
export function hasSavedProgress(progress: GuideProgress): boolean {
	return Object.keys(progress).some((id) => id !== STARTED_ROW);
}

/** The stored active guide, tolerating junk. */
export function parseActive(raw: string | null): (ActiveGuide & { open: boolean }) | null {
	if (!raw) return null;
	try {
		const v = JSON.parse(raw) as unknown;
		if (!isObj(v) || !ID.test(str(v.app)) || !ID.test(str(v.guide))) return null;
		return { app: str(v.app), guide: str(v.guide), open: v.open !== false };
	} catch { return null; }
}
