// Research Fleet API reference. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { OFFICE_GPU_MOVED_NOTE, SBX_CREATE_EXAMPLE, SBX_DOCKER_STACKS, SBX_MOUNTS_INTRO, SBX_MOUNT_TABLE, SBX_QUICKSTART, FLEET_API, GUIDE_API_HREF, agentGuide, curlFor, fleetBase, specUrls } from "./fleet-api";
import { headingId } from "./heading-id";
import { SBX_FOLDERS } from "./sbx-create";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
check("home sandboxes are /sbx/api, other sites /sbx/<site>/api", () => {
	eq(fleetBase("sandboxes", "home"), "https://lum.id/sbx/api");
	eq(fleetBase("sandboxes", "office"), "https://lum.id/sbx/office/api");
	eq(fleetBase("fleet", "nus"), "https://lum.id/fm/nus/api/v1");
});
check("curl lines carry a token VARIABLE, the method and the body", () => {
	const sb = FLEET_API.find((g) => g.id === "sandboxes")!;
	const del = sb.endpoints.find((e) => e.method === "DELETE")!;
	eq(curlFor(sb, del, "office"), 'curl -s -X DELETE -H "Authorization: Bearer $LUMID_TOKEN" "https://lum.id/sbx/office/api/sandboxes/{name}"');
	const create = sb.endpoints.find((e) => e.method === "POST" && e.path === "/sandboxes")!;
	eq(curlFor(sb, create, "home").includes(`-H "Content-Type: application/json" -d '{"name":"dev"`), true);
	const id = FLEET_API.find((g) => g.id === "identity")!;
	eq(curlFor(id, id.endpoints[0], "nus"), 'curl -s -H "Authorization: Bearer $LUMID_TOKEN" "https://lum.id/api/v1/user/username"');
});
check("every write names the token scope it needs (or is identity's own, or the sandbox service's, which any signed-in caller may use)", () => {
	for (const g of FLEET_API) for (const e of g.endpoints)
		if (e.method !== "GET" && g.id !== "identity" && g.id !== "sbx" && e.path !== "/keys/sync") eq(!!e.scope, true, `${e.method} ${e.path}`);
});

check("agent brief: per-site base, gateway, storage rules, never a real token", () => {
	const g = agentGuide("office");
	eq(g.includes("https://lum.id/sbx/office/api") && g.includes("ssh -t -p 8443 gw@lum.id"), true);
	eq(g.includes("/mnt/datasets") && g.includes("shared/") && g.includes("500 GiB"), true);
	eq(/lm_pat_live_[A-Za-z0-9]/.test(g), false);
	eq(agentGuide("nus").includes("/models") && agentGuide("nus").includes("8443"), true);
	eq(agentGuide("home").includes("https://lum.id/sbx/api/sandboxes"), true);
});

check("audit 2026-11-29: what the live sites actually do", () => {
	const fm = FLEET_API.find((g) => g.id === "fleet")!;
	// FlowMesh refuses an unfiltered task list (400 unfiltered_task_list) — every task line must carry a filter.
	for (const e of fm.endpoints) if (e.path === "/tasks" || e.path.startsWith("/tasks?")) eq(/[?&](status|workflow_id|task_type|assigned_worker)=/.test(e.path), true, e.path);
	const admin = FLEET_API.find((g) => g.id === "sandboxes")!.endpoints.find((e) => e.path === "/admin/sandboxes")!;
	eq(admin.scope, "*");
	eq(agentGuide("home").includes("3 sandboxes per person"), true);
	eq(agentGuide("office").includes("2 sandboxes per person"), true);
	eq(agentGuide("nus").includes("8 sandboxes per admin"), true);
	// nginx gates /sbx/nus/ to admins (fleet admin check) except GET /gpu-map.
	eq(agentGuide("nus").includes("NUS is admin+") && !agentGuide("office").includes("admin+:"), true);
	eq(agentGuide("nus").includes("scope `*`"), true);
	eq(agentGuide("home").includes("8 GB share at home"), true);
	eq(agentGuide("nus").includes("nvidia.com/gpu=0") && !agentGuide("office").includes("nvidia.com/gpu=0"), true);
});

check("the guide link lands on §12: the docs page's heading id matches the link's hash", () => {
	eq("#" + headingId("12. API — rent, query, stop and operate"), GUIDE_API_HREF.slice(GUIDE_API_HREF.indexOf("#")));
	eq(headingId("11. NUS — the H100 site (admin+)"), "11-nus--the-h100-site-admin");
	eq(headingId("Limits"), "limits");
	eq(headingId("`/scratch` and *you*"), "scratch-and-you");
});

check("the API page covers what the sites serve (2026-11-29 review): lifecycle, images, datasets, keys, tokens, specs", () => {
	const all = FLEET_API.flatMap((g) => g.endpoints.map((e) => `${e.method} ${e.path}`));
	for (const want of ["POST /sandboxes/{name}/extend", "GET /sandboxes/{name}/why", "POST /sandboxes/{name}/save",
		"GET /quota", "GET /images", "DELETE /images/{repo}/{reference}", "POST /datasets", "DELETE /datasets/{name}", "POST /workflows/{workflow_id}/cancel",
		"POST /tasks/{task_id}/stop", "POST /api/v1/user/ssh-keys", "POST /api/v1/identity/personal-access-tokens"])
		eq(all.includes(want), true, want);
	eq(specUrls("home").sandboxes, "https://lum.id/sbx/api/openapi.json");
	eq(specUrls("nus").fleet, "https://lum.id/fm/nus/openapi.json");
	eq(agentGuide("office").includes("/sandboxes/<name>/why") && agentGuide("office").includes("openapi.json"), true);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;

check("runmesh sbx: the roster is listed, the quickstart names the E2B domain, and the low-use GPU stop is gone", () => {
	const all = FLEET_API.flatMap((g) => g.endpoints.map((e) => `${e.method} ${e.path}`));
	eq(all.includes("GET /api/v1/me/fleet/sbx-roster"), true);
	eq(SBX_QUICKSTART.code.includes("E2B_DOMAIN=sbx.runmesh.ai") && SBX_QUICKSTART.code.includes("\n"), true);
	for (const site of ["home", "office", "nus"] as const) eq(agentGuide(site).includes("under 10%"), false, site);
	eq(agentGuide("office").includes("sbx-roster"), true);
});

check("runmesh quickstart shows the GPU create and says who may use what", () => {
	eq(SBX_QUICKSTART.code.includes("api.sbx.runmesh.ai/api/v1/sandboxes") && SBX_QUICKSTART.code.includes('"slices":1'), true);
	eq(SBX_QUICKSTART.intro.includes("NUS is for admins") && !SBX_QUICKSTART.intro.includes("internal accounts"), true);
	eq(agentGuide("office").includes("open to every account"), true);
});

check("home, office and NUS make no new old-style boxes (410): the page and the brief send people to the service", () => {
	const create = FLEET_API.find((g) => g.id === "sandboxes")!.endpoints.find((e) => e.method === "POST" && e.path === "/sandboxes")!;
	eq(create.does.includes("410") && create.body!.includes("GB10"), true);
	for (const site of ["home", "office", "nus"] as const) {
		const g = agentGuide(site);
		eq(g.includes("ctl new sbx/NAME") && g.includes("410"), true, site);
		// Only the office brief shows a create call, and only for a GB10.
		eq(g.includes("curl -s -X POST") && g.includes('"gpu_product":"NVIDIA GB10"'), site === "office", site);
	}
});

check("the Docker section says where CPU containers go and no longer calls GPU Docker closed", () => {
	const t = JSON.stringify(SBX_DOCKER_STACKS);
	eq(["beside_key", "shared_folder", "group_member"].every((w) => t.includes(w)), true);
	for (const k of ["lumid.gpu", "lumid.docker", "lumid.disk_gb", "lumid.beside_key", "lumid.shared_folder"])
		eq(SBX_QUICKSTART.code.includes(k) && agentGuide("home").includes(k), true, k);
	eq(/not open yet|cannot run it yet|test accounts|security review/.test(t + agentGuide("home")), false);
	// Docker with a GPU opened to every account on 2026-12-27; NUS keeps it for admins, and the disk size is not used there.
	eq(SBX_DOCKER_STACKS.gpuDocker.body.includes("every account") && SBX_DOCKER_STACKS.gpuDocker.body.includes("lum.id admins"), true);
	eq("disk_gb" in JSON.parse(SBX_DOCKER_STACKS.gpuDocker.code.match(/-d '(.*)'/)![1]), false);
	// The Compose key is a volume, and the folder is there at every site (2026-12-27).
	eq(SBX_DOCKER_STACKS.stacks.body.includes("scratch:/scratch") && SBX_DOCKER_STACKS.stacks.code.includes("scratch:/scratch"), true);
	eq(/scratch: true|home site today/.test(t), false);
	for (const site of ["home", "office", "nus"] as const) eq(agentGuide(site).includes("beside_key"), true, site);
});

check("the office note names the cards that moved and what the form still offers", () => {
	eq(["5080", "5090", "6000 Ada", "runmesh.ai", "GB10"].every((w) => OFFICE_GPU_MOVED_NOTE.includes(w)), true);
});

check("the API page names the same folders the form asks for, and says the own folders need two names", () => {
	eq(SBX_MOUNT_TABLE.flatMap((m) => m.volumes).join(), SBX_FOLDERS.flatMap((f) => f.volumes).join());
	eq(SBX_MOUNTS_INTRO.includes("-own") && SBX_MOUNTS_INTRO.includes("Permission denied"), true);
	eq(SBX_CREATE_EXAMPLE.mounts.length <= 8 && !SBX_CREATE_EXAMPLE.mounts.some((m) => ["datasets", "models"].includes(m.volume)), true);
	for (const site of ["home", "office", "nus"] as const) eq(agentGuide(site).includes("mnt-datasets + mnt-datasets-own"), true, site);
});
