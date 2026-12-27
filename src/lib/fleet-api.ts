// The Research Fleet's public HTTP API, as ONE list the API tab renders (2026-11-29: "research fleet should have
// its apis"). Every row is an endpoint the fleet pages themselves call, so the list cannot drift into fiction.

export type FleetSite = "home" | "office" | "nus";
/** The API tab's "more detail" link: the guide's §12, by the id the docs page gives that heading. */
export const GUIDE_API_HREF = "/studio/docs/sandboxes#12-api--rent-query-stop-and-operate";
export const FLEET_SITES: FleetSite[] = ["home", "office", "nus"];

/** Base URL per service and site. Home sandboxes are `/sbx/api`, NOT `/sbx/home/api` (that 404s). */
export function fleetBase(service: "fleet" | "sandboxes", site: FleetSite): string {
	if (service === "fleet") return `https://lum.id/fm/${site}/api/v1`;
	return site === "home" ? "https://lum.id/sbx/api" : `https://lum.id/sbx/${site}/api`;
}

export interface FleetEndpoint {
	method: "GET" | "POST" | "PUT" | "DELETE";
	path: string;
	does: string;
	/** Token needed beyond "any signed-in lum.id token". */
	scope?: string;
	admin?: boolean;
	body?: string;
}

export interface FleetApiGroup {
	id: string;
	title: string;
	service: "fleet" | "sandboxes" | "identity";
	intro: string;
	endpoints: FleetEndpoint[];
}

/** A create with folders, for the API page. `optional` = start without a folder the account does not have, and say which. */
export const SBX_CREATE_EXAMPLE = {
	vcpu: 16, mem_mib: 65536, timeout_s: 3600, server: "s0", template: "gpu-cuda", gpu: { count: 1 },
	mounts: ["home", "scratch", "mnt-datasets", "mnt-datasets-own", "mnt-models", "mnt-models-own"].map((volume) => ({ volume, optional: true })),
};

export const FLEET_API: FleetApiGroup[] = [
	{
		id: "fleet", title: "Nodes, workers and jobs (FlowMesh)", service: "fleet",
		intro: "One FlowMesh server per site. Reads also work on the merged prefix /fm/api/v1 (every site at once); writes go to one site.",
		endpoints: [
			{ method: "GET", path: "/nodes", does: "machines at the site, with GPUs and state" },
			{ method: "GET", path: "/workers", does: "workers and what each one can run" },
			{ method: "GET", path: "/tasks?status=running", does: "jobs — yours, or every job for an admin. Always filter (status=, workflow_id=, task_type= or assigned_worker=): an unfiltered list is refused with 400" },
			{ method: "GET", path: "/results/{task_id}", does: "one job's result" },
			{ method: "GET", path: "/results/{task_id}/logs", does: "one job's logs" },
			{ method: "GET", path: "/results/{task_id}/files/{filename}", does: "one file a job produced (…/bundle = all of them)" },
			{ method: "GET", path: "/tasks/{task_id}", does: "one job's state" },
			{ method: "GET", path: "/tasks/{task_id}/logs/stream", does: "a job's log as it is written (server-sent events)" },
			{ method: "POST", path: "/tasks/{task_id}/stop", does: "stop one job", scope: "flowmesh:workflows:write" },
			{ method: "POST", path: "/workflows/validate", does: "check a workflow before submitting it", scope: "flowmesh:workflows:write", body: "@workflow.json" },
			{ method: "POST", path: "/workflows", does: "submit a workflow (YAML/JSON) to this site", scope: "flowmesh:workflows:write", body: "@workflow.json" },
			{ method: "GET", path: "/workflows?limit=20", does: "your newest workflows" },
			{ method: "GET", path: "/workflows/{workflow_id}", does: "one workflow and its jobs" },
			{ method: "GET", path: "/workflows/{workflow_id}/logs/stream", does: "every job's log in one stream (server-sent events)" },
			{ method: "POST", path: "/workflows/{workflow_id}/cancel", does: "cancel a workflow", scope: "flowmesh:workflows:write" },
		],
	},
	{
		id: "sandboxes", title: "Old-style site boxes and storage", service: "sandboxes",
		intro: "Home, office and NUS make no new boxes of this kind (410), except a GB10 at office: use the sandbox service above. These calls still list, extend and delete boxes already running, and read your storage. Everything is scoped to you.",
		endpoints: [
			{ method: "GET", path: "/sandboxes", does: "your boxes, whether the site still makes new ones (create.frozen) and until when old ones may run (create.end_at), plus its GPUs, sizes, images and ports" },
			{ method: "POST", path: "/sandboxes", does: "create one: a GB10 at office only. Anything else at home, office or NUS answers 410 (code \"retired\")", scope: "sandbox:sandboxes:write", body: '{"name":"dev","gpu":1,"gpu_product":"NVIDIA GB10","ttl_hours":8}' },
			{ method: "DELETE", path: "/sandboxes/{name}", does: "delete one — /home/<you> is kept", scope: "sandbox:sandboxes:write" },
			{ method: "POST", path: "/sandboxes/{name}/extend", does: "keep it N more hours from now (up to 24 h with a GPU, 48 h without, and never past the site's end date; never shortens; a GPU box not while others wait for a GPU)", scope: "sandbox:sandboxes:write", body: '{"hours":8}' },
			{ method: "GET", path: "/sandboxes/{name}/why", does: "why it is stuck, failing or gone: state, crashes, events, last log lines, and how it ended" },
			{ method: "POST", path: "/sandboxes/{name}/save", does: "save the box as an image in your registry project (home and office; up to 20 GB)", scope: "sandbox:sandboxes:write", body: '{"image":"my-env","tag":"v1"}' },
			{ method: "GET", path: "/sandboxes/{name}/save", does: "how that save is going" },
			{ method: "GET", path: "/images", does: "your saved images (one registry for home and office): tags, size, when saved, and the reference to start a box from" },
			{ method: "DELETE", path: "/images/{repo}/{reference}", does: "delete one of your saved images (a tag, or its sha256 digest)", scope: "sandbox:sandboxes:write" },
			{ method: "GET", path: "/docker-cache", does: "NUS: your kept Docker store per machine (size, 300 GB cap), which box is using it, the mirror" },
			{ method: "DELETE", path: "/docker-cache/{machine}", does: "NUS: delete your Docker cache on one machine (refused while a box uses it)", scope: "sandbox:sandboxes:write" },
			{ method: "GET", path: "/quota", does: "your limits and what you are using at this site" },
			{ method: "PUT", path: "/sandboxes/{name}/ports", does: "set a running sandbox's public ports (not 22 — SSH uses the gateway)", scope: "sandbox:sandboxes:write", body: '{"ports":[{"port":8888,"label":"jupyter"}]}' },
			{ method: "POST", path: "/keys/sync", does: "push your lum.id SSH keys to this site's gateway" },
			{ method: "GET", path: "/storage", does: "the site's shared folders and your own home / scratch usage" },
			{ method: "GET", path: "/gpu-map", does: "every GPU machine, how its cards are split (whole / MIG slices / shares) and every rental — anyone signed in" },
			{ method: "GET", path: "/datasets", does: "file datasets mounted read-only at /datasets" },
			{ method: "POST", path: "/datasets", does: "create an empty dataset", scope: "sandbox:sandboxes:write", body: '{"name":"my-data","note":"what it is"}' },
			{ method: "PUT", path: "/datasets/{name}/files/{path}", does: "upload a file (request body = the file; the cap is limits.max_file_mb in GET /datasets — 10 GB on every cluster; no size cap per dataset)", scope: "sandbox:sandboxes:write", body: "@file.csv" },
			{ method: "DELETE", path: "/datasets/{name}/files/{path}", does: "delete one file of your dataset", scope: "sandbox:sandboxes:write" },
			{ method: "DELETE", path: "/datasets/{name}", does: "delete your dataset", scope: "sandbox:sandboxes:write" },
			{ method: "GET", path: "/username", does: "your username at this site, and whether a rename is pending" },
			{ method: "POST", path: "/username/claim", does: "NUS: start linking an existing s0/h0 login (returns a code to put in that login's home)", scope: "sandbox:sandboxes:write", body: '{"name":"<login>"}' },
			{ method: "POST", path: "/username/claim/verify", does: "NUS: finish linking it", scope: "sandbox:sandboxes:write", body: '{"name":"<login>"}' },
			{ method: "GET", path: "/whoami", does: "who this site thinks you are" },
			{ method: "GET", path: "/admin/sandboxes", does: "every user's sandboxes (a token needs scope *; a narrower one gets 403 \"operator only\")", scope: "*", admin: true },
		],
	},
	{
		id: "identity", title: "Your account (lum.id): username, SSH keys, tokens", service: "identity",
		intro: "One login name and one numeric id on every cluster; the SSH keys every site's gateway trusts; and the tokens these calls use.",
		endpoints: [
			{ method: "GET", path: "/api/v1/user/username", does: "your name, id and earlier names" },
			{ method: "GET", path: "/api/v1/user/username/check?name=ada", does: "would this name be accepted? (taken, reserved, shape)" },
			{ method: "PUT", path: "/api/v1/user/username", does: "choose or change your name", body: '{"username":"ada"}' },
			{ method: "GET", path: "/api/v1/user/ssh-keys", does: "your SSH public keys" },
			{ method: "POST", path: "/api/v1/user/ssh-keys", does: "add one (then POST /keys/sync at a site, or just log in a minute later)", body: '{"title":"laptop","public_key":"ssh-ed25519 AAAA…"}' },
			{ method: "DELETE", path: "/api/v1/user/ssh-keys/{id}", does: "remove one" },
			{ method: "GET", path: "/api/v1/identity/personal-access-tokens", does: "your tokens (never their secret)" },
			{ method: "POST", path: "/api/v1/identity/personal-access-tokens", does: "make a token — the secret is shown ONCE; ask only for the scopes you need", body: '{"name":"my-agent","scopes":["sandbox:sandboxes:write"],"ttl_days":30}' },
			{ method: "DELETE", path: "/api/v1/identity/personal-access-tokens/{id}", does: "revoke one" },
		],
	},
	{
		id: "sbx", title: "Sandbox service: create, list and delete with your lum.id token", service: "identity",
		intro: "The same sandboxes as the New sandbox form. Folders go in `mounts`, by name; the table above says which name opens which path. To run commands inside one, use SSH or the E2B SDK.",
		endpoints: [
			{ method: "POST", path: "/api/v1/me/sbx/sandboxes", does: "create one. `server`, `site`, `cpu_model` and `gpu.model` are optional and use the words GET /api/v1/me/sbx/hardware answers with. Size: `vcpu` (1 to 128, never more than the server's cores) with `mem_mib` (up to 8 GiB per vCPU, 512 GiB at most). With `gpu` and no size you get 4 vCPU and 6 GiB per slice, a whole card counting as the slices sold of it", body: JSON.stringify(SBX_CREATE_EXAMPLE) },
			{ method: "GET", path: "/api/v1/me/sbx/sandboxes", does: "your sandboxes" },
			{ method: "DELETE", path: "/api/v1/me/sbx/sandboxes/{id}", does: "delete one; your home, scratch and own folders are kept" },
			{ method: "GET", path: "/api/v1/me/sbx/hardware", does: "the servers you can choose now: site, server, CPU model, GPU model, and what is free" },
			{ method: "GET", path: "/api/v1/me/fleet/sbx-roster", does: "every sandbox server (CPU vCPU in use of total; GPU cards and 8 GB slices free), per supplier, plus sandbox sessions started all time and in the last 30 days" },
		],
	},
];

/** The machine-readable specs (OpenAPI) for one site — give these to an agent instead of a hand-written list. */
export function specUrls(site: FleetSite): { sandboxes: string; fleet: string } {
	return { sandboxes: `${fleetBase("sandboxes", site)}/openapi.json`, fleet: `https://lum.id/fm/${site}/openapi.json` };
}

/** A copy-paste curl line for one endpoint at one site. `$LUMID_TOKEN` stays a variable — never a real token. */
export function curlFor(g: FleetApiGroup, e: FleetEndpoint, site: FleetSite): string {
	const base = g.service === "identity" ? "https://lum.id" : fleetBase(g.service, site);
	const url = `${base}${e.path}`;
	const parts = [`curl -s`];
	if (e.method !== "GET") parts.push(`-X ${e.method}`);
	parts.push(`-H "Authorization: Bearer $LUMID_TOKEN"`);
	if (e.body) {
		if (e.body.startsWith("@")) parts.push(`--data-binary ${e.body}`);
		else parts.push(`-H "Content-Type: application/json" -d '${e.body}'`);
	}
	parts.push(`"${url}"`);
	return parts.join(" ");
}

/** Shown on the Sandboxes page's New sandbox form at the office site: the 5080 / 5090 / 6000 Ada cards are not rented there any more. */
export const OFFICE_GPU_MOVED_NOTE =
	"The office RTX 5080, RTX 5090 and RTX 6000 Ada cards are rented as runmesh.ai sandboxes now, open to every account. " +
	"This form still offers the office GB10 and AMD cards and CPU sandboxes.";

/** How to create a runmesh sandbox (CPU or GPU) with the E2B SDK. Domain and key shape as in the runmesh quickstart. */
export const SBX_QUICKSTART = {
	intro:
		"CPU and GPU sandboxes on runmesh.ai speak the E2B API, so the E2B SDK works unchanged: point it at " +
		"sbx.runmesh.ai and use a runmesh API key (bk_live_…, from the runmesh.ai console). They are billed per second " +
		"from your runmesh balance. Home and office servers are open to every account; NUS is for admins. GPU sandboxes (a whole card or ~8 GB slices of one, on the " +
		"office RTX 5080, 5090 and 6000 Ada cards and the home minis; H100 and H200 at NUS) can be stopped but not paused or resumed. The servers and what is free are in the last list below.",
	code: [
		"pip install e2b",
		"export E2B_DOMAIN=sbx.runmesh.ai",
		"export E2B_API_KEY=bk_live_…        # a runmesh key, not a lum.id token",
		"python - <<'PY'",
		"from e2b import Sandbox",
		"sbx = Sandbox.create()               # CPU sandbox",
		"print(sbx.commands.run('uname -a').stdout)",
		"sbx.kill()",
		"PY",
		"",
		"# a GPU sandbox: the native API, a whole card or an ~8 GB slice",
		"curl -s -X POST https://api.sbx.runmesh.ai/api/v1/sandboxes \\",
		"  -H \"X-API-Key: $E2B_API_KEY\" -H 'content-type: application/json' \\",
		"  -d '{\"template\":\"gpu-cuda\",\"gpu\":{\"slices\":1},\"timeout_s\":900}'     # whole card: \"gpu\":{\"count\":1}",
		"",
		"# the same options from the E2B SDK go in metadata",
		"Sandbox.create('gpu-cuda', timeout=3600, metadata={",
		"    'lumid.gpu': 'slices=1',          # or 'count=1' for a whole card",
		"    'lumid.beside_key': 'true',       # may start CPU sandboxes beside it",
		"    'lumid.shared_folder': 'true'})   # /shared, the same folder in all of them",
		"Sandbox.create('docker', timeout=3600, metadata={'lumid.docker': 'true', 'lumid.disk_gb': '30'})",
	].join("\n"),
};

// Docker inside a sandbox and stacks of sandboxes (2026-12-26). Both are live on the
// runmesh.ai sandbox service; the words here are what was measured on it, not a plan.
export const SBX_DOCKER_STACKS = {
	docker: {
		title: "Docker inside a sandbox",
		body:
			"Ask for it with \"docker\": true. The service puts that sandbox on a microVM with a real Linux kernel, so " +
			"bridge networks, container DNS, published ports and docker compose behave as they do on a laptop. Pick the disk " +
			"with \"disk_gb\" (10 to 100); the server sets all of it aside, so when the answer is \"no capacity\" because of the disk, " +
			"ask for less. The ready-made docker template already has Docker 29.10.2, Compose and buildx: run " +
			"as root and start the daemon with dockerd-start. A 13 GB image pulls and runs; you can also build an image and push " +
			"it to a registry you run inside the same sandbox.",
		code: [
			"curl -s -X POST https://api.sbx.runmesh.ai/api/v1/sandboxes \\",
			"  -H \"X-API-Key: $E2B_API_KEY\" -H 'content-type: application/json' \\",
			"  -d '{\"template\":\"docker\",\"docker\":true,\"disk_gb\":30,\"timeout_s\":3600,\"user\":\"root\"}'",
			"# inside it:  dockerd-start && docker run --rm hello-world",
		].join("\n"),
	},
	beside: {
		title: "CPU containers that belong to a sandbox: start them beside it",
		body:
			"A program inside a sandbox can start more sandboxes on the same server, for example a database next to a GPU job. " +
			"Each is its own microVM at normal CPU speed. Create the first sandbox with \"beside_key\": true and it gets a key " +
			"that can only start CPU sandboxes beside it. They reach each other by name, and with \"shared_folder\": true all " +
			"see the same /shared folder. image takes any Docker image and command is what docker run would take; a new image is " +
			"built first, so repeat the call while the answer says image_building. They end with the first sandbox. A whole GB10 " +
			"takes most of its machine, so add \"size\": \"c4m8\" to leave room for them. Copy what " +
			"you need out of /shared before then.",
		code: [
			"# 1. outside: a GPU sandbox that may start others",
			"curl -s -X POST https://api.sbx.runmesh.ai/api/v1/sandboxes \\",
			"  -H \"X-API-Key: $E2B_API_KEY\" -H 'content-type: application/json' \\",
			"  -d '{\"template\":\"gpu-cuda\",\"gpu\":{\"slices\":1},\"beside_key\":true,\"shared_folder\":true,\"timeout_s\":3600}'",
			"",
			"# 2. inside it: a Redis microVM on the same server (the GPU image has python3, not curl)",
			"cat > start_db.py <<'EOF'",
			"import json, os, time, urllib.error, urllib.request",
			"req = urllib.request.Request(os.environ['SBX_API_URL'] + '/api/v1/sandboxes',",
			"    data=json.dumps({'image': 'redis:7', 'command': [], 'size': 'c2m2', 'group_member': 'db'}).encode(),",
			"    headers={'Authorization': 'Bearer ' + os.environ['SBX_BESIDE_KEY'], 'Content-Type': 'application/json'})",
			"while True:",
			"    try:",
			"        print(json.load(urllib.request.urlopen(req))['dns_name']); break",
			"    except urllib.error.HTTPError as e:",
			"        why = e.read().decode()",
			"        if 'image_building' not in why: raise SystemExit(why)",
			"        time.sleep(10)",
			"EOF",
			"python3 start_db.py   # prints its address, db.g-….internal; the name answers a few seconds later",
			"",
			"# from outside, the same thing: \"beside\": \"<sandbox id>\" in a normal create",
		].join("\n"),
	},
	gpuDocker: {
		title: "Docker with a GPU",
		body:
			"Open to every account on the NVIDIA servers at home and the office; at NUS it is for lum.id admins. Site folders work too; " +
			"disk_gb has no effect here. A container takes one slice with --device nvidia.com/gpu=slice0 (slice1, slice2, …) or everything with " +
			"nvidia.com/gpu=all, not both in one sandbox. Memory is limited per slice; compute is shared, so use a whole card " +
			"for timed work. A sandbox that holds more GPU memory than it rented is stopped. CPU work inside these containers " +
			"is slow: start it beside the sandbox instead. AMD GPUs cannot run Docker inside a sandbox.",
		code: [
			"curl -s -X POST https://api.sbx.runmesh.ai/api/v1/sandboxes \\",
			"  -H \"X-API-Key: $E2B_API_KEY\" -H 'content-type: application/json' \\",
			"  -d '{\"template\":\"docker\",\"docker\":true,\"gpu\":{\"slices\":2},\"timeout_s\":3600}'",
			"# inside it:  dockerd-start && docker run --rm --device nvidia.com/gpu=slice0 <image> nvidia-smi",
		].join("\n"),
	},
	stacks: {
		title: "A stack: several sandboxes on one private network",
		body:
			"One Compose file starts one task's services together. Inside the stack a service reaches another by its bare name " +
			"(dsm:8000); only ports under expose are open, and nothing crosses between stacks. From outside, an exposed port is " +
			"https://<port>-<sandbox id>.sbx.runmesh.ai with the stack's E2B-Traffic-Access-Token header. replace swaps one " +
			"service (its image changed, say) while the others keep running: send the whole file again and the services to replace. It took about a minute in our test. volumes: [\"scratch:/scratch\"] gives the " +
			"services one shared folder; it works at every site, also for Docker and GPU services. Such a stack may be kept on one " +
			"server, and its folder is deleted about 10 minutes after the stack ends, so copy out what you need. If that server " +
			"is full, the stack starts again on another one, so a command may run twice. Without a site in x-runmesh the service picks one; if that site has no room the stack ends as failed with no_capacity, so delete it and send it again, or name another site. x-runmesh carries the per-service size, " +
			"docker, disk_gb and gpu.",
		code: [
			"# compose.yaml",
			"# name: task-07",
			"# x-runmesh: {site: nus}",
			"# services:",
			"#   dsm:",
			"#     image: docker",
			"#     user: root",
			"#     command: [\"with-dockerd\",\"sh\",\"-c\",\"mkdir -p /srv && cd /srv && python3 -m http.server 8000\"]",
			"#     expose: [\"8000\"]",
			"#     healthcheck: {test: \"curl -sf localhost:8000/\"}",
			"#     volumes: [\"scratch:/scratch\"]",
			"#     x-runmesh: {vcpu: 4, mem_mib: 8192, docker: true, disk_gb: 30}",
			"#   agent:",
			"#     image: common",
			"#     command: [\"sleep\",\"infinity\"]",
			"#     depends_on: {dsm: {condition: service_healthy}}",
			"#     volumes: [\"scratch:/scratch\"]",
			"",
			"S=https://api.sbx.runmesh.ai/api/v1",
			"curl -s -X POST $S/stacks -H \"X-API-Key: $E2B_API_KEY\" -H 'content-type: application/json' \\",
			"  -d \"$(jq -Rs '{compose: ., timeout_s: 3600}' compose.yaml)\"",
			"curl -s $S/stacks/task-07 -H \"X-API-Key: $E2B_API_KEY\"          # services, their ids and URLs",
			"curl -s -X POST $S/stacks/task-07/replace -H \"X-API-Key: $E2B_API_KEY\" \\",
			"  -H 'content-type: application/json' -d \"$(jq -Rs '{compose: ., services: [\"dsm\"]}' compose.yaml)\"",
			"curl -s -X DELETE $S/stacks/task-07 -H \"X-API-Key: $E2B_API_KEY\"  # take it down",
		].join("\n"),
	},
	// The caps the service enforces on timeout_s (sbx-api SBX_MAX_TIMEOUT / SBX_GPU_MAX_TIMEOUT,
	// live 2026-12-26). The fleet's own SSH boxes keep their own, different limits (LIMITS above).
	lifetime: "A sandbox lives up to 60 hours without a GPU and 36 hours with one; a longer timeout_s is capped, not refused.",
};

/** The folders of a sandbox-service box: which volume name opens which path, and who may write there. */
export const SBX_MOUNTS_INTRO =
	"Name the folders you want in `mounts` when you create a sandbox; without it, no folder is there. For your own files in a shared store, ask for " +
	"two names together: the store and its `-own` partner. The store alone is read-only and shows your own files with their original owner, " +
	"so private ones answer \"Permission denied\". The older names `datasets` and `models` open /datasets and /models, always read-only, and have no " +
	"`-own` partner: use the `mnt-` names. At most 8 names per sandbox. `<you>` is your username on the servers.";
export const SBX_MOUNT_TABLE: { volumes: string[]; path: string; access: string }[] = [
	{ volumes: ["home"], path: "/home/<you>", access: "read and write; kept" },
	{ volumes: ["scratch"], path: "/scratch", access: "read and write; one server's fast disk, cleared after 30 days without use" },
	{ volumes: ["mnt-datasets", "mnt-datasets-own"], path: "/mnt/datasets", access: "read-only; read and write in /mnt/datasets/<you>" },
	{ volumes: ["mnt-models", "mnt-models-own"], path: "/mnt/models", access: "read-only; read and write in /mnt/models/<you>" },
	{ volumes: ["mnt-images", "mnt-images-own"], path: "/mnt/images", access: "read-only; read and write in /mnt/images/<you>" },
];

/** The SSH front door answers on 8443 for every site (the old per-site ports still work as a fallback). */
const GATEWAY: Record<FleetSite, number> = { home: 8443, office: 8443, nus: 8443 };
const SANDBOX_HOME: Record<FleetSite, string> = {
	home: "20 GiB network volume",
	office: "20 GiB network volume",
	nus: "100 GiB on the storage array — or, if the account is linked to an h0 login, that raw machine home with the sandbox home at ~/sandbox-home",
};
/** Who may rent which cards (GPU_ADMIN_PRODUCTS per site; checked live 2026-11-29). */
const GPU_ACCESS: Record<FleetSite, string> = {
	home: "the home cards (RTX PRO 4000) are rented as runmesh sandboxes (open to every account), not through this\n  site; it keeps only its older boxes",
	office: "the office GPU machines (luyao0–luyao4: RTX 6000 Ada, RTX 5090, RTX 5080) are run as runmesh sandboxes (open to every account), not\n  through this site; it keeps only its older boxes",
	nus: "whole H100/H200 cards need an admin session or a token with scope `*`\n  (a narrower admin token sees only the MIG slices of an H100)",
};
const LIMITS: Record<FleetSite, string> = {
	home: "3 sandboxes per person; 1 GPU per sandbox",
	office: "2 sandboxes per person; 1 GPU per sandbox (admins: 2)",
	nus: "8 sandboxes per admin; up to 4 whole GPUs per sandbox",
};
const SCRATCH: Record<FleetSite, string> = {
	home: "the machine's local disk, 50 GiB per person",
	office: "the machine's local disk, 50 GiB per person",
	nus: "the machine's local NVMe, 200 GiB per person",
};

// ---- AMD SHC2-395 boxes ------------------------------------------------------
// Rented whole, on the Sandboxes page, and entered through the same SSH front door as every other box. `amd` is not a
// FleetSite: it has no CPU boxes, datasets or public ports, so the per-site brief above does not describe it.

/** Base of the AMD site's FlowMesh API — real and admin-only (401 without a token). */
export const AMD_FLEET_BASE = "https://lum.id/fm/amd/api/v1";

export interface AmdAccess {
	intro: string;
	steps: { title: string; body: string; code?: string }[];
	limits: string[];
}

export const AMD_ACCESS: AmdAccess = {
	intro:
		"Three Ryzen AI Max+ 395 machines (one Radeon 8060S each, memory shared with the CPU) on AMD's lab network. " +
		"You rent a whole machine; there are no slices and no CPU-only boxes. The sandbox service rents these to selected " +
		"accounts for now; if yours is not one, the form says this account is not allowed to rent the machine.",
	steps: [
		{
			title: "1. Rent one",
			body: "On the Sandboxes page press New sandbox and pick the AMD 395. The form shows the price before you create it.",
		},
		{
			title: "2. Enter it",
			body: "The same address and SSH key as every other sandbox. The Sandboxes page shows this line with your box's name filled in.",
			code: "ssh -t -p 8443 gw@lum.id 'ctl enter amd/NAME'",
		},
	],
	limits: [
		"one rental per machine: it takes the whole machine",
		"24 hours at most",
		"no public ports",
	],
};


/** A self-contained brief an agent can be given as context: where files go, how to run, what the errors mean.
 *  Facts only (2026-11-29); `$LUMID_TOKEN` stays a variable. */
export function agentGuide(site: FleetSite): string {
	const sbx = fleetBase("sandboxes", site), fm = fleetBase("fleet", site), gw = GATEWAY[site];
	const auth = `-H "Authorization: Bearer $LUMID_TOKEN"`;
	return `# Lumid Research Fleet — agent brief (site: ${site})

## Access
- Token: a lum.id personal access token in \`Authorization: Bearer $LUMID_TOKEN\`. Reads work with any token;
  creating/deleting sandboxes or uploading needs scope \`sandbox:sandboxes:write\`; submitting FlowMesh work needs
  \`flowmesh:workflows:write\`. Never print or store the token in files you leave behind.
- Sandbox API: ${sbx}    Fleet (FlowMesh) API: ${fm}
${site === "nus" ? "- NUS is admin+: other accounts get 403 from every call except GET /gpu-map.\n" : ""}- GPUs at this site: ${GPU_ACCESS[site]}.
- SSH into your sandboxes, one login for every site: \`ssh -t -p ${gw} gw@lum.id 'ctl enter NAME'\` (\`ctl ls\` lists
  them; \`SITE/NAME\` if two sites share a name). A one-shot \`ssh -p ${gw} gw@lum.id '<command>'\`, \`scp -O -P ${gw}\` and
  \`rsync -e 'ssh -p ${gw}'\` go to your newest running sandbox, and are refused when you have running sandboxes at more
  than one site. SSH needs no public port.
- Create one in the sandbox service: \`ssh -t -p ${gw} gw@lum.id 'ctl new sbx/NAME --cpu 2'\`, then \`ctl enter sbx/NAME\`;
  \`ctl rm sbx/NAME\` deletes it. ${site} makes no new boxes itself: \`ctl new ${site}/NAME\` only answers with the line above.

## Sandbox service (CPU and GPU, E2B-compatible): use this for new work
- From code: the E2B SDK with E2B_DOMAIN=sbx.runmesh.ai and a runmesh key (bk_live_…, not a lum.id token) in E2B_API_KEY. GPU:
  a whole card or ~8 GB slices, no pause. What the fleet has free right now: GET https://lum.id/api/v1/me/fleet/sbx-roster.
- With a lum.id token: POST https://lum.id/api/v1/me/sbx/sandboxes ${JSON.stringify(SBX_CREATE_EXAMPLE)}
  (leave out \`server\`, \`template\` and \`gpu\` for a CPU box anywhere; GET /api/v1/me/sbx/hardware lists what you can choose).
- Docker: {"template":"docker","docker":true,"disk_gb":40}, then \`dockerd-start\` as root. Takes no folders. With a GPU, add
  "gpu":{"slices":1} and leave out disk_gb: then folders work too (home and office: every account; NUS: lum.id admins), and a container
  gets the card with \`docker run --device nvidia.com/gpu=slice0\` (or \`=all\`). ${SBX_DOCKER_STACKS.lifetime}
- CPU containers next to a GPU box: create it with "beside_key":true,"shared_folder":true. Inside, POST $SBX_API_URL/api/v1/sandboxes with
  \`Authorization: Bearer $SBX_BESIDE_KEY\` and {"image":"redis:7","command":[],"size":"c2m2","group_member":"db"}: a microVM on the same
  server, reached at the answer's dns_name, with the same /shared folder. It ends with its parent.
- The E2B SDK has no field for these: put them in metadata, as strings: "lumid.gpu":"slices=1" (or "count=1"), "lumid.docker":"true",
  "lumid.disk_gb":"40", "lumid.beside_key":"true", "lumid.shared_folder":"true", "lumid.site", "lumid.server", "lumid.image":"redis:7".
- Several services from one Compose file: POST https://api.sbx.runmesh.ai/api/v1/stacks (runmesh key). They reach each other by service name;
  \`volumes: ["scratch:/scratch"]\` on a service gives it the stack's shared folder, deleted about 10 minutes after the stack ends.
- "no capacity" that names the disk: the server sets the whole disk_gb aside, so ask for a smaller one.
- Folders: ${SBX_MOUNTS_INTRO}
${SBX_MOUNT_TABLE.map((m) => `  - ${m.volumes.join(" + ")} -> ${m.path} (${m.access})`).join("\n")}
- The rest of this brief is about this site's older boxes, which are being retired: list, extend, save and delete still
  work on ones already running, until the site's end date (\`create.end_at\` in GET /sandboxes; null = none set).${site === "office" ? " GB10 machines stay." : ""}

## Where files go in the older boxes (same paths on every cluster)
Inside a sandbox:
- \`/home/<you>\` — KEEP WORK HERE. ${SANDBOX_HOME[site]}. Survives deleting the sandbox; per site.
- \`/scratch\` — ${SCRATCH[site]}. Fast, temporary, not backed up; tied to one machine; deleted after 30 days with no box of yours on that machine.
- \`$HOME\` is \`/root\` and is LOST when the sandbox is deleted — \`cd /home/<you>\` first.
${site === "nus" ? "- `/models` — shared model weights, read-only.\n" : "- `/datasets` — published file datasets, read-only (publish/upload via the API below).\n"}On a machine you log into directly:
- \`/home/<you>\` — 500 GiB hard cap; at the cap writes fail until you delete.
- \`/scratch/<you>\` — the machine's local disk.
- \`/mnt/datasets\`, \`/mnt/models\`, \`/mnt/images\` — the cluster's shared stores: read-only at the top, write only in
  \`<store>/shared/<project>/\` (sticky: only the owner deletes). Per cluster, not backed up.
- \`HF_ENDPOINT\` is preset to the site's Hugging Face mirror — download through it, don't override it.
Rules: query tables (FinData, Lumid Data) instead of copying them; never put large data in a home.

## Recipe: run something in an older box
1. ${site === "office" ? `Create a GB10 box (the only kind still made here; any other create answers 410):
   curl -s -X POST ${auth} -H "Content-Type: application/json" \\
     -d '{"name":"job1","gpu":1,"gpu_product":"NVIDIA GB10","ttl_hours":8}' ${sbx}/sandboxes` : `New boxes are not made here (POST /sandboxes answers 410). Use the sandbox service above, or a box you already have.`}
2. Check it: \`GET ${sbx}/sandboxes\` until that sandbox's \`phase\` is \`Running\`.
3. Run: ssh -p ${gw} gw@lum.id 'cd /home/<you> && python train.py > run.log 2>&1'
   (long jobs: start them under \`nohup\` or \`tmux\` and poll the log.)
4. Collect: scp -O -P ${gw} gw@lum.id:/home/<you>/run.log .
5. Delete when done (your home is kept):  curl -s -X DELETE ${auth} ${sbx}/sandboxes/job1
To publish a web app / notebook: PUT ${sbx}/sandboxes/job1/ports  {"ports":[{"port":8888,"label":"jupyter"}]}
-> the answer's \`connect\` (lum.id:<number>) is public, and the same port is HTTPS at https://<number>.sbx.lum.id/
   (web apps and notebooks; your lum.id login is never forwarded to it). Protect the service with a password/token.
In every box: /mnt/datasets, /mnt/models, /mnt/images (the cluster's shared stores, read-only, same paths as a
machine login) and HF_ENDPOINT = the site's Hugging Face mirror.
Docker inside: a new box with it comes from the sandbox service (above). Of these older boxes, only those already made with it have it.
Those were made with "docker":true (their own dockerd, images on a 50 GiB disk)${site === "nus" ? `. Add "gpu":1 as well for
one whole card cut into MIG slices, one per container: docker run --device nvidia.com/gpu=0 …
At NUS the box's /var/lib/docker is your kept Docker cache (300 GB per machine, one box at a time; GET ${sbx}/docker-cache),
and pulls from docker.io, nvcr.io, ghcr.io and quay.io go through the NUS mirror.` : " — CPU only at this site."}

## Limits
- ${LIMITS[site]}; lifetime ≤ 48 h (CPU) / 24 h (GPU).
- 2 public ports per sandbox from ONE pool of 48 shared by all sites; port 22 is refused.
- Dataset upload: 10 GB per file (\`limits.max_file_mb\` in GET /datasets).
- GPUs: a whole card ("gpu":N) is yours alone. A piece of one ("gpu_slice":"<id>" from \`gpu.slices\` in GET /sandboxes:
  a MIG slice at NUS, a ~8 GB share at home) is cheaper. \`GET ${sbx}/gpu-map\` shows what is free.

## Keeping a box, and when something is wrong
- Running out of time? POST ${sbx}/sandboxes/<name>/extend {"hours":8} (a GPU box: not while others wait for a GPU).
- Stuck, crashed or gone? GET ${sbx}/sandboxes/<name>/why — state, crashes (OOMKilled = out of memory: ask for
  more memory), the scheduler's reason, the last log lines, and why a deleted box ended.
- Full machine-readable API: ${specUrls(site).sandboxes} and ${specUrls(site).fleet}

## Errors (handle, don't blindly retry)
- 410 this site makes no new boxes: use the sandbox service · 401 token missing/expired · 403 token lacks the write scope, or an admin-only resource
- 400 invalid request (name, size, port 22) · 409 no GPU free / name exists / at your limit / port pool full
- 422 a field out of range (the body names it)
`;
}
