# Sandboxes — a shell on the fleet

A sandbox is a container on real hardware. You get it from the browser and reach it over SSH.
**What you keep depends on the kind.** A box of the older kind has a home directory that outlives
it. A new one from the sandbox service does not: `/home/user` is deleted with it, so copy your
files out first. Only an old home folder it mounted (`/home/<old username>`, ticked in the browser
form) is kept.

**Studio → Research Fleet → Sandboxes**, or the API — everything the page does is an HTTP
call you can make yourself (§12).

> **Changed 2026-12-22: home, office and NUS no longer make new boxes of the kind this guide
> describes.** New sandboxes there come from the sandbox service instead: the **Sandboxes** page,
> `ssh -t -p 8443 gw@lum.id 'ctl new sbx/NAME'`, or its own API
> ([quickstart](https://runmesh.ai/docs/sandboxes)). Creating one the old way answers **`410`**.
> Boxes that already run keep running, and you can still enter, extend, save and delete them.
> **Still open the old way:** the whole **GB10** at office, and the **AMD** lab. §12 has the details.

---

## 1. Before anything else: add an SSH key

Do this first. A sandbox with no key on your account is a box you cannot enter —
it starts, it runs, and every connection is refused with:

```
gw@lum.id: Permission denied (publickey,keyboard-interactive)
```

That message says nothing about keys being missing, which is why it reliably
reads as a broken gateway. It is not.

**Account → Tokens → SSH keys**, or the **SSH keys** button on the Sandboxes tab.
Paste your *public* key:

```bash
cat ~/.ssh/id_ed25519.pub      # starts with ssh-ed25519 — NOT the file without .pub
```

Adding it from the Sandboxes tab also pushes it to that site's gateway
immediately, so it works the moment it is saved.

---

## 2. Create one

These fields are for the boxes that are still made this way (a GB10 at office, the AMD lab), and
explain what an existing box was made with. For anything else see the note at the top.

| field | what to know |
|---|---|
| **Site** | `amd`, and `office` for a GB10. `home`, `nus` and the rest of `office` make no new boxes (410). |
| **Name** | yours, per site. Re-creating the same name after a delete reuses your home directory. |
| **CPU cores** | a CPU sandbox comes in **1, 2, 4 or 8** cores, with 4 GiB of memory per core. Any other size is refused. |
| **GPUs** | see §4 — the ceiling is **per machine**, not per site. |
| **Image** | pick from the site's list, or `custom…` for any reference — including our own `harbor.lum.id/<project>/<name>:<tag>` (§8). |
| **Data** | attach live stores — Lumid Data, FinData, LQT — see §5. Nothing is mounted or copied. File datasets need no selection: `/datasets` is already mounted. |
| **Ports** | publish up to **2** services on a real public TCP port — see §9. |
| **Docker inside** | **existing boxes only**: no site makes a new box with Docker today; a sandbox-service box can run it with host networking only (see below). The site option was for a CPU sandbox that can run `docker run`, `docker build` and Compose — see [Docker inside](#docker-inside-a-sandbox). |
| **Expires after** | max **48h** for a CPU sandbox, **24h** with a GPU. The container goes; your home directory does not. |

---

## 3. Get in

One command, the same for every site:

```bash
ssh -t -p 8443 gw@lum.id 'ctl enter NAME'      # a shell in your sandbox NAME (-t: a shell needs a TTY)
```

`gw@lum.id` on port **8443** is the front door. Your SSH key tells it who you are, it finds your sandboxes at every site
(home, office, AMD, and NUS for admin+) and takes you into the one you name. You never pick a site or a port.

```
ctl ls                list your sandboxes at every site (SITE, NAME, state); NAME is exactly what this prints
ctl enter [SITE/]NAME shell into one (a bare ssh with no command is `ctl enter`)
ctl new   sbx/NAME    create one in the sandbox service (home, office and NUS make no new boxes themselves)
ctl rm    [SITE/]NAME delete one (an older box: your home volume is kept; sbx/NAME: everything in it is deleted)
ctl logs  NAME        its output
ctl quota SITE        your limits and use at that site
ctl data              how to query the attached stores without copying them
```

`ctl new home/NAME`, `office/NAME` and `nus/NAME` no longer create anything (since 2026-12-22): they answer with the
`ctl new sbx/NAME` command instead. `ctl quota` never guesses a site: write `ctl quota office`. NUS is for admin+ accounts
and does not appear for anyone else.

If two sites each have a sandbox called `train`, say which: `ctl enter office/train`. `sbx ...` is accepted as a spelling of the
same commands.

Anything that is not a `ctl` command (`ssh -p 8443 gw@lum.id '<command>'`, `scp`, `rsync`) runs in your **newest running
sandbox**. If you have running sandboxes at more than one site, the front door does not guess: it refuses and lists them. Use
`ctl enter SITE/NAME`, or keep one site running.

```bash
ssh -p 8443 gw@lum.id ctl ls                     # list yours, all sites
ssh -t -p 8443 gw@lum.id 'ctl enter train'       # interactive shell in "train"
ssh -p 8443 gw@lum.id 'ctl logs train'           # its output
scp -O -P 8443 data.csv gw@lum.id:/home/<you>/   # to your newest running sandbox
```

You need a lum.id username (Sandboxes page) before the front door can find your sandboxes; without one it says so.

> **"Host key has changed" on 8443?** 8443 used to be the NUS gateway alone and is now the front door, which has its own host
> key. If you connected to 8443 before 2026-12-16, remove the old entry once: `ssh-keygen -R "[lum.id]:8443"`.

> **Connection times out?** 8443 is one of the few ports that campus and corporate networks usually let through (the NUS
> campus allows 22, 80, 443, 993, 8080 and 8443), which is why the front door is there. The older per-site ports
> (home 31223, office 31226) still work for now but are often blocked; prefer 8443. NUS has no other port: the old NUS
> ports (2222 and 31222) were retired on 2026-12-16, so everything at NUS goes through 8443.

> **With two boxes up, know which one a command lands in.** A one-shot
> `ssh gw@lum.id '<cmd>'` goes to your *newest running* sandbox, and there is no
> non-interactive way to target an older one by name — use `sbx enter NAME` for that. A command
> you believe is running on the GPU box may otherwise be running on the other. This is not
> theoretical: it once produced a confident, entirely fictitious report of a fleet-wide GPU
> outage, because every probe had run in the wrong container.

---

## 4. GPUs — the ceiling is per machine

**A sandbox is one container on one machine, so it can only use GPUs that sit in
that machine.** The site total is not the limit.

| site | GPUs | most in ONE sandbox |
|---|---|---|
| **home** | 5 × RTX PRO 4000 Blackwell 24 GB | **1** — one per mini |
| **office** | 3 × RTX 5080 16 GB + 4 × GB10 (arm64) + 1 × AMD Radeon 8060S (see below) (+ 2 × RTX 6000 Ada 48 GB, admin+) | **1** (admins: 2 — one box holds both Adas) |
| **amd** | 3 × AMD Radeon 8060S (Ryzen AI Max+ 395, one per machine) | **1** — a sandbox takes the whole machine |
| **nus** (admin+) | 2 × H100 NVL 94 GB (`h0`) + 4 × H200 NVL 141 GB (`s0`) | **4** — see §11 |

**GB10 boxes (office).** Four NVIDIA GB10 machines (DGX Spark class: 20 Arm cores, 128 GB memory
shared by CPU and GPU). Pick the card **NVIDIA GB10** to get one; the whole machine's GPU is yours.
They are **arm64**, which changes three things:

- **Default image is NGC PyTorch** (`nvcr.io/nvidia/pytorch:26.10-py3`, CUDA 13). An image you name
  yourself must have an arm64 build. An amd64-only image will not start there.
- **No Docker inside** on a GB10.
- **Memory is unified.** `nvidia-smi` shows GPU memory as `N/A`; GPU work draws on the machine's
  128 GB, the same memory CPU work uses.

Every other office box, and any box that does not name the GB10, runs on the x86 machines.

**AMD GPU box (office).** One AMD Radeon 8060S (Ryzen AI Max+ "Strix Halo", gfx1151) on the GMK machine, with a
96 GB GPU pool (the machine's memory is shared by CPU and GPU). Pick the card **AMD Radeon 8060S Graphics**. The default image is
ROCm PyTorch (`rocm/pytorch`, PyTorch 2.12 on ROCm 7.14); PyTorch uses it through the usual `torch.cuda` calls
(`torch.cuda.get_device_name(0)` prints the card). An image you name yourself needs a ROCm build that supports
gfx1151. No Docker inside on it. Low-use stopping works as for the other dedicated cards.

**AMD 395 lab (site `amd`).** Three Ryzen AI Max+ 395 machines (`amd-205`, `amd-206`, `amd-201`), each with one
Radeon 8060S (gfx1151) and 124 GB of memory shared by CPU and GPU. Pick the site **amd** and the card
**AMD Radeon 8060S Graphics**; any signed-in user may rent one. It is a **GPU-only** site (no CPU sandboxes). Reach it with
`ssh -t -p 8443 gw@lum.id 'ctl enter NAME'`, or the API at `https://lum.id/sbx/amd/api`.

- **You get the whole machine**: a 96 GB GPU pool, about 20 GiB of CPU memory (the GPU's memory is not counted against it,
  but the two share the same RAM), 30 cores. Fill the GPU and the CPU side has less.
- **Default image: ROCm PyTorch 2.13** (ROCm 10.1, Python 3.12). `torch.cuda.is_available()` is true and
  `torch.cuda.get_device_name(0)` prints the card. vLLM is **not** installed. An image you name must be amd64 with
  ROCm support for gfx1151, and the lab can only pull what is already on its boxes.
- **Measured** in a sandbox: about 29–34 TFLOPS in bf16 matmul (28–30 sustained over three minutes), 70–75 °C, 85–110 W.
- **Home**: 50 GiB, kept when you delete the box. It lives on the machine where you first created one, so your next sandbox lands there.
  `/scratch` is the machine's disk without a quota.
- **A FlowMesh job on that machine stops** while your sandbox runs (a sandbox wins); run the job again when you delete it.
- **Only port 443 leaves the lab.** No Docker Hub, no `huggingface.co` (downloads go through `hf-mirror.com`), no public ports,
  no saved images, no Docker inside.

So "5 GPUs free on home" and "at most 1 per sandbox" are both true. The form
only offers what the site can actually place; asking for more is refused with
the reason rather than accepted and left queued forever.

**Each GPU is rented on its own.** A card is offered only when nothing is using
it — including work started outside Studio, which the scheduler cannot see. A
machine with one card busy still rents you its idle one; a card someone else is
using is never handed to you. If a card goes busy in the moment between the list
and your create, the create is refused with *"GPU usage just changed — try again
in a minute"* rather than risking it.

Need more GPUs than one machine has? That is a **FlowMesh job**, not a shell —
multi-node work needs a scheduler, not an SSH session.

`nvidia-smi` inside the sandbox shows exactly the GPU you were given.

### Dedicated or shared

The form asks one question once you pick a GPU: **Dedicated?**

| | Dedicated (ticked) | Shared (unticked) |
|---|---|---|
| what you get | whole card(s), yours alone | a piece of one card |
| office | any card, whole | a **~8 GB share**: RTX 5080 → 2 per card, RTX 5090 → 4, RTX 6000 Ada → 6 (GB10: whole only) |
| nus | whole H100 / H200 | an H100 **MIG slice** (24 GB) |
| low GPU use | **stopped** if GPU use averages **under 10% over an hour** | never stopped for low use |
| lifetime | 24 h max | 24 h max |

**Only dedicated cards are stopped for low use**, and only by GPU use — an open terminal does not
keep a whole card. Each dedicated sandbox shows its last-hour GPU use under its state, and, while it
is under the line, the time it will be stopped. Nothing is stopped on missing data: the hour has to
be at least 80% measured. If your work is bursty, use a share or a slice.

A **share** has its own memory, capped by the driver (a 5080 share sees 8 GB and is refused past it),
and shares its card's compute with the other shares on it. A **MIG slice** is hardware-isolated: its
own memory and its own compute. Neither can be combined into a bigger GPU — two slices are two devices.

Who has which card, and what is free, is on **Research Fleet → GPUs** — every site, for everyone.

---

## 5. Data — query it, do not copy it

### Attach a store (or several)

Tick them under **Data** at create. Each **attaches** a live store by injecting
one environment variable. Nothing is mounted, nothing is copied, and attaching
several is normal — they are different warehouses, not one setting.

| Tick | You get | Holds | Auth |
|---|---|---|---|
| **Lumid Data** | `LUMID_DATA_URL` | reference, macro, events, regulatory, provenance, `robotics_demo`, `ukb_demo` | **your own PAT** |
| **FinData** | `FINDATA_URL` | market, news, `prediction_markets`, ownership, fundamentals, estimates, raw | none — anon-read |
| **LQT** | `LQT_DATA_URL` | LQT mailbox: strategies, results, telemetry, venue health | none — anon-read |

**These are different stores, and picking the wrong one is the single most common
confusion here.** `prediction_markets` lives in **FinData**, not Lumid Data —
a query copied from the Studio SQL console into a Lumid-Data-only sandbox answers
`relation … does not exist [42P01]`, which reads like a broken mount and is not.
When in doubt, ask the store itself: `curl "$FINDATA_URL/catalog/schemas"`.

```bash
# FinData — no token needed, answers from every site
curl "$FINDATA_URL/catalog/schemas"

# Lumid Data — your own token
export LUMID_PAT=…       # Account → Tokens, scope: lumid:read
curl -H "Authorization: Bearer $LUMID_PAT" "$LUMID_DATA_URL/catalog/schemas"

echo '{"sql":"SELECT * FROM reference.active_symbols LIMIT 20"}' > q.json
curl -X POST "$LUMID_DATA_URL/retrieve" \
     -H "Authorization: Bearer $LUMID_PAT" \
     -H "Content-Type: application/json" -d @q.json
```

`/retrieve` returns a `materialized_uri` (jsonl) plus `rowcount` and lineage —
**not rows inline**. Fetch that blob for the data.

**Push the work into the SQL.** Filter, aggregate and `LIMIT` server-side. A
`SELECT *` materialises the whole table into a blob, which is precisely the copy
you were avoiding. A three-row query moves about 500 bytes; the table never
leaves the server.

**Attribution differs, and it is worth knowing which you are using.** Lumid Data
takes your own PAT, so every query is attributable to you. FinData and LQT come
through anon-read gateways that supply a shared service credential: convenient,
no token to manage, and **not** traceable to you. Reach for Lumid Data when that
matters.

Run `sbx data` inside the sandbox for the same recipe without leaving the shell.

### Datasets — `/datasets`

For **files**: corpora, checkpoints, extracts — anything that is a directory
rather than a query. It is mounted **read-only in every sandbox at that site**,
so there is nothing to attach or select; it is simply there.

```bash
ls /datasets          # what this site has
du -sh /datasets/*    # how big
```

**To publish one**, use **Datasets** on the Sandboxes tab: name it, then add
files. It appears in every sandbox on that site immediately — no restart, no
re-create, and no NAS access needed. You may delete or add to anything you
published; datasets an operator published show as read-only to you.

Limits: **10 GB** a file, **no size limit per dataset**, **10 datasets** each — the same on every cluster. For
a bulk corpus, `scp` to the NAS instead — the browser path goes through a single
pod.

**Still read-only inside the sandbox, deliberately.** One careless `rm` in one
sandbox must not be able to destroy a corpus everyone else depends on, so writes
go through Studio rather than through the mount. If you need to write, copy what
you need into your own `/home/<you>` first.

**Per site, not replicated.** `/datasets` on office is a different directory
from `/datasets` on home; publishing to one does not publish to the other.

**Not a model store.** Shared model weights have their own place: `/models` in a NUS
sandbox, and `/mnt/models` on the machines you log into directly (§6, and
[Where your files live](/studio/docs/storage)).

### Datasets vs attached sources — which do you want?

|  | `/datasets` | attached source (§ Data picker) |
|---|---|---|
| holds | files and directories | a live query endpoint |
| how you get it | already mounted, read-only; publish in Studio | tick it at create; injects env |
| copies data? | the files are *stored* there | **no** — query runs server-side |
| good for | corpora, checkpoints, extracts | FinData, Lumid Data, LQT |

Rule of thumb: **if it is a table, query it; if it is a directory, mount it.**
Do not copy a warehouse into `/datasets` to "have it locally" — it is stale the
moment it lands and loses the lineage `/retrieve` gives you for free.

### Other stores

`/studio/data-warehouse` has **Catalog** to browse and **Query** to run SQL with
no setup. For `psql`, DBeaver or pandas under your own warehouse role, mint a
credential at **Account → FinData SQL**.

---

## 6. Where your files are — every path, per site

**Your home directory survives a delete.** The container does not.

| Path inside a sandbox | home | office | NUS |
|---|---|---|---|
| `/home/<you>` — keep your work here | network storage (n5-max), survives delete | network storage (luyao4's SSD), survives delete | 100 GiB on the storage array, survives delete — **or, if you also have a login on the machine, your raw machine home**, with the sandbox home inside it at `~/sandbox-home` (§11) |
| `/scratch` — fast, temporary; **deleted after 30 days with no box of yours on that machine** | the machine's local disk, 50 GiB per person | the machine's local disk, 50 GiB per person | the machine's local NVMe, 200 GiB per person |
| `/mnt/datasets` — the cluster's big data store, read-only | n5-max `tank/datasets` | QNAP NAS | storage-head `/data/data` |
| `/mnt/models` — shared model weights (Hugging Face cache layout), read-only | n5-max `tank/models` | QNAP NAS (luyao4: its local model cache) | storage-head `/data/huggingface` |
| `/mnt/images` — image tarballs, disk/VM images, read-only | n5-max `tank/images` | QNAP NAS | storage-head `/data/images` |
| `HF_ENDPOINT` — Hugging Face downloads go through the site mirror | `http://192.168.7.155:31890` | `http://192.168.6.204:31890` | `http://10.10.40.2:31890` |
| `/datasets` — files published from the Sandboxes page, read-only | yes | yes | — |
| `/models` — the models NUS serves (DeepSeek V4.1 Flash, Qwen3 embeddings), read-only | — | — | yes |
| `$HOME` = `/root` | **gone on delete** | **gone on delete** | **gone on delete** |

`/scratch` belongs to **one machine and one username**: your next sandbox may land on another
machine and start with an empty `/scratch`, and after a username change it starts empty under
the new name (the old folder stays on that machine — ask Yao to move it across).

**Same paths as a machine login, on every cluster.** `/mnt/datasets`, `/mnt/models` and `/mnt/images`
are the cluster's shared stores — the very same folders you see when you SSH straight into a machine — and
every sandbox at every site has them at those paths, so code that reads `/mnt/datasets/...` runs unchanged
in a box, on a login and on another cluster. **In a sandbox your own folders `/mnt/datasets/<you>` and `/mnt/images/<you>` are writable** — and at home and
NUS `/mnt/models/<you>` too (the sandbox creates them the first time) — and everything else stays read-only: the top,
`shared/` (curated by admins), other people's folders ([Your folder and shared/](/studio/docs/storage#your-folder-and-shared)).
From a **machine login** the tops are writable as well (anyone can add a folder; only its owner can delete it). A
**Docker-inside box** writes your own folders too, at every site, and what it writes belongs to the folder's owner,
just like from a normal box. The very first Docker box after your folder is created can take about half a minute
longer to start. Files published on the Sandboxes page appear at `/datasets`. A box started before 2026-11-30 gets them when it is
re-created. Models already in `/mnt/models` load without a download — point `HF_HUB_CACHE=/mnt/models/hub`
at it; anything else downloads once per site through the mirror (`HF_ENDPOINT` is set in every box).

**SSH drops you in `/` with `HOME=/root`.** Work where you land and you lose it.
`cd /home/<you>` first — this is the single most common way to lose work here.

Homes are **per site**: your home on office is a different directory from your
home on home. They are not replicated, deliberately — live multi-writer sync of
ordinary dev files is a much larger problem than it looks.

**`/scratch` is the machine's local disk** — fast, for build output, temporary data and
caches. It is capped at **50 GiB per person per machine** at home and the office and **200 GiB**
at NUS (writes stop at the limit; delete files to continue). **Deleted after 30 days unused:** a `/scratch` folder with no box of yours on that machine for 30 days (and nothing in it changed in that time) is removed by a daily sweep — the clock started on 2026-11-30 for every existing folder. Never backed up — copy
what you want to keep to `/home/<you>`. Where every kind of file belongs, across sandboxes, bare-metal
logins and FlowMesh sessions: [Where your files live](/studio/docs/storage).

### Docker inside a sandbox

> **Sandbox-service boxes:** Docker runs in a CPU sandbox on the on-prem hosts (Firecracker, the default), installed by
> you as root, with `--network host` only. Steps: [runmesh.ai/docs/sandboxes#docker](https://runmesh.ai/docs/sandboxes#docker).
>
> The rest of this section is **for site boxes that already have Docker**. Home, office and NUS make no new ones; GB10
> and AMD never had it.

A box made with **Docker inside** (API: `"docker": true`) runs its
own Docker daemon — `docker run`, `docker build`, `docker compose`, published ports — without
root on the machine and without `--privileged` (it is an unprivileged system container, via
sysbox). Available on home, office and NUS.

- **CPU only at home and office** — asking for a GPU with Docker there is refused (`400`). At NUS, see
  *GPU Docker box* below.
- **Fixed image**: Python 3.11 with Docker CE, Buildx and Compose; the image field is ignored.
- **Needs a sandbox home** (the network volume), not a linked host home. Inside the box, files in
  that home show as owned by `nobody` — expected (the box runs in its own user namespace); you can
  still read and write them.
- **It shares the sandbox's CPU and memory.** Images, containers and build cache count against a
  **50 GiB** box disk; `docker system prune` frees it. At NUS they live in your Docker cache instead (below).

**GPU Docker box (NUS).** Choose **Whole GPU** and tick **Docker inside** (API: `"docker": true, "gpu": 1`). The box
gets one H100 cut into MIG slices — 3 × 2g.24gb + 1 × 1g.24gb — and its Docker gives one slice to each container:

```bash
cat /etc/motd.gpu                                        # the slices this box holds: nvidia.com/gpu=0 … 3
docker run --rm --device nvidia.com/gpu=0 ubuntu:24.04 nvidia-smi -L     # this container sees slice 0 only
docker run -d --device nvidia.com/gpu=1 my-trainer                       # a second job on slice 1, isolated
docker run --rm --device nvidia.com/gpu=all ubuntu:24.04 nvidia-smi -L   # all four
```

Each slice has its own memory and compute (MIG, enforced by the hardware); a container that names no slice sees
no GPU. If no card's slices are free, an idle whole card is cut for you first (about a minute). A GPU Docker box is
not stopped for low use; it ends with its lifetime (24 h max).

**Docker cache and mirror (NUS).** At NUS a Docker box (CPU or GPU) does not start from an empty image store:

- **Your Docker cache.** The box's `/var/lib/docker` — images, containers, volumes and build cache — is kept on the
  machine it ran on (s0 or h0) after you delete the box, so the next Docker box there starts warm. **300 GB per
  person per machine**; a cache nobody used for **30 days** is deleted. A new Docker box prefers the machine where
  your cache is, but is not forced there.
- **One box at a time.** Two Docker daemons cannot share one store, so only one of your boxes uses the cache. A second
  Docker box started meanwhile gets an empty store and says so when you create it.
- **See or clear it:** **Docker cache** on the Sandboxes page (sizes update every 10 min), or
  `GET /sbx/nus/api/docker-cache` and `DELETE /sbx/nus/api/docker-cache/<machine>`. Clearing is refused while a box
  uses the cache. Inside a box, `docker system prune -a` frees space as usual.
- **Mirror.** Pulls from **Docker Hub, nvcr.io, ghcr.io and quay.io** go through the NUS mirror: a base image anyone
  at NUS pulled before (CUDA, PyTorch, NGC containers) comes over the local network in seconds; a new one is fetched
  from the internet once. Nothing changes in your commands — `docker pull nvidia/cuda:12.4.1-devel-ubuntu22.04` just
  works. If the mirror is down, Docker falls back to the real registry. An image that brings its own
  `/etc/docker/daemon.json` keeps it, and then pulls directly.

---

## 7. Failure modes worth recognising

| what you see | what it means |
|---|---|
| `Permission denied (publickey)` | No SSH key on your account. §1. |
| `no sandboxes yet — create one` | Exactly that; not an error. |
| sandbox stuck `Queued` | Waiting for a GPU. The row says what for. |
| sandbox `Pending` for minutes | Its node is pulling the image for the first time. The site defaults (`python:3.11`, the PyTorch runtime, `ubuntu:22.04`) are kept cached on every node and start in seconds; a custom or `-devel` image pulls on first use. |
| `ssh` landed in a different box than you expected | No `NAME` means your **newest running** sandbox. `sbx ls` (NUS: `ctl ls`) lists yours; `sbx enter NAME` (NUS: `ctl enter NAME`) picks one. |
| `relation … does not exist [42P01]` | Right SQL, wrong store — check `catalog/schemas` from inside the sandbox. |
| image pulls forever | A private Harbor project **on a site without per-user credentials** (office today). Works on home; see §8. |
| `scp: Connection closed` | The image ships no `sftp-server`, which default scp needs. Use `scp -O`, or an image that has one. |
| your files vanished | You worked in `$HOME` (`/root`), not `/home/<you>`. §6. |

---

## 8. Your own image — `harbor.lum.id`

The image list is a shortlist, not an allowlist. `custom…` takes any reference,
including our own registry:

```
harbor.lum.id/<project>/<name>:<tag>
```

**The same reference works at every site.** Each node rewrites that name to
whichever registry is closest to it — Harbor itself at home, the replica at office
or NUS — so a pod spec stays portable and you never write a site-specific address.

### Pushing

Harbor authenticates against lum.id, so there is no separate account to request.

```bash
# 1. Sign in at https://harbor.lum.id with your lum.id account.
# 2. Profile menu → User Profile → copy the CLI secret.
#    (OIDC accounts cannot use a password for docker login — this is the substitute.)
docker login harbor.lum.id -u <you> -p <cli-secret>

# 3. amd64, because the sandbox pool is amd64.
docker build --platform=linux/amd64 -t harbor.lum.id/<project>/<name>:v1 .
docker push harbor.lum.id/<project>/<name>:v1
```

### Two things that make a pull fail

Both surface as `ImagePullBackOff` minutes later, where neither cause is visible:

- **Private projects work on `home`, not yet on `office`.** Home mints you a
  Harbor robot on your first sandbox and attaches it as a pull credential, so
  `harbor.lum.id/sbx-<you>/…` pulls fine there. Office has no such credential yet
  — a private project simply fails, identically to a tag that does not exist — so
  use a public project for office, or push to home.
- **Wrong architecture.** A wrong-arch image is a *valid* manifest that fails at
  exec, with a message that reads like a truncated download. Build
  `--platform=linux/amd64`, or push a manifest list.

---

## 9. Publish a port

A sandbox can expose up to **2** services on a real public TCP port — a web app,
a notebook, a database, anything. Fill in the container ports under **Ports** at
create; the site assigns the public ones and the row shows what you got.

```
Ports  [8888] [6006]        →  lum.id:31501 → 8888
                               lum.id:31502 → 6006
```

**One pool for every site** (since 2026-11-29): 48 ports — 31501-31516, 31523-31538 and 31560-31575 — shared by
home, office and NUS. Any site can get any free number; `lum.id:<port>` is routed to whichever site holds it. Port 22
is refused (SSH already works through the gateway).

**HTTPS** (since 2026-11-29): every pool port is also served at **`https://<port>.sbx.lum.id/`** — e.g.
`https://31501.sbx.lum.id/` for the notebook above. Use it for web apps and notebooks: browsers trust it (a real
certificate), WebSockets and 1 GB uploads work, and connections may stay open up to an hour. Your service still
speaks plain HTTP inside the box; TLS ends at lum.id's edge. Your **lum.id login is never forwarded** to the box,
and cookies your service sets stay on its own `<port>.sbx.lum.id` address. `lum.id:<port>` keeps working and is
the only way to a service that is not HTTP (a database, your own sshd).

**The pool is shared across the site, not per user.** Sixteen ports means eight
sandboxes publishing two each, fleet-wide. Each one costs a load-balancer
frontend against a hard cap of 100, which is why it is a fixed pool — a full
pool is refused, with the free count, rather than queued. The form shows
free/total before you choose. Deleting the sandbox releases its ports.

Anything listening on that port inside the sandbox is then reachable from the
internet, **with no authentication in front of it**. Do not publish something
you would not put on a public IP.

---

## 10. Save a sandbox as an image

Installed a pile of packages and want them next time? Save the sandbox to your
own Harbor project and launch from it later.

```
Save → name it → harbor.lum.id/sbx-<you>/<name>:<tag>
```

It commits the running container and pushes it, so everything you installed —
and anything outside `/home/<you>` that would otherwise be lost — comes back.

- **20 GB limit**, checked *before* the push, so an over-sized save fails fast
  rather than after a long transfer.
- The image lands in **your own project**, private, reachable by your sandboxes
  on `home`. Nobody else can push to it.
- `home` only today. Office does not have it yet.

Your home directory is untouched by this — it already survives a delete. Saving
is for everything *else*: installed packages, system config, built artifacts
outside `/home`.

---

## 11. NUS — the H100 site (admin+)

A third site on the NUS campus InfiniBand segment. **Admin+ only**: the site is gated at the edge
and the GPU quota for other users is zero.

> **No new boxes here since 2026-12-22.** `POST /sbx/nus/api/sandboxes` and `ctl new nus/NAME` answer `410` / a
> pointer to the sandbox service (see the note at the top and §12, *Rent*). This section is for boxes that already
> run here; you can still enter, extend and delete them.

| | |
|---|---|
| **GPUs** | 2 × **H100 NVL 94 GB** in one machine (`h0`). Each card is rented on its own — one box can hold 1 or both, and two boxes can share the machine. **Changed 2026-10-27:** s0's 4 × H200 are no longer rentable — they serve `deepseek-v4.1-flash` for `lum.id/llm` — and h0's H100s, which used to serve, took their place. |
| **Only empty cards** | A card is only offered when *nothing* is using it (read from the device itself, not just Kubernetes); a card held by anything else shows `busy outside Kubernetes` and is skipped. |
| **Multi-GPU** | A 2-card box gets both H100s of one machine. Their interconnect has not been benchmarked for sandboxes yet — measure NCCL bandwidth before relying on tensor-parallel scaling. |
| **CPUs** | CPU sandboxes (1 / 2 / 4 / 8 cores) land on `h0` (s0 is reserved for serving since 2026-10-27). A CPU box cannot see the GPUs. |
| **Account** | **Automatic, and you can pick the name.** Before your first sandbox, choose your NUS user name in the create dialog (or `POST /sbx/nus/api/username {"name": "ada"}`). It is fixed once set. If you don't choose, you get one derived from your email (e.g. `alice@x.com` → `alice`, with a short suffix if taken). No name can be one of the campus logins on s0/h0. `GET /sbx/nus/api/username` shows your name and what you can still change. **Already have a login on s0/h0?** Use it instead: in the dialog, **Already have a login…? Use it instead** (or `POST /sbx/nus/api/username/claim {"name": "<login>"}`) gives you a one-line command. Run it on s0 or h0 while logged in as that login, then press **Verify** (`POST …/claim/verify`). |
| **Home** | `/home/<you>` — 100 GiB on the NUS storage array, survives delete like everywhere else. **If your account is linked to an s0/h0 login** (claimed, or mapped by an operator), your box uses your **real host `/home`** instead: the one you see when you SSH to that host — and your 100 GiB sandbox home is mounted inside it at **`~/sandbox-home`** (since 2026-11-29), so both are in one box. s0 and h0 have *different* homes; boxes now run on h0, so this means your **h0** login's home (`"host": "h0"`, dialog: **Home**; SSH: `ctl new NAME --host h0`). An s0-home box (`--host s0`) is no longer schedulable. Such a box runs on that host **as your own login**, not root: no `apt install`, same as your normal login there. `"home": "volume"` (or `--home volume`) gives you the 100 GiB volume instead. |
| **Models** | `/models` — the shared model store, **read-only**, mounted in every box. Load weights from here instead of downloading them again. |
| **Scratch** | `/scratch` — fast local NVMe on the machine the box runs on, per user, capped at 200 GiB per person (writes are refused above it), *not* backed up. It stays on that machine after a delete — **until 30 days pass with no box of yours on that machine, then it is deleted**; a box on another machine starts with an empty one. |
| **Images** | `harbor.lum.id/…` references work unchanged; the site pulls them from its own replica. NUS also has its own registry, **`registry.lum.id`** — see below. |
| **Limits** | Up to 4 whole GPUs in one box and 8 sandboxes per admin; 48h for a CPU box, 24h with a GPU. Whole H100/H200 cards need a Studio session or a token with scope `*`. |

**Getting a shell — `ssh -p 8443 gw@lum.id`.** (8443 is the only NUS port: the old `-p 31222` and `-p 2222` were retired on 2026-12-16, and 8443 works from the NUS campus network.) Same key rules as the other sites (§1): your lum.id
key, pushed to NUS with `POST /sbx/nus/api/keys/sync`. NUS is for admin+ accounts. The same
`ctl` commands as at every site, with the site written out:

```
ctl ls                              your boxes (every site; NUS rows are the ones with SITE nus)
ctl enter nus/NAME                  shell into one
ctl rm nus/NAME                     delete one
ctl logs nus/NAME                   its output
ctl quota nus                       what you are using
```

Anything that is not `ctl …` runs in your **default** box if you have one, otherwise in your
**newest running** box. `ssh -p 8443 gw@lum.id '<command>'`, `scp -O -P 8443` and
`rsync -e 'ssh -p 8443'` work as on the other sites (NUS has no sftp: use `scp -O` or `rsync`). To use a box other than
the default, name it: `ssh -t -p 8443 gw@lum.id 'ctl enter NAME'` (`ctl ls` lists yours). Plain `ssh`, `scp` and
`rsync` cannot take a name.

```bash
ssh -t -p 8443 gw@lum.id 'ctl enter nus/train'      # -t: an interactive shell needs a TTY
T=…            # an admin session token or an admin PAT with scope '*'
curl -s -H "Authorization: Bearer $T" https://lum.id/sbx/nus/api/sandboxes | jq '.create, .sandboxes'
```

**NUS's own registry — `registry.lum.id`.** Images pushed here live on the NUS storage array, so a
multi-GB image does not cross the WAN when a box starts. Push rights are per user and granted by an
operator (not automatic yet): they give you a password for your NUS user name, and you can push to
`registry.lum.id/<your-nus-user>/…` only. Every request needs the login — there is no anonymous
access from the internet.

```bash
docker login registry.lum.id -u <your-nus-user>                  # the password the operator gave you
docker build --platform linux/amd64 -t registry.lum.id/<your-nus-user>/train:v1 .
docker push registry.lum.id/<your-nus-user>/train:v1
```

`401` on `docker login` means the user name or password is wrong; `403` on push means you are
pushing outside `<your-nus-user>/` (or have not been granted push rights).

---

## 12. API — rent, query, stop and operate

Everything in this guide is plain HTTP against `sandbox-control`, the service behind the
page. Use it from a script, a notebook, CI, or an agent.

### Base URL per site

| site | base | who |
|---|---|---|
| **home** | `https://lum.id/sbx/api` | any signed-in user |
| **office** | `https://lum.id/sbx/office/api` | any signed-in user |
| **amd** | `https://lum.id/sbx/amd/api` | any signed-in user |
| **nus** | `https://lum.id/sbx/nus/api` | admin+ (§11) |

Note the shape: home is `/sbx/api`, **not** `/sbx/home/api` — that path does not
exist and answers 404.

### Token

A lum.id personal access token (**Account → Tokens**) in `Authorization: Bearer`.

- **Reading** — listing your sandboxes, quota, datasets — works with **any** active token.
- **Renting and stopping** needs the scope **Sandboxes — create and delete**
  (`sandbox:sandboxes:write`). Any user can mint it. Without it a create or delete
  answers `403 "this personal access token is read-only here …"` — the token is
  fine, it just was not minted for writing.

```bash
export LUMID_PAT=lm_pat_…            # with sandbox:sandboxes:write
SBX=https://lum.id/sbx/api           # home; office: https://lum.id/sbx/office/api
H="Authorization: Bearer $LUMID_PAT"
```

A revoked token keeps working for up to **60 seconds** — the service caches each
token's answer for a minute.

### Query — what is there, and what can I rent

```bash
curl -s -H "$H" $SBX/whoami          # {"email", "user", "admin"}
curl -s -H "$H" $SBX/sandboxes | jq
```

`GET /sandboxes` returns your rows **and** everything you need to decide what to
create — so a script never hardcodes a site's hardware:

| field | what it tells you |
|---|---|
| `sandboxes[]` | your sandboxes: `name`, `phase` (`Running`, `Pending`, `Queued`, `Terminating`, …), `node`, `image`, `gpu`, `expires_at` (epoch seconds), `created`; a queued GPU row also has `waiting_for` |
| `cpu.sizes` | the core counts a CPU sandbox may have here (`[1, 2, 4, 8]`) |
| `gpu.products[]` | each card: `product`, `max_per_sandbox`, `memory_gb`, `rentable_now`, `free_now`, `busy_reason` |
| `images` | the site's image shortlist and its CPU / GPU defaults |
| `data_sources`, `datasets` | what you can attach (§5) |
| `create` | whether this site still makes boxes here: `frozen`, `use` (where to go instead), `end_at`, `exempt_products` |
| `ports` | the public-port pool: `enabled`, `pool_size`, `free` (§9) |

`GET /quota` shows your namespace's `used` and `hard` limits.

### Rent

**Which sites still take a create.** `POST /sandboxes` works at **amd**, and at **office** for a
whole GB10 (`"gpu":1,"gpu_product":"NVIDIA GB10"`). Everywhere else it answers:

```json
{"detail": "New SSH boxes are no longer made at …", "code": "retired",
 "use": "https://lum.id/studio/research-fleet/sandboxes"}
```

with status **`410`**. Do not retry it. To check first, read `create` in `GET /sandboxes`:
`{"frozen": true, "use": …, "end_at": …, "exempt_products": […]}`. When `frozen` is `true`, only a
card listed in `exempt_products` can be created there.

**The replacement** is the sandbox service. It has its own API and key (`bk_live_…`, from
runmesh.ai → Console → Keys), not your lum.id token:

```bash
pip install e2b
export E2B_DOMAIN=sbx.runmesh.ai E2B_API_KEY=bk_live_…
python -c 'from e2b import Sandbox; s = Sandbox.create(timeout=600); print(s.commands.run("uname -a").stdout); s.kill()'
```

Sizes, GPUs, prices and lifetimes: [runmesh.ai/docs/sandboxes](https://runmesh.ai/docs/sandboxes).

**Where the old create is still open:**

```bash
# office: a whole GB10, 8 hours
curl -s -X POST -H "$H" -H 'content-type: application/json' https://lum.id/sbx/office/api/sandboxes \
  -d '{"name":"train","gpu":1,"gpu_product":"NVIDIA GB10","ttl_hours":8}'
```

| field | default | notes |
|---|---|---|
| `name` | `dev` | lowercase letter first, then letters, digits, `-`; up to 20 |
| `cpu` | `2` | CPU sandbox: one of `cpu.sizes` |
| `memory_gi` | `8` | the page sends 4 × cores |
| `gpu` | `0` | at most the card's `max_per_sandbox` |
| `gpu_product` | any | a `gpu.products[].product`; omit for "any card I may have" |
| `gpu_slice` | — | SHARED instead of whole cards: a `gpu.slices[].slice` (MIG slice or KAI share); replaces `gpu`/`gpu_product` |
| `image` | site default | any reference, including `harbor.lum.id/…` (§8) |
| `ttl_hours` | `8` | max 24 |
| `data_sources` | `[]` | ids from `data_sources` |
| `ports` | `[]` | container ports to publish (§9) |

Answer: `200 {"name", "pod", "image", "gpus_free"}`. The pod then takes a few
seconds to reach `Running` — poll `GET /sandboxes` until its `phase` says so. The site's default
images are cached on every node; a custom or `-devel` image is pulled on first use, which can take
minutes for a large one.

Refusals say why, and are worth handling rather than retrying blindly:

| status | meaning |
|---|---|
| `400` | an invalid name, a CPU size not in `cpu.sizes`, or more GPUs than one machine holds |
| `403` | read-only token; or a GPU reserved for admins |
| `410` | `code: "retired"`: this site makes no new boxes of this kind; go to `use` |
| `409` | no GPU free right now (with the reason and counts), a name you already have, or you are at your sandbox limit |
| `422` | a field out of range — the body names it |

### Stop

```bash
curl -s -X DELETE -H "$H" $SBX/sandboxes/dev
# {"deleted": "dev", "home_kept": "home-<you>"}
```

The container goes; `/home/<you>` stays (§6). A sandbox you do not stop is
removed when its `ttl_hours` run out.

### Operate — run things inside it

Commands run over the **SSH front door** (§3), with the key on your account (§1) — not
over HTTP:

```bash
ssh -p 8443 gw@lum.id 'nvidia-smi; cd /home/$USER && python train.py'   # your newest running sandbox
ssh -p 8443 gw@lum.id 'ctl ls'                                           # list yours, every site
ssh -p 8443 gw@lum.id 'ctl logs dev'                                     # its output (NAME as `ctl ls` prints it)
scp -O -P 8443 data.csv gw@lum.id:/home/<you>/
```

A one-shot command runs in your **newest running sandbox**. With running sandboxes at more than one site the front door
refuses and lists them rather than guess; inside one site, with two sandboxes up, it is the newer one, so when scripting against
an older one delete the newer one first or use `ctl enter NAME` (§3).

After adding a key through the API rather than the page, push it to the gateway:

```bash
curl -s -X POST -H "$H" $SBX/keys/sync     # {"keys_authorized": N}
```

### Save, datasets

| call | does |
|---|---|
| `POST /sandboxes/{name}/save` `{"image":"myenv","tag":"v1"}` | commit the sandbox to `harbor.lum.id/sbx-<you>/myenv:v1` (§10, home) |
| `GET /sandboxes/{name}/save` | that save's progress |
| `GET /datasets` | datasets at this site |
| `POST /datasets` `{"name": …, "note": …}` | create one you own |
| `PUT /datasets/{name}/files/{path}` | upload a file (request body = the file) |
| `DELETE /datasets/{name}/files/{path}`, `DELETE /datasets/{name}` | remove a file / the dataset |

### The fleet itself

Which machines and workers exist, per site, for any signed-in token:

```bash
curl -s -H "$H" https://lum.id/fm/home/api/v1/nodes
curl -s -H "$H" https://lum.id/fm/office/api/v1/workers
```

Reading other people's jobs is not part of this; a token sees its own.

Interactive reference: **`https://lum.id/sbx/api/docs`** (home). The OpenAPI schema itself is at
`https://lum.id/sbx/api/openapi.json` — for office, `https://lum.id/sbx/office/api/openapi.json`,
with your token.

---

## Limits

Per user, per site: **2 sandboxes** (3 at home; 8 per admin at NUS), up to **48h** for a CPU sandbox and **24h** with a GPU,
**1 GPU** per sandbox (office admins: 2), CPU sandboxes of **1 / 2 / 4 / 8** cores,
**2 public ports** per sandbox, **20 GB** per saved image, **50 GiB** of local disk
(`/scratch`) per person per machine at home and the office, and **200 GB** at NUS (storage-head today;
s0 and h0 once their disks are remounted with quotas). A **dedicated** GPU is stopped after an hour
averaging under 10% GPU use (§4).

The port pool is **one pool shared by every site** (home, office and NUS), not per user — 48 ports, so
24 sandboxes can publish 2 each at any one time. Every published port costs a
load-balancer frontend against a hard cap of 100, which is why it is a pool and why a
full one is refused rather than queued. The home directory has no enforced quota today — the PVC size is a
label, not a ceiling — so be considerate: one user filling the array takes down
everyone's home at that site.
