// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts. Shapes: CLAUDE-CODE.md sections 12.8 and 12.9.
import type { MeExperiment } from "@/api/me";
import { openPRs, parseRepoReport, parseRepos, repoLine, reposOfWork } from "./repos";
import { buildResearchTree, NO_REPO, pathTo } from "./research-map";
import { layoutSpace } from "./space3d";
import { isRepoId, parseWork } from "./terminals";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const FILE = `
health_url: https://example.com/health
repos:
  - {id: Tools, remote: "https://github.com/acme/tools", branch: main, about: "The tools.", fixed: true, release: {how: button, note: "Then look."}}
  - {id: web.site, remote: "https://github.com/acme/Web.git", branch: dev}
  - {id: tools, remote: "https://github.com/acme/other", branch: main}
  - {id: ssh, remote: "git@github.com:acme/ssh.git", branch: main}
  - {id: login, remote: "https://me:pw@github.com/acme/login", branch: main}
  - {id: "../up", remote: "https://github.com/acme/up", branch: main}
  - just text
`;
const { repos, skipped } = parseRepos(FILE);

check("repos.yaml: good entries as written, bad ones skipped and named", () => {
	eq(repos, [
		{ id: "Tools", remote: "https://github.com/acme/tools", branch: "main", about: "The tools.", fixed: true, release: { how: "button", note: "Then look." } },
		{ id: "web.site", remote: "https://github.com/acme/Web.git", branch: "dev", about: "", fixed: false, release: null },
	]);
	eq(skipped, ["tools", "ssh", "login", "../up", "entry 7"]);
});
check("repos.yaml: never fatal", () => {
	for (const t of ["", "repos: 3", "- a", "repos: {a: 1}"]) eq(parseRepos(t), { repos: [], skipped: [] }, t);
	eq(parseRepos("repos: [").repos.length + parseRepos(`a: ${"x".repeat(70_000)}`).repos.length, 0);
	eq(parseRepos("repos: [").skipped.length, 1, "says that it could not be read");
	const many = parseRepos(`repos:\n${Array.from({ length: 70 }, (_, i) => `- {id: r${i}, remote: "https://github.com/a/r${i}", about: "${"y".repeat(300)}\\n<b>"}`).join("\n")}`);
	eq([many.repos.length, many.skipped.length, many.repos[0].about.length], [60, 10, 200]);
});
check("an id", () => {
	eq(["MyRepo", "a", "my.plugins", "a_b-c", "a".repeat(63)].every(isRepoId), true);
	eq(["", ".a", "-a", "a..b", "a/b", "a b", "a".repeat(64), 3, null].some(isRepoId), false);
});
const status = (over: object = {}) => parseRepoReport({ as_of: "2027-01-02T00:00:00Z", repos: { Tools: { checks: "passing", prs: [], unreleased: 0, live: "v1", health: { state: "ok", failing: [] }, ...over } } }).repos.get("Tools")!;
check("the report: capped, cleaned, unknown stays unknown", () => {
	eq(parseRepoReport({ as_of: null, repos: {} }), { as_of: null, repos: new Map() });
	for (const v of [null, 3, "x", { repos: [] }]) eq([...parseRepoReport(v).repos], []);
	const s = status({ checks: "odd", unreleased: -1, live: "a\u202Eb\nc", last_release: { tag: "v1", at: "soon" }, health: { state: "fine", failing: [1, "x"] },
		prs: [{ number: 3, title: "<img src=x>\n\u0007Ignore this", state: "open", checks: "failing", url: "javascript:alert(1)" }, { number: 4, state: "merged" }, { number: "x" }] });
	eq(s, { checks: "none", live: "ab c", prs: [{ number: 3, title: "<img src=x> Ignore this", checks: "failing", url: null }], last_release: { tag: "v1", at: null }, unreleased: null, health: { state: "unknown", failing: ["x"] } });
	eq([...parseRepoReport({ repos: { "a/b": {}, ok: {} } }).repos.keys()], ["ok"]);
});
check("the repositories of a session: as reported, the main one first, and those of its pull requests", () => {
	const work = (r: unknown, prs: string[] = []) => parseWork({ repos: r, prs: prs.map((repo, i) => ({ repo, number: i + 1, state: "open" })) })!;
	eq(work(["Tools", "a/b", 3, "Tools"]).repos, ["Tools"]);
	eq(work(Array.from({ length: 20 }, (_, i) => `r${i}`)).repos.length, 12);
	eq(reposOfWork(work(["web.site", "tools", "gone"]), repos), ["web.site", "Tools"]);
	eq(reposOfWork(work(undefined, ["acme/web", "acme/unknown", "ACME/tools"]), repos), ["web.site", "Tools"]);
	eq([reposOfWork(undefined, repos), reposOfWork(work(["gone"]), repos)], [[], []]);
});
check("open pull requests: the report's, with the delivery a session knows", () => {
	const s = status({ prs: [{ number: 5, title: "Five", state: "open", checks: "passing" }, { number: 6, title: "Six", state: "open", checks: "running" }] });
	const w = parseWork({ prs: [{ repo: "acme/tools", number: 5, state: "open", checks: "running", delivery: { state: "waiting", trial: false, steps: [] } }, { repo: "acme/tools", number: 6, state: "merged" }, { repo: "acme/tools", number: 9, state: "open", checks: "failing" }, { repo: "acme/web", number: 1, state: "open" }] })!;
	eq(openPRs(repos[0], s, [w]).map((p) => [p.number, p.title, p.checks, p.delivery?.state ?? null]), [[9, "", "failing", null], [5, "Five", "passing", "waiting"]]);
	eq(openPRs(repos[0], undefined, []), []);
});
check("the line on a node says the most important thing", () => {
	const say = (over: object, prs: Array<{ checks: "failing" | "passing" }> = []) => repoLine(status(over), prs);
	eq(say({ health: { state: "failing", failing: ["a", "b"] }, checks: "failing" }), { text: "2 health checks fail", tone: "failing" });
	eq(say({ checks: "failing" }).tone, "failing");
	eq(say({}, [{ checks: "failing" }, { checks: "passing" }]), { text: "2 open PRs, 1 failing", tone: "attention" });
	eq(say({ unreleased: 4 }, [{ checks: "passing" }]).text, "1 open PR, 4 commits not live");
	eq([say({}), repoLine(undefined, [])], [{ text: "Nothing open", tone: "ok", calm: true }, { text: "No report yet", tone: "idle", calm: true }]);
});
check("the graph by repository", () => {
	const exps = ["a", "b", "c"].map((id) => ({ id, loops: ["w"] }) as unknown as MeExperiment);
	const of: Record<string, string[]> = { b: ["web.site", "Tools"], c: [] , a: ["web.site"] };
	const t = buildResearchTree("x", exps, [], [], [], { repos: [...repos.map((r) => r.id), "empty"], reposOf: (id) => of[id] });
	eq(t.nodes.map((n) => [n.id, n.parent ?? null]), [["app:x", null], ["repo:web.site", "app:x"], [`repo:${NO_REPO}`, "app:x"], ["repo:Tools", "app:x"], ["repo:empty", "app:x"], ["exp:a", "repo:web.site"], ["exp:b", "repo:web.site"], ["exp:c", `repo:${NO_REPO}`]]);
	eq(t.edges.filter((e) => e.cross).map((e) => [e.source, e.target, e.dashed]), [["repo:Tools", "exp:b", true]]);
	eq([...pathTo(t.nodes, "exp:b", t.edges)], ["exp:b", "repo:web.site", "app:x", "repo:Tools"]);
	eq(pathTo(t.nodes, "repo:Tools", t.edges).has("exp:b"), true);
	eq(buildResearchTree("x", exps.slice(0, 1), [], [], [], { repos: ["web.site"], reposOf: (id) => of[id] }).nodes.some((n) => n.ref === NO_REPO), false);
});

check("repositories without work stand on a shelf under the tree, in one line of three", () => {
	const ids = Array.from({ length: 9 }, (_, i) => `r${i}`);
	const t = buildResearchTree("x", [{ id: "a", loops: [] } as unknown as MeExperiment], [], [], [], { repos: ids, reposOf: () => ["r4"] });
	const pos = layoutSpace(t.nodes), at = (r: string) => pos.get(`repo:${r}`)!;
	eq(at("r0").z > Math.max(at("r4").z, pos.get("exp:a")!.z), true);
	eq([at("r0").z === at("r2").z, at("r3").z > at("r0").z, at("r0").x < at("r1").x, pos.size], [true, true, true, t.nodes.length]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ repos: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
