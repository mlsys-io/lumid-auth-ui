// One sbx usage count on /code and the Sandboxes page (2026-12-22, operator: "the ui need to align in usage"), and the
// Sandboxes page's New sandbox on the sandbox service only.
// Run: BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5292 VITE_ME_API_BASE=http://localhost:5292 npx vite --port 5292 &
//      then node e2e/sbx-usage-align-mock.mjs http://localhost:5292
// — FIXTURES ONLY, localhost only; any off-host request is aborted; nothing is created anywhere.
//
// The fixture: roster = luyao-c1 (CPU, 3 running) + h0 (GPU, roster names its card "NVIDIA H200", 1 running) + s0 (in the
// roster while its agent is still CPU-only, 0 running); GPU maps = h0 and s0 at NUS (both in the roster: must be drawn
// once, as sbx tiles), a GB10 at office with sbx's box sbx-0123…, an AMD 395 with sbx's box sbx-aaaa…, and an office
// RTX 5090 holding an old box. Admin lists add two old CPU boxes. So: sbx running = 3 + 1 + 2 = 6 everywhere; old boxes = 3.
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';
const BASE = process.argv[2] || 'http://localhost:5292';
const OUT = process.env.OUT || '/tmp/sbxalign';
const fails = []; const offsite = []; const writes = []; let made = null;
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };
const exp = String(Math.floor(Date.now() / 1000) + 5 * 3600);

const node = (o) => ({ supplier: 'onprem-nus', site: 'nus', zone: 'z', state: 'active', heartbeat_age_s: 3, runtime: 'gvisor',
  vcpu_total: 32, vcpu_cap: 160, vcpu_used: 4, mem_mib_total: 65536, mem_mib_cap: 65536, mem_mib_used: 8192, slots_free: 8, live_sandboxes: 0, gpu: null, ...o });
const ROSTER = { v: 1, sessions: { total: 120, last_30d: 40, gpu_total: 10, gpu_last_30d: 3 }, nodes: [
  node({ supplier: 'onprem-home', site: 'home', hostname: 'rms-c1', host: 'luyao-c1', live_sandboxes: 3, vcpu_used: 6 }),
  node({ hostname: 'rms-h0', host: 'h0', live_sandboxes: 1,
    gpu: { free: 0, driver: '595', slices_total: 7, slices_free: 4, cards: [{ index: 0, memory_mib: 143771, in_use: true, shared: true, healthy: true, product: 'NVIDIA H200' }] } }),
  node({ hostname: 'rms-s0', host: 's0', live_sandboxes: 0 }),
] };
const gnode = (o) => ({ ready: true, cordoned: false, product: 'NVIDIA H100 80GB HBM3', memory_gb: 80, cards: 1, advertised: 1, hidden: 0,
  whole: { total: 1, taken: 0, kai_shared: 0 }, slices: [], shares: null, reslice: null, rentals: [], ...o });
const rent = (o) => ({ kind: 'dedicated', user: 'someone', sandbox: 'x', what: '1 GPU', gpus: 1, phase: 'Running', since: null, expires_at: exp, ...o });
const policy = { dedicated_evict: null, share_gb: null };
const MAPS = {
  home: { site: 'home', nodes: [], policy },
  office: { site: 'office', policy, nodes: [
    gnode({ node: 'gx10-548e', product: 'NVIDIA GB10', memory_gb: 128, whole: { total: 1, taken: 1, kai_shared: 0 },
      rentals: [rent({ user: 'u-gb', sandbox: 'sbx-0123456789abcdef' })] }),
    gnode({ node: 'luyao5', product: 'NVIDIA GeForce RTX 5090', memory_gb: 32, whole: { total: 1, taken: 1, kai_shared: 0 },
      rentals: [rent({ user: 'u-old', sandbox: 'dev' })] }),
  ] },
  nus: { site: 'nus', policy, nodes: [gnode({ node: 'h0' }), gnode({ node: 's0', product: 'NVIDIA H200' })] },
  amd: { site: 'amd', policy, nodes: [
    gnode({ node: 'amd-201', product: 'AMD Radeon 8060S', memory_gb: 96, whole: { total: 1, taken: 1, kai_shared: 0 },
      rentals: [rent({ user: 'u-amd', sandbox: 'sbx-aaaaaaaaaaaaaaaa' })] }),
  ] },
};
const box = (o) => ({ pod: `sbx-${o.name}`, phase: 'Running', expires_at: exp, gpu: 0, namespace: 'ns', cpu: '2', memory: '4Gi', email: null, ...o });
const ADMIN = { home: [box({ name: 'work', user: 'alice' })], nus: [box({ name: 'old1', user: 'bob' })], office: [], amd: [] };
const MINE = { home: [box({ name: 'mybox', user: 'op' })], office: [], nus: [], amd: [] };
const SBX_MINE = [{ id: 'sbx_1', state: 'running', vcpu: 2, mem_mib: 4096, metadata: { 'lumid.ssh.name': 'dev', 'lumid.ssh.user': 'op', 'lumid.class': 'interactive' } }];

const b = await launchBrowser(chromium);
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.route('**/*', async (route) => {
  const req = route.request(); const u = new URL(req.url()); const p = u.pathname;
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (req.method() !== 'GET' && ['xhr', 'fetch'].includes(req.resourceType())) {
    writes.push(`${req.method()} ${p}`);
    if (p === '/api/v1/me/sbx/sandboxes' && req.method() === 'POST') {
      made = req.postDataJSON();
      return json({ ret_code: 0, data: { id: 'sbx_9', state: 'running', skipped_mounts: [{ volume: 'models', reason: 'not_granted' }] } });
    }
    return json({ ret_code: 0, data: {} });
  }
  if (p === '/api/v1/user') return json({ ret_code: 0, message: 'ok', data: { id: 'u-op', username: 'op', email: 'op@example.com', role: 'super_admin', status: 'active', invitation_code: 'x' } });
  if (p === '/api/v1/user/username') return json({ ret_code: 0, data: { username: 'op', uid: 1001, previous: [] } });
  if (p === '/api/v1/me/fleet/sbx-roster') return json(ROSTER);
  if (p === '/api/v1/me/sbx/sandboxes') return json({ ret_code: 0, data: { sandboxes: SBX_MINE } });
  const m = p.match(/^\/sbx(?:\/(office|nus|amd))?\/api\/(gpu-map|admin\/sandboxes|sandboxes)$/);
  if (m) {
    const site = m[1] || 'home';
    if (m[2] === 'gpu-map') return json(MAPS[site]);
    if (m[2] === 'admin/sandboxes') return json({ sandboxes: ADMIN[site] });
    return json({ sandboxes: MINE[site], gpus_free: '' });
  }
  if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return json({ ret_code: 404, message: 'fixture: not mocked' }, 404);
  return route.continue();
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
const count = async (tid) => Number(await page.getByTestId(tid).first().getAttribute('data-count'));
const sumCounts = async (sel) => (await page.locator(sel).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-count'))))).reduce((a, n) => a + n, 0);

// ---- /code Overview: summary bar, server grid, legend -------------------------------------------------------------
await page.goto(`${BASE}/code`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('sbx-running-total').first().waitFor({ timeout: 60000 }).catch(async (e) => {
  await page.screenshot({ path: `${OUT}/fail-code.png`, fullPage: true }); console.log('errors', errs.join(' | ').slice(0, 500)); throw e; });
await page.waitForTimeout(1500); // the GPU maps answer after the roster
assert(await count('sandbox-summary-running') === 6, `/code summary bar: 6 sbx sandboxes running (got ${await count('sandbox-summary-running')})`);
assert(/3 CPU · 1 GPU · 2 whole GB10 \/ AMD 395/.test(await page.getByTestId('sandbox-summary-running').innerText()), 'summary bar breaks it down the same way');
assert(await count('sbx-running-total') === 6, `server grid's total: 6 (got ${await count('sbx-running-total')})`);
assert(await sumCounts('[data-testid^="sbx-running-"]:not([data-testid="sbx-running-total"])') === 6, 'per-site legend adds up to 6');
assert(/GB10 \/ AMD 395 · 2 running/.test(await page.getByTestId('sbx-roster-total').innerText()), 'summary line counts the whole GB10 / AMD 395 boxes');
assert(await page.getByTestId('sbx-server-h0').count() === 1 && await page.getByTestId('gpu-node-h0').count() === 0, 'h0 drawn once, as its sbx tile');
assert(await page.getByTestId('sbx-server-s0').count() === 1 && await page.getByTestId('gpu-node-s0').count() === 0, 's0 (CPU-only agent so far) drawn once, not under "Not in sandbox control"');
assert(/1 × H200/.test(await page.getByTestId('sbx-server-h0').innerText()), "h0's card is named from the roster's product");
assert(await page.getByTestId('gpu-node-gx10-548e').count() === 1 && await page.getByTestId('gpu-node-amd-201').count() === 1, 'GB10 and AMD 395 machines sit in the grid');
await page.screenshot({ path: `${OUT}/code-overview.png`, fullPage: true });

// ---- /code Users / Keys: Who has what + Old SSH boxes ---------------------------------------------------------------
await page.getByRole('tab', { name: 'Users / Keys' }).click();
await page.getByTestId('who-has-what-title').waitFor({ timeout: 20000 });
await page.waitForTimeout(1500);
assert(await count('who-has-what-title') === 6, `Who has what title says 6 (got ${await count('who-has-what-title')})`);
assert(await sumCounts('[data-testid="sbx-usage-row"]') === 6, 'Who has what rows add up to 6');
const usageText = (await page.locator('[data-testid="sbx-usage-row"]').allInnerTexts()).join('\n');
assert(!/mybox|work|old1|\bdev\b/.test(usageText), 'no old SSH box in Who has what');
assert(await count('old-ssh-boxes-title') === 3, `Old SSH boxes (being retired) — 3 (got ${await count('old-ssh-boxes-title')})`);
assert(/Old SSH boxes \(being retired\) — 3/.test(await page.getByTestId('old-ssh-boxes-title').innerText()), 'old list is titled with its count');
await page.screenshot({ path: `${OUT}/code-users.png`, fullPage: true });

// ---- Sandboxes page: same count, own sbx box listed, create is sbx only ---------------------------------------------
await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('sbx-running-total').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(2000);
assert(await count('sbx-running-total') === 6, `Sandboxes page grid total: 6 (got ${await count('sbx-running-total')})`);
assert(await count('who-has-what-title') === 6, 'Sandboxes page Who has what: 6');
const list = await page.locator('table').first().innerText();
assert(/ctl enter sbx\/dev/.test(list), "the person's own sbx box is listed with its connect command");
assert(await page.getByTestId('old-box-note').count() === 1, 'the old home box is labelled as being retired');
await page.getByRole('button', { name: /^New sandbox$/ }).first().click();
await page.getByTestId('sbx-create').waitFor({ timeout: 10000 });
assert(await page.getByRole('radio', { name: /Whole GB10/ }).count() === 1, 'Whole GB10 stays offered (sbx legacy path)');
assert(await page.getByRole('radio', { name: /^Shared GPU|^CPU$/ }).count() === 0, 'the old per-site form is gone');
await page.getByTestId('sbx-name').fill('test1');
await page.getByTestId('sbx-create-button').click();
await page.getByTestId('sbx-made').waitFor({ timeout: 10000 });
assert(/ctl enter sbx\/test1/.test(await page.getByTestId('sbx-made').innerText()), 'made: the connect command');
assert(/Not mounted: models: not granted/.test(await page.getByTestId('sbx-made').innerText()), 'a folder left out is said');
assert(writes.includes('POST /api/v1/me/sbx/sandboxes'), 'create went to the sandbox service');
assert(made?.metadata?.['lumid.ssh.name'] === 'test1' && made?.metadata?.['lumid.ssh.user'] === 'op' && made?.idempotency_key === 'ssh-op-test1',
  `create carries the gateway's labels and key (${JSON.stringify(made)})`);
assert(made?.size === 'c2m4' && made?.auto_pause === true && Array.isArray(made?.mounts), 'default size, auto-pause, optional folders');
assert(!writes.some((w) => /^POST \/sbx\//.test(w)), `no create reached sandbox-control (${writes.join(', ')})`);
await page.screenshot({ path: `${OUT}/sandboxes-create.png`, fullPage: false });
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert(over <= 1, `no horizontal page scroll at 390 px (${over}px)`);
await page.screenshot({ path: `${OUT}/sandboxes-create-390.png`, fullPage: false });

assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
assert(errs.length === 0, `no page errors ${errs.join(' | ').slice(0, 300)}`);
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASS');
process.exit(fails.length ? 1 : 0);
