// GPU sandboxes are open to every account (operator 2026-12-22, lumid-broker ADR 0068 / #127): a NON-ADMIN sees the GPU
// choice on the sandbox service's New sandbox form, with the price book (the roster is admin-only, so it cannot say which
// cards are free), and a refusal is said in words under Create with its next step: the GPU allowlist, a balance too low
// for the hold (Top up), the key's hourly cap (the key's page on runmesh.ai). The refusals are #126's: a GPU create is refused
// only when no card free for it right now fits, naming the cheapest one's price and the limit; the hold is the card you get.
// Run: BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5297 VITE_ME_API_BASE=http://localhost:5297 npx vite --port 5297 &
//      then node e2e/sbx-gpu-open-mock.mjs http://localhost:5297
// FIXTURES ONLY, localhost only: any off-host request fails the run, and the only write allowed is the mocked create
// (answered here with a refusal; nothing reaches a server).
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';
const BASE = process.argv[2] || 'http://localhost:5297';
const OUT = process.env.OUT || '/tmp/gpuopen-ui';
const fails = []; const offsite = []; const writes = []; const creates = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

// The create's answers, in order, as identity passes the broker's refusals on ({ret_code, message, code, detail}).
const fail = (status, code, detail) => ({ status, body: { ret_code: 1000 + status, message: detail, code, detail } });
const ANSWERS = [
	fail(403, 'not_allowlisted', 'this account is not on the GPU allowlist'),
	fail(402, 'insufficient_funds', 'add credit: the cheapest GPU free for this request costs $0.31 an hour and a sandbox sets aside about 15 minutes of use ($0.0814); $0.0215 is available'),
	fail(400, 'cap_exceeded', "this would take this key over its hourly cap: the cheapest GPU free for this request costs $0.31 an hour and this key's cap is $0.20 an hour ($0.00 already in use)"),
];

const b = await launchBrowser(chromium);
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.route('**/*', async (route) => {
	const req = route.request(); const u = new URL(req.url()); const p = u.pathname;
	if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
	const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
	if (req.method() === 'POST' && p === '/api/v1/me/sbx/sandboxes') {
		const body = req.postDataJSON();
		creates.push(body);
		const a = ANSWERS[Math.min(creates.length - 1, ANSWERS.length - 1)];
		return json(a.body, a.status);
	}
	if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${p}`); return route.abort(); }
	if (p === '/api/v1/user') return json({ ret_code: 0, message: 'ok', data: { id: 'u-ada', username: 'ada', email: 'ada@example.com', role: 'user', status: 'active', invitation_code: 'x' } });
	if (p === '/api/v1/user/username') return json({ ret_code: 0, data: { username: 'ada', uid: 2001, previous: [] } });
	// The roster is admin-only: a role=user gets 403 from identity.
	if (p === '/api/v1/me/fleet/sbx-roster') return json({ ret_code: 1403, message: 'admin only' }, 403);
	if (p === '/api/v1/me/sbx/sandboxes') return json({ ret_code: 0, data: { sandboxes: [] } });
	const m = p.match(/^\/sbx(?:\/(office|nus|amd))?\/api\/(gpu-map|sandboxes)$/);
	if (m) {
		if (m[2] === 'gpu-map') return json({ site: m[1] || 'home', policy: { dedicated_evict: null, share_gb: null }, nodes: [] });
		return json({ sandboxes: [], gpus_free: '' });
	}
	if (/\/api\/admin\//.test(p)) return json({ ret_code: 1403, message: 'admin only' }, 403);
	if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return json({ ret_code: 404, message: 'fixture: not mocked' }, 404);
	return route.continue();
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));

async function openForm() {
	await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
	const btn = page.getByRole('button', { name: /^New sandbox$/ }).first();
	await btn.waitFor({ timeout: 60000 });
	await btn.click();
	const svc = page.getByRole('radio', { name: 'Sandbox service' });
	if (await svc.count()) await svc.click();
	await page.getByTestId('sbx-create').waitFor({ timeout: 10000 });
	await page.getByTestId('sbx-name').fill('gpubox');
}
const refused = async () => {
	const el = page.getByTestId('sbx-refused');
	await el.waitFor({ timeout: 10000 });
	return el.innerText();
};

for (const [vw, w, h] of [['1440', 1440, 1000], ['390', 390, 844]]) {
	creates.length = 0;
	await page.setViewportSize({ width: w, height: h });
	await openForm();
	// 1. A non-admin sees the GPU choice.
	const gpuGroup = page.getByRole('radiogroup', { name: 'GPU' }).or(page.locator('[aria-label="GPU"]'));
	assert(await gpuGroup.count() > 0, `${vw}: a non-admin sees the GPU section`);
	for (const label of ['No GPU', '1 slice', '2 slices', '1 whole card']) {
		assert(await page.getByRole('radio', { name: label }).count() === 1, `${vw}: GPU choice "${label}" offered`);
	}
	const kinds = await page.locator('[aria-label="what to make"] [title]').evaluateAll((els) => els.map((e) => e.getAttribute('title')));
	assert(!kinds.some((t) => /for admins/i.test(t || '')), `${vw}: no "GPU for admins" tooltip (${JSON.stringify(kinds.filter((t) => /GPU/.test(t || '')))})`);
	await page.getByRole('radio', { name: '1 whole card' }).click();
	// 2. The price, from the book (the roster is unreadable for a non-admin): never "No GPU server is taking new boxes".
	const whole = await page.getByTestId('sbx-gpu-price').innerText();
	assert(/\$0\.31\/h on the standard cards/.test(whole) && /H100 80GB \$2\.39, H100 NVL \$3\.56, H200 NVL \$4\.42 per hour/.test(whole),
		`${vw}: whole card price from the book (${whole})`);
	assert(!/No GPU server|GB10|395/.test(whole), `${vw}: no "No GPU server" and no GB10 / 395 line`);
	assert(/its hold is for that card/.test(whole) && !/dearest|most expensive/i.test(whole), `${vw}: the hold is for the card you get`);
	await page.getByRole('radio', { name: '1 slice' }).click();
	const slice = await page.getByTestId('sbx-gpu-price').innerText();
	assert(/share of the card's memory, plus 20%, never more than the whole card/.test(slice), `${vw}: slice rule said (${slice.slice(0, 90)}…)`);
	await page.getByRole('radio', { name: '1 whole card' }).click();
	await page.screenshot({ path: `${OUT}/gpu-choice-${vw}.png`, fullPage: false });

	// 3. Refusals, each said in words under Create, with its next step.
	await page.getByTestId('sbx-create-button').click();
	let t = await refused();
	assert(t.includes('This account is not on the GPU allowlist, so it cannot make a GPU sandbox. Choose No GPU to make a CPU sandbox.'), `${vw}: allowlist refusal said (${t})`);
	assert(!/internal account|closed preview/i.test(t), `${vw}: never "internal accounts" or "closed preview"`);
	assert(await page.getByTestId('sbx-refused-action').count() === 0, `${vw}: no link for the allowlist refusal`);
	assert(creates[0]?.gpu && creates[0]?.template === 'gpu-cuda', `${vw}: the create asked for a GPU (${JSON.stringify(creates[0]?.gpu)})`);
	await page.screenshot({ path: `${OUT}/refused-allowlist-${vw}.png`, fullPage: false });

	await page.getByTestId('sbx-create-button').click();
	await page.waitForFunction(() => /balance/.test(document.querySelector('[data-testid="sbx-refused"]')?.textContent || ''), null, { timeout: 10000 });
	t = await refused();
	assert(t.includes('Your balance cannot cover what a new sandbox sets aside when it starts ($0.09; $0.02 is available). No GPU free right now fits: the cheapest costs $0.31 an hour.'), `${vw}: balance refusal said, with the hold and the cheapest free card (${t})`);
	assert(!/dearest|most expensive/i.test(t), `${vw}: no "held at the dearest card" wording`);
	const top = page.getByTestId('sbx-refused-action');
	assert(await top.innerText() === 'Top up' && await top.getAttribute('href') === '/studio/account/billing', `${vw}: Top up links to Account → Billing`);
	await page.getByTestId('sbx-refused').screenshot({ path: `${OUT}/refused-balance-${vw}.png` });

	await page.getByTestId('sbx-create-button').click();
	await page.waitForFunction(() => /hourly cap/.test(document.querySelector('[data-testid="sbx-refused"]')?.textContent || ''), null, { timeout: 10000 });
	t = await refused();
	assert(t.includes('This sandbox would take your "lum.id / Claude Code" key over its hourly cap of $0.20. No GPU free right now fits: the cheapest costs $0.31 an hour. Raise the key\'s hourly cap on runmesh.ai'), `${vw}: key cap refusal said (${t})`);
	const keys = page.getByTestId('sbx-refused-action');
	assert(await keys.getAttribute('href') === 'https://runmesh.ai/console/keys' && await keys.getAttribute('target') === '_blank', `${vw}: the key's page opens on runmesh.ai`);
	await page.screenshot({ path: `${OUT}/refused-keycap-${vw}.png`, fullPage: false });

	// 4. A change to the form clears the refusal.
	await page.getByRole('radio', { name: 'No GPU' }).click();
	const cleared = await page.getByTestId('sbx-refused').waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false);
	assert(cleared, `${vw}: changing the form clears the refusal`);
	const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	assert(over <= 1, `${vw}: no horizontal page scroll (${over}px)`);
	assert(creates.length === 3, `${vw}: three creates sent, all answered by the mock (${creates.length})`);
}

assert(writes.length === 0, `no other write was sent (${writes.join(', ')})`);
assert(offsite.length === 0, `no request left localhost (${offsite.slice(0, 3).join(', ')})`);
assert(errs.length === 0, `no page errors ${errs.join(' | ').slice(0, 300)}`);
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASS');
process.exit(fails.length ? 1 : 0);
