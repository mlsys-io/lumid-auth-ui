// The Research Fleet's public HTTP API, as ONE list the API tab renders (2026-11-29: "research fleet should have
// its apis"). Every row is an endpoint the fleet pages themselves call, so the list cannot drift into fiction.

export type FleetSite = "home" | "office" | "nus";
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
			{ method: "GET", path: "/tasks?limit=50", does: "jobs — yours, or every job for an admin" },
			{ method: "GET", path: "/results/{task_id}", does: "one job's result" },
			{ method: "GET", path: "/results/{task_id}/logs", does: "one job's logs" },
			{ method: "POST", path: "/workflows", does: "submit a workflow (YAML/JSON) to this site", scope: "flowmesh:workflows:write", body: "@workflow.json" },
		],
	},
	{
		id: "sandboxes", title: "Sandboxes", service: "sandboxes",
		intro: "Rent a shell on the fleet, publish ports, and read your storage. Everything is scoped to you.",
		endpoints: [
			{ method: "GET", path: "/sandboxes", does: "your sandboxes, plus the site's GPUs, sizes, images, port pool and ports in use" },
			{ method: "POST", path: "/sandboxes", does: "create one", scope: "sandbox:sandboxes:write", body: '{"name":"dev","cpu":4,"memory_gi":16,"ttl_hours":8,"ports":[8888]}' },
			{ method: "DELETE", path: "/sandboxes/{name}", does: "delete one — /home/<you> is kept", scope: "sandbox:sandboxes:write" },
			{ method: "PUT", path: "/sandboxes/{name}/ports", does: "set a running sandbox's public ports (not 22 — SSH uses the gateway)", scope: "sandbox:sandboxes:write", body: '{"ports":[{"port":8888,"label":"jupyter"}]}' },
			{ method: "POST", path: "/keys/sync", does: "push your lum.id SSH keys to this site's gateway" },
			{ method: "GET", path: "/storage", does: "the site's shared folders and your own home / scratch usage" },
			{ method: "GET", path: "/gpu-map", does: "every GPU machine, how its cards are split (whole / MIG slices / shares) and every rental — anyone signed in" },
			{ method: "GET", path: "/datasets", does: "file datasets mounted read-only at /datasets" },
			{ method: "PUT", path: "/datasets/{name}/files/{path}", does: "upload a file (request body = the file, up to 1 GB)", scope: "sandbox:sandboxes:write", body: "@file.csv" },
			{ method: "GET", path: "/username", does: "your username at this site, and whether a rename is pending" },
			{ method: "GET", path: "/whoami", does: "who this site thinks you are" },
			{ method: "GET", path: "/admin/sandboxes", does: "every user's sandboxes", admin: true },
		],
	},
	{
		id: "identity", title: "Your username (lum.id)", service: "identity",
		intro: "One login name and one numeric id on every cluster.",
		endpoints: [
			{ method: "GET", path: "/api/v1/user/username", does: "your name, id and earlier names" },
			{ method: "GET", path: "/api/v1/user/username/check?name=ada", does: "would this name be accepted? (taken, reserved, shape)" },
			{ method: "PUT", path: "/api/v1/user/username", does: "choose or change your name", body: '{"username":"ada"}' },
		],
	},
];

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

const GATEWAY: Record<FleetSite, number> = { home: 31223, office: 31226, nus: 31222 };
const SANDBOX_HOME: Record<FleetSite, string> = {
	home: "20 GiB network volume",
	office: "20 GiB network volume",
	nus: "100 GiB on the storage array — or, if the account is linked to an h0 login, that raw machine home with the sandbox home at ~/sandbox-home",
};
const SCRATCH: Record<FleetSite, string> = {
	home: "the machine's local disk, 50 GiB per person",
	office: "the machine's local disk, 50 GiB per person",
	nus: "the machine's local NVMe, no cap",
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
- Sandbox API: ${sbx}    Fleet (FlowMesh) API: ${fm}${site === "nus" ? "\n- NUS sandboxes are admin+ (other accounts get 403)." : ""}
- SSH into your sandboxes: \`ssh -p ${gw} gw@lum.id '<command>'\` (your lum.id SSH key picks the sandbox;
  \`scp -O -P ${gw}\` and \`rsync -e 'ssh -p ${gw}'\` work). SSH needs no public port.

## Where files go (same paths on every cluster)
Inside a sandbox:
- \`/home/<you>\` — KEEP WORK HERE. ${SANDBOX_HOME[site]}. Survives deleting the sandbox; per site.
- \`/scratch\` — ${SCRATCH[site]}. Fast, temporary, not backed up; tied to one machine.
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
-> the answer's \`connect\` (lum.id:<number>) is public; protect the service with a password/token.

## Limits
- ${site === "nus" ? "8 sandboxes per admin; 2 GPUs at the site" : "2 sandboxes per person per site; 1 GPU per sandbox"}; lifetime ≤ 48 h (CPU) / 24 h (GPU).
- 2 public ports per sandbox from ONE pool of 48 shared by all sites; port 22 is refused.
- Dataset upload: 1 GB per file.
- GPUs: DEDICATED ("gpu":N) = whole cards, yours alone — stopped if GPU use averages under 10% over an hour, so keep
  the card busy or use a shared piece. SHARED ("gpu_slice":"<id>" from \`gpu.slices\` in GET /sandboxes: a MIG slice
  at NUS, a ~8 GB share at office) is never stopped for low use. \`GET ${sbx}/gpu-map\` shows what is free.

## Errors (handle, don't blindly retry)
- 401 token missing/expired · 403 token lacks the write scope, or an admin-only resource
- 400 invalid request (name, size, port 22) · 409 no GPU free / name exists / at your limit / port pool full
- 422 a field out of range (the body names it)
`;
}
