// A workflow that is switched on and will not run says so, rendered on FIXTURES ONLY.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5297 VITE_ME_API_BASE=http://localhost:5297 npx vite --port 5297 &
//   OUT=/tmp/shots node e2e/schedule-problem-mock.mjs http://localhost:5297
//
// localhost only; no write reaches a server.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5297';
const OUT = process.env.OUT || '/tmp/schedule-problem';
mkdirSync(OUT, { recursive: true });
const fails = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const APP = 'workspace';
const now = Math.floor(Date.now() / 1000);
const WHY = "commands/bugs.py import failed — ModuleNotFoundError: No module named 'sdk'";
const row = (name, extra = {}) => ({ slug: `${APP}:${name}`, kind: 'scheduled', app: APP, name, trigger: '0 14 * * *', enabled: true, tenant: true,
	last_run_ts: now - 7200, last_run_ok: true, ...extra });
const ROWS = [
	row('bugs', { schedule_problem: 'rejected', schedule_problem_reason: WHY }),
	row('speed', { next_run_ts: now + 3600 }),
	row('infra', { schedule_problem: 'stopped', schedule_problem_reason: 'HTTP 500 from the status page' }),
	row('uiux', { enabled: false, schedule_problem: 'rejected', schedule_problem_reason: WHY }),
];
const SPEC = `title: Workspace\nworkflows:\n${ROWS.map((r) => `- id: ${r.name}\n  title: "${r.name}"\n  run: "0 14 * * *"\n  steps: {python: ${r.name}}\n`).join('')}`;
const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });

const b = await launchBrowser(chromium);
async function page(width) {
	const ctx = await b.newContext({ viewport: { width, height: 900 } });
	await ctx.addInitScript(() => {
		try { localStorage.setItem('studio_ws_chat_open', '0'); } catch { /* ignore */ }
	});
	await ctx.route('**/*', async (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname);
		if (u.hostname !== 'localhost') return route.abort();
		if (p.startsWith('/api/') && req.method() !== 'GET') return route.fulfill(ok({}));
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'tester', email: 'tester@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === '/api/v1/me/apps') return route.fulfill(ok({ apps: [{ name: APP, has_manifest: true, has_xpcloud: true, has_user_overrides: false, status: 'ready', tenant: true }] }));
		if (p === `/api/v1/me/apps/${APP}/config`) return route.fulfill(ok({ app: APP, yaml: SPEC, bytes: SPEC.length, sha: 's1' }));
		if (p === '/api/v1/me/workflows') return route.fulfill(ok({ workflows: ROWS, count: ROWS.length, as_of: new Date().toISOString() }));
		if (p === '/api/v1/me/cycles') return route.fulfill(ok({ cycles: [], count: 0 }));
		if (p === '/api/v1/me/runs') return route.fulfill(ok({ runs: [], count: 0, total: 0, next_cursor: '', as_of: new Date().toISOString() }));
		if (p.endsWith('/experiments')) return route.fulfill(ok({ experiments: [], count: 0 }));
		if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":404,"message":"fixture: not mocked"}' });
		return route.continue();
	});
	return ctx.newPage();
}
async function look(loop, width = 1500) {
	const p = await page(width);
	await p.goto(`${BASE}/studio/apps/${APP}/w/${loop}`, { waitUntil: 'domcontentloaded' });
	await p.locator('[data-run-menu], [data-guide="workflow.run"]').first().waitFor({ timeout: 45000 });
	await p.waitForTimeout(1200);
	await p.screenshot({ path: `${OUT}/${loop}-${width}.png` });
	const alert = p.locator('[role="alert"][data-schedule-problem]');
	const text = (await alert.count()) ? await alert.first().innerText() : '';
	const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
	return { p, text, wide };
}
try {
	const bugs = await look('bugs');
	assert(bugs.text.includes('Not scheduled') && bugs.text.includes("No module named 'sdk'"), 'a refused workflow says it is not scheduled, and why');
	const off = await bugs.p.getByText("isn't running", { exact: true }).count();
	assert(off === 2, `Needs you names exactly the two that won't run (${off})`);
	await bugs.p.getByText('List', { exact: true }).first().click();
	await bugs.p.waitForTimeout(800);
	await bugs.p.screenshot({ path: `${OUT}/list.png` });
	assert(await bugs.p.getByText(/^Not scheduled: /).count() >= 1, 'the list view says it too');
	const [stopped, fine, paused, phone] = await Promise.all([look('infra'), look('speed'), look('uiux'), look('bugs', 390)]);
	assert(stopped.text.includes('Stopped') && stopped.text.includes('resume'), 'a stopped one says how to put it back');
	assert(!fine.text, 'a healthy one says nothing');
	assert(!paused.text, 'a paused one is not a problem');
	assert(phone.text.includes('Not scheduled') && phone.wide <= 0, `readable on a phone, no sideways scroll (${phone.wide}px)`);
} finally { await b.close(); }
console.log(fails.length ? `${fails.length} failed` : 'all passed');
process.exit(fails.length ? 1 : 0);
