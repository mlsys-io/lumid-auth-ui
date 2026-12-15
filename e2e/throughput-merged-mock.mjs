// lum.id/code Overview: Claude pool + SoC gateway render as ONE throughput table and ONE chart.
// Run: BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5291 VITE_ME_API_BASE=http://localhost:5291 npx vite --port 5291 &
//      then node e2e/throughput-merged-mock.mjs http://localhost:5291
// — FIXTURES ONLY, localhost only; any off-host request is aborted.
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';
const BASE = process.argv[2] || 'http://localhost:5291';
const OUT = process.env.OUT || "/tmp/tpmerge";
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };
const now = Date.now(); const minute = (k) => new Date(Math.floor(now / 60000) * 60000 - k * 60000).toISOString();
const CLAUDE = {
  series: [1, 2, 3].map((k) => ({ minute: minute(k), model: 'claude-sonnet-5-5', requests: 5, errors: 0, streams: 2, in_tokens: 100000, out_tokens: 1200, gen_ms: 30000, ttft_ms: 2000 })),
  summary: [{ model: 'claude-sonnet-5-5', requests: 15, errors: 0, in_tokens: 300000, out_tokens: 3600, agg_out_tps: 12, stream_tps: 60, avg_ttft_ms: 1500, window_minutes: 5 }],
  keys_today: [], minutes: 60,
  live: { streams: { 'claude-sonnet-5-5': 3 }, busy_keys: [], waiting: 0, source: 'redis' },
};
const SOC = {
  series: [1, 2, 3].map((k) => ({ minute: minute(k), model: 'deepseek-v4.1-flash', requests: 30, errors: 0, streams: 10, in_tokens: 1000, out_tokens: 6000, gen_ms: 60000, ttft_ms: 9000 })),
  summary: [
    { model: 'deepseek-v4.1-flash', requests: 90, errors: 0, in_tokens: 3000, out_tokens: 18000, agg_out_tps: 60, stream_tps: 35, avg_ttft_ms: 3000, window_minutes: 5 },
    { model: 'claude-sonnet-5-5', requests: 1, errors: 0, in_tokens: 10, out_tokens: 6, agg_out_tps: 0.02, stream_tps: 40, avg_ttft_ms: 900, window_minutes: 5 },
  ],
  keys_today: [], minutes: 60,
  live: { streams: { 'deepseek-v4.1-flash': 12, 'claude-sonnet-5-5': 0 }, busy_keys: [1, 2], waiting: 0, per_key_max: 12, source: 'redis' },
};
const b = await launchBrowser(chromium);
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.route('**/*', async (route) => {
  const req = route.request(); const u = new URL(req.url());
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
  if (req.method() !== 'GET' && (u.pathname.startsWith('/api/') || u.pathname.startsWith('/me'))) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ret_code":0,"data":{}}' });
  const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const p = u.pathname;
  if (p === '/api/v1/user') return json({ ret_code: 0, message: 'ok', data: { id: 'u-op', username: 'op', email: 'op@example.com', role: 'super_admin', status: 'active', invitation_code: 'x' } });
  if (p === '/api/v1/admin/model-usage') {
    const src = u.searchParams.get('source');
    if (src === 'claude') return json({ ret_code: 0, message: 'ok', data: CLAUDE });
    return json({ ret_code: 0, message: 'ok', data: { series: [], summary: [], keys_today: [], minutes: 60, live: { streams: {}, source: 'lumid-llm' } } });
  }
  if (p === '/api/v1/admin/soc-keys/usage') return json({ ret_code: 0, message: 'ok', data: SOC });
  // Every other API read (/api, /me, /sbx/<site>/…): 404, which every panel handles as "unavailable" (a bare {} crashed a panel).
  if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":404,"message":"fixture: not mocked"}' });
  return route.continue();
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(`${BASE}/code`, { waitUntil: 'domcontentloaded' });
const block = page.getByTestId('throughput-block');
await block.first().waitFor({ timeout: 60000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/fail.png`, fullPage: true }); console.log('url', page.url(), 'errors', errs.join(' | ').slice(0, 500)); throw e; });
assert(await block.count() === 1, `Overview shows ONE merged throughput block (got ${await block.count()})`);
const tables = block.locator('table');
assert(await tables.count() === 1, `one table (got ${await tables.count()})`);
const svgs = block.locator('svg[role="img"]');
assert(await svgs.count() === 1, `one chart (got ${await svgs.count()})`);
const text = await block.innerText();
assert(/Claude pool \+ SoC gateway/.test(text), 'block header names both sources');
assert(/Source/.test(text), 'table has a Source column');
assert(/Claude pool/.test(text) && /SoC gateway/.test(text), 'both sources appear in the table');
const rows = await tables.locator('tbody tr').allInnerTexts();
console.log('rows:', JSON.stringify(rows));
assert(rows.filter((r) => /claude-sonnet-5-5/.test(r)).length === 2, 'the shared model name appears once per source (not collapsed)');
const legend = await svgs.locator('..').locator('..').innerText();
assert(/claude-sonnet-5-5 · Claude pool/.test(legend) && /claude-sonnet-5-5 · SoC gateway/.test(legend), 'legend keeps the shared model distinct per source');
assert(/● 15 live/.test(text), `live total sums both sources (3 + 12 = 15) — got ${JSON.stringify(text.match(/● \d+ live/)?.[0])}`);
const rects = await svgs.locator('rect').count();
assert(rects >= 3, `chart draws stacked bars (${rects} rects)`);
await page.screenshot({ path: `${OUT}/overview.png`, fullPage: true });
// Users / Keys tab: the on-prem block stays single-source, with its long title and no Source column.
await page.getByRole('tab', { name: 'Users / Keys' }).click();
const onprem = page.getByTestId('throughput-block');
await onprem.waitFor({ timeout: 10000 });
const ot = await onprem.innerText();
assert(/On-prem GPU throughput/.test(await page.locator('section', { has: onprem }).innerText()), 'Users / Keys keeps the On-prem GPU throughput heading');
assert(/On-prem GPUs \(lumid-llm backends\)/.test(ot), 'single-source block keeps its long title');
assert(!/Source/.test(ot), 'single-source table has no Source column');
assert(await onprem.locator('svg[role="img"]').count() === 1, 'single-source block has one chart');
await page.screenshot({ path: `${OUT}/users.png`, fullPage: true });
assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
assert(errs.length === 0, `no page errors ${errs.join(' | ').slice(0, 300)}`);
await b.close();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
