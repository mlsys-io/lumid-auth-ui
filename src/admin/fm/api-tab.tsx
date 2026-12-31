// Research Fleet → API: every endpoint the fleet pages use, per site, with a copyable curl line.
// Words and data from lib/fleet-api.ts (tested). No request is made from this page.
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Bot, Copy, KeyRound } from "lucide-react";
import { AMD_ACCESS, AMD_FLEET_BASE, FLEET_API, SBX_DOCKER_STACKS, SBX_MOUNTS_INTRO, SBX_MOUNT_TABLE, SBX_QUICKSTART, FLEET_SITES, GUIDE_API_HREF, agentGuide, curlFor, fleetBase, specUrls, type FleetSite } from "../../lib/fleet-api";

const METHOD_TONE: Record<string, string> = {
	GET: "bg-lagoon-50 text-lagoon-700", POST: "bg-gold-50 text-gold-700",
	PUT: "bg-plum-50 text-plum-700", DELETE: "bg-brick-50 text-brick-700",
};

async function copy(text: string) {
	try { await navigator.clipboard.writeText(text); toast.success("Copied"); }
	catch { toast.error("Could not copy — select the line instead"); }
}

export default function ApiTab() {
	const [site, setSite] = useState<FleetSite>("home");
	return (
		<div className="space-y-6" data-testid="fleet-api">
			<section className="rounded-lg border border-ink-200 bg-card p-4">
				<div className="flex flex-wrap items-center gap-3">
					<KeyRound className="h-4 w-4 text-ink-600" aria-hidden />
					<p className="max-w-3xl text-meta text-ink-700">
						Everything on these pages is plain HTTP. Make a personal access token at{" "}
						<Link to="/studio/account/tokens" className="text-plum-700 underline">Account → Tokens</Link>, then{" "}
						<code className="rounded bg-ink-50 px-1 font-mono text-caption">export LUMID_TOKEN=lm_pat_live_…</code>.
						Reading works with any token; creating or deleting needs the scope named on that line.
					</p>
				</div>
				<div className="mt-3 flex flex-wrap items-center gap-2" role="radiogroup" aria-label="site">
					<span className="text-caption text-ink-600">Site:</span>
					{FLEET_SITES.map((s) => (
						<button key={s} type="button" role="radio" aria-checked={site === s} onClick={() => setSite(s)}
							className={`rounded-full border px-3 py-0.5 text-caption ${site === s ? "border-plum-300 bg-plum-50 text-plum-700" : "border-ink-300 text-ink-700 hover:bg-ink-50"}`}>
							{s}
						</button>
					))}
					<span className="text-caption text-ink-600">
						fleet <code className="font-mono">{fleetBase("fleet", site)}</code> · sandboxes{" "}
						<code className="font-mono">{fleetBase("sandboxes", site)}</code>
					</span>
				</div>
				<div className="mt-2 text-caption text-ink-700" data-testid="api-specs">
					Machine-readable (OpenAPI), for code and AI assistants:{" "}
					<a className="font-mono text-plum-700 underline" href={specUrls(site).sandboxes} target="_blank" rel="noreferrer">sandboxes</a>
					{" · "}
					<a className="font-mono text-plum-700 underline" href={specUrls(site).fleet} target="_blank" rel="noreferrer">FlowMesh</a>
					<span className="text-ink-600"> (send your token; every route there, including ones not listed below)</span>
				</div>
			</section>

			<section className="rounded-lg border border-lagoon-200 bg-card p-4" data-testid="api-sbx-quickstart">
				<h3 className="text-title font-medium text-ink-900">Sandbox service: create one with the E2B SDK</h3>
				<p className="mt-1 max-w-3xl text-caption text-ink-700">{SBX_QUICKSTART.intro}</p>
				<div className="mt-2 flex min-w-0 items-start gap-2">
					<pre className="min-w-0 flex-1 overflow-x-auto rounded bg-ink-50 px-2 py-1.5 font-mono text-caption text-ink-800">{SBX_QUICKSTART.code}</pre>
					<button type="button" onClick={() => void copy(SBX_QUICKSTART.code)} aria-label="copy E2B quickstart"
						className="mt-1 shrink-0 rounded p-1 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
						<Copy className="h-3.5 w-3.5" aria-hidden />
					</button>
				</div>
				<h4 className="mt-3 text-body font-medium text-ink-900">Folders in a sandbox</h4>
				<p className="mt-1 max-w-3xl text-caption text-ink-700">{SBX_MOUNTS_INTRO.replaceAll("`", "")}</p>
				<div className="mt-2 overflow-x-auto" data-testid="api-sbx-mounts">
					<table className="w-full max-w-3xl text-left text-caption text-ink-800">
						<thead className="text-ink-600"><tr><th className="py-1 pr-4 font-medium">Names in mounts</th><th className="py-1 pr-4 font-medium">Path</th><th className="py-1 font-medium">Access</th></tr></thead>
						<tbody>
							{SBX_MOUNT_TABLE.map((m) => (
								<tr key={m.path} className="border-t border-ink-100 align-top">
									<td className="py-1 pr-4 font-mono">{m.volumes.join(" + ")}</td>
									<td className="py-1 pr-4 font-mono">{m.path}</td>
									<td className="py-1">{m.access}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</section>

			{/* Docker inside a sandbox, and stacks (2026-12-26). Words and code in lib/fleet-api SBX_DOCKER_STACKS. */}
			<section className="rounded-lg border border-lagoon-200 bg-card p-4" data-testid="api-sbx-docker-stacks">
				{[SBX_DOCKER_STACKS.docker, SBX_DOCKER_STACKS.beside, SBX_DOCKER_STACKS.gpuDocker, SBX_DOCKER_STACKS.stacks].map((b, i) => (
					<div key={b.title} className={i === 0 ? "" : "mt-5"}>
						<h3 className="text-title font-medium text-ink-900">{b.title}</h3>
						<p className="mt-1 max-w-3xl text-caption text-ink-700">{b.body}</p>
						<div className="mt-2 flex min-w-0 items-start gap-2">
							<pre className="min-w-0 flex-1 overflow-x-auto rounded bg-ink-50 px-2 py-1.5 font-mono text-caption text-ink-800">{b.code}</pre>
							<button type="button" onClick={() => void copy(b.code)} aria-label={`copy ${b.title}`}
								className="mt-1 shrink-0 rounded p-1 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
								<Copy className="h-3.5 w-3.5" aria-hidden />
							</button>
						</div>
					</div>
				))}
				<p className="mt-4 max-w-3xl text-caption text-ink-700">{SBX_DOCKER_STACKS.lifetime}</p>
			</section>

			<section className="rounded-lg border border-plum-200 bg-card p-4" data-testid="agent-guide">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Bot className="h-4 w-4 text-plum-700" aria-hidden />
						<h3 className="text-title font-medium text-ink-900">For AI assistants (Claude, Codex…) — a brief to paste into their context</h3>
					</div>
					<button type="button" onClick={() => void copy(agentGuide(site))}
						className="inline-flex items-center gap-1.5 rounded-md border border-plum-300 bg-plum-50 px-3 py-1 text-caption font-medium text-plum-700 hover:bg-plum-100">
						<Copy className="h-3.5 w-3.5" aria-hidden /> Copy brief ({site})
					</button>
				</div>
				<p className="mt-1 max-w-3xl text-caption text-ink-600">
					Where files go (homes, <code className="font-mono">/scratch</code>, the shared <code className="font-mono">/mnt/*</code> stores and their
					writable <code className="font-mono">shared/</code> folders), a run-it recipe, the limits and what each error means — for the site picked above.
					It holds <code className="font-mono">$LUMID_TOKEN</code>, never a real token.
				</p>
				<pre className="mt-3 max-h-96 min-w-0 overflow-auto whitespace-pre rounded bg-ink-50 px-3 py-2 font-mono text-caption text-ink-800">{agentGuide(site)}</pre>
			</section>

			{/* AMD boxes: rented whole on the Sandboxes page; not one of the site pills above (lib/fleet-api AMD_ACCESS). */}
			<section className="rounded-lg border border-ember-200 bg-card p-4" data-testid="api-amd">
				<h3 className="text-title font-medium text-ink-900">AMD SHC2-395 boxes — how to access them</h3>
				<p className="mt-1 max-w-3xl text-caption text-ink-700">{AMD_ACCESS.intro}</p>
				{AMD_ACCESS.steps.map((s) => (
					<div key={s.title} className="mt-3">
						<h4 className="text-sm font-medium text-ink-800">{s.title}</h4>
						{s.body && <p className="mt-0.5 max-w-3xl text-caption text-ink-700">{s.body}</p>}
						{s.code && (
							<div className="mt-1.5 flex min-w-0 items-start gap-2">
								<pre className="min-w-0 flex-1 overflow-x-auto rounded bg-ink-50 px-2 py-1.5 font-mono text-caption text-ink-800">{s.code}</pre>
								<button type="button" onClick={() => void copy(s.code ?? "")} aria-label={`copy ${s.title}`}
									className="mt-1 shrink-0 rounded p-1 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
									<Copy className="h-3.5 w-3.5" aria-hidden />
								</button>
							</div>
						)}
					</div>
				))}
				<div className="mt-3">
					<h4 className="text-sm font-medium text-ink-800">Limits — read before relying on a box</h4>
					<ul className="mt-1 list-disc pl-5 text-caption text-ink-700">
						{AMD_ACCESS.limits.map((l) => <li key={l}>{l}</li>)}
					</ul>
				</div>
				<p className="mt-3 text-caption text-ink-700">
					The AMD site's FlowMesh API is real and admin-only:{" "}
					<code className="rounded bg-ink-50 px-1 font-mono text-caption">{AMD_FLEET_BASE}</code> (workers, nodes, tasks —
					the same endpoints as the FlowMesh list below, scoped to this site).
				</p>
			</section>

			{FLEET_API.map((g) => (
				<section key={g.id} className="rounded-lg border border-ink-200 bg-card p-4" data-testid={`api-${g.id}`}>
					<h3 className="text-title font-medium text-ink-900">{g.title}</h3>
					<p className="mt-1 max-w-3xl text-caption text-ink-600">{g.intro}</p>
					<ul className="mt-3 divide-y divide-ink-100">
						{g.endpoints.map((e) => {
							const line = curlFor(g, e, site);
							return (
								<li key={e.method + e.path} className="py-2.5">
									<div className="flex flex-wrap items-center gap-2">
										<span className={`rounded px-1.5 py-0.5 font-mono text-micro font-medium ${METHOD_TONE[e.method]}`}>{e.method}</span>
										<code className="font-mono text-meta text-ink-900">{e.path}</code>
										<span className="text-caption text-ink-700">— {e.does}</span>
										{e.scope && <span className="rounded-full border border-gold-300 px-2 text-micro text-gold-700" title="token scope needed">scope {e.scope}</span>}
										{e.admin && <span className="rounded-full border border-ink-300 px-2 text-micro text-ink-700">admin</span>}
									</div>
									<div className="mt-1.5 flex min-w-0 items-start gap-2">
										<pre className="min-w-0 flex-1 overflow-x-auto rounded bg-ink-50 px-2 py-1.5 font-mono text-caption text-ink-800">{line}</pre>
										<button type="button" onClick={() => void copy(line)} aria-label={`copy curl for ${e.method} ${e.path}`}
											className="mt-1 shrink-0 rounded p-1 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
											<Copy className="h-3.5 w-3.5" aria-hidden />
										</button>
									</div>
								</li>
							);
						})}
					</ul>
				</section>
			))}
			<p className="text-caption text-ink-600">
				More detail — request fields, limits and examples:{" "}
				<Link to={GUIDE_API_HREF} className="text-plum-700 underline">Sandboxes guide §12</Link>.
			</p>
		</div>
	);
}
