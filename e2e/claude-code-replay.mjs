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

test('app block clones and enters the repo folder', () => {
	assert.equal(C.appBlock(base), 'git clone https://xp.io/demo/demo-app.git && cd demo-app');
});

test('branch checkout fast-forwards; sha checkout detaches', () => {
	assert.equal(C.objectBlock({ ref: 'workflow:demo-app/screen', checkout: { kind: 'branch', value: 'main' } }),
		'git fetch origin && git switch main && git pull --ff-only\nclaude "/mcp__lumid__open workflow:demo-app/screen"');
	assert.equal(C.objectBlock({ ref: 'run:demo-app/screen@20261212T160841Z', checkout: { kind: 'sha', value: SHA } }),
		`git fetch origin && git switch --detach ${SHA}\nclaude "/mcp__lumid__open run:demo-app/screen@20261212T160841Z"`);
});

test('version ref carries the #version into the open prompt', () => {
	const o = C.objectBlock({ ref: 'experiment:demo-app/lat#v2', checkout: { kind: 'sha', value: SHA } });
	assert.match(o, /claude "\/mcp__lumid__open experiment:demo-app\/lat#v2"$/);
});

test('chat resumes the session, else opens the chat ref', () => {
	const r = { ref: 'chat:t1', checkout: { kind: 'branch', value: 'cc/t1' }, session_id: '0000-1' };
	assert.equal(C.objectBlock(r), 'git fetch origin && git switch cc/t1 && git pull --ff-only\nclaude --resume 0000-1');
	assert.match(C.objectBlock({ ...r, session_id: null }), /claude "\/mcp__lumid__open chat:t1"$/);
});

test('odd branch names are quoted, never spliced', () => {
	const o = C.objectBlock({ ref: 'app:demo-app', checkout: { kind: 'branch', value: "x; rm -rf ~" } });
	assert.match(o, /git switch 'x; rm -rf ~' &&/);
	assert.equal(C.sh("a'b"), "'a'\\''b'");
	assert.equal(C.dq('a"$b`c'), '"a\\"\\$b\\`c"');
});

test('buildBlocks notes: detached hint, stash hint, non-owner', () => {
	const b = C.buildBlocks({ ...base, ref: 'run:demo-app/s@20261212T160841Z', checkout: { kind: 'sha', value: SHA }, is_owner: false }, null);
	assert.ok(b.notes.some((n) => /detached/.test(n)));
	assert.ok(b.notes.some((n) => /git stash/.test(n)));
	assert.ok(b.notes.some((n) => /not the owner/.test(n)));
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

test('badge words: sha, version, pushed ago, via client', () => {
	let s = C.reduceGit(C.emptyGit(), ev({ client: 'rest' }));
	s = C.reduceGit(s, ev({ ref: 'refs/tags/v0.8.3', tag: 'v0.8.3' }));
	const now = Date.parse('2026-12-17T10:00:12Z');
	assert.equal(C.badgeWords(s, now), 'main@aaaaaaa · v0.8.3 · pushed 12 s ago via the API');
	assert.equal(C.badgeWords(C.emptyGit(), now), '');
	assert.equal(C.badgeWords(C.reduceGit(C.emptyGit(), ev({ client: 'claude-code-mcp' })), now, '0.8.2'), 'main@aaaaaaa · v0.8.2 · pushed 12 s ago via Claude Code');
});

test('sync words and commit link', () => {
	assert.equal(C.syncWords('pending'), 'syncing…');
	assert.match(C.syncWords('conflict'), /^conflict/);
	assert.equal(C.syncWords('synced'), null);
	assert.equal(C.commitUrl('https://xp.io/demo/demo-app.git', 'abc'), 'https://xp.io/demo/demo-app/commit/abc');
	assert.equal(C.commitUrl(null, 'abc'), null);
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
