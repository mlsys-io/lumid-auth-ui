// The Studio chat as Claude Code shows it (src/components/chat/claudeChat.ts): modes, questions, messages while it
// works, steps, commands, pictures, two chats at once, and the chat WITHOUT the server's flag, which must be as before.
// Everything comes from scripted streams in this file; localhost only.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5397 VITE_ME_API_BASE=http://localhost:5397 npx vite --port 5397 &
//   node e2e/chat-parity-mock.mjs http://localhost:5397
//
// PART=<one of ask, docked, question, plan, steer, steps, commands, pictures, chats, off> and ONLY=<1440|390> run a piece.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5397';
const OUT = process.env.OUT || '/tmp/chat-parity-preview';
mkdirSync(OUT, { recursive: true });
const fails = []; const offsite = [];
const assert = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ok = (data) => json(200, { ret_code: 0, message: 'ok', data });
const soon = (s) => new Date(Date.now() + s * 1000).toISOString();

const MODELS = [
	{ id: 'claude-code-sonnet', display_name: 'Claude Sonnet (Code)', default: true, app_tools: false, vision: true },
	{ id: 'claude-code-plain', display_name: 'Plain Model (Code)', default: false, app_tools: false, vision: false },
	{ id: 'small-chat', display_name: 'Small Chat', default: false },
];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOwajtBEmIY1TCqYfhqAADYKYgQv3FkqgAAAABJRU5ErkJggg==', 'base64');

async function open(b, { width, phone, flag = true, model = 'claude-code-sonnet', saved = [], at = '/studio' }) {
	const ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' });
	const st = { chats: new Map(saved.map((c) => [c.id, c])), posts: [], n: 0 };
	await ctx.addInitScript((m) => {
		if (!localStorage.getItem('studio_chat_model_v1')) localStorage.setItem('studio_chat_model_v1', m);
		// The turns: every frame is kept, so a reader that comes back gets them from the start, as from identity.
		const real = window.fetch.bind(window); const enc = new TextEncoder();
		const T = window.__T = { turns: JSON.parse(sessionStorage.getItem('mock_turns') || '{}'), last: Object.keys(JSON.parse(sessionStorage.getItem('mock_turns') || '{}')).at(-1), live: {}, calls: [], answer: 200, steer: 200, busy: null };
		const keep = () => sessionStorage.setItem('mock_turns', JSON.stringify(T.turns));
		const line = (f) => enc.encode(`data: ${JSON.stringify(f)}\n\n`);
		T.send = (frames, id = T.last) => { for (const f of frames) { T.turns[id].push(f); (T.live[id] ?? []).forEach((c) => { try { c.enqueue(line(f)); } catch { /* gone */ } }); } keep(); };
		T.end = (id = T.last) => { T.send([{ type: 'turn_stats', num_turns: 1 }, { type: 'done' }], id); (T.live[id] ?? []).forEach((c) => { try { c.close(); } catch { /* gone */ } }); T.live[id] = []; };
		const stream = (id, signal) => {
			const body = new ReadableStream({ start(c) { T.turns[id].forEach((f) => c.enqueue(line(f))); if (T.turns[id].at(-1)?.type === 'done') return c.close(); (T.live[id] ??= []).push(c); signal?.addEventListener('abort', () => { try { c.error(new DOMException('aborted', 'AbortError')); } catch { /* closed */ } }); } });
			return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
		};
		const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
		window.fetch = async (input, init) => {
			const url = typeof input === 'string' ? input : input.url ?? String(input);
			const at = url.indexOf('/me/agent/chat/'); if (at < 0) return real(input, init);
			const path = url.slice(at + 15).split('?')[0]; const body = init?.body ? JSON.parse(init.body) : null;
			if (path === 'prewarm') return new Response(null, { status: 204 });
			T.calls.push({ path, body });
			if (path === 'stream') {
				const id = T.last = body.stream_id;
				T.turns[id] = T.busy ? [T.busy, { type: 'done' }] : [{ type: 'turn_id', turn_id: `turn-${id}` }, ...(body.permission_mode ? [{ type: 'permission_mode', mode: T.runs ?? body.permission_mode, requested: body.permission_mode }] : []),
					{ type: 'capabilities', model: 'x', tools: ['Bash'], slash_commands: ['compact', 'context', 'usage', 'code-review', 'my-checks', 'vim'], skills: [] }];
				keep(); return stream(id, init.signal);
			}
			const [, id] = path.split('/');
			if (path.startsWith('stream/') && path.endsWith('/stop')) { T.send([{ type: 'stopped' }], id); T.end(id); return reply(200, {}); }
			if (path.startsWith('stream/')) return T.turns[id] ? stream(id, init?.signal) : reply(404, {});
			if (path === 'interrupt') { const t = body.turn_id.slice(5); T.send([{ type: 'stopped' }], t); T.end(t); return reply(200, {}); }
			if (path.endsWith('/answer')) { if (T.answer === 200) T.send([{ type: 'ask_done', ask_id: body.ask_id, answer: body.answer, by: 'you' }], path.split('/')[0]); return reply(T.answer, { ok: T.answer === 200, code: T.code }); }
			if (path.endsWith('/steer')) { if (T.steer === 200) setTimeout(() => T.send([{ type: 'steered', text: body.text }], path.split('/')[0]), 150); return reply(T.steer, { ok: T.steer === 200, code: 'over' }); }
			return reply(404, {});
		};
	}, model);
	await ctx.route('**/*', async (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname); const M = '/api/v1/me';
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { offsite.push(req.url()); return route.abort(); }
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'someone', email: 'someone@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === `${M}/agent/models`) return route.fulfill(ok({ models: flag ? MODELS : MODELS.map(({ vision, ...m }) => m), ...(flag ? { claude_code_chat: true } : {}) }));
		if (p === `${M}/chats` && req.method() === 'POST') {
			const c = req.postDataJSON(); const id = c.id || `new-${++st.n}`;
			st.chats.set(id, { ...c, id, title: st.chats.get(id)?.title || c.messages[0]?.content?.slice(0, 40), updated_at: soon(0) }); st.posts.push({ ...c, id });
			return route.fulfill(ok({ id }));
		}
		if (p === `${M}/chats`) return route.fulfill(ok({ chats: [...st.chats.values()].map(({ messages, ...c }) => ({ ...c, msg_count: messages.length })) }));
		if (p.startsWith(`${M}/chats/`)) { const c = st.chats.get(p.split('/').pop()); return route.fulfill(c ? ok(c) : json(404, {})); }
		if (p === `${M}/apps`) return route.fulfill(ok({ apps: [{ name: 'acme', has_manifest: true, tenant: true, status: 'ready' }] }));
		if (p === `${M}/runs/stream`) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': open\n\n' });
		if (p.startsWith('/api/')) return route.fulfill(req.method() === 'GET' ? json(404, { ret_code: 404, message: 'fixture: not mocked' }) : ok({}));
		return route.continue();
	});
	const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
	await page.goto(`${BASE}${at}`, { waitUntil: 'domcontentloaded' });
	const box = page.getByTestId('chat-composer'); await box.waitFor({ timeout: 90000 }).catch(async (e) => { console.log(`no chat at ${page.url()}`, errs, (await page.locator('body').innerText()).slice(0, 300)); throw e; });
	if (flag && model.startsWith('claude-code')) await page.locator('[data-claude-chat]').waitFor({ timeout: 30000 });
	await page.waitForTimeout(600);
	const calls = (path) => page.evaluate((x) => window.__T.calls.filter((c) => c.path === x || c.path.endsWith(`/${x}`)), path);
	return { ctx, page, st, errs, box, calls,
		send: (frames) => page.evaluate((f) => window.__T.send(f), frames).then(() => page.waitForTimeout(250)),
		end: () => page.evaluate(() => window.__T.end()).then(() => page.waitForTimeout(400)),
		set: (o) => page.evaluate((x) => Object.assign(window.__T, x), o),
		say: async (t) => { await box.fill(t); await box.press('Enter'); await page.waitForTimeout(400); },
		turns: () => calls('stream'),
		sideways: () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1) };
}

const call = (id, name, args, result = 'done', over = {}) => [{ type: 'tool_start', id, name, args }, { type: 'tool_call', id, name, args, ok: true, result: { content: result }, ...over }];
const EDIT = { file_path: '/work/site/src/login.ts', old_string: 'const wait = 5;\nretry(wait);', new_string: 'const wait = 30;\nconst times = 3;\nretry(wait, times);' };
const PATCH = { result_typed: { structuredPatch: [{ oldStart: 41, newStart: 41, oldLines: 4, newLines: 5, lines: [' export function login() {', '-  const wait = 5;', '-  retry(wait);', '+  const wait = 30;', '+  const times = 3;', '+  retry(wait, times);', ' }'] }] } };
const askCmd = (id, command, over = {}) => ({ type: 'ask', ask_id: id, kind: 'permission', tool: 'Bash', input: { command, description: 'Run the login tests' }, rules: [{ id: 'r1', label: 'npm test:*' }], expires_at: soon(1800), ...over });
const PLAN = '## Longer waits at login\n\n1. Read `login.ts` and its tests\n2. Wait 30 seconds instead of 5\n3. Run the tests\n\nNothing else changes.';

const part = (name) => !process.env.PART || process.env.PART === name;
const b = await launchBrowser(chromium);
for (const [width, phone] of [[1440, false], [390, true]]) {
	if (process.env.ONLY && process.env.ONLY !== String(width)) continue;
	const done = async (o, name) => { assert(!(await o.sideways()), `${width} ${name}: no sideways scroll`); assert(o.errs.length === 0, `${width} ${name}: no page errors ${o.errs.join(' | ').slice(0, 300)}`); await o.ctx.close(); };
	const shot = (o, n) => o.page.screenshot({ path: `${OUT}/${width}-${n}.png` });

	if (part('ask')) {
		const o = await open(b, { width, phone }); const { page } = o; const card = page.locator('[data-ask]');
		assert(await page.locator('[data-mode="ask"]').count() === 1, `${width} ask: a new chat is in Manual`);
		await o.box.press('Shift+Tab'); assert(await page.locator('[data-mode="accept_edits"]').count() === 1, `${width} ask: Shift+Tab goes to Accept edits`);
		await o.box.press('Shift+Tab'); assert(await page.locator('[data-mode="plan"]').count() === 1, `${width} ask: and to Plan`);
		await o.box.press('Shift+Tab'); assert(await page.locator('[data-mode="ask"]').count() === 1, `${width} ask: and back`);
		await page.locator('[data-mode]').click(); await shot(o, 'mode-menu'); await page.keyboard.press('Escape');
		await o.say('Make login wait longer');
		const t = (await o.turns())[0].body;
		assert(t.permission_mode === 'ask' && t.asks === true && !!t.stream_id, `${width} ask: the turn says its mode and that it can show questions`);
		await o.send([askCmd('a1', 'npm test -- login'), askCmd('a2', 'x', { tool: 'Edit', input: EDIT, rules: [{ id: 'accept_edits', label: 'accept edits' }] })]);
		assert(await card.count() === 1 && (await card.innerText()).includes('npm test -- login') && (await card.innerText()).includes('1 more after this'), `${width} ask: one question at a time, with the exact command`);
		await shot(o, 'ask-command');
		await page.waitForTimeout(800);
		await o.set({ answer: 500 }); await card.getByRole('button', { name: /^Yes$/ }).click(); await page.waitForTimeout(400);
		assert(await card.count() === 1, `${width} ask: an answer that did not arrive leaves the question open`);
		await o.set({ answer: 200 });
		await card.focus(); await page.keyboard.press('1'); await page.waitForTimeout(400);
		const a = (await o.calls('answer')).at(-1).body;
		assert(a.ask_id === 'a1' && a.answer === 'allow' && a.turn_id === `turn-${t.stream_id}`, `${width} ask: the key 1 says yes, for this turn`);
		await card.locator('[data-diff]').waitFor(); await page.waitForTimeout(800); await shot(o, 'ask-edit');
		await card.getByRole('button', { name: /accept edits in this chat/ }).click(); await page.waitForTimeout(400);
		assert((await o.calls('answer')).at(-1).body.rule_id === 'accept_edits' && await page.locator('[data-mode="accept_edits"]').count() === 1, `${width} ask: yes and accept edits changes the mode`);
		await o.send([askCmd('a3', 'rm -rf build \u202etxt', { rules: [] })]); await page.waitForTimeout(800);
		assert((await card.innerText()).includes('\\u202e') && await card.getByRole('button').count() === 2, `${width} ask: a hidden character is written out, and no rule is offered that the server did not send`);
		await card.getByRole('button', { name: /No, do something else/ }).click(); await page.keyboard.type('Keep the build folder'); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
		const no = (await o.calls('answer')).at(-1).body;
		assert(no.answer === 'deny' && no.message === 'Keep the build folder', `${width} ask: a no with what to do instead`);
		assert(await page.locator('[data-asked]').filter({ hasText: 'You said no to rm -rf build' }).count() === 1, `${width} ask: the chat says what was refused`);
		await o.send([askCmd('a4', 'sleep 1')]);
		await page.reload({ waitUntil: 'domcontentloaded' }); await card.waitFor({ timeout: 30000 });
		assert((await card.innerText()).includes('sleep 1'), `${width} ask: a reload shows the open question again`);
		await o.send([{ type: 'ask_done', ask_id: 'a4', answer: 'deny', by: 'nobody' }]);
		assert(await card.count() === 0 && await page.locator('[data-asked]').filter({ hasText: 'Nobody answered in time' }).count() === 1, `${width} ask: nobody answered is said`);
		await o.end(); await shot(o, 'ask-after');
		await done(o, 'ask');
	}

	// The chat beside a page, where it is narrow on a wide screen too (on a phone it is a sheet of its own).
	if (part('docked') && !phone) {
		const o = await open(b, { width, phone, at: '/studio/data-warehouse' }); const { page } = o;
		await o.say('Make login wait longer'); await o.send([...call('e1', 'Edit', EDIT, 'ok', PATCH), { type: 'context', tokens: 170000, window: 200000 }, askCmd('a1', 'npm test -- login')]);
		await page.waitForTimeout(800); await shot(o, 'docked');
		await page.mouse.click(600, 500); await page.keyboard.press('Escape'); await page.waitForTimeout(300);
		assert((await o.calls('interrupt')).length === 0, `${width} docked: Esc in the page beside it stops nothing`);
		await page.locator('[data-ask]').focus(); await page.keyboard.press('2'); await page.waitForTimeout(400);
		assert((await o.calls('answer'))[0].body.rule_id === 'r1', `${width} docked: the key 2 takes the rule`);
		await o.end(); await o.say('/clear'); await page.waitForTimeout(500);
		assert(await page.locator('[data-asked],[data-step]').count() === 0, `${width} docked: /clear starts a new chat on the same page`);
		await done(o, 'docked');
	}

	if (part('question')) {
		const o = await open(b, { width, phone }); const { page } = o; const card = page.locator('[data-ask="question"]');
		await o.say('Set up the site');
		await o.send([{ type: 'ask', ask_id: 'q', kind: 'question', tool: 'AskUserQuestion', rules: [], input: { questions: [
			{ question: 'Which database should it use?', header: 'Database', options: [{ label: 'Postgres', description: 'The one you have' }, { label: 'SQLite', description: 'One file, no server' }] },
			{ question: 'What should be in the first version?', header: 'Scope', multiSelect: true, options: [{ label: 'Login' }, { label: 'Search' }, { label: 'Export' }] }] }, expires_at: soon(1800) }]);
		await shot(o, 'question');
		const go = card.getByRole('button', { name: 'Answer' });
		assert(await go.isDisabled(), `${width} question: no answer before every question has one`);
		await card.getByText('SQLite').click(); await card.getByText('Login').click(); await card.getByText('Export').click();
		await card.getByRole('textbox').nth(1).fill('and a dark theme'); await go.click(); await page.waitForTimeout(400);
		const a = (await o.calls('answer'))[0].body;
		assert(JSON.stringify(a.answers) === JSON.stringify({ 'Which database should it use?': 'SQLite', 'What should be in the first version?': 'Login, Export, and a dark theme' }), `${width} question: choices and free text go back ${JSON.stringify(a.answers)}`);
		assert((await page.locator('[data-asked]').innerText()).includes('Database: SQLite'), `${width} question: the chat keeps what was answered`);
		await o.end(); await done(o, 'question');
	}

	if (part('plan')) {
		const o = await open(b, { width, phone }); const { page } = o; const card = page.locator('[data-ask="plan"]');
		await o.box.fill('/plan'); await o.box.press('Enter');
		assert(await page.locator('[data-mode="plan"]').count() === 1 && await o.box.inputValue() === '', `${width} plan: /plan turns it on`);
		await o.say('Make login wait longer');
		assert((await o.turns())[0].body.permission_mode === 'plan', `${width} plan: the turn is a plan`);
		await o.send([...call('w', 'Write', { file_path: '/home/a/.claude/plans/calm-river.md', content: PLAN }), { type: 'ask', ask_id: 'p', kind: 'plan', tool: 'ExitPlanMode', input: { plan: PLAN }, rules: [{ id: 'accept_edits', label: 'x' }], expires_at: soon(1800) }]);
		await page.waitForTimeout(800); await shot(o, 'plan');
		assert((await card.innerText()).includes('Wait 30 seconds') && await card.getByRole('button').count() === 3, `${width} plan: the plan and three answers`);
		await card.getByRole('button', { name: /ask me for each edit/ }).click(); await page.waitForTimeout(400);
		assert((await o.calls('answer'))[0].body.answer === 'allow' && await page.locator('[data-mode="ask"]').count() === 1, `${width} plan: agreed, and the mode goes back to Manual`);
		await page.locator('[data-asked] button').click();
		assert((await page.locator('[data-asked]').innerText()).includes('Run the tests'), `${width} plan: the plan can still be read`);
		await o.send([{ type: 'text', delta: 'Started.' }]); await o.end(); await shot(o, 'plan-after');
		assert(await page.getByRole('button', { name: /Approve/ }).count() === 0, `${width} plan: no second set of buttons`);
		await done(o, 'plan');
	}

	if (part('steer')) {
		const o = await open(b, { width, phone }); const { page } = o;
		await o.say('Fix the login'); await o.send([{ type: 'text', delta: 'I look at the code.' }, { type: 'tool_start', id: 'b', name: 'Bash', args: { command: 'npm test -- login' } }]);
		await o.say('Only touch login.ts'); await page.waitForTimeout(300);
		const s = (await o.calls('steer'))[0].body;
		assert(s.text === 'Only touch login.ts' && !!s.turn_id && await page.locator('[data-steer]').count() === 1, `${width} steer: a message goes to Claude while it works, drawn once`);
		await shot(o, 'steer');
		await o.set({ steer: 409 }); await o.say('And then the docs');
		assert(await page.getByText(/1 message queued/).count() === 1, `${width} steer: a message that came too late waits`);
		await o.box.press('ArrowUp'); assert(await o.box.inputValue() === 'And then the docs' && await page.getByText(/1 message queued/).count() === 0, `${width} steer: Up takes it back`);
		await o.box.press('Enter'); await page.waitForTimeout(300);
		await o.box.press('Escape'); await page.waitForTimeout(700);
		assert((await o.calls('interrupt')).length === 1 && await page.getByText('Interrupted. What should Claude do instead?').count() === 1, `${width} steer: Esc stops, in the terminal's words`);
		assert((await o.turns()).length === 1 && await o.box.inputValue() === 'And then the docs', `${width} steer: after a stop the waiting message is in the box, not sent`);
		await o.box.fill(''); await o.box.press('ArrowUp'); assert(await o.box.inputValue() === 'Only touch login.ts', `${width} steer: Up goes back through what was sent`);
		await o.box.press('ArrowUp'); assert(await o.box.inputValue() === 'Fix the login', `${width} steer: and further`);
		await o.box.press('ArrowDown'); await o.box.press('ArrowDown'); assert(await o.box.inputValue() === '', `${width} steer: Down comes back`);
		await o.set({ steer: 409 }); await o.say('Next'); await o.say('After that'); await o.end(); await page.waitForTimeout(1500);
		assert((await o.turns()).length === 3 && (await o.turns())[2].body.messages.at(-1).content === 'After that', `${width} steer: what waited is the next message`);
		assert(await page.getByText(/message queued/).count() === 0, `${width} steer: and no longer waits`);
		assert(await page.evaluate(() => { const y = (e) => Math.round(e.getBoundingClientRect().bottom); return Math.abs(y(document.querySelector('[data-mode]')) - y(document.querySelector('form button[type=submit]'))) < 12; }), `${width} steer: the buttons stay on one line`);
		await shot(o, 'steer-after'); await o.end(); await done(o, 'steer');
	}

	if (part('steps')) {
		const o = await open(b, { width, phone }); const { page } = o;
		await o.say('Make login wait longer');
		const todos = (k) => ({ todos: ['Read the login code', 'Wait longer', 'Run the tests'].map((content, i) => ({ content, activeForm: content, status: i < k ? 'completed' : i === k ? 'in_progress' : 'pending' })) });
		await o.send([{ type: 'text', delta: 'I read the code first.' }, ...call('t1', 'TodoWrite', todos(0)), ...call('r1', 'Read', { file_path: '/work/site/src/login.ts' }, 'a\nb\nc'), ...call('r2', 'Read', { file_path: '/work/site/src/retry.ts' }, 'a'), ...call('b1', 'Bash', { command: 'npm test -- login' }, 'Tests: 2 failed', { ok: false }),
			...call('t2', 'TodoWrite', todos(1)), ...call('e1', 'Edit', EDIT, 'ok', PATCH), ...call('w1', 'Write', { file_path: '/work/site/NOTES.md', content: 'one\ntwo\nthree' }),
			{ type: 'tool_start', id: 'ag', name: 'Agent', args: { description: 'Find the tests', prompt: 'p' } }, { type: 'subagent_start', task_id: 'k', tool_use_id: 'ag', description: 'Find the tests', subagent_type: 'Explore' },
			...call('g1', 'Grep', { pattern: 'login' }, 'x', {}).map((f) => ({ ...f, parent_id: 'ag' })), { type: 'tool_call', id: 'ag', name: 'Agent', args: { description: 'Find the tests' }, ok: true, result: { content: 'launched' }, result_typed: { isAsync: true } },
			{ type: 'context', tokens: 134100, window: 200000 }]);
		const fold = page.locator('[data-fold]').first();
		assert((await fold.innerText()).includes('Read 2 files, ran 1 command · 1 failed'), `${width} steps: commands and reads in one line (${(await fold.innerText()).slice(0, 80)})`);
		const diff = page.locator('[data-step="edit"]');
		assert((await diff.innerText()).includes('Added 3 lines, removed 2 lines') && /42[\s\S]*-[\s\S]*wait = 5/.test(await diff.innerText()), `${width} steps: the edit as a diff with the file's line numbers`);
		assert(await page.locator('[data-task-list]').count() === 1 && await page.locator('[data-task="completed"]').count() === 1, `${width} steps: one task list`);
		assert((await page.locator('[data-now-line]').innerText()).includes('Agent at work: Find the tests'), `${width} steps: the agent in the background is still at work`);
		assert(await page.locator('[data-context="67"]').count() === 1, `${width} steps: how full the context is`);
		await shot(o, 'steps');
		await o.box.press('Control+o'); await page.waitForTimeout(300);
		assert(await page.getByText('Tests: 2 failed').count() === 1, `${width} steps: Ctrl+O opens every step`); await shot(o, 'steps-all');
		await o.box.press('Control+o');
		await o.send([{ type: 'subagent_done', task_id: 'k', tool_use_id: 'ag', status: 'completed', summary: 'Two tests' }, { type: 'status', status: 'compacting' }]);
		assert((await page.locator('[data-now-line]').innerText()).includes('Making room'), `${width} steps: a summary being written is said`);
		await o.send([{ type: 'compaction', trigger: 'auto', pre: 134100, post: 2700 }]);
		assert(await page.getByText('134.1k to 2.7k tokens').count() === 1 && await page.locator('[data-context="1"]').count() === 1, `${width} steps: what was compacted`);
		await o.send([...call('t3', 'TodoWrite', todos(3)), { type: 'text', delta: 'Login now waits 30 seconds.' }]); await o.end();
		assert(await page.locator('[data-task-list]').count() === 0, `${width} steps: a finished list goes away`);
		await shot(o, 'steps-after');
		await done(o, 'steps');
	}

	if (part('commands')) {
		const saved = [{ id: 'old-1', title: 'Backups before morning', updated_at: soon(-9000), permission_mode: 'plan', messages: [{ role: 'user', content: 'Backups?' }, { role: 'assistant', content: 'They finish at five.' }] }];
		const o = await open(b, { width, phone, saved }); const { page } = o; const menu = page.locator('[data-commands]');
		await o.box.fill('/'); assert(!(await menu.innerText()).includes('/compact'), `${width} commands: nothing to compact in a new chat`);
		await o.say('Hello'); await o.send([{ type: 'text', delta: 'Hello.' }]); await o.end();
		await o.box.fill('/'); await page.waitForTimeout(200); const t = await menu.innerText();
		for (const c of ['/plan', '/model', '/clear', '/resume', '/compact', '/context', '/usage', '/my-checks', '/loops']) assert(t.includes(c), `${width} commands: ${c} is listed`);
		assert(!t.includes('/vim'), `${width} commands: nothing that needs a terminal`);
		await shot(o, 'commands');
		await o.box.press('Escape'); assert(await menu.count() === 0 && await o.box.inputValue() === '/', `${width} commands: Esc closes the list`);
		await o.box.fill('/comp'); await o.box.press('Tab'); assert(await o.box.inputValue() === '/compact ', `${width} commands: Tab completes`);
		await o.box.pressSequentially('keep the plan'); await o.box.press('Enter'); await page.waitForTimeout(400);
		assert((await o.turns())[1].body.messages.at(-1).content === '/compact keep the plan', `${width} commands: with what to keep`); await o.end();
		await o.box.fill('/cont'); await o.box.press('Enter'); await page.waitForTimeout(400);
		assert((await o.turns())[2].body.messages.at(-1).content === '/context' && !(await o.turns())[2].body.tool_choice, `${width} commands: Enter runs it`); await o.end();
		await o.box.fill('/model'); await o.box.press('Enter'); await page.waitForTimeout(300);
		assert(await page.getByTestId('chat-model-option').count() === 3, `${width} commands: /model opens the model list`); await page.keyboard.press('Escape');
		await o.box.fill('/resume'); await o.box.press('Enter'); await page.locator('[data-resume="old-1"]').waitFor(); await shot(o, 'resume');
		await page.locator('[data-resume="old-1"]').click(); await page.getByText('They finish at five.').waitFor();
		assert(await page.locator('[data-mode="plan"]').count() === 1, `${width} commands: the chat comes back with its own mode`);
		await o.box.fill('/clear'); await o.box.press('Enter'); await page.waitForTimeout(500);
		assert(await page.getByText('They finish at five.').count() === 0 && o.st.chats.has('old-1') && await page.locator('[data-mode="ask"]').count() === 1, `${width} commands: /clear starts a new chat and keeps the old one`);
		await done(o, 'commands');
	}

	if (part('pictures')) {
		const o = await open(b, { width, phone, model: 'claude-code-plain' }); const { page } = o; const file = page.locator('input[type=file]').first();
		const send = page.getByRole('button', { name: 'Send message' });
		await file.setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: PNG }); await page.locator('[data-blind]').waitFor(); await shot(o, 'picture-blind');
		assert(await send.isDisabled(), `${width} pictures: a model that cannot see is told before sending`);
		await page.locator('[data-blind] button').click(); await page.waitForTimeout(200);
		assert(await page.locator('[data-blind]').count() === 0 && !(await send.isDisabled()), `${width} pictures: one press picks a model that can`);
		await file.setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
		assert(await page.getByText(/this kind of picture cannot be read/).count() === 1, `${width} pictures: another kind is refused`);
		await file.setInputFiles(Array.from({ length: 5 }, (_, i) => ({ name: `p${i}.png`, mimeType: 'image/png', buffer: PNG }))); await page.waitForTimeout(500);
		assert(await page.getByText(/up to 5 pictures/).count() === 1, `${width} pictures: five at most`);
		await o.box.evaluate((el) => { const d = new DataTransfer(); d.setData('text/plain', 'line\n'.repeat(41) + 'end'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
		const chip = page.getByRole('button', { name: 'Pasted text 1, 42 lines' }); assert(await chip.count() === 1 && await o.box.inputValue() === '', `${width} pictures: a long paste becomes one line`);
		await shot(o, 'pictures');
		await chip.click(); assert((await o.box.inputValue()).endsWith('end'), `${width} pictures: a press puts it back`);
		await o.box.fill(''); await send.click(); await page.waitForTimeout(500);
		const m = (await o.turns())[0].body.messages.at(-1);
		assert(m.attachments.length === 5 && m.attachments[0].data_b64 && m.content === 'See the attached picture.', `${width} pictures: pictures alone can be sent`);
		await file.setInputFiles({ name: 'more.png', mimeType: 'image/png', buffer: PNG }); await o.say('This one too');
		assert((await o.calls('steer'))[0].body.images?.[0]?.data_b64, `${width} pictures: also while it works`);
		await o.end(); await done(o, 'pictures');
	}

	if (part('chats')) {
		const saved = [{ id: 'old-1', title: 'Backups before morning', updated_at: soon(-9000), messages: [{ role: 'user', content: 'Backups?' }, { role: 'assistant', content: 'They finish at five.' }] }];
		const o = await open(b, { width, phone, saved }); const { page } = o;
		const go = async (id) => { await o.box.fill('/resume'); await o.box.press('Enter'); await page.locator(`[data-resume="${id}"]`).click(); await page.waitForTimeout(900); };
		await o.say('A long job'); await o.send([{ type: 'text', delta: 'Working on the long job.' }]);
		const first = (await o.turns())[0].body.stream_id;
		await go('old-1');
		assert(await page.getByText('They finish at five.').count() === 1 && await page.getByText('Working on the long job.').count() === 0, `${width} chats: another chat opens while one works`);
		assert((await o.calls('stop')).length === 0 && (await o.calls('interrupt')).length === 0, `${width} chats: the first is not stopped`);
		await page.evaluate((id) => window.__T.send([{ type: 'text', delta: ' Half way.' }], id), first); await page.waitForTimeout(300);
		assert(await page.getByText('Half way.').count() === 0, `${width} chats: its words do not land in this chat`);
		await o.set({ busy: { type: 'error', code: 'busy', chat_id: 'new-1', title: 'A long job', message: 'busy' } }); await o.say('And these?'); await page.waitForTimeout(300);
		assert(await page.getByText(/“A long job” is still working/).count() === 1 && await o.box.inputValue() === 'And these?', `${width} chats: a refusal names the chat, and the message stays in the box`);
		await shot(o, 'busy'); await o.set({ busy: null });
		await o.box.press('Enter'); await page.waitForTimeout(400); assert((await o.turns()).length === 3, `${width} chats: two at once`); await o.send([{ type: 'text', delta: 'Yes.' }]); await o.end();
		await go('new-1'); assert(await page.getByText('Working on the long job. Half way.').count() === 1, `${width} chats: coming back picks the first one up`);
		await page.evaluate((id) => window.__T.end(id), first); await page.waitForTimeout(900);
		const kept = o.st.chats.get('new-1').messages; assert(kept.length === 2 && !kept[1].inFlight && o.st.chats.get('old-1').messages.length === 4, `${width} chats: each chat keeps its own messages`);
		await o.set({ runs: 'bypass' }); await o.say('Once more');
		assert(await page.getByText(/this turn ran without asking/).count() === 1, `${width} chats: an old sandbox that cannot ask is said`); await o.end();
		await done(o, 'chats');
	}

	if (part('off')) for (const [name, over] of [['flag off', { flag: false }], ['another model', { model: 'small-chat' }]]) {
		const o = await open(b, { width, phone, ...over }); const { page } = o;
		assert(await page.locator('[data-claude-chat],[data-mode],[data-context]').count() === 0, `${width} ${name}: nothing new around the box`);
		await o.box.fill('/'); assert(await page.locator('[data-commands]').count() === 0 && await page.getByText('read-only turn').count() === 1, `${width} ${name}: the old command list`);
		await o.say('Hello there'); const t = (await o.turns())[0].body;
		assert(!('asks' in t) && !('permission_mode' in t), `${width} ${name}: the turn is sent as before`);
		await o.send([...call('b1', 'Bash', { command: 'npm test' }), { type: 'text', delta: 'Done.' }]);
		await o.box.press('Escape'); await page.waitForTimeout(300); assert((await o.calls('interrupt')).length === 0, `${width} ${name}: Esc does nothing`);
		await o.say('Another'); assert((await o.calls('steer')).length === 0 && await page.getByText(/1 message queued/).count() === 1, `${width} ${name}: a message waits for its turn`);
		assert(await page.locator('[data-fold],[data-step]').count() === 0, `${width} ${name}: the old views of steps`);
		await shot(o, name.replace(' ', '-')); await o.end(); await page.waitForTimeout(1000); await o.end(); await done(o, name);
	}
}
await b.close();
if (offsite.length) console.log(`refused, as every request to another host: ${[...new Set(offsite)].slice(0, 3).join(' ')}`);
console.log(fails.length ? `\n${fails.length} FAILED` : '\nall passed');
process.exit(fails.length ? 1 : 0);
