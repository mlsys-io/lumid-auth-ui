// /studio/docs — the Documentation panel inside the Studio shell.
//
// One index over the guides/runbooks the platform ships, with an in-shell
// markdown reader at /studio/docs/:slug. The markdown sources are the same
// files the standalone /docs/* routes render (public/docs/*.md) — this page
// doesn't fork content, it gathers it behind the side panel.
//
// NOT EVERY DOC IS INDEXED HERE, and two deliberate omissions (2026-08-21):
//   * the xpio autoresearch contract — /docs/xpio-autoresearch stays LIVE and
//     public (anonymous forkers need it, /proj/CLAUDE.md and a pile of
//     xpcloud.yaml headers link to it, and super-admin deep-links an anchor
//     into it). Only the Studio index card was dropped.
//   * "How Lumid works" — /studio/docs/how still renders and /studio/how
//     still redirects to it, so existing links keep working; it is simply no
//     longer surfaced on the index.
// Re-adding either is a DOCS entry / a <Link>, nothing more.

import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import 'github-markdown-css/github-markdown-light.css';
import {
	ArrowUpRight, Zap, FileCode2, Activity, CandlestickChart, Compass, ArrowLeft, Cpu, Database, TerminalSquare, Bot, GraduationCap, Server, Workflow, Rocket, HardDrive, Hammer,
} from 'lucide-react';
import StudioHow from './how';
import { useAuth } from '../../hooks/useAuth';
import { Loading } from '../../components/ui/loading';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorFrayed, NotFound } from '@/components/illustrations/scenes';
import { me } from '@/api/me';
import { APP_DOCS, appDocHref, appGuideGroups, fetchAppDoc } from '@/lib/app-docs';
import { headingId, nodeText } from '@/lib/heading-id';
import type { Components } from 'react-markdown';

// Headings carry GitHub-style ids so a `#section` link lands on its heading (until 2026-11-29 they had none,
// and every deep link into a guide opened at the top).
const heading = (Tag: 'h1' | 'h2' | 'h3' | 'h4') => ({ children }: { children?: React.ReactNode }) =>
	<Tag id={headingId(nodeText(children))}>{children}</Tag>;
const HEADINGS: Components = { h1: heading('h1'), h2: heading('h2'), h3: heading('h3'), h4: heading('h4') };

interface DocEntry {
	slug: string;
	title: string;
	description: string;
	md: string;            // path under /docs/ (public assets)
	group: 'Guides' | 'Contracts' | 'Runbooks';
	icon: React.ComponentType<{ className?: string }>;
	standalone?: string;   // legacy full-page route, kept for deep links
	companion?: { to: string; label: string }; // live surface this doc documents
	// Dropped from the index grid but still renderable at /studio/docs/:slug.
	// The earlier omissions (xpio, "how") were done by deleting the DOCS entry,
	// which works only because those two have routes of their own; for a
	// markdown doc the entry IS the route, so hiding has to be a flag.
	hidden?: boolean;
	// (Admin+) docs — hidden from the index for non-admins and their reader
	// route redirects them away. UX only: the real gate is auth_request on
	// the /docs/<file> location in lum-id-landing.conf, without which the raw
	// markdown would stay publicly fetchable.
	adminOnly?: boolean;
}

const DOCS: DocEntry[] = [
	{
		// First on the list (2026-09-28): the undergrad persona walk found no
		// primer, no glossary and no worked good result anywhere a new user
		// looks — first-run is 800 lines and opens with a changelog. This is the
		// short path; first-run stays the long, evidenced one.
		slug: 'quant-quickstart',
		// Lives in its app now (src/lib/app-docs.ts); the slug still opens it.
		hidden: true,
		title: 'Quant Research Quickstart',
		description: 'Your first strategy in about 15 minutes, no trading experience needed: what a prediction-market contract is, the words you will meet, five steps, three real results and how to read them, and a checklist for "is it any good?".',
		md: 'quant-quickstart.md',
		group: 'Guides',
		icon: Rocket,
		companion: { to: '/studio/apps/quant-research', label: 'Quant Research' },
	},
	{
		// Second, after the quickstart: it is the only doc that assumes you have
		// never logged in, and every other Guide here reads better after it.
		slug: 'first-run',
		// Lives in its app now (src/lib/app-docs.ts); the slug still opens it.
		hidden: true,
		title: 'Quant Research Onboarding',
		description: 'The actual path, walked end to end as a plain user account — your first token, chat, installing the Quant Research app, and writing, deploying and reading a strategy. Records what misled, not just what worked.',
		md: 'first-run.md',
		group: 'Guides',
		icon: Compass,
		companion: { to: '/studio/docs/coding', label: 'AI coding' },
	},
	{
		// Its own guide again (2026-09-28). It was folded into `first-run` as §10 on
		// 2026-09-20, which made the Quant Research page carry both cohort tracks;
		// split back out so each track reads end to end on its own page. The slug
		// never went away (it was a hidden alias), so old links keep working.
		slug: 'mbb-consultant',
		// Lives in its app now (src/lib/app-docs.ts); the slug still opens it.
		hidden: true,
		title: 'AI Consulting Onboarding',
		description: 'Scored case interviews in the MBB Consultant app, walked end to end as a plain user account — the invitation code, installing the app, picking a mode, reading your score against the answer key, and staging corrections.',
		md: 'mbb-consultant.md',
		group: 'Guides',
		icon: GraduationCap,
		companion: { to: '/studio/apps/mbb-consultant', label: 'MBB Consultant' },
	},
	{
		// Placed after the two onboarding walkthroughs: it assumes you already
		// have an app open, and it is the only doc that covers the WRITE side of
		// the control plane (defining, adding an arm, dispatching) rather than
		// reading a surface.
		//
		// Absorbed the former `workflow-editor` page (2026-09-20). They were always
		// one story split in two — what a workflow IS and how to measure it, then
		// the surface you build it on — and the old entry said so in this comment.
		slug: 'workflows',
		title: 'Workflows and experiments',
		description: 'What separates a workflow from an experiment, how to define one, read its status, harvest a result, and drive the whole process from the chatbox. Then the canvas you build one on: all five dialects, what each edge style means, and what the importer drops. Two worked examples, one of them deliberately NOT concluding.',
		md: 'workflows.md',
		group: 'Guides',
		icon: Activity,
		companion: { to: '/studio/apps/mbb-consultant?surface=experiments', label: 'Experiments tab' },
	},
	{
		// A worked build, every screen taken by Playwright on live Studio (2026-12-12, operator: "put it on the doc
		// page"). It's the one guide that walks the New workflow editor node by node, then Settings (YAML) for what has
		// no form yet. Screens: public/docs/img/build-an-app/; scripts that took them: qlab/g1–g7.
		slug: 'build-an-app',
		title: 'Build an app in Studio: KOL Lab',
		description: 'A research app built end to end in the Studio UI: create the app, draw a five-step workflow (three Python steps, a model step, a backtest), say how a run is judged, add an experiment with six versions, and run it. Every screen shown, every value to type.',
		md: 'build-an-app.md',
		group: 'Guides',
		icon: Hammer,
	},
	{
		// The MLSys twin of build-an-app (2026-12-15, operator: "a page like build-an-app for a new user to create
		// mlsys app"). Built by a fresh plain-user account through the UI; screens in
		// public/docs/img/build-an-mlsys-app/, taken by qlab/m2–m33.
		slug: 'build-an-mlsys-app',
		title: 'Build an MLSys app in Studio: LLM Serving Lab',
		description: 'A serving-design app built end to end in the Studio UI from MLSys Research’s services: create the app, measure each run with the simulator after Workload → Hardware → Compose, run it once, try 12 versions across two settings, read the answer and the goal landscape, then check the best designs on a real GPU.',
		md: 'build-an-mlsys-app.md',
		group: 'Guides',
		icon: Cpu,
	},
	{
		// RETIRED 2026-09-20 — this page WAS `experiments`; it absorbed
		// `workflow-editor` and now lives at `workflows`.
		//
		// The alias exists because the rename dropped the old slug entirely,
		// which 404s every bookmark and every external link to
		// /studio/docs/experiments. The four other retirements got an alias;
		// this one was a RENAME and so quietly did not, which is the easier
		// mistake to make and the harder one to notice — nothing inside the
		// repo linked to it, so no internal check caught it.
		slug: 'experiments',
		title: 'Workflows and experiments',
		description: 'Moved to /studio/docs/workflows.',
		md: 'workflows.md',
		group: 'Guides',
		icon: Activity,
		hidden: true,
	},
	{
		// RETIRED 2026-09-20 — merged into `workflows`. Kept as a hidden alias,
		// not deleted: for a markdown doc the ENTRY IS THE ROUTE, so removing it
		// 404s every link already in the wild. Same pattern as the `deepseek`
		// alias below.
		slug: 'workflow-editor',
		title: 'The workflow canvas',
		description: 'Merged into /studio/docs/workflows.',
		md: 'workflows.md',
		group: 'Guides',
		icon: Workflow,
		hidden: true,
	},
	{
		// slug is 'coding', not 'deepseek': the page is about AI coding as a
		// capability and now documents TWO models, so naming the URL after one of
		// them aged badly the moment a second arrived. The old slug is kept below
		// as a hidden alias -- for a markdown doc the ENTRY IS THE ROUTE, so
		// deleting it would 404 every link already in the wild, including the one
		// in first-run.md and anything a user bookmarked.
		slug: 'coding',
		title: 'AI coding',
		description: 'The model you are actually on, and it is unlimited. The one timeout setting that matters, why the first turn is slow, and what "unlimited" does and does not mean.',
		md: 'coding.md',
		group: 'Guides',
		icon: Bot,
		companion: { to: '/studio/docs/claude', label: 'Client setup' },
	},
	{
		// Back-compat alias for /studio/docs/deepseek. Hidden from the index grid
		// but still renderable, so existing links keep resolving to the same page.
		slug: 'deepseek',
		title: 'AI coding',
		description: 'Renamed to /studio/docs/coding.',
		md: 'coding.md',
		group: 'Guides',
		icon: Bot,
		hidden: true,
	},
	{
		slug: 'claude',
		title: 'Claude account pool (Admin+)',
		description: 'Pooled Anthropic accounts — Sonnet/Haiku for admin, Opus/Fable for super_admin. Claude Code client setup, the role/model matrix, per-user pool quota, and session recording. Everyone else wants "AI coding" first.',
		md: 'claude_pool.md',
		group: 'Guides',
		icon: Zap,
		adminOnly: true,
		standalone: '/docs/claude',
		companion: { to: '/code', label: 'Quota dashboard' },
	},
	{
		slug: 'lqt-strategies',
		// Lives in its app now (src/lib/app-docs.ts); the slug still opens it.
		hidden: true,
		title: 'LQT strategies',
		description: 'Write & submit a prediction-market trading strategy — DSL, compile pipeline, canary lanes, telemetry.',
		md: 'lqt-strategies.md',
		group: 'Guides',
		icon: CandlestickChart,
		standalone: '/docs/lqt-strategies',
		companion: { to: '/studio/strategies', label: 'Your strategies' },
	},
	{
		// Moved out of the quant-research app's Data tab 2026-11-24: a 94-line
		// reference manual (replay axes, venues, signal publishing, retention,
		// fee model) inside a tab. The tab keeps a summary and links here.
		slug: 'lqt-backtest-data',
		// Lives in its app now (src/lib/app-docs.ts); the slug still opens it.
		hidden: true,
		title: 'Backtest data',
		description: 'What a backtest can replay: venues and instrument ids, recorded signals, the replay window, fees and book, and how to get new data recorded.',
		md: 'lqt-backtest-data.md',
		group: 'Guides',
		icon: Database,
		companion: { to: '/studio/apps/quant-research?surface=data', label: 'Quant Research' },
	},
	{
		// Split out of first-run 2026-08-29: 138 lines of producer tutorial that
		// arrived before the reader had deployed anything. It is the natural
		// SECOND project, so it reads better as its own page with a pointer left
		// behind — not as a digression inside the walkthrough.
		slug: 'lqt-signals',
		// Lives in its app now (src/lib/app-docs.ts); the slug still opens it.
		hidden: true,
		title: 'Producing your own signal',
		description: 'The other half of a strategy: when no one publishes the signal you need. An LLM reading news, end to end — what the signal is, where the code runs, and what it costs.',
		md: 'lqt-signals.md',
		group: 'Guides',
		icon: Bot,
		companion: { to: '/studio/docs/first-run', label: 'Onboarding' },
	},
	{
		// Lives in its app (src/lib/app-docs.ts): MLSys Research's Guide tab, added 2026-11-29.
		slug: 'mlsys-research',
		hidden: true,
		title: 'MLSys Research guide',
		description: 'Design how to serve a language model on a real GPU: search on the free simulator, confirm on an RTX 5080 within a GPU budget, calibrate, and get graded on your reasoning.',
		md: 'mlsys-research.md',
		group: 'Guides',
		icon: Cpu,
		companion: { to: '/studio/apps/mlsys-research', label: 'MLSys Research' },
	},
	{
		slug: 'trading-api',
		title: 'Trading API',
		description: 'QuantArena order-submission API reference — auth headers, endpoints, symbols, market hours.',
		md: 'TRADING_API.md',
		group: 'Guides',
		icon: Activity,
		// Hidden from the index, route kept alive for existing deep links.
		hidden: true,
	},
	{
		// Placed before findata-sql and flowmesh-ssh deliberately: this is the
		// doc for the surface most people reach for first, and both of those
		// read as follow-ups to it rather than the other way round.
		slug: 'sandboxes',
		title: 'Sandboxes — a shell on the fleet',
		description: 'Rent a container on real hardware with a home directory that outlives it — SSH keys first, the per-machine GPU ceiling, datasets vs attached sources, querying FinData without copying it, and what survives a delete.',
		md: 'sandboxes.md',
		group: 'Guides',
		icon: TerminalSquare,
		companion: { to: '/studio/research-fleet/sandboxes', label: 'Rent a sandbox' },
	},
	{
		// Written after the 2026-11-27/28 storage maintenance: one page for "which
		// folder do I use" across NUS, office and home, so sandboxes.md and
		// flowmesh-ssh.md can link here instead of each restating the limits.
		slug: 'storage',
		title: 'Where your files live',
		description: 'Home, local disk, models, container images and big data on each cluster — which folder to use for what, the limits on each, and where large datasets go.',
		md: 'storage.md',
		group: 'Guides',
		icon: HardDrive,
	},
	{
		// Data at the three moments people meet it: finding it (catalog), setting
		// up a run that reads it (Research Fleet, Home or Office), and seeing what
		// the run produced. The Catalog's "How jobs use data" link lands here.
		slug: 'data-jobs',
		title: 'Use your data in workflows and jobs',
		description: 'Find a table and where it lives, ask about it in plain words, read it from a Lumilake or FlowMesh run, see and download what the run produced, and run jobs that may read only the tables they name.',
		md: 'data-jobs.md',
		group: 'Guides',
		icon: Database,
		companion: { to: '/studio/data-warehouse', label: 'Open the catalog' },
	},
	{
		slug: 'findata-sql',
		title: 'FinData SQL access',
		description: 'Query the FinData warehouse with real SQL — mint your own credential, psql/DBeaver/DuckDB, verify-full TLS, read-only guardrails, schema orientation.',
		md: 'findata-sql.md',
		group: 'Guides',
		icon: Database,
		// The doc explains the warehouse; the panel is the only way to get a
		// credential for it. Without this link the two never referenced each
		// other, so reading the guide left you to go find the mint page.
		companion: { to: '/studio/account/findata-sql', label: 'Mint a credential' },
	},
	{
		// RETIRED 2026-09-20 — merged into `compute`, which is Admin+. That is
		// not a demotion: /fm and /ll are BOTH admin-gated at the edge (a
		// non-admin PAT measured 403 on each), so this page's "a normal user
		// PAT is enough" premise was false and every example under its
		// "verified" heading was unrunnable for the audience it addressed. The
		// genuinely public half — the chatbox/MCP path and the per-caller
		// /me/compute/jobs routes — moved to `workflows`, not behind the gate.
		slug: 'fm-ll-queries',
		title: 'FlowMesh & Lumilake queries',
		description: 'Merged into /studio/docs/compute.',
		md: 'lumilake-flowmesh.md',
		group: 'Guides',
		icon: Cpu,
		adminOnly: true,
		hidden: true,
	},
	{
		slug: 'flowmesh-ssh',
		title: 'FlowMesh SSH tasks',
		description: 'Get an interactive shell on a GPU/CPU worker — forward vs proxy access, per-site port ranges, the task spec, and the failure modes worth recognising.',
		md: 'flowmesh-ssh.md',
		group: 'Guides',
		icon: TerminalSquare,
		companion: { to: '/studio/docs/compute', label: 'Running jobs on the fleet' },
	},
	{
		slug: 'infrastructure-setup',
		title: 'Onboarding a GPU box (Admin+)',
		description: 'The three layers a new node needs — registry, FlowMesh runtime, and self-heal — what happens automatically, and the failure modes where one layer is done and the other two are not.',
		md: 'infrastructure-setup.md',
		group: 'Runbooks',
		icon: Server,
		adminOnly: true,
		// The bootstrap-token minter is a LIVE tool and cannot be markdown, so the
		// page survives at /studio/admin/infra-setup and §3 links to it. Converting
		// the guide without keeping that would have deleted a working capability.
		companion: { to: '/studio/compute', label: 'Compute fleet' },
	},
	{
		// Both halves of one story on purpose: the contract a workflow author
		// needs, then the demo as the worked example. Splitting them would
		// separate the constraints (model architecture, pixel rank, per-JOB
		// hardware) from the only place they are observable — a real run.
		//
		// Admin+ because it names the office lane's GPUs, the deployment env
		// the endpoints come from, and how to pull FlowMesh task logs. NOTE its
		// screenshots are gated by a SEPARATE nginx block keyed on the
		// `lumilake-flowmesh-` filename prefix: the admin regex matches `.md`
		// only, so before that block an Admin+ doc's images were public.
		// RENAMED to `compute` 2026-09-20, absorbing the retired `fm-ll-queries`.
		//
		// The FILE deliberately keeps its old name. The nginx Admin+ gate is a
		// filename regex (`^/docs/(…|lumilake-flowmesh)\.md$`, plus a second
		// block for its images), and `adminOnly` here only hides the card and
		// redirects the reader route — it does not protect the asset. Renaming
		// the .md would serve this page to anyone who guessed the new filename.
		//
		// That is not hypothetical: this gate already shipped broken once, by
		// bumping one of lumid-landing's TWO ConfigMap volumes while the other
		// still served the old config — Argo read Synced/Healthy and anonymous
		// curl still returned 200. Not worth re-opening for a tidier filename.
		slug: 'compute',
		title: 'Running jobs on the fleet (Admin+)',
		description: 'FlowMesh and Lumilake end to end: the surface and who can call it, the native workflow dialect, the model and hardware constraints that fail with errors naming neither, how to read a running job, and vla-curation as the worked example with its runbook.',
		md: 'lumilake-flowmesh.md',
		group: 'Runbooks',
		icon: Cpu,
		adminOnly: true,
		companion: { to: '/studio/a/vla-curation', label: 'The demo' },
	},
	{
		// Back-compat alias for the pre-rename slug.
		slug: 'lumilake-flowmesh',
		title: 'Lumilake + FlowMesh workflows (Admin+)',
		description: 'Renamed to /studio/docs/compute.',
		md: 'lumilake-flowmesh.md',
		group: 'Runbooks',
		icon: Cpu,
		adminOnly: true,
		hidden: true,
	},
	{
		slug: 'operations',
		title: 'Operations runbook (Admin+)',
		description: 'Whole-stack health probe — the 17 dimensions, what each check means, and how to respond when one goes red.',
		md: 'operations.md',
		group: 'Runbooks',
		icon: Compass,
		adminOnly: true,
		standalone: '/docs/operations',
		companion: { to: '/status/operations', label: 'Live status' },
	},
	{
		slug: 'plugin-image-cd',
		title: 'Plugin-image CD (Admin+)',
		description: 'Shipping plugin-baked images for Lumilake & FlowMesh — build, digest-pin, Argo roll, GPU-fleet per-box recipe.',
		md: 'plugin-image-cd.md',
		group: 'Runbooks',
		icon: FileCode2,
		adminOnly: true,
		standalone: '/docs/plugin-image-cd',
	},
];

const GROUP_ORDER: DocEntry['group'][] = ['Guides', 'Contracts', 'Runbooks'];
// What the index renders. Hidden docs stay in DOCS so their reader route still
// resolves; they simply never get a card. adminOnly docs additionally drop off
// the index for non-admin users — useAuth resolves by the time the index
// renders (StudioShell is already behind AuthGuard), so no isLoading branch is
// needed here.
export const INDEXED = DOCS.filter((d) => !d.hidden);
// Only groups that actually have entries — otherwise removing the last doc in a
// group leaves a heading over an empty grid (which is how 'Contracts' looked the
// moment the xpio card was dropped). Computed over INDEXED so hiding the last
// doc in a group drops its heading too.
const GROUPS = GROUP_ORDER.filter((g) => INDEXED.some((d) => d.group === g));

// Live surfaces, not documents — they belong on this page because "where do I
// actually go to use this" is the question the index otherwise leaves hanging.
// Absolute hrefs: these are served by lumid-landing, not by the SPA router.
const RESOURCES: { href: string; label: string; description: string; icon: React.ComponentType<{ className?: string }> }[] = [
	{
		href: '/llm',
		label: 'lum.id/llm',
		description: 'The in-house LLM gateway — OpenAI- and Anthropic-shaped endpoints, and the models that are actually routable.',
		icon: Bot,
	},
	{
		href: '/findata',
		label: 'lum.id/findata',
		description: 'The FinData warehouse surface — catalog, lineage and the read APIs behind the market datasets.',
		icon: Database,
	},
];

function DocIndex() {
	const { user } = useAuth();
	const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
	const visible = INDEXED.filter((d) => !d.adminOnly || isAdmin);
	// Lumen: the shared PageHeader (serif title) over eyebrowed groups of
	// lifting cards — the icon-and-sans heading sat centred and a size below
	// every other page title.
	const card = 'group flex flex-col rounded-[12px] border border-border bg-card p-4 shadow-e1 transition-[border-color,box-shadow] duration-180 hover:border-gold-300 hover:shadow-e2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40';
	return (
		<div className="max-w-[1120px]">
			<PageHeader
				className="pt-2"
				title="Documentation"
				subtitle="Guides, contracts, and runbooks for the Lumid platform. Guides for one app live in that app — listed first."
			/>
			{/* App guides (2026-11-29). They moved into their apps on 11-28 and simply vanished from this index, so the
			    first question was "where are they now?". One card per app: its guides open inside the app (or the
			    published copy, until the app is added or updated), and the app is one click away. */}
			<section className="mb-8">
				<h2 className="eyebrow mb-3">App guides</h2>
				<div className="grid gap-3 sm:grid-cols-2">
					{appGuideGroups().map((g) => (
						<div key={g.app} className="flex flex-col rounded-[12px] border border-border bg-card p-4 shadow-e1">
							<div className="mb-2 flex items-baseline justify-between gap-3">
								<span className="text-body font-medium text-ink-900">{g.appTitle}</span>
								<Link to={`/studio/apps/${encodeURIComponent(g.app)}`} className="shrink-0 text-meta text-plum-600 hover:underline">
									Open the app
								</Link>
							</div>
							<ul className="space-y-1">
								{g.slugs.map((slug) => {
									const d = DOCS.find((x) => x.slug === slug);
									return d ? (
										<li key={slug}>
											<Link to={`/studio/docs/${slug}`} className="group flex items-start gap-2 rounded-md px-1.5 py-1 -mx-1.5 hover:bg-ink-50">
												<d.icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-500 group-hover:text-gold-700" aria-hidden />
												<span className="text-meta text-ink-800 group-hover:text-ink-900">{d.title}</span>
											</Link>
										</li>
									) : null;
								})}
							</ul>
						</div>
					))}
				</div>
			</section>
			{GROUPS.filter((g) => visible.some((d) => d.group === g)).map((g) => (
				<section key={g} className="mb-8">
					<h2 className="eyebrow mb-3">{g}</h2>
					<div className="grid gap-3 sm:grid-cols-2">
						{visible.filter((d) => d.group === g).map((d, i) => (
							<Link
								key={d.slug}
								to={`/studio/docs/${d.slug}`}
								className={card}
								style={{ animationDelay: `${Math.min(i, 7) * 40}ms` }}
							>
								<div className="mb-1.5 flex items-center gap-2.5">
									<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-ink-100 text-ink-600 transition-colors duration-180 group-hover:bg-gold-50 group-hover:text-gold-700">
										<d.icon className="h-4 w-4" />
									</span>
									<span className="text-body font-medium text-ink-900">{d.title}</span>
								</div>
								<p className="text-meta text-ink-600 text-pretty">{d.description}</p>
							</Link>
						))}
					</div>
				</section>
			))}
			<section className="mb-8">
				<h2 className="eyebrow mb-3">Resources</h2>
				<div className="grid gap-3 sm:grid-cols-2">
					{RESOURCES.map((r) => (
						<a key={r.href} href={r.href} className={card}>
							<div className="mb-1.5 flex items-center gap-2.5">
								<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-ink-100 text-ink-600 transition-colors duration-180 group-hover:bg-gold-50 group-hover:text-gold-700">
									<r.icon className="h-4 w-4" />
								</span>
								<span className="font-mono text-meta font-medium text-ink-900">{r.label}</span>
								<ArrowUpRight className="ml-auto h-3.5 w-3.5 text-ink-500 transition-transform duration-180 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
							</div>
							<p className="text-meta text-ink-600 text-pretty">{r.description}</p>
						</a>
					))}
				</div>
			</section>
		</div>
	);
}

function DocReader({ doc }: { doc: DocEntry }) {
	const [markdown, setMarkdown] = useState('');
	const [error, setError] = useState('');
	const [attempt, setAttempt] = useState(0);
	// A guide that lives in its app: open it there for anyone who has the app;
	// read the app's published copy for anyone who has not (src/lib/app-docs.ts).
	const appDoc = APP_DOCS[doc.slug];
	// true = the installed app has this guide's page (open it there); false =
	// read the published copy here. An install from before the guides moved has
	// the app but not the page (its pages come from the installed version).
	const [hasApp, setHasApp] = useState<boolean | null>(appDoc ? null : false);
	const [installed, setInstalled] = useState(false);

	useEffect(() => {
		if (!appDoc) return;
		let live = true;
		me.appUI(appDoc.app, appDoc.surface)
			.then(() => { if (live) setHasApp(true); })
			.catch(() => { if (live) setHasApp(false); });
		me.listApps()
			.then((r) => { if (live) setInstalled((r.apps || []).some((a) => a.name === appDoc.app)); })
			.catch(() => {});
		return () => { live = false; };
	}, [appDoc]);

	useEffect(() => {
		if (hasApp !== false) return;
		setMarkdown('');
		setError('');
		const read = appDoc
			? fetchAppDoc(appDoc)
			: fetch(`/docs/${doc.md}?v=${import.meta.env.VITE_APP_VERSION ?? Date.now()}`, { cache: 'no-store' })
				.then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); });
		read.then(setMarkdown).catch((e) => setError(String(e)));
	}, [doc.md, appDoc, hasApp, attempt]);

	// A #section link: scroll to it once the doc is on screen, and again as images above it load and push it down.
	useEffect(() => {
		const id = decodeURIComponent(window.location.hash.slice(1));
		if (!markdown || !id) return;
		const aim = () => document.getElementById(id)?.scrollIntoView({ block: 'start' });
		const timers = [0, 300, 1000].map((ms) => setTimeout(aim, ms));
		const stop = () => timers.forEach(clearTimeout);
		window.addEventListener('wheel', stop, { once: true, passive: true });
		return () => { stop(); window.removeEventListener('wheel', stop); };
	}, [markdown]);

	if (appDoc && hasApp) return <Navigate to={appDocHref(appDoc)} replace />;

	return (
		<div className="max-w-[880px] pt-2">
			<div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border pb-3 text-meta">
				<Link to="/studio/docs" className="group inline-flex items-center gap-1.5 rounded text-ink-600 transition-colors hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
					<ArrowLeft className="h-3.5 w-3.5 transition-transform duration-180 group-hover:-translate-x-0.5" /> All docs
				</Link>
				<span className="flex items-center gap-4">
					{doc.companion && (
						<Link to={doc.companion.to} className="font-medium text-gold-700 hover:text-gold-800">
							{doc.companion.label} →
						</Link>
					)}
					{!appDoc && (
						<a href={`/docs/${doc.md}`} download className="font-medium text-gold-700 hover:text-gold-800">
							Download .md
						</a>
					)}
				</span>
			</div>
			{appDoc && (
				<p className="mb-5 rounded-md border border-border bg-muted px-3 py-2 text-meta text-ink-700">
					{installed ? (
						<>This guide is part of the {appDoc.appTitle} app. Open the app&apos;s ⋯ → <b>Manage app</b> → <b>Get updates</b> and it opens inside it, beside your work.</>
					) : (
						<>This guide is part of the {appDoc.appTitle} app. Add the app from the{' '}
						<Link to="/studio/library/marketplace" className="font-medium text-gold-700 hover:text-gold-800">Marketplace</Link>{' '}
						and it opens inside the app, beside your work.</>
					)}
				</p>
			)}
			{error ? (
				<ErrorState error={new Error(error)} what="this doc" art={<ErrorFrayed />} onRetry={() => setAttempt((n) => n + 1)} />
			) : !markdown ? (
				<div className="space-y-3" aria-busy="true" aria-label="Loading doc">
					<Skeleton className="h-8 w-2/3 rounded" />
					<Skeleton className="h-4 w-full rounded" />
					<Skeleton className="h-4 w-11/12 rounded" />
					<Skeleton className="h-4 w-4/5 rounded" />
					<Skeleton className="mt-6 h-6 w-1/3 rounded" />
					<Skeleton className="h-4 w-full rounded" />
					<Skeleton className="h-4 w-3/4 rounded" />
				</div>
			) : (
				<article className="markdown-body docs-md" style={{ background: 'transparent' }}>
					{/* github-markdown-css caps images at 100% of the column, which on a
					    wide screen renders every screenshot larger than the prose it
					    illustrates. Cap them and centre them so they read as figures. */}
					<style>{`
						.docs-md img {
							display: block;
							margin: 1.25rem auto;
							max-width: min(560px, 100%);
							height: auto;
							border: 1px solid var(--border);
							border-radius: 6px;
						}
					`}</style>
					<ReactMarkdown remarkPlugins={[remarkGfm]} components={HEADINGS}>{markdown}</ReactMarkdown>
				</article>
			)}
		</div>
	);
}

export default function StudioDocs() {
	const { slug } = useParams<{ slug?: string }>();
	const { user, isLoading } = useAuth();
	const found = slug ? DOCS.find((d) => d.slug === slug) : undefined;
	// (Admin+) docs redirect non-admins. isLoading short-circuits first so a
	// user whose profile hasn't landed yet isn't bounced by mistake — same
	// ordering AdminGuard uses.
	if (found?.adminOnly && isLoading) return <Loading fullScreen />;
	if (found?.adminOnly && user?.role !== 'admin' && user?.role !== 'super_admin') {
		return <Navigate to="/studio/docs" replace />;
	}
	// "how" is the interactive tour (a React page, not markdown) — render it
	// inside the docs chrome so it reads as part of the same collection.
	if (slug === 'how') {
		return (
			<div className="max-w-[880px] pt-2">
				<Link to="/studio/docs" className="mb-4 inline-flex items-center gap-1.5 text-meta text-ink-600 hover:text-ink-900">
					<ArrowLeft className="w-3.5 h-3.5" /> All docs
				</Link>
				<StudioHow />
			</div>
		);
	}
	const doc = slug ? DOCS.find((d) => d.slug === slug) : undefined;
	if (slug && !doc) {
		return (
			<EmptyState
				art={<NotFound />}
				title="There's no doc by that name"
				body={<>Nothing is filed under “{slug}”. It may have been renamed.</>}
				actionLabel="Back to all docs"
				to="/studio/docs"
			/>
		);
	}
	return doc ? <DocReader doc={doc} /> : <DocIndex />;
}
