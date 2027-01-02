// "Open in my terminal" on a chat, and which session the chat is (CLAUDE-CODE.md section 12.12). FIXTURES ONLY.
//
//   BASE_PATH=/ VITE_API_BASE_URL=http://localhost:5397 VITE_ME_API_BASE=http://localhost:5397 npx vite --port 5397 &
//   node e2e/chat-terminal-mock.mjs http://localhost:5397
//
// localhost only (any off-host request is aborted); no write reaches a server. Shots at 1440 and 390 px (OUT).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './_browser.mjs';

const BASE = process.argv[2] || 'http://localhost:5397';
const OUT = process.env.OUT || '/tmp/chat-terminal';
mkdirSync(OUT, { recursive: true });
const CHAT = 'chat-0000000000000001', SID = '0b1e7c1e-3d6a-4f0e-9f53-5a9a3c1d2e4f', COMMAND = `/lumid:sessions chat:${CHAT}`;
let failed = 0;
const expect = (cond, what) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}`); if (!cond) failed++; };
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ok = (data) => json(200, { ret_code: 0, message: 'ok', data });
const term = (over) => ({ terminal_id: 't-main', name: 'main', machine: 'laptop', project_dir: '', claude_session_id: 's-1', ref: '', state: 'idle', plugin_version: '0.13.0', ...over });

async function open(b, width, { terminals = [], session, status = 'open', cloud = null, model = 'claude-code-opus' } = {}) {
	const phone = width < 600;
	const ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' });
	const st = { asked: [], saves: [], session, terminals, offsite: [] };
	await ctx.addInitScript(({ CHAT, model }) => {
		sessionStorage.setItem('studio_open_chat_v1', JSON.stringify({ id: CHAT }));
		localStorage.setItem('studio-chat-model', model);
		const real = window.fetch.bind(window); const live = new Set();
		window.__frame = (f) => live.forEach((c) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(f)}\n\n`)));
		window.fetch = (input, init) => {
			if (!(typeof input === 'string' ? input : input.url ?? String(input)).includes('/me/runs/stream')) return real(input, init);
			let c0; const body = new ReadableStream({ start(c) { c0 = c; live.add(c); c.enqueue(new TextEncoder().encode(': open\n\n')); }, cancel() { live.delete(c0); } });
			return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
		};
	}, { CHAT, model });
	await ctx.route('**/*', (route) => {
		const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname), M = '/api/v1/me';
		if (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') { st.offsite.push(req.url()); return route.abort(); }
		if (!p.startsWith('/api/')) return route.continue();
		if (p === `${M}/terminals`) return route.fulfill(json(200, { terminals: st.terminals }));
		if (p === `${M}/cloud-sessions`) return route.fulfill(json(200, { session: cloud }));
		if (p.startsWith(`${M}/terminals/`) && p.endsWith('/open')) { st.asked.push({ id: p.split('/').at(-2), body: req.postDataJSON() }); return route.fulfill(json(200, { request_id: `r-${st.asked.length}` })); }
		if (p.endsWith('/continue-in-terminal')) { st.saves.push(p); return route.fulfill(json(200, {})); }
		if (req.method() !== 'GET') return route.fulfill(ok({}));
		if (p === '/api/v1/user') return route.fulfill(ok({ id: 'u-1', username: 'someone', email: 'someone@example.com', role: 'user', status: 'active', invitation_code: 'x' }));
		if (p === `${M}/apps`) return route.fulfill(ok({ apps: [{ name: 'workspace', status: 'ready' }] }));
		if (p === `${M}/agent/models`) return route.fulfill(ok({ models: [{ id: 'claude-code-opus', label: 'Claude Opus', provider: 'claude-code', available: true }], default: 'claude-code-opus' }));
		if (p === `${M}/chats`) return route.fulfill(ok({ chats: [{ id: CHAT, title: 'Slow price page', updated_at: new Date().toISOString(), msg_count: 2, ...(st.session ? { session: st.session } : {}) }] }));
		if (p === `${M}/chats/${CHAT}`) return route.fulfill(ok({ id: CHAT, title: 'Slow price page', claude_session_id: SID, messages: [{ role: 'user', content: 'Why is the price page slow?' }, { role: 'assistant', content: 'It reads every price on each load. I can keep the last answer for a minute.' }] }));
		if (p === `${M}/apps/workspace/experiments`) return route.fulfill(ok({ experiments: [{ id: 'fast-prices', title: 'Make the price page fast', status }], count: 1 }));
		return route.fulfill(ok({}));
	});
	const page = await ctx.newPage();
	page.errs = []; page.on('pageerror', (e) => page.errs.push(String(e)));
	await page.goto(`${BASE}/studio`, { waitUntil: 'domcontentloaded' });
	await page.getByText('It reads every price').first().waitFor({ timeout: 60000 });
	await page.waitForTimeout(1200);
	const press = async () => { await page.getByTestId('chat-terminal-button').click(); await page.getByRole('dialog').waitFor(); await page.waitForTimeout(600); };
	return { ctx, page, st, press, line: page.locator('[data-chat-stands]'), box: page.getByRole('dialog') };
}
const REF = 'experiment:workspace/fast-prices';
const b = await launchBrowser(chromium);
try {
	for (const width of [1440, 390]) {
		const shot = (page, n) => page.screenshot({ path: `${OUT}/${width}-${n}.png` });
		const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && [...document.querySelectorAll('[role=dialog]')].every((d) => d.scrollWidth <= d.clientWidth + 1));
		{ // nothing open
			const { ctx, page, st, press, line, box } = await open(b, width);
			expect(await line.count() === 0, `${width} a chat that was never opened elsewhere has no line`);
			await press();
			const t = await box.innerText();
			expect(/Not a session yet\./.test(t) && /No Claude Code is open\. Start Claude Code/.test(t) && t.includes(COMMAND) && t.includes('/plugin install lumid') && t.includes('/lumid:login'), `${width} none open: says how to start, in Claude Code`);
			expect(!/\b(git|cd|curl|claude --resume|bash)\b/.test(t), `${width} no command for a shell`);
			expect(st.saves.length === 0, `${width} opening the dialog saves nothing`);
			expect(await fits(page), `${width} fits`); await shot(page, 'none-open');
			expect(!page.errs.length && !st.offsite.length, `${width} no errors ${page.errs}`);
			await ctx.close();
		}
		{ // an open terminal is asked, and then has it
			const { ctx, page, st, press, line, box } = await open(b, width, { terminals: [term({}), term({ terminal_id: 't-old', name: 'old', plugin_version: '0.12.0', claude_session_id: 's-2' })] });
			await press();
			expect(await box.getByRole('combobox').count() === 0 && await box.getByRole('button', { name: 'Open in main' }).count() === 1, `${width} only the terminal that can do it is offered`);
			await shot(page, 'ask');
			await box.getByRole('button', { name: 'Open in main' }).click();
			await box.getByText('Waiting for main').waitFor({ timeout: 5000 });
			expect(JSON.stringify(st.asked) === JSON.stringify([{ id: 't-main', body: { ref: `chat:${CHAT}` } }]), `${width} sends the reference and nothing else`);
			st.session = { ref: '', machine: 'laptop', at: '' };
			await page.evaluate(([t]) => window.__frame({ type: 'terminal', terminal: t, gone: false }), [term({ ref: `chat:${CHAT}`, claude_session_id: SID })]);
			await box.getByText('Done. Main is on this now.').or(box.getByText('Done. main is on this now.')).waitFor({ timeout: 5000 });
			await page.keyboard.press('Escape');
			await line.waitFor();
			expect(await line.innerText() === 'Not a session yet, open in main on laptop. What you write here does not reach the terminal.', `${width} the chat says where it is (${await line.innerText()})`);
			expect(await fits(page), `${width} fits`); await shot(page, 'open-there');
			st.session = { ref: REF, machine: 'laptop', at: '' };
			await page.evaluate(([t]) => window.__frame({ type: 'terminal', terminal: t, gone: false }), [term({ ref: REF, claude_session_id: SID })]);
			await page.getByText('Session: Make the price page fast').waitFor({ timeout: 5000 });
			expect(/, open in main on laptop\./.test(await line.innerText()), `${width} then which session it is`);
			await page.evaluate(() => window.__frame({ type: 'terminal', terminal: { terminal_id: 't-main' }, gone: true }));
			await line.getByText('last used on laptop').waitFor({ timeout: 5000 });
			expect(await line.innerText() === 'Session: Make the price page fast, last used on laptop.', `${width} closed: where it was last`);
			await shot(page, 'session');
			expect(!page.errs.length, `${width} no errors ${page.errs}`);
			await ctx.close();
		}
		{ // only an older plugin
			const { ctx, page, press, box } = await open(b, width, { terminals: [term({ plugin_version: '0.12.0' })] });
			await press();
			expect(/too old for this/.test(await box.innerText()) && await box.getByRole('button', { name: /Open in/ }).count() === 0, `${width} an older plugin is told to update, not asked`);
			await shot(page, 'old-plugin');
			await ctx.close();
		}
		for (const [name, o, words] of [['asleep', { status: 'archived' }, 'asleep'], ['finished', { status: 'concluded' }, 'finished'],
			['cloud', { cloud: { id: 'c-1', ref: REF, claude_session_id: SID, machine: 'laptop', state: 'waiting', needs: 'Bash' } }, 'in the cloud, where it waits for your permission']]) {
			const { ctx, page, line } = await open(b, width, { session: { ref: REF, machine: 'laptop', at: '' }, ...o });
			await line.waitFor(); await page.waitForTimeout(500);
			expect(await line.innerText() === `Session: Make the price page fast, ${words}.`, `${width} ${name} (${await line.innerText()})`);
			await shot(page, name);
			await ctx.close();
		}
	}
} finally { await b.close(); }
console.log(failed ? `${failed} check(s) failed` : 'chat terminal: all checks passed');
process.exit(failed ? 1 : 0);
