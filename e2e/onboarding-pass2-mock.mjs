// The second fresh-user pass of the onboarding guide (2026-12-21, v0.3.8), rendered on FIXTURES ONLY.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5397 VITE_ME_API_BASE=http://localhost:5397 npx vite --port 5397 &
//   node e2e/onboarding-pass2-mock.mjs http://localhost:5397
//
// localhost only (any off-host request is aborted); no write reaches a server (every POST/PUT lands in this script's
// copy of the account). What it checks, at 1500 px and 390 px:
//   1. a sync report that is only the person's own save seen too early never shows the red "conflict": the badge asks
//      the sync again once (POST …/git/sync, drop_local false) and settles; a real conflict is shown, and after a
//      reload too (the badge reads GET …/git as the page opens);
//   2. an app installed again: its workflow's latest run and its experiment's runs count only runs since `installed_at`;
//      the earlier copy's runs are folded under "N runs from before you installed it again";
//   3. the experiment panel never says "None of its versions has run yet" beside its own runs;
//   4. the step being read is kept over a reload; /onboard and /studio say Resume for an account with saved progress
//      in a browser with no guide running; one Esc closes only the Show me note over the step editor;
//   5. Show me on "Install this app", with the app installed, rings its card's "Added · Open";
//   6. on a phone: with the guide's sheet open the map frames its dots above it, and the header's Claude Code icon is a
//      40 px touch target.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';
import { LUMID_101_YAML } from '../src/lib/guide-fixture.ts';

const BASE = process.argv[2] || 'http://localhost:5397';
const OUT = process.env.OUT || '/tmp/onboarding-pass2-preview';
mkdirSync(OUT, { recursive: true });
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const APP = 'onboarding';
const OWNER = '4886ae45-8471-4e6d-87a5-b8e8257ad112';
const SHA = 'e4cf30b3bf481ebe52da84ec8ccd616143b9c1b9';
// The guide, with its "iterate" step swapped for the step whose note sat over the step editor (shot 55).
const GUIDE_YAML = LUMID_101_YAML.replace(/  - id: iterate\n(    .*\n)+?(?=  - id: run-experiment)/, `  - id: edit-steps
    say: "Press the pencil on Solve a consulting case: Steps lists its four stages in run order."
    show: {target: workflow.steps, workflow: solve_case}
    done_when: {manual: true}
    then: "Steps run top to bottom."
    cli: "(ask Claude Code) explain the four stages"
`);
if (!GUIDE_YAML.includes('id: edit-steps')) throw new Error('the guide fixture changed shape: the edit-steps patch did not apply');

const nowS = () => Math.floor(Date.now() / 1000);
const stamp = (s) => new Date(s * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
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
    - {id: observe, python: case_observe}
    - {id: hypothesize, python: case_hypothesize}
    - {id: act, python: case_act}
    - {id: analyze, module: grade_case}
  feedback:
  - step: analyze
    metrics:
    - {name: score, better: higher}
experiments:
- id: evolve_case
  title: Does a house style make better consulting answers?
  dispatch: {loop: solve_case}
  metric: {name: score, higher_is_better: true}
  arms:
  - {id: current, label: As it is}
  - {id: structured, label: Strict structure}
`;
// evolve_case as the list reads it before its summary counts anything (shot 68).
const EXP = {
	id: 'evolve_case', title: 'Does a house style make better consulting answers?', loops: ['solve_case'], dispatch: { loop: 'solve_case' },
	metric: { name: 'score', higher_is_better: true }, higher_is_better: true,
	arms: [{ id: 'current', label: 'As it is' }, { id: 'structured', label: 'Strict structure' }],
	variants: {}, n_results: 0, criteria_met: false,
};
const REPOS = [{ owner_sub: OWNER, name: APP, kind: 'agent', display_name: 'Learn Lumid: your first AI research', summary: 'Run four research loops, then build your own.', visibility: 'public', updated_at: nowS() - 7200, version: '0.3.8' }];
const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });
const DONE = (ago = 60) => ({ done_at: new Date(Date.now() - ago * 1000).toISOString(), via: 'ui' });

/** One lum.id account. `git` is what GET /me/apps/onboarding/git answers (a function of how many syncs were asked). */
const account = (o = {}) => ({
	progress: { steps: o.progress ?? { 'read-idea': DONE() } }, installedAt: o.installedAt ?? null, cycles: o.cycles ?? {}, experiments: o.experiments ?? [],
	git: o.git ?? null, isOwner: o.isOwner ?? false, puts: [], posts: [], syncs: 0, commitReads: 0,
});

async function context(b, acct, { width, height, phone = false, active = true }) {
	const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
	await ctx.addInitScript((on) => {
		try {
			if (on && sessionStorage.getItem('pass2-seeded') === null) {
				localStorage.setItem('lumid_guide_active_v1', JSON.stringify({ app: 'onboarding', guide: 'lumid-101', open: true }));
				if (localStorage.getItem('lumid_guide_folded_v1') === null) localStorage.setItem('lumid_guide_folded_v1', '0');
				sessionStorage.setItem('pass2-seeded', '1');
			}
		} catch { /* ignore */ }
	}, active);
	await ctx.route('**/*', async (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname);
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
		const api = p.startsWith('/api/');
		if (api && req.method() === 'PUT' && p.startsWith(`/api/v1/me/guides/${APP}/lumid-101/steps/`)) {
			const step = p.split('/').pop(); const body = req.postDataJSON() || {};
			acct.puts.push({ step, ...body });
			if (body.done) acct.progress.steps[step] ??= { done_at: new Date().toISOString(), via: body.via || 'ui' }; else delete acct.progress.steps[step];
			return route.fulfill(ok(acct.progress));
		}
		if (api && req.method() === 'POST' && p === `/api/v1/me/apps/${APP}/git/sync`) {
			acct.syncs++; acct.posts.push({ p, body: req.postDataJSON() });
			return route.fulfill(ok({ queued: true, intent_id: `sync-${acct.syncs}` }));
		}
		if (api && req.method() !== 'GET') { acct.posts.push({ p }); return route.fulfill(ok({})); }
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'newcomer', email: 'newcomer@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === '/api/v1/me/apps') return route.fulfill(ok({ apps: [{ name: APP, has_manifest: true, has_xpcloud: true, has_user_overrides: false, tenant: true, status: 'ready', ...(acct.installedAt ? { installed_at: acct.installedAt } : {}), ui: { sidebar: { label: 'Learn Lumid', icon: 'graduation-cap' } } }] }));
		if (p === `/api/v1/me/apps/${APP}/files` && u.searchParams.get('path') === 'guide/lumid-101.yaml') return route.fulfill(ok({ path: 'guide/lumid-101.yaml', content: GUIDE_YAML, sha: 'x', source: 'repo', editable: false }));
		if (p === `/api/v1/me/guides/${APP}/lumid-101`) return route.fulfill(ok(acct.progress));
		if (p === '/api/v1/me/runs') return route.fulfill(ok({ runs: [], count: 0, total: 0, next_cursor: '', as_of: new Date().toISOString() }));
		if (p === '/api/v1/identity/personal-access-tokens') return route.fulfill(ok({ tokens: [] }));
		if (p === `/api/v1/me/apps/${APP}/config`) return route.fulfill(ok({ app: APP, yaml: SPEC, bytes: SPEC.length, sha: 'spec1' }));
		if (p === '/api/v1/me/workflows') {
			const rows = [['check_setup', '0. Check my setup'], ['solve_case', '1. Solve a consulting case']].map(([loop, title]) => ({ slug: `${APP}:${loop}`, kind: 'scheduled', app: APP, loop, name: loop, display_name: title, schedule: '@trigger', definition: { name: loop } }));
			return route.fulfill(ok({ workflows: rows, count: rows.length, as_of: new Date().toISOString() }));
		}
		if (p === '/api/v1/me/experiments' || p === `/api/v1/me/apps/${APP}/experiments`) return route.fulfill(ok({ experiments: acct.experiments, count: acct.experiments.length }));
		if (p === `/api/v1/me/apps/${APP}/experiments/evolve_case`) return route.fulfill(ok({ ...EXP, series: [] }));
		if (p === '/api/v1/me/cycles') { const c = acct.cycles[u.searchParams.get('loop') || ''] ?? []; return route.fulfill(ok({ cycles: c, count: c.length })); }
		if (p === `/api/v1/me/apps/${APP}/git`) {
			const g = typeof acct.git === 'function' ? acct.git(acct) : acct.git;
			return g ? route.fulfill(ok(g)) : route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":1404,"message":"no git head recorded"}' });
		}
		if (p.startsWith(`/api/v1/me/apps/${APP}/repo/commits/`)) { acct.commitReads++; return route.fulfill(ok({ sha: SHA, subject: 'Add a version', files: [{ path: 'experiments/evolve_case.yaml', status: 'modified' }] })); }
		if (p === '/api/v1/me/refs/resolve') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ref: `app:${APP}`, app: APP, owner: acct.isOwner ? 'u-1' : OWNER, is_owner: acct.isOwner, clone_url: `https://xp.io/${OWNER}/${APP}.git`, checkout: { kind: 'branch', value: 'main' } }) });
		if (p === '/api/v1/repos') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ repos: u.searchParams.get('kind') === 'agent' ? REPOS : [] }) });
		if (p === '/api/v1/skills/catalog') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cards: [] }) });
		if (p === '/api/v1/me/runs/stream') return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': nothing yet\n\n' });
		if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":404,"message":"fixture: not mocked"}' });
		return route.continue();
	});
	return ctx;
}

const b = await launchBrowser(chromium);
const ringOn = async (page, sel) => {
	await page.locator('[data-guide-spotlight]').waitFor({ timeout: 10000 }).catch(() => {});
	await page.waitForTimeout(1100);
	const r = await page.locator('.guide-spot').boundingBox().catch(() => null);
	const t = await page.locator(sel).first().boundingBox().catch(() => null);
	return !!r && !!t && Math.abs(r.x + r.width / 2 - (t.x + t.width / 2)) < 4 && Math.abs(r.y + r.height / 2 - (t.y + t.height / 2)) < 4;
};
const unfold = async (page) => {
	await page.locator('[data-guide-rail]').first().waitFor({ timeout: 60000 });
	await page.waitForTimeout(500);
	if (await page.locator('[data-guide-rail="chat"][data-folded="1"]').count()) await page.locator('[data-guide-fold]').click();
	if (await page.locator('[data-guide-rail="sheet"][data-open="0"], [data-guide-rail="bar"][data-open="0"]').count()) await page.locator('[data-guide-rail] button[aria-expanded]').first().click();
	await page.locator('[data-guide-step]').waitFor({ timeout: 30000 });
};
const openStep = async (page, id, chapter) => {
	await unfold(page);
	if (await page.locator(`[data-guide-item="${id}"]`).count() === 0) await page.locator(`[data-guide-chapter="${chapter}"] > button[aria-expanded]`).click();
	await page.locator(`[data-guide-item="${id}"]`).click();
	await page.locator(`[data-guide-step="${id}"]`).waitFor({ timeout: 8000 });
};
const pageErrors = (page) => { const errs = []; page.on('pageerror', (e) => errs.push(String(e))); return errs; };

for (const [width, height, phone] of (process.env.ONLY_PHONE ? [[390, 844, true]] : [[1500, 940, false], [390, 844, true]])) {
	const tag = `${width}px`;
	// ── 1. the conflict chip: an echo of the person's own save is asked again, a real one is shown ──
	{
		const head = { app: APP, ref: 'refs/heads/main', sha: SHA, tag: null, published: false, pushed_at: new Date(Date.now() - 5000).toISOString(), client: 'studio' };
		// The live report of 10:49:47: only the file the save had just committed, no commits of its own.
		const echo = { ...head, sync: 'conflict', conflict: { error: 'install has uncommitted changes to tracked files', local_commits: [], conflict_files: [], local_files: ['experiments/evolve_case.yaml'] } };
		const acct = account({ isOwner: true, git: (a) => (a.syncs === 0 ? echo : { ...head, sync: 'synced' }) });
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = pageErrors(page);
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-app-git]').first().waitFor({ timeout: 60000 });
		let sawConflict = false;
		for (let i = 0; i < 16; i++) {
			if (await page.locator('[data-testid="git-conflict-chip"]').count()) sawConflict = true;
			if (acct.syncs > 0 && await page.locator('[data-git-sync]').count() === 0) break;
			await page.waitForTimeout(700);
		}
		assert(!sawConflict, `${tag} conflict: the save's own echo never shows the red conflict chip`);
		assert(acct.syncs === 1 && acct.posts.some((x) => x.p.endsWith('/git/sync') && x.body?.drop_local === false), `${tag} conflict: the sync is asked again once, never forced (${JSON.stringify(acct.posts)})`);
		assert(await page.locator('[data-git-sync]').count() === 0, `${tag} conflict: it settles as synced, no chip`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-echo-settled.png` });
		// A real conflict (a commit made on the installed copy) is shown, and is still there after a reload.
		acct.git = { ...head, sync: 'conflict', conflict: { error: 'diverged', local_commits: [{ sha: 'abc1234', subject: 'edited in Studio' }], conflict_files: [], local_files: ['workflows/my_case.yaml'] } };
		await page.reload({ waitUntil: 'domcontentloaded' });
		const chip = page.locator('[data-testid="git-conflict-chip"]');
		await chip.waitFor({ timeout: 20000 }).catch(() => {});
		assert(await chip.count() === 1, `${tag} conflict: a real conflict is drawn after a reload (the badge reads the head as the page opens)`);
		const title = await chip.getAttribute('title').catch(() => '');
		assert(/1 change made in Studio that git doesn't have/.test(title || ''), `${tag} conflict: its words say what differs (${(title || '').split('\n')[0]})`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-real-conflict.png` });
		assert(errs.length === 0, `${tag} conflict: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── 2 and 3. installed again: only this install's runs are the workflow's and the experiment's ──
	{
		const installed = nowS() - 3600;
		const acct = account({
			installedAt: new Date(installed * 1000).toISOString(),
			experiments: [EXP],
			cycles: { solve_case: [
				{ ts: stamp(nowS() - 600), ok: true, branch_label: 'structured', key_metric: { name: 'score', value: 81.2 } },
				{ ts: stamp(nowS() - 900), ok: true, branch_label: 'current', key_metric: { name: 'score', value: 75 } },
				// The deleted copy's runs, yesterday: "Score 10" was read as this workflow's latest (2026-12-21 pass).
				{ ts: stamp(installed - 86400), ok: true, branch_label: 'current', key_metric: { name: 'score', value: 10 } },
			] },
		});
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = pageErrors(page);
		await page.goto(`${BASE}/studio/apps/${APP}?wf=solve_case`, { waitUntil: 'domcontentloaded' });
		// A phone's open guide sheet covers the panel: fold it (the folded line stays).
		if (phone) { await page.locator('[data-guide-rail="sheet"]').waitFor({ timeout: 60000 }); if (await page.locator('[data-guide-rail="sheet"][data-open="1"]').count()) await page.locator('[data-guide-sheet-fold]').click(); }
		const latest = page.getByText(/Latest run/).first();
		await latest.waitFor({ timeout: 60000 }).catch(async () => { await page.screenshot({ path: `${OUT}/pass2-${tag}-fail-history.png` }); });
		const line = await latest.innerText().catch(() => '');
		assert(/Score 81\.2/.test(line) && !/Score 10\b/.test(line), `${tag} history: the workflow's latest run is this install's (${line.trim()})`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-history-workflow.png` });
		await page.goto(`${BASE}/studio/apps/${APP}?exp=evolve_case`, { waitUntil: 'domcontentloaded' });
		const runs = page.locator('[data-exp-runs]');
		await runs.first().waitFor({ timeout: 60000 }).catch(async () => { await page.screenshot({ path: `${OUT}/pass2-${tag}-fail-exp.png` }); });
		await page.locator('[data-exp-runs] [data-run-box]').first().waitFor({ timeout: 20000 }).catch(() => {});
		const head = await runs.first().locator('h3').innerText().catch(() => '');
		assert(/Its runs · 2/i.test(head), `${tag} history: the experiment's runs are this install's two (${head.trim()})`);
		const fold = page.locator('[data-exp-runs] [data-earlier-runs]');
		assert(await fold.getAttribute('data-earlier-runs').catch(() => '') === '1' && /1 run from before you installed it again/.test(await fold.innerText().catch(() => '')), `${tag} history: yesterday's run is folded under "1 run from before you installed it again"`);
		assert(await page.locator('[data-run-earlier]').count() === 0, `${tag} history: folded until asked for`);
		await fold.locator('button').click();
		assert(await page.locator('[data-run-earlier]').count() === 1, `${tag} history: …and still reachable`);
		const panel = await page.locator('[role="dialog"][aria-label^="Experiment"]').first().innerText().catch(() => '');
		assert(!/None of its versions has run yet/.test(panel), `${tag} experiment: never "None of its versions has run yet" beside its runs`);
		assert(!/hasn't counted these runs|its summary/.test(panel), `${tag} experiment: no "its summary hasn't counted these runs"`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-history-experiment.png` });
		assert(errs.length === 0, `${tag} history: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── 4. the guide: the step read is kept; Resume from the account; one Esc closes one layer ──
	{
		const acct = account({ progress: { 'read-idea': DONE(), install: DONE() } });
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = pageErrors(page);
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await openStep(page, 'install', 'setup');
		await page.reload({ waitUntil: 'domcontentloaded' });
		await unfold(page);
		await page.waitForTimeout(1500);
		const shown = await page.locator('[data-guide-step]').first().getAttribute('data-guide-step');
		assert(shown === 'install', `${tag} guide: the step being read is kept over a reload (${shown})`);
		// Show me over the step editor, then Esc: the note goes, the editor stays.
		await openStep(page, 'edit-steps', 'evolve');
		await page.locator('[data-guide-step="edit-steps"] [data-guide-show]').click();
		await page.locator('[data-guide-note]').waitFor({ timeout: 15000 }).catch(() => {});
		const editor = page.locator('[role="dialog"][aria-label*="Edit"], [data-workflow-sheet]');
		const before = await page.locator('[data-guide-note]').count();
		const editorBefore = await editor.count();
		await page.keyboard.press('Escape');
		await page.waitForTimeout(600);
		assert(before === 1 && editorBefore > 0, `${tag} guide: Show me rang a step in the open editor (note ${before}, editor ${editorBefore})`);
		assert(await page.locator('[data-guide-note]').count() === 0 && await editor.count() === editorBefore, `${tag} guide: one Esc closes the note only, the editor stays open`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-esc.png` });
		await page.keyboard.press('Escape');
		await page.waitForTimeout(600);
		assert(await editor.count() < editorBefore || editorBefore === 0, `${tag} guide: a second Esc closes the editor`);
		assert(errs.length === 0, `${tag} guide: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
		// A second browser (no guide running in it) on the same account.
		const two = await context(b, acct, { width, height, phone, active: false });
		const p2 = await two.newPage();
		const errs2 = pageErrors(p2);
		await p2.goto(`${BASE}/onboard`, { waitUntil: 'domcontentloaded' });
		const card = p2.locator('[data-domain="learn"]');
		await card.waitFor({ timeout: 60000 });
		await p2.waitForTimeout(1500);
		assert(/Resume guide/.test(await card.innerText()), `${tag} resume: /onboard says Resume guide from the account's saved progress`);
		assert(await p2.evaluate(() => document.documentElement.dataset.surface) === 'studio', `${tag} resume: /onboard is drawn in Studio's look`);
		await p2.screenshot({ path: `${OUT}/pass2-${tag}-onboard.png` });
		await p2.goto(`${BASE}/studio`, { waitUntil: 'domcontentloaded' });
		const resume = p2.locator('[data-guide="guide.resume"]');
		await resume.first().waitFor({ timeout: 30000 }).catch(() => {});
		assert(await resume.count() > 0, `${tag} resume: /studio offers the guide's Resume button`);
		assert(errs2.length === 0, `${tag} resume: no page errors ${errs2.join(' | ').slice(0, 300)}`);
		await two.close();
	}
	// ── 5. Show me on Install, the app installed: its card's "Added · Open" is rung ──
	{
		const acct = account();
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = pageErrors(page);
		await page.goto(`${BASE}/studio/library/marketplace?q=${APP}`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-guide="app.install"][data-guide-app="onboarding"]').first().waitFor({ timeout: 60000 }).catch(() => {});
		await openStep(page, 'install', 'setup');
		await page.locator('[data-guide-step="install"] [data-guide-show]').click();
		assert(await ringOn(page, '[data-guide="app.install"][data-guide-app="onboarding"]') && await page.locator('[data-guide-missing]').count() === 0, `${tag} install: Show me rings the installed app's card, never "isn't on this page"`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-install-installed.png` });
		assert(errs.length === 0, `${tag} install: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── 6. the phone: the map frames above the open sheet; a 40 px Claude Code icon ──
	if (phone) {
		const acct = account();
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = pageErrors(page);
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await unfold(page);
		await page.locator('[data-kind]').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(3500);
		const top = (await page.locator('[data-guide-rail="sheet"]').boundingBox())?.y ?? height;
		const dots = await page.locator('[data-kind]').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { y: r.top + r.height / 2, h: r.height, o: Number(getComputedStyle(el).opacity) }; }).filter((d) => d.h > 0 && d.o > 0.05));
		const under = dots.filter((d) => d.y > top);
		assert(dots.length > 0 && under.length === 0, `${tag} phone: every dot of the map is above the open sheet (${under.length} of ${dots.length} under it, sheet at ${Math.round(top)} px)`);
		await page.screenshot({ path: `${OUT}/pass2-${tag}-map-over-sheet.png` });
		await page.locator('[data-guide-sheet-fold]').click();
		await page.waitForTimeout(600);
		const cc = await page.locator('[data-app-git] [data-testid="claude-code-button"]').first().boundingBox().catch(() => null);
		assert(!!cc && cc.width >= 40 && cc.height >= 40, `${tag} phone: the header's Claude Code icon is a 40 px target (${cc && `${Math.round(cc.width)}×${Math.round(cc.height)}`})`);
		assert((await page.evaluate(() => document.documentElement.scrollWidth)) <= width, `${tag} phone: no sideways scroll`);
		assert(errs.length === 0, `${tag} phone: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
}
await b.close();
assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
console.log(fails.length ? `\n${fails.length} failed` : '\nall passed');
process.exit(fails.length ? 1 : 0);
