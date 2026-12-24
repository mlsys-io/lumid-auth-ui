// /code "Sandbox runs" tab with sample data (no server is written to; off-host requests are aborted).
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5294 VITE_ME_API_BASE=http://localhost:5294 npx vite --port 5294 &
//   node e2e/code-sandbox-runs-mock.mjs http://localhost:5294
// Asserts what an admin and a normal person are shown, paging, and no sideways page scroll. Shots in OUT (default /tmp).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5294';
const OUT = process.env.OUT || '/tmp/code-sandbox-runs';
mkdirSync(OUT, { recursive: true });
const ok = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ret_code: 0, message: 'ok', data }) });

const run = (i, x) => ({
	id: `sbx_01JSAMPLE${String(i).padStart(3, '0')}`, created_at: new Date(Date.now() - i * 37 * 60_000).toISOString(),
	started_at: null, ended_at: null, state: 'killed', outcome: 'ok', who: 'ada@example.com', started_by: 'lumid',
	template: 'python', vcpu: 2, mem_mib: 4096, gpu_cards: 0, site: 'nus', server: 'sample-s0', seconds: 340 + i * 91, cost_micro: 4200 * i, ...x,
});
const RUNS = [
	run(1, { state: 'running', outcome: 'running', started_by: 'chat', who: 'grace@example.com' }),
	run(2, { started_by: 'job', who: '', account_id: 'acct_lumid_jobs', job: 'nightly-report', job_status: 'ok', exit_code: 0, site: 'cloud', server: 'sample-c1' }),
	run(3, { started_by: 'job', who: '', account_id: 'acct_lumid_jobs', job: 'lint', job_status: 'failed', exit_code: 2, outcome: 'failed' }),
	run(4, { started_by: 'app_session', app: 'onboarding', template: 'gpu-cuda', gpu_cards: 0.33, gpu_model: 'NVIDIA RTX 4090', vcpu: 4, mem_mib: 6144, site: 'home', server: 'sample-mini4' }),
	run(5, { started_by: 'evaluation', who: '', account_id: 'acct_lumid_mlsys', app: 'mlsys-measure', site: 'office', server: 'sample-o1' }),
	run(6, { started_by: 'api_key', outcome: 'failed', state: 'failed', end_reason: 'no_capacity', site: '', server: '', seconds: 0, cost_micro: 0 }),
	run(7, { started_by: 'ssh', template: 'base', vcpu: 16, mem_mib: 65536, gpu_cards: 2, gpu_model: 'NVIDIA A100', seconds: 93_000, cost_micro: 58_400_000 }),
];
const b = (key, runs, failed, h, gpu, cost, label) => ({ key, label, runs, running: 1, ok: runs - failed - 1, failed, sandbox_hours: h, vcpu_hours: h * 3.1, gpu_hours: gpu, cost_micro: cost * 1e6 });
const win = (m, all) => ({
	total: b('t', 128 * m, 9 * m, 64.3 * m, 11.2 * m, 14.82 * m),
	by_started: [b('job', 61 * m, 4 * m, 12 * m, 0, 1.2 * m), b('chat', 34 * m, 1 * m, 20 * m, 0, 2.1 * m), b('app_session', 20 * m, 3 * m, 18 * m, 9 * m, 8.4 * m), b('lumid', 13 * m, 1 * m, 14.3 * m, 2.2 * m, 3.12 * m)],
	by_site: [b('nus', 70 * m, 4 * m, 30 * m, 6 * m, 7 * m), b('cloud', 38 * m, 2 * m, 20 * m, 0, 2 * m), b('office', 20 * m, 3 * m, 14.3 * m, 5.2 * m, 5.82 * m)],
	by_server: [b('nus/sample-s0', 44 * m, 2 * m, 21 * m, 6 * m, 6 * m), b('cloud/sample-c1', 38 * m, 2 * m, 20 * m, 0, 2 * m)],
	...(all ? { by_person: [b('a', 61 * m, 4 * m, 12 * m, 0, 1.2 * m, 'Not attributed (lumid_jobs)'), b('b', 40 * m, 3 * m, 30 * m, 8 * m, 9 * m, 'ada@example.com'), b('c', 27 * m, 2 * m, 22.3 * m, 3.2 * m, 4.6 * m, 'grace@example.com')] } : {}),
	start_p50_ms: 1900, start_p95_ms: 7400,
});

let failed = 0;
const expect = (cond, what) => { console.log(`${cond ? '  ✓' : '  ✗'} ${what}`); if (!cond) failed++; };

async function scenario(browser, role, width) {
	const all = role !== 'user';
	const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
	await ctx.addInitScript(() => localStorage.setItem('code.tab', 'sandboxes'));
	await ctx.route('**/*', (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname);
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return route.abort();
		if (!p.startsWith('/api/')) return route.continue();
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u1', username: 'ada', email: 'ada@example.com', role, status: 'active', invitation_code: 'x' }));
		if (p === '/api/v1/admin/claude-quota' || p === '/api/v1/me/code/quota') return route.fulfill(ok({ accounts: [] }));
		if (p === '/api/v1/me/code/sandbox-stats') return route.fulfill(ok({ all, as_of: new Date().toISOString(), windows: { '24h': win(1, all), '7d': win(5, all), all: win(31, all) } }));
		if (p === '/api/v1/me/code/sandbox-runs') {
			const older = u.searchParams.get('cursor') === 'c2';
			const mine = all ? RUNS : RUNS.filter((r) => r.who === 'ada@example.com').map(({ account_id, ...r }) => r);
			return route.fulfill(ok({ all, next: older ? '' : 'c2', runs: older ? [mine[0]] : mine }));
		}
		return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":404,"message":"not mocked"}' });
	});
	const page = await ctx.newPage();
	await page.goto(`${BASE}/code`);
	await page.getByTestId('sandbox-run').first().waitFor({ timeout: 30_000 });
	return { ctx, page };
}

const browser = await launchBrowser(chromium);
try {
	for (const [role, width] of [['admin', 1440], ['user', 1440], ['user', 390]]) {
		console.log(`${role} ${width}px`);
		const { ctx, page } = await scenario(browser, role, width);
		const text = await page.locator('body').innerText();
		expect(text.includes(role === 'admin' ? 'All sandbox runs' : 'Your sandbox runs'), 'heading says whose');
		expect(/by person/i.test(text) === (role === 'admin'), 'per-person breakdown is admin only');
		expect(text.includes('Not attributed') === (role === 'admin'), 'unattributed runs are admin only');
		expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways page scroll');
		await page.screenshot({ path: `${OUT}/${role}-${width}.png`, fullPage: true });
		await page.getByRole('button', { name: 'Older' }).click();
		await page.getByText('Page 2').waitFor();
		await page.waitForFunction(() => document.querySelectorAll('[data-testid="sandbox-run"]').length === 1, null, { timeout: 10_000 }).catch(() => {});
		expect(await page.getByTestId('sandbox-run').count() === 1, 'older page');
		await ctx.close();
	}
} finally { await browser.close(); }
console.log(failed ? `${failed} check(s) failed` : 'sandbox runs: all checks passed');
process.exit(failed ? 1 : 0);
