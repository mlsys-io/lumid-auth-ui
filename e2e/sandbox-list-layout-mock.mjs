// The Sandboxes page's list with long values: type column, search, filters, header sort, and no sideways scroll of page
// or table at 390-1920 px. Fixtures only; off-host requests are aborted; nothing is written anywhere.
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5295 VITE_ME_API_BASE=http://localhost:5295 npx vite --port 5295 &
//   node e2e/sandbox-list-layout-mock.mjs http://localhost:5295
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5295';
const OUT = process.env.OUT || '/tmp/sandbox-list';
mkdirSync(OUT, { recursive: true });
const exp = String(Math.floor(Date.now() / 1000) + 5 * 3600);
const box = (o) => ({ pod: `sbx-${o.name}`, phase: 'Running', expires_at: exp, gpu: 0, ...o });
const BOXES = {
	home: [box({ name: 'work' }), box({ name: 'a-rather-long-sandbox-name-for-the-evaluation-runs', gpu: 2, node: 'luyao-gpu-node-with-a-long-name', ports: [{ container_port: 8888, node_port: 30001, label: 'jupyter notebook server', connect: 'sandbox-ports.lum.id:30001' }] })],
	office: [box({ name: 'slice', gpu: 1, gpu_slice: 'share8@x', gpu_slice_label: 'RTX PRO 6000 Blackwell Server Edition share · ~8 GB', node: 's0', phase: 'Pending' })],
	nus: [], amd: [],
};
const MAP = (site) => ({ site, policy: { dedicated_evict: null, share_gb: null }, nodes: site === 'home' ? [{
	node: 'luyao-gpu-node-with-a-long-name', ready: true, product: 'NVIDIA RTX PRO 6000 Blackwell Server Edition', memory_gb: 96, cards: 2, advertised: 2, hidden: 0,
	whole: { total: 2, taken: 2, kai_shared: 0 }, slices: [], shares: null, reslice: null, rentals: [] }] : [] });
const SBX = [{ id: 'sbx_gpu1', kind: 'gpu', state: 'running', vcpu: 16, mem_mib: 65536, end_at: new Date(Date.now() + 7200_000).toISOString(), metadata: { 'lumid.ssh.name': 'gpu-dev', 'lumid.ssh.user': 'op' } },
	{ id: 'sbx_cpu1', kind: 'cpu', state: 'paused', vcpu: 2, mem_mib: 4096, end_at: new Date(Date.now() + 3600_000).toISOString(), metadata: { 'lumid.ssh.name': 'nap', 'lumid.ssh.user': 'op' } },
	// An AMD box the AMD site's own list does not return: it must still be on the page.
	{ id: 'sbx_old', state: 'running', vcpu: 1, mem_mib: 1024, ssh: { site: 'amd', name: 'sbx-unlisted-amd' }, end_at: new Date(Date.now() + 1800_000).toISOString() }];

let failed = 0;
const expect = (cond, what) => { console.log(`${cond ? '  ✓' : '  ✗'} ${what}`); if (!cond) failed++; };
const browser = await launchBrowser(chromium);
try {
	for (const width of [390, 768, 1024, 1280, 1440, 1920]) {
		console.log(`${width}px`);
		const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
		await ctx.route('**/*', (route) => {
			const req = route.request(); const u = new URL(req.url()); const p = u.pathname;
			if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return route.abort();
			const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
			if (p === '/api/v1/user') return json({ ret_code: 0, data: { id: 'u-op', username: 'op', email: 'op@example.com', role: 'user', status: 'active', invitation_code: 'x' } });
			if (p === '/api/v1/user/username') return json({ ret_code: 0, data: { username: 'op', uid: 1001, previous: [] } });
			if (p === '/api/v1/me/sbx/sandboxes') return json({ ret_code: 0, data: { sandboxes: SBX } });
			if (p === '/api/v1/me/code/sandbox-runs') return json({ ret_code: 0, data: { all: false, next: '', runs: [{ id: 'sbx_gpu1', gpu_cards: 1, gpu_model: 'NVIDIA H200 NVL' }] } });
			const m = p.match(/^\/sbx(?:\/(office|nus|amd))?\/api\/(gpu-map|sandboxes)$/);
			if (m) { const site = m[1] || 'home'; return json(m[2] === 'gpu-map' ? MAP(site) : { sandboxes: BOXES[site], gpus_free: '' }); }
			if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return json({ ret_code: 404, message: 'not mocked' }, 404);
			return route.continue();
		});
		const page = await ctx.newPage();
		await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
		await page.getByTestId('sandbox-type').first().waitFor({ timeout: 60_000 });
		await page.waitForTimeout(2000);
		const table = page.locator('table').first();
		const types = (await page.getByTestId('sandbox-type').allInnerTexts()).join(' | ').replace(/\s+/g, ' ');
		expect(/2 × RTX PRO 6000 Blackwell Server Edition/.test(types), 'a site box: card count and model');
		expect(/GPU 1 × H200 NVL/.test(types), 'an sbx GPU box: card count and model');
		expect(/CPU/.test(types), 'a CPU box says CPU');
		expect(await page.getByText('sbx-unlisted-amd', { exact: true }).count() === 1, 'an old-site box its site does not list is shown');
		const over = await table.evaluate((t) => Math.max(document.documentElement.scrollWidth - window.innerWidth, t.parentElement.scrollWidth - t.parentElement.clientWidth));
		expect(over <= 0, `no sideways scroll of page or table (over by ${over}px)`);
		await page.getByTestId('sandbox-list-filters').evaluate((e) => e.scrollIntoView({ block: 'start' }));
		await page.screenshot({ path: `${OUT}/list-${width}.png` });
		const names = async () => (await page.getByTestId('sandbox-type').count());
		const all = await names();
		await page.getByLabel('Type', { exact: true }).selectOption('GPU');
		expect(await names() === 4, `GPU filter (got ${await names()})`);
		await page.getByLabel('Search sandboxes').fill('h200');
		expect(await names() === 1, `search by card (got ${await names()})`);
		await page.getByRole('button', { name: 'Clear' }).click();
		expect(await names() === all, 'clear');
		if (width >= 1024) {
			await table.getByRole('button', { name: 'Shell' }).click();
			const first = await table.locator('tbody tr').first().innerText();
			expect(/a-rather-long/.test(first), 'header sort');
		}
		await ctx.close();
	}
} finally { await browser.close(); }
console.log(failed ? `${failed} check(s) failed` : 'sandbox list: all checks passed');
process.exit(failed ? 1 : 0);
