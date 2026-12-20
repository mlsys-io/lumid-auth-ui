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
		id: "sandboxes", title: "Sandboxes", service: "sandboxes",
		intro: "Rent a shell on the fleet, publish ports, and read your storage. Everything is scoped to you.",
		endpoints: [
			{ method: "GET", path: "/sandboxes", does: "your sandboxes, plus the site's GPUs, sizes, images, port pool and ports in use" },
			{ method: "POST", path: "/sandboxes", does: "create one", scope: "sandbox:sandboxes:write", body: '{"name":"dev","cpu":4,"memory_gi":16,"ttl_hours":8,"ports":[8888]}' },
			{ method: "DELETE", path: "/sandboxes/{name}", does: "delete one — /home/<you> is kept", scope: "sandbox:sandboxes:write" },
			{ method: "POST", path: "/sandboxes/{name}/extend", does: "keep it N more hours from now (up to 24 h with a GPU, 48 h without; never shortens; a GPU box not while others wait for a GPU)", scope: "sandbox:sandboxes:write", body: '{"hours":8}' },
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
		id: "sbx", title: "runmesh sandboxes (sbx): the fleet's servers and your usage", service: "identity",
		intro: "CPU and GPU sandboxes on runmesh.ai are created with the E2B SDK (see the box above), not with these routes. This one read tells you what the fleet has right now.",
		endpoints: [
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
		"from your runmesh balance. Home and office servers are open to every account; NUS is for admins. GPU sandboxes (a whole card or an ~8 GB slice of one, on the " +
		"office RTX 5080, 5090 and 6000 Ada cards and the home minis) can be stopped but not paused or resumed. The servers and what is free are in the last list below.",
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
	].join("\n"),
};

/** The SSH front door answers on 8443 for every site (the old per-site ports still work as a fallback). */
const GATEWAY: Record<FleetSite, number> = { home: 8443, office: 8443, nus: 8443 };
const SANDBOX_HOME: Record<FleetSite, string> = {
	home: "20 GiB network volume",
	office: "20 GiB network volume",
	nus: "100 GiB on the storage array — or, if the account is linked to an h0 login, that raw machine home with the sandbox home at ~/sandbox-home",
};
/** Who may rent which cards (GPU_ADMIN_PRODUCTS per site; checked live 2026-11-29). */
const GPU_ACCESS: Record<FleetSite, string> = {
	home: "every card (RTX PRO 4000, whole or as ~8 GB shares) is open to everyone",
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

// ---- AMD SHC2-395 boxes (2026-12-12) ---------------------------------------
// A SECOND KIND of site, and the reason it is not a FleetSite: everything below
// is about sandboxes, and `amd` has no sandbox-control — no /sbx/amd/api, no
// gateway port, no rental model. Adding it to FleetSite would have produced
// `https://lum.id/sbx/amd/api` and `ssh -p undefined gw@lum.id`, i.e. three
// invented URLs on a page whose whole premise is "every row is a real endpoint".
//
// These boxes are FlowMesh workers reached through an SSH tunnel to an office
// waypoint. Access needs neither a token nor a public port on the box.

/** Base of the AMD site's FlowMesh API — real and admin-only (401 without a token). */
export const AMD_FLEET_BASE = "https://lum.id/fm/amd/api/v1";

export interface AmdAccess {
	intro: string;
	steps: { title: string; body: string; code?: string }[];
	limits: string[];
}

export const AMD_ACCESS: AmdAccess = {
	intro:
		"Three Ryzen AI Max+ 395 machines (one unified Radeon 8060S each) on AMD's lab network. They are NOT " +
		"sandbox-control sites: no /sbx/amd/api, no gw@lum.id gateway, no slice/share rental. A shell is a " +
		"FlowMesh SSH task, reached through an SSH tunnel to the office bastion — the boxes themselves accept " +
		"no inbound connection.",
	steps: [
		{
			title: "1. Get into the waypoint",
			body:
				"The bastion (luyaobox7, kv.run:10020) holds one loopback-only forward per box: 2201→201, 2205→205, " +
				"2206→206. Your own bastion account reaches them; the office LAN is not exposed. Add this to " +
				"~/.ssh/config on any machine that can reach kv.run.",
			code: [
				"Host kvrun-jump7",
				"    HostName kv.run",
				"    Port 10020",
				"    User <your-bastion-account>",
				"    IdentityFile ~/.ssh/<your-key>",
				"    IdentitiesOnly yes",
				"",
				"Host amd-205",
				"    HostName 127.0.0.1",
				"    Port 2205",
				"    User <your-AMD-username>",
				"    IdentityFile ~/.ssh/<your-key>",
				"    IdentitiesOnly yes",
				"    ProxyJump kvrun-jump7",
				"    HostKeyAlias 10.67.8.205",
			].join("\n"),
		},
		{
			title: "2. Open a session on a box",
			body:
				"An empty box shows as IDLE on the sandboxes page but has no shell yet — one session per box, " +
				"which takes the whole machine. Submit an SSHTask, then read the port the worker logs " +
				"('SSH session ready: host=… port=…'). Sessions have a TTL; nothing is kept afterwards.",
		},
		{
			title: "3. Connect to the session",
			body:
				"The worker's published host:port is NOT reachable. The session runs on the box's container network, " +
				"so hop through the box:",
			code: "ssh -J amd-205 -p <session-port> appuser@172.17.0.2",
		},
	],
	limits: [
		"one session per box — it takes the whole machine, GPU memory shared with the CPU",
		"nothing is kept: no /home, datasets, published ports or image choice",
		"the session runs as the worker's own account and can read its credentials",
		"personal research only — never rent these to anyone else",
		"AMD's network passes payload only on :443, so a box cannot dial out an SSH tunnel of its own",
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
- Create/delete/quota over SSH, any site: \`ssh -p ${gw} gw@lum.id 'ctl new ${site}/NAME --cpu 2 --ttl 8'\`, \`ctl rm ${site}/NAME\`,
  \`ctl quota ${site}\` (the site is always written out; options are optional and the site's defaults apply). At home and
  office the first sandbox is created via the API/Studio, which sets up the namespace.

## runmesh sandboxes (CPU and GPU, E2B-compatible)
- runmesh.ai also runs CPU sandboxes (and GPU ones: whole card or ~8 GB slice, no pause) behind the E2B SDK: E2B_DOMAIN=sbx.runmesh.ai,
  a runmesh key in E2B_API_KEY. What the fleet has free right now: GET https://lum.id/api/v1/me/fleet/sbx-roster.
  The rest of this brief is for this site's sandbox-control API.

## Where files go (same paths on every cluster)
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

## Recipe: run something
1. Create (CPU; add "gpu":1 for a GPU):
   curl -s -X POST ${auth} -H "Content-Type: application/json" \\
     -d '{"name":"job1","cpu":4,"memory_gi":16,"ttl_hours":8}' ${sbx}/sandboxes
2. Wait: poll \`GET ${sbx}/sandboxes\` until that sandbox's \`phase\` is \`Running\` (seconds; minutes for a new image).
3. Run: ssh -p ${gw} gw@lum.id 'cd /home/<you> && python train.py > run.log 2>&1'
   (long jobs: start them under \`nohup\` or \`tmux\` and poll the log.)
4. Collect: scp -O -P ${gw} gw@lum.id:/home/<you>/run.log .
5. Delete when done (your home is kept):  curl -s -X DELETE ${auth} ${sbx}/sandboxes/job1
To publish a web app / notebook: PUT ${sbx}/sandboxes/job1/ports  {"ports":[{"port":8888,"label":"jupyter"}]}
-> the answer's \`connect\` (lum.id:<number>) is public, and the same port is HTTPS at https://<number>.sbx.lum.id/
   (web apps and notebooks; your lum.id login is never forwarded to it). Protect the service with a password/token.
In every box: /mnt/datasets, /mnt/models, /mnt/images (the cluster's shared stores, read-only, same paths as a
machine login) and HF_ENDPOINT = the site's Hugging Face mirror.
Docker inside: add "docker":true (its own dockerd, images on a 50 GiB disk)${site === "nus" ? `. Add "gpu":1 as well for
one whole card cut into MIG slices, one per container: docker run --device nvidia.com/gpu=0 …
At NUS the box's /var/lib/docker is your kept Docker cache (300 GB per machine, one box at a time; GET ${sbx}/docker-cache),
and pulls from docker.io, nvcr.io, ghcr.io and quay.io go through the NUS mirror.` : " — CPU only at this site."}

## Limits
- ${LIMITS[site]}; lifetime ≤ 48 h (CPU) / 24 h (GPU).
- 2 public ports per sandbox from ONE pool of 48 shared by all sites; port 22 is refused.
- Dataset upload: 1 GB per file.
- GPUs: a whole card ("gpu":N) is yours alone. A piece of one ("gpu_slice":"<id>" from \`gpu.slices\` in GET /sandboxes:
  a MIG slice at NUS, a ~8 GB share at home) is cheaper. \`GET ${sbx}/gpu-map\` shows what is free.

## Keeping a box, and when something is wrong
- Running out of time? POST ${sbx}/sandboxes/<name>/extend {"hours":8} (a GPU box: not while others wait for a GPU).
- Stuck, crashed or gone? GET ${sbx}/sandboxes/<name>/why — state, crashes (OOMKilled = out of memory: ask for
  more memory), the scheduler's reason, the last log lines, and why a deleted box ended.
- Full machine-readable API: ${specUrls(site).sandboxes} and ${specUrls(site).fleet}

## Errors (handle, don't blindly retry)
- 401 token missing/expired · 403 token lacks the write scope, or an admin-only resource
- 400 invalid request (name, size, port 22) · 409 no GPU free / name exists / at your limit / port pool full
- 422 a field out of range (the body names it)
`;
}
