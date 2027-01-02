// Workspace apps in Studio (CLAUDE-CODE.md section 12): an app's own words, the Claude Code work on its experiments, and
// "Switch <terminal> to this". Rendered on FIXTURES ONLY, with 100 experiments.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5398 VITE_ME_API_BASE=http://localhost:5398 npx vite --port 5398 &
//   node e2e/workspace-app-mock.mjs http://localhost:5398
//
// localhost only (any off-host request is aborted); no write reaches a server. TEXT=<file> instead writes the visible
// text of the app WITHOUT labels and without the new routes, to compare two checkouts: the text must be the same.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5398';
const OUT = process.env.OUT || '/tmp/workspace-app-preview';
mkdirSync(OUT, { recursive: true });
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const APP = 'workspace';
const OWNER = '4886ae45-8471-4e6d-87a5-b8e8257ad112';
const SID = '0b1e7c1e-3d6a-4f0e-9f53-5a9a3c1d2e4f';
const T0 = process.env.TEXT ? 1798500000 : Math.floor(Date.now() / 1000);
const stamp = (s) => new Date(s * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const AREAS = [['mcp', 'MCP server'], ['studio', 'Studio pages'], ['sandboxes', 'Sandboxes'], ['gateway', 'Model gateway'], ['data', 'Data lake'], ['docs', 'Written guides']];
const LABELS = `ui:
  labels:
    workflow: {one: Area, many: Areas}
    experiment: {one: Session, many: Sessions}
    version: {one: Attempt, many: Attempts}
    run: {one: Check, many: Checks}
    suggested: {one: Finding, many: Findings}
`;
const EXPS = Array.from({ length: 100 }, (_, i) => {
	const loop = AREAS[i % AREAS.length][0];
	const n = i % 4;
	// As a session is served: no versions of its own, and the server's reasons for having no results.
	const arms = i % 8 === 4 || i === 6 ? [] : [{ id: 'first', label: 'First try' }, { id: 'second', label: 'Second try' }];
	const zero = i % 8 === 4 ? { unrecorded: true, n_zero_reason: 'the runs recorded no row' } : n === 0 && i ? { unfed: true, unfed_reason: 'no workflow feeds it' } : {};
	const agg = (mean, k) => ({ n: k, mean, metric_mean: mean });
	return {
		...zero, id: i === 0 ? 'fix-mcp-memory' : `task-${i}`, title: i === 0 ? 'Fix the memory leak' : `Task ${i} of ${AREAS[i % AREAS.length][1]}`, hypothesis: 'The change holds', kind: 'arms', status: 'open',
		loops: [loop], dispatch: { loop }, metric: { name: 'score', higher_is_better: true }, higher_is_better: true, min_samples: 3, arms,
		variants: n === 0 || i === 6 ? {} : { first: agg(0.5, n), second: agg(0.5 + i / 400, n) }, n_results: i === 6 ? 0 : n * 2, best_variant: n === 3 ? 'second' : null, criteria_met: n === 3,
	};
});
const SPEC = `title: Workspace
workflows:
${AREAS.map(([id, t]) => `- id: ${id}\n  title: ${t}\n  run: manual\n  steps: {python: check}\n  feedback:\n  - step: check\n    metrics:\n    - {name: score, better: higher}`).join('\n')}
experiments:
${EXPS.map((e) => `- id: ${e.id}\n  title: ${e.title}\n  dispatch: {loop: ${e.loops[0]}}\n  metric: {name: score, higher_is_better: true}${e.arms.length ? '\n  arms:\n  - {id: first, label: First try}\n  - {id: second, label: Second try}' : ''}`).join('\n')}
`;
const CYCLES = Object.fromEntries(AREAS.map(([id], k) => [id, k === 5 ? [] : [0, 1, 2].map((j) => ({ app: APP, loop: id, ts: stamp(T0 - 600 - 900 * j - 60 * k), ok: j !== 1, branch_label: j ? 'first' : 'second', key_metric: { name: 'score', value: 0.7 - j / 10 }, duration_s: 42 }))]));
const PROPOSALS = [{ id: 'flaky-login', title: 'The login test passes every time', seat: 'triage', metric_name: 'fail_login', hypothesis: 'The login test fails one time in ten', dispatch_loop: 'studio', dispatch: { loop: 'studio' }, est_runs: 4, metric: { name: 'score', higher_is_better: true }, arms: [{ id: 'retry', label: 'Retry' }, { id: 'wait', label: 'Wait' }] }];
const term = (o) => ({ terminal_id: 't-main', name: 'main', machine: 'macbook', project_dir: '', claude_session_id: 's-1', ref: '', state: 'idle', plugin_version: '0.12.0', ...o });
const TERMINALS = [term({}), term({ terminal_id: 't-review', name: 'review', claude_session_id: 's-2', state: 'waiting', project_dir: '/Users/me/lumid', ref: `experiment:${APP}/task-6` })];
const iso = (ago) => new Date(Date.now() - ago * 1000).toISOString();
const STEPS = ['checks', 'image', 'preview', 'gate', 'merge', 'release', 'canary', 'verify'];
/** A delivery whose first steps are done, the next is `at`, and the rest is still to come. */
const DELIVERY = (state, n, at, over = {}) => ({ state, trial: false, run: 'deliver-tools-265-0123456789ab', commit: '0123456789ab', detail: '', steps: STEPS.map((name, i) => ({ name, state: i < n ? 'done' : i === n ? at : 'pending' })), as_of: iso(20), ...over });
const WORK = () => ({
	'fix-mcp-memory': { prs: [{ repo: 'acme/tools', number: 265, state: 'open', checks: 'passing', url: 'https://github.com/acme/tools/pull/265' }], preview_url: 'https://preview.example.com/a', as_of: iso(300) },
	'task-6': { prs: [{ repo: 'acme/tools', number: 266, state: 'open', checks: 'failing', url: 'javascript:alert(1)' }, { repo: 'acme/tools', number: 267, state: 'open', checks: 'running', url: 'http://example.com/267' }], preview_url: 'http://preview.example.com/b', as_of: iso(7200) },
});
const SHA = 'c'.repeat(40);
const LAST = `last_check: {commit: "${SHA}", branch: fix/leak, at: ${iso(600)}, results: [{name: unit tests, status: passed, seconds: 27}, {name: types, status: failed, seconds: 160}]}\n`;
const NOTES = (last = LAST) => `---\nexperiment: fix-mcp-memory\nworkflow: mcp\nclaude_sessions: []\nrepos: []\n${last}updated_at: ${iso(120)}\n---\n## Goal\n- Stop the server from growing until it is restarted\n## Decisions\n- Keep one copy\n## Done\n${[1, 2, 3, 4, 5].map((i) => `- Finished step ${i}`).join('\n')}\n## Next\n- Measure for a day <img src=x onerror=alert(1)>\n## Open questions\n`;
/** A month of real use: 30 sessions, 5 of them asleep, work in every state, and areas whose checks fail. */
const NAMES = ['See the cost of a sandbox before starting it', 'Runs are not billed on shared servers', 'Login page on a phone', 'Backups finish before morning', 'Faster first answer', 'Search inside notes', 'New status page', 'Fewer false alarms', 'Move the old servers', 'Invite by link'];
const MONTH = { exps: Array.from({ length: 30 }, (_, i) => ({ ...EXPS[0], id: `s-${i}`, title: i < 10 ? NAMES[i] : `${NAMES[i % 10]}, part ${Math.floor(i / 10) + 1}`, loops: [AREAS[i % 6][0]], dispatch: { loop: AREAS[i % 6][0] }, arms: [], variants: {}, n_results: 0, best_variant: null, criteria_met: false, ...(i >= 25 ? { status: 'archived', slept_at: new Date(Date.now() - 20 * 86400_000).toISOString() } : {}) })) };
/** A repos.yaml of 25 repositories, or your own with REPOS=<file>; and a report about them in every state. */
const REPO_NAMES = ['website', 'accounts', 'Scheduler', 'sandboxes', 'cluster', 'editor-plugin', 'browser-tests', 'data-service', 'data-hub', 'prices', 'OldWebsite', 'Trading', 'trading.logs', 'app-store', 'app-store-pages', 'JavaBackend', 'Optimizer', 'rental', 'second-plugin', 'tutorial', 'student-lab', 'lab-app', 'case-app', 'GpuRunner', 'batch.engine'];
const HOW = ['auto', 'button', 'tag', 'own', 'none'];
const REPOS = process.env.REPOS ? readFileSync(process.env.REPOS, 'utf8') : `repos:\n${REPO_NAMES.map((id, i) => `  - {id: ${id}, remote: "https://github.com/acme/${id}", branch: ${i % 3 ? 'main' : 'dev'}, about: "What ${id} does, in one line that is long enough to wrap in the panel.", fixed: ${i > 22}, release: {how: ${HOW[i % 5]}, note: "Open a pull request first."}}`).join('\n')}\n`;
const RID = parse(REPOS).repos.map((r) => r.id);
const SLUG = (i) => new URL(parse(REPOS).repos[i].remote).pathname.slice(1);
const REPORT = () => ({ as_of: iso(240), repos: Object.fromEntries(RID.slice(0, -2).map((id, i) => [id, {
	head: 'a'.repeat(40), checks: i === 3 ? 'failing' : i === 7 ? 'running' : i % 6 === 5 ? 'none' : 'passing', unreleased: i % 4 === 1 ? i : 0, live: i % 2 ? `v0.5.${700 + i}, since yesterday` : '', last_release: i % 2 ? { tag: `v0.5.${700 + i}`, at: iso(86400 * (i + 1)) } : null,
	prs: i === 0 ? [{ number: 812, title: 'Show the cost of a sandbox before it starts <b>now</b>', state: 'open', checks: 'passing', url: 'https://github.com/acme/a/pull/812' }, { number: 809, title: 'Login page fits a phone', state: 'open', checks: 'failing', url: 'javascript:alert(1)' }] : i === 1 ? [{ number: 44, title: 'Faster list of runs', state: 'open', checks: 'running' }] : [],
	health: i === 4 ? { state: 'failing', failing: ['certificate of the main page', 'disk of node 2'] } : { state: i % 5 === 2 ? 'unknown' : 'ok', failing: [] },
}])) });
/** Which repositories each session works in: most in a few, some in several, some not known yet. */
const IN = (i) => (i % 9 === 8 ? [] : [[0], [1, 0], [3], [0], [2, 1], [4], [1], [0, 1, 3], []][i % 9].map((k) => RID[k]));
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ok = (data) => json(200, { ret_code: 0, message: 'ok', data });

/** labels: the app sets its own words. routes: identity has the section 12 routes. */
async function context(b, { width, height, phone = false, dark = false, labels = true, routes = true, open = 'ok', resolve = {}, exps = EXPS, results = null, repos = null }) {
	const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce' });
	const st = { reads: { terminals: 0, work: 0 }, approved: [], refuse: null, opened: [], open, terminals: structuredClone(TERMINALS), cloud: null, notes: {}, unmocked: new Set(), work: {}, report: REPORT() };
	await ctx.addInitScript((isDark) => {
		if (isDark) { const on = () => document.documentElement?.classList.add('dark'); on(); document.addEventListener('DOMContentLoaded', on); }
		// The runs stream, held open here so that a test can send a frame on it or drop it.
		const real = window.fetch.bind(window); const live = new Set();
		window.__frame = (f) => live.forEach((c) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(f)}\n\n`)));
		window.__drop = () => { live.forEach((c) => c.close()); live.clear(); };
		window.__streams = 0;
		window.fetch = (input, init) => {
			const url = typeof input === 'string' ? input : input.url ?? String(input);
			if (!url.includes('/me/runs/stream')) return real(input, init);
			window.__streams++;
			let c0; const body = new ReadableStream({ start(c) { c0 = c; live.add(c); c.enqueue(new TextEncoder().encode(': open\n\n')); }, cancel() { live.delete(c0); } });
			init?.signal?.addEventListener('abort', () => { if (live.delete(c0)) c0.error(new DOMException('aborted', 'AbortError')); });
			return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
		};
	}, dark);
	await ctx.route('**/*', async (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname); const M = '/api/v1/me';
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
		if (routes && p === `${M}/terminals`) { st.reads.terminals++; return route.fulfill(json(200, { terminals: st.terminals })); }
		if (routes && p === `${M}/apps/${APP}/repos`) { st.reads.repos = (st.reads.repos ?? 0) + 1; return route.fulfill(repos ? json(200, st.report) : json(404, { ret_code: 1404, message: 'no' })); }
		if (routes && p === `${M}/cloud-sessions`) return route.fulfill(json(200, { session: st.cloud }));
		if (routes && p === `${M}/apps/${APP}/work`) { st.reads.work++; return route.fulfill(json(200, { work: { ...WORK(), ...st.work } })); }
		if (routes && req.method() === 'POST' && p.startsWith(`${M}/terminals/`) && p.endsWith('/open')) {
			st.opened.push({ id: p.split('/').at(-2), body: req.postDataJSON() });
			if (!/^application\/json/.test(req.headers()['content-type'] || '')) return route.fulfill(json(415, { ret_code: 1415, message: 'send JSON' }));
			return route.fulfill(st.open === 'ok' ? json(200, { request_id: `r-${st.opened.length}` })
				: st.open === 'down' ? json(503, { ret_code: 1503, message: 'terminals are not available right now; try again shortly' }) : json(404, { ret_code: 1404, message: 'no such terminal: it may have closed' }));
		}
		if (routes && req.method() === 'POST' && p.startsWith(`${M}/deliveries/`)) {
			st.approved.push({ run: p.split('/').at(-2), body: req.postDataJSON() });
			return route.fulfill(st.refuse ? json(409, { ret_code: 1409, message: st.refuse }) : json(200, { ok: true }));
		}
		if (p.startsWith('/api/') && req.method() !== 'GET') return route.fulfill(ok({}));
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'someone', email: 'someone@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === `${M}/apps`) return route.fulfill(ok({ apps: [{ name: APP, has_manifest: true, has_xpcloud: true, tenant: true, status: 'ready', ui: { sidebar: { label: 'Workspace' } } }] }));
		if (p === `${M}/runs`) return route.fulfill(ok({ runs: [], count: 0, total: 0, next_cursor: '', as_of: iso(0) }));
		if (p === '/api/v1/identity/personal-access-tokens') return route.fulfill(ok({ tokens: [] }));
		if (p === `${M}/apps/${APP}/config`) { const yaml = (results ? SPEC.replaceAll('{name: score, better: higher}', '{name: failing, better: lower}').replace('  run: manual\n', '  run: manual\n  inputs: {cost_limit_usd: "20"}\n') : SPEC) + (labels ? LABELS : ''); return route.fulfill(ok({ app: APP, yaml, bytes: yaml.length, sha: 'spec1' })); }
		if (p === `${M}/workflows`) return route.fulfill(ok({ workflows: AREAS.map(([loop, title]) => ({ slug: `${APP}:${loop}`, kind: 'scheduled', app: APP, loop, name: loop, display_name: title, schedule: '@trigger', definition: { name: loop }, ...(results?.[loop] ? { last_run_ts: T0 - 1210, last_run_ok: true, last_result: results[loop] } : {}) })), count: AREAS.length, as_of: iso(0) }));
		if (p === `${M}/experiments` || p === `${M}/apps/${APP}/experiments`) return route.fulfill(ok({ experiments: exps.map((e) => ({ ...e, app: APP })), count: exps.length }));
		if (p.startsWith(`${M}/apps/${APP}/experiments/`)) { const e = [...EXPS, ...exps].find((x) => x.id === p.split('/').pop()); return route.fulfill(e ? ok({ ...e, series: [] }) : json(404, { ret_code: 1404, message: 'no' })); }
		if (p === `${M}/apps/${APP}/data` && u.searchParams.get('tool') === 'proposals') return route.fulfill(ok({ proposals: PROPOSALS }));
		if (p === `${M}/cycles`) { const c = CYCLES[u.searchParams.get('loop') || ''] ?? []; return route.fulfill(ok({ cycles: c, count: c.length })); }
		if (p === `${M}/refs/resolve`) {
			const ref = u.searchParams.get('ref') || '';
			return route.fulfill(json(200, { ref, app: APP, owner: 'u-1', is_owner: true, clone_url: `https://xp.io/${OWNER}/${APP}.git`, checkout: { kind: 'branch', value: 'cc/fix-mcp-memory' }, path: 'notes/fix-mcp-memory.md', ...resolve }));
		}
		// xp.io's reads on this origin: the branches that exist and their files.
		if (p.startsWith('/xpcloud-api/repos/')) {
			if (!p.startsWith(`/xpcloud-api/repos/${OWNER}/${APP}/`)) return route.fulfill(json(404, { detail: 'repo not found' }));
			if (st.notes === 'spa') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html></html>' });
			const branch = p.endsWith('/resolve_ref') ? (u.searchParams.get('spec') || '').replace('refs/heads/', '') : '';
			if (branch) return branch === 'main' || Object.hasOwn(st.notes, branch.replace('cc/', '')) ? route.fulfill(json(200, { ref: branch, sha: SHA, kind: 'branch' })) : route.fulfill(json(404, { detail: 'unparseable version spec' }));
			const text = p.endsWith('/repos.yaml') ? repos : st.notes[p.split('/notes/')[1]?.replace('.md', '')];
			return route.fulfill(text ? json(200, { path: p, ref: SHA, content: text }) : json(404, { detail: 'blob not found' }));
		}
		if (p === '/api/v1/repos') return route.fulfill(json(200, { repos: [] }));
		if (p === '/api/v1/skills/catalog') return route.fulfill(json(200, { cards: [] }));
		if (['xhr', 'fetch', 'eventsource'].includes(req.resourceType())) { st.unmocked.add(p); return route.fulfill(json(404, { ret_code: 404, message: 'fixture: not mocked' })); }
		return route.continue();
	});
	const page = await ctx.newPage();
	const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
	return { ctx, page, st, errs };
}

const url = (q = '') => `${BASE}/studio/apps/${APP}${q}`;
const settle = async (page) => { await page.locator('[data-kind], table, [data-exp-id], [data-testid="claude-code-button"]').first().waitFor({ timeout: 60000 }); await page.waitForTimeout(3500); };
/** What a person can read, and what a screen reader or a hover says. */
const words = (page) => page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[aria-label],[title],[placeholder]')].map((e) => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('placeholder')].filter(Boolean).join(' | '))].join('\n'));
const VIEWS = [['graph', ''], ['list', '?view=list'], ['flat', '?view=tree'], ['workflow', '?wf=mcp'], ['workflow-empty', '?wf=docs'], ['experiment', '?exp=fix-mcp-memory'], ['experiment-done', '?exp=task-3'], ['run', `/w/mcp/r/${CYCLES.mcp[0].ts}`], ['suggestion', '?suggestion=flaky-login']];
/** ONLY=<width>-<light|dark> and PART=<one of words, work, delivery, notes, status, switch, cloud, now, repos, graph, plain> run a piece, so that pieces can run side by side. */
const part = (name) => !process.env.PART || process.env.PART === name;
const b = await launchBrowser(chromium);

if (process.env.TEXT) {
	const out = [];
	for (const [width, height, phone] of [[1500, 940, false], [390, 844, true]]) for (const [name, q] of VIEWS) {
		const { ctx, page } = await context(b, { width, height, phone, labels: false, routes: false });
		await page.clock.setFixedTime(T0 * 1000);
		await page.addInitScript(() => { Math.random = () => 0.42; });
		await page.goto(url(q), { waitUntil: 'domcontentloaded' });
		await settle(page);
		// The camera decides which dots carry their text at a given moment: compare each different line once.
		out.push(`##### ${width}px ${name}\n${[...new Set((await words(page)).split('\n'))].sort().join('\n')}`);
		await page.screenshot({ path: `${OUT}/plain-${width}-${name}.png` });
		await ctx.close();
	}
	writeFileSync(process.env.TEXT, out.join('\n'));
	await b.close();
	process.exit(0);
}

for (const [width, height, phone] of [[1500, 940, false], [390, 844, true], [1440, 900, false], [1024, 768, false]]) for (const dark of [false, true]) {
	if ((width === 1440 || width === 1024) && !['now', 'repos'].includes(process.env.PART)) continue;
	if (process.env.ONLY && process.env.ONLY !== `${width}-${dark ? 'dark' : 'light'}`) continue;
	const tag = `${width}-${dark ? 'dark' : 'light'}`;
	// Beside the open chat the graph has too little room at this width: the chat is put away first.
	const roomForGraph = async (page) => { if (width !== 1024) return; await page.mouse.click(986, 28); await page.locator('[data-kind]').first().waitFor({ timeout: 20000 }); await page.waitForTimeout(3000); };
	const shot = (page, n) => page.screenshot({ path: `${OUT}/${tag}-${n}.png` });
	// 0. a young app opens with every link inside the map (on a phone the cards at the right go first)
	if (part('graph') && !phone) for (const [name, q] of [['graph', ''], ['flat', '?view=tree']]) {
		const { ctx, page } = await context(b, { width, height, phone, dark, exps: EXPS.slice(0, 2) });
		await page.goto(url(q), { waitUntil: 'domcontentloaded' });
		await settle(page);
		const cut = await page.evaluate(() => {
			const links = [...document.querySelectorAll('[data-edge]')].filter((e) => e.getBoundingClientRect().width);
			const box = links[0]?.closest('svg')?.getBoundingClientRect();
			return links.length ? { n: links.length, left: Math.round(Math.min(...links.map((e) => e.getBoundingClientRect().left)) - box.left) } : null;
		});
		assert(!!cut && cut.left >= 0, `${tag} ${name}: no link of a young app is cut off at the left (${JSON.stringify(cut)})`);
		await shot(page, `young-${name}`);
		await ctx.close();
	}
	// 1. the app's own words, on every view
	if (part('words')) for (const [name, q] of VIEWS) {
		const { ctx, page, errs } = await context(b, { width, height, phone, dark });
		await page.goto(url(q), { waitUntil: 'domcontentloaded' });
		await settle(page);
		const t = await words(page);
		if (!dark) writeFileSync(`${OUT}/words-${width}-${name}.txt`, t);
		assert(errs.length === 0, `${tag} ${name}: no page errors ${errs.join(' | ').slice(0, 200)}`);
		assert(/\b(session|area|attempt|check|finding)s?\b/i.test(t), `${tag} ${name}: the app's own words show`);
		assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag} ${name}: no sideways scroll`);
		await shot(page, name);
		await ctx.close();
	}
	// 2. the work on the experiments, from the read and then from frames alone
	if (part('work')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark });
		await page.goto(url('?exp=task-6'), { waitUntil: 'domcontentloaded' });
		const box = page.locator('[data-exp-work]');
		await box.first().waitFor({ timeout: 60000 });
		assert(await box.locator('[data-work-terminal="waiting"]').count() === 1, `${tag} work: the terminal that needs the person is said`);
		assert(await box.locator('[data-work-pr]').count() === 2 && await box.locator('a').count() === 0, `${tag} work: links that are not https are plain text`);
		await page.waitForTimeout(1500);
		await box.first().scrollIntoViewIfNeeded(); await shot(page, 'work-panel');
		const before = { ...st.reads };
		await page.evaluate(([app]) => {
			window.__frame({ type: 'a_new_kind', run: { run_id: 'x', app } });
			window.__frame({ type: 'work', app, experiment: 'task-6', work: { prs: [{ repo: 'acme/tools', number: 266, state: 'merged', checks: 'passing', url: 'https://github.com/acme/tools/pull/266' }], preview_url: 'https://preview.example.com/c', as_of: new Date().toISOString() } });
			window.__frame({ type: 'terminal', terminal: { terminal_id: 't-review' }, gone: true });
		}, [APP]);
		await box.locator('[data-work-preview] a').waitFor({ timeout: 5000 });
		assert(await box.locator('[data-work-terminal]').count() === 0 && await box.locator('a[href="https://github.com/acme/tools/pull/266"]').count() === 1, `${tag} work: frames change the pull request and close the terminal`);
		await page.waitForTimeout(8000);
		assert(st.reads.terminals === before.terminals && st.reads.work === before.work, `${tag} work: frames cause no read and nothing polls (${JSON.stringify(st.reads)})`);
		const opened = await page.evaluate(() => { const n = window.__streams; window.__drop(); return n; });
		await page.waitForFunction((n) => window.__streams > n, opened, { timeout: 20000 });
		await page.waitForTimeout(800);
		assert(st.reads.terminals > before.terminals && st.reads.work > before.work, `${tag} work: both lists are read again when the stream reconnects`);
		assert(errs.length === 0, `${tag} work: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
	}
	// 2a. where a pull request's delivery is; looked at again by itself only while one is moving
	if (part('delivery')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark });
		const PR = (number, state, delivery) => ({ repo: 'acme/tools', number, state, checks: 'passing', url: `https://github.com/acme/tools/pull/${number}`, delivery });
		const set = (first) => { st.work = { 'fix-mcp-memory': { prs: [PR(265, 'open', first), PR(266, 'merged', DELIVERY('failed', 6, 'failed', { detail: 'the smoke test answered 502 on /api/v1/health three times' })), PR(267, 'open', DELIVERY('done', 8, 'done', { trial: true }))], preview_url: null, as_of: iso(300) } }; };
		set(DELIVERY('waiting', 3, 'waiting'));
		await page.clock.install();
		await page.goto(url('?exp=fix-mcp-memory'), { waitUntil: 'domcontentloaded' });
		const at = page.locator('[data-exp-work] [data-work-delivery]');
		await at.first().waitFor({ timeout: 60000 });
		const text = await page.locator('[data-exp-work]').first().innerText();
		for (const w of ['Delivery: waiting for your approval', 'Delivery failed at: canary', 'answered 502', 'Trial run passed (a trial ships nothing itself)']) assert(text.includes(w), `${tag} delivery: says "${w}"`);
		assert(await at.first().locator('[data-step]').count() === 8, `${tag} delivery: all eight steps`);
		assert(await page.evaluate(() => { const e = document.querySelector('[data-exp-work]'); return e.scrollWidth <= e.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1; }), `${tag} delivery: fits the panel`);
		await page.waitForTimeout(1500);
		await page.locator('[data-exp-work]').first().scrollIntoViewIfNeeded(); await shot(page, 'delivery');
		// The one that waits has a button; nothing is sent before the person says yes, and a refusal is said in the dialog.
		const button = page.locator('[data-release]');
		assert(await button.count() === 1, `${tag} delivery: one button, on the one that waits`);
		await button.click();
		const ask = page.locator('[data-slot="dialog-content"]');
		await ask.getByText('acme/tools #265, commit 0123456789ab').waitFor({ timeout: 5000 });
		await shot(page, 'release');
		await ask.getByRole('button', { name: 'Cancel' }).click();
		assert(st.approved.length === 0, `${tag} delivery: Cancel sends nothing`);
		st.refuse = 'nothing was released: it is for another commit than the one you saw; reload the page';
		await button.click(); await ask.getByRole('button', { name: 'Release' }).click();
		await ask.getByRole('alert').getByText('another commit').waitFor({ timeout: 5000 });
		st.refuse = null; set(DELIVERY('running', 4, 'running'));
		await ask.getByRole('button', { name: 'Release' }).click();
		await ask.waitFor({ state: 'detached', timeout: 5000 });
		await page.getByText('Delivery: merging').first().waitFor({ timeout: 5000 });
		assert(await button.count() === 0 && JSON.stringify(st.approved.at(-1)) === JSON.stringify({ run: 'deliver-tools-265-0123456789ab', body: { commit: '0123456789ab' } }), `${tag} delivery: released, for the commit shown`);
		let n = st.reads.work;
		set(DELIVERY('done', 8, 'done'));
		await page.clock.runFor(31_000);
		await page.getByText('Delivered', { exact: true }).first().waitFor({ timeout: 5000 });
		assert(st.reads.work === n + 1, `${tag} delivery: read once more after 30 s (${n} -> ${st.reads.work})`);
		n = st.reads.work;
		await page.clock.runFor(95_000); await page.waitForTimeout(500);
		assert(st.reads.work === n, `${tag} delivery: not read again once it ended`);
		assert(errs.length === 0, `${tag} delivery: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
	}
	// 2a'. the notes of a session and how its last check ended; read again when its branch gets a push
	if (part('notes')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark });
		st.notes = { 'fix-mcp-memory': NOTES() };
		await page.goto(url('?exp=fix-mcp-memory'), { waitUntil: 'domcontentloaded' });
		const at = page.locator('[data-exp-notes]').first(), last = page.locator('[data-exp-last-check]').first();
		await at.waitFor({ timeout: 60000 }); await page.waitForTimeout(1500);
		const t = await at.innerText();
		assert(/Stop the server from growing/.test(t) && /<img src=x/.test(t) && /Finished step 5/.test(t) && !/Finished step 1\b/.test(t) && !/Open questions/.test(t), `${tag} notes: goal, next and the latest work, as plain text`);
		assert(await last.getAttribute('data-exp-last-check') === 'failing' && /Last check[\s\S]*1 of 2 passed[\s\S]*unit tests[\s\S]*passed · 27s[\s\S]*types[\s\S]*failed · 2m 40s/i.test(await last.innerText()), `${tag} notes: how the last check ended (${(await last.innerText()).replace(/\s+/g, ' ')})`);
		assert(!/No checks/.test(await page.locator('body').innerText()), `${tag} notes: it does not say that nothing was checked`);
		await at.scrollIntoViewIfNeeded(); await shot(page, 'notes');
		await at.getByRole('button', { name: /Show 2 more/ }).click();
		assert(/Finished step 1\b/.test(await at.innerText()), `${tag} notes: the rest on request`);
		assert(await page.evaluate(() => ['[data-exp-notes]', '[data-exp-last-check]'].every((s) => { const e = document.querySelector(s); return e.scrollWidth <= e.clientWidth + 1; })), `${tag} notes: fits the panel`);
		st.notes = { 'fix-mcp-memory': NOTES('').replace('Stop the server', 'Now stop the server') };
		await page.evaluate(([app]) => window.__frame({ type: 'app_git', app_git: { app, ref: 'refs/heads/cc/fix-mcp-memory', sha: 'e4cf30b3bf481ebe52da84ec8ccd616143b9c1b9', tag: null, published: false, pushed_at: new Date().toISOString(), client: 'git', sync: 'synced' } }), [APP]);
		await page.getByText('Now stop the server').first().waitFor({ timeout: 5000 });
		assert(await last.count() === 0, `${tag} notes: a push of the session is shown at once`);
		assert(errs.length === 0, `${tag} notes: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
	}
	// ... and where there are none (an older plugin, or a host without the route), nothing is claimed
	if (part('notes')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark });
		st.notes = 'spa';
		await page.goto(url('?exp=task-4'), { waitUntil: 'domcontentloaded' });
		await page.getByText('No checks are saved here yet').first().waitFor({ timeout: 60000 });
		assert(await page.locator('[data-exp-notes], [data-exp-last-check]').count() === 0, `${tag} notes: none, and it says how to run a check`);
		assert(errs.length === 0, `${tag} notes: no page errors without them ${errs.join(' | ').slice(0, 200)}`);
		await page.goto(url('?suggestion=flaky-login'), { waitUntil: 'domcontentloaded' });
		await page.locator('text=Fails: The login test passes every time >> visible=true').first().waitFor({ timeout: 60000 });
		assert(!/Flaky.login/i.test(await words(page)), `${tag} finding: named by what fails, not by its id`);
		await ctx.close();
	}
	// 2b. tracked work's own status, and which cc/ branches count as drafts
	if (part('status')) for (const labels of [true, false]) {
		const { ctx, page, errs } = await context(b, { width, height, phone, dark, labels });
		await page.goto(url('?view=list'), { waitUntil: 'domcontentloaded' });
		await page.locator('table, [data-row-work]').first().waitFor({ timeout: 60000 }); await page.waitForTimeout(2500);
		const t = await words(page);
		if (labels) assert(!/records no results|Can't start/.test(t) && /Not started yet/.test(t) && /Open in a terminal, needs you/.test(t) && /PR open/.test(t), `${tag} status: a session stands where its terminal and PRs stand`);
		else assert(/records no results/.test(t) && /Can't start/.test(t) && !/PR open/.test(t), `${tag} status: an app without the label keeps its words`);
		await shot(page, labels ? 'status-list' : 'status-list-plain');
		await page.evaluate(([app]) => { for (const br of ['main', 'cc/fix-mcp-memory', 'cc/task-6', 'cc/something-else']) window.__frame({ type: 'app_git', app_git: { app, ref: `refs/heads/${br}`, sha: 'e4cf30b3bf481ebe52da84ec8ccd616143b9c1b9', tag: null, published: false, pushed_at: new Date().toISOString(), client: 'git', sync: 'synced' } }); }, [APP]);
		await page.waitForTimeout(1500);
		const chip = await page.locator('[data-app-git]').first().innerText();
		if (!phone) assert(chip.includes(labels ? '1 draft' : '3 drafts') && !(labels && /drafts/.test(chip)), `${tag} drafts: ${labels ? "a session's own branch is not counted" : 'every branch is counted'} (${chip.replace(/\s+/g, ' ').trim()})`);
		assert(errs.length === 0, `${tag} status: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
	}
	// 3. "Switch main to this": waiting, then done; refused with its command; a closed terminal
	if (part('switch')) for (const how of ['done', 'refused', 'cancelled', 'gone', 'down']) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark, open: how === 'gone' || how === 'down' ? how : 'ok', resolve: { session_id: SID, machine: 'office', project_dir: "/home/me/it's here" } });
		await page.goto(url('?exp=fix-mcp-memory'), { waitUntil: 'domcontentloaded' });
		const cc = page.locator(`[data-claude-code="experiment:${APP}/fix-mcp-memory"]`).first();
		await cc.waitFor({ timeout: 60000 }); await page.waitForTimeout(1000); await cc.click();
		await page.locator('[data-cc-switch-to]').waitFor({ timeout: 15000 });
		const blocks = await page.locator('[data-cc-step] [data-testid="cc-command-block"]').count();
		if (how === 'done') { assert(blocks > 0, `${tag} switch: today's commands stay`); assert((await page.locator('[data-cc-typed]').innerText()).includes('/lumid:sessions fix-mcp-memory') && await page.locator('[data-cc-resume]').count() === 0 && !(await page.locator('[data-cc-first-time]').getAttribute('open') !== null), `${tag} switch: a command to type in Claude Code, the shell steps folded`); await shot(page, 'switch-offer'); }
		const pick = page.getByLabel('Which terminal');
		assert(await page.locator('[data-cc-switch-to]').isDisabled() && await pick.inputValue() === '', `${tag} switch ${how}: two terminals and nothing to go by: the person chooses`);
		await pick.selectOption('t-main');
		await page.locator('[data-cc-switch-to="t-main"]').click();
		if (how !== 'gone' && how !== 'down') {
			await page.locator('[data-cc-switch-state="waiting"]').waitFor({ timeout: 5000 });
			assert(JSON.stringify(st.opened) === JSON.stringify([{ id: 't-main', body: { ref: `experiment:${APP}/fix-mcp-memory` } }]), `${tag} switch ${how}: sends the ref and nothing else`);
			if (how === 'done') await shot(page, 'switch-waiting');
			await page.evaluate((status) => window.__frame({ type: 'terminal_request', terminal_id: 't-main', request_id: 'r-1', status, reason: status === 'refused' ? 'that session belongs to another folder' : status === 'cancelled' ? 'replaced by a newer request' : '' }), how);
		}
		const end = page.locator(`[data-cc-switch-state="${how === 'gone' || how === 'down' ? 'failed' : how}"]`);
		await end.waitFor({ timeout: 5000 });
		if (how === 'refused') assert((await end.innerText()).includes(`'/home/me/it'\\''s here'`), `${tag} switch: the folder is quoted`);
		if (how !== 'done' && how !== 'cancelled') assert((await end.innerText()).includes(`claude --resume`), `${tag} switch ${how}: says why and gives the command`);
		assert(await page.locator('[data-cc-step] [data-testid="cc-command-block"]').count() === blocks, `${tag} switch ${how}: today's commands are still there`);
		await end.scrollIntoViewIfNeeded(); await shot(page, `switch-${how}`);
		if (how === 'done') {
			// The same terminal in a new process, linked now: remembered by its name and machine.
			st.terminals = [TERMINALS[1], term({ terminal_id: 't-main-2', project_dir: '/Users/me/lumid' })];
			await page.reload({ waitUntil: 'domcontentloaded' });
			await cc.waitFor({ timeout: 60000 }); await page.waitForTimeout(1000); await cc.click();
			await page.locator('[data-cc-switch-to="t-main-2"]').waitFor({ timeout: 15000 });
			assert(await page.locator('[data-cc-switch-to="t-main-2"]').isEnabled(), `${tag} switch: the last terminal used is offered again after it linked to a folder`);
		}
		assert(errs.length === 0, `${tag} switch ${how}: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
	}
	// 3b. a session in the cloud: said on the page, and only brought back, on its own computer
	if (part('cloud')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark, resolve: { session_id: SID, machine: 'macbook', project_dir: '/home/me/x' } });
		const C = (o) => ({ id: 'c-1', name: 'fix-mcp-memory', ref: `experiment:${APP}/fix-mcp-memory`, claude_session_id: SID, sandbox_id: 'sbx-1', machine: 'macbook', started_at: iso(600), ends_at: iso(-7 * 3600), state: 'busy', needs: '', last_seen: iso(5), ...o });
		st.cloud = C({});
		st.terminals = [term({}), term({ terminal_id: 't-old', name: 'old copy', claude_session_id: SID, ref: `experiment:${APP}/fix-mcp-memory` }), term({ terminal_id: 't-far', name: 'far', machine: 'office', claude_session_id: 's-9' })];
		await page.goto(url('?exp=fix-mcp-memory'), { waitUntil: 'domcontentloaded' });
		const row = page.locator('[data-exp-work] [data-work-cloud]').first();
		await row.waitFor({ timeout: 60000 });
		assert(/In the cloud, working/.test(await row.innerText()) && /turn your computer off/.test(await row.innerText()), `${tag} cloud: working, and the computer can be off`);
		await page.evaluate((s) => window.__frame({ type: 'cloud_session', session: s }), C({ state: 'waiting', needs: 'Bash' }));
		await page.locator('[data-work-cloud="waiting"]').first().waitFor({ timeout: 5000 });
		assert(/needs you[\s\S]*permission to use Bash/.test(await row.innerText()), `${tag} cloud: a frame says it needs you, and why`);
		assert(await page.evaluate(() => { const e = document.querySelector('[data-exp-work]'); return e.scrollWidth <= e.clientWidth + 1; }), `${tag} cloud: fits the panel`);
		await page.waitForTimeout(1200); await row.scrollIntoViewIfNeeded(); await shot(page, 'cloud-panel');
		const cc = page.locator(`[data-claude-code="experiment:${APP}/fix-mcp-memory"]`).first();
		st.cloud = C({ state: 'waiting', needs: 'Bash' });
		await cc.click();
		await page.locator('[data-cc-switch-to="t-main"]').waitFor({ timeout: 15000 });
		const box = page.getByRole('dialog', { name: 'Open in Claude Code' });
		const t = await box.innerText();
		assert(/Bring it back to main/.test(t) && await page.getByLabel('Which terminal').count() === 0, `${tag} cloud: only a terminal on its own computer, never the one with the old copy`);
		assert(!/claude --resume|claude attach|git clone/.test(t) && await page.locator('[data-cc-first-time]').count() === 0 && t.includes('/lumid:sessions fix-mcp-memory'), `${tag} cloud: no shell command that would open the old copy`);
		await shot(page, 'cloud-dialog');
		await page.locator('[data-cc-switch-to="t-main"]').click();
		await page.locator('[data-cc-switch-state="waiting"]').waitFor({ timeout: 5000 });
		assert(JSON.stringify(st.opened) === JSON.stringify([{ id: 't-main', body: { ref: `experiment:${APP}/fix-mcp-memory` } }]), `${tag} cloud: sends the ref and nothing else`);
		await page.evaluate(() => window.__frame({ type: 'terminal_request', terminal_id: 't-main', request_id: 'r-1', status: 'refused', reason: 'It is still in the cloud: the sandbox did not answer. Try again.' }));
		const no = page.locator('[data-cc-switch-state="refused"]');
		await no.waitFor({ timeout: 5000 });
		assert(/still in the cloud/.test(await no.innerText()) && !/claude --resume|Run this/.test(await no.innerText()), `${tag} cloud: a refusal gives no shell command either`);
		await no.scrollIntoViewIfNeeded(); await shot(page, 'cloud-refused');
		await page.evaluate(() => window.__frame({ type: 'cloud_session', session: null }));
		await page.locator('[data-cc-cloud]').waitFor({ state: 'detached', timeout: 5000 });
		assert(await page.locator('[data-cc-send]').count() === 1 && await page.locator('[data-work-cloud]').count() === 0, `${tag} cloud: back again, the page and the dialog say so`);
		assert(errs.length === 0, `${tag} cloud: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
	}
	// 3c. what a check found is the area's colour; the strip on top; what sleeps is out of the way and can be woken
	if (part('now')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark, exps: MONTH.exps, results: { mcp: { failing: 0, checks: 9, skipped: 0, summary: 'All 9 checks pass', cost_usd: 3.2 }, studio: { failing: 3, checks: 24, skipped: 1, summary: '3 of 24 checks fail' }, data: { failing: 1, checks: 6, skipped: 0 } } });
		const PR = (number, over) => ({ repo: 'acme/tools', number, state: 'open', checks: 'passing', url: `https://github.com/acme/tools/pull/${number}`, ...over });
		st.terminals = [term({}), term({ terminal_id: 't-1', name: 'review', state: 'waiting', ref: `experiment:${APP}/s-1` }), term({ terminal_id: 't-2', name: 'phone', state: 'busy', ref: `experiment:${APP}/s-2` })];
		st.work = { 's-0': { prs: [PR(270, { delivery: DELIVERY('waiting', 3, 'waiting') })], as_of: iso(60) }, 's-3': { prs: [PR(271, { checks: 'failing' }), PR(272, { checks: 'failing' })], as_of: iso(60) }, 's-4': { prs: [PR(273, { checks: 'failing' })], as_of: iso(60) }, 's-5': { prs: [PR(274, { delivery: DELIVERY('running', 1, 'running') })], as_of: iso(60) } };
		await page.goto(url(), { waitUntil: 'domcontentloaded' });
		const strip = page.locator('[data-now="busy"]');
		await strip.waitFor({ timeout: 60000 }); await settle(page);
		await page.locator('[data-now-item="exp:s-0"]').waitFor(); await roomForGraph(page);
		const t = await strip.innerText();
		assert((await strip.locator('[data-now-group]').evaluateAll((g) => g.map((e) => e.dataset.nowGroup))).join() === 'review,input,working,failing' && /3 of 24 checks fail/.test(t) && /\$3\.20 of \$20 in the last 24 h/.test(t), `${tag} now: groups in order, and the cost (${t.replace(/\s+/g, ' ').slice(0, 300)})`);
		assert(await page.locator('[data-kind="experiment"]').count() === 25, `${tag} now: archived sessions are not on the graph`);
		assert(await page.evaluate(() => { const e = document.querySelector('[data-now]'); return e.scrollWidth <= e.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1; }), `${tag} now: fits`);
		await shot(page, 'now');
		await strip.locator('[data-now-item="wf:studio"]').click();
		const panel = page.getByRole('dialog', { name: 'Area: Studio pages' });
		await panel.waitFor({ timeout: 10000 });
		assert(await panel.getByText(/3 of 24 checks fail/).first().waitFor({ timeout: 10000 }).then(() => true, () => false), `${tag} now: an item opens its place, which says the same`);
		await page.waitForTimeout(1500); await shot(page, 'now-area');
		await panel.getByRole('button', { name: 'Close', exact: true }).click();
		await page.locator('[data-archived-toggle]').click();
		await page.locator('table').waitFor();
		const rows = await page.locator('tbody').innerText();
		assert((rows.match(/part 3/g) ?? []).length === 5 && !/part 2/.test(rows), `${tag} archived: the toggle lists them alone`);
		await shot(page, 'archived-list');
		await page.locator('[data-archived-toggle]').click();
		if (!phone) {
			await page.getByRole('button', { name: 'List', exact: true }).click().catch(() => page.getByRole('radio', { name: 'List' }).click());
			await page.locator('table').waitFor();
			assert(!/Invite by link, part 3/.test(await page.locator('tbody').innerText()), `${tag} archived: not in the normal list`);
			await page.getByPlaceholder(/^Find/).fill('invite by link, part 3');
			assert(/part 3/.test(await page.locator('tbody').innerText()), `${tag} archived: the search finds it`);
		}
		await page.goto(url('?exp=s-29'), { waitUntil: 'domcontentloaded' });
		await page.locator('[data-exp-archived]').waitFor({ timeout: 60000 }); await page.waitForTimeout(1500);
		await shot(page, 'archived-panel');
		await page.getByLabel('Which terminal').selectOption('t-main');
		await page.locator('[data-exp-archived] [data-cc-switch-to="t-main"]').click();
		await page.locator('[data-cc-switch-state="waiting"]').waitFor({ timeout: 5000 });
		assert(JSON.stringify(st.opened) === JSON.stringify([{ id: 't-main', body: { ref: `experiment:${APP}/s-29` } }]), `${tag} archived: Wake up asks the terminal with the session's ref`);
		st.terminals = []; await page.reload({ waitUntil: 'domcontentloaded' });
		await page.locator('[data-wake-up]').click({ timeout: 60000 });
		await page.getByRole('dialog', { name: 'Open in Claude Code' }).getByText('/lumid:sessions s-29').waitFor({ timeout: 10000 });
		assert(errs.length === 0, `${tag} now: no page errors ${errs.join(' | ').slice(0, 200)}`);
		await ctx.close();
		// Nothing to say: one calm line. An app without its own words has no strip at all.
		for (const labels of [true, false]) {
			const { ctx, page } = await context(b, { width, height, phone, dark, labels, exps: MONTH.exps });
			await page.route('**/api/v1/me/terminals', (r) => r.fulfill(json(200, { terminals: [] }))); await page.route('**/work', (r) => r.fulfill(json(200, { work: {} })));
			await page.goto(url(), { waitUntil: 'domcontentloaded' }); await settle(page); await roomForGraph(page);
			if (labels) { assert(await page.locator('[data-now="calm"]').count() === 1, `${tag} now: nothing to say is one line`); await shot(page, 'now-calm'); }
			else assert(await page.locator('[data-now], [data-archived-toggle], [data-value="repo"]').count() === 0 && await page.locator('[data-kind="experiment"]').count() === 30, `${tag} now: another app looks as before`);
			await ctx.close();
		}
	}
	// 3d. the repositories the app works on, and what is known about them
	if (part('repos')) {
		const { ctx, page, st, errs } = await context(b, { width, height, phone, dark, exps: MONTH.exps, repos: `${REPOS}  - {id: "../bad", remote: "https://github.com/acme/bad"}\n`, results: { studio: { failing: 3, checks: 24 } } });
		const PR = (repo, number, over) => ({ repo, number, state: 'open', checks: 'passing', url: `https://github.com/acme/tools/pull/${number}`, ...over });
		st.terminals = [term({}), term({ terminal_id: 't-1', name: 'review', state: 'busy', ref: `experiment:${APP}/s-3` })];
		st.work = Object.fromEntries(MONTH.exps.map((e, i) => [e.id, { prs: i === 0 ? [PR(SLUG(0), 812, { delivery: DELIVERY('waiting', 3, 'waiting') })] : [], repos: IN(i), as_of: iso(60) }]));
		await page.goto(url(), { waitUntil: 'domcontentloaded' }); await settle(page);
		const byRepo = page.getByRole('radio', { name: 'By repository' });
		await roomForGraph(page);
		assert(await page.locator('[data-kind="workflow"]').count() === 6 && await page.getByRole('radio', { name: 'By area' }).getAttribute('aria-checked') === 'true', `${tag} repos: by area first`);
		await shot(page, 'repos-by-area');
		await byRepo.click(); await page.locator('[data-kind="repo"]').first().waitFor({ timeout: 20000 }); await page.waitForTimeout(3000);
		assert(await page.locator('[data-kind="repo"]').count() === RID.length + 1 && await page.locator('[data-kind="experiment"]').count() === 25 && await page.locator('[data-kind="workflow"]').count() === 0, `${tag} repos: all of them, one place for sessions without one, and every session once`);
		assert(/\.\.\/bad/.test(await page.locator('[data-repos-skipped]').innerText()), `${tag} repos: a bad entry is named`);
		assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag} repos: fits`);
		await shot(page, 'repos');
		await page.reload({ waitUntil: 'domcontentloaded' }); await settle(page);
		assert(await page.locator('[data-kind="repo"]').count() === RID.length + 1, `${tag} repos: the choice is kept`);
		if (!phone) { await page.getByRole('radio', { name: 'Flat' }).click(); await page.waitForTimeout(3000); await shot(page, 'repos-flat'); await page.getByRole('radio', { name: 'Tilted' }).click(); await page.waitForTimeout(2000); }
		const open = async (id) => { await page.locator(`[data-kind="repo"] > button[aria-label^="${id}:"]`).dispatchEvent('click'); const d = page.locator(`[data-repo-panel="${id}"]`); await d.waitFor({ timeout: 10000 }); await page.waitForTimeout(1500); return d; };
		const panel = await open(RID[0]);
		const t = await panel.innerText();
		assert(/#812/.test(t) && /<b>now<\/b>/.test(t) && /Waiting for your approval/i.test(t) && /as of 4 min ago/.test(t) && await panel.locator('a[href^="javascript"]').count() === 0, `${tag} repos: the panel, with titles as plain text`);
		await shot(page, 'repo-panel');
		const reads = st.reads.repos; st.report.repos[RID[0]].checks = 'failing';
		await page.evaluate((app) => window.__frame({ type: 'repos', app, as_of: new Date().toISOString() }), APP);
		await page.waitForFunction((id) => /checks failing/.test(document.querySelector(`[data-repo-panel="${id}"] dl`)?.textContent ?? ''), RID[0], { timeout: 10000 });
		assert(st.reads.repos === reads + 1, `${tag} repos: read again when the stream says so`);
		await panel.locator('[data-repo-work]').click();
		await page.locator('[data-cc-block="What to say to Claude"]').waitFor();
		assert((await page.locator('[data-cc-block="What to say to Claude"]').innerText()).trim() === `I want to work on ${RID[0]}`, `${tag} repos: Work on this is a sentence for Claude`);
		await page.waitForTimeout(400); await shot(page, 'repo-work');
		await page.keyboard.press('Escape'); await page.locator('[data-cc-block]').waitFor({ state: 'detached' });
		await panel.locator('[data-repo-sessions] button').first().click();
		await page.getByRole('button', { name: `Back to ${RID[0]}` }).waitFor({ timeout: 10000 }); await page.waitForTimeout(1500);
		await shot(page, 'repo-session');
		await page.getByRole('button', { name: `Back to ${RID[0]}` }).click(); await panel.waitFor();
		const last = await open(RID.at(-1));
		assert(/No report about it yet/.test(await last.innerText()) && /stays in the folder/.test(await last.innerText()), `${tag} repos: nothing known says so; one that stays in place says so`);
		await shot(page, 'repo-none');
		const bad = await open(RID[4]);
		assert(/disk of node 2/.test(await bad.innerText()), `${tag} repos: failing health checks by name`);
		await shot(page, 'repo-failing');
		await bad.getByRole('button', { name: 'Close', exact: true }).click();
		await page.locator('[data-now-item="wf:studio"]').click();
		await page.getByRole('dialog', { name: 'Area: Studio pages' }).waitFor({ timeout: 10000 });
		assert(await page.locator('[data-kind="workflow"]').count() === 6, `${tag} repos: an area opens on the graph by area`);
		assert(errs.length === 0, `${tag} repos: no page errors ${errs.join(' | ').slice(0, 300)}`);
		await ctx.close();
	}
	// 4. a server without the routes, an app without labels: nothing new, and no error
	if (part('plain')) {
		const { ctx, page, errs } = await context(b, { width, height, phone, dark, labels: false, routes: false });
		await page.goto(url('?exp=fix-mcp-memory'), { waitUntil: 'domcontentloaded' });
		const cc = page.locator(`[data-claude-code="experiment:${APP}/fix-mcp-memory"]`).first();
		await cc.waitFor({ timeout: 60000 }); await page.waitForTimeout(1500); await cc.click();
		await page.locator('[data-testid="cc-command-block"]').first().waitFor({ timeout: 15000 });
		await page.waitForTimeout(800);
		assert(await page.locator('[data-testid="cc-switch"], [data-exp-work], [data-exp-terminal], [data-exp-pr], [data-exp-cloud], [data-work-cloud]').count() === 0, `${tag} plain: no switch and no work line`);
		assert(errs.length === 0 && !/not mocked/.test(await words(page)), `${tag} plain: no error shown`);
		await shot(page, 'plain-dialog');
		await ctx.close();
	}
}
assert(offsite.length === 0, `nothing off this machine was asked (${[...new Set(offsite)].slice(0, 3).join(', ')})`);
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nall passed');
process.exit(fails.length ? 1 : 0);
