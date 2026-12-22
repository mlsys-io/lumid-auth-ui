// s0 on /code and the Sandboxes page, after its move to the sbx service (2026-12-22, operator: "/code isn't showing
// properly for s0" -> "s0 gpu dots can take two lines"). s0 is 4 x H200 NVL at 17 slice units a card: 68 dots. They sat in
// ONE row at their 2 px minimum and ran ~150 px out of the 8rem tile, over the next tile. Now the cards wrap (lib
// sbx-roster-view sliceLayout): two lines of two cards, each card's dots together; h0 (2 x 11, cordoned) and an office
// box (2 x 6) keep their one plain row.
// Run: BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5293 VITE_ME_API_BASE=http://localhost:5293 npx vite --port 5293 &
//      then node e2e/sbx-s0-dots-mock.mjs http://localhost:5293
// FIXTURES ONLY (the live roster's shape for s0 / h0 / luyao0), localhost only; any off-host request and any write is
// aborted and fails the run.
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';
const BASE = process.argv[2] || 'http://localhost:5293';
const OUT = process.env.OUT || '/tmp/sbxs0';
const fails = []; const offsite = []; const writes = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const card = (index, memory_mib, product, units) => ({ index, memory_mib, in_use: false, shared: false, healthy: true, product, units });
const node = (o) => ({ zone: 'z', state: 'active', heartbeat_age_s: 3, runtime: 'gvisor', vcpu_total: 32, vcpu_cap: 80, vcpu_used: 0,
  mem_mib_total: 131072, mem_mib_cap: 131072, mem_mib_used: 0, slots_free: 8, live_sandboxes: 0, gpu: null, ...o });
// As the live roster sends them on 2026-12-22 (hostnames are the provider's ids; `host` is the operator's name).
const ROSTER = { v: 1, nodes: [
  node({ supplier: 'onprem-gpu-office', site: 'gpu-office', hostname: 'rms-onprem-gpu-office-01ma8ge7ssv93102v6', host: 'luyao0', vcpu_total: 22,
    gpu: { free: 2, driver: '615.71.09', slices_total: 12, slices_free: 12, cards: [0, 1].map((i) => card(i, 49140, 'NVIDIA RTX 6000 Ada Generation', 6)) } }),
  node({ supplier: 'onprem-nus', site: 'nus', hostname: 'rms-onprem-nus-01ma3mg71ea8jxfaq4j9whh6y', host: 'h0', state: 'cordoned', vcpu_total: 96,
    gpu: { free: 2, driver: '595.99', slices_total: 22, slices_free: 22, cards: [0, 1].map((i) => card(i, 95830, 'NVIDIA H100 NVL', 11)) } }),
  node({ supplier: 'onprem-nus', site: 'nus', hostname: 'rms-onprem-nus-01maeb0rqr30t16ycex1465j8', host: 's0', vcpu_total: 480, vcpu_cap: 1200, mem_mib_total: 2030592,
    gpu: { free: 4, driver: '615.71.09', slices_total: 68, slices_free: 68, cards: [0, 1, 2, 3].map((i) => card(i, 143771, 'NVIDIA H200 NVL', 17)) } }),
  node({ supplier: 'onprem-nus', site: 'nus', hostname: 'rms-onprem-nus-01ma6xdk9r3e2v4hyv37wq2jz', host: 'luyao-c1' }),
  node({ supplier: 'upcloud', site: 'cloud', hostname: 'rms-stage1-01maekd9s98nwnky6am9r1g23a', host: 'rms-stage1-01maekd9s98nwnky6am9r1g23a', vcpu_total: 1 }),
] };
const gnode = (o) => ({ ready: true, cordoned: false, advertised: 0, hidden: 0, whole: { total: 0, taken: 0, kai_shared: 0 }, slices: [], shares: null, reslice: null, rentals: [], ...o });
const policy = { dedicated_evict: null, share_gb: null };
// sandbox-control's maps still list s0 and h0 under their vendor hostnames (machineName: as-5126gs-tnrt2 -> s0, luyao-h0 -> h0).
const MAPS = {
  home: { site: 'home', policy, nodes: [] },
  office: { site: 'office', policy, nodes: [gnode({ node: 'luyao0', product: 'NVIDIA RTX 6000 Ada Generation', memory_gb: 48, cards: 2 })] },
  nus: { site: 'nus', policy, nodes: [
    gnode({ node: 'as-5126gs-tnrt2', product: 'NVIDIA H200 NVL', memory_gb: 140, cards: 4 }),
    gnode({ node: 'luyao-h0', product: 'NVIDIA H100 NVL', memory_gb: 94, cards: 2 }),
  ] },
  amd: { site: 'amd', policy, nodes: [] },
};

const b = await launchBrowser(chromium);
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.route('**/*', async (route) => {
  const req = route.request(); const u = new URL(req.url()); const p = u.pathname;
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${p}`); return route.abort(); }
  if (p === '/api/v1/user') return json({ ret_code: 0, message: 'ok', data: { id: 'u-op', username: 'op', email: 'op@example.com', role: 'super_admin', status: 'active', invitation_code: 'x' } });
  if (p === '/api/v1/user/username') return json({ ret_code: 0, data: { username: 'op', uid: 1001, previous: [] } });
  if (p === '/api/v1/me/fleet/sbx-roster') return json(ROSTER);
  if (p === '/api/v1/me/sbx/sandboxes') return json({ ret_code: 0, data: { sandboxes: [] } });
  const m = p.match(/^\/sbx(?:\/(office|nus|amd))?\/api\/(gpu-map|admin\/sandboxes|sandboxes)$/);
  if (m) {
    const site = m[1] || 'home';
    if (m[2] === 'gpu-map') return json(MAPS[site]);
    if (m[2] === 'admin/sandboxes') return json({ sandboxes: [] });
    return json({ sandboxes: [], gpus_free: '' });
  }
  if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return json({ ret_code: 404, message: 'fixture: not mocked' }, 404);
  return route.continue();
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));

/** Where a tile's dots sit: lines, groups, dots, and how far any dot reaches past the tile's own box. */
const dots = (host) => page.getByTestId(`sbx-server-${host}`).first().evaluate((tile) => {
  const t = tile.getBoundingClientRect();
  const row = tile.querySelector('[data-testid^="sbx-gpu-"]');
  const cells = row ? [...row.querySelectorAll('span')] : [];
  const rs = cells.map((c) => c.getBoundingClientRect());
  const groups = [...(row?.querySelectorAll('[data-testid="sbx-gpu-card"]') ?? [])].map((g) => {
    const r = g.getBoundingClientRect();
    return { n: g.querySelectorAll('span').length, top: Math.round(r.top), left: r.left, right: r.right };
  });
  return {
    lines: new Set(rs.map((r) => Math.round(r.top))).size, dots: cells.length, groups,
    out: Math.max(0, ...rs.map((r) => Math.max(r.right - t.right, t.left - r.left))),
    minW: Math.min(...rs.map((r) => r.width)), rowScroll: (row?.firstElementChild?.scrollWidth ?? 0) - (row?.firstElementChild?.clientWidth ?? 0),
    dataLines: Number(row?.getAttribute('data-lines')),
  };
});

async function checkTiles(where, vw) {
  await page.getByTestId('sbx-server-s0').first().waitFor({ timeout: 60000 }).catch(async (e) => {
    await page.screenshot({ path: `${OUT}/fail-${where}-${vw}.png`, fullPage: true }); console.log('errors', errs.join(' | ').slice(0, 500)); throw e; });
  await page.waitForTimeout(1500); // the GPU maps answer after the roster
  assert(await page.getByTestId('sbx-server-s0').count() === 1 && await page.getByTestId('gpu-node-as-5126gs-tnrt2').count() === 0,
    `${where} ${vw}: s0 drawn once, as its sbx tile (its old map entry is matched by name, not drawn again)`);
  assert(await page.getByTestId('sbx-server-h0').count() === 1 && await page.getByTestId('gpu-node-luyao-h0').count() === 0, `${where} ${vw}: h0 drawn once`);
  assert(await page.getByTestId('gpu-other-machines').count() === 0, `${where} ${vw}: nothing under "Not in sandbox control"`);
  assert(/4 × H200 NVL · 140 GB/.test(await page.getByTestId('sbx-server-s0').first().innerText()), `${where} ${vw}: s0 says 4 × H200 NVL · 140 GB`);
  const s0 = await dots('s0');
  assert(s0.dots === 68, `${where} ${vw}: s0 has 68 slice dots (${s0.dots})`);
  assert(s0.lines === 2 && s0.dataLines === 2, `${where} ${vw}: s0's dots take two lines (${s0.lines})`);
  assert(s0.groups.length === 4 && s0.groups.every((g) => g.n === 17), `${where} ${vw}: four card groups of 17 (${s0.groups.map((g) => g.n).join(',')})`);
  assert(new Set(s0.groups.map((g) => g.top)).size === 2 && s0.groups[0].top === s0.groups[1].top && s0.groups[2].top === s0.groups[3].top,
    `${where} ${vw}: two cards a line, cards 0-1 then 2-3`);
  assert(s0.out <= 0.5 && s0.rowScroll <= 0, `${where} ${vw}: no s0 dot leaves its tile (${s0.out.toFixed(1)} px out, row scroll ${s0.rowScroll})`);
  assert(s0.minW >= 2, `${where} ${vw}: every s0 dot is at least 2 px wide (${s0.minW.toFixed(2)})`);
  const h0 = await dots('h0');
  assert(h0.dots === 22 && h0.lines === 1 && h0.groups.length === 0 && h0.out <= 0.5, `${where} ${vw}: h0 keeps one plain row of 22 (${JSON.stringify({ ...h0, groups: h0.groups.length })})`);
  const l0 = await dots('luyao0');
  assert(l0.dots === 12 && l0.lines === 1 && l0.groups.length === 0 && l0.out <= 0.5, `${where} ${vw}: an office box keeps one plain row of 12`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 1, `${where} ${vw}: no horizontal page scroll (${over}px)`);
  await page.getByTestId('sbx-server-s0').first().screenshot({ path: `${OUT}/${where}-s0-tile-${vw}.png` });
  await page.screenshot({ path: `${OUT}/${where}-${vw}.png`, fullPage: true });
}

for (const [vw, w, h] of [['1440', 1440, 1000], ['390', 390, 844]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${BASE}/code`, { waitUntil: 'domcontentloaded' });
  await checkTiles('code', vw);
  await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
  await checkTiles('sandboxes', vw);
}

// s0's price on the sandbox service's form: H200 NVL $4.42 a card-hour; a slice = 4.42 x 8/140.4 x 1.20 = $0.30.
await page.setViewportSize({ width: 1440, height: 1000 });
await page.getByRole('button', { name: /^New sandbox$/ }).first().click();
const svc = page.getByRole('radio', { name: 'Sandbox service' });
if (await svc.count()) await svc.click();
await page.getByTestId('sbx-create').waitFor({ timeout: 10000 });
await page.getByRole('radio', { name: '1 whole card' }).click();
const whole = await page.getByTestId('sbx-gpu-price').innerText();
assert(/\$4\.42\/h on H200 NVL \(140 GB\)/.test(whole), `s0's whole card: $4.42/h on H200 NVL (${whole})`);
assert(!/price unavailable/.test(whole), 's0 is named, so its price is known');
await page.getByRole('radio', { name: '1 slice' }).click();
const slice = await page.getByTestId('sbx-gpu-price').innerText();
assert(/\$0\.30\/h on H200 NVL/.test(slice), `one s0 slice: $0.30/h (${slice})`);
await page.screenshot({ path: `${OUT}/sandboxes-price.png`, fullPage: false });

assert(writes.length === 0, `nothing was written (${writes.join(', ')})`);
assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
assert(errs.length === 0, `no page errors ${errs.join(' | ').slice(0, 300)}`);
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASS');
process.exit(fails.length ? 1 : 0);
