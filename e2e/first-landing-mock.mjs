// First landing, mocked (no server is written to; any off-host request is aborted).
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5294 VITE_ME_API_BASE=http://localhost:5294 npx vite --port 5294 &
//   node e2e/first-landing-mock.mjs http://localhost:5294
// Asserts: a person with no app and no chat who opens /studio lands on /onboard (one card);
// someone with an app, or with a chat, stays on /studio; once seen, /studio never redirects again;
// /onboarding/welcome redirects to the start page. Shots at 1440 and 390 px (OUT, default /tmp).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5294';
const OUT = process.env.OUT || '/tmp/first-landing';
mkdirSync(OUT, { recursive: true });
const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });

let failed = 0;
const expect = (cond, what) => { console.log(`${cond ? '  ✓' : '  ✗'} ${what}`); if (!cond) failed++; };

async function scenario(b, { apps = 0, chats = 0, width = 1440, height = 900 } = {}) {
	const ctx = await b.newContext({ viewport: { width, height } });
	await ctx.route('**/*', (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname);
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return route.abort();
		if (!p.startsWith('/api/')) return route.continue();
		if (req.method() !== 'GET') return route.fulfill(ok({}));
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-new', username: 'newcomer', email: 'newcomer@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === '/api/v1/me/apps') return route.fulfill(ok({ apps: Array.from({ length: apps }, (_, i) => ({ name: `app${i}`, status: 'ready' })) }));
		if (p === '/api/v1/me/chats') return route.fulfill(ok({ chats: Array.from({ length: chats }, (_, i) => ({ id: `c${i}`, title: 'hi' })) }));
		return route.fulfill(ok({}));
	});
	return ctx;
}

const settle = (page) => page.waitForTimeout(2500);

const b = await launchBrowser(chromium);
try {
	console.log('new person');
	for (const [w, h] of [[1440, 900], [390, 844]]) {
		const ctx = await scenario(b, { width: w, height: h });
		const page = await ctx.newPage();
		await page.goto(`${BASE}/studio`); await settle(page);
		expect(new URL(page.url()).pathname === '/onboard', `${w}px: /studio → /onboard (got ${new URL(page.url()).pathname})`);
		expect(await page.locator('[data-domain]').count() === 1, `${w}px: one card`);
		expect(await page.getByText('Learn Lumid in about an hour').isVisible(), `${w}px: the Learn card shows`);
		const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(sw <= 0, `${w}px: no sideways scroll (${sw})`);
		await page.screenshot({ path: `${OUT}/domain-${w}.png`, fullPage: true });
		await page.goto(`${BASE}/studio`); await settle(page);
		expect(new URL(page.url()).pathname === '/studio', `${w}px: second visit stays on /studio`);
		await ctx.close();
	}
	console.log('has an app / has a chat');
	for (const s of [{ apps: 1 }, { chats: 2 }]) {
		const ctx = await scenario(b, s); const page = await ctx.newPage();
		await page.goto(`${BASE}/studio`); await settle(page);
		expect(new URL(page.url()).pathname === '/studio', `${JSON.stringify(s)}: stays on /studio`);
		await ctx.close();
	}
	console.log('old welcome link');
	{
		const ctx = await scenario(b, { apps: 3 }); const page = await ctx.newPage();
		for (const old of ['/onboarding/welcome', '/onboarding/domain', '/onboarding']) {
			await page.goto(`${BASE}${old}`); await settle(page);
			expect(new URL(page.url()).pathname === '/onboard', `${old} → /onboard`);
		}
		await ctx.close();
	}
} finally { await b.close(); }
console.log(failed ? `${failed} check(s) failed` : 'first landing: all checks passed');
process.exit(failed ? 1 : 0);
