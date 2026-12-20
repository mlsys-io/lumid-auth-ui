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

/** The checklist label for a step with no `title`: its first sentence, cut to 48 characters. */
export function titleFromSay(say: string): string {
	const first = say.trim().split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, "");
	return first.length > 48 ? `${first.slice(0, 47).trimEnd()}…` : first;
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
}

export const emptyLive = (): GuideLive => ({ installed: false, runs: [], ccTokens: 0, pushes: [], verdicts: [], seen: [], owner: null });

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
		case "run_succeeded": return live.runs.some((r) => runIsOf(r, dw.arg) && r.state === "succeeded");
		case "run_scored": return live.runs.some((r) => runIsOf(r, dw.arg) && r.state === "succeeded" && r.scored === true);
		case "stage_seen": return live.seen.includes(dw.arg);
		case "cc_token_exists": return live.ccTokens > 0;
		case "git_pushed": return live.pushes.some((b) => globMatch(dw.arg, b));
		case "draft_run": return live.runs.some((r) => runIsOf(r, dw.arg) && isDraftRef(r.ref));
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
}

export interface GuideStatus {
	steps: StepState[];
	/** The first step not done, in order; null when the guide is finished. */
	current: StepState | null;
	done: number;
	total: number;
	/** Per chapter: [done, total]. */
	chapters: Array<{ id: string; title: string; done: number; total: number }>;
}

export function evaluateStep(step: GuideStep, live: GuideLive, progress: GuideProgress): { done: boolean; via: TickVia | null } {
	const p = progress[step.id];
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

export function guideStatus(g: Guide, live: GuideLive, progress: GuideProgress): GuideStatus {
	const steps: StepState[] = [];
	g.chapters.forEach((c, ci) => c.steps.forEach((s, si) => {
		const e = evaluateStep(s, live, progress);
		steps.push({ step: s, chapter: ci, index: si, done: e.done, via: e.via });
	}));
	const chapters = g.chapters.map((c, ci) => {
		const mine = steps.filter((s) => s.chapter === ci);
		return { id: c.id, title: c.title, done: mine.filter((s) => s.done).length, total: mine.length };
	});
	const done = steps.filter((s) => s.done).length;
	return { steps, current: steps.find((s) => !s.done) ?? null, done, total: steps.length, chapters };
}

/** Steps the rail shows done from live state (an install, a run, a token, a push, a stage opened, a verdict) that
 *  have no saved row yet: the rail PUTs these (via auto), so Claude Code's guide_get, which reads only saved
 *  progress, starts where Studio does (e2e review finding 8). A `manual` step is never in it: live state never
 *  makes one done, only the person's own press. */
export function ticksToStore(g: Guide, live: GuideLive, progress: GuideProgress): string[] {
	const out: string[] = [];
	for (const c of g.chapters) for (const s of c.steps) {
		if (progress[s.id]) continue;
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

/** "Chapter 2 of 5 · step 3 of 4". */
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
		case "app.install": return `/studio/library/marketplace`;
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
		// A workflow opens as its panel on the app's map (/w/:loop redirects to ?wf=, 2026-12-13).
		case "workflow.stage": return wf ? `/studio/apps/${app}?wf=${wf}` : `/studio/apps/${app}`;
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

/** What a Show me points at, beyond the anchor: the workflow it is about and one stage of it. */
export interface AnchorScope { workflow?: string; stage?: string }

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

const WORKFLOW_SCOPED: ReadonlySet<GuideTarget> = new Set(["workflow.run", "workflow.canvas", "workflow.stage", "run.why", "run.result"]);

/** The selectors that may answer a Show me, best first. A workflow's control carries data-guide-workflow (its Run
 *  button, its canvas, the run panel), so a step about solve_case never rings another workflow's Run that happens to
 *  be on screen: with a workflow named there is NO unscoped fallback, and the rail goes to that workflow instead. A
 *  stage is looked for inside its workflow's canvas, then (no stage of that name drawn) any stage of it. */
export function anchorQueries(t: GuideTarget, scope: AnchorScope = {}): string[] {
	const clean = (v: string) => v.replace(/["\\]/g, "");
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
 *  "resume" when the running guide's rail is hidden, else nothing. Before this, a guide could only be started
 *  from the signup wizard, so an existing account (or another browser) never saw the rail (found live 12-19). */
export function guideButton(pathname: string, active: (ActiveGuide & { open: boolean }) | null,
	known: Record<string, string> = KNOWN_GUIDES): { kind: "start"; app: string; guide: string } | { kind: "resume" } | null {
	const m = /^\/studio\/(?:apps|a)\/([^/?#]+)/.exec(pathname); // the app's research page or one of its own pages
	let app = "";
	try { app = m ? decodeURIComponent(m[1]) : ""; } catch { app = ""; }
	const guide = app ? known[app] : undefined;
	if (guide && !(active && active.app === app && active.guide === guide)) return { kind: "start", app, guide };
	if (active && !active.open) return { kind: "resume" };
	return null;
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
