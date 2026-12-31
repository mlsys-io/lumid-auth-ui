// One sbx usage count on /code and the Sandboxes page (2026-12-22, operator: "the ui need to align in usage", then "make
// sure the /code sandbox usage in two tabs align"), and the Sandboxes page's New sandbox: the sandbox service beside the
// old per-site form, which goes only when the sites' lists say `create.frozen: true`.
// Run: BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5292 VITE_ME_API_BASE=http://localhost:5292 npx vite --port 5292 &
//      then node e2e/sbx-usage-align-mock.mjs http://localhost:5292
// — FIXTURES ONLY, localhost only; any off-host request is aborted; nothing is created anywhere.
//
// The fixture: roster = luyao-c1 (CPU, 3 running) + h0 (GPU, roster names its card "NVIDIA H200", 1 running) + s0 (in the
// roster while its agent is still CPU-only, 0 running); GPU maps = h0 and s0 at NUS (both in the roster: must be drawn
// once, as sbx tiles), a GB10 at office with sbx's box sbx-0123…, an AMD 395 with sbx's box sbx-aaaa…, and an office
// RTX 5090 holding an old box. Admin lists add two old CPU boxes and an sbx- box ONLY the admin list carries (the review's
// case: it was in Who has what and not in the summary bar). So: sbx running = 3 + 1 + 3 = 7 everywhere; old boxes = 3.
import { chromium } from 'playwright';
import { launchBrowser } from './_browser.mjs';
const BASE = process.argv[2] || 'http://localhost:5292';
const OUT = process.env.OUT || '/tmp/sbxalign';
const fails = []; const offsite = []; const writes = []; let made = null; const posts = [];
let failNextCreate = false, reuseNextCreate = false, listFails = false, frozen = false, listReads = 0; const dialogs = [];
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
const ADMIN = { home: [box({ name: 'work', user: 'alice' })], nus: [box({ name: 'old1', user: 'bob' })],
  office: [box({ name: 'sbx-dddddddddddddddd', user: 'u-admin-only', node: 'gx10-548e' })], amd: [] };
const MINE = { home: [box({ name: 'mybox', user: 'op' })], office: [], nus: [], amd: [] };
const inAnHour = new Date(Date.now() + 3 * 3600_000 + 120_000).toISOString();
const SBX_MINE = [
  { id: 'sbx_1', state: 'running', vcpu: 2, mem_mib: 4096, end_at: inAnHour, metadata: { 'lumid.ssh.name': 'dev', 'lumid.ssh.user': 'op_x', 'lumid.class': 'interactive' } },
  { id: 'sbx_2', state: 'paused', vcpu: 2, mem_mib: 4096, end_at: inAnHour, metadata: { 'lumid.ssh.name': 'nap', 'lumid.ssh.user': 'op_x', 'lumid.class': 'interactive' } },
];

const b = await launchBrowser(chromium);
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.route('**/*', async (route) => {
  const req = route.request(); const u = new URL(req.url()); const p = u.pathname;
  if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (req.method() !== 'GET' && ['xhr', 'fetch'].includes(req.resourceType())) {
    writes.push(`${req.method()} ${p}`);
    if (p === '/api/v1/me/sbx/sandboxes' && req.method() === 'POST') {
      made = req.postDataJSON(); posts.push(made);
      if (failNextCreate) { failNextCreate = false; return json({ message: 'bad gateway' }, 502); }
      // sbx's answer to a key whose box has ended since (the broker's problem+json, relayed).
      if (reuseNextCreate) { reuseNextCreate = false; return json({ type: 'x', title: 'Conflict', status: 409, code: 'idempotency_key_reused', detail: 'idempotency key already used by sandbox sbx_77 (killed)' }, 409); }
      return json({ ret_code: 0, data: { id: `sbx_${posts.length + 8}`, state: 'running', auto_pause: false,
        mounted: [{ volume: 'datasets' }, { volume: 'home', kind: 'home' }], skipped_mounts: [{ volume: 'models', reason: 'not_granted' }] } });
    }
    return json({ ret_code: 0, data: {} });
  }
  if (p === '/api/v1/user') return json({ ret_code: 0, message: 'ok', data: { id: 'u-op', username: 'op', email: 'op@example.com', role: 'super_admin', status: 'active', invitation_code: 'x' } });
  // A username with '_' (identity allows it; sbx keys do not).
  if (p === '/api/v1/user/username') return json({ ret_code: 0, data: { username: 'op_x', uid: 1001, previous: [] } });
  if (p === '/api/v1/me/fleet/sbx-roster') return json(ROSTER);
  if (p === '/api/v1/me/sbx/sandboxes') listReads++;
  if (p === '/api/v1/me/sbx/sandboxes') return listFails ? json({ message: 'upstream down' }, 503) : json({ ret_code: 0, data: { sandboxes: SBX_MINE } });
  const m = p.match(/^\/sbx(?:\/(office|nus|amd))?\/api\/(gpu-map|admin\/sandboxes|sandboxes)$/);
  if (m) {
    const site = m[1] || 'home';
    if (m[2] === 'gpu-map') return json(MAPS[site]);
    if (m[2] === 'admin/sandboxes') return json({ sandboxes: ADMIN[site] });
    // The freeze (deploy_infra sandbox-control/deprecate): absent until `frozen` is set, then every site says so.
    return json({ sandboxes: MINE[site], gpus_free: '', ...(frozen ? { create: { frozen: true, use: 'https://lum.id/studio/research-fleet/sandboxes', end_at: null } } : {}) });
  }
  if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) return json({ ret_code: 404, message: 'fixture: not mocked' }, 404);
  return route.continue();
});
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
const count = async (tid) => Number(await page.getByTestId(tid).first().getAttribute('data-count'));
const sumCounts = async (sel) => (await page.locator(sel).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-count'))))).reduce((a, n) => a + n, 0);

// ---- /code Overview: summary bar, server grid, legend -------------------------------------------------------------
await page.goto(`${BASE}/code`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('sbx-running-total').first().waitFor({ timeout: 60000 }).catch(async (e) => {
  await page.screenshot({ path: `${OUT}/fail-code.png`, fullPage: true }); console.log('errors', errs.join(' | ').slice(0, 500)); throw e; });
await page.waitForTimeout(1500); // the GPU maps answer after the roster
assert(await count('sandbox-summary-running') === 7, `/code summary bar: 7 sbx sandboxes running (got ${await count('sandbox-summary-running')})`);
assert(/3 CPU · 1 GPU · 3 whole GB10 \/ AMD 395/.test(await page.getByTestId('sandbox-summary-running').innerText()), 'summary bar breaks it down the same way');
assert(await count('sbx-running-total') === 7, `server grid's total: 7 (got ${await count('sbx-running-total')})`);
assert(await sumCounts('[data-testid^="sbx-running-"]:not([data-testid="sbx-running-total"])') === 7, 'per-site legend adds up to 7');
assert(/GB10 \/ AMD 395 · 3 running/.test(await page.getByTestId('sbx-roster-total').innerText()), 'summary line counts the whole GB10 / AMD 395 boxes');
assert(await page.getByTestId('sbx-server-h0').count() === 1 && await page.getByTestId('gpu-node-h0').count() === 0, 'h0 drawn once, as its sbx tile');
assert(await page.getByTestId('sbx-server-s0').count() === 1 && await page.getByTestId('gpu-node-s0').count() === 0, 's0 (CPU-only agent so far) drawn once, not under "Not in sandbox control"');
assert(/1 × H200/.test(await page.getByTestId('sbx-server-h0').innerText()), "h0's card is named from the roster's product");
assert(await page.getByTestId('gpu-node-gx10-548e').count() === 1 && await page.getByTestId('gpu-node-amd-201').count() === 1, 'GB10 and AMD 395 machines sit in the grid');
const barOverview = await count('sandbox-summary-running');
await page.screenshot({ path: `${OUT}/code-overview.png`, fullPage: true });

// ---- /code Users / Keys: Who has what + Old SSH boxes ---------------------------------------------------------------
await page.getByRole('tab', { name: 'Users / Keys' }).click();
await page.getByTestId('who-has-what-title').waitFor({ timeout: 20000 });
await page.waitForTimeout(1500);
assert(await count('who-has-what-title') === 7, `Who has what title says 7 (got ${await count('who-has-what-title')})`);
assert(await sumCounts('[data-testid="sbx-usage-row"]') === 7, 'Who has what rows add up to 7');
const usageText = (await page.locator('[data-testid="sbx-usage-row"]').allInnerTexts()).join('\n');
assert(!/mybox|work|old1|\bdev\b/.test(usageText), 'no old SSH box in Who has what');
assert(/sbx-dddddddddddddddd/.test(usageText), "the review's case: the admin-only sbx- box is in Who has what");
assert(barOverview === await count('who-has-what-title'), `the two /code tabs agree: Overview bar ${barOverview} = Users / Keys Who has what ${await count('who-has-what-title')}`);
assert(await count('old-ssh-boxes-title') === 3, `Old SSH boxes (being retired) — 3 (got ${await count('old-ssh-boxes-title')})`);
assert(/Old SSH boxes \(being retired\) — 3/.test(await page.getByTestId('old-ssh-boxes-title').innerText()), 'old list is titled with its count');
await page.screenshot({ path: `${OUT}/code-users.png`, fullPage: true });

// ---- Sandboxes page: same count, own sbx box listed, create is sbx only ---------------------------------------------
await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('sbx-running-total').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(2000);
assert(await count('sbx-running-total') === 7, `Sandboxes page grid total: 7 (got ${await count('sbx-running-total')})`);
assert(await count('who-has-what-title') === 7, 'Sandboxes page Who has what: 7');
const list = await page.locator('table').first().innerText();
assert(/ctl enter sbx\/dev/.test(list), "the person's own sbx box is listed with its connect command");
assert(await page.getByTestId('old-box-note').count() === 0, 'no "being retired" note while no site says it is frozen');
const due = (await page.getByTestId('sbx-due').allInnerTexts()).join(' | ');
assert(/idle limit in 3h/.test(due) && /pauses if idle 3h/.test(due), `sbx rows say an idle limit, not an expiry (${due})`);
await page.getByTestId('sbx-delete').first().click();
await page.waitForTimeout(300);
assert(/kept only if this box mounted it/.test(dialogs.at(-1) ?? ''), `Delete never promises the home folder it may not have (${dialogs.at(-1)})`);
await page.getByRole('button', { name: /^New sandbox$/ }).first().click();
await page.getByRole('radio', { name: 'At a site' }).waitFor({ timeout: 10000 });
assert(await page.getByRole('radio', { name: 'At a site' }).getAttribute('aria-checked') === 'true', 'not frozen: the old per-site form opens first, as on dev');
assert(await page.getByRole('radio', { name: /^CPU$/ }).count() === 1 && await page.getByRole('radio', { name: /^Whole GPU$/ }).count() === 1, 'the old form keeps its options (CPU, Whole GPU, …)');
assert(await page.getByTestId('files-note').count() === 1, 'the old form keeps its files note');
await page.screenshot({ path: `${OUT}/sandboxes-create-old-form.png`, fullPage: false });
await page.getByRole('radio', { name: 'Sandbox service' }).click();
await page.getByTestId('sbx-create').waitFor({ timeout: 10000 });
assert(/500 MB disk and is deleted with the box/.test(await page.getByTestId('sbx-folders-note').innerText()), 'folders: says the home is deleted with the box when not mounted');
await page.getByTestId('sbx-name').fill('test1');
failNextCreate = true;
await page.getByTestId('sbx-create-button').click();
await page.waitForTimeout(600);
await page.getByTestId('sbx-create-button').click();
await page.getByTestId('sbx-made').waitFor({ timeout: 10000 });
assert(posts.length === 2 && posts[0].idempotency_key === posts[1].idempotency_key, `a retry of the same press re-sends the same key (${posts.map((x) => x.idempotency_key).join(' / ')})`);
assert(/^ui-op-x-test1-[a-z0-9]+$/.test(made?.idempotency_key ?? ''), `the key is per press and inside sbx's alphabet, '_' included (${made?.idempotency_key})`);
assert(/ctl enter sbx\/test1/.test(await page.getByTestId('sbx-made').innerText()), 'made: the connect command');
assert(/Not mounted: models: not granted/.test(await page.getByTestId('sbx-made').innerText()), 'a folder left out is said');
assert(/deleted after 1 h with nobody connected.*your home folder is kept/.test(await page.getByTestId('sbx-made-life').innerText()), 'made: says it is deleted (not paused) at idle with folders mounted, from what sbx answered');
assert(writes.includes('POST /api/v1/me/sbx/sandboxes'), 'create went to the sandbox service');
assert(made?.metadata?.['lumid.ssh.name'] === 'test1' && made?.metadata?.['lumid.ssh.user'] === 'op_x',
  `create carries the gateway's labels (${JSON.stringify(made)})`);
assert(made?.size === 'c2m4' && made?.auto_pause === true && Array.isArray(made?.mounts), 'default size, auto-pause asked, optional folders');
// The same name again, after it is gone: a new press is a new key, never a false "already exists".
await page.getByTestId('sbx-create-button').click();
await page.waitForTimeout(600);
assert(posts.length === 3 && posts[2].idempotency_key !== posts[1].idempotency_key, 'a new press of the same name is a new key');
// A name one of your live boxes has (running dev, paused nap) is refused before any request.
for (const n of ['dev', 'nap']) {
  await page.getByTestId('sbx-name').fill(n);
  await page.waitForTimeout(200);
  const alert = await page.locator('[data-testid="sbx-create"] [role="alert"]').innerText().catch(() => '');
  assert(alert.includes(`You already have a sandbox named ${n}`) && await page.getByTestId('sbx-create-button').isDisabled(), `a live box's name (${n}) is refused in plain words (${alert})`);
}
assert(posts.length === 3, 'no create was sent for a taken name');
// A lost answer whose box has ended since: 409 idempotency_key_reused -> the list is read again, said in words, and the
// next press is a fresh key (never stuck on "still making your last request").
await page.getByTestId('sbx-name').fill('test2');
reuseNextCreate = true;
const reads0 = listReads;
await page.getByTestId('sbx-create-button').click();
await page.waitForTimeout(900);
assert(await page.getByText('That request already made a sandbox, which has since ended').count() >= 1, '409 key reused: said in plain words');
assert(await page.getByText('still making your last request').count() === 0, 'not stuck on "still making your last request"');
assert(listReads > reads0, `the list is read again after the 409 (${reads0} -> ${listReads})`);
await page.getByTestId('sbx-create-button').click();
await page.waitForTimeout(600);
assert(posts.length === 5 && posts[4].idempotency_key !== posts[3].idempotency_key, `the press after it is a new key (${posts.slice(3).map((x) => x.idempotency_key).join(' / ')})`);
await page.screenshot({ path: `${OUT}/sandboxes-name-taken-reused.png`, fullPage: false });
await page.getByRole('radio', { name: '1 whole card' }).click();
const price = await page.getByTestId('sbx-gpu-price').innerText();
assert(/whole card, at the card's own rate: \$5\.00\/h on H200/.test(price), `whole card priced at the card rate (${price})`);
await page.getByTestId('sbx-create-button').click();
await page.waitForTimeout(600);
assert(made?.template === 'gpu-cuda' && made?.gpu?.count === 1 && made?.auto_pause === undefined, `whole card: {count:1} on gpu-cuda, no auto-pause (${JSON.stringify(made)})`);
assert(!writes.some((w) => /^POST \/sbx\//.test(w)), `no create reached sandbox-control (${writes.join(', ')})`);
await page.screenshot({ path: `${OUT}/sandboxes-create.png`, fullPage: false });
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert(over <= 1, `no horizontal page scroll at 390 px (${over}px)`);
await page.screenshot({ path: `${OUT}/sandboxes-create-390.png`, fullPage: false });


// ---- Every site frozen: the old form goes, the whole GB10 / AMD 395 stay, old boxes say so --------------------------
await page.setViewportSize({ width: 1440, height: 1000 });
frozen = true;
await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('sbx-running-total').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
await page.getByRole('button', { name: /^New sandbox$/ }).first().click();
await page.getByTestId('sbx-create').waitFor({ timeout: 10000 });
assert(await page.getByRole('radio', { name: 'At a site' }).count() === 0, 'frozen everywhere: the old per-site form is hidden');
assert(await page.getByRole('radio', { name: /Whole GB10/ }).count() === 1 && await page.getByRole('radio', { name: /Whole AMD 395/ }).count() === 1, 'Whole GB10 / AMD 395 stay (sbx legacy path)');
await page.keyboard.press('Escape');
await page.locator('.fixed.inset-0').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
assert(await page.getByTestId('old-box-note').count() >= 1, 'an old box at a frozen site says it is being retired');
await page.screenshot({ path: `${OUT}/sandboxes-frozen.png`, fullPage: false });
frozen = false;

// ---- The sandbox service does not answer: said, and never "No sandboxes yet" -----------------------------------------
listFails = true;
MINE.home = [];
await page.goto(`${BASE}/studio/research-fleet/sandboxes`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('sbx-list-error').waitFor({ timeout: 30000 });
assert(/could not be read \(HTTP 503\)\. They are not gone/.test(await page.getByTestId('sbx-list-error').innerText()), 'list error said in sandbox words');
assert(await page.getByTestId('sandboxes-empty').count() === 0, 'no "No sandboxes yet" while the list could not be read');
await page.screenshot({ path: `${OUT}/sandboxes-list-error.png`, fullPage: false });

assert(offsite.length === 0, `no request left localhost (${offsite.length})`);
assert(errs.length === 0, `no page errors ${errs.join(' | ').slice(0, 300)}`);
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASS');
process.exit(fails.length ? 1 : 0);
