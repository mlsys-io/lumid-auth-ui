// The guide against an account with history (2026-12-20 fresh-learner pass, v0.3.7), rendered on FIXTURES ONLY.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5293 VITE_ME_API_BASE=http://localhost:5293 npx vite --port 5293 &
//   node e2e/guide-take-mock.mjs http://localhost:5293
//
// localhost only (any off-host request is aborted); no write reaches a server (PUTs land in this script's copy of the
// account). An "account" here is shared by browser contexts, so a second context is a second browser on the same
// account. What it checks, at 1500 px and 390 px:
//   1. runs made before this take of the guide never tick a step (lumid-started anchors it, written once); a run made
//      after it does; a Skip is kept on the account, so a second browser does not put the learner back on it;
//   2. Show me on "Install this app" rings the guide's own app's install button, never another app's in the
//      Marketplace (and goes to the Marketplace searched for it);
//   3. Show me on "Read the verdict" rings that experiment's verdict on its panel, and never says it isn't there;
//  10. on a phone: the open sheet takes at most half the screen, the "needs fixing" pill is whole, the map's hint says
//      touch gestures, and every header button has a name.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5293';
const OUT = process.env.OUT || '/proj/onboarding-work/ui-preview';
mkdirSync(OUT, { recursive: true });
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const GUIDE_YAML = readFileSync(new URL('../src/lib/guide-fixtures/lumid-101.yaml', import.meta.url), 'utf8');
const APP = 'onboarding';
const OWNER = '4886ae45-8471-4e6d-87a5-b8e8257ad112';
const nowS = () => Math.floor(Date.now() / 1000);
const stamp = (s) => new Date(s * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const runRow = (loop, startedAt, state = 'succeeded') => ({ run_id: `scheduled:${APP}:${loop}:${stamp(startedAt)}`, workflow_slug: `${APP}:${loop}`, kind: 'scheduled', name: loop, app: APP, state, started_at: startedAt, duration_s: 60 });
// An earlier pass on this account: every example ran (and succeeded) yesterday.
const OLD_RUNS = () => ['check_setup', 'solve_case', 'tweet_signal', 'speed_up_polar', 'reaction_mechanism'].map((w, i) => runRow(w, nowS() - 86400 - i * 600));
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
- id: tweet_signal
  title: "2. Turn tweets into a trading signal"
  run: manual
  steps: {python: tweet_signal}
experiments:
- id: evolve_case
  title: Does a house style make better consulting answers?
  dispatch: {loop: solve_case}
  metric: {name: score, higher_is_better: true}
  arms:
  - {id: current, label: As it is}
  - {id: structured, label: Strict structure}
`;
const WF_ROWS = [['check_setup', '0. Check my setup'], ['solve_case', '1. Solve a consulting case'], ['tweet_signal', '2. Turn tweets into a trading signal']]
	.map(([loop, title]) => ({ slug: `${APP}:${loop}`, kind: 'scheduled', app: APP, loop, name: loop, display_name: title, schedule: '@trigger', definition: { name: loop } }));
// evolve_case as the pass saw it: two versions, three results each, no comparison made yet.
const EXP = {
	id: 'evolve_case', title: 'Does a house style make better consulting answers?', loops: ['solve_case'], dispatch: { loop: 'solve_case' },
	metric: { name: 'score', higher_is_better: true }, higher_is_better: true,
	arms: [{ id: 'current', label: 'As it is' }, { id: 'structured', label: 'Strict structure' }],
	variants: { current: { n: 3, mean: 77.07 }, structured: { n: 3, mean: 85.4 } }, n_results: 6, criteria_met: false, comparable: true,
	state_updated_at: new Date(Date.now() - 3600_000).toISOString(),
};
const REPOS = [
	{ owner_sub: 'qr-owner-1', name: 'quant-research', kind: 'agent', display_name: 'Quant Research', summary: 'Backtests trading ideas.', visibility: 'public', updated_at: nowS() - 3600, version: '1.2.0' },
	{ owner_sub: OWNER, name: APP, kind: 'agent', display_name: 'Learn Lumid: your first AI research', summary: 'Run four research loops, then build your own.', visibility: 'public', updated_at: nowS() - 7200, version: '0.3.7' },
];

const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });

/** One lum.id account: saved guide progress (C4), its runs, whether the app is installed, and every PUT made. */
const account = ({ progress = {}, runs = OLD_RUNS(), installed = true, experiments = [] } = {}) => ({ progress: { steps: progress }, runs, installed, experiments, puts: [] });

async function context(b, acct, { width, height, phone = false }) {
	const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
	await ctx.addInitScript(() => {
		try {
			localStorage.setItem('lumid_guide_active_v1', JSON.stringify({ app: 'onboarding', guide: 'lumid-101', open: true }));
			if (localStorage.getItem('lumid_guide_folded_v1') === null) localStorage.setItem('lumid_guide_folded_v1', '0');
		} catch { /* ignore */ }
	});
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
		if (api && req.method() !== 'GET') return route.fulfill(ok({}));
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'newcomer', email: 'newcomer@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === '/api/v1/me/apps') return route.fulfill(ok({ apps: acct.installed ? [{ name: APP, has_manifest: true, has_xpcloud: true, has_user_overrides: false, tenant: true, status: 'ready', ui: { sidebar: { label: 'Learn Lumid', icon: 'graduation-cap' } } }] : [] }));
		if (p === `/api/v1/me/apps/${APP}/files` && u.searchParams.get('path') === 'guide/lumid-101.yaml') return route.fulfill(ok({ path: 'guide/lumid-101.yaml', content: GUIDE_YAML, sha: 'x', source: 'repo', editable: false }));
		if (p === `/api/v1/me/guides/${APP}/lumid-101`) return route.fulfill(ok(acct.progress));
		if (p === '/api/v1/me/runs') return route.fulfill(ok({ runs: acct.runs, count: acct.runs.length, total: acct.runs.length, next_cursor: '', as_of: new Date().toISOString() }));
		if (p === '/api/v1/identity/personal-access-tokens') return route.fulfill(ok({ tokens: [] }));
		if (p === `/api/v1/me/apps/${APP}/config`) return route.fulfill(ok({ app: APP, yaml: SPEC, bytes: SPEC.length, sha: 'spec1' }));
		if (p === '/api/v1/me/workflows') return route.fulfill(ok({ workflows: WF_ROWS, count: WF_ROWS.length, as_of: new Date().toISOString() }));
		if (p === '/api/v1/me/experiments' || p === `/api/v1/me/apps/${APP}/experiments`) return route.fulfill(ok({ experiments: acct.experiments, count: acct.experiments.length }));
		if (p === `/api/v1/me/apps/${APP}/experiments/evolve_case`) return route.fulfill(ok({ ...EXP, series: [] }));
		if (p === '/api/v1/me/cycles') return route.fulfill(ok({ cycles: [], count: 0 }));
		if (p === '/api/v1/me/refs/resolve') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ref: `app:${APP}`, app: APP, owner: OWNER, is_owner: false, clone_url: `https://xp.io/${OWNER}/${APP}.git`, checkout: { kind: 'branch', value: 'main' } }) });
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
// Unfold the guide wherever it is (the rail's section, or the phone's sheet), then open a step's card.
const unfold = async (page) => {
	await page.locator('[data-guide-rail]').first().waitFor({ timeout: 60000 });
	await page.waitForTimeout(500);
	if (await page.locator('[data-guide-rail="chat"][data-folded="1"]').count()) await page.locator('[data-guide-fold]').click();
	if (await page.locator('[data-guide-rail="sheet"][data-open="0"], [data-guide-rail="bar"][data-open="0"]').count()) await page.locator('[data-guide-rail] button[aria-expanded]').first().click();
	await page.locator('[data-guide-step]').waitFor({ timeout: 30000 }).catch(async (e) => {
		await page.screenshot({ path: `${OUT}/take-fail-unfold.png` });
		console.log(await page.evaluate(() => [...document.querySelectorAll('[data-guide-rail]')].map((x) => x.outerHTML.slice(0, 300))));
		throw e;
	});
};
const openStep = async (page, id, chapter) => {
	await unfold(page);
	if (await page.locator(`[data-guide-item="${id}"]`).count() === 0) await page.locator(`[data-guide-chapter="${chapter}"] > button[aria-expanded]`).click();
	await page.locator(`[data-guide-item="${id}"]`).click();
	await page.locator(`[data-guide-step="${id}"]`).waitFor({ timeout: 8000 });
};
const doneCount = async (page) => {
	const l = await page.locator('[data-guide-rail] svg[role="img"][aria-label$="steps done"]').first().getAttribute('aria-label').catch(() => '');
	return Number((l || '').split(' ')[0]);
};

for (const [width, height, phone] of (process.env.ONLY_PHONE ? [[390, 844, true]] : [[1500, 940, false], [390, 844, true]])) {
	const tag = `${width}px`;
	// ── 1. runs from an earlier pass tick nothing; a run of this take does ──
	{
		const acct = account();
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-guide-rail]').first().waitFor({ timeout: 60000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/take-fail-${tag}.png` }); console.log(errs.join(' | ').slice(0, 600)); throw e; });
		await unfold(page);
		await page.waitForTimeout(3000);
		const started = acct.puts.filter((x) => x.step === 'lumid-started' && x.done);
		assert(started.length === 1 && started[0].via === 'auto', `${tag} take: a first start writes lumid-started once (${JSON.stringify(acct.puts.map((x) => x.step))})`);
		const derived = acct.puts.filter((x) => x.done && x.step !== 'lumid-started').map((x) => x.step);
		assert(JSON.stringify(derived) === JSON.stringify(['install']), `${tag} take: only install is derived; yesterday's runs tick nothing (${JSON.stringify(derived)})`);
		assert(await doneCount(page) === 1, `${tag} take: the ring says 1 step done (${await doneCount(page)})`);
		await page.screenshot({ path: `${OUT}/take-${tag}-fresh.png` });
		// A run of this take (started after lumid-started): it ticks Check my setup.
		acct.runs.unshift(runRow('check_setup', nowS() + 2));
		await page.waitForTimeout(2500);
		await page.reload({ waitUntil: 'domcontentloaded' });
		await unfold(page);
		await page.waitForTimeout(3000);
		assert(acct.puts.some((x) => x.step === 'check-setup' && x.done && x.via === 'auto') && await doneCount(page) === 2, `${tag} take: a run made in this take ticks its step (${await doneCount(page)} done)`);
		assert(acct.puts.filter((x) => x.step === 'lumid-started').length === 1, `${tag} take: a reload never writes lumid-started again`);
		assert(!acct.puts.some((x) => ['run-case', 'run-tweets', 'run-polar', 'run-chem', 'read-case-score'].includes(x.step)), `${tag} take: no old run ticked a step`);
		assert(errs.length === 0, `${tag} take: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── 1b. a Skip is kept on the account: a second browser honours it ──
	{
		const acct = account({ progress: { 'read-idea': { done_at: new Date(Date.now() - 60_000).toISOString(), via: 'ui' } }, runs: [runRow('check_setup', nowS() - 30), ...OLD_RUNS()] });
		const one = await context(b, acct, { width, height, phone });
		const page = await one.newPage();
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await unfold(page);
		await page.locator('[data-guide-step="claude-code-machine"]').waitFor({ timeout: 15000 }).catch(() => {});
		assert(await page.locator('[data-guide-step="claude-code-machine"]').count() === 1, `${tag} skip: the Claude Code step is the current one`);
		await page.locator('[data-guide-step="claude-code-machine"] [data-guide-skip]').click();
		await page.waitForTimeout(1200);
		assert(acct.puts.some((x) => x.step === 'lumid-skip-claude-code-machine' && x.done), `${tag} skip: the skip is saved to the account`);
		await one.close();
		// A second browser on the same account (nothing in its localStorage).
		const two = await context(b, acct, { width, height, phone });
		const p2 = await two.newPage();
		await p2.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await unfold(p2);
		await p2.waitForTimeout(2500);
		const cur = await p2.locator('[data-guide-step]').first().getAttribute('data-guide-step');
		assert(cur !== 'claude-code-machine', `${tag} skip: a second browser does not go back to the skipped step (card: ${cur})`);
		if (await p2.locator('[data-guide-item="claude-code-machine"]').count() === 0) await p2.locator('[data-guide-chapter="setup"] > button[aria-expanded]').click();
		assert(await p2.locator('[data-guide-item="claude-code-machine"] [aria-label="Skipped"]').count() === 1, `${tag} skip: the list shows it skipped`);
		await p2.screenshot({ path: `${OUT}/take-${tag}-skip-second-browser.png` });
		await two.close();
	}
	// ── 2. Show me on "Install this app": the guide's own app, never Quant Research's ──
	{
		const acct = account({ installed: false, runs: [], progress: { 'read-idea': { done_at: new Date(Date.now() - 60_000).toISOString(), via: 'ui' } } });
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		// The whole Marketplace: both apps' install buttons on screen.
		await page.goto(`${BASE}/studio/library/marketplace`, { waitUntil: 'domcontentloaded' });
		await page.locator('[data-guide="app.install"][data-guide-app="quant-research"]').waitFor({ timeout: 30000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/take-fail-market-${tag}.png` }); console.log(errs.join(' | ').slice(0, 600)); throw e; });
		await openStep(page, 'install', 'setup');
		await page.locator('[data-guide-step="install"] [data-guide-show]').click();
		const own = '[data-guide="app.install"][data-guide-app="onboarding"]';
		assert(await ringOn(page, own), `${tag} install: Show me rings onboarding's install button`);
		assert(!(await ringOn(page, '[data-guide="app.install"][data-guide-app="quant-research"]')), `${tag} install: …not Quant Research's`);
		await page.screenshot({ path: `${OUT}/take-${tag}-showme-install.png` });
		await page.keyboard.press('Escape'); await page.waitForTimeout(300);
		// From elsewhere (Studio home): the Marketplace, searched for the app, and its button rung.
		await page.goto(`${BASE}/studio`, { waitUntil: 'domcontentloaded' });
		await openStep(page, 'install', 'setup');
		await page.locator('[data-guide-step="install"] [data-guide-show]').click();
		await page.waitForURL(/\/studio\/library\/marketplace\?q=onboarding/, { timeout: 10000 }).catch(() => {});
		assert(page.url().includes('/studio/library/marketplace?q=onboarding'), `${tag} install: Show me goes to the Marketplace searched for the app (${page.url().replace(BASE, '')})`);
		assert(await ringOn(page, own) && await page.locator('[data-guide="app.install"][data-guide-app="quant-research"]').count() === 0, `${tag} install: only its card is listed, and it is rung`);
		assert(errs.length === 0, `${tag} install: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── 3. Show me on "Read the verdict": evolve_case's verdict on its panel ──
	{
		const acct = account({ runs: [], experiments: [EXP], progress: { 'read-idea': { done_at: new Date(Date.now() - 60_000).toISOString(), via: 'ui' } } });
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await openStep(page, 'read-verdict', 'evolve');
		await page.locator('[data-guide-step="read-verdict"] [data-guide-show]').click();
		const verdict = '[data-guide="experiments.verdict"][data-guide-experiment="evolve_case"]';
		const rung = await ringOn(page, verdict);
		assert(rung && await page.locator('[data-guide-missing]').count() === 0, `${tag} verdict: Show me opens evolve_case and rings its verdict, never "isn't on this page"`);
		await page.screenshot({ path: `${OUT}/take-${tag}-showme-verdict.png` });
		await page.keyboard.press('Escape'); await page.waitForTimeout(300);
		// Already on it (the panel open): Show me rings it in place.
		const before = page.url();
		await openStep(page, 'read-verdict', 'evolve');
		await page.locator('[data-guide-step="read-verdict"] [data-guide-show]').click();
		assert(await ringOn(page, verdict) && await page.locator('[data-guide-missing]').count() === 0, `${tag} verdict: on the open panel it rings it again (${before.replace(BASE, '')} → ${page.url().replace(BASE, '')})`);
		await page.keyboard.press('Escape');
		assert(errs.length === 0, `${tag} verdict: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// ── 10. the phone ──
	if (phone) {
		const acct = account({ runs: [runRow('tweet_signal', nowS() - 600, 'failed'), runRow('check_setup', nowS() - 900)], progress: { 'read-idea': { done_at: new Date(Date.now() - 60_000).toISOString(), via: 'ui' } } });
		const ctx = await context(b, acct, { width, height, phone });
		const page = await ctx.newPage();
		const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
		await page.goto(`${BASE}/studio/apps/${APP}`, { waitUntil: 'domcontentloaded' });
		await unfold(page);
		await page.waitForTimeout(1200);
		const sheet = await page.locator('[data-guide-rail="sheet"]').boundingBox();
		assert(!!sheet && sheet.height <= height * 0.5 + 1, `${tag} phone: the open sheet takes at most half the screen (${sheet && Math.round(sheet.height)} of ${height} px)`);
		await page.screenshot({ path: `${OUT}/take-${tag}-sheet.png` });
		await page.locator('[data-guide-sheet-fold]').click();
		await page.waitForTimeout(600);
		const pill = page.locator('[data-needs-fixing]');
		await pill.waitFor({ timeout: 20000 }).catch(() => {});
		const pb = await pill.boundingBox().catch(() => null);
		assert(!!pb && pb.x >= 0 && pb.x + pb.width <= width, `${tag} phone: the "needs fixing" pill is whole on screen (${pb && Math.round(pb.x + pb.width)})`);
		assert((await page.evaluate(() => document.documentElement.scrollWidth)) <= width, `${tag} phone: no sideways scroll`);
		const hint = await page.locator('[data-map-hint]').innerText().catch(() => '');
		assert(!hint || (!/right-drag|click/.test(hint) && /pinch/.test(hint)), `${tag} phone: the map's hint says touch gestures (${hint || 'no hint drawn'})`);
		const unnamed = await page.evaluate(() => [...document.querySelectorAll('header button, header a[href]')]
			.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
			.filter((el) => !(el.getAttribute('aria-label') || '').trim() && !(el.textContent || '').trim() && !(el.getAttribute('title') || '').trim())
			.map((el) => el.outerHTML.slice(0, 120)));
		assert(unnamed.length === 0, `${tag} phone: every header button has a name (${JSON.stringify(unnamed)})`);
		await page.screenshot({ path: `${OUT}/take-${tag}-map.png` });
		assert(errs.length === 0, `${tag} phone: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
}
await b.close();
assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
console.log(fails.length ? `\n${fails.length} failed` : '\nall passed');
process.exit(fails.length ? 1 : 0);
