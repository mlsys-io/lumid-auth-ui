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
