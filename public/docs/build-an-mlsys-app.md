# Build an MLSys app in Studio: LLM Serving Lab

A worked example for a new account: an app that asks **which way of serving a small language model on one GPU handles the most requests while its slowest first tokens stay under 700 ms?**

You write no code. MLSys Research offers each piece as a **service**, and your workflow chains them:

- **Workload** describes the request trace.
- **Hardware** describes the GPU.
- **Compose a design** turns a template plus your changes into a serving design, and checks that it fits in memory.
- **Simulate a design** predicts how that design performs, in a few seconds and for free.
- **Run a design on a real GPU** serves the same design for real with vLLM on an NVIDIA card (an office RTX 5080 by default, or a GX10's GB10), about 5 minutes per run. It can also run on an AMD Ryzen AI Max+ 395 (see [Where the AMD 395 machines fit](#where-the-amd-395-machines-fit)).

Every screen below was taken by Playwright driving lum.id Studio as a brand-new account (role `user`, no admin rights) on 15 Dec 2026. Sections 1–12 use Studio only; section 13 does the same from a script or Claude Code, with a token the same account made for itself. Click a screenshot to see it full size.

| | |
|---|---|
| App | `serving-lab` |
| Experiments | Max concurrency 4 · 8 · 16 · 32 × model llm-0.6b · llm-1.7b · llm-4b: 12 simulated versions. Then the winner on an RTX 5080 and on a GX10 (GB10), at a 0.5 and a 0.7 GPU memory share: 4 real GPU runs |
| Workflows | `simulate` (the simulator) and `gpu` (a real GPU), with the same three steps before the measurement |
| Judged on | Goodput (higher is better), with TTFT p99 ≤ 700 ms as the limit |

**One run = one serving design, measured on the exercise's development trace: simulated in seconds, or served for real on a GPU.**

> **Before you start.** You need only an account. The simulator is free and shared, and a run takes seconds. Real GPU runs wait in line for an office card; the Services tab of Research Fleet shows how busy the line is. Three ways to get a number on an AMD 395 are compared in [Where the AMD 395 machines fit](#where-the-amd-395-machines-fit): the simulator, the guided real-GPU run, or your own sandbox.

## 1. Create the app

In the sidebar, under **Your Apps**, press **+** (New app) and fill in the form:

| Field | Value |
|---|---|
| Title | LLM Serving Lab |
| What it researches | How to serve a small language model on one GPU so it answers within a latency limit and handles the most requests. MLSys Research's services describe the workload and the card, compose a serving design, simulate it, and measure it on a real GPU. |
| What are you trying to find out? | Which serving design handles the most requests a second while the slowest first tokens (TTFT p99) stay under 700 ms? |
| Id | `serving-lab` (it can't change later) |

Press **Create app**. The app opens empty and private, with **Add a workflow**.

[![The New app form filled in](/docs/img/build-an-mlsys-app/01-new-app.webp)](/docs/img/build-an-mlsys-app/01-new-app.webp)

[![The empty app](/docs/img/build-an-mlsys-app/02-empty-app.webp)](/docs/img/build-an-mlsys-app/02-empty-app.webp)

## 2. Start the workflow: goal and name

Press **Add a workflow**. The editor shows a diagram on the left and a side panel on the right. With nothing selected, the panel holds the goal, compute and name.

| Field | Value |
|---|---|
| What should this workflow find out? | The serving design with the most goodput whose TTFT p99 stays at or under 700 ms on the development trace |
| Compute | Leave the app default. The services run where MLSys Research runs them. |
| Name · Id | `simulate` |
| Name · Title | Simulate a serving design |

[![An empty New workflow editor](/docs/img/build-an-mlsys-app/03-new-workflow.webp)](/docs/img/build-an-mlsys-app/03-new-workflow.webp)

[![Goal and name filled in](/docs/img/build-an-mlsys-app/04-settings.webp)](/docs/img/build-an-mlsys-app/04-settings.webp)

## 3. Measure each run with the simulator

Start from the end: say what judges a run, and the editor offers the steps it needs.

1. Click **Measure each run** → **Measure with a service**. The list shows every service you can use. Under **From MLSys Research**, pick **Simulate a design**.
2. The node now says **10 numbers each run**, and the Inputs node fills with the simulator's own defaults (step 5).
3. Under **Judging against the goal**:
   - **Which number shows progress toward the goal?** → `goodput_tok_s (higher is better)`.
   - **A limit it must stay within** → `ttft_ms_p99` `≤` `700`.

Leave **Go on only if** empty: a design that misses the limit should still be measured and shown, not stopped.

[![The service chooser, with MLSys Research's services](/docs/img/build-an-mlsys-app/05-chooser.webp)](/docs/img/build-an-mlsys-app/05-chooser.webp)

[![Simulate a design as the measurement, judged on goodput with TTFT p99 at most 700 ms](/docs/img/build-an-mlsys-app/06-measure.webp)](/docs/img/build-an-mlsys-app/06-measure.webp)

## 4. Add the steps it runs after (do not skip this)

The simulator measures a *composed design*, so the workflow needs the steps that make one. Create stays clickable without them, but a workflow made that way has nothing to measure and its first run fails. Do this step before you create anything.

Click **Add a step**. Because the simulator needs a composed design, the panel offers the chain MLSys Research runs before it: **Add Workload → Hardware → Compose a design**. Press it. The three steps are added and wired in one go: each step reads the workflow's inputs and the numbers of the steps before it (Compose reads Workload's token percentiles, for example).

[![Add a step offers Workload → Hardware → Compose a design](/docs/img/build-an-mlsys-app/07-add-step.webp)](/docs/img/build-an-mlsys-app/07-add-step.webp)

[![The four service steps, wired](/docs/img/build-an-mlsys-app/08-steps.webp)](/docs/img/build-an-mlsys-app/08-steps.webp)

## 5. Check the inputs

Click **Inputs**. Every run starts from these values, and each version of an experiment changes some of them. Each input is a list of the service's own choices, with **Other…** for your own.

| Input | Value | What it is |
|---|---|---|
| `task` | 9.2 | The exercise: 9.1 an edge assistant (one request at a time), **9.2 single-node serving under an SLA**, 9.3 a workload-driven cluster |
| `workload` | development | The request trace to tune on. The exercise's holdout traces check a design you picked. |
| `profile` | protocol-v1.21 | The simulated GPU: an RTX 5080 with 16 GiB |
| `base` | baseline | The template design you start from |
| `overrides` | `{}` | Your changes to the template, e.g. `{"serving.max_concurrency": 16}`. An experiment sets these per version. |

[![The Inputs node](/docs/img/build-an-mlsys-app/09-inputs.webp)](/docs/img/build-an-mlsys-app/09-inputs.webp)

## 6. Create it

Before you press anything, check the graph from step 4 is there: **Workload → Hardware → Compose a design**, then the measurement. If any of the three steps is missing, go back to step 4. Then click **Workflow settings** (or empty canvas) to see the whole graph, and press **Create workflow**. It lands on the research map with its panel open. **How it's built** draws the same graph, and nothing runs until you press **Run**.

[![The finished draft](/docs/img/build-an-mlsys-app/10-whole-graph.webp)](/docs/img/build-an-mlsys-app/10-whole-graph.webp)

[![The workflow on the map, not run yet](/docs/img/build-an-mlsys-app/11-created.webp)](/docs/img/build-an-mlsys-app/11-created.webp)

## 7. Run it once

On the workflow's panel, press **Run**. A tile appears at once under **Running** in the right-hand panel and walks through the steps: Workload, Hardware, Compose a design, then Simulate. A simulator run takes a few seconds.

[![Run pressed: the tile under Running](/docs/img/build-an-mlsys-app/12-run-pressed.webp)](/docs/img/build-an-mlsys-app/12-run-pressed.webp)

Click the run on the map (or its tile) to open its panel. It lists each step with its time, then the run's numbers: here **goodput 22.4 tok/s** with every request completed. **What it cost** says *Free — reused*. The simulator is shared, and an identical design that anyone simulated before is answered from that earlier result.

[![The run's panel: four steps done, then its numbers](/docs/img/build-an-mlsys-app/13-first-run.webp)](/docs/img/build-an-mlsys-app/13-first-run.webp)

## 8. Try 12 versions as an experiment

One run answers one design. To compare designs, make an **experiment**. On the workflow's panel, open **New ▾ → Experiment**.

| Field | Value |
|---|---|
| Compare | Max concurrency, values **4 · 8 · 16 · 32** (all four are picked for you) |
| And across | Model, values **llm-0.6b · llm-1.7b · llm-4b** |
| Judged on | Goodput, higher is better (from the workflow's goal) |

A second setting makes a grid: one **version** per combination, so 4 × 3 = **12 versions**. The form says the question it will answer, *"Which max concurrency and model give the most goodput?"*. Press **Set up the experiment**. Nothing runs yet.

[![New experiment: Compare max concurrency](/docs/img/build-an-mlsys-app/14-experiment-form.webp)](/docs/img/build-an-mlsys-app/14-experiment-form.webp)

[![And across model: a 4 × 3 grid of 12 versions](/docs/img/build-an-mlsys-app/15-grid.webp)](/docs/img/build-an-mlsys-app/15-grid.webp)

The experiment hangs under its workflow on the map, with its panel open: *Not started yet*, and one button, **Run the 12 untried versions**.

[![The experiment, not started yet](/docs/img/build-an-mlsys-app/16-experiment-made.webp)](/docs/img/build-an-mlsys-app/16-experiment-made.webp)

## 9. Run the versions

Press **Run the 12 untried versions**. All 12 are queued at once (*"12 runs queued — waiting for a free machine"*) and run as the line allows; their tiles appear under Running. On the simulator the whole experiment takes about a minute.

[![12 runs queued](/docs/img/build-an-mlsys-app/17-run-versions-confirm.webp)](/docs/img/build-an-mlsys-app/17-run-versions-confirm.webp)

## 10. Read the answer

The experiment's panel opens on **one answer**: which version leads, on the number the goal names, and a row per version.

- **The leader is the best version that stays inside the goal's limit** (here TTFT p99 at or under 700 ms). A version over the limit is still listed, marked over limit, but it never leads and never carries the star, however much goodput it shows. Read the leader's name off your own panel: with these 12 versions several tie on goodput (the development trace caps it), so the panel says what breaks the tie.
- llm-4b is far behind at every concurrency (6.4–12.8 tok/s). On this 16 GiB card it can't keep the first tokens under 700 ms, so few of its tokens count as goodput.
- Goodput stops growing past a modest concurrency for the two small models: the development trace has only 12 requests, so more slots sit idle.

The star marks the leader. A version that is over the limit has no star: it is marked over limit, with the limit it broke. Tick versions to **Compare** them or to run them again; **Run each version once more** adds a second sample to every version, so a tie can be told apart.

[![The answer panel: the leader, the tie-break, and a row per version](/docs/img/build-an-mlsys-app/18-answer.webp)](/docs/img/build-an-mlsys-app/18-answer.webp)

## 11. See the whole experiment against the goal

Open the workflow's panel again (click the workflow on the map). **Its experiments, against the goal** plots every run: the floor is the two settings the experiment varied (**Across** Model **and** Max concurrency), and the height is goodput, better up. The surface shows the plateau of the small models and the drop for llm-4b at a glance; the best run carries a star.

Drag to move, right-drag (or shift-drag) to turn it, and the wheel to zoom. Hover a dot to see its run, and click it to open the run. **All settings** draws the same runs as lines across every setting, and **As a table** lists them.

[![The goal landscape: goodput over model × max concurrency](/docs/img/build-an-mlsys-app/19-landscape.webp)](/docs/img/build-an-mlsys-app/19-landscape.webp)

## 12. Check the winner on a real GPU

A simulator is a model of the card. Before trusting the answer, serve the winning design for real. Make a second workflow the same way, measured on a GPU.

1. On the map, open **New ▾ → Workflow…**.
2. Goal: *Check the best simulated designs on a real GPU: the most goodput with TTFT p99 at or under 700 ms*. Id `gpu`, title *On a real GPU*.
3. **Measure each run → Measure with a service → Run a design on a real GPU.** Judge it as before: progress `goodput_tok_s`, limit `ttft_ms_p99` `≤` `700`. The node says **13 numbers each run**: the simulator's numbers plus what only a real card measures, such as peak VRAM, energy per token and average power.
4. **Add a step → Add Workload → Hardware → Compose a design**, exactly as in step 4.
5. **Create workflow.**

[![New ▾ on the map, once a workflow exists](/docs/img/build-an-mlsys-app/20-new-menu.webp)](/docs/img/build-an-mlsys-app/20-new-menu.webp)

[![Run a design on a real GPU as the measurement](/docs/img/build-an-mlsys-app/21-gpu-measure.webp)](/docs/img/build-an-mlsys-app/21-gpu-measure.webp)

[![The GPU workflow's inputs](/docs/img/build-an-mlsys-app/22-gpu-inputs.webp)](/docs/img/build-an-mlsys-app/22-gpu-inputs.webp)

[![The GPU workflow on the map](/docs/img/build-an-mlsys-app/23-gpu-created.webp)](/docs/img/build-an-mlsys-app/23-gpu-created.webp)

### Give it the winning design

Every GPU run should serve your own best compliant version: the leader of the simulator experiment in step 10 (the one inside the limit), not a number copied from this guide. Note its **Max concurrency** and **Model** from that panel. On the GPU workflow's panel press **Edit** (the pencil), click **Inputs**, and under **overrides** set **Max concurrency** and **Model** to those values. Leave the other settings at *the service's default*. Press **Save changes**.

[![overrides: your leader's max concurrency and model](/docs/img/build-an-mlsys-app/24-gpu-overrides.webp)](/docs/img/build-an-mlsys-app/24-gpu-overrides.webp)

### Compare two cards: an RTX 5080 and a GX10

On the GPU workflow's panel, open **New ▾ → Experiment**.

| Field | Value |
|---|---|
| Compare | **GPU**. Two settings are named GPU, so the list tells them apart by where each comes from: pick the one from the GPU service (the real card), not the one from Hardware (a simulated profile). Keep **RTX 5080**, untick RTX 5090 and RTX PRO 4000, and tick **GB10**: it is listed with the other cards. |
| And across | **GPU memory share**: keep **0.7**, untick 0.8 and 0.9, add **0.5**. |

That makes 4 versions: each card at a 0.5 and a 0.7 memory share. Press **Set up the experiment**, then **Run the 4 untried versions**.

GB10 is the GPU of the office GX10s (NVIDIA's Grace Blackwell desktop). Its memory is **shared with the CPU**, so vLLM's memory share is a share of the whole 121 GB machine, and running it out of memory takes the box down. The GPU service therefore refuses any design that asks a GB10 for more than **0.5**, before it takes a card. The design's own default is 0.8, which is why the share is set here, and why the GB10 at 0.7 version is expected to be refused (see the answer below).

[![Compare GPU (RTX 5080, GB10) across GPU memory share (0.5, 0.7)](/docs/img/build-an-mlsys-app/26-gpu-experiment.webp)](/docs/img/build-an-mlsys-app/26-gpu-experiment.webp)

[![The GPU experiment, not started yet](/docs/img/build-an-mlsys-app/27-gpu-experiment-made.webp)](/docs/img/build-an-mlsys-app/27-gpu-experiment-made.webp)

A real GPU run takes a card for about 5 minutes: vLLM starts (most of the time; on a GB10 about 2 minutes), the trace replays, and the card's power is read throughout. Your runs wait their turn: each person runs at most 2 at once on the shared GPU line, and the app's runs go one after another unless its compute budget says more. The tiles say where each one is: *Step 4 of 4 · gpu_run, running · GeForce RTX 5080 · office*, or *Waiting its turn*.

[![Four GPU runs: one on the RTX 5080, three waiting](/docs/img/build-an-mlsys-app/28-gpu-run-pressed.webp)](/docs/img/build-an-mlsys-app/28-gpu-run-pressed.webp)

### What the GPUs said

Three versions finished in about 15 minutes, one after another. The fourth, GB10 at 0.7, was refused in 12 seconds, before it took a card. The panel gives the reason under the table: *on a unified-memory GPU (GB10) the server may use at most 0.5 of the box's memory … this design asks 0.7*. No card time was spent on it.

[![The GPU experiment's answer: three versions tied on goodput, GB10 at 0.7 refused](/docs/img/build-an-mlsys-app/29-gpu-answer.webp)](/docs/img/build-an-mlsys-app/29-gpu-answer.webp)

| Version | Goodput | TTFT p99 | TPOT p50 | Decode | Average power | Energy per token |
|---|---|---|---|---|---|---|
| RTX 5080 · 0.5 | 22.4 tok/s | 658 ms | 9.2 ms | 109 tok/s | 217 W | 0.60 J |
| RTX 5080 · 0.7 | 22.4 tok/s | 660 ms | 9.1 ms | 110 tok/s | 212 W | 0.59 J |
| GB10 · 0.5 | 22.4 tok/s | 978 ms | 30.4 ms | 33 tok/s | 33 W | 0.23 J |
| GB10 · 0.7 | refused | | | | | |

How to read it:

- **Goodput ties because the trace sets it.** The replayed trace asks for 1,344 output tokens over about a minute, and every card keeps up, so each one serves exactly what was asked: 22.4 tok/s. When goodput ties, the panel breaks the tie on TTFT p99, which is why the RTX 5080 at 0.5 leads by 2 ms. That gap is noise. To separate the cards on goodput, give them more work than they can serve: a heavier workload or a higher max concurrency.
- **The memory share changed nothing on the RTX 5080.** The KV cache peaked under 3 GiB, well inside either share, so 0.5 and 0.7 serve the same.
- **The GB10 decodes about 3× slower, at about a sixth of the power.** Its TTFT p99 of 978 ms misses this workflow's goal (700 ms or under). Per token it used under half the energy of the RTX 5080.
- **The steps before the GPU run describe the design, not the card.** Workload, Hardware and Compose ran the same for every version. Hardware reads the design's `profile`, so its row reports the RTX 5080's 16 GiB even for a GB10 version. Only *Run a design on a real GPU* ran on the card you picked, and its result records that card (GPU type GB10).


## Where the AMD 395 machines fit

Lumid also has three **AMD Ryzen AI Max+ 395** machines (`amd-205`, `amd-206`, `amd-201`): each one has a Radeon 8060S GPU that shares 124 GB of memory with its CPU, much like a GX10's GB10 does. The simulator, the guided GPU run and a sandbox can all use them. Here is which one to use.

| You want | Use | Runs on | Cost |
|---|---|---|---|
| A prediction in seconds, to rank designs | **Simulate a design** (sections 3–11) | The simulator. Profile `protocol-v1.21` is an **RTX 5080**, `protocol-v1.20` an RX 9070 XT, and **`protocol-v1.22` a Ryzen AI Max+ 395** (24 TFLOPS, 210 GB/s, 117 GiB shared). It is uncalibrated and reports no energy for the 395. | Free |
| The winner measured for real, with latency, memory and energy | **Run a design on a real GPU** (section 12) | NVIDIA cards (office RTX 5080 / RTX 5090, home RTX PRO 4000, office GB10 at a memory share of 0.5 or less) **or a 395** (`amd-205`, `amd-206`) | Waits in line, a few minutes |
| Your own code or serving stack on the 395 | A **sandbox on the `amd` site** (below) | One whole 395 machine | Free, up to 24 hours per sandbox |

### Run your design on a 395

A 395 is one more GPU type in section 12, like the GB10: tick **Radeon 8060S** in **GPU**. Its machines are in the AMD lab, so set **Site** to `amd` as well (the default, `office`, has no such card), and `profile` to `protocol-v1.22` (the 395's limits and simulated card) on the GPU run and on Hardware. Everything else, the inputs, the answer panel and the numbers, is the same as for the other cards. `amd-205` and `amd-206` take these runs; `amd-201` is rent-only. Renting a 395 as a sandbox pauses its worker, so a run on that machine fails and can be started again.

One run, to show the order of magnitude: the template baseline with `serving.max_concurrency` 8 (`llm-1.7b`), task 9.2, development workload, profile `protocol-v1.22`: goodput 6.4 tok/s, TTFT p99 6.8 s (over the exercise's 2 s limit), decode 16 tok/s, all 12 requests completed, 77 W average (17 W idle), about 1.0 J per output token. It is a different design from section 12's winner, so don't set it against the RTX 5080 and GB10 rows; serve the same design on each card to compare.

### Rent a 395 as a sandbox

1. Open **Research Fleet → Sandboxes**, press **New sandbox**, and choose site **amd** and card **AMD Radeon 8060S Graphics**. Any signed-in account can. Add an SSH key first ([Sandboxes guide, step 1](/studio/docs/sandboxes)).
2. You get the **whole machine**: a 96 GB GPU pool, about 20 GiB of CPU memory, 30 cores, and a 50 GiB home that stays when you delete the box. It is ready in about 10 seconds.
3. Connect with `ssh -t -p 8443 gw@lum.id 'ctl enter NAME'`. The default image has PyTorch 2.13 on ROCm 10.1, and `torch.cuda` works. **vLLM is not installed in the sandbox image** (the guided run above uses its own image), and only port 443 leaves the lab (no Docker Hub; Hugging Face downloads go through a mirror), so bring a ROCm-built serving stack as files or pip packages from PyPI.
4. A FlowMesh job already running on that machine is stopped while your sandbox runs, and starts again when you delete it.

What was measured there: a bf16 matrix multiply at about 29–34 TFLOPS (28–30 held over three minutes), 70–75 °C and 85–110 W, with 32 GiB on the GPU and 16 GiB on the CPU held at once. GPU memory is not charged to the box's 20 GiB, but it comes out of the same RAM, so fill the GPU and the CPU side has less.

### The 395 next to the GB10

Both are machines where CPU and GPU share one pool of memory, and both are rented whole in a sandbox. They differ where it matters for a serving experiment:

| | AMD 395 (Radeon 8060S) | GX10 (NVIDIA GB10) |
|---|---|---|
| CPU | x86-64 (amd64), 32 cores | Arm (arm64), 20 cores |
| Memory | 124 GB shared; 96 GB GPU pool; about 20 GiB left for the CPU side | 121–128 GB shared |
| Software | ROCm; the default image has PyTorch 2.13, no vLLM | CUDA; NGC PyTorch (arm64) by default, vLLM works |
| In this app's guided GPU run | Yes (`gpu` `Radeon 8060S`, `site` `amd`, profile `protocol-v1.22`) | Yes, at a memory share of 0.5 or less (tick `GB10`) |
| What this guide measured | Matmul 29–34 TFLOPS in bf16, 85–110 W; and one design served by vLLM (baseline, concurrency 8): TTFT p99 6.8 s, decode 16 tok/s, 77 W, 1.0 J per token | A different design served by vLLM: TTFT p99 978 ms, decode 33 tok/s, 33 W, 0.23 J per token (section 12) |
| Your own image | amd64, ROCm for gfx1151, already on the lab's boxes | arm64 only |
| Docker inside | No | No |
| If it runs out of memory | The 96 GB cap keeps the box up | A kernel out-of-memory takes the box down, hence the 0.5 cap |

For comparison, the RTX 5080 served the same design with TTFT p99 658 ms, decode 109 tok/s, 217 W and 0.60 J per token. The 395 and GB10 served numbers are not like for like: they are different designs (concurrency 8 on `llm-1.7b` against the section 12 winner).

## 13. Run it from Claude Code or a script

Everything above works in Studio with no token. To start the same runs from Claude Code, a notebook or a script, make a personal token that may start runs. Any account can make one: you don't need an access code or an admin.

1. Open [lum.id/studio/account/tokens](https://lum.id/studio/account/tokens) and press **New token**. Under **Where will it run?** type where you'll use it, for example `claude code`.
2. Pick **Choose per service**, set **lumid** to **read**, so the token can read your runs back.
3. Open **Extra capabilities** and tick **Lumid — start runs** (`lumid:run`). The line above **Mint token** now says *Grants lumid:read · lumid:run*.
4. Press **Mint token** and copy it. It is shown only once.

[![New token: lumid read plus Lumid — start runs](/docs/img/build-an-mlsys-app/31-token-run-scope.webp)](/docs/img/build-an-mlsys-app/31-token-run-scope.webp)

Start a run of the simulator workflow, then read it back:

```bash
export LUMID_PAT=lm_pat_...   # the token you just made
curl -s -X POST -H "Authorization: Bearer $LUMID_PAT" -H 'Content-Type: application/json' -d '{}' \
  https://lum.id/api/v1/me/agents/serving-lab/workflows/simulate/run
# {"data":{"job_id":"…","state":"queued"},"message":"one-shot queued", …}   (HTTP 202)

curl -s -H "Authorization: Bearer $LUMID_PAT" 'https://lum.id/api/v1/me/runs?app=serving-lab&limit=3'
```

The run shows in Studio too, in **Running** and then **This week**. Use your own app's id in place of `serving-lab`: it is the last part of the app's address, `lum.id/studio/apps/<app>`. Use the workflow's id in place of `simulate`.

Good to know:

- **A token without `lumid:run` can't start runs.** Run now answers *This token (…) can't start runs. Make a token with the scope lumid:run …*. Make a new token as above. You don't need `lumid:write`, which is for tokens that manage other tokens.
- **The same per-person limits apply** as in Studio: at most 60 runs started an hour and 600 a day, plus each service's own line (the GPU line is 2 at a time per person).
- **To read results without starting anything**, use the `GET` calls; they need only `lumid:read`.
- **Make one token per place it runs**, so you can revoke one without breaking the others.

## What the numbers mean

| Number | What it is |
|---|---|
| `goodput_tok_s` | Tokens per second from requests that met the exercise's limits. The goal's number. |
| `ttft_ms_p99` | Time to the first token, 99th percentile: how long the slowest users wait before anything appears. |
| `tpot_ms_p99` | Time per output token after the first, 99th percentile. |
| `completion_rate` | Share of requests that finished. |
| `meets_constraints` | 1 when the run met every limit of the exercise. |
| `vram_peak_gib` · `energy_j_per_tok` · `power_w_avg` | Real GPU runs only: peak memory on the card, energy per output token (idle included) and average board power. |
| `gpu_measured` | 1 when a real GPU measured the run. 0 for the simulator. |

**Where to go next.** Add versions to an experiment (**Add versions**), vary another setting (Prefill chunk, GPU memory share), or try the exercise's holdout workloads: set `workload` on the Inputs node to `short_prompt_distribution` or `long_prompt_distribution` and run the winner again. A design that wins only on the development trace has been tuned to it.
