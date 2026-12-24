// Claude Code quota status across all org accounts — super_admin only.
//
// Reads every row in claude_quota_tokens (admin-managed via "Add account").
// Quota is fetched live from api.anthropic.com/v1/messages response headers
// (anthropic-ratelimit-unified-5h-utilization etc.) — 5-min server-side cache.
// Sorted by pressure (five_hour_pct DESC).
//
// The page auto-refreshes every 2 minutes. Stale/errored accounts show
// the last known snapshot with a warning badge.

import { olderRunningWords, runningParts } from "../../lib/sbx-usage";
import { useEffect, useState, useCallback, useRef } from 'react';
import { modelSlots } from "../../lib/model-colors";
import { vastCreditLine, type VastBalance } from "../../lib/vast-credit";
import GpusTab, { useSbxUsage } from "../../admin/fm/gpus-tab";
import { plainCause } from "../../lib/activity";
import { AddCreditDialog, CreditChip, UserCreditPanel, useUserCredits, type UserCredits } from "./user-credit";
import { useAuth } from '../../hooks/useAuth';
import SandboxRunsSection from './sandbox-runs';
import { StandaloneFrame } from '@/components/studio/StandaloneFrame';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { RefreshCw, AlertTriangle, CheckCircle, Loader2, UserPlus, X, Trash2, RotateCcw } from 'lucide-react';
import {
	fetchClaudeQuota,
	fetchClaudeUserUsage,
	fetchClaudeApiKeyUsage,
	adminClearClaudeApiKeyUsage,
	type ClaudeApiKeyUsageResp,
	adminAddClaudeToken,
	adminDeleteClaudeToken,
	adminSetClaudeAccountDrain,
	adminResetClaudePoolWindow,
	adminResetClaudePoolWindowAll,
	adminUpdateClaudeAccount,
	fetchClaudePools,
	adminCreateClaudePool,
	adminUpdateClaudePool,
	adminDeleteClaudePool,
	fetchClaudePoolMembers,
	adminAddClaudePoolMember,
	adminRemoveClaudePoolMember,
	adminSetClaudePoolPrimary,
	adminSetClaudePoolManager,
	fetchClaudeFieldBoxes,
	fetchOpenRouterBalance,
	fetchPublicClaudeQuota,
	type PublicQuotaAccount,
	fetchVastBalance,
	fetchSocKeys,
	adminAddSocKey,
	adminDeleteSocKey,
	adminResetSocKey,
	fetchSocUsage,
	fetchModelUsage,
	fetchTokenTotals,
	type TokenTotalsResp,
	type SocKeysResp,
	type SocRelayExit,
	type SocUsageResp,
	type SocErrorReason,
	type ClaudeFieldBoxResp,
	type ClaudeQuotaAccount,
	type ClaudeUserUsageResp,
	type ClaudeUserUsage,
	type OpenRouterBalanceResp,
	type ClaudePool,
	type ClaudePoolMember,
} from '@/api/super-admin';
import { ink, gold, brick, lagoon, plum, chart } from "@/styles/palette";
import { pauseState, pauseLabel, pauseExplain, pauseConfirmText } from '@/lib/claude-pause';

const USER_USAGE_REFRESH_MS = 2 * 60 * 1000; // 2 min auto-refresh for per-user section

// Known field boxes with a claude-field-relay tunnel already wired
// (deploy_infra: wg-relay-{denmark,chicago,nyc,nightly-dk,sjo}/, plus `home` and `office`, relays on the
// on-prem k3s reached via site-mesh — claude-field-relay-{home,office}/). All seven are
// live in LUMID_CLAUDE_FIELD_RELAYS on claude-proxy AND lumid-identity, so a
// label picked here routes that account's traffic — Messages API and OAuth
// refresh — out through that box's own IP.
//
// `central` is NOT a field box: it is the reserved cluster-direct egress. An
// account labelled `central` dispatches DIRECT from the cluster (sg-sin1), no
// relay hop, and is the ONLY label that does. It is an explicit operator
// choice — never a fallback and never an adoption target.
//
// MUST stay in sync with LUMID_CLAUDE_FIELD_RELAYS. A label with no matching
// relay entry is NOT silently direct: since claude-proxy v0.2.1 the Director
// ADOPTS an unmatched label onto a hashed field box (relay ADOPT … never
// cluster-direct). So the only ways an account egresses are a real box, or
// `central`. "Other…" still allows a free-text label, but it will be adopted
// onto a box, not served direct — this list is typo prevention, not a hard
// validation boundary.
//
// Label is NOT the same axis as Pool (below): Label routes an account's
// EGRESS NETWORK; Pool decides WHO MAY DRAW on it. An account has exactly
// one of each, and the two are independent — a pool can freely mix labelled
// and unlabelled accounts.
const KNOWN_FIELD_BOXES = ['denmark', 'chicago', 'nyc', 'nightly-dk', 'sjo', 'tsrelay', 'home', 'office', 'central'];

function fmtTime(iso: string): string {
	if (!iso || iso.startsWith('0001')) return '—';
	const d = new Date(iso);
	const now = new Date();
	const diffMs = d.getTime() - now.getTime();
	if (diffMs < 0) return 'now';
	const h = Math.floor(diffMs / 3600000);
	const m = Math.floor((diffMs % 3600000) / 60000);
	if (h > 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
	if (h > 0) return `${h}h ${m}m`;
	return `${m}m`;
}

function fmtTs(iso: string): string {
	if (!iso || iso.startsWith('0001')) return '—';
	const d = new Date(iso);
	return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function SeverityDot({ severity }: { severity: string }) {
	const cls =
		severity === 'critical' ? 'bg-brick-500' :
		severity === 'warning'  ? 'bg-ember-400' :
		// 'none' = no cap applies (admin/super_admin). Deliberately NOT green:
		// green claims "healthy, plenty of headroom", which is a measurement, and
		// there is nothing being measured. Slate reads as not-applicable.
		severity === 'none'     ? 'bg-ink-300' :
		'bg-gold-400';
	return <span className={`inline-block w-2 h-2 rounded-full ${cls} shrink-0`} />;
}


// A bar and the number beside it describe the SAME quantity, so they must carry
// the same colour. They did not: every fill was severity-coded (rose / amber /
// gold / sky / violet) while every percentage rendered flat slate-600, so a row
// at 99% showed a red bar next to grey text and read as unremarkable. The reset
// clocks were already matched to their bar half; the numbers were the one thing
// left out.
//
// Both helpers below derive from the SAME predicates as their fill counterpart,
// deliberately adjacent to it, so the pair cannot drift. Text sits a step darker
// than the fill (-600 vs -400/-500) because a 10px glyph needs more contrast
// than a 4px bar to read at the same weight.
// Account rows carry the same two channels. `severity` is the SERVER's verdict
// for the account (not recomputed from pct), so this mirrors MiniBar's ladder
// rather than usageSeverity's.
function severityText(pct: number, severity: string, window: 'short' | 'week'): string {
	const short = window === 'short';
	if (severity === 'critical') return short ? 'text-brick-600' : 'text-brick-700';
	if (severity === 'warning') return short ? 'text-ember-600' : 'text-ember-700';
	if (pct > 60) return short ? 'text-gold-500' : 'text-gold-700';
	return short ? 'text-gold-700' : 'text-gold-700';
}

// Text runs a step darker than its fill at both ends — a 10px glyph needs more
// contrast than a 4px bar to read at the same weight — while keeping the same
// light/dark split between the windows.
function windowText(pct: number, window: 'short' | 'week'): string {
	const short = window === 'short';
	switch (usageSeverity(pct)) {
		case 'critical': return short ? 'text-brick-600' : 'text-brick-700';
		case 'warning': return short ? 'text-ember-600' : 'text-ember-700';
	}
	if (pct > 60) return short ? 'text-gold-500' : 'text-gold-700';
	return short ? 'text-gold-700' : 'text-gold-700';
}

function MiniBar({ pct, severity, window = 'short', w = 'w-16' }: { pct: number; severity: string; window?: 'short' | 'week'; w?: string }) {
	const short = window === 'short';
	const fill =
		severity === 'critical' ? (short ? 'bg-brick-400' : 'bg-brick-600') :
		severity === 'warning'  ? (short ? 'bg-ember-300' : 'bg-ember-500') :
		pct > 60                ? (short ? 'bg-gold-300' : 'bg-gold-500') :
		(short ? 'bg-gold-300' : 'bg-gold-500');
	return (
		<div className={`${w} h-1 rounded-full bg-ink-100 overflow-hidden`}>
			<div className={`h-full rounded-full ${fill}`} style={{ width: `${Math.min(100, pct)}%` }} />
		</div>
	);
}

// StackedBar — the per-user 4h and 7d windows on ONE track, so a row reads at a
// glance instead of two separate bars. The 4h window fills from the LEFT, the
// 7d from the RIGHT; they meet in the middle. Each side keeps its own severity
// colour, and the centre gap shows how much headroom remains on both.
// The two halves of the track are DIFFERENT WINDOWS, and they were drawn in the
// same colour — identical severity ramp for both — so which half you were
// looking at could only be inferred from its position. They now carry distinct
// hues at rest: sky for the short window, violet for the 7d.
//
// Severity still overrides both. A bar approaching its cap has to read as
// approaching its cap whichever window it belongs to, so warning/critical keep
// amber/rose and the window hue only applies while there is headroom. Telling
// 4h from 7d matters less than telling "fine" from "about to be denied".
// ONE COLOUR LANGUAGE FOR USAGE, page-wide.
//
// This used to fall back to sky (4h) / violet (7d), so the same quantity was
// coloured two different ways depending on which panel you looked at: an
// account bar at 70% rendered gold-400 (#C5A75E, a bronze that reads brown)
// while a user row at 30% rendered cyan and purple. Nothing tied them together,
// and adding colour to the numbers made the clash obvious rather than causing
// it.
//
// Severity is now the only thing that drives usage colour anywhere:
// emerald -> gold -> amber -> rose, identical to MiniBar. WHICH WINDOW a figure
// belongs to is still unambiguous without colour — the 4h half fills from the
// left and the 7d from the right, and the reset clocks beside them keep their
// sky/violet identity. Position and the clocks carry window; colour carries
// pressure. One meaning per channel.
// TWO CHANNELS, TWO MEANINGS.
//
//   HUE   = pressure   emerald -> gold -> amber -> rose
//   SHADE = window     4h is the light step, 7d the dark one
//
// Getting here took two wrong turns worth recording. First the fills encoded the
// WINDOW as hue (sky/violet) while the figures beside them were flat slate, so
// the same quantity was two colours depending which panel you read. Collapsing
// everything to severity fixed that and broke the other half: with hue carrying
// only pressure, a 4h and a 7d mark at similar load became indistinguishable.
//
// Hue and shade are independent channels, so both facts fit without collision: a
// window stays ONE colour across its bar half, its percentage and its clock,
// while 4h and 7d remain tellable apart at a glance.
//
// Class names are written out in full on purpose — Tailwind scans for literal
// strings, so a computed `bg-${hue}-${shade}` would be purged from the bundle
// and silently render unstyled.
function windowFill(pct: number, window: 'short' | 'week'): string {
	const short = window === 'short';
	switch (usageSeverity(pct)) {
		case 'critical': return short ? 'bg-brick-400' : 'bg-brick-600';
		case 'warning': return short ? 'bg-ember-300' : 'bg-ember-500';
	}
	if (pct > 60) return short ? 'bg-gold-300' : 'bg-gold-500';
	return short ? 'bg-gold-300' : 'bg-gold-500';
}

function StackedBar({ shortPct, weekPct }: { shortPct: number; weekPct: number }) {
	const shortFill = windowFill(shortPct, 'short');
	const weekFill = windowFill(weekPct, 'week');
	// Cap each side at 50% of the track so they never overlap; the pct text
	// beside the bar carries the true number beyond that.
	const shortW = Math.min(50, shortPct / 2);
	const weekW = Math.min(50, weekPct / 2);
	return (
		<div className="w-20 h-1 rounded-full bg-ink-100 overflow-hidden flex shrink-0"
			title={`${shortPct.toFixed(0)}% of the 4h cap (left) · ${weekPct.toFixed(0)}% of the 7d cap (right) — colour is pressure, not window`}>
			<div className={`h-full rounded-l-full ${shortFill}`} style={{ width: `${shortW}%` }} />
			<div className="flex-1" />
			<div className={`h-full rounded-r-full ${weekFill}`} style={{ width: `${weekW}%` }} />
		</div>
	);
}

function AccountRow({
	acc,
	pools,
	onDelete,
	onReAdd,
	onChanged,
	onPoolChanged,
}: {
	acc: ClaudeQuotaAccount;
	// For the pool <select> — every pool an admin could move this account to.
	pools: ClaudePool[];
	onDelete: (email: string) => void;
	onReAdd: (email: string) => void;
	// The accounts list has no auto-refresh (the 1s interval only reloads the
	// per-user section), so a mutation must ask for a refetch explicitly or the
	// row keeps showing the pre-click state.
	onChanged: () => void;
	// Separate from onChanged: that callback optimistically toggles
	// draining_since (pause/resume's own shape), which a pool move must not
	// trigger. A plain refetch is enough here — pool moves are rare enough
	// not to need an optimistic update of their own.
	onPoolChanged: () => void;
}) {
	const [confirming, setConfirming] = useState(false);
	const [deleting,   setDeleting]   = useState(false);
	const [pausing,    setPausing]    = useState(false);
	const [pauseErr,   setPauseErr]   = useState('');
	// The server's single-sibling warning: the pause was accepted, but it holds
	// only while the one remaining account has room.
	const [pauseWarn,  setPauseWarn]  = useState('');
	const [movingPool, setMovingPool] = useState(false);
	const [poolErr,    setPoolErr]    = useState('');
	const paused = !!acc.draining_since;
	const pause = pauseState(acc);

	async function handlePoolChange(newPoolId: string) {
		if (newPoolId === (acc.pool_id || 'default')) return;
		setMovingPool(true);
		setPoolErr('');
		try {
			await adminUpdateClaudeAccount(acc.email, { pool_id: newPoolId });
			onPoolChanged();
		} catch (e) {
			// Surfaced inline, like pauseErr below — a silent failure here left
			// the admin believing a pool move succeeded when the select had
			// just reverted with no explanation.
			setPoolErr(e instanceof Error ? e.message : String(e));
		} finally {
			setMovingPool(false);
		}
	}

	async function togglePause() {
		// Spell out the semantics: "pause" reads as "kill", and an operator who
		// thinks this disconnects people will never use it — or will use it and
		// panic. Nobody is refused. Live conversations move after a short grace
		// (the old text promised they never move, which stopped being true once
		// the grace was bounded).
		const msg = paused
			? `Resume ${acc.email}? It starts taking new sessions again on the next placement tick.`
			: pauseConfirmText(acc.email);
		if (!window.confirm(msg)) return;
		setPausing(true);
		setPauseErr('');
		setPauseWarn('');
		try {
			const res = await adminSetClaudeAccountDrain(acc.email, !paused, paused ? '' : 'paused from /code');
			if (!paused && res.warning) setPauseWarn(res.warning);
			onChanged();
		} catch (e) {
			// Surfaced inline, like ResetWindowButtons: an operator who believes
			// an account is paused when it is not will keep leasing it, which is
			// worse than an obvious failure.
			setPauseErr(e instanceof Error ? e.message : String(e));
		} finally {
			setPausing(false);
		}
	}

	async function handleDelete() {
		setDeleting(true);
		try { await adminDeleteClaudeToken(acc.email); onDelete(acc.email); }
		catch { setDeleting(false); setConfirming(false); }
	}

	// `revoked` is the backend's first-class quarantine state (invalid_grant →
	// family revoked, refresh retries stopped). The string-match is a fallback
	// for older identity builds that only surface the raw error text.
	const isAuthError = acc.revoked || (acc.error && (
		acc.error.includes('invalid') || acc.error.includes('unauthorized') ||
		acc.error.includes('401') || acc.error.includes('403') ||
		acc.error.includes('invalidated') || acc.error.includes('invalid_grant')
	));

	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 rounded border border-transparent hover:border-ink-200 hover:bg-ink-50 transition-colors min-w-0">
			<SeverityDot severity={acc.severity} />

			{/* email */}
			<span className="w-44 shrink-0 truncate text-xs font-medium text-ink-800" title={acc.email}>
				{acc.email}
			</span>

			{/* field-box label */}
			{acc.label && (
				<span
					className="shrink-0 rounded-full bg-ink-100 border border-ink-200 px-1.5 py-0.5 text-nano font-medium text-ink-600"
					title={acc.label === 'central'
						? 'Central account — egresses direct from the cluster, no relay hop'
						: `Field-box account — routes via the ${acc.label} relay`}
				>
					{acc.label}
				</span>
			)}

			{/* pool — WHO MAY DRAW on this account, orthogonal to the field-box
			    label above (which is purely egress-network routing). */}
			<select
				value={acc.pool_id || 'default'}
				onChange={(e) => handlePoolChange(e.target.value)}
				disabled={movingPool || pools.length === 0}
				title="Claude pool — moving this changes who may draw on this account and runs placement immediately"
				className="shrink-0 rounded-full bg-plum-50 border border-plum-200 px-1.5 py-0.5 text-nano font-medium text-plum-700 disabled:opacity-50"
			>
				{pools.map((p) => (
					<option key={p.id} value={p.id}>{p.name}</option>
				))}
			</select>

			{/* Operator PAUSE. Amber, not red: the account is not broken and is
			    still serving the people on it — it is winding down on purpose. */}
			{paused && (
				<span
					className={pause.kind === 'overridden'
						? 'shrink-0 flex items-center gap-1 rounded-full bg-brick-50 border border-brick-200 px-1.5 py-0.5 text-nano font-medium text-brick-700'
						: 'shrink-0 rounded-full bg-ember-50 border border-ember-200 px-1.5 py-0.5 text-nano font-medium text-ember-700'}
					title={
						`PAUSED by an operator${acc.drain_reason ? ` — ${acc.drain_reason}` : ''}\n` +
						`since ${acc.draining_since}\n\n` +
						pauseExplain(pause) +
						`\n\nUnlike a bench this never expires — it clears only when someone resumes it.`
					}
				>
					{pause.kind === 'overridden' && <AlertTriangle className="w-3 h-3" aria-hidden />}
					{pauseLabel(pause)}
				</span>
			)}
			{pauseWarn && (
				<span className="shrink-0 max-w-72 truncate text-nano text-ember-700" title={pauseWarn}>
					{pauseWarn}
				</span>
			)}

			{/* 5h bar */}
			<div className="flex items-center gap-1.5 shrink-0">
				<span className="text-nano text-ink-600 w-4">5h</span>
				<MiniBar pct={acc.five_hour_pct ?? 0} severity={acc.severity} window="short" />
				<span className={`text-nano font-mono w-8 text-right ${severityText(acc.five_hour_pct ?? 0, acc.severity, 'short')}`}>{Math.round(acc.five_hour_pct ?? 0)}%</span>
				<span className={`text-nano w-12 ${severityText(acc.five_hour_pct ?? 0, acc.severity, 'short')}`}>↺{fmtTime(acc.five_hour_reset)}</span>
			</div>

			{/* 7d bar */}
			<div className="flex items-center gap-1.5 shrink-0">
				<span className="text-nano text-ink-600 w-4">7d</span>
				<MiniBar pct={acc.seven_day_pct ?? 0} severity={acc.severity} window="week" />
				<span className={`text-nano font-mono w-8 text-right ${severityText(acc.seven_day_pct ?? 0, acc.severity, 'week')}`}>{Math.round(acc.seven_day_pct ?? 0)}%</span>
				<span className={`text-nano w-14 ${severityText(acc.seven_day_pct ?? 0, acc.severity, 'week')}`}>↺{fmtTime(acc.seven_day_reset)}</span>
			</div>

			{/* error / stale / re-add */}
			{acc.error ? (
				<span className="flex items-center gap-1.5 flex-1 min-w-0">
					<span className="text-nano text-brick-600 truncate" title={acc.revoke_reason || acc.error}>
						{acc.revoked
							? 'Family revoked — re-add with a fresh claude auth login'
							: isAuthError ? 'Token expired' : acc.error}
					</span>
					<button
						onClick={() => onReAdd(acc.email)}
						className="shrink-0 text-nano text-brick-600 underline hover:text-brick-800 whitespace-nowrap"
					>
						re-add
					</button>
				</span>
			) : acc.stale ? (
				<span className="flex items-center gap-1.5 flex-1 min-w-0">
					<span className="text-nano text-ember-600">stale</span>
					<button
						onClick={() => onReAdd(acc.email)}
						className="shrink-0 text-nano text-ink-600 underline hover:text-ink-600 whitespace-nowrap"
					>
						re-add
					</button>
				</span>
			) : (
				<span className="flex items-center gap-1.5 flex-1 min-w-0">
					<button
						onClick={() => onReAdd(acc.email)}
						className="shrink-0 text-nano text-ink-600 underline hover:text-ink-600 whitespace-nowrap"
					>
						re-add
					</button>
				</span>
			)}

			{/* timestamp */}
			<span className="shrink-0 text-nano text-ink-600">{fmtTs(acc.ts)}</span>

			{/* delete */}
			{/* Pause / Resume. Sits before the destructive delete so the reversible
			    control is the one nearest to hand.
			    NOT isSuper-gated, matching the delete button beside it: the route
			    is RequireAdmin, and an admin who may remove an account outright
			    must not be blocked from the reversible pause. Gating it tighter
			    simply hid it from the operators who run the pool. */}
			{!acc.revoked && (
				<button
					onClick={togglePause}
					disabled={pausing}
					className={`shrink-0 rounded px-1.5 py-0.5 text-nano font-medium transition disabled:opacity-50 ${
						paused
							? 'bg-gold-50 text-gold-700 border border-gold-200 hover:bg-gold-100'
							: 'bg-ember-50 text-ember-700 border border-ember-200 hover:bg-ember-100'
					}`}
					title={paused
						? 'Resume: start taking new sessions again'
						: 'Pause: stop taking NEW sessions. In-flight conversations finish normally — nobody is disconnected.'}
				>
					{pausing ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : paused ? 'resume' : 'pause'}
				</button>
			)}
			{pauseErr && (
				<span className="shrink-0 max-w-40 truncate text-nano text-brick-600" title={pauseErr}>{pauseErr}</span>
			)}
			{poolErr && (
				<span className="shrink-0 max-w-40 truncate text-nano text-brick-600" title={poolErr}>pool move failed: {poolErr}</span>
			)}

			{confirming ? (
				<div className="shrink-0 flex items-center gap-1">
					<button onClick={handleDelete} disabled={deleting}
						className="rounded bg-brick-600 px-1.5 py-0.5 text-nano font-medium text-white hover:bg-brick-700 disabled:opacity-50 transition">
						{deleting ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : 'rm'}
					</button>
					<button onClick={() => setConfirming(false)} disabled={deleting}
						className="rounded border border-ink-200 px-1.5 py-0.5 text-nano text-ink-600 hover:bg-ink-100 disabled:opacity-50 transition">
						×
					</button>
				</div>
			) : (
				<button onClick={() => setConfirming(true)}
					className="shrink-0 text-ink-600 hover:text-brick-600 transition" title="Remove">
					<Trash2 className="w-3 h-3" />
				</button>
			)}
		</div>
	);
}

// fmtBytes renders a byte count at human scale. Raw byte counts are unreadable
// at a glance and the interesting range here spans six orders of magnitude
// (a single turn is ~KB, a busy box does GB/day), so the unit has to float.
// Binary units (1024) to match how the wire figures are actually measured.
function fmtBytes(n: number): string {
	if (!n || n < 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let v = n;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) {
		v /= 1024;
		i++;
	}
	// Sub-10 values keep a decimal so 1.4 GB doesn't collapse to "1 GB";
	// above that the decimal is noise.
	return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function fmtCount(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
	return String(n);
}

// niceCeil rounds an axis max up to 1/2/2.5/5 x 10^n so tick labels read cleanly.
function niceCeil(v: number): number {
	const p = Math.pow(10, Math.floor(Math.log10(v)));
	for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * p) return m * p;
	return 10 * p;
}

function fmtTps(v: number): string {
	return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : v >= 10 ? v.toFixed(0) : v.toFixed(1);
}

// inTps: prompt tokens per second over the summary window. Prompt tokens include
// every cache re-read of the conversation, so this runs ~50-100x the output rate
// on agent traffic; without it, output tok/s alone looked like the whole load.
function inTps(r: { in_tokens: number; window_minutes: number }): number {
	return r.in_tokens / ((r.window_minutes || 5) * 60);
}

// SoC exit IPs (home + office nginx, field-box relays). Plain words for what SoC said, so the
// panel answers "which boxes are working" without reading proxy logs.
function socExitWhere(e: SocRelayExit): string {
	if (e.relay) return 'field box';
	if (e.name === 'office') return 'office (NUS)';
	if (e.name === 'home') return 'home';
	return 'on-prem nginx';
}
function socExitReason(r?: string): string {
	if (!r) return '';
	if (r.includes('ip_api_key_limit_exceeded')) return 'SoC: too many keys from this IP';
	if (r.includes('api_key_ip_limit_exceeded')) return 'SoC: a key used from too many IPs';
	if (r.includes('request blocked')) return 'SoC: IP blocked';
	if (r.includes('limit_conn')) return 'our exit nginx full';
	return r.length > 60 ? r.slice(0, 60) + '…' : r;
}
// "1h59m35s" -> "1h59m"; "35s" stays.
function socBenchLeft(d?: string): string {
	if (!d) return '';
	return d.replace(/(\d+m)\d+(\.\d+)?s$/, '$1');
}
function socExitState(e: SocRelayExit): 'serving' | 'benched' | 'idle' {
	if (e.benched_for) return 'benched';
	return e.in_flight > 0 || e.out_tps > 0 ? 'serving' : 'idle';
}

function SocExitsStrip({ exits }: { exits: SocRelayExit[] }) {
	const up = exits.filter((e) => !e.benched_for).length;
	return (
		<span className="text-ink-600" data-testid="soc-exits-strip">
			{' '}· exits {up}/{exits.length} up:{' '}
			{exits.map((e, i) => {
				const st = socExitState(e);
				return (
					<span
						key={e.name}
						title={st === 'benched' ? `${socExitReason(e.bench_reason)} — back in ${socBenchLeft(e.benched_for)}` : `${socExitWhere(e)} · ${e.in_flight} in flight`}
						className={st === 'benched' ? 'text-ember-700' : st === 'serving' ? 'text-gold-700' : 'text-ink-600'}
					>
						{i > 0 ? ' ' : ''}
						{st === 'benched' ? '○' : '●'} {e.name}
					</span>
				);
			})}
		</span>
	);
}

function SocExitsTable({ exits }: { exits: SocRelayExit[] }) {
	return (
		<div className="rounded border border-ink-200 overflow-x-auto" data-testid="soc-exits-table">
			<table className="w-full text-micro">
				<thead className="bg-ink-50 text-ink-600">
					<tr>
						<th className="text-left font-medium px-2.5 py-1">Exit</th>
						<th className="text-left font-medium px-2.5 py-1">Where</th>
						<th className="text-left font-medium px-2.5 py-1">Status</th>
						<th className="text-right font-medium px-2.5 py-1" title="Requests in flight through this exit (one proxy replica's view) / cap per exit">In flight</th>
						<th className="text-right font-medium px-2.5 py-1" title="Output tokens per second through this exit, cluster-wide">Out tok/s</th>
					</tr>
				</thead>
				<tbody>
					{exits.map((e) => {
						const st = socExitState(e);
						return (
							<tr key={e.name} className="border-t border-ink-100">
								<td className="px-2.5 py-1 font-mono">{e.name}</td>
								<td className="px-2.5 py-1 text-ink-600">{socExitWhere(e)}</td>
								<td className={`px-2.5 py-1 ${st === 'benched' ? 'text-ember-700' : st === 'serving' ? 'text-gold-700' : 'text-ink-600'}`}>
									{st === 'benched' ? `benched · back in ${socBenchLeft(e.benched_for)} · ${socExitReason(e.bench_reason)}` : st}
								</td>
								<td className="px-2.5 py-1 text-right tabular-nums">{e.in_flight} / {e.cap}</td>
								<td className="px-2.5 py-1 text-right tabular-nums">{fmtTps(e.out_tps || 0)}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

// ErrCount — the "· N err" beside a model; hover (or focus) lists what the errors
// were over the same 5-min window, e.g. "41 × HTTP 503: public model dispatch
// queue is full". Errors recorded before the proxy kept causes have none.
function ErrCount({ errors, reasons }: { errors: number; reasons?: SocErrorReason[] }) {
	const list = reasons ?? [];
	const known = list.reduce((a, r) => a + r.count, 0);
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<span
					tabIndex={0}
					className="ml-1 cursor-help text-brick-600 underline decoration-dotted underline-offset-2"
					data-testid="soc-err-count"
				>
					· {errors} err
				</span>
			</TooltipTrigger>
			<TooltipContent side="bottom" align="start" className="max-w-md text-left">
				<p className="mb-1 font-medium">Errors in the last 5 min</p>
				{list.length === 0 ? (
					<p className="font-normal">No cause recorded for these.</p>
				) : (
					<ul className="space-y-0.5 font-normal">
						{list.map((r) => (
							<li key={r.reason} className="tabular-nums">
								{r.count} × <span className="break-words">{r.reason}</span>
							</li>
						))}
						{errors > known && <li>{errors - known} × no cause recorded</li>}
					</ul>
				)}
			</TooltipContent>
		</Tooltip>
	);
}

// ThroughputSource — one serving path (Claude pool, SoC gateway, on-prem GPUs) in one shape:
// a per-model table for the last 5 complete minutes (live requests, aggregate output tok/s,
// per-stream decode tok/s, TTFT) beside the hour of output tok/s per minute, stacked by model.
// ThroughputPanel feeds it either one source or several at once (Claude pool + SoC gateway);
// with more than one, rows and the stacked chart are combined and a Source column names each.
const THROUGHPUT_KEY_PREFIX = '__src__:';
const modelKey = (srcId: string, model: string) => `${THROUGHPUT_KEY_PREFIX}${srcId}:${model}`;

type ThroughputEntry = { id: string; name: string; long: string; usage: SocUsageResp };

function ThroughputSource({ sources }: { sources: ThroughputEntry[] }) {
	const multi = sources.length > 1;
	const liveOf = (srcId: string, m: string) =>
		(sources.find((s) => s.id === srcId)?.usage.live?.streams?.[m] ?? 0) as number;
	// Generating is a 5-min average (tok/s ÷ tok/s/stream) while Live is a snapshot, so after a
	// drop in load the average can exceed Live, and a stream that is generating is by definition
	// live. Never show more generating than live.
	const genNow = (r: { model: string; agg_out_tps: number; stream_tps: number }, srcId: string) => {
		const est = r.agg_out_tps / r.stream_tps;
		const l = liveOf(srcId, r.model);
		return sources.find((s) => s.id === srcId)?.usage.live ? Math.min(est, l) : est;
	};
	// NORMALISE THE ARRAYS BEFORE ANY .map. Go serialises a nil slice as JSON
	// `null`, not `[]`, and the server builds these from a query that returns no
	// rows whenever the window is empty — which is exactly what a quiet pool, or
	// a paused metering ingest, looks like. Un-guarded, `usage.series.map(...)`
	// threw "Cannot read properties of null (reading 'map')" during render, and
	// because this component mounts as soon as its fetch resolves, that crashed
	// the WHOLE /code page to a blank screen — not just this panel. Measured
	// 2026-11-09: claude-proxy metering stopped at 04:24 UTC, the 1h window went
	// empty, `series` came back null, and lum.id/code rendered 0 characters.
	// The SocUsageResp type says `series: SocUsagePoint[]`, which is what let
	// this ship; the wire truth is nullable. Normalise here rather than trusting
	// the type, so this panel degrades to "idle" instead of taking the page down.
	const rows = sources.flatMap(({ id, name, usage }) => {
		const live = usage.live || null;
		const liveOfModel = (m: string) => (live?.streams?.[m] ?? 0) as number;
		const summary = usage.summary ?? [];
		// One row per model seen in the 5-min summary or streaming right now.
		return [
			...summary.map((r) => ({ ...r, srcId: id, srcName: name })),
			...Object.keys(live?.streams || {})
				.filter((m) => liveOfModel(m) > 0 && !summary.some((s) => s.model === m))
				.map((m) => ({ model: m, requests: 0, errors: 0, in_tokens: 0, out_tokens: 0, agg_out_tps: 0, stream_tps: 0, avg_ttft_ms: 0, window_minutes: 5, srcId: id, srcName: name })),
		];
	});
	// Idle = nothing live and (almost) no output in the window: collapsed to a count.
	const isIdle = (r: { srcId: string; model: string; agg_out_tps: number }) => liveOf(r.srcId, r.model) === 0 && r.agg_out_tps < 0.5;
	const active = rows.filter((r) => !isIdle(r)).sort((x, y) => y.agg_out_tps - x.agg_out_tps);
	const idle = rows.filter(isIdle).map((r) => (multi ? `${r.model} (${r.srcName})` : r.model));

	// Chart series are per (source, model) so two sources that share a model name don't collide.
	const keys = Array.from(new Set([
		...sources.flatMap(({ id, usage }) => (usage.series ?? []).map((p) => modelKey(id, p.model))),
		...rows.map((c) => modelKey(c.srcId, c.model)),
	])).sort();
	const srcName = new Map(sources.map((s) => [s.id, s.name]));
	const modelOf = (k: string) => k.slice(k.indexOf(':', THROUGHPUT_KEY_PREFIX.length) + 1);
	const keyLabel = (k: string) => {
		const i = k.indexOf(':', THROUGHPUT_KEY_PREFIX.length);
		const srcId = k.slice(THROUGHPUT_KEY_PREFIX.length, i);
		const model = k.slice(i + 1);
		return multi ? `${model} · ${srcName.get(srcId) ?? srcId}` : model;
	};
	// Colour by MODEL NAME from a registry that never reassigns (lib/model-colors.ts), not by position in `keys`:
	// the old index rule moved every later model whenever one appeared or went idle, and differed per source.
	const slotOf = modelSlots(keys.map(modelOf), chart.length);
	const color = (k: string) => chart[slotOf[modelOf(k)] ?? 0];
	const byMinute = new Map<number, Map<string, number>>();
	for (const { id, usage } of sources) {
		for (const p of usage.series ?? []) {
			const t = new Date(p.minute).getTime();
			const row = byMinute.get(t) || new Map<string, number>();
			const k = modelKey(id, p.model);
			row.set(k, (row.get(k) || 0) + p.out_tokens / 60);
			byMinute.set(t, row);
		}
	}
	// Longer windows are grouped so the chart stays ~60 bars; each bar is the AVERAGE
	// output tok/s over its bucket (so the y-axis means the same thing at every window).
	const minutes = Math.max(1, ...sources.map((s) => s.usage.minutes));
	const bucketMin = Math.max(1, Math.round(minutes / 60));
	const end = Math.floor(Date.now() / 60000) * 60000;
	const nBins = Math.ceil(minutes / bucketMin);
	const stacks = Array.from({ length: nBins }, (_, i) => {
		const start = end - (nBins - i) * bucketMin * 60000 + 60000;
		const vals = new Map<string, number>();
		for (let k = 0; k < bucketMin; k++) {
			const row = byMinute.get(start + k * 60000);
			if (!row) continue;
			row.forEach((v, m) => vals.set(m, (vals.get(m) || 0) + v / bucketMin));
		}
		return { t: start, vals };
	});
	const peak = Math.max(0, ...stacks.map((s) => Array.from(s.vals.values()).reduce((a, b) => a + b, 0)));
	const max = niceCeil(Math.max(1, peak));
	const W = 600, H = 70, bw = W / stacks.length;
	const windowLabel = minutes >= 1440 ? `${minutes / 1440}d` : minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`;
	const totalLive = sources.reduce(
		(a, { usage }) => a + Object.values(usage.live?.streams || {}).reduce((x: number, y: number) => x + (y as number), 0),
		0,
	);

	return (
		<div className="space-y-1" data-testid="throughput-block">
			<div className="flex flex-wrap items-baseline gap-x-2 text-micro">
				<span className="font-medium text-ink-700">{multi ? sources.map((s) => s.name).join(' + ') : sources[0].long}</span>
				<span className="tabular-nums text-ink-600">
					{sources.some((s) => s.usage.live) && (
						<span className={`mr-2 ${totalLive > 0 ? 'text-gold-700' : ''}`}>● {totalLive} live</span>
					)}
					{sources.map(({ id, name, usage }) => {
						const live = usage.live || null;
						if (!live) return null;
						const keyed = Array.isArray(live.busy_keys);
						const exits = Array.isArray(live.exits) && live.exits.length > 0 ? live.exits : null;
						if (!keyed && !exits && live.source !== 'local') return null;
						return (
							<span key={id} className="mr-2">
								{multi && <span className="text-ink-600">{name}: </span>}
								{keyed && (
									<>
										on {live.busy_keys.length} key{live.busy_keys.length === 1 ? '' : 's'}
										{live.per_key_max ? ` (max ${live.per_key_max}/key)` : ''} ·{' '}
										<span className={live.waiting > 0 ? 'text-ember-700 font-medium' : ''}>{live.waiting} waiting</span>
									</>
								)}
								{live.source === 'local' && <span className="text-ember-700"> · Redis down: one replica only</span>}
								{exits && <SocExitsStrip exits={exits} />}
							</span>
						);
					})}
				</span>
			</div>
			<div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
				<div className="overflow-x-auto rounded border border-ink-200">
					<table className="w-full text-micro tabular-nums">
						<thead className="bg-ink-50 text-ink-600">
							<tr>
								<th className="px-2 py-1 text-left font-medium">Model</th>
								{multi && <th className="px-2 py-1 text-left font-medium">Source</th>}
								<th className="px-2 py-1 text-right font-medium" title="Requests in flight right now, including those still waiting for their first token (prefill or the provider's queue)">Live</th>
								<th className="px-2 py-1 text-right font-medium" title="Streams producing tokens: last-5-min average (tok/s ÷ tok/s/stream), never more than Live. Live minus this is roughly how many are waiting for a first token.">Generating</th>
								<th className="px-2 py-1 text-right font-medium" title="Output tokens in the last 5 min ÷ 300 s (an average, not right now)">out tok/s</th>
								<th className="px-2 py-1 text-right font-medium" title="Prompt tokens in the last 5 min ÷ 300 s, cache re-reads included. Every turn re-sends the conversation, so this is usually 50-100x the output rate.">in tok/s</th>
								<th className="px-2 py-1 text-right font-medium" title="How fast one stream decodes once it has started: output tokens ÷ time spent generating (excludes the wait for the first token)">tok/s/stream</th>
								<th className="px-2 py-1 text-right font-medium" title="Average time to first token (streaming requests)">TTFT</th>
							</tr>
						</thead>
						<tbody>
							{active.map((r) => {
								const k = modelKey(r.srcId, r.model);
								const liveN = liveOf(r.srcId, r.model);
								return (
									<tr key={k} className="border-t border-ink-100">
										<td className="px-2 py-1">
											<span className="mr-1.5 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: color(k) }} />
											<span className="text-ink-700">{r.model}</span>
											{r.errors > 0 && <ErrCount errors={r.errors} reasons={(r as { error_reasons?: SocErrorReason[] }).error_reasons} />}
										</td>
										{multi && <td className="px-2 py-1 text-ink-600">{r.srcName}</td>}
										<td className={`px-2 py-1 text-right ${liveN > 0 ? 'text-gold-700' : 'text-ink-600'}`}>{liveN}</td>
										<td className="px-2 py-1 text-right text-ink-700">{r.stream_tps > 0 ? `≈${genNow(r, r.srcId).toFixed(genNow(r, r.srcId) < 10 ? 1 : 0)}` : '—'}</td>
										<td className="px-2 py-1 text-right font-medium text-ink-900">{r.agg_out_tps.toFixed(1)}</td>
										<td className="px-2 py-1 text-right text-ink-700">{r.in_tokens > 0 ? fmtTps(inTps(r)) : '—'}</td>
										<td className="px-2 py-1 text-right text-ink-700">{r.stream_tps > 0 ? r.stream_tps.toFixed(1) : '—'}</td>
										<td className="px-2 py-1 text-right text-ink-600">{r.avg_ttft_ms > 0 ? `${(r.avg_ttft_ms / 1000).toFixed(2)}s` : '—'}</td>
									</tr>
								);
							})}
							{active.length === 0 && (
								<tr className="border-t border-ink-100">
									<td className="px-2 py-1 text-ink-600" colSpan={multi ? 8 : 7}>Idle in the last 5 min.</td>
								</tr>
							)}
							{idle.length > 0 && (
								<tr className="border-t border-ink-100">
									<td className="px-2 py-1 text-nano text-ink-600" colSpan={multi ? 8 : 7} title={idle.join(', ')}>
										+{idle.length} idle: {idle.join(', ')}
									</td>
								</tr>
							)}
						</tbody>
					</table>
				</div>
				<div className="flex min-w-0 flex-col rounded border border-ink-200 px-2.5 py-1.5">
					<div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-nano text-ink-600">
						<span className="font-medium text-ink-600">output tok/s per minute</span>
						{keys.map((m) => (
							<span key={m} className="inline-flex items-center gap-1">
								<span className="inline-block h-2 w-2 rounded-sm" style={{ background: color(m) }} />
								{keyLabel(m)}
							</span>
						))}
						<span className="ml-auto tabular-nums">
							peak {peak.toFixed(1)}
							{bucketMin > 1 ? ` · ${bucketMin}-min avg bars` : ''}
						</span>
					</div>
					<div className="mt-1 flex flex-1 gap-1" style={{ minHeight: 56 }}>
					{/* y-axis: HTML, not SVG text, so it isn't stretched by preserveAspectRatio="none" */}
					<div className="flex w-8 shrink-0 flex-col justify-between text-right text-nano leading-none tabular-nums text-ink-600">
						<span>{fmtTps(max)}</span>
						<span>{fmtTps(max / 2)}</span>
						<span>0</span>
					</div>
					<svg
						viewBox={`0 0 ${W} ${H}`}
						preserveAspectRatio="none"
						className="block w-full flex-1"
						role="img"
						aria-label={`${sources.map((s) => s.name).join(' + ')}: output tokens per second, last ${windowLabel}`}
					>
						<line x1={0} y1={0.5} x2={W} y2={0.5} stroke={ink["100"]} strokeWidth={1} vectorEffect="non-scaling-stroke" />
						<line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke={ink["100"]} strokeWidth={1} vectorEffect="non-scaling-stroke" />
						<line x1={0} y1={H - 0.5} x2={W} y2={H - 0.5} stroke={ink["300"]} strokeWidth={1} vectorEffect="non-scaling-stroke" />
						{stacks.map((s, i) => {
							let y = H;
							return (
								<g key={i}>
									<title>{`${new Date(s.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}  ` + Array.from(s.vals.entries()).map(([m, v]) => `${keyLabel(m)} ${v.toFixed(1)} tok/s`).join(' · ')}</title>
									{keys.map((m) => {
										const v = s.vals.get(m) || 0;
										if (v <= 0) return null;
										const h = Math.max(1, (v / max) * (H - 2));
										y -= h;
										return <rect key={m} x={i * bw + 0.5} y={y} width={Math.max(1, bw - 1)} height={h} fill={color(m)} />;
									})}
								</g>
							);
						})}
					</svg>
					</div>
					<div className="flex justify-between pl-9 text-nano tabular-nums text-ink-600">
						<span>−{windowLabel}</span>
						<span>−{minutes >= 120 ? `${Math.round(minutes / 120)}h` : `${Math.round(minutes / 2)}m`}</span>
						<span>now</span>
					</div>
				</div>
			</div>
		</div>
	);
}

// ThroughputPanel — what every serving path is doing right now, in one place:
// the Anthropic account pool, the NUS SoC gateway (lumid-llm tier 0 for
// deepseek/qwen), and the on-prem GPU backends. Self-contained (own fetches and
// poll) so a slow source can't blank the page; each source hides on its own failure.
const THROUGHPUT_WINDOWS = [
	[60, '1h'],
	[360, '6h'],
	[1440, '24h'],
] as const;

function ThroughputPanel({ show, pub = false }: { show: 'main' | 'onprem'; pub?: boolean }) {
	const [minutes, setMinutes] = useState<number>(() => {
		try {
			const v = Number(localStorage.getItem('code.throughputMinutes'));
			return THROUGHPUT_WINDOWS.some(([m]) => m === v) ? v : 60;
		} catch {
			return 60;
		}
	});
	const pickMinutes = (m: number) => {
		setMinutes(m);
		try {
			localStorage.setItem('code.throughputMinutes', String(m));
		} catch {
			/* not remembered */
		}
	};
	const [claude, setClaude] = useState<SocUsageResp | null>(null);
	const [soc, setSoc] = useState<SocUsageResp | null>(null);
	const [onprem, setOnprem] = useState<SocUsageResp | null>(null);
	const load = useCallback(() => {
		// 'main' (Overview) = Claude pool + SoC gateway; 'onprem' (Users / Keys) = the on-prem GPU backends.
		if (show === 'main') {
			fetchModelUsage('claude', minutes, pub).then(setClaude).catch(() => setClaude(null));
			// pub = redacted: no per-key ids, exits or error reasons (identity /me/code/soc-usage).
			fetchSocUsage(minutes, pub).then(setSoc).catch(() => setSoc(null));
			return;
		}
		fetchModelUsage('onprem', minutes)
			.then((u) => {
				// gmk-vl is hidden by operator request (2026-11-07), like the old on-prem panel.
				const keep = (m: string) => m !== 'gmk-vl';
				const streams = Object.fromEntries(Object.entries(u.live?.streams || {}).filter(([m]) => keep(m)));
				setOnprem({
					...u,
					// Same nil-slice-as-null trap as ThroughputSource. Without the
					// guard a null here rejects this handler and the on-prem panel
					// silently blanks (the network request itself succeeded).
					series: (u.series ?? []).filter((p) => keep(p.model)),
					summary: (u.summary ?? []).filter((p) => keep(p.model)),
					live: u.live ? ({ ...u.live, streams } as any) : null,
				});
			})
			.catch(() => setOnprem(null));
	}, [minutes, show, pub]);
	useEffect(() => {
		load();
		const t = setInterval(load, 30000);
		return () => clearInterval(t);
	}, [load]);
	// Sources on this instance together, last 5 min. Output alone is ~1% of what is served; show input beside it.
	const allSummary = (show === 'main' ? [claude, soc] : [onprem]).flatMap((u) => u?.summary ?? []);
	const outNow = allSummary.reduce((a, r) => a + r.agg_out_tps, 0);
	const inNow = allSummary.reduce((a, r) => a + inTps(r), 0);
	// Overview draws Claude pool + SoC gateway as ONE table and ONE stacked chart (they share the
	// same model list, so two side-by-side blocks repeated the same axes twice); the Source column
	// and legend keep the two apart. Users / Keys keeps the single on-prem GPU block.
	const entries: ThroughputEntry[] = (show === 'main'
		? [
				claude && { id: 'claude', name: 'Claude pool', long: 'Claude pool (Anthropic accounts)', usage: claude },
				soc && { id: 'soc', name: 'SoC gateway', long: 'SoC gateway (lumid-llm tier 0)', usage: soc },
			]
		: [onprem && { id: 'onprem', name: 'On-prem GPUs', long: 'On-prem GPUs (lumid-llm backends)', usage: onprem }]
	).filter((e): e is ThroughputEntry => !!e);
	return (
		<section className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-sm font-medium text-ink-800">
					{show === 'main' ? 'Throughput' : 'On-prem GPU throughput'}
					<span className="ml-2 text-micro font-normal text-ink-600">
						table: last 5 min · chart: output tok/s
					</span>
					{allSummary.length > 0 && (
						<span
							className="ml-2 text-micro font-normal tabular-nums text-ink-700"
							title="All sources, average over the last 5 min. Input counts every prompt token, cache re-reads included, which is why it dwarfs output and why the all-time total grows far faster than output tok/s suggests."
						>
							· {show === 'main' ? 'Claude + SoC' : 'on-prem'}: {fmtTps(outNow)} out + {fmtTps(inNow)} in tok/s
						</span>
					)}
				</h2>
				<div className="inline-flex overflow-hidden rounded border border-ink-200 text-micro" role="group" aria-label="Chart window">
					{THROUGHPUT_WINDOWS.map(([m, label]) => (
						<button
							key={m}
							onClick={() => pickMinutes(m)}
							aria-pressed={minutes === m}
							className={`px-2 py-0.5 tabular-nums ${minutes === m ? 'bg-ink-800 text-white' : 'bg-card text-ink-600 hover:bg-ink-50'}`}
						>
							{label}
						</button>
					))}
				</div>
			</div>
			{entries.length > 0 && <ThroughputSource sources={entries} />}
		</section>
	);
}

// SocKeysPanel — pooled NUS SoC LLM gateway keys (SOCLAAS_API_KEY).
//
// Each SoC key is personal with a DAILY usage limit; claude-proxy rotates
// across every active key for the SoC-routed models (SOC_DeepSeek_V4.1_flash)
// and benches one until the next reset when it reports its limit. Importing
// more keys = more daily capacity. Keys are verified against the gateway
// before they are stored, stored encrypted, and never shown back.
function SocKeysPanel() {
	const [data, setData] = useState<SocKeysResp | null>(null);
	const [err, setErr] = useState('');
	const [key, setKey] = useState('');
	const [label, setLabel] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
	const [usage, setUsage] = useState<SocUsageResp | null>(null);

	const load = useCallback(() => {
		fetchSocKeys()
			.then((d) => { setData(d); setErr(''); })
			.catch((e: any) => setErr(String(e?.response?.data?.message || e?.message || e)));
		// TKPS is best-effort: an older identity without the route just hides it.
		fetchSocUsage(60).then(setUsage).catch(() => setUsage(null));
	}, []);
	useEffect(() => {
		load();
		const t = setInterval(load, 30000);
		return () => clearInterval(t);
	}, [load]);
	const todayByKey = new Map((usage?.keys_today || []).map((k) => [k.key_id, k]));
	// key_id 0 = claude-proxy's fallback key (Secret claude-proxy-env SOC_DEEPSEEK_KEY), used only
	// while the pool has no usable key. Its traffic is real, so it gets its own row + the total.
	const fallbackToday = todayByKey.get(0);
	const totalToday = (usage?.keys_today || []).reduce(
		(a, k) => ({ requests: a.requests + k.requests, in: a.in + k.in_tokens, out: a.out + k.out_tokens }),
		{ requests: 0, in: 0, out: 0 },
	);

	const add = async () => {
		if (!key.trim()) return;
		setBusy(true);
		setMsg(null);
		try {
			const r = await adminAddSocKey(key.trim(), label.trim());
			setMsg({ ok: true, text: r.created ? 'Key verified and added to the pool.' : 'Key was already pooled — refreshed and re-enabled.' });
			setKey('');
			setLabel('');
			load();
		} catch (e: any) {
			setMsg({ ok: false, text: String(e?.response?.data?.message || e?.message || e) });
		} finally {
			setBusy(false);
		}
	};
	const del = async (id: number) => {
		if (!window.confirm('Remove this SoC key from the pool?')) return;
		try { await adminDeleteSocKey(id); load(); } catch (e: any) { setErr(String(e?.response?.data?.message || e?.message || e)); }
	};
	const reset = async (id: number) => {
		try { await adminResetSocKey(id); load(); } catch (e: any) { setErr(String(e?.response?.data?.message || e?.message || e)); }
	};

	const statusCls = (s: string) =>
		s === 'active' ? 'text-gold-700' : s === 'benched' ? 'text-ember-700' : 'text-brick-600';

	return (
		<section className="space-y-2">
			<h2 className="text-sm font-medium text-ink-800">
				SoC API keys
				<span className="ml-2 text-micro font-normal text-ink-600">
					{data ? `${data.active} active of ${data.total}` : '…'} · each key has a daily limit; the proxy rotates across all active keys
					{usage?.live?.per_key_max ? ` · up to ${usage.live.per_key_max} requests per key` : ''}
				</span>
			</h2>

			<div className="flex flex-wrap items-center gap-2">
				<input
					type="password"
					autoComplete="off"
					value={key}
					onChange={(e) => setKey(e.target.value)}
					placeholder="SOCLAAS_API_KEY (clsk_…)"
					className="w-72 rounded border border-ink-300 px-2 py-1 text-micro font-mono"
				/>
				<input
					value={label}
					onChange={(e) => setLabel(e.target.value)}
					placeholder="label (optional, e.g. whose key)"
					className="w-48 rounded border border-ink-300 px-2 py-1 text-micro"
				/>
				<button
					onClick={add}
					disabled={busy || !key.trim()}
					className="inline-flex items-center gap-1 rounded bg-ink-800 px-2.5 py-1 text-micro text-white disabled:opacity-40"
				>
					{busy ? <Loader2 size={12} className="animate-spin" /> : <UserPlus size={12} />} Import key
				</button>
				<span className="text-micro text-ink-600">
					Get one at <a href="https://soclaas-portal.comp.nus.edu.sg/" target="_blank" rel="noreferrer" className="hover:underline">soclaas-portal</a> (NUS network).
				</span>
			</div>
			{msg && <div className={`text-micro ${msg.ok ? 'text-gold-700' : 'text-brick-600'}`}>{msg.text}</div>}
			{err && <div className="text-micro text-brick-600">SoC keys unavailable: {err}</div>}

			{Array.isArray(usage?.live?.exits) && usage!.live!.exits!.length > 0 && <SocExitsTable exits={usage!.live!.exits!} />}

			{data && data.keys.length > 0 && (
				<div className="rounded border border-ink-200 overflow-x-auto">
					<table className="w-full text-micro">
						<thead className="bg-ink-50 text-ink-600">
							<tr>
								<th className="text-left font-medium px-2.5 py-1">Key</th>
								<th className="text-left font-medium px-2.5 py-1">Label</th>
								<th className="text-left font-medium px-2.5 py-1">Imported by</th>
								<th className="text-left font-medium px-2.5 py-1">Status</th>
								<th className="text-right font-medium px-2.5 py-1" title="Since 00:00 SGT (the assumed daily-limit reset)">Req today</th>
								<th className="text-right font-medium px-2.5 py-1" title="Input / output tokens since 00:00 SGT">Tokens today</th>
								<th className="text-left font-medium px-2.5 py-1">Last used</th>
								<th className="px-2.5 py-1" />
							</tr>
						</thead>
						<tbody>
							{data.keys.map((k) => (
								<tr key={k.id} className="border-t border-ink-100">
									<td className="px-2.5 py-1 font-mono text-ink-600">#{k.id} {k.key_hint}</td>
									<td className="px-2.5 py-1">{k.label || '—'}</td>
									<td className="px-2.5 py-1 text-ink-600">{k.owner_email || '—'}</td>
									<td className={`px-2.5 py-1 ${statusCls(k.status)}`} title={k.bench_reason || ''}>
										{k.status}
										{k.status === 'active' && usage?.live?.busy_keys.includes(k.id) ? <span className="text-gold-700"> · busy</span> : null}
										{k.status === 'benched' && k.bench_until ? ` · back in ${fmtTime(k.bench_until)}` : ''}
										{k.status === 'dead' ? ' · re-import to restore' : ''}
									</td>
									<td className="px-2.5 py-1 text-right tabular-nums">{fmtCount(todayByKey.get(k.id)?.requests ?? 0)}</td>
									<td className="px-2.5 py-1 text-right tabular-nums text-ink-600">
										{fmtCount(todayByKey.get(k.id)?.in_tokens ?? 0)} / {fmtCount(todayByKey.get(k.id)?.out_tokens ?? 0)}
									</td>
									<td className="px-2.5 py-1 text-ink-600">
										{k.last_used_at ? new Date(k.last_used_at).toLocaleString() : '—'}
									</td>
									<td className="px-2.5 py-1 text-right whitespace-nowrap">
										{k.status !== 'active' && (
											<button onClick={() => reset(k.id)} title="Clear bench" className="mr-2 text-ink-600 hover:text-ink-700">
												<RotateCcw size={12} />
											</button>
										)}
										<button onClick={() => del(k.id)} title="Remove" className="text-ink-600 hover:text-brick-600">
											<Trash2 size={12} />
										</button>
									</td>
								</tr>
							))}
							{fallbackToday && (
								<tr className="border-t border-ink-100 text-ink-600">
									<td className="px-2.5 py-1 font-mono">#0 fallback</td>
									<td className="px-2.5 py-1" colSpan={3}>proxy env key — used only when the pool has no usable key</td>
									<td className="px-2.5 py-1 text-right tabular-nums">{fmtCount(fallbackToday.requests)}</td>
									<td className="px-2.5 py-1 text-right tabular-nums">
										{fmtCount(fallbackToday.in_tokens)} / {fmtCount(fallbackToday.out_tokens)}
									</td>
									<td className="px-2.5 py-1" colSpan={2} />
								</tr>
							)}
							<tr className="border-t border-ink-200 bg-ink-50 font-medium text-ink-700">
								<td className="px-2.5 py-1" colSpan={4}>Total today (since 00:00 SGT)</td>
								<td className="px-2.5 py-1 text-right tabular-nums">{fmtCount(totalToday.requests)}</td>
								<td className="px-2.5 py-1 text-right tabular-nums">
									{fmtCount(totalToday.in)} / {fmtCount(totalToday.out)}
								</td>
								<td className="px-2.5 py-1" colSpan={2} />
							</tr>
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

// FieldBoxPanel — per-field-box traffic + relay health.
//
// The via_relay column is the operational point, not the bytes: a labelled box
// showing "direct" turns means its account egressed from the CLUSTER, not the
// box, and the whole reason the field boxes exist is silently not happening.
// Nothing else in the product surfaces that.
function FieldBoxPanel() {
	const [data, setData] = useState<ClaudeFieldBoxResp | null>(null);
	// 1h by default: this panel is read to answer "what is happening now" —
	// is a box carrying traffic, is anything bypassing its relay. A 24h window
	// buries a routing regression that started ten minutes ago under a day of
	// healthy history. Wider windows stay one click away.
	const [hours, setHours] = useState(1);
	const [err, setErr] = useState('');

	useEffect(() => {
		let alive = true;
		fetchClaudeFieldBoxes(hours)
			.then((d) => { if (alive) { setData(d); setErr(''); } })
			.catch((e) => { if (alive) setErr(String(e)); });
		return () => { alive = false; };
	}, [hours]);

	if (err) return <div className="text-micro text-brick-600">Field-box traffic unavailable: {err}</div>;
	if (!data) return <div className="text-micro text-ink-600">Loading field-box traffic…</div>;

	const degraded = data.totals.degraded_turns;

	return (
		<section className="space-y-2">
			<div className="flex items-center justify-between">
				<h2 className="text-sm font-medium text-ink-800">
					Field-box traffic
					<span className="ml-2 text-micro font-normal text-ink-600">
						{fmtCount(data.totals.homed_users)} users placed ·{' '}
						{fmtCount(data.totals.active_users)} active ·{' '}
						{fmtBytes(data.totals.request_bytes + data.totals.response_bytes)} over {data.window_hours}h
					</span>
				</h2>
				<select
					value={hours}
					onChange={(e) => setHours(Number(e.target.value))}
					className="rounded border border-ink-300 px-1.5 py-0.5 text-micro"
				>
					<option value={1}>1h</option>
					<option value={24}>24h</option>
					<option value={168}>7d</option>
				</select>
			</div>

			{degraded > 0 && (
				<div className="rounded border border-ember-300 bg-ember-50 px-2.5 py-1.5 text-micro text-ember-900">
					<span className="font-medium">{fmtCount(degraded)} turns bypassed their field box.</span>{' '}
					Those requests left from the cluster IP, not the box the account is labelled for —
					check <code>LUMID_CLAUDE_FIELD_RELAYS</code> and the relay containers. (Accounts on
					<span className="font-mono"> central</span> egress from the cluster by design and are not counted here.)
				</div>
			)}

			<div className="rounded border border-ink-200 overflow-x-auto">
				<table className="w-full min-w-[640px] text-micro">
					<thead className="bg-ink-50 text-ink-600">
						<tr>
							<th className="text-left  font-medium px-2.5 py-1">Box</th>
							{/* Users before the byte columns on purpose: rebalancing is
							    decided on people first, load second. Rendered
							    "homed/active" — placement, then who actually showed up. */}
							<th className="text-right font-medium px-2.5 py-1" title="Homed / active users">
								Users
							</th>
							<th className="text-right font-medium px-2.5 py-1">In</th>
							<th className="text-right font-medium px-2.5 py-1">Out</th>
							<th className="text-right font-medium px-2.5 py-1">Turns</th>
							{/* NOT the quota number, and deliberately not called "Tokens".
							    This column is raw input+output from claude_session_turns,
							    which (a) is only written for users who have session
							    recording ON, (b) has no cache columns at all, so cached
							    prompt tokens land inside "input", and (c) applies no model
							    weighting. The per-user table and the caps use
							    ClaudeWeightedTokensSQL over usage_events instead — the same
							    expression the proxy's admission gate uses. Over one 7-day
							    window the two read 1.55B vs 94.7M on "input" alone, so
							    presenting both as "Tokens" invited exactly the comparison
							    that cannot hold. */}
							<th
								className="text-right font-medium px-2.5 py-1"
								title={
									'Raw input+output from RECORDED turns only — not a quota figure.\n' +
									'• Only counts users with session recording enabled\n' +
									'• Excludes cache read/write tokens (usually the bulk of the draw)\n' +
									'• No model weighting\n' +
									'For quota, read the per-user table below.'
								}
							>
								Recorded tok
							</th>
							<th className="text-left  font-medium px-2.5 py-1">Routing</th>
						</tr>
					</thead>
					<tbody>
						{data.boxes.length === 0 && (
							<tr><td colSpan={7} className="px-2.5 py-2 text-ink-600">No recorded turns in this window.</td></tr>
						)}
						{data.boxes.map((b) => {
							const labelled = b.field_box !== '';
							const idle = b.turns === 0;
								const isCentral = b.field_box === 'central';
								const bad = labelled && !isCentral && b.not_via_relay > 0;
							return (
								<tr
										key={b.field_box || '(direct)'}
										className={`border-t border-ink-100 ${idle ? 'opacity-60' : ''}`}
									>
									<td className="px-2.5 py-1 font-medium text-ink-800">
										{b.field_box || <span className="text-ink-600">(direct)</span>}
										{b.fingerprint && (
											<span
												className="ml-1.5 rounded bg-ink-100 px-1 py-0.5 font-mono text-nano font-normal text-ink-600 cursor-default"
												title={
													`${b.fingerprint.user_agent}\n` +
													`${b.fingerprint.os}/${b.fingerprint.arch} · ${b.fingerprint.runtime}\n` +
													(b.fingerprint.override
														? 'explicit override — does not rotate'
														: b.fingerprint.rotates_at
															? `rotates ${new Date(b.fingerprint.rotates_at).toLocaleDateString()}`
															: '')
												}
											>
												{b.fingerprint.package_version}
											</span>
										)}
									</td>
									<td
										className={`px-2.5 py-1 text-right font-mono ${b.homed_users > 0 ? 'text-ink-800' : 'text-ink-600'}`}
										title={
											`${b.homed_users} user(s) homed on this box's account (current placement) · ` +
											`${b.active_users} distinct user(s) actually routed through it in this window`
										}
									>
										{fmtCount(b.homed_users)}
										<span className="ml-1 font-normal text-ink-600">/{fmtCount(b.active_users)}</span>
									</td>
									<td className="px-2.5 py-1 text-right font-mono text-ink-600">{fmtBytes(b.request_bytes)}</td>
									<td className="px-2.5 py-1 text-right font-mono text-ink-600">{fmtBytes(b.response_bytes)}</td>
									<td className="px-2.5 py-1 text-right font-mono text-ink-600">{fmtCount(b.turns)}</td>
									<td
										className="px-2.5 py-1 text-right font-mono text-ink-600"
										title={
											'Recorded turns only, raw input+output, no cache, no model weighting — ' +
											'not comparable to the per-user token figures below.'
										}
									>
										{fmtCount(b.input_tokens + b.output_tokens)}
									</td>
									<td className="px-2.5 py-1">
										{idle ? (
											// A configured box with no turns in this window. Must NOT
											// render "all relayed" — that would be a health claim about
											// traffic that never happened.
											<span className="text-ink-600">no traffic</span>
										) : !labelled ? (
											<span className="text-ink-600">direct by design</span>
										) : isCentral ? (
											// central is cluster-direct by design — via_relay is always
											// false, so "direct" is the honest neutral rendering, not a
											// degradation flag.
											<span className="text-ink-600">direct</span>
										) : bad ? (
											<span className="text-ember-600">
												{fmtCount(b.via_relay)} relayed · {fmtCount(b.not_via_relay)} direct
											</span>
										) : (
											<span className="text-gold-700">all relayed</span>
										)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
			<details className="text-nano text-ink-600">
				<summary className="cursor-pointer select-none hover:text-ink-600">What these columns mean</summary>
				<p className="mt-1">
				Users read <span className="font-mono">homed/active</span>: homed is who is assigned to the
				box's account right now (the balancing number, not windowed); active is who actually routed
				through it in the window. Active overlaps between boxes because leases rotate, and misses
				users who opted out of transcript recording — read it as a floor.
				Sizes are true wire bytes, unaffected by the transcript cap.
				{' '}<span className="font-mono">Recorded tok</span> is raw input+output from those same
				recorded turns — it excludes cache tokens and applies no model weighting, so it is a
				traffic-shape indicator and <strong>not</strong> a quota figure. Quota is the weighted
				per-user number below, computed with the same expression the proxy's admission gate uses.
				{data.signal_since
					? ` Routing verified for turns since ${new Date(data.signal_since).toLocaleString()}.`
					: ' Routing verification has no data yet.'}
				</p>
			</details>
		</section>
	);
}

// ── Add-account modal ──────────────────────────────────────────────

function AddAccountModal({
	onClose, onAdded, prefillEmail, prefillLabel, prefillPool, takenLabels, pools,
}: {
	onClose: () => void; onAdded: () => void; prefillEmail?: string; prefillLabel?: string;
	// The account's CURRENT pool_id on a re-add. Without this the pool select
	// silently defaulted to "default" on every re-add — a credential fenced
	// into a restricted pool would get pulled back into default the next
	// time its token needed refreshing, undoing that isolation with no
	// warning. Undefined for a brand-new account (falls to "default").
	prefillPool?: string;
	// label -> the OTHER account(s) already using it (comma-joined). Informational
	// only — see the "multiple accounts, one field box" note below. This account's
	// own current label, on a re-add, is excluded by the caller so it doesn't warn
	// about itself.
	takenLabels?: Record<string, string>;
	// Every pool this account could join. Pre-selects "default" so the
	// zero-disruption path (never create a second pool) needs no extra click.
	pools: ClaudePool[];
}) {
	const [email,        setEmail]        = useState(prefillEmail ?? '');
	const [token,        setToken]        = useState('');
	const [refreshToken, setRefreshToken] = useState('');
	const [label,        setLabel]        = useState(prefillLabel ?? '');
	const [poolId,       setPoolId]       = useState(prefillPool ?? 'default');
	// Custom mode = free-text entry for a field box not yet in KNOWN_FIELD_BOXES
	// (e.g. onboarding a third box ahead of adding it to the known list).
	const [customLabel,  setCustomLabel]  = useState(!!prefillLabel && !KNOWN_FIELD_BOXES.includes(prefillLabel));
	const [busy,         setBusy]         = useState(false);
	const [msg,          setMsg]          = useState<{ ok: boolean; text: string } | null>(null);

	const submit = async () => {
		const e = email.trim().toLowerCase();
		const t = token.trim();
		const rt = refreshToken.trim() || undefined;
		const lb = label.trim() || undefined;
		if (!e || !t) { setMsg({ ok: false, text: 'Email and token are required.' }); return; }
		// Sharing a label across accounts is ALLOWED: claude-proxy's fingerprint
		// and relay machinery are keyed by label, not by account, so N accounts
		// on one field box already present correctly as one shared client
		// identity / egress IP — that's not a workaround, it's the intended
		// anti-fingerprinting shape. No blocking check here on purpose; the
		// "already used by" note below is informational, not a validation error.
		setBusy(true);
		setMsg(null);
		try {
			const r = await adminAddClaudeToken(e, t, rt, lb, poolId !== 'default' ? poolId : undefined);
			if (r.valid && r.stored) {
				const extra = rt ? ' Auto-refresh enabled.' : '';
				const boxNote = lb === 'central'
					? ` Tagged "central" — egresses direct from the cluster, no relay hop.`
					: (lb ? ` Tagged "${lb}" — routes via that field box's relay.` : '');
				setMsg({ ok: true, text: `Token stored for ${r.email}.${extra}${boxNote} Quota will refresh within 5 min.` });
				setTimeout(() => { onClose(); onAdded(); }, 1800);
			} else if (!r.valid) {
				setMsg({ ok: false, text: `Invalid token: ${r.reason}` });
			} else {
				setMsg({ ok: false, text: r.reason || 'Unknown error' });
			}
		} catch (err: any) {
			setMsg({ ok: false, text: String(err?.response?.data?.message || err?.message || err) });
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/30">
			<div className="w-full max-w-md rounded-xl border border-ink-200 bg-card shadow-lg p-5 mx-4">
				<div className="flex items-center justify-between mb-4">
					<h2 className="font-semibold text-ink-800 flex items-center gap-2">
						<UserPlus className="w-4 h-4 text-gold-600" />
						Connect Claude account
					</h2>
					<button onClick={onClose} className="text-ink-600 hover:text-ink-700">
						<X className="w-4 h-4" />
					</button>
				</div>
				<p className="text-xs text-ink-600 mb-2">
					Mint the token in a <strong>throwaway HOME</strong>, so your own Claude session is
					never touched and no second copy is left behind. Run this whole block:
				</p>
				<ol className="text-xs text-ink-600 space-y-1.5 mb-3 list-none">
					<li><span className="font-mono bg-ink-100 px-1 rounded mr-1">1</span> Paste the block — it signs in as the target user inside a temporary directory</li>
					<li><span className="font-mono bg-ink-100 px-1 rounded mr-1">2</span> Copy both tokens from the output into the fields below</li>
					<li><span className="font-mono bg-ink-100 px-1 rounded mr-1">3</span> The directory is deleted on the last line — nothing to undo, nothing to log out of</li>
				</ol>
				<pre className="text-micro font-mono bg-ink-900 text-gold-700 rounded px-3 py-2 mb-1 select-all overflow-x-auto">
{`D=$(mktemp -d)
HOME=$D claude auth login
HOME=$D node -e "const c=JSON.parse(require('fs').readFileSync(process.env.HOME+'/.claude/.credentials.json','utf8')).claudeAiOauth;console.log('access:',c.accessToken,'\\nrefresh:',c.refreshToken)"
rm -rf "$D"`}
				</pre>
				<div className="text-xs text-brick-700 bg-brick-50 border border-brick-200 rounded px-2.5 py-2 mb-3">
					<strong>Never run <code className="font-mono">claude auth logout</code> for a pooled account.</strong>{" "}
					Logout revokes the token family on Anthropic's side, destroying the credential you just
					copied — an account added on 2026-08-15 died 3 minutes later this way. Equally, never mint
					into your normal <code className="font-mono">~/.claude</code>: if the credential stays there,
					your own Claude Code refreshes it on its own schedule, rotates the family, and the pool's
					copy dies hours later (this killed two more accounts). Discarding is safe; revoking and
					sharing are not.
				</div>
				<p className="text-xs text-ink-600 mb-4">
					Access token starts with <code className="font-mono bg-ink-100 px-1 rounded">sk-ant-oat01-</code>.
					Adding the refresh token enables <strong>auto-renewal</strong> when the access token expires.
					The pool must be the <strong>only</strong> holder of this credential.
				</p>
				<div className="space-y-3">
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">User email</label>
						<input
							type="email"
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							placeholder="user@example.com"
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400"
						/>
					</div>
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">Claude OAuth access token</label>
						<input
							type="password"
							value={token}
							onChange={(e) => setToken(e.target.value)}
							placeholder="sk-ant-oat01-…"
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-gold-400"
						/>
					</div>
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">
							Refresh token <span className="text-ink-600 font-normal">(optional — enables auto-renewal)</span>
						</label>
						<input
							type="password"
							value={refreshToken}
							onChange={(e) => setRefreshToken(e.target.value)}
							placeholder="paste refresh token here…"
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-gold-400"
						/>
					</div>
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">
							Egress <span className="text-ink-600 font-normal">(optional)</span>
						</label>
						<select
							value={customLabel ? '__custom__' : label}
							onChange={(e) => {
								if (e.target.value === '__custom__') { setCustomLabel(true); setLabel(''); }
								else { setCustomLabel(false); setLabel(e.target.value); }
							}}
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400"
						>
							<option value="">— none (adopts a field box automatically) —</option>
							<option value="central">central — direct from the cluster (sg-sin1)</option>
							{KNOWN_FIELD_BOXES.filter((b) => b !== 'central').map((box) => {
								const usedBy = takenLabels?.[box];
								return (
									<option key={box} value={box}>
										{box}{usedBy ? ` — also used by ${usedBy}` : ''}
									</option>
								);
							})}
							<option value="__custom__">Other…</option>
						</select>
						{label === 'central' && (
							<p className="text-micro text-ember-600 mt-1">
								Egresses DIRECT from the shared cluster IP (sg-sin1) — no relay hop. This IP also carries the pool's
								OAuth-refresh and quota-probe traffic, and several accounts on <span className="font-mono">central</span> are
								mutually attributable in a way several accounts on one field box are not (the field boxes carry nothing else).
							</p>
						)}
						{label && label !== 'central' && takenLabels?.[label] && !customLabel && (
							<p className="text-micro text-ink-600 mt-1">
								"{label}" is already used by {takenLabels[label]} — accounts sharing a field box present as one
								client identity (same egress IP, same fingerprint), which is fine and often the point.
							</p>
						)}
						{customLabel && (
							<input
								type="text"
								value={label}
								onChange={(e) => setLabel(e.target.value)}
								placeholder="new field-box label"
								autoFocus
								className="w-full mt-2 rounded border border-ink-300 px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-gold-400"
							/>
						)}
						<p className="text-micro text-ink-600 mt-1">
							Tags this account's egress network. A field box routes through that box's relay; <span className="font-mono">central</span> egresses
							direct from the cluster; "none" adopts a hashed field box automatically.
						</p>
					</div>
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">Pool</label>
						<select
							value={poolId}
							onChange={(e) => setPoolId(e.target.value)}
							disabled={pools.length === 0}
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400 disabled:opacity-50"
						>
							{pools.length === 0
								? <option value={poolId}>loading pools…</option>
								: pools.map((p) => (
									<option key={p.id} value={p.id}>{p.name}</option>
								))}
						</select>
						<p className="text-micro text-ink-600 mt-1">
							Who may draw on this account — a different axis from the field box above (that's egress routing, this is access).
						</p>
					</div>
					{msg && (
						<div className={`text-xs rounded px-2.5 py-2 ${msg.ok ? 'bg-gold-50 border border-gold-200 text-gold-800' : 'bg-brick-50 border border-brick-200 text-brick-800'}`}>
							{msg.text}
						</div>
					)}
					<div className="flex justify-end gap-2 pt-1">
						<button
							onClick={onClose}
							className="px-3 py-1.5 text-sm text-ink-600 hover:text-ink-800 transition"
						>
							Cancel
						</button>
						<button
							onClick={submit}
							disabled={busy}
							className="inline-flex items-center gap-1.5 rounded-md bg-gold-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-gold-800 disabled:opacity-50 transition"
						>
							{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
							Connect
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}

// ── Claude pools ────────────────────────────────────────────────────────
//
// A pool is a partition of the account table: its own accounts (an account
// belongs to exactly one pool) and its own member users (a user may belong
// to more than one — e.g. a second PAT scoped to a non-primary pool for
// testing). "distributed" mode is today's unchanged spread-load behavior;
// "conservative" fills accounts one at a time, saturating the first before
// touching the second.

function CreatePoolModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
	const [id,   setId]   = useState('');
	const [name, setName] = useState('');
	const [mode, setMode] = useState<'distributed' | 'conservative'>('distributed');
	const [ceiling, setCeiling] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg,  setMsg]  = useState<{ ok: boolean; text: string } | null>(null);

	const submit = async () => {
		const idTrim = id.trim().toLowerCase();
		const nameTrim = name.trim();
		if (!idTrim || !nameTrim) { setMsg({ ok: false, text: 'ID and name are required.' }); return; }
		// Matches the server's three-way sentinel (conservativeCeiling):
		// positive = explicit value, 0/blank = inherit the global default,
		// -1 = explicitly unlimited. Number("") is 0 (falls through to
		// "blank" below); Number("6a") is NaN, which must be rejected rather
		// than silently sent as `conservative_ceiling: null`.
		let ceilingVal: number | undefined;
		if (ceiling.trim() !== '') {
			const n = Number(ceiling);
			if (!Number.isInteger(n) || n < -1) {
				setMsg({ ok: false, text: 'Ceiling must be a positive integer, 0 (default), or -1 (no limit).' });
				return;
			}
			ceilingVal = n;
		}
		setBusy(true);
		setMsg(null);
		try {
			await adminCreateClaudePool(idTrim, nameTrim, mode, ceilingVal);
			onCreated();
		} catch (err: any) {
			setMsg({ ok: false, text: String(err?.response?.data?.message || err?.message || err) });
			setBusy(false);
		}
	};

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/30">
			<div className="w-full max-w-sm rounded-xl border border-ink-200 bg-card shadow-lg p-5 mx-4">
				<div className="flex items-center justify-between mb-4">
					<h2 className="font-semibold text-ink-800">New pool</h2>
					<button onClick={onClose} className="text-ink-600 hover:text-ink-700">
						<X className="w-4 h-4" />
					</button>
				</div>
				<div className="space-y-3">
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">
							ID <span className="text-ink-600 font-normal">(slug, immutable — used in PAT scopes)</span>
						</label>
						<input
							type="text"
							value={id}
							onChange={(e) => setId(e.target.value)}
							placeholder="eu-overflow"
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-gold-400"
						/>
					</div>
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">Name</label>
						<input
							type="text"
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="EU Overflow"
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400"
						/>
					</div>
					<div>
						<label className="block text-xs font-medium text-ink-600 mb-1">Mode</label>
						<select
							value={mode}
							onChange={(e) => setMode(e.target.value as 'distributed' | 'conservative')}
							className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400"
						>
							<option value="distributed">distributed — spread load across every account</option>
							<option value="conservative">conservative — fill accounts one at a time</option>
						</select>
					</div>
					{mode === 'conservative' && (
						<div>
							<label className="block text-xs font-medium text-ink-600 mb-1">
								Ceiling <span className="text-ink-600 font-normal">(users/account safety backstop — blank/0 = default, -1 = no limit)</span>
							</label>
							<input
								type="number"
								min={-1}
								step={1}
								value={ceiling}
								onChange={(e) => setCeiling(e.target.value)}
								placeholder="blank = default"
								className="w-full rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400"
							/>
						</div>
					)}
					{msg && (
						<div className="text-xs rounded px-2.5 py-2 bg-brick-50 border border-brick-200 text-brick-800">
							{msg.text}
						</div>
					)}
					<div className="flex justify-end gap-2 pt-1">
						<button onClick={onClose} className="px-3 py-1.5 text-sm text-ink-600 hover:text-ink-800 transition">
							Cancel
						</button>
						<button
							onClick={submit}
							disabled={busy}
							className="inline-flex items-center gap-1.5 rounded-md bg-gold-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-gold-800 disabled:opacity-50 transition"
						>
							{busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
							Create
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}

function PoolMembersModal({ pool, onClose, isSuper }: { pool: ClaudePool; onClose: () => void; isSuper: boolean }) {
	const [members, setMembers] = useState<ClaudePoolMember[] | null>(null);
	const [addInput, setAddInput] = useState('');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState('');

	const reload = useCallback(() => {
		fetchClaudePoolMembers(pool.id).then(setMembers).catch(() => {});
	}, [pool.id]);

	useEffect(() => { reload(); }, [reload]);

	const add = async () => {
		const v = addInput.trim();
		if (!v) return;
		setBusy(true);
		setErr('');
		try {
			await adminAddClaudePoolMember(pool.id, v);
			setAddInput('');
			reload();
		} catch (e: any) {
			setErr(String(e?.response?.data?.message || e?.message || e));
		} finally {
			setBusy(false);
		}
	};

	const remove = async (userSub: string) => {
		setBusy(true);
		setErr('');
		try {
			await adminRemoveClaudePoolMember(pool.id, userSub);
			reload();
		} catch (e: any) {
			setErr(String(e?.response?.data?.message || e?.message || e));
		} finally {
			setBusy(false);
		}
	};

	const setManager = async (userSub: string, next: boolean) => {
		if (next && !window.confirm(
			'Grant management of this pool to this member?\n\n' +
			"They will be able to pause and resume THIS pool's Claude accounts, and reset the usage " +
			"clock for THIS pool's members. Nothing outside this pool, and no other admin powers.",
		)) return;
		setBusy(true);
		setErr('');
		try {
			await adminSetClaudePoolManager(pool.id, userSub, next);
			reload();
		} catch (e: any) {
			setErr(String(e?.response?.data?.message || e?.message || e));
		} finally {
			setBusy(false);
		}
	};

	const setPrimary = async (userSub: string) => {
		setBusy(true);
		setErr('');
		try {
			await adminSetClaudePoolPrimary(pool.id, userSub);
			reload();
		} catch (e: any) {
			setErr(String(e?.response?.data?.message || e?.message || e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/30">
			<div className="w-full max-w-md rounded-xl border border-ink-200 bg-card shadow-lg p-5 mx-4">
				<div className="flex items-center justify-between mb-4">
					<h2 className="font-semibold text-ink-800">{pool.name} — members</h2>
					<button onClick={onClose} className="text-ink-600 hover:text-ink-700">
						<X className="w-4 h-4" />
					</button>
				</div>
				<div className="flex items-center gap-2 mb-3">
					<input
						type="text"
						value={addInput}
						onChange={(e) => setAddInput(e.target.value)}
						placeholder="user email or sub"
						className="flex-1 rounded border border-ink-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gold-400"
					/>
					<button
						onClick={add}
						disabled={busy || !addInput.trim()}
						className="shrink-0 rounded-md bg-gold-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-gold-800 disabled:opacity-50 transition"
					>
						Add
					</button>
				</div>
				{err && <p className="text-xs text-brick-600 mb-2">{err}</p>}
				<div className="rounded-lg border border-ink-200 divide-y divide-ink-100 max-h-80 overflow-y-auto">
					{members === null ? (
						<div className="p-3 text-xs text-ink-600 flex items-center gap-2">
							<Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
						</div>
					) : members.length === 0 ? (
						<div className="p-3 text-xs text-ink-600">No members yet.</div>
					) : (
						members.map((m) => (
							<div key={m.user_sub} className="flex items-center gap-2 px-2.5 py-1.5">
								<span className="flex-1 min-w-0 truncate text-xs text-ink-700" title={m.email}>
									{m.email}
								</span>
								{m.is_primary ? (
									<span className="shrink-0 rounded-full bg-plum-50 border border-plum-200 px-1.5 py-0.5 text-nano font-medium text-plum-700">
										primary
									</span>
								) : (
									<button
										onClick={() => setPrimary(m.user_sub)}
										disabled={busy}
										className="shrink-0 text-nano text-ink-600 underline hover:text-ink-600 disabled:opacity-50"
									>
										make primary
									</button>
								)}
								{/* Delegated management. super_admin only, matching where the
								    server puts the grant — a plain admin sees the state but
								    cannot change it, rather than a control that would 403. */}
								{isSuper ? (
									<select
										value={m.is_manager ? 'yes' : 'no'}
										onChange={(e) => setManager(m.user_sub, e.target.value === 'yes')}
										disabled={busy}
										title="Manage this pool's accounts: pause/resume them, and reset this pool's members' usage clocks"
										className={`shrink-0 rounded-full border px-1.5 py-0.5 text-nano font-medium disabled:opacity-50 ${
											m.is_manager
												? 'bg-plum-50 border-plum-200 text-plum-700'
												: 'bg-ink-50 border-ink-200 text-ink-600'
										}`}
									>
										<option value="no">manager: no</option>
										<option value="yes">manager: yes</option>
									</select>
								) : m.is_manager ? (
									<span className="shrink-0 rounded-full bg-plum-50 border border-plum-200 px-1.5 py-0.5 text-nano font-medium text-plum-700"
										title="Manages this pool's accounts (granting is super_admin only)">
										manager
									</span>
								) : null}
								<button
									onClick={() => remove(m.user_sub)}
									disabled={busy}
									className="shrink-0 text-ink-600 hover:text-brick-600 disabled:opacity-50"
									title="Remove from this pool"
								>
									<X className="w-3 h-3" />
								</button>
							</div>
						))
					)}
				</div>
			</div>
		</div>
	);
}

function PoolsPanel({ pools, onChanged, isSuper }: { pools: ClaudePool[]; onChanged: () => void; isSuper: boolean }) {
	const [showCreate, setShowCreate] = useState(false);
	const [membersFor, setMembersFor] = useState<ClaudePool | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);
	// Per-pool inline feedback — replaces a bare alert() for delete failures
	// (inconsistent with this file's own pauseErr/poolErr convention) and is
	// also where setMode's server-returned `warning` (previously
	// discarded entirely) now actually reaches the operator.
	const [rowMsg, setRowMsg] = useState<Record<string, string>>({});

	const setMode = async (p: ClaudePool, next: ClaudePool['mode']) => {
		if (next === p.mode) return;
		if (!window.confirm(
			`Switch ${p.name} to ${next}?\n\n` +
			(next === 'conservative'
				? 'New placements will concentrate on one account at a time instead of spreading load, until it is exhausted.'
				: 'New placements will spread load across every servable account again.') +
			'\n\nTakes effect on the next placement pass, not instantly.',
		)) return;
		setBusyId(p.id);
		setRowMsg((m) => ({ ...m, [p.id]: '' }));
		try {
			const { warning } = await adminUpdateClaudePool(p.id, { mode: next });
			if (warning) setRowMsg((m) => ({ ...m, [p.id]: warning }));
			onChanged();
		} catch (e: any) {
			setRowMsg((m) => ({ ...m, [p.id]: String(e?.response?.data?.message || e?.message || e) }));
		} finally {
			setBusyId(null);
		}
	};

	const setOnprem = async (p: ClaudePool, next: boolean) => {
		if (next === onpremOn(p)) return;
		if (!next && !window.confirm(
			`Deny on-prem models to ${p.name}?\n\n` +
			'Members will lose the self-hosted models (deepseek-v4.1-flash on the NUS H200s, qwen3.8-27b and the rest of the on-prem fleet). ' +
			'Pooled Anthropic models are unaffected.\n\n' +
			'Ordinary role=user members end up with NO usable model at all: their sonnet/haiku is rewritten ' +
			'to deepseek before the model gate, and pooled Sonnet is admin-only. The server will name anyone ' +
			'this strands.',
		)) return;
		setBusyId(p.id);
		setRowMsg((m) => ({ ...m, [p.id]: '' }));
		try {
			const { warning } = await adminUpdateClaudePool(p.id, { allow_onprem: next });
			if (warning) setRowMsg((m) => ({ ...m, [p.id]: warning }));
			onChanged();
		} catch (e: any) {
			setRowMsg((m) => ({ ...m, [p.id]: String(e?.response?.data?.message || e?.message || e) }));
		} finally {
			setBusyId(null);
		}
	};

	const setOpenrouter = async (p: ClaudePool, next: boolean) => {
		if (next === openrouterOn(p)) return;
		if (next && !window.confirm(
			`Enable externally billed models for ${p.name}?\n\n` +
			'OpenRouter-served models (and kimi-k3) cost REAL MONEY per token, unlike the pooled ' +
			'Anthropic subscriptions and the on-prem fleet. They are denied to every role by default; ' +
			'this re-opens them for this pool only.',
		)) return;
		setBusyId(p.id);
		setRowMsg((m) => ({ ...m, [p.id]: '' }));
		try {
			const { warning } = await adminUpdateClaudePool(p.id, { allow_openrouter: next });
			if (warning) setRowMsg((m) => ({ ...m, [p.id]: warning }));
			onChanged();
		} catch (e: any) {
			setRowMsg((m) => ({ ...m, [p.id]: String(e?.response?.data?.message || e?.message || e) }));
		} finally {
			setBusyId(null);
		}
	};

	const setFable = async (p: ClaudePool, next: boolean) => {
		if (next === fableOn(p)) return;
		if (next && !window.confirm(
			`Enable Fable for ${p.name}?\n\n` +
			'Fable is the most expensive tier on the platform ($10/$50 per MTok against Opus $5/$25). ' +
			'This lets members use it WITHOUT being made super_admin.',
		)) return;
		setBusyId(p.id);
		setRowMsg((m) => ({ ...m, [p.id]: '' }));
		try {
			const { warning } = await adminUpdateClaudePool(p.id, { allow_fable: next });
			if (warning) setRowMsg((m) => ({ ...m, [p.id]: warning }));
			onChanged();
		} catch (e: any) {
			setRowMsg((m) => ({ ...m, [p.id]: String(e?.response?.data?.message || e?.message || e) }));
		} finally {
			setBusyId(null);
		}
	};

	const deletePool = async (p: ClaudePool) => {
		if (!window.confirm(`Delete pool ${p.name}? Its accounts and members will be reassigned to the default pool.`)) return;
		setBusyId(p.id);
		try {
			await adminDeleteClaudePool(p.id, true);
			onChanged();
		} catch (e: any) {
			setRowMsg((m) => ({ ...m, [p.id]: String(e?.response?.data?.message || e?.message || e) }));
		} finally {
			setBusyId(null);
		}
	};

	return (
		<div>
			{showCreate && (
				<CreatePoolModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); onChanged(); }} />
			)}
			{membersFor && <PoolMembersModal pool={membersFor} isSuper={isSuper} onClose={() => setMembersFor(null)} />}
			<div className="flex items-center gap-2 mb-1.5">
				<p className="text-xs font-medium text-ink-600">Pools</p>
				<span className="text-nano text-ink-600 font-normal">
					who may draw on which accounts — orthogonal to field boxes (egress routing)
				</span>
				{isSuper && (
					<button
						onClick={() => setShowCreate(true)}
						className="ml-auto inline-flex items-center gap-1 rounded-md border border-gold-300 bg-gold-50 px-2 py-1 text-nano font-medium text-gold-800 hover:bg-gold-100 transition"
					>
						<UserPlus className="w-3 h-3" />
						New pool
					</button>
				)}
				{!isSuper && (
					<span
						className="ml-auto text-nano text-ink-600"
						title="Creating a pool grants a new named slice of subscription budget — that's super_admin-only, same as reset-window. Everything else on this panel (mode, membership, deletion) is plain admin."
					>
						new pool: super_admin only
					</span>
				)}
			</div>
			<div className="rounded-lg border border-ink-200 bg-card divide-y divide-ink-100">
				{pools.map((p) => (
					<div key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5">
						<span className="w-32 shrink-0 truncate text-xs font-medium text-ink-800" title={p.id}>{p.name}</span>
						{/* Three independent axes, each a dropdown so the CURRENT value
						    reads at a glance and the alternative is named rather than
						    implied by a click. They are not variations of one setting:
						    mode picks how pooled ANTHROPIC accounts are chosen, on-prem
						    governs OUR OWN GPUs, openrouter governs EXTERNALLY BILLED
						    models — and the last two default in opposite directions. */}
						<select
							value={p.mode}
							onChange={(e) => setMode(p, e.target.value as ClaudePool['mode'])}
							disabled={busyId === p.id}
							title="How pooled Anthropic accounts are chosen for this pool"
							className={`shrink-0 rounded-full border px-1.5 py-0.5 text-nano font-medium transition disabled:opacity-50 ${
								p.mode === 'conservative'
									? 'bg-ember-50 border-ember-200 text-ember-700'
									: 'bg-lagoon-50 border-lagoon-200 text-lagoon-700'
							}`}
						>
							<option value="distributed">distributed</option>
							<option value="conservative">
								conservative{p.mode === 'conservative' ? ` (ceiling ${fmtCeiling(p.conservative_ceiling)})` : ''}
							</option>
						</select>
						<select
							value={onpremOn(p) ? 'on' : 'off'}
							onChange={(e) => setOnprem(p, e.target.value === 'on')}
							disabled={busyId === p.id}
							title="On-prem models (deepseek-v4.1-flash on the NUS H200s, qwen3.8-27b et al). Costs nothing marginal; open by default."
							className={`shrink-0 rounded-full border px-1.5 py-0.5 text-nano font-medium transition disabled:opacity-50 ${
								onpremOn(p)
									? 'bg-gold-50 border-gold-200 text-gold-700'
									: 'bg-brick-50 border-brick-200 text-brick-700'
							}`}
						>
							<option value="on">on-prem: on</option>
							<option value="off">on-prem: off</option>
						</select>
						{/* OpenRouter — super_admin only, same as Fable below and for the
						    same reason: both hand out spend. It shipped as an admin-level
						    control, which let any admin re-open metered spend on the
						    DEFAULT pool — the one holding every user. A plain admin now
						    sees the state and no control, rather than one that 403s. */}
						{isSuper ? (
							<select
								value={openrouterOn(p) ? 'on' : 'off'}
								onChange={(e) => setOpenrouter(p, e.target.value === 'on')}
								disabled={busyId === p.id}
								title="Externally billed models (OpenRouter, kimi-k3, …). Real money; denied by default for every role. super_admin only."
								className={`shrink-0 rounded-full border px-1.5 py-0.5 text-nano font-medium transition disabled:opacity-50 ${
									openrouterOn(p)
										? 'bg-plum-50 border-plum-200 text-plum-700'
										: 'bg-ink-50 border-ink-200 text-ink-600'
								}`}
							>
								<option value="off">openrouter: off</option>
								<option value="on">openrouter: on</option>
							</select>
						) : openrouterOn(p) ? (
							<span className="shrink-0 rounded-full bg-plum-50 border border-plum-200 px-1.5 py-0.5 text-nano font-medium text-plum-700"
								title="Externally billed models enabled (granting is super_admin only)">
								openrouter: on
							</span>
						) : null}
						{/* Fable — super_admin only, matching where the server puts the
						    gate. A plain admin sees the state but gets no control, rather
						    than one that would 403. This is what replaces "promote them
						    to super_admin so they can use Fable". */}
						{isSuper ? (
							<select
								value={fableOn(p) ? 'on' : 'off'}
								onChange={(e) => setFable(p, e.target.value === 'on')}
								disabled={busyId === p.id}
								title="Fable tier ($10/$50 per MTok). super_admin keeps it by role; everyone else needs this grant."
								className={`shrink-0 rounded-full border px-1.5 py-0.5 text-nano font-medium transition disabled:opacity-50 ${
									fableOn(p)
										? 'bg-plum-50 border-plum-200 text-plum-700'
										: 'bg-ink-50 border-ink-200 text-ink-600'
								}`}
							>
								<option value="off">fable: off</option>
								<option value="on">fable: on</option>
							</select>
						) : fableOn(p) ? (
							<span className="shrink-0 rounded-full bg-plum-50 border border-plum-200 px-1.5 py-0.5 text-nano font-medium text-plum-700"
								title="Fable enabled (granting is super_admin only)">
								fable: on
							</span>
						) : null}
						<span className="shrink-0 text-nano text-ink-600">{p.account_count} account{p.account_count === 1 ? '' : 's'}</span>
						<span className="shrink-0 text-nano text-ink-600">{p.member_count} member{p.member_count === 1 ? '' : 's'}</span>
						{p.owner_email && (
							<span className="shrink-0 text-nano text-ink-600 truncate" title="Owner (attribution only)">
								owner: {p.owner_email}
							</span>
						)}
						<button
							onClick={() => setMembersFor(p)}
							className="shrink-0 ml-auto text-nano text-ink-600 underline hover:text-ink-700"
						>
							manage members
						</button>
						{rowMsg[p.id] && (
							<span className="shrink-0 max-w-52 truncate text-nano text-ember-600" title={rowMsg[p.id]}>{rowMsg[p.id]}</span>
						)}
						{p.id !== 'default' && (
							<button
								onClick={() => deletePool(p)}
								disabled={busyId === p.id}
								className="shrink-0 text-ink-600 hover:text-brick-600 disabled:opacity-50"
								title="Delete pool (reassigns accounts/members to default)"
							>
								<Trash2 className="w-3 h-3" />
							</button>
						)}
					</div>
				))}
			</div>
		</div>
	);
}

// onpremOn reads ClaudePool.allow_onprem FAIL-OPEN.
//
// `undefined` means the identity server predates the field, not that the pool
// is denied — a plain truthiness check would paint every pool red the moment
// this UI shipped ahead of the backend, and an operator would "fix" it by
// toggling, writing a denial that was never intended. Same rollout hazard the
// proxy handles with a *bool: only an explicit false is a denial.
function onpremOn(p: ClaudePool): boolean {
	return p.allow_onprem !== false;
}

// openrouterOn reads ClaudePool.allow_openrouter FAIL-CLOSED — the opposite of
// onpremOn, and deliberately so. Both show today's behaviour when the backend
// has no opinion, and those behaviours are opposites: on-prem is open to all,
// externally billed models are denied to all. Rendering an unknown as "on"
// would advertise a spend path that does not exist.
function openrouterOn(p: ClaudePool): boolean {
	return p.allow_openrouter === true;
}

// fableOn reads ClaudePool.allow_fable FAIL-CLOSED, like openrouterOn. Fable
// is the priciest tier on the platform and is super_admin-only to grant.
function fableOn(p: ClaudePool): boolean {
	return p.allow_fable === true;
}

// fmtCeiling renders ClaudePool.conservative_ceiling's three-way sentinel
// (see the backend's conservativeCeiling): positive = the explicit value,
// 0 = inherit the global default (unknown here — env-tunable server-side,
// so "default" rather than guessing a number that could be stale), -1 =
// explicitly unlimited. A plain `n || 6` used to render 0 as "6", silently
// misrepresenting an admin's explicit "inherit default" as if it were also
// the value, and had no way to show -1 (unlimited) at all.
function fmtCeiling(n: number): string {
	if (n > 0) return String(n);
	if (n < 0) return 'no limit';
	return 'default';
}

function fmtTokens(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
	return String(n);
}

function fmtPct(pct: number): string {
	if (pct === 0) return '0%';
	if (pct < 1) return '<1%';
	return `${Math.round(pct)}%`;
}

function usageSeverity(pct: number): string {
	if (pct >= 100) return 'critical';
	if (pct >= 85) return 'warning';
	return 'normal';
}


// How far into a quota window we are, e.g. "18h in". The window-scoped columns
// are meaningless without it: a "7d" figure whose window opened 18 hours ago
// covers 18 hours, and reads as though it covered a week.
function fmtWindowAge(sec?: number): string {
	if (sec == null || sec <= 0) return '';
	const h = Math.floor(sec / 3600);
	if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h in`;
	if (h >= 1) return `${h}h in`;
	return `${Math.max(1, Math.floor(sec / 60))}m in`;
}

function fmtReset(iso?: string): string {
	if (!iso || iso.startsWith('0001')) return '';
	const d = new Date(iso);
	const now = new Date();
	const diffMs = d.getTime() - now.getTime();
	if (diffMs <= 0) return 'now';
	const h = Math.floor(diffMs / 3600000);
	const m = Math.floor((diffMs % 3600000) / 60000);
	if (h > 24) return `↺${Math.floor(h / 24)}d`;
	if (h > 0) return `↺${h}h${m}m`;
	return `↺${m}m`;
}

// Per-user pool consumption — the per-PAT quota counterpart of the account
// table above. NOTE: this short window is LUMID's own per-user fairness cap
// (env-tunable, 4h since 2026-08-11) and is deliberately NOT the same thing
// as the 5h window in the account table above, which is Anthropic's own
// rate-limit window for the pooled subscription. They drift out of phase.
function fmtUnits(n: number): string {
	if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
	if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
	if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`;
	return String(n);
}

// OpusCapChip — the per-admin Opus cap (identity, role=admin). Shown beside the
// "uncapped" pool badge because for admins this is the cap that actually bites:
// over either window, Opus requests are refused (429 with a reset time) while
// Sonnet keeps working. Same weighted units and windows as the gate.
function OpusCapChip({ u, shortWin }: { u: ClaudeUserUsage; shortWin: string }) {
	const s5 = u.opus_five_hour_tokens ?? 0, l5 = u.opus_five_hour_limit ?? 0;
	const s7 = u.opus_seven_day_tokens ?? 0, l7 = u.opus_seven_day_limit ?? 0;
	const p5 = l5 > 0 ? (s5 / l5) * 100 : 0, p7 = l7 > 0 ? (s7 / l7) * 100 : 0;
	const worst = Math.max(p5, p7);
	const tone = u.opus_exhausted || worst >= 100
		? 'border-brick-300 bg-brick-50 text-brick-700'
		: worst >= 80 ? 'border-ember-300 bg-ember-50 text-ember-800' : 'border-plum-200 bg-plum-50 text-plum-700';
	return (
		<span
			className={`shrink-0 rounded border px-1.5 py-0.5 text-nano tabular-nums ${tone}`}
			title={`Opus cap (admin): ${s5.toLocaleString()} / ${l5.toLocaleString()} units (${shortWin}) · ${s7.toLocaleString()} / ${l7.toLocaleString()} (7d). ${u.opus_exhausted ? 'LIMIT REACHED — Opus requests are refused until the window resets; Sonnet still works.' : 'Over either window, Opus is refused until it resets; Sonnet keeps working.'}`}
		>
			Opus {fmtUnits(s5)}/{fmtUnits(l5)} · {fmtUnits(s7)}/{fmtUnits(l7)}
			{u.opus_exhausted && <span className="ml-1 font-semibold">limit reached</span>}
		</span>
	);
}

function UserUsageSection({
	usage,
	countdown,
	onReset,
	isSuper,
	pools,
	credits,
	onAddCredit,
}: {
	usage: ClaudeUserUsageResp;
	countdown: number;
	// /code is AdminGuard, the reset route is RequireSuperAdmin — so the page
	// has viewers who must not be shown the reset controls at all.
	isSuper: boolean;
	// Re-fetch after a reset so the row shows 0% immediately rather than the
	// pre-reset figure until the 2-minute auto-refresh happens to fire.
	onReset: () => void;
	// For the pool filter — client-side only, this table's row count doesn't
	// warrant a server round-trip per filter change.
	pools: ClaudePool[];
	// Prepaid sandbox / GPU credit, shown on each person's row; adding is super_admin only.
	credits: UserCredits;
	onAddCredit: (email: string) => void;
}) {
	const [poolFilter, setPoolFilter] = useState('');
	if (!usage.users.length) return null;
	const visibleUsers = poolFilter
		? usage.users.filter((u) => (u.pools ?? []).includes(poolFilter))
		: usage.users;
	const shortWin = usage.short_window_label || '4h';
	// CAPS ARE PER-ROLE, so one number cannot describe this table.
	//
	// This line used to print the GLOBAL pair (ClaudePoolLimits, the admin tier)
	// while every bar beneath it was drawn against the viewer's own
	// ClaudePoolLimitsForUser. That was survivable while the two were equal; once
	// the user tier was cut to 24.5M/245M against an admin 70M/900M the header
	// contradicted the rows it labelled, and a cap change looked like it had not
	// deployed. Derive the tiers from the rows instead — cap_5h/cap_7d are
	// already on the wire per user, so this needs no new field and cannot drift
	// from what the bars actually divide by.
	const capTiers = (() => {
		const seen = new Map<string, { c5: number; c7: number; unlimited: boolean }>();
		for (const u of usage.users) {
			if (u.cap_5h == null || u.cap_7d == null) continue;
			seen.set(`${u.cap_5h}/${u.cap_7d}`, {
				c5: u.cap_5h, c7: u.cap_7d, unlimited: u.cap_unlimited === true,
			});
		}
		const tiers = [...seen.values()].filter((t) => !t.unlimited);
		// Fall back to the server's global pair only when no row carries a cap
		// (older server, or a table of nothing but uncapped admins).
		if (tiers.length === 0) {
			return `${fmtTokens(usage.five_hour_tokens)} units / ${shortWin} · ${fmtTokens(usage.seven_day_tokens)} units / 7d`;
		}
		return tiers
			.sort((a, b) => b.c5 - a.c5)
			.map((t) => `${fmtTokens(t.c5)} / ${shortWin} · ${fmtTokens(t.c7)} / 7d`)
			.join('  |  ');
	})();
	const mm = Math.floor(countdown / 60);
	const ss = countdown % 60;
	const cdText = mm > 0 ? `${mm}m ${ss}s` : `${ss}s`;
	// ON-PREM SAVINGS BANNER.
	//
	// Rendered as a RANGE on purpose. The two ends differ ~5x because deepseek
	// reports its whole prompt as input_tokens, so the upper end charges every
	// token at full input price while a real OpenRouter buyer would get
	// prefix-cache reads at 1/5 (our own local hit rate is ~97%). Showing a
	// single figure here would be a confident number with a 5x error bar.
	const savMax = usage.onprem_savings_cents_7d_max;
	const savMin = usage.onprem_savings_cents_7d_min;
	const orSpend = usage.openrouter_spend_cents_7d;
	const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
	return (
		<div>
			{savMax != null && savMax > 0 && (
				<div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded border border-gold-100 bg-gold-50 px-2.5 py-1.5">
					<span className="text-micro font-medium text-gold-700">
						Saved by on-prem (7d): {usd(savMin ?? Math.round(savMax / 5))}–{usd(savMax)}
					</span>
					<span
						className="text-nano text-gold-700/80"
						title={
							'What the on-prem-served share WOULD have cost on OpenRouter. deepseek-v4.1-flash is booked at ' +
							'$0.14/M in, $0.42/M out (a listed-price endpoint; the overflow provider is not yet observed). ' +
							'The range is real: until 2026-12-13 every prompt token was booked at the full input price, while a buyer ' +
							'would get prefix-cache reads far cheaper; turns since then book cache reads at 0.1x, so the high end falls ' +
							'as the 7-day window rolls. This is avoided spend, never an invoice.'
						}
					>
						range, not an estimate — why?
					</span>
					{orSpend != null && (
						<span className="text-nano text-ink-600 ml-auto">
							actually spent on OpenRouter overflow:{' '}
							<span className="tabular-nums font-medium text-plum-600">{usd(orSpend)}</span>
							{savMin != null && orSpend > savMin && (
								<span
									className="ml-1 text-ember-600"
									title="Overflow is costing more than the low estimate of what on-prem is saving. That is a signal to chase spill volume, not to add hardware."
								>
									· exceeds low estimate
								</span>
							)}
						</span>
					)}
				</div>
			)}
			{/* Title and controls on one line; the caps explanation on its own full-width line under them (order-last),
			    so on a phone it reads as a sentence instead of a one-word column squeezed between the two. */}
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1.5">
				<p className="shrink-0 text-xs font-medium text-ink-600">
					Per-user pool usage
				</p>
				<span className="order-last basis-full text-nano text-ink-600 font-normal">
					tok/7d = raw Claude tokens over the last 7 days, cache reads included · units = price-weighted quota units
					inside the user&apos;s own cap window, which starts at first use and resets, so it can cover far less than 7 days
				</span>
				<span className="order-last basis-full text-nano text-ink-600 font-normal">
					caps: {capTiers} (pooled Claude only — deepseek is counted but not limited)
					{(usage.opus_admin_seven_day_tokens ?? 0) > 0 && (
						<>
							{' · '}
							<span className="text-plum-700" title="Admins (not super_admin) have an Opus-only cap inside the pool. Over it, Opus requests are refused with a clear 429; Sonnet keeps working.">
								admin Opus cap: {fmtUnits(usage.opus_admin_five_hour_tokens ?? 0)} / {shortWin} · {fmtUnits(usage.opus_admin_seven_day_tokens ?? 0)} / 7d
							</span>
						</>
					)}
					{' · '}<span title="Quota units are price-weighted: a cache READ counts 0.1x, a 5m cache write 1.25x, a 1h write 2x; sonnet 0.6x, haiku 0.2x, non-Claude 0.1x. A Claude Code turn is mostly cache-read, so units run ~10x below raw tokens. Raw tokens are shown alongside.">units ≠ tokens</span>
					{' · '}users with a <code className="font-mono text-nano">claude:proxy</code> PAT appear even at 0 usage
				</span>
				<span className="ml-auto shrink-0 flex items-center gap-2">
					{pools.length > 1 && (
						<select
							value={poolFilter}
							onChange={(e) => setPoolFilter(e.target.value)}
							title="Filter this table to one pool"
							className="rounded border border-ink-200 bg-card px-1.5 py-0.5 text-nano text-ink-600"
						>
							<option value="">all pools</option>
							{pools.map((p) => (
								<option key={p.id} value={p.id}>{p.name}</option>
							))}
						</select>
					)}
					<ResetAllButton isSuper={isSuper} userCount={usage.users.length} shortLabel={shortWin} onDone={onReset} />
					<span className="text-nano text-ink-600 tabular-nums">↺ {cdText}</span>
				</span>
			</div>
			<div className="rounded-lg border border-ink-200 bg-card divide-y divide-ink-100">
				{visibleUsers.map((u) => {
					// Bars reflect POOLED CLAUDE ONLY — the gate exempts
					// deepseek/on-prem and OpenRouter from the cap, so drawing
					// them against the Claude budget would misread as pressure.
					// Fall back to the full-window figure if the server hasn't
					// emitted the Claude-only pct yet.
					const shortPct = u.claude_five_hour_pct ?? u.five_hour_pct;
					const weekPct = u.claude_seven_day_pct ?? u.seven_day_pct;
					// An admin/super_admin has NO cap: the server sends a math.MaxInt32
					// sentinel so one enforcement path serves every role, and divides by
					// it anyway. The result is a fraction of a sentinel, not of a budget
					// — admin@lum.id read "2%·6%" while actually drawing 1.1 BILLION raw
					// Claude tokens in 7 days, because 128M weighted units / MaxInt32
					// happens to land on 6. A plausible small number is worse than an
					// obvious zero: it reads as a real measurement. The server flags this
					// with cap_unlimited precisely so we don't render it.
					const uncapped = u.cap_unlimited === true;
					// role `user` never touches the Claude pool: aliasClaudeForRole
					// rewrites their sonnet/haiku to the in-house deepseek upstream of
					// any pool routing. So the 4h/7d bars are permanently empty, the
					// reset clocks tick on a window they never draw from, and the reset
					// buttons would act on nothing. Showing that chrome implies a
					// relationship to the pool that does not exist — and buries the one
					// number that IS real for them, their deepseek volume, among four
					// that are not.
					const usesPool = u.role !== 'user';
					const winAge = fmtWindowAge(u.seven_window_age_seconds);
					// Prefer the pool-only trailing figure; fall back through the
					// all-models one to the old window-scoped field on older servers.
					const poolTok = u.trailing_7d_claude_tokens ?? u.trailing_7d_tokens ?? u.raw_total_tokens_7d;
					const sev = (!usesPool || uncapped) ? 'none' : usageSeverity(Math.max(shortPct, weekPct));
					const resetShort = fmtReset(u.five_hour_reset);
					// There was NO 7d clock. seven_day_reset has always been returned
					// and nothing displayed it, so the 7d bar had no reset instant
					// beside it — the one number that says whether a high percentage
					// is about to clear on its own or sit there for days.
					const resetWeek = fmtReset(u.seven_day_reset);
					return (
						<div key={u.email} className="px-2.5 py-1.5 min-w-0">
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
								<SeverityDot severity={sev} />
								<span className="flex-1 min-w-[10rem] truncate text-xs font-medium text-ink-800" title={u.email}>
									{u.email}
								</span>
								{u.primary_pool && (
									<span
										className="shrink-0 rounded-full bg-plum-50 border border-plum-200 px-1.5 py-0.5 text-nano font-medium text-plum-700"
										title={
											(u.pools && u.pools.length > 1)
												? `Primary pool: ${u.primary_pool}. Also a member of: ${u.pools.filter((p) => p !== u.primary_pool).join(', ')}`
												: `Pool: ${u.primary_pool}`
										}
									>
										{u.primary_pool}{u.pools && u.pools.length > 1 ? ` +${u.pools.length - 1}` : ''}
									</span>
								)}
								{!usesPool && (
									<span className="shrink-0 text-nano text-ink-600 italic"
										title="Role `user`: sonnet/haiku is served by the in-house deepseek, so this account never draws on the Claude pool. No window, no cap, nothing to reset.">
										not pooled
									</span>
								)}
								{usesPool && <div className="flex items-center gap-1.5 shrink-0" title={uncapped
									? `${u.email} is admin/super_admin — UNCAPPED. The server sends a math.MaxInt32 sentinel as the cap so enforcement needs no per-role branch; a percentage of it would be meaningless, so none is shown. Actual draw: ${(u.claude_five_hour_tokens ?? u.five_hour_tokens).toLocaleString()} quota units (${shortWin}) · ${(u.claude_seven_day_tokens ?? u.seven_day_tokens).toLocaleString()} (7d).`
									: `${(u.claude_five_hour_tokens ?? u.five_hour_tokens).toLocaleString()} pooled-Claude QUOTA UNITS (${shortWin}) · ${(u.claude_seven_day_tokens ?? u.seven_day_tokens).toLocaleString()} (7d) — price-weighted, not raw tokens`}>
									{uncapped ? (
										<span className="text-nano font-medium text-ink-600 tabular-nums">uncapped</span>
									) : (
										<>
											<StackedBar shortPct={shortPct} weekPct={weekPct} />
											<span className="text-nano font-mono tabular-nums">
												<span className={windowText(shortPct, 'short')}>{fmtPct(shortPct)}</span>
												<span className="text-ink-600">·</span>
												<span className={windowText(weekPct, 'week')}>{fmtPct(weekPct)}</span>
											</span>
											{/* The badge is what a glance sees — a low % right after the 7d
											    anchor rolls reads as "barely used" even for a heavy continuous
											    consumer whose TRUE 7d volume (the detail line below) is still
											    huge. The detail line already carries this via winAge; without
											    it here too, the one number people actually glance at is the
											    misleading one. */}
											{winAge && <span className="text-nano text-ink-600 tabular-nums">({winAge})</span>}
										</>
									)}
									{/* Each clock carries the colour of the window it belongs to — the same
									    colour as that window's bar half and its percentage. A window is then
									    one consistent colour across all three of its marks, and that colour
									    means pressure. Which clock is which is carried by order (4h then 7d)
									    and the tooltip, exactly as the bar halves are carried by left and
									    right. */}
									{resetShort && <span className={`text-nano tabular-nums ${windowText(shortPct, 'short')}`} title={`4h window resets ${u.five_hour_reset ?? ''}`}>{resetShort}</span>}
									{resetWeek && <span className={`text-nano tabular-nums ${windowText(weekPct, 'week')}`} title={`7d window resets ${u.seven_day_reset ?? ''}`}>{resetWeek}</span>}
								</div>}
								{(u.opus_seven_day_limit ?? 0) > 0 && <OpusCapChip u={u} shortWin={shortWin} />}
								{usesPool && <ResetWindowButtons isSuper={isSuper} email={u.email} shortLabel={shortWin} onDone={onReset} />}
								<CreditChip email={u.email} credits={credits} onAdd={isSuper ? () => onAddCredit(u.email) : undefined} />
								<span className="shrink-0 text-nano text-ink-600">{fmtTs(u.last_ts)}</span>
							</div>
							{/* SECOND LINE — usage detail.
							    Everything below used to sit on line 1 alongside the identity,
							    bars and actions. Six of those seven children were shrink-0, so
							    the provider chips were the only flexible one and absorbed all
							    the pressure: as figures were added to the metrics span the chips
							    clipped to nothing and the row overflowed. Splitting the concerns
							    — line 1 identifies and gates, line 2 quantifies — removes the
							    competition for width entirely, and lets the chips WRAP instead
							    of being occluded. Indented to align under the email. */}
							<div className="mt-0.5 pl-5 flex items-baseline gap-x-3 gap-y-1 flex-wrap">
								{/* BOTH units, each named. These differ by ~10x on real Claude
								    Code traffic (a turn is 90-95% cache-read, weighted 0.1x), so
								    showing one bare number labelled "tok" read as a large
								    under-count of actual usage. Raw is Anthropic's own figure;
								    units are what the cap is enforced against. The fallback is
								    labelled "units" too -- it IS the weighted figure, and
								    calling it "tok" is exactly the bug. */}
								<span className="text-nano text-ink-600 tabular-nums whitespace-nowrap"
									title={u.trailing_7d_tokens != null
										? `TRUE rolling windows (anchor-independent):\n`
											+ `  4h pool: ${(u.trailing_4h_claude_tokens ?? u.trailing_4h_tokens ?? 0).toLocaleString()} tok\n`
											+ `  7d pool: ${(u.trailing_7d_claude_tokens ?? u.trailing_7d_tokens).toLocaleString()} tok\n`
											+ `  7d all models (incl. exempt on-prem): ${u.trailing_7d_tokens.toLocaleString()} tok\n\n`
											+ `QUOTA WINDOW (what the cap is enforced against)${winAge ? ` — ${winAge}` : ''}:\n`
											+ `  ${u.seven_day_tokens.toLocaleString()} weighted units\n`
											+ `  raw within window: ${(u.raw_total_tokens_7d ?? 0).toLocaleString()} tok\n\n`
											+ `The window opens on first use and rolls only once fully elapsed, so it `
											+ `can cover far less than 7 days — and an expired window reads 0.`
										: u.raw_total_tokens_7d != null
										? `raw 7d: ${u.raw_total_tokens_7d.toLocaleString()} tokens `
											+ `(in ${(u.raw_input_tokens_7d ?? 0).toLocaleString()} · `
											+ `out ${(u.raw_output_tokens_7d ?? 0).toLocaleString()} · `
											+ `cache-read ${(u.raw_cache_read_tokens_7d ?? 0).toLocaleString()} · `
											+ `cache-write ${(u.raw_cache_creation_tokens_7d ?? 0).toLocaleString()})`
										: 'raw token breakdown unavailable from this server build'}>
									{/* Lead with the TRUE rolling 7d — that is what "usage" means to a
									    reader. The window-scoped unit figure follows, tagged with how far
									    into its window it is, because those two numbers can differ by
									    several times over and the difference is invisible otherwise. */}
									{/* POOL usage: claude-* only. deepseek runs on our own H200s and the
									    cap exempts it, so folding it in overstated what the shared pool
									    bore — 26% of one user's headline on 2026-08-24. Non-pool volume
									    is still visible, in the provider chips to the left. */}
									{poolTok != null
										? <>{fmtTokens(poolTok)} tok<span className="text-ink-600">/7d</span></>
										: null}
									<span className="text-ink-600"> · </span>
									{/* Claude-only weighted, so this figure and the BAR beside it are the
									    same population. They were not: the printed number was all-models
									    while the bar was claude-only, and for suzhengy that read 102.5M
									    next to a bar drawn from 19.8M — a 5.2x disagreement between two
									    numbers touching each other on the same row. */}
									{fmtTokens(u.claude_seven_day_tokens ?? u.seven_day_tokens)} units
									{winAge && <span className="text-ink-600"> ({winAge})</span>}
									<span className="text-ink-600"> · </span>{u.trailing_7d_requests ?? u.requests_7d} req
								</span>
								{/* Color-coded provider subtotals fill the middle gap — Claude
								    slate, onprem emerald, OpenRouter violet (mirror modelRoute).
								    Aggregates the per-model breakdown, so the model chips are
								    folded away and each user stays on ONE line. */}
								<span className="flex items-center gap-1 flex-wrap">
									{u.providers && (["claude", "openrouter", "onprem"] as const).map((p) => {
										const v = u.providers![p];
										if (!v || v.tokens_7d <= 0) return null;
										const cls =
											p === 'claude' ? 'bg-ink-100 text-ink-600' :
											p === 'onprem' ? 'bg-gold-50 text-gold-700 border border-gold-100' :
											'bg-plum-50 text-plum-600 border border-plum-100';
										const lbl =
											p === 'claude' ? 'Claude' :
											p === 'onprem' ? 'SoC/on-prem' : 'OpenRouter';
										return (
											<span key={p} className={`px-1.5 py-px rounded text-nano tabular-nums whitespace-nowrap ${cls}`}
												title={`${v.tokens_7d.toLocaleString()} raw tokens (input+output+cache — the SAME basis for every provider, so Claude and deepseek are comparable)`
													+ (v.weighted_tokens_7d != null ? ` · ${v.weighted_tokens_7d.toLocaleString()} quota units` : '')}>
												{lbl}
												<span className="text-ink-600"> · {fmtTokens(v.tokens_7d)}</span>
											</span>
										);
									})}
								</span>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}

// Reset the clock for EVERY user. Deliberately harder to fire than the per-row
// button: this is the fleet-wide giveaway, and the two are one click apart on the
// same screen.
//
// Friction is a typed confirmation naming the exact user count, not a yes/no —
// window.confirm on a destructive-ish bulk action is muscle-memory dismissed. The
// count comes from the rendered list, so the operator confirms against what they
// can actually see.
//
// "both" is offered because the case this exists for is a cap retune (2026-08-11:
// 4M/5h -> 2M/4h left every anchor stale under the old policy), where you want
// everyone clean on both clocks at once.
function ResetAllButton({ isSuper, userCount, shortLabel, onDone }: { isSuper: boolean; userCount: number; shortLabel: string; onDone: () => void }) {
	const [open, setOpen] = useState(false);
	const [win, setWin] = useState<'short' | 'weekly' | 'both'>('short');
	const [typed, setTyped] = useState('');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);
	// Result of the last fleet reset. The handler reports rows-affected so a
	// pool-wide reset "is never silent"; echoing it here is the only place an
	// operator sees it without reading identity's logs. Note it can legitimately
	// be LOWER than userCount — only users with an open window have a row.
	const [done, setDone] = useState<{ reset: number; window: string } | null>(null);

	const phrase = `reset ${userCount}`;
	const armed = typed.trim().toLowerCase() === phrase;

	const run = async () => {
		if (!armed) return;
		setBusy(true);
		setErr(null);
		try {
			const r = await adminResetClaudePoolWindowAll(win);
			setDone(r);
			setOpen(false);
			setTyped('');
			onDone();
		} catch (e) {
			setErr(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(false);
		}
	};

	if (!isSuper) return null;
	if (!open) {
		return (
			<span className="inline-flex items-center gap-1.5">
			{done && (
				<span className="text-nano text-gold-700" title="rows affected, reported by the server">
					reset {done.reset} {done.window}
				</span>
			)}
			<button
				type="button"
				onClick={() => setOpen(true)}
				className="inline-flex items-center gap-1 rounded border border-ember-300 bg-ember-50 px-1.5 py-0.5
					text-nano font-medium text-ember-800 hover:bg-ember-100 transition"
				title={`Reset the quota clock for all ${userCount} users`}
			>
				<RotateCcw className="w-2.5 h-2.5" />
				reset all
			</button>
			</span>
		);
	}

	return (
		<span className="inline-flex items-center gap-1.5 rounded border border-ember-300 bg-ember-50 px-2 py-1">
			<span className="text-nano text-ember-900">
				reset <strong>all {userCount}</strong> users:
			</span>
			{(['short', 'weekly', 'both'] as const).map((w) => (
				<button
					key={w}
					type="button"
					onClick={() => setWin(w)}
					className={`rounded px-1 py-0.5 text-nano font-medium transition ${
						win === w ? 'bg-ember-600 text-white' : 'text-ember-800 hover:bg-ember-100'
					}`}
				>
					{w === 'short' ? shortLabel : w === 'weekly' ? '7d' : 'both'}
				</button>
			))}
			<input
				value={typed}
				onChange={(e) => setTyped(e.target.value)}
				placeholder={`type "${phrase}"`}
				className="w-28 rounded border border-ember-300 px-1 py-0.5 text-nano font-mono
					focus:outline-none focus:border-ember-500"
			/>
			<button
				type="button"
				onClick={() => void run()}
				disabled={!armed || busy}
				className="rounded bg-ember-600 px-1.5 py-0.5 text-nano font-medium text-white
					hover:bg-ember-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
			>
				{busy ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : 'confirm'}
			</button>
			<button
				type="button"
				onClick={() => { setOpen(false); setTyped(''); setErr(null); }}
				className="text-nano text-ember-700 hover:text-ember-900"
			>
				cancel
			</button>
			{err && <span className="text-nano text-brick-600 max-w-[10rem] truncate" title={err}>{err}</span>}
		</span>
	);
}

// Reset one user's pooled-quota clock. super_admin only — the route is
// RequireSuperAdmin server-side.
//
// NOTE: this page is NOT super_admin-gated. /code sits behind AdminGuard, so a
// plain `admin` loads it fine; only the reset ROUTE is super_admin. An earlier
// version of this comment claimed the page was gated and rendered the buttons
// unconditionally, which showed every admin a control that could only ever
// answer 403 "super_admin required". Both controls now take an `isSuper` prop
// and render nothing without it. The server check is still the real boundary —
// this is about not offering an action the viewer cannot take.
//
// the
// button is the third gate, not the only one.
//
// Confirms first. Resetting is not destructive (the server EXPIRES the anchor, so
// the user simply reads zero and opens a fresh window on their next charge) but it
// IS a quota giveaway, and the two windows are worth very different amounts: the
// 4h clock refreshes on its own within hours, the 7d one is the weekly budget.
function ResetWindowButtons({
	isSuper,
	email,
	shortLabel,
	onDone,
}: {
	isSuper: boolean;
	email: string;
	shortLabel: string;
	onDone: () => void;
}) {
	const [busy, setBusy] = useState<'short' | 'weekly' | null>(null);
	const [err, setErr] = useState<string | null>(null);

	const run = async (win: 'short' | 'weekly') => {
		const label = win === 'short' ? shortLabel : '7d';
		if (!window.confirm(`Reset the ${label} quota clock for ${email}?`)) return;
		setBusy(win);
		setErr(null);
		try {
			await adminResetClaudePoolWindow(email, win);
			onDone();
		} catch (e) {
			// Surface the failure on the row. A silent no-op here would be worse
			// than useless: the operator would believe the user was unblocked and
			// the user would keep getting 429s.
			setErr(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(null);
		}
	};


	// Rendered on an AdminGuard page, but the endpoint is RequireSuperAdmin.
	// Without this a plain admin sees a button whose only outcome is a 403.
	if (!isSuper) return null;
	return (
		<span className="flex items-center gap-1 shrink-0">
			<span className="text-nano text-ink-600">reset</span>
			{(['short', 'weekly'] as const).map((win) => {
				const label = win === 'short' ? shortLabel : '7d';
				return (
					<button
						key={win}
						type="button"
						onClick={() => void run(win)}
						disabled={busy !== null}
						title={`Reset this user's ${label} quota window`}
						className="inline-flex items-center gap-0.5 rounded border border-plum-200 bg-plum-50/60 px-1.5 py-0.5
							text-nano font-medium text-plum-700 hover:bg-plum-100 hover:border-plum-300
							disabled:opacity-40 disabled:cursor-not-allowed transition"
					>
						{busy === win ? (
							<Loader2 className="w-2.5 h-2.5 animate-spin" />
						) : (
							<RotateCcw className="w-2.5 h-2.5" />
						)}
						{label}
					</button>
				);
			})}
			{err && (
				<span className="text-nano text-brick-600 max-w-[10rem] truncate" title={err}>
					{err}
				</span>
			)}
		</span>
	);
}

// OpenRouterBalancePanel — the metered pay-per-use side of the pool. Shows how
// much credit is left on the OpenRouter account backing the non-Claude models
// (kimi-*, z-ai/*, deepseek/deepseek-* fallthrough). Reads GET /api/v1/credits
// (total_credits - total_usage) via the admin endpoint; the key never leaves
// the server. available:false (missing key / unreachable) blanks the panel
// instead of erroring the page.
// fmtBig: a lifetime count, short enough for one line ("12.4B", "860M", "3.2k").
function fmtBig(n: number): string {
	const a = Math.abs(n);
	if (a >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
	if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e11 ? 0 : 2)}B`;
	if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
	if (a >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
	return String(n);
}

// proxy: non-Claude models reached through claude-proxy before the SoC meter
// began (2026-11-09), back-filled from the usage_events archive.
const TOKEN_SOURCE_WORDS: Record<string, string> = { claude: 'Claude pool', soc: 'NUS SoC', onprem: 'Our GPUs', proxy: 'Other models' };

function fmtDay(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// TokenTotalsBar: every token served so far, all models and all sources, at the
// top of the page (both tabs). Its own poll; renders nothing until the endpoint
// answers, so an older identity just leaves it out.
function TokenTotalsBar({ pub = false }: { pub?: boolean }) {
	const [data, setData] = useState<TokenTotalsResp | null>(null);

	useEffect(() => {
		let alive = true;
		const load = () => fetchTokenTotals(pub)
			.then((d) => { if (alive) setData(d); })
			.catch(() => { /* degrade silently */ });
		load();
		const t = window.setInterval(load, 60_000);
		return () => { alive = false; window.clearInterval(t); };
	}, []);

	if (!data || !data.total) return null;
	const t = data.total;
	const win = data.last_30d ?? null;
	const wt = win?.total ?? null;
	// The per-source split and the "what counts" caveats live in a hover tooltip, not on the page.
	const sources = (data.sources ?? []).filter((s) => s.tokens > 0);
	const hasOnprem = sources.some((s) => s.source === 'onprem');
	const detail = [
		sources.map((s) => `${TOKEN_SOURCE_WORDS[s.source] ?? s.source} ${s.source === 'onprem' ? '≈' : ''}${fmtBig(s.tokens)} (${t.tokens > 0 ? Math.round((s.tokens / t.tokens) * 100) : 0}%)`).join(' · '),
		`Input is every prompt token, cache re-reads included${t.tokens > 0 ? ` (${Math.round((t.in_tokens / t.tokens) * 100)}% of the total)` : ''}; the Throughput tok/s below is output only.${hasOnprem ? ' Our GPUs count output only, estimated from throughput.' : ''}`,
	].filter(Boolean).join('\n');

	return (
		<div className="h-full rounded-lg border border-border bg-card px-4 py-3" data-testid="token-totals" title={detail}>
			<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
				<span className="eyebrow text-ink-600">Tokens served, all time</span>
				<span className="font-display text-h2 tabular-nums text-ink-900" title={`${t.tokens.toLocaleString()} tokens`}>
					{fmtBig(t.tokens)}
				</span>
				{data.since && (
					<span className="ml-auto text-caption text-ink-600">since {fmtDay(data.since)}</span>
				)}
			</div>
			<div className="mt-0.5 text-meta tabular-nums text-ink-700">
				{fmtBig(t.in_tokens)} in · {fmtBig(t.out_tokens)} out · {fmtBig(t.requests)} requests
			</div>
			{wt && (
				<div className="mt-2" data-testid="token-totals-30d">
					<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
						<span className="eyebrow text-ink-600">Last 30 days</span>
						<span className="font-display text-h3 tabular-nums text-ink-900" title={`${wt.tokens.toLocaleString()} tokens`}>
							{fmtBig(wt.tokens)}
						</span>
						{t.tokens > 0 && (
							<span className="text-caption tabular-nums text-ink-600">
								{Math.round((wt.tokens / t.tokens) * 100)}% of all time
							</span>
						)}
					</div>
					<div className="mt-0.5 text-meta tabular-nums text-ink-700" data-testid="token-totals-30d-detail">
						{fmtBig(wt.in_tokens)} in · {fmtBig(wt.out_tokens)} out · {fmtBig(wt.requests)} requests
					</div>
				</div>
			)}
		</div>
	);
}

// SandboxSummaryBar: the sandbox fleet at a glance, beside the token totals: what is running and how much of the cap is
// in use, CPU then GPU. (Running now / servers / vCPU / GB / slices are in the Sandbox servers section below, once.) Same roster read as the Sandboxes page; renders nothing until it answers.
function SandboxSummaryBar() {
	// Running now = the same count as the Sandbox servers section and Who has what: the same shared reads (the admin
	// list included -- the bar is admin-only) through the same selector (lib/sbx-usage sbxUsage).
	const { roster: res, usage } = useSbxUsage({ admin: true });
	const running = usage.running;
	if (res?.status !== 'ok' || !res.roster.nodes.length) return null;
	const ss = res.roster.sessions;
	return (
		<div className="h-full rounded-lg border border-border bg-card px-4 py-3" data-testid="sandbox-summary">
			{/* Four lines, like the token card beside it (operator, 2026-12-23): running now and its breakdown, then one line each
			    for all time and the last 30 days with CPU / GPU on the same line. */}
			{running && (
				<div data-testid="sandbox-summary-running" data-count={running.total}>
					<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
						<span className="eyebrow text-ink-600">sbx sandboxes running now</span>
						<span className="font-display text-h2 tabular-nums text-ink-900">{running.total}</span>
					</div>
					<div className="mt-0.5 text-meta tabular-nums text-ink-700">{[runningParts(running), olderRunningWords(usage)].filter(Boolean).join(' ')}</div>
				</div>
			)}
			<div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1" data-testid="sandbox-summary-all">
				<span className="eyebrow text-ink-600">Sessions, all time</span>
				<span className="font-display text-h3 tabular-nums text-ink-900" title={ss ? `${ss.total.toLocaleString()} sessions` : undefined}>{ss ? fmtBig(ss.total) : '—'}</span>
				{ss && <span className="text-meta tabular-nums text-ink-700">{fmtBig(ss.total - ss.gpuTotal)} CPU · {fmtBig(ss.gpuTotal)} GPU</span>}
			</div>
			{ss && (
				<div className="mt-0.5 flex flex-wrap items-baseline gap-x-4 gap-y-1" data-testid="sandbox-summary-30d">
					<span className="eyebrow text-ink-600">Last 30 days</span>
					<span className="font-display text-h3 tabular-nums text-ink-900" title={`${ss.last30d.toLocaleString()} sessions`}>{fmtBig(ss.last30d)}</span>
					<span className="text-meta tabular-nums text-ink-700">{fmtBig(ss.last30d - ss.gpuLast30d)} CPU · {fmtBig(ss.gpuLast30d)} GPU</span>
				</div>
			)}
		</div>
	);
}

function OpenRouterBalancePanel() {
	const [data, setData] = useState<OpenRouterBalanceResp | null>(null);

	useEffect(() => {
		let alive = true;
		fetchOpenRouterBalance()
			.then((d) => { if (alive) setData(d); })
			.catch(() => { /* degrade silently — panel just stays blank */ });
		return () => { alive = false; };
	}, []);

	if (!data) return null;

	return (
		<div className="rounded-lg border border-plum-200 bg-plum-50/50 px-3 py-2">
			<div className="flex items-center gap-2">
				<span className="text-xs font-medium text-ink-700">OpenRouter balance</span>
				<span className="ml-auto shrink-0 font-mono text-xs text-plum-800">
					{data.available ? (
						<>${data.balance_usd.toFixed(2)} <span className="text-ink-600 font-normal">credit</span>{data.usage_usd > 0 ? <> · ${data.usage_usd.toFixed(2)} <span className="text-ink-600 font-normal">used</span></> : ''}</>
					) : (
						<span className="text-ink-600 text-micro font-normal">not configured</span>
					)}
				</span>
			</div>
			{data.available && data.total_credits > 0 && (
				<>
					<div className="mt-1.5 h-1 rounded-full bg-plum-100 overflow-hidden">
						<div
							className="h-full rounded-full bg-plum-500"
							style={{ width: `${Math.max(2, Math.min(100, (data.balance_usd / data.total_credits) * 100))}%` }}
						/>
					</div>
					<p className="mt-1 text-nano text-ink-600">
						{fmtPct((data.balance_usd / data.total_credits) * 100)} of ${data.total_credits.toFixed(2)} credit remaining
					</p>
				</>
			)}
			{data.error && (
				<p className="mt-1 text-nano text-ink-600">{data.error}</p>
			)}
		</div>
	);
}

// ClaudeApiKeysPanel — direct Anthropic API keys (not pooled accounts): input/output tokens per key and whether the
// key still has balance. Anthropic exposes neither without an Admin key, so the numbers are counted from calls made
// through the operator's claude-call helper (only a label like "key1" and token counts reach us, never the key).
// Clear zeroes the counters; usage history is kept server-side. Hidden until the first call is reported.
const API_KEY_STATUS: Record<string, { label: string; cls: string }> = {
	working: { label: 'working', cls: 'text-ink-700' },
	no_balance: { label: 'no balance', cls: 'text-brick-700 font-medium' },
	rate_limited: { label: 'rate limited', cls: 'text-ember-700' },
	rejected: { label: 'rejected', cls: 'text-brick-700 font-medium' },
	error: { label: 'error', cls: 'text-ember-700' },
};

function ClaudeApiKeysPanel() {
	const [data, setData] = useState<ClaudeApiKeyUsageResp | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(() => {
		fetchClaudeApiKeyUsage().then(setData).catch(() => { /* degrade silently — panel stays hidden */ });
	}, []);
	useEffect(() => {
		load();
		const t = window.setInterval(load, 15_000);
		return () => window.clearInterval(t);
	}, [load]);

	if (!data || data.keys.length === 0) return null;

	const clear = async () => {
		if (!window.confirm('Reset all API-key token counters to zero? Per-key status is kept.')) return;
		setBusy(true);
		try { await adminClearClaudeApiKeyUsage(); load(); } finally { setBusy(false); }
	};

	const working = data.keys.filter((k) => k.status === 'working').length;
	const since = data.cleared_at ? new Date(data.cleared_at).toLocaleString() : 'the first call';

	return (
		<section className="h-full rounded-lg border border-border bg-card px-4 py-3" data-testid="claude-api-keys">
			<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
				<span className="eyebrow text-ink-600">Claude API keys</span>
				<span className="text-meta tabular-nums text-ink-700">{working} of {data.keys.length} working</span>
				<span className="text-caption text-ink-600">since {since}</span>
				<button
					type="button"
					onClick={clear}
					disabled={busy}
					className="ml-auto text-micro rounded border border-border px-2 py-0.5 text-ink-700 hover:bg-plum-100 disabled:opacity-50"
				>
					{busy ? 'Clearing…' : 'Clear'}
				</button>
			</div>
			<div className="mt-2 overflow-x-auto">
				<table className="w-full text-micro">
					<thead>
						<tr className="text-ink-600">
							<th className="text-left font-normal pr-3">Key</th>
							<th className="text-right font-normal px-2">Input</th>
							<th className="text-right font-normal px-2">Output</th>
							<th className="text-right font-normal px-2">Calls</th>
							<th className="text-left font-normal px-2">Status</th>
							<th className="text-left font-normal pl-2">Last used</th>
						</tr>
					</thead>
					<tbody>
						{data.keys.map((k) => {
							const st = API_KEY_STATUS[k.status] ?? { label: k.status, cls: 'text-ink-700' };
							return (
								<tr key={k.key} className="border-t border-border">
									<td className="pr-3 py-0.5 font-mono text-ink-800">{k.key === 'pat' ? 'lum.id PAT' : k.key}</td>
									<td className="text-right px-2 font-mono tabular-nums">{fmtTokens(k.in)}</td>
									<td className="text-right px-2 font-mono tabular-nums">{fmtTokens(k.out)}</td>
									<td className="text-right px-2 font-mono tabular-nums">{k.calls}</td>
									<td className={`px-2 ${st.cls}`}>{st.label}</td>
									<td className="pl-2 text-ink-600">{k.last ? new Date(k.last).toLocaleString() : '—'}</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</section>
	);
}

// VastBalancePanel — the prepaid GPU side (2026-11-29, operator: "lum.id/code shows vast credit balance, replaced
// the 'pooled accounts' tab"). Vast stops every instance when the credit is gone, so it says what is left, what is
// burning and how long that lasts. Words from lib/vast-credit.ts (tested); the key never leaves identity.
const VAST_TONE: Record<string, string> = {
	ok: "border-gold-200 bg-gold-50/50", attention: "border-ember-300 bg-ember-50/60", failing: "border-brick-300 bg-brick-50/60",
};
const VAST_TEXT: Record<string, string> = { ok: "text-ink-600", attention: "text-ember-700", failing: "text-brick-700" };
function VastBalancePanel() {
	const [data, setData] = useState<VastBalance | null>(null);
	useEffect(() => {
		let alive = true;
		const load = () => fetchVastBalance().then((d) => { if (alive) setData(d); }).catch(() => { /* panel stays blank */ });
		load();
		const t = setInterval(load, 120_000);
		return () => { alive = false; clearInterval(t); };
	}, []);
	if (!data) return null;
	const line = vastCreditLine(data);
	return (
		<div className={`rounded-lg border px-3 py-2 ${VAST_TONE[line.tone]}`} data-testid="vast-balance">
			<div className="flex items-center gap-2">
				<span className="text-xs font-medium text-ink-700">Vast credit</span>
				<span className="ml-auto shrink-0 font-mono text-xs text-ink-900">
					{data.available ? <>${data.credit_usd.toFixed(2)} <span className="text-ink-600 font-normal">left</span></> : null}
				</span>
			</div>
			<p className={`mt-1 text-nano ${VAST_TEXT[line.tone]}`}>{line.text}</p>
			{data.available && data.total_spend_usd > 0 && (
				<p className="text-nano text-ink-600">${data.total_spend_usd.toFixed(0)} spent on Vast so far</p>
			)}
		</div>
	);
}

// WhoHasWhatPanel — every sandbox at every site and who holds it (operator 2026-11-30: "put sandbox status on
// lum.id/code", then "who has what move to the other tab"). The same table the Sandboxes page shows an admin, fed
// the admin box list (GET /api/admin/sandboxes per site); a site that refuses says so in the table header.
function WhoHasWhatPanel() {
	// The admin list is the shared read (admin/fm/sbx-data), so this table and the Overview tab's bar and grid count from
	// the same answer.
	return <GpusTab admin show="rentals" compact />;
}

export default function StudioClaudeQuota() {
	const [tab, setTab] = useState<'overview' | 'users' | 'sandboxes'>(() => {
		try {
			const saved = localStorage.getItem('code.tab');
			return saved === 'users' || saved === 'sandboxes' ? saved : 'overview';
		} catch {
			return 'overview';
		}
	});
	const pickTab = (t: 'overview' | 'users' | 'sandboxes') => {
		setTab(t);
		try {
			localStorage.setItem('code.tab', t);
		} catch {
			/* storage unavailable: tab just isn't remembered */
		}
	};
	// /code is AdminGuard (admin + super_admin); the reset endpoint is
	// RequireSuperAdmin. Gate the reset controls on the stricter of the two.
	const { user } = useAuth();
	const isSuper = user?.role === 'super_admin';
	// /code is open to every signed-in user; a normal user gets the redacted read-only
	// view (identity /me/code/*): no balances, API keys, account names or Users / Keys tab.
	const isAdmin = user?.role === 'admin' || isSuper;
	const shownTab = !isAdmin && tab === 'users' ? 'overview' : tab;
	const [publicAccounts, setPublicAccounts] = useState<PublicQuotaAccount[] | null>(null);
	const [accounts, setAccounts] = useState<ClaudeQuotaAccount[] | null>(null);
	const [userUsage, setUserUsage] = useState<ClaudeUserUsageResp | null>(null);
	const [pools, setPools] = useState<ClaudePool[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [lastFetch, setLastFetch] = useState<Date | null>(null);
	const [showAdd, setShowAdd] = useState(false);
	const [reAddEmail, setReAddEmail] = useState<string | undefined>(undefined);
	const [countdown, setCountdown] = useState(USER_USAGE_REFRESH_MS / 1000);
	const countdownRef = useRef(USER_USAGE_REFRESH_MS / 1000);

	// A failed load used to be swallowed, so the per-user table simply never appeared (2026-11-29:
	// the query hit the server's 10 s DB timeout). Keep the last table and SAY what happened.
	const [userUsageErr, setUserUsageErr] = useState<string | null>(null);
	const loadUserUsage = useCallback((fresh = false) => {
		if (!isAdmin) return;
		fetchClaudeUserUsage(fresh)
			.then((d) => { setUserUsage(d); setUserUsageErr(null); })
			.catch((e: any) => setUserUsageErr(plainCause(e?.response?.status ? `HTTP ${e.response.status}` : e?.message)));
	}, [isAdmin]);

	const credits = useUserCredits(isAdmin && tab === 'users');
	const [addCreditTo, setAddCreditTo] = useState<string | null>(null);

	const loadPools = useCallback(() => {
		if (!isAdmin) return;
		fetchClaudePools().then(setPools).catch(() => {});
	}, [isAdmin]);

	// Deliberately does NOT call loadPools() — most callers (pause/resume,
	// delete) never touch pool membership or an account's pool_id, so
	// fetching pools on every one of those was a wasted round trip forever.
	// Callers that DO affect a pool's account_count/member_count (add
	// account, pool move) call loadPools() explicitly alongside this.
	const load = useCallback((silent = false) => {
		if (!silent) setLoading(true);
		if (!isAdmin) {
			fetchPublicClaudeQuota()
				.then((d) => { setPublicAccounts(d.accounts ?? []); setError(null); setLastFetch(new Date()); })
				.catch((e) => setError(String(e?.message || e)))
				.finally(() => setLoading(false));
			return;
		}
		fetchClaudeQuota()
			.then((d) => {
				setAccounts(d.accounts ?? []);
				setError(null);
				setLastFetch(new Date());
			})
			.catch((e) => setError(String(e?.message || e)))
			.finally(() => setLoading(false));
		loadUserUsage();
	}, [loadUserUsage, isAdmin]);

	// Auto-refresh user usage every 2 min with a live countdown.
	useEffect(() => {
		load();
		loadPools();
		const tick = setInterval(() => {
			countdownRef.current -= 1;
			if (countdownRef.current <= 0) {
				countdownRef.current = USER_USAGE_REFRESH_MS / 1000;
				loadUserUsage();
			}
			setCountdown(countdownRef.current);
		}, 1000);
		return () => clearInterval(tick);
	}, [load, loadUserUsage, loadPools]);

	return (
		<StandaloneFrame>
		<div className="space-y-4">
			{addCreditTo !== null && isSuper && (
				<AddCreditDialog email={addCreditTo} credits={credits} onClose={() => setAddCreditTo(null)} />
			)}
			{showAdd && (
				<AddAccountModal
					onClose={() => { setShowAdd(false); setReAddEmail(undefined); }}
					onAdded={() => { setShowAdd(false); setReAddEmail(undefined); load(true); loadPools(); }}
					prefillEmail={reAddEmail}
					prefillLabel={reAddEmail ? accounts?.find((a) => a.email === reAddEmail)?.label : undefined}
					prefillPool={reAddEmail ? accounts?.find((a) => a.email === reAddEmail)?.pool_id : undefined}
					// Every OTHER account already on a label, comma-joined — informational
					// (sharing a label is allowed, see AddAccountModal). A re-add excludes
					// this account's own current label so it doesn't note itself.
					takenLabels={(() => {
						const byLabel: Record<string, string[]> = {};
						for (const a of accounts ?? []) {
							if (!a.label || a.email === reAddEmail) continue;
							(byLabel[a.label] ??= []).push(a.email);
						}
						return Object.fromEntries(Object.entries(byLabel).map(([l, emails]) => [l, emails.join(', ')]));
					})()}
					pools={pools}
				/>
			)}
			<PageHeader
				className="pb-0"
				title="Lumid Resource Dashboard"
				subtitle={isAdmin ? 'Claude pool quota, model throughput, credit and GPUs — live.' : 'Claude pool quota and model throughput — live.'}
				actions={
					<>
						{lastFetch && (
							<span className="text-caption tabular-nums text-ink-600">
								Updated {fmtTs(lastFetch.toISOString())}
							</span>
						)}
						<Button variant="secondary" size="sm" onClick={() => load()} disabled={loading}>
							<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
							Refresh
						</Button>
						{isAdmin && (
							<Button variant="accent" size="sm" onClick={() => { setReAddEmail(undefined); setShowAdd(true); }}>
								<UserPlus className="w-3.5 h-3.5" />
								Add account
							</Button>
						)}
					</>
				}
			/>

			<div className="mt-3 mb-1 grid grid-cols-1 gap-3 lg:grid-cols-2 lg:[&>*:only-child]:col-span-2">
				<TokenTotalsBar pub={!isAdmin} />
				{isAdmin && <SandboxSummaryBar />}
			</div>

			{/* Two tabs: what the serving paths are doing (Overview) vs who/what is
			    in the pool (Users / Keys). The choice is remembered per browser.
			    Lumen: the same underline tabs PageHeader draws for routed views. */}
			<div className="-mt-1 mb-2 flex gap-6 border-b border-border" role="tablist">
				{([['overview', 'Overview'], ...(isAdmin ? [['users', 'Users / Keys'] as const] : []), ['sandboxes', 'Sandbox runs']] as const).map(([id, label]) => (
					<button
						key={id}
						role="tab"
						aria-selected={shownTab === id}
						onClick={() => pickTab(id)}
						className={`relative -mb-px border-b-2 pb-2.5 pt-3 text-body font-medium transition-colors duration-180 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
							shownTab === id ? 'border-gold-500 text-ink-900' : 'border-transparent text-ink-600 hover:border-ink-300 hover:text-ink-900'
						}`}
					>
						{label}
					</button>
				))}
			</div>

			{error ? (
				<div className="text-sm rounded border border-brick-200 bg-brick-50 text-brick-800 px-3 py-2">
					{error}
				</div>
			) : null}

			{tab === 'sandboxes' && <SandboxRunsSection />}

			{/* A remembered "users" tab from an admin session still shows a normal user their overview. */}
			{!isAdmin && tab !== 'sandboxes' && (
				<>
					<section className="space-y-2">
						<h2 className="text-sm font-medium text-ink-800">
							Claude pool accounts
							{publicAccounts && (
								<span className="ml-2 text-micro font-normal text-ink-600">
									{publicAccounts.length} account{publicAccounts.length === 1 ? '' : 's'}
								</span>
							)}
						</h2>
						{publicAccounts === null && !error ? (
							<div className="text-sm text-ink-600 italic flex items-center gap-2">
								<Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
							</div>
						) : (
							<div className="rounded-lg border border-ink-200 bg-card divide-y divide-ink-100">
								{(publicAccounts ?? []).map((a) => (
									<div key={a.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 min-w-0">
										<SeverityDot severity={a.severity} />
										<span className="w-44 shrink-0 truncate text-xs font-medium text-ink-800">{a.name}</span>
										<div className="flex items-center gap-1.5 shrink-0">
											<span className="text-nano text-ink-600 w-4">5h</span>
											<MiniBar pct={a.five_hour_pct ?? 0} severity={a.severity} window="short" />
											<span className={`text-nano font-mono w-8 text-right ${severityText(a.five_hour_pct ?? 0, a.severity, 'short')}`}>{Math.round(a.five_hour_pct ?? 0)}%</span>
											<span className={`text-nano w-12 ${severityText(a.five_hour_pct ?? 0, a.severity, 'short')}`}>↺{fmtTime(a.five_hour_reset)}</span>
										</div>
										<div className="flex items-center gap-1.5 shrink-0">
											<span className="text-nano text-ink-600 w-4">7d</span>
											<MiniBar pct={a.seven_day_pct ?? 0} severity={a.severity} window="week" />
											<span className={`text-nano font-mono w-8 text-right ${severityText(a.seven_day_pct ?? 0, a.severity, 'week')}`}>{Math.round(a.seven_day_pct ?? 0)}%</span>
											<span className={`text-nano w-14 ${severityText(a.seven_day_pct ?? 0, a.severity, 'week')}`}>↺{fmtTime(a.seven_day_reset)}</span>
										</div>
										{a.stale && <span className="text-nano text-ink-600">stale</span>}
									</div>
								))}
							</div>
						)}
					</section>
					<ThroughputPanel show="main" pub />
					{/* Machines only: how every site's GPUs are split and what is free. No renters (that half is admin). */}
					<GpusTab show="machines" compact />
				</>
			)}

			{isAdmin && tab === 'overview' && (
				<>
					<section className="space-y-2">
						<h2 className="text-sm font-medium text-ink-800">
							Claude pool accounts
							{accounts && (
								<span className="ml-2 text-micro font-normal text-ink-600">
									{accounts.length} account{accounts.length === 1 ? '' : 's'} · add with "Add account" above
								</span>
							)}
						</h2>
						{accounts === null && !error ? (
							<div className="text-sm text-ink-600 italic flex items-center gap-2">
								<Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
							</div>
						) : accounts && accounts.length === 0 ? (
							<div className="rounded-lg border border-ink-200 bg-card p-6 text-center">
								<CheckCircle className="w-8 h-8 text-ink-600 mx-auto mb-2" />
								<p className="text-sm text-ink-600">No accounts have connected a Claude token yet.</p>
								<p className="text-xs text-ink-600 mt-1">Click "Add account" above and paste each user's Claude Code OAuth token.</p>
							</div>
						) : accounts ? (
							<div className="rounded-lg border border-ink-200 bg-card divide-y divide-ink-100">
								{accounts.map((a) => (
									<AccountRow
										key={a.email}
										acc={a}
										pools={pools}
										onDelete={(email) => setAccounts((prev) => prev?.filter((x) => x.email !== email) ?? [])}
										onReAdd={(email) => { setReAddEmail(email); setShowAdd(true); }}
										// AdminClaudeQuota fans out live Anthropic probes and can take
										// seconds, so patch the row optimistically first — otherwise the
										// pill appears to lag the click — then refetch for the truth.
										onChanged={() => {
											setAccounts((prev) => prev?.map((x) => x.email === a.email
												? { ...x, draining_since: x.draining_since ? undefined : new Date().toISOString() }
												: x) ?? []);
											load(true);
										}}
										onPoolChanged={() => { load(true); loadPools(); }}
									/>
								))}
							</div>
						) : null}
					</section>
					<ThroughputPanel show="main" />
					{/* Every GPU machine at every site and how its cards are split; who holds them is on Users / Keys.
					    Last on the page: it is the longest table, and the quota above is what this page is for. Reads the admin list
					    like the bar above and Who has what on Users / Keys, so all three count the same sandboxes. */}
					<GpusTab admin show="machines" compact />
				</>
			)}

			{isAdmin && tab === 'users' && (
				<>
					{/* Moved here from Overview (operator 2026-12-22, "move openrouter and vast cards to user keys tab"): the two metered balances side by side -- OpenRouter (pay per use) and Vast (prepaid GPUs). */}
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<OpenRouterBalancePanel />
						<VastBalancePanel />
					</div>
					<ClaudeApiKeysPanel />

					{/* Pooled NUS SoC LLM gateway keys (management; throughput is on Overview). */}
					<SocKeysPanel />

					{/* Pools sit right above the per-user table they govern. */}
					{accounts && accounts.length > 0 && pools.length > 0 && <PoolsPanel pools={pools} onChanged={loadPools} isSuper={isSuper} />}

					{userUsage && (userUsage.stale || userUsageErr) && (
						<p className="mb-2 text-caption text-ember-700" data-testid="user-usage-stale">
							Per-user usage as of {userUsage.computed_at ? new Date(userUsage.computed_at).toLocaleTimeString() : "the last load"} —
							the latest refresh did not finish{userUsageErr ? ` (${userUsageErr})` : ""}. Retrying automatically.
						</p>
					)}
					{!userUsage && userUsageErr && (
						<p className="mb-2 text-caption text-ember-700" data-testid="user-usage-error">
							Per-user usage could not load ({userUsageErr}). Retrying every 2 minutes —{" "}
							<button type="button" className="underline" onClick={() => loadUserUsage()}>retry now</button>.
						</p>
					)}
					{userUsage && <UserUsageSection usage={userUsage} countdown={countdown} onReset={() => loadUserUsage(true)} isSuper={isSuper} pools={pools} credits={credits} onAddCredit={setAddCreditTo} />}

					{/* Everyone's credit, people who never used the Claude pool included (operator 2026-12-23). */}
					<UserCreditPanel credits={credits} onAdd={isSuper ? setAddCreditTo : undefined} />

					{/* On-prem GPU backends' throughput (moved here from Overview, operator 2026-12-15). */}
					<ThroughputPanel show="onprem" />

					{/* Per-field-box traffic + relay health (which box each user's account egresses through). */}
					<FieldBoxPanel />

					{/* Every sandbox renter at every site (operator 2026-11-30: "who has what move to the other tab"). */}
					<WhoHasWhatPanel />
				</>
			)}

			<p className="text-micro text-ink-600">
				Setup + full guide: <a href="/docs/claude" className="text-gold-700 hover:underline">/docs/claude</a>.
				Recorded sessions: <a href="/claude-sessions" className="text-gold-700 hover:underline">/claude-sessions</a>.
				Mint a <code className="font-mono bg-ink-100 px-1 rounded">claude:proxy</code> PAT at <a href="/dashboard/tokens" className="text-gold-700 hover:underline">/dashboard/tokens</a>.
			</p>
		</div>
		</StandaloneFrame>
	);
}
