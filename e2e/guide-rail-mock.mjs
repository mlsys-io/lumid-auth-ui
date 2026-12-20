// Guide rail + chain-stage canvas, rendered on FIXTURES ONLY (onboarding v0.2 preview; Studio UI awaits approval).
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5293 VITE_ME_API_BASE=http://localhost:5293 npx vite --port 5293 &
//   node e2e/guide-rail-mock.mjs http://localhost:5293
//
// localhost only (any off-host request is aborted), no writes reach a server (PUT/POST are answered here).
// What it mocks: the user, the installed onboarding app, its Start page (the `workflow-canvas` native surface: the chain canvas),
// solve_case's definition as the app ships it (observe, hypothesize, act, then analyze = the grade_case
// measurement) projected to engine.stages (identity C4), its latest run's summary.stages, the guide
// file and C4 progress (kept per context, so the PUTs the rail writes land and are counted), refs/resolve (who owns the
// app) and the fork route with its install intent. It shoots the rail docked at 1500 px and as a bottom sheet at 390 px, light and
// dark (OUT=/proj/onboarding-work/ui-preview by default), and asserts what the rail must show.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5293';
const OUT = process.env.OUT || '/proj/onboarding-work/ui-preview';
mkdirSync(OUT, { recursive: true });
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

// The onboarding app's guide/lumid-101.yaml (the reference copy the built-in guide is generated from).
const GUIDE_YAML = readFileSync(new URL('../src/lib/guide-fixtures/lumid-101.yaml', import.meta.url), 'utf8');

const APP = 'onboarding';
const TS = '20261219T101500Z';
const now = Math.floor(Date.now() / 1000);
const DEF = {
	name: 'solve_case', display_name: '1. Solve a consulting case', schedule: '@trigger',
	description: 'An AI reads a real consulting case, plans its answer, writes it, and a separate grader scores it.',
	engine: { type: 'chain', stages: [
		{ loop: 'observe', python: 'case_observe' },
		{ loop: 'hypothesize', python: 'case_hypothesize' },
		{ loop: 'act', python: 'case_act', timeout_s: 900 },
		{ loop: 'analyze', module: 'grade_case' },
	] },
};
const CYCLE = {
	app: APP, loop: 'solve_case', ts: TS, ok: true, steps: [],
	summary: { stages: [
		{ loop: 'observe', status: 'done', metrics: { pages: 4 } },
		{ loop: 'hypothesize', status: 'done', outputs: { result: 'Size the market bottom-up, then test the price.' } },
		{ loop: 'act', status: 'done', metrics: { drafts: 3 } },
		{ loop: 'analyze', status: 'done', metrics: { score: 72, keypoint_score: 0.75, number_correct: 1 } },
	], metrics: { score: 72 } },
};
const PAGE_MD = [
	'# Start here', '',
	'Four examples, easiest first. Each one is a workflow drawn as the same four stages; the last box is a separate measurement that scores the work.', '',
	'## 1 · Solve a consulting case', '',
	'```lumid:native', 'key: workflow-canvas', 'loop: solve_case', 'cycle: latest', '```', '',
	'About 3 minutes · a CPU sandbox · free model.',
].join('\n');
const RUNS = [
	{ run_id: `scheduled:${APP}:check_setup:20261219T100000Z`, workflow_slug: `${APP}:check_setup`, kind: 'scheduled', name: 'check_setup', app: APP, state: 'succeeded', started_at: now - 1800, duration_s: 40 },
	{ run_id: `scheduled:${APP}:solve_case:${TS}`, workflow_slug: `${APP}:solve_case`, kind: 'scheduled', name: 'solve_case', app: APP, state: 'succeeded', started_at: now - 900, duration_s: 170 },
	// An older solve_case run: run.why must open the NEWEST one (TS), not this.
	{ run_id: `scheduled:${APP}:solve_case:20261219T080000Z`, workflow_slug: `${APP}:solve_case`, kind: 'scheduled', name: 'solve_case', app: APP, state: 'succeeded', started_at: now - 9000, duration_s: 160 },
];
// The app's spec as the research map reads it (GET /me/apps/:app/config): check_setup and solve_case as the app ships
// them (workflows/*.yaml), with solve_case's analyze stage a {module} step the feedback names: the measurement.
const SPEC = `title: Onboarding
workflows:
- id: check_setup
  title: "0. Check my setup"
  run: manual
  steps: {python: check_setup}
- id: solve_case
  title: "1. Solve a consulting case"
  run: manual
  inputs: {case: PremierOil, question: Q4, style: ""}
  steps:
    workflows:
    - {id: observe, python: case_observe, inputs: {case: "{{ args.case }}", question: "{{ args.question }}"}}
    - {id: hypothesize, python: case_hypothesize, inputs: {work: "{{ steps.observe.work }}", style: "{{ args.style }}"}}
    - {id: act, python: case_act, inputs: {work: "{{ steps.observe.work }}"}, timeout_s: 900}
    - {id: analyze, module: grade_case, inputs: {case: "{{ steps.observe.case }}", answer: "{{ steps.act.answer }}"}}
  feedback:
  - step: analyze
    metrics:
    - {name: score, better: higher}
    - {name: keypoint_score, better: higher}
`;
const WF_ROWS = ['check_setup', 'solve_case'].map((loop) => ({ slug: `${APP}:${loop}`, kind: 'scheduled', app: APP, loop, name: loop,
	display_name: loop === 'solve_case' ? '1. Solve a consulting case' : '0. Check my setup', schedule: '@trigger', definition: loop === 'solve_case' ? DEF : { name: loop } }));
const PROGRESS = { steps: { 'read-idea': { done_at: '2026-12-19T09:58:00Z', via: 'ui' }, 'claude-code-machine': { done_at: '2026-12-19T10:00:00Z', via: 'cli' } } };

const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });

async function context(b, { width, height, dark, owner = false }) {
	// What the page wrote and asked, per context: C4 PUTs, fork POSTs, and who owns the app (flips once the fork's
	// install lands, as refs/resolve would answer for the person's own copy).
	const log = { puts: [], forks: [], resolves: 0, intentPolls: 0, owner, progress: structuredClone(PROGRESS), frames: [] };
	const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: dark ? 'dark' : 'light' });
	await ctx.addInitScript(([d]) => {
		try {
			localStorage.setItem('lumid_guide_active_v1', JSON.stringify({ app: 'onboarding', guide: 'lumid-101', open: true }));
			localStorage.setItem('studio_ws_chat_open', '0');
		} catch { /* ignore */ }
		if (d) document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'));
	}, [dark]);
	await ctx.route('**/*', async (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname);
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
		const api = p.startsWith('/api/');
		if (api && req.method() === 'PUT' && p.startsWith(`/api/v1/me/guides/${APP}/lumid-101/steps/`)) {
			const step = p.split('/').pop(); const body = req.postDataJSON() || {};
			log.puts.push({ step, ...body });
			if (body.done) log.progress.steps[step] ??= { done_at: new Date().toISOString(), via: body.via || 'ui' }; else delete log.progress.steps[step];
			return route.fulfill(ok(log.progress));
		}
		if (api && req.method() === 'POST' && p === `/api/v1/me/apps/${APP}/fork`) {
			log.forks.push(req.postDataJSON());
			return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'fork created; installing', data: { fork: `u-1/${APP}`, upstream: `4886ae45/${APP}`, intent_id: 'int-fork-1', repo_url: `https://xp.io/u-1/${APP}` } }) });
		}
		if (p === '/api/v1/me/intents/int-fork-1') {
			// Pending once (the pop-up says it is installing), then the install lands and the app is the person's own.
			const done = ++log.intentPolls > 1;
			if (done) log.owner = true;
			return route.fulfill(ok(done ? { intent_id: 'int-fork-1', status: 'completed', result: { ok: true } } : { intent_id: 'int-fork-1', status: 'pending' }));
		}
		if (p === '/api/v1/me/refs/resolve') {
			log.resolves++;
			return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ref: `app:${APP}`, app: APP, owner: log.owner ? 'u-1' : '4886ae45', is_owner: log.owner,
				clone_url: `https://xp.io/${log.owner ? 'u-1' : '4886ae45'}/${APP}.git`, checkout: { kind: 'branch', value: 'main' } }) });
		}
		if (api && req.method() !== 'GET') return route.fulfill(ok(p.includes('/guides/') ? log.progress : {}));
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'newcomer', email: 'newcomer@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === '/api/v1/me/apps') return route.fulfill(ok({ apps: [{ name: APP, has_manifest: true, has_xpcloud: true, has_user_overrides: false, status: 'ready', ui: { sidebar: { label: 'Onboarding', icon: 'graduation-cap' }, nav: [{ surface: 'start', label: 'Start' }] } }] }));
		if (p === `/api/v1/me/apps/${APP}/ui/start` || p === `/api/v1/me/apps/${APP}/ui`) return route.fulfill(ok({ app: APP, surface: 'start', markdown: PAGE_MD, nav: [{ surface: 'start', label: 'Start' }] }));
		if (p === `/api/v1/me/workflows/${APP}:solve_case`) return route.fulfill(ok({ slug: `${APP}:solve_case`, kind: 'scheduled', app: APP, loop: 'solve_case', definition: DEF }));
		if (p === `/api/v1/me/apps/${APP}/config`) return route.fulfill(ok({ app: APP, yaml: SPEC, bytes: SPEC.length, sha: 'spec1' }));
		if (p === '/api/v1/me/experiments' || p === `/api/v1/me/apps/${APP}/experiments`) return route.fulfill(ok({ experiments: [], count: 0 }));
		if (p === '/api/v1/me/workflows') return route.fulfill(ok({ workflows: WF_ROWS, count: WF_ROWS.length, as_of: new Date().toISOString() }));
		if (p === '/api/v1/me/cycles') {
			const loop = u.searchParams.get('loop');
			const rows = loop && loop !== 'solve_case' ? [] : [{ app: APP, loop: 'solve_case', ts: TS, ok: true, started_at: now - 900, duration_s: 170, metrics: { score: 72 } }];
			return route.fulfill(ok({ cycles: rows, count: rows.length }));
		}
		if (p.startsWith(`/api/v1/me/cycles/${APP}/solve_case/`)) return route.fulfill(ok(CYCLE));
		if (p === '/api/v1/me/runs') return route.fulfill(ok({ runs: RUNS, count: RUNS.length, total: RUNS.length, next_cursor: '', as_of: new Date().toISOString() }));
		if (p === `/api/v1/me/apps/${APP}/files` && u.searchParams.get('path') === 'guide/lumid-101.yaml') return route.fulfill(ok({ path: 'guide/lumid-101.yaml', content: GUIDE_YAML, sha: 'x', source: 'repo', editable: false }));
		if (p === `/api/v1/me/guides/${APP}/lumid-101`) return route.fulfill(ok(log.progress));
		if (p === '/api/v1/identity/personal-access-tokens') return route.fulfill(ok({ tokens: [{ id: 1, name: 'Claude Code, laptop', token_prefix: 'lm_pat_x', scopes: ['mcp'], status: 'active', last_used_at: 0, expires_at: now + 80 * 86400, revoked_at: 0, create_time: now - 600, source: 'claude_code' }] }));
		if (p === '/api/v1/me/runs/stream') {
			// Live guide frames queued by a check go out on the next (re)connect: the body ends, and the client
			// reconnects 5 s later (an empty answer is a comment line, so it reconnects too).
			const body = log.frames.splice(0).map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') || ': nothing yet\n\n';
			return route.fulfill({ status: 200, contentType: 'text/event-stream', body });
		}
		if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":404,"message":"fixture: not mocked"}' });
		return route.continue();
	});
	ctx.log = log;
	return ctx;
}
// Steps the rail derives from the mocked live state and must save (finding 8): installed, check_setup succeeded, a
// succeeded and scored solve_case run. claude-code-machine is derived too, but already saved (via cli): no PUT.
const DERIVED = ['install', 'check-setup', 'run-case', 'read-case-score'];
const putsWords = (puts) => JSON.stringify(puts.map((x) => `${x.step}:${x.via}`));
// A step ticked elsewhere, as identity #363 sends it on /me/runs/stream (and stores it, so a later read agrees).
const frame = (log, step, via) => {
	log.frames.push({ type: 'guide', app: APP, guide: 'lumid-101', step, done: true, ...(via ? { via } : {}) });
	log.progress.steps[step] = { done_at: new Date().toISOString(), via: via || 'ui' };
};

const b = await launchBrowser(chromium);
for (const dark of [false, true]) {
	const theme = dark ? 'dark' : 'light';
	// ── desktop, 1500 px: the rail docked beside the app's Start page ──
	{
		// This person made the app: no "Make my own copy" for them.
		const ctx = await context(b, { width: 1500, height: 940, dark, owner: true });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		await page.goto(`${BASE}/studio/a/${APP}/start`, { waitUntil: 'domcontentloaded' });
		const rail = page.locator('[data-guide-rail="docked"]');
		await rail.waitFor({ timeout: 60000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/fail-desktop-${theme}.png` }); console.log('errors', errs.join(' | ').slice(0, 600)); throw e; });
		await page.locator('[data-guide-step]').waitFor({ timeout: 20000 });
		await page.locator('[data-guide="workflow.stage"]').first().waitFor({ timeout: 20000 }).catch(() => {});
		await page.waitForTimeout(1200);
		const pos = await page.locator('[data-guide-position]').innerText();
		// read-idea and claude-code-machine are stored ticks (C4); install, check_setup and the scored consulting run
		// tick from live state, so the first open step is read-case-stages ("Open the Act box") in chapter 3.
		assert(/Chapter 3 of 5 · step 2 of 7/.test(pos), `${theme}: rail says where you are (${pos})`);
		assert(await page.locator('[data-guide-step="read-case-stages"]').count() === 1, `${theme}: the card is the first open step`);
		assert(await page.locator('[data-guide-item="run-case"] .guide-tick').count() === 1, `${theme}: a succeeded run ticks its step from live state`);
		assert(await page.locator('[data-guide-item="read-case-score"] .guide-tick').count() === 1, `${theme}: a scored run ticks the score step`);
		assert(await page.locator('[data-guide-chapter]').count() === 5, `${theme}: five chapters`);
		assert((await page.locator('[data-guide-store]').getAttribute('data-guide-store')) === 'account', `${theme}: progress from C4`);
		const stages = await page.locator('[data-guide="workflow.stage"]').allInnerTexts();
		assert(stages.length === 4, `${theme}: the chain canvas draws 4 stage nodes (${stages.length})`);
		assert(await page.locator('[data-badge="measurement"]').count() === 1, `${theme}: one stage carries the measurement badge`);
		// Finding 8: every tick derived from live state is saved once (via auto); nothing for a manual step, nothing
		// already saved.
		const saved = ctx.log.puts.filter((x) => x.done);
		assert(JSON.stringify(saved.map((x) => x.step).sort()) === JSON.stringify([...DERIVED].sort()) && saved.every((x) => x.via === 'auto'),
			`${theme}: the rail saved the steps it derived, via auto (${putsWords(ctx.log.puts)})`);
		const railBox = await rail.boundingBox();
		assert(railBox && Math.round(railBox.x + railBox.width) === 1500 && railBox.width === 344, `${theme}: rail docked at the right edge, 344 px`);
		await page.screenshot({ path: `${OUT}/rail-desktop-1500-${theme}.png` });
		// Press Show me on "Open the Act box" (show: {target: workflow.stage, stage: act}): the ring lands on Act.
		await page.locator('[data-guide-item="read-case-stages"]').click();
		await page.locator('[data-guide-show]').click();
		await page.locator('[data-guide-spotlight]').waitFor({ timeout: 6000 }).catch(() => {});
		await page.waitForTimeout(900);
		assert(await page.locator('[data-guide-spotlight]').count() === 1, `${theme}: Show me rings the stage`);
		const ring = await page.locator('.guide-spot').boundingBox().catch(() => null);
		const act = await page.locator('[data-guide-stage="act"]').boundingBox().catch(() => null);
		const mid = (b) => b && [b.x + b.width / 2, b.y + b.height / 2];
		const [rm, am] = [mid(ring), mid(act)];
		assert(!!rm && !!am && Math.abs(rm[0] - am[0]) < 4 && Math.abs(rm[1] - am[1]) < 4, `${theme}: the ring is on the Act stage (show.stage), not the first stage`);
		await page.screenshot({ path: `${OUT}/rail-desktop-1500-${theme}-spotlight.png` });
		// Finding 6: a live frame says who ticked the step. Claude Code (cli) and live state (auto) are said, with no
		// Undo; a frame without via (an older identity) keeps today's reading, so it has Undo.
		frame(ctx.log, 'services', 'cli'); frame(ctx.log, 'run-polar', 'auto'); frame(ctx.log, 'iterate', null);
		const open = async (id, chapter) => {
			if (await page.locator(`[data-guide-item="${id}"]`).count() === 0) await page.locator(`[data-guide-chapter="${chapter}"] > button[aria-expanded]`).click();
			await page.locator(`[data-guide-item="${id}"]`).click();
			await page.locator(`[data-guide-step="${id}"]`).waitFor({ timeout: 8000 });
		};
		await open('services', 'operate');
		await page.locator('[data-guide-step="services"][data-done="1"]').waitFor({ timeout: 9000 }).catch(() => {});
		const card = (id) => page.locator(`[data-guide-step="${id}"]`);
		assert(await card('services').locator('[data-guide-via="cli"]').count() === 1 && (await card('services').innerText()).includes('Done: done in Claude Code')
			&& await card('services').locator('[data-guide-undo]').count() === 0, `${theme}: a Claude Code tick says so, with no Undo`);
		await page.screenshot({ path: `${OUT}/rail-desktop-1500-${theme}-cli-tick.png` });
		await open('run-polar', 'operate');
		assert((await card('run-polar').innerText()).includes('Done: worked out from what Lumid saw') && await card('run-polar').locator('[data-guide-undo]').count() === 0,
			`${theme}: a tick worked out from live state says so, with no Undo`);
		await open('iterate', 'evolve');
		assert(await card('iterate').locator('[data-guide-undo]').count() === 1, `${theme}: a frame without via keeps today's behaviour (Undo)`);
		// Polls and a re-read of progress never write a derived tick twice in one session.
		await page.waitForTimeout(1500);
		const per = {}; for (const x of ctx.log.puts) per[x.step] = (per[x.step] ?? 0) + 1;
		assert(Object.values(per).every((n) => n === 1), `${theme}: each derived step is written once (${JSON.stringify(per)})`);
		assert(!ctx.log.puts.some((x) => ['read-idea', 'claude-code-machine', 'own-copy', 'services', 'merge'].includes(x.step)), `${theme}: no write for a saved or manual step`);
		// The app's own header, for its owner: the Claude Code button, and no Make my own copy.
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-testid="claude-code-button"][data-claude-code="app:onboarding"]').first().waitFor({ timeout: 30000 }).catch(() => {});
		await page.waitForTimeout(1200);
		assert(ctx.log.resolves > 0 && await page.locator('[data-testid="claude-code-button"][data-claude-code="app:onboarding"]').count() > 0
			&& await page.locator('[data-guide="app.fork"]').count() === 0, `${theme}: the app's owner sees no Make my own copy (resolves ${ctx.log.resolves})`);
		assert(errs.length === 0, `${theme} desktop: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── desktop, 1500 px: the app's research map (what ui/start.md's app-workflows surface draws) ──
	{
		const ctx = await context(b, { width: 1500, height: 940, dark });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		// Open a step's card from the chapter list (its chapter may be folded).
		const item = async (id, chapter) => {
			if (chapter && await page.locator(`[data-guide-item="${id}"]`).count() === 0) await page.locator(`[data-guide-chapter="${chapter}"] > button[aria-expanded]`).click();
			await page.locator(`[data-guide-item="${id}"]`).click();
			await page.locator(`[data-guide-step="${id}"]`).waitFor({ timeout: 8000 });
		};
		const ringOn = async (sel) => {
			await page.locator('[data-guide-spotlight]').waitFor({ timeout: 8000 }).catch(() => {});
			await page.waitForTimeout(1100);
			const r = await page.locator('.guide-spot').boundingBox().catch(() => null);
			const t = await page.locator(sel).first().boundingBox().catch(() => null);
			return !!r && !!t && Math.abs(r.x + r.width / 2 - (t.x + t.width / 2)) < 4 && Math.abs(r.y + r.height / 2 - (t.y + t.height / 2)) < 4;
		};
		const closeSpot = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(300); };
		// Start on ANOTHER workflow's panel: its Run button is on screen.
		await page.goto(`${BASE}/studio/apps/${APP}?wf=check_setup`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-guide-rail="docked"]').waitFor({ timeout: 60000 });
		await page.locator('[data-guide="workflow.run"][data-guide-workflow="check_setup"]').first().waitFor({ timeout: 30000 })
			.catch(async (e) => { await page.screenshot({ path: `${OUT}/fail-map-${theme}.png` }); throw e; });
		// Item 3: "Run Solve a consulting case" rings solve_case's Run, never check_setup's on screen.
		await item('run-case');
		await page.locator('[data-guide-show]').click();
		const runRing = await ringOn('[data-guide="workflow.run"][data-guide-workflow="solve_case"]');
		// The map takes ?wf= into its selection and tidies the address, so the panel on screen is the check.
		assert(await page.locator('[data-guide="workflow.run"][data-guide-workflow="solve_case"]').count() > 0
			&& await page.locator('[data-guide="workflow.run"][data-guide-workflow="check_setup"]').count() === 0, `${theme} map: Show me went to solve_case's panel`);
		assert(runRing, `${theme} map: the ring is on solve_case's Run, not another workflow's`);
		// Spec 36: the Run button re-renders under the ring (Run → "Running…", or WorkflowPanel swaps its plain button
		// for its menu button). Stand a copy in its place, as a re-render would, then put the original back: the ring
		// must follow the anchor both times, never close silently.
		const RUN = '[data-guide="workflow.run"][data-guide-workflow="solve_case"]';
		await page.evaluate((sel) => {
			const orig = document.querySelector(sel);
			const copy = orig.cloneNode(true);
			copy.setAttribute('data-test-copy', '');
			orig.replaceWith(copy);
			window.__guideRun = orig;
		}, RUN);
		assert(await ringOn(`${RUN}[data-test-copy]`), `${theme} map: the ring finds the re-rendered Run (no silent close)`);
		await page.evaluate(() => { document.querySelector('[data-test-copy]').replaceWith(window.__guideRun); });
		assert(await ringOn(RUN) && await page.locator('[data-guide-missing]').count() === 0, `${theme} map: …and follows it back`);
		// Truly gone: after the short re-find the rail says the control isn't on this page.
		await page.evaluate((sel) => {
			const orig = document.querySelector(sel);
			window.__guideRunAt = [orig.parentNode, orig.nextSibling];
			orig.remove();
		}, RUN);
		await page.locator('[data-guide-missing]').waitFor({ timeout: 6000 }).catch(() => {});
		assert(await page.locator('[data-guide-missing]').count() === 1 && await page.locator('[data-guide-spotlight]').count() === 0,
			`${theme} map: a Run that is gone says "not on this page", never a silent close`);
		await page.evaluate(() => { const [p, next] = window.__guideRunAt; p.insertBefore(window.__guideRun, next); });
		// Ring it again for the screenshot below (its Esc closes the ring, not the panel).
		await page.locator('[data-guide-show]').click();
		await ringOn(RUN);
		await page.screenshot({ path: `${OUT}/map-desktop-1500-${theme}-run.png` });
		await closeSpot();
		// Item 4: the panel's graph carries the stage ids and titles; only stages count; analyze is the measurement.
		await page.locator('[data-built-dag] [data-guide="workflow.stage"]').first().waitFor({ timeout: 15000 }).catch(() => {});
		const panelStages = await page.locator('[data-built-dag] [data-guide="workflow.stage"]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-guide-stage'), e.getAttribute('data-guide-stage-title')]));
		assert(JSON.stringify(panelStages.map((x) => x[0])) === JSON.stringify(['observe', 'hypothesize', 'act', 'analyze']), `${theme} map: the panel graph's stages are the chain's, by id (${JSON.stringify(panelStages)})`);
		assert(panelStages.length > 0 && panelStages.every((x) => !!x[1]), `${theme} map: each stage node carries its title`);
		assert(await page.locator('[data-built-dag] [data-guide-stage="analyze"] [data-badge="measurement"]').count() === 1, `${theme} map: analyze wears the measurement badge`);
		assert(await page.locator('[data-built-dag] [data-badge="measurement"]').count() === 1, `${theme} map: only analyze is a measurement`);
		await item('read-case-stages');
		await page.locator('[data-guide-show]').click();
		assert(await ringOn('[data-built-dag] [data-guide-stage="act"]'), `${theme} map: show.stage act rings the Act node, not the first node`);
		await page.screenshot({ path: `${OUT}/map-desktop-1500-${theme}-stage.png` });
		await closeSpot();
		// Item 2: "Read the score" opens the newest solve_case run and rings its Why button.
		await item('read-case-score');
		await page.locator('[data-guide-show]').click();
		await page.waitForURL(/\/w\/solve_case\/r\//, { timeout: 8000 }).catch(() => {});
		assert(page.url().includes(`/w/solve_case/r/${TS}`), `${theme} map: Show me opened the newest run (${page.url().replace(BASE, '')})`);
		assert(await ringOn('[data-guide="run.why"][data-guide-workflow="solve_case"]'), `${theme} map: the ring is on that run's Why button`);
		await page.screenshot({ path: `${OUT}/map-desktop-1500-${theme}-why.png` });
		await closeSpot();
		// A page-only show (read-idea): a link to the page, no Show me.
		await item('read-idea', 'idea');
		assert(await page.locator('[data-guide-step="read-idea"] [data-guide-show]').count() === 0, `${theme}: a page-only step has no Show me`);
		assert(await page.locator('[data-guide-step="read-idea"] a[href$="/studio/a/onboarding/idea"]').count() === 1, `${theme}: it links to the idea page`);
		// Make your own copy (own-copy: show app.fork, do fork). Someone else's app: the header has the control.
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-guide="app.fork"]').first().waitFor({ timeout: 20000 })
			.catch(async (e) => { await page.screenshot({ path: `${OUT}/fail-fork-${theme}.png` }); throw e; });
		assert(await page.locator('[data-guide="app.fork"]').count() === 1, `${theme} fork: one Make my own copy in the app's header`);
		await item('own-copy', 'implement');
		await page.locator('[data-guide-show]').click();
		assert(await ringOn('[data-guide="app.fork"]'), `${theme} fork: Show me rings Make my own copy`);
		await closeSpot();
		assert((await page.locator('[data-guide-step="own-copy"] [data-guide-do]').innerText()).includes('Make my copy'), `${theme} fork: Do it for me says Make my copy`);
		await page.locator('[data-guide-step="own-copy"] [data-guide-do]').click();
		const dlg = page.locator('[data-fork-dialog]');
		await dlg.waitFor({ timeout: 8000 });
		const words = await page.getByRole('dialog').innerText();
		assert(/own on xp\.io, under the same name/.test(words) && /replaces the onboarding installed in My Apps/.test(words) && /original stays in the Marketplace/.test(words),
			`${theme} fork: the confirm says own repo, same name, replaces the install, the original stays`);
		assert(ctx.log.forks.length === 0, `${theme} fork: nothing is copied before the person confirms`);
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${OUT}/fork-confirm-desktop-1500-${theme}.png` });
		await page.getByRole('dialog').getByRole('button', { name: 'Make my copy' }).click();
		await page.locator('[data-fork-status="installing"]').waitFor({ timeout: 6000 }).catch(() => {});
		assert(await page.locator('[data-fork-status="installing"]').count() === 1, `${theme} fork: it says it is installing until the install lands`);
		await page.screenshot({ path: `${OUT}/fork-installing-desktop-1500-${theme}.png` });
		await page.locator('[data-fork-status="done"]').waitFor({ timeout: 10000 }).catch(() => {});
		assert(await page.locator('[data-fork-status="done"]').count() === 1, `${theme} fork: then it says the copy is installed`);
		assert(ctx.log.forks.length === 1 && JSON.stringify(ctx.log.forks[0]) === '{}', `${theme} fork: one POST /me/apps/onboarding/fork with {} (${JSON.stringify(ctx.log.forks)})`);
		await page.screenshot({ path: `${OUT}/fork-done-desktop-1500-${theme}.png` });
		await page.waitForTimeout(600);
		assert(ctx.log.puts.some((x) => x.step === 'own-copy' && x.done && x.via === 'ui'), `${theme} fork: own-copy is ticked (the person pressed it) ${putsWords(ctx.log.puts)}`);
		await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();
		await page.waitForTimeout(800);
		assert(await page.locator('[data-guide="app.fork"]').count() === 0, `${theme} fork: once the copy is theirs, Make my own copy goes away`);
		assert(await page.locator('[data-guide-item="own-copy"] .guide-tick').count() === 1, `${theme} fork: the rail shows own-copy done`);
		assert(errs.length === 0, `${theme} map: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── phone, 390 px: the bottom sheet, folded then open ──
	{
		const ctx = await context(b, { width: 390, height: 844, dark });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		await page.goto(`${BASE}/studio/a/${APP}/start`, { waitUntil: 'domcontentloaded' });
		const sheet = page.locator('[data-guide-rail="sheet"]');
		await sheet.waitFor({ timeout: 60000 });
		await page.waitForTimeout(1500);
		await page.screenshot({ path: `${OUT}/rail-phone-390-${theme}-folded.png` });
		await sheet.locator('button[aria-expanded]').first().click();
		await page.locator('[data-guide-step]').waitFor({ timeout: 20000 });
		await page.waitForTimeout(600);
		await page.screenshot({ path: `${OUT}/rail-phone-390-${theme}.png` });
		const sw = await page.evaluate(() => document.documentElement.scrollWidth);
		assert(sw <= 390, `${theme} phone: no sideways scroll (${sw})`);
		const box = await sheet.boundingBox();
		assert(box && box.width === 390 && Math.round(box.y + box.height) === 844, `${theme} phone: a bottom sheet, full width`);
		// The header's Make my own copy is an icon on a phone; its confirm fits the screen.
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-guide="app.fork"]').first().waitFor({ timeout: 30000 })
			.catch(async (e) => { await page.screenshot({ path: `${OUT}/fail-fork-phone-${theme}.png` }); throw e; });
		await page.locator('[data-guide="app.fork"]').first().click();
		await page.locator('[data-fork-dialog]').waitFor({ timeout: 8000 });
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${OUT}/fork-confirm-phone-390-${theme}.png` });
		const d = await page.getByRole('dialog').boundingBox();
		assert(d && d.x >= 0 && d.x + d.width <= 390, `${theme} phone: the fork confirm fits the screen (${d && Math.round(d.width)} px)`);
		await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
		assert(ctx.log.forks.length === 0, `${theme} phone: Cancel copies nothing`);
		assert(errs.length === 0, `${theme} phone: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
}
await b.close();
assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
console.log(fails.length ? `\n${fails.length} failed` : '\nall passed');
process.exit(fails.length ? 1 : 0);
