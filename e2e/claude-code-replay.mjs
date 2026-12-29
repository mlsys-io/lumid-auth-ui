// Unit checks for the "Claude Code" button's pure builder (src/lib/claude-code.ts).
//   node --experimental-strip-types e2e/claude-code-replay.mjs      (npm run test:claude-code)
// No DOM, no React, no network. Shapes: LumidOS docs/architecture/CLAUDE-CODE.md sections 3, 7, 8, 11.
import assert from 'node:assert/strict';
const C = await import('../src/lib/claude-code.ts');

let pass = 0, fail = 0;
function test(name, fn) {
	try { fn(); pass++; console.log(`  ok   ${name}`); }
	catch (e) { fail++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
const SHA = 'a'.repeat(40);
const base = { app: 'demo-app', owner: 'demo', is_owner: true, clone_url: 'https://xp.io/demo/demo-app.git' };
console.log('claude-code builder\n');

test('refs print the canonical grammar and pass the guard', () => {
	assert.equal(C.refForRun('a', 'w', '20261212T160841Z'), 'run:a/w@20261212T160841Z');
	assert.equal(C.refForExperiment('a', 'e', 'v2'), 'experiment:a/e#v2');
	assert.equal(C.refForExperiment('a', 'e'), 'experiment:a/e');
	for (const r of [C.refForApp('a'), C.refForWorkflow('a', 'w'), C.refForRun('a', 'w', '20261212T160841Z'), C.refForExperiment('a', 'e', 'v2'), C.refForChat('t_1')])
		assert.ok(C.isCanonicalRef(r), r);
	assert.ok(!C.isCanonicalRef('run:a/w@nope'));
	assert.ok(!C.isCanonicalRef('workflow:a/$(rm -rf)'));
	assert.equal(C.refFromRunId('scheduled:demo-app:screen:20261212T160841Z'), 'run:demo-app/screen@20261212T160841Z');
	assert.equal(C.refFromRunId('job:12'), null);
});

test('machine block is the section 11 template, in order', () => {
	const b = C.machineBlock('lm_pat_live_abc').split('\n');
	assert.equal(b[0], 'export LUMID_PAT=lm_pat_live_abc');
	assert.match(b[1], /^git config --global credential\.helper >\/dev\/null \|\| git config --global credential\.https:\/\/xp\.io\.helper store$/);
	assert.match(b[2], /^printf 'protocol=https\\nhost=xp\.io\\nusername=lumid\\npassword=%s\\n\\n' "\$LUMID_PAT" \| git credential approve$/);
	assert.equal(b[3], 'claude mcp add --scope user --transport http lumid https://lum.id/mcp/ --header "Authorization: Bearer $LUMID_PAT"');
});

test('machine block without a token has a pasteable placeholder, and a hostile token is refused', () => {
	assert.equal(C.machineBlock(null).split('\n')[0], 'export LUMID_PAT=paste-your-token-here');
	assert.equal(C.machineBlock("x';rm -rf ~;'").split('\n')[0], 'export LUMID_PAT=paste-your-token-here');
});

const OPEN = (move, open = 'claude "/mcp__lumid__open workflow:demo-app/screen"') =>
	`[ -d demo-app/.git ] || git clone -q https://xp.io/demo/demo-app.git demo-app\ncd demo-app && git fetch -q origin && ${move}\n${open}`;

test('open block: clone only when missing, then move the checkout, then open (branch fast-forwards; sha detaches)', () => {
	assert.equal(C.openBlock({ ...base, ref: 'workflow:demo-app/screen', checkout: { kind: 'branch', value: 'main' } }),
		OPEN('git switch main && git pull -q --ff-only'));
	assert.equal(C.openBlock({ ...base, ref: 'run:demo-app/screen@20261212T160841Z', checkout: { kind: 'sha', value: SHA } }),
		OPEN(`git switch --detach ${SHA}`, 'claude "/mcp__lumid__open run:demo-app/screen@20261212T160841Z"'));
});

test('open block: an odd folder name is quoted everywhere it is used', () => {
	const b = C.openBlock({ ...base, clone_url: 'https://xp.io/demo/my app.git', ref: 'app:demo-app', checkout: { kind: 'branch', value: 'main' } });
	assert.match(b, /^\[ -d 'my app'\/\.git \] \|\| git clone -q 'https:\/\/xp\.io\/demo\/my app\.git' 'my app'\ncd 'my app' && /);
});

const SID = '5f0c1c9e-0b1a-4d5e-9c55-0123456789ab';
test('resume: from the folder the session ran in, every value quoted; nothing when either is missing or odd', () => {
	assert.equal(C.resumeCommand({ session_id: SID, project_dir: '/proj/demo-app' }), `cd /proj/demo-app && claude --resume ${SID}`);
	assert.equal(C.resumeCommand({ session_id: SID, project_dir: "/home/a b/it's; rm -rf ~" }), `cd '/home/a b/it'\\''s; rm -rf ~' && claude --resume ${SID}`);
	assert.equal(C.resumeCommand({ session_id: SID, project_dir: '/x$(id)`id`' }), `cd '/x$(id)\`id\`' && claude --resume ${SID}`);
	for (const r of [{ session_id: SID }, { project_dir: '/a' }, { session_id: null, project_dir: '/a' }, { session_id: '--dangerously-skip-permissions', project_dir: '/a' },
		{ session_id: `${SID}; id`, project_dir: '/a' }, { session_id: SID, project_dir: 'a/b' }, { session_id: SID, project_dir: '-/a' }, { session_id: SID, project_dir: '/a\nid' }, { session_id: SID, project_dir: '/a\u202Eb' }, { session_id: 5, project_dir: {} }])
		assert.equal(C.resumeCommand(r), null, JSON.stringify(r));
});
test('attach: only a session id', () => {
	assert.equal(C.attachCommand(SID), `claude attach ${SID}`);
	for (const id of [null, undefined, '', '-x', '--help1234', 'a b c d e f g h', '$(id)aaaaaaaa']) assert.equal(C.attachCommand(id), null);
});
test("an app's own words are in the title, never in the ref or the commands", () => {
	const L = { one: (n) => ({ workflow: 'area', experiment: 'session', version: 'attempt', run: 'check' })[n] };
	assert.equal(C.openTitle('experiment:demo-app/lat', L), 'Open this session');
	assert.equal(C.openTitle('experiment:demo-app/lat#v2', L), 'Open this attempt');
	assert.equal(C.openTitle('app:demo-app', L), 'Open this app');
	assert.equal(C.refWords('experiment:demo-app/lat#v2', L), 'attempt v2 of the session lat');
	assert.equal(C.refWords('run:demo-app/screen@20261212T160841Z', L), 'this check of screen');
	assert.equal(C.refApp('experiment:demo-app/lat#v2'), 'demo-app');
	assert.equal(C.refApp('chat:t_1'), null);
});

test('version ref carries the #version into the open prompt', () => {
	const o = C.openBlock({ ...base, ref: 'experiment:demo-app/lat#v2', checkout: { kind: 'sha', value: SHA } });
	assert.match(o, /claude "\/mcp__lumid__open experiment:demo-app\/lat#v2"$/);
	assert.equal(C.openTitle('experiment:demo-app/lat#v2'), 'Open this version');
	assert.equal(C.openTitle('workflow:demo-app/x'), 'Open this workflow');
	assert.equal(C.openTitle('run:a/w@20261212T160841Z'), 'Open this run');
});

const IMPORT = (id) => `mkdir -p ~/.claude/projects/"$(pwd | sed 's#[^A-Za-z0-9]#-#g')" && curl -fsS -H "Authorization: Bearer $LUMID_PAT" https://lum.id/api/v1/me/claude-sessions/${id}/export > ~/.claude/projects/"$(pwd | sed 's#[^A-Za-z0-9]#-#g')"/${id}.jsonl`;
test('chat resumes the session, else opens the chat ref', () => {
	const r = { ...base, ref: 'chat:t1', checkout: { kind: 'branch', value: 'cc/t1' }, session_id: '0000-1' };
	assert.equal(C.openBlock(r), OPEN('git switch cc/t1 && git pull -q --ff-only', `${IMPORT('0000-1')}\nclaude --resume 0000-1`));
	assert.match(C.openBlock({ ...r, session_id: null }), /claude "\/mcp__lumid__open chat:t1"$/);
});

test('odd branch names are quoted, never spliced', () => {
	const o = C.openBlock({ ...base, ref: 'app:demo-app', checkout: { kind: 'branch', value: "x; rm -rf ~" } });
	assert.match(o, /git switch 'x; rm -rf ~' &&/);
	assert.equal(C.sh("a'b"), "'a'\\''b'");
	assert.equal(C.dq('a"$b`c'), '"a\\"\\$b\\`c"');
});

test('buildBlocks has exactly two blocks: machine and open', () => {
	const b = C.buildBlocks({ ...base, ref: 'app:demo-app', checkout: { kind: 'branch', value: 'main' } }, null);
	assert.deepEqual(Object.keys(b).sort(), ['machine', 'notes', 'open']);
	assert.ok(b.notes.some((n) => /again/.test(n)), 'the notes say it is safe to paste again');
});

test('buildBlocks notes: detached hint, stash hint; who may push is not a note', () => {
	const b = C.buildBlocks({ ...base, ref: 'run:demo-app/s@20261212T160841Z', checkout: { kind: 'sha', value: SHA }, is_owner: false }, null);
	assert.ok(b.notes.some((n) => /detached/.test(n)));
	assert.ok(b.notes.some((n) => /git stash/.test(n)));
	// The footer says it once (pushWords); a non-owner note here contradicted it.
	assert.ok(!b.notes.some((n) => /owner|git push/.test(n)), b.notes.join(' | '));
});

test('pushWords: one instruction that fits the viewer', () => {
	const own = C.pushWords({ is_owner: true });
	assert.match(own, /git push updates the app/);
	assert.match(own, /vX\.Y\.Z tag publishes it/);
	const other = C.pushWords({ is_owner: false });
	assert.match(other, /Make your own copy first \(Make my own copy\)/);
	assert.match(other, /read-only/);
	assert.doesNotMatch(other, /git push updates/);
	assert.equal(C.pushWords(null), undefined, 'nothing while the ref is being resolved');
});

test('unwrapResolve takes the bare shape and the {data} envelope, and rejects junk', () => {
	const r = { ...base, ref: 'app:demo-app', checkout: { kind: 'branch', value: 'main' } };
	assert.equal(C.unwrapResolve(r).app, 'demo-app');
	assert.equal(C.unwrapResolve({ data: r }).app, 'demo-app');
	assert.equal(C.unwrapResolve({ error: 'bad ref' }), null);
	assert.equal(C.unwrapResolve({ ...r, checkout: { kind: 'weird', value: 'x' } }), null);
});

const NOW = 1_800_000_000, DAY = 86400;
test('connected tokens: only source=claude_code, not revoked; expiry words', () => {
	const list = [
		{ id: 1, name: 'a', status: 'active', expires_at: NOW + 90 * DAY, source: 'claude_code' },
		{ id: 2, name: 'b', status: 'active', expires_at: 0, source: 'native' },
		{ id: 3, name: 'c', status: 'revoked', expires_at: NOW + DAY, source: 'claude_code' },
	];
	assert.deepEqual(C.connectedTokens(list).map((t) => t.id), [1]);
	assert.equal(C.expiryWords(C.expiryState(NOW + 90 * DAY, NOW)), 'expires in 90 days');
	assert.equal(C.expiryState(NOW + 10 * DAY, NOW).kind, 'soon');
	assert.equal(C.expiryState(NOW + 15 * DAY, NOW).kind, 'ok');
	assert.equal(C.expiryWords(C.expiryState(NOW - 3 * DAY, NOW)), 'expired 3 days ago');
});

test('rotation is due only when no healthy token exists', () => {
	const soon = { id: 1, name: 'a', status: 'active', expires_at: NOW + 5 * DAY, source: 'claude_code' };
	const fresh = { id: 2, name: 'b', status: 'active', expires_at: NOW + 80 * DAY, source: 'claude_code' };
	assert.equal(C.tokenNeedingRotation([soon], NOW).id, 1);
	assert.equal(C.tokenNeedingRotation([soon, fresh], NOW), null);
	assert.equal(C.tokenNeedingRotation([], NOW), null);
});

const ev = (o) => ({ app: 'demo-app', ref: 'refs/heads/main', sha: SHA, tag: null, published: false, pushed_at: '2026-12-17T10:00:00Z', client: 'git', sync: 'synced', ...o });
test('git state: main head, tag, draft branches, deleted ref', () => {
	let s = C.emptyGit();
	s = C.reduceGit(s, ev({}));
	s = C.reduceGit(s, ev({ ref: 'refs/heads/cc/topic', sha: 'b'.repeat(40) }));
	assert.equal(C.badgeHead(s).branch, 'main');
	assert.deepEqual(C.draftBranches(s), ['cc/topic']);
	s = C.reduceGit(s, ev({ ref: 'refs/tags/v0.8.3', tag: 'v0.8.3', published: true }));
	assert.equal(s.tag, 'v0.8.3');
	assert.equal(s.heads.main.sha, SHA, 'a tag push does not move main');
	s = C.reduceGit(s, ev({ ref: 'refs/heads/cc/topic', sha: '0'.repeat(40) }));
	assert.deepEqual(C.draftBranches(s), []);
});

test('counted drafts: in an app that tracks its work, cc/<its own experiment> is not one more draft', () => {
	let s = C.emptyGit();
	for (const b of ['main', 'cc/fix-login', 'cc/topic', 'try-it']) s = C.reduceGit(s, ev({ ref: `refs/heads/${b}` }));
	assert.deepEqual(C.countedDrafts(s, null), ['cc/fix-login', 'cc/topic', 'try-it'], 'every other app: unchanged');
	assert.deepEqual(C.countedDrafts(s, new Set(['fix-login', 'try-it'])), ['cc/topic', 'try-it']);
	assert.deepEqual(C.countedDrafts(s, 'reading'), ['try-it'], 'no count that shrinks a moment later');
});

test('badge words: sha, version, pushed ago, via client', () => {
	let s = C.reduceGit(C.emptyGit(), ev({ client: 'rest' }));
	s = C.reduceGit(s, ev({ ref: 'refs/tags/v0.8.3', tag: 'v0.8.3' }));
	const now = Date.parse('2026-12-17T10:00:12Z');
	assert.equal(C.badgeWords(s, now), 'main@aaaaaaa · v0.8.3 · pushed 12 s ago via the API');
	assert.equal(C.badgeWords(C.emptyGit(), now), '');
	assert.equal(C.badgeWords(C.reduceGit(C.emptyGit(), ev({ client: 'claude-code-mcp' })), now, '0.8.2'), 'main@aaaaaaa · v0.8.2 · pushed 12 s ago via Claude Code');
});

test('sync words and commit link', () => {
	assert.equal(C.syncWords('pending'), 'updating your app…');
	assert.match(C.syncWords('conflict'), /^conflict/);
	assert.equal(C.syncWords('synced'), null);
	assert.equal(C.commitUrl('https://xp.io/demo/demo-app.git', 'abc'), 'https://xp.io/demo/demo-app/commit/abc');
	assert.equal(C.commitUrl(null, 'abc'), null);
});

// The live sync of 2026-12-21 (identity sync_install 8b3fcc95, 10:49:47): the save's own file, reported 0.12 s after
// the save committed it, as "uncommitted changes to tracked files".
const ECHO = { error: 'install has uncommitted changes to tracked files', local_commits: [], conflict_files: [], local_files: ['experiments/evolve_case.yaml'] };
test('sync conflict: kept with its detail, said in words, cleared by the next sync', () => {
	let s = C.reduceGit(C.emptyGit(), ev({ sync: 'pending' }));
	assert.equal(s.sync, 'pending');
	s = C.reduceGit(s, ev({ sync: 'conflict', conflict: ECHO }));
	assert.equal(s.sync, 'conflict');
	assert.deepEqual(s.conflict, ECHO);
	assert.match(C.syncDetail(s.sync, s.conflict), /unsaved change to experiments\/evolve_case\.yaml that git doesn't have/);
	assert.match(C.conflictDetail({ ...ECHO, local_files: [], error: 'boom' }), /couldn't copy the newest commit into your installed app: boom/);
	assert.match(C.conflictDetail({ local_commits: [{ sha: 'x', subject: 'y' }], conflict_files: ['a'], local_files: ['a'] }), /1 change made in Studio that git doesn't have, and 1 of the files also changed on git/);
	assert.match(C.conflictDetail(null), /couldn't copy the newest commit/);
	s = C.reduceGit(s, ev({ sync: 'synced' }));
	assert.equal(s.sync, 'synced');
	assert.equal(s.conflict, null, 'a synced head clears the detail');
	const branch = C.reduceGit(C.reduceGit(C.emptyGit(), ev({ sync: 'conflict', conflict: ECHO })), ev({ ref: 'refs/heads/cc/x', sync: 'synced' }));
	assert.equal(branch.sync, 'conflict', "a draft branch's push says nothing about main's sync");
});

test("sync conflict: the person's own save seen too early is an echo, anything more is real", () => {
	assert.ok(C.isSaveEcho(ECHO, ['experiments/evolve_case.yaml']));
	assert.ok(C.isSaveEcho(ECHO, ['experiments/evolve_case.yaml', 'workflows/my_case.yaml']), 'the save wrote more files');
	assert.ok(!C.isSaveEcho(ECHO, ['workflows/my_case.yaml']), 'a file the save did not write');
	assert.ok(!C.isSaveEcho(ECHO, []), 'no known save');
	assert.ok(!C.isSaveEcho(ECHO, null));
	assert.ok(!C.isSaveEcho({ ...ECHO, local_commits: [{ sha: 'x', subject: 'y' }] }, ['experiments/evolve_case.yaml']), 'a commit of its own');
	assert.ok(!C.isSaveEcho({ ...ECHO, conflict_files: ['experiments/evolve_case.yaml'] }, ['experiments/evolve_case.yaml']), 'changed on both sides');
	assert.ok(!C.isSaveEcho({ ...ECHO, local_files: [] }, ['experiments/evolve_case.yaml']), 'no file named');
});

test('git read: the conflict detail comes with a conflict, never with another state', () => {
	const read = { app: 'demo-app', ref: 'refs/heads/main', sha: SHA, pushed_at: '2026-12-21T10:49:46Z', sync: 'conflict', conflict: { ...ECHO, local_commits: [{ sha: 'abc', subject: 'edit' }, 'junk'] } };
	const h = C.headFromGitRead(read);
	assert.equal(h.sync, 'conflict');
	assert.deepEqual(h.conflict.local_files, ['experiments/evolve_case.yaml']);
	assert.deepEqual(h.conflict.local_commits[0], { sha: 'abc', subject: 'edit' });
	assert.equal(C.headFromGitRead({ ...read, sync: 'synced' }).conflict, undefined);
	assert.deepEqual(C.asConflict(null), { local_commits: [], conflict_files: [], local_files: [] });
	const settled = C.settleSync(C.reduceGit(C.emptyGit(), ev({ sync: 'pending', pushed_at: '2026-12-21T10:49:46Z' })), h);
	assert.equal(settled.state.sync, 'conflict');
	assert.deepEqual(settled.state.conflict.local_files, ['experiments/evolve_case.yaml']);
	assert.equal(settled.refresh, false);
});

test('a push never overwrites a dirty form; drafts and tags do not refresh the page', () => {
	assert.equal(C.refreshAction(ev({}), false), 'refresh');
	assert.equal(C.refreshAction(ev({}), true), 'warn');
	assert.equal(C.refreshAction(ev({ ref: 'refs/heads/cc/x' }), false), 'ignore');
	assert.equal(C.refreshAction(ev({ ref: 'refs/tags/v1.0.0', tag: 'v1.0.0' }), false), 'ignore');
	assert.equal(C.refreshToast(ev({}), 'warn'), 'newer version on git — reload');
	assert.equal(C.refreshToast(ev({}), 'refresh'), 'Updated from git (aaaaaaa)');
});

test('draft run label and branch picker filter', () => {
	assert.equal(C.draftRunLabel({ sha: SHA, ref: 'cc/topic' }), 'draft · cc/topic');
	assert.equal(C.draftRunLabel({ ref: 'main' }), null);
	assert.equal(C.draftRunLabel({ ref: 'v1.2.3' }), null);
	assert.equal(C.draftRunLabel(undefined), null);
	assert.ok(C.matchesBranch({ ref: 'cc/a' }, 'cc/a'));
	assert.ok(!C.matchesBranch({ ref: 'cc/a' }, 'live'));
	assert.ok(C.matchesBranch({ ref: 'main' }, 'live'));
	assert.ok(C.matchesBranch(null, ''));
	const s = C.reduceGit(C.emptyGit(), ev({ ref: 'refs/heads/cc/z' }));
	assert.deepEqual(C.branchChoices(s, [{ git: { ref: 'cc/a' } }, { git: { ref: 'main' } }]), ['cc/a', 'cc/z']);
});

// ── continue in terminal ──
const jres = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const OKBODY = { ok: true, branch: 'cc/t1', sha: 'abcdef1234567890', committed: true, pushed: true };
const tick = () => new Promise((r) => setTimeout(r, 0));
async function atest(name, fn) {
	try { await fn(); pass++; console.log(`  ok   ${name}`); }
	catch (e) { fail++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
await atest('continue: posts {app} to the thread route, session cookie, and returns the saved state', async () => {
	let seen;
	const st = await C.continueInTerminal('', 't1', 'demo-app', async (u, i) => { seen = { u, i }; return jres(200, OKBODY); });
	assert.equal(seen.u, '/api/v1/me/agent/chat/t1/continue-in-terminal');
	assert.equal(seen.i.method, 'POST'); assert.equal(seen.i.credentials, 'include');
	assert.deepEqual(JSON.parse(seen.i.body), { app: 'demo-app' });
	assert.deepEqual(st, { kind: 'saved', branch: 'cc/t1', sha: 'abcdef1234567890', committed: true });
	assert.equal(C.continueWords(st), 'Saved to git: cc/t1 at abcdef1, pushed.');
	assert.match(C.continueWords({ ...st, committed: false }), /Nothing new to save/);
});
await atest('continue: 404, 400, 502 and network errors show the returned text', async () => {
	const run = (f) => C.continueInTerminal('', 't1', 'a', f);
	assert.deepEqual(await run(async () => jres(502, { error: 'push rejected: no xp:git scope' })), { kind: 'error', message: 'push rejected: no xp:git scope' });
	assert.match((await run(async () => jres(404, {}))).message, /not found/);
	assert.equal((await run(async () => jres(400, { error: 'bad app' }))).message, 'bad app');
	assert.match((await run(async () => { throw new Error('down'); })).message, /Couldn't reach/);
	assert.match((await run(async () => jres(502, null))).message, /could not be pushed/);
});
await atest('continue: 200 with ok false or pushed false is an error, never a success', async () => {
	const run = (b) => C.continueInTerminal('', 't1', 'a', async () => jres(200, b));
	assert.deepEqual(await run({ ...OKBODY, ok: false, error: 'dirty index' }), { kind: 'error', message: 'dirty index' });
	assert.equal((await run({ ...OKBODY, pushed: false })).kind, 'error');
	assert.equal((await run({ ...OKBODY, sha: '' })).kind, 'error');
	assert.equal((await run(null)).kind, 'error');
});
await atest('continue: one in-flight call is shared (strict mode, reopen); a settled one can be retried', async () => {
	let calls = 0, release;
	const gate = new Promise((r) => { release = r; });
	const run = C.createContinueRunner('', async () => { calls++; await gate; return jres(200, OKBODY); });
	const a = run('t1', 'demo-app'), b = run('t1', 'demo-app'), other = run('t2', 'demo-app');
	await tick();
	assert.equal(calls, 2, 'same thread+app shares, another thread does not');
	release();
	assert.equal((await a).kind, 'saved'); assert.equal(await a, await b);
	await other;
	await run('t1', 'demo-app');
	assert.equal(calls, 3, 'retry after settle fires again');
});
test('stream body carries xpio_repo for any turn grounded on an app, thread_id once the thread is saved', () => {
	assert.deepEqual(C.streamThreadField('t1', 'demo-app'), { thread_id: 't1', xpio_repo: 'demo-app' });
	assert.deepEqual(C.streamThreadField(null, 'demo-app'), { xpio_repo: 'demo-app' });
	assert.deepEqual(C.streamThreadField('t1', null), {});
	assert.deepEqual(C.streamThreadField('t1', ''), {});
	assert.deepEqual(C.streamThreadField('bad id', 'demo-app'), { xpio_repo: 'demo-app' });
});
await atest('continue: 429 means already saving, not an error', async () => {
	const st = await C.continueInTerminal('', 't1', 'a', async () => jres(429, { error: 'busy' }));
	assert.deepEqual(st, { kind: 'saving', already: true });
	assert.match(C.continueWords(st), /Already saving/);
});
test('continue: grounded only when the resolve names a valid app; chat thread parse', () => {
	assert.equal(C.groundedApp({ app: 'demo-app' }), 'demo-app');
	assert.equal(C.groundedApp({ app: '' }), null);
	assert.equal(C.groundedApp({ app: '$(x)' }), null);
	assert.equal(C.chatThread('chat:t_1'), 't_1');
	assert.equal(C.chatThread('app:a'), null);
	assert.equal(C.continueWords({ kind: 'saving' }), 'Saving your session to git…');
});
test('continue: the chat block switches to the pushed branch, then resumes the session', () => {
	const r = { ...base, ref: 'chat:t1', checkout: { kind: 'branch', value: 'cc/old' }, session_id: 'sess-1' };
	const b = C.buildChatBlocks(r, { branch: 'cc/t1' });
	assert.equal(b.open, OPEN('git switch cc/t1 && git pull -q --ff-only', `${IMPORT('sess-1')}\nclaude --resume sess-1`));
	assert.match(C.buildChatBlocks(r, null).open, /cc\/old/);
});

// ── block 2, run for real: a fresh folder, then the same folder again (the clone exists) ──
// A local bare repo stands in for xp.io and a stub `claude` on PATH records what it was asked to open.
{
	const { execFileSync } = await import('node:child_process');
	const { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync, mkdirSync } = await import('node:fs');
	const { join } = await import('node:path');
	const { tmpdir } = await import('node:os');
	const root = mkdtempSync(join(tmpdir(), 'cc-open-'));
	const sh = (cmd, cwd, env = {}) => execFileSync('bash', ['-c', cmd], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
	try {
		writeFileSync(join(root, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n');
		const bare = join(root, 'demo-app.git');
		sh(`git init -q --bare ${bare} && git clone -q ${bare} seed && cd seed && echo a > a && git add a && git commit -qm one && git push -q origin main && echo b > b && git add b && git commit -qm two && git push -q origin main && git switch -qc cc/topic && echo c > c && git add c && git commit -qm three && git push -q origin cc/topic`, root);
		const first = sh('git rev-parse main~1', join(root, 'seed')).trim();
		const bin = join(root, 'bin'); mkdirSync(bin);
		writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> ${join(root, 'claude.log')}\n`); chmodSync(join(bin, 'claude'), 0o755);
		const env = { PATH: `${bin}:${process.env.PATH}` };
		const work = join(root, 'work'); mkdirSync(work);
		const local = { ...base, clone_url: bare };
		const runBlock = (r) => sh(C.buildBlocks(r, null).open, work, env);
		const head = () => sh('git rev-parse HEAD && git branch --show-current', join(work, 'demo-app')).trim().split('\n');

		await atest('open block, fresh folder: clones and detaches at the sha', async () => {
			runBlock({ ...local, ref: 'run:demo-app/screen@20261212T160841Z', checkout: { kind: 'sha', value: first } });
			assert.deepEqual(head(), [first]);
		});
		await atest('open block, pasted again (the clone exists): reuses it, switches to the branch, no nested clone', async () => {
			writeFileSync(join(work, 'demo-app', 'keep.txt'), 'mine');
			runBlock({ ...local, ref: 'workflow:demo-app/screen', checkout: { kind: 'branch', value: 'cc/topic' } });
			const [, branch] = head();
			assert.equal(branch, 'cc/topic');
			assert.equal(readFileSync(join(work, 'demo-app', 'keep.txt'), 'utf8'), 'mine', 'the same working copy, not a fresh clone');
			assert.throws(() => sh('test -d demo-app/demo-app', work), 'no clone inside the clone');
			runBlock({ ...local, ref: 'app:demo-app', checkout: { kind: 'branch', value: 'main' } });
			assert.equal(head()[1], 'main');
			assert.deepEqual(readFileSync(join(root, 'claude.log'), 'utf8').trim().split('\n'),
				['/mcp__lumid__open run:demo-app/screen@20261212T160841Z', '/mcp__lumid__open workflow:demo-app/screen', '/mcp__lumid__open app:demo-app']);
		});
	} finally { rmSync(root, { recursive: true, force: true }); }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
