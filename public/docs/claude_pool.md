# Claude Account Pool — `lum.id/claude` (Admin+)

> ## The pooled Claude models are **admin+ only**
>
> **If your role is `user`, this page is not your path — use
> `deepseek-v4.1-flash`, and it is unlimited.** No token budget, no 4h/7d window,
> no waiting for an account slot: the model runs on NUS SoC's GPU gateway, with our
> office GX10 cluster behind it, and is configured `dailyBudgetTokens: -1`. The
> practical limits are a 120/min per-user rate limit and GPU concurrency, not a quota.
>
> **If you are a researcher, you can stop after [Quick start](#quick-start).**
> Set `ANTHROPIC_MODEL=deepseek-v4.1-flash` and you are done. Everything below
> about pooled accounts, per-user quota, homing and contributing accounts is
> the **operator** path — Sonnet/Haiku/Opus need `admin`, Fable needs
> `super_admin` (or a pool with Fable enabled).
>
> Admin+ only:
> [Your personal pool quota](#your-personal-pool-quota) ·
> [Contributing your account to the pool](#contributing-your-account-to-the-pool)

Run your own Claude Code through the org's pooled accounts, or on the
non-Anthropic models our LLM gateway serves. The proxy authenticates you with a lum.id PAT, then
routes every request to the pool or the fleet.

> **The default and recommended Claude Code model is
> `deepseek-v4.1-flash`** — it is free at the margin, open to **all roles**, and
> needs no pool quota. Pooled Claude models — **Sonnet / Haiku / Opus (admin+)**, and
> **Fable 5 (super_admin+)** — draw the org's shared Anthropic pool
> quota and are reserved for operators who need genuine Claude behaviour. Set
> `ANTHROPIC_MODEL=deepseek-v4.1-flash` (see [Quick start](#quick-start)) and a
> fresh session lands on the native model by default.

---

## No terminal? Use the Studio chatbox

The [Studio chatbox](/studio) runs server-side — no install, no PAT setup. Its
**(Code)** models run **real Claude Code sessions**; pick one from the model picker:

| Model | Who | Backed by |
|---|---|---|
| DeepSeek-V4.1-Flash (Chat) | everyone | NUS SoC GPU gateway, office GX10s behind it — **default**, no pool quota |
| DeepSeek-V4.1-Flash (Code) | admin+ | Same model in the Claude Code harness — no pool quota |
| Qwen3.8-27B (Chat / Code) | everyone | NUS SoC GPU gateway — no pool quota |
| Qwen3.8 Flash-Next (Chat / Code) | everyone | NUS SoC GPU gateway — no pool quota |
| Claude Sonnet (Code) | admin+ | Account pool (your 4h/7d quota) |
| Claude Opus (Code) | admin+ | Account pool (plus a separate Opus cap for `admin`) |
| Claude Fable 5 (Code) | super_admin, or a pool with Fable enabled | Account pool |

Other non-Anthropic vendor models (Kimi K3, GLM-5.3-Flash, any OpenRouter model) are
**disabled** — see [Non-Anthropic models](#non-anthropic-models-deepseek-and-qwen38-only).

Each turn runs the claude CLI in a sandboxed per-user workspace, and the
transcript renders the way the CLI does: reasoning blocks, tool calls in the
order they happened (with a real diff for edits and a terminal block for Bash),
and a sub-agent's own work nested under the Task that spawned it. Stop
interrupts the agent cooperatively — it finishes the tool it's on, so the turn
stays resumable instead of being killed mid-write. Each finished turn shows its
cost, duration, step count and cache hit rate. The session pill above the composer shows
the live session; reopening a chat thread resumes it. Pool-backed models show
your personal quota next to the model picker, and their sessions are recorded
on [/claude-sessions](/claude-sessions) like any pool traffic. The
DeepSeek-V4.1-Flash (Code) and Qwen (Code) entries run the same Claude Code harness
on those non-Anthropic models — free at the margin. (Like all traffic, they are subject to
the same per-user [session recording](#session-recording) toggle — see below.)

> **Ordinary (`user`) accounts run Claude Code on deepseek-v4.1-flash by default.**
> Sonnet and Haiku draw the org's shared Anthropic pool quota and now require
> **admin** — a `user` who asks for Sonnet or Haiku is served `deepseek-v4.1-flash`
> instead (no pool quota), and Opus or Fable return `403`. Use the
> DeepSeek-V4.1-Flash default for everyday work, and reach for a Claude model
> only when you need its specifically-Claude behaviour. (Opus is also admin+,
> Fable 5 is super_admin+ — unchanged.)

> The **Qwen3.6-35B** row was removed on 2026-08-21. It claimed an in-house GPU
> and availability to everyone, and neither is true any more: `SELF_HOSTED_MODELS`
> on claude-proxy defaulted to the in-house deepseek alone (today `deepseek-v4.1-flash`), so any other non-Anthropic
> id is treated as externally billed. On 2026-08-21 external non-deepseek models
> became **refused for every role**. The qwen backends themselves went with
> luyao1 on 2026-08-17.
>
> **Qwen3.8-27B added back 2026-09-01 — a different model, a different backend.**
> Not a revival of Qwen3.6-35B: `qwen3.6-27b`/`qwen3.6-35b-a3b` and `glm-5.3-flash`
> were purged fleet-wide the same day (`qwen3.6-27b` was the source of a real
> OpenRouter cost-abuse incident — 102 of 147 requests in one window, from `user`
> accounts). Qwen3.8-27B runs on luyao1's two RTX 5090s (tier 0) with two tier-1
> replicas on the home segment, `SELF_HOSTED_MODELS`
> on claude-proxy, and is open to every role — same footing as deepseek. (Since
> 2026-11-07 those on-prem copies are paused; NUS SoC's gateway serves it.) See
> [Non-Anthropic models](#non-anthropic-models-deepseek-and-qwen38-only).

**The chatbox default is DeepSeek-V4.1-Flash (Chat), served by NUS SoC's GPU gateway**
with our office GX10 cluster as the fallback, so ordinary chat costs nothing per
token and consumes no pool quota — reach for a Claude **(Code)** model when you
want a real Claude Code session (tool use, repo edits, sub-agents), and leave
everyday chat on the default. It is a reasoning model, so its thinking is
streamed as a reasoning block and kept out of the final answer. Note this is the
*free* copy, not the metered OpenRouter offload — see
[Non-Anthropic models](#non-anthropic-models-deepseek-and-qwen38-only) for why the
`deepseek/` prefix matters.

---

## Quick start

1. **Mint a PAT** at [lum.id/dashboard/tokens](/dashboard/tokens) with the
   `claude:proxy` scope.
2. **Point Claude Code at the pool (and the native model):**

```bash
export ANTHROPIC_BASE_URL=https://lum.id/claude
export ANTHROPIC_AUTH_TOKEN=lm_pat_live_...   # your claude:proxy PAT
export ANTHROPIC_MODEL=deepseek-v4.1-flash    # native default — free, no pool quota
export ANTHROPIC_SMALL_FAST_MODEL=deepseek-v4.1-flash   # small side jobs -> SoC gateway
claude
```

That's it. No new client, no re-login — this is the standard Claude Code
`ANTHROPIC_BASE_URL` override, and `ANTHROPIC_MODEL=deepseek-v4.1-flash` lands
you on the free native model by default. If you leave `ANTHROPIC_MODEL`
unset, Claude Code's own default applies — set it explicitly so every user
lands on the free native model. (You may of course set it to a Claude pool
model instead, subject to the [role table](#model-access-by-role) below.)

> **About the `[1m]` suffix.** `deepseek-v4.1-flash` is served at its full
> **1M-token (1,048,576) context window**. Claude Code appends a context-length
> marker to the model id it sends — e.g. `deepseek-v4.1-flash[1m]` for a
> long-context session. The proxy strips this `[1m]` suffix before routing, so
> the backend always sees the bare `deepseek-v4.1-flash`. You never need to type
> it, and it is never forwarded to the pool or the fleet — it is purely a client
> hint, and for this model it now matches the real window. Just set
> `ANTHROPIC_MODEL=deepseek-v4.1-flash` (without the suffix).
>
> Long context is real but not free in time: a **cold 1M-token prompt takes
> about 90 s to prefill** before the first token, and prefills of different
> long prompts queue behind each other. Decode stays fast (~100 tok/s per stream
> even at 1M context). Repeated prefixes (the same repo/session) are cached.

---

## Integrating with your existing Claude Code client

Your existing installation works as-is. Pick the integration style that fits:

### A. Permanent (settings.json)

Add the variables to `~/.claude/settings.json` — they apply to every
session without touching your shell profile:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://lum.id/claude",
    "ANTHROPIC_AUTH_TOKEN": "lm_pat_live_...",
    "ANTHROPIC_MODEL": "deepseek-v4.1-flash",
    "ANTHROPIC_SMALL_FAST_MODEL": "deepseek-v4.1-flash"
  }
}
```

To go back to your personal account, remove the keys. Your existing
`claude auth login` credentials are untouched the whole time — the env vars
simply take precedence while present. `ANTHROPIC_MODEL` sets the native
default; drop it to fall back to Claude Code's own model default.

### B. Per-shell / per-project

Export the variables only where you want pool routing — e.g. in a project's
`.envrc` (direnv), or as a shell alias:

```bash
alias claude-pool='ANTHROPIC_BASE_URL=https://lum.id/claude ANTHROPIC_AUTH_TOKEN=$LUMID_CLAUDE_PAT ANTHROPIC_MODEL=deepseek-v4.1-flash ANTHROPIC_SMALL_FAST_MODEL=deepseek-v4.1-flash claude'
```

Then `claude-pool` uses the pool + native model while plain `claude` stays on your
personal login.

### C. Raw API

Any Claude-Code-shaped request works with plain HTTP too. The example uses the
native model, which needs no pool quota and is open to every role:

```bash
curl https://lum.id/claude/v1/messages \
  -H "Authorization: Bearer lm_pat_live_..." \
  -H "content-type: application/json" \
  -H "anthropic-version: 2023-06-01" \
  -d '{"model":"deepseek-v4.1-flash","max_tokens":1024,"messages":[{"role":"user","content":"hi"}]}'
```

(For a pooled Claude model, swap the model id for e.g. `claude-sonnet-5` — that
requests the shared Anthropic quota and requires `admin`+.)

---

## Model selection

Model choice is entirely yours and passes through untouched:

```bash
claude --model deepseek-v4.1-flash   # per-invocation flag — the native default
/model                             # switch model inside a session
export ANTHROPIC_MODEL=deepseek-v4.1-flash   # env default
export ANTHROPIC_SMALL_FAST_MODEL=deepseek-v4.1-flash   # small background jobs -> SoC gateway
```

Whatever model your client requests is forwarded to the pool (subject to that
account's plan **and** your role tier below). Nothing forces you onto the
native model — this is the recommendation, not a lock-in.

### Model access by role

The pool gates model families by your lum.id role:

| Role | Sonnet / Haiku | Opus | Fable | DeepSeek | Qwen3.8-27B / Flash-Next |
|------|:---:|:---:|:---:|:---:|:---:|
| `user` | served as DeepSeek | — | — | ✅ | ✅ |
| `admin` | ✅ | ✅ | — | ✅ | ✅ |
| `super_admin` | ✅ | ✅ | ✅ | ✅ | ✅ |

Fable is also open to anyone whose pool has **Fable enabled** (set on [/code](/code)).

**Sonnet / Haiku are now `admin`+**, and **Opus is `admin`+**, so ordinary
(`user`) accounts do not get faithful Anthropic Claude models — their Claude
Code runs on `deepseek-v4.1-flash` by default, which is free and open to every
role. Requesting Opus or Fable above your tier returns `403` with the required role —
switch to an allowed model (e.g. `--model deepseek-v4.1-flash`) or ask an admin
to raise your role. Unlisted Claude-base models are available to everyone.
**Three** non-Anthropic models are enabled, all free and open to **all
roles** — `deepseek-v4.1-flash` (default), `qwen3.8-27b` and
`qwen3.8-flash-next`, all served by NUS SoC's GPU gateway first. There are no admin-only
vendor models (Kimi K3 / GLM-5.3-Flash / generic OpenRouter, and every
`qwen3.6-*` id, were disabled — GLM and qwen3.6 as of 2026-09-01).

> **The `[1m]` context suffix.** Claude Code appends a context-length marker to
> the model id it sends — e.g. `claude-sonnet-5[1m]` for a 1M-context session,
> or `deepseek-v4.1-flash[1m]` for a long-context session. The proxy strips this
> `[1m]` suffix before routing, so the backend always sees the bare model id
> (`claude-sonnet-5` / `deepseek-v4.1-flash`). You never need to type it, and it
> is never forwarded to the pool or the self-hosted fleet — it is purely a
> client hint about the session's context window. `deepseek-v4.1-flash` is
> served at its full **1M-token** window, with or without the suffix.

### Non-Anthropic models (DeepSeek and Qwen3.8 only)

Three non-Anthropic models are available, all open to **every role** (user,
admin, super_admin) via the `lum.id/llm` relay, same PAT as the Claude pool:

| Model flag | Backing | Context | Price (input/output per M tok) |
|---|---|---|---|
| `--model deepseek-v4.1-flash` | **NUS SoC GPU gateway**, then our office GX10 cluster (4× GX10, one engine) | 1M | **free** to you |
| `--model qwen3.8-27b` | **NUS SoC GPU gateway** | 214K | **free** to you |
| `--model qwen3.8-flash-next` | **NUS SoC GPU gateway** only — no overflow | — | **free** to you |

> **OpenRouter is a bounded overflow, not the primary path, for any of them.**
> Since 2026-11-07 all three are served first by **NUS SoC's GPU gateway** (the
> NUS School of Computing service — so prompts leave our own network on the
> common path). `deepseek-v4.1-flash` falls back to our office **GX10 cluster**
> (four GX10s running one engine); the on-prem H200 and RTX 5090 servers are
> paused. Requests spill to OpenRouter (the matching OpenRouter
> DeepSeek-V4.1-Flash / `qwen/qwen3.8-27b`) only when every free backend is down or at its
> concurrency roof (30 concurrent requests for deepseek) **and** your Claude pool
> allows OpenRouter — that overflow is metered; otherwise the request waits.
> `qwen3.8-flash-next` never spills. **1M context for deepseek.** Deepseek is the one the
> Studio chatbox uses by default, and the one you should set as
> `ANTHROPIC_MODEL`.

**All other non-Anthropic vendor models are disabled.** Kimi K3, GLM-5.3-Flash,
every `qwen3.6-*` id, the OpenRouter catch-all (any unlisted/mistyped model
id), the retired `deepseek-v4-flash` (removed 2026-10-27, no alias — it now
returns `503 unknown model`), and the old `deepseek/deepseek-v4-flash-0731`
offload are refused for
**every role — admins included** — so no external bill can ever be run up on a
model the platform does not deliberately host. GLM-5.3-Flash and the qwen3.6
pair were dropped 2026-09-01 (`qwen3.6-27b` was the source of a real
OpenRouter cost-abuse incident — 102 of 147 requests in one window, from
`user` accounts); Kimi K3 and generic OpenRouter were removed 2026-08-21. The
proxy's `denyExternalModelForRole` enforces this: only `deepseek-v4.1-flash`,
`qwen3.8-27b` and `qwen3.8-flash-next` (the `SELF_HOSTED_MODELS` list) are
accepted; any other non-Anthropic request returns `403`.

> A **mistyped local model id no longer silently bills**: it is refused outright
> instead of falling through to a metered OpenRouter rack.

**DeepSeek-V4.1-Flash is a reasoning model**, and its reasoning tokens count
against `max_tokens`. A small budget returns `content: null` with
`finish_reason: "length"` — that is the budget being consumed before any answer
is emitted, not an error. Allow a few hundred tokens minimum (the curl example
above uses `max_tokens: 1024` for exactly this reason). Over `lum.id/llm` the
reasoning arrives separately as `reasoning_content`; pass
`"chat_template_kwargs": {"thinking": false}` to skip it for short answers.
Tool calls are supported (OpenAI `tools` / Anthropic `tools`).

DeepSeek **does not consume the Anthropic pool quota** and is **not limited by
the per-user pool cap** — it is recorded (counted) but never enforced against the
pool window. Usage is visible on [/code](/code) under **Per-user pool usage** →
model breakdown, tagged by serving route (onprem).

---

## Pools — accounts and users are grouped, not one shared pot

Since 2026-09, pooled accounts and users are split into named **pools**
rather than one undifferentiated pot. Every user has a **primary pool**
(`default` unless an admin moved you) — an ordinary PAT draws from your
primary pool automatically, nothing to configure. A pool runs in one of two
modes, which changes how [load balancing](#how-load-balancing-works) behaves
within it:

- **distributed** (the default, and everything in the next section describes
  it) — spread load across every account in the pool by headroom.
- **conservative** — fill accounts in a fixed order, saturating one before
  moving to the next, instead of spreading load across all of them. Used
  when a pool wants to run one subscription down before touching the next
  rather than keep several partially warm.

**If you belong to more than one pool**, mint a **second PAT** scoped to the
non-primary one instead of relying on your default: at
[lum.id/dashboard/tokens](/dashboard/tokens), switch to **Custom** scope
mode — any pool you're a member of besides your primary appears under
**Claude pool override** as a checkbox, labelled by name. A PAT minted with
that scope routes to that pool's accounts specifically; your unscoped PAT
(and everyone else's default traffic) is unaffected and keeps using your
primary pool. You don't need to already know the pool's raw id — the picker
shows it by name.

Pools are managed on [/code](/code) → **Pools**: viewing, mode, and
membership are `admin`+, same as everything else there; **creating a new
pool is `super_admin`-only** — a new pool is a new named slice of
subscription budget, the same bar as resetting someone's quota window.

## How load balancing works

Everything below describes selection **within whichever pool a request
resolves to** (your primary pool for an unscoped PAT, or the pool named by a
`claude-pool:<id>`-scoped PAT) — see **Pools** above. Most users are in
exactly one pool, so in practice this is still "the pool" for them. This
section describes **distributed** mode; a
**conservative** pool instead fills accounts in a fixed order and only rolls
to the next one on genuine exhaustion, rather than spreading by headroom.

- **Headroom-based selection.** For each new session the proxy asks
  lumid-identity for the account, within your pool, with the lowest
  `max(5-hour, 7-day)` utilization — the binding constraint is whichever
  window is fuller. Accounts that are rate-limit `exceeded` are skipped.
- **Sticky sessions.** Your requests stay on the same account for ~30
  minutes. This keeps Anthropic's prompt cache warm — switching accounts
  mid-session would re-bill your whole context as fresh input tokens.
- **Own-account preference.** If your lum.id email matches an account in
  your pool, you get your own account first (when it's healthy).
- **Automatic failover.** When Anthropic returns 401/403/429 for an account,
  the proxy benches it for ~5 minutes and retries your request against a
  different account in the same pool (up to 3) — so a rate-limited or dead
  account rotates out within the same call, not just the next one. Expired
  access tokens are refreshed server-side automatically (accounts registered
  with a refresh token).
- **Live quota tracking.** The proxy reads Anthropic's rate-limit headers off
  every response and feeds the [/code](/code) dashboard — no extra probes.

> DeepSeek traffic routed through `lum.id/claude` rides the same proxy, but
> because it does **not** touch the pooled accounts the load-balancing,
> stickiness and failover above apply to the pooled Claude models only.

## Your personal pool quota

> **Admin+ — this section applies only to the pooled Claude models.**
> `deepseek-v4.1-flash` has no quota at all. If you are trying to work out "how
> much have I got left", the answer for deepseek is: unlimited.

Each user gets their own quota on the pool, mirroring Anthropic's window
shape: a **4-hour** and a **7-day** rolling budget, summed across all your PATs.

**The budget is denominated in weighted QUOTA UNITS, not raw tokens** — and the
difference is about 10x, so this is worth reading before you compare a number
here against a token count anywhere else. Cached input is *not* free; it is
counted at a discount, and on a typical Claude Code turn it is nearly all of the
input:

| counted | weight |
|---|---|
| fresh input, output | 1x |
| **cache read** | **0.1x** |
| cache write (5-minute TTL) | 1.25x |
| cache write (1-hour TTL) | 2x |
| then multiplied by model | opus 1x · sonnet 0.6x · haiku 0.2x · non-Claude 0.1x |

The weights are Anthropic's price ratios, so a unit is "what this cost the pool",
not "a token". A turn over a 120k-token context typically reports `input_tokens`
in the hundreds with `cache_read_input_tokens` around 118k — roughly 1.2M raw
tokens across a session can draw only ~120k units. That is why `/code` shows raw
tokens and units side by side, labelled separately: one number cannot honestly be
both, and reading units as tokens makes your usage look ~10x smaller than it is.

Since 2026-08-23 the budget is **tiered by role**, because a single global
number cannot serve both a cohort and the operators running the platform —
sized for the operators it is no limit at all for 20 people, and sized for them
it throttles the heaviest legitimate work:

| Role | 4h | 7d |
|---|---|---|
| `admin` / `super_admin` | 45M | 500M |
| `user` | 45M | 500M |

On top of that, role `admin` has a separate **Opus** cap of **15M / 150M** units
(since 2026-11-07): when it runs out, Opus returns `429` and Sonnet keeps working.
`super_admin` has no Opus cap.

**Nobody is exempt.** Admins were uncapped until 2026-08-24, when the
exemption was removed: three of the four pooled accounts had been revoked on
2026-08-21 (leaving one), ~25% of all Claude requests were being denied, and
the two largest consumers were both admins drawing ~820M weighted units each
over 7 days against a budget that did not exist. An exemption is only
defensible while the resource is not scarce. The recovery path if a cap does
misfire is the per-user window reset on [/code](/code) (`super_admin`-only),
not an uncapped role.

The caps are set by `LUMID_QUOTA_CLAUDE_USER_{5H,7D}_TOKENS` (role `user`)
and `LUMID_QUOTA_CLAUDE_{5H,7D}_TOKENS` (the admin/super_admin tier), both in
the lumid-identity deployment manifest. The env var names keep the `5H`
suffix for continuity, but the short window itself is **4 hours** (the
`LUMID_QUOTA_CLAUDE_SHORT_WINDOW` default); the earlier figures documented
here — a single global 15M/150M applying to everyone — were briefly live and
are what caused operators to be throttled by a cohort-sized cap.

- When a window is exhausted the proxy returns `429` with the reason and
  Claude Code backs off; the window rolls continuously, so capacity returns
  as old usage ages out.
- Current per-user consumption is visible to admins on
  [/code](/code) under **Per-user pool usage**.
- The pool quota applies to the **pooled Claude models only** — DeepSeek and
  Qwen run on separate backends and never count against the pool windows.

### Seeing your usage from the CLI

**Claude Code's built-in `/usage` cannot show pool usage** — it is a
subscription-account view. Internally `fetchUtilization()` returns early on a
check of your OAuth *subscription scopes*, and even past that it calls
`claude.ai/api/oauth/usage` rather than your `ANTHROPIC_BASE_URL`. Gateway
users have no OAuth session, so nothing lum.id serves can appear there.

Two surfaces do work. Both use the same script, and both reuse the PAT you
already export — `GET /api/v1/me/claude-usage` authenticates the user and
needs **no extra scope** (`claude:proxy` gates only the proxy route itself).

```bash
curl -fsSL https://lum.id/docs/lumid-pool-usage.sh -o ~/.claude/lumid-pool-usage.sh
chmod +x ~/.claude/lumid-pool-usage.sh
curl -fsSL https://lum.id/docs/quota.md -o ~/.claude/commands/quota.md
```

**`/quota` — a slash command**, the closest thing to `/usage`:

```
lum.id/claude — your pool usage

  4h  ████████████████████░░░░░░░░  71.0%   31.9M / 45.0M   resets in 1h36m
  7d  ████████░░░░░░░░░░░░░░░░░░░░  31.2%   156M / 500M    resets in 52h59m

  by model (7d)
    claude-sonnet-5                       7.10M
    claude-opus-5                         1.90M
    deepseek-v4.1-flash (onprem)         35.0M
    deepseek/deepseek-v4.1-flash (OpenRouter)      2.8M

  1284 requests over 7d  ·  $41.73
```

**A statusline** — always visible, one line. Add to `~/.claude/settings.json`:

```json
{ "statusLine": { "type": "command", "command": "~/.claude/lumid-pool-usage.sh" } }
```

```
⧉ pool 71%/5h ↺1h36m · 62%/7d
```

It colours cyan → yellow (≥70%) → red (≥90%) on whichever window binds
first. Results are cached for 60s and curl is capped at 2s, so it never
stalls your prompt; on any failure it prints nothing rather than an error.

## Session recording

Every conversation routed through the pool is **recorded by default** — the
full request context, system prompt, tools, tool calls/results, sampling
params, and the model's responses. Browse your own at
[/claude-sessions](/claude-sessions), turn-by-turn.

- **Storage is delta-compacted.** The API re-sends the whole conversation each
  turn; we store only the new messages per turn, so a long session doesn't
  balloon.
- **Access.** You can always read your own sessions. `super_admin` operators
  can read any user's (full content — treat the pool as operator-visible).
- **Opt out.** Toggle recording off on [/claude-sessions](/claude-sessions) (or
  `POST /api/v1/me/claude-recording {"enabled":false}`). While off, nothing is
  stored for your sessions; token metering still applies. This applies to **all**
  models — the DeepSeek-V4.1-Flash traffic is recorded the same way
  (your recording preference, not per-model), so treat the deepseek default the
  same as a pooled Claude model for privacy.

> Because transcripts capture whatever you send — code, secrets, PII — keep
> recording off for sensitive work, or use your personal account instead of the
> pool. The default is recording **on** for every model, including
> DeepSeek-V4.1-Flash, so toggle it off when you want no transcript.

## Contributing your account to the pool

> **Admin+, and the pool is not currently being grown.** Nobody needs to
> contribute an account today. The procedure below is retained because it is
> genuinely hard-won (the `logout` step has killed accounts twice) and is what
> you follow if the pool is expanded again.

Admins add accounts on [lum.id/code](/code) → **Add account** — paste the
access + refresh token from your `~/.claude/.credentials.json` (the dialog
shows the exact one-liner). Adding the refresh token enables automatic
renewal, so the account keeps working after the access token expires.

### One family, one holder — the logout step is load-bearing

Anthropic **rotates the refresh token on every renewal**: each exchange
returns a new refresh token and invalidates the previous one, so a
credential family has exactly one live refresh token at a time. If the
same credentials live in the pool *and* in your own `~/.claude/`, both
sides refresh independently — whichever refreshes first silently stales
the other, and when the stale side next presents its token, Anthropic's
reuse detection **revokes the entire family** for both. The pool then
shows the account as *"Family revoked — re-add required"* and quarantines
it (no more retries) until it's re-added.

The fix is family separation, done at contribution time:

1. `claude auth login` as the account being contributed
2. Copy the tokens into **Add account** (pool now owns this family)
3. `claude auth logout` — **do not skip this**
4. `claude auth login` again for your own use — this mints a *separate*
   family, so your local refreshes can never collide with the pool's

If your own account is in the pool, the cleanest setup is to not hold a
local login at all: point your CLI at the pool (`ANTHROPIC_BASE_URL` +
PAT, per Quick start) — one family, one holder, nothing to collide.

---

## Notes & limits

- The endpoint accepts **lum.id PATs only** (`claude:proxy` or `*` scope).
  A missing scope returns `403` with instructions; Anthropic keys are
  rejected.
- Pooled tokens are Claude Code OAuth tokens, which Anthropic restricts to
  Claude-Code-shaped traffic. Your real Claude Code client satisfies this
  automatically; arbitrary SDK traffic may be rejected upstream. Native
  DeepSeek traffic uses the same Messages API shape, so the same rule holds.
- Long agentic turns are fine — the edge allows up to 1 hour per request,
  streaming. (DeepSeek on its free backends has no such ceiling concern; the
  OpenRouter offload does.)
- Requests are logged (your email, chosen account, path, model, status,
  duration) for usage accounting. **This line used to also claim prompt/response
  bodies are not logged — that was true before session recording shipped and
  is stale now.** See [Session recording](#session-recording) above: full
  request/response content IS recorded by default (opt-out per user, not
  per-request), for every model including DeepSeek-V4.1-Flash.
