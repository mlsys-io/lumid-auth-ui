# CLAUDE.md — lumid-ui

**`lumid-ui` is the single React SPA behind almost every authenticated surface on `lum.id`** —
auth pages, the account area, Studio, the super-admin dashboard, the Claude quota/session views,
and the *verbatim ports* of the retired Runmesh, Lumilake and QuantArena-admin frontends.
React + Vite + TypeScript + shadcn/ui. Repo: `mlsys-io/lumid-auth-ui` (the name predates the
scope). `package.json` says `0.4.0`; **the real version is the git tag** (`v0.5.118`, …).

Full `lum.id` path map, auth architecture and deploy protocol: root `/proj/CLAUDE.md` §2, §4, §7.

> **Where this runs (checked 2026-08-09).** Argo **Rollout** (not a Deployment) named `lumid-ui`,
> **4 replicas, canary with a Job-smoke analysis gate**, ns `lumid`, **service** tier; Argo app
> `lumid-ui` from `/proj/deploy_infra/k8s-lift/lumid-ui/`. Never exposed directly — the
> `lumid-landing` nginx owns `lum.id` and proxies the authenticated paths to it. A parallel
> **nightly lane** (`lumid-ui-nightly` at `nightly.lum.id`) re-tags the CI image.

## Release / deploy

**Cut a `vX.Y.Z` git tag and stop — the rest is automatic.** CI builds
`ghcr.io/mlsys-io/lumid-ui:vX.Y.Z`, then **Argo CD Image Updater** (semver, allow-tags
`^v\d+\.\d+\.\d+$`, write-back `git:secret:argocd/git-creds` → branch `migration/uks`)
resolves it and commits the pin into
`k8s-lift/lumid-ui/.argocd-source-lumid-ui.yaml` itself — the `build: automatic update of
lumid-ui` commits. **There is no manual pin step**; this file claimed one until 2026-08-28, which
sends you to hand-edit a file the updater owns and will overwrite. Same lane as `lumid-identity`.

`kubectl set image` is still reverted by selfHeal — the ban stands. If you need the rollout NOW
rather than at the next reconcile, nudge the Application instead:
`kubectl -n argocd annotate application lumid-ui argocd.argoproj.io/refresh=normal --overwrite`.
Rollback = cut a **higher** tag; the updater only moves forward on semver.

Canary gating is a **Job smoke test** (curl the canary Service for HTTP 200 + a latency ceiling)
— *not* Prometheus, which was torn down 2026-07-04. Protocol:
`/proj/deploy_infra/k8s-lift/CD-PROTOCOL.md`.

Three deploy-verification traps, in the order they bite:

1. **A stale `.argocd-source-*` override silently breaks deploys.** Fixed 2026-07-25 with
   `ServerSideApply=true` plus a retag past the override. If a tag appears to deploy but the live
   bundle doesn't change, suspect that file before suspecting the build.
2. **Assets live under `/auth/assets/`, not `/assets/`.** `curl`ing `lum.id/assets/<chunk>.js`
   404s even on a perfectly healthy deploy, which reads exactly like trap 1. Get the real path
   from the served HTML (`curl -s https://lum.id/studio | grep -oE 'assets/index-[^"]+\.js'` →
   prefix `/auth/`), then grep the chunk for a string unique to your change. Chunk hashes from a
   local `npm run build` do NOT match CI's — compare content, never filenames.
3. **The flip is not atomic.** Rollout canary steps 25% → smoke → 50% → smoke → 100%, all pauses
   time-bounded (60 s) so it self-promotes; a failed smoke gate leaves it `Degraded` on the OLD
   version rather than serving a broken bundle.

## Layout

```
src/pages/
  login/, auth/            login, register, OAuth callback, forgot/reset password
  account/                 dashboard, profile, tokens (PATs + live OAuth-grants card),
                           connect + connect-google (Gmail/Calendar wizard), admin hub,
                           admin-invitations
  dashboard/               super-admin.tsx — the 5-section operational dashboard
  studio/                  THE app surface: a chat-first shell (one mode — the
                           Simple/Advanced toggle is gone; turn telemetry is
                           admin-only; the model chip is shown to everyone since
                           2026-12-15 and lists what /me/agent/models allows)
  onboarding/, status/, docs/, app/, app-revamp/, deprecated/, Go.tsx
  docs/xpio-autoresearch.tsx   renders public/docs/xpio_autoresearch_canonical.md.
                           PUBLIC route — NO AuthGuard, deliberately, so anonymous
                           forkers can read the contract before installing
src/runmesh/               the entire Runmesh admin tree ported verbatim (~14k LOC),
                           imports mass-rewritten @/* → @/runmesh/*
src/lumilake/, src/admin/, src/qa/, src/quantarena/, src/lqt/   the other absorbed frontends
src/components/            auth-guard.tsx, admin-guard.tsx, shared UI
  StudioShell.tsx          sidebar + top strip; owns the fullBleed/wideMain route rules
  StudioChat.tsx           the chat; LIBRARY_KEY / DATA_KEY virtual scopes live here
  ChatRail.tsx             the docked rail (width, drag-resize, narrow takeover,
                           portaled toggle) — shared by the app workspace and /studio/data
src/hooks/                 incl. useCollapse(key, default) — localStorage-persisted tile toggles
public/docs/               mirrored copy of the canonical autoresearch contract
```
<!-- STALE (checked 2026-08-23): src/pages/explore/ was listed here but does not exist. -->

## Commands

```bash
npm install
npm run dev            # vite dev server
npm run build          # production build
npm run build:checked  # tsc --noEmit && vite build   ← prefer this before tagging
npm run typecheck
npm run test:blocks    # e2e/blocks-replay.mjs
```

## Design system (Lumen) — Studio, `/code`, `/claude-sessions`, `/explore`, `/auth`

Warm editorial, light only. **Source of truth: `src/styles/palette.json`** (typed via
`src/styles/palette.ts`); Tailwind, `globals.css` channels, `src/workflow/theme.ts` and charts all
derive from it. Don't add a hex anywhere else — `npm run check:palette` ratchets it.

- **Scoping.** Font (Inter) and radius apply only under `html[data-surface="studio"]`, stamped by
  an inline script in `index.html` (first paint) and kept in sync by `useStudioSurface()` for
  `/studio /code /claude-sessions /explore /auth`. Ported trees, LQT and QuantArena keep their look.
- **Colour.** Ink scale replaces slate/gray/zinc. Status = `src/lib/tones.ts`: ok **gold**,
  running **lagoon**, failing **brick**, attention **ember**, idle ink, knowledge **plum** — each
  tone carries an icon; never signal by colour alone. Text ≥ 4.5:1 on paper *and* `muted`:
  body text is `ink-600`+, status text uses the `-700` step, white-on-gold needs `gold-700`.
  `npm run check:contrast` asserts the pairs. Charts use `chart-1…8` (validated CVD-safe), in order.
- **Alpha on tokens works** (`bg-card/80`, `ring-ring/40`): tokens are `rgb(var(--x-rgb) / α)`.
  Before 2026-11 these silently emitted no CSS. A translucent *text* class can fail contrast —
  prefer a solid ink step.
- **Type scale** (no `text-[Npx]`): `nano 10 · micro 11 · caption 12 · meta 13 · body 14 ·
  read 15 · title 17 · h3 20 · h2 24 · h1 32` (h1–h3 in `font-display` serif). Uppercase kickers
  use `.eyebrow`. `cn()` is `extendTailwindMerge`-configured for these keys and `shadow-e1/e2/e3`
  — a plain tailwind-merge would drop `text-body` next to a colour class.
- **Primitives** (`src/components/ui/`): `Button` (primary ink · accent gold-700 · secondary ·
  ghost · destructive brick · link; `default`/`outline` are aliases), `Badge` tones,
  `PageHeader` (serif title + subtitle + actions + underline tabs), `PageContainer`, `Segmented`,
  `EmptyState`, `ErrorState` (401/403 probes the session before saying "signed out"),
  `Skeleton` (`.lumen-skeleton`), `StatTile`, `DataTable`, `StatusBadge`.
  Pages in the default `<main>` use `<PageHeader className="pt-2">` and set `ownHeader: true` in
  `TopStatusStrip`'s `PAGE_META`, or the title renders twice.
- **Illustration: Strands** (`src/components/illustrations/`): `StrandMark` (the logo; `idle |
  draw | thinking`), `StrandAvatar` (hashed app glyph, warm tints only), scenes for empty/error
  states. 160×120 grid, 1.5px round strokes, ink-300 + one bronze strand.
- **Motion is CSS** (`lumen-rise`, `.lumen-lift`, `.lumen-press`, `.lumen-sweep`, `strand-*`,
  `tailwindcss-animate` for Radix overlays). framer-motion stays in the lazy chat/canvas chunks.
  Every new animation class must be added to the `prefers-reduced-motion` block in `globals.css`
  (loaders become a fade, never a freeze).
- **Codemod**: `node scripts/codemod-studio-tokens.mjs` is idempotent — rerun it after rebasing
  a branch that predates Lumen instead of hand-resolving class conflicts.
- **Verify visually**: `vite.live.config.ts` renders local source on lum.id data (needs
  `VITE_API_BASE_URL` + `VITE_ME_API_BASE`); `e2e/studio-visual.mjs` (read-only) reports
  off-palette, contrast, font-size count and 390px overflow per route; `design-dev.html` is the
  no-auth gallery of tokens, primitives and Strands.

## Novix's look, Lumid's clarity (round 3, 2026-11-24)

Borrow Novix's visual effects and motion freely; never its obscurity. **Every element answers a
question a real user of a real app asks, in plain words, without hover or legend, with one
obvious next action. No modes, no unexplained counters.** Don't strip a visual to get
simplicity — label it.

| Surface | The question it answers | Where |
|---|---|---|
| App home band (Activity page removed 2026-11-29) | Is anything running? Is anything broken? | `components/activity/`, `lib/activity.ts` |
| Workflow header | When does it run? Run it now. (⋯ = "This workflow" / "This app") | `ScheduleChip.tsx`, `WorkflowObservabilityPanel.tsx` |
| Run page | Did it work? If not, where and why? | `RunAnswerCard.tsx` + `lib/run-answer.ts`, `RunTimeline.tsx` + `lib/run-timeline.ts` |
| Research map (app home) | What is it exploring, what came from what, what's next? | `components/research/` (`Space3D.tsx`, geometry `lib/space3d.ts`, tree layout `lib/research-tree.ts`), `lib/research-map.ts` |
| Compute (retired from the app home 2026-11-25; component unmounted) | Where are my runs, and how busy are the machines? | `components/compute/ComputePanel.tsx`, `lib/compute.ts` |
| Experiment detail / evolution chart | Which version wins? Can I trust it yet? Is it improving? | `ResearchMap.tsx` `ExperimentDetail`, `EvolutionChart.tsx` |

**2026-12-03 (operator review of the research screens).** The app's page tabs
(`AppPageTabs`) ride in the top strip beside the app name and its ⋯ on the
workspace's own screens (`inStrip`); a phone keeps them inline — at 390 px a
portaled row cut the app name to "Run…". The dashboard's tiles hide as ONE row
("Hide summary"; a per-browser preference, `research-tiles-hidden`)
— there is no per-tile hide. The workflow node panel puts Edit/Delete beside the
chat button (icon-only), keeps one accent verb in its row, and is ONE page: what it
found, then its runs. The Setup tab is gone — Edit opens the canvas, or (chains,
skill lists, the standalone page) an in-panel editor with Back; a workflow written in the older `loops:` form (`legacy`, e.g. MBB's) can't open in either, so its Edit offers "Edit its YAML" (the spec editor opened on its entry, `?focus=<id>` → `specEntryLine`) or the chat — it had no Edit at all from 12-03 to 12-05, when the Setup tab that carried its note went; a Compare tab
appears only while a B is picked. Selecting the app, a workflow or a folder grows a
faint dashed "+" leaf one layer under it, as its last child — so beside any children
already there (`withAddLeaf`, kind `add`, never itself selected, never folded or
counted). **It never moves the tree** (2026-12-07, operator: "keep existing structure unchanged"): `layoutSpace` lays the tree out WITHOUT it and sets it in a free spot of the child column — a row below the last shown child, else above the first, else level with a folded/childless parent one column out — and selecting no longer opens a fold for it: under a workflow it opens New version, under the app or a folder the
New workflow sheet (preset into that folder). The app name in the strip links to the research space, so a lone "Research"
tab is not drawn — the row shows only when the app has pages of its own. **The row sits in the strip on EVERY screen of the app** (2026-12-05: "different pages the tabs are in different locations" — Research had moved up, the app's own pages (`AppSurface`) kept an inline band below the strip). `AppPageTabs` `inStrip` + `inlineClassName` (the band, drawn only when the row stays in the page: a phone or no strip) + `stripSpacerClassName` (the gap the band gave the content). An inline alignment class (`-ml-2.5`) applies inline only — in the strip it clipped the active pill. The workflow Data tab
answers *what it reads* (dataset + warehouse tables) beside *what it's scored
on* (casebook), with memory banks and prompts folded at the bottom.

**A workflow's tag says its goal and its best (2026-12-11**, same request as the rail change above). Under the name:
"Goal: TTFT p99 ≤ 700 ms" (the target, else the first limit, else the direction, else the statement) and "Best 669.7 ms
· <version>" (best on the goal's metric across its experiments, "· reached" in gold at the target; with no goal metric,
the top experiment's leader) — `lib/research-dashboard workflowTagLines`, tested. To keep its place in the declutter
the tag stays three lines and narrow: a healthy workflow drops "Last run succeeded …" (running, failing and idle still
say so) and the goal/best lines cap at 10rem (full text in their tooltips). At 4 lines and 12rem, "Real GPU run" lost
its tag to its own experiment's dot. Check: `qlab/r150.mjs` (rail open), `qlab/r150b.mjs` (which box hides a tag).

**Map help is a centred pop-up (2026-12-06**, operator: "what's on the graph, and mouse instruction use pop up panel on the center. use SF, LA as example"). The tree and mouse buttons in the map's corner open `MapHelp.tsx` dialogs (`TaxonomyHelp`, `MouseHelp`; the one form format, no footer) instead of hover tooltips; the dialog stops its events so a click inside never selects a node. The worked example is Umbrella check → city = San Francisco / Los Angeles, with a run under each.

**Map legibility (2026-12-07**, operator: "optimize the graph visual"). Measured, not eyeballed (qlab `r59.mjs`: shown labels, and other dots inside a shown label):
- **Dots are claimed before labels:** every drawn dot's core goes into the declutter's claims first, so a name or panel never covers another node's dot. Before, dots sat on panel text, for example "Forward test" and "14 versions".
- **Name-only fallback:** a panel that can't fit falls back to its NAME alone (`placeFallbacks`, `data-label="compact"`: its first line, unboxed). Only if even that collides is it a bare dot; hovering shows the whole panel. Quant: 11 named before, 12 after, with 0 dots covered (was 3).
- **Solid panels:** panels are opaque and ignore the depth fade, so links no longer show through their text.
- **Name backing:** plain names sit on a soft, edgeless backing in the page colour, because the glyph halo alone let a trunk cross "MLSys Research".

**Run dots around experiments (2026-12-11**, operator: "each experiment, the more runs, the more small dots around the
experiment node. We had visual effects like the before" — the before was the faint `evidence` particles of #256,
2026-11-25, still in `Space3D` but no longer fed). Each experiment carries one small dot per run (`lib/run-dots.ts
experimentRunDots`, tested): its workflow + version runs from the week's feed (the page's dashboard reads the same
`useRunsFeed(7)`), done = at least its recorded results (`n_results`), so older runs still count. **Scattered in 3D,
in the experiment's own colour** (same day, operator: "the dots are too regular — put them in 3d space, scattered" →
"same color as the experiment node"): each dot has a seeded place in a flattened shell round its node (`runDotCloud`:
15–42 map units out, above and below the table, golden-angle azimuths jittered — no ring), drifts on its own clock
(own amplitude, period, phase; never in step), and is projected like a node, so nearer dots are larger and stronger,
farther ones smaller and fainter. **Drawn as small leaves** (same day, operator: "dots too big; make them look like
leafs"): an SVG path (`RUN_LEAF_PATH`, about 10 px long at most; bigger twice the same day, operator: "leaves a bit bigger", "leaf a bit larger") at its own seeded angle (`tilt`), swaying a little as
it drifts (`sway`). Colour = the branch's swatch (`WfSwatch.fill` / `.line`); what a run did shows without colour
(`runDotLook`): done filled, failed an outline leaf, running filled and breathing. At most 24
(`RUN_DOTS_MAX`), each kind keeping its share, and the experiment's description says the real count ("100 runs: 98
done, 1 failed, 1 running"). They ride `Space3D`'s `evidence` (with `dots`) in the SVG under every node dot and label,
so they never cover a name or a node and move nothing in the layout. Checks: `qlab/r145.mjs` (rings, superseded),
`qlab/r149.mjs` (scattered; local, writes blocked).

**Three words (2026-12-06, operator: "different versions … are actually the same
experiment with different parameters … doesn't need to spawn many leafs" → "can you
absorb 'version'? that should be within experiment already"; was four words from
2026-12-03).** The graph and its key (`lib/research-taxonomy.ts`, `MapHelp.tsx`) use
**workflow · experiment · run**. An experiment is ONE node: its versions are its
settings, said on the node (`experimentSettings`: "Max concurrency 8 · 16 · 32", the
leader in gold; past five mixed labels, "14 versions · X leads"), never a leaf each.
`buildResearchTree` draws version leaves only with `{versions: true}` — the List view's
rows. A version picked in the experiment panel lights its experiment on the map
(`drawnOf`). A workflow made from another (`parent`) is a workflow, "made from X", drawn
under it; "variant" is a retired word (`glossary.ts`), and "version" lives on only
inside an experiment. The graph draws no suggestion dots (they live in Needs you) and no
"Other workflows" folder. The summary counts workflows · experiments, never a zero.
This supersedes "variants" and "nodes" in the round 8 notes below.

**A measurement is set in a workflow's Feedback (2026-12-06).** Operator, after a short-lived
"Steps in order" card: "can you just let me create a workflow like before? and in the workflow
creation can specify feedback/measurement". New workflow is Draw the steps · Write the code (· Run
workflows you have, in order — only once the app has some) · chat. In the Goal tab's "How is a run
judged?", **Measure with a service** (`ServiceChooser.tsx`: this app's services, shared ones, Make a
service) adds a feedback step `{step, module, inputs?, metrics, gate?}` (`variant-form
measurementFor`, pre-filled with the service's defaults — DEFAULTS: a version's input of the same
name wins, LumidOS #213; a service of another app takes only the names listed). The runtime runs it
AFTER the workflow's steps in the same run (LumidOS #212 `feedback_measures`: a chain of a hidden
`<id>__steps` helper, then the measurement); with no steps drawn the measurement is the run
(`steps: {}`). "Go on only if" writes its `gate`. A `service:` without `module` stays a label. A
service shows as `serviceRefWords` ("simulate, from mlsys-research"), never with the owner's id.
Measure stages inside `steps.workflows` (#211) read and run, and since 2026-12-07 the UI adds them again as **service steps** (below).
A new Python step (`BLANK_CODE`) defines `def run(**inputs) -> dict` — the runner calls run(); the
old template only printed JSON, so every workflow written from it failed.

**Service steps (2026-12-07**, operator: "how to setup the workflow, how the hardware and workload
looks like? simulator is at the end of an workflow, and is not the only node" → "Real steps"). A
workflow's steps can be services chained before its measurement — MLSys's Workload → Hardware →
Compose, then Simulate as Feedback. Edit → Steps → **Add a service step** (`WorkflowShapeEditor`;
an empty step graph on the canvas hands over to it via `openServiceSteps`, a request that stands
~5 s so a remounting panel still takes it). `lib/service-steps.ts addServiceStep` wires each input:
a number an earlier step reports under the same name → `{{ steps.<id>.<name> }}` (LumidOS #216);
otherwise a workflow input of that name (`{{ args.<name> }}`; its default from the measurement, else
the service's; no default → left to the service), also added to the measurement if it takes it —
a run's value reaches a measurement only through a name it already lists. The Overview draws the
steps left to right with each step's numbers and `measured_on` from the latest run (`StepStrip`,
`stepFacts`); New experiment offers every step's knobs (`setupChoices(..., stages)`).

**How it's built + a simpler experiment panel (2026-12-07**, operator: "I still don't see workflow
construction with simulator as feedback/measurement"; "the experiment panel is too complex, optimize
layout"). Any workflow a service measures (or whose steps are services) shows **How it's built**
right after its Goal: its steps top to bottom (service steps by name; a step graph / Python step as
one card; none or an empty graph as a dashed "No steps yet" with **Add service steps**), then the
measurement, last, with its numbers, `measured_on` and gate. The Overview then drops its own
"Measured by" / "Measured" lines (`StepStrip`). The experiment **side panel** opens on ONE answer —
each version, step by step (`EvidenceGrid`) — with the next-step sentence above it; How it evolved
(chart + who leads), Cost and evidence (spend, paired delta, holdout) and Compare versions are
`Fold`s, shut by default and remembered per browser (`exp-panel:<id>`). Its foot: the run button
with "how far" beside it, Add versions / Compare on a row under. The page view is unchanged.

**The experiment panel is ONE answer (2026-12-07**, operator: "still too complex" → picked "One answer
only"). Title = the question; one line answers it ("8 leads — 22.4 tok/s", "tied with 16 and 32; TPOT p99
decides"); one row per version (labels New experiment wrote shorten to the value under the setting's
name; a star on the best, a cross + "didn't pass" with the reason in the tooltip; a version not at the
answering step yet shows its earlier number, named); runs + cost and **Details →** under it
(`answerOf`, `AnswerTable`, `EvidenceGrid compact`). Details swaps in the old body (step-by-step grid,
How it evolved, Cost and evidence, Compare, Your call, about) with **Back to the answer**; the answer
stays mounted. The trash button deletes the experiment (`removeExperiment`, one save).

**…and then ONE page (2026-12-09**, operator: "details - can show by default but need to be simplified"). There is no
Details / Back any more. The panel shows the answer table, the next-step sentence, then ONE hairline-divided list of
`Fold` rows (plain rows, not cards; shut by default, remembered per browser as `exp-panel:<id>`): How it evolved ·
Each step (the step-by-step grid, only with more than one step) · Cost and evidence · Compare versions · Your call
(while 2+ versions are open) · What it tests. A fold's content never repeats its title (`PickVersions bare`,
`YourCall bare`, `BestScoreChart untitled`). Check: `qlab/r107.mjs`.

**Zoom, panel flicker, failed runs and summaries (2026-12-09**, operator: "graph zoom in and out animation bad"; "the
experiment panel also flickers when selecting the node"). Measured with `qlab/r114.mjs` (frame-by-frame, read-only):
- **Zoom is rigid and glides.** Node springs (`Space3D` draw) animate the LAYOUT only: every camera change carries each
  spring by the camera's own change at that node (`springCam`), so the tree never stretches. Before, each node chased its
  new spot at its own stiffness and the tree stretched ~5% per wheel notch. The wheel moves a zoom goal (`zoomGoal`,
  ~100 ms glide about the cursor); buttons and keys keep their spring.
- **Panels swap, they don't re-enter.** `hooks/usePanelEnter`: the slide-in plays only when no map panel is open.
- **The answer doesn't pop in.** `hooks/useExperimentRows` is one shared, kept read per experiment (it was read three
  times per click and never kept); `EvidenceGrid compact` holds the answer's place while it loads (`AnswerPlaceholder`).
- **A run that failed is said.** The panel reads its workflow's failed runs (`useFailedVersionRuns`, state=failed, one
  workflow); `answerOf(..., runFailed)` marks the version "run failed" and says why under the table (`runFailureWords`:
  "at Simulate — non-continuous execution requires max_concurrency=1"). `nextStepWords` never says "compare them" with
  one version left.
- **A step's answer in words** (`runFiles` `said`) shows open, as text, on the run page.
- **A new LLM chat step reads what it follows** (operator: "the ask node isn't summarizing input?"). Following a step
  decides WHEN a step runs, not what it reads, so a fresh Ask got an empty message and answered "Hello! How can I help
  you?". Adding one (or changing a step to it) now fills "What it reads" with its parents' results
  (`step-graph parentsReads` / `readParentsIfEmpty`: "Compose a design: {{ steps.compose }}"); what you wrote is never
  replaced. Check: `qlab/r116.mjs`.
- **An op / Python / graph step needs no dataset** (`experimentNeedsData`): an Ask step made every new experiment carry
  the app's unrelated first dataset.

**A version's runs, a step's answer, one fold for progress (2026-12-10**, operator on My Serving Lab: "I can't see
the output of the Ask step. It's only 'done'"; "the version panel has no way to go back to the experiment panel"; "how it
evolved and cost and evidence — I don't see much difference, consolidate"; "the version panel should show more details,
like logs, agent traces"):
- **A step's row says what it did.** A step graph's step rows carry only "done"; `run-answer stageNote` reads the run's
  own stage row (`summary.stages`, by id): a model step's written `result` (its first line on the row, in full when the
  step is opened, `data-step-written`), else a service's `measured_on`. A bare "done" is never shown. The runner's
  timeline shows only when the Steps list has fewer than two rows (it repeated them, each "done").
- **Back from a version.** The version and family panels have the ← arrow the other panels have
  (`data-back-to-experiment`), and Esc goes back too; "of <experiment>" is plain text now.
  The **experiment** panel has one too (`data-back-to-workflow`, "Back to GPU check"): it and Esc go back to the panel of
  the workflow the experiment belongs to, when the map draws that workflow; otherwise Esc closes. Check: `qlab/r129.mjs`.
- **One fold, "How it evolved, and what it cost".** Both folds drew best-so-far (against versions tried, and against
  spend); the panel now draws it once and says the spend in words (`ExperimentSpend chart={false}` →
  `ProgressPerSpend wordsOnly`). The version list under the chart went too: the answer table already lists them.
- **A version's runs** (`VersionPanel`, `data-version-runs`): the workflow panel's `RunsView`, filtered to runs whose
  `branch_label` is the version and whose `args.study` is the experiment. An open run shows its answer and numbers,
  **Its log** (the run's log in place: stage rows and model turns, `TrajectoryLogView`) and **Open the run page**.
  The log of a step-graph run is written by the runner (LumidOS: a row per step, a model step's prompt and answer);
  older runs have none and say so.
- **A kept run kept its steps** only after identity's fix: its dir held just `promoted.json`, which hid the run store's
  steps (identity `onlyRunMarks`).

Check: `qlab/r122.mjs` (local, writes blocked).

**Suggested steps in one click (2026-12-07**, operator: "step 3 too complex"; "step 4 under compare,
there is no GPU"). A module may declare `steps_before: [ids]` (identity v0.5.584 lists it). When a
workflow's measurement names some, How it's built shows them as ONE dashed card, "<App> runs
<measurement> after A → B → C", with **Add these steps** (or **Add them** for the missing ones when
some are there) that wires and saves in one go (`suggestedSteps` + `addServiceSteps`, same wiring as
the editor), and **Choose steps yourself** for the chooser. It is offered only where steps can go:
none, an empty step graph, or service steps. Compare's choices come from the services in the chain,
so GPU appears once Hardware is a step.

**Every workflow is one graph: Inputs → steps → measurement (2026-12-08**, operator on My Serving Lab: "Force
everything into a workflow, even with only measurement … input node connected to a simulator node"; "How it's built -
simplify that, only go to edit"; of the Run pop-up: "where those parameters come from? … would rather show/set the
input parameters of the input node"). `lib/workflow-graph.ts inputsNode` builds the **Inputs node**: the step graph's /
Python step's own inputs, a chain's `inputs:`, then the measurement's values, each with the service's words for it
and the step that reads it (`InputsNode.tsx`). **How it's built** is read-only (Inputs, its steps, the measurement)
with **Edit** as its one action; adding steps (the one-click "Add Workload → Hardware → Compose", Choose service steps,
Draw steps, the chat) lives in Edit → Steps, which for a measured workflow with no steps draws the same graph
(`MeasureFlow`). The Inputs tab edits the measurement's values (`MeasureInputsEditor`, `setMeasureInput` keeps a
number a number). **Run no longer asks** — it runs with the Inputs node's values (`useRunWithInputs` is a pass-through).
A new workflow's Name tab is id + title only (its inputs are the Inputs tab's). On the map, a lone near-row child with
no sibling turning off the trunk is one straight line (`RoutePlan` kind `direct`), not a late step.

**New workflow / Edit is ONE DAG + a side panel (2026-12-08**, operator: "Inputs in steps not a DAG node? When I click
draw it, I don't see any node" → "move 'how is a run judged' totally to steps, as a DAG node" → "same for Data and
Inputs" → "a side panel for node selection/goal/compute selection and name"; picked one Inputs node, and the same DAG
small and read-only on the panel). `lib/workflow-dag.ts workflowDag` draws **Data + Inputs → steps → Measure**: service
steps one node each, a drawn step graph as its own ops (its input nodes fold into Inputs), a Python step as one node,
none → dashed "Add a step"; no measurement → dashed "Measure each run". `WorkflowDagCanvas` (lazy) renders it; in
`VariantSheet` `dagMode` (no parent, not describe) the tabs go: nothing selected = Goal + Compute + Name; a node = its
settings (`tabBody(t)` reuses each old tab's body; the Measure node holds the FeedbackEditor, so the Goal tab's "How is
a run judged?" is hidden there). Adding service steps is local (`addServiceSteps` into `stages`, saved as a chain on
Create/Save — `buildVariants` `stages`); the step graph and the code open full screen from their node. A version
(parent) keeps its tabs. On the panel, How it's built is the same DAG in `showcase` mode with each step's latest numbers.
Compact `lumid` nodes keep their subtitle; `meta.tight` closes dagre's ranksep.

**The editor DAG's look (2026-12-08**, operator: "the middle dag is awkward, visually looking simple", "text are
not aligned well", "measure each run bad layout, too narrow", "data, inputs and measure each run are optional. can use
a different visual"). Every `lib/workflow-dag` node carries an `in`/`out` port — **xyflow draws an edge only between
handles**, and port-less nodes rendered as unconnected boxes. Data, Inputs and the measurement are **pills**
(`WfNodeCard` `WfPill`, `layout.isPill`), dashed while empty (`params.empty` / `params.placeholder`); steps are cards
whose title and line wrap to two lines (`TIGHT_SIZE` 168×78; per-node sizes in `layoutDagre` for `meta.tight`). The
editor canvas passes `focusDim={false}` (no fading on pick); vertical graphs frame top-pinned at the zoom that fits
their width (≥0.7). The side panel is 24rem, one left edge per section; `ComputePicker narrow` = drop-downs,
`ServiceChooser narrow` / `FeedbackEditor narrow` = one column. Visual check: `qlab/r88.mjs` (writes blocked).

**Undo, wiring and per-step settings in the editor (2026-12-09**, operator: "add a node in workflow, should have revert
and redo … Inputs is not configurable? … need more configurability"). `lib/use-edit-history.ts` (`useEditHistory` +
`historyKeys`) snapshots the editor's whole state (rows, stages, feedback, goal) and settles edits for 500 ms, so a typed
word is one step. Undo/Redo sit at the top right of the canvas, and ⌘Z / ⇧⌘Z work outside text fields. The **Inputs** node
renames (references follow: `service-steps renameArg`), adds and removes inputs, each saying which step reads it. A
**service step** wires each input (`wireOf`/`wireValue`): its own default, a workflow input, a new input, an earlier
step's number, or a fixed value. It also moves up or down and removes (`moveStage`, `removeStage`; refs to a removed
step are dropped and said). The goal's metric and limit live on the **Measure** node ("Judging against the goal").
Chain workflows show a note instead of a compute picker, because the runtime ignores `compute.site/gpu` for chains.
In the editor, clicking a selected node keeps it selected (`toggleSelect={false}`). Check: `qlab/r93.mjs`.

**The map's workflow panel, simplified (2026-12-09**, operator: "the workflow panel - still need to simplify and text and
layout"). The panel has **two verbs**:
- **Run ▾**: its experiments' versions, then "Run once, outside its experiments", then Pause/Resume its schedule. With
  no experiments and no schedule it is a plain Run.
- **New ▾**: Experiment · Version of this workflow.

Before, four verbs wrapped over three lines and cut "Run versions of…". The body runs in this order:
1. What it asks, as plain text, with the goal on a target line or "Add a goal".
2. **Latest results** as a 2-column tile grid. Measured on / by, cost and "a version of X" follow as micro lines.
3. How it's built.
4. Its experiments / versions.
5. Runs: one hairline-divided list. Each row has two lines: what it ran with (version or inputs), then
   status · when · how long.

Esc inside an open menu no longer closes the panel. Check: `qlab/r95.mjs`.

**One step graph, built node by node (2026-12-09**, operator: "the previous free dag construction has gone; like add a
node, specify which type and details"; "also need to change node type"; "learn from n8n"). A workflow's steps are ONE
graph (`steps.workflows` nodes: `module` · `op` · `python` · `dag` · `use`, with `needs`, `timeout_s`, `retries` and
`on_failure`; runtime LumidOS #217, save checks identity #272; scheme in the canonical doc, "One step graph").
- **The model** is `lib/step-graph.ts`, pure and tested:
  - every editor stage carries explicit `needs` (`withNeeds`);
  - `toSpecNodes` writes `needs` only where it differs from "the node before", so an old chain saves byte for byte;
  - `connect` refuses a circle;
  - `removeNode` rejoins its children to its parents;
  - `changeKind` keeps the id, links and settings;
  - `fixStepRefs` works by ancestry.
- **The editor canvas** (`WorkflowDagCanvas onEdit`) edits in place:
  - drag to connect, Delete to disconnect or remove;
  - "+" on a link inserts a node there, and "+" on a card adds one after it.
  - Every change goes through the undo history.
- **"+" opens `StepTypePicker`** (`StepNodePanel.tsx`) in the side panel. Its groups are Services, AI & data (lone
  Lumilake ops), Code (Python, admins only) and Advanced (Step graph, Run another workflow). "Draw a step graph" and
  "Write a Python step" are no longer separate procedures.
- **A node's panel** has its type, Change type, its name, then fields by type:
  - service wiring, with sources from its ancestors only;
  - `OpFields`, with folded sections collapsed;
  - for a Python or graph node, its file in a dialog. A new file is named `<workflow>_<node>` at save time and saved
    in the same batch.

  After the fields come `NodeWires`, **Runs after** (fan-in; nodes that run after it are disabled) and **When it
  runs** (time limit, tries, Stop / Skip what depends on it / Carry on).
- **How it's built and the StepStrip** draw the branches, and a run's row note says "skipped: X failed" or "2nd try".
- **The run page draws a branched run** as "How the steps ran" (`lib/run-graph.ts runStepGraph`; `workflowDag` with
  `bare`, so there are no Data/Inputs pills). It is built from the run's own `summary.stages` rows, not the spec as it is
  now. A plain chain keeps the list alone. A node says why it was skipped or failed, its tries, and its numbers or answer.
  Check: `qlab/r97.mjs` (the scratch run's rows swapped into a real run page; writes blocked).

Check: `qlab/r96.mjs` (local, writes blocked). The live check on a scratch app (`qlab/think/steps34_scratch8.py`)
covered:
- retry, skip and timeout;
- an op's text answer;
- refusals for a circle, an unknown key, an out-of-range value and a read from a non-ancestor.

**Each new code step its own draft file (2026-12-12).** A new Python / step-graph node starts as `code` / `steps`,
so after the first was renamed the next one got the same `<workflow>_code` draft — the editor keeps one draft text per
file, so the second step's code replaced the first's and Save wrote it under both names. A new node's draft name is now
`step-graph freeFileName` (unique among the editor's steps and draft files: `_code`, `_code_2`, …); Save still names
each file `<workflow>_<step>`. Found building KOL Lab through the UI (`qlab/g3.mjs`).

**Inputs from the services' lists, the panel's DAG as it is now, and a kept form that can't come back over another
workflow (2026-12-09**, operator: "protocol-v1.21 and 1.20 — why not choose from a dropdown? where do those values come
from?"; "I don't care how it's built on the latest run, I care about current DAG"; GPU check's experiment failed with
"the run has no input 'task'").
- **Choices.** An input that a service declares a knob for (Hardware `profile`, Workload `workload`, Simulate `task`)
  is a select of those values, each in the knob's own words ("protocol-v1.21 — RTX 5080 (…)"), plus Other…. The
  pieces are `InputValueField` and `measure-service inputChoices` / `valueWords`.
- **Settings inside an input.** Knobs with `in: overrides` give `overrides` one select per setting
  (`OverridesField`, `innerKnobs`), with the JSON one fold away.
- **Origin.** Each input says where its default comes from: "Default baseline — from Compose a design's description of
  it" (`inputOrigin`).
- **How it's built** draws the workflow as it is now. Each step shows what it reads plus its settings
  (`step-graph stepReadsWords`); the measurement shows "7 numbers". There is no run status: run numbers live in
  Latest results and on the run page.
- **The form memo** (`lib/form-memo`, format 2) keeps the saved workflow it was made from (`basis`), and a form from
  another basis, or format 1, is dropped. Deleting a workflow clears its forms. A day-old Edit form of a deleted GPU
  check had come back over the new one and saved it without `inputs:`.
- **Typed inputs.** Edit keeps each input's type (`setWorkflowShape` → `inputValue`): it used to write 9.2 as "9.2".

Check: `qlab/r99.mjs` (writes blocked). The replay is `qlab/r101.mjs` (scratch app, one tab: Edit → Save → Edit →
Save).

**Summarize a run with an LLM step (2026-12-09**, operator: "I added a chat module in the GPU check workflow. The UI is
unclear how can I summarize the outputs using this LLM").
- **Ask fields.** A chat model step (`LLMChatOp`) is edited in words (`StepNodePanel AskFields`): **What to do** (its
  system message) and **What it reads** (`inputs.prompt`, the user message "prompt"). Insert ▾ lists every earlier step's
  results (`{{ steps.<id> }}` = all of them, or one name), and a line under it says the reads in words. The raw
  messages and model are folded under "The model, and its messages as written".
- **Steps after the measurement.** A step may need the measurement's step id (Runs after → "After the measurement").
  `step-graph` treats a parent that isn't a step as the measurement: `afterMeasure`, and `ancestors` of such a step
  include every other step and the measurement. `topo` puts them last, `sinks` leaves them out, and `workflow-dag`
  draws Measure → step. The runtime (LumidOS #218) keeps the run's numbers the measurement's. Identity #278 checks
  the same rules.
- **References inside text.** A value may mix text and references (`refsIn`, `graphProblems` scans every one, and
  `renameNode` follows them).
- **Summarize the run.** The picker's AI & data group has **Summarize the run**, and an empty Ask step shows **Fill it
  as a run summary**. Both call `asRunSummary`, which makes a `summary` step after the measurement with
  `on_failure: continue` that reads the goal plus every step. An empty Ask blocks Save ("ask: say what it should do").
- **The run page.** What it produced shows a step's written `result` first ("Summary"), in full (`runFiles`).
- **The spec reader `chainOf` kept only services and workflows**, and no `needs` / `timeout_s` / `retries` /
  `on_failure`, from #517 until this fix. So an op / Python / graph step never showed, and Edit → Save would have
  dropped it.

Check: `qlab/r103.mjs` (GPU check, writes blocked).

**Research Fleet's tabs (2026-12-11**, operator: "remove 'nodes & workers' from research fleet page, move 'jobs' to
management page"): Sandboxes · Storage · Services · API; `/studio/research-fleet` opens Sandboxes. Jobs (the fleet's
jobs, SSH sessions, Submit) is a tab of **Management** (`/studio/manage`: Overview · Jobs, `AdminSectionLayout` with no
title — the top strip names the page); `/studio/research-fleet/jobs` (and `ssh`, `submit`) redirect there with their query
(`fleetJobsPath`). Management is admin-only, so a role=user no longer has a Jobs page. Check: `qlab/r146.mjs`.

**Run details, during and after a run (2026-12-11**, operator: "click on the running job box, nothing happens" → "is
there a way to view running details (during and after the run)" → "as detailed as possible … logs/results/resource
usage"). Under the run card, `workflow/RunDetails.tsx` (words in `lib/run-details.ts`, tested) has three tabs:
- **What it used**: while it runs, how long and its current fleet job (`fleet.status`, every 5 s); each step on a
  timeline (`summary.stages` started/ended); **Services it asked for** (identity `GET /me/runs/measurements`, #293:
  waited, ran, GPU/CPU seconds, cost, where, fresh or from an earlier identical measurement, place in line); **Where it
  ran, and what it took** (`runFacts`: power, energy, VRAM/KV peaks, driver, engine arguments, images, the run's memory
  peak, model calls).
- **Logs**: each measurement's FlowMesh job log (`/me/runs/measurements/logs`, live then archived), each stage's
  `fleet_jobs`, the job running now (`fleet.logs`), merged by cursor and followed while live.
- **Every number**: every stage output, searchable; secret-looking keys hidden.

A run in flight is listed at the time Run now was pressed, and lum.id answers an unknown run id with the workflow's
LATEST run stamped with the asked id. So the page never shows a record under a run in flight (`inFlightSel`); its
measurements are found by app + workflow + press time; and once the run lands (`finishedRunFor`) the page opens it.
Running tiles (`QueueRunTile`, which linked to the app page the rail was already on) and the workflow panel's in-flight
card (**Details**) open `…/r/<ts>?live=1`; the page moves to the in-flight run nearest that time (`liveRunNear`) and
never says "no run". Checks: `qlab/r147.mjs` (finished run), `qlab/r148.mjs` (live, mocked).
**Live steps** (2026-12-11, operator: "yes, add live step progress in LumidOS"): the runner pushes a snapshot of all the
run's steps as each starts and ends (LumidOS #229 `run_progress.py` → identity #294 `POST /internal/app-run-progress`,
newest per run in Redis 6 h) and `/me/runs/measurements` returns it as `steps` / `current` / `steps_at`. While live, Run
details draws **Its steps, as they go** (one row per step: status, how long it ran or has run, measured on / reason /
three numbers, tries), and the in-flight card says "Step 3 of 6 · gpu, running" (`liveStepsLine`, polled every 10 s).
**Progress inside a step** (2026-12-11, operator: "add progress inside a step"): the running step may carry `progress`
`{done, total, unit, text, at}` — from the step's own `step_progress()`, the fleet line / Lumilake batch progress, a
measurement's line, or a nested workflow's steps (`unit: "steps"` → "Step 2 of 5 · propose"). `StepProgressLine` draws a
lagoon bar only when there is a total, the words (`stepProgressWords`), and "said N ago" once they are a minute old;
`liveStepsLine` appends the words ("Step 2 of 4 · score, running · 7 of 20 cases").

**Services (2026-12-10, operator-approved).** A tab of **Research Fleet**, `/studio/research-fleet/services` (operator, the same day: "services page should be merged into research fleet page as a tab"; there is no sidebar row, `/studio/services` redirects to the tab, and the page draws no header of its own under Research Fleet's), answers
"how busy is each shared service, where am I in line, what's my quota?". Two groups:
- **From apps**: services an app offers (Backtest from Quant Research; Simulator and Sandbox measurement from
  MLSys Research). Each has ONE line in identity (`/me/services*`, identity v0.5.594): your quota first, then first
  come, first served. A card shows busy / waiting / the wait in words, your share and the limits. **The line**
  opens the line (yours named, others "another person"), the default setup and what it takes. Its owner and the
  operator get **Limits** and **Pause** / **Resume** (`ServiceControls.tsx`, the one form format); Cancel is yours,
  or anyone's for them.
- **Lumid platform**: Fleet, Data Warehouse, LLM — their own systems, linked; Fleet shows today's GPU measurements.

Words come from `lib/service-line.ts` (tested). Check: `qlab/r126.mjs` (local, writes blocked; `MOCK=1` draws a busy
line). **A run in flight shows its place in line** (2026-12-10): the workflow panel's in-flight card reads `/me/services/mine` every 10 s (`useRunLine`) and keeps the items whose `run_id` starts `scheduled:<app>:<workflow>:` (`itemsOfWorkflow`; LumidOS labels a run's measurements with its own id), then says "#2 in line for Sandbox measurement · about 4 min" (`runLineWords`) with a link to Services. Check: `qlab/r127.mjs` (mocked line, writes blocked). A Python step that calls identity itself (MLSys `_mlab`) sends no run id yet, so its item doesn't show there.

**An app's services in Manage, and the chooser by offering app (2026-12-10, Phase 2).** Manage shows **Services this
app uses** (the spec's `services: {<alias>: {use, setup?}}`: "backtest — Backtest, from Quant Research", its setup in
words, **Setup** = the one form format: what the app sets, then the service's own defaults as hints, blank = the default
applies; saved by Manage's comment-preserving spec edit) and **Services it offers** (`modules:` entries on a Lumid
`executor:` or with a `supply:`, joined to `/me/services` rows of this app: busy, limits, and the owner's / operator's
Limits / Pause / Resume). A section with nothing in it is not drawn. An executor entry is not listed again under the
module panel, and the spec check (`lib/modules` `executorEntryProblem`, `serviceAliases`) mirrors identity's. The
chooser groups shared services "From <app>" and adds each one's busy line when `/me/services` knows it
(`catalogRowFor`: id, owner-qualified id, or an alias when identity lists them). Words: `lib/app-services.ts` (tested).
Check: `qlab/r128.mjs` (mocked spec + catalog, writes blocked).

**Services in the Marketplace, updates, publish, the queue (2026-12-10, Phase 3; identity v0.5.597).** The Marketplace
app page (`AppDetailDrawer`) reads `GET /me/marketplace/services?slug=` once when it opens — never per card, a long
list would fire one request a card — and says "Offers: Backtest · 2 at a time · 50 a day per person" and "Uses:
Simulator, from MLSys Research". Before install it lists **Services it uses**, each with its setup as fields (the
app's values filled, the service's defaults as hints, blank = the app's value or the default) and your quota from
`/me/services`; Install sends `services: {<alias>: {setup}}` with only the fields the person changed
(`installOverrides`). A card with `update` shows "Update available · v0.10.6 → v0.10.8" beside Get updates (Manage),
in the strip after the app's name (`AppUpdateLink`, linking to Manage) and as a small arrow-up icon on its sidebar row
(full words in its tooltip and label; a word pill beside the counts cut the name to one letter). After Publish, Manage lists what it registered and the files it left out
(`publishServicesWords`); nothing new is drawn when both are empty. Research Fleet → Services opens on **Waiting and
running now** (`GET /me/services/queue`, every 10 s while visible): one row per item across every app service,
yours with the run and Cancel, anyone else's as "another person", why it's held; it replaces "Yours, in a line now",
which stays only as the fallback while identity doesn't serve the queue. The experiment panel's answer table says
"#2 in line for Sandbox measurement" under a version while its runs are in flight (`useVersionLines`: all of `/me/services/mine` (never by app: a step may call another app's service, which labels
the item with its own name), the app's queue and the workflow's in-flight runs, polled only while a version runs). A
measurement names the run that asked for it (`run_id`; LumidOS for feedback steps, MLSys Research's helper from 0.8.8),
so it is that run's version when the run names this experiment (`args.study`) or names none and ran one of its versions;
a run not listed yet falls back to the workflow's one live queue request being this experiment's — never guessed. Words: `lib/marketplace-services.ts`, `lib/service-line.ts` (both tested). Check: `qlab/r130.mjs` (identity
contract mocked, writes blocked).
**Fleet GPU lines (2026-12-10, identity Phase 5).** Identity gives the platform a line per site for GPU jobs sent to
`/me/fleet/jobs` (`fleet-gpu.office`, `fleet-gpu.home`; your quota first, then first come, first served). A platform row
with a supply (`hasLine`: tier app, or a `capacity`) is drawn with the app services' card (busy, waiting, your share,
the operator's Limits / Pause / Resume, the line) at the top of **Lumid platform**; Fleet, Data Warehouse and LLM keep
their linked cards. Their items appear in **Waiting and running now** like any other. Check: `qlab/r131.mjs` (mocked,
writes blocked).
**GPU sandbox lines (2026-12-10, identity Phase 5 step 2).** `sandbox-gpu.office` / `sandbox-gpu.home` draw the same way
(busy = GPU sandboxes holding a card, as sandbox-control reports them). The Sandboxes page's create sends
`wait_in_line: true` for a GPU box: a create that is not admitted yet comes back 202 `{status: "waiting", words, key}`, the
dialog says where it stands (`lib/sandbox-line.ts`, tested in `service-line.test.ts`) and sends the same create again
every ~10 s; **Stop waiting** (or closing the dialog) stops it and cancels the line item. The line fails open: lum.id
unreachable = the create goes on as before. A create nobody repeats within 90 s leaves the line.
**Data job lines (2026-12-10, Phase 5 step 3).** `warehouse-jobs.home` draws the same way: the lum.id/data hub runs
its own line (a job over its turn stays `planned`) and reports it to identity, so busy / waiting / the line and Cancel
come for free. A waiting job's detail in the Data Warehouse Jobs tab says the hub's words (`line.words` →
`Job.line_words`, `data-testid="data-job-line"`) instead of "Accepted and waiting for its runtime".

**Storage, measured and shown (2026-12-10, Phase 4a).** Each scheduler shard measures the apps it keeps per person
(slowly, every few hours) and pushes the sizes to identity; `GET /me/storage[?app=]` answers per app and kind (runs ·
data · state · the app · trash), plus memory banks and other files, plus a storage quota that only **warns** (near /
over; nothing is refused or removed). Read it through `lib/storage-words asStorage`: an older identity answered
another shape (`apps` was a count). Services → Lumid platform → **Your storage**: Apps (sizes, the quota line) and
Files on machines (sandbox-control `/api/storage` per site, empty rows left out). Manage → **This app's data**: what
it reads (spec `data:` — dataset repos, `table:<schema>.<name>` Data Warehouse tables, folders) and what it keeps.
The workflow Data tab lists a table the app reads as "Table". Words: `lib/storage-words.ts` (tested). Check:
`qlab/r132.mjs` (`/me/storage` mocked, writes blocked).
**Retention, a dry run (Phase 4b).** An app's `storage: {keep_runs, keep_trash}` (default 90 / 30 days; an install
may override it) comes back per app as `apps[].retention`, with what a cleanup WOULD remove (kept runs and each
workflow's newest run never count), and summed as `cleanup` (`removal: "off"`). This app's data says it under What it
keeps (`retentionLine`, `cleanupLine`); Your storage adds one line (`cleanupSummary`). There is no Empty trash or
cleanup button: nothing is removed until the operator turns removal on.
**Services batch 2 (2026-12-11; identity #290).** A module offered on a Lumid executor lists as `kind: "service"`
(MLSys Research's Simulate) and is offered like a module (`lib/modules isMeasurable`). The LLM platform card says its
pool's line when identity can read it (`line: {capacity, busy, waiting}` → `platformLineWords`: "131 of 144 busy · 7
waiting"; nothing when absent). `/me/storage` `quota_source` → "(your quota, set by the operator)" / "(the default
quota)"; at or over 100% the quota line says new runs won't start. Admins get **Set quota** on Your storage
(`StorageQuotaDialog`: Email + Look up, Quota GB, empty = default; `GET/PATCH /api/v1/admin/storage-quota`). A Run now
refused with `data: {status: "not_started", reason}` (409 storage, 429 too often) shows the reason as the error's
message, and a 429 of that shape no longer arms the session-wide /me cooldown. A run that never started for lack of
room (`skipped_storage`, `skipped_memory`, or identity's "Not started: your apps use …") is "Skipped: storage full" /
"Skipped: no memory free" with its reason on the run page, the app band and run rows, never a failure
(`lib/run-skip.ts`, tested).

**The experiment panel, cut to the answer (2026-12-11**, operator: "remove 'what it tests' and 'your call'; simplify;
results and compare don't need two separate sections"). The panel is: the question, the answer table, at most one
sentence of next step, ONE fold (How it evolved, and what it cost; plus Each step when there are steps to tell apart),
then the foot (run, Add versions). **Compare lives in the answer table**: a tick per version with a result
(`AnswerTable compare`, `data-compare-tick`) and "Compare N →" in its foot (`data-compare-link`); the Compare
versions fold, Your call and What it tests are gone from the panel and the page view (the metric and its direction
are the table's header). `nextStepWords(..., { compareInline: true })` drops "compare them, then take the best one
further". **Your Apps** shows four rows; more go in a "N more apps" menu (`lib/sidebar-apps.ts`, tested), and the
app you are in always keeps a row. Check: `qlab/r136.mjs` (panel), `qlab/r137.mjs` (`/me/apps` mocked to 7).

**One tabbed panel on top of the chat, the selected app's (2026-12-11**, operator: "the Try asking in the chatbox, the
running job panel, the goals / best results / needs you / this week cards should be consolidated in the same area on the
top of the chatbox" → "too busy; the chatbox area should be at least half height" → "consolidated" → "best results and
goals should compress" → "specific to the selected app" → "you may use tabs to organize" → "needs visual and functional
optimization; 'this week' nodes are not clickable; 'ask' tab is not useful, absorb those text into the chatbox itself
(randomly generate one good question)"). On an app's workspace the chat rail's top (`rail/RailTop.tsx`) is ONE panel: a
segmented row of tabs, one area under it, at most half the rail (40% once a conversation starts,
`lib/rail-top useDockedChatHasMessages`). Tabs: **● Running N** (`RunningNow bare onlyApp`: only this app's runs and data
jobs, plus its queue's running requests the runs feed doesn't list yet (`QueueRunTile`); fleet jobs name no app and stay
on the global panels; shown only while something runs) · **the app's summary tiles, one tab each** in the app's
`dashboard:` order (This week N · a pinned metric — **Goals and Best results are not rail tabs** (2026-12-11, operator:
"Goals and Best results no need to put on right top panel — for each workflow show that in the graph node tag"): each
workflow's tag on the map says them, and a kept `tile:goal` / `tile:best` falls through to the first tab; the cards
above the map (rail closed, phone) keep both — **Needs you rides inside This week** when the app shows both,
2026-12-11 operator: '"needs you" merge with "this week"': one tab at the earlier place, the needs count on it, what needs
you first (`data-rail-needs`), then the week; a kept `tile:needs` opens it; rail only, the cards above the map stay two; ResearchDashboard `inRail` portals
the tabs into `#rail-tile-tabs` and the chosen tile, frameless (`TileBare`), into `#rail-summary-slot`; the research headline went with the Best results tab (it stays above the map when the rail is closed). **This week's counts ride on its tab** (2026-12-11, operator: '"this week" chip merge with "112 runs 8 failed"':
"This week · 112 runs · 8 failed", `data-rail-week-counts`; in the rail `WeekTile` starts at its dots; the cards above the
map keep their counts line). **There is no Customize panel** (operator, same day: "remove customize panel too"): no icon in the rail's tab row, no Customize link above the map; which tiles show stays the spec's `dashboard:` (edit the spec or ask the chat). **This week's dots are
links**, one per run (`data-week-dot`, tooltip "Succeeded · Real GPU run · 1 h ago"), and "N failed" opens the newest
failed run (`weekSummary` `dots[].loop/at`, `lastFailed`). **There is no Ask tab:** the empty chat's composer offers ONE good question, picked at random per
chat from the app's pool (`chat-greeting asks` + `oneAsk`), as its placeholder; Tab on the empty box takes it
(`StudioChat noGreeting`; the empty chat draws no `DockedGreeting` there). The tab is kept per browser (`lib/rail-top
setRailTab`, `studio-rail:tab`; a kept "ask" falls through). Rail closed, or a phone (< 1024 px): the tiles stay above
the map as before. Check: `qlab/r140.mjs`, `qlab/r142.mjs` (local, writes blocked).

**Running above This week, no tabs; tiles that say where and how far; runs as boxes; past a gate (2026-12-12**,
operator: "put [the running jobs] above the this week dots? no tabs then"; "on what GPU? on what machine?"; "what
progress other than just running…"; "the workflow panel, runs section, can consolidate — maybe into small boxes";
"the didn't-pass items should also be runnable — select ones and send them to Sandbox").
- **The rail top is a stack, not tabs** (`RailTop`, `RailStackHeading`): **Running · N** (only while something runs)
  then each summary tile with its heading (This week · counts, Needs you inside it). `RailTab` and the tab ids are gone.
- **A running tile says its step and where** (`RunningNow useLiveRun`, every 10 s): the action line is `liveStepsLine`
  ("Step 2 of 2 · sandbox, running · 7 of 20 cases"), and a line under it is `liveWhereWords` ("Sandbox measurement ·
  RTX 5080 · luyaomini3 · home"; the machine is shown to admins only, identity #298 `placement`), else the measurement's
  place in line. Tiles are 116 px.
- **Runs live in the experiment panel, not the workflow panel** (2026-12-13, operator: "workflow panel don't show runs,
  but move them to the experiment panel"; "its experiments section not needed"). The experiment panel's **Its runs**
  (`ExperimentRuns`, `research-map runsOfExperiment`: named by `args.study`, or unnamed and one of its versions) uses the
  same boxes. The workflow panel has no Runs and no experiments list (they hang under it on the map; Run ▾ lists their
  versions). Check: `qlab/r166.mjs`.
- **The workflow panel plots its experiments against the goal** (2026-12-13, operator: "the workflow panel needs to
  show a plotting of different experiments, with different dimensions … like t-SNE … but should still have the
  workflow goal in mind"; picked "Goal landscape", one point per run). `GoalLandscape.tsx`, maths in
  `lib/goal-landscape.ts` (tested): the floor places each run by its setup (numeric settings min-max scaled, log2 past
  8×; categorical one-hot; distinct setups by metric MDS — SMACOF from a PCA start — and a setup's runs spiral round
  it), height = the goal's metric with better up, a gold plane at the goal's target or limit, else a gold ring on runs
  whose `meets_constraints` is 1. Colour = the map branch's hue (its top workflow's swatch, `useWorkflowColors`), a shade per experiment
  (`branchShades`: the branch's step first, then the farthest steps 300–800; operator: "the color coding of the dots
  can align with the selected workflow subtree?"); filled meets, hollow misses — the map's run-dot language, and a gold
  ring would vanish on a gold branch. An experiment whose rows can't be read (prod 504s) is retried once, then said
  ("Couldn't read 3 of its 4 experiments … Try again"), never silently left out. **The map's experiment nodes wear the same
  shade** (operator: "the graph nodes color didn't change, need to align with the 3d plot color"): node dot, its tag's
  left edge and its run leaves take `branchShades(branch, n)[i]` at the slot `experimentShadeSlots(exps)` gives it
  (its place among its workflow's experiments, in the app's list order) — one function on both sides. A goal said in
  words picks the metric the experiments score, else the one it names FIRST ("Most goodput … on each GPU" had picked
  `gpu_s`, all zeros). Check: `qlab/r168.mjs` (shades by experiment id). Own SVG projection:
  drag turns, double-click resets, a point opens its run panel; "As a table" lists every point. The goal's metric
  comes from goal.metric → its first limit → the statement's words (`statementMetric`) → the experiments'. Capped at
  26rem so its text doesn't grow with the panel. **Depth cues** (same day, operator: "the perspective looks not right.
  need some shadow or lines"): the camera looks DOWN (a far floor point rises and shrinks — the first cut had the sign
  flipped, so the floor read from underneath); two walls stand on the far edges with a level line per tick; each run
  casts a soft shadow (blurred, fainter the higher it floats) and drops a dashed stem; farther runs are fainter;
  hovering one fades the rest and draws a level line to the axis with its value. The box is fitted per tilt over every
  turn (`fitFor`), so turning never zooms or clips it. **Controls are the research map's** (operator: "no way to pan
  move" → "use the same operation like the research graph"): drag moves, right- or shift-drag turns and tilts, wheel
  or pinch zooms about the pointer (two fingers also move), arrows move, shift+arrows turn, + / − / 0, double-click
  resets; + / − / ⟲ sit under the plot. As on the map, the pointer is captured only after a 5 px drag and the click
  that ends a drag doesn't open a run (capturing at once sent every click to the SVG, so a dot never opened). No legend (operator: "hover will show details"), and
  the panel's Latest results show only for a workflow with no experiments (operator: "latest results not needed").
  Check: `qlab/r167.mjs`.
- **The goal landscape's floor is the settings you pick** (2026-12-13, operator: "the experiments are optimizing one or
  two dimensions, and the workflow is an aggregate of the experiments … let user pick one or two experiment dimensions
  and show a mesh (or two …)"; "two axes for these dimensions, and the 3rd one for the one or two meshes"). Above the
  plot, **Across ▾ and ▾** lists every setting an experiment varies, with the experiments that vary it
  (`landscapeDims`); the first pick is the most-run experiment's settings (`defaultPick`), kept per browser
  (`goal-landscape:pick:<app>:<loop>`). The floor's axes are ticked at the values runs tried ("default" = a run that
  left the setting at the workflow's own value). Height is each experiment's OWN metric, up is better: experiments
  scoring the same metric share one surface (the mean of the runs per cell), a second metric gets a second surface
  on its own scale with its axis on the right, more than two are named, not drawn (`layoutMeshes`, tested). A full
  grid draws as a surface; a row or column (one setting, or experiments that each vary one) as a line with a curtain
  to the floor. Runs stay dots you click; the legend says each surface's number and experiments, and which
  experiments vary other settings. **Two metrics, two colours** (same day, operator: "3d plot if two metrics, use 2 colors"): the first surface, its runs and its height axis keep the branch's colour, the second gets another hue (`surfaceShades`: lagoon beside gold, ink or plum; plum beside lagoon; never the goal plane's gold); one surface keeps a shade per experiment. On screen it is "surface" — "mesh" is a retired word (`glossary.ts`). A workflow
  whose experiments vary no setting keeps the setups cloud. Check: `qlab/r174.mjs`. **Layout, measured** (same day,
  operator: "optimize layout using playwright"; `qlab/r175.mjs` counts overlapping labels, clipped labels and labels
  under the controls per view at two panel widths): every text goes through `declutter` (tested) by priority — height
  titles, upper height ticks, setting names, floor values, the best run, then the height ticks at the floor, which a
  floor value meets at a corner (was 1–2 overlaps per view, now 0); the pickers show the setting's name only (its
  experiments in the tooltip) and share one row with + / − / ⟲ / help, which left the plot's corner.
- **A grid of two settings, and simulated apart from measured** (2026-12-14, operator on My Serving Lab: "for
  simulation workflow, I want to see meshes instead of lines in the 3d plot"; "so as GPU runs, at least covering 2d
  parameters"; which two settings: "based on what two parameters/runs are selected; separate plotting"). **New
  experiment** has **And across** (`TrySetups`, "nothing else" by default): with a second setting it writes one version
  per combination (`setups setupGridArms`, tested; two knobs in one object input share it), each described
  "Max concurrency = 8 · Model = llm-0.6b" (`lib/setup-grid`) and labelled "Max concurrency 8 · model llm-0.6b"
  (`research-map setupWords`); the map node says "Max concurrency × model" and "8 × llm-0.6b" per version
  (`experimentSettings` `grid`). Past 12 combinations the form says the count and that a pass is that many runs
  (`gridWarning`). A measurement named by the spec's `services:` alias (`module: simulate`) now offers its service's
  knobs — GPU check offered none of the simulator's. **The landscape groups by metric AND what measured it**
  (`lib/measured-by`, tested): per result row, its own words first (`measured_on`, MLSys's `gpu_measured` 1/0, a `gpu`
  dim), then the spec's service for its step (`stageSources`: `…simulate` → simulated, a sandbox / GPU measurement →
  GPU); a Python step's kind is never guessed from its name. `runsFromRows` keeps each kind's numbers (`measured`), so
  a GPU check run that was simulated AND measured stands on both surfaces (its merged `metrics` keep only the later
  step's — that is how they were averaged before). A metric measured both ways draws its two surfaces first, on ONE
  scale; the GPU one always wears the second hue (`meshShades`); the legend, axis titles and hover say "simulated" /
  "measured on a GPU" (`surfaceName`, `measuredByShort`) — only when the plot mixes them, so a one-source workflow
  (Real GPU run) is unchanged. Check: `qlab/r180grid.mjs` (writes blocked; mocks a 3×2 grid on GPU check).
- **A third setting, and All settings** (2026-12-14, operator approved "A + C"; My Serving Lab now varies three settings
  in one experiment). **Third setting ▾** under the floor pickers holds one more setting at ONE value: one button per
  value up to 8 (`Segmented`), else a slider; arrows step it; the value is said in words ("GPU memory utilization =
  0.9 · 27 runs", `sliceWords`). Only runs at that value draw (no key = default), and the third key counts as on the floor
  for #589's `drawable` rule. Axes, which surfaces draw and each surface's height scale are worked out over EVERY value,
  so heights compare as you slide (`layoutMeshes(..., slice)`, `MeshPlot.z`); it opens on the value most runs have.
  Kept as the pick's third entry (`[x, y|"", z]`). **3D | All settings** (`goal-landscape:view`) swaps in
  `AllSettingsPlot.tsx`: parallel coordinates, an axis per varied setting (`landscapeDims` order) and the goal's metric
  last, better on top (`layoutParallel`: log past 20×, choices even, default at the bottom; a run simulated AND measured
  on a GPU is two lines, dashed = simulated). Lines darken with how good their number is, in the branch's hue
  (`rampLines`); drag along an axis keeps a range (`inBrushes`), a click on the axis clears it; hover says the run, click
  opens it. Titles start at their axis, in up to three rows (`placeTitles`, tested). Runs without the goal's metric are
  counted, not drawn. Check: `qlab/r181three.mjs` (writes blocked; mocks a 9×3×2 grid on GPU check, 1440 and 390 px).
- **The landscape, smoothed (2026-12-14**, operator: "the 3d plot pop up abruptly"; "some dots and links remain, when
  changing view"; "the all settings view, mouse hover one line, not obvious"; "3d/all settings tag can be placed on top of
  the 3d plot" → top-left overlay; "review the panel, many text are repetitive"). While its runs are read the plot holds
  its place (`data-landscape-waiting`: the picker row and a 3:2 skeleton), then rises in once (`animate-lumen-rise`, not
  on a view switch). **Keys are `runKey` = experiment + run id**: a run id is a start second, and once My Serving Lab's
  workflows merged, two experiments' runs shared one and React kept stale dots and stems. A run opens under the workflow
  that ran it (`LandscapeRun.loop` from its rows' `dims.chain`), not the one now holding its experiment. All settings:
  the hovered line is drawn again on top (dark ink on a halo, its value at every axis, others at 12%), and its run is
  said in the fixed two-line status above the plot (a floating card covered the line). The 3D | All settings toggle
  floats at the plot's top-left (`TOGGLE_ROOM`, reserved in the declutter). The legend ties a colour to "N experiments"
  (names in its tooltip); the unit and the better direction stay on the axis titles; "Not drawn: …" and "N more
  experiments vary other settings" replace the long lists. Check: `qlab/r182.mjs` (live data, writes blocked), `r183.mjs`
  (the whole panel's text).
- **A 600-version experiment on a phone** (2026-12-14, found by `qlab/r185.mjs` at 390 px): the list view
  (`ResearchTable`) asked `versionsOf` once per row and each version looked its arm up by scanning every arm, so My
  Serving Lab's three-setting grid froze the page. `versionsOf(e)` is now kept per experiment object (a WeakMap; the
  API replaces objects on refetch, never mutates them) and arms are found by id (`armOf`). Don't sort or edit the
  list it returns in place. Check: `qlab/r185p.mjs` (fps, long tasks).
- **The toggle's room is measured, names stay inside, axis words thin out** (2026-12-14, `qlab/r185.mjs` at 390 px). The
  plot's units shrink with its width, so the 26 units reserved for the 3D | All settings toggle no longer cleared the
  24 px toggle on a phone and the height title sat under it: the room is now the toggle's drawn size in plot units
  (`toggleRoom`, never under `TOGGLE_ROOM`). A floor setting's name slides inside the plot (`keepInside`). In All
  settings an axis draws its tick words at least a line apart, ends first (`spacedTicks`; the tick marks stay).
- **The landscape turns at frame rate; one setting is held; "not set" replaces "default"** (2026-12-15, operator: "3d
  plot can optimize speed?"; "the dimension selector is also cluttered"; "it is unclear what \"default\" is"; "the third
  setting is confusing"). A drag, pinch or wheel sets the camera at most once a frame (`perFrame`, rAF); while a drag
  moves the plot the dots drop their hover fades; each run's shadow is a radial gradient, not a blur filter over every
  run; "As a table" draws its rows only while open. Production builds, gpu_run, 2 s turn (`qlab/r188speed.mjs`,
  `r188prof.mjs`): 25 fps with 18 long tasks before, 46 fps with none after (part of it is fewer runs drawn at once,
  below). **No "Third setting" pick any more:** when the floor's experiments vary another setting, a row under the
  pickers says "At <setting> [All | value …]" (a pick of the setting only when there are several; a slider past 8
  values). It is held at once, at the value most runs have; All mixes its values, averaged per cell. **A version that
  left a setting alone stands at the workflow's own value** where the workflow says it (`workflowSettings` over its
  inputs, chain steps and measurements, `withWorkflowSettings`; tested); otherwise the tick says "not set"
  (`UNSET_WORDS`, `sliceWords`: "Mem not set (the workflow's own)"). Check: `qlab/r188look.mjs` (1440 and 390 px).
- **A workflow DAG node says what it is on hover** (2026-12-13, operator: "the workflow dag need to show something when
  mouse hover over nodes"). Every `WorkflowCanvas` (the panel's How it's built, the editor, the run page) shows a card
  beside the node under the mouse (`workflow/nodes/NodeHoverCard.tsx`, portaled so the panel's clipped box can't cut
  it; a node in the lower half grows it upward; 8 lines at most). Words: `lib/workflow-dag nodeHover` — the panel's
  builder writes `params.hover` per node: a step's service description, what it reads, its settings and what it runs
  after; every input with its value and who reads it; what a measurement reports and its gate; Data's datasets. Any
  other node shows its label, kind and whole subtitle. Scrolling, panning or dragging clears it. Check:
  `qlab/r176.mjs` (every node of KOL and GPU run: a card, in view, not over its node, gone on leave).
- **Map panels resize** (2026-12-13, operator: "workflow, experiment panel should be resizable"): a drag handle on the
  panel's left edge (`data-panel-resize`, role separator; ←/→ move 32 px, double-click resets), kept per browser as
  `studio:panel-px`; Wider clears it. Shown when the map is wider than 640 px.
- **Small fixes, 2026-12-13.** The goal landscape has no sentence under it; its words live in a mouse-help button
  beside + / − / ⟲ (`MapHelp PlotMouseHelp`, the map's `HelpButton`). The workflow panel's status line links to the run
  it is about (failing → the newest failed run, else the newest; `data-wf-status-link`), and the rail's "This week ·
  N runs · N failed" counts link to the newest run / newest failed run (`weekSummary lastRun`). **Deleting an app
  leaves it** (operator: "hit delete app, and deleted, but page doesn't change"): /studio/apps opened the last-opened
  app from localStorage — the one just deleted; `lib/deleted-apps` (`forgetApp`, `pickApp`, tested) drops it, every
  delete path calls it, and the workspace's delete navigates at once. Check: `qlab/r169.mjs`.
- **Edit / New workflow is a pop-up over the graph** (2026-12-13, operator: "the edit workflow page, can be larger,
  pop up panel on top of research graph, not individual page"): `ResearchMap EditorPopup`, portaled, z 90 (under the
  form dialogs and menus the editor opens), stopping at the chat rail's left edge so the chat stays usable; ✕ or Esc
  closes it, a backdrop click does not. **Esc is the pop-up's**: it listens in the capture phase and stops the event,
  because the map's panels and the graph also close on Esc — the workflow panel closing navigated with `?edit=` still
  in the address and the editor opened again at once. A Radix dialog, menu or list open over the editor keeps its own
  Esc; Esc in a field or while saving (`data-busy` on the Shell) does nothing. Check: `qlab/r171edit.mjs`.
- **The workflow panel drops `about`, and every workflow shows How it's built** (2026-12-13, operator of Quant Lab's
  description: "why does it come from? no need"; "'KOL proposes, backtest measures' why no dag in the workflow panel").
  The goal says what a workflow is for; `StepStrip` now draws for every workflow (Python steps, model steps, a chain or
  nothing yet), not only one a service measures — the old "Measured on / Measured by" lines under Latest results went
  with that gate. Check: `qlab/r172.mjs`.
- **Run details: a reused measurement keeps its numbers, and every run has a log** (2026-12-13, operator of a Backtest
  row of dashes: "why no those metrics?"; "the kol propose runs also has no logs"). Services it asked for reads identity
  #303's `waited_s` / `ran_s` / `started_at` / `where` / `reused` / `measured_at` / `saved_usd` (every executor, not
  only fleet jobs): a reused row says when the original ran, shows its run time greyed, waited "none", cost "free"
  (what the original cost in the tooltip); zero GPU / CPU reads "none". Logs opens on **This run** (finished runs):
  the run's own log (`fetchCycleConversation`) — each step's row, what a Python step printed (`event: "log"`, LumidOS
  #237) and each model turn, drawn by `TrajectoryLogView`'s exported `LogRow`; a model / graph step's job (stage row
  `fleet_jobs`, #237) is a source of its own (`stageJobs`). The old empty line pointed at a "Run log above" that the
  run panel no longer has. Check: `qlab/r173.mjs`.
- **A workflow's Runs are small boxes** (`RunsView`): two lines each (what it ran with; number · when), shift-click or
  the corner tick picks for Compare, and **a click opens that run's panel on the map** (2026-12-13, operator: "workflow
  panel runs, boxes are not clickable" — the open run used to show under ALL the boxes, 17 rows down on Real GPU run,
  so a click seemed dead). Check: `qlab/r153c.mjs`, `qlab/r165.mjs` (click → run panel, ← back, shift-click picks).
- **Ticks in the answer table run or compare**: ticked versions get "Run X once more"; a ticked version that stopped
  at a gate (`run-through pastGate`) goes on anyway — the press sends `past_gates: true` + `from_step` (LumidOS #231:
  the miss stays on record, the run isn't filtered), Through defaults to all the way, and the panel says
  "4B · concurrency 4 didn't pass Simulate; it goes on anyway." Check: `qlab/r153.mjs`.

**"+N more running" opens everything (2026-12-14**, operator: 'clicke "+13 more running" should go to a job queue in pop
up panel'). The overflow tile of `RunningNow` is a button (`data-more-running`): a centred pop-up (`FormDialog` xl, "Running
now · N") draws every tile the rail had no room for, in the same tile components (`data-all-running`; opening one closes
it), then **Waiting · N**: the app's queued requests no tile draws, with their place in line (`data-all-waiting`). Check:
`qlab/r186.mjs` (live data, writes blocked).

**A pressed run shows in Running at once (2026-12-12**, operator: "the running job box not appearing" after Run). The
runs feed (and its stream) lists a run only when the run store has it, at its END — a 6 s Simulate's first sighting was
already "succeeded", and a long run showed only on its own workflow's Runs. The rail's Running box now also reads
identity `GET /me/runs/in-flight?app=` (#299: open run_loop intents, queued or running, with the fleet job;
`me.runsInFlight`, 404 → none) every 10 s, and at once (then 1, 3, 6, 10 s) on `studio:run-pressed`, which every Run
call in `api/me.ts` dispatches (`runLoopNow`, `launchRun`, `enqueueRuns`). `PressedRunTile`: "Queued", then the live
step / `liveRunLine`, linked to `…/r/<press ts>?live=1`; a workflow a feed or queue tile already draws is left out
(`run-live pressedRunsToShow`, tested). Check: `qlab/r157.mjs` (local, the endpoint mocked), `qlab/r156.mjs` (prod, one
free Simulate press).

**A press shows in Running at once, queued versions too (2026-12-12**, operator: "after hit run, the running job
boxes don't appear until I refresh the page"). Measured on prod (`qlab/r160.mjs`): the queue listed a "Run each
version" press ~8 s later as `queued`, then `running` ~10 s after that, and the box came ~34 s after the press —
queued rows had no box, and the queue read waited for its 10 s poll. Now: `studio:run-pressed` carries the press's
`versions` and `at` (`enqueueRuns` → its `branch_label` / each variant's `arm`); the rail draws each as **Starting**
at once (`run-live pressesToShow`, held ≤ 90 s, dropped for good once the queue, in-flight list or feed lists that
workflow since the press — `pressSeen`), the queue is read at once and 1/3/6/10/15 s after a press, and a queued
row is a **Waiting its turn** box after the running ones (`queueTilesToShow`); the free slot then says "Free — the
next run starts here." instead of naming a version that has its own box. Check: `qlab/r161.mjs` (local, mocked).

**An experiment with runs going looks running on the map (2026-12-12**, operator: "when job running, the experiment
node appearance should look different"). `useExperimentsAtWork` (ResearchMap) reads the app's queue (`me.appQueue`)
every 10 s, and at once (then 2, 5, 10 s) on `studio:run-pressed`; `lib/compute experimentsAtWork` counts each
experiment's running and waiting requests. An experiment with a version running gets the lagoon ping ring, a
breathing lagoon dot, a lagoon panel border and a breathing mark before its name (`data-exp-running-mark`); a words
line says "Running now · 2 versions · 1 waiting" or "1 version waiting to run" (`experimentWorkWords`,
`data-exp-at-work`; a compact name-only label drops it). Check: `qlab/r159.mjs` (local, queue mocked).

**A run is a panel on the map; the workflow page is gone (2026-12-13**, operator: "the run page … make it a pop up
panel on the graph. the data page is useless (`?tab=data`) … the experiment page is the same as data" → "the run page
also must be redesigned to simplify"). `/w/:loop/r/:runId` renders the research map with **`RunPanel`** open
(selection `run:<loop>:<ts>`, which lights its workflow; `ResearchMap` syncs it with the address: leaving the panel —
another node, ✕, Esc — goes back to `/studio/apps/<app>`; ← goes to the workflow's panel). The panel is ONE column:
the status line (status · when · how long · version), then in flight: where it is + Cancel; done: its step dots, the
answer (`RunAnswerCard`), what it said, **Run again · Keep · Discard**; then ONE **Details** fold (`RunDetails`: what it
used · logs · every number, plus What it produced when there is something) — open while the run is going. Gone: the
runs table, the tabs, Run with changes…, Compare with… (tick runs in the workflow panel), the five-stage view, the
three columns. **A press time resolves to its run** (`lib/run-details resolveRun`, tested): an in-flight row within
2 min → live; else the earliest finished run ≤ 10 min after → that run (the address is replaced); a running row → it;
pressed < 30 min ago and not listed → "Starting" (the list is re-read); else the run is read by id and a 404 says
"no such run". It never shows "Skipped" or an endless skeleton for a press (the old page did both). **`/w/:loop`, with
any `?tab=`, redirects to `/studio/apps/<app>?wf=<loop>`** (the map, that workflow's panel); `WorkflowPage` and
`WorkflowObservabilityPanel` are no longer mounted. The This week dots each take a random brightness in their status's tone (`weekDotShade`, seeded by the run id so
it holds across polls; gold / brick 300 → 700; operator, same day: "too uniform — just put each dot a random brightness in
the same tone", after an oldest → newest ramp) and open `runRowHref` (the run panel). Check: `qlab/r164.mjs` (local :5214, writes
blocked; `LIVE=1` mocks an in-flight row).

- **Two things to manage:** a **workflow** is a job that repeats — you *operate* it (header).
  An **experiment** is a question the *app* is answering by comparing **versions** — it
  belongs to the app (experiments span workflows: `kol_alpha` feeds from two), so it lives on
  the app's Research map, not as a tab on every workflow. Workflow tabs: Runs · Data, plus
  "Experiment" only where one runs and "Changes tried" only where runs branched.
- **Vocabulary** (`src/lib/glossary.ts`, enforced by `check:glossary`): experiment (the
  question) · version (was arm / variant / attempt) · run · "winning" not champion · "can't
  tell apart yet" not "not separable" · "changes tried" not lineage · Cancel, not Stop.
- **Words come from pure, tested functions**, never inline: `plainCause()` (raw errors →
  "Server error (HTTP 500)"), `runAnswer()`, `experimentStatus()`, `criteriaInWords()`,
  `workflowStatusLine()`. A raw code or snake_case reaching the screen is a bug.
- **Honesty over completeness**: say "since 18 Nov (the newest 500)" when a list is capped;
  don't draw a series the server only guessed a version for; when versions were measured
  differently, say the lines can't be read against each other.
- **Motion** (all CSS, all in the `prefers-reduced-motion` block): live dot breathing
  (`animate-lumen-breathe`), text shine 2.4s (`.lumen-shine`), working dots 1.2s with
  200/400ms offsets (`.lumen-dots`), once-per-session hero entrance blur 8px / rise 16px /
  600ms (`.lumen-hero-in`, `useOncePerSession`), research-map edges draw in
  (`.research-edge-draw`, pathLength=100) and the selected path flows
  (`.research-edge-flow`), evolution lines draw once (`.evo-line-draw`). Motion signals
  live / changed / selected — never decoration.

### Round 5 (2026-11-25): the research loop, generically

Every research app does the same thing: **experiment → runs on compute → feedback → judgement →
next experiment.** Compute is limited, so runs wait; every result should say what it was measured
on. (Simulator vs real GPU, backtest vs forward test are app details, not UI structure.)

- **Research map = a tree in 3D** (`Space3D`, geometry `lib/space3d.ts`, tidy layout `lib/research-tree.ts`).
  2026-11-29 the rotating rings became a tree on a table (operator: "not spinning … a clear tree
  structure"; then "3D, with shadow, like before … leafs and nodes should move, sink and flow").
  The app on the left, workflows / experiments / versions in columns to the right, siblings spread
  into the table; each node floats over its shadow, bobs on its own period (the shadow gathers and
  spreads), rides a spring (lags a move, settles), and edges are right-angle branches lying FLAT on the table (along the columns, across the table, into the child, all at the parent's height, projected so they keep the table's perspective; the corners hang rigidly off the parent's dot so a pan or zoom never shears them; siblings share one trunk — 2026-12-07, operator: "can you do 90 degree angles?" → "need some perspective" → "some angles are going downwards — just do flat"; were S-curves, then screen elbows, then elbows with a height step). **The runs vary and never cross** (2026-12-08, operator: "graph with all parallel spawn looks boring" → rounded elbows; "some can go non 90 degree (180, 270)"): `planRoutes` staggers each parent's turns in at most `TURN_LANES` (3) lanes per side — farther lanes turn earlier, and a lane's children share one turn and one corner radius, so they read as one trunk that splits (staggering every child a few px apart drew near-parallel overlapping curves, operator 12-08: "some curves overlap"); a child within half a row of its parent's row runs along the trunk and steps just before the child, the outermost child per side may leave straight sideways or as a switchback behind its parent (heading 180°), every corner is a soft arc (`roundCorners`, radius seeded per link), and the "+" leaf is planned after the rest, following the outermost real child, so selecting reshapes nothing. The no-crossing property is a test; keep it; and **every node floats at ONE height** (2026-12-08, operator: "some links still sink lower" — kinds had floated at -78 … -18 plus a seeded ±8, so links into lower children sloped down; only the bob moves a dot off the plane now) carrying a flow of
  light parent → child (`.space3d-edge-stream`, delayed by depth). **It never turns on its own.**
  Drag / two fingers move it; wheel or pinch zooms; right- or shift-drag tilts and turns; arrows move,
  shift+arrows tilt. It opens on the app and its workflows (not the whole tree); ⟲ goes back there.
  **Folds**: experiments with > 8 versions start folded; any node folds/unfolds from the pill under
  its dot ("+N"), children springing into / out of the parent layer by layer (staggered per depth).
  A shown name or panel is clickable (only the dot used to be). Perspective is long (FOCAL 2000 /
  DISTANCE 2900) so a long tree doesn't blow up near rows. The space ignores reduced motion except the
  CSS flows (operator decision 2026-11-27). Test hooks: `.space3d` (`data-turning`), `[data-kind]`,
  `[data-dim]`, `aria-pressed`, `aria-label` from `describe`; e2e clicks nodes directly (`el.click()`).
- **Many children grow as a frond, not a comb** (2026-12-14, operator: "when many branches, the research graph tree
  looks too balanced, use your imagination"). `layoutSpace` lays the tree out `grown` (`lib/research-tree frondOf`):
  a parent with 5+ children sits OFF centre (a fifth to three tenths along, seeded; neighbouring parents alternate
  sides, like alternate leaves, so two crowded workflows grow opposite ways; the APP leans only a fifth as far,
  because the camera pins it to the left edge and a lopsided app frond ran off the box) on the row of its
  **leader** child, which carries the stem straight on and reaches furthest; the other shoots step back the
  further along the stem they sit (the long side tapers to short tips, the short side never tapers fully), sit wider
  apart beside the leader and closer at the tips (air is only ever ADDED, never a row taken), and a shoot that
  carries more under it reaches a little further. A shoot's whole branch moves with it. It fades in with the count
  (`FROND_FROM` 5 → `FROND_FULL` 10): 1–4 children are the calm tidy comb, unchanged. Folds don't re-grow a frond
  (lengths come from everything under a node, folded or not). Routes keep every rule above; `planRoutes` now uses
  ONE turn span per parent (half its shortest real link), so a lane still shares one turn and no turn sits past a
  short shoot's switchback. Tested layout-wide: `space3d.test.ts` "grown trees" lays out 40 seeded trees (up to 21
  children a workflow, folds, the "+" leaf) and checks no two links cross ANYWHERE, nodes stay apart, the "+" moves
  nothing. That test also found the "+" leaf landing in the NEXT branch's rows (or among a child's own versions) and
  crossing their links: it now goes past the parent's whole shown subtree, prefers a spot in the parent's own band,
  and with no real child on its side leaves sideways. Same check, same day: a panel measured while it showed as its
  name alone ("compact") claimed one line and then drew whole over its neighbours, and a panel whose text grew after
  it was measured kept its old box — `Space3D` now measures a compact panel whole and re-measures a label whose size
  changed (twice a second). Check: `qlab/r184.mjs` (read-only; before/after, 1440 and 390 px, labels shown / dots
  covered / label overlaps, three samples each).
- **Compute panel**: machines from `GET /me/compute` (identity, counts only), the app's queue from
  `GET /me/apps/:app/queue` (scheduler `queue_read`), running/finished from the runs feed. **Not on the
  app home** (2026-11-25: unwanted beside the map when the chat rail is hidden — running work lives
  in the rail's Running panel only). A source that isn't there is left out, never faked.
- **The research map is one size for every app**: its height comes from the viewport alone
  (clamp 520–680), never from node count, waiting suggestions or an open panel.
- **Experiments start from the UI**: "Run the N untried versions" (`RunVersions`) queues one run per
  version with `experiment_id`, never one already queued or running (`versionsToPress` over the app's
  queue, every 10 s: after a reload the button forgot its batch and offered all of them again, 2026-12-15); **Your call** (`YourCall`) asks for a prediction + reason first and
  sends it to the chat for critique, then shows it against the leader.
- **App output conventions the run page reads** (any app can adopt them): `constraints:
  [{metric, op, value, observed, met}]` → the "Limits" block, shown before the numbers;
  `measured_on: "<words>"` → "Measured on: …". Experiments may declare `metric.target` → an
  "Aiming for" line and a target line on the best-score chart.
- The app's own pages (`ui.nav`) are named at the top of its home ("This app's pages: …").

### Round 6 (2026-11-25): Novix's density

- **Dots, not cards**: a node is a labelled dot (`renderDot`, `.space3d-label`); the selected one's
  label becomes a bordered pill. (The 3D space's hover cards went with it, 2026-11-29.)
- **Compute = slots**: Running cards, then ONE dashed slot ("Starts next: …" / "Free — runs start
  here"), the rest of the line, Done as bordered rows, Machines last and small. Hook `[data-slot=next]`.
- **Run page, three panes at ≥1100px card width** (`[data-cols]`): the answer | how it ran (a lone
  step opens here) | what it produced. ≥760 two, else one.
- **Produced files** (`runFiles`): sidecar `files`, multi-line string fields (an mlsys run's
  `design_text` → `design.json`) and `results.json` (the whole step `out`) as cards — content is
  already in the cycle detail, so Download is a Blob, no request. No app writes files the API can
  reach yet; an app that wants a deliverable shown should return it inline (`<name>_text`).

### Round 7 (2026-11-25): Novix's panel, springs, one hue

- **Running panel = Novix tiles** (`RunningNow`): "⌄ Running [n]" / "⌄ Done [n]" collapsible headers
  (`useCollapse`, keys `studio-rail:*`), a 2-column grid of 112px tiles (mono start time + "N min
  ago", two-line title, italic shining action, a 24-cell strip: steps from the last run, else share
  of the usual time, else one cell per minute), dashed free slots to fill one row (≤1 item) or 2×2
  (the first says what starts next — `[data-slot=next]`), Done as quiet bordered rows with a square
  bullet ("failed" said in words). Machines moved to the Running header's tooltip.
- **Each branch wears its workflow's colour**, versions shaded by certainty; failing experiments get a
  brick ring. The app root has still rings and radiates (`.space3d-ping`) only while its app runs.
  The selected path is plum, dashed, flowing, over a soft halo.
- **Approval card opens in the side panel** (it no longer docks over the map).
- Evolution lines are monotone cubics (`smoothPath`, never overshoot a value) with a wash under a
  lone line; version chips are plum, winning inverted.

### Round 8 (2026-11-25): one shape for research apps — the graph is the app

MLSys Research, Quant Research, MBB Consultant (and every new app) share one model, one vocabulary
and one page set. **This supersedes the round 5–7 notes above where they disagree.**

- **The model** (`buildResearchTree` in `lib/research-map.ts`): the app → its **workflows** (first
  ring) → under each workflow, its **experiments** (runs of that workflow with different setups →
  **versions**) and its **variants** (workflows made from it — a changed DAG, code, data or compute;
  `parent` in the spec) grouped in **nodes** people name and move things into (`nodes:` + `node`).
  Housekeeping workflows (`helper: true`) fold into the workflow they serve; parentless ones gather in
  "Other workflows". A workflow carries **feedback** steps (simulator → sandbox, backtest → forward
  test, judge panel) and the metrics each reports. The centre says "N workflows", never experiments.
- **The spec is the source** (`lib/app-spec.ts`, `hooks/useAppGraph.ts`): structure comes from the
  app's `.xpcloud.yaml` (`GET /me/apps/:app/config`), status from workflow rows. Every graph edit is a
  comment-preserving spec edit saved with `base_sha` (`me.updateAppConfig`, with definition `files`
  — `workflows/*.yaml`, `notes/*.md`, `commands/*.py` (admins) — in one batch). The scheme itself
  (workflows/steps/inputs/feedback/parent/node/helper, experiments/versions, pages) is documented in
  `public/docs/xpio_autoresearch_canonical.md` → "The simple scheme".
- **One tab, everything in the panel**: app tabs are **Graph** + the app's own pages (`pages`). The
  panel (`WorkflowPanel.tsx`) is the workflow's whole surface: **Overview** (status, feedback vs
  target, insights, what it's made of) · **Runs** (live first; a row expands to its answer) ·
  **Compare** (A/B: ⇧-click or "Compare with…" marks A and B on the graph; verdict in words from
  `lib/compare.ts` — "can't tell apart yet" inside the noise) · **Feedback** (editable). Nodes get
  `NodePanel` (rename, Move here…, move out, remove — members move up, nothing is deleted).
- **Verbs**: Run · Try setups (`TrySetups.tsx`: one setup per value) · Make a variant
  (`VariantSheet.tsx`: how it changes — describe in chat / edit the DAG / edit the code / same steps —
  then data, compute, feedback, name + node) · Compare · Ask about it. Suggestions: Go ahead · Snooze ·
  Help me decide.
- **Manual dispatch, for this stage**: nothing new runs on its own. New workflows are `run: manual`;
  the panel has no schedule controls; Go ahead creates, a separate press runs. e2e asserts no run
  request fires on create.
- **Chat is the control plane**: every panel and the graph header pre-fill the chat with the
  selection as context ("How is it doing, and what should it try next?", "Why is A ahead?", "What
  should I run next?"); the chat cites run ids, invents no numbers, and proposes for approval.
- Tests: `app-spec.test`, `compare.test`, `variant-form.test`, research-map tree cases; e2e "workflow
  graph" section; the acceptance story is `e2e/scenario-mlsys-serving.mjs` (writes, on a forked app).

### Apps are managed by intents, and deleting is reversible

Deleting an app **archives** it — `<home>/.xp/.trash/<app>-<ts>/`, the bundle and its
`_state/` together — and always said so ("recoverable"), but nothing could ask for it back
until 2026-12-03. **New app → "Restore a deleted app"** (`POST /me/apps/:app/restore` →
LumidOS `restore_app`) brings it back where it was, with its run history.

The lifecycle runs through `me_app_intents`, and **identity builds its lists from intent rows,
not the disk** (identity is on the service node; apps live on the home scheduler's PVC). So a
new lifecycle action must be taught to **all three** readers or it half-works: `cardsFromIntents`
(My Apps), `tenantInstalledAppNames` + `dropUninstalled` (`/me/workflows`), and the LumidOS
picker's dispatch. Restore shipped before the last two knew it, and the restored app listed
with no workflow at all.

### Where runs live

- **The Activity page (`/studio/runs`, which was also the Inbox) was REMOVED 2026-11-29** (operator:
  "isn't useful and is already covered"). Its old addresses — `/studio/runs`, `/studio/inbox`,
  `/studio/drafts`, `/studio/apps/all`, `/studio/portfolio`, `/dashboard/loops` — redirect
  (`ActivityGone` in `App.tsx`) to the app named by `?app=`, else Studio home. A single run keeps its
  page (`/studio/runs/:run_id`; its back link names the app). Don't re-add a cross-app runs list
  without asking.
- Where it went: each app's home (`AppActivityBand`, renders nothing when healthy; suggestions dock on
  the Research map), the chat rail's Running panel (`RunningNow`), and the sidebar's app rows (counts;
  a row breathes while its app runs — `useShellActivity`, one 2-min poll for the shell).
- Feed: `useRunsFeed` (`/me/runs`, 500-row keyset pages up to `FEED_MAX`, stale-while-revalidate from
  sessionStorage, `truncated` said in words) + the `/me/runs/stream` SSE.

## The things that trip people up

- **Auth is enforced twice, and both layers matter.** `AuthGuard`/`AdminGuard` in the SPA are UX;
  the real gate is nginx **auth subrequests** (`/internal_admin_check`, `/internal_super_check` →
  `lumid-identity:9900/api/v1/admin/{check,super-check}`) in
  `deploy_infra/k8s-lift/nginx/lum-id-landing.conf`. Adding an admin route means touching both.
- **Cross-domain admin calls don't use the session cookie.** `lm_session` is `HttpOnly` on
  `.lum.id`, so JS can't read it and it never reaches `runmesh.ai`. `src/runmesh/utils/axios.ts`
  fetches a **10-minute, `aud=runmesh`, `scope=runmesh:admin`** bearer from
  `GET /api/v1/session-bearer` (single-flight cache, refreshed 60 s before expiry) and sends that.
  Don't "simplify" it into forwarding the session token.
- **The identity origin is resolved at runtime**, not baked at build time — that's what lets the
  same bundle serve `lum.id` and `nightly.lum.id` without CORS failures. Don't hardcode an API base.
- **Ported trees are ports.** `src/runmesh/`, `src/lumilake/`, `src/admin/` came over verbatim from
  now-deprecated repos. Match their local conventions when editing inside them rather than
  refactoring them toward the rest of the app.
- **Super-admin dashboard ordering is deliberate** — operational urgency first: health → source →
  autoresearch loops → identity → telemetry. Collapse states persist under
  `localStorage["super-admin:<key>"]`.
- **A route that docks `StudioChat` must be added to `fullBleed` in `StudioShell.tsx`.**
  `<main>` has three layouts, and the default branch is `px-6 py-6 max-w-5xl`. A page that renders
  the chat rail inside that cap looks *broken but not obviously so*: the rail is correctly pinned
  to its container's right edge, and that edge is the middle of the viewport. Full-bleed also
  carries `h-screen overflow-hidden`, which is what makes the transcript scroll inside the rail
  instead of growing the page — so missing it costs you two bugs, not one. `/studio/apps/:app`,
  `/studio/library` and `/studio/data` are the current members; full-bleed panels own their own
  padding.
- **Not every docked chat is grounded on an installed app.** `StudioChat` takes a `groundApp`
  slug, but `LIBRARY_KEY`, `DATA_KEY`, `APPS_KEY` and `COMPUTE_KEY` (`src/lib/chat-scopes.ts`) are
  *virtual* scopes — no bundle behind them and no opener (the composer placeholder names the
  place). That works only because the tools those chats drive (`data_catalog`, `data_query`,
  `save_artifact`) are platform tools; an app-declared tool would need a real install. A new
  virtual scope also needs a `workspaceApp()` branch and a `threadHome()` entry, or its threads
  save untagged and can't be resumed.
- **Every `studio:ask` pre-fills the composer; the user presses send.** `autosend` is ignored
  (one behaviour since 2026-11). The ask's `context`/`model` ride to that send. Where no chat is
  mounted, the shell parks the ask on `chat/askBus.ts` (mount counter, not a path list) and goes
  to `/studio`, whose chat drains it.
- **Studio is UIUX-only** over an unchanged engine. If a change to Studio
  requires an engine change, that's a signal to reconsider the change.

## The chat as Claude Code (2027-01-02)
`GET /me/agent/models` says `claude_code_chat: true` and the model is a `claude-code-*` one → `cc` in `StudioChat.tsx`.
Everything below hangs on it; without it the chat is as it was, so keep both paths when you touch the chat.
- `chat/claudeChat.ts` is pure: modes, questions, step words, diff rows, task list, commands, pictures, context. Tests next to it.
- `chat/ccViews.tsx` draws the steps (one folded line, every edit as a diff), `chat/AskCard.tsx` a question, `chat/ComposerBits.tsx`
  the mode, context and command list, `chat/claudeTurn.ts` sends an answer or a message into a running turn.
- Text from the stream goes through `visible()` (hidden characters are written out) before it is shown for a decision.
- Going to another chat while Claude works leaves the turn running (`leaveRef`); coming back replays it (`resumeTurn`).
- Check: `e2e/chat-parity-mock.mjs` (scripted streams, `PART=`/`ONLY=` to run pieces side by side).

## Round 15 (tester feedback on the Serving Lab flow, 2026-12-16) — what changed and where

- **One best version everywhere** (`lib/rankings.ts`): the experiment evidence's answer (goal limits keep a
  version out, ties narrow then are listed) is laid over each experiment as `e.ranked` by
  `hooks/useRankings` (ResearchMap). Read the best version with `bestOf(e)` / `tiedOf(e)`
  (`lib/research-map.ts`), never `e.best_variant` directly. Map card, List, status, version tags and
  How it evolved (`buildEvolution({ ranking })`) all follow it.
- **Runs refresh what is built from them** (`lib/run-bridge.ts`): a run starting, moving or ending in the
  runs feed fires `studio:data` (experiments, workflows, loops), at once and twice more; a 20 s poll
  while a run is in flight.
- **List filters** (`lib/research-list.ts`): Running = a run in flight now (runs feed), Failing = the
  version's latest run failed (it says "failed at <step>", red), Winning includes "leading".
- **Typed values are checked before submit** (`lib/form-checks.ts`): a setting's stated range ("1 to 64"),
  numbers-only settings, a goal limit that is a number. A hand-edited workflow Id is never changed by the
  Title (`rowAfterEdit`, `idByHand`).
- **The open experiment is an address** (`lib/selection-url.ts`): `?exp=<id>[&version=<v>]`, Compare's
  back link returns with `?pick=` ticks. Compare takes 5 versions (`MAX_SIDES`) and says so.
- **Scrollbars**: still none, except `.scrollbar-x-visible` (horizontal only) on the run's services table.

## Round 15 UX notes (S2)

- Rail Running folds (`rail-top:running-folded`). Goal/Best stay out of the rail's tabs and tiles (operator, 2026-12-11), with ONE exception (operator, 2026-12-16, "do B" on tester item 4): a single "Goal · Best" line at the top of the rail, above Running (`rail/RailGoalBest.tsx`, portaled into `RAIL_GOAL_ID` by `ResearchMap`; words `lib/research-dashboard railGoalBest` = the first workflow with a goal, as its node tag says it, the rest in the tooltip; click selects that workflow; hidden with no goal and no best).
- GPU run panel: LumidOS words a request "Asked <owner-id>/<app>.<service> to measure"; `lib/run-details measuringWords` shows "Measuring on RTX 5080" (`liveGpuOf` from the run's measurements) or "Measuring with <service>", never the owner id. Run details' cost says whether it was charged (`measurementCostWords`, `measurementsCostWords`): "not charged" for device time at platform rates, "charged (model calls)" only with tokens, else no claim. Keep / Discard hovers (`run-words KEEP_HINT/DISCARD_HINT`) say only what `mark_run` does: an advisory mark, nothing deleted or rewritten (checked 2026-12-16; note retention.py looks for `promoted.json` while the scheduler's mark_run writes `.promote`, so "kept runs are never cleaned up" is NOT claimed).
- Compare: goal and limit numbers first, the rest folded; `lib/compare-view.ts` holds the words (same / unranked / sim vs real) and Copy / CSV / Markdown export.
- Research List: "Add a column", sortable headers (siblings only), "Meets the limits" filter (`lib/version-columns.ts`).
- `lib/gpu-check.ts` `GPU_MEMORY_CAP` is a client-side table (no API exposes the limit); replace when the service reports it.

## Onboarding v0.2: the Guide, chain stages, two Claude Code blocks (2026-12-19, draft PR, not merged)

- **Guide** (contract C6): `lib/guide.ts` is pure and tested (`guide.test.ts`, run by `test:workflow`): it parses
  `guide/<id>.yaml`, evaluates `done_when`, and holds `targetRoute`, progress and words. The guide is
  `components/guide/` (`GuideHost` lazy in `StudioShell`; `Spotlight`; `StepCard`; `useGuide` with the active guide in
  `lumid_guide_active_v1`). **It sits at the top of the chat rail** (2026-12-20, operator: "the guide rail can go top
  to the chatbox like in the running job panel, not another side panel"): the rail's `[data-rail-guide]` slot
  (`lib/rail-top setGuideSlot`) takes it above the rail's own top (Running / This week) and the chat, each folding,
  the chat keeping at least min(40dvh, 22rem). Folded it is one line ("Chapter 2 of 5 · step 3 of 4 · <title>",
  `lumid_guide_folded_v1`). A page with no rail (an app's own page, Account) gets a small bar bottom-right that,
  unfolded, docks beside the page (`lib/rail-top setGuideDock`, StudioShell's `[data-guide-dock]`; floating, it
  covered the page's table, 2026-12-20); on a page with a rail the bar opens the rail. **On a phone (< 1024 px) it is
  always a bottom sheet** (one line folded, at most 50dvh open so the control a step names stays in view, its backdrop folds it), never inside the chat
  takeover; Show me folds it (`GUIDE_STEP_ASIDE`). Start / Resume open the chat with the guide unfolded on desktop
  (`GUIDE_OPEN_CHAT`); while it is open the header shows Guide (`guide.show`), so the Start page's "Start the guide at
  the top right" always has a button. The heading counts the step being VIEWED (`positionWords(g, view)`), titles wrap
  (`titleFromSay` keeps the whole first sentence, `sayAfterTitle`), and a card has Next and Skip (a skipped step is never the current one; kept in
  `lumid_guide_skipped:<app>:<guide>` AND on the account as a `lumid-skip-<step>` C4 row, so a second browser honours it). An empty guide-file read is "not loaded yet" and is retried (`guideFileText`,
  `GUIDE_READ_RETRY_MS`), never "not a mapping". A stage picked on a finished run (its step rows) or on the workflow
  panel's graph shows what it produced (`lib/run-stage stageOutput`, `research/StageOutputCard`). Progress is read from
  `GET/PUT /me/guides/:app/:guide` (C4). Without those routes it stays on this device and the footer says so. The spec
  is read with `me.appFile`; identity refuses `guide/` paths until `workflowDefFileRe` allows them, so onboarding
  falls back to `lib/guide-fixture.ts`. That file is the onboarding app's `guide/lumid-101.yaml` byte for byte,
  generated from the reference copy `lib/guide-fixtures/lumid-101.yaml`. Refresh both with
  `node scripts/sync-guide-fixture.mjs <app-repo>/guide/lumid-101.yaml`, never by hand: `guide.test.ts` fails when
  step ids, words, targets or `done_when` drift. `show.page` doubles as the step's link to `ui/<page>.md`; a show
  with only a page has no Show me. **Show me is scoped** (`guide anchorQueries`): a control that belongs to a workflow
  carries `data-guide-workflow` (its Run buttons, its canvas, the run panel's Why and answer), and a step naming
  `show.workflow` rings only that workflow's control, going to its panel first; `run.why` / `run.result` open the
  workflow's newest run (`latestRunOf`, succeeded first). Stage nodes are `guideStageOf(node id)` (`stage:` /
  `step:` / `lumid:service:` / `lumid:measure:`, never Data, Inputs or placeholders) and carry `data-guide-stage` +
  `data-guide-stage-title`; `show.stage` rings that one. A `{module}` step the workflow's `feedback` names wears the
  "measurement" badge on the panel's graph (`workflow-dag` `services[].measurement`). The wording of `then` is the
  app's to check, not ours. The guide's workflow check follows the app's tests/test_guide.py: a workflow the learner
  makes counts once an earlier step's `say` names its `workflows/<id>.yaml`. **Saved ticks** (e2e finding 8): every step the rail works out from live state
  (`ticksToStore`: any kind but `manual`) and has no saved row is PUT once per step per page session, `via: auto`, after
  saved progress has been read; Claude Code's `guide_get` reads only saved rows. A live `guide` frame's `via` (identity
  #363) says who ticked it (`frameVia`; none = the old reading, `ui`); Undo is only for `ui` (`canUndo`), a `cli` or
  `auto` tick says "Done: done in Claude Code" / "worked out from what Lumid saw" (finding 6). **Make my own copy**
  (`data-guide="app.fork"`, step own-copy, `do: {fork: true}`) sits in the app header (`AppGitBadge`) only for someone
  who doesn't own the app (`useAppGit` `isOwner`, from refs/resolve `is_owner`); it and Do it for me open the same
  confirm (`claude-code/ForkAppDialog`, words `lib/app-fork.ts`), which POSTs `/me/apps/:app/fork` `{}` and stays open
  until the install intent lands; then `lumid:app-forked` ticks own-copy (`ui`, the person pressed it). The guide has its own dark face (`.guide-surface`, `--g-*` tokens), but Studio
  stays light. Anchors are `data-guide="<target>"` (18, `GUIDE_TARGETS`), among them `graph.add_workflow` (the map's "+" leaf
  dot, scoped to its workflow), `workflow.edit` (the panel's pencil), `workflow.steps` (the editor's Steps list and a
  step's Run earlier / Run later; its route opens the editor with `&edit=`) and `experiments.add_versions`
  (`data-guide-experiment`). After an install or a fork, `lib/app-refresh announceAppChanged` drops the app's cached
  graph (`useAppGraph`) and re-reads every studio:data scope at 0 / 3 / 10 / 30 s (its `apps` scope makes `useAppGit`
  ask who owns it again; `useAppNav` spots installing → ready), so the page and Make my own copy follow without a
  reload. Entry point: `/onboarding` card "Learn Lumid
  in about an hour" (the guide's own estimate, until a measured time exists). Check: `e2e/guide-rail-mock.mjs` (mocked, 1500 and 390 px, light and dark; the app page's
  research map: scoped Run, the Act stage, the newest run's Why; the fork confirm; derived ticks saved once; cli / auto frames).
- **This take of the guide** (2026-12-20 pass v0.3.7: seconds after install, the rail ticked eight steps from runs of an
  earlier pass). Derived ticks (`run_succeeded`, `run_scored`, `draft_run`, `experiment_verdict`) count only what
  started at or after the take's anchor (`lib/guide guideAnchor`, in `live.since`): the app's `installed_at` from
  `/me/apps` once identity sends it (it does not yet: no install time is exposed anywhere), else the account's
  `lumid-started` C4 row (written once, `via: auto`, on a first start with no rows), else the oldest saved row (a learner
  part-way through keeps every tick). Unknown anchor = no run counts. Studio keeps its own rows in C4 under the reserved
  `lumid-` prefix (`parseGuide` refuses step ids that use it; Claude Code's `guide_get` walks spec ids, so it never reads
  them). A re-take (the rail saw the app missing from two `/me/apps` answers in a row, then installed again, and the
  install step was saved before) clears the earlier take's rows one by one and writes a fresh `lumid-started`. The
  header's guide button says Resume (not Start) whenever the account has saved rows (`guideButton(…, saved)`).
- **Show me scoping, more**: `app.install` carries `data-guide-app` / `data-guide-slug` (Marketplace card and drawer) and
  a step rings only its own app's button (route `/studio/library/marketplace?q=<app>`, which pre-fills the search);
  `experiments.verdict` is on the experiment panel's verdict box (`VerdictBox`) and the answer table, both with
  `data-guide-experiment`. A miss says `missingWords(target, scope)`. The note beside the ring is placed by `placeNote`:
  never on the ring, off the page's other controls when any place allows. Check: `e2e/guide-take-mock.mjs` (1500 and
  390 px: old runs, the account's skip in a second browser, scoped install and verdict, the phone sheet and header).
- **Second fresh-user pass (2026-12-21, v0.3.8)**:
  - *Sync conflict*: the badge reads `GET /me/apps/:app/git` as the page opens (`useAppGit seed`), so a conflict
    survives a reload. A `sync: "conflict"` whose report is only the person's own save seen early (`isSaveEcho`: no
    local commits, no file changed on both sides, every `local_files` entry written by that save, from
    `own-saves ownCommitFiles` or the commit's file list) is asked again once (`POST …/git/sync`, `drop_local: false`)
    while the badge keeps "updating your app…"; a second report is believed. Words: `conflictDetail`.
  - *This install*: identity #387's `installed_at` on `/me/apps` (`hooks/useInstalledAt`) splits a workflow's runs
    (`lib/this-install`): only runs since it are the workflow's or the experiment's (latest line, cards, curve,
    baselines); older ones fold under "N runs from before you installed it again". `vsUsual` says a difference in
    the metric's unit against a baseline ≤ 0 or a change over 500%; `likeRuns` needs the same commit for runs with
    no inputs. The experiment panel counts its own runs list when no read counts anything (`servedFromRuns`).
  - *Guide*: the step being read is kept per app and guide (`lumid_guide_view:<app>:<guide>`); `/onboard` and
    `/studio` say Resume from the account's saved rows; the Show me note takes Esc before anything under it
    (`Spotlight` stops it; `EditorPopup` defers while `[data-guide-note]` is up). `showOf` turns an
    `experiments.tab` step that is done on one experiment's verdict into that experiment's `experiments.run` (its
    run button, `RunVersions`). `app.install` stays on an installed card ("Added · Open"). A phone's sheet publishes
    its top (`rail-top useGuideSheetTop`) and the map frames above it (`insetBottom`).
  - *Get updates* never shows the scheduler's `next` text or a host path: `updateResultWords(plan)` names
    `kept_user_edit` as "your changes, kept" and `removed_upstream` as "your own files, kept".
  - Check: `e2e/onboarding-pass2-mock.mjs` (1500 and 390 px).
- **Chain stages on the canvas**: `projectXpio` draws `engine.stages` one node each (`stage:<id>`; parents come from
  `needs`, else the stage before). A `{module}` stage wears a "measurement" pill. Status comes from the latest
  cycle's `summary.stages` via `run-graph stageRowWords`.
- **Edit steps on a layout-v2 workflow** (2026-12-20, after #716's read-only stopgap): when `workflows/<id>.yaml` is
  the workflow itself (`workflow-shape isWorkflowFile`), it is "no separate graph": the chain's stages draw and edit on
  the canvas like any chain (remove, add, inputs, Change type), plus **Run earlier / Run later** on a stage's panel
  (`service-steps moveStage`, a plain line only; re-links `needs`) and helper workflows in the picker. Save sends the
  stages inside the merged spec (`setWorkflowShape`; an unchanged node keeps its YAML, so a move only moves nodes) and
  the scheduler writes them into the file (LumidOS #289). `ownFileRefusal` keeps `OWN_FILE_WORDS` for the one thing
  the spec can't say: a step graph drawn for the whole workflow, or any file sent over a workflow's own file.
- **Claude Code dialog** is two blocks: "Set up this computer (once)" and "Open this …" (`openBlock`). The second is
  idempotent: it clones only if `<dir>/.git` is missing, then fetches and switches. `test:claude-code` (node ≥22)
  pastes it twice into a real temp repo.
- **Workspace apps** (LumidOS `docs/architecture/CLAUDE-CODE.md` section 12). An app's own words (`ui.labels`) come from
  `lib/app-labels` (`useAppWords(app)`): write a sentence with `L.a("run")`, `L.n(3, "version")`, `L.manys(…)`, never by
  replacing words in a finished one, and keep the real nouns in refs, stored data and chat prompts. Terminals and work
  are bare JSON read as untrusted by `lib/terminals`; `useTerminals`/`useAppWork` read on load and reconnect, frames do
  the rest, a 404 hides them. An app that sets `labels.experiment` tracks work: with no results, its experiments say
  where the terminal and PR stand (`withWorkStatus`). `last_result` of a workflow's row makes it failing when its checks
  fail (`lib/last-result`, used by every place that draws a status); such an app also gets the strip on top
  (`lib/now-strip`) and keeps archived sessions off the map. An app with a `repos.yaml` can be drawn by repository
  (`lib/repos`, `useRepos`, `RepoPanel`; `buildResearchTree` with `repos`); the file, the report and its titles are
  untrusted too. Check: `e2e/workspace-app-mock.mjs` (fixtures, 100 experiments).
