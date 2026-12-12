// lum.id/code "· N err" hover (SoC throughput table). Run: BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5291 VITE_ME_API_BASE=http://localhost:5291 npx vite --port 5291 &  then  node e2e/soc-err-hover-mock.mjs http://localhost:5291.
// — FIXTURES ONLY, localhost only; any off-host request is aborted.
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';
const BASE = process.argv[2] || 'http://localhost:5291';
const OUT = process.env.OUT || '/tmp/socerr';
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };
const now = Date.now(); const minute = (k) => new Date(Math.floor(now / 60000) * 60000 - k * 60000).toISOString();
const SOC = {
  series: [1, 2, 3].map((k) => ({ minute: minute(k), model: 'deepseek-v4.1-flash', requests: 30, errors: 20, streams: 10, in_tokens: 1000, out_tokens: 6000, gen_ms: 60000, ttft_ms: 9000 })),
  summary: [
    { model: 'deepseek-v4.1-flash', requests: 90, errors: 60, in_tokens: 3000, out_tokens: 18000, agg_out_tps: 60, stream_tps: 35, avg_ttft_ms: 3000, window_minutes: 5,
      error_reasons: [{ reason: 'HTTP 503: public model dispatch queue is full', count: 52 }, { reason: 'HTTP 429: Per-API key queue is full.', count: 5 }] },
    { model: 'qwen4-35b', requests: 10, errors: 2, in_tokens: 10, out_tokens: 3000, agg_out_tps: 10, stream_tps: 40, avg_ttft_ms: 900, window_minutes: 5 },
  ],
  keys_today: [], minutes: 60,
  live: { streams: { 'deepseek-v4.1-flash': 12, 'qwen4-35b': 1 }, busy_keys: [1, 2], waiting: 0, per_key_max: 12, source: 'redis' },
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
  if (p === '/api/v1/admin/soc-keys/usage') return json({ ret_code: 0, message: 'ok', data: SOC });
  // Every other API read (/api, /me, /sbx/<site>/…): 404, which every panel handles as "unavailable" (a bare {} crashed a panel).
  if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"ret_code":404,"message":"fixture: not mocked"}' });
  return route.continue();
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(`${BASE}/code`, { waitUntil: 'domcontentloaded' });
const errEl = page.getByTestId('soc-err-count');
await errEl.first().waitFor({ timeout: 60000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/fail.png`, fullPage: true }); console.log('url', page.url(), 'errors', errs.join(' | ').slice(0, 500)); throw e; });
assert(await errEl.count() === 2, `two models show an err count (got ${await errEl.count()})`);
const ds = errEl.filter({ hasText: '60 err' });
await ds.scrollIntoViewIfNeeded();
await ds.hover();
const tip = page.locator('[data-slot="tooltip-content"]');
await tip.first().waitFor({ timeout: 5000 });
const t1 = await tip.first().innerText();
console.log('tooltip:', JSON.stringify(t1));
assert(/52 × HTTP 503: public model dispatch queue is full/.test(t1), 'hover lists the 503 cause with its count');
assert(/5 × HTTP 429: Per-API key queue is full\./.test(t1), 'hover lists the 429 cause');
assert(/3 × no cause recorded/.test(t1), 'the remainder is said as "no cause recorded"');
await page.waitForTimeout(400); // let the fade-in finish
await page.locator('table').filter({ hasText: 'deepseek-v4.1-flash' }).first().screenshot({ path: `${OUT}/hover-table.png` }).catch(() => {});
await page.screenshot({ path: `${OUT}/hover-deepseek.png`, clip: { x: 100, y: 330, width: 640, height: 200 } });
await page.mouse.move(5, 5); await page.waitForTimeout(400);
const qw = errEl.filter({ hasText: '2 err' });
await qw.focus();
await page.waitForTimeout(400);
const t2 = await page.locator('[data-slot="tooltip-content"]').first().innerText().catch(() => '');
assert(/No cause recorded for these/.test(t2), `keyboard focus opens it; no reasons -> plain note (${JSON.stringify(t2)})`);
assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
assert(errs.length === 0, `no page errors ${errs.join(' | ').slice(0, 300)}`);
await b.close();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
