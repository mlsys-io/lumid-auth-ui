// New app from a template a published app offers, on FIXTURES ONLY.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5397 VITE_ME_API_BASE=http://localhost:5397 npx vite --port 5397 &
//   node e2e/new-app-template-mock.mjs http://localhost:5397
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5397';
const OUT = process.env.OUT || '/tmp/new-app-template-preview';
mkdirSync(OUT, { recursive: true });
const fails = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };
const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });
const TEMPLATES = [
	{ app: 'lumid', owner: '', key: 'lumid/workspace', private_repo: true, id: 'workspace', title: 'Workspace', about: 'Keep track of your Claude Code sessions.', fields: [{ name: 'title', label: 'Name', default: 'Workspace' }] },
	{ app: 'mlsys-research', owner: 'o1', id: 'serving-lab', title: 'Serving lab', about: 'A small serving lab.', fields: [{ name: 'title', label: 'Name', default: 'My Serving Lab' }, { name: 'services.gpu_run.setup.site', label: 'Where real GPU runs happen', default: 'office', choices: ['office', 'home'] }] },
];

async function open(b, { width = 1280, dark = false, templates = 'ok', taken = [], publish = 'i2' } = {}) {
	const ctx = await b.newContext({ viewport: { width, height: 900 }, colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce' });
	const st = { posts: [], errors: [] };
	await ctx.addInitScript((isDark) => { if (isDark) { const on = () => document.documentElement?.classList.add('dark'); on(); document.addEventListener('DOMContentLoaded', on); setInterval(on, 100); } }, dark);
	await ctx.route('**/*', async (route) => {
		const u = new URL(route.request().url());
		if (u.hostname !== 'localhost') return route.abort();
		if (!u.pathname.startsWith('/api/')) return route.continue();
		const p = u.pathname;
		if (p.endsWith('/me/app-templates')) return templates === 'ok' ? route.fulfill(ok({ templates: TEMPLATES })) : route.fulfill({ status: 503, body: '' });
		if (p.endsWith('/me/apps/new')) { st.posts.push(route.request().postDataJSON()); return route.fulfill(ok({ intent_id: 'i1', app: st.posts.at(-1).name })); }
		if (p.endsWith('/publish')) { st.posts.push({ publish: p.split('/').at(-2), ...route.request().postDataJSON() }); return route.fulfill(ok({ intent_id: publish })); }
		if (/\/intents\//.test(p)) return route.fulfill(ok({ intent_id: p.split('/').pop(), status: 'completed', result: p.endsWith('/bad') ? { ok: false, error: 'xp.io did not answer' } : { ok: true } }));
		if (p.endsWith('/me/apps')) return route.fulfill(ok({ apps: taken.map((name) => ({ name, status: 'ready' })) }));
		if (/\/(user|me|session|userinfo)$/.test(p)) return route.fulfill(ok({ id: 1, sub: 'u1', email: 'a@example.com', name: 'A', username: 'a', role: 'user' }));
		return route.fulfill(ok({}));
	});
	const page = await ctx.newPage();
	page.on('pageerror', (e) => st.errors.push(e.message));
	await page.goto(`${BASE}/studio/apps/new`, { waitUntil: 'domcontentloaded' });
	await page.getByRole('heading', { name: 'New app' }).first().waitFor({ timeout: 30000 });
	return { ctx, page, st };
}

const b = await launchBrowser(chromium);
try {
	{
		const { ctx, page, st } = await open(b);
		const group = page.getByRole('radiogroup', { name: 'Start from' });
		await group.waitFor();
		assert((await group.getByRole('radio').count()) === 3, 'an empty app and both templates are offered');
		assert((await group.getByRole('radio', { name: /Empty app/ }).getAttribute('aria-checked')) === 'true', 'an empty app is chosen at first');
		await group.getByRole('radio', { name: /Workspace/ }).click();
		const name = page.locator('[data-tpl-field=title]');
		assert((await name.inputValue()) === 'Workspace', 'the name is filled in');
		assert(JSON.stringify(await group.getByRole('radio').evaluateAll((r) => r.map((x) => x.getAttribute('aria-checked')))) === '["false","true","false"]', 'only the chosen card is marked');
		await page.waitForTimeout(400); // the cards fade
		assert((await page.locator('[data-tpl-id]').innerText()).includes('workspace'), 'the id is shown');
		await page.screenshot({ path: `${OUT}/desktop.png` });
		await page.locator('[data-tpl-create]').click();
		await page.waitForURL(/\/studio\/apps\/workspace/, { timeout: 15000, waitUntil: 'commit' });
		assert(JSON.stringify(st.posts) === JSON.stringify([{ name: 'workspace', title: 'Workspace', template: { app: 'lumid', id: 'workspace' }, fields: { title: 'Workspace' } }, { publish: 'workspace', visibility: 'private' }]), `the app is made, then its private repository: ${JSON.stringify(st.posts)}`);
		await ctx.close();
	}
	{
		const { ctx, page } = await open(b, { taken: ['workspace'] });
		await page.getByRole('radio', { name: /Workspace/ }).click();
		await page.waitForTimeout(300);
		assert((await page.locator('[data-tpl-id]').innerText()).includes('workspace-2'), 'a taken id gets the next free one');
		await page.getByRole('radio', { name: /Serving lab/ }).click();
		assert((await page.locator('select[data-tpl-field]').inputValue()) === 'office', 'choices are a list');
		await page.getByRole('radio', { name: /Empty app/ }).click();
		assert(await page.getByPlaceholder('e.g. Serving latency lab').isVisible(), 'back to the empty form');
		await ctx.close();
	}
	{
		const { ctx, page } = await open(b, { publish: 'bad' });
		await page.getByRole('radio', { name: /Workspace/ }).click();
		await page.locator('[data-tpl-create]').click();
		assert(await page.getByText('is made, but not its repository').waitFor({ timeout: 15000 }).then(() => true, () => false), 'a repository that was not made is said');
		assert(/apps\/workspace/.test(page.url()), 'and the app opens anyway');
		await ctx.close();
	}
	{
		const { ctx, page } = await open(b, { templates: 'down' });
		await page.waitForTimeout(500);
		assert((await page.getByRole('radiogroup', { name: 'Start from' }).count()) === 0 && await page.getByPlaceholder('e.g. Serving latency lab').isVisible(), 'without the list the page is as before');
		await ctx.close();
	}
	{
		const { ctx, page, st } = await open(b, { width: 390, dark: true });
		await page.getByRole('radio', { name: /Workspace/ }).click();
		assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${OUT}/phone-dark.png` });
		assert(st.errors.length === 0, `no page error ${st.errors.join('; ')}`);
		await ctx.close();
	}
} finally { await b.close(); }
console.log(fails.length ? `${fails.length} FAILED` : 'all passed');
process.exit(fails.length ? 1 : 0);
